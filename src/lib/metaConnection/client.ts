import { supabase } from '../supabase';
import type { MetaConnectionStatus } from './types';
import type { MetaCampaignDraft } from './drafts';
import type { WorkflowSettings, WorkflowView } from './workflow';
import {privateFileUrl} from '../files/privateUrls';

async function workflowRequest(campaignId:string,body?:Record<string,unknown>,view='workflow',q?:string):Promise<unknown> {
  const session=await supabase?.auth.getSession();if(!session?.data.session)throw Error('Sign in to manage Meta drafts.');
  const query=new URLSearchParams({campaign_id:campaignId,view});if(q)query.set('q',q);
  const r=await fetch(body?'/api/meta':`/api/meta?${query}`,{method:body?'POST':'GET',signal:AbortSignal.timeout(65000),
    headers:{Authorization:`Bearer ${session.data.session.access_token}`,...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify({campaign_id:campaignId,...body})}:{})});
  const result=await r.json().catch(()=>({error:'Workflow response unavailable.'}));if(!r.ok)throw Error(result.error??'Workflow could not be confirmed.');return result;
}
export const loadMetaWorkflow=(id:string)=>workflowRequest(id) as Promise<WorkflowView>;
export const prepareMetaWorkflow=(id:string,settings:WorkflowSettings,contentIds:string[],cityName?:string)=>workflowRequest(id,{action:'workflow_prepare',settings,content_ids:contentIds,...(cityName?{city_name:cityName}:{})}) as Promise<WorkflowView>;
export const runMetaWorkflowStep=(id:string,key:string,retry=false)=>workflowRequest(id,{action:'workflow_step',key,retry}) as Promise<WorkflowView>;
export const metaWorkflowOptions=(id:string,q?:string)=>workflowRequest(id,undefined,'options',q) as Promise<{forms:{id:string;name:string;status:string}[];cities:{key:string;name:string;country_code:string;type:string}[];formsError?:string}>;
export async function previewMetaApprovedFile(fileId:string):Promise<string> {if(!supabase)throw Error('Sign in to review the approved export.');return (await privateFileUrl(supabase,fileId)).url;}

export async function loadMetaConnection(): Promise<MetaConnectionStatus> {
  const session = await supabase?.auth.getSession();
  if (!session?.data.session) throw new Error('Sign in to check the Meta connection.');
  const response = await fetch('/api/meta', { headers: { Authorization: `Bearer ${session.data.session.access_token}` }, signal: AbortSignal.timeout(25000) });
  if (!response.ok) {
    if (response.status === 403) throw new Error('Marketing administrator access is required.');
    if (response.status === 401) throw new Error('Sign in again to check the Meta connection.');
    throw new Error('The Meta connection service is unavailable on this version.');
  }
  return response.json() as Promise<MetaConnectionStatus>;
}

export async function metaCampaignRequest(campaignId: string, action?: 'create_paused' | 'retry_paused' | 'recheck'): Promise<MetaCampaignDraft> {
  const session = await supabase?.auth.getSession();
  if (!session?.data.session) throw new Error('Sign in to manage Meta campaign drafts.');
  const response = await fetch(action ? '/api/meta' : `/api/meta?campaign_id=${encodeURIComponent(campaignId)}`, {
    method: action ? 'POST' : 'GET', signal: AbortSignal.timeout(65000),
    headers: { Authorization: `Bearer ${session.data.session.access_token}`, ...(action ? { 'Content-Type': 'application/json' } : {}) },
    ...(action ? { body: JSON.stringify({ action, campaign_id: campaignId }) } : {}),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error ?? 'Meta campaign request could not be confirmed.');
  }
  return response.json() as Promise<MetaCampaignDraft>;
}
