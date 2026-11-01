import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text);
  CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),model_id uuid,data jsonb);
  GRANT USAGE ON SCHEMA public TO authenticated; GRANT SELECT ON public.models,public.records TO authenticated;
  CREATE SCHEMA app_private; GRANT USAGE ON SCHEMA app_private TO authenticated;
  CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.admin',true),'')='true' $$;`);
await db.exec(readFileSync('supabase/migrations/20261007145622_manychat_read_mirror.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20261007161502_whatsapp_reporting.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20261007164428_whatsapp_client_insights.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20261007173954_whatsapp_report_memory.sql','utf8'));
await db.exec(`INSERT INTO app_manychat_contacts(account_id,contact_id,display_name,history_complete) VALUES
 ('1569714','1','Synthetic A',true),('1569714','2','Synthetic B',true),('1569714','3','Synthetic C',true);
 INSERT INTO app_manychat_sync(account_id,state,last_successful_at,source_inventory_terminal,retained_history_complete) VALUES('1569714','ready','2026-10-07T12:00:00Z',true,true);`);
let key=0;
const item=async(contact,time,direction,payload={},messageId=String(++key),channel='whatsapp',itemKind='message')=>db.query(`INSERT INTO app_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_message_id,source_event_id,sort_id,occurred_at,direction,payload,text_content) VALUES('1569714',$1,$2,$3,$4,$5,$3,$6,$7,$8,$9,'Synthetic')`,[contact,channel,String(++key),itemKind,messageId,key,time,direction,{kind:'text',...payload}]);
const human={bot:false,senderSource:{user_id:'77'},authorLabel:'Synthetic Agent'};
await item('1','2026-10-06T20:59:59Z','in'); // before Riyadh day boundary
await item('1','2026-10-06T21:00:00Z','in',{},'incoming-1');
await item('1','2026-10-06T21:00:00Z','in',{},'incoming-1'); // duplicate part, same message
await item('1','2026-10-06T21:01:00Z','in');
await item('1','2026-10-06T21:02:00Z','out'); // unknown automation must not count as team reply
await item('1','2026-10-06T21:03:00Z','out',{...human,model:{error_code:2}}); // recorded error excluded from replies
await item('1','2026-10-06T21:05:00Z','out',human);
await item('2','2026-10-07T10:00:00Z','in');
await item('2','2026-10-07T10:00:00Z','out',human); // equal timestamp is ambiguous; not a reply
await item('2','2026-10-07T10:01:00Z','out',{bot:true}); // explicit bot is not a team reply
await item('3','2026-10-07T10:00:00Z','out');
await item('2','2026-10-07T21:00:00Z','out',human); // next Riyadh day excluded
await item('1','2026-10-07T10:00:00Z',null,{},undefined,'whatsapp','system');
await item('1','2026-10-07T10:00:00Z','in',{},undefined,'sms');
const report=async(from='2026-10-07',to=from)=>(await db.query('SELECT public.app_whatsapp_report($1,$2) r',[from,to])).rows[0].r;
const evidence=async(filter={},offset=0)=>(await db.query('SELECT public.app_whatsapp_evidence($1,$1,$2,$3) r',['2026-10-07',filter,offset])).rows[0].r;
let checks=0;
async function test(name,fn){await fn();checks++;console.log('PASS '+name);}
await db.exec(`SET ROLE authenticated; SELECT set_config('test.admin','true',false)`);
const r=await report();
await test('native and system records excluded; duplicate identities counted once; Riyadh boundaries',()=>{assert.equal(r.totals.received,3);assert.equal(r.totals.sent,6);assert.equal(r.totals.active_contacts,3);assert.equal(r.daily[0].day,'2026-10-07');});
await test('identified, explicit bot and unknown sender cohorts partition outgoing',()=>{assert.equal(r.totals.human_sent,3);assert.equal(r.totals.bot_sent,1);assert.equal(r.totals.unattributed_sent,2);assert.equal(r.totals.source_errors,1);});
await test('reply cohort ignores unknown and bot messages, error code and equal timestamps',()=>{assert.equal(r.replies.inbound_contacts,2);assert.equal(r.replies.replied_contacts,1);assert.equal(r.replies.waiting_contacts,1);assert.equal(r.replies.mean_seconds,300);assert.equal(r.replies.median_seconds,300);});
await test('summary and evidence agree for every report dimension',async()=>{
 for(const [filter,n] of [[{direction:'in'},3],[{direction:'out'},6],[{direction:'in',contacts:true},2],[{direction:'out',contacts:true},3],[{direction:'out',sender:'__human'},3],[{direction:'out',sender:'__bot'},1],[{direction:'out',sender:'__unknown'},2],[{sender:'__error'},1],[{cohort:'replied'},1],[{cohort:'waiting'},1],[{direction:'out',sender:'77'},3],[{hour:0},5],[{day:'2026-10-07'},9],[{kind:'text'},9]])assert.equal((await evidence(filter)).total,n,JSON.stringify(filter));
});
await test('empty ranges show zeros and null wait, not false success',async()=>{const empty=await report('2020-01-01');assert.equal(empty.totals.sent,0);assert.equal(empty.replies.mean_seconds,null);assert.deepEqual(empty.daily,[]);});
await test('caller cannot mutate source rows',()=>assert.rejects(db.query('DELETE FROM public.app_manychat_items'),/permission denied/));
await test('invalid range and offset rejected',async()=>{await assert.rejects(report('2026-10-08','2026-10-07'),/INVALID_RANGE/);await assert.rejects(evidence({},-1),/INVALID_RANGE/);});
await db.exec(`SELECT set_config('test.admin','false',false)`);
await test('unapproved authenticated identity cannot read reports, evidence or private helpers',async()=>{await assert.rejects(report(),/REPORT_FORBIDDEN/);await assert.rejects(evidence(),/REPORT_FORBIDDEN/);assert.equal((await db.query("select * from app_private.whatsapp_report_messages('2020-01-01',now())")).rows.length,0);});
await db.exec('RESET ROLE; SET ROLE anon');
await test('anonymous caller denied both public reporting functions',async()=>{await assert.rejects(report(),/permission denied/);await assert.rejects(evidence(),/permission denied/);});
await db.exec('RESET ROLE');
await test('report functions are invoker-only with no write privileges or source-table mutations',async()=>{const functions=(await db.query("select prosecdef,proconfig from pg_proc where proname in ('app_whatsapp_report','app_whatsapp_evidence','whatsapp_report_cohorts','whatsapp_report_messages')")).rows;assert.equal(functions.length,4);assert.ok(functions.every(f=>!f.prosecdef));assert.ok(functions.every(f=>f.proconfig.includes('search_path=""')));});
await db.close();console.log(`${checks} WhatsApp report database checks passed.`);
