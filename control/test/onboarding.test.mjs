// Offline PGlite checks for onboarding, issuer and setup progress in the control project.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const TABLES = ['fleet_onboarding_runs', 'fleet_onboarding_steps', 'fleet_issuer', 'fleet_setup_progress'];
const IDS = {
  onboard: '00000000-0000-4000-8000-000000000201',
  viewer: '00000000-0000-4000-8000-000000000202',
  outsider: '00000000-0000-4000-8000-000000000203',
};
const RUN_START = 'SELECT public.control_onboarding_run_start($1, $2, $3) AS id';
const db = new PGlite();
let runId;

async function queryAs(role, userId, sql, params = []) {
  await db.exec('RESET ROLE');
  await db.query(`SELECT set_config('test.auth_uid', $1, false)`, [userId ?? '']);
  await db.query(`SELECT set_config('request.jwt.claim.role', $1, false)`, [role]);
  await db.exec(`SET ROLE ${role}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
    await db.query(`SELECT set_config('test.auth_uid', '', false)`);
    await db.query(`SELECT set_config('request.jwt.claim.role', '', false)`);
  }
}

async function refusal(promise) {
  try {
    await promise;
    return null;
  } catch (error) {
    return error.code ?? String(error.message).split(':')[0];
  }
}

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.query('INSERT INTO auth.users(id) VALUES ($1), ($2), ($3)', [IDS.onboard, IDS.viewer, IDS.outsider]);
  await db.query('INSERT INTO fleet_operators(user_id, email) VALUES ($1, $2), ($3, $4), ($5, $6)', [
    IDS.onboard, 'onboard@example.test', IDS.viewer, 'viewer@example.test', IDS.outsider, 'outsider@example.test',
  ]);
  await db.query(`INSERT INTO fleet_operator_permissions(user_id, key) VALUES
    ($1, 'fleet.onboard'), ($1, 'fleet.view'), ($1, 'fleet.issuer.manage'), ($2, 'fleet.view')`, [IDS.onboard, IDS.viewer]);
  await db.query(`INSERT INTO fleet_companies(slug, ref, origin, created_at) VALUES
    ('synthetic-old', 'fakeoldcompany000001', 'https://old.example.test', now() - interval '4 days'),
    ('synthetic-new', 'fakenewcompany000001', 'https://new.example.test', now() - interval '1 day'),
    ('synthetic-optional', 'fakeoptional00000001', 'https://optional.example.test', now() - interval '4 days')`);
  runId = (await queryAs('service_role', null, RUN_START, ['synthetic-before-company', 'developers', 'github-run-1']))[0].id;
}, 30_000);

afterAll(async () => {
  await db.close();
});

describe('control onboarding', () => {
  it('starts runs before a company exists and requires fleet.onboard unless service_role calls', async () => {
    for (const userId of [IDS.viewer, IDS.outsider]) {
      expect(await refusal(queryAs('authenticated', userId, RUN_START, ['synthetic-refused', 'developers', null]))).toBe('42501');
    }
    expect(await refusal(queryAs('anon', null, RUN_START, ['synthetic-refused', 'developers', null]))).toBe('42501');
    const rows = await queryAs('authenticated', IDS.onboard, RUN_START, ['synthetic-operator', 'marketers', 'github-run-2']);
    expect(rows[0].id).toMatch(/^[0-9a-f-]{36}$/);
    const saved = await db.query('SELECT slug, edition, requested_by, status, github_run_id FROM fleet_onboarding_runs WHERE id = $1', [rows[0].id]);
    expect(saved.rows[0]).toMatchObject({
      slug: 'synthetic-operator', edition: 'marketers', requested_by: IDS.onboard, status: 'running', github_run_id: 'github-run-2',
    });
    expect((await db.query('SELECT requested_by FROM fleet_onboarding_runs WHERE id = $1', [runId])).rows[0].requested_by).toBe('service_role');
  });

  it('records and updates steps, finishes runs, and restricts writes to service_role', async () => {
    const step = 'SELECT public.control_onboarding_step_record($1, $2, $3, $4)';
    expect(await refusal(queryAs('authenticated', IDS.onboard, step, [runId, 'database', 'started', '']))).toBe('42501');
    expect(await refusal(queryAs('anon', null, step, [runId, 'database', 'started', '']))).toBe('42501');
    await queryAs('service_role', null, step, [runId, 'database', 'started', 'started']);
    await queryAs('service_role', null, step, [runId, 'database', 'done', 'done token=fake-step-secret']);
    await queryAs('service_role', null, step, [runId, 'migrations', 'needs-attention', 'waiting']);

    const finish = 'SELECT public.control_onboarding_run_finish($1, $2, $3)';
    expect(await refusal(queryAs('authenticated', IDS.onboard, finish, [runId, 'failed', 'no']))).toBe('42501');
    expect(await refusal(queryAs('anon', null, finish, [runId, 'failed', 'no']))).toBe('42501');
    await queryAs('service_role', null, finish, [runId, 'needs-attention', 'password=fake-run-secret']);
    const saved = await db.query('SELECT status, current_step, finished_at, error FROM fleet_onboarding_runs WHERE id = $1', [runId]);
    expect(saved.rows[0]).toMatchObject({ status: 'needs-attention', current_step: 'migrations', error: 'password=[redacted]' });
    expect(saved.rows[0].finished_at).not.toBeNull();
    const steps = await db.query('SELECT step_key, status, detail FROM fleet_onboarding_steps WHERE run_id = $1 ORDER BY step_key', [runId]);
    expect(steps.rows).toEqual([
      { step_key: 'database', status: 'done', detail: 'done token=[redacted]' },
      { step_key: 'migrations', status: 'needs-attention', detail: 'waiting' },
    ]);
    expect(await refusal(queryAs('service_role', null, finish, [runId, 'running', '']))).toBe('22023');
  });

  it('returns recent runs with their steps only to fleet.view or service_role', async () => {
    const sql = 'SELECT public.control_onboarding_runs($1) AS runs';
    expect(await refusal(queryAs('authenticated', IDS.outsider, sql, [50]))).toBe('42501');
    expect(await refusal(queryAs('anon', null, sql, [50]))).toBe('42501');
    const rows = await queryAs('authenticated', IDS.viewer, sql, [50]);
    const saved = rows[0].runs.find((run) => run.runId === runId);
    expect(saved).toMatchObject({
      slug: 'synthetic-before-company', edition: 'developers', requestedBy: 'service_role',
      status: 'needs-attention', currentStep: 'migrations', githubRunId: 'github-run-1',
    });
    expect(saved.steps.database.status).toBe('done');
    expect(saved.steps.migrations.status).toBe('needs-attention');
    expect((await queryAs('service_role', null, sql, [1]))[0].runs).toHaveLength(1);
  });

  it('gets and replaces the singleton issuer with fleet.issuer.manage and an audit row', async () => {
    const details = { legalName: 'Synthetic Wassel', vatNumber: '300000000000003', supportEmail: 'support@example.test' };
    const set = 'SELECT public.control_issuer_set($1::jsonb)';
    const get = 'SELECT public.control_issuer_get() AS details';
    expect(await refusal(queryAs('authenticated', IDS.viewer, set, [JSON.stringify(details)]))).toBe('42501');
    expect(await refusal(queryAs('authenticated', IDS.outsider, get, []))).toBe('42501');
    expect(await refusal(queryAs('anon', null, get, []))).toBe('42501');
    expect(await refusal(queryAs('anon', null, set, [JSON.stringify(details)]))).toBe('42501');
    await queryAs('authenticated', IDS.onboard, set, [JSON.stringify(details)]);
    expect((await queryAs('authenticated', IDS.viewer, get, []))[0].details).toEqual(details);
    expect((await queryAs('service_role', null, get, []))[0].details).toEqual(details);
    await queryAs('authenticated', IDS.onboard, set, [JSON.stringify({ ...details, supportEmail: 'new@example.test' })]);
    expect((await db.query('SELECT count(*)::integer AS count FROM fleet_issuer')).rows[0].count).toBe(1);
    const audit = await db.query(`SELECT actor, action FROM fleet_audit WHERE action = 'issuer_set' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toEqual({ actor: IDS.onboard, action: 'issuer_set' });
    await queryAs('service_role', null, set, [JSON.stringify(details)]);
    expect((await db.query('SELECT updated_by FROM fleet_issuer WHERE id')).rows[0].updated_by).toBe('service_role');
  });

  it('replaces each company setup rows and calculates required totals and the stuck flag', async () => {
    const write = 'SELECT public.control_setup_progress_write($1, $2::jsonb)';
    expect(await refusal(queryAs('authenticated', IDS.onboard, write, ['synthetic-old', '[]']))).toBe('42501');
    expect(await refusal(queryAs('anon', null, write, ['synthetic-old', '[]']))).toBe('42501');
    await queryAs('service_role', null, write, ['synthetic-old', JSON.stringify([
      { key: 'profile', state: 'open', required: true },
      { item_key: 'team', state: 'done', required: true },
      { key: 'website', state: 'open', required: false },
    ])]);
    await queryAs('service_role', null, write, ['synthetic-old', JSON.stringify([
      { item_key: 'profile', state: 'open', required: true },
      { item_key: 'team', state: 'done', required: true },
    ])]);
    await queryAs('service_role', null, write, ['synthetic-new', JSON.stringify([
      { item_key: 'profile', state: 'open', required: true },
    ])]);
    await queryAs('service_role', null, write, ['synthetic-optional', JSON.stringify([
      { item_key: 'website', state: 'open', required: false },
    ])]);
    expect((await db.query(`SELECT count(*)::integer AS count FROM fleet_setup_progress WHERE slug = 'synthetic-old'`)).rows[0].count).toBe(2);

    const read = 'SELECT public.control_setup_progress($1) AS progress';
    expect(await refusal(queryAs('authenticated', IDS.outsider, read, [100]))).toBe('42501');
    expect(await refusal(queryAs('anon', null, read, [100]))).toBe('42501');
    const rows = (await queryAs('authenticated', IDS.viewer, read, [100]))[0].progress;
    expect(rows.find((row) => row.slug === 'synthetic-old')).toMatchObject({ requiredDone: 1, requiredTotal: 2, stuck: true });
    expect(rows.find((row) => row.slug === 'synthetic-new')).toMatchObject({ requiredDone: 0, requiredTotal: 1, stuck: false });
    expect(rows.find((row) => row.slug === 'synthetic-optional')).toMatchObject({ requiredDone: 0, requiredTotal: 0, stuck: false });
    expect((await queryAs('service_role', null, read, [1]))[0].progress).toHaveLength(1);
  });

  it('enables RLS, denies direct browser reads, and stores no supplied credentials', async () => {
    const protectedTables = await db.query(`SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename = ANY($1::text[]) AND rowsecurity`, [TABLES]);
    expect(protectedTables.rows).toHaveLength(TABLES.length);
    for (const role of ['anon', 'authenticated']) {
      for (const table of TABLES) {
        expect(await refusal(queryAs(role, IDS.onboard, `SELECT * FROM public.${table}`))).toBe('42501');
      }
    }
    const stored = await db.query(`SELECT
      (SELECT jsonb_agg(r) FROM fleet_onboarding_runs r) AS runs,
      (SELECT jsonb_agg(s) FROM fleet_onboarding_steps s) AS steps,
      (SELECT jsonb_agg(a) FROM fleet_audit a) AS audit`);
    expect(JSON.stringify(stored.rows[0])).not.toContain('fake-step-secret');
    expect(JSON.stringify(stored.rows[0])).not.toContain('fake-run-secret');
    const columns = await db.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY($1::text[])
        AND (column_name ILIKE '%password%' OR column_name ILIKE '%secret%' OR column_name ILIKE '%service_key%')`, [TABLES]);
    expect(columns.rows).toEqual([]);
  });

  it('adds every onboarding permission with Arabic and English labels', async () => {
    const rows = await db.query(`SELECT key, label_en, label_ar FROM fleet_permission_catalog
      WHERE key = ANY($1::text[]) ORDER BY key`, [[
        'fleet.onboard', 'fleet.owner_link.send', 'fleet.secrets.rotate', 'fleet.issuer.manage',
      ]]);
    expect(rows.rows).toHaveLength(4);
    for (const row of rows.rows) {
      expect(row.label_en).toBeTruthy();
      expect(row.label_ar).toMatch(/[\u0600-\u06ff]/);
    }
  });
});
