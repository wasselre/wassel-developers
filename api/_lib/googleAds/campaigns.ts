import type { SupabaseClient } from '@supabase/supabase-js';
import { createGoogleAdsAdapter, googleAdsTransport, registryGoogleAccount, type GoogleAdsAdapter, type GoogleTransport } from '../ads/adapters/google.js';
import { permitsAdPlatform } from '../../../src/lib/isolation/adPlatforms.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../socialConnections/index.js';
import { nonNegativeInteger, record, type AdPlatformPermit } from '../ads/adapters/direct.js';
import { beforeActivate, cancelHold, type BillingHold } from '../ads/billing.js';
import { googleCampaignsEnabled, googleWasselBillingEnabled } from '../../../src/lib/isolation/googleAdsWasselPays.js';
import { adsFeeNoticeEnabled } from '../../../src/lib/isolation/adsFeeNotice.js';
import { readFeeNotice, type FeeNoticeState } from '../feeNotice/http.js';
import { googleBillingService } from './billingLink.js';
import { chosenGoogleCustomer, requireChosenGoogleCustomer } from './account.js';
import { syncHold, type SyncOptions } from './spendSync.js';

export const outsideSpendQuery = (now: number) => `SELECT campaign.id, metrics.cost_micros FROM campaign WHERE segments.date BETWEEN '${riyadhDay(now - 29 * 86_400_000)}' AND '${riyadhDay(now)}'`;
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

interface CampaignOptions {
  enabled?: () => boolean;
  adapter?: GoogleAdsAdapter;
  feeEnabled?: () => boolean;
  readFee?: (db: SupabaseClient) => Promise<FeeNoticeState>;
  payerEnabled?: () => boolean;
  requirePayer?: () => Promise<unknown>;
  beforeActivate?: typeof beforeActivate;
  cancelHold?: typeof cancelHold;
  settle?: SyncOptions['settle'];
  close?: SyncOptions['close'];
  transport?: GoogleTransport;
  permit?: AdPlatformPermit;
  now?: () => number;
}

function runtime(options: CampaignOptions) {
  const enabled = options.enabled ?? googleCampaignsEnabled;
  return {
    enabled,
    adapter: options.adapter ?? createGoogleAdsAdapter({ enabled }),
    feeEnabled: options.feeEnabled ?? adsFeeNoticeEnabled,
    readFee: options.readFee ?? ((db: SupabaseClient) => readFeeNotice(db, 'google_ads')),
    payerEnabled: options.payerEnabled ?? googleWasselBillingEnabled,
    before: options.beforeActivate ?? beforeActivate,
    cancel: options.cancelHold ?? cancelHold,
    transport: options.transport ?? googleAdsTransport,
    now: options.now ?? Date.now,
  };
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

export async function assertNoOutsideSpend(db: SupabaseClient, actorId: string, options: CampaignOptions = {}): Promise<void> {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const chosen = requireChosenGoogleCustomer(await chosenGoogleCustomer(db));
  const account = await registryGoogleAccount(chosen.customerId, { db, actorId });
  const own = await db.from('app_ad_platform_objects').select('external_id')
    .eq('platform', 'google_ads').eq('kind', 'campaign').eq('parent', chosen.customerId).not('external_id', 'is', null);
  if (own.error) throw new GoogleCampaignError(503, 'outside_spend_unavailable');
  const ids = new Set((own.data ?? []).map(row => String(row.external_id)));
  const outside: string[] = [];
  let pageToken = '';
  do {
    const url = new URL(`https://googleads.googleapis.com/v26/customers/${chosen.customerId}/googleAds:search`);
    const permit = options.permit ?? ((candidate: URL, method: string, externalId: string) => permitsAdPlatform(candidate, method, {
      operation: 'ads', accountExternalId: externalId,
      permitAccount: (platform, id) => permitsSocialAccount(platform, id, createSocialConnectionRequest(db)),
    }));
    if (!await permit(url, 'POST', chosen.customerId)) throw new GoogleCampaignError(503, 'egress_refused');
    let response;
    try {
      response = await deps.transport({ url: url.href, token: account.token, ...(account.managerId ? { loginCustomerId: account.managerId } : {}),
        body: { query: outsideSpendQuery(deps.now()), ...(pageToken ? { pageToken } : {}) } });
    } catch {
      throw new GoogleCampaignError(503, 'outside_spend_unavailable');
    }
    if (response.status < 200 || response.status >= 300 || response.body === null || record(response.body).error) {
      throw new GoogleCampaignError(503, 'outside_spend_unavailable');
    }
    const rows = record(response.body).results;
    for (const item of Array.isArray(rows) ? rows : []) {
      const row = record(item);
      const id = String(record(row.campaign).id ?? '');
      let cost: number;
      try { cost = nonNegativeInteger(record(row.metrics).costMicros ?? 0, 'Google cost micros'); }
      catch { throw new GoogleCampaignError(503, 'outside_spend_unavailable'); }
      if (!/^\d+$/.test(id)) throw new GoogleCampaignError(503, 'outside_spend_unavailable');
      if (cost > 0 && !ids.has(id)) outside.push(id);
    }
    pageToken = typeof record(response.body).nextPageToken === 'string' ? record(response.body).nextPageToken as string : '';
  } while (pageToken);
  if (outside.length) throw new GoogleCampaignError(409, 'outside_spend', { campaigns: [...new Set(outside)] });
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
  if (!deps.feeEnabled()) throw new GoogleCampaignError(409, 'fee_notice_required');
  const notice = await deps.readFee(db);
  if (!notice.accepted) throw new GoogleCampaignError(409, 'fee_notice_required');
  if (!deps.payerEnabled()) throw new GoogleCampaignError(409, 'wassel_not_payer');
  const requirePayer = options.requirePayer ?? (() => googleBillingService(db, actorId).requirePayer());
  await requirePayer();
  await chosenForObject(db, object);
  await assertNoOutsideSpend(db, actorId, options);
  const held: BillingHold | null = await deps.before(db, {
    platform: 'google_ads', campaignRef: String(object.campaign_ref), lifetimeBudgetSar: Number(object.lifetime_budget),
    endsAt: String(object.ends_at), subject: { kind: 'campaign', subjectRef: String(object.campaign_ref), platform: 'google_ads' },
    externalCampaignId: externalId, connectionMode: 'client_owned', payer: 'wassel',
  });
  if (!held) throw new GoogleCampaignError(503, 'hold_required');
  let changed;
  try {
    changed = await deps.adapter.changeStatus(externalId, { db, actorId, level: 'campaign' }, 'ENABLED');
  } catch (error) {
    await deps.cancel(db, 'google_ads', String(object.campaign_ref));
    throw error;
  }
  if (changed.state === 'failed') {
    await deps.cancel(db, 'google_ads', String(object.campaign_ref));
    throw new GoogleCampaignError(502, 'enable_refused', { hold_released: true });
  }
  if (changed.state === 'unknown') throw new GoogleCampaignError(409, 'enable_unconfirmed', { hold_kept: true });
  return { ...changed, external_id: externalId, hold: { id: held.holdId, amount_held: held.amountHeld } };
}

export async function pauseGoogleCampaign(db: SupabaseClient, actorId: string, externalId: string, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  await chosenForObject(db, object);
  const result = await deps.adapter.pause(externalId, { db, actorId, level: 'campaign' });
  if (result.state !== 'confirmed') throw new GoogleCampaignError(502, 'pause_unconfirmed');
  return { ...result, external_id: externalId };
}

export async function recheckGoogleCampaign(db: SupabaseClient, actorId: string, externalId: string, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  const enableUnconfirmed = object.status === 'enabling' || object.status === 'enable_unclear';
  await chosenForObject(db, object);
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
      } else if (settled === 0) {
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

function riyadhDay(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(timestamp);
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

export async function googleCampaignsView(db: SupabaseClient, actorId: string, options: CampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new GoogleCampaignError(503, 'google_campaigns_disabled');
  const chosen = await chosenGoogleCustomer(db);
  const fee = await deps.readFee(db);
  const billing = (options.payerEnabled ?? googleWasselBillingEnabled)() ? await googleBillingService(db, actorId).current() : null;
  const objects = await db.from('app_ad_platform_objects')
    .select('external_id,parent,campaign_ref,status,lifetime_budget,ends_at,created_at')
    .eq('platform', 'google_ads').eq('kind', 'campaign').order('created_at', { ascending: false }).limit(200);
  if (objects.error) throw new GoogleCampaignError(503, 'campaign_unavailable');
  const rows = objects.data ?? [];
  const refs = rows.map(row => row.campaign_ref);
  const externalIds = rows.map(row => row.external_id).filter((id): id is string => typeof id === 'string');
  const [names, holds, insights] = await Promise.all([
    refs.length ? db.from('mos_campaigns').select('id,name').in('id', refs) : Promise.resolve({ data: [], error: null }),
    refs.length ? db.from('app_ad_holds').select('campaign_ref,amount_held,amount_settled,status,opened_at,ends_at').eq('platform', 'google_ads').in('campaign_ref', refs) : Promise.resolve({ data: [], error: null }),
    externalIds.length ? db.from('app_ad_insights_daily').select('external_id,day,spend,impressions,clicks,currency')
      .eq('platform', 'google_ads').in('external_id', externalIds).gte('day', riyadhDay(deps.now() - 29 * 86_400_000)).lte('day', riyadhDay(deps.now())) : Promise.resolve({ data: [], error: null }),
  ]);
  if (names.error || holds.error || insights.error) throw new GoogleCampaignError(503, 'campaign_unavailable');
  return {
    customer: chosen ? {
      id: chosen.customerId,
      customer_id_dashed: chosen.customerId.length === 10 ? `${chosen.customerId.slice(0, 3)}-${chosen.customerId.slice(3, 6)}-${chosen.customerId.slice(6)}` : chosen.customerId,
      display_name: chosen.displayName, currency: chosen.currency, connected: chosen.connected,
    } : null,
    fee_notice: fee,
    fee_notice_enabled: deps.feeEnabled(),
    billing,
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
