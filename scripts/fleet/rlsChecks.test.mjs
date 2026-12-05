import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkControlRoles, ensureRlsProblem, EXPOSED_SCHEMAS, openTables } from './lib/roles.mjs';

vi.mock('./lib/supabase.mjs', async (original) => ({ ...(await original()), runSql: vi.fn(async () => []) }));
vi.mock('./lib/apply.mjs', async (original) => ({
  ...(await original()),
  applyChain: vi.fn(async () => ({
    result: 'applied', applied: 1, matching: 1, pending: ['20990101000000_fixture.sql'], drift: [], warnings: [], stops: [],
    appliedNow: ['20990101000000_fixture.sql'], fingerprint: { digest: '0123456789abcdef0123', counts: {} },
  })),
}));

const CONTROL_ENSURE_RLS = readFileSync(new URL('../../control/supabase/migrations/20261205130000_ensure_rls_event_trigger.sql', import.meta.url), 'utf8');
let db;
const read = async (sql) => { const results = await db.exec(sql); return results.at(-1)?.rows ?? []; };

beforeAll(async () => {
  db = new PGlite();
  // Control's ensure_rls (PGlite runs event triggers): a new public table gets row security by itself, so the open
  // tables below have it switched off by hand.
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA control_private;');
  await db.exec(CONTROL_ENSURE_RLS);
  await db.exec(`
    CREATE SCHEMA graphql_public; CREATE SCHEMA app_private;
    CREATE TABLE public.closed_rls (id int, secret text);
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.closed_rls TO anon, authenticated;
    CREATE TABLE public.open_read (id int); ALTER TABLE public.open_read DISABLE ROW LEVEL SECURITY; GRANT SELECT ON public.open_read TO anon;
    CREATE TABLE public.open_write (id int); ALTER TABLE public.open_write DISABLE ROW LEVEL SECURITY;
    GRANT INSERT, DELETE ON public.open_write TO authenticated;
    CREATE TABLE public.open_columns (id int, secret text, note text); ALTER TABLE public.open_columns DISABLE ROW LEVEL SECURITY;
    GRANT SELECT (id, note) ON public.open_columns TO anon; GRANT UPDATE (note) ON public.open_columns TO authenticated;
    CREATE TABLE graphql_public.open_there (id int); GRANT UPDATE ON graphql_public.open_there TO authenticated;
    CREATE TABLE public.no_grants (id int); ALTER TABLE public.no_grants DISABLE ROW LEVEL SECURITY; REVOKE ALL ON public.no_grants FROM PUBLIC;
    CREATE TABLE app_private.not_exposed (id int); GRANT ALL ON app_private.not_exposed TO anon, authenticated;
    CREATE VIEW public.owner_view AS SELECT id FROM public.closed_rls; GRANT SELECT ON public.owner_view TO anon;
    CREATE VIEW public.invoker_view WITH (security_invoker = true) AS SELECT id FROM public.closed_rls;
    GRANT SELECT ON public.invoker_view TO anon;
    CREATE MATERIALIZED VIEW public.summary AS SELECT count(*) AS n FROM public.closed_rls; GRANT SELECT ON public.summary TO authenticated;
  `);
});
afterAll(async () => { await db?.close(); });

describe('what clients reach without row security', () => {
  it('covers tables (whole and by column), owner views and materialized views in every exposed schema', async () => {
    expect(EXPOSED_SCHEMAS).toEqual(['public', 'graphql_public']);
    expect(await openTables(read)).toEqual([
      { name: 'graphql_public.open_there', kind: 'table', grants: 'authenticated:UPDATE' },
      { name: 'public.open_columns', kind: 'table', grants: 'anon:SELECT(id,note) authenticated:UPDATE(note)' },
      { name: 'public.open_read', kind: 'table', grants: 'anon:SELECT' },
      { name: 'public.open_write', kind: 'table', grants: 'authenticated:DELETE authenticated:INSERT' },
      { name: 'public.owner_view', kind: 'view running as its owner', grants: 'anon:SELECT' },
      { name: 'public.summary', kind: 'materialized view', grants: 'authenticated:SELECT' },
    ]);
  });

  it("is half of Control's check, and passes once everything is closed", async () => {
    const failing = await checkControlRoles(read);
    expect(failing.passed).toBe(1);
    expect(failing.failed).toEqual(['open without row security: graphql_public.open_there (authenticated:UPDATE), '
      + 'public.open_columns (anon:SELECT(id,note) authenticated:UPDATE(note)), public.open_read (anon:SELECT), '
      + 'public.open_write (authenticated:DELETE authenticated:INSERT), public.owner_view [view running as its owner] (anon:SELECT), '
      + 'public.summary [materialized view] (authenticated:SELECT)']);
    await db.exec(`ALTER TABLE public.open_read ENABLE ROW LEVEL SECURITY; ALTER TABLE public.open_write ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.open_columns ENABLE ROW LEVEL SECURITY; ALTER TABLE graphql_public.open_there ENABLE ROW LEVEL SECURITY;
      ALTER VIEW public.owner_view SET (security_invoker = on); REVOKE SELECT ON public.summary FROM authenticated;`);
    expect(await checkControlRoles(read)).toEqual({ passed: 2, failed: [], notes: ['Control: open tables and ensure_rls'] });
  });

  it('refuses a schema name it would have to quote', async () => {
    await expect(openTables(read, ["public'; DROP TABLE x; --"])).rejects.toThrow(/not a schema name/);
  });
});

describe('the ensure_rls trigger check', () => {
  const FN = 'control_private.rls_auto_enable()';

  it('fails a disabled trigger, a missing one and one calling another function', async () => {
    expect(await ensureRlsProblem(read, FN)).toBeNull();
    await db.exec('ALTER EVENT TRIGGER ensure_rls DISABLE');
    expect(await ensureRlsProblem(read, FN)).toBe('ensure_rls is disabled (evtenabled D)');
    expect((await checkControlRoles(read)).failed).toEqual(['ensure_rls is disabled (evtenabled D)']);
    await db.exec('ALTER EVENT TRIGGER ensure_rls ENABLE ALWAYS');
    expect(await ensureRlsProblem(read, FN)).toBeNull();

    await db.exec('DROP EVENT TRIGGER ensure_rls');
    expect(await ensureRlsProblem(read, FN)).toMatch(/^ensure_rls is missing/);
    await db.exec(`CREATE FUNCTION control_private.other() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN END $$;
      CREATE EVENT TRIGGER ensure_rls ON ddl_command_end EXECUTE FUNCTION control_private.other();`);
    expect(await ensureRlsProblem(read, FN)).toBe(`ensure_rls does not call ${FN}`);
    await db.exec('DROP EVENT TRIGGER ensure_rls; DROP FUNCTION control_private.other();');
    await db.exec(CONTROL_ENSURE_RLS);
    expect(await ensureRlsProblem(read, FN)).toBeNull();
  });

  it('refuses a function name it would have to quote', async () => {
    await expect(ensureRlsProblem(read, "x'); DROP TABLE y; --")).rejects.toThrow(/not a function signature/);
  });
});

describe('apply-chain runs the role checks after a release', () => {
  const quiet = () => ({ out: vi.fn(), error: vi.fn() });
  const args = ['--ref', 'fakelocalproject0000', '--release', 'fixture-release'];

  it('reads only, and ends with 0 when they pass', async () => {
    const { main } = await import('./apply-chain.mjs');
    const { runSql } = await import('./lib/supabase.mjs');
    let seen = null;
    const rolesCheck = vi.fn(async (readOnlyRead) => { await readOnlyRead('SELECT 1'); seen = runSql.mock.calls.at(-1); return { passed: 2, failed: [], notes: ['fixture'] }; });
    expect(await main(args, { chain: [], accepted: [], sha: 'fixture', rolesCheck, ...quiet() })).toBe(0);
    expect(rolesCheck).toHaveBeenCalledTimes(1);
    expect(seen[0]).toBe('fakelocalproject0000');
    expect(seen[1]).toMatch(/^SET LOCAL transaction_read_only = on;\nSELECT 1$/);
  });

  it('ends with 4, and says the release is applied, when they fail; the JSON line carries the result', async () => {
    const { main } = await import('./apply-chain.mjs');
    const io = quiet();
    const roles = { passed: 0, failed: ['open without row security: public.x (anon:SELECT)'], notes: [] };
    expect(await main([...args, '--json'], { chain: [], accepted: [], sha: 'fixture', rolesCheck: async () => roles, ...io })).toBe(4);
    expect(io.error.mock.calls.flat().join('\n')).toMatch(/ROLE CHECK FAILED: open without row security: public\.x[\s\S]*release is applied/);
    expect(JSON.parse(io.out.mock.calls.at(-1)[0]).roles).toEqual(roles);
  });

  it('ends with 4 too when the check itself throws', async () => {
    const { main } = await import('./apply-chain.mjs');
    const io = quiet();
    const rolesCheck = async () => { throw new Error('connection lost'); };
    expect(await main(args, { chain: [], accepted: [], sha: 'fixture', rolesCheck, ...io })).toBe(4);
    expect(io.error.mock.calls.flat().join('\n')).toMatch(/ROLE CHECK FAILED: the role checks could not run: connection lost[\s\S]*release is applied/);
  });

  it("picks Control's check by ref when the caller passes none", async () => {
    const { main } = await import('./apply-chain.mjs');
    const { readControlBinding } = await import('./lib/controlBinding.mjs');
    const { runSql } = await import('./lib/supabase.mjs');
    runSql.mockClear();
    await main(['--ref', readControlBinding().ref, '--release', 'fixture-release'], { chain: [], accepted: [], sha: 'fixture', ...quiet() });
    const sent = runSql.mock.calls.map(([, sql]) => sql).join('\n');
    expect(sent).toMatch(/control_private\.rls_auto_enable\(\)/);
    expect(sent).not.toMatch(/public\.records/);
  });
});
