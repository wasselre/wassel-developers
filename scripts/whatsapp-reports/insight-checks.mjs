import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text);
  CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),model_id uuid,data jsonb);
  GRANT USAGE ON SCHEMA public TO authenticated; GRANT SELECT ON public.models,public.records TO authenticated;
  INSERT INTO public.models(name) VALUES('all_projects');
  INSERT INTO public.records(model_id,data) SELECT id,jsonb_build_object('project_name',n) FROM public.models,unnest(ARRAY['واحة 58','واحة 70','مجتمع الندى']) n;
  CREATE SCHEMA app_private; GRANT USAGE ON SCHEMA app_private TO authenticated;
  CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.admin',true),'')='true' $$;`);
for(const name of ['20261007145622_manychat_read_mirror','20261007161502_whatsapp_reporting','20261007164428_whatsapp_client_insights','20261007173954_whatsapp_report_memory','20261012091244_whatsapp_broadcast_replies','20261012121341_whatsapp_flow_replies'])await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'));
const contactId=c=>({a:'1',b:'2',c:'3',d:'4',out:'5',e:'6',f:'7',g:'8',h:'9',i:'10',j:'11',k:'12',l:'13',n:'14'}[c]??String(100+Number(c.slice(4))));
for(const id of ['a','b','c','d','out','e','f','g','h','i','j','k','l','n',...Array.from({length:55},(_,i)=>'page'+i)])await db.query("INSERT INTO app_manychat_contacts(account_id,contact_id,display_name,history_complete) VALUES('1569714',$1,$1,true)",[contactId(id)]);
await db.exec("INSERT INTO app_manychat_sync(account_id,state,last_successful_at,source_inventory_terminal,retained_history_complete) VALUES('1569714','ready','2026-10-07T12:00:00Z',true,true)");
let id=0;
const item=async(contact,time,direction,text,payload={},message=null,channel='whatsapp',kind='message',part=0)=>{
  id++;
  await db.query(`INSERT INTO app_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_message_id,source_event_id,sort_id,occurred_at,direction,payload,text_content,part_index)
    VALUES('1569714',$1,$2,$3,$4,$5,$3,$6,$7,$8,$9,$10,$11)`,[contactId(contact),channel,String(id),kind,message??String(id),id,time,direction,{kind:'text',...payload},text,part]);
};
const human={bot:false,senderSource:{user_id:'77'},authorLabel:'Synthetic Agent'};
await item('a','2026-10-05T10:00:00Z','in','السلام عليكم');
await item('a','2026-10-06T08:00:00Z','in','كم سعر واحة ٥٨ و واحة 70؟',{}, 'price'); // recognized projects, Arabic digits
await item('a','2026-10-06T08:00:00Z','in','كم سعر واحة ٥٨ و واحة 70؟',{},'price', 'whatsapp','message',1);
await item('a','2026-10-06T08:05:00Z','out','Hello',human); // cannot start timer before explicit request
await item('a','2026-10-06T09:00:00Z','in','التحدث مع المبيعات');
await item('a','2026-10-06T09:01:00Z','out','Unknown sender'); // cannot prove human reply
await item('a','2026-10-06T09:02:00Z','out','Source code',{...human,model:{error_code:0}});
await item('a','2026-10-06T09:10:00Z','out','How can I help?',human);
await item('a','2026-10-06T09:20:00Z','in','تحدث مع المبيعات');
await item('a','2026-10-06T09:50:00Z','out','Second reply',human); // repeat request doesn't duplicate client
await item('b','2026-10-05T10:00:00Z','in','SMS',{},null,'sms');
await item('b','2026-10-06T10:00:00Z','in','مجتمع الندى - وحدات سكنية');
await item('b','2026-10-06T10:01:00Z','in','هل يوجد مبيعات بالاقساط للمقيمين');
await item('b','2026-10-06T10:02:00Z','in','أرغب بزيارة المشروع ومعرفة الوحدات المتاحة');
await item('c','2026-10-06T10:00:00Z','in','مرحبا',{},'multipart','whatsapp','message',0);
await item('c','2026-10-06T10:00:00Z','in','أَرْغَب بالتحدث مع موظف',{},'multipart','whatsapp','message',1);
await item('c','2026-10-06T10:00:00Z','out','Ambiguous same timestamp',human);
await item('c','2026-10-06T10:01:00Z','out','Bot',{bot:true});
await item('c','2026-10-06T21:00:00Z','out','Next Riyadh day',human);
await item('d','2026-10-06T11:00:00Z','in','لا أريد التحدث مع المبيعات');
await item('d','2026-10-06T11:01:00Z','in','العودة للتحدث مع المبيعات');
await item('out','2026-10-05T11:00:00Z','in','Can I speak to a salesperson?');
await item('out','2026-10-05T11:01:00Z','in','I do not want to speak to a human');
await item('out','2026-10-06T12:00:00Z','out','Outbound only',human);
await item('out','2026-10-06T12:00:00Z',null,'System',{},null,'whatsapp','system');
for(let i=0;i<55;i++)await item('page'+i,'2026-10-06T12:00:00Z','in','مرحبا');
// 2026-10-08 (Riyadh): replies to our WhatsApp templates vs clients writing on their own.
const outreach={kind:'template',bot:false};
await item('e','2026-10-07T15:00:00Z','out','Broadcast',outreach);await item('e','2026-10-08T08:00:00Z','in','بيانات المشروع'); // reply, new
await item('f','2026-09-30T08:00:00Z','out','Old broadcast',outreach);await item('f','2026-10-08T08:00:00Z','in','مرحبا'); // >7 days: own, new
await item('g','2026-10-01T10:00:00Z','in','hi');await item('g','2026-10-07T09:00:00Z','out','Broadcast',outreach);
await item('g','2026-10-07T10:00:00Z','in','شكرا');await item('g','2026-10-08T10:00:00Z','in','مرحبا'); // answered before the period: own, returning
await item('h','2026-09-01T10:00:00Z','in','old');await item('h','2026-10-08T07:00:00Z','out','Broadcast',outreach);await item('h','2026-10-08T07:30:00Z','in','تحدث مع المبيعات'); // reply, returning
await item('i','2026-10-08T06:00:00Z','in','مرحبا');await item('i','2026-10-08T07:00:00Z','out','Template after they wrote',outreach);await item('i','2026-10-08T08:00:00Z','in','؟'); // own, new
await item('j','2026-10-08T07:00:00Z','out','Broadcast, no reply',outreach);
// 2026-10-09: replies made by sending a flow from ManyChat Live Chat (no sender on its messages).
const flow={sourceEventType:'flow_send_from_lc',model:{flow_name:'بيانات المشروع'}};
await item('k','2026-10-09T10:00:00Z','in','التحدث مع المبيعات');
await item('k','2026-10-09T10:01:50Z',null,'',{sourceEventType:'seq_resume',model:{assigned_by:'عبدالرحمن'}},null,'whatsapp','system');
await item('k','2026-10-09T10:02:00Z',null,'',flow,null,'whatsapp','system');
await item('k','2026-10-09T10:02:10Z','out','مشروع سما'); // the flow's message itself: no sender
await item('l','2026-10-09T09:00:00Z',null,'',flow,null,'whatsapp','system'); // before the request: not a reply
await item('l','2026-10-09T10:00:00Z','in','تحدث مع المبيعات');
await item('l','2026-10-09T10:00:05Z','out','سيتواصل معك أحد ممثلينا'); // automatic answer
await item('n','2026-10-09T10:00:00Z','in','التحدث مع المبيعات');
await item('n','2026-10-09T10:05:00Z',null,'',flow,null,'whatsapp','system'); // no seq_resume naming the person
const report=async(from='2026-10-06',to=from)=>(await db.query('SELECT public.app_whatsapp_insights($1,$2) r',[from,to])).rows[0].r;
const evidence=async(filter,offset=0)=>(await db.query('SELECT public.app_whatsapp_insight_evidence($1,$1,$2,$3) r',['2026-10-06',filter,offset])).rows[0].r;
let checks=0;
async function test(name,fn){await fn();checks++;console.log('PASS '+name);}
await db.exec("SET ROLE authenticated; SELECT set_config('test.admin','true',false)");
const r=await report();
await test('clients counted once, outbound/system/SMS excluded and history distinguishes new/returning',()=>{assert.deepEqual(r.clients,{total:59,new:58,returning:1,broadcast:0,organic:59,organic_new:58,organic_returning:1});});
await test('source-menu requests, Arabic/English normalization, multipart text, negatives and sales mentions',async()=>{assert.equal(r.requests.clients,2);assert.equal(r.topics.find(t=>t.topic==='sales').clients,2);assert.equal(r.topics.find(t=>t.topic==='finance').clients,1);const english=(await db.query("SELECT body,sales_request FROM app_private.whatsapp_insight_messages('2026-10-05','2026-10-06') WHERE contact_id='5' ORDER BY occurred_at")).rows;assert.deepEqual(english.map(x=>x.sales_request),[true,false]);});
await test('timer begins at request, first request per client; unknown/bot/source-code/same-time/late replies excluded',()=>{assert.equal(r.requests.answered,1);assert.equal(r.requests.waiting,1);assert.equal(r.requests.average_seconds,600);assert.equal(r.requests.median_seconds,600);});
await test('multiple project names, Arabic digits and duplicate message parts do not inflate clients',()=>{assert.deepEqual(r.projects,[{project:'مجتمع الندى',clients:1},{project:'واحة 58',clients:1},{project:'واحة 70',clients:1}]);assert.equal(r.topics.find(t=>t.topic==='price').clients,1);assert.equal(r.topics.find(t=>t.topic==='other').clients,56);});
await test('all displayed cohorts have matching client evidence and request/reply excerpts',async()=>{
  for(const [filter,n] of [[{clients:'all'},59],[{clients:'new'},58],[{clients:'returning'},1],[{cohort:'replied'},1],[{cohort:'waiting'},1],...r.topics.map(t=>[{topic:t.topic},t.clients]),...r.projects.map(p=>[{project:p.project},p.clients])])assert.equal((await evidence(filter)).total,n,JSON.stringify(filter));
  const answered=(await evidence({cohort:'replied'})).rows[0];assert.equal(answered.text,'التحدث مع المبيعات');assert.equal(answered.reply_text,'How can I help?');assert.equal(answered.delay_seconds,600);
});
await test('paging is bounded with stable disjoint client pages',async()=>{const first=await evidence({clients:'all'}),next=await evidence({clients:'all'},50);assert.equal(first.rows.length,50);assert.equal(next.rows.length,9);assert.equal(new Set([...first.rows,...next.rows].map(x=>x.contact_id)).size,59);});
await test('empty period has no fabricated wait or topic success',async()=>{const empty=await report('2020-01-01');assert.deepEqual(empty.clients,{total:0,new:0,returning:0,broadcast:0,organic:0,organic_new:0,organic_returning:0});assert.equal(empty.requests.average_seconds,null);assert.deepEqual(empty.topics,[]);});
await test('invalid or combined filters, null offset and reversed dates rejected',async()=>{await assert.rejects(evidence({}),/INVALID_FILTER/);await assert.rejects(evidence({clients:'all',topic:'sales'}),/INVALID_FILTER/);await assert.rejects(evidence({clients:'fake'}),/INVALID_FILTER/);await assert.rejects(evidence({clients:'broadcast_new'}),/INVALID_FILTER/);await assert.rejects(evidence({clients:'all'},null),/INVALID_RANGE/);await assert.rejects(report('2026-10-07','2026-10-06'),/INVALID_RANGE/);});
await db.exec('RESET ROLE');
await db.exec("UPDATE app_manychat_sync SET last_successful_at='2026-10-10T00:00:00Z' WHERE account_id='1569714'");
await db.exec("SET ROLE authenticated; SELECT set_config('test.admin','true',false)");
await test('replies within 7 days of our template, with nothing from them in between, split from own contacts',async()=>{
  const day=await report('2026-10-08');
  assert.deepEqual(day.clients,{total:5,new:3,returning:2,broadcast:2,organic:3,organic_new:2,organic_returning:1});
  const ids=async filter=>(await db.query('SELECT public.app_whatsapp_insight_evidence($1,$1,$2,0) r',['2026-10-08',filter])).rows[0].r.rows.map(x=>x.contact_id).sort();
  assert.deepEqual(await ids({clients:'broadcast'}),['6','9']);
  assert.deepEqual(await ids({clients:'organic'}),['10','7','8']);
  assert.deepEqual(await ids({clients:'organic_new'}),['10','7']);
  assert.deepEqual(await ids({clients:'organic_returning'}),['8']);
  assert.deepEqual(await ids({clients:'new'}),['10','6','7']);
  assert.equal((await report('2026-10-06')).clients.total,59);
});
await test('a flow sent from Live Chat after the request is a staff reply, credited to the seq_resume name',async()=>{
  const day=await report('2026-10-09');
  assert.deepEqual([day.requests.clients,day.requests.answered,day.requests.waiting],[3,2,1]);
  assert.equal(day.requests.average_seconds,210);assert.equal(day.requests.median_seconds,210);
  const replied=(await db.query('SELECT public.app_whatsapp_insight_evidence($1,$1,$2,0) r',['2026-10-09',{cohort:'replied'}])).rows[0].r;
  assert.equal(replied.total,2);
  const byContact=Object.fromEntries(replied.rows.map(x=>[x.contact_id,x]));
  assert.equal(byContact['12'].reply_author,'عبدالرحمن');assert.equal(byContact['12'].reply_text,'بيانات المشروع');assert.equal(byContact['12'].delay_seconds,120);
  assert.equal(byContact['14'].reply_author,'ManyChat Live Chat');assert.equal(byContact['14'].delay_seconds,300);
  const waiting=(await db.query('SELECT public.app_whatsapp_insight_evidence($1,$1,$2,0) r',['2026-10-09',{cohort:'waiting'}])).rows[0].r;
  assert.deepEqual(waiting.rows.map(x=>x.contact_id),['13']);
});
await db.exec('RESET ROLE');
await db.exec("UPDATE app_manychat_sync SET last_successful_at='2026-10-06T09:05:00Z' WHERE account_id='1569714'");
await db.exec("SET ROLE authenticated; SELECT set_config('test.admin','true',false)");
await test('wait ends at imported observation cutoff; no future/hypothetical reply included',async()=>{const clipped=await report();assert.equal(clipped.requests.answered,0);assert.equal(clipped.requests.waiting,1);assert.equal(clipped.requests.average_seconds,null);assert.equal(clipped.clients.total,1);assert.equal(clipped.history.cutoff,'2026-10-06T09:05:00+00:00');});
await db.exec("SELECT set_config('test.admin','false',false)");
await test('non-admin denied and invoker helpers obey mirror RLS',async()=>{await assert.rejects(report(),/REPORT_FORBIDDEN/);await assert.rejects(evidence({clients:'all'}),/REPORT_FORBIDDEN/);assert.equal((await db.query("select * from app_private.whatsapp_insight_messages('2020-01-01',now())")).rows.length,0);assert.equal((await db.query("select * from app_private.whatsapp_contact_origins('2020-01-01',now())")).rows.length,0);assert.equal((await db.query("select * from app_private.whatsapp_staff_flows('2020-01-01',now())")).rows.length,0);});
await db.exec('RESET ROLE; SET ROLE anon');
await test('anonymous execution denied',async()=>{await assert.rejects(report(),/permission denied/);await assert.rejects(evidence({clients:'all'}),/permission denied/);});
await db.exec('RESET ROLE');
await test('all new functions invoker-only, fixed search paths, no source writes',async()=>{const funcs=(await db.query("select prosecdef,proconfig from pg_proc where proname in ('whatsapp_insight_messages','whatsapp_insight_cohort','whatsapp_contact_origins','whatsapp_staff_flows','app_whatsapp_insights','app_whatsapp_insight_evidence')")).rows;assert.equal(funcs.length,6);assert.ok(funcs.every(f=>!f.prosecdef&&f.proconfig.includes('search_path=""')));});
await db.close();console.log(`${checks} WhatsApp client insight checks passed.`);
