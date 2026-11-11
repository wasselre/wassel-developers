// Local PGlite checks for the control project's complete migration chain. All companies,
// operators and refs are synthetic; no environment files, remote databases or providers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const TABLES = [
  'fleet_companies', 'fleet_operators', 'fleet_permission_catalog', 'fleet_operator_permissions',
  'fleet_audit', 'fleet_releases', 'fleet_release_companies', 'fleet_health_readings',
  'fleet_alerts', 'fleet_costs', 'fleet_backups', 'fleet_offboardings', 'fleet_inventory',
];
const IDS = {
  viewer: '00000000-0000-4000-8000-000000000101',
  costs: '00000000-0000-4000-8000-000000000102',
  outsider: '00000000-0000-4000-8000-000000000103',
};
const COMPANY = {
  slug: 'synthetic-one', ref: 'fakeabcdefghijklmnop1', region: 'ap-south-1',
  origin: 'https://synthetic-one.example.test', versionOrigin: 'https://version-one.example.test',
  hosting: 'synthetic-host-one', nameEn: 'Synthetic One', nameAr: 'شركة اختبار واحدة',
  edition: 'developers', ring: 'test', status: 'active', createdAt: '2026-11-01T09:19:05.531Z',
};
const REMOVED = {
  slug: 'synthetic-removed', ref: 'fakeqrstuvwxyzabcdef2', region: 'ap-south-1',
  origin: 'https://synthetic-removed.example.test', versionOrigin: null,
  hosting: 'synthetic-host-removed', nameEn: 'Synthetic Removed', nameAr: 'شركة اختبار محذوفة',
  edition: 'developers', ring: 'rest', status: 'active', createdAt: '2026-11-02T10:20:30.400Z',
};
const RELEASE = {
  id: '20261112T010203Z-abcdef123456', sha: 'abcdef1234567890abcdef1234567890abcdef1234',
  startedAt: '2026-11-12T01:02:03Z', stage: 'paused',
  code: { migrations: 2, chainDigest: 'synthetic-digest', switches: {} },
  companies: {
    [COMPANY.slug]: {
      ref: COMPANY.ref, result: 'ok', before: { applied: 2, matching: 2, pending: 0 },
      readBack: { at: '2026-11-12T01:03:03Z', problems: [] },
    },
  },
  events: [{ at: '2026-11-12T01:03:03Z', what: 'synthetic pause' }], decisions: [],
};

const db = new PGlite();

async function queryAs(role, userId, sql, params = []) {
  await db.exec('RESET ROLE');
  await db.query(`SELECT set_config('test.auth_uid', $1, false)`, [userId ?? '']);
  await db.exec(`SET ROLE ${role}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
    await db.query(`SELECT set_config('test.auth_uid', '', false)`);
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

  await db.query(`INSERT INTO auth.users(id) VALUES ($1), ($2), ($3)`, [IDS.viewer, IDS.costs, IDS.outsider]);
  await db.query(`INSERT INTO fleet_operators(user_id, email) VALUES
    ($1, 'viewer@example.test'), ($2, 'costs@example.test')`, [IDS.viewer, IDS.costs]);
  await db.query(`INSERT INTO fleet_operator_permissions(user_id, key) VALUES
    ($1, 'fleet.view'), ($2, 'fleet.view'), ($2, 'fleet.costs.view')`, [IDS.viewer, IDS.costs]);

  for (const company of [COMPANY, REMOVED]) {
    await queryAs('service_role', null, 'SELECT control_private.company_upsert($1::jsonb)', [JSON.stringify(company)]);
  }
  await queryAs('service_role', null, `SELECT control_private.company_set_status($1, 'removed')`, [REMOVED.slug]);
  await queryAs('service_role', null, `SELECT control_private.health_record($1, 'monitor', true, $2::jsonb)`, [
    COMPANY.slug, JSON.stringify({ blocked: 0, roles: { failed: 0 } }),
  ]);
  await db.query(`INSERT INTO fleet_backups(slug, kind, started_at, finished_at, ok)
    VALUES ($1, 'nightly', '2026-11-12T00:00:00Z', '2026-11-12T00:05:00Z', true)`, [COMPANY.slug]);
  await db.query(`INSERT INTO fleet_costs(month, slug, provider, item, amount_usd, source)
    SELECT date_trunc('month', current_date)::date, $1, 'synthetic', 'hosting', 12.5, 'test'`, [COMPANY.slug]);
}, 30_000);

afterAll(async () => {
  await db.close();
});

describe('control database', () => {
  it('refuses a non-operator overview with SQLSTATE 42501', async () => {
    expect(await refusal(queryAs('authenticated', IDS.outsider, 'SELECT * FROM public.fleet_overview()'))).toBe('42501');
  });

  it('lets an operator see companies but hides cost without fleet.costs.view', async () => {
    const viewerRows = await queryAs('authenticated', IDS.viewer, 'SELECT * FROM public.fleet_overview()');
    expect(viewerRows).toHaveLength(1);
    expect(viewerRows[0]).toMatchObject({
      slug: COMPANY.slug, name_en: COMPANY.nameEn, status: 'active', ring: 'test',
      latest_health_ok: true, open_alert_count: 0, last_nightly_backup_ok: true, month_cost_usd: null,
    });

    const costRows = await queryAs('authenticated', IDS.costs, 'SELECT * FROM public.fleet_overview()');
    expect(Number(costRows[0].month_cost_usd)).toBe(12.5);
  });

  it('round-trips registry camelCase fields and omits removed companies', async () => {
    const rows = await queryAs('service_role', null, 'SELECT control_private.registry() AS value');
    expect(rows[0].value).toEqual({ companies: { [COMPANY.slug]: COMPANY } });
    expect(rows[0].value.companies[REMOVED.slug]).toBeUndefined();
  });

  it('saves a release and returns the identical latest release record', async () => {
    await queryAs('service_role', null, 'SELECT control_private.release_save($1::jsonb)', [JSON.stringify(RELEASE)]);
    const rows = await queryAs('service_role', null, 'SELECT control_private.release_latest() AS value');
    expect(rows[0].value).toEqual(RELEASE);

    const companies = await db.query('SELECT slug, result, detail FROM fleet_release_companies WHERE release_id = $1', [RELEASE.id]);
    expect(companies.rows).toHaveLength(1);
    expect(companies.rows[0]).toMatchObject({ slug: COMPANY.slug, result: 'ok', detail: RELEASE.companies[COMPANY.slug] });
  });

  it('throttles an open alert for four hours and opens a new alert after resolution', async () => {
    const raise = 'SELECT control_private.alert_raise($1, $2, $3, $4::jsonb) AS send';
    const args = [COMPANY.slug, 'company_down', 'today', JSON.stringify({ synthetic: true })];
    expect((await queryAs('service_role', null, raise, args))[0].send).toBe(true);
    expect((await queryAs('service_role', null, raise, args))[0].send).toBe(false);

    await db.query(`UPDATE fleet_alerts SET last_sent_at = now() - interval '4 hours 1 second'
      WHERE slug = $1 AND rule = 'company_down' AND state = 'open'`, [COMPANY.slug]);
    expect((await queryAs('service_role', null, raise, args))[0].send).toBe(true);
    const first = await db.query(`SELECT id FROM fleet_alerts WHERE slug = $1 AND rule = 'company_down'`, [COMPANY.slug]);

    await queryAs('service_role', null, `SELECT control_private.alert_resolve($1, 'company_down')`, [COMPANY.slug]);
    const closed = await db.query(`SELECT state, closed_at FROM fleet_alerts WHERE id = $1`, [first.rows[0].id]);
    expect(closed.rows[0].state).toBe('closed');
    expect(closed.rows[0].closed_at).not.toBeNull();

    expect((await queryAs('service_role', null, raise, args))[0].send).toBe(true);
    const reopened = await db.query(`SELECT id FROM fleet_alerts WHERE slug = $1 AND rule = 'company_down' AND state = 'open'`, [COMPANY.slug]);
    expect(reopened.rows).toHaveLength(1);
    expect(reopened.rows[0].id).not.toBe(first.rows[0].id);
  });

  it('enables RLS and denies anon and authenticated direct selects on every core table', async () => {
    const protectedTables = await db.query(`SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename = ANY($1::text[]) AND rowsecurity`, [TABLES]);
    expect(protectedTables.rows).toHaveLength(TABLES.length);

    for (const role of ['anon', 'authenticated']) {
      for (const table of TABLES) {
        expect(await refusal(queryAs(role, IDS.viewer, `SELECT * FROM public.${table}`))).toBe('42501');
      }
    }
  });
});
