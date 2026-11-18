// X Ads v12. OAuth1, paused parent/line item, then an association to an existing eligible post.
import type { SupabaseClient } from '@supabase/supabase-js';
import { xAdsEnabled } from '../../../../src/lib/isolation/xAds.js';
import { AdapterNotEnabled,type AdsAdapter,type AdsAdapterContext,type AdsCampaign,type AdsCreateResult,type AdsSpendRow } from './types.js';
import { supabaseAdObjectStore,type AdObjectAttempt,type AdObjectStore } from './objects.js';
import { campaignChain,deliveryState } from './delivery.js';
import { checkedRange,safeExternalId,sarNumber } from './direct.js';
import { registryXAccount,xSend,xList,record,XProviderError,type XAccess,type XOptions } from '../../xAds/transport.js';

export interface XAdsOptions extends XOptions {
  store?:AdObjectStore;
  activationEnabled?:()=>boolean;
  beforeActivate?:()=>Promise<unknown>;
  now?:()=>number;
}
const nextDay=(day:string,offset:number)=>new Date(Date.parse(`${day}T00:00:00Z`)+offset*86400000).toISOString().slice(0,10);
/** Align DAY analytics with the provider account's midnight, including DST. */
export function xMidnight(day:string,timezone:string):string {
  const target=Date.parse(`${day}T00:00:00Z`);
  let instant=target;
  const format=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  for(let n=0;n<4;n++){
    const p=Object.fromEntries(format.formatToParts(instant).map(part=>[part.type,part.value]));
    const observed=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
    const correction=target-observed;if(correction===0)return new Date(instant).toISOString();instant+=correction;
  }
  throw new Error('account_timezone_unavailable');
}
function integer(value:unknown):number {
  if(value===null)return 0;
  const amount=typeof value==='number'?value:typeof value==='string'&&/^\d+$/.test(value)?Number(value):NaN;
  if(!Number.isSafeInteger(amount)||amount<0)throw new XProviderError(true);return amount;
}
export function createXAdsAdapter(options:XAdsOptions={}):AdsAdapter {
  const enabled=options.enabled??(()=>xAdsEnabled());
  const objects=(ctx:AdsAdapterContext)=>options.store??supabaseAdObjectStore(ctx.db);
  const access=(id:string,ctx:AdsAdapterContext)=>options.resolve?options.resolve(id):registryXAccount(ctx.db,id);
  const call=(db:SupabaseClient,account:XAccess,path:string,method:'GET'|'POST'|'PUT',query:Record<string,string>={})=>xSend(db,account,path,method,query,{...options,enabled});
  function gate(operation:string){if(!enabled())throw new AdapterNotEnabled('x',operation);}
  async function object(id:string,ctx:AdsAdapterContext){
    safeExternalId(id);const row=await objects(ctx).findExternal('x','campaign',id);
    if(!row?.parent||row.currency!=='SAR'||!row.lifetime_budget||!row.ends_at)throw new Error('campaign_unavailable');return row;
  }
  async function step(input:AdObjectAttempt,ctx:AdsAdapterContext,send:()=>Promise<Record<string,unknown>>,array=false):Promise<{state:'confirmed'|'failed'|'unknown';id?:string}>{
    const store=objects(ctx),claimed=await store.claim(input);
    if(!claimed.fresh){if(claimed.object.external_id&&(claimed.object.status==='PAUSED'||input.kind==='ad'&&claimed.object.status==='ACTIVE'))return{state:'confirmed',id:claimed.object.external_id};return{state:claimed.object.status==='refused'?'failed':'unknown'};}
    try{
      const response=await send();const data=array?(Array.isArray(response.data)&&response.data.length===1?record(response.data[0]):{}):record(response.data);
      if(typeof data.id!=='string'||data.deleted===true)throw new XProviderError(true);
      safeExternalId(data.id);
      if(input.kind!=='ad'&&data.entity_status!=='PAUSED')throw new XProviderError(true);
      if(input.kind==='ad'&&data.entity_status!=='ACTIVE')throw new XProviderError(true);
      await store.update(input.requestKey,{external_id:data.id,status:String(data.entity_status)});return{state:'confirmed',id:data.id};
    }catch(error){const refused=error instanceof XProviderError&&!error.unclear;await store.update(input.requestKey,{status:refused?'refused':'creating_unclear'});return{state:refused?'failed':'unknown'};}
  }
  async function readDelivery(id:string,ctx:AdsAdapterContext){
    gate('readDelivery');const chain=await campaignChain('x',id,ctx,objects(ctx));const account=await access(chain[0]!.parent!,ctx);
    const components=[];
    for(const row of chain){
      const collection=row.kind==='campaign'?'campaigns':row.kind==='ad_group'?'line_items':'promoted_tweets';
      const data=record((await call(ctx.db,account,`/accounts/${account.accountId}/${collection}/${row.external_id}`,'GET')).data);
      if(data.id!==row.external_id||data.deleted===true||!['PAUSED','ACTIVE'].includes(String(data.entity_status))
        ||(row.kind==='ad_group'&&data.campaign_id!==id)||(row.kind==='ad'&&data.line_item_id!==row.parent))throw new XProviderError(true);
      if(row.kind==='campaign'){
        if(integer(data.total_budget_amount_local_micro)!==Math.round(Number(row.lifetime_budget)*1e6))throw new Error('campaign_budget_changed');
        const funding=record((await call(ctx.db,account,`/accounts/${account.accountId}/funding_instruments/${safeExternalId(String(data.funding_instrument_id))}`,'GET')).data);
        if(funding.currency!=='SAR'||funding.cancelled===true||funding.deleted===true)throw new Error('billing_verification_required');
      }
      if(row.kind==='ad_group'){
        if(Date.parse(String(data.end_time))!==Date.parse(chain[0]!.ends_at!))throw new Error('campaign_schedule_changed');
        if(!row.creative_external_id)throw new Error('campaign_targeting_unavailable');
        const target=record((await call(ctx.db,account,`/accounts/${account.accountId}/targeting_criteria/${safeExternalId(row.creative_external_id)}`,'GET')).data);
        if(target.line_item_id!==row.external_id||target.targeting_type!=='LOCATION'||target.deleted===true)throw new Error('campaign_targeting_unavailable');
      }
      if(row.kind!=='campaign'||!['ending','ENDED'].includes(row.status))await objects(ctx).update(row.request_key,{status:String(data.entity_status)});
      components.push({kind:row.kind,externalId:row.external_id!,status:String(data.entity_status)});
    }
    return deliveryState(components,'ACTIVE','PAUSED');
  }
  async function pause(id:string,ctx:AdsAdapterContext){
    gate('pause');const row=await object(id,ctx),account=await access(row.parent!,ctx);
    try{const data=record((await call(ctx.db,account,`/accounts/${account.accountId}/campaigns/${id}`,'PUT',{entity_status:'PAUSED'})).data);
      if(data.id!==id||data.entity_status!=='PAUSED')throw new XProviderError(true);
      await objects(ctx).update(row.request_key,{status:'PAUSED'});return{state:'confirmed' as const};
    }catch{return{state:'unknown' as const};}
  }
  async function readSpend(id:string,range:{from:string;to:string},ctx:AdsAdapterContext):Promise<AdsSpendRow[]>{
    gate('readSpend');checkedRange(range,90);const row=await object(id,ctx),account=await access(row.parent!,ctx);
    const cached=await ctx.db.from('app_ad_insights_daily').select('day,spend,impressions,clicks,currency').eq('platform','x').eq('external_id',id).gte('day',range.from).lte('day',range.to);
    if(cached.error)throw new XProviderError(true);
    const result=new Map<string,AdsSpendRow>((cached.data??[]).map(value=>[value.day,{day:value.day,spend:Number(value.spend),impressions:Number(value.impressions),clicks:Number(value.clicks),currency:value.currency}]));
    const refreshFrom=nextDay(new Date((options.now??Date.now)()).toISOString().slice(0,10),-14);
    for(let first=range.from;first<=range.to;first=nextDay(first,7)){
      const end=nextDay(first,6)<range.to?nextDay(first,6):range.to;
      const days=[];for(let day=first;day<=end;day=nextDay(day,1))days.push(day);
      if(end<refreshFrom&&days.every(day=>result.has(day)))continue;
      const totals=days.map(day=>({day,micros:0,impressions:0,clicks:0}));
      for(const placement of ['ALL_ON_TWITTER','SPOTLIGHT','TREND']){
        const report=await call(ctx.db,account,`/stats/accounts/${account.accountId}`,'GET',{entity:'CAMPAIGN',entity_ids:id,start_time:xMidnight(first,account.timezone),end_time:xMidnight(nextDay(end,1),account.timezone),granularity:'DAY',placement,metric_groups:'ENGAGEMENT,BILLING'});
        if(!Array.isArray(report.data))throw new XProviderError(true);
        const entity=report.data.map(record).find(value=>value.id===id);
        if(!entity||!Array.isArray(entity.id_data))throw new XProviderError(true);
        for(const value of entity.id_data){const metrics=record(record(value).metrics);
          for(const [key,destination] of [['billed_charge_local_micro','micros'],['impressions','impressions'],['clicks','clicks']] as const){
            const array=metrics[key];if(!Array.isArray(array)||array.length!==days.length)throw new XProviderError(true);
            array.forEach((amount,index)=>{totals[index]![destination]+=integer(amount);if(!Number.isSafeInteger(totals[index]![destination]))throw new XProviderError(true);});
          }
        }
      }
      for(const total of totals)result.set(total.day,{day:total.day,spend:total.micros/1e6,impressions:total.impressions,clicks:total.clicks,currency:'SAR'});
    }
    return [...result.values()].sort((a,b)=>a.day.localeCompare(b.day));
  }
  return {
    platform:'x',readDelivery,pause,
    async createPaused(campaign:AdsCampaign,ctx:AdsAdapterContext):Promise<AdsCreateResult>{
      gate('createPaused');const s=campaign.settings??{},accountId=safeExternalId(String(s.ad_account_id)),account=await access(accountId,ctx);
      const budget=sarNumber(s.lifetime_budget),daily=sarNumber(s.daily_budget),reference=campaign.campaignRef;
      if(daily>budget||!campaign.name||campaign.name.length>255||!Number.isFinite(Date.parse(String(s.start_time)))||Date.parse(String(s.end_time))<=Date.parse(String(s.start_time))||Date.parse(String(s.end_time))<=(options.now??Date.now)())throw new Error('invalid_campaign');
      const end=new Date(String(s.end_time)).toISOString();
      const base={platform:'x' as const,campaignRef:reference,currency:'SAR',lifetimeBudget:budget,endsAt:end};
      const parent=await step({...base,kind:'campaign',parent:accountId,requestKey:`x:${reference}:campaign`},ctx,()=>call(ctx.db,account,`/accounts/${accountId}/campaigns`,'POST',{funding_instrument_id:safeExternalId(String(s.funding_instrument_id)),name:campaign.name!,daily_budget_amount_local_micro:String(Math.round(daily*1e6)),total_budget_amount_local_micro:String(Math.round(budget*1e6)),entity_status:'PAUSED',budget_optimization:'LINE_ITEM'}));
      if(parent.state!=='confirmed'||!parent.id)return{state:parent.state};
      const groupKey=`x:${reference}:ad_group`;
      const group=await step({...base,kind:'ad_group',parent:parent.id,requestKey:groupKey},ctx,()=>call(ctx.db,account,`/accounts/${accountId}/line_items`,'POST',{campaign_id:parent.id!,objective:'ENGAGEMENTS',placements:'ALL_ON_TWITTER',product_type:'PROMOTED_TWEETS',bid_strategy:'AUTO',entity_status:'PAUSED',start_time:new Date(String(s.start_time)).toISOString(),end_time:end}));
      if(group.state!=='confirmed'||!group.id)return{state:group.state,externalCampaignId:parent.id};
      const stored=await objects(ctx).find('x',groupKey);
      if(!stored?.creative_external_id){
        await objects(ctx).update(groupKey,{status:'targeting_unclear'});
        try{const target=record((await call(ctx.db,account,`/accounts/${accountId}/targeting_criteria`,'POST',{line_item_id:group.id,targeting_type:'LOCATION',targeting_value:safeExternalId(String(s.location_id))})).data);
          if(typeof target.id!=='string'||target.line_item_id!==group.id)throw new XProviderError(true);
          await objects(ctx).update(groupKey,{status:'PAUSED',creative_external_id:safeExternalId(target.id)});
        }catch{return{state:'unknown',externalCampaignId:parent.id};}
      }
      const ad=await step({...base,kind:'ad',parent:group.id,requestKey:`x:${reference}:ad`},ctx,()=>call(ctx.db,account,`/accounts/${accountId}/promoted_tweets`,'POST',{line_item_id:group.id!,tweet_ids:String(s.tweet_id)}),true);
      return{state:ad.state,externalCampaignId:parent.id};
    },
    async activate(id,ctx){
      gate('activate');if(!(options.activationEnabled??(()=>xAdsEnabled('activation')))()||!options.beforeActivate)throw new AdapterNotEnabled('x','activate');
      const observed=await readDelivery(id,ctx);if(!observed.complete||observed.status!=='paused')throw new Error('campaign_state_unclear');
      await options.beforeActivate();const chain=await campaignChain('x',id,ctx,objects(ctx)),account=await access(chain[0]!.parent!,ctx);
      try{for(const row of [chain[1]!,chain[0]!]){await objects(ctx).update(row.request_key,{status:'enable_unclear'});
        const collection=row.kind==='campaign'?'campaigns':'line_items';const data=record((await call(ctx.db,account,`/accounts/${account.accountId}/${collection}/${row.external_id}`,'PUT',{entity_status:'ACTIVE'})).data);
        if(data.id!==row.external_id||data.entity_status!=='ACTIVE')throw new XProviderError(true);
      }
      return{state:(await readDelivery(id,ctx)).status==='active'?'confirmed':'unknown'};
      }catch{return{state:'unknown'};}
    },
    async protectAccount(id,ctx,stopAll=false){
      gate('protectAccount');const account=await access(id,ctx);
      const own=await ctx.db.from('app_ad_platform_objects').select('external_id').eq('platform','x').eq('kind','campaign').eq('parent',id);
      if(own.error)throw new XProviderError(true);const ownIds=new Set((own.data??[]).map(value=>value.external_id));
      const rows=await xList(cursor=>call(ctx.db,account,`/accounts/${id}/campaigns`,'GET',{count:'200',...(cursor?{cursor}:{})}));
      for(const row of rows){if(row.deleted===true)continue;if(!['ACTIVE','PAUSED','DRAFT'].includes(String(row.entity_status)))throw new XProviderError(true);
        if(row.entity_status!=='ACTIVE'||(!stopAll&&ownIds.has(row.id)))continue;
        const external=safeExternalId(String(row.id));const paused=record((await call(ctx.db,account,`/accounts/${id}/campaigns/${external}`,'PUT',{entity_status:'PAUSED'})).data);
        if(paused.id!==external||paused.entity_status!=='PAUSED')throw new Error('outside_pause_unconfirmed');
      }
    },
    setLifetimeBudget:async()=>{throw new AdapterNotEnabled('x','setLifetimeBudget');},
    readSpend,
    async readInsights(id,ctx){const to=new Date((options.now??Date.now)()).toISOString().slice(0,10);return{externalCampaignId:id,currency:'SAR',rows:(await readSpend(id,{from:nextDay(to,-29),to},ctx)).map(row=>({...row}))};},
  };
}
export const xAdsAdapter=createXAdsAdapter();
