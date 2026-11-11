/**
 * Offline checks for destructive SQL detection, temporary objects and reviewed exceptions.
 * Every schema and migration in these tests is synthetic.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { breakingStatements, checkCompatibility } from './lib/compat.mjs';

const SINCE = '20261111171000';
const dirs = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });

function runChecker(mode) {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-compat-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'supabase/migrations'), { recursive: true });
  mkdirSync(join(dir, 'scripts/fleet'), { recursive: true });
  writeFileSync(join(dir, 'scripts/fleet/accepted-breaking.json'), JSON.stringify({ since: SINCE, ...(mode ? { mode } : {}), accepted: [] }));
  writeFileSync(join(dir, 'supabase/migrations/20261111171001_remove_old_clients.sql'), 'DROP TABLE public.old_clients;\n');
  const script = fileURLToPath(new URL('./check-compat.mjs', import.meta.url));
  return spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
}

describe('breakingStatements', () => {
  it.each([
    ['DROP TABLE public.clients;', 'drop_table', 'public.clients'],
    ['ALTER TABLE public.clients DROP COLUMN legacy_name;', 'drop_column', 'public.clients.legacy_name'],
    ['ALTER TABLE public.clients RENAME TO buyers;', 'rename_table', 'public.clients'],
    ['ALTER TABLE public.clients RENAME COLUMN legacy_name TO display_name;', 'rename_column', 'public.clients.legacy_name'],
    ['ALTER TABLE public.clients ALTER COLUMN legacy_name TYPE text;', 'alter_column_type', 'public.clients.legacy_name'],
    ['ALTER TABLE public.clients ALTER COLUMN legacy_name SET DATA TYPE text;', 'alter_column_type', 'public.clients.legacy_name'],
    ['DROP FUNCTION public.old_client(integer);', 'drop_function', 'public.old_client'],
    ['DROP VIEW public.old_clients;', 'drop_view', 'public.old_clients'],
    ['DROP SCHEMA old_workspace;', 'drop_schema', 'old_workspace'],
    ['DROP TYPE public.old_status;', 'drop_type', 'public.old_status'],
  ])('%s', (sql, kind, object) => {
    expect(breakingStatements(sql)).toEqual([{ kind, object, line: 1 }]);
  });

  it('ignores comments, quoted strings and dollar-quoted function bodies', () => {
    const sql = `
-- DROP TABLE public.commented;
/* DROP VIEW public.blocked;
   ALTER TABLE public.blocked DROP COLUMN name; */
SELECT 'DROP FUNCTION public.in_a_string()';
CREATE FUNCTION public.body_example() RETURNS void LANGUAGE plpgsql AS $body$
BEGIN
  DROP TABLE public.in_a_body;
  PERFORM 'DROP TYPE public.in_a_body_string';
END;
$body$;
`;
    expect(breakingStatements(sql)).toEqual([]);
  });

  it('reports the original line after masked multiline content', () => {
    const sql = '-- heading\n/* another\nline */\nDROP TABLE public.old;';
    expect(breakingStatements(sql)).toEqual([{ kind: 'drop_table', object: 'public.old', line: 4 }]);
  });

  it('allows a file to create and drop its own temporary object', () => {
    const sql = `
CREATE TEMP TABLE migration_scratch(id integer);
DROP TABLE IF EXISTS migration_scratch;
CREATE TYPE migration_status AS ENUM ('new', 'old');
DROP TYPE IF EXISTS migration_status;
`;
    expect(breakingStatements(sql)).toEqual([]);
  });

  it('does not flag trigger, policy or index cleanup', () => {
    expect(breakingStatements(`
DROP TRIGGER old_trigger ON public.clients;
DROP POLICY old_policy ON public.clients;
DROP INDEX public.old_index;
`)).toEqual([]);
  });

  it('marks a dropped and immediately recreated function for review', () => {
    const sql = `
DROP FUNCTION public.client_count(integer);
CREATE OR REPLACE FUNCTION public.client_count(text) RETURNS integer LANGUAGE sql AS $$SELECT 0$$;
`;
    expect(breakingStatements(sql)).toEqual([{ kind: 'replace_function', object: 'public.client_count', line: 2 }]);
  });

  it('keeps a drop when the next function has another name', () => {
    const sql = 'DROP FUNCTION public.old_name(); CREATE FUNCTION public.new_name() RETURNS void LANGUAGE sql AS $$SELECT NULL::void$$;';
    expect(breakingStatements(sql)).toEqual([{ kind: 'drop_function', object: 'public.old_name', line: 1 }]);
  });
});

describe('checkCompatibility', () => {
  const file = '20261111171001_remove_old_clients.sql';
  const chain = [{ file, sql: 'DROP TABLE public.old_clients;' }];

  it('fails a flagged new file without an accepted line and passes with one', () => {
    expect(checkCompatibility(chain, { since: SINCE })).toEqual({
      checked: 1,
      problems: [{ file, kind: 'drop_table', object: 'public.old_clients', line: 1 }],
    });
    const accepted = [{
      file,
      object: 'public.old_clients',
      stoppedUsingIn: 'synthetic-release-1',
      why: 'Synthetic callers no longer read this table.',
    }];
    expect(checkCompatibility(chain, { since: SINCE, accepted })).toEqual({ checked: 1, problems: [] });
  });

  it('skips files at or below the baseline', () => {
    const oldFiles = [
      { file: '20261111171000_at_baseline.sql', sql: 'DROP TABLE public.old_one;' },
      { file: '20261111170900_before_baseline.sql', sql: 'DROP VIEW public.old_two;' },
    ];
    expect(checkCompatibility(oldFiles, { since: SINCE })).toEqual({ checked: 0, problems: [] });
  });
});

describe('check-compat modes', () => {
  it('prints warnings and exits successfully in warn mode', () => {
    const run = runChecker('warn');
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
    const output = run.stdout.trim().split('\n');
    expect(output[0]).toBe('migration compat (warning): 20261111171001_remove_old_clients.sql:1 drop_table public.old_clients needs a line in scripts/fleet/accepted-breaking.json');
    expect(output.at(-1)).toBe('migration compat (warning): to make it fail, the owner switches to "mode": "enforce" in scripts/fleet/accepted-breaking.json');
  });

  it.each(['enforce', undefined])('prints a problem and fails with mode %s', (mode) => {
    const run = runChecker(mode);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr.trim()).toBe('migration compat: 20261111171001_remove_old_clients.sql:1 drop_table public.old_clients needs a line in scripts/fleet/accepted-breaking.json');
  });
});
