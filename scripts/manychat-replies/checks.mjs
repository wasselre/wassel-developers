import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobIntent,validateDetails,validateSend,findRecordedReply,SEND_PATH } from './protocol.mjs';
import { runReplyOnce,reconcileReply } from './runner.mjs';
import { ReplyBrowser } from './browser.mjs';
import { prepareReply } from './sender.mjs';
import { probeReplySource } from './preflight.mjs';
const job={account_id:'1569714',request_id:'10000000-0000-4000-8000-000000000001',contact_id:'123',recipient_wa_id:'966500000001',text_content:'exact text',expires_at:new Date(Date.now()+300000).toISOString()};
const intent=jobIntent(job),now=Date.now(),details={state:true,user:{user_id:'123',wa_id:job.recipient_wa_id,ts_wa_customer_service_window_until:now/1000+3600}};
const request={method:'POST',url:'https://app.manychat.com'+SEND_PATH+'?clear_question_context=true',body:{type:'text',user_id:'123',text:intent.text,pause_automation:true,timestamp:now/1000}};
const event=(id='new',text=intent.text)=>({message_id:id,page_id:'1569714',user_id:'123',timestamp:now/1000,type:'msgout_lc_whatsapp',model:{messages:[{type:'text',content:{text},_mid:'wamid.'+id}]}});
test('native one-contact payload cannot change account, target, text, flags or query',()=>{
  validateSend(request,intent,details,now);
  for(const candidate of [{...request,method:'GET'},{...request,url:request.url+'&other=true'},{...request,body:{...request.body,pause_automation:false}},{...request,body:{...request.body,user_id:'456'}},{...request,body:{...request.body,text:'changed'}},{...request,body:{...request.body,request_id:'extra'}}])assert.throws(()=>validateSend(candidate,intent,details,now));
  assert.throws(()=>jobIntent({...job,contact_id:123}));assert.throws(()=>jobIntent({...job,account_id:'999'}));
});
test('source phone changes and expired windows block preflight',()=>{
  assert.throws(()=>validateDetails({...details,user:{...details.user,wa_id:'966500000002'}},intent,now),/recipient_changed/);
  assert.throws(()=>validateDetails({...details,user:{...details.user,ts_wa_customer_service_window_until:now/1000-1}},intent,now),/window_closed/);
});
test('source reconciliation uses actual native content text and new event identity',()=>{
  const history={state:true,limiter:null,messages:[event('old'),event()]};
  assert.equal(findRecordedReply(history,intent,['old'],now).eventId,'new');
  assert.equal(findRecordedReply({...history,messages:[event('old')]},intent,['old'],now),null);
  assert.equal(findRecordedReply({...history,messages:[event('1'),event('2')]},intent,[],now),null);
  assert.equal(findRecordedReply({...history,messages:[{...event(),timestamp:now/1000+100}]},intent,[],now),null);
  assert.equal(findRecordedReply(history,intent,['old'],now,['another-source-id']),null);
});
function fixture(result={state:'confirmed',eventId:'new',messageId:'wamid.new'}){
  const calls=[];return{calls,store:{lease:async(_t,action)=>{calls.push(action);return true;},claim:async()=>job,begin:async()=>{calls.push('durable-attempt');},finish:async()=>{calls.push('finish');},fail:async()=>{calls.push('fail');}},browser:{open:async()=>({}),close:async()=>{calls.push('close');}},prepare:async(_p,_j,begin)=>({send:async()=>{await begin(1,[]);calls.push('source-send');return result;}})};
}
test('runner persists attempt before source send and closes browser before lease release',async()=>{
  const f=fixture();const result=await runReplyOnce(f.store,{}, {browserFactory:()=>f.browser,prepare:f.prepare});
  assert.equal(result.status,'confirmed');assert.deepEqual(f.calls,['acquire','durable-attempt','source-send','finish','close','release']);
});
test('a retained browser lease never announces worker readiness or claims a reply',async()=>{
  const f=fixture();f.store.lease=async()=>false;let ready=0;
  const result=await runReplyOnce(f.store,{}, {ready:async()=>{ready++;},browserFactory:()=>f.browser,prepare:f.prepare});
  assert.equal(result.status,'browser_busy');assert.equal(ready,0);assert.deepEqual(f.calls,[]);
});
test('source readiness validates history without enqueue, editor fill or send',async()=>{
  const f=fixture();f.store.probeContact=async()=>({contact_id:'123',whatsapp_id:job.recipient_wa_id});
  const prepare=async(_page,_job,begin)=>({read:async(kind)=>{assert.equal(kind,'history');assert.throws(begin,/cannot_send/);f.calls.push('source-read');},send:()=>{throw new Error('must not send');}});
  assert.equal((await probeReplySource(f.store,{}, {browserFactory:()=>f.browser,prepare})).status,'source_ready');
  assert.deepEqual(f.calls,['acquire','source-read','close','release']);
});
test('failed readiness and uncertain browser release never free the retained lease',async()=>{
  const f=fixture();f.store.probeContact=async()=>({contact_id:'123',whatsapp_id:job.recipient_wa_id});f.browser.close=async()=>{throw new Error('unknown');};
  await assert.rejects(probeReplySource(f.store,{}, {browserFactory:()=>f.browser,prepare:async()=>({read:async()=>{throw new Error('source_unavailable');}})}),/lease_retained/);
  assert.equal(f.calls.includes('release'),false);
});
test('uncertain source result is recorded once and never automatically retried',async()=>{
  const f=fixture({state:'uncertain'});const result=await runReplyOnce(f.store,{}, {browserFactory:()=>f.browser,prepare:f.prepare});
  assert.equal(result.status,'uncertain');assert.equal(f.calls.filter(v=>v==='source-send').length,1);
});
test('unconfirmed browser close retains account lease and stops the runtime',async()=>{
  const f=fixture();f.browser.close=async()=>{throw new Error('unknown');};
  await assert.rejects(runReplyOnce(f.store,{}, {browserFactory:()=>f.browser,prepare:f.prepare}),/lease_retained/);
  assert.equal(f.calls.includes('release'),false);
});
test('lost durable acknowledgement never reaches source send',async()=>{
  const f=fixture();f.store.begin=async()=>{throw new Error('timeout');};
  const result=await runReplyOnce(f.store,{}, {browserFactory:()=>f.browser,prepare:f.prepare});assert.equal(result.status,'stopped');assert.equal(f.calls.includes('source-send'),false);assert.equal(f.calls.includes('fail'),true);
});
test('reconciliation exposes only source reads and cannot prepare another send',async()=>{
  const f=fixture();f.store.read=async()=>({...job,state:'uncertain',baseline_event_ids:['old'],attempted_at:new Date(now).toISOString()});f.store.rpc=async()=>{f.calls.push('reconcile-record');};
  const prepare=async(_p,_j,begin)=>({reconcile:async()=>{assert.throws(begin,/cannot_send/);return{eventId:'new',messageId:'wamid.new'};},send:()=>{throw new Error('must not send');}});
  const result=await reconcileReply(f.store,{},job.request_id,{browserFactory:()=>f.browser,prepare});assert.equal(result.status,'confirmed');assert.deepEqual(f.calls,['acquire','reconcile-record','close','release']);
});
test('Browserbase verifies authorized project before session creation',async()=>{
  let writes=0;const browser=new ReplyBrowser({BROWSERBASE_API_KEY:'synthetic',BROWSERBASE_PROJECT_ID:'approved',MANYCHAT_BROWSERBASE_CONTEXT_ID:'synthetic-context'},async(_url,init)=>{if(init.method==='POST')writes++;return{ok:true,json:async()=>({projectId:'foreign'})};});
  await assert.rejects(browser.open(),/project_mismatch/);assert.equal(writes,0);await browser.close();
});
test('regional CDP host is bound to the returned region and excludes lookalike domains',async()=>{
  for(const host of ['connect.usw2.browserbase.com','connect.usw2.browserbase.com.attacker.example']){
    let connections=0;
    const browser=new ReplyBrowser({BROWSERBASE_API_KEY:'synthetic',BROWSERBASE_PROJECT_ID:'approved',MANYCHAT_BROWSERBASE_CONTEXT_ID:'synthetic-region-test'},
      async(_url,init)=>({ok:true,json:async()=>init.method==='POST'&&_url.endsWith('/sessions')?
        {projectId:'approved',id:'synthetic',region:'us-west-2',connectUrl:'wss://'+host+'/?session=synthetic'}:{projectId:'approved',status:'COMPLETED'}}),
      async()=>{connections++;return{contexts:()=>[{newPage:async()=>({})}],close:async()=>{}};});
    try{if(host.endsWith('.example'))await assert.rejects(browser.open(),/connection_mismatch/);else await browser.open();}
    finally{await browser.close();}
    assert.equal(connections,host.endsWith('.example')?0:1);
  }
});
function pageFixture({draft='',selected=true,disabled=false,duplicate=false}={}){
  const calls=[];let routeHandler,url='about:blank',value=draft,history={state:true,limiter:null,messages:[event('old')]};
  const native={allHeaders:async()=>({'x-csrf-token':'opaque-fixture'})};
  const request=()=>({method:()=> 'POST',url:()=> 'https://app.manychat.com'+SEND_PATH+'?clear_question_context=true',postData:()=>JSON.stringify({type:'text',user_id:job.contact_id,timestamp:Date.now()/1000,pause_automation:true,text:job.text_content})});
  const dispatch=async()=>routeHandler({request,abort:async()=>{calls.push('aborted');},continue:async()=>{calls.push('forwarded');history={state:true,limiter:null,messages:[event('old'),event('new')]};}});
  const page={
    url:()=>url,context:()=>({newCDPSession:async()=>({send:async(name)=>{calls.push(name);}})}),
    routeWebSocket:async(_pattern,close)=>{close({close:()=>calls.push('socket-closed')});},route:async(_pattern,handler)=>{routeHandler=handler;},
    waitForRequest:async()=>native,goto:async(value)=>{url=value;},evaluate:async(_fn,args)=>args.path.includes('details')?details:history,
    waitForResponse:async()=>({status:()=>200,json:async()=>history}),
    getByRole:(role)=>role==='combobox'?{waitFor:async()=>{}}:role==='tab'?{count:async()=>1,getAttribute:async()=>selected?'true':'false'}:{count:async()=>1,isEnabled:async()=>!disabled,click:async()=>{await dispatch();if(duplicate)await dispatch();}},
    getByPlaceholder:()=>({waitFor:async()=>{},count:async()=>1,inputValue:async()=>value,fill:async(text)=>{value=text;}}),
  };
  return {page,calls};
}
test('actual sender route blocks duplicates and commits durable attempt before forwarding',async()=>{
  const f=pageFixture({duplicate:true});const adapter=await prepareReply(f.page,job,async()=>{f.calls.push('durable');return true;});
  assert.equal((await adapter.send()).state,'confirmed');assert.equal(f.calls.filter(v=>v==='forwarded').length,1);
  assert.ok(f.calls.indexOf('durable')<f.calls.indexOf('forwarded'));assert.equal(f.calls.filter(v=>v==='aborted').length,1);
  await assert.rejects(adapter.send(),/preparation_failed/);
});
test('actual route does not forward without a durable acknowledgement',async()=>{
  for(const result of [false,null]){
    const f=pageFixture();const adapter=await prepareReply(f.page,job,async()=>result);
    await assert.rejects(adapter.send(),/preparation_failed/);assert.equal(f.calls.includes('forwarded'),false);
  }
});
test('actual sender refuses Note mode, existing drafts and disabled source controls',async()=>{
  for(const options of [{draft:'another draft'},{selected:false},{disabled:true}]){
    const f=pageFixture(options);const adapter=await prepareReply(f.page,job,async()=>true);
    await assert.rejects(adapter.send(),/preparation_failed/);assert.equal(f.calls.includes('forwarded'),false);
  }
});
