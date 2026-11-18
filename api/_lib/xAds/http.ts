import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError,verifySupabaseJWT } from '../auth.js';
import { callerSupabase,requirePermission,type Need } from '../workspaceAccess.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { requireModule } from '../modules.js';
import { deploymentOrigin } from '../../../src/lib/isolation/deployment.js';
import { xAdsEnabled } from '../../../src/lib/isolation/xAds.js';
import { AdRouteError,amount,exact,externalId,invalid,jsonBody,nodeHandler as toNode,NO_STORE,schedule,UUID } from '../adRoutes/http.js';
import { platformBillingAction,platformBillingView } from '../adRoutes/billing.js';
import { AdsBillingError } from '../ads/billing.js';
import { AdsProtectionError } from '../ads/protection.js';
import { FeeNoticeError } from '../feeNotice/http.js';
import { startXAdsAuth } from './connect.js';
import { XProviderError } from './transport.js';
import { availableXAccounts,addXAccount,createPausedXCampaign,xAdsView,xCampaignAction,xCreativeChoices,xLifecycleOptions,syncXCampaign,type XCreateInput } from './campaigns.js';
const VIEW:Need[]=[['marketing','campaigns.view']],PUSH:Need[]=[['marketing','campaigns.push']],CONNECT:Need[]=[['marketing','marketing.connections_manage']],BILLING:Need[]=[['marketing','ads.billing_manage']];
const NEEDS:Record<string,Need[]>={connect_start:CONNECT,add_account:CONNECT,create_paused:PUSH,activate:[['marketing','campaigns.activate']],pause:PUSH,end:PUSH,recheck:VIEW,sync:VIEW,billing_verify:BILLING,billing_stop:BILLING,billing_removed:BILLING};
const VIEWS:Record<string,Need[]>={campaigns:VIEW,available:CONNECT,creative:PUSH,billing:BILLING};
export function xRouteActions(db:SupabaseClient,caller:SupabaseClient,actorId:string){return{
  view:()=>xAdsView(db),available:()=>availableXAccounts(db),creative:(id:string)=>xCreativeChoices(db,id),add:(login:string,id:string)=>addXAccount(db,login,id),
  connect:()=>{const origin=deploymentOrigin();if(!origin)throw new AdRouteError(503,'x_ads_not_configured');return startXAdsAuth(db,actorId,origin);},
  create:(input:XCreateInput)=>createPausedXCampaign(db,caller,actorId,input),lifecycle:(action:'activate'|'pause'|'end'|'recheck',id:string)=>xCampaignAction(db,caller,actorId,id,action),sync:(id:string)=>syncXCampaign(db,actorId,id,caller),
  billing:()=>platformBillingView(db,'x'),billingAction:async(action:'verify'|'stop'|'removed',input:{account_id:unknown;payer?:unknown;reference?:unknown})=>{
    const result=await platformBillingAction(db,'x',actorId,action,input);
    if(action==='stop'){
      try{await xLifecycleOptions(db).adapter.protectAccount!(externalId(input.account_id),{db,actorId,level:'campaign'},true);}catch{throw new AdRouteError(409,'pause_unconfirmed');}
    }return result;
  },
};}
const defaults={enabled:()=>xAdsEnabled()||xAdsEnabled('auth'),verify:verifySupabaseJWT,authorize:(req:Request,needs:Need[])=>requirePermission(req,needs),module:()=>requireModule('paid_ads'),database:getServiceSupabase,caller:callerSupabase,actions:xRouteActions,now:Date.now};
export async function xAdsHttp(req:Request,dependencies:Partial<typeof defaults>={}):Promise<Response>{
  const deps={...defaults,...dependencies},reply=(body:unknown,status=200)=>Response.json(body,{status,headers:NO_STORE});
  if(!deps.enabled())return reply({code:'x_ads_disabled'},503);
  if(!['GET','POST'].includes(req.method))return reply({code:'method_not_allowed'},405);
  try{
    const url=new URL(req.url),body=req.method==='POST'?await jsonBody(req):null,action=body?.action,view=url.searchParams.get('view')??'';
    if(req.method==='GET'){
      const keys=view==='creative'?['view','ad_account_id']:['view'];
      if(!VIEWS[view]||[...url.searchParams.keys()].some(key=>!keys.includes(key))||keys.some(key=>url.searchParams.getAll(key).length!==1))invalid();
    }else if(url.search||typeof action!=='string'||!NEEDS[action])invalid();
    const user=await deps.verify(req);await deps.authorize(req,req.method==='GET'?VIEWS[view]!:NEEDS[action as string]!);
    const module=await deps.module();if(!module.ok)return reply({code:module.code},module.status);
    const actions=deps.actions(deps.database(),deps.caller(req),user.userId);
    if(req.method==='GET')return reply(view==='billing'?await actions.billing():view==='available'?await actions.available():view==='creative'?await actions.creative(externalId(url.searchParams.get('ad_account_id'))):await actions.view());
    if(action==='connect_start'){exact(body!,['action']);return reply({url:await actions.connect()});}
    if(action==='add_account'){exact(body!,['action','login_id','ad_account_id']);if(typeof body!.login_id!=='string'||!UUID.test(body!.login_id))invalid();return reply(await actions.add(body!.login_id,externalId(body!.ad_account_id)));}
    if(action==='create_paused'){
      exact(body!,['action','campaign_id','ad_account_id','funding_instrument_id','tweet_id','location_id','lifetime_budget','daily_budget','start_date_time','end_date_time']);
      if(typeof body!.campaign_id!=='string'||!UUID.test(body!.campaign_id)||typeof body!.tweet_id!=='string'||!/^\d{1,30}$/.test(body!.tweet_id))invalid();
      const lifetime=amount(body!.lifetime_budget,0.01),daily=amount(body!.daily_budget,0.01);if(daily>lifetime)invalid('invalid_lifetime_budget');
      const dates=schedule(body!.start_date_time,body!.end_date_time,deps.now());
      return reply(await actions.create({campaign_id:body!.campaign_id,ad_account_id:externalId(body!.ad_account_id),funding_instrument_id:externalId(body!.funding_instrument_id),tweet_id:body!.tweet_id,location_id:externalId(body!.location_id),lifetime_budget:lifetime,daily_budget:daily,start:dates.start,end:dates.end}));
    }
    if(typeof action==='string'&&action.startsWith('billing_')){const kind=action.slice(8) as 'verify'|'stop'|'removed';exact(body!,kind==='verify'?['action','account_id','payer','reference']:['action','account_id']);return reply(await actions.billingAction(kind,{account_id:body!.account_id,payer:body!.payer,reference:body!.reference}));}
    exact(body!,['action','external_id']);const id=externalId(body!.external_id);
    return reply(action==='sync'?await actions.sync(id):await actions.lifecycle(action as 'activate'|'pause'|'end'|'recheck',id));
  }catch(error){
    if(error instanceof AdRouteError||error instanceof AdsBillingError||error instanceof AdsProtectionError||error instanceof FeeNoticeError)return reply({code:error.code},error.status);
    if(error instanceof XProviderError)return reply({code:error.code},error.unclear?409:502);
    if(error instanceof AuthError)return reply({error:error.message},error.status);
    return reply({code:'x_ads_unavailable'},503);
  }
}
export const nodeHandler=toNode(req=>xAdsHttp(req),'/api/x-ads');
