// The cloud checks and the shared release lock (docs/deployment.md): everything here runs on the computer against
// local fixtures (a bare Git repository, fake GitHub answers); nothing reaches GitHub, Google Cloud or a database.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readRequest, run as cloudChain } from '../fleet/cloud-chain.mjs';
import { openedTunnel } from '../fleet/lib/directDb.mjs';
import {
  describeLock, lockMessage, moveLock, parseLockMessage, readLock, releaseLock, takeLock, tokenHash,
} from '../fleet/lib/releaseLock.mjs';
import { localPassed, LEFT_TO_CLOUD, sharedLock } from '../ship.mjs';
import { ownToken, parseArgs } from '../fleet/release-test.mjs';
import { checksInCloud, CLOUD_CHECKS_BY_DEFAULT, SHARED_LOCK } from './switches.mjs';
import { onInterrupt, runInterruptTasks } from './onInterrupt.mjs';
import { answers, parseRequest, readToken } from './git-credential.mjs';
import { CHAIN_TEST, CheckTimeout, latestRun, repoSlug, reportTail, waitForCheck } from './github.mjs';
import { cacheFor, jobOf, jobsFor, jobsFrom, order, screenConfigOf, shardFrom, shardOf, SLOW, SPLIT, warmFor } from './screens.mjs';
import { excerpt, screenFailures, sections } from './verify-report.mjs';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const folders = [];
afterEach(() => { while (folders.length) rmSync(folders.pop(), { recursive: true, force: true }); });

function repos() {
  const base = mkdtempSync(join(tmpdir(), 'cloud-release-'));
  folders.push(base);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const remote = join(base, 'remote.git');
  git(base, 'init', '-q', '--bare', remote);
  const clone = (name) => {
    const dir = join(base, name);
    mkdirSync(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 'lock-check@example.invalid');
    git(dir, 'config', 'user.name', `Lock check ${name}`);
    git(dir, 'remote', 'add', 'origin', remote);
    return dir;
  };
  const mac = clone('mac');
  mkdirSync(join(mac, 'supabase/migrations'), { recursive: true });
  writeFileSync(join(mac, 'supabase/migrations/20261206000000_fixture.sql'), 'select 1;\n');
  git(mac, 'add', '.');
  git(mac, 'commit', '-q', '-m', 'Fixture main');
  // These pushes reach only the disposable bare repository above.
  git(mac, 'push', '-q', 'origin', 'main');
  const pc = clone('pc');
  git(pc, 'fetch', '-q', 'origin');
  git(pc, 'checkout', '-q', '-B', 'main', 'origin/main');
  return { base, git, mac, pc, remote };
}

const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('shared release lock (db-release/test)', () => {
  it('lets one computer hold it, refuses a second, and needs the token to move or release it', () => {
    const { git, mac, pc } = repos();
    const taken = takeLock(mac, { company: 'test', note: 'fixture release', holder: { branch: 'claude/fixture' } });
    const lock = readLock(pc, 'test');
    expect(lock).toMatchObject({ company: 'test', mode: 'hold', tokenHash: tokenHash(taken.token), note: 'fixture release' });
    expect(lock.holder.branch).toBe('claude/fixture');
    expect(describeLock(lock)).toMatch(/held by claude\/fixture/);
    expect(JSON.stringify(lock)).not.toContain(taken.token);

    expect(() => takeLock(pc, { company: 'test' })).toThrow(/held by claude\/fixture/);
    expect(() => moveLock(pc, { company: 'test', token: 'not-the-token', mode: 'apply' })).toThrow(/not its holder's/);
    expect(() => releaseLock(pc, { company: 'test', token: 'not-the-token' })).toThrow(/not its holder's/);

    // The holder moves it to apply a release commit: a fast-forward carrying the release's files.
    git(mac, 'commit', '-q', '--allow-empty', '-m', 'Release commit');
    const release = git(mac, 'rev-parse', 'HEAD');
    const moved = moveLock(mac, { company: 'test', token: taken.token, mode: 'apply', release });
    expect(git(mac, 'rev-parse', `${moved}^{tree}`)).toBe(git(mac, 'rev-parse', `${release}^{tree}`));
    expect(git(mac, 'rev-list', '--parents', '-n', '1', moved).split(' ').slice(1)).toEqual([taken.sha, release]);
    expect(readLock(pc, 'test')).toMatchObject({ mode: 'apply', release, sha: moved });
    expect(() => moveLock(mac, { company: 'test', token: taken.token, mode: 'hold' })).toThrow(/check or apply/);

    // Releasing deletes the branch; then the other computer can take it.
    releaseLock(pc === mac ? mac : mac, { company: 'test', token: taken.token });
    expect(readLock(pc, 'test')).toBeNull();
    const second = takeLock(pc, { company: 'test' });
    expect(readLock(mac, 'test').tokenHash).toBe(tokenHash(second.token));
  }, 60_000); // many git commands; Windows starts each far slower than Linux

  it('round-trips its commit message and refuses anything else', () => {
    const lock = { company: 'test', ref: 'r', mode: 'apply', release: SHA, tokenHash: 'h', note: '', at: 'now' };
    expect(lockMessage(lock).split('\n')[0]).toBe(`Release lock: test (apply ${SHA.slice(0, 12)})`);
    expect(parseLockMessage(lockMessage(lock))).toEqual(lock);
    expect(parseLockMessage('Fix a bug\n\n{"company":"test"}')).toBeNull();
    expect(parseLockMessage(lockMessage({ ...lock, mode: 'drop-everything' }))).toBeNull();
    expect(() => takeLock(process.cwd(), { company: 'customer' })).toThrow(/No shared release lock/);
  });
});

describe('cloud-chain (the apply in Google Cloud)', () => {
  const lockFor = (fields) => lockMessage({ company: 'test', ref: 'reftest', mode: 'apply', release: SHA, tokenHash: 'h', note: '', at: 'now', holder: { branch: 'claude/x' }, ...fields });
  const env = () => ({ REF: 'reftest', COMPANY: 'test', DB_PROJECT: 'p', DB_ZONE: 'z', DB_INSTANCE: 'i', DB_USER: 'u', DB_SECRET_NAME: 's', FLEET_DB_HOST: 'dbtunnel:5432', BUILD_ID: '12345678-x' });
  const gitWith = (message, trees = { HEAD: 'tree1', [SHA]: 'tree1' }) => (...args) => {
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'c'.repeat(40);
    if (args[0] === 'log') return message;
    if (args[0] === 'fetch') return '';
    if (args[0] === 'rev-parse') return trees[args[1].replace('^{tree}', '')];
    throw new Error(`unexpected git ${args.join(' ')}`);
  };

  it('does nothing for a lock that only holds, and refuses a lock for another company or database', async () => {
    const calls = [];
    expect(await cloudChain(env(), { gitFn: gitWith(lockFor({ mode: 'hold' })), applyFn: async (...a) => { calls.push(a); return 0; }, out: () => {} })).toBe(0);
    expect(calls).toEqual([]);
    expect(() => readRequest({ message: lockFor({ company: 'mena' }), company: 'test', ref: 'reftest' })).toThrow(/for mena/);
    expect(() => readRequest({ message: lockFor({ ref: 'other' }), company: 'test', ref: 'reftest' })).toThrow(/names ref other/);
    expect(() => readRequest({ message: 'Ordinary commit', company: 'test', ref: 'reftest' })).toThrow(/not a release lock/);
  });

  it('checks, then applies exactly the release commit, over the tunnel beside the build', async () => {
    const calls = [];
    const e = env();
    const code = await cloudChain(e, { gitFn: gitWith(lockFor({})), applyFn: async (args, opts) => { calls.push([args, opts]); return 0; }, out: () => {} });
    expect(code).toBe(0);
    expect(calls).toEqual([
      [['--ref', 'reftest', '--check'], { sha: SHA }],
      [['--ref', 'reftest', '--release', `cloud-12345678-${SHA.slice(0, 12)}`], { sha: SHA }],
    ]);
    expect(JSON.parse(e.FLEET_DB_TARGETS)).toEqual({ reftest: 'p/z/i/s/u/postgres/5432' });
    expect(e.FLEET_DB_TUNNEL).toBe('none');
    expect(e.FLEET_DB_MOVED).toBe('reftest');
  });

  it('writes nothing in check mode, and nothing when the check stops or the files differ', async () => {
    const calls = [];
    const applyFn = async (args) => { calls.push(args); return args.includes('--check') ? 1 : 0; };
    expect(await cloudChain(env(), { gitFn: gitWith(lockFor({})), applyFn, out: () => {} })).toBe(1);
    expect(calls).toEqual([['--ref', 'reftest', '--check']]);
    calls.length = 0;
    expect(await cloudChain(env(), { gitFn: gitWith(lockFor({ mode: 'check' })), applyFn: async (args) => { calls.push(args); return 0; }, out: () => {} })).toBe(0);
    expect(calls).toEqual([['--ref', 'reftest', '--check']]);
    await expect(cloudChain(env(), { gitFn: gitWith(lockFor({}), { HEAD: 'tree1', [SHA]: 'tree2' }), applyFn, out: () => {} })).rejects.toThrow(/files differ/);
  });

  it('reads the tunnel and the password from the build, once', () => {
    const e = { FLEET_DB_HOST: 'dbtunnel:5432', FLEET_DB_PASSWORD: 'fixture-password' };
    expect(openedTunnel(e)).toEqual({ child: null, host: 'dbtunnel', port: 5432, password: 'fixture-password' });
    expect(e.FLEET_DB_PASSWORD).toBeUndefined();
    expect(openedTunnel(e).password).toBe('fixture-password');
    expect(() => openedTunnel({ FLEET_DB_HOST: 'nohost' })).toThrow(/FLEET_DB_HOST/);
  });
});

describe("Google Cloud's result on a commit (the test company's chain check and apply)", () => {
  const run = (fields) => ({ id: 1, name: CHAIN_TEST, head_sha: SHA, app: { slug: 'google-cloud-build' }, status: 'completed', conclusion: 'success', started_at: '2026-12-06T10:00:00Z', details_url: 'https://example.invalid/run', ...fields });

  it('counts only Cloud Build runs, and only runs newer than a given one when asked', async () => {
    const answer = { check_runs: [run({ id: 5, app: { slug: 'github-actions' }, started_at: '2026-12-06T14:00:00Z' }), run({ id: 2, conclusion: 'failure' })] };
    const latest = await latestRun({ slug: 'o/r', sha: SHA, name: CHAIN_TEST, token: 't', fetchFn: async () => response(200, answer) });
    expect(latest.id).toBe(2);
    expect(await latestRun({ slug: 'o/r', sha: SHA, name: CHAIN_TEST, token: 't', newerThan: 2, fetchFn: async () => response(200, answer) })).toBeNull();
  });

  it('takes the newest run on exactly the commit asked for', async () => {
    const answer = { check_runs: [run({ id: 1, conclusion: 'failure' }), run({ id: 2, started_at: '2026-12-06T11:00:00Z' }), run({ id: 3, head_sha: OTHER, started_at: '2026-12-06T12:00:00Z' }), run({ id: 4, name: 'another-trigger (wassel-ksa-shared)', started_at: '2026-12-06T13:00:00Z' })] };
    let asked = '';
    const latest = await latestRun({ slug: 'o/r', sha: SHA, name: CHAIN_TEST, token: 't', fetchFn: async (url) => { asked = url; return response(200, answer); } });
    expect(latest.id).toBe(2);
    expect(asked).toContain(`/commits/${SHA}/check-runs`);
    await expect(latestRun({ slug: 'o/r', sha: 'abc', name: CHAIN_TEST, token: 't' })).rejects.toThrow(/full commit SHA/);
    expect(await latestRun({ slug: 'o/r', sha: SHA, name: CHAIN_TEST, token: 't', fetchFn: async () => response(200, { check_runs: [run({ head_sha: OTHER })] }) })).toBeNull();
  });

  it('a commit GitHub does not have yet has no results (a fresh ship commit before its branch is pushed); other refusals stop', async () => {
    const unknown = async () => response(422, { message: `No commit found for SHA: ${SHA}` });
    expect(await latestRun({ slug: 'o/r', sha: SHA, name: CHAIN_TEST, token: 't', fetchFn: unknown })).toBeNull();
    await expect(latestRun({ slug: 'o/r', sha: SHA, name: CHAIN_TEST, token: 't', fetchFn: async () => response(422, { message: 'Validation Failed' }) })).rejects.toThrow(/422/);
    await expect(latestRun({ slug: 'o/r', sha: SHA, name: CHAIN_TEST, token: 't', fetchFn: async () => response(404, { message: 'Not Found' }) })).rejects.toThrow(/404/);
  });

  it('waits for the run to finish and gives up when no run starts', async () => {
    let clock = 0;
    const answers = [{ check_runs: [] }, { check_runs: [run({ status: 'in_progress', conclusion: null })] }, { check_runs: [run({ conclusion: 'failure' })] }];
    const result = await waitForCheck({ cwd: '.', sha: SHA, name: CHAIN_TEST, token: 't', slug: 'o/r', log: () => {}, fetchFn: async () => response(200, answers.shift()), now: () => clock, wait: async (ms) => { clock += ms; } });
    expect(result.ok).toBe(false);
    clock = 0;
    await expect(waitForCheck({ cwd: '.', sha: SHA, name: CHAIN_TEST, token: 't', slug: 'o/r', log: () => {}, appearMinutes: 1, fetchFn: async () => response(200, { check_runs: [] }), now: () => clock, wait: async (ms) => { clock += ms; } })).rejects.toThrow(/did not start the Google Cloud build/);
  });

  // A run as GitHub shows it at `clock` minutes: queued until `queued`, then in progress until `done` (never, when null).
  // started_at stays the moment it was queued, as Cloud Build reports it.
  const timeline = (queued, done) => (minutes) => ({
    check_runs: [run(minutes < queued ? { status: 'queued', conclusion: null } : done === null || minutes < done ? { status: 'in_progress', conclusion: null } : {})],
  });

  it('counts its time limit from when the run starts, not its time in the queue, and only reports a long queue', async () => {
    // Queued 130 min behind other builds, then 45 min of running: 175 min in all, far past 50, and it passes.
    let clock = 0;
    const logs = [];
    const at = timeline(130, 175);
    const result = await waitForCheck({ cwd: '.', sha: SHA, name: CHAIN_TEST, token: 't', slug: 'o/r', log: (line) => logs.push(line), fetchFn: async () => response(200, at(clock / 60_000)), now: () => clock, wait: async (ms) => { clock += ms; } });
    expect(result.ok).toBe(true);
    expect(clock / 60_000).toBeGreaterThanOrEqual(175);
    expect(logs[0]).toMatch(/is queued in Google Cloud on a{12}/);
    // Past the 120-minute queue limit it says so once (the next report would be 30 min later) and keeps waiting.
    expect(logs.filter((line) => line.includes("in Google Cloud's queue behind other builds"))).toEqual([expect.stringMatching(/has waited 120 min in Google Cloud's queue behind other builds.*still waiting for it/)]);
    expect(logs.some((line) => /is running on a{12}, after 130 min in Google Cloud's queue/.test(line))).toBe(true);
    expect(logs.some((line) => /\(140 min; running 10 min\)/.test(line))).toBe(true);

    // A queue that goes on is reported every 30 min, never given up on; the run's own time still counts from its start.
    clock = 0;
    logs.length = 0;
    const longer = timeline(200, 230);
    const later = await waitForCheck({ cwd: '.', sha: SHA, name: CHAIN_TEST, token: 't', slug: 'o/r', queueMinutes: 120, log: (line) => logs.push(line), fetchFn: async () => response(200, longer(clock / 60_000)), now: () => clock, wait: async (ms) => { clock += ms; } });
    expect(later.ok).toBe(true);
    expect(logs.filter((line) => line.includes("in Google Cloud's queue behind other builds")).map((line) => line.match(/waited (\d+) min/)[1])).toEqual(['120', '150', '180']);
  });

  it('stops waiting once the run itself has gone on past its limit, however long it queued first', async () => {
    let clock = 0;
    const at = timeline(40, null);
    const waited = waitForCheck({ cwd: '.', sha: SHA, name: CHAIN_TEST, token: 't', slug: 'o/r', log: () => {}, fetchFn: async () => response(200, at(clock / 60_000)), now: () => clock, wait: async (ms) => { clock += ms; } });
    const error = await waited.then(() => null, (thrown) => thrown);
    expect(error).toBeInstanceOf(CheckTimeout);
    expect(error.message).toMatch(/has run 50 min in Google Cloud without finishing \(limit 50 min of running; the time it queued is not counted\)/);
    expect(error.run.status).toBe('in_progress');
    // 40 min queued + 50 min running, not 50 min in all.
    expect(clock / 60_000).toBeGreaterThan(90);
    expect(clock / 60_000).toBeLessThan(91);
  });

  it('stops at the queue cap, past Google Cloud\'s 3-hour queue expiry, even when GitHub shows no result or stops answering', async () => {
    // GitHub keeps showing it queued (an expired build never reported): reported at 120/150/180 min, stopped past 200.
    let clock = 0;
    const logs = [];
    const forever = timeline(Infinity, null);
    const error = await waitForCheck({ cwd: '.', sha: SHA, name: CHAIN_TEST, token: 't', slug: 'o/r', log: (line) => logs.push(line), fetchFn: async () => response(200, forever(clock / 60_000)), now: () => clock, wait: async (ms) => { clock += ms; } }).then(() => null, (thrown) => thrown);
    expect(error).toBeInstanceOf(CheckTimeout);
    expect(error.message).toMatch(/still shows no start or result after 200 min; Google Cloud expires a build queued 3 hours/);
    expect(error.run.status).toBe('queued');
    expect(clock / 60_000).toBeGreaterThan(200);
    expect(clock / 60_000).toBeLessThan(201);
    expect(logs.filter((line) => line.includes("in Google Cloud's queue behind other builds")).map((line) => line.match(/waited (\d+) min/)[1])).toEqual(['120', '150', '180']);

    // Seen queued once, then GitHub fails on every poll: still bounded by the same cap, and the log says why.
    clock = 0;
    logs.length = 0;
    let polls = 0;
    const failing = async () => { polls += 1; return polls === 1 ? response(200, forever(0)) : response(502, {}); };
    const silent = await waitForCheck({ cwd: '.', sha: SHA, name: CHAIN_TEST, token: 't', slug: 'o/r', log: (line) => logs.push(line), fetchFn: failing, now: () => clock, wait: async (ms) => { clock += ms; } }).then(() => null, (thrown) => thrown);
    expect(silent).toBeInstanceOf(CheckTimeout);
    expect(silent.message).toMatch(/after 200 min \(GitHub is not answering\)/);
    expect(logs.some((line) => /\(10 min; queued 10 min; GitHub not answering\)/.test(line))).toBe(true);
  });

  it('runs the clean-up of a stopped command once, newest first', () => {
    const order = [];
    const first = onInterrupt(() => order.push('first'));
    onInterrupt(() => order.push('second'));
    onInterrupt(() => { throw new Error('boom'); });
    first();
    const logged = [];
    runInterruptTasks((line) => logged.push(line));
    runInterruptTasks(() => {});
    expect(order).toEqual(['second']);
    expect(logged).toEqual(['(clean-up after the stop failed: boom)']);
  });

  it('names the repository and shows the end of a report', () => {
    expect(repoSlug(process.cwd())).toMatch(/^[^/]+\/[^/]+$/);
    expect(reportTail({ output: { summary: 'Summary', text: Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n') } }, 3)).toBe('line 97\nline 98\nline 99');
    expect(reportTail(null)).toBe('');
  });
});

describe('ship and the local checks', () => {
  it('switches: GitHub\'s checks and the shared lock by default, --cloud and --local choose per run', () => {
    // Each changes only by a deliberate flip (docs/deployment.md), which changes this test on purpose: the shared lock
    // is on since 6 Dec 2026; GitHub's checks by default since the owner's "GitHub does all the checks" (7 Dec 2026).
    expect(CLOUD_CHECKS_BY_DEFAULT).toBe(true);
    expect(SHARED_LOCK).toBe(true);
    expect(checksInCloud({}, false)).toBe(false);
    expect(checksInCloud({ cloud: true }, false)).toBe(true);
    expect(checksInCloud({}, true)).toBe(true);
    expect(checksInCloud({ local: true }, true)).toBe(false);
    expect(() => checksInCloud({ cloud: true, local: true })).toThrow(/give one/);
  });

  it('counts a stamp only for the same commit, and in --local mode only when nothing was left out', () => {
    expect(LEFT_TO_CLOUD).toEqual(['design rendered', 'design screens']);
    expect(localPassed({ head: SHA, clean: true, skipped: [] }, SHA, { local: true })).toBe(true);
    expect(localPassed({ head: SHA, clean: true }, SHA, { local: true })).toBe(true);
    expect(localPassed({ head: SHA, clean: true, skipped: ['design screens'] }, SHA, { local: true })).toBe(false);
    expect(localPassed({ head: SHA, clean: true, skipped: ['design screens', 'design rendered'] }, SHA, { local: false })).toBe(true);
    expect(localPassed({ head: SHA, clean: true, skipped: ['tests'] }, SHA, { local: false })).toBe(false);
    expect(localPassed({ head: OTHER, clean: true, skipped: [] }, SHA, { local: false })).toBe(false);
    expect(localPassed({ head: SHA, clean: false, skipped: [] }, SHA, { local: false })).toBe(false);
  });

  it('stops plainly when GitHub cannot be asked about the shared lock', () => {
    expect(sharedLock('.', () => null, true)).toBeNull();
    // While SHARED_LOCK is off, ship looks only at this computer's lock, as before 6 Dec, and never asks GitHub.
    expect(sharedLock('.', () => { throw new Error('asked GitHub'); }, false)).toBeNull();
    expect(() => sharedLock('.', () => { throw new Error('Command failed: git ls-remote origin\nfatal: unable to access'); }, true)).toThrow(/Can't reach GitHub to check the shared release lock \(Command failed: git ls-remote origin\)\. Nothing was pushed/);
  });

  it('release-test: reads its options, and resumes with the lock this session holds here', () => {
    expect(parseArgs(['--note', 'x', '--local', '--keep-lock'])).toMatchObject({ note: 'x', local: true, cloud: false, keepLock: true, recheck: false });
    expect(parseArgs(['--cloud', '--recheck'])).toMatchObject({ cloud: true, local: false, recheck: true });
    expect(parseArgs([])).toMatchObject({ cloud: CLOUD_CHECKS_BY_DEFAULT, local: !CLOUD_CHECKS_BY_DEFAULT });
    expect(parseArgs(['--clear-abandoned', 'abcdef123456']).clearAbandoned).toBe('abcdef123456');
    expect(() => parseArgs(['--local', '--recheck'])).toThrow(/--recheck/);
    expect(() => parseArgs(['--cloud', '--local'])).toThrow(/give one/);
    expect(() => parseArgs(['--token'])).toThrow(/takes a value/);
    expect(() => parseArgs(['--force'])).toThrow(/Unknown option/);
    const ctx = { branch: 'claude/x-1', root: process.cwd() };
    expect(ownToken(ctx, { token: 'tok', branch: 'claude/x-1', worktree: process.cwd() })).toBe('tok');
    expect(ownToken(ctx, { token: 'tok', branch: 'claude/other', worktree: process.cwd() })).toBeNull();
    expect(ownToken(ctx, { token: 'tok', branch: 'claude/x-1', worktree: tmpdir() })).toBeNull();
    expect(ownToken(ctx, null)).toBeNull();
  });
});

describe('cloud build helpers', () => {
  it('git credential: answers only github.com over https, with a token from Cloud Build', async () => {
    expect(parseRequest('protocol=https\nhost=github.com\n\n')).toEqual({ protocol: 'https', host: 'github.com' });
    expect(answers('get', { protocol: 'https', host: 'github.com' })).toBe(true);
    expect(answers('get', { protocol: 'https', host: 'example.com' })).toBe(false);
    expect(answers('store', { protocol: 'https', host: 'github.com' })).toBe(false);
    const repo = 'projects/p/locations/l/connections/c/repositories/r';
    const asked = [];
    const fetchFn = async (url, init) => { asked.push([url, init?.headers?.Authorization]); return url.includes('metadata') ? response(200, { access_token: 'identity' }) : response(200, { token: 'read-token' }); };
    expect(await readToken(repo, fetchFn)).toBe('read-token');
    expect(asked[1]).toEqual([`https://cloudbuild.googleapis.com/v2/${repo}:accessReadToken`, 'Bearer identity']);
    await expect(readToken('github.com/x', fetchFn)).rejects.toThrow(/GIT_READ_REPOSITORY/);
    await expect(readToken(repo, async (url) => (url.includes('metadata') ? response(200, { access_token: 'i' }) : response(403, {})))).rejects.toThrow(/readTokenAccessor/);
  });

  it('screens: slowest first, a sane number at once, caches beside Vite\'s own', () => {
    expect(order(['b.mjs', 'shell.mjs', 'a.mjs'])).toEqual(['shell.mjs', 'a.mjs', 'b.mjs']);
    expect(jobsFrom([], 32)).toBe(8);
    expect(jobsFrom([], 4)).toBe(2);
    expect(jobsFrom(['--jobs', '9'])).toBe(9);
    expect(() => jobsFrom(['--jobs', '0'])).toThrow(/whole number/);
    expect(cacheFor('hr-jobs.mjs')).toMatch(/node_modules[\\/]\.vite-screen-hr-jobs$/);
    expect(cacheFor('legal.mjs (phone)')).toMatch(/node_modules[\\/]\.vite-screen-legal-phone$/);
  });

  it('screens: each check starts from a warm cache built for the Vite configuration it serves with', () => {
    expect(screenConfigOf("spawn(node, ['node_modules/vite/bin/vite.js','--config','src/dev/screens/inventory/nested.vite.config.mjs'])")).toBe('src/dev/screens/inventory/nested.vite.config.mjs');
    expect(screenConfigOf("'--config', 'src/dev/screens/account/vite.config.mjs' … again src/dev/screens/account/vite.config.mjs")).toBe('src/dev/screens/account/vite.config.mjs');
    expect(screenConfigOf('no configuration of its own')).toBeNull();
    // Two configurations: neither cache fits both, so its job starts from no warm cache (slower, never wrong).
    expect(screenConfigOf('src/dev/screens/a/vite.config.mjs and src/dev/screens/b/vite.config.mjs')).toBe(false);
    expect(warmFor(false)).toBeNull();
    expect(warmFor(null)).toMatch(/node_modules[\\/]\.vite-screen-warm$/);
    expect(warmFor('src/dev/screens/inventory/nested.vite.config.mjs')).toMatch(/node_modules[\\/]\.vite-screen-warm-inventory-nested$/);
    expect(warmFor('src/dev/screens/account/vite.config.mjs')).toMatch(/node_modules[\\/]\.vite-screen-warm-account$/);
    // The real checks: each names at most one configuration, and different configurations get different folders.
    const folder = join(process.cwd(), 'scripts/product/rendered');
    const configs = new Map();
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.mjs'))) {
      const source = readFileSync(join(folder, name), 'utf8');
      const named = new Set(source.match(/src\/dev\/screens\/[\w./-]*vite\.config\.mjs/g) ?? []);
      expect(named.size, name).toBeLessThanOrEqual(1);
      if (named.size) configs.set(screenConfigOf(source), warmFor(screenConfigOf(source)));
    }
    expect(configs.get('src/dev/screens/inventory/nested.vite.config.mjs')).toMatch(/warm-inventory-nested$/);
    expect(new Set(configs.values()).size).toBe(configs.size);
  });

  it('screens: a split check runs as parts that are all of it, each with its own setting', () => {
    expect(jobsFor(['a.mjs', 'legal.mjs', 'b.mjs'])).toEqual(['a.mjs', 'legal.mjs (phone_ar)', 'legal.mjs (phone_en)', 'legal.mjs (computer_ar)', 'legal.mjs (computer_en)', 'b.mjs']);
    expect(jobOf('legal.mjs (phone_ar)')).toEqual({ file: 'legal.mjs', env: { LEGAL_WIDTHS: 'phone', LEGAL_LANGS: 'ar' } });
    expect(jobOf('legal.mjs (computer_en)')).toEqual({ file: 'legal.mjs', env: { LEGAL_WIDTHS: 'computer', LEGAL_LANGS: 'en' } });
    expect(jobOf('marketing-controls.mjs (phone_ar)')).toEqual({ file: 'marketing-controls.mjs', env: { MARKETING_CONTROLS_WIDTHS: 'phone', MARKETING_CONTROLS_LANGS: 'ar' } });
    expect(() => jobOf('legal.mjs (phone)')).toThrow(/Unknown part/);
    expect(jobOf('a.mjs')).toEqual({ file: 'a.mjs', env: {} });
    expect(() => jobOf('legal.mjs (tablet)')).toThrow(/Unknown part/);
    // property.mjs: every width, language and group of pages once (owner, 14 Dec 2026: parts of about 8 minutes).
    const property = jobsFor(['property.mjs']);
    expect(property).toHaveLength(12);
    expect(property.slice(0, 3)).toEqual(['property.mjs (phone_ar_work)', 'property.mjs (phone_ar_money)', 'property.mjs (phone_ar_leasing)']);
    const cases = property.map((name) => jobOf(name).env).map(({ PROPERTY_WIDTHS, PROPERTY_LANGS, PROPERTY_GROUPS }) => `${PROPERTY_WIDTHS} ${PROPERTY_LANGS} ${PROPERTY_GROUPS}`);
    expect(new Set(cases).size).toBe(12);
    for (const width of ['phone', 'computer']) for (const lang of ['ar', 'en']) for (const group of ['work', 'money', 'leasing']) expect(cases).toContain(`${width} ${lang} ${group}`);
    expect(jobOf('property.mjs (computer_en_money)')).toEqual({ file: 'property.mjs', env: { PROPERTY_WIDTHS: 'computer', PROPERTY_LANGS: 'en', PROPERTY_GROUPS: 'money' } });
    expect(() => jobOf('property.mjs (computer_en)')).toThrow(/Unknown part/);
    // The screen map may run only some of its page groups: their parts, every width and language.
    expect(jobsFor(['a.mjs', 'property.mjs'], SPLIT, { 'property.mjs': { variable: 'PROPERTY_GROUPS', values: ['money'] } }))
      .toEqual(['a.mjs', 'property.mjs (phone_ar_money)', 'property.mjs (phone_en_money)', 'property.mjs (computer_ar_money)', 'property.mjs (computer_en_money)']);
    expect(jobsFor(['property.mjs'], SPLIT, { 'property.mjs': { variable: 'PROPERTY_GROUPS', values: ['work', 'leasing'] } })).toHaveLength(8);
    // Every split part has a measured time, so the parts land on different machines.
    for (const [file, parts] of Object.entries(SPLIT)) for (const part of Object.keys(parts)) expect(SLOW[`${file} (${part})`]).toBeGreaterThan(0);
    const names = jobsFor(['legal.mjs', 'marketing-controls.mjs', 'shell.mjs']);
    const count = (check, part) => part.filter((name) => name.startsWith(check)).length;
    const [one, two] = [shardOf(names, 1, 2), shardOf(names, 2, 2)];
    expect([...one, ...two].sort()).toEqual([...names].sort());
    // Part 1 takes 40 % of the work, so it gets one of legal.mjs's four parts and two of marketing-controls.mjs's.
    expect([count('legal.mjs', one), count('legal.mjs', two)]).toEqual([1, 3]);
    expect([count('marketing-controls.mjs', one), count('marketing-controls.mjs', two)]).toEqual([2, 2]);
  });

  it('screens: two parts that are every check once, part 1 lighter', () => {
    const names = [...Object.keys(SLOW), 'new-one.mjs', 'another.mjs'];
    const one = shardOf(names, 1, 2);
    const two = shardOf(names, 2, 2);
    expect([...one, ...two].sort()).toEqual([...names].sort());
    expect(new Set([...one, ...two]).size).toBe(names.length);
    const work = (part) => part.reduce((sum, name) => sum + (SLOW[name] ?? 120), 0);
    expect(work(one)).toBeLessThan(work(two));
    expect(shardOf([...names].reverse(), 1, 2)).toEqual(one);
    expect(shardOf(names, 1, 1)).toEqual(order(names));
    expect(shardFrom([])).toBeNull();
    expect(shardFrom(['--shard', '2/2'])).toEqual({ index: 2, count: 2 });
    expect(() => shardFrom(['--shard', '3/2'])).toThrow(/I\/N/);
    expect(() => shardFrom(['--shard', '1/5'])).toThrow(/I\/N/);
  });

  it('verify report: vitest\'s failure report for the tests, the end of anything else', () => {
    const log = ['ok   guards (1s)', 'FAIL npm audit (3s)', 'FAIL tests (9s)', '', '----- npm audit -----', 'npm audit: 2 problem(s)', '  high dompurify', '',
      '----- tests -----', ' ✓ passing file', 'noise', ' Failed Tests 1 ', ' FAIL  a.test.ts > breaks', 'AssertionError: expected 1 to be 2', ' Test Files  1 failed | 3 passed', '', '2 check(s) failed in 9s.'].join('\n');
    const found = sections(log);
    expect(found.map((s) => s.name)).toEqual(['npm audit', 'tests']);
    expect(excerpt(found[1]).join('\n')).toMatch(/^ Failed Tests 1 [\s\S]*AssertionError[\s\S]*Test Files/);
    expect(excerpt(found[1]).join('\n')).not.toMatch(/passing file/);
    expect(excerpt(found[0]).join('\n')).toMatch(/high dompurify/);
    const screens = screenFailures(['ok   a.mjs (1 s)', 'FAIL b.mjs (2 s)', '----- b.mjs -----', 'tap-size A 43x44', 'exit 1', '----- end b.mjs -----', 'FAIL design screen checks: 1 of 2 failed in 1 min: b.mjs'].join('\n'));
    expect(screens.failures).toEqual([{ name: 'b.mjs', lines: ['tap-size A 43x44', 'exit 1'] }]);
    expect(screens.summary).toHaveLength(1);
    expect(screenFailures('FAIL legal.mjs (phone) (2 s)\n----- legal.mjs (phone) -----\nwhy\n----- end legal.mjs (phone) -----').failures).toEqual([{ name: 'legal.mjs (phone)', lines: ['why'] }]);
    expect(sections('----- tests -----\n Failed Suites 1 \n FAIL x\n Test Files  1 failed\n----- end x -----').map((s) => s.name)).toEqual(['tests']);
  });
});
