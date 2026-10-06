// Reviewed Alkhoyool migration transport and transactional smoke checks.
// Explicit release lock required, including for dry runs. Never prints secrets.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const [mode, ...options] = process.argv.slice(2);
if (!['--dry-run','--apply','--verify','--contention'].includes(mode)) throw Error('Choose --dry-run, --apply, --verify or --contention');
const args=Object.fromEntries(Array.from({length:options.length/2},(_,i)=>[options[i*2],options[i*2+1]]));
const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
const config=JSON.parse(readFileSync(resolve(root,'config/isolation.json'),'utf8'));
assert.equal(config.application,'alkhoyool-os');
assert.equal(config.supabaseProjectRef,'bcarvwvdwybriatohjoz');
assert.equal(config.externalActionsEnabled,false);
assert.equal(config.workersEnabled,false);
const owner=JSON.parse(readFileSync(resolve(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
assert.equal(owner.branch,execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim(),'Another branch owns release');
assert.equal(resolve(owner.worktree).toLowerCase(),resolve(root).toLowerCase(),'Another worktree owns release');
if (!args['--env-file'] || !args['--pg-module'] || !args['--ca']) throw Error('Supply independent --env-file, --pg-module and --ca paths');
const env=Object.fromEntries(readFileSync(args['--env-file'],'utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>{const i=l.indexOf('=');return[l.slice(0,i),l.slice(i+1).replace(/^['"]|['"]$/g,'')]}));
if (!env.ALKHOYOOL_DB_PASSWORD) throw Error('Independent Alkhoyool database credential missing');
const pg=await import(pathToFileURL(args['--pg-module']).href);
const connect=async()=>{
 const db=new pg.default.Client({host:`db.${config.supabaseProjectRef}.supabase.co`,user:'postgres',password:env.ALKHOYOOL_DB_PASSWORD,database:'postgres',port:5432,ssl:{rejectUnauthorized:true,ca:readFileSync(args['--ca'],'utf8')},connectionTimeoutMillis:10000,statement_timeout:45000});
 await db.connect();return db;
};
const requested=args['--migration'];
if (requested && !/^\d{14}_alkhoyool_sales_function_search_path\.sql$/.test(requested)) throw Error('Only the reviewed Sales helper forward migration is permitted');
const file=requested??readdirSync(resolve(root,'supabase/migrations')).find(n=>n.endsWith('_alkhoyool_sales_operating_model.sql'));
if (!file) throw Error('Sales migration is missing');
const version=file.split('_')[0], name=file.slice(15,-4);
const original=readFileSync(resolve(root,'supabase/migrations',file),'utf8');
const migration=original.replace(/^BEGIN;\r?\n/m,'').replace(/^COMMIT;\s*$/m,'');
const smoke=readFileSync(resolve(root,'scripts/verify-sales-release.sql'),'utf8').replace(/^BEGIN;\r?\n/m,'').replace(/^ROLLBACK;\r?\n/m,'');
const db=await connect();let peer;
try {
 const history=(await db.query('SELECT version,name FROM supabase_migrations.schema_migrations ORDER BY version')).rows;
 for (const v of ['20261005203731','20261005210721']) assert.ok(history.some(r=>r.version===v),'Expected Marketing migration is absent; reconcile history');
 const exists=history.some(r=>r.version===version || r.name===name);
 if (['--dry-run','--apply'].includes(mode)) assert.equal(exists,false,'Sales is already applied; do not reapply');
 else assert.equal(exists,true,'Sales migration is not installed');
 await db.query('BEGIN');
 if (['--dry-run','--apply'].includes(mode)) await db.query(migration);
 if (mode==='--apply') {
  // Record the CLI-created version atomically with its exact reviewed contents.
  await db.query('INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES($1,$2,$3)',[version,name,[original]]);
  await db.query("NOTIFY pgrst, 'reload schema'");
  await db.query('COMMIT');
  console.log(`Applied only ${version}_${name}; migration and history committed atomically.`);
 } else {
  await db.query(smoke);
  // Preserve the newly released Inventory commercial contracts with Sales active.
  // Run its committed transactional fixture inside this same outer rollback.
  const inventory=readFileSync(resolve(root,'scripts/verify-inventory.sql'),'utf8')
   .replace(/^BEGIN;\r?\n/m,'').replace(/^ROLLBACK;\r?\n/m,'');
  await db.query("SELECT set_config('request.jwt.claim.sub','',true)");
  await db.query(inventory);
  if (mode==='--contention') {
   peer=await connect();await peer.query('BEGIN');
   const tryLock=await peer.query("SELECT pg_try_advisory_xact_lock(hashtextextended('alk-sales-transaction',0)) AS acquired");
   assert.equal(tryLock.rows[0].acquired,false,'Actual intake did not hold its serialization lock');
   const event='sales-contention:'+crypto.randomUUID();let finished=false;
   const pending=peer.query('SELECT public.alk_sales_intake($1,$2,$3) AS client',[event,'lead_form',JSON.stringify({phone:'0599999803',client_name:'Disposable contention check'})]).then(r=>{finished=true;return r;});
   await new Promise(r=>setTimeout(r,250));
   assert.equal(finished,false,'Independent intake passed a held Sales lock');
   await db.query('ROLLBACK');
   const first=await pending;
   const duplicate=await peer.query('SELECT public.alk_sales_intake($1,$2,$3) AS client',[event,'lead_form',JSON.stringify({phone:'0599999803'})]);
   assert.equal(first.rows[0].client,duplicate.rows[0].client);
   const count=await peer.query("SELECT count(*)::int n FROM public.alk_sales_allocations l JOIN public.records t ON t.id=l.task_id WHERE t.data->>'client_id'=$1",[first.rows[0].client]);
   assert.equal(count.rows[0].n,1,'Retry allocated a second slot');
   await peer.query('ROLLBACK');
   console.log('PASS independent PostgreSQL intake contention and duplicate allocation; both transactions rolled back.');
  } else {
   await db.query('ROLLBACK');
   console.log(`PASS ${mode}: actual PostgreSQL foundation/triggers, routing, completion and role boundaries; schema/fixtures rolled back.`);
  }
 }
} catch(e) {
 await db.query('ROLLBACK').catch(()=>{});if(peer) await peer.query('ROLLBACK').catch(()=>{});
 console.error(e.code??'CHECK_FAILED',e.message,e.where??'');process.exitCode=1;
} finally {await peer?.end();await db.end();}
