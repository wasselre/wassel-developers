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
  const answers = { state: [], applied: [] };
  for (const step of steps) {
    if (step.id === 'applied' && !answers.state[0]?.ledger) continue;
    answers[step.id] = await db.run(step.sql);
  }
  return answers;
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

    const checks = await cli(['--ref', TEST_REF, '--emit-checks'], { chain });
    expect(checks.code).toBe(0);
    expect(checks.json.steps.map((step) => [step.id, step.readOnly])).toEqual([['state', true], ['applied', true]]);
    const state = await checkAnswers(b, checks.json.steps);
    const plan = await cli([
      '--ref', TEST_REF, '--emit-sql', '--state', answersFile(state), '--release', emittedRelease,
    ], { chain, ...options });
    expect(plan.code).toBe(0);
    expect(plan.json.pending).toEqual(Object.keys(FILES));
    expect(plan.json.steps.some((step) => step.id === `stage:${Object.keys(FILES)[1]}:part:2`)).toBe(true);

    const emittedWrites = [];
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
    const run = (ref) => spawnSync(process.execPath, [script, '--ref', ref, '--emit-checks'], { cwd, env, encoding: 'utf8' });

    const test = run(TEST_REF);
    expect(test.status).toBe(0);
    expect(test.stderr).toBe('');
    expect(JSON.parse(test.stdout).ref).toBe(TEST_REF);
    for (const ref of [CUSTOMER_REF, UNKNOWN_REF]) {
      const refused = run(ref);
      expect(refused.status).toBe(2);
      expect(refused.stdout).toBe('');
      expect(refused.stderr).toContain('emit-sql only targets a test company');
    }
  });
});
