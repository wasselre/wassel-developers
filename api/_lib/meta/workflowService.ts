import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { metaAds } from '../../../src/lib/isolation/deployment.js';
import { MetaMarketingClient } from '../marketing/metaMarketingApi.js';
import { campaignMetaConfig, MetaConfigUnavailable } from './managed.js';
import { campaignRequest } from './campaigns.js';
import { inspectContent, mediaUploadPayload } from './workflowMedia.js';
import { runWorkflowStep, type WorkflowStore } from './workflowRunner.js';
import { workflowSteps, validateSettings, publicWorkflowView, type WorkflowPlan, type WorkflowSettings, type WorkflowView, type WorkflowReceipt } from '../../../src/lib/metaConnection/workflow.js';
import { applyAdSettings, DEFAULT_AD_SETTINGS, enabledVariants, type PaidAdSettings } from '../../../src/lib/metaConnection/adSettings.js';
import { audienceTargeting, audienceTargetingAllowed } from '../../../src/lib/metaConnection/workflowPolicy.js';

/** The company's paid ad settings. A database that has not run their migration yet uses the product's defaults. */
async function readAdSettings(db:SupabaseClient):Promise<PaidAdSettings> {
  const r=await db.from('app_marketing_ad_settings').select('*').eq('id',true).maybeSingle();
  if(r.error){if(['42P01','PGRST205'].includes((r.error as {code?:string}).code??''))return DEFAULT_AD_SETTINGS;throw new AuthError(503,'Paid ad settings are unavailable.');}
  return (r.data as PaidAdSettings|null)??DEFAULT_AD_SETTINGS;
}
const rowReceipt=(r:Record<string,unknown>):WorkflowReceipt=>({...r.definition as WorkflowReceipt,state:r.state as WorkflowReceipt['state'],providerId:r.provider_id as string|undefined,evidence:r.evidence as Record<string,unknown>|undefined,reason:r.reason as string|undefined,token:r.attempt_token as string|undefined,checkedAt:r.checked_at as string|undefined});
export async function workflowService(db:SupabaseClient,id:string,action:'status'|'options'|'prepare'|'step',payload:Record<string,unknown>={}):Promise<unknown> {
  const campaign=await db.from('mos_campaigns').select('id,name,objective,requirements').eq('id',id).is('archived_at',null).maybeSingle();
  if(campaign.error||!campaign.data)throw new AuthError(404,'Campaign unavailable.');
  const read=async():Promise<WorkflowView>=>{
    const [plan,steps]=await Promise.all([db.from('app_meta_workflows').select('plan').eq('campaign_id',id).maybeSingle(),db.from('app_meta_workflow_steps').select('*').eq('campaign_id',id)]);
    if(plan.error||steps.error)throw new AuthError(503,'The full advertising workflow is not installed on this version.');
    return {plan:plan.data?.plan??null,steps:(steps.data??[]).map(rowReceipt),advertisingEnabled:false};
  };
  if(action==='status')return publicWorkflowView(await read());
  let cfg;try{cfg=await campaignMetaConfig();}catch(error){if(error instanceof MetaConfigUnavailable)throw new AuthError(error.status,error.message);throw new AuthError(503,'Meta asset settings do not match this deployment.');}
  if(!cfg)throw new AuthError(503,'Meta connection credentials are missing.');
  const provider=new MetaMarketingClient(cfg);
  if(action==='options')return provider.workflowOptions(typeof payload.q==='string'?payload.q:undefined);
  if(process.env.APP_META_WORKFLOW_ENABLED!=='true')throw new AuthError(503,'The full paused workflow is not configured.');
  const service=makeServiceClient('api:app-meta-workflow');if(!service)throw new AuthError(503,'Workflow server storage is unavailable.');
  const rpc=async(operation:string,values:Record<string,unknown>)=>{
    const result=await service.rpc('app_meta_workflow_service',{p_action:operation,p_payload:{campaign_id:id,ad_account_id:metaAds.adAccountId,...values}});
    if(result.error)throw new AuthError(result.error.message.includes('META:RATE_LIMIT')?429:409,result.error.message.includes('META:RATE_LIMIT')?'Meta has temporarily rate-limited this check. Wait before rechecking the same request.':'The workflow or approval changed. Recheck it before continuing.');return result.data as Record<string,unknown>;
  };
  if(action==='prepare') {
    const ad=await readAdSettings(db);
    const settings=applyAdSettings(payload.settings as WorkflowSettings,ad);
    if(ad.saved_audience_required&&!ad.saved_audience_id)throw new AuthError(409,'Choose the required Saved Audience in the paid ad settings first.');
    if(ad.saved_audience_id) {
      const audience=(await provider.listSavedAudiences()).find(x=>x.id===ad.saved_audience_id);
      if(!audience?.targeting)throw new AuthError(409,'The Saved Audience in the paid ad settings is no longer available at Meta.');
      const targeting=audienceTargeting(audience.targeting);
      if(!audienceTargetingAllowed(targeting))throw new AuthError(409,'This Saved Audience narrows age or gender, or uses targeting the app does not send. Housing ads reach every adult from 18 to 65+.');
      settings.audience={id:audience.id,name:audience.name,targeting};delete settings.city;
    }
    try{validateSettings(settings,campaign.data.objective);}catch(e){throw new AuthError(400,e instanceof Error?e.message:'Invalid advertising settings.');}
    const account=await provider.getAdAccount();if(account.currency!==ad.currency||account.account_status!==1)throw new AuthError(409,`This workflow requires the connected active ${ad.currency} ad account.`);
    const ids=payload.content_ids;
    if(!Array.isArray(ids)||!ids.length||ids.length>10||new Set(ids).size!==ids.length||ids.some(x=>typeof x!=='string'||!/^[0-9a-f-]{36}$/i.test(x)))throw new AuthError(400,'Choose one to ten approved creatives.');
    const existing=await campaignRequest(db,id,'recheck');if(existing.state!=='created'||!existing.metaId)throw new AuthError(409,'Create and verify the paused campaign first.');
    if(settings.destination==='instant_form') {
      const options=await provider.workflowOptions();const form=options.forms.find(x=>String(x.id)===settings.leadFormId&&x.status==='ACTIVE');
      if(!form||String(form.page_id)!==cfg.pageId)throw new AuthError(400,options.formsError??'Select a published lead form belonging to the approved Page.');
    }
    if(settings.city) {
      // The location key is verified independently of caller JSON; only Meta SA city results are selectable.
      if(typeof payload.city_name!=='string')throw new AuthError(400,'Choose a verified Saudi city.');
      const options=await provider.workflowOptions(payload.city_name);if(!options.cities.some(x=>String(x.key)===settings.city&&x.country_code==='SA'&&x.type==='city'))throw new AuthError(400,'Saudi city could not be verified.');
    }
    const result=await db.from('mos_content').select('id,title,data,purpose').eq('campaign_id',id).in('id',ids).is('archived_at',null);
    if(result.error||result.data?.length!==ids.length||result.data.some(x=>!['paid','both'].includes(x.purpose)))throw new AuthError(400,'Selected paid creatives are unavailable.');
    const plan:WorkflowPlan={campaignId:id,campaignName:campaign.data.name,objective:campaign.data.objective,metaCampaignId:existing.metaId,settings,content:[],...(settings.city?{cityName:payload.city_name as string}:{})};
    for(const row of result.data)try{plan.content.push(await inspectContent(db,row,enabledVariants(ad)));}catch(e){throw new AuthError(400,e instanceof Error?e.message:'Approved file preflight failed.');}
    await rpc('prepare',{plan,steps:workflowSteps(plan)});return publicWorkflowView(await read());
  }
  const store:WorkflowStore={read,claim:async(key,retry)=>{const r=await rpc('claim',{key,retry});return {receipt:rowReceipt(r),claimed:r.claimed===true};},
    finish:async(key,token,state,providerId,evidence,reason)=>{await rpc('finish',{key,token,state,...(providerId?{provider_id:providerId}:{}),...(evidence?{evidence}:{}),...(reason?{reason}: {})});}};
  if(typeof payload.key!=='string'||payload.key.length>200||typeof payload.retry!=='boolean')throw new AuthError(400,'Choose a saved workflow step.');
  const parent=await campaignRequest(db,id,'recheck');if(parent.state!=='created')throw new AuthError(409,'The campaign could not be confirmed at Meta. Recheck the campaign first.');
  return publicWorkflowView(await runWorkflowStep(store,provider,payload.key,payload.retry,async(plan,step)=>{try{return await mediaUploadPayload(db,plan,step);}catch(e){throw new AuthError(400,e instanceof Error?e.message:'Approved media changed.');}}));
}
