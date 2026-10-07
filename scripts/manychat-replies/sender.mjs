import { jobIntent, pageScope, validateDetails, validateHistory, validateSend, findRecordedReply, ORIGIN, SEND_PATH } from './protocol.mjs';

/** Installs the finite write gate before navigation. Never retries a source send. */
export async function prepareReply(page, job, beginAttempt) {
  const intent = jobIntent(job);
  if (page.url() !== 'about:blank') throw new Error('preparation_failed');
  await page.routeWebSocket('**/*', socket => socket.close());
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  let armed = false, consumed = false, forwarded = false, attemptStartedAt = null, details, baseline = [], gateError;
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === ORIGIN && url.pathname === SEND_PATH) {
      if (!armed || consumed) { await route.abort('blockedbyclient'); return; }
      consumed = true; armed = false;
      try {
        pageScope(page.url(), intent);
        if (Date.parse(job.expires_at) <= Date.now() || !Number.isFinite(Date.parse(job.expires_at))) throw new Error('queue_expired');
        validateSend({ method: request.method(), url: request.url(), body: JSON.parse(request.postData()) }, intent, details);
        // Commit BEFORE forwarding. A lost DB response never permits a send.
        if(await beginAttempt(details.user.ts_wa_customer_service_window_until, baseline)!==true)throw new Error('preparation_failed');
        attemptStartedAt = Date.now(); forwarded = true; await route.continue();
      } catch (error) { gateError = ['window_closed','queue_expired','recipient_changed'].includes(error.message) ? error.message : 'preparation_failed'; await route.abort('blockedbyclient'); }
      return;
    }
    const readPost = request.method() === 'POST' && url.origin === ORIGIN && url.pathname === '/fb1569714/im/loadThreads';
    if (!['GET','HEAD','OPTIONS'].includes(request.method()) && !readPost) { await route.abort('blockedbyclient'); return; }
    await route.continue();
  });
  const requestPending = page.waitForRequest(request => { const url = new URL(request.url()); return url.origin === ORIGIN && url.pathname === '/fb1569714/im/loadMessages' && url.searchParams.get('user_id') === intent.contactId; }, { timeout: 25000 });
  const navigation = await Promise.allSettled([requestPending, page.goto(`${ORIGIN}/fb1569714/chat/${intent.contactId}`, { waitUntil: 'domcontentloaded' })]);
  if (navigation.some(result => result.status === 'rejected')) throw new Error('source_unavailable');
  const native = await navigation[0].value.allHeaders();
  const headers = Object.fromEntries(['x-csrf-token','x-frontend-bundle','x-requested-with','use-new-error-format'].filter(key => native[key]).map(key => [key,native[key]]));
  if (!headers['x-csrf-token']) throw new Error('source_unavailable');
  const read = async kind => {
    pageScope(page.url(), intent);
    const path = kind === 'details' ? '/fb1569714/subscribers/details?user_id='+intent.contactId : '/fb1569714/im/loadMessages?user_id='+intent.contactId+'&limit=50&type=whatsapp';
    const data = await page.evaluate(async ({ path, headers }) => {
      const response = await fetch(path, { headers, credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error('source_unavailable'); return response.json();
    }, { path, headers });
    if (kind === 'details') validateDetails(data,intent); else validateHistory(data,intent);
    return data;
  };
  return {
    intent, read,
    async send() {
      if(consumed)throw new Error('preparation_failed');
      await page.getByRole('combobox',{name:'Status',exact:true}).waitFor({timeout:25000});
      const channel = page.getByRole('tab',{name:'WhatsApp',exact:true}), reply = page.getByRole('tab',{name:'Reply',exact:true});
      if (await channel.count()!==1 || await reply.count()!==1 || await channel.getAttribute('aria-selected')!=='true' || await reply.getAttribute('aria-selected')!=='true') throw new Error('preparation_failed');
      const editor = page.getByPlaceholder('Type here or send a template message',{exact:true}), button = page.getByRole('button',{name:'Send WhatsApp',exact:true});
      await editor.waitFor({timeout:25000});
      if (await editor.count()!==1 || await button.count()!==1 || await editor.inputValue()) throw new Error('preparation_failed');
      details = await read('details'); baseline = validateHistory(await read('history'),intent).map(row => String(row.message_id));
      await editor.fill(intent.text);
      if (await editor.inputValue()!==intent.text || !await button.isEnabled()) throw new Error('preparation_failed');
      // A fresh source check immediately before the controlled click.
      details = await read('details'); pageScope(page.url(),intent);
      const responsePending = page.waitForResponse(response => { const url = new URL(response.url()); return url.origin === ORIGIN && url.pathname === SEND_PATH && response.request().method()==='POST'; }, { timeout:25000 });
      armed = true;
      const outcomes = await Promise.allSettled([responsePending, button.click({timeout:10000})]); armed = false;
      if (gateError) throw new Error(gateError);
      if (!forwarded) throw new Error('preparation_failed');
      const httpStatus = outcomes[0].status === 'fulfilled' ? outcomes[0].value.status() : null;
      let acknowledgedEvents=[];
      if(outcomes[0].status==='fulfilled'){
        if(httpStatus!==200)return {state:'uncertain',httpStatus};
        try{
          const ack=await outcomes[0].value.json();
          if(ack.state!==true)return {state:'uncertain',httpStatus};
          // Bind history confirmation to native acknowledgement identities when
          // the response exposes complete source events. Never log raw bodies.
          if(Array.isArray(ack.messages)){
            try{acknowledgedEvents=validateHistory({...ack,limiter:null},intent).map(row=>String(row.message_id));}catch{}
          }
        }catch{ /* Lost/non-JSON ack: exact new history is the remaining evidence. */ }
      }
      for (let i=0;i<4;i++) {
        if (i) await new Promise(resolve => setTimeout(resolve,3000));
        const recorded = findRecordedReply(await read('history'),intent,baseline,attemptStartedAt,acknowledgedEvents);
        if (recorded) return { state:'confirmed', ...recorded, httpStatus };
      }
      return { state:'uncertain', httpStatus };
    },
    async reconcile(baseline, attemptedAt) {
      // No editor fill, arming, send control or mutation is available here.
      return findRecordedReply(await read('history'),intent,baseline,attemptedAt);
    },
  };
}
