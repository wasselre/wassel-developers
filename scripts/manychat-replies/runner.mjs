import { randomUUID } from 'node:crypto';
import { prepareReply } from './sender.mjs';
import { ReplyBrowser } from './browser.mjs';
// Before a reply is claimed nothing has been prepared or sent, so a failure there
// is transient. Once a reply is claimed, any failure records it (blocked or
// uncertain) and stops the worker; it is never sent again. When the database is
// down the thrown error carries what is needed to record the reply and free the
// lease later (supervisor.mjs). Only an unconfirmed browser close keeps the lease.
export async function runReplyOnce(store,env,{browserFactory=()=>new ReplyBrowser(env),prepare=prepareReply,ready=async()=>{}}={}){
  const token=randomUUID();
  const tag=(error,extra)=>Object.assign(error instanceof Error?error:new Error('queue_unavailable'),{leaseToken:token,...extra});
  // A lost acquire reply may still have committed: the supervisor releases the token.
  if(!await store.lease(token,'acquire').catch(error=>{throw tag(error,{phase:'preflight',stopAfter:false});}))return {status:'browser_busy'};
  let job,browser,result,outcome,failure,phase='preflight';
  try{
    // A retained lease after a killed/uncertain session must not report ready.
    await ready();
    // A lost claim reply may have claimed a reply: recovery blocks it unsent.
    phase='claim';job=await store.claim(token);phase='job';
    if(!job)outcome={status:'idle'};
    else{
      browser=browserFactory();const page=await browser.open();
      const adapter=await prepare(page,job,(window,baseline)=>store.begin(token,job.request_id,window,baseline));
      result=await adapter.send();await store.finish(token,job.request_id,result);
      outcome={requestId:job.request_id,status:result.state};
    }
  }catch(error){
    if(!job)failure=tag(error,{phase,stopAfter:false});
    else{
      // Error strings are intentionally sanitized. Do not log vendor payloads.
      outcome={requestId:job.request_id,status:'stopped',code:'reply_requires_review'};
      // A send result that could not be written is recorded later; the worker then continues.
      try{await store.fail(token,job.request_id,error.message);}
      catch{failure=tag(new Error('reply_unrecorded'),{phase:'job',requestId:job.request_id,result,reason:error.message,stopAfter:!result,outcome:result?{requestId:job.request_id,status:result.state}:outcome});}
    }
  }
  if(browser){try{await browser.close();}catch{throw new Error('browser_release_unconfirmed_lease_retained');}}
  if(failure)throw failure;
  try{await store.lease(token,'release');}
  catch{throw tag(new Error('unfinished_job_lease_retained'),{phase:'release',stopAfter:outcome.status==='stopped',outcome});}
  return outcome;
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
