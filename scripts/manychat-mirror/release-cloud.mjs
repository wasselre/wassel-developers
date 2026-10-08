import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const mode = process.argv[2];
assert.ok(['--dry-run', '--apply', '--verify', '--enable'].includes(mode));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = realpathSync(git('rev-parse', '--show-toplevel'));
const binding = JSON.parse(readFileSync(join(root, 'config/isolation.json'), 'utf8'));
assert.equal(binding.supabaseProjectRef, 'bcarvwvdwybriatohjoz');
assert.equal(binding.application, 'alkhoyool-os');
assert.equal(binding.externalActionsEnabled, false); assert.equal(binding.workersEnabled, false);
const owner = JSON.parse(readFileSync(join(root, '../../alkhoyool-sessions/.release.lock/owner.json'), 'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(), root.toLowerCase());
assert.equal(owner.branch, git('branch', '--show-current'));
assert.equal(git('status', '--porcelain'), '', 'Commit reviewed changes before live release');
const token = readFileSync(join(homedir(), '.codex/private/supabase-access-token.txt'), 'utf8').replace(/^\uFEFF/, '').trim();
const file = '20261008101611_alkhoyool_manychat_cloud_collector.sql';
const version = file.slice(0, 14), name = file.slice(15, -4), sql = readFileSync(join(root, 'supabase/migrations', file), 'utf8');
const literal = value => "'" + value.replaceAll("'", "''") + "'";
async function query(query, readOnly = false) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${binding.supabaseProjectRef}/database/query`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, read_only: readOnly }),
  });
  if (!response.ok) throw new Error(`Independent migration request failed: HTTP ${response.status}.`);
  return response.json();
}
const history = await query("SELECT version,name,md5(array_to_string(statements,'')) digest FROM supabase_migrations.schema_migrations ORDER BY version", true);
const localVersions = new Set(readdirSync(join(root, 'supabase/migrations')).filter(path => path.endsWith('.sql')).map(path => path.slice(0, 14)));
// Already applied under its owner's release lock, but its unrelated AI branch
// remains unshipped. Reviewed committed SQL matches the live statement (apart
// from line endings). Pin that exact historical statement; never replay it.
const reconciledHistory = {
  '20261006095900': { name: 'client_call_history_phone_permission', digest: 'ef478a070e7ada9296426b1d77c7bda7' },
};
for (const applied of history) {
  if (localVersions.has(applied.version)) continue;
  const reviewed = reconciledHistory[applied.version];
  assert.ok(reviewed && reviewed.name === applied.name && reviewed.digest === applied.digest,
    'Live migration missing from reviewed source: ' + applied.version);
}
const existing = history.find(row => row.version === version);
if (mode === '--apply' || mode === '--dry-run') assert.equal(existing, undefined, 'Migration already applied; never replay it');
else {
  assert.equal(existing?.name, name);
  const [saved] = await query(`SELECT md5(array_to_string(statements,'')) digest FROM supabase_migrations.schema_migrations WHERE version=${literal(version)}`, true);
  assert.equal(saved.digest, createHash('md5').update(sql).digest('hex'));
}
const checks = `DO $checks$ BEGIN
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.alkhoyool_manychat_collector'::regclass) THEN RAISE EXCEPTION 'RLS disabled'; END IF;
 IF has_table_privilege('anon','public.alkhoyool_manychat_collector','SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('authenticated','public.alkhoyool_manychat_collector','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Collector exposed'; END IF;
 IF has_table_privilege('service_role','public.alkhoyool_manychat_collector','INSERT,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'Destructive collector permissions'; END IF;
 IF (SELECT count(*) FROM public.alkhoyool_manychat_collector)<>1 THEN RAISE EXCEPTION 'Collector singleton missing'; END IF;
END $checks$;`;
if (mode === '--apply' || mode === '--dry-run') {
  const finish = mode === '--apply' ? `INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${literal(version)},${literal(name)},ARRAY[${literal(sql)}]); NOTIFY pgrst,'reload schema'; COMMIT;` : 'ROLLBACK;';
  await query(`BEGIN; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='10s'; ${sql} ${checks}
    DO $disabled$ BEGIN IF (SELECT enabled FROM public.alkhoyool_manychat_collector) THEN RAISE EXCEPTION 'Collector starts enabled'; END IF; END $disabled$; ${finish}`);
} else if (mode === '--enable') {
  await query(`BEGIN; ${checks} UPDATE public.alkhoyool_manychat_collector SET enabled=true,error_code=NULL,updated_at=now() WHERE account_id='1569714'; COMMIT;`);
} else await query(checks);
console.log(JSON.stringify({ mode, version, application: binding.application, targetProject: binding.supabaseProjectRef, verified: true }));
