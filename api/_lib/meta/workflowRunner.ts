import type { WorkflowPlan, WorkflowReceipt, WorkflowView } from '../../../src/lib/metaConnection/workflow.js';
import { adSetPayload, adPayload, creativePayload } from '../../../src/lib/metaConnection/workflow.js';
import { MetaApiError } from '../marketing/metaMarketingApi.js';
import type { WorkflowEdge } from '../../../src/lib/metaConnection/workflowPolicy.js';
export interface WorkflowStore {
  read():Promise<WorkflowView>;
  claim(key:string,retry:boolean):Promise<{receipt:WorkflowReceipt;claimed:boolean}>;
  finish(key:string,token:string,state:string,providerId?:string,evidence?:Record<string,unknown>,reason?:string):Promise<void>;
}
export interface WorkflowProvider {
  createReviewed(edge:WorkflowEdge,payload:Record<string,unknown>,validateOnly?:boolean):Promise<Record<string,unknown>>;
  workflowLookup(edge:WorkflowEdge,name:string,providerId?:string):Promise<Record<string,unknown>[]>;
}
export function edgeOf(step:WorkflowReceipt,plan:WorkflowPlan):WorkflowEdge {
  if(step.kind==='adset')return 'adsets';if(step.kind==='creative')return 'adcreatives';if(step.kind==='ad')return 'ads';
  const c=plan.content.find(x=>x.id===step.contentId)!;return c.media[step.variant].find(x=>x.fileId===step.fileId)!.kind==='video'?'advideos':'adimages';
}
export function workflowPayload(plan:WorkflowPlan,step:WorkflowReceipt,rows:WorkflowReceipt[]):Record<string,unknown> {
  if(step.kind==='adset')return adSetPayload(plan,step);
  if(step.kind==='creative')return creativePayload(plan,step,step.depends.map(key=>rows.find(x=>x.key===key)!));
  if(step.kind==='ad')return adPayload(step,rows.find(x=>x.key===step.depends[0])!.providerId!,rows.find(x=>x.key===step.depends[1])!.providerId!);
  throw Error('Media needs the approved bytes.');
}
export function verifyWorkflowObject(plan:WorkflowPlan,step:WorkflowReceipt,rows:WorkflowReceipt[],remote:Record<string,unknown>):Record<string,unknown>|null {
  const id=String(remote.hash??remote.id??'');if(!id||(step.providerId&&step.providerId!==id))return null;
  if(step.kind==='media') {
    const f=plan.content.find(x=>x.id===step.contentId)!.media[step.variant].find(x=>x.fileId===step.fileId)!;
    if(f.kind==='image') return remote.hash===id&&Number(remote.width)===f.width&&Number(remote.height)===f.height?{sha256:f.sha256,width:f.width,height:f.height}:null;
    const status=remote.status as {video_status?:string}|undefined;
    const thumbs=(remote.thumbnails as {data?:{uri:string;is_preferred?:boolean}[]}|undefined)?.data??[];
    const thumb=(thumbs.find(t=>t.is_preferred)??thumbs[0])?.uri;
    return status?.video_status==='ready'&&thumb?{sha256:f.sha256,thumbnail:thumb,ready:true}:null;
  }
  if(String(remote.account_id)!==String(planAccount()))return null;
  const p=workflowPayload(plan,step,rows);
  if(step.kind==='adset') {
    const t=remote.targeting as Record<string,unknown>|undefined,expected=p.targeting as Record<string,unknown>;
    if(remote.status!=='PAUSED'||String(remote.campaign_id)!==plan.metaCampaignId||Number(remote.lifetime_budget)!==p.lifetime_budget
      ||Date.parse(String(remote.end_time))!==Date.parse(String(p.end_time))
      ||remote.destination_type!==p.destination_type||remote.optimization_goal!==p.optimization_goal||!sameSet(t?.publisher_platforms,expected.publisher_platforms)
      ||!sameSet(t?.instagram_positions,expected.instagram_positions)||!sameSet(t?.device_platforms,expected.device_platforms)
      ||!(plan.settings.audience?includesExpected(t?.geo_locations,expected.geo_locations):sameGeo(t?.geo_locations,expected.geo_locations)))return null;
    return {status:'PAUSED',campaignId:plan.metaCampaignId,budget:p.lifetime_budget,endTime:p.end_time,targeting:t};
  }
  if(step.kind==='ad') {
    if(remote.status!=='PAUSED'||String(remote.adset_id)!==String(p.adset_id)||String((remote.creative as {id?:string})?.id)!==String((p.creative as {creative_id:string}).creative_id))return null;
    return {status:'PAUSED',adsetId:remote.adset_id,creativeId:(remote.creative as {id:string}).id};
  }
  const story=remote.object_story_spec as Record<string,unknown>|undefined,expected=p.object_story_spec as Record<string,unknown>;
  if(!story||String(story.page_id)!==String(expected.page_id)||String(story.instagram_user_id)!==String(expected.instagram_user_id))return null;
  const data=(story.link_data??story.video_data) as Record<string,unknown>|undefined,original=(expected.link_data??expected.video_data) as Record<string,unknown>;
  if(!data||data.message!==original.message||!expected.video_data&&data.image_hash!==original.image_hash||String(data.video_id??'')!==String(original.video_id??'')
    ||!includesExpected(data.call_to_action,original.call_to_action)||data.link!==original.link
    ||!includesExpected(data.child_attachments??null,original.child_attachments??null))return null;
  return {caption:original.message,pageId:story.page_id,instagramId:story.instagram_user_id};
}
import { metaAds } from '../../../src/lib/isolation/deployment.js';
const planAccount=()=>metaAds.adAccountId;
const sameSet=(a:unknown,b:unknown)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every(x=>b.includes(x));
function includesExpected(actual:unknown,expected:unknown):boolean {
  if(Array.isArray(expected))return Array.isArray(actual)&&actual.length===expected.length&&expected.every((x,i)=>includesExpected(actual[i],x));
  if(expected&&typeof expected==='object')return !!actual&&typeof actual==='object'&&Object.entries(expected).every(([k,v])=>includesExpected((actual as Record<string,unknown>)[k],v));
  return actual===expected;
}
function sameGeo(actual:unknown,expected:unknown):boolean {
  if(!actual||typeof actual!=='object'||!expected||typeof expected!=='object')return false;
  const a=actual as Record<string,unknown>,e=expected as Record<string,unknown>;
  if(Object.keys(a).some(k=>!['countries','cities','location_types'].includes(k)))return false;
  if(e.countries)return sameSet(a.countries,e.countries)&&a.cities===undefined;
  return a.countries===undefined&&includesExpected(a.cities,e.cities);
}
/** One durable step per request. Unknown outcomes ONLY reconcile, never POST again. */
export async function runWorkflowStep(store:WorkflowStore,provider:WorkflowProvider,key:string,retry:boolean,
  mediaPayload:(plan:WorkflowPlan,step:WorkflowReceipt)=>Promise<Record<string,unknown>>):Promise<WorkflowView> {
  let view=await store.read();if(!view.plan)throw Error('Prepare and review the campaign first.');
  const step=view.steps.find(x=>x.key===key);if(!step)throw Error('Unknown workflow step.');
  if(step.depends.some(dep=>view.steps.find(x=>x.key===dep)?.state!=='created'))throw Error('Complete and verify the preceding steps first.');
  // Detect changed file bytes BEFORE claiming a new outbound operation.
  const payload=step.kind==='media'&&(step.state==='pending'||step.state==='rejected'&&retry)
    ?await mediaPayload(view.plan,step):step.kind!=='media'?workflowPayload(view.plan,step,view.steps):null;
  const {receipt,claimed}=await store.claim(key,retry),edge=edgeOf(receipt,view.plan);
  if(claimed) {
    try {
      if(!payload)throw Error('Approved payload unavailable.');
      const result=await provider.createReviewed(edge,payload);
      const image=Object.values((result.images??{}) as Record<string,Record<string,unknown>>)[0];
      const id=String(result.id??image?.hash??'');if(!id)throw Error('Provider outcome unconfirmed.');
      await store.finish(key,receipt.token!,'attempted',id);
    }catch(e) {
      const rejected=e instanceof MetaApiError&&e.httpStatus<500&&[10,100,190,200].includes(e.code??-1);
      await store.finish(key,receipt.token!,rejected?'rejected':'uncertain',undefined,undefined,rejected?`meta_error_${(e as MetaApiError).code}_${(e as MetaApiError).subcode??0}`:'creation_unconfirmed');
      return store.read();
    }
  }
  view=await store.read();const current=view.steps.find(x=>x.key===key)!;
  if(current.state==='rejected'||current.state==='pending')return view;
  try {
    const matches=await provider.workflowLookup(edge,current.name,current.providerId);
    const evidence=matches.length===1?verifyWorkflowObject(view.plan!,current,view.steps,matches[0]!):null;
    await store.finish(key,current.token!,evidence?'created':'uncertain',evidence?String(matches[0]!.hash??matches[0]!.id):undefined,evidence??undefined,evidence?undefined:'provider_result_not_confirmed');
  }catch(e) {await store.finish(key,current.token!,'uncertain',undefined,undefined,e instanceof MetaApiError&&[4,17,32,613].includes(e.code??-1)?`meta_rate_limit_${e.retryAfterSeconds??60}`:'provider_verification_unavailable');}
  return store.read();
}
