import { googleBillingService } from '../googleAds/billingLink.js';
import { linkedinBillingService } from '../linkedinAds/billingAdmin.js';
import { xLifecycleOptions } from '../xAds/campaigns.js';
import { tiktokLifecycleOptions } from '../tiktokAds/campaigns.js';
import { snapchatLifecycleOptions } from '../snapchatAds/campaigns.js';
import { syncLifecycleCampaign } from '../adRoutes/lifecycle.js';
import { defaultDirectTransport, type DirectTransportRequest } from './adapters/direct.js';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adsMonitorEnabled, adsSettlementEnabled } from '../../../src/lib/isolation/adsBilling.js';
import { deploymentBound } from '../../../src/lib/isolation/policy.js';
import { makeServiceClient } from '../serviceClient.js';
import { requireModule } from '../modules.js';
import { googleAdsTransport, createGoogleAdsAdapter } from './adapters/google.js';
import { linkedinTransport } from '../linkedinAds/transport.js';
import { createLinkedinAdsAdapter } from './adapters/linkedin.js';
import { pauseEnabledOutsideCampaigns } from '../googleAds/outsideSpend.js';
import { checkLinkedinOutsideSpend,pauseEnabledLinkedinOutsideCampaigns } from '../linkedinAds/outsideSpend.js';
import { syncHold } from '../googleAds/spendSync.js';
import { syncLinkedinHold } from '../linkedinAds/spendSync.js';
import { closeDueHolds } from './billing.js';

export interface MonitorTarget { platform: string; account_id: string; stopped: boolean; settle_only?:boolean }
export interface MonitorOptions {
  enabled?: () => boolean;
  now?: () => number;
  signal?: AbortSignal;
  checkAccount?: (db: SupabaseClient, target: MonitorTarget, signal: AbortSignal) => Promise<void>;
}
const ACTOR = 'ads-monitor';
// Provider error text can contain credentials even when it happens to look like an identifier.
const SAFE_MONITOR_ERRORS = new Set(['outside_pause_unconfirmed','account_read_failed','settlement_disabled','settlement_close_failed','stop_pause_unconfirmed','campaign_configuration_changed','billing_check_unconfirmed','account_monitor_not_available','hold_unavailable','account_timezone_unavailable']);

async function pages(db: SupabaseClient, table: string, columns: string, filters: Record<string, string>, signal: AbortSignal) {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 200) {
    signal.throwIfAborted();
    let query = db.from(table).select(columns);
    for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
    const { data, error } = await query.order(table === 'app_ad_holds' ? 'id' : 'request_key').range(offset, offset + 199).abortSignal(signal);
    if (error) throw new Error('account_read_failed');
    rows.push(...(data ?? []) as unknown as Record<string, unknown>[]);
    if ((data ?? []).length < 200) return rows;
  }
}

/** One account is healthy only after outside campaigns and every open hold were checked. */
export async function checkMonitoredAccount(db: SupabaseClient, target: MonitorTarget, signal: AbortSignal): Promise<void> {
  const { platform, account_id: accountId } = target;
  let settlingOnly=target.settle_only===true;
  const objects = await pages(db, 'app_ad_platform_objects', 'request_key,external_id', { platform, kind: 'campaign', parent: accountId }, signal);
  const own = new Set(objects.map(row => String(row.external_id)));
  const holds = (await pages(db, 'app_ad_holds', 'id,external_campaign_id,opened_at,status', { platform, status: 'open' }, signal))
    .filter(hold => own.has(String(hold.external_campaign_id)));
  const protectedCampaignIds = new Set(holds.map(hold => String(hold.external_campaign_id)));
  const googleOptions = { transport: (request: Parameters<typeof googleAdsTransport>[0]) => {
    signal.throwIfAborted(); return googleAdsTransport({ ...request, signal });
  } };
  const linkedinOptions = { transport: (request: Parameters<typeof linkedinTransport>[0]) => {
    signal.throwIfAborted(); return linkedinTransport({ ...request, signal });
  } };
  if (platform === 'google_ads') {
    const billing=await googleBillingService(db,ACTOR,{targetCustomer:accountId,...googleOptions}).recheck(true);
    if (!['approved','stop_requested','cancelled','none'].includes(billing.billing_status)) throw new Error('billing_check_unconfirmed');
    settlingOnly=!!billing.removal_confirmed_at;
    if(!settlingOnly){
      const events=await pauseEnabledOutsideCampaigns(db,ACTOR,accountId,{...googleOptions,protectedCampaignIds});
      if(events.some(event=>!event.paused))throw new Error('outside_pause_unconfirmed');
    }
  } else if (platform === 'linkedin') {
    const billing=await linkedinBillingService(db,ACTOR,linkedinOptions).check(accountId);
    if (billing.status === 'unreadable' || billing.last_read === 'unreadable') throw new Error('billing_check_unconfirmed');
    settlingOnly=!!billing.removed_confirmed_at;
    if(!settlingOnly){
      const active=await pauseEnabledLinkedinOutsideCampaigns(db,accountId,{...linkedinOptions,protectedCampaignIds},target.stopped);
      if(active.some(event=>!event.paused))throw new Error('outside_pause_unconfirmed');
      const events=await checkLinkedinOutsideSpend(db,accountId,'pause',linkedinOptions);
      if(events.some(event=>!event.paused))throw new Error('outside_pause_unconfirmed');
    }
  } else if (platform === 'tiktok' || platform === 'snapchat' || platform === 'x') {
    const transport = (request: DirectTransportRequest) => { signal.throwIfAborted(); return defaultDirectTransport({...request,signal}); };
    const options = platform === 'tiktok' ? tiktokLifecycleOptions(db,{transport}) : platform === 'snapchat' ? snapchatLifecycleOptions(db,{transport}) : xLifecycleOptions(db,{signal});
    if (!options.adapter.protectAccount) throw new Error('account_monitor_not_available');
    await options.adapter.protectAccount(accountId,{db,actorId:ACTOR,level:'campaign'},target.stopped);
    if (holds.length && !adsSettlementEnabled()) throw new Error('settlement_disabled');
    for (const hold of holds.filter(row=>own.has(String(row.external_campaign_id)))) {
      signal.throwIfAborted();
      const id=String(hold.external_campaign_id);
      try { await options.adapter.readDelivery!(id,{db,actorId:ACTOR,level:'campaign'}); }
      catch { await options.adapter.pause(id,{db,actorId:ACTOR,level:'campaign'}); throw new Error('campaign_configuration_changed'); }
      await syncLifecycleCampaign(db,platform,id,ACTOR,options);
    }
    return;
  } else {
    // New providers must supply an account-wide protection implementation before activation.
    throw new Error('account_monitor_not_available');
  }
  if (holds.length && !adsSettlementEnabled()) throw new Error('settlement_disabled');
  const google = createGoogleAdsAdapter(googleOptions);
  const linkedin = createLinkedinAdsAdapter(linkedinOptions);
  if (target.stopped && !settlingOnly) {
    for (const object of objects) {
      signal.throwIfAborted();
      const result = await (platform === 'google_ads' ? google : linkedin).pause(String(object.external_id), { db, actorId: ACTOR, level: 'campaign' });
      if (result.state !== 'confirmed') throw new Error('stop_pause_unconfirmed');
    }
  }
  for (const hold of holds) {
    signal.throwIfAborted();
    const row = { id: String(hold.id), external_campaign_id: String(hold.external_campaign_id), opened_at: String(hold.opened_at), status: String(hold.status) };
    if (platform === 'google_ads') await syncHold(db, ACTOR, row, { ...googleOptions, adapter: google, fromHoldStart: true, close: async () => [] });
    else await syncLinkedinHold(db, ACTOR, row, { ...linkedinOptions, adapter: linkedin, fromHoldStart: true, close: async () => [] });
  }
  // Provider reads above cover the whole hold window. Do not launch another unbounded read.
  for (let offset = 0; offset < holds.length; offset += 200) {
    signal.throwIfAborted();
    const closed = await closeDueHolds(db, Date.now(), true, { holdIds: holds.slice(offset, offset + 200).map(hold => String(hold.id)),
      syncGoogleHold: async () => undefined, syncLinkedinHold: async () => undefined });
    if (closed.some(hold => !hold.ok)) throw new Error('settlement_close_failed');
  }
}

export async function runAdsMonitor(db: SupabaseClient, options: MonitorOptions = {}) {
  if (!(options.enabled ?? adsMonitorEnabled)()) return { skipped: 'disabled', checked: 0, failed: 0 };
  const signal = options.signal ?? AbortSignal.timeout(48_000);
  const { data, error } = await db.rpc('app_ads_monitor_targets');
  if (error || !Array.isArray(data)) throw new Error('monitor_inventory_unavailable');
  let checked = 0, failed = 0;
  for (const target of data as MonitorTarget[]) {
    if (signal.aborted) break;
    const lease = randomUUID();
    const args = { p_platform: target.platform, p_account: target.account_id, p_lease: lease };
    const claimed = await db.rpc('app_ads_monitor_claim', args);
    if (claimed.error) throw new Error('monitor_lease_unavailable');
    if (claimed.data !== true) continue;
    let failure: string | null = null;
    try {
      await (options.checkAccount ?? checkMonitoredAccount)(db, target, signal);
      signal.throwIfAborted();
      checked++;
    } catch (error) {
      failure = error instanceof Error && SAFE_MONITOR_ERRORS.has(error.message) ? error.message : 'account_check_failed';
      failed++;
    }
    const finished = await db.rpc('app_ads_monitor_finish', { ...args, p_error: failure });
    if (finished.error || finished.data !== true) throw new Error('monitor_lease_lost');
  }
  return { checked, failed };
}

export interface MonitorHttpOptions extends MonitorOptions {
  secret?: () => string | undefined;
  module?: typeof requireModule;
  bound?: () => boolean;
  database?: () => SupabaseClient | null;
}
export async function adsMonitorHttp(req: Request, options: MonitorHttpOptions = {}): Promise<Response> {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!(options.enabled ?? adsMonitorEnabled)() || !(options.bound ?? deploymentBound)()) return reply({ code: 'CAPABILITY_DISABLED' }, 503);
  const url = new URL(req.url);
  if (req.method !== 'POST' || url.pathname !== '/api/cron/ads' || url.search !== '') return reply({ code: 'invalid_request' }, 400);
  const secret = (options.secret ?? (() => process.env.ADS_MONITOR_SECRET))();
  const presented = req.headers.get('authorization');
  const expected = secret && secret.length >= 32 ? `Bearer ${secret}` : null;
  if (!expected || !presented || Buffer.byteLength(expected) !== Buffer.byteLength(presented)
    || !timingSafeEqual(Buffer.from(expected), Buffer.from(presented))) return reply({ code: 'unauthorized' }, 401);
  const gate = await (options.module ?? requireModule)('paid_ads');
  if (!gate.ok) return reply({ code: gate.code }, gate.status);
  const db = (options.database ?? (() => makeServiceClient('api:ads-monitor')))();
  if (!db) return reply({ code: 'not_configured' }, 503);
  try { return reply(await runAdsMonitor(db, options)); }
  catch { return reply({ code: 'monitor_failed' }, 503); }
}
