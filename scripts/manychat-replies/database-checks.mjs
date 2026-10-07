import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();let checks=0;
const verify=async(name,run)=>{await run();checks++;console.log('PASS '+name);};
const admin='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const req='10000000-0000-4000-8000-000000000001',req2='10000000-0000-4000-8000-000000000002';
const token='20000000-0000-4000-8000-000000000001',token2='20000000-0000-4000-8000-000000000002';
const role=async(name,uid=admin)=>db.exec(`RESET ROLE;SET ROLE ${name};SELECT set_config('test.uid','${uid}',false);`);
const scalar=async(sql)=>(await db.query(sql)).rows[0].v;
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;CREATE SCHEMA alkhoyool_private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='${admin}'::uuid $$;
GRANT USAGE ON SCHEMA auth,public,alkhoyool_private TO authenticated,service_role;
CREATE TABLE public.alkhoyool_manychat_contacts(account_id text,contact_id text,whatsapp_id text,profile jsonb,PRIMARY KEY(account_id,contact_id));
INSERT INTO public.alkhoyool_manychat_contacts VALUES('1569714','123','966500000001',jsonb_build_object('ts_wa_customer_service_window_until',extract(epoch FROM now()+interval '1 day'))),('1569714','456','966500000002','{}');
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;`);
const migrationsDirectory=new URL('../../supabase/migrations/',import.meta.url);
const replyMigrations=readdirSync(migrationsDirectory).filter(name=>/^\d{14}_alkhoyool_manychat_replies\.sql$/.test(name));
assert.equal(replyMigrations.length,1,'Exactly one reviewed reply migration is required');
await db.exec(readFileSync(new URL(replyMigrations[0],migrationsDirectory),'utf8'));
try{
  await role('authenticated');
  await verify('migration starts disabled and cached contact cannot enable a send',async()=>{
    assert.equal((await scalar("SELECT public.alkhoyool_manychat_reply_context('123') v")).enabled,false);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_enqueue('${req}','123','test')`),/capability_disabled/);
  });
  await role('authenticated',other);
  await verify('another authenticated user cannot enqueue, read context or see outbox',async()=>{
    await assert.rejects(db.exec("SELECT public.alkhoyool_manychat_reply_context('123')"),/not_authorized/);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_enqueue('${req}','123','test')`),/not_authorized/);
    assert.equal(await scalar('SELECT count(*)::int v FROM public.alkhoyool_manychat_reply_outbox'),0);
  });
  await role('anon','');
  await verify('anonymous public and private execution is denied',async()=>{
    await assert.rejects(db.exec("SELECT public.alkhoyool_manychat_reply_context('123')"),/permission denied/);
    await assert.rejects(db.exec("SELECT alkhoyool_private.manychat_reply_context('123')"),/permission denied/);
  });
  await role('service_role');await db.exec("UPDATE public.alkhoyool_manychat_reply_settings SET requests_enabled=true,worker_enabled=true,worker_heartbeat_at=now()");
  await role('authenticated');
  await verify('one caller-derived actor and exact text are immutable across enqueue recovery',async()=>{
    const first=await scalar(`SELECT public.alkhoyool_manychat_reply_enqueue('${req}','123','exact test') v`);
    const repeat=await scalar(`SELECT public.alkhoyool_manychat_reply_enqueue('${req}','123','exact test') v`);
    assert.deepEqual(first,repeat);assert.equal(await scalar('SELECT count(*)::int v FROM public.alkhoyool_manychat_reply_outbox'),1);
    assert.equal(await scalar('SELECT actor_id::text v FROM public.alkhoyool_manychat_reply_outbox'),admin);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_enqueue('${req}','123','changed')`),/request_conflict/);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_enqueue('${req2}','123','second')`),/duplicate key/);
  });
  await verify('closed window and direct browser writes are denied',async()=>{
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_enqueue('${req2}','456','test')`),/window_closed/);
    await assert.rejects(db.exec("UPDATE public.alkhoyool_manychat_reply_outbox SET state='confirmed'"),/permission denied/);
    await assert.rejects(db.exec("UPDATE public.alkhoyool_manychat_reply_settings SET requests_enabled=true"),/permission denied/);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_browser_lease('${token}','acquire')`),/permission denied/);
  });
  await role('service_role');
  await verify('exclusive source lease is not stolen or automatically expired',async()=>{
    assert.equal(await scalar(`SELECT public.alkhoyool_manychat_browser_lease('${token}','acquire') v`),true);
    assert.equal(await scalar(`SELECT public.alkhoyool_manychat_browser_lease('${token2}','acquire') v`),false);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_claim('${token2}')`),/lease_lost/);
    assert.equal((await scalar(`SELECT public.alkhoyool_manychat_reply_claim('${token}') v`)).state,'preparing');
    assert.equal(await scalar(`SELECT public.alkhoyool_manychat_reply_claim('${token}') v`),null);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_browser_lease('${token}','release')`),/unfinished_attempt/);
  });
  await verify('durable attempt is committed once and cannot confirm a baseline event',async()=>{
    await db.exec(`SELECT public.alkhoyool_manychat_reply_begin('${token}','${req}',extract(epoch FROM now()+interval '1 hour'),'["old"]')`);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_begin('${token}','${req}',extract(epoch FROM now()+interval '1 hour'),'[]')`),/attempt_unavailable/);
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_finish('${token}','${req}','confirmed',null,'old','wamid.old')`),/invalid_transition/);
    await db.exec(`SELECT public.alkhoyool_manychat_reply_finish('${token}','${req}','uncertain','acknowledgement_unknown',null,null)`);
    assert.equal(await scalar(`SELECT public.alkhoyool_manychat_reply_claim('${token}') v`),null);
    assert.equal(await scalar(`SELECT public.alkhoyool_manychat_browser_lease('${token}','release') v`),true);
  });
  await role('authenticated');
  await verify('uncertain attempt blocks a new send but preserves same-request status recovery',async()=>{
    assert.equal((await scalar(`SELECT public.alkhoyool_manychat_reply_enqueue('${req}','123','exact test') v`)).state,'uncertain');
    await assert.rejects(db.exec(`SELECT public.alkhoyool_manychat_reply_enqueue('${req2}','123','test')`),/duplicate key/);
  });
  await role('service_role');
  await verify('read-only reconciliation records a new identity without another attempt',async()=>{
    await db.exec(`SELECT public.alkhoyool_manychat_browser_lease('${token2}','acquire')`);
    await db.exec(`SELECT public.alkhoyool_manychat_reply_reconcile('${token2}','${req}','new','wamid.new')`);
    const {rows}=await db.query('SELECT state,attempts,source_event_id FROM public.alkhoyool_manychat_reply_outbox');
    assert.deepEqual(rows[0],{state:'confirmed',attempts:1,source_event_id:'new'});
    await db.exec(`SELECT public.alkhoyool_manychat_browser_lease('${token2}','release')`);
  });
  await verify('server writer cannot bypass state transitions through table mutations',async()=>{
    await assert.rejects(db.exec("UPDATE public.alkhoyool_manychat_reply_outbox SET attempts=0"),/permission denied/);
    await assert.rejects(db.exec('TRUNCATE public.alkhoyool_manychat_reply_outbox'),/permission denied/);
    await assert.rejects(db.exec('DELETE FROM public.alkhoyool_manychat_browser_lease'),/permission denied/);
  });
  await role('authenticated');await db.exec(`SELECT public.alkhoyool_manychat_reply_enqueue('${req2}','123','expire me')`);
  await db.exec('RESET ROLE');await db.exec(`UPDATE public.alkhoyool_manychat_reply_outbox SET expires_at=now()-interval '1 second' WHERE request_id='${req2}'`);
  await role('service_role');
  await verify('expired queued replies are blocked before a browser send',async()=>{
    await db.exec(`SELECT public.alkhoyool_manychat_browser_lease('${token}','acquire')`);
    assert.equal(await scalar(`SELECT public.alkhoyool_manychat_reply_claim('${token}') v`),null);
    assert.equal(await scalar(`SELECT state v FROM public.alkhoyool_manychat_reply_outbox WHERE request_id='${req2}'`),'blocked');
  });
  console.log(`${checks} reply database checks passed; synthetic local data only.`);
}finally{await db.close();}
