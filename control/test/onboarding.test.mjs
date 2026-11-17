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
const SERVICE_RUN_START = 'SELECT control_private.onboarding_run_start($1, $2, $3, $4, $5) AS id';
const STAFF_RUN_START = 'SELECT public.control_onboarding_run_start($1, $2, $3) AS id';
const db = new PGlite();
let runId;

async function clearIdentity() {
  await db.exec('RESET ROLE');
  await db.query(`SELECT
    set_config('test.auth_uid', '', false),
    set_config('request.jwt.claim.role', '', false),
    set_config('request.jwt.claims', '', false)`);
}

async function serviceQuery(sql, params = []) {
  await clearIdentity();
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await clearIdentity();
  }
}

async function queryAs(role, userId, sql, params = []) {
  await clearIdentity();
  await db.query(`SELECT set_config('test.auth_uid', $1, false)`, [userId ?? '']);
  await db.query(`SELECT set_config('request.jwt.claim.role', $1, false)`, [role]);
  await db.exec(`SET ROLE ${role}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await clearIdentity();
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
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    GRANT SELECT ON storage.objects TO authenticated;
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
  runId = (await serviceQuery(SERVICE_RUN_START, [
    'synthetic-before-company', 'developers', '101', 'octocat', 'release-manager',
  ]))[0].id;
}, 30_000);

afterAll(async () => {
  await db.close();
});

describe('control onboarding', () => {
  it('starts service runs with no JWT claims and keeps staff start behind fleet.onboard', async () => {
    const identity = await serviceQuery(`SELECT
      current_setting('test.auth_uid', true) AS uid,
      current_setting('request.jwt.claim.role', true) AS role,
      current_setting('request.jwt.claims', true) AS claims`);
    expect(identity[0]).toEqual({ uid: '', role: '', claims: '' });
    const savedService = await db.query(`SELECT slug, edition, requested_by, approved_by, status, github_run_id
      FROM fleet_onboarding_runs WHERE id = $1`, [runId]);
    expect(savedService.rows[0]).toMatchObject({
      slug: 'synthetic-before-company', edition: 'developers', requested_by: 'octocat', approved_by: 'release-manager',
      status: 'running', github_run_id: '101',
    });

    for (const userId of [IDS.viewer, IDS.outsider]) {
      expect(await refusal(queryAs('authenticated', userId, STAFF_RUN_START, ['synthetic-refused', 'developers', null]))).toBe('42501');
    }
    expect(await refusal(queryAs('anon', null, STAFF_RUN_START, ['synthetic-refused', 'developers', null]))).toBe('42501');
    expect(await refusal(queryAs('service_role', null, STAFF_RUN_START, ['synthetic-refused', 'developers', null]))).toBe('42501');
    const rows = await queryAs('authenticated', IDS.onboard, STAFF_RUN_START, ['synthetic-operator', 'marketers', '102']);
    expect(rows[0].id).toMatch(/^[0-9a-f-]{36}$/);
    const savedStaff = await db.query(`SELECT requested_by, approved_by, github_run_id FROM fleet_onboarding_runs WHERE id = $1`, [rows[0].id]);
    expect(savedStaff.rows[0]).toEqual({ requested_by: IDS.onboard, approved_by: IDS.onboard, github_run_id: '102' });

    for (const role of ['anon', 'authenticated']) {
      expect(await refusal(queryAs(role, IDS.onboard, SERVICE_RUN_START, [
        'synthetic-refused', 'developers', '103', 'actor', 'approver',
      ]))).toBe('42501');
    }
    for (const invalid of ['github-run-1', '12x', '-1']) {
      expect(await refusal(serviceQuery(SERVICE_RUN_START, [
        'synthetic-invalid-run', 'developers', invalid, 'actor', 'approver',
      ]))).toBe('23514');
    }
    expect(await refusal(serviceQuery(SERVICE_RUN_START, [
      'synthetic-invalid-actor', 'developers', '104', null, 'approver',
    ]))).toBe('23502');
    expect(await refusal(serviceQuery(SERVICE_RUN_START, [
      'synthetic-invalid-actor', 'developers', '104', 'actor', null,
    ]))).toBe('23502');
  });

  it('records and finishes no-claims service runs without exposing service writes to browsers', async () => {
    const step = 'SELECT control_private.onboarding_step_record($1, $2, $3, $4)';
    expect(await refusal(queryAs('authenticated', IDS.onboard, step, [runId, 'database', 'started', '']))).toBe('42501');
    expect(await refusal(queryAs('anon', null, step, [runId, 'database', 'started', '']))).toBe('42501');
    await serviceQuery(step, [runId, 'database', 'started', 'started']);
    await serviceQuery(step, [runId, 'database', 'done', 'done token=fake-step-secret']);
    await serviceQuery(step, [runId, 'migrations', 'needs-attention', 'waiting']);

    const finish = 'SELECT control_private.onboarding_run_finish($1, $2, $3)';
    expect(await refusal(queryAs('authenticated', IDS.onboard, finish, [runId, 'failed', 'no']))).toBe('42501');
    expect(await refusal(queryAs('anon', null, finish, [runId, 'failed', 'no']))).toBe('42501');
    await serviceQuery(finish, [runId, 'needs-attention', 'password=fake-run-secret']);
    let saved = (await db.query('SELECT status, current_step, finished_at, error FROM fleet_onboarding_runs WHERE id = $1', [runId])).rows[0];
    expect(saved).toMatchObject({ status: 'needs-attention', current_step: 'migrations', error: 'password=[redacted]' });
    expect(saved.finished_at).not.toBeNull();
    const steps = await db.query('SELECT step_key, status, detail FROM fleet_onboarding_steps WHERE run_id = $1 ORDER BY step_key', [runId]);
    expect(steps.rows).toEqual([
      { step_key: 'database', status: 'done', detail: 'done token=[redacted]' },
      { step_key: 'migrations', status: 'needs-attention', detail: 'waiting' },
    ]);
    expect(await refusal(serviceQuery(finish, [runId, 'running', '']))).toBe('22023');

    await serviceQuery(step, [runId, 'migrations', 'started', 'resumed']);
    saved = (await db.query('SELECT status, finished_at, error FROM fleet_onboarding_runs WHERE id = $1', [runId])).rows[0];
    expect(saved).toMatchObject({ status: 'running', finished_at: null, error: null });
    await serviceQuery(finish, [runId, 'needs-attention', 'password=fake-run-secret']);
  });

  it('does not reopen done runs but permits a failed run to resume', async () => {
    const start = async (slug, githubRunId) => (await serviceQuery(SERVICE_RUN_START, [
      slug, 'developers', githubRunId, 'actor', 'approver',
    ]))[0].id;
    const step = 'SELECT control_private.onboarding_step_record($1, $2, $3, $4)';
    const finish = 'SELECT control_private.onboarding_run_finish($1, $2, $3)';
    const doneId = await start('synthetic-done', '105');
    await serviceQuery(step, [doneId, 'database', 'done', 'complete']);
    await serviceQuery(finish, [doneId, 'done', null]);
    await expect(serviceQuery(step, [doneId, 'database', 'started', 'reopen']))
      .rejects.toMatchObject({ code: '22023', message: expect.stringContaining('onboarding_run_done') });
    expect((await db.query('SELECT status, current_step FROM fleet_onboarding_runs WHERE id = $1', [doneId])).rows[0])
      .toEqual({ status: 'done', current_step: 'database' });
    expect((await db.query('SELECT status, detail FROM fleet_onboarding_steps WHERE run_id = $1', [doneId])).rows[0])
      .toEqual({ status: 'done', detail: 'complete' });

    const failedId = await start('synthetic-failed', '106');
    await serviceQuery(finish, [failedId, 'failed', 'temporary']);
    await serviceQuery(step, [failedId, 'database', 'started', 'retry']);
    expect((await db.query('SELECT status, finished_at, error FROM fleet_onboarding_runs WHERE id = $1', [failedId])).rows[0])
      .toMatchObject({ status: 'running', finished_at: null, error: null });
  });

  it('returns recent runs with both actors through private service and fleet.view staff reads', async () => {
    const staffRead = 'SELECT public.control_onboarding_runs($1) AS runs';
    const serviceRead = 'SELECT control_private.onboarding_runs($1) AS runs';
    expect(await refusal(queryAs('authenticated', IDS.outsider, staffRead, [50]))).toBe('42501');
    expect(await refusal(queryAs('anon', null, staffRead, [50]))).toBe('42501');
    expect(await refusal(queryAs('authenticated', IDS.viewer, serviceRead, [50]))).toBe('42501');
    const rows = await queryAs('authenticated', IDS.viewer, staffRead, [50]);
    const saved = rows[0].runs.find((run) => run.runId === runId);
    expect(saved).toMatchObject({
      slug: 'synthetic-before-company', edition: 'developers', requestedBy: 'octocat', approvedBy: 'release-manager',
      status: 'needs-attention', currentStep: 'migrations', githubRunId: '101',
    });
    expect(saved.steps.database.status).toBe('done');
    expect(saved.steps.migrations.status).toBe('started');
    expect((await serviceQuery(serviceRead, [1]))[0].runs).toHaveLength(1);
  });

  it('gets and replaces the singleton issuer only through staff permission checks', async () => {
    const details = { legalName: 'Synthetic Wassel', vatNumber: '300000000000003', supportEmail: 'support@example.test' };
    const set = 'SELECT public.control_issuer_set($1::jsonb)';
    const get = 'SELECT public.control_issuer_get() AS details';
    expect(await refusal(queryAs('authenticated', IDS.viewer, set, [JSON.stringify(details)]))).toBe('42501');
    expect(await refusal(queryAs('authenticated', IDS.outsider, get, []))).toBe('42501');
    expect(await refusal(queryAs('anon', null, get, []))).toBe('42501');
    expect(await refusal(queryAs('anon', null, set, [JSON.stringify(details)]))).toBe('42501');
    expect(await refusal(queryAs('service_role', null, get, []))).toBe('42501');
    expect(await refusal(serviceQuery(get, []))).toBe('42501');
    await queryAs('authenticated', IDS.onboard, set, [JSON.stringify(details)]);
    expect((await queryAs('authenticated', IDS.viewer, get, []))[0].details).toEqual(details);
    await queryAs('authenticated', IDS.onboard, set, [JSON.stringify({ ...details, supportEmail: 'new@example.test' })]);
    expect((await db.query('SELECT count(*)::integer AS count FROM fleet_issuer')).rows[0].count).toBe(1);
    const audit = await db.query(`SELECT actor, action FROM fleet_audit WHERE action = 'issuer_set' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toEqual({ actor: IDS.onboard, action: 'issuer_set' });
    expect((await db.query('SELECT updated_by FROM fleet_issuer WHERE id')).rows[0].updated_by).toBe(IDS.onboard);
  });

  it('writes setup rows through the no-claims service function and reads them with fleet.view', async () => {
    const write = 'SELECT control_private.setup_progress_write($1, $2::jsonb)';
    expect(await refusal(queryAs('authenticated', IDS.onboard, write, ['synthetic-old', '[]']))).toBe('42501');
    expect(await refusal(queryAs('anon', null, write, ['synthetic-old', '[]']))).toBe('42501');
    await serviceQuery(write, ['synthetic-old', JSON.stringify([
      { key: 'profile', state: 'open', required: true },
      { item_key: 'team', state: 'done', required: true },
      { key: 'website', state: 'open', required: false },
    ])]);
    await serviceQuery(write, ['synthetic-old', JSON.stringify([
      { item_key: 'profile', state: 'open', required: true },
      { item_key: 'team', state: 'done', required: true },
    ])]);
    await serviceQuery(write, ['synthetic-new', JSON.stringify([
      { item_key: 'profile', state: 'open', required: true },
    ])]);
    await serviceQuery(write, ['synthetic-optional', JSON.stringify([
      { item_key: 'website', state: 'open', required: false },
    ])]);
    expect((await db.query(`SELECT count(*)::integer AS count FROM fleet_setup_progress WHERE slug = 'synthetic-old'`)).rows[0].count).toBe(2);

    for (const item of [{ item_key: 'profile' }, { item_key: 'profile', state: null }]) {
      await expect(serviceQuery(write, ['synthetic-old', JSON.stringify([item])]))
        .rejects.toMatchObject({ code: '22023', message: expect.stringContaining('setup_item_state_required') });
    }
    expect((await db.query(`SELECT count(*)::integer AS count FROM fleet_setup_progress WHERE slug = 'synthetic-old'`)).rows[0].count).toBe(2);

    const read = 'SELECT public.control_setup_progress($1) AS progress';
    expect(await refusal(queryAs('authenticated', IDS.outsider, read, [100]))).toBe('42501');
    expect(await refusal(queryAs('anon', null, read, [100]))).toBe('42501');
    const rows = (await queryAs('authenticated', IDS.viewer, read, [100]))[0].progress;
    expect(rows.find((row) => row.slug === 'synthetic-old')).toMatchObject({ requiredDone: 1, requiredTotal: 2, stuck: true });
    expect(rows.find((row) => row.slug === 'synthetic-new')).toMatchObject({ requiredDone: 0, requiredTotal: 1, stuck: false });
    expect(rows.find((row) => row.slug === 'synthetic-optional')).toMatchObject({ requiredDone: 0, requiredTotal: 0, stuck: false });
    expect((await queryAs('authenticated', IDS.viewer, read, [1]))[0].progress).toHaveLength(1);
  });

  it('redacts every supported credential shape in SQL and keeps the 500-character bound', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c';
    const cases = [
      ['null', null, null],
      ['plain', 'ordinary detail', 'ordinary detail'],
      ['postgres URL', 'postgresql://fleet:fake-pg-secret@db.example.test/wassel', 'postgresql://[redacted]@db.example.test/wassel'],
      ['postgres short scheme', 'postgres://fleet:fake-pg-secret@db.example.test/wassel?sslmode=require', 'postgresql://[redacted]@db.example.test/wassel?sslmode=require'],
      ['Bearer', 'Authorization: Bearer fake-bearer-secret', 'Authorization: Bearer [redacted]'],
      ['Basic', 'Authorization: Basic ZmFrZS11c2VyOmZha2UtcGFzc3dvcmQ=', 'Authorization: Basic [redacted]'],
      ['Supabase secret', 'sb_secret_fake-supabase-secret', '[redacted]'],
      ['Supabase publishable', 'sb_publishable_fake-supabase-key', '[redacted]'],
      ['Supabase personal token', 'sbp_fakePersonalToken123', '[redacted]'],
      ['OpenAI-style key', 'sk-fakeProviderSecret123', '[redacted]'],
      ['Resend key', 're_fakeResendSecret123', '[redacted]'],
      ['JWT', jwt, '[redacted]'],
      ['JSON password', '{"password":"fake-json-secret", "ok":true}', '{"password":"[redacted]", "ok":true}'],
      ['JSON token', '{"token" : "fake-json-token"}', '{"token" : "[redacted]"}'],
      ['JSON secret', '{"secret":"fake-json-secret"}', '{"secret":"[redacted]"}'],
      ['JSON api key', '{"api_key":"fake-json-api-key"}', '{"api_key":"[redacted]"}'],
      ['JSON hyphenated api key', '{"api-key":"fake-json-api-key"}', '{"api-key":"[redacted]"}'],
      ['JSON escaped value', '{"password":"fake\\"json-secret"}', '{"password":"[redacted]"}'],
      ['generic token', 'token=fake-token-secret', 'token=[redacted]'],
      ['generic password', 'password: fake-password-secret', 'password: [redacted]'],
      ['generic secret', 'secret = fake-secret-value', 'secret = [redacted]'],
      ['generic API key', 'api_key=fake-api-key-secret', 'api_key=[redacted]'],
    ];
    for (const [name, input, expected] of cases) {
      const rows = await serviceQuery('SELECT control_private.onboarding_safe($1) AS safe', [input]);
      expect(rows[0].safe, name).toBe(expected);
    }
    expect((await serviceQuery('SELECT control_private.onboarding_safe($1) AS safe', ['x'.repeat(600)]))[0].safe).toHaveLength(500);
    expect(await refusal(queryAs('authenticated', IDS.onboard, 'SELECT control_private.onboarding_safe($1)', ['token=fake']))).toBe('42501');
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
