import type { SupabaseClient } from '@supabase/supabase-js';
import { AdRouteError, externalId, text } from './http.js';
import type { LifecyclePlatform } from './lifecycle.js';

export async function platformBillingView(db: SupabaseClient, platform: LifecyclePlatform) {
  const [billing, monitor] = await Promise.all([
    db.from('app_ads_billing_verifications').select('account_id,payer,verified_at,verification_ref,stopped_at,removal_confirmed_at').eq('platform',platform),
    db.from('app_ads_monitor_accounts').select('account_id,last_attempt_at,last_success_at,last_error').eq('platform',platform),
  ]);
  if (billing.error || monitor.error) throw new AdRouteError(503,'billing_unavailable');
  return { accounts: billing.data ?? [], protection: monitor.data ?? [] };
}

/** Record a real billing arrangement, never infer it from an OAuth token or ad-account access. */
export async function platformBillingAction(db: SupabaseClient, platform: LifecyclePlatform, actorId: string,
  action: 'verify' | 'stop' | 'removed', input: { account_id: unknown; payer?: unknown; reference?: unknown }) {
  const accountId = externalId(input.account_id);
  if (action === 'verify') {
    if (!['client','wassel'].includes(String(input.payer))) throw new AdRouteError(400,'invalid_request');
    // Provider approval must define independently renewable payer access first. A manual proof cannot supply it.
    if (input.payer === 'wassel') throw new AdRouteError(409,'provider_billing_pending');
    const reference = text(input.reference,200);
    if (reference.length < 8) throw new AdRouteError(400,'billing_reference_required');
    const account = await db.from('app_ad_platform_accounts').select('currency,test_account').eq('platform',platform).eq('external_id',accountId).maybeSingle();
    if (account.error || account.data?.currency !== 'SAR' || account.data.test_account) throw new AdRouteError(409,'account_not_connected');
    // Use one SQL transaction for proof, current state and any unsettled holds.
    const result = await db.rpc('app_ads_billing_verification_record',{p_platform:platform,p_account:accountId,p_payer:input.payer,p_reference:reference,p_actor:actorId});
    if (result.error || result.data?.ok !== true) throw new AdRouteError(409,'billing_change_unavailable');
  } else {
    if (action === 'removed') {
      const objects = await db.from('app_ad_platform_objects').select('campaign_ref').eq('platform',platform).eq('kind','campaign').eq('parent',accountId);
      if (objects.error) throw new AdRouteError(503,'billing_unavailable');
      const refs = (objects.data ?? []).map(row => row.campaign_ref);
      if (refs.length) {
        const holds = await db.from('app_ad_holds').select('id').eq('platform',platform).eq('status','open').in('campaign_ref',refs).limit(1);
        if (holds.error || holds.data?.length) throw new AdRouteError(409,'settlement_pending');
      }
    }
    let update = db.from('app_ads_billing_verifications').update(action === 'stop' ? {stopped_at:new Date().toISOString()} : {removal_confirmed_at:new Date().toISOString()})
      .eq('platform',platform).eq('account_id',accountId);
    if (action === 'removed') update = update.not('stopped_at','is',null);
    const result = await update.select('account_id').maybeSingle();
    if (result.error || !result.data) throw new AdRouteError(409,'billing_change_unavailable');
    const invalidated = await db.from('app_ads_monitor_accounts').update({last_success_at:null,last_error:'billing_stopped'}).eq('platform',platform).eq('account_id',accountId);
    if (invalidated.error) throw new AdRouteError(503,'billing_unavailable');
  }
  return platformBillingView(db,platform);
}
