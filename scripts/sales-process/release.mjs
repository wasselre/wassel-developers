// Bound Alkhoyool release transport. Migration and exact CLI-created history
// version commit together; dry-run and smoke fixtures always roll back.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';

const mode = process.argv[2];
assert.ok(['--dry-run','--apply','--verify'].includes(mode));
const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim();
const root = realpathSync(git('rev-parse','--show-toplevel'));
const isolation = JSON.parse(readFileSync(resolve(root,'config/isolation.json'),'utf8'));
assert.equal(isolation.application,'alkhoyool-os');
assert.equal(isolation.supabaseProjectRef,'bcarvwvdwybriatohjoz');
assert.equal(isolation.vercelProjectId,'prj_3JCxT3zGMQ1nKh955sobce5A2HAx');
assert.equal(isolation.externalActionsEnabled,false);
assert.equal(isolation.workersEnabled,false);
const owner = JSON.parse(readFileSync(resolve(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(),root.toLowerCase());
assert.equal(owner.branch,git('branch','--show-current'));
assert.equal(git('status','--porcelain'),'','Commit reviewed changes before release');
const token = readFileSync(resolve(homedir(),'.codex/private/supabase-access-token.txt'),'utf8').replace(/^\uFEFF/,'').trim();
const files = readdirSync(resolve(root,'supabase/migrations'));
const file = files.filter(n => /^\d{14}_alkhoyool_sales_process_stages.sql$/.test(n));
assert.equal(file.length,1);
const version = file[0].slice(0,14), name = file[0].slice(15,-4);
const original = readFileSync(resolve(root,'supabase/migrations',file[0]),'utf8');
const body = original.replace(/^BEGIN;\r?\n/m,'').replace(/^COMMIT;\s*$/m,'');
const literal = value => "'"+value.replaceAll("'","''")+"'";
async function query(sql, readOnly = false) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${isolation.supabaseProjectRef}/database/query`, {
    method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
    headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
    body:JSON.stringify({query:sql,read_only:readOnly}),
  });
  const result = await response.json();
  if (!response.ok) throw Error(`Bound database request ${response.status}: ${String(result.message ?? 'failed').slice(0,900)}`);
  return result;
}
const history = await query('SELECT version,name FROM supabase_migrations.schema_migrations ORDER BY version',true);
for (const fileName of files) {
  if (fileName === file[0] || fileName.endsWith('_alkhoyool_maqsam_telephony.sql')) continue;
  assert.ok(history.some(h => h.version === fileName.slice(0,14) && h.name === fileName.slice(15,-4)),`Reconcile installed migration ${fileName}`);
}
const installed = history.find(h => h.version === version || h.name === name);
assert.equal(!!installed,mode === '--verify',installed ? 'Already installed; do not reapply' : 'Migration absent');
const schemaCheck = `DO $check$ BEGIN
 -- The catalog is edited live (Settings → Workspaces → Sales, Level Zero phase 3):
 -- the check is that the live catalog validates. config/sales-catalog.json is
 -- only the seed; before the validator exists the live catalog must equal it.
 IF to_regprocedure('alkhoyool_private.sales_catalog_validate(jsonb)') IS NOT NULL THEN
  IF cardinality(alkhoyool_private.sales_catalog_validate((SELECT catalog FROM alk_sales_policy WHERE id)))>0 THEN
   RAISE EXCEPTION 'Live sales catalog does not validate: %',array_to_string(alkhoyool_private.sales_catalog_validate((SELECT catalog FROM alk_sales_policy WHERE id)),'; ');
  END IF;
 ELSIF (SELECT catalog FROM alk_sales_policy WHERE id) IS DISTINCT FROM ${literal(readFileSync(resolve(root,'config/sales-catalog.json'),'utf8'))}::jsonb THEN RAISE EXCEPTION 'Sales catalog differs'; END IF;
 IF (SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.records'::regclass AND tgname='zz_alk_sales_effects') IS DISTINCT FROM 'O' THEN RAISE EXCEPTION 'Sales effects disabled'; END IF;
 IF (SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.records'::regclass AND tgname='records_supersede_followups') IS DISTINCT FROM 'D' THEN RAISE EXCEPTION 'Inherited supersede is active'; END IF;
 IF has_function_privilege('anon','alkhoyool_private.sales_stage_order(text)','EXECUTE') OR has_function_privilege('authenticated','alkhoyool_private.sales_stage_order(text)','EXECUTE') THEN RAISE EXCEPTION 'Private helper exposed'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.records'::regclass) THEN RAISE EXCEPTION 'Record RLS disabled'; END IF;
END $check$;`;
if (mode === '--verify') {
  await query(`BEGIN; SET LOCAL statement_timeout='45s'; ${schemaCheck}
${readFileSync(resolve(root,'scripts/sales-process/verify-live.sql'),'utf8')}
ROLLBACK; SELECT 'PASS: live catalog, milestones, authorization and transactional fixture checks' verification;`);
  console.log('PASS live installed sales process; fixture changes rolled back.');
} else {
  const preservation = `
CREATE TEMP TABLE before_sales_records ON COMMIT DROP AS SELECT id,model_id,data FROM records;
CREATE TEMP TABLE before_sales_models ON COMMIT DROP AS SELECT id,name,schema FROM models;
${body}
${schemaCheck}
DO $preserve$ BEGIN
 IF EXISTS(SELECT 1 FROM before_sales_records b JOIN models m ON m.id=b.model_id LEFT JOIN records r ON r.id=b.id WHERE m.name<>'clients' AND (r.id IS NULL OR r.data IS DISTINCT FROM b.data)) OR (SELECT count(*) FROM records)<>(SELECT count(*) FROM before_sales_records) THEN RAISE EXCEPTION 'Backfill changed non-client activity records'; END IF;
 IF EXISTS(SELECT 1 FROM before_sales_models b JOIN models m ON m.id=b.id WHERE b.name NOT IN ('clients','followups') AND b.schema IS DISTINCT FROM m.schema) THEN RAISE EXCEPTION 'Other model schema changed'; END IF;
END $preserve$;
`;
  const finish = mode === '--apply'
    ? `INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${literal(version)},${literal(name)},ARRAY[${literal(original)}]); NOTIFY pgrst, 'reload schema'; COMMIT;`
    : `${readFileSync(resolve(root,'scripts/sales-process/verify-live.sql'),'utf8')} ROLLBACK;`;
  await query(`BEGIN; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='10s'; LOCK TABLE public.records,public.models IN SHARE ROW EXCLUSIVE MODE; ${preservation} ${finish} SELECT '${mode === '--apply' ? 'Applied' : 'Dry-run passed'} ${version}' verification;`);
  console.log(`${mode === '--apply' ? 'Applied and atomically recorded' : 'PASS rolled-back migration and live fixture'} ${version}_${name}.`);
}
