import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
process.on('uncaughtException', error => { console.error(error.message, error.where ?? '', error.internalQuery ?? ''); process.exit(1); });
const db = new PGlite();
const admin='00000000-0000-4000-8000-000000000001', second='00000000-0000-4000-8000-000000000002', denied='00000000-0000-4000-8000-000000000003';
const client='10000000-0000-4000-8000-000000000001';
let checks=0;
const verify=async(name,fn)=>{await fn();console.log('PASS '+name);checks++;};
const role=async(name,uid=admin)=>db.exec(`RESET ROLE;SET ROLE ${name};SELECT set_config('test.uid','${uid}',false)`);
const value=async(sql)=>(await db.query(sql)).rows[0].v;
const migration=async(name)=>db.exec(readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8'));
const key=n=>n.toString(16).padStart(64,'0');
const insert=async(n,{contact='1',direction='in',kind='message',channel='whatsapp',age='0 seconds',event=String(n),payload='text'}={})=>{
 await role('postgres');
 await db.query(`INSERT INTO alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,direction,sort_id,occurred_at,text_content,payload)
 VALUES('1569714',$1,$2,$3,$4,$5,$6,$7,clock_timestamp()-$8::interval,$9,$10::jsonb)`,[contact,channel,key(n),kind,event,direction,n,age,`Message ${n}`,JSON.stringify({kind:payload})]);
};
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;CREATE SCHEMA alkhoyool_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE TABLE users(id uuid PRIMARY KEY,auth_uid uuid,is_active boolean,preferred_language text);
CREATE TABLE alk_system_owners(user_id uuid PRIMARY KEY REFERENCES users(id));
INSERT INTO users VALUES('${admin}','${admin}',true,'ar'),('${second}','${second}',true,'en'),('${denied}','${denied}',true,'ar');
INSERT INTO alk_system_owners VALUES('${admin}'),('${second}');
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.users u JOIN public.alk_system_owners o ON o.user_id=u.id WHERE u.auth_uid=auth.uid() AND u.is_active) $$;
CREATE FUNCTION alkhoyool_private.app_user_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT id FROM public.users WHERE auth_uid=auth.uid() AND is_active LIMIT 1 $$;
GRANT USAGE ON SCHEMA auth,public,alkhoyool_private TO authenticated,service_role;
CREATE TABLE models(id uuid PRIMARY KEY,name text);
CREATE TABLE records(id uuid PRIMARY KEY,model_id uuid,data jsonb);
INSERT INTO models VALUES('20000000-0000-4000-8000-000000000001','clients');
INSERT INTO records VALUES('${client}','20000000-0000-4000-8000-000000000001','{"client_name":"Demo Client","phone_number":"966500000001","client_owner":"${admin}"}');
CREATE TABLE push_builtin_settings(id integer PRIMARY KEY,whatsapp_inbound_enabled boolean);
CREATE TABLE push_outbox(id uuid DEFAULT gen_random_uuid(),user_id uuid,kind text,title text,body text,url text,tag text,dedupe_key text);
CREATE UNIQUE INDEX push_dedupe ON push_outbox(dedupe_key) WHERE dedupe_key IS NOT NULL;`);
await migration('20261007145622_alkhoyool_manychat_read_mirror.sql');
await db.exec(`INSERT INTO alkhoyool_manychat_contacts(account_id,contact_id,display_name,phone,whatsapp_id,history_complete)
 VALUES('1569714','1','Demo','966500000001','966500000001',true),('1569714','2','Unassigned','966500000002','966500000002',true);`);
await migration('20261007154008_alkhoyool_manychat_client_links.sql');
await migration('20261007165234_alkhoyool_manychat_inbox.sql');
await migration('20261007172251_alkhoyool_manychat_automatic_links.sql');
await migration('20261008064741_alkhoyool_manychat_inbox_previews.sql');
await insert(1,{age:'1 day'});
await migration('20261008120148_alkhoyool_manychat_notifications.sql');
try {
 await role('authenticated');
 await verify('existing imported history starts read and does not notify',async()=>{
  const initial=await value('select public.alkhoyool_manychat_notifications() v');
  assert.equal(initial.count,0);assert.deepEqual(initial.events,[]);assert.equal(initial.cursor,'0');
  assert.equal((await value('select public.alkhoyool_manychat_inbox_list() v'))[0].unread_count,0);
 });
 await insert(2,{age:'1 day'});await insert(3,{direction:'out'});await insert(4,{kind:'system',direction:null});
 await insert(5,{channel:'instagram'});await insert(6,{payload:'reaction'});await insert(7,{age:'-1 day'});
 await verify('old imports, outgoing, system, other channels, reactions and future events stay silent',async()=>assert.equal(await value('select count(*)::integer v from alkhoyool_manychat_notification_events'),0));
 await insert(10);
 await role('authenticated');
 let snapshot=await value("select public.alkhoyool_manychat_notifications('0') v");
 await verify('new incoming creates unread count and owner alert with CRM name',async()=>{
  assert.equal(snapshot.events.length,1);assert.equal(snapshot.events[0].name,'Demo Client');assert.equal(snapshot.count,1);
  assert.equal((await value("select public.alkhoyool_manychat_inbox_list(0,'','all','clients') v"))[0].unread_count,1);
  assert.deepEqual((await value('select public.alkhoyool_manychat_notifications() v')).events,[]);
 });
 await role('postgres');await db.exec(`UPDATE alkhoyool_manychat_items SET observed_at=clock_timestamp() WHERE source_key='${key(10)}'`);
 await insert(11,{event:'10'});
 await verify('upsert replay and a second part of the same source event do not double-count',async()=>{
  assert.equal(await value('select count(*)::integer v from alkhoyool_manychat_notification_events'),1);
  assert.equal(await value('select count(*)::integer v from push_outbox'),0);
 });
 await insert(12);await role('authenticated');
 await verify('read watermark only clears loaded keys, leaving racing incoming message unread',async()=>{
  const read=await value(`select public.alkhoyool_manychat_mark_read('1',ARRAY['${key(10)}']) v`);
  assert.equal(read.unread_count,1);assert.equal((await value(`select public.alkhoyool_manychat_notifications('${snapshot.cursor}') v`)).events[0].preview,'Message 12');
 });
 await verify('reading latest clears badge durably, older reads cannot roll it back',async()=>{
  await value(`select public.alkhoyool_manychat_mark_read('1',ARRAY['${key(12)}']) v`);
  assert.equal((await value(`select public.alkhoyool_manychat_mark_read('1',ARRAY['${key(10)}']) v`)).unread_count,0);
  assert.equal((await value('select public.alkhoyool_manychat_notifications() v')).count,0);
 });
 await role('authenticated',second);
 await verify('read state is isolated by viewer and notification recipient is isolated',async()=>{
  assert.equal((await value("select public.alkhoyool_manychat_inbox_list(0,'','all','clients') v"))[0].unread_count,2);
  assert.equal((await value("select public.alkhoyool_manychat_notifications('0') v")).events.length,0);
 });
 await role('authenticated');await value("select public.alkhoyool_manychat_inbox_state('1','closed',0) v");await insert(13);await role('authenticated');
 await verify('new incoming retains automatic reopen and moves preview to latest',async()=>{
  const row=(await value("select public.alkhoyool_manychat_inbox_list(0,'','open','clients') v"))[0];
  assert.equal(row.inbox_state,'open');assert.equal(row.last_message.text,'Message 13');assert.equal(row.unread_count,1);
 });
 await role('postgres');await db.exec("INSERT INTO push_builtin_settings VALUES(1,true);UPDATE alkhoyool_manychat_notification_settings SET device_push_enabled=true");
 await insert(14,{contact:'2'});
 await verify('gated device push uses authorized fallback, stable dedupe and unified deep link',async()=>{
  const row=await value('select to_jsonb(p) v from push_outbox p');
  assert.equal(row.user_id,admin);assert.equal(row.url,'/sales-workspace/whatsapp?source=unified&contact=2');assert.equal(row.dedupe_key,'manychat-in:1569714:2:14');
 });
 await insert(15,{contact:'2',direction:'out'});await role('authenticated');
 await verify('outgoing latest message removes waiting-for-reply bell but keeps unread until read',async()=>{
  const notification=await value('select public.alkhoyool_manychat_notifications() v');
  assert.equal(notification.rows.some(r=>r.contact_id==='2'),false);
  assert.equal((await value("select public.alkhoyool_manychat_inbox_list(0,'Unassigned') v"))[0].unread_count,1);
 });
 await verify('invalid read keys/contact and negative cursor/offset rejected',async()=>{
  for(const sql of ["select public.alkhoyool_manychat_mark_read('1',ARRAY['bad'])","select public.alkhoyool_manychat_mark_read('bad',ARRAY[]::text[])","select public.alkhoyool_manychat_notifications('-1')","select public.alkhoyool_manychat_notifications(NULL,-1)"]) await assert.rejects(db.exec(sql),/invalid_/);
 });
 await role('authenticated',denied);
 await verify('unapproved identity cannot use notifications/read RPCs or direct private helpers',async()=>{
  for(const sql of ["select public.alkhoyool_manychat_notifications()","select public.alkhoyool_manychat_mark_read('1',ARRAY[]::text[])","select public.alkhoyool_manychat_inbox_list()"])await assert.rejects(db.exec(sql),/not_authorized/);
  for(const table of ['alkhoyool_manychat_notification_events','alkhoyool_manychat_reads','alkhoyool_manychat_notification_settings'])await assert.rejects(db.exec(`select * from ${table}`),/permission denied/);
  await assert.rejects(db.exec("select alkhoyool_private.manychat_notification_recipient('1')"),/permission denied/);
 });
 await role('anon');await verify('anonymous RPC access is denied',async()=>await assert.rejects(db.exec('select public.alkhoyool_manychat_notifications()'),/permission denied/));
 await role('service_role');await verify('collector cannot forge event/read state',async()=>{
  await assert.rejects(db.exec('select * from alkhoyool_manychat_reads'),/permission denied/);
  await assert.rejects(db.exec("select public.alkhoyool_manychat_mark_read('1',ARRAY[]::text[])"),/permission denied/);
 });
 await role('postgres');await db.exec("UPDATE alkhoyool_manychat_notification_settings SET starts_at=clock_timestamp()-interval '2 hours'");
 await insert(16,{contact:'2',age:'30 minutes'});await role('authenticated');
 await verify('delayed post-cutover incoming preserves unread without stale toast or push',async()=>{
  const state=await value(`select public.alkhoyool_manychat_notifications('${snapshot.cursor}') v`);
  assert.equal(state.events.some(e=>e.preview==='Message 16'),false);
  assert.equal((await value("select public.alkhoyool_manychat_inbox_list(0,'Unassigned') v"))[0].unread_count,2);
  await role('postgres');assert.equal(await value('select count(*)::integer v from push_outbox'),1);
 });
 console.log(`${checks} notification database checks passed; synthetic local data only.`);
} finally { await db.close(); }
