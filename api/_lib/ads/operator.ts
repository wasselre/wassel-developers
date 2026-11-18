import type { SupabaseClient } from '@supabase/supabase-js';
import { AdsProtectionError } from './protection.js';
import { adsMonitorEnabled } from '../../../src/lib/isolation/adsBilling.js';
import { googleBillingService } from '../googleAds/billingLink.js';
import { linkedinBillingService } from '../linkedinAds/billingAdmin.js';
export async function spendingProtectionView(db:SupabaseClient,platform:'google_ads'|'linkedin'){
  const table=platform==='google_ads'?'app_google_ads_billing_links':'app_linkedin_ads_billing_admin';
  const payer=await db.from(table).select(platform==='google_ads'?'customer_id,billing_status,removal_confirmed_at,billing_start_date_time':'ad_account_id,status,wassel_since,stop_requested_at,removed_confirmed_at');
  const monitor=await db.from('app_ads_monitor_accounts').select('account_id,last_success_at,last_attempt_at,last_error').eq('platform',platform);
  if(payer.error||monitor.error)throw new AdsProtectionError();
  return{enabled:adsMonitorEnabled(),accounts:(payer.data as unknown as Record<string,unknown>[]??[]).filter(row=>platform==='google_ads'?row.billing_start_date_time||['approved','stop_requested'].includes(String(row.billing_status)):row.wassel_since).map(row=>{
    const id=String(row.customer_id??row.ad_account_id),health=(monitor.data??[]).find(item=>item.account_id===id);
    return{id,stopped:row.billing_status==='stop_requested'||!!row.stop_requested_at,removed:!!row.removal_confirmed_at||!!row.removed_confirmed_at,
      healthy:adsMonitorEnabled()&&!!health?.last_success_at&&!health.last_error&&Date.parse(health.last_success_at)>Date.now()-5*60000,
      last_success_at:health?.last_success_at??null,last_error:health?.last_error??null};
  })};
}
export async function spendingProtectionAction(db:SupabaseClient,platform:'google_ads'|'linkedin',actorId:string,id:string,action:'stop'|'check'){
  if(!/^\d{1,20}$/.test(id))throw new AdsProtectionError();
  if(platform==='google_ads'){
    const service=googleBillingService(db,actorId,{targetCustomer:id});
    if(action==='stop')await service.stop();else await service.recheck(true);
  }else{
    const service=linkedinBillingService(db,actorId);
    if(action==='stop')await service.stop(id);else await service.check(id);
  }
  return spendingProtectionView(db,platform);
}
