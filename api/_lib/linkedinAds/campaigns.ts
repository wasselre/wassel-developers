import { requireFreshProtection } from '../ads/protection.js';
// B14 LinkedIn: create paused, turn on with the wallet hold, pause, end early, recheck and the campaign view.
// Same order and safety rules as api/_lib/googleAds/campaigns.ts (docs/marketing/wassel-pays.md).
import type { SupabaseClient } from '@supabase/supabase-js';
import { createLinkedinAdsAdapter, type LinkedinAdsAdapter } from '../ads/adapters/linkedin.js';
import { beforeActivate, cancelHold, requestEarlyClose, type BillingHold } from '../ads/billing.js';
import { linkedinCampaignsEnabled, linkedinWasselBillingEnabled } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { adsFeeNoticeEnabled } from '../../../src/lib/isolation/adsFeeNotice.js';
import { readFeeNotice, type FeeNoticeState } from '../feeNotice/http.js';
import { chosenAccountPermit, chosenLinkedinAccount, clientToken, requireChosenLinkedinAccount } from './account.js';
import { linkedinBillingService } from './billingAdmin.js';
import { checkLinkedinOutsideSpend, type LinkedinOutsideOptions } from './outsideSpend.js';
import { syncLinkedinHold, type LinkedinSyncOptions } from './spendSync.js';
import { LINKEDIN_API, linkedinSend, linkedinTransport, record, utcDay, type LinkedinPermit, type LinkedinTransport } from './transport.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class LinkedinCampaignError extends Error {
  constructor(readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code);
    this.name = 'LinkedinCampaignError';
  }
}

export interface CreateLinkedinCampaignInput {
  campaign_id: string;
  lifetime_budget: number;
  start_ms: number;
  end_ms: number;
  locale: 'ar' | 'en';
  location_urns: string[];
  post_urn: string;
}

export interface LinkedinCampaignOptions extends LinkedinOutsideOptions {
  enabled?: () => boolean;
  protection?: typeof requireFreshProtection;
  adapter?: LinkedinAdsAdapter;
  feeEnabled?: () => boolean;
  readFee?: (db: SupabaseClient) => Promise<FeeNoticeState>;
  payerEnabled?: () => boolean;
  requireBillingAdmin?: () => Promise<unknown>;
  beforeActivate?: typeof beforeActivate;
  cancelHold?: typeof cancelHold;
  requestEarlyClose?: typeof requestEarlyClose;
  settle?: LinkedinSyncOptions['settle'];
  close?: LinkedinSyncOptions['close'];
  outsideCheck?: typeof checkLinkedinOutsideSpend;
  billingView?: () => Promise<unknown>;
}

function runtime(options: LinkedinCampaignOptions) {
  const enabled = options.enabled ?? linkedinCampaignsEnabled;
  return {
    enabled,
    adapter: options.adapter ?? createLinkedinAdsAdapter({ enabled }),
    feeEnabled: options.feeEnabled ?? adsFeeNoticeEnabled,
    readFee: options.readFee ?? ((db: SupabaseClient) => readFeeNotice(db, 'linkedin')),
    payerEnabled: options.payerEnabled ?? linkedinWasselBillingEnabled,
    before: options.beforeActivate ?? beforeActivate,
    cancel: options.cancelHold ?? cancelHold,
    requestEarlyClose: options.requestEarlyClose ?? requestEarlyClose,
    outside: options.outsideCheck ?? checkLinkedinOutsideSpend,
    now: options.now ?? Date.now,
  };
}

async function campaignObject(db: SupabaseClient, externalId: string): Promise<Record<string, unknown>> {
  const { data, error } = await db.from('app_ad_platform_objects')
    .select('external_id,parent,campaign_ref,status,lifetime_budget,currency,ends_at,request_key')
    .eq('platform', 'linkedin').eq('kind', 'campaign').eq('external_id', externalId).maybeSingle();
  if (error) throw new LinkedinCampaignError(503, 'campaign_unavailable');
  const object = record(data);
  if (!object.external_id || typeof object.parent !== 'string' || typeof object.campaign_ref !== 'string'
    || object.currency !== 'SAR' || !Number.isFinite(Number(object.lifetime_budget)) || typeof object.ends_at !== 'string') {
    throw new LinkedinCampaignError(404, 'campaign_not_found');
  }
  return object;
}

async function setCampaignStatus(db: SupabaseClient, requestKey: string, status: 'ending' | 'ENDED'): Promise<void> {
  const { data, error } = await db.from('app_ad_platform_objects').update({ status }).eq('request_key', requestKey).select('request_key').maybeSingle();
  if (error || !data) throw new LinkedinCampaignError(503, 'campaign_unavailable', { hold_kept: true });
}

const LIVE = ['PAUSED', 'ENABLED', 'enabling', 'enable_unclear', 'ending'];

/**
 * Which create attempt a new request for this Wassel campaign belongs to. One live LinkedIn campaign per Wassel
 * campaign: a live one answers already_created. An unclear step keeps its attempt (nothing is resent). A definite
 * refusal, or a campaign that has ended, starts a fresh attempt with new checkpoint keys.
 */
export async function nextLinkedinAttempt(db: SupabaseClient, campaignRef: string, now: number): Promise<{ attempt: number; superseded: string[] }> {
  const { data, error } = await db.from('app_ad_platform_objects').select('request_key,kind,status,external_id,ends_at')
    .eq('platform', 'linkedin').eq('campaign_ref', campaignRef);
  if (error) throw new LinkedinCampaignError(503, 'campaign_unavailable');
  const escaped = campaignRef.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^linkedin:${escaped}(?::a(\\d+))?:(campaign_group|campaign|creative)$`);
  const attempts = new Map<number, Record<string, Record<string, unknown>>>();
  for (const row of data ?? []) {
    const match = String(row.request_key ?? '').match(pattern);
    if (!match) continue;
    const attempt = Number(match[1] ?? 0);
    attempts.set(attempt, { ...(attempts.get(attempt) ?? {}), [match[2]!]: row as Record<string, unknown> });
  }
  if (!attempts.size) return { attempt: 0, superseded: [] };
  const latest = Math.max(...attempts.keys());
  const steps = attempts.get(latest)!;
  const all = Object.values(steps);
  if (all.some(row => row.status === 'uncertain' || row.status === 'creating')) return { attempt: latest, superseded: [] };
  const campaign = steps.campaign;
  if (all.some(row => row.status === 'refused')) {
    return { attempt: latest + 1, superseded: campaign?.request_key ? [String(campaign.request_key)] : [] };
  }
  const ended = campaign && (campaign.status === 'ENDED' || campaign.status === 'superseded'
    || (campaign.status === 'PAUSED' && typeof campaign.ends_at === 'string' && Date.parse(campaign.ends_at) <= now));
  if (ended) return { attempt: latest + 1, superseded: [] };
  if (campaign && LIVE.includes(String(campaign.status)) && steps.creative?.external_id) {
    throw new LinkedinCampaignError(409, 'already_created');
  }
  return { attempt: latest, superseded: [] };
}

export async function createPausedLinkedinCampaign(db: SupabaseClient, caller: SupabaseClient, actorId: string, input: CreateLinkedinCampaignInput, options: LinkedinCampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new LinkedinCampaignError(503, 'linkedin_campaigns_disabled');
  const readable = await caller.from('mos_campaigns').select('id,name,archived_at').eq('id', input.campaign_id).is('archived_at', null).maybeSingle();
  if (readable.error) throw new LinkedinCampaignError(503, 'campaign_unavailable');
  const local = record(readable.data);
  if (!UUID.test(input.campaign_id) || typeof local.name !== 'string') throw new LinkedinCampaignError(403, 'campaign_not_readable');
  const chosen = requireChosenLinkedinAccount(await chosenLinkedinAccount(db));
  // A live LinkedIn campaign answers already_created first (it can still be turned on or ended).
  let next;
  try { next = await nextLinkedinAttempt(db, input.campaign_id, deps.now()); }
  catch (error) {
    if (error instanceof LinkedinCampaignError && error.code === 'already_created') throw new LinkedinCampaignError(409, 'already_created', { name: local.name });
    throw error;
  }
  // Wallet holds are one per (platform, Wassel campaign). Once a hold was ever opened for this Wassel campaign
  // on LinkedIn (open, closed or cancelled), a new LinkedIn campaign could never turn on: refuse before LinkedIn.
  const { data: holds, error: holdError } = await db.from('app_ad_holds').select('id')
    .eq('platform', 'linkedin').eq('campaign_ref', input.campaign_id).limit(1);
  if (holdError) throw new LinkedinCampaignError(503, 'hold_unavailable');
  if ((holds ?? []).length) throw new LinkedinCampaignError(409, 'campaign_used', { name: local.name });
  // A refused attempt may have left a DRAFT campaign at LinkedIn; it never serves and leaves the list.
  for (const key of next.superseded) {
    const { error } = await db.from('app_ad_platform_objects').update({ status: 'superseded' }).eq('request_key', key);
    if (error) throw new LinkedinCampaignError(503, 'campaign_unavailable');
  }
  return deps.adapter.createPaused({
    campaignRef: input.campaign_id,
    name: local.name,
    settings: {
      ad_account_id: chosen.adAccountId, currency: chosen.currency, lifetime_budget: input.lifetime_budget,
      start_ms: input.start_ms, end_ms: input.end_ms, locale: input.locale, location_urns: input.location_urns, post_urn: input.post_urn,
      attempt: next.attempt,
    },
  }, { db, actorId, level: 'campaign' });
}

export async function activateLinkedinCampaign(db: SupabaseClient, actorId: string, externalId: string, options: LinkedinCampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new LinkedinCampaignError(503, 'linkedin_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  if (object.status === 'ENABLED') return { state: 'confirmed', external_id: externalId, already_enabled: true };
  if (object.status !== 'PAUSED') throw new LinkedinCampaignError(409, 'campaign_state_unclear');
  if (!deps.feeEnabled()) throw new LinkedinCampaignError(409, 'fee_notice_required');
  if (!(await deps.readFee(db)).accepted) throw new LinkedinCampaignError(409, 'fee_notice_required');
  if (!deps.payerEnabled()) throw new LinkedinCampaignError(409, 'wassel_not_billing_admin');
  await (options.requireBillingAdmin ?? (() => linkedinBillingService(db, actorId, options).requireWassel()))();
  const chosen = requireChosenLinkedinAccount(await chosenLinkedinAccount(db));
  if (chosen.adAccountId !== object.parent) throw new LinkedinCampaignError(409, 'account_not_connected');
  await deps.outside(db, chosen.adAccountId, 'refuse', options);
  await (options.protection ?? requireFreshProtection)(db, 'linkedin', String(object.parent));
  const held: BillingHold | null = await deps.before(db, {
    platform: 'linkedin', campaignRef: String(object.campaign_ref), lifetimeBudgetSar: Number(object.lifetime_budget),
    endsAt: String(object.ends_at), subject: { kind: 'campaign', subjectRef: String(object.campaign_ref), platform: 'linkedin' },
    externalCampaignId: externalId, connectionMode: 'client_owned', payer: 'wassel',
  });
  if (!held) throw new LinkedinCampaignError(503, 'hold_required');
  let changed;
  try {
    changed = await deps.adapter.changeStatus(externalId, { db, actorId, level: 'campaign' }, 'ENABLED');
  } catch {
    // A thrown transport may have sent the write. Only an explicit provider refusal releases money.
    throw new LinkedinCampaignError(409, 'enable_unconfirmed', { hold_released: false, hold_kept: true });
  }
  if (changed.state === 'failed') {
    const cancelled = await deps.cancel(db, 'linkedin', String(object.campaign_ref));
    const released = cancelled?.ok === true;
    throw new LinkedinCampaignError(502, 'enable_refused', { hold_released: released, hold_kept: !released });
  }
  if (changed.state === 'unknown') throw new LinkedinCampaignError(409, 'enable_unconfirmed', { hold_released: false, hold_kept: true });
  return { ...changed, external_id: externalId, hold: { id: held.holdId, amount_held: held.amountHeld } };
}

export async function pauseLinkedinCampaign(db: SupabaseClient, actorId: string, externalId: string, options: LinkedinCampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new LinkedinCampaignError(503, 'linkedin_campaigns_disabled');
  await campaignObject(db, externalId);
  const result = await deps.adapter.pause(externalId, { db, actorId, level: 'campaign' });
  if (result.state !== 'confirmed') throw new LinkedinCampaignError(502, 'pause_unconfirmed');
  return { ...result, external_id: externalId };
}

export async function endLinkedinCampaign(db: SupabaseClient, actorId: string, externalId: string, options: LinkedinCampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new LinkedinCampaignError(503, 'linkedin_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  if (object.status === 'ENDED') return { state: 'confirmed', status: 'ENDED', external_id: externalId, already_ended: true };
  if (!['PAUSED', 'ENABLED', 'ending'].includes(String(object.status))) throw new LinkedinCampaignError(409, 'campaign_state_unclear', { hold_kept: true });
  const paused = await deps.adapter.pause(externalId, { db, actorId, level: 'campaign' });
  if (paused.state !== 'confirmed') throw new LinkedinCampaignError(409, 'pause_unconfirmed', { hold_kept: true });
  try {
    const { data: hold, error } = await db.from('app_ad_holds').select('id,external_campaign_id,opened_at,status')
      .eq('platform', 'linkedin').eq('campaign_ref', String(object.campaign_ref)).eq('external_campaign_id', externalId).maybeSingle();
    if (error) throw new LinkedinCampaignError(503, 'hold_unavailable', { hold_kept: true });
    if (!hold) {
      await setCampaignStatus(db, String(object.request_key), 'ENDED');
      return { state: 'confirmed', status: 'ENDED', external_id: externalId, hold_closed: false };
    }
    if (hold.status === 'open') {
      const marked = await deps.requestEarlyClose(db, String(hold.id));
      if (marked.ok !== true) throw new LinkedinCampaignError(503, 'early_close_failed', { hold_kept: true });
      await syncLinkedinHold(db, actorId, hold, { ...options, fromHoldStart: true, checkOutside: true, close: async () => [] });
      await setCampaignStatus(db, String(object.request_key), 'ending');
      return { state: 'confirmed', status: 'ending', external_id: externalId, hold_closed: false };
    }
    await setCampaignStatus(db, String(object.request_key), 'ENDED');
    return { state: 'confirmed', status: 'ENDED', external_id: externalId, hold_closed: true, released_sar: 0 };
  } catch (error) {
    try { await setCampaignStatus(db, String(object.request_key), 'ending'); } catch { /* The original failure stays authoritative. */ }
    throw error;
  }
}

export async function recheckLinkedinCampaign(db: SupabaseClient, actorId: string, externalId: string, options: LinkedinCampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new LinkedinCampaignError(503, 'linkedin_campaigns_disabled');
  const object = await campaignObject(db, externalId);
  const enableUnconfirmed = object.status === 'enabling' || object.status === 'enable_unclear';
  const result = await deps.adapter.readStatus(externalId, { db, actorId, level: 'campaign' });
  if (result.state !== 'confirmed') return { state: 'unknown' as const, external_id: externalId, detail: result.detail };
  let holdReleased = false;
  let holdKept = false;
  if (enableUnconfirmed && result.status === 'PAUSED') {
    const { data: hold, error } = await db.from('app_ad_holds').select('id,external_campaign_id,opened_at,status,amount_settled')
      .eq('platform', 'linkedin').eq('campaign_ref', String(object.campaign_ref)).eq('external_campaign_id', externalId).maybeSingle();
    const settled = Number(hold?.amount_settled ?? 0);
    if (error || !Number.isFinite(settled) || settled < 0) throw new LinkedinCampaignError(503, 'hold_unavailable');
    if (hold?.status === 'open') {
      const synced = await syncLinkedinHold(db, actorId, hold, { ...options, fromHoldStart: true, skipZeroSettlement: true });
      if (synced.rows.some(row => row.spend > 0)) holdKept = true;
      else if (settled === 0 && Date.parse(hold.opened_at) <= deps.now() - 3 * 60 * 60 * 1000) {
        const cancelled = await deps.cancel(db, 'linkedin', String(object.campaign_ref));
        holdReleased = cancelled?.ok === true;
        holdKept = !holdReleased;
      } else holdKept = true;
    }
  }
  return { ...result, external_id: externalId, hold_released: holdReleased, hold_kept: holdKept };
}

/** Location typeahead (adTargetingEntities q=typeahead, Bing geo URNs). LinkedIn asks for a search box, not a list. */
export async function searchLinkedinLocations(db: SupabaseClient, query: string, options: { transport?: LinkedinTransport; permit?: LinkedinPermit; enabled?: () => boolean } = {}) {
  if (!(options.enabled ?? linkedinCampaignsEnabled)()) throw new LinkedinCampaignError(503, 'linkedin_campaigns_disabled');
  const chosen = requireChosenLinkedinAccount(await chosenLinkedinAccount(db), false);
  const token = await clientToken(db, chosen);
  const url = `${LINKEDIN_API}/adTargetingEntities?q=typeahead&facet=${encodeURIComponent('urn:li:adTargetingFacet:locations')}`
    + `&query=${encodeURIComponent(query)}&queryVersion=QUERY_USES_URNS&locale.language=en&locale.country=US`;
  let response;
  try { response = await linkedinSend(options.transport ?? linkedinTransport, options.permit ?? chosenAccountPermit(db), { method: 'GET', url, token }, chosen.adAccountId); }
  catch { throw new LinkedinCampaignError(503, 'linkedin_unavailable'); }
  const elements = Array.isArray(record(response.body).elements) ? record(response.body).elements as unknown[] : [];
  return {
    locations: elements.map(record).filter(item => typeof item.urn === 'string' && /^urn:li:geo:\d{1,20}$/.test(item.urn) && typeof item.name === 'string')
      .slice(0, 20).map(item => ({ urn: String(item.urn), name: String(item.name).slice(0, 200) })),
  };
}

export async function linkedinCampaignsView(db: SupabaseClient, actorId: string, options: LinkedinCampaignOptions = {}) {
  const deps = runtime(options);
  if (!deps.enabled()) throw new LinkedinCampaignError(503, 'linkedin_campaigns_disabled');
  const chosen = await chosenLinkedinAccount(db);
  const fee = await deps.readFee(db);
  const billing = chosen ? await linkedinBillingService(db, actorId, options).current(chosen.adAccountId) : null;
  const objects = await db.from('app_ad_platform_objects')
    .select('external_id,parent,campaign_ref,status,lifetime_budget,ends_at,created_at')
    .eq('platform', 'linkedin').eq('kind', 'campaign').order('created_at', { ascending: false }).limit(200);
  if (objects.error) throw new LinkedinCampaignError(503, 'campaign_unavailable');
  const rows = (objects.data ?? []).filter(row => typeof row.external_id === 'string' && !['superseded', 'refused'].includes(String(row.status)));
  const refs = rows.map(row => row.campaign_ref);
  const externalIds = rows.map(row => row.external_id as string);
  const [names, holds, insights, outside] = await Promise.all([
    refs.length ? db.from('mos_campaigns').select('id,name').in('id', refs) : Promise.resolve({ data: [], error: null }),
    refs.length ? db.from('app_ad_holds').select('campaign_ref,amount_held,amount_settled,status').eq('platform', 'linkedin').in('campaign_ref', refs) : Promise.resolve({ data: [], error: null }),
    externalIds.length ? db.from('app_ad_insights_daily').select('external_id,day,spend,impressions,clicks')
      .eq('platform', 'linkedin').in('external_id', externalIds).gte('day', utcDay(deps.now() - 29 * 86_400_000)).lte('day', utcDay(deps.now())) : Promise.resolve({ data: [], error: null }),
    chosen ? db.from('app_linkedin_ads_outside_spend_events').select('campaign_name,cost,window_from,window_to,clears_on,paused,detail,created_at')
      .eq('ad_account_id', chosen.adAccountId).order('created_at', { ascending: false }).limit(50) : Promise.resolve({ data: [], error: null }),
  ]);
  if (names.error || holds.error || insights.error || outside.error) throw new LinkedinCampaignError(503, 'campaign_unavailable');
  return {
    account: chosen ? {
      ad_account_id: chosen.adAccountId, name: chosen.name, currency: chosen.currency, status: chosen.status,
      connected: chosen.connected, ads_scopes: chosen.adsScopes,
    } : null,
    fee_notice: fee,
    fee_notice_enabled: deps.feeEnabled(),
    billing_enabled: deps.payerEnabled(),
    billing_admin: billing,
    outside_spend_events: outside.data ?? [],
    campaigns: rows.map(row => {
      const days = (insights.data ?? []).filter(item => item.external_id === row.external_id);
      const hold = (holds.data ?? []).find(item => item.campaign_ref === row.campaign_ref) ?? null;
      return {
        external_id: row.external_id, campaign_id: row.campaign_ref,
        name: (names.data ?? []).find(item => item.id === row.campaign_ref)?.name ?? row.campaign_ref,
        status: row.status, lifetime_budget: Number(row.lifetime_budget), ends_at: row.ends_at,
        hold: hold ? { amount_held: Number(hold.amount_held), amount_settled: Number(hold.amount_settled), status: hold.status } : null,
        linkedin_cost: Math.round(days.reduce((sum, day) => sum + Number(day.spend), 0) * 100) / 100,
        impressions: days.reduce((sum, day) => sum + Number(day.impressions), 0),
        clicks: days.reduce((sum, day) => sum + Number(day.clicks), 0),
      };
    }),
  };
}
