// Release of the marketing batch fixes: 20261019120000 (no function raises
// 40001/40P01; conflicts answer WS409) and 20261019121000 (batch planner
// checks, replay and undo). Rehearse both in one rolled-back transaction —
// including WS409, preview checks, create replay and undo as a real system
// owner — apply each as one version with its schema_migrations row, then
// verify. Requires the release lock owned by this worktree. Never
// `supabase db push`: live history deliberately differs.
// Usage: node scripts/marketing-batch-fixes/release.mjs --history | --dry-run | --apply | --verify
// Env: ALKHOYOOL_PG_MODULE (absolute path to a pg package), ALKHOYOOL_PG_CA (CA bundle).
// The database password is read from the foundation env file and never printed.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const mode = process.argv[2];
assert.ok(['--history', '--dry-run', '--apply', '--verify'].includes(mode), 'Use --history, --dry-run, --apply or --verify');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = realpathSync(git('rev-parse', '--show-toplevel'));
const binding = JSON.parse(readFileSync(join(root, 'config/isolation.json'), 'utf8'));
assert.equal(binding.supabaseProjectRef, 'bcarvwvdwybriatohjoz');
assert.equal(binding.application, 'alkhoyool-os');
if (mode !== '--history') {
  const owner = JSON.parse(readFileSync(join(root, '../../alkhoyool-sessions/.release.lock/owner.json'), 'utf8'));
  assert.equal(realpathSync(owner.worktree).toLowerCase(), root.toLowerCase(), 'Release lock is not owned by this worktree');
  assert.equal(git('status', '--porcelain'), '', 'Commit reviewed changes before a live release');
}

const FILES = ['20261019120000_alkhoyool_never_raise_40001.sql', '20261019121000_alkhoyool_batch_planner_checks.sql'];
const migrations = FILES.map((file) => {
  const sql = readFileSync(join(root, 'supabase/migrations', file), 'utf8');
  const lines = sql.split(/\r?\n/);
  const begin = lines.findIndex((l) => /^BEGIN;\s*$/.test(l));
  const commit = lines.findLastIndex((l) => /^COMMIT;\s*$/.test(l));
  assert.ok(begin >= 0 && commit > begin, `${file}: expected one top-level BEGIN/COMMIT`);
  return { file, sql, version: file.slice(0, 14), name: file.slice(15, -4), body: lines.filter((_, i) => i !== begin && i !== commit).join('\n'),
    digest: createHash('md5').update(sql).digest('hex') };
});

const env = readFileSync('D:/Claude/alkhoyool-os/.env.foundation', 'utf8');
const password = /^ALKHOYOOL_DB_PASSWORD=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
assert.ok(password, 'Database password missing');
const pgDir = process.env.ALKHOYOOL_PG_MODULE ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/node_modules/pg';
const caPath = process.env.ALKHOYOOL_PG_CA ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/supabase-ca.crt';
const pg = createRequire(import.meta.url)(pgDir);
const client = new pg.Client({
  host: 'aws-0-ap-southeast-2.pooler.supabase.com', port: 5432, database: 'postgres',
  user: `postgres.${binding.supabaseProjectRef}`, password,
  ssl: { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true },
  keepAlive: true, keepAliveInitialDelayMillis: 10000,
});
const notices = [];
client.on('notice', (n) => notices.push(n.message));
await client.connect();
const q = async (text, values) => (await client.query(text, values)).rows;
const guard = `SET LOCAL statement_timeout='120s'; SET LOCAL lock_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='180s';`;
const RETRYABLE = String.raw`errcode\s*=\s*'(40001|40P01|serialization_failure|deadlock_detected)'`;

// Source-level state both migrations leave behind.
async function checkState() {
  const [s] = await q(`SELECT
    (SELECT string_agg(p.oid::regprocedure::text, ', ') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('public','alkhoyool_private') AND p.prosrc ~* $1) AS retryable,
    (SELECT prosrc FROM pg_proc WHERE oid = 'public.alkhoyool_marketing(text,jsonb)'::regprocedure) AS marketing,
    (SELECT string_agg(prosrc, '') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'alkhoyool_private' AND p.proname = 'inventory_action') AS inventory,
    to_regprocedure('public.alk_marketing_batch_undo(uuid)') IS NOT NULL AS undo_exists,
    has_function_privilege('authenticated', 'public.alk_marketing_batch_undo(uuid)', 'EXECUTE') AS undo_auth,
    has_function_privilege('anon', 'public.alk_marketing_batch_undo(uuid)', 'EXECUTE') AS undo_anon,
    has_function_privilege('anon', 'public.alk_marketing_batch(text,jsonb)', 'EXECUTE') AS batch_anon,
    has_function_privilege('authenticated', 'alkhoyool_private.mk_batch_check(jsonb)', 'EXECUTE') AS check_auth,
    (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'alk_content_batches' AND column_name IN ('undone_at','undone_by_user_id')) AS undo_columns`, [RETRYABLE]);
  assert.equal(s.retryable, null, 'still raising a retryable SQLSTATE: ' + s.retryable);
  assert.match(s.marketing, /STALE_CONTENT' USING ERRCODE='WS409'/);
  assert.match(s.marketing, /TASK_CLOSED_OR_BLOCKED' USING ERRCODE='WS409'/);
  if (s.inventory) assert.match(s.inventory, /Draft changed; refresh and reopen it before editing' USING ERRCODE='WS409'/);
  assert.deepEqual([s.undo_exists, s.undo_auth, s.undo_anon, s.batch_anon, s.check_auth, s.undo_columns], [true, true, false, false, false, 2]);
  console.log('state ok: no retryable raises; WS409 in alkhoyool_marketing' + (s.inventory ? ' and inventory_action' : '') + '; undo granted to authenticated only');
}

// The new behaviour end to end as a real system owner. The caller rolls back.
async function rehearse() {
  const [who] = await q(`SELECT u.auth_uid FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id
    WHERE u.is_active AND u.auth_uid IS NOT NULL ORDER BY u.created_at LIMIT 1`);
  assert.ok(who?.auth_uid, 'no active system owner to rehearse as');
  await client.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
    [JSON.stringify({ sub: who.auth_uid, role: 'authenticated' }), who.auth_uid]);
  await client.query('SET LOCAL ROLE authenticated');
  const attempt = async (sql, values) => {
    await client.query('SAVEPOINT r');
    try { const rows = (await client.query(sql, values)).rows; await client.query('RELEASE SAVEPOINT r'); return { ok: rows[0] }; }
    catch (e) { await client.query('ROLLBACK TO SAVEPOINT r'); return { code: e.code, message: e.message }; }
  };
  const batch = (action, plan) => attempt('SELECT public.alk_marketing_batch($1, $2) AS r', [action, JSON.stringify(plan)]);
  const out = {};

  const [content] = await q(`SELECT id FROM public.mos_content WHERE archived_at IS NULL ORDER BY created_at LIMIT 1`);
  if (content) {
    const stale = await attempt(`SELECT public.alkhoyool_marketing('content_save', $1) AS r`, [JSON.stringify({ id: content.id, expected_updated_at: '2000-01-01T00:00:00Z', data: {} })]);
    out.stale = `${stale.code} ${stale.message}`;
    assert.equal(stale.code, 'WS409', 'stale save: ' + out.stale);
    assert.match(stale.message, /STALE_CONTENT/);
  } else out.stale = 'skipped: no content';

  // A Sunday far ahead, so nothing is late and no real day is crowded.
  const plan = { name: 'Release rehearsal', starts_on: '2027-01-03', ends_on: '2027-01-03', time: '10:00', content_type_key: 'post', purpose: 'organic',
    project_id: null, campaign_id: null, brief: 'Rehearsal', week: { 0: [{ placements: ['instagram_feed'] }, { placements: ['instagram_feed'] }] }, overrides: {} };
  const paid = await batch('preview', { ...plan, purpose: 'paid' });
  assert.match(paid.message ?? '', /CAMPAIGN_REQUIRED/, 'paid without campaign: ' + JSON.stringify(paid));
  const blank = await batch('preview', { ...plan, time: '' });
  assert.match(blank.message ?? '', /TIME_REQUIRED/, 'blank time: ' + JSON.stringify(blank));
  const named = await batch('preview', { ...plan, week: { 0: [{ placements: ['instagram_feed'] }, { placements: [] }] } });
  assert.match(named.message ?? '', /PLACEMENTS_REQUIRED · 2027-01-03 #2/, 'per-post error: ' + JSON.stringify(named));
  const preview = await batch('preview', plan);
  assert.ok(preview.ok, 'preview: ' + JSON.stringify(preview));
  assert.equal(preview.ok.r.total, 2);
  assert.ok(Object.keys(preview.ok.r.step_labels ?? {}).length > 0, 'preview has step names');
  out.preview = `${preview.ok.r.total} items, steps ${Object.keys(preview.ok.r.step_labels).join('/')}`;

  const id = randomUUID();
  const first = await batch('create', { ...plan, id });
  assert.ok(first.ok, 'create: ' + JSON.stringify(first));
  const again = await batch('create', { ...plan, id });
  assert.ok(again.ok?.r.replayed, 'replay: ' + JSON.stringify(again));
  assert.deepEqual([...again.ok.r.content_ids].sort(), [...first.ok.r.content_ids].sort());
  const undo = await attempt('SELECT public.alk_marketing_batch_undo($1) AS r', [id]);
  assert.ok(undo.ok, 'undo: ' + JSON.stringify(undo));
  assert.equal(undo.ok.r.removed, 2);
  const [left] = await q(`SELECT count(*) FILTER (WHERE archived_at IS NULL)::int AS live,
    (SELECT count(*)::int FROM public.workflow_role_tasks t WHERE t.subject_id = ANY($2::uuid[]) AND t.status = 'open') AS open_tasks,
    (SELECT undone_at IS NOT NULL FROM public.alk_content_batches WHERE id = $1) AS undone
    FROM public.mos_content WHERE batch_id = $1`, [id, first.ok.r.content_ids]);
  assert.deepEqual(left, { live: 0, open_tasks: 0, undone: true });
  out.batch = `created ${first.ok.r.content_ids.length}, replayed the same ids, undo removed ${undo.ok.r.removed}, no open tasks left`;
  await client.query('RESET ROLE');
  console.log('rehearsal', JSON.stringify(out));
}

try {
  const history = await q(`SELECT version, md5(array_to_string(statements,'')) AS digest FROM supabase_migrations.schema_migrations ORDER BY version`);
  const local = readdirSync(join(root, 'supabase/migrations')).filter((p) => p.endsWith('.sql')).map((p) => p.slice(0, 14));
  const liveOnly = history.map((r) => r.version).filter((v) => !local.includes(v));
  const pending = local.filter((v) => !history.some((r) => r.version === v));
  console.log('live-only:', liveOnly.join(' ') || 'none', '| pending locally:', pending.join(' ') || 'none');
  const applied = (m) => history.find((r) => r.version === m.version);

  if (mode === '--history') {
    // Read only.
  } else if (mode === '--dry-run') {
    for (const m of migrations) assert.equal(applied(m), undefined, `${m.version} already applied; never replay it`);
    await client.query('BEGIN');
    try {
      await client.query(guard);
      for (const m of migrations) {
        const t = Date.now();
        await client.query(m.body);
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        console.log(`dry-run ok ${m.version} ${m.name} (${Date.now() - t} ms)`);
      }
      console.log('notices:', notices.join(' | '));
      await checkState();
      await rehearse();
    } finally {
      await client.query('ROLLBACK');
    }
    console.log('rolled back');
  } else if (mode === '--apply') {
    for (const m of migrations) {
      if (applied(m)) { console.log(`skip ${m.version} (already applied)`); continue; }
      await client.query('BEGIN');
      try {
        await client.query(guard);
        await client.query(m.body);
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        await client.query(`INSERT INTO supabase_migrations.schema_migrations(version, name, statements) VALUES ($1, $2, ARRAY[$3])`, [m.version, m.name, m.sql]);
        await client.query('COMMIT');
        console.log(`applied ${m.version} ${m.name} md5 ${m.digest}`);
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`${m.version} failed and was rolled back: ${e.message}`);
      }
    }
    console.log('notices:', notices.join(' | '));
    await client.query(`NOTIFY pgrst, 'reload schema'`);
  } else {
    for (const m of migrations) {
      assert.ok(applied(m), `${m.version} not applied`);
      assert.equal(applied(m).digest, m.digest, `${m.version} statement digest differs`);
    }
    await checkState();
    await client.query('BEGIN');
    try { await client.query(guard); await rehearse(); } finally { await client.query('ROLLBACK'); }
    console.log('verified');
  }
} finally {
  await client.end();
}
