// Disposable PostgreSQL fixture; never connects to a company database.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
process.on('uncaughtException',error=>{console.error(error.message);process.exit(1);});
const db=new PGlite();
const salesTest=readFileSync('scripts/test-sales-database.mjs','utf8');
await db.exec(salesTest.match(/await db\.exec\(`([\s\S]*?)`\);/)[1]);
await db.exec(`CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
const foundation=readFileSync('supabase/migrations/20261005154822_alkhoyool_foundation_02.sql','utf8');
await db.exec(foundation.slice(foundation.indexOf('CREATE TABLE IF NOT EXISTS public."call_logs"'),foundation.indexOf('CREATE TABLE IF NOT EXISTS public."call_pref_audit"')));
await db.exec('GRANT SELECT ON public.call_logs TO authenticated;');
await db.exec(readFileSync('supabase/migrations/20261005211355_alkhoyool_sales_operating_model.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20261006060144_alkhoyool_maqsam_telephony.sql','utf8'));
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const manager=id(1),rep=id(2),other=id(3),inactive=id(4);
const q=async(sql,args=[])=> (await db.query(sql,args)).rows;
const scalar=async(sql,args=[])=>Object.values((await q(sql,args))[0])[0];
let checks=0;
const test=async(name,fn)=>{await fn();checks++;console.log(`PASS ${name}`);};
await db.exec(`INSERT INTO profiles VALUES('${id(11)}',true),('${id(12)}',false);
INSERT INTO users VALUES('${manager}','${manager}',true,'${id(11)}'),('${rep}','${rep}',true,'${id(12)}'),('${other}','${other}',true,'${id(12)}'),('${inactive}','${inactive}',false,'${id(12)}');
INSERT INTO models(name) VALUES('clients'),('followups'),('appointments'),('visits'),('offer_prices'),('reservations'),('financing'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects'),('units');
INSERT INTO alk_sales_agents(user_id,role,daily_limit) VALUES('${rep}','agent',40),('${other}','agent',40);
SELECT set_config('test.auth_uid','${manager}',false);`);
await test('migration creates a private audio bucket and server-only archive tables',async()=>{
 assert.equal(await scalar("select public from storage.buckets where id='maqsam-recordings'"),false);
 for(const table of ['alk_maqsam_agents','alk_maqsam_assets','alk_maqsam_sync']) assert.equal(await scalar('select relrowsecurity from pg_class where relname=$1',[table]),true);
});
await test('manager mapping works and identity comes from authenticated context',async()=>{
 await db.exec('SET ROLE authenticated');
 await q('select alk_maqsam_agent_save($1,$2,true)',[rep,'agent@example.test']);
 await db.exec(`SELECT set_config('test.auth_uid','${rep}',false)`);
 const ctx=await scalar('select alk_maqsam_context()'); assert.equal(ctx.user_id,rep);assert.equal(ctx.email,'agent@example.test');assert.equal(ctx.is_manager,false);
 await assert.rejects(q('select alk_maqsam_agent_save($1,$2,true)',[other,'agent2@example.test']),/manager required/);
 await assert.rejects(q("update alk_maqsam_agents set email='forged@example.test'"),/permission denied/);
 await db.exec('RESET ROLE');
});
await test('inactive/nonmember users cannot request a telephony identity',async()=>{
 await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${inactive}',false)`);
 await assert.rejects(q('select alk_maqsam_context()'),/Active Sales access/);
 await db.exec('RESET ROLE');
});
await test('anonymous and staff cannot call privileged ingest, archive, or sync RPCs',async()=>{
 for(const role of ['anon','authenticated']) {
  await db.exec(`SET ROLE ${role}`);
  await assert.rejects(q("select alk_maqsam_ingest($1,'{}','{}')",[id(800)]),/permission denied/);
  await assert.rejects(q('select alk_maqsam_asset_claim($1,$2)',[id(800),'42']),/permission denied/);
  await assert.rejects(q('select alk_maqsam_sync_claim()'),/permission denied/);
  await db.exec('RESET ROLE');
 }
});
const call=id(800);const stamp=new Date().toISOString();
const log={id:call,provider:'maqsam',channel_id:id(900),direction:'inbound',status:'completed',contact_phone:'+966500000001',creation_time:stamp,raw_event:{maqsamId:'42'},summary:'Synthetic Arabic call summary'};
const mirror={call_id:call,provider:'maqsam',maqsam_call_id:'42',direction:'inbound',status:'completed',customer_phone:'+966500000001',call_time:stamp,agent_name:rep};
const ingest=(l=log,d=mirror)=>q('select alk_maqsam_ingest($1,$2,$3)',[call,JSON.stringify(l),JSON.stringify(d)]);
await test('atomic ingest creates call history, Sales evidence, one client and one task',async()=>{
 await ingest();await ingest();
 assert.equal(await scalar('select count(*)::int from call_logs where id=$1',[call]),1);
 assert.equal(await scalar('select count(*)::int from records where id=$1',[call]),1);
 const d=await scalar('select data from records where id=$1',[call]);assert.ok(d.client_link);
 assert.equal(await scalar("select count(*)::int from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'completed_by_call_id'=$1",[call]),1);
});
await test('provider refresh preserves notes and rejects identity changes and active regressions',async()=>{
 await q("update records set data=data||'{\"rep_note\":\"Preserve this\"}'::jsonb where id=$1",[call]);
 await ingest({...log,status:'active'},{...mirror,status:'active'});
 assert.equal(await scalar('select status from call_logs where id=$1',[call]),'completed');
 await ingest();assert.equal((await scalar('select data from records where id=$1',[call])).rep_note,'Preserve this');
 await assert.rejects(ingest({...log,contact_phone:'+966500000002'},{...mirror,customer_phone:'+966500000002'}),/identity mismatch/);
});
await test('a mirror failure rolls back the call header',async()=>{
 const bad=id(801);
 await assert.rejects(q('select alk_maqsam_ingest($1,$2,$3)',[bad,JSON.stringify({...log,id:bad}),JSON.stringify({...mirror,call_id:'wrong'})]),/Invalid Maqsam identity/);
 assert.equal(await scalar('select count(*)::int from call_logs where id=$1',[bad]),0);
 // Fail after the header insert by forcing the Sales evidence insert to fail.
 await db.exec(`CREATE FUNCTION public.test_mirror_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='${bad}' THEN RAISE EXCEPTION 'synthetic mirror failure';END IF;RETURN NEW;END $$;
 CREATE TRIGGER test_mirror_failure BEFORE INSERT ON records FOR EACH ROW EXECUTE FUNCTION test_mirror_failure();`);
 await assert.rejects(q('select alk_maqsam_ingest($1,$2,$3)',[bad,JSON.stringify({...log,id:bad}),JSON.stringify({...mirror,call_id:bad})]),/synthetic mirror failure/);
 assert.equal(await scalar('select count(*)::int from call_logs where id=$1',[bad]),0);
});
await test('recording leases serialize retries, back off 404, and freeze completed archives',async()=>{
 const token=await scalar('select alk_maqsam_asset_claim($1,$2)',[call,'42']);assert.ok(token);
 assert.equal(await scalar('select alk_maqsam_asset_claim($1,$2)',[call,'42']),null);
 await q("select alk_maqsam_asset_finish($1,$2,'pending',null,null,null,'provider_not_ready')",[call,token]);
 assert.equal(await scalar('select alk_maqsam_asset_claim($1,$2)',[call,'42']),null);
 await q("update alk_maqsam_assets set next_retry_at=now()-interval '1 second' where call_id=$1",[call]);
 const next=await scalar('select alk_maqsam_asset_claim($1,$2)',[call,'42']);
 await assert.rejects(q("select alk_maqsam_asset_finish($1,$2,'ready',$3,12,$4,null)",[call,token,`${call}.mp3`,'a'.repeat(64)]),/lease changed/);
 await assert.rejects(q("select alk_maqsam_asset_finish($1,$2,'ready',null,null,null,null)",[call,next]),/check constraint/);
 await q("select alk_maqsam_asset_finish($1,$2,'ready',$3,12,$4,null)",[call,next,`${call}.mp3`,'a'.repeat(64)]);
 assert.equal(await scalar('select alk_maqsam_asset_claim($1,$2)',[call,'42']),null);
});
await test('authorized client phone and asset reads are scoped by Sales ownership',async()=>{
 await db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${rep}',false)`);
 assert.equal(await scalar('select alk_maqsam_client_phone($1)',['0500000001']),'966500000001');
 assert.equal(await scalar('select count(*)::int from alk_maqsam_assets'),1);
 await db.exec(`SELECT set_config('test.auth_uid','${other}',false)`);
 await assert.rejects(q('select alk_maqsam_client_phone($1)',['0500000001']),/unavailable/);
 assert.equal(await scalar('select count(*)::int from alk_maqsam_assets'),0);
 await db.exec('RESET ROLE');
});
await test('global sync lease resumes partial pages and only advances a completed window',async()=>{
 const cursor=await scalar('select alk_maqsam_sync_claim()');assert.ok(cursor.lease);
 assert.equal(await scalar('select alk_maqsam_sync_claim()'),null);
 await q('select alk_maqsam_sync_finish($1,4,false,null)',[cursor.lease]);
 const resumed=await scalar('select alk_maqsam_sync_claim()');assert.equal(resumed.page,4);assert.equal(resumed.window_end,cursor.window_end);
 await q('select alk_maqsam_sync_finish($1,5,true,null)',[resumed.lease]);
 const saved=(await q('select * from alk_maqsam_sync'))[0];assert.equal(saved.page,1);assert.equal(saved.window_end,null);assert.ok(saved.last_success_at);
});
await db.close();console.log(`Maqsam SQL verification passed (${checks} checks).`);
