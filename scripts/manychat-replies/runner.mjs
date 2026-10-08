import { randomUUID } from 'node:crypto';
import { prepareReply } from './sender.mjs';
import { ReplyBrowser } from './browser.mjs';
export async function runReplyOnce(store,env,{browserFactory=()=>new ReplyBrowser(env),prepare=prepareReply,ready=async()=>{}}={}){
  const token=randomUUID();
  if(!await store.lease(token,'acquire'))return {status:'browser_busy'};
  let job,browser,cleanupError;
  try{
    // A retained lease after a killed/uncertain session must not report ready.
    await ready();
    job=await store.claim(token);
    if(!job)return {status:'idle'};
    browser=browserFactory();const page=await browser.open();
    const adapter=await prepare(page,job,(window,baseline)=>store.begin(token,job.request_id,window,baseline));
    const result=await adapter.send();await store.finish(token,job.request_id,result);
    return {requestId:job.request_id,status:result.state};
  }catch(error){
    if(job)await store.fail(token,job.request_id,error.message);
    // Error strings are intentionally sanitized. Do not log vendor payloads.
    return {requestId:job?.request_id,status:'stopped',code:'reply_requires_review'};
  }finally{
    if(browser){try{await browser.close();}catch{cleanupError=new Error('browser_release_unconfirmed_lease_retained');}}
    if(!cleanupError){try{await store.lease(token,'release');}catch{cleanupError=new Error('unfinished_job_lease_retained');}}
    if(cleanupError)throw cleanupError;
  }
}
export async function reconcileReply(store,env,requestId,{browserFactory=()=>new ReplyBrowser(env),prepare=prepareReply}={}){
  const job=await store.read(requestId);
  if(job.state!=='uncertain'||!Array.isArray(job.baseline_event_ids)||!job.attempted_at)throw new Error('reconciliation_unavailable');
  const token=randomUUID();if(!await store.lease(token,'acquire'))throw new Error('browser_busy');
  let browser,closed=true;
  try{
    browser=browserFactory();const page=await browser.open();
    const adapter=await prepare(page,job,()=>{throw new Error('reconciliation_cannot_send');});
    const recorded=await adapter.reconcile(job.baseline_event_ids,Date.parse(job.attempted_at));
    // The original attempt token is retained in the ledger. Transfer is not
    // automatic; a reconciliation RPC verifies the new account lease below.
    if(recorded)await store.rpc('reply_reconcile',{p_token:token,p_request:requestId,p_event:recorded.eventId,p_message:recorded.messageId});
    return {requestId,status:recorded?'confirmed':'uncertain'};
  }finally{
    try{await browser?.close();}catch{closed=false;}
    if(closed)await store.lease(token,'release');else throw new Error('browser_release_unconfirmed_lease_retained');
  }
}
