/**
 * The release tooling on throwaway PGlite databases standing in for companies: the chain rules,
 * hash checks before anything is skipped, applies that are atomic and never repeat, interrupted
 * runs that resume, and the staged rollout that pauses, compares schemas and records decisions.
 */
import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Each test boots throwaway databases, which takes far longer than the default five seconds on a busy machine.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
import { checkFiles, compareLedger, controlsTransactions, readAcceptedDrift, readChain, sha256 } from './lib/chain.mjs';
import { applyChain, checkCompany } from './lib/apply.mjs';
import { readFingerprint } from './lib/fingerprint.mjs';
import { controlRecords, memoryRecords } from './lib/release.mjs';
import { continueRelease, decide, startRelease } from './lib/rollout.mjs';
import { retrying } from './lib/supabase.mjs';
import { ensureProject } from './lib/project.mjs';

const projectFakes = vi.hoisted(() => ({ api: vi.fn(), writeAsync: vi.fn(), writeSync: vi.fn() }));
vi.mock('./lib/supabase.mjs', async (importOriginal) => ({
  ...await importOriginal(), api: projectFakes.api,
}));
vi.mock('./lib/secrets.mjs', async (importOriginal) => ({
  ...await importOriginal(), writeCompanySecretsAsync: projectFakes.writeAsync, writeCompanySecrets: projectFakes.writeSync,
}));

const dirs = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });

function chainOf(files) {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-chain-'));
  dirs.push(dir);
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return { dir, read: () => readChain(dir) };
}

async function company() {
  const db = new PGlite();
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
  const sent = [];
  const run = async (sql) => { sent.push(sql); return (await db.exec(sql)).at(-1)?.rows ?? []; };
  const rows = async (sql) => (await db.query(sql)).rows;
  return { db, run, sent, rows };
}

const FILES = {
  '20260101000000_tables.sql': 'BEGIN;\nCREATE TABLE public.t(x int);\nCOMMIT;\n',
  '20260101000100_business_action.sql': '-- Stands for a business action that must never run twice.\nINSERT INTO public.t VALUES (1);\n',
  '20260101000200_more.sql': 'CREATE TABLE public.u(y int);\n',
};

const RECORD_STORES = [
  ['memory', memoryRecords],
  ['control', () => {
    const saved = new Map();
    const records = controlRecords({ call: async (fn, record) => {
      if (fn === 'release_save') { saved.set(record.id, structuredClone(record)); return null; }
      if (fn === 'release_latest') return [...saved.values()].sort((a, b) => a.id.localeCompare(b.id)).at(-1) ?? null;
      throw new Error(`unexpected control call ${fn}`);
    } });
    records.saved = saved;
    return records;
  }],
];

describe('the chain rules', () => {
  it('pass on the real chain, with the one shared version pinned', () => {
    expect(checkFiles(readChain())).toEqual([]);
  });

  it('refuse a new shared version, an edit, rename or extra file in the known pair', () => {
    const fake = (file, sql = 'SELECT 1;') => ({ file, version: file.slice(0, 14), sha256: sha256(sql), sql });
    expect(checkFiles([fake('20260101000000_a.sql'), fake('20260101000000_b.sql')]).join()).toMatch(/version 20260101000000 is shared/);
    const real = readChain().filter((entry) => entry.version === '20261101120000');
    expect(real).toHaveLength(2);
    expect(checkFiles([{ ...real[0], sha256: sha256('edited') }, real[1]]).join()).toMatch(/was edited/);
    expect(checkFiles([real[0]]).join()).toMatch(/is missing/);
    expect(checkFiles([...real, fake('20261101120000_third.sql')]).join()).toMatch(/as well as the known pair/);
    expect(checkFiles([fake('2026_bad.sql')]).join()).toMatch(/is named/);
  });

  it('refuse a file that opens or ends transactions of its own', () => {
    expect(controlsTransactions('BEGIN;\nCREATE TABLE a(x int);\nCOMMIT;\nNOTIFY pgrst;\n')).toBe('COMMIT');
    expect(controlsTransactions('BEGIN;\nCREATE PROCEDURE p() LANGUAGE plpgsql AS $$ BEGIN COMMIT; END $$;\nCOMMIT;')).toBeNull();
    expect(controlsTransactions("SELECT 'a; COMMIT;' -- COMMIT;\n/* ROLLBACK; */")).toBeNull();
    expect(controlsTransactions('SELECT 1;\nSAVEPOINT x;')).toBe('SAVEPOINT');
  });

  it('keep every reviewed difference current: an edit to such a file shows here before any release', () => {
    const today = new Map(readChain().map((entry) => [entry.file, entry.sha256]));
    for (const entry of readAcceptedDrift()) {
      expect(today.get(entry.file), entry.file).toBe(entry.current);
      expect(entry.reason.length, entry.file).toBeGreaterThan(20);
    }
  });

  it('compare every recorded hash before skipping a file', () => {
    const chain = [{ file: 'a.sql', sha256: 'a'.repeat(64) }, { file: 'b.sql', sha256: 'b'.repeat(64) }, { file: 'c.sql', sha256: 'c'.repeat(64) }];
    const ok = compareLedger({ chain, applied: [{ file: 'a.sql', sha256: 'a'.repeat(64) }], ref: 'r' });
    expect(ok).toMatchObject({ matching: 1, pending: ['b.sql', 'c.sql'], stops: [] });
    const changed = compareLedger({ chain, applied: [{ file: 'a.sql', sha256: 'f'.repeat(64) }], ref: 'r' });
    expect(changed.stops.join()).toMatch(/a.sql was applied in a different form/);
    const reviewed = [{ ref: 'r', file: 'a.sql', applied: 'f'.repeat(64), current: 'a'.repeat(64), reason: 'checked' }];
    expect(compareLedger({ chain, applied: [{ file: 'a.sql', sha256: 'f'.repeat(64) }], accepted: reviewed, ref: 'r' }).stops).toEqual([]);
    expect(compareLedger({ chain, applied: [{ file: 'a.sql', sha256: 'f'.repeat(64) }], accepted: reviewed, ref: 'other' }).stops).toHaveLength(1);
    expect(compareLedger({ chain, applied: [{ file: 'a.sql', sha256: 'e'.repeat(64) }], accepted: reviewed, ref: 'r' }).stops).toHaveLength(1);
    expect(compareLedger({ chain, applied: [{ file: 'z.sql', sha256: 'a'.repeat(64) }], ref: 'r' }).stops.join()).toMatch(/code has no such file/);
    expect(compareLedger({ chain, applied: [{ file: 'a.sql', sha256: 'short' }], ref: 'r' }).stops.join()).toMatch(/not a file and a hash/);
    expect(compareLedger({ chain, applied: [{ file: 'c.sql', sha256: 'c'.repeat(64) }], ref: 'r' }).warnings.join()).toMatch(/a.sql applies after newer files/);
  });
});

describe('applying the chain to one company', () => {
  it('applies in order, records each file with its hash and the run, and repeats nothing on a rerun', async () => {
    const { run, rows } = await company();
    const chain = chainOf(FILES).read();
    const first = await applyChain({ run, chain, ref: 'r', release: 'one', sha: 'abc' });
    expect(first.result).toBe('applied');
    expect(first.appliedNow).toEqual(Object.keys(FILES));
    expect(await rows('SELECT file, sha256, release_id FROM fleet.applied ORDER BY file')).toEqual(chain.map((e) => ({ file: e.file, sha256: e.sha256, release_id: 'one' })));
    expect(await rows("SELECT result, files, sha, schema_digest IS NOT NULL AS digest FROM fleet.releases WHERE id = 'one'")).toEqual([{ result: 'applied', files: Object.keys(FILES), sha: 'abc', digest: true }]);
    const again = await applyChain({ run, chain, ref: 'r', release: 'two' });
    expect(again).toMatchObject({ result: 'applied', appliedNow: [], pending: [] });
    expect(await rows('SELECT count(*)::int AS n FROM public.t')).toEqual([{ n: 1 }]);
  });

  it('checks only read: a check on a company never writes', async () => {
    const { run, rows } = await company();
    const chain = chainOf(FILES).read();
    const check = await checkCompany({ run, chain, ref: 'r' });
    expect(check).toMatchObject({ newDatabase: true, pending: Object.keys(FILES), stops: [] });
    expect(await rows("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'fleet'")).toEqual([{ n: 0 }]);
  });

  it('a file whose answer was lost is found recorded on the retry, not applied again', async () => {
    const { run, rows } = await company();
    const chain = chainOf(FILES).read();
    let dropped = false;
    // The statement runs and commits, then the gateway answers 502, as a timeout would.
    const lossy = (sql) => retrying(async () => {
      const result = await run(sql);
      if (!dropped && sql.includes("INSERT INTO fleet.applied(file, sha256, release_id) VALUES ('20260101000100_business_action.sql'")) {
        dropped = true;
        throw Object.assign(new Error('502 Bad Gateway'), { status: 502 });
      }
      return result;
    }, { delayMs: () => 0 });
    const log = [];
    const result = await applyChain({ run: lossy, chain, ref: 'r', release: 'one', log: (line) => log.push(line) });
    expect(result.result).toBe('applied');
    expect(log.join('\n')).toMatch(/20260101000100_business_action.sql .*\(recorded earlier\)/);
    expect(await rows('SELECT count(*)::int AS n FROM public.t')).toEqual([{ n: 1 }]);
    expect(await rows("SELECT count(*)::int AS n FROM fleet.applied")).toEqual([{ n: 3 }]);
  });

  it('an interrupted run resumes at the next file without repeating one', async () => {
    const { run, rows } = await company();
    const chain = chainOf(FILES).read();
    // The connection is gone before the third file is sent.
    const cut = (sql) => (sql.includes('20260101000200_more.sql') ? Promise.reject(new Error('fetch failed')) : run(sql));
    const first = await applyChain({ run: cut, chain, ref: 'r', release: 'one' });
    expect(first).toMatchObject({ result: 'failed', failed: { file: '20260101000200_more.sql', position: 3 } });
    // The failure could not be recorded either: the company's row says the run never finished.
    expect(await rows("SELECT result, files FROM fleet.releases WHERE id = 'one'")).toEqual([{ result: 'running', files: ['20260101000000_tables.sql', '20260101000100_business_action.sql'] }]);
    const resumed = await applyChain({ run, chain, ref: 'r', release: 'one' });
    expect(resumed).toMatchObject({ result: 'applied', appliedNow: ['20260101000200_more.sql'] });
    expect(await rows('SELECT count(*)::int AS n FROM public.t')).toEqual([{ n: 1 }]);
    expect(await rows("SELECT result, files FROM fleet.releases WHERE id = 'one'")).toEqual([{ result: 'applied', files: Object.keys(FILES) }]);
  });

  it('a file that fails half way leaves nothing of itself and no record', async () => {
    const { run, rows } = await company();
    const chain = chainOf({ ...FILES, '20260101000300_breaks.sql': 'INSERT INTO public.t VALUES (2);\nSELECT 1 / 0;\n' }).read();
    const result = await applyChain({ run, chain, ref: 'r', release: 'one' });
    expect(result).toMatchObject({ result: 'failed', failed: { file: '20260101000300_breaks.sql' } });
    expect(await rows('SELECT x FROM public.t ORDER BY x')).toEqual([{ x: 1 }]);
    expect(await rows("SELECT count(*)::int AS n FROM fleet.applied WHERE file = '20260101000300_breaks.sql'")).toEqual([{ n: 0 }]);
    expect((await rows("SELECT detail->>'failed' AS failed FROM fleet.releases WHERE id = 'one'"))[0].failed).toBe('20260101000300_breaks.sql');
  });

  it('a changed file, an unknown record or a database without its history stops with nothing applied', async () => {
    const { run, rows } = await company();
    const fake = chainOf(FILES);
    await applyChain({ run, chain: fake.read(), ref: 'r', release: 'one' });
    writeFileSync(join(fake.dir, '20260101000000_tables.sql'), 'BEGIN;\nCREATE TABLE public.t(x int, extra text);\nCOMMIT;\n');
    writeFileSync(join(fake.dir, '20260101000400_new.sql'), 'CREATE TABLE public.v(z int);\n');
    const drift = await applyChain({ run, chain: fake.read(), ref: 'r', release: 'two' });
    expect(drift.result).toBe('stopped');
    expect(drift.stops.join()).toMatch(/20260101000000_tables.sql was applied in a different form/);
    expect(await rows("SELECT to_regclass('public.v') IS NULL AS untouched, (SELECT count(*)::int FROM fleet.releases WHERE id = 'two') AS runs")).toEqual([{ untouched: true, runs: 0 }]);

    const accepted = [{ ref: 'r', file: '20260101000000_tables.sql', applied: sha256(FILES['20260101000000_tables.sql']), current: fake.read()[0].sha256, reason: 'reviewed in this test' }];
    expect((await applyChain({ run, chain: fake.read(), accepted, ref: 'r', release: 'three' })).appliedNow).toEqual(['20260101000400_new.sql']);
    expect((await applyChain({ run, chain: fake.read(), accepted, ref: 'another company', release: 'four' })).result).toBe('stopped');

    rmSync(join(fake.dir, '20260101000400_new.sql'));
    expect((await checkCompany({ run, chain: fake.read(), accepted, ref: 'r' })).stops.join()).toMatch(/20260101000400_new.sql is recorded as applied, but the code has no such file/);

    const lost = await company();
    await lost.run('CREATE TABLE public.orphan(x int)');
    expect((await checkCompany({ run: lost.run, chain: fake.read(), ref: 'r' })).stops.join()).toMatch(/no record of its migrations/);
    await lost.run("DROP TABLE public.orphan; CREATE SCHEMA fleet; CREATE TABLE fleet.applied(file text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz DEFAULT now()); INSERT INTO fleet.applied VALUES ('20260101000000_tables.sql', repeat('a', 64))");
    expect((await checkCompany({ run: lost.run, chain: fake.read(), ref: 'r' })).stops.join()).toMatch(/but the database has no tables/);
  });

  it('a big file travels in parts, applies once, and leaves no staging table even when its answer is lost', async () => {
    const { run, rows } = await company();
    const filler = `-- ${'x'.repeat(1000)}\n`.repeat(1000);
    const chain = chainOf({ '20260101000000_big.sql': `${filler}CREATE TABLE public.big(x int);\nINSERT INTO public.big VALUES (1);\n` }).read();
    let dropped = false;
    const lossy = (sql) => retrying(async () => {
      const result = await run(sql);
      if (!dropped && sql.includes('fleet-already-recorded') && sql.includes('EXECUTE')) { dropped = true; throw Object.assign(new Error('504'), { status: 504 }); }
      return result;
    }, { delayMs: () => 0 });
    expect((await applyChain({ run: lossy, chain, ref: 'r', release: 'one' })).result).toBe('applied');
    expect(await rows("SELECT (SELECT count(*)::int FROM public.big) AS rows, (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'fleet' AND tablename LIKE 'payload_%') AS staging")).toEqual([{ rows: 1, staging: 0 }]);
  });
});

describe.each(RECORD_STORES)('the staged rollout with %s records', (_store, makeRecords) => {
  const SHA = 'a'.repeat(40);
  async function fleet({ menaSetup } = {}) {
    const test = await company();
    const mena = await company();
    if (menaSetup) await mena.run(menaSetup);
    const pushed = [];
    const records = makeRecords();
    const fake = chainOf(FILES);
    const deps = {
      registry: { companies: { test: { slug: 'test', ref: 'faketest00000000000a' }, mena: { slug: 'mena', ref: 'fakemena00000000000b' } } },
      testSlug: 'test', chain: fake.read(), accepted: [], codeSwitches: { 'whatsapp.sendingEnabled': true }, sha: SHA, who: 'tester',
      runFor: (c) => (c.slug === 'test' ? test.run : mena.run),
      served: async () => ({ sha: SHA.slice(0, 12), deployedAt: null }),
      checkRoles: async () => ({ passed: 4, failed: [] }),
      pushRelease: (sha) => pushed.push(sha),
      records, log: () => {}, now: () => new Date('2026-11-03T08:00:00Z'),
      wait: { timeoutMs: 0, intervalMs: 0, sleep: async () => {} },
    };
    return { test, mena, pushed, records, deps, fake };
  }

  it('migrates the test company, reads it back and waits for a person before anyone else', async () => {
    const { mena, pushed, records, deps } = await fleet();
    const record = await startRelease(deps);
    expect(record.stage).toBe('paused');
    expect(record.companies.test).toMatchObject({ result: 'ok', migrated: { result: 'applied', appliedNow: Object.keys(FILES) } });
    expect(record.companies.test.readBack).toMatchObject({ problems: [], roles: { passed: 4 }, version: { sha: SHA.slice(0, 12) } });
    expect(record.code).toMatchObject({ migrations: 3, switches: { 'whatsapp.sendingEnabled': true } });
    expect(await mena.rows("SELECT to_regclass('fleet.applied') IS NULL AS untouched")).toEqual([{ untouched: true }]);
    expect(pushed).toEqual([]);
    await expect(startRelease(deps)).rejects.toThrow(/is paused/);

    const done = await continueRelease(deps);
    expect(done.stage).toBe('released');
    expect(done.companies.mena).toMatchObject({ result: 'ok', readBack: { mismatches: { missing: [], extra: [], changed: [] } }, served: { serving: true } });
    expect(pushed).toEqual([SHA]);
    expect((await records.latest()).events.map((e) => e.what).join(' | ')).toMatch(/started .* waiting for a person .* continued by a person .* mena migrated, matches test .* release branch moved/);
  });

  it('a company with a changed record stops the release before anything changes, until a decision is recorded', async () => {
    const { test, mena, pushed, deps } = await fleet();
    await applyChain({ run: mena.run, chain: deps.chain, ref: 'fakemena00000000000b', release: 'earlier' });
    await mena.run("UPDATE fleet.applied SET sha256 = repeat('0', 64) WHERE file = '20260101000000_tables.sql'");
    const record = await startRelease(deps);
    expect(record.stage).toBe('stopped');
    expect(record.stopped.reasons.join()).toMatch(/mena: 20260101000000_tables.sql was applied in a different form/);
    expect(await test.rows("SELECT to_regclass('fleet.applied') IS NULL AS untouched")).toEqual([{ untouched: true }]);
    expect(pushed).toEqual([]);
    await expect(startRelease(deps)).rejects.toThrow(/no decision is recorded/);
    await decide(deps, 'restore the record from the reviewed file', 'forward-fix');
    await mena.run(`UPDATE fleet.applied SET sha256 = '${deps.chain[0].sha256}' WHERE file = '20260101000000_tables.sql'`);
    deps.now = () => new Date('2026-11-03T09:00:00Z');
    expect((await startRelease(deps)).stage).toBe('paused');
  });

  it('a company whose database does not match the test company after the release stops it there', async () => {
    const { pushed, deps } = await fleet({ menaSetup: 'CREATE FUNCTION public.hand_made() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$' });
    expect((await startRelease(deps)).stage).toBe('paused');
    const record = await continueRelease(deps);
    expect(record.stage).toBe('stopped');
    expect(record.stopped.mismatches.extra).toEqual(['function public.hand_made()']);
    expect(record.companies.mena.result).toBe('failed');
    expect(pushed).toEqual([]);
  });

  it('every other company gets the official lines\' timer secret before it is migrated; a failure stops there', async () => {
    const { pushed, deps } = await fleet();
    const set = [];
    deps.ensureCloudTick = async (company) => { set.push(company.slug); return { vault: 'created', deployment: 'set' }; };
    await startRelease(deps);
    expect(set).toEqual([]);
    const done = await continueRelease(deps);
    expect(set).toEqual(['mena']);
    expect(done.companies.mena.cloudTick).toMatchObject({ vault: 'created', deployment: 'set' });
    expect(pushed).toEqual([SHA]);

    const again = await fleet();
    again.deps.ensureCloudTick = async () => { throw new Error('Vercel 403'); };
    await startRelease(again.deps);
    const stopped = await continueRelease(again.deps);
    expect(stopped.stopped).toMatchObject({ reason: "mena: the official lines' timer secret could not be set; no later company was touched", reasons: ['Vercel 403'] });
    expect(await again.mena.rows("SELECT to_regclass('fleet.applied') IS NULL AS untouched")).toEqual([{ untouched: true }]);
    expect(again.pushed).toEqual([]);
  });

  it('the test company may not change while it is being checked', async () => {
    const { test, pushed, deps } = await fleet();
    await startRelease(deps);
    await test.run('CREATE TABLE public.while_paused(x int)');
    const record = await continueRelease(deps);
    expect(record.stopped).toMatchObject({ reason: 'test changed after it was checked', mismatches: { extra: ['table public.while_paused'] } });
    expect(pushed).toEqual([]);
  });

  it('a failed role check or a test company not serving the commit stops it', async () => {
    const { deps } = await fleet();
    await expect(startRelease({ ...deps, served: async () => ({ sha: 'bbbbbbbbbbbb' }) })).rejects.toThrow(/serves bbbbbbbbbbbb/);
    const record = await startRelease({ ...deps, checkRoles: async () => ({ passed: 3, failed: ['an agent sees another agent\'s client'] }) });
    expect(record).toMatchObject({ stage: 'stopped', stopped: { reasons: ["role check failed: an agent sees another agent's client"] } });
  });

  it('a dry run checks every company but records and migrates nothing', async () => {
    const { test, mena, records, deps } = await fleet();
    const record = await startRelease(deps, { dryRun: true });
    expect(record.stage).toBe('preflight');
    expect(await records.latest()).toBeNull();
    expect(await test.rows("SELECT to_regclass('fleet.applied') IS NULL AS untouched")).toEqual([{ untouched: true }]);
    expect(await mena.rows("SELECT to_regclass('fleet.applied') IS NULL AS untouched")).toEqual([{ untouched: true }]);
  });

  it('a paused release closes with a typed abandon decision and a kind is mandatory', async () => {
    const { records, deps } = await fleet();
    await startRelease(deps);
    await expect(decide(deps, 'the test company showed a wrong total')).rejects.toThrow(/--decide-kind is required/);
    await decide(deps, 'the test company showed a wrong total', 'abandon');
    expect(await records.latest()).toMatchObject({
      stage: 'closed',
      decisions: [{ by: 'tester', kind: 'abandon', text: 'the test company showed a wrong total' }],
    });
  });
});

it('the reviewed differences file is valid JSON with exact hashes', () => {
  const doc = JSON.parse(readFileSync('scripts/fleet/accepted-drift.json', 'utf8'));
  for (const entry of doc.entries) {
    expect(entry.applied).toMatch(/^[0-9a-f]{64}$/);
    expect(entry.current).toMatch(/^[0-9a-f]{64}$/);
    expect(entry.ref).toMatch(/^[a-z0-9]{20}$/);
  }
});

it('stores a new project password through async control secrets without a sync write', async () => {
  const ref = 'fakecompanyref000001';
  projectFakes.api.mockImplementation(async (path, options) => {
    if (path === '/projects' && !options) return [];
    if (path === '/projects' && options?.method === 'POST') return { ref };
    if (path === `/projects/${ref}`) return { ref, status: 'ACTIVE_HEALTHY' };
    throw new Error(`unexpected Management API call ${path}`);
  });
  projectFakes.writeAsync.mockResolvedValue(undefined);
  projectFakes.writeSync.mockImplementation(() => { throw new Error('synchronous secret write in control mode'); });
  vi.stubEnv('FLEET_SECRETS', 'control');
  try {
    expect(await ensureProject({ slug: 'demo1', organizationSlug: 'fake-org', region: 'ap-south-1' })).toMatchObject({ ref });
    const created = projectFakes.api.mock.calls.find(([path, options]) => path === '/projects' && options?.method === 'POST');
    expect(projectFakes.writeAsync).toHaveBeenCalledWith('demo1', { dbPassword: created[1].body.db_pass, ref });
    expect(projectFakes.writeSync).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    for (const fake of Object.values(projectFakes)) fake.mockReset();
  }
});
