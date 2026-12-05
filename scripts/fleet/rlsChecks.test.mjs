import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkControlRoles, EXPOSED_SCHEMAS, openTables } from './lib/roles.mjs';

vi.mock('./lib/supabase.mjs', async (original) => ({ ...(await original()), runSql: vi.fn(async () => []) }));
vi.mock('./lib/apply.mjs', async (original) => ({
  ...(await original()),
  applyChain: vi.fn(async () => ({
    result: 'applied', applied: 1, matching: 1, pending: ['20990101000000_fixture.sql'], drift: [], warnings: [], stops: [],
    appliedNow: ['20990101000000_fixture.sql'], fingerprint: { digest: '0123456789abcdef0123', counts: {} },
  })),
}));

let db;
const read = async (sql) => { const results = await db.exec(sql); return results.at(-1)?.rows ?? []; };

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA graphql_public; CREATE SCHEMA app_private;
    CREATE TABLE public.closed_rls (id int); ALTER TABLE public.closed_rls ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.closed_rls TO anon, authenticated;
    CREATE TABLE public.open_read (id int); GRANT SELECT ON public.open_read TO anon;
    CREATE TABLE public.open_write (id int); GRANT INSERT, DELETE ON public.open_write TO authenticated;
    CREATE TABLE graphql_public.open_there (id int); GRANT UPDATE ON graphql_public.open_there TO authenticated;
    CREATE TABLE public.no_grants (id int); REVOKE ALL ON public.no_grants FROM PUBLIC;
    CREATE TABLE app_private.not_exposed (id int); GRANT ALL ON app_private.not_exposed TO anon, authenticated;
  `);
});
afterAll(async () => { await db?.close(); });

describe('tables open to clients without row security', () => {
  it('covers reads and writes in every exposed schema, with the grants that open them', async () => {
    expect(EXPOSED_SCHEMAS).toEqual(['public', 'graphql_public']);
    expect(await openTables(read)).toEqual([
      { name: 'graphql_public.open_there', grants: 'authenticated:UPDATE' },
      { name: 'public.open_read', grants: 'anon:SELECT' },
      { name: 'public.open_write', grants: 'authenticated:DELETE authenticated:INSERT' },
    ]);
  });

  it("is Control's whole check, and passes once the tables are closed", async () => {
    const failing = await checkControlRoles(read);
    expect(failing.passed).toBe(0);
    expect(failing.failed).toEqual(['tables open without row security: graphql_public.open_there (authenticated:UPDATE), public.open_read (anon:SELECT), public.open_write (authenticated:DELETE authenticated:INSERT)']);
    await db.exec('ALTER TABLE public.open_read ENABLE ROW LEVEL SECURITY; ALTER TABLE public.open_write ENABLE ROW LEVEL SECURITY; ALTER TABLE graphql_public.open_there ENABLE ROW LEVEL SECURITY;');
    expect(await checkControlRoles(read)).toEqual({ passed: 1, failed: [], notes: ['Control: open tables only'] });
  });

  it('refuses a schema name it would have to quote', async () => {
    await expect(openTables(read, ["public'; DROP TABLE x; --"])).rejects.toThrow(/not a schema name/);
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

  it('ends with 4, and says the release is applied, when they fail', async () => {
    const { main } = await import('./apply-chain.mjs');
    const io = quiet();
    const rolesCheck = async () => ({ passed: 0, failed: ['tables open without row security: public.x (anon:SELECT)'], notes: [] });
    expect(await main(args, { chain: [], accepted: [], sha: 'fixture', rolesCheck, ...io })).toBe(4);
    expect(io.error.mock.calls.flat().join('\n')).toMatch(/ROLE CHECK FAILED: tables open without row security: public\.x[\s\S]*release is applied/);
  });
});
