import { requireFreshProtection } from '../ads/protection.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createGoogleAdsAdapter, googleAdsTransport, type GoogleAdsAdapter, type GoogleTransport } from '../ads/adapters/google.js';
import { record, type AdPlatformPermit } from '../ads/adapters/direct.js';
import { beforeActivate, cancelHold, requestEarlyClose, type BillingHold } from '../ads/billing.js';
import { googleCampaignsEnabled, googleClientPaysEnabled, googleWasselBillingEnabled } from '../../../src/lib/isolation/googleAdsWasselPays.js';
import { adsFeeNoticeEnabled } from '../../../src/lib/isolation/adsFeeNotice.js';
import { readFeeNotice, type FeeNoticeState } from '../feeNotice/http.js';
import { googleBillingService } from './billingLink.js';
import { chosenGoogleCustomer, requireChosenGoogleCustomer } from './account.js';
import { syncHold, type SyncOptions } from './spendSync.js';
import { checkGoogleOutsideSpend, riyadhDay, type OutsideSpendOptions } from './outsideSpend.js';
import { GoogleClientBillingError, requireClientBilling, wasselBillingStarted } from './clientBilling.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class GoogleCampaignError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code);
    this.name = 'GoogleCampaignError';
  }
}

export interface CreateGoogleCampaignInput {
  campaign_id: string;
  lifetime_budget: number;
  start_date_time: string;
  end_date_time: string;
  keywords: { text: string; match_type: 'EXACT' | 'PHRASE' | 'BROAD' }[];
  headlines: string[];
  descriptions: string[];
  final_url: string;
}

export interface CampaignOptions extends OutsideSpendOptions {
  enabled?: () => boolean;
  protection?: typeof requireFreshProtection;
  adapter?: GoogleAdsAdapter;
  feeEnabled?: () => boolean;
  readFee?: (db: SupabaseClient) => Promise<FeeNoticeState>;
  payerEnabled?: () => boolean;
  requirePayer?: () => Promise<unknown>;
  beforeActivate?: typeof beforeActivate;
  cancelHold?: typeof cancelHold;
  requestEarlyClose?: typeof requestEarlyClose;
  settle?: SyncOptions['settle'];
  close?: SyncOptions['close'];
  transport?: GoogleTransport;
  permit?: AdPlatformPermit;
  now?: () => number;
  outsideCheck?: typeof checkGoogleOutsideSpend;
  clientEnabled?: () => boolean;
  clientBilling?: typeof requireClientBilling;
  wasselBillingStarted?: typeof wasselBillingStarted;
}

/** Who pays Google for a turn-on: Wassel's payments account, the customer's own billing, or nobody yet. */
export type GooglePayer = 'wassel' | 'client' | 'none';

function runtime(options: CampaignOptions) {
  const enabled = options.enabled ?? googleCampaignsEnabled;
  return {
    enabled,
    adapter: options.adapter ?? createGoogleAdsAdapter({ enabled }),
    feeEnabled: options.feeEnabled ?? adsFeeNoticeEnabled,
    readFee: options.readFee ?? ((db: SupabaseClient) => readFeeNotice(db, 'google_ads')),
    payerEnabled: options.payerEnabled ?? googleWasselBillingEnabled,
    clientEnabled: options.clientEnabled ?? googleClientPaysEnabled,
    clientBilling: options.clientBilling ?? requireClientBilling,
    wasselStarted: options.wasselBillingStarted ?? wasselBillingStarted,
    before: options.beforeActivate ?? beforeActivate,
    cancel: options.cancelHold ?? cancelHold,
    requestEarlyClose: options.requestEarlyClose ?? requestEarlyClose,
    outside: options.outsideCheck ?? checkGoogleOutsideSpend,
    transport: options.transport ?? googleAdsTransport,
    now: options.now ?? Date.now,
  };
}

async function asCampaignError<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (error) {
    if (error instanceof GoogleClientBillingError) throw new GoogleCampaignError(error.status, error.code, { payer: 'client' });
    throw error;
  }
}

/**
 * The two payer switches are separate. With only one on, it decides. With both on, a customer whose Wassel billing
 * has started stays on the Wassel path (fee, payer check, watcher, hold); every other customer pays Google itself.
 */
export async function googlePayerFor(db: SupabaseClient, customerId: string, options: CampaignOptions = {}): Promise<GooglePayer> {
  const deps = runtime(options);
  const wassel = deps.payerEnabled();
  if (!deps.clientEnabled()) return wassel ? 'wassel' : 'none';
  if (!wassel) return 'client';
  return await asCampaignError(() => deps.wasselStarted(db, customerId)) ? 'wassel' : 'client';
}

async function campaignObject(db: SupabaseClient, externalId: string): Promise<Record<string, unknown>> {
  const { data, error } = await db.from('app_ad_platform_objects')
    .select('external_id,parent,campaign_ref,status,lifetime_budget,currency,ends_at,request_key')
    .eq('platform', 'google_ads').eq('kind', 'campaign').eq('external_id', externalId).maybeSingle();
  if (error) throw new GoogleCampaignError(503, 'campaign_unavailable');
  const object = record(data);
  if (!object.external_id || typeof object.parent !== 'string' || typeof object.campaign_ref !== 'string'
    || object.currency !== 'SAR' || !Number.isFinite(Number(object.lifetime_budget)) || typeof object.ends_at !== 'string') {
    throw new GoogleCampaignError(404, 'campaign_not_found');
  }
  return object;
}

async function chosenForObject(db: SupabaseClient, object: Record<string, unknown>) {
  const chosen = requireChosenGoogleCustomer(await chosenGoogleCustomer(db), true);
  if (chosen.customerId !== object.parent) throw new GoogleCampaignError(409, 'customer_not_connected');
  return chosen;
}

async function setCampaignStatus(db: SupabaseClient, requestKey: string, status: 'ending' | 'ENDED'): Promise<void> {
  const { data, error } = await db.from('app_ad_platform_objects').update({ status }).eq('request_key', requestKey).select('request_key').maybeSingle();
  if (error || !data) throw new GoogleCampaignError(503, 'campaign_unavailable', { hold_kept: true });
}

export async function assertNoOutsideSpend(db: SupabaseClient, actorId: string, options: CampaignOptions = {}): Promise<void> {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const chosen = requireChosenGoogleCustomer(await chosenGoogleCustomer(db));
  await deps.outside(db, actorId, chosen.customerId, 'refuse', options);
}

export async function createPausedGoogleCampaign(db: SupabaseClient, caller: SupabaseClient, actorId: string, input: CreateGoogleCampaignInput, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const readable = await caller.from('mos_campaigns').select('id,name,archived_at').eq('id', input.campaign_id).is('archived_at', null).maybeSingle();
  if (readable.error) throw new GoogleCampaignError(503, 'campaign_unavailable');
  const local = record(readable.data);
  if (!UUID.test(input.campaign_id) || typeof local.name !== 'string') throw new GoogleCampaignError(403, 'campaign_not_readable');
  const chosen = requireChosenGoogleCustomer(await chosenGoogleCustomer(db), true);
  return deps.adapter.createPaused({
    campaignRef: input.campaign_id,
    name: local.name,
    settings: {
      customer_id: chosen.customerId,
      currency: chosen.currency,
      time_zone: 'Asia/Riyadh',
      budget_mode: 'CUSTOM_PERIOD',
      lifetime_budget: input.lifetime_budget,
      start_date_time: input.start_date_time,
      end_date_time: input.end_date_time,
      keywords: input.keywords,
      headlines: input.headlines,
      descriptions: input.descriptions,
      final_url: input.final_url,
    },
  }, { db, actorId, level: 'campaign' });
}

export async function activateGoogleCampaign(db: SupabaseClient, actorId: string, externalId: string, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  if (object.status === 'ENABLED') return { state: 'confirmed', external_id: externalId, already_enabled: true };
  if (object.status !== 'PAUSED') throw new GoogleCampaignError(409, 'campaign_state_unclear');
  if (await googlePayerFor(db, String(object.parent), options) === 'client') return activateClientPaid(db, actorId, externalId, object, options);
  if (!deps.feeEnabled()) throw new GoogleCampaignError(409, 'fee_notice_required');
  const notice = await deps.readFee(db);
  if (!notice.accepted) throw new GoogleCampaignError(409, 'fee_notice_required');
  if (!deps.payerEnabled()) throw new GoogleCampaignError(409, 'wassel_not_payer');
  const requirePayer = options.requirePayer ?? (() => googleBillingService(db, actorId).requirePayer());
  await requirePayer();
  await chosenForObject(db, object);
  await assertNoOutsideSpend(db, actorId, options);
  await (options.protection ?? requireFreshProtection)(db, 'google_ads', String(object.parent));
  const held: BillingHold | null = await deps.before(db, {
    platform: 'google_ads', campaignRef: String(object.campaign_ref), lifetimeBudgetSar: Number(object.lifetime_budget),
    endsAt: String(object.ends_at), subject: { kind: 'campaign', subjectRef: String(object.campaign_ref), platform: 'google_ads' },
    externalCampaignId: externalId, connectionMode: 'client_owned', payer: 'wassel',
  });
  if (!held) throw new GoogleCampaignError(503, 'hold_required');
  let changed;
  try {
    changed = await deps.adapter.changeStatus(externalId, { db, actorId, level: 'campaign' }, 'ENABLED');
  } catch {
    // A thrown transport may have sent the write. Only an explicit provider refusal releases money.
    throw new GoogleCampaignError(409, 'enable_unconfirmed', { hold_released: false, hold_kept: true });
  }
  if (changed.state === 'failed') {
    const cancelled = await deps.cancel(db, 'google_ads', String(object.campaign_ref));
    const released = cancelled?.ok === true;
    throw new GoogleCampaignError(502, 'enable_refused', { hold_released: released, hold_kept: !released });
  }
  if (changed.state === 'unknown') throw new GoogleCampaignError(409, 'enable_unconfirmed', { hold_released: false, hold_kept: true });
  return { ...changed, external_id: externalId, hold: { id: held.holdId, amount_held: held.amountHeld } };
}

/**
 * Customer pays Google: no fee notice, no Wassel payer check, no spend watcher and no wallet hold. The customer's own
 * approved, current billing setup is read first with the customer's own sign-in (never Wassel's manager login), and
 * the enable itself uses the customer's sign-in only. Paused-first, `campaigns.activate` and `paid_ads` still apply.
 */
async function activateClientPaid(db: SupabaseClient, actorId: string, externalId: string, object: Record<string, unknown>, options: CampaignOptions) {
  const deps = runtime(options);
  await chosenForObject(db, object);
  await asCampaignError(() => deps.clientBilling(db, actorId, String(object.parent), options));
  // The copy and landing-page check still runs; a client-owned account with payer 'client' opens no hold.
  const held: BillingHold | null = await deps.before(db, {
    platform: 'google_ads', campaignRef: String(object.campaign_ref), lifetimeBudgetSar: Number(object.lifetime_budget),
    endsAt: String(object.ends_at), subject: { kind: 'campaign', subjectRef: String(object.campaign_ref), platform: 'google_ads' },
    externalCampaignId: externalId, connectionMode: 'client_owned', payer: 'client',
  });
  if (held) {
    // Never reached by the reviewed billing rules; if a hold appears anyway, nothing is turned on.
    try { await deps.cancel(db, 'google_ads', String(object.campaign_ref)); } catch { /* The refusal below stands. */ }
    throw new GoogleCampaignError(409, 'connection_mode_unavailable', { payer: 'client' });
  }
  let changed;
  try {
    changed = await deps.adapter.changeStatus(externalId, { db, actorId, level: 'campaign' }, 'ENABLED');
  } catch {
    throw new GoogleCampaignError(409, 'enable_unconfirmed_client_pays', { payer: 'client' });
  }
  if (changed.state === 'failed') throw new GoogleCampaignError(502, 'enable_refused_client_pays', { payer: 'client' });
  if (changed.state === 'unknown') throw new GoogleCampaignError(409, 'enable_unconfirmed_client_pays', { payer: 'client' });
  return { ...changed, external_id: externalId, payer: 'client' as const, hold: null };
}

export async function pauseGoogleCampaign(db: SupabaseClient, actorId: string, externalId: string, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  await campaignObject(db, externalId);
  const result = await deps.adapter.pause(externalId, { db, actorId, level: 'campaign' });
  if (result.state !== 'confirmed') throw new GoogleCampaignError(502, 'pause_unconfirmed');
  return { ...result, external_id: externalId };
}

export async function endGoogleCampaign(db: SupabaseClient, actorId: string, externalId: string, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  if (object.status === 'ENDED') return { state: 'confirmed', status: 'ENDED', external_id: externalId, already_ended: true };
  if (!['PAUSED', 'ENABLED', 'ending'].includes(String(object.status))) throw new GoogleCampaignError(409, 'campaign_state_unclear', { hold_kept: true });
  const paused = await deps.adapter.pause(externalId, { db, actorId, level: 'campaign' });
  if (paused.state !== 'confirmed') throw new GoogleCampaignError(409, 'pause_unconfirmed', { hold_kept: true });
  try {
    const { data: hold, error } = await db.from('app_ad_holds').select('id,external_campaign_id,opened_at,status')
      .eq('platform', 'google_ads').eq('campaign_ref', String(object.campaign_ref)).eq('external_campaign_id', externalId).maybeSingle();
    if (error) throw new GoogleCampaignError(503, 'hold_unavailable', { hold_kept: true });
    if (!hold) {
      await setCampaignStatus(db, String(object.request_key), 'ENDED');
      return { state: 'confirmed', status: 'ENDED', external_id: externalId, hold_closed: false };
    }
    if (hold.status === 'open') {
      const marked = await deps.requestEarlyClose(db, String(hold.id));
      if (marked.ok !== true) throw new GoogleCampaignError(503, 'early_close_failed', { hold_kept: true });
      await syncHold(db, actorId, hold, { ...options, fromHoldStart: true, checkOutside: true, close: async () => [] });
      await setCampaignStatus(db, String(object.request_key), 'ending');
      return { state: 'confirmed', status: 'ending', external_id: externalId, hold_closed: false };
    }
    await setCampaignStatus(db, String(object.request_key), 'ENDED');
    return { state: 'confirmed', status: 'ENDED', external_id: externalId, hold_closed: true, released_sar: 0 };
  } catch (error) {
    try { await setCampaignStatus(db, String(object.request_key), 'ending'); } catch { /* The original failure remains authoritative. */ }
    throw error;
  }
}

export async function recheckGoogleCampaign(db: SupabaseClient, actorId: string, externalId: string, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  const enableUnconfirmed = object.status === 'enabling' || object.status === 'enable_unclear';
  const result = await deps.adapter.readStatus(externalId, { db, actorId, level: 'campaign' });
  if (result.state !== 'confirmed') return { state: 'unknown' as const, external_id: externalId, detail: result.detail };
  let holdReleased = false;
  let holdKept = false;
  if (enableUnconfirmed && result.status === 'PAUSED') {
    const { data: hold, error } = await db.from('app_ad_holds').select('id,external_campaign_id,opened_at,status,amount_settled')
      .eq('platform', 'google_ads').eq('campaign_ref', String(object.campaign_ref)).eq('external_campaign_id', externalId).maybeSingle();
    const settled = Number(hold?.amount_settled ?? 0);
    if (error || !Number.isFinite(settled) || settled < 0) throw new GoogleCampaignError(503, 'hold_unavailable');
    if (hold?.status === 'open') {
      const synced = await syncHold(db, actorId, hold, { ...options, fromHoldStart: true, skipZeroSettlement: true });
      if (synced.rows.some(row => !Number.isFinite(row.spend) || row.spend < 0)) throw new GoogleCampaignError(503, 'google_response_invalid');
      if (synced.rows.some(row => row.spend > 0)) {
        holdKept = true;
      } else if (settled === 0 && Date.parse(hold.opened_at) <= deps.now() - 3 * 60 * 60 * 1000) {
        const cancelled = await deps.cancel(db, 'google_ads', String(object.campaign_ref));
        holdReleased = cancelled?.ok === true;
        holdKept = !holdReleased;
      } else {
        holdKept = true;
      }
    }
  }
  return { ...result, external_id: externalId, hold_released: holdReleased, hold_kept: holdKept };
}

export async function googleCampaignsView(db: SupabaseClient, actorId: string, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const chosen = await chosenGoogleCustomer(db);
  const fee = await deps.readFee(db);
  const billing = deps.payerEnabled() ? await googleBillingService(db, actorId).current() : null;
  const payer: GooglePayer = chosen ? await googlePayerFor(db, chosen.customerId, options)
    : deps.clientEnabled() && !deps.payerEnabled() ? 'client' : deps.payerEnabled() ? 'wassel' : 'none';
  const objects = await db.from('app_ad_platform_objects')
    .select('external_id,parent,campaign_ref,status,lifetime_budget,ends_at,created_at')
    .eq('platform', 'google_ads').eq('kind', 'campaign').order('created_at', { ascending: false }).limit(200);
  if (objects.error) throw new GoogleCampaignError(503, 'campaign_unavailable');
  const rows = objects.data ?? [];
  const refs = rows.map(row => row.campaign_ref);
  const externalIds = rows.map(row => row.external_id).filter((id): id is string => typeof id === 'string');
  const [names, holds, insights, outside] = await Promise.all([
    refs.length ? db.from('mos_campaigns').select('id,name').in('id', refs) : Promise.resolve({ data: [], error: null }),
    refs.length ? db.from('app_ad_holds').select('campaign_ref,amount_held,amount_settled,status,opened_at,ends_at').eq('platform', 'google_ads').in('campaign_ref', refs) : Promise.resolve({ data: [], error: null }),
    externalIds.length ? db.from('app_ad_insights_daily').select('external_id,day,spend,impressions,clicks,currency')
      .eq('platform', 'google_ads').in('external_id', externalIds).gte('day', riyadhDay(deps.now() - 29 * 86_400_000)).lte('day', riyadhDay(deps.now())) : Promise.resolve({ data: [], error: null }),
    chosen ? db.rpc('app_google_ads_outside_spend_events_list') : Promise.resolve({ data: [], error: null }),
  ]);
  if (names.error || holds.error || insights.error || outside.error) throw new GoogleCampaignError(503, 'campaign_unavailable');
  return {
    customer: chosen ? {
      id: chosen.customerId,
      customer_id_dashed: chosen.customerId.length === 10 ? `${chosen.customerId.slice(0, 3)}-${chosen.customerId.slice(3, 6)}-${chosen.customerId.slice(6)}` : chosen.customerId,
      display_name: chosen.displayName, currency: chosen.currency, connected: chosen.connected,
    } : null,
    fee_notice: fee,
    fee_notice_enabled: deps.feeEnabled(),
    billing,
    payer,
    client_pays_enabled: deps.clientEnabled(),
    outside_spend_events: outside.data ?? [],
    campaigns: rows.map(row => {
      const days = (insights.data ?? []).filter(item => item.external_id === row.external_id);
      const hold = (holds.data ?? []).find(item => item.campaign_ref === row.campaign_ref) ?? null;
      return {
        external_id: row.external_id, campaign_id: row.campaign_ref,
        name: (names.data ?? []).find(item => item.id === row.campaign_ref)?.name ?? row.campaign_ref,
        status: row.status, lifetime_budget: Number(row.lifetime_budget), ends_at: row.ends_at,
        hold: hold ? { amount_held: Number(hold.amount_held), amount_settled: Number(hold.amount_settled), status: hold.status } : null,
        google_cost: days.reduce((sum, day) => sum + Number(day.spend), 0),
        impressions: days.reduce((sum, day) => sum + Number(day.impressions), 0),
        clicks: days.reduce((sum, day) => sum + Number(day.clicks), 0),
      };
    }),
  };
}
