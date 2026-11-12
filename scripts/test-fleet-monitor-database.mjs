// Local PGlite checks for the fleet monitor migration: Vault-hash authentication, service-role-only
// execution, the real company health and line-state reads, and a minimal database without pg_cron,
// WhatsApp or AI billing. Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-fleet-monitor-database.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { bootAssistantDatabase } from './lib/assistant-database.mjs';

const MONITOR_FILE = '20261112600000_fleet_monitor.sql';
const monitorSql = readFileSync(`supabase/migrations/${MONITOR_FILE}`, 'utf8');
const healthSql = readFileSync('supabase/migrations/20261103200000_company_health.sql', 'utf8');
const tokenHash = createHash('sha256').update('tok').digest('hex');

// PGlite has no pgcrypto extension. Its built-in SHA-256 supplies the same digest(text, text)
// contract for this local test; the company chain uses the real extensions.digest function.
const supportSql = `
  CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE OR REPLACE FUNCTION extensions.digest(p_text text, p_type text) RETURNS bytea
  LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT CASE WHEN p_type = 'sha256' THEN pg_catalog.sha256(pg_catalog.convert_to(p_text, 'UTF8')) ELSE NULL END
  $$;
`;
const vaultSql = `
  CREATE SCHEMA IF NOT EXISTS vault;
  CREATE TABLE IF NOT EXISTS vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
`;

async function asRole(db, role, run) {
  await db.exec(`SET ROLE ${role}`);
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
}

async function monitor(db, token = 'tok') {
  return asRole(db, 'service_role', async () =>
    (await db.query('SELECT public.fleet_monitor($1) AS value', [token])).rows[0]?.value);
}

async function sqlState(promise) {
  try { await promise; return null; }
  catch (error) { return error.code ?? String(error.message).split(':')[0]; }
}

const db = await bootAssistantDatabase();
const minimal = new PGlite();
try {
  await db.exec(supportSql);
  await db.exec(healthSql);
  await db.exec(vaultSql);
  await db.exec(monitorSql);
  for (const file of ['20261112600100_backups_pitr.sql', '20261112600200_backups_restore_ops.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }

  assert.equal(await sqlState(monitor(db)), '28000', 'an empty Vault refuses every token');
  console.log('ok missing Vault secret answers SQLSTATE 28000');

  await db.query('INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES ($1, $2)', ['fleet_monitor_token_sha256', tokenHash]);
  assert.equal(await sqlState(monitor(db, 'wrong')), '28000', 'a wrong hash is refused');
  console.log('ok wrong token answers SQLSTATE 28000');

  await db.exec(`
    CREATE SCHEMA fleet;
    CREATE TABLE fleet.releases(
      id text PRIMARY KEY, sha text, result text, started_at timestamptz NOT NULL,
      finished_at timestamptz, files text[], schema_digest text
    );
    INSERT INTO fleet.releases(id, sha, result, started_at) VALUES ('synthetic-release', 'synthetic-release-sha', 'applied', now());
    CREATE SCHEMA cron;
    CREATE TABLE cron.job(jobid bigint PRIMARY KEY, jobname text, schedule text, active boolean);
    CREATE TABLE cron.job_run_details(
      runid bigint PRIMARY KEY, jobid bigint, start_time timestamptz,
      end_time timestamptz, status text, return_message text
    );
    INSERT INTO cron.job VALUES (1, 'app-monitor-synthetic', '* * * * *', true);
    INSERT INTO cron.job_run_details VALUES (1, 1, now(), now(), 'succeeded', 'ok');
    INSERT INTO public.app_whatsapp_connections(session_name, purpose) VALUES ('app_fleet_monitor_synthetic', 'sales');
    INSERT INTO public.app_whatsapp_line_state(session_name, status, status_at, down_since)
      VALUES ('app_fleet_monitor_synthetic', 'STOPPED', '2026-11-10T01:02:03+00:00', '2026-11-10T01:02:03+00:00');
  `);

  const summary = await monitor(db);
  assert.deepEqual(Object.keys(summary).sort(), [
    'ai', 'backup', 'blocked', 'disk', 'jobs', 'ok', 'pendingMigrations', 'restores', 'roles', 'version', 'wallet', 'whatsapp',
  ]);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, 'synthetic-release-sha');
  assert.equal(summary.pendingMigrations, null);
  assert.equal(typeof summary.blocked, 'number');
  assert.deepEqual(summary.jobs.map((job) => ({ name: job.name, lastOk: job.lastOk })), [{ name: 'app-monitor-synthetic', lastOk: true }]);
  assert.ok(summary.whatsapp.byState.STOPPED >= 1);
  assert.ok(summary.whatsapp.downSince.some((at) => at.startsWith('2026-11-10T01:02:03')));
  assert.deepEqual(summary.restores, { open: 0, oldestRequestedAt: null });
  assert.equal(summary.ai, null);
  assert.equal(summary.wallet, null);
  assert.equal(summary.roles, null);
  assert.equal(summary.backup, null);
  assert.ok(summary.disk.bytes > 0);
  assert.equal(summary.disk.usedPct, null);
  console.log('ok right token returns only the monitor shape from real health and line-state migrations');

  for (const role of ['anon', 'authenticated']) {
    assert.equal(await sqlState(asRole(db, role, () => db.query('SELECT public.fleet_monitor($1)', ['tok']))), '42501');
  }
  console.log('ok anon and authenticated cannot execute public.fleet_monitor');

  await minimal.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA app_private; GRANT USAGE ON SCHEMA public, app_private TO service_role;
    ${supportSql}`);
  await minimal.exec(monitorSql);
  assert.equal(await sqlState(monitor(minimal)), '28000', 'a missing Vault schema is also unauthorized');
  await minimal.exec(vaultSql);
  await minimal.query('INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES ($1, $2)', ['fleet_monitor_token_sha256', tokenHash]);
  const bare = await monitor(minimal);
  assert.equal(bare.ok, true);
  assert.equal(bare.version, null);
  assert.equal(bare.blocked, null);
  assert.deepEqual(bare.jobs, []);
  assert.deepEqual(bare.whatsapp, { byState: {}, downSince: [] });
  assert.equal(bare.ai, null);
  assert.equal(bare.wallet, null);
  console.log('ok monitor compiles and answers without pg_cron, WhatsApp, AI or health tables');

  await minimal.exec(`
    CREATE TABLE public.ai_usage(created_at timestamptz NOT NULL, billed_sar numeric);
    CREATE TABLE public.app_ai_months(month date PRIMARY KEY);
    CREATE TABLE public.app_ai_features(state text, paused_reason text);
    CREATE FUNCTION app_private.ai_ceiling(m public.app_ai_months) RETURNS numeric
      LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT 300::numeric $$;
    INSERT INTO public.app_ai_months VALUES (date_trunc('month', now())::date);
    INSERT INTO public.ai_usage VALUES (now(), 12.5), (date_trunc('month', now()) - interval '1 day', 99);
    INSERT INTO public.app_ai_features VALUES ('paused', 'rejected_key'), ('paused', 'manual'), ('on', NULL);
  `);
  const withAi = await monitor(minimal);
  assert.deepEqual(withAi.ai, { spentToday: 12.5, spentMonth: 12.5, monthCeiling: 300, trippedBreakers: 1 });
  await minimal.exec(`
    CREATE FUNCTION app_private.wallet_monitor_summary() RETURNS jsonb
      LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT jsonb_build_object('balance', 40, 'daysLeft', 8) $$;
  `);
  assert.deepEqual((await monitor(minimal)).wallet, { balance: 40, daysLeft: 8 });
  console.log('ok optional AI totals, automatic breakers and later wallet summary are read');

  console.log('Fleet monitor database checks passed.');
} finally {
  await db.close();
  await minimal.close();
}
