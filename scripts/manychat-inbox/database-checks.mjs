import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite(), admin='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const client='10000000-0000-4000-8000-000000000001', client2='10000000-0000-4000-8000-000000000002';
let checks=0;
const verify=async(name,fn)=>{await fn();checks++;console.log('PASS '+name);};
const role=async(name,uid=admin)=>db.exec(`RESET ROLE;SET ROLE ${name};SELECT set_config('test.uid','${uid}',false)`);
const call=async(sql)=>(await db.query(sql)).rows[0].v;
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;CREATE SCHEMA alkhoyool_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='${admin}'::uuid $$;
GRANT USAGE ON SCHEMA auth,public,alkhoyool_private TO authenticated,service_role;
CREATE TABLE models(id uuid PRIMARY KEY,name text);
CREATE TABLE records(id uuid PRIMARY KEY,model_id uuid,data jsonb);
CREATE TABLE alkhoyool_manychat_contacts(account_id text,contact_id text,display_name text,phone text,whatsapp_id text,profile jsonb,last_activity_at timestamptz,history_complete boolean,PRIMARY KEY(account_id,contact_id));
CREATE TABLE alkhoyool_manychat_items(account_id text,contact_id text,sort_id bigint,item_kind text,direction text,part_index integer DEFAULT 0,source_key text DEFAULT repeat('a',64),occurred_at timestamptz DEFAULT now(),text_content text DEFAULT '',payload jsonb DEFAULT '{}');
INSERT INTO models VALUES('20000000-0000-4000-8000-000000000001','clients'),('20000000-0000-4000-8000-000000000002','projects');
INSERT INTO records VALUES('${client}','20000000-0000-4000-8000-000000000001','{"phone_number":"966500000001","client_name":"Demo Client"}'),('${client2}','20000000-0000-4000-8000-000000000001','{"phone_number":"966500000002","client_name":"Other Client"}'),('10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','{}');
INSERT INTO alkhoyool_manychat_contacts VALUES('1569714','1','Demo','966500000001','966500000001','{}',now(),true),('1569714','2','Unmatched','966500000003','966500000003','{}',now(),true);
INSERT INTO alkhoyool_manychat_items(account_id,contact_id,sort_id,item_kind,direction) VALUES('1569714','1',10,'message','in'),('1569714','2',5,'message','in');`);
await db.exec(readFileSync(new URL('../../supabase/migrations/20261007154008_alkhoyool_manychat_client_links.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/20261007165234_alkhoyool_manychat_inbox.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/20261007172251_alkhoyool_manychat_automatic_links.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('../../supabase/migrations/20261008064741_alkhoyool_manychat_inbox_previews.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./verify-live.sql',import.meta.url),'utf8'));
try {
 await role('authenticated');
 await verify('unmodified contacts are open and exact client links are reused',async()=>{assert.equal((await call("select public.alkhoyool_manychat_inbox_context('1') v")).client.id,client);assert.equal((await call("select public.alkhoyool_manychat_inbox_context('2') v")).state,'open');});
 await verify('close snapshots inbound history; filters run before paging',async()=>{const ctx=await call("select public.alkhoyool_manychat_inbox_state('1','closed',0) v");assert.equal(ctx.state,'closed');assert.equal((await call("select public.alkhoyool_manychat_inbox_list(0,'','closed','clients') v")).length,1);assert.equal((await call("select public.alkhoyool_manychat_inbox_list(0,'','open','all') v")).length,1);});
 await verify('stale operators cannot overwrite conversation state',async()=>{await assert.rejects(db.exec("select public.alkhoyool_manychat_inbox_state('1','open',0)"),/inbox_conflict/);});
 await role('postgres');await db.exec("INSERT INTO alkhoyool_manychat_items(account_id,contact_id,sort_id,item_kind,direction) VALUES('1569714','1',11,'message','out'),('1569714','1',12,'system',NULL)");await role('authenticated');
 await verify('outgoing messages and system events do not reopen a closed chat',async()=>assert.equal((await call("select public.alkhoyool_manychat_inbox_context('1') v")).state,'closed'));
 await role('postgres');await db.exec("INSERT INTO alkhoyool_manychat_items(account_id,contact_id,sort_id,item_kind,direction) VALUES('1569714','1',13,'message','in')");await role('authenticated');
 await verify('new incoming customer message reopens chat without altering imported payloads',async()=>{assert.equal((await call("select public.alkhoyool_manychat_inbox_context('1') v")).state,'open');assert.equal((await call("select public.alkhoyool_manychat_inbox_list(0,'Demo Client','open','clients') v")).length,1);});
 await verify('explicit close and reopen retain audit identity',async()=>{await call("select public.alkhoyool_manychat_inbox_state('1','closed',1) v");assert.equal((await call("select public.alkhoyool_manychat_inbox_state('1','open',2) v")).state,'open');assert.equal((await call('select count(*)::integer v from alkhoyool_manychat_inbox_actions')),3);});
 await verify('browser direct writes and invalid state/filter are rejected',async()=>{await assert.rejects(db.exec("update alkhoyool_manychat_inbox set state='closed'"),/permission denied/);await assert.rejects(db.exec("select public.alkhoyool_manychat_inbox_state('1',NULL,3)"),/invalid_inbox_state/);await assert.rejects(db.exec("select public.alkhoyool_manychat_inbox_list(-1,'','all','all')"),/invalid_inbox_filter/);});
 await verify('manual linking RPC is absent and private matching data is inaccessible',async()=>{
   await assert.rejects(db.exec("select public.alkhoyool_manychat_inbox_link('2',NULL,NULL)"),/does not exist/);
   await assert.rejects(db.exec('select * from alkhoyool_private.manychat_client_phones'),/permission denied/);
   await assert.rejects(db.exec("select alkhoyool_private.manychat_auto_sync('2')"),/permission denied/);
 });
 await role('postgres');
 await verify('filters precede the page limit even when 61 newer unmatched contacts exist',async()=>{
   await db.exec("insert into alkhoyool_manychat_contacts select '1569714','page-'||i,'Page fixture','1000000'||i,'1000000'||i,'{}',now()+interval '1 day',true from generate_series(1,61) i");
   await role('authenticated');
   assert.equal((await call("select public.alkhoyool_manychat_inbox_list(0,'','all','clients') v")).length,1);
   assert.equal((await call("select public.alkhoyool_manychat_inbox_list(0,'','all','all') v")).length,60);
 });
 await role('postgres');
 await verify('editing a client phone automatically links the matching chat and scoped history',async()=>{
   await db.exec(`update records set data=jsonb_set(data,'{phone_number}','"٠٥٠٠٠٠٠٠٠٣"') where id='${client2}'`);
   await role('authenticated'); assert.equal((await call("select public.alkhoyool_manychat_inbox_context('2') v")).client.id,client2);
   assert.equal(await call("select match_method v from alkhoyool_manychat_client_links where contact_id='2'"),'exact_normalized_phone');
 });
 await role('postgres');
 await verify('phone changes remove stale matches without changing the source recipient',async()=>{
   await db.exec(`update records set data=jsonb_set(data,'{phone_number}','"966500000002"') where id='${client2}'`);
   await role('authenticated'); assert.equal((await call("select public.alkhoyool_manychat_inbox_context('2') v")).client,null);
 });
 await role('postgres');
 const matchingClient='10000000-0000-4000-8000-000000000004', duplicateClient='10000000-0000-4000-8000-000000000005';
 await verify('a new CRM client automatically matches a previously unmatched conversation',async()=>{
   await db.exec(`insert into records values('${matchingClient}','20000000-0000-4000-8000-000000000001','{"phone_number":"+966 50 000 0003","client_name":"New synthetic client"}')`);
   assert.equal((await call("select public.alkhoyool_manychat_inbox_context('2') v")).client.id,matchingClient);
 });
 await verify('duplicate client phone numbers stay unmatched instead of choosing a client',async()=>{
   await db.exec(`insert into records values('${duplicateClient}','20000000-0000-4000-8000-000000000001','{"phone_number":"00966500000003"}')`);
   assert.equal((await call("select public.alkhoyool_manychat_inbox_context('2') v")).client,null);
 });
 await verify('removing a duplicate restores the unique automatic match',async()=>{
   await db.exec(`delete from records where id='${duplicateClient}'`);
   assert.equal((await call("select public.alkhoyool_manychat_inbox_context('2') v")).client.id,matchingClient);
 });
 await verify('new and changed imported contact numbers update their automatic client match',async()=>{
   await db.exec("insert into alkhoyool_manychat_contacts values('1569714','3','Contact fixture','0500000002','966500000002','{}',now(),true)");
   assert.equal((await call("select public.alkhoyool_manychat_inbox_context('3') v")).client.id,client2);
   await db.exec("update alkhoyool_manychat_contacts set phone='966500000001',whatsapp_id='966500000001' where contact_id='3'");
   assert.equal((await call("select public.alkhoyool_manychat_inbox_context('3') v")).client.id,client);
 });
 await verify('conflicting phone variants and suffix-only matches cannot link clients',async()=>{
   await db.exec("update alkhoyool_manychat_contacts set phone='966500000001',whatsapp_id='966500000002' where contact_id='3'");
   assert.equal((await call("select public.alkhoyool_manychat_inbox_context('3') v")).client,null);
   await db.exec("update alkhoyool_manychat_contacts set phone='965500000001',whatsapp_id='965500000001' where contact_id='3'");
   assert.equal((await call("select public.alkhoyool_manychat_inbox_context('3') v")).client,null);
 });
 await verify('authorized service imports trigger matching without direct access to private caches',async()=>{
   await db.exec('grant insert,update on alkhoyool_manychat_contacts to service_role'); await role('service_role');
   await db.exec("insert into alkhoyool_manychat_contacts values('1569714','4','Service fixture','966500000001','966500000001','{}',now(),true)");
   await assert.rejects(db.exec('select * from alkhoyool_private.manychat_contact_phones'),/permission denied/);
   await assert.rejects(db.exec("update alkhoyool_manychat_client_links set client_id='10000000-0000-4000-8000-000000000002'"),/permission denied/);
   await assert.rejects(db.exec("select public.alkhoyool_manychat_inbox_context('4')"),/permission denied/);
   await role('authenticated'); assert.equal((await call("select public.alkhoyool_manychat_inbox_context('4') v")).client.id,client);
 });
 await role('postgres');
 await verify('automatic matching preserves archived messages and source conversation identities',async()=>{
   assert.equal(await call('select count(*)::integer v from alkhoyool_manychat_items'),5);
   assert.equal(await call("select whatsapp_id v from alkhoyool_manychat_contacts where contact_id='2'"),'966500000003');
   assert.equal(await call("select count(*)::integer v from alkhoyool_manychat_client_links where match_method<>'exact_normalized_phone'"),0);
 });
 await verify('list previews use actual latest message text and time, not newer system/contact activity',async()=>{
   await db.exec("update alkhoyool_manychat_items set text_content='Preview inquiry',occurred_at='2026-10-08T06:00:00Z',payload='{\"kind\":\"text\"}' where contact_id='1' and sort_id=13;update alkhoyool_manychat_items set occurred_at='2026-10-07T06:00:00Z' where not(contact_id='1' and sort_id=13);update alkhoyool_manychat_contacts set last_activity_at='2027-01-01T06:00:00Z' where contact_id='2';insert into alkhoyool_manychat_items(account_id,contact_id,sort_id,item_kind,direction,occurred_at,text_content) values('1569714','1',500,'system',NULL,'2027-01-01T06:00:00Z','System event');");
   await role('authenticated');const rows=await call("select public.alkhoyool_manychat_inbox_list(0,'','all','all') v");
   assert.equal(rows[0].contact_id,'1');assert.equal(rows[0].last_message.text,'Preview inquiry');assert.equal(rows[0].last_message.direction,'in');assert.equal(Date.parse(rows[0].last_message.at),Date.parse('2026-10-08T06:00:00Z'));
   assert.equal((await call("select public.alkhoyool_manychat_inbox_list(0,'Preview inquiry','all','all') v")).length,1);
 });
 await role('postgres');
 await verify('multipart previews deterministically use the last written part and outgoing direction',async()=>{
   await db.exec("insert into alkhoyool_manychat_items(account_id,contact_id,sort_id,item_kind,direction,part_index,source_key,occurred_at,text_content,payload) values('1569714','1',600,'message','out',0,repeat('b',64),'2026-10-08T06:01:00Z','First part','{\"kind\":\"text\"}'),('1569714','1',600,'message','out',1,repeat('c',64),'2026-10-08T06:01:00Z','Written last part','{\"kind\":\"text\"}');");
   await role('authenticated');const rows=await call("select public.alkhoyool_manychat_inbox_list(0,'','all','all') v");assert.equal(rows[0].last_message.text,'Written last part');assert.equal(rows[0].last_message.direction,'out');
 });
 await verify('a contact without messages has no invented last-message text or timestamp',async()=>{
   const rows=await call("select public.alkhoyool_manychat_inbox_list(0,'Service fixture','all','all') v");assert.equal(rows[0].last_message,null);assert.equal(rows[0].last_message_at,null);
 });
 await role('authenticated',other);
 await verify('other identities cannot list/read/change client or inbox data',async()=>{for(const sql of ["select public.alkhoyool_manychat_inbox_context('1')","select public.alkhoyool_manychat_inbox_list()","select public.alkhoyool_manychat_inbox_state('1','open',3)"])await assert.rejects(db.exec(sql),/not_authorized/);assert.equal(await call('select count(*)::integer v from alkhoyool_manychat_inbox'),0);});
 await role('anon');await verify('anonymous public and private RPC access denied',async()=>{await assert.rejects(db.exec("select public.alkhoyool_manychat_inbox_context('1')"),/permission denied/);await assert.rejects(db.exec("select alkhoyool_private.manychat_inbox_context('1')"),/permission denied/);});
 console.log(`${checks} inbox database checks passed; local synthetic data only.`);
} finally {await db.close();}
