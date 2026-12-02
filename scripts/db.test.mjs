import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertReadOnly, main, statements } from './db.mjs';
import { connect, parseTarget, settingFrom } from './fleet/lib/directDb.mjs';
import { runSql } from './fleet/lib/supabase.mjs';

const TARGET = 'wassel-wd-test/me-central2-a/wd-test-supabase/wd-test-db-password';

describe('the database target', () => {
  it('names a server in Dammam and its password secret', () => {
    expect(parseTarget(TARGET)).toEqual({ project: 'wassel-wd-test', zone: 'me-central2-a', instance: 'wd-test-supabase', secret: 'wd-test-db-password', user: 'postgres', database: 'postgres', port: 5432 });
    expect(parseTarget(`${TARGET}/postgres.test/postgres/6543`)).toMatchObject({ user: 'postgres.test', port: 6543 });
  });

  it('reads one setting from a secret that holds the stack\'s settings file', () => {
    expect(parseTarget('wassel-dammam-test-1130/me-central2-a/sandbox-supabase/sandbox-stack-env#POSTGRES_PASSWORD/postgres.sandbox').secret).toBe('sandbox-stack-env#POSTGRES_PASSWORD');
    const file = 'JWT_SECRET=x\r\n# POSTGRES_PASSWORD=commented\nPOSTGRES_PASSWORD="synthetic value"\nPOSTGRES_PORT=5432\n';
    expect(settingFrom(file, 'POSTGRES_PASSWORD')).toBe('synthetic value');
    expect(settingFrom(file, 'POSTGRES_PORT')).toBe('5432');
    expect(settingFrom(file, 'MISSING')).toBeNull();
    expect(() => parseTarget('wassel-wd-test/me-central2-a/vm/s#lower')).toThrow();
  });

  it.each(['', 'wassel-wd-test/me-central2-a/wd-test-supabase', 'wassel-wd-test/us-central1-a/wd-test-supabase/s', 'wassel-wd-test/asia-south1-a/vm/s',
    'wassel-wd-test/me-central2-a/vm&calc/s', 'wassel-wd-test/me-central2-a/vm/s x', 'Wassel/me-central2-a/vm/s', 'wassel-wd-test/me-central2-a/vm/s/user;drop'])(
    'refuses %j', (text) => { expect(() => parseTarget(text)).toThrow(); });
});

describe('reading only', () => {
  it('splits statements outside comments and quotes', () => {
    expect(statements("select ';'; -- ; not this\nselect $x$ ; $x$, \"a;b\" from t /* ; */").map(s => s.bare.split(/\s+/)[0])).toEqual(['select', 'select']);
  });

  it.each(['select 1', 'with x as (select 1) select * from x', 'show search_path', 'explain select 1', 'table records', 'values (1)', 'select 1; select 2'])('accepts %j', (sql) => {
    expect(() => assertReadOnly(sql)).not.toThrow();
  });

  it.each(['insert into t values (1)', 'update t set a = 1', 'delete from t', 'select 1; delete from t', 'commit', 'begin', 'set default_transaction_read_only = off',
    'reset all', 'do $$ begin delete from t; end $$', 'create table t (a int)', 'drop table t', 'grant all on t to anon', 'call p()', 'copy t to stdout', '', '  ; '])(
    'refuses %j', (sql) => { expect(() => assertReadOnly(sql)).toThrow(); });

  it('does not count a keyword inside a quote or a comment', () => {
    expect(() => assertReadOnly("select 'delete from t; commit'")).not.toThrow();
    expect(() => assertReadOnly('select 1 -- ; delete from t')).not.toThrow();
    expect(() => assertReadOnly('select 1 /* ; drop table t */')).not.toThrow();
  });
});

function harness(rows = [{ n: 1 }]) {
  const log = join(mkdtempSync(join(tmpdir(), 'db-tool-')), 'log.jsonl');
  const sent = [];
  const opened = [];
  const connectFn = vi.fn(async (target, options) => {
    opened.push({ target, options });
    return {
      query: async (sql) => { sent.push(sql); return [{ command: 'BEGIN', rowCount: null, rows: [] }, { command: 'SELECT', rowCount: rows.length, rows }, { command: 'ROLLBACK', rowCount: null, rows: [] }]; },
      close: async () => {},
    };
  });
  const out = [];
  const run = (args) => main(args, { env: { FLEET_DB_TARGET: TARGET, DB_TOOL_LOG: log }, connectFn, out: (line) => out.push(line), error: () => {}, readStdin: () => '' });
  const entries = () => readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  return { run, sent, opened, out, entries, connectFn };
}

describe('the database tool', () => {
  it('reads in a read-only transaction it rolls back, and logs the statement and its outcome', async () => {
    const h = harness();
    expect(await h.run(['--json', 'select 1 as n'])).toBe(0);
    expect(h.sent).toEqual(['BEGIN TRANSACTION READ ONLY;\nselect 1 as n;\nROLLBACK;']);
    expect(h.opened[0].options).toMatchObject({ readOnly: true, application: 'wassel-db-tool:read', statementTimeoutMs: 60000 });
    expect(JSON.parse(h.out[0])).toEqual([{ n: 1 }]);
    const [start, done] = h.entries();
    expect(start).toMatchObject({ event: 'start', mode: 'read', step: null, sql: 'select 1 as n', target: 'wassel-wd-test/me-central2-a/wd-test-supabase postgres@postgres:5432' });
    expect(done).toMatchObject({ event: 'done', id: start.id, statements: [{ command: 'SELECT', rowCount: 1 }] });
  });

  it('refuses a write without a named release step, before connecting', async () => {
    const h = harness();
    expect(await h.run(['delete from t'])).toBe(2);
    expect(await h.run(['--write', 'delete from t'])).toBe(2);
    expect(await h.run(['--step', 'r1', 'select 1'])).toBe(2);
    expect(h.connectFn).not.toHaveBeenCalled();
  });

  it('writes inside a named release step, as one transaction named in the database and the log', async () => {
    const h = harness();
    expect(await h.run(['--write', '--step', 'release-42:backfill', 'update t set a = 1'])).toBe(0);
    expect(h.sent).toEqual(['update t set a = 1']);
    expect(h.opened[0].options).toMatchObject({ readOnly: false, application: 'wassel-db-tool:release-42:backfill' });
    expect(h.entries()[0]).toMatchObject({ mode: 'write', step: 'release-42:backfill', sql: 'update t set a = 1' });
  });

  it('needs a target in Dammam', async () => {
    const out = await main(['select 1'], { env: { FLEET_DB_TARGET: 'p-roject/us-central1-a/vm/s' }, connectFn: vi.fn(), error: () => {}, readStdin: () => '' });
    expect(out).toBe(2);
  });
});

describe('the connection', () => {
  it('reads the password into the client only, and opens read-only sessions by default', async () => {
    const configs = [];
    class Client { constructor(config) { configs.push(config); } on() {} async connect() {} async query() { return { command: 'SELECT', rowCount: 0, rows: [] }; } async end() {} }
    const db = await connect(parseTarget(TARGET), { openTunnelFn: async () => ({ port: 15432, child: null }), readSecretFn: async () => 'synthetic-password', Client });
    expect(configs[0]).toMatchObject({ host: '127.0.0.1', port: 15432, user: 'postgres', password: 'synthetic-password', options: '-c default_transaction_read_only=on' });
    expect(await db.query('select 1')).toEqual([{ command: 'SELECT', rowCount: 0, rows: [] }]);
  });

  it('never repeats the password when the connection fails', async () => {
    class Client { on() {} async connect() { throw new Error('password authentication failed for user "postgres"'); } }
    const failure = connect(parseTarget(TARGET), { openTunnelFn: async () => ({ port: 1, child: null }), readSecretFn: async () => 'synthetic-password', Client });
    await expect(failure).rejects.toThrow('Could not connect to wassel-wd-test/me-central2-a/wd-test-supabase');
    await expect(failure).rejects.not.toThrow('synthetic-password');
  });

  it('sends a release over the direct connection only for the company it names', async () => {
    await expect(runSql('faketestproject00000', 'select 1', { FLEET_DB_TARGET: TARGET, FLEET_DB_REF: 'fakeothercompany0000' })).rejects.toThrow('not faketestproject00000');
    await expect(runSql('faketestproject00000', 'select 1', { FLEET_DB_TARGET: TARGET })).rejects.toThrow('set FLEET_DB_REF');
  });
});
