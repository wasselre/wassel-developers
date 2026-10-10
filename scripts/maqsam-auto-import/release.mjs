// Single reviewed migration; never db push or activate unrelated capabilities.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';

const mode=process.argv[2];
assert.ok(['--dry-run','--apply','--verify','--save-token'].includes(mode));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const root=realpathSync(git('rev-parse','--show-toplevel'));
const binding=JSON.parse(readFileSync(join(root,'config/isolation.json'),'utf8'));
assert.equal(binding.application,'alkhoyool-os');assert.equal(binding.supabaseProjectRef,'bcarvwvdwybriatohjoz');
const owner=JSON.parse(readFileSync(join(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(),root.toLowerCase(),'Own release lock required');
assert.equal(git('status','--porcelain'),'','Commit before releasing');
const version='20261010145241',name='alkhoyool_maqsam_auto_import';
const sql=readFileSync(join(root,`supabase/migrations/${version}_${name}.sql`),'utf8');
const digest=createHash('sha256').update(sql).digest('hex');
// Independently issued Alkhoyool foundation credentials, used by the existing
// project's migration release process. Never copy another session's env file.
const env=readFileSync('D:/Claude/alkhoyool-os/.env.foundation','utf8');
const password=/^ALKHOYOOL_DB_PASSWORD=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g,'');
assert.ok(password,'Independent database credential unavailable');
const pg=createRequire(import.meta.url)('C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/node_modules/pg');
const client=new pg.Client({host:'aws-0-ap-southeast-2.pooler.supabase.com',port:5432,database:'postgres',user:`postgres.${binding.supabaseProjectRef}`,password,
 ssl:{ca:readFileSync('C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/supabase-ca.crt','utf8'),rejectUnauthorized:true}});
await client.connect();
const query=async(text,args)=>(await client.query(text,args)).rows;
try {
 const history=await query('select version,name,statements from supabase_migrations.schema_migrations order by version');
 const local=new Set(readdirSync(join(root,'supabase/migrations')).filter(f=>f.endsWith('.sql')).map(f=>f.slice(0,14)));
 for(const row of history)assert.ok(local.has(row.version)||row.version==='20261006095900','Unknown live migration '+row.version);
 for(const v of local)assert.ok(history.some(h=>h.version===v)||v===version||v==='20261006060144','Unexpected unapplied migration '+v);
 const prior=history.find(h=>h.version===version);
 if(prior)assert.equal(prior.statements.join(''),sql,'Applied migration differs; do not reapply');
 const verify=async()=>{
  const [state]=await query(`select
    (select enabled from alkhoyool_private.maqsam_auto_import where singleton) enabled,
    has_function_privilege('anon','public.alk_maqsam_auto_claim()','execute') anon_execute,
    has_function_privilege('authenticated','public.alk_maqsam_auto_stage(uuid,jsonb)','execute') browser_write,
    has_function_privilege('service_role','public.alk_maqsam_auto_stage(uuid,jsonb)','execute') service_write,
    (select not public from storage.buckets where id='call-recordings') private_audio,
    (select count(*) from pg_trigger where tgrelid in ('public.records'::regclass,'public.call_logs'::regclass) and tgname in ('records_link_call_to_followup','records_missed_call_task','zz_alk_capture_call')
      and pg_get_triggerdef(oid) like '%client_link_only%') scoped_triggers`);
  assert.equal(state.anon_execute,false);assert.equal(state.browser_write,false);assert.equal(state.service_write,true);
  assert.equal(state.private_audio,true);assert.equal(Number(state.scoped_triggers),3);
  console.log('verified',JSON.stringify(state));
 };
 if(mode==='--dry-run') {
  assert.equal(prior,undefined,'Already applied: use verify');
  await client.query('begin');
  try {
   await client.query("set local statement_timeout='120s';set local lock_timeout='15s';set local idle_in_transaction_session_timeout='180s'");
   await client.query(sql);await verify();
   const [before]=await query('select count(*)::int n from public.records');
   await client.query('update alkhoyool_private.maqsam_auto_import set enabled=true');
   await client.query('set local role service_role');
   const [lease]=await query('select public.alk_maqsam_auto_claim() claim');assert.ok(lease.claim?.lease);
   const [existing]=await query("select data from public.records where model_id=(select id from public.models where name='phone_calls') and data->>'provider'='maqsam' and data->>'direction'='inbound' order by id limit 1");
   assert.ok(existing,'Existing independent call required for rehearsal');
   await client.query('select public.alk_maqsam_auto_stage($1,$2::jsonb)',[lease.claim.lease,JSON.stringify([existing.data])]);
   const [after]=await query('select count(*)::int n from public.records');assert.equal(after.n,before.n,'Refresh must not create records/tasks');
   await client.query('set constraints all immediate');
   console.log('live transaction rehearsal passed; existing call refreshed without new records; rolling back');
  } finally {await client.query('rollback');}
 } else if(mode==='--apply') {
  assert.equal(prior,undefined,'Never replay an applied migration');
  await client.query('begin');
  try {
   await client.query("set local statement_timeout='120s';set local lock_timeout='15s'");
   await client.query(sql);await verify();
   await client.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3)',[version,name,[sql]]);
   await client.query('commit');console.log('applied',version,'sha256',digest);
  } catch(error){await client.query('rollback');throw error;}
 } else if(mode==='--save-token') {
  assert.ok(prior,'Apply and verify migration before provisioning');
  const secretEnv=readFileSync(join(root,'.env.maqsam-auto-import.local'),'utf8');
  const token=/^MAQSAM_AUTO_IMPORT_SYNC_SECRET=(.*)$/m.exec(secretEnv)?.[1]?.trim();assert.ok(token?.length>=32);
  const existing=await query('select decrypted_secret from vault.decrypted_secrets where name=$1',['maqsam_auto_import_sync_secret']);
  if(existing.length) {assert.equal(existing.length,1);assert.equal(existing[0].decrypted_secret,token,'Do not overwrite another scheduler token');}
  else await query('select vault.create_secret($1,$2,$3)',[token,'maqsam_auto_import_sync_secret','Alkhoyool Maqsam importer scheduler authentication']);
  console.log('scheduler token saved privately; no schedule activated');
 } else {assert.ok(prior,'Migration not applied');await verify();}
} finally {await client.end();}
