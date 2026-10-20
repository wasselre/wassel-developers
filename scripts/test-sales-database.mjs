import { PGlite } from '@electric-sql/pglite';
import { readFileSync,readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
// --level-zero: run the same scenarios on top of the Level Zero migrations
// (coverage, response engine, next-action engine) to prove the journey is
// unchanged by the catalog-driven engine (docs/level-zero.md, Phase 3).
const LEVEL_ZERO=process.argv.includes('--level-zero');
const db=new PGlite();
await db.exec(`
CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE SCHEMA auth;CREATE SCHEMA alkhoyool_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,is_admin boolean DEFAULT false);
CREATE TABLE public.users(id uuid PRIMARY KEY,auth_uid uuid,is_active boolean DEFAULT true,profile_id uuid REFERENCES profiles,name_ar text NOT NULL DEFAULT '',name_en text NOT NULL DEFAULT '',email text,preferred_language text);
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE,schema jsonb NOT NULL DEFAULT '{"sections":[]}');
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),model_id uuid NOT NULL REFERENCES models,data jsonb NOT NULL,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),created_by_user_id uuid,version int DEFAULT 1);
ALTER TABLE records ENABLE ROW LEVEL SECURITY;ALTER TABLE models ENABLE ROW LEVEL SECURITY;ALTER TABLE users ENABLE ROW LEVEL SECURITY;ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA public,auth TO authenticated,service_role;GRANT SELECT ON records,models,users,profiles TO authenticated;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM users u JOIN profiles p ON p.id=u.profile_id WHERE u.auth_uid=auth.uid() AND u.is_active AND p.is_admin) $$;
CREATE FUNCTION public.ksa_phone_canon(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN regexp_replace(p,'[^0-9]','','g') LIKE '0%' THEN '966'||substring(regexp_replace(p,'[^0-9]','','g') FROM 2) ELSE regexp_replace(p,'[^0-9]','','g') END $$;
CREATE TABLE public.workflows(trigger_model_id uuid,is_active boolean);CREATE TABLE public.workflow_capture_models(model_id uuid,enabled boolean);
CREATE FUNCTION public.test_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.version:=OLD.version+1;RETURN NEW;END $$;
CREATE TRIGGER records_bump_version BEFORE UPDATE ON records FOR EACH ROW EXECUTE FUNCTION test_version();
`);
const migrationFile=suffix=>readFileSync('supabase/migrations/'+readdirSync('supabase/migrations').find(n=>n.endsWith(suffix)),'utf8');
if(LEVEL_ZERO)await db.exec(`
CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,workspace text NOT NULL DEFAULT 'marketing' CHECK(workspace IN ('marketing','sales','system')),kind text NOT NULL,title_ar text NOT NULL,title_en text,body_ar text,body_en text,url text,read_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),dedupe_key text);
CREATE UNIQUE INDEX notifications_dedupe_idx ON public.notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE public.system_alerts(id bigserial PRIMARY KEY,kind text NOT NULL,severity text NOT NULL DEFAULT 'warning',detail jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now(),resolved_at timestamptz);
CREATE TABLE public.call_logs(id uuid PRIMARY KEY,workspace_id uuid,channel_id uuid NOT NULL,direction text NOT NULL,status text NOT NULL,caller_number text,callee_number text,contact_phone text,contact_id uuid,agent_user_id uuid,agent_name text,ai_agent_id uuid,pickup_time timestamptz,hangup_time timestamptz,duration_seconds integer,recording_url text,summary text,sentiment text,transcription jsonb,evaluation_criteria_result jsonb,raw_event jsonb NOT NULL DEFAULT '{}',creation_time timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),dtmf_digit text,dtmf_label text,provider text NOT NULL DEFAULT 'hatif');
CREATE TABLE public.push_outbox(id bigserial PRIMARY KEY,user_id uuid,kind text,title text,body text,url text,tag text,dedupe_key text);
CREATE UNIQUE INDEX push_outbox_dedupe ON public.push_outbox(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE public.push_builtin_settings(id int PRIMARY KEY CHECK(id=1),whatsapp_inbound_enabled boolean DEFAULT false);`);
const migration=readdirSync('supabase/migrations').find(n=>n.endsWith('_alkhoyool_sales_operating_model.sql'));
await db.exec(readFileSync('supabase/migrations/'+migration,'utf8'));
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const agentA=uuid(1),agentB=uuid(2),agentC=uuid(3),manager=uuid(4),projectA=uuid(101),projectB=uuid(102);
const q=async(sql,args=[])=> (await db.query(sql,args)).rows;
const scalar=async(sql,args=[])=>Object.values((await q(sql,args))[0])[0];
const model=async(name)=>scalar('select id from models where name=$1',[name]);
await db.exec(`INSERT INTO profiles VALUES('${uuid(10)}',true),('${uuid(11)}',false);
INSERT INTO users VALUES('${agentA}','${agentA}',true,'${uuid(11)}'),('${agentB}','${agentB}',true,'${uuid(11)}'),('${agentC}','${agentC}',true,'${uuid(11)}'),('${manager}','${manager}',true,'${uuid(10)}');
INSERT INTO models(name) VALUES('clients'),('followups'),('appointments'),('visits'),('offer_prices'),('reservations'),('financing'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects'),('units'),('unrelated');`);
await db.exec(`UPDATE models SET schema='{"sections":[{"id":"original-section","fields":[{"id":"stage-field","name":"client_stage","options":[]},{"id":"status-field","name":"client_status","options":[]},{"id":"custom-field","name":"custom","label_en":"Preserved custom field"}]}]}' WHERE name='clients';
UPDATE models SET schema='{"sections":[{"id":"outcome-section","fields":[{"id":"result-field","name":"call_result","options":[{"id":"historic-outcome","value":"payment_received","label_en":"Payment Received"}]}]}]}' WHERE name='followups';`);
const processMigration=readdirSync('supabase/migrations').find(n=>n.endsWith('_alkhoyool_sales_process_stages.sql'));
await db.exec(readFileSync('supabase/migrations/'+processMigration,'utf8'));
// Workspace access: Sales runs on workspace roles, visibility and capacity. The
// synthetic administrator profile maps to a system owner as in production.
await db.exec(`CREATE OR REPLACE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid=auth.uid() AND is_active) $$`);
if(LEVEL_ZERO)for(const suffix of ['_alkhoyool_whatsapp_connection_structure.sql','_alkhoyool_manychat_read_mirror.sql','_alkhoyool_manychat_client_links.sql','_alkhoyool_manychat_replies.sql','_alkhoyool_manychat_inbox.sql','_alkhoyool_manychat_automatic_links.sql','_alkhoyool_manychat_inbox_previews.sql','_alkhoyool_manychat_cloud_collector.sql'])await db.exec(migrationFile(suffix));
for(const suffix of ['_alkhoyool_workspaces_access.sql',...(LEVEL_ZERO?['_alkhoyool_manychat_notifications.sql']:[]),'_alkhoyool_sales_inventory_access.sql'])await db.exec(migrationFile(suffix));
await db.exec(`INSERT INTO alk_system_owners(user_id) VALUES('${manager}')`);
// Phase 5 retires the legacy administrator profile and agent/manager column paths.
await db.exec(readFileSync('supabase/migrations/'+readdirSync('supabase/migrations').find(n=>n.endsWith('_alkhoyool_retire_legacy_access.sql')),'utf8'));
if(LEVEL_ZERO)for(const suffix of ['_alkhoyool_level_zero_coverage.sql','_alkhoyool_level_zero_response.sql','_alkhoyool_level_zero_next_action.sql','_alkhoyool_level_zero_journey.sql','_alkhoyool_sales_remove_offers_and_payment_followup.sql','_alkhoyool_sales_schedules_service_rules.sql','_alkhoyool_sales_duty_roster.sql'])await db.exec(migrationFile(suffix));
// The allocation scenarios below run at the real current time; the service rules (20261010200100) would re-time
// new leads by the time of day, so they are switched off here (they are tested in test-service-rules-database).
if(LEVEL_ZERO)await db.exec('UPDATE alk_service_rules SET enabled=false');
// The Sales read rule as production has it (sales_id executable by callers, all-scope branch, per-record
// fallback, client options), then 20261019130454: a member held to a scope has the person's part worked out
// once per statement. Every scenario below runs on that rule; the last one compares it with the per-record
// rule it replaced.
for(const suffix of ['_alkhoyool_sales_id_execute.sql','_alkhoyool_sales_read_all_fast.sql','_alkhoyool_sales_read_scoped_fallback.sql','_alkhoyool_sales_read_client_options.sql'])await db.exec(migrationFile(suffix));
const salesReadQual=async()=>Object.values((await db.query("select pg_get_expr(polqual,polrelid) from pg_policy where polrelid='public.records'::regclass and polname='alk_sales_read'")).rows[0])[0];
const perRecordQual=await salesReadQual();
// The migration refuses any records policy set other than production's; this suite has alk_sales_read alone.
const otherRecordPolicies=Object.values((await db.query(`select md5(string_agg(p.polname::text||':'||p.polcmd::text||':'||p.polpermissive::text||':'||p.polroles::regrole[]::text||':'||coalesce(pg_get_expr(p.polqual,p.polrelid),'')||':'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''),'|' order by p.polname)) from pg_policy p where p.polrelid='public.records'::regclass and p.polname<>'alk_sales_read'`)).rows[0])[0];
await db.exec(migrationFile('_alkhoyool_sales_read_scope_once.sql').replace("'9c122ab11919139c70a97bde2f9d3b1c'",otherRecordPolicies===null?'NULL':`'${otherRecordPolicies}'`));
const scopeOnceQual=await salesReadQual();
// Before the working schedules the seeded shifts had nobody on them; keep that (the roles' hours stay, every member is off duty)
// so allocation here never depends on the time of day the suite runs.
const offDuty=async()=>{if(LEVEL_ZERO)await db.exec(`INSERT INTO alk_member_schedules(workspace_id,user_id,mode,days,start_time,end_time,note)
 SELECT m.workspace_id,m.user_id,'off','{0,1,2,3,4,5,6}','00:00','24:00','test: off duty' FROM alk_workspace_members m
 WHERE NOT EXISTS(SELECT 1 FROM alk_member_schedules s WHERE s.user_id=m.user_id AND s.workspace_id=m.workspace_id AND s.note='test: off duty')`);};
const insert=async(name,data,id=crypto.randomUUID())=>{await q('insert into records(id,model_id,data) values($1,$2,$3)',[id,await model(name),JSON.stringify(data)]);return id;};
await insert('all_projects',{project_name:'Synthetic Project A'},projectA);await insert('all_projects',{project_name:'Synthetic Project B'},projectB);
await db.exec(`INSERT INTO alk_sales_agents VALUES('${agentA}','agent',true,2,ARRAY['${projectA}']::uuid[]),('${agentB}','agent',true,2,ARRAY['${projectA}']::uuid[]),('${agentC}','agent',true,2,ARRAY['${projectB}']::uuid[]);
INSERT INTO alk_sales_project_mappings VALUES('form','form-a','${projectA}'),('ad','ad-b','${projectB}');`);
let passed=0;
async function test(label,fn){try{await fn();console.log('PASS '+label);passed++;}catch(e){console.error('FAIL '+label);console.error(e.message,e.where??'');process.exit(1);}}
const intake=async(key,source,data)=>scalar('select public.alk_sales_intake($1,$2,$3)',[key,source,JSON.stringify(data)]);
const taskFor=async(cid)=> (await q("select r.* from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1 order by r.created_at,r.id",[cid]));
const complete=async(task,outcome,fields={})=>q("update records set data=data||$2::jsonb where id=$1",[task.id,JSON.stringify({...fields,call_result:outcome,actual_datetime:new Date().toISOString(),followup_status:'completed'})]);
const data=async(id)=>scalar('select data from records where id=$1',[id]);
await offDuty();
await test('project-specific least-loaded assignment and stable tie',async()=>{const c=await intake('form:1','lead_form',{phone:'0500000001',form_id:'form-a'});assert.equal((await taskFor(c))[0].data.sales_rep,agentA);});
await test('completed work still counts; completion creates inherited next action',async()=>{const c=await intake('form:2','lead_form',{phone:'0500000002',form_id:'form-a'});const t=(await taskFor(c))[0];assert.equal(t.data.sales_rep,agentB);await complete(t,'interested');assert.equal((await data(c)).client_status,'مهتم');assert.equal((await taskFor(c)).filter(t=>t.data.followup_status==='open')[0].data.followup_type[0],'whatsapp_follow_up');assert.equal(await scalar('select count(*)::int from alk_sales_allocations where task_id=$1',[t.id]),1);});
await test('owner continuity below capacity',async()=>{const c=await intake('form:3','lead_form',{phone:'0500000003',form_id:'form-a'});const owner=(await data(c)).client_owner;const next=await scalar('select alkhoyool_private.sales_task($1,$2,now()+interval \'30 day\',$3)',[c,'appointment_booking_call','continuity:3']);assert.equal((await data(next)).sales_rep,owner);});
await test('full preferred agents overflow cross-project without ownership transfer',async()=>{await db.exec('update alk_sales_agents set daily_limit=1');const c=await intake('form:4','lead_form',{phone:'0500000004',form_id:'form-a'});assert.equal((await taskFor(c))[0].data.sales_rep,agentC);const owner=(await data(c)).client_owner;await scalar('select alkhoyool_private.sales_task($1,$2,now(),$3)',[c,'whatsapp_follow_up','cover:4']);assert.equal((await data(c)).client_owner,owner);});
await test('everyone full allocates least loaded',async()=>{const counts=await q("select a.user_id,count(l.task_id)::int as count from alk_sales_agents a left join alk_sales_allocations l on l.agent_id=a.user_id and l.working_day=(now() at time zone 'Asia/Riyadh')::date group by a.user_id order by count,a.user_id");const c=await intake('full:5','campaign',{phone:'0500000005'});assert.equal((await taskFor(c))[0].data.sales_rep,counts[0].user_id);assert.equal((await taskFor(c))[0].data.routing_reason,'everyone_full');});
await test('unavailable preferred team routes to another available agent',async()=>{await db.exec(`update alk_sales_agents set available=(user_id='${agentC}'),daily_limit=100`);const c=await intake('unavailable:6','lead_form',{phone:'0500000006',form_id:'form-a'});assert.equal((await taskFor(c))[0].data.sales_rep,agentC);});
await test('duplicate and simultaneously submitted intake converge',async()=>{const result=await Promise.all(Array.from({length:8},()=>intake('parallel:7','whatsapp',{phone:'0500000007'})));assert.equal(new Set(result).size,1);assert.equal((await taskFor(result[0])).length,1);assert.equal(await scalar('select count(*)::int from alk_sales_interactions where event_key=$1',['parallel:7']),1);});
await test('new missed inbound call creates exactly one callback',async()=>{const c=await intake('missed:8','missed_call',{phone:'0500000008',call_id:uuid(500)});const t=await taskFor(c);assert.equal(t.length,1);assert.equal(t[0].data.missed_call_id,uuid(500));});
await test('answered first inbound call satisfies contact; human outcome remains required',async()=>{const c=await intake('answered:9','inbound_call',{phone:'0500000009',status:'completed',agent_id:agentC,call_id:uuid(501)});const t=await taskFor(c);assert.equal(t.length,1);assert.equal(t[0].data.initial_contact_satisfied,true);assert.equal(t[0].data.followup_status,'open');await insert('phone_calls',{client_link:c,direction:'inbound'},uuid(501));await complete(t[0],'interested');assert.equal((await data(t[0].id)).followup_status,'completed');});
await test('returning WhatsApp reopens answer work for a closed client without rewriting closed deal',async()=>{const c=await intake('closed:10','campaign',{phone:'0500000010'});await complete((await taskFor(c))[0],'not_interested',{lost_reason:'product',outcome_notes:'Synthetic test'});await intake('return:10','whatsapp_ad',{phone:'0500000010',ad_id:'new-ad'});assert.equal((await data(c)).client_stage,'غير مؤهل');const t=(await taskFor(c)).filter(t=>t.data.followup_status==='open');assert.equal(t.length,1);assert.equal(t[0].data.whatsapp_state,'replied');await intake('return:10:2','whatsapp',{phone:'0500000010'});assert.equal((await taskFor(c)).filter(t=>t.data.followup_status==='open').length,1);});
await test('ambiguous project signals are visible; original campaign is immutable',async()=>{const c=await intake('ambiguous:11','lead_form',{phone:'0500000011',form_id:'form-a',ad_id:'ad-b',campaign_id:'original'});const d=await data(c);assert.equal(d.main_project_id,null);assert.equal(d.project_interest_state,'ambiguous');await intake('ambiguous:11:2','whatsapp_ad',{phone:'0500000011',campaign_id:'later'});assert.equal((await data(c)).original_campaign_id,'original');});
await test('changed main project bypasses old-owner preference',async()=>{await db.exec('update alk_sales_agents set available=true,daily_limit=100');const c=await insert('clients',{client_name:'Synthetic changed interest',phone_number:'0500000012',initial_action:'none',client_owner:agentA,ownership_project_id:projectA,main_project_id:projectB});const t=await scalar('select alkhoyool_private.sales_task($1,$2,now(),$3)',[c,'appointment_booking_call','changed:12']);assert.equal((await data(t)).sales_rep,agentC);assert.equal((await data(c)).client_owner,agentA);});
await test('required outcome fields enforced and no Project Finder is required',async()=>{const c=await intake('validation:13','campaign',{phone:'0500000013'});const t=(await taskFor(c))[0];await assert.rejects(complete(t,'recontact_later'),/Required outcome field/);await complete(t,'recontact_later',{reschedule_contact_date:new Date(Date.now()+86400000).toISOString()});assert.equal((await data(t.id)).followup_status,'completed');});
await test('duplicate completion and date edits do not allocate another slot',async()=>{const c=await intake('duplicate:14','campaign',{phone:'0500000014'});const t=(await taskFor(c))[0];const count=await scalar('select count(*)::int from alk_sales_allocations');await q("update records set data=data||jsonb_build_object('scheduled_datetime',now()+interval '4 day') where id=$1",[t.id]);assert.equal(await scalar('select count(*)::int from alk_sales_allocations'),count);await complete(t,'interested');const after=await scalar('select count(*)::int from alk_sales_allocations');await complete({...t,data:await data(t.id)},'interested');assert.equal(await scalar('select count(*)::int from alk_sales_allocations'),after);});
await test('WhatsApp send, reply and no-response escalation use one lifecycle',async()=>{const c=await intake('wa:15','campaign',{phone:'0500000015'});await complete((await taskFor(c))[0],'interested');const t=await scalar('select public.alk_sales_wait($1,$2,$3,null)',[c,'send:15',new Date(Date.now()-86400001).toISOString()]);await scalar('select public.alk_sales_sweep(now())');assert.equal((await data(t)).call_result,'no_response');const next=(await taskFor(c)).find(t=>t.data.whatsapp_attempt_number===2);assert.ok(next);await scalar('select public.alk_sales_wait($1,$2,$3,null)',[c,'send2:15',new Date(Date.now()-6*86400000).toISOString()]);await scalar("select public.alk_sales_sweep(now()+interval '6 day')");assert.ok((await taskFor(c)).some(t=>t.data.escalation_reason==='whatsapp_no_response_5d'));});
await test('appointment confirmation, rescheduling, no-show and visit recovery',async()=>{const c=await intake('appointment:16','campaign',{phone:'0500000016'});const appt=await insert('appointments',{client_id:c,appointment_date:new Date(Date.now()+3*86400000).toISOString(),appointment_status:'scheduled'});if(LEVEL_ZERO){const open=(await taskFor(c)).filter(t=>t.data.followup_status==='open').map(t=>t.data.followup_type[0]);assert.ok(open.includes('appointment_confirmation_call'));assert.ok(open.every(x=>['appointment_confirmation_call','appointment_reminder'].includes(x)));}else assert.equal((await taskFor(c)).filter(t=>t.data.followup_status==='open').length,2);await q("update records set data=data||jsonb_build_object('appointment_date',now()-interval '2 day','appointment_status','rescheduled') where id=$1",[appt]);await scalar('select public.alk_sales_sweep(now())');assert.equal((await data(appt)).appointment_status,'no_show');assert.equal((await taskFor(c)).filter(t=>t.data.followup_type[0]==='no_show_recovery_call'&&t.data.followup_status==='open').length,1);await insert('visits',{client_id:c,appointment_id:appt,scheduled_datetime:new Date().toISOString()});assert.equal((await data(appt)).appointment_status,'completed');assert.ok((await taskFor(c)).some(t=>t.data.followup_type[0]==='follow_up_call_after_visit'));});
await test('quotation is separate; reservation confirmation and financing start are distinct',async()=>{const c=await intake('pipeline:17','campaign',{phone:'0500000017'});await insert('offer_prices',{client_id:c,offer_amount:100,offer_status:'sent'});assert.equal((await data(c)).client_stage,'جديد');await insert('reservations',{client_id:c,reservation_status:'confirmed'});assert.equal((await data(c)).client_stage,'حجز');const f=await insert('financing',{client_id:c,financing_status:'bank_submitted'});assert.equal((await data(c)).client_stage,'تمويل');await q("update records set data=data||'{\"financing_status\":\"completed\"}'::jsonb where id=$1",[f]);assert.equal((await data(c)).client_stage,'الإفراغ');await insert('ownership_transfer',{client_id:c,transfer_status:'completed'});assert.equal((await data(c)).client_stage,'مغلق ناجح');assert.equal((await taskFor(c)).filter(t=>t.data.followup_status==='open').length,0);});
await test('no available agents yields a visible exception',async()=>{await db.exec('update alk_sales_agents set available=false');const c=await intake('none:18','campaign',{phone:'0500000018'});assert.equal((await taskFor(c))[0].data.sales_rep,null);assert.equal((await taskFor(c))[0].data.routing_reason,'no_available_agent');});
await test('manual entry chooses no action or WhatsApp',async()=>{const c=await insert('clients',{initial_action:'none',phone_number:'0500000019'});assert.equal((await taskFor(c)).length,0);const w=await insert('clients',{initial_action:'whatsapp',phone_number:'0500000020'});assert.equal((await taskFor(w))[0].data.whatsapp_state,'replied');});
await test('agent and manager settings boundaries are enforced in database',async()=>{await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${agentA}',false);`);await assert.rejects(q("select public.alk_sales_settings_save('{}')"),/Sales manager required/);await assert.rejects(q("select public.alk_sales_intake('forged','campaign','{}')"),/permission denied/);await assert.rejects(q('update alk_sales_agents set available=true'),/permission denied/);await db.exec('RESET ROLE');});
await test('agent RLS scopes clients, tasks and checked writes; manager can drill all',async()=>{
 await db.exec('update alk_sales_agents set available=true');
 const mine=await intake('rls:mine','lead_form',{phone:'0500000031',form_id:'form-a'});const t=(await taskFor(mine))[0];const rep=t.data.sales_rep;
 await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${rep}',false);`);
 assert.equal(await scalar('select count(*)::int from records where id=$1',[mine]),1);
 const owned=(await q('select data,version from records where id=$1',[mine]))[0];
 await q('select public.alk_sales_record_save($1,$2,$3,null,$4)',[await model('clients'),mine,JSON.stringify({...owned.data,budget:1200000}),owned.version]);
 await assert.rejects(q('select public.alk_sales_record_save($1,$2,$3,null,$4)',[await model('clients'),mine,JSON.stringify(owned.data),owned.version]),/version_mismatch/);
 await assert.rejects(q('select public.alk_sales_record_save($1,$2,$3,null,$4)',[await model('clients'),mine,JSON.stringify({...owned.data,client_owner:manager}),owned.version+1]),/Only a sales manager/);
 await db.exec(`SELECT set_config('test.auth_uid','${manager}',false);`);assert.equal(await scalar('select count(*)::int from records where id=$1',[mine]),1);
 await db.exec('RESET ROLE');
});
await test('Maqsam mirror retries converge and answered calls share original evidence',async()=>{
 const call=uuid(950);const d={provider:'maqsam',direction:'inbound',status:'completed',customer_phone:'0500000032',agent_name:agentA,call_time:new Date().toISOString()};
 for(let i=0;i<2;i++)await q('select public.alk_sales_ingest_call($1,$2)',[call,JSON.stringify(d)]);
 const cid=(await data(call)).client_link;const ts=await taskFor(cid);assert.equal(ts.length,1);assert.equal(ts[0].data.completed_by_call_id,call);assert.equal(ts[0].data.sales_rep,agentA);
});
await test('checked completion can clear replied state; arbitrary stage edits are blocked',async()=>{
 const cid=await intake('checked:reply','whatsapp',{phone:'0500000032'});const ts=await taskFor(cid);const t=ts.find(t=>t.data.followup_type[0]==='whatsapp_follow_up');
 await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${t.data.sales_rep}',false);`);
 await q('select public.alk_sales_record_save($1,$2,$3,null,$4)',[t.model_id,t.id,JSON.stringify({...t.data,call_result:'interested',actual_datetime:new Date().toISOString(),followup_status:'completed',whatsapp_state:null}),t.version]);
 const c=(await q('select * from records where id=$1',[cid]))[0];await assert.rejects(q('select public.alk_sales_record_save($1,$2,$3,null,$4)',[c.model_id,c.id,JSON.stringify({...c.data,client_stage:'مغلق ناجح'}),c.version]),/advance through recorded outcomes/);
 await db.exec('RESET ROLE');
});
await test('manual agent entry preserves ownership without creating unwanted work',async()=>{
 await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${agentA}',false);`);const cid=uuid(990);
 await q('select public.alk_sales_record_save($1,$2,$3,null,null)',[await model('clients'),cid,JSON.stringify({client_name:'Synthetic manual',phone_number:'0500000033',initial_action:'none'})]);
 assert.equal((await data(cid)).client_owner,agentA);assert.equal((await taskFor(cid)).length,0);
 await assert.rejects(q('select public.alk_sales_record_save($1,$2,$3,null,null)',[await model('clients'),uuid(991),JSON.stringify({phone_number:'0500000033',initial_action:'call'})]),/already belongs/);await db.exec('RESET ROLE');
});
await test('manager retries unassigned work without a second slot or date change',async()=>{
 await db.exec('update alk_sales_agents set available=false');const cid=await intake('retry:unassigned','campaign',{phone:'0500000034'});const t=(await taskFor(cid))[0];const day=await scalar('select working_day from alk_sales_allocations where task_id=$1',[t.id]);
 await db.exec(`update alk_sales_agents set available=true;SET ROLE authenticated;SELECT set_config('test.auth_uid','${manager}',false);`);await q('select public.alk_sales_retry_unassigned()');await db.exec('RESET ROLE');
 const a=(await q('select * from alk_sales_allocations where task_id=$1',[t.id]))[0];assert.ok(a.agent_id);assert.deepEqual(a.working_day,day);await db.exec('RESET ROLE');
});
await test('answered inbound coverage preserves permanent owner and original allocation count',async()=>{
 const cid=await intake('cover:lead','lead_form',{phone:'0500000035',form_id:'form-a'});const t=(await taskFor(cid))[0];const owner=(await data(cid)).client_owner;const covering=owner===agentA?agentB:agentA;
 await intake('cover:answered','inbound_call',{phone:'0500000035',status:'completed',call_id:uuid(952),agent_id:covering});
 assert.equal((await data(cid)).client_owner,owner);assert.equal((await data(t.id)).sales_rep,covering);assert.equal(await scalar('select agent_id from alk_sales_allocations where task_id=$1',[t.id]),t.data.sales_rep);assert.equal(await scalar('select count(*)::int from alk_sales_allocations where task_id=$1',[t.id]),1);
});
await test('new manual client follows project routing and chosen initial action',async()=>{
 await db.exec(`update alk_sales_agents set available=(user_id='${agentC}');SET ROLE authenticated;SELECT set_config('test.auth_uid','${agentA}',false);`);
 const cid=uuid(995);await q('select public.alk_sales_record_save($1,$2,$3,null,null)',[await model('clients'),cid,JSON.stringify({phone_number:'0500000036',initial_action:'scheduled_call',initial_action_at:new Date(Date.now()+86400000).toISOString(),main_project_id:projectB})]);
 await db.exec('RESET ROLE');const ts=await taskFor(cid);assert.equal(ts.length,1);assert.equal(ts[0].data.sales_rep,agentC);assert.equal((await data(cid)).client_owner,agentC);
});
await test('retired returning clients receive reply work and retain deal and retirement history',async()=>{
 const cid=await intake('retired:first','campaign',{phone:'0500000037'});await q("update records set data=data||'{\"is_retired\":true,\"retired_reason\":\"manual\",\"client_stage\":\"مغلق ناجح\"}'::jsonb where id=$1",[cid]);
 await intake('retired:return','whatsapp',{phone:'0500000037'});const c=await data(cid);assert.equal(c.is_retired,false);assert.equal(c.retired_reason,'manual');assert.equal(c.client_stage,'مغلق ناجح');assert.ok((await taskFor(cid)).some(t=>t.data.whatsapp_state==='replied'));
});
await test('changed-project routing is followed by owner continuity when the project stays unchanged',async()=>{
 await db.exec('update alk_sales_agents set available=true,daily_limit=100');const cid=await intake('continuity:new','lead_form',{phone:'0500000038',form_id:'form-a'});const owner=(await data(cid)).client_owner;
 await q('update records set data=data||$2::jsonb where id=$1',[cid,JSON.stringify({main_project_id:projectB})]);
 const changed=await scalar("select alkhoyool_private.sales_task($1,'whatsapp_follow_up',now()+interval '60 day','changed-continuity')",[cid]);assert.equal((await data(changed)).sales_rep,agentC);
 const stable=await scalar("select alkhoyool_private.sales_task($1,'offer_follow_up',now()+interval '60 day','stable-continuity')",[cid]);assert.equal((await data(stable)).sales_rep,owner);assert.equal((await data(cid)).client_owner,owner);
});
await test('reservation creation enters requested; confirmation stays reserved until financing starts',async()=>{
 const cid=await intake('commercial:draft','campaign',{phone:'0500000039'});const before=(await data(cid)).client_stage;const offer=await insert('offer_prices',{client_id:cid,offer_status:'draft'});assert.equal((await data(cid)).client_stage,before);
 await q("update records set data=data||'{\"offer_status\":\"sent\"}'::jsonb where id=$1",[offer]);assert.equal((await data(cid)).client_stage,before);
 const reservation=await insert('reservations',{client_id:cid,reservation_status:'draft'});assert.equal((await data(cid)).client_stage,'طلب حجز');await q("update records set data=data||'{\"reservation_status\":\"confirmed\"}'::jsonb where id=$1",[reservation]);assert.equal((await data(cid)).client_stage,'حجز');
});
await test('service entry points execute as service role and evidence cannot cross clients',async()=>{
 await db.exec('SET ROLE service_role');const cid=await intake('service:lead','lead_form',{phone:'0500000040'});await db.exec('RESET ROLE');
 const other=await intake('service:other','lead_form',{phone:'0500000041'});const call=await insert('phone_calls',{client_link:other,direction:'inbound'});const t=(await taskFor(cid))[0];await assert.rejects(complete(t,'interested',{completed_by_call_id:call}),/evidence belongs/);
 const ownCall=await insert('phone_calls',{client_link:cid,direction:'inbound'});await complete(t,'interested',{completed_by_call_id:ownCall});assert.equal((await data(ownCall)).linked_followup_id,t.id);
});
await test('agents cannot create work to gain access to another client',async()=>{
 await db.exec(`update alk_sales_agents set available=true;`);const cid=await insert('clients',{phone_number:'0500000042',initial_action:'none',client_owner:agentB});const fm=await model('followups');
 await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${agentA}',false);`);assert.equal(await scalar('select count(*)::int from records where id=$1',[cid]),0);await assert.rejects(q('select public.alk_sales_record_save($1,$2,$3,null,null)',[fm,uuid(998),JSON.stringify({client_id:cid,sales_rep:agentA,followup_type:['appointment_booking_call']})]),/Client access denied/);await db.exec('RESET ROLE');
});
await test('client matching and conversation identity cannot expose another client history',async()=>{
 const a=await insert('clients',{phone_number:'0500000043',initial_action:'none',client_owner:agentA});const b=await insert('clients',{phone_number:'0500000044',initial_action:'none',client_owner:agentB});const ca=(await q('select * from records where id=$1',[a]))[0];const cm=await model('chats');
 await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${agentA}',false);`);
 await assert.rejects(q('select public.alk_sales_record_save($1,$2,$3,null,$4)',[ca.model_id,a,JSON.stringify({...ca.data,phone_number:'0500000044'}),ca.version]),/already belongs/);
 await assert.rejects(q('select public.alk_sales_record_save($1,$2,$3,null,null)',[cm,uuid(999),JSON.stringify({client_link:a,phone:'0500000043',wid:'966500000044@c.us'})]),/phone must match/);
 await q('select public.alk_sales_record_save($1,$2,$3,null,null)',[cm,uuid(999),JSON.stringify({client_link:a,phone:'0500000043',wid:'966500000043@c.us'})]);await db.exec('RESET ROLE');
});
await test('new call and WhatsApp interest outcomes advance stage; later calls do not regress it',async()=>{
 const cid=await intake('stages:interest','campaign',{phone:'0500000050'});await complete((await taskFor(cid))[0],'interested');assert.equal((await data(cid)).client_stage,'مهتم');
 assert.ok((await data(cid)).sales_milestones['مهتم']);
 const appt=await insert('appointments',{client_id:cid,appointment_date:new Date(Date.now()+86400000).toISOString(),appointment_status:'scheduled'});
 const recovery=await scalar("select alkhoyool_private.sales_task($1,'appointment_booking_call',now(),'stages:late-call')",[cid]);
 await complete((await taskFor(cid)).find(t=>t.id===recovery),'interested');assert.equal((await data(cid)).client_stage,'موعد زيارة');
 await q("update records set data=data||'{\"appointment_status\":\"confirmed\"}'::jsonb where id=$1",[appt]);assert.equal((await data(cid)).client_stage,'موعد زيارة');assert.equal((await data(cid)).client_status,'تم تأكيد الحضور');
 const wa=await intake('stages:wa','whatsapp',{phone:'0500000051'});await complete((await taskFor(wa))[0],'interested');assert.equal((await data(wa)).client_stage,'مهتم');
});
await test('cancelled and missed appointments change status without changing stage',async()=>{
 const cid=await intake('stages:cancel','campaign',{phone:'0500000052'});const appt=await insert('appointments',{client_id:cid,appointment_date:new Date(Date.now()+86400000).toISOString(),appointment_status:'scheduled'});
 const before=(await data(cid)).client_stage;
 await q("update records set data=data||'{\"appointment_status\":\"no_show\"}'::jsonb where id=$1",[appt]);assert.equal((await data(cid)).client_stage,before);assert.equal((await data(cid)).client_status,'لم يحضر الموعد');
 await q("update records set data=data||'{\"appointment_status\":\"cancelled\"}'::jsonb where id=$1",[appt]);assert.equal((await data(cid)).client_stage,before);assert.equal((await data(cid)).client_status,'تم إلغاء الموعد');
 const task=await scalar("select alkhoyool_private.sales_task($1,'same_day_appointment_confirmation',now(),'stages:cancel-outcome',$2)",[cid,JSON.stringify({appointment_id:appt})]);
 await complete((await taskFor(cid)).find(t=>t.id===task),'appointment_cancelled_rebook',{appointment_id:appt,outcome_notes:'Agent cancelled and will rebook'});assert.equal((await data(cid)).client_stage,before);
});
await test('repeat appointment and visit preserve advanced stage and original milestone date',async()=>{
 const cid=await intake('stages:repeat','campaign',{phone:'0500000053'});await insert('visits',{client_id:cid,scheduled_datetime:new Date().toISOString()});const first=(await data(cid)).sales_milestones['زيارة'];
 await insert('appointments',{client_id:cid,appointment_date:new Date(Date.now()+86400000).toISOString()});assert.equal((await data(cid)).client_stage,'زيارة');
 const reservation=await insert('reservations',{client_id:cid,reservation_status:'draft'});assert.equal((await data(cid)).client_stage,'طلب حجز');
 await insert('visits',{client_id:cid,scheduled_datetime:new Date().toISOString()});assert.equal((await data(cid)).client_stage,'طلب حجز');assert.equal((await data(cid)).sales_milestones['زيارة'],first);
 await q("update records set data=data||'{\"reservation_status\":\"confirmed\"}'::jsonb where id=$1",[reservation]);assert.equal((await data(cid)).client_stage,'حجز');
});
await test('quotation issuance preserves appointment confirmation tasks and acceptance is not a reservation',async()=>{
 const cid=await intake('stages:quote','campaign',{phone:'0500000054'});await insert('appointments',{client_id:cid,appointment_date:new Date(Date.now()+2*86400000).toISOString()});const before=(await data(cid)).client_stage;
 await insert('offer_prices',{client_id:cid,offer_status:'sent'});assert.equal((await data(cid)).client_stage,before);
 // Level Zero phase 4: the same-day call is off by default (a WhatsApp reminder on the day replaces it, when it falls before the visit).
 assert.equal((await taskFor(cid)).filter(t=>t.data.followup_status==='open'&&['appointment_confirmation_call','same_day_appointment_confirmation'].includes(t.data.followup_type[0])).length,LEVEL_ZERO?1:2);
 // Price offers left the sales journey (20261010200000): an offer record creates no task on the Level Zero engine.
 if(LEVEL_ZERO){assert.equal((await taskFor(cid)).filter(t=>t.data.followup_type[0]==='offer_follow_up').length,0);return;}
 const t=(await taskFor(cid)).find(t=>t.data.followup_status==='open'&&t.data.followup_type[0]==='offer_follow_up');await complete(t,'offer_accepted');assert.equal((await data(cid)).client_stage,before);assert.equal((await data(cid)).client_status,'تم قبول العرض');
});
await test('reservation payment is separate from manual confirmation and financing',async()=>{
 const cid=await intake('stages:payment','campaign',{phone:'0500000055'});await insert('reservations',{client_id:cid,reservation_status:'draft'});
 // Level Zero phase 4: a requested reservation is followed by document checkpoints (reservation_document_follow_up).
 const t=(await taskFor(cid)).find(t=>t.data.followup_status==='open'&&t.data.followup_type[0]===(LEVEL_ZERO?'reservation_document_follow_up':'reservation_payment_follow_up'));await complete(t,'payment_received');assert.equal((await data(cid)).client_stage,'طلب حجز');assert.equal((await data(cid)).client_status,'تم استلام دفعة الحجز');
 assert.equal((await taskFor(cid)).filter(t=>t.data.followup_type[0]==='financing_follow_up').length,0);
});
await test('cash transfer skips financing; payment alone does not close; agent sale completion does',async()=>{
 const cid=await intake('stages:cash','campaign',{phone:'0500000056'});await insert('reservations',{client_id:cid,reservation_status:'confirmed'});await insert('ownership_transfer',{client_id:cid,transfer_status:'pending'});assert.equal((await data(cid)).client_stage,'الإفراغ');assert.equal((await data(cid)).sales_milestones['تمويل'],undefined);
 const t=(await taskFor(cid)).find(t=>t.data.followup_status==='open'&&t.data.followup_type[0]==='ownership_transfer_follow_up');await complete(t,'payment_received');assert.equal((await data(cid)).client_stage,'الإفراغ');
 const next=(await taskFor(cid)).find(t=>t.data.followup_status==='open'&&t.data.followup_type[0]==='ownership_transfer_follow_up');await assert.rejects(complete(next,'sale_completed'),/Required outcome field/);
 await complete(next,'sale_completed',{outcome_notes:'Agent confirmed completed sale'});assert.equal((await data(cid)).client_stage,'مغلق ناجح');assert.ok((await data(cid)).sales_milestones['مغلق ناجح']);assert.equal((await taskFor(cid)).filter(t=>['open','in_progress'].includes(t.data.followup_status)).length,0);
 await insert('appointments',{client_id:cid,appointment_date:new Date(Date.now()+86400000).toISOString()});assert.equal((await data(cid)).client_stage,'مغلق ناجح');
});
await test('stage schema preserves original fields and outcome IDs; history cannot be forged',async()=>{
 const schema=await scalar("select schema from models where name='clients'");assert.equal(schema.sections[0].fields.find(f=>f.name==='custom').id,'custom-field');
 const options=schema.sections[0].fields.find(f=>f.name==='client_stage').options;assert.equal(options.length,13);assert.ok(options.some(o=>o.value==='طلب حجز'));assert.ok(!options.some(o=>['عرض سعر','متابعة بعد الزيارة','الاتصال لحجز موعد'].includes(o.value)));
 const fs=await scalar("select schema from models where name='followups'");assert.equal(fs.sections[0].fields[0].options.find(o=>o.value==='payment_received').id,'historic-outcome');assert.ok(fs.sections[0].fields[0].options.some(o=>o.value==='sale_completed'));
 const cid=await insert('clients',{phone_number:'0500000057',initial_action:'none',client_owner:agentA});const c=(await q('select * from records where id=$1',[cid]))[0];await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${agentA}',false);`);
 await assert.rejects(q('select public.alk_sales_record_save($1,$2,$3,null,$4)',[c.model_id,c.id,JSON.stringify({...c.data,sales_milestones:{'مغلق ناجح':new Date().toISOString()}}),c.version]),/milestone history is server-owned/);await db.exec('RESET ROLE');
});
await test('forward migration maps legacy quotation conservatively and never creates tasks or rewrites completed history',async()=>{
 const quote=await insert('clients',{phone_number:'0500000058',initial_action:'none',client_stage:'عرض سعر',client_status:'تم إرسال عرض السعر'});
 const booking=await insert('clients',{phone_number:'0500000059',initial_action:'none',client_stage:'الاتصال لحجز موعد',client_status:'لا يوجد رد'});
 const reserved=await insert('clients',{phone_number:'0500000060',initial_action:'none'});await insert('reservations',{client_id:reserved,reservation_status:'confirmed'});await q("update records set data=data-'sales_milestones'||'{\"client_stage\":\"تمويل\"}'::jsonb where id=$1",[reserved]);
 const history=await q("select r.id,r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'followup_status'='completed' order by r.id");const count=await scalar('select count(*)::int from records');
 await db.exec(readFileSync('supabase/migrations/'+processMigration,'utf8'));assert.equal((await data(quote)).client_stage,'مهتم');assert.equal((await data(quote)).sales_stage_before_v2,'عرض سعر');assert.equal((await data(booking)).client_stage,'جديد');assert.equal((await data(reserved)).client_stage,'حجز');assert.equal(await scalar('select count(*)::int from records'),count);
 assert.deepEqual(await q("select r.id,r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'followup_status'='completed' order by r.id"),history);
});
await test('workspace roles: legacy agent rows sync limits and membership',async()=>{
 const ws=await scalar("select id from alk_workspaces where kind='sales'");
 await db.exec(`update alk_sales_agents set daily_limit=7 where user_id='${agentA}'`);
 assert.equal(await scalar('select per_day from alk_capacity where workspace_id=$1 and user_id=$2 and task_type_id is null',[ws,agentA]),7);
 assert.equal(await scalar("select r.key from alk_workspace_members m join alk_workspace_member_roles mr on mr.member_id=m.id join alk_workspace_roles r on r.id=mr.role_id where m.workspace_id=$1 and m.user_id=$2",[ws,agentA]),'agent');
 await db.exec(`update alk_sales_agents set daily_limit=100`);
});
await test('workspace roles: a member given the Agent role in settings is routed work',async()=>{
 const agentD=uuid(5);await db.exec(`INSERT INTO users VALUES('${agentD}','${agentD}',true,'${uuid(11)}')`);
 const ws=await scalar("select id from alk_workspaces where kind='sales'");const role=await scalar("select id from alk_workspace_roles where workspace_id=$1 and key='agent'",[ws]);
 const mid=await scalar("insert into alk_workspace_members(workspace_id,user_id) values($1,$2) returning id",[ws,agentD]);await q('insert into alk_workspace_member_roles values($1,$2)',[mid,role]);
 await db.exec('update alk_sales_agents set available=false');
 const c=await intake('workspace:agentD','campaign',{phone:'0500000071'});assert.equal((await taskFor(c))[0].data.sales_rep,agentD);
 await db.exec('update alk_sales_agents set available=true');await q('update alk_workspace_members set status=$2 where id=$1',[mid,'removed']);
});
await test('workspace roles: team visibility shows the team and nobody else',async()=>{
 const ws=await scalar("select id from alk_workspaces where kind='sales'");
 const lead=await scalar("insert into alk_workspace_roles(workspace_id,name_en,name_ar) values($1,'Lead','قائد') returning id",[ws]);
 await q("insert into alk_workspace_role_permissions values($1,'clients.view','team'),($1,'followups.view','team')",[lead]);
 const team=await scalar("insert into alk_workspace_teams(workspace_id,name_en,name_ar,leader_user_id) values($1,'Team A','الفريق أ',$2) returning id",[ws,agentC]);
 await q('update alk_workspace_members set team_id=$2 where workspace_id=$1 and user_id=$3',[ws,team,agentA]);
 const cMember=await scalar("select id from alk_workspace_members where workspace_id=$1 and user_id=$2",[ws,agentC]);await q('insert into alk_workspace_member_roles values($1,$2)',[cMember,lead]);
 const ofA=await insert('clients',{phone_number:'0500000072',initial_action:'none',client_owner:agentA});
 const ofB=await insert('clients',{phone_number:'0500000073',initial_action:'none',client_owner:agentB});
 await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${agentC}',false);`);
 assert.equal(await scalar('select count(*)::int from records where id=$1',[ofA]),1,'leader sees a team member client');
 assert.equal(await scalar('select count(*)::int from records where id=$1',[ofB]),0,'but not another agent client');
 await db.exec(`SELECT set_config('test.auth_uid','${agentA}',false);`);
 assert.equal(await scalar('select count(*)::int from records where id=$1',[ofB]),0,'agents still see only their own');
 await db.exec('RESET ROLE');
});
await test('workspace roles: removing a legacy agent row removes the membership',async()=>{
 const ws=await scalar("select id from alk_workspaces where kind='sales'");
 await db.exec(`delete from alk_sales_agents where user_id='${agentB}'`);
 assert.equal(await scalar('select status from alk_workspace_members where workspace_id=$1 and user_id=$2',[ws,agentB]),'removed');
 assert.equal(await scalar('select count(*)::int from alk_workspace_member_roles mr join alk_workspace_members m on m.id=mr.member_id where m.workspace_id=$1 and m.user_id=$2',[ws,agentB]),0);
});
// 20261019130454 (2026-10-19): a rep held to their own scope paid ~5 ms of row security per record. The rule
// now works the person's scope out once per statement. For every kind of caller and scope, the rows readable
// through row security, the rule's verdict on every row (true / false / null), the reads the ::uuid cast
// rejects and the outcome of direct writes all equal those of the per-record rule, restored for each comparison
// inside a rolled-back transaction. The records policies production has around it are added first.
// Its callers and clients are kept for the history scenario after it.
const scopeFixture={};
await test('scoped reps: the scope worked out once per statement admits exactly what the per-record rule admitted',async()=>{
 const ws=await scalar("select id from alk_workspaces where kind='sales'");
 await db.exec(`CREATE POLICY alkhoyool_account_boundary ON public.records AS RESTRICTIVE FOR ALL TO anon,authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
  CREATE POLICY alkhoyool_foundation_administrator ON public.records FOR ALL TO authenticated USING ((SELECT alkhoyool_private.is_foundation_administrator())) WITH CHECK ((SELECT alkhoyool_private.is_foundation_administrator()));
  GRANT INSERT,UPDATE,DELETE ON public.records TO authenticated;`);
 for(const name of ['client_property_options','project_details','regions','cities','districts','countries'])await q('insert into models(name) values($1) on conflict (name) do nothing',[name]);
 const mkUser=async(n,active=true)=>{const id=uuid(n);await q('insert into users(id,auth_uid,is_active,profile_id) values($1,$1,$2,$3)',[id,active,uuid(11)]);return id;};
 const mkRole=async(name,perms)=>{const r=await scalar('insert into alk_workspace_roles(workspace_id,name_en,name_ar) values($1,$2,$2) returning id',[ws,name]);for(const [k,s] of Object.entries(perms))await q('insert into alk_workspace_role_permissions values($1,$2,$3)',[r,k,s]);return r;};
 const join=async(user,role,team=null)=>{const m=await scalar("insert into alk_workspace_members(workspace_id,user_id,team_id) values($1,$2,$3) on conflict (workspace_id,user_id) do update set status='active',team_id=excluded.team_id returning id",[ws,user,team]);if(role)await q('insert into alk_workspace_member_roles values($1,$2) on conflict do nothing',[m,role]);};
 const own={'clients.view':'own','conversations.view':'own','followups.view':'own'};
 const agentRole=await scalar("select id from alk_workspace_roles where workspace_id=$1 and key='agent'",[ws]);
 const clientsAll=await mkRole('Clients all',{...own,'clients.view':'all'}),convAll=await mkRole('Conversations all',{...own,'conversations.view':'all'});
 const followAll=await mkRole('Follow-ups all',{...own,'followups.view':'all'}),assigner=await mkRole('Assigner',{...own,'followups.assign':'own'});
 const noClients=await mkRole('No clients',{'conversations.view':'own','followups.view':'own'}),teamRole=await mkRole('Team scope',{'clients.view':'team','conversations.view':'team','followups.view':'team'});
 const everything=await mkRole('Everything',{'clients.view':'all','conversations.view':'all','followups.view':'all'});
 // Ids with letters, so an upper-case copy is a different text (the suite's numbered ids have none).
 const lettered='abcdef00-0000-4000-8000-00000000abcd';await q('insert into users(id,auth_uid,is_active,profile_id) values($1,$1,true,$2)',[lettered,uuid(11)]);
 const e=await mkUser(601),f=await mkUser(602),fa=await mkUser(603),g=await mkUser(604),h=await mkUser(605),lead=await mkUser(606),mate=await mkUser(607),cs=await mkUser(608),outsider=await mkUser(609),retired=await mkUser(610,false),viaDefault=await mkUser(611);
 const teamS=await scalar("insert into alk_workspace_teams(workspace_id,name_en,name_ar,leader_user_id) values($1,'Team S','الفريق س',$2) returning id",[ws,lead]);
 await join(e,clientsAll);await join(f,convAll);await join(fa,followAll);await join(g,assigner);await join(h,noClients);await join(lead,teamRole);await join(mate,teamRole,teamS);await join(cs,everything);await join(retired,agentRole);await join(lettered,agentRole);
 // Records for every branch, written without the Sales engine's triggers (they would add their own work).
 await db.exec('ALTER TABLE records DISABLE TRIGGER USER');
 const U=s=>s.toUpperCase();let phone=900;const C={};
 const client=async(label,owner)=>{C[label]=await insert('clients',{phone_number:'0500000'+(phone++),initial_action:'none',...(owner===undefined?{}:{client_owner:owner})});};
 await client('a1',agentA);await client('a2',[agentA]);await client('a3',{user_id:agentA});await client('a4',{id:agentA});await client('aUpper',U(agentA));
 await client('b',agentB);await client('c',agentC);await client('mate',mate);await client('lead',lead);await client('e',e);await client('f',f);await client('g',g);await client('h',h);await client('none');await client('lettered',lettered);await client('letteredUpper',U(lettered));await client('upperWork');
 const ownedNonClient=await insert('unrelated',{client_owner:agentA});const missing=crypto.randomUUID();
 for(const [cid,rep,status] of [[C.b,agentA,'open'],[C.c,agentA,'in_progress'],[C.g,agentA,'completed'],[C.e,agentA,undefined],[C.f,[agentA],'open'],[C.h,{user_id:agentA},'open'],[U(C.none),agentA,'open'],[[C.lead],agentA,'open'],
   [C.none,mate,'open'],[C.b,lead,'cancelled'],[C.c,null,'open'],[C.e,'','open'],[C.f,f,'open'],[C.g,g,'in_progress'],[C.a1,agentB,'open'],[C.h,h,'open'],[missing,agentA,'open'],[C.upperWork,U(lettered),'open']])
  await insert('followups',{client_id:cid,...(rep===undefined?{}:{sales_rep:rep}),...(status===undefined?{}:{followup_status:status}),followup_type:['whatsapp_follow_up']});
 const refs=[C.a1,[C.b],{id:C.c},U(C.a2),ownedNonClient,missing,C.mate,C.lead,C.e,C.f,C.g,C.h,C.none];
 for(const name of ['appointments','visits','offer_prices','reservations','financing','ownership_transfer','client_property_options'])for(const cid of [...refs,undefined])await insert(name,cid===undefined?{note:'no client'}:{client_id:cid});
 for(const name of ['phone_calls','chats'])for(const cid of [...refs,undefined])await insert(name,cid===undefined?{direction:'inbound'}:{client_link:cid});
 for(const name of ['our_projects','project_details','units','regions','cities','districts','countries','unrelated'])await insert(name,{label:'reference '+name});
 await db.exec('ALTER TABLE records ENABLE TRIGGER USER');
 const asCaller=uid=>`SET ROLE authenticated;SELECT set_config('test.auth_uid','${uid}',false);`;
 const readable=async(uid,perRecord)=>{await db.exec('BEGIN');try{if(perRecord)await db.exec(`ALTER POLICY alk_sales_read ON public.records USING (${perRecordQual})`);await db.exec(asCaller(uid));return (await q('select id from records order by id')).map(r=>r.id);}finally{await db.exec('ROLLBACK');}};
 const attempt=async(uid,perRecord,sql,args)=>{await db.exec('BEGIN');try{if(perRecord)await db.exec(`ALTER POLICY alk_sales_read ON public.records USING (${perRecordQual})`);await db.exec(asCaller(uid));return 'rows:'+(await q(sql,args)).length;}catch(err){return 'error:'+(err.code??err.message);}finally{await db.exec('ROLLBACK');}};
 const sample=[C.a1,C.b,C.none,ownedNonClient];const fm=await model('followups');
 const compare=async(who,uid)=>{
  const now=await readable(uid,false),before=await readable(uid,true);
  assert.deepEqual(now,before,`${who}: readable records differ`);
  await db.exec(`SELECT set_config('test.auth_uid','${uid}',false)`);
  const verdicts=(await q(`select count(*) filter (where (${perRecordQual}) is true and (${scopeOnceQual}) is not true)::int as lost,count(*) filter (where (${perRecordQual}) is not true and (${scopeOnceQual}) is true)::int as gained,count(*) filter (where (${perRecordQual}) is distinct from (${scopeOnceQual}))::int as differ from records`))[0];
  assert.deepEqual(verdicts,{lost:0,gained:0,differ:0},`${who}: a record's verdict differs`);
  for(const [sql,args] of [['update records set data=data where id=any($1::uuid[]) returning id',[sample]],['delete from records where id=any($1::uuid[]) returning id',[sample]],["insert into records(model_id,data) values($1,'{}') returning id",[fm]]])
   assert.equal(await attempt(uid,false,sql,args),await attempt(uid,true,sql,args),`${who}: write outcome differs for ${sql.split(' ')[0]}`);
  return now.length;
 };
 const callers={agentLettered:lettered,agentOwn:agentA,agentWithTeamLead:agentC,clientsAll:e,conversationsAll:f,followupsAll:fa,assigner:g,noClients:h,teamLead:lead,teamMate:mate,readsAll:cs,owner:manager,nonMember:outsider,inactive:retired,unapproved:crypto.randomUUID(),signedOut:''};
 const counts={};for(const [who,uid] of Object.entries(callers))counts[who]=await compare(who,uid);
 console.log('  readable records per caller, identical under both rules: '+JSON.stringify(counts));
 // The scoped paths really ran: a rep sees reference rows, own clients, clients of open work and their records, but not the rest.
 const agentRows=new Set(await readable(agentA,false));
 for(const id of [C.a1,C.a2,C.a3,C.a4,C.b,C.c,C.e,C.f,C.h,C.lead])assert.ok(agentRows.has(id),'own clients and clients of open work readable');
 for(const [label,id] of Object.entries({g:C.g,none:C.none,mate:C.mate}))assert.ok(!agentRows.has(id),`other client ${label} not readable`);
 // Owners and follow-up clients compare as text; a follow-up's rep compares as a uuid.
 const letteredRows=new Set(await readable(lettered,false));
 assert.ok(letteredRows.has(C.lettered)&&!letteredRows.has(C.letteredUpper)&&!letteredRows.has(C.upperWork),'text comparisons');
 assert.equal(await scalar("select count(*)::int from records where data->>'client_id'=$1 and id=any($2::uuid[])",[C.upperWork,[...letteredRows]]),1,'the upper-case follow-up itself is readable');
 assert.ok(counts.agentOwn>0&&counts.teamLead>counts.teamMate&&counts.clientsAll>counts.agentOwn&&counts.readsAll>counts.clientsAll&&counts.unapproved===0&&counts.signedOut===0&&counts.inactive===0,JSON.stringify(counts));
 // A sales default role reaches members without a membership row.
 await q('update alk_workspaces set default_role_id=$2 where id=$1',[ws,agentRole]);
 for(const [who,uid] of Object.entries({defaultAgent:viaDefault,defaultNonMember:outsider}))assert.ok(await compare(who,uid)>0,who);
 await q('update alk_workspaces set default_role_id=null where id=$1',[ws]);
 // A reference the ::uuid cast rejects fails the read before and after, on the set, the all-scope and the empty-set paths.
 for(const [name,data,uids] of [['appointments',{client_id:'not-a-uuid'},[agentA,e,h]],['phone_calls',{client_link:'not-a-uuid'},[agentA,f]],['followups',{client_id:C.a1,sales_rep:'nobody'},[agentA,fa,g]]]){
  await db.exec('ALTER TABLE records DISABLE TRIGGER USER');const bad=await insert(name,data);await db.exec('ALTER TABLE records ENABLE TRIGGER USER');
  for(const uid of uids)for(const perRecord of [false,true])await assert.rejects(readable(uid,perRecord),/invalid input syntax for type uuid/,`${name} cast for ${uid} (${perRecord?'per-record':'once'})`);
  for(const uid of [cs,manager])assert.deepEqual(await readable(uid,false),await readable(uid,true));
  await q('delete from records where id=$1',[bad]);
 }
 await db.exec('RESET ROLE');await db.exec(`SELECT set_config('test.auth_uid','',false)`);
 Object.assign(scopeFixture,{ws,C,callers,agentRole,viaDefault,asCaller,f,g,cs,outsider});
});
// The history rules (2026-10-20, the follow-up 20261019130454 left): alk_sales_call_history (call_logs) and
// alk_sales_chat_history (chat_messages) ran sales_record_access() on every matching client or chat, re-deriving
// the person each time. They now work the person's part out once per statement. For every kind of caller above,
// a workspace default role and anon, the calls and messages readable through row security, each rule's verdict on
// every row, the reads a chat's malformed client_link fails and the outcome of direct writes all equal those of the
// per-record rules, restored inside a rolled-back transaction for each comparison.
await test('history: calls and chat messages admit exactly what the per-record rule admitted',async()=>{
 const {ws,C,callers,agentRole,viaDefault,asCaller,f,g,cs,outsider}=scopeFixture;
 // The tables and the policies around the two rules as production has them (Level Zero already made call_logs).
 await db.exec(`CREATE TABLE IF NOT EXISTS public.call_logs(id uuid PRIMARY KEY,channel_id uuid NOT NULL,direction text NOT NULL,status text NOT NULL,contact_phone text,creation_time timestamptz NOT NULL,raw_event jsonb NOT NULL DEFAULT '{}',provider text NOT NULL DEFAULT 'hatif');
  CREATE TABLE IF NOT EXISTS public.chat_messages(id text PRIMARY KEY,chat_wid text,kind text,body text,date timestamptz NOT NULL DEFAULT now());
  ALTER TABLE public.call_logs ENABLE ROW LEVEL SECURITY;ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;ALTER TABLE public.call_logs DISABLE TRIGGER USER;
  GRANT USAGE ON SCHEMA public,auth,alkhoyool_private TO anon;GRANT EXECUTE ON FUNCTION alkhoyool_private.is_authorized_actor() TO anon;
  GRANT SELECT,INSERT,UPDATE,DELETE ON public.call_logs,public.chat_messages TO anon,authenticated;`);
 const base=migrationFile('_alkhoyool_sales_operating_model.sql');
 for(const [table,rule] of [['call_logs','alk_sales_call_history'],['chat_messages','alk_sales_chat_history']]){
  const has=async name=>await scalar('select count(*)::int from pg_policy where polrelid=$1::regclass and polname=$2',['public.'+table,name])>0;
  // The per-record rule exactly as the Sales migration creates it (it skips a table that does not exist yet).
  if(!await has(rule))await db.exec(base.match(new RegExp(`EXECUTE '(CREATE POLICY ${rule} [^;]*?)';`))[1].replaceAll("''","'"));
  if(!await has('alkhoyool_account_boundary'))await db.exec(`CREATE POLICY alkhoyool_account_boundary ON public.${table} AS RESTRICTIVE FOR ALL TO anon,authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()))`);
  if(!await has('alkhoyool_foundation_administrator'))await db.exec(`CREATE POLICY alkhoyool_foundation_administrator ON public.${table} FOR ALL TO authenticated USING ((SELECT alkhoyool_private.is_foundation_administrator())) WITH CHECK ((SELECT alkhoyool_private.is_foundation_administrator()))`);
  if(!await has(table+'_select'))await db.exec(`CREATE POLICY ${table}_select ON public.${table} FOR SELECT TO service_role USING (true)`);
 }
 // Calls on the previous scenario's clients (raw and canonical phones), a second client on g's phone held by
 // agentA, calls without a phone or a client; chats with every client_link shape, two chats sharing a wid,
 // messages for no chat or without a wid. Written without triggers.
 await db.exec('ALTER TABLE records DISABLE TRIGGER USER');
 const U=s=>s.toUpperCase(),phoneOf=id=>scalar("select data->>'phone_number' from records where id=$1",[id]);
 const callIds=[],msgIds=[],clientCalls={};let at=0;
 const call=async phone=>{const id=crypto.randomUUID();await q("insert into public.call_logs(id,channel_id,direction,status,contact_phone,creation_time) values($1,$2,'inbound','completed',$3,now()-make_interval(secs=>$4))",[id,crypto.randomUUID(),phone,at++]);callIds.push(id);return id;};
 const msg=async wid=>{const id='msg-'+msgIds.length;await q("insert into public.chat_messages(id,chat_wid,kind,body) values($1,$2,'chat','synthetic')",[id,wid]);msgIds.push(id);return id;};
 for(const [label,id] of Object.entries(C)){const p=await phoneOf(id);clientCalls[label]=[await call(p)];if(at%3===1)clientCalls[label].push(await call('966'+p.slice(1)));}
 const gPhone=await phoneOf(C.g);await insert('clients',{phone_number:gPhone,initial_action:'none',client_owner:agentA});clientCalls.g.push(await call('+966 '+gPhone.slice(1,3)+' '+gPhone.slice(3,6)+' '+gPhone.slice(6)));
 for(const p of [null,'0599999999'])await call(p);
 const ownedNonClient=await insert('unrelated',{client_owner:agentA});
 const links={a1:C.a1,bArray:[C.b],cObject:{id:C.c},a2Upper:U(C.a2),ownedNonClient,missing:crypto.randomUUID(),mate:C.mate,lead:C.lead,e:C.e,f:C.f,g:C.g,h:C.h,none:C.none,lettered:C.lettered,letteredUpper:C.letteredUpper,upperWork:C.upperWork,noLink:undefined};
 const chatMsgs={};
 for(const [label,link] of Object.entries(links)){await insert('chats',{wid:'wid-'+label,...(link===undefined?{}:{client_link:link})});chatMsgs[label]=[await msg('wid-'+label)];if(msgIds.length%3===1)chatMsgs[label].push(await msg('wid-'+label));}
 await insert('chats',{wid:'wid-shared',client_link:C.a1});await insert('chats',{wid:'wid-shared',client_link:C.g});const shared=await msg('wid-shared');await msg('wid-orphan');await msg(null);
 await db.exec('ALTER TABLE records ENABLE TRIGGER USER');
 // The per-record rules, then the migration (the policy sets and helpers around them are this suite's own).
 const qualOf=(table,name)=>scalar('select pg_get_expr(polqual,polrelid) from pg_policy where polrelid=$1::regclass and polname=$2',['public.'+table,name]);
 const othersMd5=(table,name)=>scalar(`select md5(string_agg(p.polname::text||':'||p.polcmd::text||':'||p.polpermissive::text||':'||p.polroles::regrole[]::text||':'||coalesce(pg_get_expr(p.polqual,p.polrelid),'')||':'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''),'|' order by p.polname)) from pg_policy p where p.polrelid=$1::regclass and p.polname<>$2`,['public.'+table,name]);
 const helpersMd5=await scalar(`select md5(string_agg(p.prosrc,'|' order by p.proname)) from pg_proc p where p.oid in ('alkhoyool_private.sales_record_access(uuid,uuid,jsonb)'::regprocedure,'alkhoyool_private.sales_client_scope(uuid,text)'::regprocedure,'alkhoyool_private.sales_scope_all(text)'::regprocedure,'alkhoyool_private.sales_scope_client_ids(text)'::regprocedure)`);
 const oldCall=await qualOf('call_logs','alk_sales_call_history'),oldChat=await qualOf('chat_messages','alk_sales_chat_history');
 await db.exec(migrationFile('_alkhoyool_history_read_scope_once.sql')
  .replace("'0a1308c0a7bbcad06b7106722371adfc'",`'${await othersMd5('call_logs','alk_sales_call_history')}'`)
  .replace("'b5dfbb3a53c7fab01d025d6b4977a4ba'",`'${await othersMd5('chat_messages','alk_sales_chat_history')}'`)
  .replace("'84f32c1b8284366c2a42538a2b8ad45c'",`'${helpersMd5}'`));
 const newCall=await qualOf('call_logs','alk_sales_call_history'),newChat=await qualOf('chat_messages','alk_sales_chat_history');
 assert.ok(oldCall.includes('sales_record_access')&&oldChat.includes('sales_record_access')&&!newCall.includes('sales_record_access')&&!newChat.includes('sales_record_access'),'both rules rewritten');
 const restore=`ALTER POLICY alk_sales_call_history ON public.call_logs USING (${oldCall});ALTER POLICY alk_sales_chat_history ON public.chat_messages USING (${oldChat});`;
 const inTx=async(uid,perRecord,fn)=>{await db.exec('BEGIN');try{if(perRecord)await db.exec(restore);await db.exec(uid===null?"SET ROLE anon;SELECT set_config('test.auth_uid','',false);":asCaller(uid));return await fn();}finally{await db.exec('ROLLBACK');}};
 const readable=(table,uid,perRecord)=>inTx(uid,perRecord,async()=>(await q(`select id::text as id from public.${table} order by id`)).map(r=>r.id));
 const attempt=(uid,perRecord,sql,args)=>inTx(uid,perRecord,async()=>{try{return 'rows:'+(await q(sql,args)).length;}catch(err){return 'error:'+(err.code??err.message);}});
 const writes=[['update public.call_logs set status=status where id=any($1::uuid[]) returning id',[callIds.slice(0,8)]],['delete from public.call_logs where id=any($1::uuid[]) returning id',[callIds.slice(0,8)]],
  ["insert into public.call_logs(id,channel_id,direction,status,contact_phone,creation_time) values(gen_random_uuid(),gen_random_uuid(),'inbound','completed',$1,now()) returning id",[await phoneOf(C.a1)]],
  ['update public.chat_messages set body=body where id=any($1::text[]) returning id',[msgIds.slice(0,8)]],['delete from public.chat_messages where id=any($1::text[]) returning id',[msgIds.slice(0,8)]],
  ["insert into public.chat_messages(id,chat_wid,kind,body) values('msg-new',$1,'chat','synthetic') returning id",['wid-a1']]];
 const compare=async(who,uid)=>{
  const seen={};
  for(const table of ['call_logs','chat_messages']){const now=await readable(table,uid,false),before=await readable(table,uid,true);assert.deepEqual(now,before,`${who}: readable ${table} differ`);seen[table]=now;}
  await db.exec(`SELECT set_config('test.auth_uid','${uid??''}',false)`);
  for(const [table,o,n] of [['call_logs',oldCall,newCall],['chat_messages',oldChat,newChat]])
   assert.deepEqual((await q(`select count(*) filter (where (${o}) is true and (${n}) is not true)::int as lost,count(*) filter (where (${o}) is not true and (${n}) is true)::int as gained,count(*) filter (where (${o}) is distinct from (${n}))::int as differ from public.${table}`))[0],{lost:0,gained:0,differ:0},`${who}: a ${table} verdict differs`);
  for(const [sql,args] of writes)assert.equal(await attempt(uid,false,sql,args),await attempt(uid,true,sql,args),`${who}: write outcome differs for ${sql.slice(0,40)}`);
  return seen;
 };
 const seen={};for(const [who,uid] of Object.entries({...callers,anon:null}))seen[who]=await compare(who,uid);
 console.log('  readable calls/messages per caller, identical under both rules: '+JSON.stringify(Object.fromEntries(Object.entries(seen).map(([k,v])=>[k,v.call_logs.length+'/'+v.chat_messages.length]))));
 // The scoped paths really ran: a rep reads the calls and chats of their clients, of clients of open work and of a
 // record they own, through any client on the phone and any chat on the wid, and nothing else.
 const has=(who,table,id)=>seen[who][table].includes(id);
 for(const label of ['a1','a2','a3','a4','b','c','e','f','h','lead','g'])assert.ok(clientCalls[label].every(id=>has('agentOwn','call_logs',id)),`agentOwn reads the calls of ${label}`);
 for(const label of ['none','mate','letteredUpper'])assert.ok(clientCalls[label].every(id=>!has('agentOwn','call_logs',id)),`agentOwn does not read the calls of ${label}`);
 for(const label of ['a1','bArray','cObject','a2Upper','ownedNonClient'])assert.ok(chatMsgs[label].every(id=>has('agentOwn','chat_messages',id)),`agentOwn reads chat ${label}`);
 for(const label of ['g','none','mate','missing','noLink','upperWork'])assert.ok(chatMsgs[label].every(id=>!has('agentOwn','chat_messages',id)),`agentOwn does not read chat ${label}`);
 assert.ok(has('agentOwn','chat_messages',shared),'a message is readable through either chat on its wid');
 assert.equal(seen.owner.call_logs.length,await scalar('select count(*)::int from public.call_logs'),'an administrator reads every call');
 assert.equal(seen.owner.chat_messages.length,msgIds.length,'an administrator reads every message');
 for(const who of ['nonMember','inactive','unapproved','signedOut','anon'])assert.deepEqual([seen[who].call_logs.length,seen[who].chat_messages.length],[0,0],who);
 assert.ok(seen.readsAll.call_logs.length>seen.agentOwn.call_logs.length&&seen.agentOwn.call_logs.length>0&&seen.teamLead.chat_messages.length>seen.teamMate.chat_messages.length,'scopes differ');
 // A sales default role reaches members without a membership row.
 await q('update alk_workspaces set default_role_id=$2 where id=$1',[ws,agentRole]);
 for(const [who,uid] of Object.entries({defaultAgent:viaDefault,defaultNonMember:outsider}))await compare(who,uid);
 await q('update alk_workspaces set default_role_id=null where id=$1',[ws]);
 // A chat whose client_link the ::uuid cast rejects fails the read before and after for every member who is not an
 // administrator, whatever the scope (own, conversations all, reads all); administrators and non-members read as before.
 const badMsg=await msg('wid-bad');
 for(const link of ['not-a-uuid','']){
  await db.exec('ALTER TABLE records DISABLE TRIGGER USER');const bad=await insert('chats',{wid:'wid-bad',client_link:link});await db.exec('ALTER TABLE records ENABLE TRIGGER USER');
  for(const uid of [agentA,f,g,cs])for(const perRecord of [false,true])await assert.rejects(readable('chat_messages',uid,perRecord),/invalid input syntax for type uuid/,`cast for ${uid} (${perRecord?'per-record':'once'})`);
  for(const uid of [manager,outsider])assert.deepEqual(await readable('chat_messages',uid,false),await readable('chat_messages',uid,true));
  await q('delete from records where id=$1',[bad]);
 }
 await q('delete from public.chat_messages where id=$1',[badMsg]);
 await db.exec('ALTER TABLE public.call_logs ENABLE TRIGGER USER');await db.exec('RESET ROLE');await db.exec(`SELECT set_config('test.auth_uid','',false)`);
});
console.log(`\n${passed} database scenarios passed${LEVEL_ZERO?" on the Level Zero engine":""}. Embedded PostgreSQL, synthetic data only. Independent-session lock contention and shared-project deployment remain separate verification steps.`);
await db.close();
