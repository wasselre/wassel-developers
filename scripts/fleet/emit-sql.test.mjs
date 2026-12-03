/**
 * Proves the token-free connector plan is the same apply, statement for statement, on throwaway
 * PGlite databases. All companies, refs, chains and connector answers are synthetic.
 */
import { PGlite } from '@electric-sql/pglite';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from './apply-chain.mjs';
import { applyChain, checkCompany } from './lib/apply.mjs';
import { readChain } from './lib/chain.mjs';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const TEST_REF = 'fakeabcdefghijklmnop1';
const CUSTOMER_REF = 'fakebcdefghijklmnop2';
const UNKNOWN_REF = 'fakezzzzzzzzzzzzzzzz3';
const SHA = 'a'.repeat(40);
const NOW = new Date('2026-11-11T22:00:00.000Z');
const registry = { companies: {
  test: { slug: 'test', ref: TEST_REF, ring: 'test' },
  customer: { slug: 'customer', ref: CUSTOMER_REF, ring: 'rest' },
} };
const dirs = [];
const databases = [];

afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.close()));
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

function temporaryDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function chainOf(files) {
  const dir = temporaryDir('fleet-emit-chain-');
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return readChain(dir);
}

async function company() {
  const db = new PGlite();
  databases.push(db);
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
  const sent = [];
  const run = async (sql) => {
    sent.push(sql);
    return (await db.exec(sql)).at(-1)?.rows ?? [];
  };
  const rows = async (sql) => (await db.query(sql)).rows;
  return { db, run, sent, rows };
}

async function cli(args, options = {}) {
  const output = [];
  const errors = [];
  const code = await main(args, {
    registry, accepted: [], sha: SHA, now: () => NOW,
    out: (line) => output.push(line), error: (line) => errors.push(line),
    ...options,
  });
  return {
    code,
    output,
    errors,
    json: output.length ? JSON.parse(output.at(-1)) : null,
  };
}

function answersFile(value) {
  const dir = temporaryDir('fleet-emit-answers-');
  const file = join(dir, 'answers.json');
  writeFileSync(file, JSON.stringify(value));
  return file;
}

async function checkAnswers(db, steps) {
  const answers = { state: [], applied: [], identity: [] };
  for (const step of steps) {
    if (step.id === 'applied' && !answers.state[0]?.ledger) continue;
    if (step.id === 'identity' && !answers.state[0]?.identity) continue;
    answers[step.id] = await db.run(step.sql);
  }
  return answers;
}

async function bind(db, ref = TEST_REF) {
  const binding = await cli(['--ref', ref, '--emit-bind']);
  expect(binding.code).toBe(0);
  expect(binding.json.steps).toHaveLength(1);
  await db.run(binding.json.steps[0].sql);
  return binding.json;
}

async function fingerprintAnswers(db, statement) {
  const answers = { probe: [], catalogue: [], buckets: [], cron: [] };
  for (const query of statement.queries) {
    if (query.id === 'buckets' && !answers.probe[0]?.buckets) continue;
    if (query.id === 'cron' && !answers.probe[0]?.cron) continue;
    answers[query.id] = await db.run(query.sql);
  }
  return answers;
}

const normalizeSql = (sql, releases) => releases
  .reduce((text, release) => text.replaceAll(release, '<RELEASE>'), sql)
  .replace(/fleet\.payload_[a-z0-9]+/g, 'fleet.payload_<PAYLOAD>');
const withoutReads = (statements) => statements.filter((sql) => !sql.startsWith('SET LOCAL transaction_read_only = on;'));

const FILES = {
  '20260101000000_tables.sql': 'BEGIN;\nCREATE TABLE public.t(x int);\nCOMMIT;\n',
  '20260101000100_large.sql': `${'-- synthetic staging filler\n'.repeat(12)}\nINSERT INTO public.t VALUES (1);\n`,
  '20260101000200_more.sql': 'CREATE TABLE public.u(y int);\n',
};

describe('the SQL connector emitter', () => {
  it('sends exactly the live apply statements and reaches the same ledger and release', async () => {
    const a = await company();
    const b = await company();
    const chain = chainOf(FILES);
    const liveRelease = 'connector-live-test';
    const emittedRelease = 'connector-emitted-test';
    const options = { maxRequestBytes: 120, partChars: 80 };
    const live = await applyChain({
      run: a.run, chain, ref: TEST_REF, release: liveRelease, sha: SHA, ...options,
    });
    expect(live.result).toBe('applied');

    const binding = await bind(b);
    const checks = await cli(['--ref', TEST_REF, '--emit-checks'], { chain });
    expect(checks.code).toBe(0);
    expect(checks.json.steps.map((step) => [step.id, step.readOnly]))
      .toEqual([['state', true], ['applied', true], ['identity', true]]);
    const state = await checkAnswers(b, checks.json.steps);
    expect(state.identity.map((row) => row.ref)).toEqual([TEST_REF]);
    const plan = await cli([
      '--ref', TEST_REF, '--emit-sql', '--state', answersFile(state), '--release', emittedRelease,
    ], { chain, ...options });
    expect(plan.code).toBe(0);
    expect(plan.json.pending).toEqual(Object.keys(FILES));
    expect(plan.json.steps.some((step) => step.id === `stage:${Object.keys(FILES)[1]}:part:2`)).toBe(true);

    const emittedWrites = [binding.steps[0].sql];
    for (const step of plan.json.steps) {
      if (step.id === 'fingerprint') continue;
      emittedWrites.push(step.sql);
      await b.run(step.sql);
    }
    const fingerprintStep = plan.json.steps.at(-1);
    expect(fingerprintStep.id).toBe('fingerprint');
    const fingerprint = await fingerprintAnswers(b, fingerprintStep);
    const finish = await cli([
      '--ref', TEST_REF, '--emit-finish', '--release', emittedRelease, '--fingerprint', answersFile(fingerprint),
    ], { chain });
    expect(finish.code).toBe(0);
    emittedWrites.push(finish.json.steps[0].sql);
    await b.run(finish.json.steps[0].sql);

    const releases = [liveRelease, emittedRelease];
    expect(emittedWrites.map((sql) => normalizeSql(sql, releases)))
      .toEqual(withoutReads(a.sent).map((sql) => normalizeSql(sql, releases)));
    const applied = async (db, release) => (await db.rows('SELECT file, sha256, release_id FROM fleet.applied ORDER BY file'))
      .map((row) => ({ ...row, release_id: row.release_id === release ? '<RELEASE>' : row.release_id }));
    expect(await applied(b, emittedRelease)).toEqual(await applied(a, liveRelease));
    const releaseRow = 'SELECT files, result, schema_digest, sha, detail FROM fleet.releases WHERE id = $1';
    expect(await b.db.query(releaseRow, [emittedRelease]).then((result) => result.rows))
      .toEqual(await a.db.query(releaseRow, [liveRelease]).then((result) => result.rows));
    expect(await b.rows('SELECT count(*)::int AS n FROM public.t')).toEqual([{ n: 1 }]);

    const secondState = await checkAnswers(b, checks.json.steps);
    const second = await cli(['--ref', TEST_REF, '--emit-sql', '--state', answersFile(secondState)], { chain, ...options });
    expect(second.code).toBe(0);
    expect(second.json.release).toBe(`connector-${NOW.toISOString()}-${SHA.slice(0, 12)}`);
    expect(second.json.pending).toEqual([]);
    expect(second.json.steps.some((step) => step.id.startsWith('apply:'))).toBe(false);
  });

  async function planFor(db, chain, release) {
    const checks = await cli(['--ref', TEST_REF, '--emit-checks'], { chain });
    const state = await checkAnswers(db, checks.json.steps);
    const plan = await cli([
      '--ref', TEST_REF, '--emit-sql', '--state', answersFile(state), '--release', release,
    ], { chain });
    expect(plan.code).toBe(0);
    expect(plan.json.ref).toBe(TEST_REF);
    for (const step of plan.json.steps.filter((item) => item.id !== 'fingerprint')) {
      expect(step.sql.startsWith('DO $fleetplan$'), step.id).toBe(true);
    }
    return plan.json;
  }

  it('refuses an unbound plan until the checked database is bound', async () => {
    const db = await company();
    const chain = chainOf({ '20260101000000_tables.sql': 'CREATE TABLE public.t(x int);\n' });
    const checks = await cli(['--ref', TEST_REF, '--emit-checks'], { chain });
    const unboundState = await checkAnswers(db, checks.json.steps);
    expect(unboundState.state[0].identity).toBe(false);
    expect(unboundState.identity).toEqual([]);
    const unbound = await cli([
      '--ref', TEST_REF, '--emit-sql', '--state', answersFile(unboundState), '--release', 'connector-unbound',
    ], { chain });
    expect(unbound.code).toBe(1);
    expect(unbound.json.steps).toEqual([]);
    expect(unbound.json.stops).toContain(
      `this database is not bound; run --emit-bind first, after checking the connector's project id is ${TEST_REF}`,
    );
    expect(await db.rows("SELECT to_regclass('fleet.identity') IS NULL AS missing")).toEqual([{ missing: true }]);

    await bind(db);
    const boundState = await checkAnswers(db, checks.json.steps);
    expect(boundState.identity.map((row) => row.ref)).toEqual([TEST_REF]);
    const bound = await cli([
      '--ref', TEST_REF, '--emit-sql', '--state', answersFile(boundState), '--release', 'connector-bound',
    ], { chain });
    expect(bound.code).toBe(0);
    for (const step of bound.json.steps.filter((item) => item.id !== 'fingerprint')) await db.run(step.sql);
    expect(await db.rows('SELECT ref FROM fleet.identity')).toEqual([{ ref: TEST_REF }]);
    expect(await db.rows("SELECT to_regclass('public.t') IS NOT NULL AS applied")).toEqual([{ applied: true }]);
  });

  it('refuses a different ledger digest at the first write and applies nothing', async () => {
    const source = await company();
    const other = await company();
    const first = { '20260101000000_tables.sql': 'CREATE TABLE public.t(x int);\n' };
    const chain = chainOf({
      ...first,
      '20260101000100_more.sql': 'CREATE TABLE public.u(y int);\n',
    });
    await applyChain({ run: source.run, chain: chainOf(first), ref: TEST_REF, release: 'connector-stale-setup' });
    const plan = await planFor(source, chain, 'connector-stale');
    expect(plan.expectedLedger).toMatchObject({ count: 1, last: '20260101000000_tables.sql' });

    await other.run(`CREATE SCHEMA fleet;
      CREATE TABLE fleet.applied(file text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz DEFAULT now());
      INSERT INTO fleet.applied(file, sha256) VALUES ('20260101000000_tables.sql', '${'0'.repeat(64)}')`);
    await expect(other.run(plan.steps[0].sql)).rejects.toThrow(
      'fleet-plan-stale: expected 1 files ending 20260101000000_tables.sql, found 1 ending 20260101000000_tables.sql',
    );
    expect(await other.rows(`SELECT
      to_regclass('fleet.identity') IS NULL AS identity_missing,
      to_regclass('fleet.releases') IS NULL AS releases_missing,
      to_regclass('public.u') IS NULL AS migration_missing,
      (SELECT count(*)::int FROM fleet.applied) AS recorded`)).toEqual([
      { identity_missing: true, releases_missing: true, migration_missing: true, recorded: 1 },
    ]);
  });

  it('refuses a skipped, reordered or repeated apply without changing the ledger', async () => {
    const db = await company();
    const chain = chainOf({
      '20260101000000_first.sql': 'CREATE TABLE public.first_table(x int);\n',
      '20260101000100_second.sql': 'CREATE TABLE public.second_table(y int);\n',
    });
    await bind(db);
    const plan = await planFor(db, chain, 'connector-order');
    const apply = plan.steps.filter((step) => step.id.startsWith('apply:'));
    await db.run(plan.steps.find((step) => step.id === 'ledger').sql);
    await db.run(plan.steps.find((step) => step.id === 'release').sql);

    await expect(db.run(apply[1].sql)).rejects.toThrow(/fleet-plan-stale/);
    expect(await db.rows('SELECT count(*)::int AS n FROM fleet.applied')).toEqual([{ n: 0 }]);
    expect(await db.rows("SELECT to_regclass('public.second_table') IS NULL AS missing")).toEqual([{ missing: true }]);

    await db.run(apply[0].sql);
    await expect(db.run(apply[0].sql)).rejects.toThrow(/fleet-already-recorded/);
    expect(await db.rows('SELECT file FROM fleet.applied ORDER BY file')).toEqual([
      { file: '20260101000000_first.sql' },
    ]);
    expect(await db.rows('SELECT files FROM fleet.releases WHERE id = \'connector-order\'')).toEqual([
      { files: ['20260101000000_first.sql'] },
    ]);
  });

  it('refuses a bound plan on an unbound database at its first write', async () => {
    const source = await company();
    const unbound = await company();
    const first = { '20260101000000_tables.sql': 'CREATE TABLE public.t(x int);\n' };
    const chain = chainOf({
      ...first,
      '20260101000100_more.sql': 'CREATE TABLE public.u(y int);\n',
    });
    await bind(source);
    const plan = await planFor(source, chain, 'connector-unbound-target');

    await expect(unbound.run(plan.steps[0].sql)).rejects.toThrow(/fleet-plan-wrong-project/);
    expect(await unbound.rows(`SELECT
      to_regclass('fleet.identity') IS NULL AS identity_missing,
      to_regclass('fleet.releases') IS NULL AS releases_missing,
      to_regclass('public.t') IS NULL AS migration_missing`)).toEqual([
      { identity_missing: true, releases_missing: true, migration_missing: true },
    ]);
  });

  it('refuses a database already bound to another project even when its ledger matches', async () => {
    const source = await company();
    const other = await company();
    const first = { '20260101000000_tables.sql': 'CREATE TABLE public.t(x int);\n' };
    const chain = chainOf({
      ...first,
      '20260101000100_more.sql': 'CREATE TABLE public.u(y int);\n',
    });
    await applyChain({ run: source.run, chain: chainOf(first), ref: TEST_REF, release: 'connector-identity-setup' });
    await applyChain({ run: other.run, chain: chainOf(first), ref: CUSTOMER_REF, release: 'connector-identity-setup' });

    const checks = await cli(['--ref', TEST_REF, '--emit-checks'], { chain });
    const otherState = await checkAnswers(other, checks.json.steps);
    const stopped = await cli([
      '--ref', TEST_REF, '--emit-sql', '--state', answersFile(otherState), '--release', 'connector-wrong-project-state',
    ], { chain });
    expect(stopped.code).toBe(1);
    expect(stopped.json.steps).toEqual([]);
    expect(stopped.json.stops).toContain(`this database is bound to another project, not ${TEST_REF}`);

    const binding = await cli(['--ref', TEST_REF, '--emit-bind']);
    await expect(other.run(binding.json.steps[0].sql)).rejects.toThrow(/fleet-plan-wrong-project/);
    const plan = await planFor(source, chain, 'connector-wrong-project');
    await expect(other.run(plan.steps[0].sql)).rejects.toThrow(/fleet-plan-wrong-project/);
    expect(await other.rows('SELECT ref FROM fleet.identity')).toEqual([{ ref: CUSTOMER_REF }]);
    expect(await source.rows('SELECT ref FROM fleet.identity')).toEqual([{ ref: TEST_REF }]);
    expect(await other.rows(`SELECT
      to_regclass('public.u') IS NULL AS migration_missing,
      (SELECT count(*)::int FROM fleet.applied) AS recorded,
      (SELECT count(*)::int FROM fleet.releases WHERE id = 'connector-wrong-project') AS releases`)).toEqual([
      { migration_missing: true, recorded: 1, releases: 0 },
    ]);
  });

  it('refuses a copy marked moved: at the check, at the bind and at every write, live or emitted', async () => {
    const db = await company();
    const first = { '20260101000000_tables.sql': 'CREATE TABLE public.t(x int);\n' };
    const chain = chainOf({ ...first, '20260101000100_more.sql': 'CREATE TABLE public.u(y int);\n' });
    await applyChain({ run: db.run, chain: chainOf(first), ref: TEST_REF, release: 'connector-moved-setup' });
    const plan = await planFor(db, chain, 'connector-moved');
    await db.run('CREATE TABLE fleet.moved_to (target text, moved_at timestamptz DEFAULT now())');

    const checks = await cli(['--ref', TEST_REF, '--emit-checks'], { chain });
    const state = await checkAnswers(db, checks.json.steps);
    const stopped = await cli(['--ref', TEST_REF, '--emit-sql', '--state', answersFile(state), '--release', 'connector-moved-late'], { chain });
    expect(stopped.code).toBe(1);
    expect(stopped.json.steps).toEqual([]);
    expect(stopped.json.stops.join()).toContain('marked moved (fleet.moved_to)');
    expect((await checkCompany({ run: db.run, chain, ref: TEST_REF })).stops.join()).toContain('marked moved');

    // A plan printed before the mark, and a bind, are refused by the database itself.
    for (const step of plan.steps.filter((item) => item.id !== 'fingerprint')) {
      await expect(db.run(step.sql), step.id).rejects.toThrow(/fleet-retired/);
    }
    const binding = await cli(['--ref', TEST_REF, '--emit-bind']);
    await expect(db.run(binding.json.steps[0].sql)).rejects.toThrow(/fleet-retired/);
    const live = await applyChain({ run: db.run, chain, ref: TEST_REF, release: 'connector-moved-live' });
    expect(live.result).toBe('stopped');
    expect(live.stops.join()).toContain('marked moved');
    expect(await db.rows(`SELECT
      to_regclass('public.u') IS NULL AS migration_missing,
      (SELECT count(*)::int FROM fleet.applied) AS recorded,
      (SELECT count(*)::int FROM fleet.releases WHERE id LIKE 'connector-moved-%' AND id <> 'connector-moved-setup') AS releases`)).toEqual([
      { migration_missing: true, recorded: 1, releases: 0 },
    ]);
  });

  it('stops on drift with the check message and no SQL', async () => {
    const db = await company();
    const chain = chainOf(FILES);
    await applyChain({ run: db.run, chain, ref: TEST_REF, release: 'connector-drift-setup', sha: SHA });
    await db.run(`UPDATE fleet.applied SET sha256 = '${'0'.repeat(64)}' WHERE file = '20260101000000_tables.sql'`);
    const check = await checkCompany({ run: db.run, chain, ref: TEST_REF });
    const checks = await cli(['--ref', TEST_REF, '--emit-checks'], { chain });
    const state = await checkAnswers(db, checks.json.steps);
    const plan = await cli(['--ref', TEST_REF, '--emit-sql', '--state', answersFile(state)], { chain });
    expect(plan.code).toBe(1);
    expect(plan.json.stops).toEqual(check.stops);
    expect(plan.json.stops.join()).toContain("20260101000000_tables.sql was applied in a different form than today's file");
    expect(plan.json.steps).toEqual([]);
    expect(plan.output[0]).not.toContain('CREATE SCHEMA IF NOT EXISTS fleet');
  });

  it('prints the same failure update as a live apply', async () => {
    const db = await company();
    const chain = chainOf({
      '20260101000000_tables.sql': 'CREATE TABLE public.t(x int);\n',
      '20260101000100_breaks.sql': "INSERT INTO public.t VALUES (1);\nSELECT 1 / 0;\n",
    });
    const liveRelease = 'connector-live-failure';
    const emittedRelease = 'connector-emitted-failure';
    const result = await applyChain({ run: db.run, chain, ref: TEST_REF, release: liveRelease, sha: SHA });
    expect(result.result).toBe('failed');
    const failure = await cli([
      '--ref', TEST_REF, '--emit-failed', '--release', emittedRelease,
      '--file', result.failed.file, '--error', result.failed.error,
    ]);
    expect(failure.code).toBe(0);
    expect(normalizeSql(failure.json.steps[0].sql, [liveRelease, emittedRelease]))
      .toBe(normalizeSql(db.sent.at(-1), [liveRelease, emittedRelease]));
  });

  it('runs without a token and refuses customer and unknown refs', () => {
    const cwd = temporaryDir('fleet-emit-cli-');
    mkdirSync(join(cwd, 'fleet'), { recursive: true });
    writeFileSync(join(cwd, 'fleet/companies.json'), JSON.stringify(registry));
    const env = { ...process.env };
    delete env.SUPABASE_ACCESS_TOKEN;
    delete env.FLEET_REGISTRY;
    const script = fileURLToPath(new URL('./apply-chain.mjs', import.meta.url));
    const run = (ref, mode = 'emit-checks') => spawnSync(
      process.execPath, [script, '--ref', ref, `--${mode}`], { cwd, env, encoding: 'utf8' },
    );

    const test = run(TEST_REF);
    expect(test.status).toBe(0);
    expect(test.stderr).toBe('');
    expect(JSON.parse(test.stdout).ref).toBe(TEST_REF);
    const binding = run(TEST_REF, 'emit-bind');
    expect(binding.status).toBe(0);
    expect(binding.stderr).toBe('');
    expect(JSON.parse(binding.stdout).steps).toHaveLength(1);
    for (const ref of [CUSTOMER_REF, UNKNOWN_REF]) {
      for (const mode of ['emit-checks', 'emit-bind']) {
        const refused = run(ref, mode);
        expect(refused.status).toBe(2);
        expect(refused.stdout).toBe('');
        expect(refused.stderr).toContain('emit-sql only targets a test company');
      }
    }
  });
});
