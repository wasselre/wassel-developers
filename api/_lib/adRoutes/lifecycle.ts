import { reportDay, reportNextDay } from '../ads/reportTime.js';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdsAdapter, AdsSpendRow } from '../ads/adapters/types.js';
import { beforeActivate, closeHold, recordDailySpend, requestEarlyClose } from '../ads/billing.js';
import { adsFeeNoticeEnabled } from '../../../src/lib/isolation/adsFeeNotice.js';
import { adsSettlementEnabled } from '../../../src/lib/isolation/adsBilling.js';
import { readFeeNotice } from '../feeNotice/http.js';
import { requireFreshProtection } from '../ads/protection.js';
import { AdRouteError, readableCampaign } from './http.js';
import { storeDailyNumbers } from './view.js';

export type LifecyclePlatform = 'tiktok' | 'snapchat' | 'x';
export type LifecycleAction = 'activate' | 'pause' | 'end' | 'recheck';
export interface LifecycleOptions {
  /** Present on interactive requests; absent only for trusted monitor/settlement jobs. */
  caller?: SupabaseClient;
  enabled: () => boolean;
  activation: () => boolean;
  adapter: AdsAdapter;
  before?: typeof beforeActivate;
  protection?: typeof requireFreshProtection;
  /** Required independently of a client grant before this provider may create Wassel liability. */
  wasselAccess?: (accountId: string) => Promise<void>;
  fee?: typeof readFeeNotice;
  feeEnabled?: () => boolean;
  settle?: typeof recordDailySpend;
  now?: () => number;
}
const ctx = (db: SupabaseClient, actorId: string) => ({ db, actorId, level: 'campaign' as const });

export async function syncLifecycleCampaign(db: SupabaseClient, platform: LifecyclePlatform, id: string, actorId: string, options: LifecycleOptions) {
  if (!options.enabled()) throw new AdRouteError(503,'campaigns_disabled');
  const object = await campaign(db, platform, id);
  if (options.caller) await readableCampaign(options.caller, object.campaign_ref);
  const hold = await db.from('app_ad_holds').select('id,opened_at,status').eq('platform',platform).eq('campaign_ref',object.campaign_ref).eq('external_campaign_id',id).maybeSingle();
  if (hold.error) throw new AdRouteError(503,'hold_unavailable');
  const now = (options.now ?? Date.now)();
  const first = hold.data?.opened_at ? Date.parse(hold.data.opened_at) : now-29*86400000;
  const account = await db.from('app_ad_platform_accounts').select('timezone').eq('platform',platform).eq('external_id',object.parent).maybeSingle();
  if (account.error || !account.data?.timezone) throw new AdRouteError(409,'account_timezone_unavailable');
  const timezone = String(account.data.timezone);
  const today = reportDay(now,timezone);
  const rows: AdsSpendRow[] = [];
  // TikTok limits each read to 30 days. Read the full hold, including historical delayed billing.
  for (let from = reportDay(first,timezone); from <= today; from = reportNextDay(from,30)) {
    const end = reportNextDay(from,29);
    rows.push(...await options.adapter.readSpend(id, { from, to: end < today ? end : today }, ctx(db,actorId)));
  }
  const unique = [...new Map(rows.map(row => [row.day,row])).values()];
  if (unique.some(row => row.currency !== 'SAR') && hold.data?.status === 'open') throw new AdRouteError(409,'currency_not_sar');
  await storeDailyNumbers(db, platform, id, unique);
  if (hold.data?.status === 'open') {
    if (!adsSettlementEnabled() && !options.settle) throw new AdRouteError(503,'settlement_disabled');
    await (options.settle ?? recordDailySpend)(db,hold.data.id,unique.map(row => ({ ...row, externalCampaignId:id })), {
      pause: async external => options.adapter.pause(external,ctx(db,actorId)),
    });
    const closed = await closeHold(db,hold.data.id);
    if (closed.ok === true) await mark(db,platform,id,'ENDED');
    else if (!['early_close_not_due','close_too_early','campaign_end_required'].includes(String(closed.reason))) throw new AdRouteError(503,'settlement_close_failed');
  }
  return { days: unique.length };
}

async function campaign(db: SupabaseClient, platform: LifecyclePlatform, id: string) {
  const result = await db.from('app_ad_platform_objects').select('*').eq('platform',platform).eq('kind','campaign').eq('external_id',id).maybeSingle();
  if (result.error || !result.data?.parent) throw new AdRouteError(404,'campaign_not_found');
  return result.data as { campaign_ref: string; parent: string; lifetime_budget: number; currency: string; ends_at: string | null; status: string };
}
async function mark(db: SupabaseClient, platform: LifecyclePlatform, id: string, status: string) {
  const result = await db.from('app_ad_platform_objects').update({status}).eq('platform',platform).eq('kind','campaign').eq('external_id',id).select('id').maybeSingle();
  if (result.error || !result.data) throw new AdRouteError(503,'campaign_unavailable');
}

/** Permission and caller row access are checked by HTTP and here, before taking the durable operation lease. */
export async function lifecycleCampaign(db: SupabaseClient, caller: SupabaseClient, platform: LifecyclePlatform, id: string, actorId: string, action: LifecycleAction, options: LifecycleOptions) {
  if (!options.enabled()) throw new AdRouteError(503,'campaigns_disabled');
  const beforeLease = await campaign(db,platform,id);
  await readableCampaign(caller,beforeLease.campaign_ref);
  const args = { p_platform:platform,p_id:id,p_lease:randomUUID() };
  const locked = await db.rpc('app_ads_operation_claim',args);
  if (locked.error || locked.data !== true) throw new AdRouteError(409,'operation_in_progress');
  const context = ctx(db,actorId);
  try {
    // Another request may have ended or changed the campaign before we won the
    // lease. REST snapshots are detached; only the state read under our lease counts.
    const object = await campaign(db,platform,id);
    await readableCampaign(caller,object.campaign_ref);
    if (object.status === 'ENDED' && action !== 'recheck') {
      if (action === 'end') return {state:'confirmed',status:'ENDED',already_ended:true};
      throw new AdRouteError(409,'campaign_ended');
    }
    if (action === 'activate') {
      if (!options.activation()) throw new AdRouteError(409,'payment_answer_pending');
      if (object.status === 'ENDED' || object.status === 'ending') throw new AdRouteError(409,'campaign_ended');
      if (!object.ends_at || Date.parse(object.ends_at) <= (options.now ?? Date.now)()) throw new AdRouteError(409,'invalid_schedule');
      const accounts = await db.from('app_ad_platform_accounts').select('currency,test_account,connection_id').eq('platform',platform).eq('external_id',object.parent).maybeSingle();
      if (accounts.error || !accounts.data || accounts.data.currency !== 'SAR' || accounts.data.test_account) throw new AdRouteError(409,'account_not_connected');
      const verified = await db.from('app_ads_billing_verifications').select('payer,stopped_at,removal_confirmed_at').eq('platform',platform).eq('account_id',object.parent).maybeSingle();
      if (verified.error || !verified.data || verified.data.stopped_at || verified.data.removal_confirmed_at) throw new AdRouteError(409,'billing_verification_required');
      if (verified.data.payer === 'wassel') {
        if (!options.wasselAccess) throw new AdRouteError(409, 'provider_billing_pending');
        await options.wasselAccess(object.parent);
      }
      if (!options.adapter.readDelivery) throw new AdRouteError(503,'campaign_delivery_unavailable');
      const observed = await options.adapter.readDelivery(id,context);
      if (!observed.complete || observed.status === 'mixed') throw new AdRouteError(409,'campaign_state_unclear');
      const held = await db.from('app_ad_holds').select('status,early_close_requested_at').eq('platform',platform).eq('campaign_ref',object.campaign_ref).maybeSingle();
      if (held.error) throw new AdRouteError(503,'hold_unavailable');
      if (held.data?.status === 'closed' || held.data?.early_close_requested_at) throw new AdRouteError(409,'campaign_ended');
      if (observed.status === 'active') {
        if (verified.data.payer === 'wassel' && held.data?.status !== 'open') {
          await options.adapter.pause(id,context); throw new AdRouteError(409,'hold_required');
        }
        return {state:'confirmed',already_enabled:true};
      }
      if (verified.data.payer === 'wassel') {
        if (!(options.feeEnabled ?? adsFeeNoticeEnabled)() || !(await (options.fee ?? readFeeNotice)(db,platform)).accepted) throw new AdRouteError(409,'fee_notice_required');
        await (options.protection ?? requireFreshProtection)(db,platform,object.parent);
        if (!options.adapter.protectAccount) throw new AdRouteError(503,'spending_protection_unavailable');
        await options.adapter.protectAccount(object.parent,context);
      }
      const hold = await (options.before ?? beforeActivate)(db, { platform,campaignRef:object.campaign_ref,lifetimeBudgetSar:Number(object.lifetime_budget),endsAt:object.ends_at,
        subject:{kind:'campaign',subjectRef:object.campaign_ref,platform},externalCampaignId:id,connectionMode:'client_owned',payer:verified.data.payer === 'wassel' ? 'wassel' : undefined });
      if (verified.data.payer === 'wassel' && !hold) throw new AdRouteError(503,'hold_required');
      await mark(db,platform,id,'enable_unclear');
      let result;
      try { result = await options.adapter.activate(id,context); }
      catch { throw new AdRouteError(409,'enable_unconfirmed',{hold_kept:!!hold}); }
      if (result.state !== 'confirmed') throw new AdRouteError(409,'enable_unconfirmed',{hold_kept:!!hold});
      return {state:'confirmed',hold_kept:!!hold};
    }
    if (action === 'pause' || action === 'end') {
      const result = await options.adapter.pause(id,context);
      if (result.state !== 'confirmed') throw new AdRouteError(409,'pause_unconfirmed',{hold_kept:true});
      if (action === 'pause') { await mark(db,platform,id,object.status === 'ending' ? 'ending' : platform === 'tiktok' ? 'DISABLE' : 'PAUSED'); return {state:'confirmed'}; }
      const hold = await db.from('app_ad_holds').select('id,status').eq('platform',platform).eq('campaign_ref',object.campaign_ref).maybeSingle();
      if (hold.error) throw new AdRouteError(503,'hold_unavailable');
      if (hold.data?.status === 'open') {
        const requested = await requestEarlyClose(db,hold.data.id);
        if (requested.ok !== true) throw new AdRouteError(503,'early_close_failed');
        await mark(db,platform,id,'ending');
        await syncLifecycleCampaign(db,platform,id,actorId,options);
        return {state:'confirmed',status:'ending',hold_kept:true};
      }
      await mark(db,platform,id,'ENDED'); return {state:'confirmed',status:'ENDED'};
    }
    if (!options.adapter.readDelivery) throw new AdRouteError(503,'campaign_delivery_unavailable');
    const state = await options.adapter.readDelivery(id,context);
    if (object.status === 'ending' || object.status === 'ENDED') await mark(db,platform,id,object.status);
    await syncLifecycleCampaign(db,platform,id,actorId,options);
    return {state:'confirmed',delivery:state};
  } finally {
    // Failure to release blocks another operation until expiry, never another provider write.
    await db.rpc('app_ads_operation_finish',args);
  }
}
