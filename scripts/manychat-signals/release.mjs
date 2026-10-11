// ManyChat signals release (docs/manychat-signals.md): migration
// 20261011093000 applied once, in one transaction with its schema_migrations
// row, then the one-time backfills, then verification. Never `supabase db push`.
// Requires the Alkhoyool release lock owned by this worktree and a clean,
// committed worktree.
// Usage: node scripts/manychat-signals/release.mjs --dry-run | --apply | --backfill | --verify
//   --dry-run   rehearse the migration in a rolled-back transaction (seconds;
//               add --with-backfill to rehearse the backfills too — that holds
//               the records trigger lock for the whole run, so only off-hours)
//   --apply     apply the migration (one transaction)
//   --backfill  past ManyChat events → interest; ManyChat users; contacts → clients
//               (catch-up: 90 days, clients only — no tasks: owner decision
//               2026-10-11, only clients who arrive after capture starts get tasks)
//   --verify    schema, permissions, seed and state checks
// Env: database password read from the foundation env file (never printed).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const mode = process.argv[2];
assert.ok(['--dry-run', '--apply', '--backfill', '--verify'].includes(mode), 'Use --dry-run, --apply, --backfill or --verify');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = realpathSync(git('rev-parse', '--show-toplevel'));
const binding = JSON.parse(readFileSync(join(root, 'config/isolation.json'), 'utf8'));
assert.equal(binding.supabaseProjectRef, 'bcarvwvdwybriatohjoz');
assert.equal(binding.application, 'alkhoyool-os');
if (mode !== '--verify') {
  const owner = JSON.parse(readFileSync(join(root, '../../alkhoyool-sessions/.release.lock/owner.json'), 'utf8'));
  assert.equal(realpathSync(owner.worktree).toLowerCase(), root.toLowerCase(), 'Release lock is not owned by this worktree');
  assert.equal(git('status', '--porcelain'), '', 'Commit reviewed changes before a live release');
}

// --file=<migration> applies a follow-up migration of this release (dry-run/apply only).
const FILE = process.argv.find((a) => a.startsWith('--file='))?.slice(7) ?? '20261011093000_alkhoyool_manychat_signals.sql';
const SIGNALS = FILE === '20261011093000_alkhoyool_manychat_signals.sql';
const OUTAGE_FROM = null; // no first calls for the catch-up (owner, 2026-10-11)
const withBackfill = process.argv.includes('--with-backfill');
const sql = readFileSync(join(root, 'supabase/migrations', FILE), 'utf8');
const lines = sql.split(/\r?\n/);
const begin = lines.findIndex((l) => /^BEGIN;\s*$/.test(l));
const commit = lines.findLastIndex((l) => /^COMMIT;\s*$/.test(l));
assert.ok(begin >= 0 && commit > begin, 'expected one top-level BEGIN/COMMIT');
const body = lines.filter((_, i) => i !== begin && i !== commit).join('\n');
const version = FILE.slice(0, 14), name = FILE.slice(15, -4);

const env = readFileSync('D:/Claude/alkhoyool-os/.env.foundation', 'utf8');
const password = /^ALKHOYOOL_DB_PASSWORD=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
assert.ok(password, 'Database password missing');
const pgDir = process.env.ALKHOYOOL_PG_MODULE ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/node_modules/pg';
const caPath = process.env.ALKHOYOOL_PG_CA ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/supabase-ca.crt';
const pg = createRequire(import.meta.url)(pgDir);
const client = new pg.Client({
  host: 'aws-0-ap-southeast-2.pooler.supabase.com', port: 5432, database: 'postgres', user: `postgres.${binding.supabaseProjectRef}`, password,
  ssl: { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true }, keepAlive: true,
});
await client.connect();
const q = async (text, values) => (await client.query(text, values)).rows;
const guard = `SET LOCAL statement_timeout='600s'; SET LOCAL lock_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='900s';`;
const backfill = async () => {
  const signals = (await q(`SELECT public.alk_manychat_backfill_signals(NULL) r`))[0].r;
  const agents = (await q(`SELECT public.alk_manychat_backfill_agents() r`))[0].r;
  const clients = [];
  for (let i = 0; i < 50; i += 1) {
    const r = (await q(`SELECT public.alk_manychat_backfill_clients(90, $1::timestamptz, 200) r`, [OUTAGE_FROM]))[0].r;
    clients.push(r);
    if (r.created === 0) break;
  }
  return { signals, agents, clients };
};
const state = async () => (await q(`SELECT
  (SELECT count(*) FROM public.alk_manychat_signals) AS signals,
  (SELECT count(*) FROM public.alk_manychat_signal_events) AS signal_events,
  (SELECT count(*) FROM public.alk_client_project_interest) AS interest_rows,
  (SELECT count(*) FROM public.alk_sales_requests) AS sales_requests,
  (SELECT count(*) FROM public.alkhoyool_manychat_agents) AS agents,
  (SELECT count(*) FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'clients' AND r.data->>'manychat_catch_up' = 'true') AS catch_up_clients,
  (SELECT count(*) FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'followups' AND r.data->>'arrived_during_outage' = 'true') AS outage_first_calls,
  (SELECT clock_signal FROM public.alk_service_rules WHERE what = 'message_reply' AND enabled) AS rule1_signal,
  (SELECT settings->'capture' FROM public.alk_workspaces WHERE kind = 'sales') AS capture,
  (SELECT requests_enabled OR worker_enabled FROM public.alkhoyool_manychat_reply_settings) AS app_replies_on`))[0];

try {
  const history = await q(`SELECT version, md5(array_to_string(statements,'')) AS digest FROM supabase_migrations.schema_migrations`);
  const applied = history.find((r) => r.version === version);
  const pending = readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql') && f < FILE)
    .filter((f) => !history.some((r) => r.version === f.slice(0, 14)) && !f.startsWith('20261006060144'));
  assert.deepEqual(pending, [], 'Earlier migrations are not applied; reconcile first');

  if (mode === '--dry-run') {
    assert.equal(applied, undefined, `${version} already applied; never replay it`);
    const t = Date.now();
    await client.query('BEGIN');
    try {
      await client.query(guard);
      await client.query(body);
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      console.log(`dry-run migration ok (${Date.now() - t} ms)`);
      if (withBackfill) {
        const t2 = Date.now();
        console.log('dry-run backfill', JSON.stringify(await backfill()), `(${Date.now() - t2} ms)`);
      }
      if (SIGNALS) console.log('dry-run state', JSON.stringify(await state()));
    } finally {
      await client.query('ROLLBACK');
    }
    console.log('rolled back');
  } else if (mode === '--apply') {
    assert.equal(applied, undefined, `${version} already applied; never replay it`);
    const t = Date.now();
    await client.query('BEGIN');
    try {
      await client.query(guard);
      await client.query(body);
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      await client.query(`INSERT INTO supabase_migrations.schema_migrations(version, name, statements) VALUES ($1, $2, ARRAY[$3])`, [version, name, sql]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`${version} failed and was rolled back: ${e.message}`);
    }
    await client.query(`NOTIFY pgrst, 'reload schema'`);
    console.log(`applied ${version} (${Date.now() - t} ms) md5 ${createHash('md5').update(sql).digest('hex')}`);
  } else if (mode === '--backfill' || (!SIGNALS && mode === '--verify')) {
    assert.ok(SIGNALS, 'Backfill and verify belong to the signals migration');
    assert.ok(applied, `${version} not applied`);
    const t = Date.now();
    await client.query('BEGIN');
    try {
      await client.query(guard);
      const r = await backfill();
      await client.query('COMMIT');
      console.log('backfill', JSON.stringify(r), `(${Date.now() - t} ms)`);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`backfill failed and was rolled back: ${e.message}`);
    }
  } else {
    assert.ok(applied, `${version} not applied`);
    assert.equal(applied.digest, createHash('md5').update(sql).digest('hex'), 'statement digest differs');
    const s = await state();
    console.log('verified', JSON.stringify(s));
    assert.ok(Number(s.signals) >= 140, 'seeded mapping missing');
    assert.equal(s.rule1_signal?.kind, 'mapped', 'rule 1 signal');
    assert.equal(s.app_replies_on, false, 'replying from the app must stay off');
    const perms = (await q(`SELECT
      has_function_privilege('anon','public.alk_manychat_settings(uuid)','EXECUTE') a1,
      has_function_privilege('authenticated','public.alk_manychat_backfill_clients(integer,timestamp with time zone,integer)','EXECUTE') a2,
      has_function_privilege('authenticated','public.alk_manychat_agents_import(jsonb)','EXECUTE') a3,
      has_function_privilege('authenticated','alkhoyool_private.mc_sales_request(uuid,alkhoyool_manychat_items,uuid,text,uuid,text,text)','EXECUTE') a4,
      has_table_privilege('authenticated','public.alk_sales_requests','INSERT') a5,
      (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND c.relname IN ('alk_manychat_signals','alk_manychat_signal_events','alk_client_project_interest','alk_sales_requests','alkhoyool_manychat_agents','alk_client_duplicates')
        AND NOT c.relrowsecurity) a6`))[0];
    assert.deepEqual(perms, { a1: false, a2: false, a3: false, a4: false, a5: false, a6: '0' }, 'permissions');
  }
} finally {
  await client.end();
}
