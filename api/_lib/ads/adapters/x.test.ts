import { describe,expect,it,vi } from 'vitest';
import { createXAdsAdapter,xMidnight } from './x.js';
import { fakeDb } from '../../adRoutes/fakes.js';
import { memoryAdObjectStore } from './fakes/objects.js';
import type { XRequest,XTransport } from '../../xAds/transport.js';
const accountId='account-one',campaignId='campaign-one',groupId='group-one',adId='ad-one';
function fixture(){
  const f=fakeDb({app_ad_platform_objects:[],app_ad_insights_daily:[],app_ads_rate_limits:[]});
  const store=memoryAdObjectStore(),requests:XRequest[]=[],provider=new Map<string,Record<string,unknown>>();
  let failPath='',failStatus=500,afterSend=false;
  const transport:XTransport=vi.fn(async request=>{
    requests.push(request);const path=request.url.pathname,params=Object.fromEntries(request.url.searchParams.entries());
    const key=path.endsWith('/campaigns/outside-one')?'outside-one':path.includes('/line_items')?groupId:path.includes('/promoted_tweets')?adId:path.includes('/targeting_criteria')?'target-one':campaignId;
    if(path===`/12/accounts/${accountId}/campaigns`&&request.method==='GET')return{status:200,body:{data:[...provider.values()].filter(row=>row.id===campaignId||row.id==='outside-one'),next_cursor:null}};
    if(path.includes('/stats/accounts/')){
      const count=Math.round((Date.parse(params.end_time!)-Date.parse(params.start_time!))/86400000);
      const paid=params.placement==='ALL_ON_TWITTER';return{status:200,body:{data:[{id:campaignId,id_data:[{segment:null,metrics:{billed_charge_local_micro:Array(count).fill(paid?1500000:null),impressions:Array(count).fill(paid?10:null),clicks:Array(count).fill(paid?2:null)}}]}]}};
    }
    if(request.method==='GET'&&path.includes('/funding_instruments/'))return{status:200,body:{data:{id:'funding-one',currency:'SAR',cancelled:false,deleted:false}}};
    if(request.method==='GET')return{status:200,body:{data:provider.get(key)}};
    if(failPath&&path.endsWith(failPath)&&!afterSend)return{status:failStatus,body:{errors:[{code:'synthetic'}]}};
    const value={...(provider.get(key)??{}),...params,id:key,deleted:false};
    if(key===adId)Object.assign(value,{entity_status:'ACTIVE',line_item_id:groupId,tweet_id:params.tweet_ids});
    provider.set(key,value);
    if(failPath&&path.endsWith(failPath)&&afterSend)throw new Error('synthetic lost response');
    return{status:200,body:{data:key===adId?[value]:value}};
  });
  const before=vi.fn(async()=>undefined);
  const adapter=createXAdsAdapter({enabled:()=>true,activationEnabled:()=>true,beforeActivate:before,store,transport,permit:async()=>true,resolve:async id=>({accountId:id,timezone:'Asia/Riyadh',credentials:{key:'synthetic',keySecret:'synthetic',token:'synthetic',tokenSecret:'synthetic'}}),now:()=>Date.parse('2026-11-18T09:00:00Z')});
  const campaign={campaignRef:'00000000-0000-4000-8000-000000000001',name:'Synthetic X ad',settings:{ad_account_id:accountId,lifetime_budget:100,daily_budget:10,funding_instrument_id:'funding-one',tweet_id:'123456789',location_id:'sa-location',start_time:'2026-11-20T06:00:00Z',end_time:'2026-11-30T15:00:00Z'}};
  return{...f,adapter,store,requests,provider,transport,before,campaign,ctx:{db:f.db,actorId:'actor',level:'campaign' as const},fail:(path:string,status=500,sent=false)=>{failPath=path;failStatus=status;afterSend=sent;}};
}
describe('X Ads adapter',()=>{
  it('creates a paused parent and line item before adding the existing post, then enables children before parent',async()=>{
    const f=fixture();expect(await f.adapter.createPaused(f.campaign,f.ctx)).toMatchObject({state:'confirmed',externalCampaignId:campaignId});
    expect(f.requests.filter(row=>row.method==='POST').map(row=>row.url.pathname.split('/').at(-1))).toEqual(['campaigns','line_items','targeting_criteria','promoted_tweets']);
    expect(f.provider.get(campaignId)?.entity_status).toBe('PAUSED');expect(f.provider.get(groupId)?.entity_status).toBe('PAUSED');
    expect(await f.adapter.readDelivery!(campaignId,f.ctx)).toMatchObject({complete:true,status:'paused'});
    expect(await f.adapter.activate(campaignId,f.ctx)).toMatchObject({state:'confirmed'});
    expect(f.requests.filter(row=>row.method==='PUT').map(row=>row.url.pathname.split('/').at(-1))).toEqual([groupId,campaignId]);
    expect(f.before).toHaveBeenCalledTimes(1);
    expect(await f.adapter.pause(campaignId,f.ctx)).toMatchObject({state:'confirmed'});
    expect(await f.adapter.readDelivery!(campaignId,f.ctx)).toMatchObject({status:'paused'});
  });
  it('never duplicates an unclear or refused create',async()=>{
    for(const status of [400,500]){const f=fixture();f.fail('/campaigns',status);
      const expected=status===400?'failed':'unknown';expect(await f.adapter.createPaused(f.campaign,f.ctx)).toMatchObject({state:expected});
      expect(await f.adapter.createPaused(f.campaign,f.ctx)).toMatchObject({state:expected});expect(f.requests).toHaveLength(1);
    }
  });
  it('does not create another targeting rule after its response was lost',async()=>{
    const f=fixture();f.fail('/targeting_criteria',500,true);
    expect(await f.adapter.createPaused(f.campaign,f.ctx)).toMatchObject({state:'unknown'});await f.adapter.createPaused(f.campaign,f.ctx);
    expect(f.requests.filter(row=>row.method==='POST'&&row.url.pathname.endsWith('/targeting_criteria'))).toHaveLength(1);
    expect(f.provider.get(campaignId)?.entity_status).toBe('PAUSED');
  });
  it('leaves ambiguous activation for reconciliation without a duplicate provider write',async()=>{
    const f=fixture();await f.adapter.createPaused(f.campaign,f.ctx);f.fail(`/campaigns/${campaignId}`,500,true);
    expect(await f.adapter.activate(campaignId,f.ctx)).toMatchObject({state:'unknown'});
    expect(await f.adapter.readDelivery!(campaignId,f.ctx)).toMatchObject({status:'active'});
    await expect(f.adapter.activate(campaignId,f.ctx)).rejects.toThrow('campaign_state_unclear');
    expect(f.requests.filter(row=>row.method==='PUT'&&row.url.pathname.endsWith(campaignId))).toHaveLength(1);
  });
  it('pauses outside active campaigns even when there are no own holds',async()=>{
    const f=fixture();f.provider.set('outside-one',{id:'outside-one',entity_status:'ACTIVE',deleted:false});
    await f.adapter.protectAccount!(accountId,f.ctx);expect(f.requests.some(row=>row.method==='PUT'&&row.url.pathname.endsWith('/outside-one'))).toBe(true);
  });
  it('aligns daily reports, includes every placement, splits seven-day windows and sums micros once',async()=>{
    const f=fixture();await f.adapter.createPaused(f.campaign,f.ctx);
    const rows=await f.adapter.readSpend(campaignId,{from:'2026-11-01',to:'2026-11-10'},f.ctx);
    expect(rows).toHaveLength(10);expect(rows.every(row=>row.spend===1.5&&row.impressions===10&&row.clicks===2&&row.currency==='SAR')).toBe(true);
    const stats=f.requests.filter(row=>row.url.pathname.includes('/stats/'));expect(stats).toHaveLength(6);
    expect(stats[0]!.url.searchParams.get('start_time')).toBe('2026-10-31T21:00:00.000Z');expect(stats[0]!.url.searchParams.get('end_time')).toBe('2026-11-07T21:00:00.000Z');
    f.tables.app_ad_insights_daily=rows.map(row=>({...row,platform:'x',external_id:campaignId}));const before=f.requests.length;
    await f.adapter.readSpend(campaignId,{from:'2026-11-01',to:'2026-11-03'},f.ctx);expect(f.requests.length).toBe(before);
  });
  it('uses account midnight on both sides of daylight saving',()=>{
    expect(xMidnight('2026-11-01','America/New_York')).toBe('2026-11-01T04:00:00.000Z');expect(xMidnight('2026-11-02','America/New_York')).toBe('2026-11-02T05:00:00.000Z');
  });
  it('pauses an app-created active campaign without an open wallet hold, and preserves one with a hold',async()=>{
    for(const funded of [false,true]){
      const f=fixture();await f.adapter.createPaused(f.campaign,f.ctx);
      f.tables.app_ad_platform_objects=[{platform:'x',kind:'campaign',parent:accountId,external_id:campaignId}];
      f.tables.app_ad_holds=funded?[{platform:'x',status:'open',external_campaign_id:campaignId}]:[];
      f.provider.get(campaignId)!.entity_status='ACTIVE';
      await f.adapter.protectAccount!(accountId,f.ctx);
      expect(f.provider.get(campaignId)!.entity_status).toBe(funded?'ACTIVE':'PAUSED');
    }
  });

});
