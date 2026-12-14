// GitHub's checks of one commit (scripts/ci/githubChecks.mjs), as ship --cloud and release-test --cloud use them.
// Everything runs against a fake GitHub API and a fake git: nothing reaches GitHub and nothing is pushed.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { failedMessage, note, productionOrigin, refusedFallback, TEST_ORIGIN } from '../ship.mjs';
import { CheckTimeout } from './github.mjs';
import {
  cancelOwnRuns, cancelRuns, CHECK_BRANCH, githubPassOf, latestWorkflowRun, logExcerpt, nightlyWarning, plainLog, REFUSED,
  REFUSED_WHY, runFailure, sameFilesPassOf, startGitHubChecks, waitForRun,
} from './githubChecks.mjs';
import { githubShards, jobsFor, MAX_PARTS, NIGHTLY_SHARD_SECONDS, onlyFrom, SHARD_SECONDS, SLOW } from './screens.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const BRANCH = (suffix, agent = 'claude') => `check/${agent}-${SHA.slice(0, 12)}-${suffix}`;

const run = (fields = {}) => ({
  id: 10, head_sha: SHA, event: 'push', path: '.github/workflows/ci.yml', head_branch: BRANCH('abc123'), status: 'completed',
  conclusion: 'success', html_url: `https://github.example/runs/${fields.id ?? 10}`, ...fields,
});
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => String(body), headers: { get: () => null } });

/**
 * A fake GitHub: `runs()` is the workflow runs list at the moment asked (a function of the call count), `jobs` the
 * jobs of a run, `logs` each job's log text, `notes` each job's annotations. Records every request with its headers.
 */
function fakeGitHub({ runs = () => [], jobs = [], logs = {}, notes = {}, cancelled = [] } = {}) {
  const requests = [];
  let listed = 0;
  const fetchFn = async (url, options = {}) => {
    requests.push({ url, method: options.method ?? 'GET', auth: options.headers?.Authorization ?? null, redirect: options.redirect });
    const { pathname, searchParams } = new URL(url);
    if (url.startsWith('https://logs.example/')) return json(200, logs[pathname.split('/').pop()] ?? '');
    if (pathname.endsWith('/actions/workflows/ci.yml/runs')) {
      listed += 1;
      const all = runs(listed);
      const branch = searchParams.get('branch');
      return json(200, { workflow_runs: branch ? all.filter((r) => r.head_branch === branch) : all });
    }
    let match = pathname.match(/\/actions\/runs\/(\d+)\/jobs$/);
    if (match) return json(200, { jobs });
    match = pathname.match(/\/actions\/runs\/(\d+)\/cancel$/);
    if (match) { cancelled.push(Number(match[1])); return json(202, null); }
    match = pathname.match(/\/actions\/jobs\/(\d+)\/logs$/);
    if (match) {
      if (!(match[1] in logs)) return json(410, { message: 'Gone' });
      return { ok: false, status: 302, headers: { get: (name) => (name === 'location' ? `https://logs.example/${match[1]}` : null) } };
    }
    match = pathname.match(/\/check-runs\/(\d+)\/annotations$/);
    if (match) return json(200, notes[match[1]] ?? []);
    return json(404, { message: 'Not Found' });
  };
  return { fetchFn, requests, cancelled };
}

const fakeGit = () => {
  const calls = [];
  const git = (...args) => { calls.push(args.join(' ')); return { status: 0, stdout: '', stderr: '' }; };
  return Object.assign(git, { calls });
};
const clock = () => { let at = 0; return { now: () => at, wait: async (ms) => { at += ms; }, minutes: () => at / 60_000 }; };

describe('the run that counts for a commit', () => {
  it('is the newest run of ci.yml for a push of exactly that commit, and only newer than a given one when asked', async () => {
    const runs = [
      run({ id: 5, conclusion: 'failure' }), run({ id: 7 }), run({ id: 9, head_sha: OTHER }), run({ id: 11, event: 'pull_request' }),
      run({ id: 12, path: '.github/workflows/other.yml' }), run({ id: 13, event: 'schedule' }),
    ];
    const github = fakeGitHub({ runs: () => runs });
    expect((await latestWorkflowRun({ slug: 'o/r', sha: SHA, token: 't', fetchFn: github.fetchFn })).id).toBe(7);
    expect(await latestWorkflowRun({ slug: 'o/r', sha: SHA, token: 't', fetchFn: github.fetchFn, newerThan: 7 })).toBeNull();
    expect(github.requests[0].url).toBe(`https://api.github.com/repos/o/r/actions/workflows/ci.yml/runs?head_sha=${SHA}&event=push&per_page=50`);
    expect(github.requests[0].auth).toBe('Bearer t');
    await expect(latestWorkflowRun({ slug: 'o/r', sha: 'abc', token: 't', fetchFn: github.fetchFn })).rejects.toThrow(/full commit SHA/);
    await expect(latestWorkflowRun({ slug: 'o/r', sha: SHA, token: 't', fetchFn: async () => json(401, {}) })).rejects.toThrow(/401/);
  });

  it('is found as a pass only when that run ended "success"', async () => {
    const pass = async (conclusion, status = 'completed') => githubPassOf({ root: '.', head: SHA, deps: { slug: 'o/r', token: 't', fetchFn: fakeGitHub({ runs: () => [run({ status, conclusion })] }).fetchFn } });
    expect(await pass('success')).toEqual({ head: SHA, url: 'https://github.example/runs/10' });
    for (const [conclusion, status] of [['failure'], ['cancelled'], [null, 'in_progress']]) expect(await pass(conclusion, status)).toBeNull();
    expect(await githubPassOf({ root: '.', head: SHA, deps: { slug: 'o/r', token: 't', fetchFn: async () => { throw new Error('offline'); } } })).toBeNull();
  });
});

describe('waiting for GitHub', () => {
  // The run as GitHub shows it at `minutes`: queued until `queued`, then in progress until `done` (never when null).
  const timeline = (queued, done, extra = {}) => (minutes) => [run({ ...(minutes < queued ? { status: 'queued', conclusion: null } : done === null || minutes < done ? { status: 'in_progress', conclusion: null } : {}), ...extra })];

  it('waits through the queue, counts its limit from the start of running, and reports a long queue', async () => {
    const time = clock();
    const logs = [];
    const at = timeline(50, 170);
    const { fetchFn } = fakeGitHub({ runs: () => at(time.minutes()) });
    const result = await waitForRun({ sha: SHA, slug: 'o/r', token: 't', log: (line) => logs.push(line), fetchFn, now: time.now, wait: time.wait });
    expect(result.ok).toBe(true);
    expect(time.minutes()).toBeGreaterThanOrEqual(170);
    expect(logs[0]).toMatch(/queued on a{12}/);
    expect(logs.filter((line) => line.includes("in GitHub's queue")).map((line) => line.match(/waited (\d+) min/)[1])).toEqual(['30']);
    expect(logs.some((line) => /running on a{12}, after 50 min queued/.test(line))).toBe(true);
  });

  it('says on a busy day whether it is queued or running, how long it has waited, the limit, and parts still queued (BW-7)', async () => {
    const time = clock();
    const logs = [];
    const at = timeline(3, 8);
    const jobs = [{ id: 1, name: 'checks', status: 'in_progress' }, { id: 2, name: 'choose', status: 'completed' }, { id: 3, name: 'screens 1/2', status: 'queued' }, { id: 4, name: 'screens 2/2', status: 'queued' }];
    const { fetchFn } = fakeGitHub({ runs: () => at(time.minutes()), jobs });
    await waitForRun({ sha: SHA, slug: 'o/r', token: 't', log: (line) => logs.push(line), fetchFn, now: time.now, wait: time.wait });
    expect(logs.some((line) => /queued \d+ min, waiting for a free GitHub machine; waits up to 180 min/.test(line))).toBe(true);
    expect(logs.some((line) => /running \d+ min of at most 120; 1 of 4 jobs done, 2 queued for a free GitHub machine/.test(line))).toBe(true);
  });

  it('stops once the run itself goes past its limit, and at the queue cap, naming the run it leaves', async () => {
    let time = clock();
    let at = timeline(10, null);
    let error = await waitForRun({ sha: SHA, slug: 'o/r', token: 't', minutes: 60, log: () => {}, fetchFn: fakeGitHub({ runs: () => at(time.minutes()) }).fetchFn, now: time.now, wait: time.wait }).then(() => null, (thrown) => thrown);
    expect(error).toBeInstanceOf(CheckTimeout);
    expect(error.message).toMatch(/have run 60 min without finishing \(limit 60 min of running; time queued not counted\)/);
    expect(error.run.status).toBe('in_progress');
    expect(time.minutes()).toBeGreaterThan(70);
    expect(time.minutes()).toBeLessThan(71);

    time = clock();
    at = timeline(Infinity, null);
    error = await waitForRun({ sha: SHA, slug: 'o/r', token: 't', log: () => {}, fetchFn: fakeGitHub({ runs: () => at(time.minutes()) }).fetchFn, now: time.now, wait: time.wait }).then(() => null, (thrown) => thrown);
    expect(error).toBeInstanceOf(CheckTimeout);
    expect(error.message).toMatch(/still queued after 180 min/);
    expect(error.run.status).toBe('queued');
  });

  it('gives up when the push starts no run, and says what to look at', async () => {
    const time = clock();
    const error = await waitForRun({ sha: SHA, slug: 'o/r', token: 't', log: () => {}, fetchFn: fakeGitHub().fetchFn, now: time.now, wait: time.wait }).then(() => null, (thrown) => thrown);
    expect(error).toBeInstanceOf(CheckTimeout);
    expect(error.run).toBeNull();
    expect(error.message).toMatch(/No GitHub run of ci\.yml appeared on a{12} within 5 min.*enabled.*\[skip ci\]/);
  });

  it('keeps waiting while GitHub does not answer, and says so', async () => {
    const time = clock();
    const logs = [];
    let polls = 0;
    const fetchFn = async (url) => { polls += 1; return polls < 3 ? json(502, {}) : fakeGitHub({ runs: () => [run()] }).fetchFn(url); };
    expect((await waitForRun({ sha: SHA, slug: 'o/r', token: 't', log: (line) => logs.push(line), fetchFn, now: time.now, wait: time.wait })).ok).toBe(true);
    expect(logs.filter((line) => line.startsWith('(GitHub not answering: GitHub answered 502'))).toHaveLength(2);
  });
});

describe('a check branch and its run', () => {
  it('pushes a check branch, waits for the result on exactly that commit, deletes the branch', async () => {
    const git = fakeGit();
    const time = clock();
    const github = fakeGitHub({ runs: (n) => (n === 1 ? [] : n < 4 ? [run({ status: 'in_progress', conclusion: null })] : [run()]) });
    const started = await startGitHubChecks({ root: '.', head: SHA, agent: 'claude', log: () => {}, deps: { token: 't', slug: 'o/r', git, suffix: 'abc123', fetchFn: github.fetchFn, now: time.now, wait: time.wait } });
    expect(git.calls).toEqual([`push --no-progress origin ${SHA}:refs/heads/${BRANCH('abc123')}`]);
    const result = await started.wait();
    expect(result).toMatchObject({ ok: true, url: 'https://github.example/runs/10', refused: false });
    expect(git.calls.at(-1)).toBe(`push --no-progress origin --delete refs/heads/${BRANCH('abc123')}`);
    expect(CHECK_BRANCH.test(BRANCH('abc123'))).toBe(true);
    await expect(startGitHubChecks({ root: '.', head: SHA, agent: 'feature', deps: { token: 't', slug: 'o/r', git } })).rejects.toThrow(/claude or codex/);
  });

  it('reuses a pass and a run still going without pushing, and stops on an earlier failure, showing it', async () => {
    const git = fakeGit();
    const time = clock();
    const deps = (runs, extra = {}) => ({ token: 't', slug: 'o/r', git, fetchFn: fakeGitHub({ runs, ...extra }).fetchFn, now: time.now, wait: time.wait });
    expect(await (await startGitHubChecks({ root: '.', head: SHA, agent: 'codex', log: () => {}, deps: deps(() => [run()]) })).wait()).toMatchObject({ ok: true });
    const going = await startGitHubChecks({ root: '.', head: SHA, agent: 'codex', log: () => {}, deps: deps((n) => [run(n < 3 ? { status: 'queued', conclusion: null } : {})]) });
    expect((await going.wait()).ok).toBe(true);
    const logs = [];
    const failed = await startGitHubChecks({ root: '.', head: SHA, agent: 'codex', log: (line) => logs.push(line), deps: deps(() => [run({ conclusion: 'failure' })], { jobs: [{ id: 3, name: 'checks', status: 'completed', conclusion: 'failure', html_url: 'https://github.example/job/3', steps: [{ name: 'Run npm test', conclusion: 'failure' }] }], logs: { 3: 'x\n##[group]Run npm test\nboom\n##[error]Process completed with exit code 1.' } }) });
    expect(await failed.wait()).toMatchObject({ ok: false, refused: false });
    expect(git.calls).toEqual([]);
    expect(logs.join('\n')).toMatch(/already ended "failure".*--recheck/s);
    expect(logs.join('\n')).toMatch(/job "checks" ended "failure", at step "Run npm test"/);
  });

  it('runs a failed or cancelled commit again (--recheck for a failure) and counts only a newer run', async () => {
    for (const [conclusion, recheck] of [['failure', true], ['cancelled', false]]) {
      const git = fakeGit();
      const time = clock();
      const old = run({ id: 7, conclusion });
      const github = fakeGitHub({ runs: (n) => (n === 1 ? [old] : n === 2 ? [old] : [run({ id: 30 }), old]) });
      const started = await startGitHubChecks({ root: '.', head: SHA, agent: 'claude', recheck, log: () => {}, deps: { token: 't', slug: 'o/r', git, suffix: 'def456', fetchFn: github.fetchFn, now: time.now, wait: time.wait } });
      expect(git.calls[0]).toBe(`push --no-progress origin ${SHA}:refs/heads/${BRANCH('def456')}`);
      const result = await started.wait();
      expect(result.ok).toBe(true);
      expect(result.run.id).toBe(30);
    }
  });

  it('cancels its own run, then deletes the branch, when stopped before the result (the local checks failed)', async () => {
    const git = fakeGit();
    const cancels = [];
    const logs = [];
    const started = await startGitHubChecks({ root: '.', head: SHA, agent: 'claude', log: (line) => logs.push(line), deps: { token: 't', slug: 'o/r', git, suffix: 'aaa111', now: () => 1000, cancel: (branch, options) => { cancels.push([branch, options]); return { cancelled: [41], error: null }; }, fetchFn: fakeGitHub().fetchFn } });
    started.cleanup();
    started.cleanup();
    // Pushed a moment ago: it looks again until the run exists.
    expect(cancels).toEqual([[BRANCH('aaa111'), { attempts: 4 }]]);
    expect(git.calls).toEqual([`push --no-progress origin ${SHA}:refs/heads/${BRANCH('aaa111')}`, `push --no-progress origin --delete refs/heads/${BRANCH('aaa111')}`]);
    expect(logs.some((line) => line.startsWith(`Cancelled GitHub's run 41 of ${BRANCH('aaa111')}`))).toBe(true);
    // When it cannot cancel, it says so and still deletes the branch.
    const quiet = await startGitHubChecks({ root: '.', head: SHA, agent: 'codex', log: (line) => logs.push(line), deps: { token: 't', slug: 'o/r', git, suffix: 'bbb222', now: () => 0, cancel: () => ({ cancelled: [], error: 'GitHub answered 403' }), fetchFn: fakeGitHub().fetchFn } });
    quiet.cleanup();
    expect(logs.some((line) => line.includes('Could not cancel') && line.includes('GitHub answered 403'))).toBe(true);
    expect(git.calls.at(-1)).toBe(`push --no-progress origin --delete refs/heads/${BRANCH('bbb222', 'codex')}`);
  });

  it('leaves the run going and keeps the branch when only the wait timed out; cancels when no run appeared', async () => {
    let git = fakeGit();
    let time = clock();
    const cancels = [];
    const logs = [];
    const going = fakeGitHub({ runs: (n) => (n === 1 ? [] : [run({ status: 'in_progress', conclusion: null })]) });
    let started = await startGitHubChecks({ root: '.', head: SHA, agent: 'claude', log: (line) => logs.push(line), deps: { token: 't', slug: 'o/r', git, suffix: 'ccc333', cancel: (b) => { cancels.push(b); return { cancelled: [], error: null }; }, fetchFn: going.fetchFn, now: time.now, wait: time.wait } });
    await expect(started.wait()).rejects.toBeInstanceOf(CheckTimeout);
    expect(cancels).toEqual([]);
    expect(git.calls).toEqual([`push --no-progress origin ${SHA}:refs/heads/${BRANCH('ccc333')}`]);
    expect(logs.some((line) => line.startsWith(`Left GitHub's run of ${BRANCH('ccc333')} going and kept the branch`))).toBe(true);

    git = fakeGit();
    time = clock();
    started = await startGitHubChecks({ root: '.', head: SHA, agent: 'claude', log: () => {}, deps: { token: 't', slug: 'o/r', git, suffix: 'ddd444', cancel: (b) => { cancels.push(b); return { cancelled: [], error: null }; }, fetchFn: fakeGitHub().fetchFn, now: time.now, wait: time.wait } });
    const error = await started.wait().then(() => null, (thrown) => thrown);
    expect(error.run).toBeNull();
    expect(cancels).toEqual([BRANCH('ddd444')]);
    expect(git.calls.at(-1)).toBe(`push --no-progress origin --delete refs/heads/${BRANCH('ddd444')}`);
  });

  it('says plainly when GitHub refused to start the jobs (billing), and how to check meanwhile', async () => {
    const git = fakeGit();
    const time = clock();
    const logs = [];
    const refusal = 'The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the \'Billing & plans\' section in your settings';
    const github = fakeGitHub({
      runs: (n) => (n === 1 ? [] : [run({ conclusion: 'failure' })]),
      jobs: [{ id: 5, name: 'checks', status: 'completed', conclusion: 'failure', html_url: 'https://github.example/job/5', steps: [], check_run_url: 'https://api.github.com/repos/o/r/check-runs/5' }],
      notes: { 5: [{ message: refusal }] },
    });
    const started = await startGitHubChecks({ root: '.', head: SHA, agent: 'claude', log: (line) => logs.push(line), deps: { token: 't', slug: 'o/r', git, suffix: 'eee555', fetchFn: github.fetchFn, now: time.now, wait: time.wait } });
    const result = await started.wait();
    expect(result).toMatchObject({ ok: false, refused: true });
    expect(logs.join('\n')).toContain(`GitHub: ${refusal}`);
    expect(logs.join('\n')).toMatch(/would not start the jobs.*on this computer/);
    expect(REFUSED.test(refusal)).toBe(true);
    // ship and release-test then run every check on this computer by themselves, after a loud notice (BW-6).
    expect(refusedFallback(SHA, result.url, 'ship.mjs')).toMatch(/^={100}\nGITHUB ACTIONS REFUSED TO RUN THE CHECKS ON a{12} \(billing or the account's spending limit: https:\/\/github\.example\/runs\/10\)\.\nNothing is wrong with the commit\. ship\.mjs now runs every check on this computer instead, as --local does\.\n.*\n={100}$/);
    expect(failedMessage(SHA, { refused: false, url: 'https://x/1' }, 'Nothing was applied or pushed.')).toBe("GitHub's checks failed on aaaaaaaaaaaa (https://x/1; what failed is shown above). Nothing was applied or pushed.");
  });
});

describe('a run GitHub never started (Saad, 14 Dec 2026)', () => {
  const start = async ({ conclusion, jobs = [], workflowChanged = false }) => {
    const calls = [];
    const git = (...args) => {
      calls.push(args.join(' '));
      if (args[0] === 'merge-base') return { status: 0, stdout: `${OTHER}\n`, stderr: '' };
      if (args[0] === 'diff') return { status: workflowChanged ? 1 : 0, stdout: '', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    };
    git.calls = calls;
    const time = clock();
    const logs = [];
    const github = fakeGitHub({ runs: (n) => (n === 1 ? [] : [run({ conclusion })]), jobs });
    const started = await startGitHubChecks({ root: '.', head: SHA, agent: 'claude', log: (line) => logs.push(line), deps: { token: 't', slug: 'o/r', git, suffix: 'fff666', fetchFn: github.fetchFn, now: time.now, wait: time.wait } });
    return { result: await started.wait(), logs: logs.join('\n'), calls };
  };

  it('is a refusal when it ended startup_failure or with no job, and ship and release-test then check on this computer', async () => {
    const startup = await start({ conclusion: 'startup_failure' });
    expect(startup.result).toMatchObject({ ok: false, refused: true, refusedWhy: REFUSED_WHY.startup });
    expect(startup.logs).toContain('GitHub would not start the jobs (GitHub could not start the run: startup_failure)');
    expect(startup.calls).toContain(`diff --quiet ${OTHER} ${SHA} -- .github/workflows`);
    const empty = await start({ conclusion: 'failure' });
    expect(empty.result).toMatchObject({ ok: false, refused: true, refusedWhy: REFUSED_WHY.noJobs });
    expect(refusedFallback(SHA, empty.result.url, 'ship.mjs', empty.result.refusedWhy)).toMatch(/^={100}\nGITHUB ACTIONS REFUSED TO RUN THE CHECKS ON a{12} \(GitHub ended the run without starting a job: https:\/\/github\.example\/runs\/10\)\.\nNothing is wrong with the commit\. ship\.mjs now runs every check on this computer instead, as --local does\.\nTell the coordinating session so the owner can see why GitHub Actions did not start; until then each release checks here\.\n={100}$/);
  });

  it('is the commit\'s own failure when the commit changes the workflow, and a stopped run is never a refusal', async () => {
    const own = await start({ conclusion: 'startup_failure', workflowChanged: true });
    expect(own.result).toMatchObject({ ok: false, refused: false, refusedWhy: '' });
    expect(own.logs).toContain('GitHub could not start the run: startup_failure, and aaaaaaaaaaaa changes .github/workflows: that may be what stopped it, so it counts as this commit\'s failure, not a refusal.');
    const stopped = await start({ conclusion: 'cancelled' });
    expect(stopped.result).toMatchObject({ ok: false, refused: false, cancelled: true });
    const jobs = [{ id: 5, name: 'static', status: 'completed', conclusion: 'failure', html_url: 'https://github.example/job/5', steps: [{ name: 'Run npm ci', conclusion: 'failure' }] }];
    expect((await start({ conclusion: 'failure', jobs })).result).toMatchObject({ ok: false, refused: false });
  });
});

describe('checking again only what changed since the same work passed (owner, 14 Dec 2026)', () => {
  it('names the earlier passed commit at the end of the check branch, which stays a check branch', async () => {
    const git = fakeGit();
    const time = clock();
    const logs = [];
    const github = fakeGitHub({ runs: (n) => (n === 1 ? [] : [run({})]) });
    const started = await startGitHubChecks({ root: '.', head: SHA, agent: 'codex', since: OTHER, log: (line) => logs.push(line), deps: { token: 't', slug: 'o/r', git, suffix: 'abc123', fetchFn: github.fetchFn, now: time.now, wait: time.wait } });
    const branch = `check/codex-${SHA.slice(0, 12)}-abc123s${OTHER}`;
    expect(git.calls[0]).toBe(`push --no-progress origin ${SHA}:refs/heads/${branch}`);
    expect(CHECK_BRANCH.test(branch)).toBe(true);
    expect(logs[0]).toMatch(/of what changed since bbbbbbbbbbbb, whose checks passed/);
    expect((await started.wait()).ok).toBe(true);
    await expect(startGitHubChecks({ root: '.', head: SHA, agent: 'codex', since: SHA, deps: { token: 't', slug: 'o/r', git, fetchFn: github.fetchFn } })).rejects.toThrow(/another full commit id/);
    await expect(startGitHubChecks({ root: '.', head: SHA, agent: 'codex', since: 'main', deps: { token: 't', slug: 'o/r', git, fetchFn: github.fetchFn } })).rejects.toThrow(/another full commit id/);
  });

  it('carries over the result of another commit with the same files on the same parent files', async () => {
    const TREE = 'd'.repeat(40);
    const PARENT_TREE = 'e'.repeat(40);
    const PARENT = 'f'.repeat(40);
    const git = (...args) => ({ ok: true, out: args.at(-1).endsWith('^1^{tree}') ? `${PARENT_TREE}\n` : `${TREE}\n` });
    const other = run({ id: 20, head_sha: OTHER, head_branch: `check/claude-${OTHER.slice(0, 12)}-a1b2c3`, head_commit: { tree_id: TREE } });
    const fetchFn = async (url) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/actions/workflows/ci.yml/runs')) return json(200, { workflow_runs: [other] });
      if (pathname.endsWith(`/git/commits/${OTHER}`)) return json(200, { parents: [{ sha: PARENT }] });
      if (pathname.endsWith(`/git/commits/${PARENT}`)) return json(200, { tree: { sha: PARENT_TREE } });
      return json(404, {});
    };
    expect(await sameFilesPassOf({ root: '.', head: SHA, deps: { slug: 'o/r', token: 't', fetchFn, git } })).toEqual({ head: OTHER, url: 'https://github.example/runs/20' });
    const elsewhere = async (url) => (new URL(url).pathname.endsWith(`/git/commits/${PARENT}`) ? json(200, { tree: { sha: TREE } }) : fetchFn(url));
    expect(await sameFilesPassOf({ root: '.', head: SHA, deps: { slug: 'o/r', token: 't', fetchFn: elsewhere, git } })).toBeNull();
    expect(await sameFilesPassOf({ root: '.', head: SHA, deps: { slug: 'o/r', token: 't', fetchFn: async () => json(500, {}), git } })).toBeNull();
  });
});

describe('a readable failure, without Google Cloud', () => {
  it('names each failed job and step and shows the end of its log, fetched from GitHub\'s address without the token', async () => {
    const log = [
      '2026-12-07T06:00:00.0000000Z ##[group]Run npm ci', '2026-12-07T06:00:01.0000000Z added 900 packages',
      '2026-12-07T06:01:00.0000000Z ##[group]Run node scripts/npm-audit.mjs', '2026-12-07T06:01:01.0000000Z \x1b[31mnpm audit: 2 problem(s)\x1b[0m',
      '2026-12-07T06:01:02.0000000Z   high dompurify: example', '2026-12-07T06:01:03.0000000Z ##[error]Process completed with exit code 1.',
      '2026-12-07T06:01:04.0000000Z Post job cleanup.',
    ].join('\n');
    const github = fakeGitHub({
      jobs: [
        { id: 1, name: 'checks', status: 'completed', conclusion: 'failure', html_url: 'https://github.example/job/1', steps: [{ name: 'Run npm ci', conclusion: 'success' }, { name: 'Run node scripts/npm-audit.mjs', conclusion: 'failure' }] },
        { id: 2, name: 'screens 1/2', status: 'completed', conclusion: 'success', steps: [] },
        { id: 4, name: 'screens 2/2', status: 'completed', conclusion: 'failure', html_url: 'https://github.example/job/4', steps: [{ name: 'The screen checks of this part', conclusion: 'failure' }] },
      ],
      logs: { 1: log },
    });
    const { refused, lines } = await runFailure({ slug: 'o/r', token: 't', run: run({ conclusion: 'failure' }), fetchFn: github.fetchFn });
    expect(refused).toBe(false);
    const text = lines.join('\n');
    expect(text).toContain('--- job "checks" ended "failure", at step "Run node scripts/npm-audit.mjs": https://github.example/job/1');
    expect(text).toContain('##[group]Run node scripts/npm-audit.mjs\nnpm audit: 2 problem(s)\n  high dompurify: example\n##[error]Process completed with exit code 1.');
    expect(text).not.toContain('added 900 packages');
    expect(text).not.toContain('screens 1/2');
    // A log GitHub no longer has is named, with the job's address.
    expect(text).toMatch(/job "screens 2\/2" ended "failure".*\n\s+\(could not read its log: GitHub answered 410 for the log; open the address above\)/);
    // The token goes to api.github.com only, never to the log's signed address.
    const toLogs = github.requests.filter((request) => request.url.startsWith('https://logs.example/'));
    expect(toLogs).toHaveLength(1);
    expect(toLogs[0].auth).toBeNull();
    expect(github.requests.find((request) => request.url.endsWith('/actions/jobs/1/logs')).redirect).toBe('manual');
  });

  it('reads a stopped run as a failure: a part past its time limit or cancelled part-way shows its log; unstarted parts on one line (m3)', async () => {
    const limit = 'The job running on runner GitHub Actions 12 has exceeded the maximum execution time of 45 minutes.';
    const github = fakeGitHub({
      jobs: [
        { id: 1, name: 'screens 3/15', status: 'completed', conclusion: 'cancelled', html_url: 'https://github.example/job/1', check_run_url: 'https://api.github.com/repos/o/r/check-runs/1', steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'The screen checks of this part', conclusion: 'cancelled' }] },
        { id: 2, name: 'checks', status: 'completed', conclusion: 'cancelled', html_url: 'https://github.example/job/2', steps: [{ name: 'Run npm test', conclusion: 'cancelled' }] },
        { id: 3, name: 'screens 4/15', status: 'completed', conclusion: 'cancelled', steps: [] },
        { id: 5, name: 'choose', status: 'completed', conclusion: 'success', steps: [] },
      ],
      notes: { 1: [{ message: limit }, { message: 'The operation was canceled.' }], 2: [{ message: 'The run was canceled by @someone.' }] },
      logs: { 1: '##[group]Run node scripts/ci/screens.mjs\nok   a.mjs (10 s)\nstill drawing b.mjs\n##[error]The operation was canceled.', 2: '##[group]Run npm test\n ✓ passing\n##[error]The operation was canceled.' },
    });
    const stopped = await runFailure({ slug: 'o/r', token: 't', run: run({ conclusion: 'cancelled' }), fetchFn: github.fetchFn });
    expect(stopped).toMatchObject({ refused: false, failedJobs: 2 });
    const text = stopped.lines.join('\n');
    expect(stopped.lines[0]).toBe("GitHub's run was stopped before it finished, which is a failure (a part ran past its time limit, or the run was cancelled on GitHub): https://github.example/runs/10");
    expect(stopped.lines[1]).toBe('Not started before the run stopped: screens 4/15.');
    expect(text).toContain(`--- job "screens 3/15" ran past its time limit and GitHub stopped it (${limit.replace(/\.$/, '')}), at step "The screen checks of this part": https://github.example/job/1`);
    expect(text).toMatch(/still drawing b\.mjs\n##\[error\]The operation was canceled\./);
    expect(text).toContain('--- job "checks" was stopped part-way (cancelled on GitHub), at step "Run npm test": https://github.example/job/2');
    expect(text).not.toContain('run again');
    expect(failedMessage(SHA, { refused: false, cancelled: true, url: 'https://x/1' }, 'Nothing was pushed to main.')).toBe("GitHub's checks failed on aaaaaaaaaaaa: the run was stopped before it finished (https://x/1; a part ran past its time limit or the run was cancelled on GitHub, as shown above). Nothing was pushed to main. Nothing passed: find why it stopped before running this again.");
    // A stopped run in which a job had already failed shows both.
    const mixed = fakeGitHub({
      jobs: [
        { id: 1, name: 'checks', status: 'completed', conclusion: 'cancelled', steps: [] },
        { id: 4, name: 'screens 2/2', status: 'completed', conclusion: 'failure', html_url: 'https://github.example/job/4', steps: [{ name: 'The screen checks of this part', conclusion: 'failure' }] },
      ],
      logs: { 4: '##[group]Run node scripts/ci/screens.mjs\nFAIL a.mjs\n##[error]Process completed with exit code 1.' },
    });
    const both = await runFailure({ slug: 'o/r', token: 't', run: run({ conclusion: 'cancelled' }), fetchFn: mixed.fetchFn });
    expect(both.failedJobs).toBe(1);
    expect(both.lines.join('\n')).toMatch(/Not started before the run stopped: checks\.\n--- job "screens 2\/2" ended "failure"[^\n]*\n----- end of its log -----\n[\s\S]*FAIL a\.mjs/);
  });

  it('shows a screen check\'s own failure report, and vitest\'s report for the tests', () => {
    const screens = plainLog(['##[group]Run node scripts/ci/screens.mjs --jobs 1 --only "$JOBS"', 'ok   a.mjs (10 s)', 'FAIL legal.mjs (phone) (50 s)', '----- legal.mjs (phone) -----', 'expected the list to draw', 'exit 1', '----- end legal.mjs (phone) -----', 'FAIL design screen checks: 1 of 2 failed in 1.0 min: legal.mjs (phone)', '##[error]Process completed with exit code 1.'].join('\n'));
    expect(logExcerpt(screens)).toEqual(['===== why screen check "legal.mjs (phone)" failed =====', 'expected the list to draw', 'exit 1', 'FAIL design screen checks: 1 of 2 failed in 1.0 min: legal.mjs (phone)']);
    const tests = plainLog(['##[group]Run npm test -- --maxWorkers=2', ...Array.from({ length: 200 }, (_, i) => ` ✓ passing ${i}`), ' Failed Tests 1', ' FAIL  src/a.test.ts > adds', 'AssertionError: expected 1 to be 2', '      Tests  1 failed | 200 passed (201)', '##[error]Process completed with exit code 1.'].join('\n'));
    const shown = logExcerpt(tests);
    expect(shown[0]).toBe(' Failed Tests 1');
    expect(shown).toContain('AssertionError: expected 1 to be 2');
    expect(shown.at(-1)).toBe('##[error]Process completed with exit code 1.');
    expect(shown.some((line) => line.includes('passing 1'))).toBe(false);
  });
});

describe('cancelling a stopped command\'s run', () => {
  it('cancels only that check branch\'s queued or running runs, looking again for a run not made yet', async () => {
    const cancelled = [];
    const waits = [];
    const branch = BRANCH('abc123');
    const runs = (n) => (n === 1 ? [] : [run({ id: 1, head_branch: branch, status: 'queued', conclusion: null }), run({ id: 2, head_branch: branch }), run({ id: 3, head_branch: 'main', status: 'in_progress', conclusion: null })]);
    const github = fakeGitHub({ runs, cancelled });
    expect(await cancelOwnRuns({ slug: 'o/r', branch, attempts: 4, token: 't', fetchFn: github.fetchFn, wait: async (ms) => waits.push(ms) })).toEqual({ cancelled: [1], error: null });
    expect(cancelled).toEqual([1]);
    expect(waits).toEqual([5000]);
    expect(github.requests.filter((r) => r.method === 'POST').map((r) => r.url)).toEqual(['https://api.github.com/repos/o/r/actions/runs/1/cancel']);
    expect(await cancelOwnRuns({ slug: 'o/r', branch: 'main', attempts: 1, token: 't', fetchFn: github.fetchFn })).toEqual({ cancelled: [], error: 'not a check branch: main' });
    expect((await cancelOwnRuns({ slug: 'o/r', branch, attempts: 1, token: 't', fetchFn: async () => json(403, {}) })).error).toMatch(/403/);
  });

  it('runs synchronously in a child process, with the token in its environment and never on its command line', () => {
    const calls = [];
    const result = cancelRuns(BRANCH('abc123'), { slug: 'o/r', token: 'secret-token', attempts: 4, run: (args, env) => { calls.push({ args, token: env.GH_TOKEN }); return { status: 0, stdout: '{"cancelled":[7],"error":null}\n' }; } });
    expect(result).toEqual({ cancelled: [7], error: null });
    expect(calls[0].args.slice(1)).toEqual(['cancel', 'o/r', BRANCH('abc123'), '4']);
    expect(calls[0].args.join(' ')).not.toContain('secret-token');
    expect(calls[0].token).toBe('secret-token');
    expect(cancelRuns('main', { run: () => { throw new Error('must not run'); } }).error).toMatch(/not a check branch/);
    expect(cancelRuns(BRANCH('abc123'), { slug: 'o/r', token: 't', run: () => ({ error: new Error('spawn ENOENT') }) })).toEqual({ cancelled: [], error: 'spawn ENOENT' });
  });
});

describe('GitHub\'s parts of the screen checks', () => {
  it('are every chosen job once, the same for the same jobs, a long job alone, about 8 minutes each', () => {
    const every = jobsFor(['legal.mjs', 'property.mjs', 'home.mjs', 'hr.mjs', 'mywork.mjs', 'new-check.mjs']);
    // Without the machine cap, which has its own test below.
    const parts = githubShards(every, { max: 99 });
    expect(parts.flatMap((part) => part.jobs.split('|')).sort()).toEqual([...every].sort());
    expect(githubShards([...every].reverse(), { max: 99 })).toEqual(parts);
    expect(githubShards([...every].reverse())).toEqual(githubShards(every));
    expect(parts.map((part) => part.name)).toEqual(parts.map((_, i) => `${i + 1}/${parts.length}`));
    for (const part of parts) {
      const jobs = part.jobs.split('|');
      const seconds = jobs.reduce((sum, job) => sum + (SLOW[job] ?? 120), 0);
      expect(jobs.length === 1 || seconds <= SHARD_SECONDS).toBe(true);
    }
    expect(githubShards(['huge.mjs'], { seconds: 10 })).toEqual([{ name: '1/1', jobs: 'huge.mjs' }]);
    expect(githubShards([])).toEqual([]);
  });

  it('never use more than MAX_PARTS machines: more work goes into that many longer parts, the least loaded first', () => {
    const slow = { 'a.mjs': 400, 'b.mjs': 300, 'c.mjs': 300, 'd.mjs': 200, 'e.mjs': 100 };
    // Parts of 400 s would be four; at most two machines, they are two of 700 and 600.
    expect(githubShards(Object.keys(slow), { seconds: 400, slow, max: 2 })).toEqual([
      { name: '1/2', jobs: 'a.mjs|d.mjs|e.mjs' },
      { name: '2/2', jobs: 'b.mjs|c.mjs' },
    ]);
    // Under the cap nothing changes.
    expect(githubShards(Object.keys(slow), { seconds: 400, slow, max: 4 })).toEqual(githubShards(Object.keys(slow), { seconds: 400, slow, max: 99 }));
  });

  // The real checks: a new one changes how many release parts there are, never this test (coordinator, 7 Dec 2026).
  const RENDERED = readdirSync(join(REPO, 'scripts/product/rendered')).filter((name) => name.endsWith('.mjs'));
  it(`runs all ${RENDERED.length} in release parts of at most SHARD_SECONDS or on all MAX_PARTS machines, and in 6 longer parts at night, each under the screens job limit (BW-2)`, () => {
    const all = jobsFor(RENDERED);
    const load = (part) => part.jobs.split('|').reduce((sum, job) => sum + (SLOW[job] ?? 120), 0);
    const ship = githubShards(all);
    const night = githubShards(all, { seconds: NIGHTLY_SHARD_SECONDS });
    for (const parts of [ship, night]) expect(parts.flatMap((part) => part.jobs.split('|')).sort()).toEqual([...all].sort());
    // A release part holds at most SHARD_SECONDS of work, unless it is one job longer than that, or the work needs more
    // than MAX_PARTS machines: then every machine is used and no part holds more than its even share plus one job
    // (owner, 14 Dec 2026: at most about 12 machines a run). A nightly part keeps its own limit.
    for (const part of night) expect(part.jobs.split('|').length === 1 || load(part) <= NIGHTLY_SHARD_SECONDS).toBe(true);
    const seconds = (job) => SLOW[job] ?? 120;
    const alone = all.filter((job) => seconds(job) > SHARD_SECONDS);
    const rest = all.filter((job) => seconds(job) <= SHARD_SECONDS).reduce((sum, job) => sum + seconds(job), 0);
    const needed = alone.length + Math.ceil(rest / SHARD_SECONDS);
    expect(ship.length).toBeLessThanOrEqual(MAX_PARTS);
    if (needed <= MAX_PARTS) {
      for (const part of ship) expect(part.jobs.split('|').length === 1 || load(part) <= SHARD_SECONDS).toBe(true);
      expect(ship.length).toBeGreaterThanOrEqual(needed);
    } else {
      expect(ship.length).toBe(MAX_PARTS);
      const total = all.reduce((sum, job) => sum + seconds(job), 0);
      const longest = Math.max(...all.map(seconds));
      for (const part of ship) expect(load(part)).toBeLessThanOrEqual(total / MAX_PARTS + longest);
    }
    // The nightly run is 6 parts (the cost in docs/deployment.md).
    expect(night.length).toBe(6);
    // About 2 minutes a part to set up; 90 minutes is the screens job's limit (ci.yml).
    expect(Math.max(...night.map(load)) / 60 + 2).toBeLessThan(90 / 1.5);
  });

  it('--only takes exact job names, a part of a split check by its name, and refuses anything else', () => {
    const files = ['a.mjs', 'legal.mjs'];
    expect(onlyFrom(['--only', 'a.mjs|legal.mjs (phone_ar)'], files)).toEqual(['a.mjs', 'legal.mjs (phone_ar)']);
    expect(onlyFrom(['--only', ''], files)).toEqual([]);
    expect(onlyFrom([], files)).toBeNull();
    expect(() => onlyFrom(['--only', 'legal.mjs'], files)).toThrow(/names no screen check job: legal\.mjs/);
    expect(() => onlyFrom(['--only', 'b.mjs'], files)).toThrow(/b\.mjs/);
    expect(() => onlyFrom(['--only'], files)).toThrow(/takes job names/);
  });

  it('the workflow runs each part through screens.mjs --only, and the tools push branches the workflow runs on', () => {
    const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toMatch(/branches: \[main, 'check\/\*\*'\]/);
    expect(ci).toContain(`bash -ceu 'npm ci --no-audit --no-fund && { node scripts/ci/preview-builds.mjs --only "$JOBS" --out previews || echo "The pages were not built: every check runs on Vite."; } && node scripts/ci/screens.mjs --jobs 1 --retry \${EVIDENCE:+--evidence "$EVIDENCE"} --only "$JOBS"'`);
    expect(CHECK_BRANCH.test('check/codex-0123456789ab-a1b2c3')).toBe(true);
    for (const name of ['ship/claude-0123456789ab-a1', 'fullcheck/claude-0123456789ab-a1', 'check/feature-0123456789ab-a1', 'main']) expect(CHECK_BRANCH.test(name)).toBe(false);
  });
});

describe('the nightly run, seen from ship and release-test (BW-3)', () => {
  const NOW = Date.parse('2026-12-09T08:00:00Z');
  const nightly = (fields) => run({ event: 'schedule', head_branch: 'main', created_at: '2026-12-08T21:00:05Z', ...fields });
  const ask = (runs) => nightlyWarning({ root: '.', deps: { slug: 'o/r', token: 't', now: () => NOW, fetchFn: fakeGitHub({ runs: () => runs }).fetchFn } });

  it('says nothing while the last nightly run is recent and passed, and warns when it is late, failed or missing', async () => {
    expect(await ask([nightly({ id: 20 })])).toBeNull();
    // Still running tonight: the last finished one decides.
    expect(await ask([nightly({ id: 21, status: 'in_progress', conclusion: null }), nightly({ id: 20, created_at: '2026-12-07T21:00:05Z' })])).toBeNull();
    expect(await ask([nightly({ id: 20, created_at: '2026-12-07T05:00:00Z' })])).toMatch(/^NOTE: GitHub's nightly run of every screen check last ran 51 h ago \(https:\/\/github\.example\/runs\/20\)/);
    expect(await ask([nightly({ id: 20, conclusion: 'failure' })])).toMatch(/^NOTE: GitHub's last nightly run of every screen check ended "failure" \(https:\/\/github\.example\/runs\/20; issue "Nightly screen checks failed"\)/);
    expect(await ask([])).toMatch(/^NOTE: GitHub has no nightly run of every screen check on record/);
    // A push run is no nightly run; GitHub not answering is no warning.
    expect(await ask([run({ id: 30 })])).toMatch(/no nightly run/);
    expect(await nightlyWarning({ root: '.', deps: { slug: 'o/r', token: 't', fetchFn: async () => { throw new Error('offline'); } } })).toBeNull();
  });
});

describe('ship.mjs waits for the test company unless APP_ORIGIN names another', () => {
  it('defaults to TEST and trims what the shell gives', () => {
    expect(TEST_ORIGIN).toBe('https://test.app.wassel.re');
    expect(productionOrigin({})).toBe(TEST_ORIGIN);
    expect(productionOrigin({ APP_ORIGIN: '  ' })).toBe(TEST_ORIGIN);
    expect(productionOrigin({ APP_ORIGIN: ' https://other.app.wassel.re/ ' })).toBe('https://other.app.wassel.re');
  });
});

describe('ship.mjs board notes never stop a ship', () => {
  it('warns and goes on when the branch is not registered, and retries a held board lock', () => {
    const warnings = [];
    const unregistered = () => { throw new Error('Register this worktree before updating it.'); };
    expect(note('/w', 'Pushed abc to main', { record: unregistered, warn: (line) => warnings.push(line) })).toBeUndefined();
    expect(warnings).toEqual([expect.stringMatching(/^The session board was not updated \(Register this worktree before updating it\.\); the ship goes on\. Note it there by hand: Pushed abc to main$/)]);
    let calls = 0;
    const busy = () => { calls += 1; if (calls < 3) throw new Error('Lock held by another session'); return 'noted'; };
    expect(note('/w', 'x', { record: busy, warn: () => { throw new Error('no warning expected'); }, pause: 1 })).toBe('noted');
    expect(calls).toBe(3);
    const always = () => { calls += 1; throw new Error('Lock held by another session'); };
    calls = 0;
    expect(note('/w', 'x', { record: always, warn: (line) => warnings.push(line), pause: 1 })).toBeUndefined();
    expect(calls).toBe(21);
  });
});
