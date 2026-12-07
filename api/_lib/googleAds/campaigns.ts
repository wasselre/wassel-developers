import { requireFreshProtection } from '../ads/protection.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createGoogleAdsAdapter, googleAdsTransport, GoogleEditRefusal, GoogleProviderError,
  type GoogleAdsAdapter, type GoogleEditResult, type GoogleTransport,
} from '../ads/adapters/google.js';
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

/**
 * A Wassel record id as the database stores it (Postgres uuid: 8-4-4-4-12 hex, any version digit), the
 * same shape the Meta campaign routes accept. Some records, such as test fixtures, use ids outside RFC
 * versions 1–5, and they are still real campaigns the person can choose.
 */
export const APP_RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  if (!APP_RECORD_ID.test(input.campaign_id) || typeof local.name !== 'string') throw new GoogleCampaignError(403, 'campaign_not_readable');
  const chosen = requireChosenGoogleCustomer(await chosenGoogleCustomer(db), true);
  const result = await deps.adapter.createPaused({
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
  // A refusal carries Google's own words as google_reason, the same key the edits use; the screen explains them.
  const { reason, ...answer } = result;
  return { ...answer, ...(result.state === 'failed' && reason ? { google_reason: reason } : {}) };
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
    .select('external_id,parent,campaign_ref,status,lifetime_budget,ends_at,created_at,refusal_reason')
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
        // Google's own words when it refused this campaign's create; null when none was kept.
        google_reason: row.status === 'refused' && typeof row.refusal_reason === 'string' && row.refusal_reason ? row.refusal_reason : null,
        hold: hold ?{ amount_held: Number(hold.amount_held), amount_settled: Number(hold.amount_settled), status: hold.status } : null,
        google_cost: days.reduce((sum, day) => sum + Number(day.spend), 0),
        impressions: days.reduce((sum, day) => sum + Number(day.impressions), 0),
        clicks: days.reduce((sum, day) => sum + Number(day.clicks), 0),
      };
    }),
  };
}

// ---- Campaign edits (6 Dec 2026): budget, keywords and the responsive search ad ------------------------------------

/** Changes a person may ask for on a Google campaign Wassel created; each is a row of app_ad_platform_changes. */
export type GoogleEditAction = 'budget' | 'keyword_add' | 'keyword_pause' | 'keyword_enable' | 'keyword_remove' | 'ad_edit';

/** A change row left 'attempted' (the function stopped before Google's answer was saved) blocks edits this long. */
const STALE_CHANGE_MS = 5 * 60_000;

function editContextOf(db: SupabaseClient, actorId: string) {
  return { db, actorId, level: 'campaign' as const };
}

/**
 * Only a live campaign is edited: paused or on, and not past its last whole day. An ended or ending campaign, and
 * one whose turn-on is unclear, keeps what Google has.
 */
function requireEditable(object: Record<string, unknown>, now: number): void {
  if (!['PAUSED', 'ENABLED'].includes(String(object.status)) || !(Date.parse(String(object.ends_at)) > now)) {
    throw new GoogleCampaignError(409, 'campaign_not_editable');
  }
}

async function editTarget(db: SupabaseClient, externalId: string, options: CampaignOptions) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  requireEditable(object, deps.now());
  await chosenForObject(db, object);
  return { deps, object };
}

/** What the adapter threw before sending, as the route's answer. */
function editFailure(error: unknown): never {
  if (error instanceof GoogleCampaignError) throw error;
  if (error instanceof GoogleEditRefusal) throw new GoogleCampaignError(409, error.code);
  if (error instanceof GoogleProviderError) {
    throw error.unclear ? new GoogleCampaignError(503, 'google_unavailable')
      : new GoogleCampaignError(502, 'edit_refused', error.reason ? { google_reason: error.reason } : {});
  }
  throw error;
}

async function openChange(db: SupabaseClient, now: number, row: { external_campaign_id: string; action: GoogleEditAction; requested: Record<string, unknown>; requested_by: string }): Promise<string> {
  // A change that never finished stops blocking after five minutes; it stays in the log as uncertain.
  await db.from('app_ad_platform_changes').update({ status: 'uncertain', reason: 'no_answer_recorded', finished_at: new Date(now).toISOString() })
    .eq('platform', 'google_ads').eq('external_campaign_id', row.external_campaign_id).eq('status', 'attempted')
    .lt('created_at', new Date(now - STALE_CHANGE_MS).toISOString());
  const { data, error } = await db.from('app_ad_platform_changes').insert({
    platform: 'google_ads', external_campaign_id: row.external_campaign_id, action: row.action, requested: row.requested,
    requested_by: APP_RECORD_ID.test(row.requested_by) ? row.requested_by : null,
  }).select('id').single();
  if (error || typeof data?.id !== 'string') {
    // One open change per campaign: someone else's edit is still waiting for Google.
    if ((error as { code?: string } | null)?.code === '23505') throw new GoogleCampaignError(409, 'change_in_progress');
    throw new GoogleCampaignError(503, 'change_not_recorded');
  }
  return data.id;
}

async function finishChange(db: SupabaseClient, now: number, id: string, status: 'confirmed' | 'rejected' | 'uncertain', reason: string | null, before?: Record<string, unknown>): Promise<void> {
  const { error } = await db.from('app_ad_platform_changes').update({
    status, reason: reason ? Array.from(reason).slice(0, 300).join('') : null, finished_at: new Date(now).toISOString(), ...(before ? { before } : {}),
  }).eq('id', id);
  // Google's answer stands; the row turns uncertain by itself after five minutes and shows in the log.
  if (error) console.error(`[google-edit] change ${id} could not be finished: ${error.message}`);
}

/**
 * The change row is written before anything leaves for Google and finished after the read-back, so the log shows
 * who asked for what, what Google showed before, and whether Google confirmed it.
 */
async function runEdit(db: SupabaseClient, actorId: string, externalId: string, action: GoogleEditAction, requested: Record<string, unknown>,
  send: () => Promise<GoogleEditResult>, options: CampaignOptions) {
  const deps = runtime(options);
  const changeId = await openChange(db, deps.now(), { external_campaign_id: externalId, action, requested, requested_by: actorId });
  let result: GoogleEditResult;
  try { result = await send(); }
  catch (error) {
    await finishChange(db, deps.now(), changeId, 'rejected', `not_sent: ${error instanceof Error ? error.message : 'refused before sending'}`);
    editFailure(error);
  }
  const status = result.state === 'confirmed' ? 'confirmed' : result.state === 'failed' ? 'rejected' : 'uncertain';
  await finishChange(db, deps.now(), changeId, status, result.state === 'confirmed' ? null : result.reason ?? result.detail ?? null, result.before);
  if (result.state === 'failed') throw new GoogleCampaignError(502, 'edit_refused', result.reason ? { google_reason: result.reason } : {});
  if (result.state === 'unknown') throw new GoogleCampaignError(409, 'change_unconfirmed');
  return { state: 'confirmed' as const, external_id: externalId, change_id: changeId };
}

/** The edit screen: budget, keywords and ad read live from Google, plus the last ten changes asked for here. */
export async function googleCampaignEditView(db: SupabaseClient, actorId: string, externalId: string, options: CampaignOptions = {}) {
  const { deps, object } = await editTarget(db, externalId, options);
  let live;
  try { live = await deps.adapter.readEditView(externalId, editContextOf(db, actorId)); } catch (error) { editFailure(error); }
  const changes = await db.from('app_ad_platform_changes').select('id,action,before,requested,status,reason,created_at,finished_at')
    .eq('platform', 'google_ads').eq('external_campaign_id', externalId).order('created_at', { ascending: false }).limit(10);
  if (changes.error) throw new GoogleCampaignError(503, 'campaign_unavailable');
  return {
    external_id: externalId,
    customer_id: live.customerId,
    status: String(object.status),
    ends_at: String(object.ends_at),
    lifetime_budget: Number(object.lifetime_budget),
    budget: { budget_id: live.budget.budgetId, amount_sar: live.budget.amountSar },
    ad_group_id: live.adGroupId,
    keywords: live.keywords.map(keyword => ({
      criterion_id: keyword.criterionId, text: keyword.text, match_type: keyword.matchType, status: keyword.status, approval_status: keyword.approvalStatus,
    })),
    ad: {
      ad_id: live.ad.adId, headlines: live.ad.headlines, descriptions: live.ad.descriptions, final_url: live.ad.finalUrl,
      review_status: live.ad.reviewStatus, approval_status: live.ad.approvalStatus,
    },
    changes: (changes.data ?? []).map(change => ({
      id: change.id, action: change.action, status: change.status, reason: change.reason, created_at: change.created_at,
      finished_at: change.finished_at, before: change.before, requested: change.requested,
    })),
  };
}

/**
 * Change budget: the campaign's own total (CUSTOM_PERIOD) budget at Google, validated like create (positive SAR,
 * at most two decimals). A Wassel-paid campaign holds its budget from the wallet, so its budget can't move while
 * that hold is open (turn-on is off on every company today; this keeps the wallet and Google in step later).
 */
export async function changeGoogleBudget(db: SupabaseClient, actorId: string, externalId: string, amountSar: number, options: CampaignOptions = {}) {
  const { deps, object } = await editTarget(db, externalId, options);
  const holds = await db.from('app_ad_holds').select('id').eq('platform', 'google_ads').eq('campaign_ref', String(object.campaign_ref)).eq('status', 'open').limit(1);
  if (holds.error) throw new GoogleCampaignError(503, 'hold_unavailable');
  if ((holds.data ?? []).length) throw new GoogleCampaignError(409, 'budget_hold_open');
  const result = await runEdit(db, actorId, externalId, 'budget', { lifetime_budget: amountSar },
    () => deps.adapter.setLifetimeBudget(externalId, amountSar, editContextOf(db, actorId)), options);
  return { ...result, lifetime_budget: amountSar };
}

export async function addGoogleKeywords(db: SupabaseClient, actorId: string, externalId: string, keywords: { text: string; match_type: 'EXACT' | 'PHRASE' | 'BROAD' }[], options: CampaignOptions = {}) {
  const { deps } = await editTarget(db, externalId, options);
  return runEdit(db, actorId, externalId, 'keyword_add', { keywords },
    () => deps.adapter.addKeywords(externalId, keywords.map(keyword => ({ text: keyword.text, matchType: keyword.match_type })), editContextOf(db, actorId)), options);
}

export async function setGoogleKeywordStatus(db: SupabaseClient, actorId: string, externalId: string, criterionId: string, status: 'ENABLED' | 'PAUSED', options: CampaignOptions = {}) {
  const { deps } = await editTarget(db, externalId, options);
  return runEdit(db, actorId, externalId, status === 'PAUSED' ? 'keyword_pause' : 'keyword_enable', { criterion_id: criterionId, status },
    () => deps.adapter.setKeywordStatus(externalId, criterionId, status, editContextOf(db, actorId)), options);
}

export async function removeGoogleKeyword(db: SupabaseClient, actorId: string, externalId: string, criterionId: string, options: CampaignOptions = {}) {
  const { deps } = await editTarget(db, externalId, options);
  return runEdit(db, actorId, externalId, 'keyword_remove', { criterion_id: criterionId },
    () => deps.adapter.removeKeyword(externalId, criterionId, editContextOf(db, actorId)), options);
}

/** Ad text edit. Google reviews an edited ad again before it can show; the screen says so. */
export async function editGoogleAd(db: SupabaseClient, actorId: string, externalId: string, adId: string, copy: { headlines: string[]; descriptions: string[] }, options: CampaignOptions = {}) {
  const { deps } = await editTarget(db, externalId, options);
  return runEdit(db, actorId, externalId, 'ad_edit', { ad_id: adId, headlines: copy.headlines, descriptions: copy.descriptions },
    () => deps.adapter.updateAd(externalId, adId, copy, editContextOf(db, actorId)), options);
}
