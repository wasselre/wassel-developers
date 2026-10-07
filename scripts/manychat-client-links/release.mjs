// Uses the repository's bound Management API migration transport. The reviewed
// SQL and its CLI-created migration version commit in one transaction.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';

const mode = process.argv[2];
assert.ok(['--dry-run', '--apply', '--verify'].includes(mode));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = realpathSync(git('rev-parse', '--show-toplevel'));
const binding = JSON.parse(readFileSync(resolve(root, 'config/isolation.json'), 'utf8'));
assert.equal(binding.application, 'alkhoyool-os');
assert.equal(binding.supabaseProjectRef, 'bcarvwvdwybriatohjoz');
assert.equal(binding.vercelProjectId, 'prj_3JCxT3zGMQ1nKh955sobce5A2HAx');
assert.equal(binding.externalActionsEnabled, false);
assert.equal(binding.workersEnabled, false);
const owner = JSON.parse(readFileSync(resolve(root, '../../alkhoyool-sessions/.release.lock/owner.json'), 'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(), root.toLowerCase());
assert.equal(owner.branch, git('branch', '--show-current'));
assert.equal(git('status', '--porcelain'), '', 'Commit reviewed changes before release');
const token = readFileSync(resolve(homedir(), '.codex/private/supabase-access-token.txt'), 'utf8').replace(/^\uFEFF/, '').trim();
const file = '20261007154008_alkhoyool_manychat_client_links.sql';
const version = file.slice(0, 14), name = file.slice(15, -4);
const sql = readFileSync(resolve(root, 'supabase/migrations', file), 'utf8');
const literal = value => "'" + value.replaceAll("'", "''") + "'";
async function query(query, readOnly = false) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${binding.supabaseProjectRef}/database/query`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, read_only: readOnly }),
  });
  const result = await response.json();
  if (!response.ok) throw Error(`Bound database request ${response.status}: ${String(result.message ?? 'failed').slice(0, 600)}`);
  return result;
}
const history = await query('SELECT version,name FROM supabase_migrations.schema_migrations ORDER BY version', true);
for (const migration of readdirSync(resolve(root, 'supabase/migrations')).filter(n => n.endsWith('.sql'))) {
  if (migration === file || migration.endsWith('_alkhoyool_maqsam_telephony.sql')) continue;
  assert.ok(history.some(h => h.version === migration.slice(0, 14) && h.name === migration.slice(15, -4)), `Reconcile installed migration ${migration}`);
}
const installed = history.find(h => h.version === version || h.name === name);
assert.equal(!!installed, mode === '--verify', installed ? 'Already installed; do not reapply' : 'Migration absent');
const checks = `DO $check$ BEGIN
 IF (SELECT count(*) FROM public.alkhoyool_manychat_client_links) <> 11097 THEN RAISE EXCEPTION 'Reconcile changed matching inventory'; END IF;
 IF EXISTS (SELECT 1 FROM public.alkhoyool_manychat_client_links l JOIN public.records r ON r.id=l.client_id JOIN public.models m ON m.id=r.model_id WHERE m.name<>'clients') THEN RAISE EXCEPTION 'Non-client target'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.alkhoyool_manychat_client_links'::regclass) THEN RAISE EXCEPTION 'RLS disabled'; END IF;
 IF has_table_privilege('anon','public.alkhoyool_manychat_client_links','SELECT') OR has_table_privilege('authenticated','public.alkhoyool_manychat_client_links','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Browser permissions expanded'; END IF;
 IF has_table_privilege('service_role','public.alkhoyool_manychat_client_links','DELETE,TRUNCATE') THEN RAISE EXCEPTION 'Destructive service permissions'; END IF;
 IF has_function_privilege('anon','alkhoyool_private.manychat_client_phone(text)','EXECUTE') OR has_function_privilege('authenticated','alkhoyool_private.manychat_client_phone(text)','EXECUTE') THEN RAISE EXCEPTION 'Private helper exposed'; END IF;
END $check$;`;
if (mode !== '--verify') {
  const finish = mode === '--apply'
    ? `INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${literal(version)},${literal(name)},ARRAY[${literal(sql)}]); NOTIFY pgrst, 'reload schema'; COMMIT;`
    : 'ROLLBACK;';
  await query(`BEGIN; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='10s';
    CREATE TEMP TABLE before_clients ON COMMIT DROP AS SELECT r.id,r.data FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='clients';
    CREATE TEMP TABLE before_contacts ON COMMIT DROP AS SELECT * FROM public.alkhoyool_manychat_contacts;
    CREATE TEMP TABLE before_history ON COMMIT DROP AS SELECT count(*) n FROM public.alkhoyool_manychat_items;
    ${sql} ${checks}
    DO $preserve$ BEGIN
      IF EXISTS ((SELECT id,data FROM before_clients EXCEPT SELECT r.id,r.data FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='clients') UNION ALL (SELECT r.id,r.data FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='clients' EXCEPT SELECT id,data FROM before_clients)) THEN RAISE EXCEPTION 'Client data changed'; END IF;
      IF EXISTS ((SELECT * FROM before_contacts EXCEPT SELECT * FROM public.alkhoyool_manychat_contacts) UNION ALL (SELECT * FROM public.alkhoyool_manychat_contacts EXCEPT SELECT * FROM before_contacts)) THEN RAISE EXCEPTION 'Source contacts changed'; END IF;
      IF (SELECT count(*) FROM public.alkhoyool_manychat_items)<>(SELECT n FROM before_history) THEN RAISE EXCEPTION 'History inventory changed'; END IF;
    END $preserve$; ${finish} SELECT ${literal(`${mode} ${version}`)} verification;`);
  console.log(`${mode} passed: 11097 unique links; existing client/contact data and history inventory preserved.`);
} else {
  await query(checks);
  await query(`BEGIN; DO $roles$ DECLARE candidate uuid; administrator uuid; visible integer; BEGIN
    FOR candidate IN SELECT auth_uid FROM public.users WHERE is_active AND auth_uid IS NOT NULL LOOP
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',candidate,'role','authenticated')::text,true);
      IF alkhoyool_private.is_foundation_administrator() THEN administrator:=candidate; EXIT; END IF;
    END LOOP;
    IF administrator IS NULL THEN RAISE EXCEPTION 'No existing foundation administrator'; END IF;
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO visible FROM public.alkhoyool_manychat_client_links;
    IF visible<>11097 THEN RAISE EXCEPTION 'Administrator cannot read complete link set'; END IF;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-0000-0000-000000000000','role','authenticated')::text,true);
    SELECT count(*) INTO visible FROM public.alkhoyool_manychat_client_links;
    IF visible<>0 THEN RAISE EXCEPTION 'Unapproved identity can read links'; END IF;
    EXECUTE 'RESET ROLE';
  END $roles$; ROLLBACK; SELECT 'administrator and unapproved identity reads verified' verification;`);
  const inventory = await query(`SELECT jsonb_build_object(
    'linked_contacts',(SELECT count(*) FROM public.alkhoyool_manychat_client_links),
    'linked_clients',(SELECT count(DISTINCT client_id) FROM public.alkhoyool_manychat_client_links),
    'unmatched_contacts',(SELECT count(*) FROM public.alkhoyool_manychat_contacts c WHERE NOT EXISTS(SELECT 1 FROM public.alkhoyool_manychat_client_links l WHERE l.account_id=c.account_id AND l.contact_id=c.contact_id)),
    'contacts',(SELECT count(*) FROM public.alkhoyool_manychat_contacts),
    'history_items',(SELECT count(*) FROM public.alkhoyool_manychat_items)) inventory`, true);
  console.log(JSON.stringify(inventory));
  if (process.argv[3]) writeFileSync(resolve(process.argv[3]), JSON.stringify({ project: binding.supabaseProjectRef, version, sha: git('rev-parse', 'HEAD'), verifiedAt: new Date().toISOString(), inventory }, null, 2));
}
