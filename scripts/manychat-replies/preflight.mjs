import { randomUUID } from 'node:crypto';
import { ReplyBrowser } from './browser.mjs';
import { prepareReply } from './sender.mjs';

/** Validate the saved source login with the same sealed adapter, without sending. */
export async function probeReplySource(store,env,{browserFactory=()=>new ReplyBrowser(env),prepare=prepareReply}={}) {
  const token=randomUUID();
  if(!await store.lease(token,'acquire'))throw new Error('browser_busy');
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
    if(closed)await store.lease(token,'release');else throw new Error('browser_release_unconfirmed_lease_retained');
  }
}
