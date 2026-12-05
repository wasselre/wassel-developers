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

  it('passes both current chains', () => {
    expect(checkNewTablesRls(readChain())).toEqual([]);
    expect(checkNewTablesRls(readChain(CONTROL_MIGRATIONS_DIR))).toEqual([]);
  });
});
