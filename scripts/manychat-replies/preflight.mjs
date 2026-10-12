import { randomUUID } from 'node:crypto';
import { ReplyBrowser } from './browser.mjs';
import { prepareReply } from './sender.mjs';

/** Validate the saved source login with the same sealed adapter, without sending. */
export async function probeReplySource(store,env,{browserFactory=()=>new ReplyBrowser(env),prepare=prepareReply}={}) {
  const token=randomUUID();
  // A failed lease call may still have committed: the supervisor releases this token.
  const tag=error=>Object.assign(error instanceof Error?error:new Error('queue_unavailable'),{leaseToken:token});
  if(!await store.lease(token,'acquire').catch(error=>{throw tag(error);}))throw new Error('browser_busy');
  let browser,closed=true;
  try {
    const contact=await store.probeContact();
    browser=browserFactory();const page=await browser.open();
    const adapter=await prepare(page,{account_id:'1569714',request_id:randomUUID(),contact_id:contact.contact_id,
      recipient_wa_id:contact.whatsapp_id,text_content:'read-only source readiness probe',expires_at:new Date(Date.now()+300000).toISOString()},
    ()=>{throw new Error('readiness_cannot_send');});
    await adapter.read('history');
    return {status:'source_ready',accountId:'1569714'};
  } finally {
    try{await browser?.close();}catch{closed=false;}
    if(closed)await store.lease(token,'release').catch(error=>{throw tag(error);});else throw new Error('browser_release_unconfirmed_lease_retained');
  }
}
