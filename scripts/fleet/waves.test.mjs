/**
 * Wave releases on synthetic companies: stop order, resume checkpoints, function deploy-time and
 * optional-hash checks, worker steps, branch compatibility, rollback records and retry decisions.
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
import { continueRelease, decide, startRelease } from './lib/rollout.mjs';
import { functionNames, planWaves, runWaves } from './lib/waves.mjs';
import { readChain } from './lib/chain.mjs';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(12);
const HASH = 'a'.repeat(64);
const OTHER_HASH = 'b'.repeat(64);
const FUNCTION_NAMES = ['invite-user', 'delete-user', 'maqsam-incoming-alerts', 'maqsam-auto-import', 'hatif-call', 'hatif-contact-sync'];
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

function waveFixture({ brokenBuild = false, failFunctions = false, staleFunction = false, hashMismatch = false, changedFunction = false, newerMain = false } = {}) {
  const records = memoryRecords();
  const record = {
    id: `release-${SHA.slice(0, 12)}`, sha: SHA, startedAt: '2026-11-11T07:00:00Z', stage: 'others', decisions: [],
    companies: Object.fromEntries(Object.keys(companies).map((slug) => [slug, { result: 'ok' }])), events: [],
  };
  records.save(record);
  let clock = Date.parse('2026-11-11T08:00:00Z');
  const functionState = (slug) => Object.fromEntries(FUNCTION_NAMES.map((name) => [name, {
    name,
    slug: name,
    updatedAt: clock - 10_000,
    hash: name === 'delete-user' ? null : changedFunction && slug !== 'test' && name === 'invite-user' ? OTHER_HASH : HASH,
  }]));
  const versions = Object.fromEntries(Object.keys(companies).map((slug) => [slug, functionState(slug)]));
  const served = { test: newerMain ? 'c'.repeat(40) : SHA.slice(0, 12), early: OLD, rest: OLD };
  let broken = brokenBuild;
  const calls = { code: [], functions: [], workers: [], smoke: [], promotions: [] };
  const deps = {
    registry: { companies }, testSlug: 'test', testSlugs: ['test'], records, who: 'tester',
    now: () => new Date(clock), log: () => {},
    wait: { timeoutMs: 0, intervalMs: 0, sleep: async () => {} },
    served: vi.fn(async (company) => ({
      sha: served[company.slug],
      deployedAt: newerMain && company.slug === 'test' ? '2026-11-11T09:00:00Z' : null,
    })),
    smoke: vi.fn(async (company) => { calls.smoke.push(company.slug); return { ok: true, blocked: 0 }; }),
    capabilityOn: vi.fn(async (company, name) => company.slug !== 'test' && name === 'calling'),
    workerExists: vi.fn(async (company) => company.slug === 'early'),
    workerImage: 'registry.example.invalid/worker:fake1',
    deployFunctions: vi.fn(async (company, names) => {
      calls.functions.push({ slug: company.slug, names });
      if (failFunctions && company.slug === 'early') throw new Error('synthetic function build failure');
      if (staleFunction && company.slug === 'early') return;
      clock += 1000;
      for (const name of names) {
        versions[company.slug][name] = {
          ...versions[company.slug][name],
          updatedAt: clock,
          hash: (changedFunction || hashMismatch) && name === 'invite-user' && (changedFunction || company.slug === 'early')
            ? OTHER_HASH
            : versions[company.slug][name].hash,
        };
      }
    }),
    functionVersions: vi.fn(async (company) => structuredClone(versions[company.slug])),
    deployWorker: vi.fn(async (company, image) => { calls.workers.push(company.slug); return { image }; }),
    deployCode: vi.fn(async (company, _sha, { onPreviousDeployment } = {}) => {
      calls.code.push(company.slug);
      const previousDeploymentId = `previous-${company.slug}`;
      await onPreviousDeployment?.(previousDeploymentId);
      if (!(broken && company.slug === 'early')) served[company.slug] = SHA.slice(0, 12);
      return { id: `deployment-${company.slug}`, previousDeploymentId };
    }),
    promoteCode: vi.fn(async (company, deploymentId) => {
      calls.promotions.push({ slug: company.slug, deploymentId });
      return { deploymentId };
    }),
  };
  return {
    deps, record, records, calls, served,
    fix: () => { broken = false; },
    advance: () => { clock += 1000; },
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
    expect(names).toEqual(FUNCTION_NAMES);
    expect(await functionNames(companies.early)).toEqual(['invite-user', 'delete-user']);
  });

  it('stops a broken early build before rest and stores both deployment ids', async () => {
    const { deps, record, records, calls, served } = waveFixture({ brokenBuild: true });
    const result = await runWaves(deps, record);
    expect(result.stage).toBe('stopped');
    expect(result.stopped.reason).toBe('early failed version in wave 1; later waves untouched');
    expect(result.companies.early.waves).toMatchObject({
      wave: 1,
      step: 'version',
      result: 'failed',
      deploymentId: 'deployment-early',
      previousDeploymentId: 'previous-early',
    });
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

  it('requires updated_at to advance even when the deploy command succeeds', async () => {
    const { deps, record, calls } = waveFixture({ staleFunction: true });
    const result = await runWaves(deps, record);
    expect(result.companies.early.waves).toMatchObject({ step: 'functions', result: 'failed', functionVersionsMatch: false });
    expect(result.companies.early.waves.reason).toContain("updated_at is not later than this wave's function-deploy start");
    expect(calls.code).toEqual([]);
  });

  it('fails a reported hash mismatch but never compares version counters', async () => {
    const { deps, record, calls } = waveFixture({ hashMismatch: true });
    const result = await runWaves(deps, record);
    expect(result.companies.early.waves).toMatchObject({ step: 'functions', result: 'failed', functionVersionsMatch: false });
    expect(result.companies.early.waves.reason).toContain('invite-user ezbr_sha256 differs from the test company');
    expect(JSON.stringify(result.companies.early.waves)).not.toContain('"version"');
    expect(calls.code).toEqual([]);
  });

  it('records an absent hash without failing and compares company-only functions with the release build', async () => {
    const { deps, record } = waveFixture();
    const result = await runWaves(deps, record);
    const checks = result.companies.early.waves.functionChecks;
    expect(checks['invite-user']).toMatchObject({ comparedWith: 'test company', hashStatus: 'matched', updatedAfterDeploy: true });
    expect(checks['delete-user']).toMatchObject({ comparedWith: 'test company', hashStatus: 'hash not reported' });
    expect(checks['maqsam-incoming-alerts']).toMatchObject({ comparedWith: 'release build', updatedAfterDeploy: true });
    expect(result.companies.early.waves.functionVersionsMatch).toBe(true);
  });

  it('records a plan skip from deployWorker and passes the release sha', async () => {
    const { deps, record } = waveFixture();
    deps.workerExists = vi.fn(async () => true);
    deps.deployWorker = vi.fn(async (company, image, options) => (company.slug === 'rest'
      ? { skipped: 'no switched-on AI lane is in this company\'s plan: no worker', lanes: [] }
      : { image, sha: options.sha, lanes: ['fileAi'] }));
    const result = await runWaves(deps, record);
    expect(deps.deployWorker.mock.calls.every(([, , options]) => options.sha === record.sha)).toBe(true);
    expect(result.companies.rest.waves.worker).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/no switched-on AI lane/) });
    expect(result.companies.early.waves.worker).toMatchObject({ status: 'ok', lanes: ['fileAi'] });
  });

  it('skips the worker when a company has no AI worker yet, and never creates one', async () => {
    const { deps, record } = waveFixture();
    const result = await runWaves(deps, record);
    expect(callsFor(deps.deployWorker, 'early')).toHaveLength(1);
    expect(callsFor(deps.deployWorker, 'rest')).toHaveLength(0);
    expect(result.companies.rest.waves.worker).toMatchObject({ status: 'skipped' });
    expect(result.companies.rest.waves.functionVersionsMatch).toBe(true);
  });

  it('redeploys test functions so a changed function passes wave 1 against the fresh reference', async () => {
    const { deps, record, calls } = waveFixture({ changedFunction: true });
    const result = await runWaves(deps, record);
    expect(calls.functions.map(({ slug }) => slug)).toEqual(['test', 'early', 'rest']);
    expect(result.companies.test.waves.functionDeploy).toMatchObject({ sha: SHA, succeeded: result.companies.test.waves.functions });
    expect(result.companies.test.waves.functionVersions['invite-user'].hash).toBe(OTHER_HASH);
    expect(result.companies.early.waves).toMatchObject({ result: 'ok', functionVersionsMatch: true });
    expect(result.companies.early.waves.functionChecks['invite-user']).toMatchObject({ hashStatus: 'matched', companyHash: OTHER_HASH, referenceHash: OTHER_HASH });
  });

  it('stops at once when wave 0 finds a newer main deployment', async () => {
    const { deps, record, calls } = waveFixture({ newerMain: true });
    const sleep = vi.fn(async () => { throw new Error('a newer main must not be polled'); });
    deps.wait = { timeoutMs: 15 * 60_000, intervalMs: 20_000, sleep };
    const result = await runWaves(deps, record);
    expect(result.stage).toBe('stopped');
    expect(result.stopped.reason).toBe('main moved since this release started; record a decision to close it, then Start again');
    expect(result.companies.test.waves).toMatchObject({ step: 'verify', result: 'failed' });
    expect(deps.served).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(deps.deployFunctions).not.toHaveBeenCalled();
    expect(calls.code).toEqual([]);
  });

  it('promotes a successful wave deployment after that company rollback and records it', async () => {
    const { deps, record, calls } = waveFixture();
    record.events.push({ at: '2026-11-11T07:30:00Z', company: 'early', kind: 'rollback', what: 'rolled back early code to previous-early' });
    const result = await runWaves(deps, record);
    expect(calls.promotions).toEqual([{ slug: 'early', deploymentId: 'deployment-early' }]);
    expect(result.companies.early.waves.promotion).toMatchObject({ deploymentId: 'deployment-early', result: 'ok' });
    expect(result.companies.early.waves.served.serving).toBe(true);
    expect(record.events).toContainEqual(expect.objectContaining({ company: 'early', kind: 'promote', what: 'early promoted deployment deployment-early after rollback' }));
    expect(result.companies.rest.waves.promotion).toBeUndefined();
  });

  it('requires a retry decision dated strictly after the latest stop', async () => {
    const { deps, record, advance } = waveFixture({ brokenBuild: true });
    await runWaves(deps, record);
    const continuation = { ...deps, sha: 'c'.repeat(40), chain: [], codeDeploy: 'waves' };
    await expect(continueRelease(continuation)).rejects.toThrow(/record a retry decision dated after/);

    await decide(deps, 'retry at the same instant', 'retry');
    await expect(continueRelease(continuation)).rejects.toThrow(/record a retry decision dated after/);

    advance();
    await decide(deps, 'retry after fixing the synthetic build', 'retry');
    await expect(continueRelease(continuation)).rejects.toThrow(/check out that commit.*record a decision, then Start again/);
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

  it('resumes a stopped branch release after a fresh retry and skips completed companies', async () => {
    const db = new PGlite();
    databases.push(db);
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
    const run = async (sql) => (await db.exec(sql)).at(-1)?.rows ?? [];
    const fingerprint = await readFingerprint(readOnly(run));
    const records = memoryRecords();
    const record = {
      id: 'stopped-branch-release', sha: SHA, stage: 'stopped', code: { chainDigest: chainDigest([]) },
      stopped: { at: '2026-11-11T08:00:00Z', stage: 'others', reason: 'synthetic branch stop' },
      companies: {
        test: { result: 'ok', readBack: { fingerprint: serialize(fingerprint) } },
        early: { result: 'ok' }, rest: { result: 'ok' },
      },
      events: [], decisions: [],
    };
    records.save(record);
    const runFor = vi.fn((company) => {
      if (company.slug === 'test') return run;
      throw new Error(`${company.slug} was already ok and must be skipped`);
    });
    const deps = {
      registry: { companies }, testSlug: 'test', chain: [], accepted: [], sha: SHA, codeDeploy: 'branch', records, runFor,
      served: async () => ({ sha: SHA.slice(0, 12), deployedAt: null }), pushRelease: vi.fn(),
      now: () => new Date('2026-11-11T10:00:00Z'), log: () => {}, wait: { timeoutMs: 0, intervalMs: 0, sleep: async () => {} },
    };
    await expect(continueRelease(deps)).rejects.toThrow(/record a retry decision dated after/);
    record.decisions.push({ at: '2026-11-11T09:00:00Z', kind: 'retry', text: 'retry the branch stop' });
    records.save(record);
    const result = await continueRelease(deps);
    expect(result.stage).toBe('released');
    expect(deps.pushRelease).toHaveBeenCalledWith(SHA);
    expect(runFor.mock.calls.map(([company]) => company.slug)).toEqual(['test']);
  });

  it('records an unrelated paused release rollback without closing or changing its stage', async () => {
    const records = memoryRecords();
    records.save({
      id: 'unrelated-paused-release', stage: 'paused', events: [{ at: '2026-11-11T08:00:00Z', what: 'started a paused release' }], decisions: [],
      companies: { test: { result: 'ok' } },
    });
    const rollbackCode = vi.fn(async () => ({}));
    const listDeployments = vi.fn(async () => [{ uid: 'current-live' }, { uid: 'previous-live' }]);
    await rollback({
      registry: { companies }, records, rollbackCode, listDeployments, log: () => {},
      env: { FLEET_ALLOW_PROVIDER_WRITES: '1' }, now: () => new Date('2026-11-11T09:00:00Z'),
    }, { slug: 'early', apply: true });
    const saved = await records.latest();
    expect(saved.stage).toBe('paused');
    expect(saved.closedAt).toBeUndefined();
    expect(saved.decisions).toHaveLength(1);
    expect(saved.decisions[0].kind).toBe('rollback');
    expect(saved.events.at(-1)).toMatchObject({ company: 'early', kind: 'rollback', what: 'rolled back early code to previous-live' });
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

  it('an applied rollback records an event and rollback decision and closes the release', async () => {
    const records = memoryRecords();
    records.save({
      id: 'wave-release', stage: 'stopped', events: [], decisions: [],
      companies: { early: { waves: { deploymentId: 'current-deployment', previousDeploymentId: 'previous-deployment' } } },
    });
    const rollbackCode = vi.fn(async () => ({}));
    const result = await rollback({
      registry: { companies }, records, rollbackCode, log: () => {}, who: 'release-operator',
      env: { FLEET_ALLOW_PROVIDER_WRITES: '1' }, now: () => new Date('2026-11-11T09:00:00Z'),
    }, { slug: 'early', apply: true });
    expect(result.changed).toBe(true);
    expect(rollbackCode).toHaveBeenCalledWith(companies.early, 'previous-deployment');
    const saved = await records.latest();
    expect(saved).toMatchObject({ stage: 'closed', closedAt: '2026-11-11T09:00:00.000Z' });
    expect(saved.decisions).toHaveLength(1);
    expect(saved.decisions[0]).toMatchObject({ kind: 'rollback', by: 'release-operator' });
    expect(saved.events.map((event) => event.what)).toContain('rolled back early code to previous-deployment');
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

// Fixed by Claude after the review limit (BUILD-DECISIONS 2e): BW-7, BW-12, BW-13 of job fleet-ops-2026-11-11.
describe('after the review limit', () => {
  it('stops wave 0 at once when git says the served commit is newer, though /api/version has no deployedAt', async () => {
    const { deps, record, calls, served } = waveFixture();
    served.test = 'c'.repeat(12);
    deps.servedIsNewer = vi.fn((sha, releaseSha) => sha === 'c'.repeat(12) && releaseSha === SHA);
    deps.wait = { timeoutMs: 60_000, intervalMs: 0, sleep: vi.fn(async () => {}) };
    const result = await runWaves(deps, record);
    expect(result.stage).toBe('stopped');
    expect(result.stopped.reason).toMatch(/main moved since this release started/);
    expect(deps.wait.sleep).not.toHaveBeenCalled();
    expect(calls.code).toEqual([]);
  });

  it('keeps waiting for the test company while it still serves an older commit', async () => {
    const { deps, record } = waveFixture();
    deps.served = vi.fn(async () => ({ sha: OLD, deployedAt: null }));
    deps.servedIsNewer = vi.fn(() => false);
    const result = await runWaves(deps, record);
    expect(result.stopped.reason).not.toMatch(/main moved/);
    expect(result.companies.test.waves.reason).toMatch(/still serves/);
  });

  it('promotes a new deployment that stays STAGED, with no rollback event in this record', async () => {
    const { deps, record, calls } = waveFixture();
    deps.deploymentState = vi.fn(async (company) => ({ readyState: 'READY', readySubstate: company.slug === 'early' ? 'STAGED' : 'PROMOTED' }));
    const result = await runWaves(deps, record);
    expect(result.stopped).toBeUndefined();
    expect(result.companies.rest.waves.result).toBe('ok');
    expect(calls.promotions).toEqual([{ slug: 'early', deploymentId: 'deployment-early' }]);
    expect(result.companies.early.waves.deploymentState).toEqual({ readyState: 'READY', readySubstate: 'STAGED' });
  });

  it('waits for the deployment to be READY and stops when it ends in ERROR', async () => {
    const { deps, record, calls } = waveFixture();
    const states = [{ readyState: 'BUILDING' }, { readyState: 'ERROR' }];
    deps.wait = { timeoutMs: 60_000, intervalMs: 0, sleep: vi.fn(async () => {}) };
    deps.deploymentState = vi.fn(async () => states.shift() ?? { readyState: 'ERROR' });
    const result = await runWaves(deps, record);
    expect(result.stage).toBe('stopped');
    expect(result.companies.early.waves.reason).toMatch(/ended ERROR/);
    expect(calls.promotions).toEqual([]);
    expect(calls.code).toEqual(['early']);
  });
});

describe('retry decisions after the review limit', () => {
  const stoppedRecord = (stage) => ({
    id: 'r-stop', sha: SHA, stage: 'stopped', startedAt: '2026-11-11T07:00:00Z',
    stopped: { at: '2026-11-11T07:30:00Z', stage, reason: 'synthetic stop' }, companies: {}, events: [], decisions: [],
  });

  it('refuses a retry for a stop that --continue cannot resume, naming the closing kinds', async () => {
    for (const stage of ['preflight', 'test']) {
      const records = memoryRecords();
      records.save(stoppedRecord(stage));
      const deps = { records, who: 'tester', now: () => new Date('2026-11-11T08:00:00Z') };
      await expect(decide(deps, 'try again', 'retry')).rejects.toThrow(/forward-fix, rollback or abandon/);
      expect(records.latest().decisions).toEqual([]);
    }
  });

  it('refuses a retry on a released or closed release', async () => {
    const records = memoryRecords();
    records.save({ ...stoppedRecord('others'), stage: 'released', stopped: undefined });
    const deps = { records, who: 'tester', now: () => new Date('2026-11-11T08:00:00Z') };
    await expect(decide(deps, 'again', 'retry')).rejects.toThrow(/nothing to retry/);
  });

  it('accepts a retry for a stop while migrating the other companies, in waves mode too', async () => {
    const records = memoryRecords();
    records.save(stoppedRecord('others'));
    const deps = { records, who: 'tester', now: () => new Date('2026-11-11T08:00:00Z'), codeDeploy: 'waves', sha: 'f'.repeat(40) };
    await decide(deps, 'fixed the cause', 'retry');
    // It gets past the "nothing waits" gate and the retry gate, and stops only at the commit check.
    await expect(continueRelease(deps)).rejects.toThrow(/check out that commit/);
  });
});
