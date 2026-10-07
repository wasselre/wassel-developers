// Exact forward-migration transport. Only --inspect is read-only and lock-free.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {homedir} from 'node:os';
import {execFileSync} from 'node:child_process';
const mode=process.argv[2];
assert.ok(['--inspect','--dry-run','--apply','--verify'].includes(mode));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const root=realpathSync(git('rev-parse','--show-toplevel'));
const binding=JSON.parse(readFileSync(resolve(root,'config/isolation.json'),'utf8'));
assert.equal(binding.application,'alkhoyool-os');
assert.equal(binding.supabaseProjectRef,'bcarvwvdwybriatohjoz');
assert.equal(binding.vercelProjectId,'prj_3JCxT3zGMQ1nKh955sobce5A2HAx');
assert.equal(binding.externalActionsEnabled,false);assert.equal(binding.workersEnabled,false);
assert.equal(git('status','--porcelain'),'','Commit reviewed changes before release');
if(mode!=='--inspect'){
 const owner=JSON.parse(readFileSync(resolve(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
 assert.equal(realpathSync(owner.worktree).toLowerCase(),root.toLowerCase());
 assert.equal(owner.branch,git('branch','--show-current'));
}
const token=readFileSync(resolve(homedir(),'.codex/private/supabase-access-token.txt'),'utf8').replace(/^\uFEFF/,'').trim();
async function query(sql,readOnly=false){
 const response=await fetch(`https://api.supabase.com/v1/projects/${binding.supabaseProjectRef}/database/query`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({query:sql,read_only:readOnly})});
 const result=await response.json();
 if(!response.ok)throw Error(`Bound database query ${response.status}: ${String(result.message??'failed').slice(0,800)}`);
 return result;
}
const filename='20261007155103_alkhoyool_reservation_entry_controls.sql';
const version=filename.slice(0,14),name=filename.slice(15,-4);
const migration=readFileSync(resolve(root,'supabase/migrations',filename),'utf8');
const baseline=readFileSync(resolve(root,'supabase/migrations/20261007111625_alkhoyool_reservation_documents.sql'),'utf8');
const functionBody=sql=>{
 const definition=sql.match(/CREATE (?:OR REPLACE )?FUNCTION alkhoyool_private\.reservation_document[\s\S]*?END \$f\$;/)?.[0];
 assert.ok(definition,'Reservation function definition missing');
 return definition.split(' AS $f$')[1].replace(/\$f\$;$/,'').replaceAll('\r','').trim();
};
const history=await query("SELECT version,name,md5(array_to_string(statements,E'\\n')) AS statement_digest FROM supabase_migrations.schema_migrations ORDER BY version",true);
const localFiles=readdirSync(resolve(root,'supabase/migrations')).filter(f=>/^\d{14}_.+\.sql$/.test(f));
for(const h of history){
 // Client-samples owns this already-applied permission migration, documented on
 // the session board but not integrated into main. Preserve its reviewed SQL.
 if(h.version==='20261006095900'){
  assert.equal(h.name,'client_call_history_phone_permission');
  assert.equal(h.statement_digest,'ef478a070e7ada9296426b1d77c7bda7','Previously reviewed client-phone permission SQL changed');
 }else assert.ok(localFiles.includes(`${h.version}_${h.name}.sql`),`Live migration missing locally: ${h.version}_${h.name}`);
}
const pending=localFiles.filter(f=>!history.some(h=>h.version===f.slice(0,14)&&h.name===f.slice(15,-4)));
assert.ok(history.some(h=>h.version==='20261007111625'&&h.name==='alkhoyool_reservation_documents'),'Original reservation migration missing');
const installed=history.find(h=>h.version===version||h.name===name);
if(installed)assert.equal(installed.version,version,'Migration name installed with a different version');
const live=(await query("SELECT prosrc,prosecdef,proconfig FROM pg_proc WHERE oid='alkhoyool_private.reservation_document(uuid,uuid,jsonb,jsonb)'::regprocedure",true))[0];
assert.equal(live.prosrc.replaceAll('\r','').trim(),functionBody(installed?migration:baseline),'Live reservation function drifted; reconcile before replacing');
assert.equal(live.prosecdef,true);assert.ok(live.proconfig.includes('search_path=pg_catalog, public, alkhoyool_private'));
if(mode==='--inspect'){
 console.log(JSON.stringify({project:binding.supabaseProjectRef,installedCount:history.length,pending,forwardInstalled:!!installed,baselineMatches:true}));process.exit(0);
}
assert.equal(!!installed,mode==='--verify',installed?'Already installed; do not reapply':'Forward migration absent');
// The Maqsam configuration migration is deliberately tracked but unapplied.
assert.ok(pending.every(f=>f===filename||f.endsWith('_alkhoyool_maqsam_telephony.sql')),`Reconcile pending migrations: ${pending.join(', ')}`);
const literal=v=>"'"+v.replaceAll("'","''")+"'";
const checks=`DO $check$ BEGIN
 IF has_function_privilege('anon','public.alkhoyool_generate_reservation(uuid,uuid,jsonb,jsonb)','EXECUTE')
 OR has_function_privilege('anon','alkhoyool_private.reservation_document(uuid,uuid,jsonb,jsonb)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.alkhoyool_generate_reservation(uuid,uuid,jsonb,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Reservation access boundary changed'; END IF;
 IF (SELECT prosecdef FROM pg_proc WHERE oid='public.alkhoyool_generate_reservation(uuid,uuid,jsonb,jsonb)'::regprocedure) THEN RAISE EXCEPTION 'Public wrapper must use caller privileges'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.alkhoyool_inventory_documents'::regclass) THEN RAISE EXCEPTION 'Document RLS disabled'; END IF;
 IF (SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.alkhoyool_inventory_documents'::regclass AND tgname='alkhoyool_inventory_document_guard') IS DISTINCT FROM 'O' THEN RAISE EXCEPTION 'Frozen document guard disabled'; END IF;
END $check$;`;
const fixture=readFileSync(resolve(root,'scripts/reservation-qa/verify-live.sql'),'utf8');
if(mode==='--verify'){
 const exact=(await query(`SELECT statements=ARRAY[${literal(migration)}] AS matches FROM supabase_migrations.schema_migrations WHERE version=${literal(version)}`,true))[0];
 assert.equal(exact.matches,true,'Installed migration differs from reviewed SQL');
 await query(`BEGIN; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='10s'; ${checks} ${fixture} ROLLBACK; SELECT 'Verified; fixtures rolled back' AS result;`);
 console.log(`PASS verified ${version}, exact function source, access boundary and real workflow; all fixtures rolled back.`);
}else{
 const finish=mode==='--apply'?`INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${literal(version)},${literal(name)},ARRAY[${literal(migration)}]); NOTIFY pgrst,'reload schema'; COMMIT;`:`${fixture} ROLLBACK;`;
 await query(`BEGIN; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='10s'; ${migration} ${checks} ${finish} SELECT '${mode==='--apply'?'Applied':'Dry-run passed'} ${version}' AS result;`);
 console.log(`${mode==='--apply'?'Applied and atomically recorded':'PASS rolled-back migration and real workflow'} ${version}_${name}.`);
}
