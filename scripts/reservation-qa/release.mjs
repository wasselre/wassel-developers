// Exact-version Alkhoyool migration transport, with mandatory owner lock,
// baseline drift checks and rollback-only workflow verification.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
const mode=process.argv[2];
assert.ok(['--dry-run','--apply','--verify'].includes(mode));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const root=realpathSync(git('rev-parse','--show-toplevel'));
const binding=JSON.parse(readFileSync(resolve(root,'config/isolation.json'),'utf8'));
assert.equal(binding.application,'alkhoyool-os');
assert.equal(binding.supabaseProjectRef,'bcarvwvdwybriatohjoz');
assert.equal(binding.vercelProjectId,'prj_3JCxT3zGMQ1nKh955sobce5A2HAx');
assert.equal(binding.workersEnabled,false);
assert.equal(binding.externalActionsEnabled,false);
const owner=JSON.parse(readFileSync(resolve(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(),root.toLowerCase());
assert.equal(owner.branch,git('branch','--show-current'));
assert.equal(git('status','--porcelain'),'','Commit reviewed changes before release');
const token=readFileSync(resolve(homedir(),'.codex/private/supabase-access-token.txt'),'utf8').replace(/^\uFEFF/,'').trim();
async function query(sql,readOnly=false) {
 const response=await fetch(`https://api.supabase.com/v1/projects/${binding.supabaseProjectRef}/database/query`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({query:sql,read_only:readOnly})});
 const result=await response.json();
 if(!response.ok)throw Error(`Bound database request ${response.status}: ${String(result.message??'failed').slice(0,900)}`);
 return result;
}
const literal=value=>"'"+value.replaceAll("'","''")+"'";
const filename='20261007111625_alkhoyool_reservation_documents.sql',version=filename.slice(0,14),name=filename.slice(15,-4);
const original=readFileSync(resolve(root,'supabase/migrations',filename),'utf8');
const body=original.replace(/^BEGIN;\r?\n/m,'').replace(/^COMMIT;\s*$/m,'');
const history=await query('SELECT version,name FROM supabase_migrations.schema_migrations ORDER BY version',true);
for(const f of readdirSync(resolve(root,'supabase/migrations'))) {
 if(f===filename||f.endsWith('_alkhoyool_maqsam_telephony.sql'))continue;
 assert.ok(history.some(h=>h.version===f.slice(0,14)&&h.name===f.slice(15,-4)),`Reconcile installed migration ${f}`);
}
const installed=history.find(h=>h.version===version||h.name===name);
assert.equal(!!installed,mode==='--verify',installed?'Already installed; do not reapply':'Migration absent');
if(mode!=='--verify') {
 const baseline=readFileSync(resolve(root,'supabase/migrations/20261006043230_alkhoyool_inventory_commercial.sql'),'utf8');
 const sales=readFileSync(resolve(root,'supabase/migrations/20261007101311_alkhoyool_sales_process_stages.sql'),'utf8');
 const live=await query("SELECT p.proname,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='alkhoyool_private' AND p.proname IN ('inventory_action','inventory_guard','inventory_project_totals','inventory_reconcile','sales_effects')",true);
 const normalize=s=>s.replaceAll('\r','').trim();
 for(const fn of ['inventory_action','inventory_guard','inventory_project_totals','inventory_reconcile','sales_effects']) {
  const source=fn==='sales_effects'?sales:baseline;
  const definition=source.match(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION alkhoyool_private\\.${fn}[\\s\\S]*?END (\\$f\\$|\\$\\$);`))[0];
  const sourceBody=definition.slice(definition.indexOf(' AS ')+4).replace(/^\$(?:f)?\$/,'').replace(/\$(?:f)?\$;$/,'');
  assert.equal(normalize(live.find(f=>f.proname===fn)?.prosrc??''),normalize(sourceBody),`Live ${fn} changed; reconcile before replacement`);
 }
}
const schemaCheck=`DO $schema$ BEGIN
 IF to_regprocedure('public.alkhoyool_generate_reservation(uuid,uuid,jsonb,jsonb)') IS NULL THEN RAISE EXCEPTION 'Generation RPC absent'; END IF;
 IF (SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.alkhoyool_inventory_documents'::regclass AND tgname='alkhoyool_inventory_document_guard') IS DISTINCT FROM 'O' THEN RAISE EXCEPTION 'Document guard inactive'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.alkhoyool_inventory_documents'::regclass) THEN RAISE EXCEPTION 'Document RLS disabled'; END IF;
 IF NOT EXISTS(SELECT 1 FROM models m CROSS JOIN LATERAL jsonb_array_elements(m.schema->'sections') s CROSS JOIN LATERAL jsonb_array_elements(s->'fields') f WHERE m.name='units' AND f->>'name'='unit_stage' AND f->>'read_only'='true') THEN RAISE EXCEPTION 'Read-only unit stage absent'; END IF;
END $schema$;`;
const fixture=readFileSync(resolve(root,'scripts/reservation-qa/verify-live.sql'),'utf8');
if(mode==='--verify') {
 const exact=await query(`SELECT statements=ARRAY[${literal(original)}] AS matches FROM supabase_migrations.schema_migrations WHERE version=${literal(version)}`,true);
 assert.equal(exact[0]?.matches,true,'Installed SQL differs from reviewed migration');
 await query(`BEGIN; SET LOCAL statement_timeout='45s'; ${schemaCheck} ${fixture} ROLLBACK; SELECT 'Verified reservation workflow; fixtures rolled back' AS verification;`);
 console.log('PASS installed reservation workflow, permission checks and frozen documents; fixtures rolled back.');
} else {
 const finish=mode==='--apply'?`INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${literal(version)},${literal(name)},ARRAY[${literal(original)}]); NOTIFY pgrst,'reload schema'; COMMIT;`:`${fixture} ROLLBACK;`;
 await query(`BEGIN; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='10s'; LOCK TABLE public.records,public.models IN SHARE ROW EXCLUSIVE MODE; ${body} ${schemaCheck} ${finish} SELECT '${mode==='--apply'?'Applied':'Dry-run passed'} ${version}' AS verification;`);
 console.log(`${mode==='--apply'?'Applied and atomically recorded':'PASS rolled-back migration and live fixture'} ${version}_${name}.`);
}
