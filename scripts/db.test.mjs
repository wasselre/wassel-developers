import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertReadOnly, main, statements } from './db.mjs';
import { checkIdentity, connect, IDENTITY_EXISTS_SQL, IDENTITY_SQL, parseTarget, settingFrom, tunnelArgs } from './fleet/lib/directDb.mjs';
import { PGlite } from '@electric-sql/pglite';
import { directTargets, runSql } from './fleet/lib/supabase.mjs';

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

describe('the tunnel command', () => {
  const target = parseTarget(`${TARGET}/postgres.test/postgres/5432`);

  it('gives gcloud a command, so Windows runs plink (no window) instead of putty, and forwards one local port', () => {
    expect(tunnelArgs(target, 61234)).toEqual([
      'compute', 'ssh', 'wd-test-supabase', '--zone=me-central2-a', '--project=wassel-wd-test', '--tunnel-through-iap', '--quiet',
      '--strict-host-key-checking=no', '--command=true', '--', '-N', '-L', '127.0.0.1:61234:127.0.0.1:5432',
    ]);
  });

  it('keeps every argument free of what the Windows shell would read', () => {
    for (const arg of [...tunnelArgs(target, 61234), ...tunnelArgs(target, 61234, true)]) expect(arg).not.toMatch(/["&|<>^%!\s]/);
  });

  it('with FLEET_DB_TUNNEL=port, uses IAP straight to the database port', () => {
    expect(tunnelArgs(target, 61234, true)).toEqual([
      'compute', 'start-iap-tunnel', 'wd-test-supabase', '5432', '--local-host-port=127.0.0.1:61234', '--zone=me-central2-a', '--project=wassel-wd-test',
    ]);
  });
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

  // The two strings the review showed the earlier reader taking for one SELECT.
  it.each([
    'select 1 /* /* */ -- */ ; commit; begin read write; delete from public.records; commit; select 2',
    'select 1 as a$x$; commit; begin read write; delete from t; commit; select 1 as b$x$',
  ])('reads nested comments and $ in names as Postgres does, so %j is refused', (sql) => {
    expect(() => assertReadOnly(sql)).toThrow('not a reading statement');
  });

  it('keeps a trailing comment inside its own statement', () => {
    expect(statements('select count(*) from public.records -- live rows').map(s => s.text)).toEqual(['select count(*) from public.records -- live rows']);
  });
});

function harness({ rows = [{ n: 1 }], identity = ['faketestproject00000'] } = {}) {
  const log = join(mkdtempSync(join(tmpdir(), 'db-tool-')), 'log.jsonl');
  const sent = [];
  const opened = [];
  const connectFn = vi.fn(async (target, options) => {
    opened.push({ target, options });
    if (options.expectRef && (identity.length !== 1 || identity[0] !== options.expectRef)) {
      throw new Error(`This database is bound to ${identity.join(', ') || 'no company'}, not ${options.expectRef}: refusing to use it.`);
    }
    return {
      identity: async () => identity,
      one: async (sql) => {
        sent.push(['one', sql]);
        return /^select/i.test(sql) ? { command: 'SELECT', rowCount: rows.length, rows } : { command: sql.split(' ')[0].toUpperCase(), rowCount: null, rows: [] };
      },
      query: async (sql) => { sent.push(['text', sql]); return [{ command: 'UPDATE', rowCount: 0, rows: [] }]; },
      close: async () => {},
    };
  });
  const out = [];
  const run = (args) => main(args, { env: { DB_TOOL_TARGET: TARGET, DB_TOOL_LOG: log }, connectFn, out: (line) => out.push(line), error: () => {}, readStdin: () => '' });
  const entries = () => readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  return { run, sent, opened, out, entries, connectFn };
}

const WRITE = ['--write', '--step', 'release-42:backfill', '--ref', 'faketestproject00000', '--confirm-target', 'wassel-wd-test'];

describe('the database tool', () => {
  it('reads each statement alone inside a read-only transaction it rolls back, and logs it', async () => {
    const h = harness();
    expect(await h.run(['--json', 'select 1 as n; select 2 as n'])).toBe(0);
    expect(h.sent).toEqual([['one', 'BEGIN TRANSACTION READ ONLY'], ['one', 'select 1 as n'], ['one', 'select 2 as n'], ['one', 'ROLLBACK']]);
    expect(h.opened[0].options).toMatchObject({ readOnly: true, application: 'wassel-db-tool:read', statementTimeoutMs: 60000, expectRef: null });
    const [start, done] = h.entries();
    expect(start).toMatchObject({ event: 'start', mode: 'read', step: null, sql: 'select 1 as n; select 2 as n', target: 'wassel-wd-test/me-central2-a/wd-test-supabase postgres@postgres:5432' });
    expect(done).toMatchObject({ event: 'done', id: start.id, identity: ['faketestproject00000'] });
  });

  it('never takes the releases\' FLEET_DB_TARGET', async () => {
    expect(await main(['select 1'], { env: { FLEET_DB_TARGET: TARGET }, connectFn: vi.fn(), error: () => {}, readStdin: () => '' })).toBe(2);
  });

  it.each([
    [['--write', 'delete from t'], 'no step'],
    [['--write', '--step', 'release-42:backfill', 'delete from t'], 'no ref'],
    [['--write', '--step', 'release-42:backfill', '--ref', 'faketestproject00000', 'delete from t'], 'no confirmation'],
    [['--write', '--step', 'release-42:backfill', '--ref', 'faketestproject00000', '--confirm-target', 'wassel-wd-control', 'delete from t'], 'the wrong project'],
    [['--write', '--step', 'backfill', '--ref', 'faketestproject00000', '--confirm-target', 'wassel-wd-test', 'delete from t'], 'a step without its release'],
    [['delete from t'], 'reading'],
    [['--step', 'release-42:backfill', 'select 1'], 'a step without --write'],
  ])('refuses %j (%s) before connecting', async (args) => {
    const h = harness();
    expect(await h.run(args)).toBe(2);
    expect(h.connectFn).not.toHaveBeenCalled();
  });

  it('writes only to the company the database proves it is, as one transaction named in the database and the log', async () => {
    const h = harness();
    expect(await h.run([...WRITE, 'update t set a = 1'])).toBe(0);
    expect(h.sent).toEqual([['text', 'update t set a = 1']]);
    expect(h.opened[0].options).toMatchObject({ readOnly: false, application: 'wassel-db-tool:release-42:backfill', expectRef: 'faketestproject00000' });
    expect(h.entries()[0]).toMatchObject({ mode: 'write', step: 'release-42:backfill', ref: 'faketestproject00000', sql: 'update t set a = 1' });
    const elsewhere = harness({ identity: ['fakeothercompany0000'] });
    expect(await elsewhere.run([...WRITE, 'update t set a = 1'])).toBe(1);
    expect(elsewhere.sent).toEqual([]);
    expect(elsewhere.entries()[1]).toMatchObject({ event: 'failed', error: expect.stringContaining('bound to fakeothercompany0000') });
  });

  it('needs a target in Dammam', async () => {
    expect(await main(['select 1'], { env: { DB_TOOL_TARGET: 'p-roject/us-central1-a/vm/s' }, connectFn: vi.fn(), error: () => {}, readStdin: () => '' })).toBe(2);
  });
});

describe('the connection', () => {
  let identity = ['faketestproject00000'];
  let last;
  class FakeClient {
    constructor(config) { this.config = config; last = this; }
    on() {}
    async connect() {}
    async query(q) {
      const text = typeof q === 'string' ? q : q.text;
      if (text.includes('to_regclass')) return { command: 'SELECT', rowCount: 1, rows: [{ bound: identity.length > 0 }] };
      return text.includes('FROM fleet.identity') ? { command: 'SELECT', rowCount: 1, rows: [{ refs: identity }] } : { command: 'SELECT', rowCount: 0, rows: [] };
    }
    async end() {}
  }
  const open = (options) => connect(parseTarget(TARGET), { openTunnelFn: async () => ({ port: 15432, child: null }), readSecretFn: async () => 'synthetic-password', Client: FakeClient, ...options });

  it('reads the password into the client only, and opens read-only sessions by default', async () => {
    const db = await open();
    expect(last.config).toMatchObject({ host: '127.0.0.1', port: 15432, user: 'postgres', password: 'synthetic-password', options: '-c default_transaction_read_only=on' });
    expect(await db.query('select 1')).toEqual([{ command: 'SELECT', rowCount: 0, rows: [] }]);
  });

  it('refuses a database bound to another company, or to none unless it is a first release', async () => {
    identity = ['fakeothercompany0000'];
    await expect(open({ expectRef: 'faketestproject00000' })).rejects.toThrow('bound to fakeothercompany0000');
    identity = [];
    await expect(open({ expectRef: 'faketestproject00000' })).rejects.toThrow('bound to no company');
    await expect(open({ expectRef: 'faketestproject00000', allowUnbound: true })).resolves.toBeTruthy();
    identity = ['faketestproject00000'];
    await expect(open({ expectRef: 'faketestproject00000' })).resolves.toBeTruthy();
    expect(() => checkIdentity(['faketestproject00000', 'fakeothercompany0000'], 'faketestproject00000')).toThrow();
  });

  it('never repeats the password when the connection fails', async () => {
    class Failing { on() {} async connect() { throw new Error('password authentication failed for user "postgres"'); } }
    const failure = connect(parseTarget(TARGET), { openTunnelFn: async () => ({ port: 1, child: null }), readSecretFn: async () => 'synthetic-password', Client: Failing });
    await expect(failure).rejects.toThrow('Could not connect to wassel-wd-test/me-central2-a/wd-test-supabase');
    await expect(failure).rejects.not.toThrow('synthetic-password');
  });
});

describe('the identity query, on real Postgres (PGlite)', () => {
  it('reads [] where fleet.identity does not exist, and the refs where it does', async () => {
    const db = new PGlite();
    const identity = async () => ((await db.query(IDENTITY_EXISTS_SQL)).rows[0].bound ? (await db.query(IDENTITY_SQL)).rows[0].refs : []);
    try {
      expect(await identity()).toEqual([]);
      await db.exec('CREATE SCHEMA fleet');
      expect(await identity()).toEqual([]);
      await db.exec('CREATE TABLE fleet.identity (ref text PRIMARY KEY)');
      expect(await identity()).toEqual([]);
      await db.exec("INSERT INTO fleet.identity VALUES ('faketestproject00000')");
      expect(await identity()).toEqual(['faketestproject00000']);
    } finally { await db.close(); }
  }, 30_000);
});

describe('releases on Google', () => {
  const ref = 'faketestproject00000';
  const answer = (rows) => ({ dead: false, query: async () => [{ command: 'SELECT', rowCount: rows.length, rows }], close: async () => {} });

  it('route each company to its own target, opened only for that company', async () => {
    const connectFn = vi.fn(async (_target, options) => { expect(options.expectRef).toBe(ref); return answer([{ ok: 1 }]); });
    const env = { FLEET_DB_TARGETS: JSON.stringify({ [ref]: TARGET }) };
    expect(directTargets(env)).toEqual({ [ref]: TARGET });
    expect(await runSql(ref, 'select 1', env, { connectFn })).toEqual([{ ok: 1 }]);
    expect(() => directTargets({ FLEET_DB_TARGET: TARGET })).toThrow('needs FLEET_DB_REF');
  });

  it('send other companies to the Management API, unless they have moved or their hosted project is retired', async () => {
    const apiFn = vi.fn(async (_path, { body }) => (body.query.includes('moved_to') ? [{ retired: false }] : [{ hosted: 1 }]));
    expect(await runSql('fakemenacompany00001', 'select 1', { FLEET_DB_TARGETS: JSON.stringify({ [ref]: TARGET }) }, { apiFn })).toEqual([{ hosted: 1 }]);
    await expect(runSql('fakemovedcompany0001', 'select 1', { FLEET_DB_MOVED: 'fakemovedcompany0001' }, { apiFn })).rejects.toThrow('runs on its own stack');
    await expect(runSql('fakeretiredcompany01', 'select 1', {}, { apiFn: vi.fn(async () => [{ retired: true }]) })).rejects.toThrow('retired');
  });
});
