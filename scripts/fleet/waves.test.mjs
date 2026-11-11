/**
 * Wave releases on synthetic companies: stop order, resume checkpoints, function and worker steps,
 * branch-mode compatibility, rollback dry-run, and more than one test company. No provider is called.
 */
import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rollback } from './rollback.mjs';
import { readOnly } from './lib/apply.mjs';
import { readFingerprint, serialize } from './lib/fingerprint.mjs';
import { chainDigest, memoryRecords } from './lib/release.mjs';
import { continueRelease, startRelease } from './lib/rollout.mjs';
import { functionNames, planWaves, runWaves } from './lib/waves.mjs';
import { readChain } from './lib/chain.mjs';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(12);
const directories = [];
const databases = [];
afterEach(async () => {
  while (directories.length) rmSync(directories.pop(), { recursive: true, force: true });
  while (databases.length) await databases.pop().close();
});

const companies = {
  test: { slug: 'test', ref: 'faketest00000000000a', origin: 'https://test.example.invalid', ring: 'test' },
  early: { slug: 'early', ref: 'fakeearly0000000000b', origin: 'https://early.example.invalid', ring: 'early' },
  rest: { slug: 'rest', ref: 'fakerest00000000000c', origin: 'https://rest.example.invalid', ring: 'rest' },
};

function waveFixture({ brokenBuild = false, failFunctions = false } = {}) {
  const records = memoryRecords();
  const record = {
    id: `release-${SHA.slice(0, 12)}`, sha: SHA, stage: 'others', decisions: [],
    companies: Object.fromEntries(Object.keys(companies).map((slug) => [slug, { result: 'ok' }])), events: [],
  };
  records.save(record);
  const served = { test: SHA.slice(0, 12), early: OLD, rest: OLD };
  const versions = Object.fromEntries(Object.keys(companies).map((slug) => [slug, {
    'invite-user': 4, 'delete-user': 3, 'maqsam-incoming-alerts': 8, 'maqsam-auto-import': 8,
    'hatif-call': 8, 'hatif-contact-sync': 8,
  }]));
  let broken = brokenBuild;
  const calls = { code: [], functions: [], workers: [], smoke: [] };
  const deps = {
    registry: { companies }, testSlug: 'test', testSlugs: ['test'], records,
    now: () => new Date('2026-11-11T08:00:00Z'), log: () => {},
    wait: { timeoutMs: 0, intervalMs: 0, sleep: async () => {} },
    served: vi.fn(async (company) => ({ sha: served[company.slug], deployedAt: null })),
    smoke: vi.fn(async (company) => { calls.smoke.push(company.slug); return { ok: true, blocked: 0 }; }),
    capabilityOn: vi.fn(async (_company, name) => name === 'calling'),
    workerLanes: vi.fn(async (company) => company.slug === 'early' ? ['fileAi'] : []),
    workerImage: 'registry.example.invalid/worker:fake1',
    deployFunctions: vi.fn(async (company, names) => {
      calls.functions.push({ slug: company.slug, names });
      if (failFunctions && company.slug === 'early') throw new Error('synthetic function build failure');
    }),
    functionVersions: vi.fn(async (company) => versions[company.slug]),
    deployWorker: vi.fn(async (company, image) => { calls.workers.push(company.slug); return { image }; }),
    deployCode: vi.fn(async (company) => {
      calls.code.push(company.slug);
      if (!(broken && company.slug === 'early')) served[company.slug] = SHA.slice(0, 12);
      return { id: `deployment-${company.slug}` };
    }),
  };
  return {
    deps, record, records, calls, served,
    fix: () => { broken = false; },
  };
}

describe('wave planning and execution', () => {
  it('plans every test company in wave 0, early next and rest in groups of ten', () => {
    const many = [
      { ...companies.test }, { ...companies.test, slug: 'test-two' },
      ...Array.from({ length: 13 }, (_, index) => ({ slug: `rest-${index}`, ring: 'rest' })),
      companies.early,
    ];
    const waves = planWaves(many, { testSlug: 'test', testSlugs: ['test', 'test-two'] });
    expect(waves.map((wave) => wave.map((company) => company.slug))).toEqual([
      ['test', 'test-two'], ['early'],
      Array.from({ length: 10 }, (_, index) => `rest-${index}`), ['rest-10', 'rest-11', 'rest-12'],
    ]);
  });

  it('selects always-on and enabled-capability functions only', async () => {
    const names = await functionNames(companies.early, async (_company, name) => name === 'calling');
    expect(names).toEqual(['invite-user', 'delete-user', 'maqsam-incoming-alerts', 'maqsam-auto-import', 'hatif-call', 'hatif-contact-sync']);
    expect(await functionNames(companies.early)).toEqual(['invite-user', 'delete-user']);
  });

  it('stops a broken early build before rest and names company, wave and step', async () => {
    const { deps, record, records, calls, served } = waveFixture({ brokenBuild: true });
    const result = await runWaves(deps, record);
    expect(result.stage).toBe('stopped');
    expect(result.stopped.reason).toBe('early failed version in wave 1; later waves untouched');
    expect(result.companies.early.waves).toMatchObject({ wave: 1, step: 'version', result: 'failed', deploymentId: 'deployment-early' });
    expect(result.companies.rest.waves).toBeUndefined();
    expect(calls.code).toEqual(['early']);
    expect(served.rest).toBe(OLD);
    expect((await records.latest()).stopped.company).toBe('early');
  });

  it('resumes after a fix without repeating companies already ok', async () => {
    const { deps, record, records, calls, fix } = waveFixture({ brokenBuild: true });
    await runWaves(deps, record);
    const testReads = deps.functionVersions.mock.calls.filter(([company]) => company.slug === 'test').length;
    fix();
    const resumed = await runWaves(deps, await records.latest());
    expect(resumed.stage).toBe('waves');
    expect(resumed.companies.early.waves.result).toBe('ok');
    expect(resumed.companies.rest.waves.result).toBe('ok');
    expect(deps.functionVersions.mock.calls.filter(([company]) => company.slug === 'test')).toHaveLength(testReads);
    expect(calls.smoke.filter((slug) => slug === 'test')).toHaveLength(1);
    expect(calls.code).toEqual(['early', 'early', 'rest']);
  });

  it('stops a failed function deployment before code for that company', async () => {
    const { deps, record, calls } = waveFixture({ failFunctions: true });
    const result = await runWaves(deps, record);
    expect(result.companies.early.waves).toMatchObject({ step: 'functions', wave: 1, result: 'failed' });
    expect(calls.code).toEqual([]);
    expect(calls.workers).toEqual([]);
    expect(result.companies.rest.waves).toBeUndefined();
  });

  it('skips the worker when a company has no lane on', async () => {
    const { deps, record } = waveFixture();
    const result = await runWaves(deps, record);
    expect(callsFor(deps.deployWorker, 'early')).toHaveLength(1);
    expect(callsFor(deps.deployWorker, 'rest')).toHaveLength(0);
    expect(result.companies.rest.waves.worker).toMatchObject({ status: 'skipped' });
    expect(result.companies.rest.waves.functionVersionsMatch).toBe(true);
  });
});

function callsFor(mock, slug) {
  return mock.mock.calls.filter(([company]) => company.slug === slug);
}

describe('release modes and rollback', () => {
  it('branch mode pushes release once and runs no wave deployment', async () => {
    const db = new PGlite();
    databases.push(db);
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
    const run = async (sql) => (await db.exec(sql)).at(-1)?.rows ?? [];
    const fingerprint = await readFingerprint(readOnly(run));
    const records = memoryRecords();
    const record = {
      id: 'branch-release', sha: SHA, stage: 'paused', code: { chainDigest: chainDigest([]) },
      companies: { test: { result: 'ok', readBack: { fingerprint: serialize(fingerprint) } } }, events: [], decisions: [],
    };
    records.save(record);
    const pushRelease = vi.fn();
    const deployCode = vi.fn();
    const result = await continueRelease({
      registry: { companies: { test: companies.test } }, testSlug: 'test', chain: [], accepted: [], sha: SHA,
      codeDeploy: 'branch', records, runFor: () => run, pushRelease, deployCode,
      now: () => new Date('2026-11-11T08:00:00Z'), log: () => {},
    });
    expect(result.stage).toBe('released');
    expect(pushRelease).toHaveBeenCalledTimes(1);
    expect(pushRelease).toHaveBeenCalledWith(SHA);
    expect(deployCode).not.toHaveBeenCalled();
  });

  it('rollback dry-run shows stored deployments and changes nothing', async () => {
    const records = memoryRecords();
    const record = {
      id: 'wave-release', companies: { early: { waves: { deploymentId: 'current-deployment', previousDeploymentId: 'previous-deployment' } } },
    };
    records.save(record);
    const rollbackCode = vi.fn();
    const listDeployments = vi.fn();
    const before = JSON.stringify(await records.latest());
    const result = await rollback({
      registry: { companies }, records, rollbackCode, listDeployments, log: () => {},
    }, { slug: 'early' });
    expect(result).toMatchObject({ changed: false, current: 'current-deployment', previous: 'previous-deployment', target: 'previous-deployment' });
    expect(rollbackCode).not.toHaveBeenCalled();
    expect(listDeployments).not.toHaveBeenCalled();
    expect(JSON.stringify(await records.latest())).toBe(before);
  });
});

describe('multiple test companies', () => {
  it('stops before pausing when the second test company fails read-back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-multiple-tests-'));
    directories.push(dir);
    writeFileSync(join(dir, '20260101000000_table.sql'), 'CREATE TABLE public.release_probe(x int);\n');
    const chain = readChain(dir);
    const dbs = {};
    for (const slug of ['test', 'test-two', 'rest']) {
      const db = new PGlite();
      databases.push(db);
      await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
      dbs[slug] = db;
    }
    const registry = { companies: {
      test: companies.test,
      'test-two': { ...companies.test, slug: 'test-two', ref: 'faketesttwo00000000d' },
      rest: companies.rest,
    } };
    let roleChecks = 0;
    const records = memoryRecords();
    const record = await startRelease({
      registry, testSlug: 'test', testSlugs: ['test', 'test-two'], chain, accepted: [], codeSwitches: {}, sha: SHA,
      runFor: (company) => async (sql) => (await dbs[company.slug].exec(sql)).at(-1)?.rows ?? [],
      served: async () => ({ sha: SHA.slice(0, 12) }),
      checkRoles: async () => ++roleChecks === 2 ? { passed: 0, failed: ['synthetic second test read-back failure'] } : { passed: 1, failed: [] },
      records, now: () => new Date('2026-11-11T08:00:00Z'), log: () => {},
    });
    expect(record.stage).toBe('stopped');
    expect(record.stopped.reason).toBe('test-two did not read back cleanly');
    expect(record.companies.test.result).toBe('ok');
    expect(record.companies['test-two'].result).toBe('failed');
    const [restUntouched] = (await dbs.rest.query("SELECT to_regclass('fleet.applied') IS NULL AS untouched")).rows;
    expect(restUntouched.untouched).toBe(true);
  });
});
