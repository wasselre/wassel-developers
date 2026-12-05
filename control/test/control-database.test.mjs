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

  it('returns alert id and due state, marks only explicit sends, and retries after fifteen minutes', async () => {
    const raise = 'SELECT control_private.alert_raise($1, $2, $3, $4::jsonb) AS value';
    const args = [COMPANY.slug, 'company_down', 'today', JSON.stringify({ synthetic: true })];
    const first = (await queryAs('service_role', null, raise, args))[0].value;
    expect(first.sendDue).toBe(true);
    expect(first.id).toEqual(expect.any(Number));
    const unsent = await db.query('SELECT last_sent_at FROM fleet_alerts WHERE id = $1', [first.id]);
    expect(unsent.rows[0].last_sent_at).toBeNull();

    const retry = (await queryAs('service_role', null, raise, args))[0].value;
    expect(retry).toMatchObject({ id: first.id, sendDue: true, detail: { synthetic: true } });
    await queryAs('service_role', null, 'SELECT control_private.alert_mark_sent($1)', [first.id]);
    expect((await queryAs('service_role', null, raise, args))[0].value).toMatchObject({ id: first.id, sendDue: false });

    await db.query(`UPDATE fleet_alerts SET last_sent_at = now() - interval '4 hours 1 second' WHERE id = $1`, [first.id]);
    expect((await queryAs('service_role', null, raise, args))[0].value.sendDue).toBe(true);
    await queryAs('service_role', null, `SELECT control_private.alert_resolve($1, 'company_down')`, [COMPANY.slug]);
    const reopened = (await queryAs('service_role', null, raise, args))[0].value;
    expect(reopened.sendDue).toBe(true);
    expect(reopened.id).not.toBe(first.id);
  });

  it('persists failed channels, marks partial success, and clears channels after a full retry', async () => {
    const raise = 'SELECT control_private.alert_raise($1, $2, $3, $4::jsonb) AS value';
    const args = [COMPANY.slug, 'role_check_failed', 'urgent', JSON.stringify({ failed: 1 })];
    const first = (await queryAs('service_role', null, raise, args))[0].value;
    await queryAs('service_role', null, 'SELECT control_private.alert_delivery_failed($1, $2::jsonb)', [first.id, '["email"]']);
    let saved = (await db.query('SELECT last_sent_at, detail FROM fleet_alerts WHERE id = $1', [first.id])).rows[0];
    expect(saved.last_sent_at).toBeNull();
    expect(saved.detail.failedChannels).toEqual(['email']);
    expect((await queryAs('service_role', null, raise, args))[0].value.detail.failedChannels).toEqual(['email']);

    await queryAs('service_role', null, 'SELECT control_private.alert_mark_sent($1, $2::jsonb)', [first.id, '["whatsApp"]']);
    saved = (await db.query('SELECT last_sent_at, detail FROM fleet_alerts WHERE id = $1', [first.id])).rows[0];
    expect(saved.last_sent_at).not.toBeNull();
    expect(saved.detail.failedChannels).toEqual(['whatsApp']);
    const repeated = (await queryAs('service_role', null, raise, args))[0].value;
    expect(repeated).toMatchObject({ sendDue: false, detail: { failed: 1, failedChannels: ['whatsApp'] } });

    await queryAs('service_role', null, 'SELECT control_private.alert_mark_sent($1, $2::jsonb)', [first.id, '[]']);
    saved = (await db.query('SELECT detail FROM fleet_alerts WHERE id = $1', [first.id])).rows[0];
    expect(saved.detail).toEqual({ failed: 1 });
    expect(await refusal(queryAs('anon', null, 'SELECT control_private.alert_delivery_failed($1, $2::jsonb)', [first.id, '["email"]']))).toBe('42501');
  });

  it('upserts public fleet_costs through the service-role costs_record function', async () => {
    const month = `${new Date().toISOString().slice(0, 7)}-01`;
    const rows = [{ month, slug: COMPANY.slug, provider: 'synthetic-rpc', item: 'hosting', amount_usd: 20, source: 'first' }];
    await queryAs('service_role', null, 'SELECT control_private.costs_record($1::jsonb)', [JSON.stringify(rows)]);
    rows[0].amount_usd = 25;
    rows[0].source = 'updated';
    await queryAs('service_role', null, 'SELECT control_private.costs_record($1::jsonb)', [JSON.stringify(rows)]);
    const saved = await db.query(`SELECT amount_usd, source FROM public.fleet_costs
      WHERE slug = $1 AND provider = 'synthetic-rpc' AND item = 'hosting'`, [COMPANY.slug]);
    expect(saved.rows).toHaveLength(1);
    expect(Number(saved.rows[0].amount_usd)).toBe(25);
    expect(saved.rows[0].source).toBe('updated');
    expect(await refusal(queryAs('anon', null, 'SELECT control_private.costs_record($1::jsonb)', ['[]']))).toBe('42501');
  });

  it('reads one fleet release flag and per-company nightly backup state in monitor_context', async () => {
    await db.query(`INSERT INTO fleet_releases(id, stage, record) VALUES ('zz-synthetic-stopped', 'stopped', '{}')`);
    await db.query(`UPDATE fleet_backups SET started_at = now() - interval '27 hours', finished_at = NULL
      WHERE slug = $1 AND kind = 'nightly'`, [COMPANY.slug]);
    let context = (await queryAs('service_role', null, 'SELECT control_private.monitor_context() AS value'))[0].value;
    expect(context.releaseStopped).toBe(true);
    expect(context.companies[COMPANY.slug]).toEqual({ backupLastOk: true, backupLastAt: expect.any(String) });
    expect(context.companies[COMPANY.slug].releaseStopped).toBeUndefined();

    await db.query(`INSERT INTO public.control_settings(key, value) VALUES ('backups_enabled', 'on')`);
    context = (await queryAs('service_role', null, 'SELECT control_private.monitor_context() AS value'))[0].value;
    expect(context.companies[COMPANY.slug].backupLastOk).toBe(false);

    await db.query(`INSERT INTO fleet_backups(slug, kind, started_at, finished_at, ok)
      VALUES ($1, 'nightly', now(), now(), false)`, [COMPANY.slug]);
    await db.query(`UPDATE public.control_settings SET value = 'off' WHERE key = 'backups_enabled'`);
    await db.query(`INSERT INTO fleet_releases(id, stage, record) VALUES ('zzz-synthetic-released', 'released', '{}')`);
    context = (await queryAs('service_role', null, 'SELECT control_private.monitor_context() AS value'))[0].value;
    expect(context.releaseStopped).toBe(false);
    expect(context.companies[COMPANY.slug].backupLastOk).toBe(false);
  });

  it('weekly_context collects open weekly alerts, month costs, unknown inventory and old restores', async () => {
    await db.query(`INSERT INTO fleet_inventory(provider, kind, name, registry_slug)
      VALUES ('synthetic', 'account', 'unknown-one', NULL)`);
    await db.query(`INSERT INTO fleet_backups(slug, kind, started_at, finished_at, ok)
      VALUES ($1, 'restore_test', now() - interval '36 days', now() - interval '36 days', true)`, [COMPANY.slug]);
    await queryAs('service_role', null, 'SELECT control_private.alert_raise($1, $2, $3, $4::jsonb)', [
      COMPANY.slug, 'disk_high', 'weekly', JSON.stringify({ usedPct: 90 }),
    ]);
    const context = (await queryAs('service_role', null, 'SELECT control_private.weekly_context() AS value'))[0].value;
    expect(context.alerts).toContainEqual(expect.objectContaining({ slug: COMPANY.slug, rule: 'disk_high' }));
    expect(context.costs).toContainEqual(expect.objectContaining({ slug: COMPANY.slug }));
    expect(context.unknownInventory).toContainEqual(expect.objectContaining({ name: 'unknown-one' }));
    expect(context.staleRestores).toContainEqual(expect.objectContaining({ slug: COMPANY.slug, ok: true }));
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
  // 20261205130000: ensure_rls on Control (PGlite runs event triggers).
  const ENSURE_RLS = () => readFileSync(`${MIGRATIONS}20261205130000_ensure_rls_event_trigger.sql`, 'utf8');
  const triggers = async () => (await db.query(`SELECT evtenabled::text AS enabled, evtfoid::regprocedure::text AS calls
    FROM pg_event_trigger WHERE evtname = 'ensure_rls'`)).rows;

  it('ensure_rls turns row security on for every new public table, and nowhere else', async () => {
    await db.exec(`CREATE TABLE public.zz_plain(x int);
      CREATE TABLE public.zz_ctas AS SELECT 1 AS x;
      SELECT 1 AS x INTO public.zz_into;
      CREATE TABLE public.zz_parted(x int) PARTITION BY RANGE (x);
      CREATE TABLE public.zz_part PARTITION OF public.zz_parted FOR VALUES FROM (0) TO (10);
      CREATE TABLE control_private.zz_private(x int);
      CREATE TEMP TABLE zz_temp(x int);`);
    try {
      const rls = Object.fromEntries((await db.query(`SELECT n.nspname || '.' || c.relname AS name, c.relrowsecurity AS on
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relname LIKE 'zz\\_%'`)).rows
        .map((r) => [r.name.replace(/^pg_temp_\d+/, 'pg_temp'), r.on]));
      expect(rls).toEqual({
        'public.zz_plain': true, 'public.zz_ctas': true, 'public.zz_into': true, 'public.zz_parted': true, 'public.zz_part': true,
        'control_private.zz_private': false, 'pg_temp.zz_temp': false,
      });
    } finally {
      await db.exec(`DROP TABLE public.zz_plain, public.zz_ctas, public.zz_into, public.zz_parted, control_private.zz_private, zz_temp;`);
    }
  });

  it('ensure_rls: a second run leaves one trigger; a disabled or rewired one stops the file', async () => {
    expect(await triggers()).toEqual([{ enabled: 'O', calls: 'control_private.rls_auto_enable()' }]);
    await db.exec(ENSURE_RLS());
    expect(await triggers()).toEqual([{ enabled: 'O', calls: 'control_private.rls_auto_enable()' }]);

    await db.exec('ALTER EVENT TRIGGER ensure_rls DISABLE');
    await expect(db.exec(ENSURE_RLS())).rejects.toThrow(/ensure_rls exists but is disabled \(evtenabled D\)/);
    await db.exec('ALTER EVENT TRIGGER ensure_rls ENABLE ALWAYS');
    await db.exec(ENSURE_RLS());

    await db.exec(`CREATE FUNCTION control_private.zz_other() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN END $$;
      DROP EVENT TRIGGER ensure_rls;
      CREATE EVENT TRIGGER ensure_rls ON ddl_command_end EXECUTE FUNCTION control_private.zz_other();`);
    await expect(db.exec(ENSURE_RLS())).rejects.toThrow(/ensure_rls exists but calls control_private\.zz_other\(\) instead of control_private\.rls_auto_enable\(\)/);

    await db.exec('DROP EVENT TRIGGER ensure_rls; DROP FUNCTION control_private.zz_other();');
    await db.exec(ENSURE_RLS());
    expect(await triggers()).toEqual([{ enabled: 'O', calls: 'control_private.rls_auto_enable()' }]);
  });

  it('after the hosted projects retired: marks mena removed and moves test to Dammam, once, with HQ-readable audit rows', async () => {
    const FILE = '20261205120000_fleet_companies_after_hosted_deletion.sql';
    const migration = readFileSync(`${MIGRATIONS}${FILE}`, 'utf8');
    const seeded = [
      { slug: 'test', ref: 'rcuynkyurmclemfbccvj', region: 'ap-south-1', origin: 'https://test.app.wassel.re', versionOrigin: 'https://wd-test-wassel1.vercel.app', hosting: 'wd-test', ring: 'test' },
      { slug: 'mena', ref: 'dcxgqapdrcxsgflyucdh', region: 'ap-south-1', origin: 'https://mena.app.wassel.re', versionOrigin: 'https://wd-mena-wassel1.vercel.app', hosting: 'wd-mena', ring: 'rest' },
    ];
    const audit = async () => (await db.query(`SELECT action, slug, detail FROM fleet_audit WHERE slug IN ('test', 'mena') ORDER BY id`)).rows;
    try {
      for (const company of seeded) await queryAs('service_role', null, 'SELECT control_private.company_upsert($1::jsonb)', [JSON.stringify(company)]);
      await db.query(`UPDATE fleet_companies SET updated_at = '2026-11-13T15:42:17Z' WHERE slug IN ('test', 'mena')`);
      const auditBefore = (await audit()).length;

      await db.exec(migration);
      const rows = Object.fromEntries((await db.query(`SELECT slug, ref, region, origin, version_origin, hosting, ring, status, removed_at
        FROM fleet_companies WHERE slug IN ('test', 'mena')`)).rows.map((row) => [row.slug, row]));
      expect(rows.mena).toMatchObject({ ref: 'dcxgqapdrcxsgflyucdh', status: 'removed', region: 'ap-south-1', hosting: 'wd-mena' });
      expect(rows.mena.removed_at).not.toBeNull();
      expect(rows.test).toMatchObject({ ref: 'rcuynkyurmclemfbccvj', region: 'me-central2', version_origin: 'https://test.app.wassel.re',
        origin: 'https://test.app.wassel.re', hosting: 'wd-test', ring: 'test', status: 'active', removed_at: null });
      const added = (await audit()).slice(auditBefore);
      expect(added).toEqual([
        { action: 'company_set_status', slug: 'mena', detail: { status: 'removed' } },
        { action: 'company_upsert', slug: 'test', detail: {
          slug: 'test',
          before: { region: 'ap-south-1', versionOrigin: 'https://wd-test-wassel1.vercel.app' },
          after: { region: 'me-central2', versionOrigin: 'https://test.app.wassel.re' },
        } },
      ]);
      const registry = (await queryAs('service_role', null, 'SELECT control_private.registry() AS r'))[0].r;
      expect(registry.companies.mena).toBeUndefined();
      expect(registry.companies.test).toMatchObject({ region: 'me-central2', versionOrigin: 'https://test.app.wassel.re' });

      await db.exec(migration);
      expect((await audit()).length).toBe(auditBefore + 2);
      const again = (await db.query(`SELECT slug, region, version_origin, status, removed_at FROM fleet_companies WHERE slug IN ('test', 'mena') ORDER BY slug`)).rows;
      expect(again.map((row) => [row.slug, row.region, row.version_origin, row.status])).toEqual([
        ['mena', 'ap-south-1', 'https://wd-mena-wassel1.vercel.app', 'removed'],
        ['test', 'me-central2', 'https://test.app.wassel.re', 'active'],
      ]);
      expect(again[0].removed_at).toEqual(rows.mena.removed_at);
    } finally {
      // fleet_audit is append-only, so its rows stay; the seeded companies go.
      await db.query(`DELETE FROM fleet_companies WHERE slug IN ('test', 'mena')`);
    }
  });
});
