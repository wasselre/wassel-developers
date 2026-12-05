import { describe, expect, it } from 'vitest';
import { CONTROL_MIGRATIONS_DIR, checkMigrationData, checkNewTablesRls, NEW_MIGRATION_CUTOFF, outsideFunctionBodies, RLS_RULE_AFTER } from './check-chain.mjs';
import { readChain } from './lib/chain.mjs';

const migration = (sql, version = '20261112050000') => ({ file: `${version}_fixture.sql`, version, sql });

describe('business data in new migrations', () => {
  it('ignores every file at or before the deterministic cut-off', () => {
    const sql = 'INSERT INTO public.clients VALUES (1);\nUPDATE public.records SET data = null;\nDELETE FROM public.chat_messages;';
    expect(checkMigrationData([migration(sql, NEW_MIGRATION_CUTOFF)], [])).toEqual([]);
    expect(checkMigrationData([migration(sql, '20261111170959')], [])).toEqual([]);
  });

  it('allows the catalogue, settings and seed tables named by the contract', () => {
    const tables = [
      'app_permission_catalog', 'app_workspace_kinds', 'app_modules', 'app_entitlements',
      'app_feature_settings', 'app_feature_catalog', 'app_feature_kinds', 'app_feature_types', 'app_price_list',
    ];
    const sql = tables.map((table, index) => `INSERT INTO ${index % 2 ? `public."${table}"` : table} VALUES (${index});`).join('\n');
    expect(checkMigrationData([migration(sql)], [])).toEqual([]);
  });

  it('accepts the module entitlement migration and its reviewed seed log exception', () => {
    const sql = [
      'INSERT INTO public.app_modules VALUES (1);',
      'INSERT INTO public.app_entitlements VALUES (1);',
      'INSERT INTO public.app_entitlement_log VALUES (1);',
    ].join('\n');
    expect(checkMigrationData([migration(sql)])).toEqual([]);
    expect(checkMigrationData([migration(sql)], [])[0]).toMatch(/20261112050000_fixture\.sql:3 .*public\.app_entitlement_log/);
  });

  it('names the file, original line and table for inserts, updates and deletes', () => {
    const sql = [
      'SELECT 1;',
      'INSERT INTO public.clients VALUES (1);',
      'UPDATE "public"."records" SET data = null;',
      'DELETE FROM ONLY public.chat_messages;',
      'INSERT INTO app_private.audit_log VALUES (1);',
      'INSERT INTO other.clients VALUES (1);',
    ].join('\n');
    const problems = checkMigrationData([migration(sql)], []);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatch(/20261112050000_fixture\.sql:2 INSERT INTO writes business table public\.clients/);
    expect(problems[1]).toMatch(/20261112050000_fixture\.sql:3 UPDATE writes business table public\.records/);
    expect(problems[2]).toMatch(/20261112050000_fixture\.sql:4 DELETE FROM writes business table public\.chat_messages/);
  });

  it('skips dollar-quoted function bodies, comments and strings without losing later writes', () => {
    const sql = [
      'CREATE FUNCTION public.seed() RETURNS void LANGUAGE plpgsql AS $fn$',
      'BEGIN',
      '  INSERT INTO public.clients VALUES (1);',
      '  UPDATE public.records SET data = null;',
      '  DELETE FROM public.chat_messages;',
      'END',
      '$fn$;',
      '-- INSERT INTO public.units VALUES (1);',
      "SELECT 'UPDATE public.reservations SET held = true';",
      'DO $$ BEGIN DELETE FROM public.deals; END $$;',
      '/* DELETE FROM public.brokers; */',
      'INSERT INTO public.collections VALUES (1);',
    ].join('\n');
    expect(outsideFunctionBodies(sql).split('\n')).toHaveLength(sql.split('\n').length);
    const problems = checkMigrationData([migration(sql)], []);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/fixture\.sql:12 .*public\.collections/);
  });

  it('does not mistake trigger events, conflict updates or privilege grants for table targets', () => {
    const sql = [
      'CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON public.app_entitlement_log FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();',
      'CREATE TRIGGER before_change BEFORE UPDATE OF data ON public.records FOR EACH ROW EXECUTE FUNCTION app_private.keep_version();',
      'INSERT INTO public.app_modules VALUES (1) ON CONFLICT (key) DO UPDATE SET name_en = EXCLUDED.name_en;',
      'GRANT SELECT, INSERT, UPDATE ON TABLE public.app_ai_bill_difference_overrides TO service_role;',
    ].join('\n');
    expect(checkMigrationData([migration(sql)], [])).toEqual([]);
  });

  it('requires a reason for a table-specific exception', () => {
    const file = migration('INSERT INTO public.clients VALUES (1);');
    expect(checkMigrationData([file], [{ table: 'clients', reason: 'reviewed synthetic catalogue conversion' }])).toEqual([]);
    expect(checkMigrationData([file], [{ table: 'clients', reason: '' }])).toHaveLength(1);
  });

  it('passes the current migration chain', () => {
    expect(checkMigrationData(readChain())).toEqual([]);
  });
});

describe('row security on new tables', () => {
  const after = '20261205130000';
  it('flags a public table created without row security in the same file, named or unqualified', () => {
    const sql = 'CREATE TABLE public.open_one (id int);\nCREATE TABLE IF NOT EXISTS "open_two" (id int);\nCREATE UNLOGGED TABLE public.open_three AS SELECT 1;';
    expect(checkNewTablesRls([migration(sql, after)])).toEqual([
      `${after}_fixture.sql:1 creates public.open_one without ALTER TABLE public.open_one ENABLE ROW LEVEL SECURITY in the same file`,
      `${after}_fixture.sql:2 creates public.open_two without ALTER TABLE public.open_two ENABLE ROW LEVEL SECURITY in the same file`,
      `${after}_fixture.sql:3 creates public.open_three without ALTER TABLE public.open_three ENABLE ROW LEVEL SECURITY in the same file`,
    ]);
  });

  it('accepts a table that turns it on, any spelling, and ignores other schemas, temporary tables and older files', () => {
    const sql = ['CREATE TABLE public.closed_one (id int);', 'ALTER TABLE ONLY "public"."closed_one" enable row level security;',
      'CREATE TABLE closed_two (id int);', 'ALTER TABLE IF EXISTS closed_two ENABLE ROW LEVEL SECURITY;',
      'CREATE TABLE app_private.inside (id int);', 'CREATE TEMP TABLE scratch (id int);',
      "-- CREATE TABLE public.in_a_comment (id int);", "DO $$ BEGIN EXECUTE 'CREATE TABLE public.in_a_body (id int)'; END $$;"].join('\n');
    expect(checkNewTablesRls([migration(sql, after)])).toEqual([]);
    expect(checkNewTablesRls([migration('CREATE TABLE public.old (id int);', RLS_RULE_AFTER)])).toEqual([]);
  });

  it('does not count row security turned on for another table', () => {
    const sql = 'CREATE TABLE public.alpha (id int);\nALTER TABLE public.alpha_log ENABLE ROW LEVEL SECURITY;';
    expect(checkNewTablesRls([migration(sql, after)])).toHaveLength(1);
  });

  it('reads names exactly: quoted Arabic or dashed names, and "Foo" is not foo', () => {
    const fine = ['CREATE TABLE public."عملاء" (id int);', 'ALTER TABLE public."عملاء" ENABLE ROW LEVEL SECURITY;',
      'CREATE TABLE "my-table" (id int);', 'ALTER TABLE ONLY public."my-table" ENABLE ROW LEVEL SECURITY;',
      'CREATE TABLE عقود (id int);', 'ALTER TABLE عقود ENABLE ROW LEVEL SECURITY;'].join('\n');
    expect(checkNewTablesRls([migration(fine, after)])).toEqual([]);
    expect(checkNewTablesRls([migration('CREATE TABLE "Foo" (id int);\nALTER TABLE foo ENABLE ROW LEVEL SECURITY;', after)])).toEqual([
      `${after}_fixture.sql:1 creates public."Foo" without ALTER TABLE public."Foo" ENABLE ROW LEVEL SECURITY in the same file`,
    ]);
  });

  it('accepts row security turned on among other actions of one ALTER, and follows a rename', () => {
    const sql = ['CREATE TABLE public.many (id int);', 'ALTER TABLE public.many ADD COLUMN note text, ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;',
      'CREATE TABLE public.draft (id int);', 'ALTER TABLE public.draft RENAME TO final;', 'ALTER TABLE public.final ENABLE ROW LEVEL SECURITY;'].join('\n');
    expect(checkNewTablesRls([migration(sql, after)])).toEqual([]);
  });

  it('counts SELECT … INTO, and refuses row security turned off or a table moved into public', () => {
    const sql = ['SELECT 1 AS x INTO public.made_by_select;', 'SELECT 1 AS x INTO TEMP scratch;',
      'CREATE TABLE public.flip (id int);', 'ALTER TABLE public.flip ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE public.flip DISABLE ROW LEVEL SECURITY;',
      'ALTER TABLE app_private.hidden SET SCHEMA public;', 'ALTER TABLE public.older DISABLE ROW LEVEL SECURITY;'].join('\n');
    expect(checkNewTablesRls([migration(sql, after)])).toEqual([
      `${after}_fixture.sql:5 turns row security off on public.flip; a new file may not (DISABLE ROW LEVEL SECURITY)`,
      `${after}_fixture.sql:6 moves app_private.hidden into public with SET SCHEMA; create it there with row security on instead`,
      `${after}_fixture.sql:7 turns row security off on public.older; a new file may not (DISABLE ROW LEVEL SECURITY)`,
      `${after}_fixture.sql:1 creates public.made_by_select without ALTER TABLE public.made_by_select ENABLE ROW LEVEL SECURITY in the same file`,
      `${after}_fixture.sql:3 creates public.flip without ALTER TABLE public.flip ENABLE ROW LEVEL SECURITY in the same file`,
    ]);
  });

  it('stops apply-chain (both chains) before anything is applied', async () => {
    const { checkCompanyRows } = await import('./lib/apply.mjs');
    const file = { ...migration('CREATE TABLE public.open_one (id int);', after), sha256: 'fixture' };
    const check = checkCompanyRows({ stateRows: [{ tables: 0, ledger: false, moved: false }], appliedRows: [], chain: [file], ref: 'fakelocalproject0000' });
    expect(check.stops).toContain(`${after}_fixture.sql:1 creates public.open_one without ALTER TABLE public.open_one ENABLE ROW LEVEL SECURITY in the same file`);
  });

  it('passes both current chains', () => {
    expect(checkNewTablesRls(readChain())).toEqual([]);
    expect(checkNewTablesRls(readChain(CONTROL_MIGRATIONS_DIR))).toEqual([]);
  });
});
