import type { SupabaseClient } from '@supabase/supabase-js';
import { xAdsEnabled } from '../../../src/lib/isolation/xAds.js';
import { createXAdsAdapter } from '../ads/adapters/x.js';
import { addedAccounts,draftCampaigns } from '../adRoutes/view.js';
import { AdRouteError,readableCampaign,UUID } from '../adRoutes/http.js';
import { lifecycleCampaign,syncLifecycleCampaign,type LifecycleAction } from '../adRoutes/lifecycle.js';
import { xDiscovery,xList,xSend,registryXAccount,record,type XOptions } from './transport.js';
export interface XCreateInput {campaign_id:string;ad_account_id:string;funding_instrument_id:string;tweet_id:string;location_id:string;lifetime_budget:number;daily_budget:number;start:string;end:string}
function campaigns(){if(!xAdsEnabled())throw new AdRouteError(503,'x_ads_disabled');}
export async function xAdsView(db:SupabaseClient){return{campaigns_enabled:xAdsEnabled(),auth_enabled:xAdsEnabled('auth'),accounts:await addedAccounts(db,'x'),campaigns:await draftCampaigns(db,'x','PAUSED',Date.now()),turn_on:{available:xAdsEnabled('activation'),reason:xAdsEnabled('activation')?null:'payment_answer_pending'}};}
export async function availableXAccounts(db:SupabaseClient){
  campaigns();const logins=await db.from('app_social_connections').select('id,display_name,external_id').eq('platform','x').eq('account_kind','login').eq('health','connected');
  if(logins.error)throw new AdRouteError(503,'accounts_unavailable');
  const rows=[];const options={signal:AbortSignal.timeout(50000)};
  for(const login of logins.data??[]){if(!String(login.external_id).startsWith('x_ads_'))continue;
    const accounts=await xList(cursor=>xDiscovery(db,login.id,'/accounts',{count:'200',...(cursor?{cursor}:{})},options));
    for(const account of accounts)if(account.deleted!==true&&account.approval_status==='ACCEPTED'&&typeof account.id==='string'&&typeof account.name==='string')rows.push({id:account.id,name:account.name,login_id:login.id,login_name:login.display_name});
  }
  return{accounts:rows};
}
export async function addXAccount(db:SupabaseClient,loginId:string,id:string){
  campaigns();if(!UUID.test(loginId))throw new AdRouteError(400,'invalid_request');
  const current=record((await xDiscovery(db,loginId,`/accounts/${id}`)).data);
  const funding=await xList(cursor=>xDiscovery(db,loginId,`/accounts/${id}/funding_instruments`,{count:'200',...(cursor?{cursor}:{})}));
  if(current.id!==id||current.deleted===true||current.approval_status!=='ACCEPTED'||typeof current.name!=='string'||typeof current.timezone!=='string'||!funding.some(item=>item.currency==='SAR'&&item.cancelled!==true&&item.deleted!==true))throw new AdRouteError(409,'account_not_connected');
  try{new Intl.DateTimeFormat('en',{timeZone:current.timezone}).format();}catch{throw new AdRouteError(409,'account_timezone_unavailable');}
  const saved=await db.rpc('app_x_ads_account_add',{p_login:loginId,p_id:id,p_name:current.name,p_timezone:current.timezone,p_currency:'SAR'});
  if(saved.error)throw new AdRouteError(503,'accounts_unavailable');return xAdsView(db);
}
export async function xCreativeChoices(db:SupabaseClient,id:string,options:XOptions={}){
  campaigns();const account=await registryXAccount(db,id);
  const read=(path:string,query:Record<string,string>={})=>xSend(db,account,path,'GET',query,options);
  const funding=await xList(cursor=>read(`/accounts/${id}/funding_instruments`,{count:'200',...(cursor?{cursor}:{})}));
  const posts=await xList(cursor=>read(`/accounts/${id}/tweets`,{tweet_type:'PUBLISHED',timeline_type:'ALL',trim_user:'true',count:'200',...(cursor?{cursor}:{})}));
  const locations=await xList(cursor=>read('/targeting_criteria/locations',{location_type:'COUNTRIES',q:'Saudi Arabia',count:'200',...(cursor?{cursor}:{})}));
  const now=Date.now();
  return{
    funding:funding.filter(item=>item.currency==='SAR'&&item.deleted!==true&&item.cancelled!==true&&(!item.end_time||Date.parse(String(item.end_time))>now)&&(!item.start_time||Date.parse(String(item.start_time))<=now)).map(item=>({id:String(item.id),name:String(item.description??item.type??'SAR'),currency:'SAR'})),
    posts:posts.filter(item=>typeof item.id_str==='string'&&/^\d+$/.test(item.id_str)&&typeof item.text==='string').map(item=>({id:String(item.id_str),text:String(item.full_text??item.text)})),
    locations:locations.filter(item=>item.country_code==='SA'&&item.location_type==='COUNTRIES'&&typeof item.targeting_value==='string').map(item=>({id:String(item.targeting_value),name:String(item.name)})),
  };
}
export function xLifecycleOptions(_db:SupabaseClient,options:XOptions={}){
  const signal=options.signal??AbortSignal.timeout(50000);
  return{enabled:()=>xAdsEnabled(),activation:()=>xAdsEnabled('activation'),adapter:createXAdsAdapter({...options,signal,beforeActivate:async()=>undefined})};
}
export async function createPausedXCampaign(db:SupabaseClient,caller:SupabaseClient,actorId:string,input:XCreateInput){
  campaigns();const name=await readableCampaign(caller,input.campaign_id),options={signal:AbortSignal.timeout(50000)};
  const choices=await xCreativeChoices(db,input.ad_account_id,options);
  if(!choices.funding.some(row=>row.id===input.funding_instrument_id)||!choices.posts.some(row=>row.id===input.tweet_id)||!choices.locations.some(row=>row.id===input.location_id))throw new AdRouteError(409,'creative_not_found');
  const result=await createXAdsAdapter(options).createPaused({campaignRef:input.campaign_id,name:name.slice(0,255),objective:'ENGAGEMENTS',settings:{ad_account_id:input.ad_account_id,funding_instrument_id:input.funding_instrument_id,tweet_id:input.tweet_id,location_id:input.location_id,lifetime_budget:input.lifetime_budget,daily_budget:input.daily_budget,start_time:input.start,end_time:input.end}}, {db,actorId,level:'campaign'});
  return{state:result.state,external_id:result.externalCampaignId??null};
}
export const xCampaignAction=(db:SupabaseClient,caller:SupabaseClient,actorId:string,id:string,action:LifecycleAction)=>lifecycleCampaign(db,caller,'x',id,actorId,action,xLifecycleOptions(db));
export const syncXCampaign=(db:SupabaseClient,actorId:string,id:string,caller:SupabaseClient)=>syncLifecycleCampaign(db,'x',id,actorId,{...xLifecycleOptions(db),caller});
