// Exact, lock-owned release for the independent Alkhoyool incoming-alert feature.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,realpathSync,writeFileSync,unlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash,createECDH,randomBytes} from 'node:crypto';
const mode=process.argv[2];assert.ok(['--rehearse','--apply','--provision','--activate','--verify'].includes(mode));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const root=realpathSync(git('rev-parse','--show-toplevel'));
const binding=JSON.parse(readFileSync(join(root,'config/isolation.json'),'utf8'));
assert.equal(binding.application,'alkhoyool-os');assert.equal(binding.supabaseProjectRef,'bcarvwvdwybriatohjoz');
const owner=JSON.parse(readFileSync(join(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(),root.toLowerCase(),'Own release lock required');
assert.equal(git('status','--porcelain'),'','Commit before releasing');
const versions=['20261010170529','20261010173032'];
const files=readdirSync(join(root,'supabase/migrations')).filter(f=>f.endsWith('.sql'));
const pending=versions.map(version=>{const filename=files.find(f=>f.startsWith(version+'_'));assert.ok(filename);return {version,name:filename.slice(15,-4),sql:readFileSync(join(root,'supabase/migrations',filename),'utf8')};});
const env=readFileSync('D:/Claude/alkhoyool-os/.env.foundation','utf8');
const password=/^ALKHOYOOL_DB_PASSWORD=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g,'');assert.ok(password);
const pg=createRequire(import.meta.url)('C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/node_modules/pg');
const db=new pg.Client({host:'aws-0-ap-southeast-2.pooler.supabase.com',port:5432,database:'postgres',user:`postgres.${binding.supabaseProjectRef}`,password,ssl:{ca:readFileSync('C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/supabase-ca.crt','utf8'),rejectUnauthorized:true}});
await db.connect();const query=async(sql,args)=>(await db.query(sql,args)).rows;
const history=async()=>{
 const rows=await query('select version,name,statements from supabase_migrations.schema_migrations order by version');
 for(const row of rows)assert.ok(files.some(f=>f.startsWith(row.version+'_'))||row.version==='20261006095900','Unknown applied migration '+row.version);
 for(const file of files)assert.ok(rows.some(r=>file.startsWith(r.version+'_'))||versions.includes(file.slice(0,14))||file.startsWith('20261006060144_'),'Unexpected unapplied migration '+file);
 for(const m of pending){const prior=rows.find(r=>r.version===m.version);if(prior)assert.equal(prior.statements.join(''),m.sql,'Applied SQL differs: never replay');}
 return rows;
};
const verify=async()=>{
 const [row]=await query(`select
 has_function_privilege('anon','public.alk_maqsam_incoming_stage(text,timestamptz,text,text,text)','execute') anon_stage,
 has_function_privilege('authenticated','public.alk_maqsam_incoming_stage(text,timestamptz,text,text,text)','execute') browser_stage,
 has_function_privilege('service_role','public.alk_maqsam_incoming_stage(text,timestamptz,text,text,text)','execute') service_stage,
 has_function_privilege('authenticated','public.alk_maqsam_incoming_subscribe(text,text,text)','execute') own_device,
 (select bool_and(relrowsecurity) from pg_class where oid in ('public.alk_maqsam_incoming_settings'::regclass,'public.alk_maqsam_incoming_calls'::regclass,'alkhoyool_private.maqsam_incoming_deliveries'::regclass)) rls,
 (select count(*) from pg_publication_tables where pubname='supabase_realtime' and tablename='alk_maqsam_incoming_calls') realtime`);
 assert.equal(row.anon_stage,false);assert.equal(row.browser_stage,false);assert.equal(row.service_stage,true);assert.equal(row.own_device,true);assert.equal(row.rls,true);assert.equal(Number(row.realtime),1);
 console.log('permissions verified',JSON.stringify(row));
};
try{
 const applied=await history();
 if(mode==='--rehearse'||mode==='--apply'){
  assert.ok(pending.every(m=>!applied.some(r=>r.version===m.version)),'Already applied: verify instead');
  await db.query('begin');
  try{
   await db.query("set local statement_timeout='120s';set local lock_timeout='15s';set local idle_in_transaction_session_timeout='180s'");
   for(const m of pending)await db.query(m.sql);
   await verify();
   const [extension]=await query("select count(*)::int n from pg_extension where extname in ('pg_cron','pg_net')");assert.equal(extension.n,2);
   if(mode==='--apply'){
    for(const m of pending)await db.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3)',[m.version,m.name,[m.sql]]);
    await db.query('commit');pending.forEach(m=>console.log('applied',m.version,'sha256',createHash('sha256').update(m.sql).digest('hex')));
   }else{await db.query('rollback');console.log('live schema rehearsal passed and rolled back');}
  }catch(e){await db.query('rollback');throw e;}
 }else{
  assert.ok(pending.every(m=>applied.some(r=>r.version===m.version)),'Apply reviewed migrations first');await verify();
  if(mode==='--provision'){
   assert.equal((await query("select count(*)::int n from public.push_subscriptions"))[0].n,0,'Retain existing device VAPID key');
   assert.equal((await query("select count(*)::int n from vault.secrets where name in ('maqsam_incoming_webhook_secret','maqsam_incoming_scheduler_secret')"))[0].n,0,'Never rotate existing incoming secrets');
   const pair=createECDH('prime256v1');pair.generateKeys();const publicKey=pair.getPublicKey().toString('base64url'),privateKey=pair.getPrivateKey().toString('base64url');
   const webhook=randomBytes(32).toString('base64url'),scheduler=randomBytes(32).toString('base64url');
   const secretFile=join(root,'.env.maqsam-incoming.local');assert.ok(!existsSync(secretFile));
   execFileSync('git',['check-ignore','--quiet',secretFile]);
   writeFileSync(secretFile,`MAQSAM_INCOMING_ENABLED=true\nMAQSAM_INCOMING_WEBHOOK_SECRET=${webhook}\nMAQSAM_INCOMING_SCHEDULER_SECRET=${scheduler}\nVAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=mailto:r.abanumay@wassel.re\n`,{mode:0o600});
   try{
    // No secret is passed as a command argument or printed to logs.
    const result=execFileSync(process.execPath,[join(root,'node_modules/supabase/dist/supabase.js'),'secrets','set','--project-ref',binding.supabaseProjectRef,'--env-file',secretFile],{encoding:'utf8',windowsHide:true});assert.match(result,/Finished supabase secrets set|Secrets updated|updated successfully/i);
    await db.query('begin');try{
     await db.query('select vault.create_secret($1,$2,$3)',[webhook,'maqsam_incoming_webhook_secret','Independent incoming-call webhook authentication']);
     await db.query('select vault.create_secret($1,$2,$3)',[scheduler,'maqsam_incoming_scheduler_secret','Independent incoming-call scheduler authentication']);await db.query('commit');
    }catch(e){await db.query('rollback');throw e;}
    console.log('independent incoming authentication and VAPID pair provisioned privately');
   }finally{unlinkSync(secretFile);}
  }
  if(mode==='--activate'){
   const users=await query("select id,auth_uid from public.users where lower(email)='r.abanumay@wassel.re' and is_active");assert.equal(users.length,1);assert.ok(users[0].auth_uid);
   await db.query('update public.alk_maqsam_incoming_settings set recipient_id=$1,enabled=true where singleton',[users[0].id]);
   await db.query(readFileSync(join(root,'scripts/maqsam-incoming/activate-scheduler.sql'),'utf8'));
   console.log('owner selected and dedicated reconciliation job activated');
  }
  if(mode==='--verify'||mode==='--activate'){
   const rows=await query("select s.enabled,u.email from public.alk_maqsam_incoming_settings s left join public.users u on u.id=s.recipient_id where singleton");
   const jobs=await query("select jobname,schedule,active from cron.job where jobname='alkhoyool-maqsam-incoming-alerts'");console.log('routing',JSON.stringify(rows),'scheduler',JSON.stringify(jobs));
   if(mode==='--activate'){assert.equal(rows[0].enabled,true);assert.equal(rows[0].email,'r.abanumay@wassel.re');assert.equal(jobs.length,1);assert.equal(jobs[0].schedule,'10 seconds');assert.equal(jobs[0].active,true);}
  }
 }
}finally{await db.end();}
