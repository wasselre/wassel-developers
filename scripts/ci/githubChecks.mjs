#!/usr/bin/env node
/**
 * The checks of one commit on GitHub (owner decision, 7 Dec 2026: GitHub does all the checks; Google Cloud only applies
 * the test company's migrations and deploys). scripts/ship.mjs and scripts/fleet/release-test.mjs use it by default
 * (CLOUD_CHECKS_BY_DEFAULT, scripts/ci/switches.mjs; --local runs the checks on the computer instead).
 *
 * It pushes the commit to a temporary branch check/<agent>-<sha12>-<random>, which starts GitHub's workflow
 * "Independent foundation" (.github/workflows/ci.yml) on exactly that commit and no Cloud Build trigger (theirs follow
 * main, ship/, fullcheck/ and db-release/test). That run is every check of `node scripts/verify.mjs --full` but the
 * screen checks (jobs `static`, `build` and `units`, at once; `units` runs the unit tests the commit's diff reaches,
 * scripts/ci/unit-tests.mjs), and of the screen checks only the ones for the screens the commit's diff against main
 * edits (jobs `choose`, `preview` and `screens`; scripts/ci/github-screens.mjs). It waits for that run's result, then
 * deletes the branch (the result stays on the commit).
 *
 * Only a run of ci.yml for a push of exactly this commit counts: a pull request's run tests GitHub's merge commit, the
 * nightly run skips the quick checks, and a run on any other commit never counts, even with the same files. A push to
 * main of the same commit runs the same checks (and every unit test), so its result counts too.
 *
 *   - A result that already exists is reused: a pass counts, a failure stops (the failure is shown), unless `recheck`
 *     asks for a new run (a result that depends on the date or on timing); a run still going is waited for. A
 *     cancelled run is no result: the checks run again, and only a newer run counts.
 *   - The wait is queue-safe: GitHub may hold a run queued while the account's jobs are busy. Its time limit counts from
 *     when the run is in progress, never its time queued; a long queue is reported and still waited for, up to a cap.
 *   - Stopped before the result is in (the local checks failed, Ctrl-C), it cancels the branch's own run, queued or
 *     running, and only that branch's (cancelRuns, synchronous; best effort), then deletes the branch. A time limit of
 *     the wait (CheckTimeout with a run) cancels nothing and keeps the branch: the run is still going, its jobs still
 *     fetch the branch, and its result lands on the commit, where running the same command again uses it.
 *   - A failure is shown without Google Cloud's tools: each failed job and step, and the end of its log (for a screen
 *     check, its own failure report) from GitHub's API. When GitHub refused to start the jobs (billing or the account's
 *     spending limit, a run that never started, startup_failure, or one that ended with no job) it says so plainly; ship
 *     and release-test then run the checks on this computer, as --local does (Saad, 14 Dec 2026). A run that never
 *     started on a commit that changes the workflow is that commit's failure, not a refusal: it may be what broke it.
 *   - `since` (ship): the same work's earlier commit whose checks passed, before a rebase onto a newer main. Its id ends
 *     the branch's name, and the run checks only what changed since (scripts/ci/skip-run.mjs sinceOf).
 *
 * GitHub access is the token scripts/ci/github.mjs finds (GH_TOKEN, `gh auth token`, git's credential); it is sent to
 * api.github.com only, never printed and never put on a command line.
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CheckTimeout, githubToken, repoSlug } from './github.mjs';
import { onInterrupt } from './onInterrupt.mjs';
import { excerpt, screenFailures } from './verify-report.mjs';

export const WORKFLOW = 'ci.yml';
export const WORKFLOW_PATH = '.github/workflows/ci.yml';
/** The temporary check branches: check/<claude|codex>-<sha12>-<random>. */
export const CHECK_BRANCH = /^check\/(claude|codex)-[0-9a-f]{12}-[0-9a-z]+$/;
/** GitHub's own words when it refuses to start a job over billing (seen on 6 Dec 2026, run 47627817499). */
export const REFUSED = /recent account payments have failed|spending limit needs to be increased|billing & plans/i;
/** Why GitHub refused (runFailure's `refusedWhy`); only BILLING is certain not to be the commit's own doing. */
export const REFUSED_WHY = {
  billing: "billing or the account's spending limit",
  startup: 'GitHub could not start the run: startup_failure',
  noJobs: 'GitHub ended the run without starting a job',
};

const ONGOING = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const short = (sha) => String(sha).slice(0, 12);
const headers = (token) => ({ Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' });

/** A GET or POST to api.github.com: the parsed answer, or an error naming the status. */
async function api({ slug, token, fetchFn, path, method = 'GET' }) {
  const response = await fetchFn(`https://api.github.com/repos/${slug}/${path}`, { method, headers: headers(token) });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${method} ${path.split('?')[0]}.`);
  return response.status === 202 || response.status === 204 ? null : response.json();
}

/**
 * The newest run of ci.yml for a push of exactly commit `sha`, or null when there is none yet (GitHub lists no runs for
 * a commit it does not have). `newerThan` (a run id) ignores that run and older ones: the checks started again on the
 * same commit.
 */
export async function latestWorkflowRun({ slug, sha, token, fetchFn = fetch, newerThan = null }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`A full commit SHA is needed, not "${sha}".`);
  const answer = await api({ slug, token, fetchFn, path: `actions/workflows/${WORKFLOW}/runs?head_sha=${sha}&event=push&per_page=50` });
  const own = (answer?.workflow_runs ?? []).filter((run) => run.head_sha === sha && run.event === 'push'
    && String(run.path ?? '').split('@')[0] === WORKFLOW_PATH && (newerThan == null || run.id > newerThan));
  own.sort((a, b) => b.id - a.id);
  return own[0] ?? null;
}

/** Whether a run is still queued or going. */
export const ongoing = (run) => ONGOING.has(run?.status);

/**
 * Waits for the ci.yml run of commit `sha` to finish. Returns { ok, run }.
 *   - `minutes` counts from the first poll that sees the run in progress, never its time queued; past it the wait stops
 *     with CheckTimeout (the run goes on: GitHub ends each job at its own limit, ci.yml).
 *   - a queued run is waited for: past `queueMinutes` it is reported, again every 30 min, and still waited for, up to
 *     `queueCapMinutes`, where the wait stops with CheckTimeout.
 *   - no run within `appearMinutes`: CheckTimeout (the push started no run).
 */
export async function waitForRun({
  sha, slug, token, minutes = 120, queueMinutes = 30, queueCapMinutes = 180, appearMinutes = 5, pollSeconds = 20,
  log = console.log, newerThan = null, fetchFn = fetch, now = Date.now, wait = sleep,
}) {
  const min = (ms) => Math.floor(ms / 60_000);
  const started = now();
  let lastLog = 0;
  let seen = null;
  let seenAt = null;
  let runningAt = null;
  let queueReported = null;
  let answering = true;
  for (;;) {
    let run = null;
    try {
      run = await latestWorkflowRun({ slug, sha, token, fetchFn, newerThan });
      answering = true;
    } catch (error) {
      if (/A full commit SHA/.test(error.message)) throw error;
      answering = false;
      log(`(GitHub not answering: ${error.message}; trying again)`);
    }
    const at = now();
    if (run) {
      if (!seen) {
        seenAt = at;
        log(run.status === 'in_progress' || run.status === 'completed' ? `GitHub's checks started on ${short(sha)}: ${run.html_url}` : `GitHub's checks are queued on ${short(sha)}: ${run.html_url}`);
      }
      seen = run;
      if (run.status === 'in_progress' && runningAt === null) {
        runningAt = at;
        if (at - seenAt >= 60_000) log(`GitHub's checks are running on ${short(sha)}, after ${min(at - seenAt)} min queued.`);
      }
      if (run.status === 'completed') return { ok: run.conclusion === 'success', run };
    }
    if (!seen && (at - started) / 60_000 > appearMinutes) {
      throw new CheckTimeout(`No GitHub run of ${WORKFLOW} appeared on ${short(sha)} within ${appearMinutes} min: the push started none. Is the workflow "Independent foundation" enabled (gh workflow view ${WORKFLOW})? A commit message with [skip ci] also starts none.`, null);
    }
    if (runningAt !== null && (at - runningAt) / 60_000 > minutes) {
      throw new CheckTimeout(`GitHub's checks on ${short(sha)} have run ${min(at - runningAt)} min without finishing (limit ${minutes} min of running; time queued not counted): ${seen.html_url}`, seen);
    }
    if (seen && runningAt === null) {
      const queued = (at - seenAt) / 60_000;
      if (queued > queueCapMinutes) {
        throw new CheckTimeout(`GitHub's checks on ${short(sha)} are still queued after ${Math.floor(queued)} min${answering ? '' : ' (GitHub is not answering)'}: ${seen.html_url}`, seen);
      }
      if (queued > (queueReported === null ? queueMinutes : queueReported + 30)) {
        queueReported = queued;
        log(`GitHub's checks on ${short(sha)} have waited ${Math.floor(queued)} min in GitHub's queue (no free GitHub machine: the account's jobs are busy); still waiting, up to ${queueCapMinutes} min queued, then up to ${minutes} min running: ${seen.html_url}`);
      }
    }
    if (at - lastLog > 60_000) {
      lastLog = at;
      // On a busy day the run is queued, or running with parts still waiting for a free GitHub machine: say which, how
      // long it has waited and the limit (BW-7, 7 Dec 2026). The parts count is best effort.
      let state = !seen ? `not started yet (a run must appear within ${appearMinutes} min)`
        : runningAt === null ? `queued ${min(at - seenAt)} min, waiting for a free GitHub machine; waits up to ${queueCapMinutes} min`
          : `running ${min(at - runningAt)} min of at most ${minutes}`;
      if (runningAt !== null) {
        try {
          const { jobs = [] } = await api({ slug, token, fetchFn, path: `actions/runs/${seen.id}/jobs?filter=latest&per_page=100` }) ?? {};
          const waiting = jobs.filter((job) => job.status === 'queued' || job.status === 'waiting' || job.status === 'pending').length;
          const finished = jobs.filter((job) => job.status === 'completed').length;
          if (jobs.length) state += `; ${finished} of ${jobs.length} jobs done${waiting ? `, ${waiting} queued for a free GitHub machine` : ''}`;
        } catch { /* the count is only a help */ }
      }
      log(`Waiting for GitHub's checks on ${short(sha)} (${min(at - started)} min; ${state}${answering ? '' : '; GitHub not answering'})...`);
    }
    await wait(pollSeconds * 1000);
  }
}

/** A job log as plain lines: no terminal colours, no timestamps. */
export function plainLog(text) {
  return String(text).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split('\n').map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\r$/, ''));
}

/**
 * What to show of a failed job's log: a screen check's own failure reports; vitest's report for the tests; otherwise
 * the failed step's own lines up to GitHub's first error, at most `tail` of them.
 */
export function logExcerpt(lines, { tail = 60 } = {}) {
  const screens = screenFailures(lines.join('\n'));
  if (screens.failures.length) {
    return screens.failures.flatMap((failure) => [`===== why screen check "${failure.name}" failed =====`, ...failure.lines.slice(-tail)]).concat(screens.summary);
  }
  const error = lines.findIndex((line) => line.startsWith('##[error]'));
  const end = error === -1 ? lines.length : error + 1;
  let start = Math.max(0, end - 1);
  while (start > 0 && !lines[start].startsWith('##[group]Run ')) start -= 1;
  const step = lines.slice(start, end);
  if (step.some((line) => /Failed (Tests|Suites) \d+|Unhandled (Errors?|Rejection)/.test(line))) {
    return [...excerpt({ name: 'tests', lines: step }, { max: 120, tail }), ...lines.slice(error, end)];
  }
  return step.slice(-tail);
}

/** A job's log through GitHub's signed address: fetched without the token, which stays with api.github.com. */
async function jobLog({ slug, token, fetchFn, id }) {
  const first = await fetchFn(`https://api.github.com/repos/${slug}/actions/jobs/${id}/logs`, { headers: headers(token), redirect: 'manual' });
  let response = first;
  if (first.status >= 300 && first.status < 400) {
    const location = first.headers?.get?.('location');
    if (!location || !/^https:\/\//.test(location)) throw new Error('GitHub gave no address for the log');
    response = await fetchFn(location, { redirect: 'follow' });
  }
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for the log`);
  return response.text();
}

/**
 * Why a run failed, readable without Google Cloud: { refused, lines, failedJobs }. Each failed job with its failed steps
 * and the end of its log; a job GitHub never started, with GitHub's own reason. A job GitHub stopped part-way (past its
 * time limit, timeout-minutes in ci.yml, or cancelled on GitHub) is a failure too and shows its log: this tool reads a
 * run only when it did not cancel it itself (it cancels a run only once nobody will read its result). Jobs a stopped run
 * never started are named on one line. `refused`: GitHub would not start the jobs, `refusedWhy` why (REFUSED_WHY:
 * billing or the spending limit, a startup_failure run, or a run that ended with no job and was not cancelled).
 * Never throws: what cannot be read is named, with the run's address.
 */
export async function runFailure({ slug, token, run, fetchFn = fetch }) {
  const lines = [];
  let refused = false;
  let refusedWhy = '';
  let failedJobs = 0;
  const notesOf = async (job) => {
    const checkRun = String(job.check_run_url ?? '').split('/check-runs/')[1] || job.id;
    return (await api({ slug, token, fetchFn, path: `check-runs/${checkRun}/annotations` }) ?? []).map((note) => String(note.message ?? '').trim()).filter(Boolean);
  };
  try {
    const { jobs = [] } = await api({ slug, token, fetchFn, path: `actions/runs/${run.id}/jobs?filter=latest&per_page=100` });
    if (run.conclusion === 'startup_failure') { refused = true; refusedWhy = REFUSED_WHY.startup; }
    else if (!jobs.length && run.conclusion !== 'cancelled') { refused = true; refusedWhy = REFUSED_WHY.noJobs; }
    const done = jobs.filter((job) => job.status === 'completed' && !['success', 'skipped', 'neutral'].includes(job.conclusion));
    // Cancelled before its first step: the run stopped before this job began, so it has no log to show.
    const unstarted = done.filter((job) => job.conclusion === 'cancelled' && !(job.steps ?? []).some((step) => step.conclusion && step.conclusion !== 'skipped'));
    const failed = done.filter((job) => !unstarted.includes(job));
    if (run.conclusion === 'cancelled') lines.push(`GitHub's run was stopped before it finished, which is a failure (a part ran past its time limit, or the run was cancelled on GitHub): ${run.html_url}`);
    else if (!failed.length) lines.push(`GitHub's run ended "${run.conclusion}" with no failed job: ${run.html_url}`);
    if (unstarted.length) lines.push(`Not started before the run stopped: ${unstarted.map((job) => job.name).join(', ')}.`);
    failedJobs = failed.length;
    for (const job of failed) {
      const steps = (job.steps ?? []).filter((step) => step.conclusion === 'failure' || step.conclusion === 'timed_out' || step.conclusion === 'cancelled');
      let why = `ended "${job.conclusion}"`;
      if (job.conclusion === 'cancelled' || job.conclusion === 'timed_out') {
        let messages = [];
        try { messages = await notesOf(job); } catch { /* the log below still says where it stopped */ }
        const limit = messages.find((message) => /exceeded the maximum execution time/i.test(message));
        why = limit || job.conclusion === 'timed_out' ? `ran past its time limit and GitHub stopped it${limit ? ` (${limit.replace(/\.$/, '')})` : ''}` : 'was stopped part-way (cancelled on GitHub)';
      }
      lines.push(`--- job "${job.name}" ${why}${steps.length ? `, at step ${steps.map((step) => `"${step.name}"`).join(', ')}` : ''}: ${job.html_url}`);
      if (!job.steps?.length) {
        let messages = [];
        try { messages = await notesOf(job); } catch (error) { messages = [`(could not read why: ${error.message})`]; }
        if (messages.some((message) => REFUSED.test(message))) { refused = true; refusedWhy = REFUSED_WHY.billing; }
        lines.push(...(messages.length ? messages.map((message) => `    GitHub: ${message}`) : ['    GitHub started no step of this job.']));
        continue;
      }
      try {
        const excerptLines = logExcerpt(plainLog(await jobLog({ slug, token, fetchFn, id: job.id })));
        lines.push('----- end of its log -----', ...excerptLines, '-----');
      } catch (error) {
        lines.push(`    (could not read its log: ${error.message}; open the address above)`);
      }
    }
  } catch (error) {
    lines.push(`(could not read the failed jobs: ${error.message}; open ${run.html_url})`);
  }
  return { refused, refusedWhy, lines, failedJobs };
}

/**
 * Cancels the ci.yml runs of `branch` (one temporary check branch) that are still queued or running: only that
 * branch's, never another's. Synchronous, so a stopped process can run it: a child node process does the requests, with
 * the token in its environment. A branch pushed a moment ago may not have its run yet, so it looks again (5 s apart,
 * `attempts` times) until it has seen one. Best effort: { cancelled: ids, error } and never throws.
 */
export function cancelRuns(branch, { slug, token, attempts = 1, run = (args, env) => spawnSync(process.execPath, args, { encoding: 'utf8', env, timeout: 60_000 }) } = {}) {
  if (!CHECK_BRANCH.test(branch)) return { cancelled: [], error: `not a check branch: ${branch}` };
  const child = run([fileURLToPath(import.meta.url), 'cancel', slug, branch, String(attempts)], { ...process.env, GH_TOKEN: token });
  try {
    if (child.error) throw child.error;
    const answer = JSON.parse(String(child.stdout ?? '').trim().split('\n').pop() || '{}');
    return { cancelled: answer.cancelled ?? [], error: answer.error ?? (child.status === 0 ? null : String(child.stderr || `exit ${child.status}`).trim()) };
  } catch (error) {
    return { cancelled: [], error: String(error.message).split('\n')[0] };
  }
}

/** The child side of cancelRuns. */
export async function cancelOwnRuns({ slug, branch, attempts, token, fetchFn = fetch, wait = sleep }) {
  if (!CHECK_BRANCH.test(branch)) return { cancelled: [], error: `not a check branch: ${branch}` };
  const cancelled = [];
  try {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const answer = await api({ slug, token, fetchFn, path: `actions/workflows/${WORKFLOW}/runs?branch=${encodeURIComponent(branch)}&event=push&per_page=20` });
      const own = (answer?.workflow_runs ?? []).filter((run) => run.head_branch === branch && run.event === 'push');
      for (const run of own.filter((r) => ongoing(r) && !cancelled.includes(r.id))) {
        await api({ slug, token, fetchFn, path: `actions/runs/${run.id}/cancel`, method: 'POST' });
        cancelled.push(run.id);
      }
      if (own.length || attempt === attempts) break;
      await wait(5000);
    }
    return { cancelled, error: null };
  } catch (error) {
    return { cancelled, error: String(error.message).split('\n')[0] };
  }
}

/**
 * Starts GitHub's checks of `head` (or finds their result) without waiting: the caller runs its light local checks
 * meanwhile. Returns { wait, cleanup }: `wait()` resolves to { ok, run, url, refused, cancelled } (cancelled: the run
 * was stopped before it finished, a failure); `cleanup()` cancels a run still going and deletes the temporary branch, and must
 * run once the result is in (wait does it; it also runs if the process is stopped).
 */
export async function startGitHubChecks({ root, head, agent, recheck = false, since = null, log = console.log, deps = {} }) {
  if (!/^(claude|codex)$/.test(agent)) throw new Error('The check branch names a claude or codex session.');
  if (since !== null && (!/^[0-9a-f]{40}$/.test(since) || since === head)) throw new Error('`since` is another full commit id.');
  const slug = deps.slug ?? repoSlug(root);
  const token = deps.token ?? githubToken(root);
  const fetchFn = deps.fetchFn ?? fetch;
  const git = deps.git ?? ((...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }));
  const suffix = deps.suffix ?? randomBytes(3).toString('hex');
  const cancel = deps.cancel ?? ((branch, options) => cancelRuns(branch, { slug, token, ...options }));
  const now = deps.now ?? Date.now;

  // Whether the commit changes the workflow itself (against where it meets main): then a run GitHub never started may
  // be the commit's own doing, and is its failure.
  const changesWorkflow = () => {
    const base = git('merge-base', 'origin/main', head);
    const from = String(base.stdout ?? '').trim();
    if (base.status !== 0 || !/^[0-9a-f]{40}$/.test(from)) return true;
    return git('diff', '--quiet', from, head, '--', '.github/workflows').status !== 0;
  };

  async function report(run) {
    if (run.conclusion === 'success') return { ok: true, run, url: run.html_url, refused: false };
    const failure = await runFailure({ slug, token, run, fetchFn });
    const { lines, failedJobs } = failure;
    let { refused, refusedWhy } = failure;
    log(`GitHub's checks ended "${run.conclusion}" on ${short(head)}: ${run.html_url}\n${lines.join('\n')}`);
    if (refused && refusedWhy !== REFUSED_WHY.billing && changesWorkflow()) {
      log(`${refusedWhy}, and ${short(head)} changes .github/workflows: that may be what stopped it, so it counts as this commit's failure, not a refusal.`);
      refused = false;
      refusedWhy = '';
    }
    if (refused) log(`GitHub would not start the jobs (${refusedWhy}). Nothing is wrong with the commit; ship and release-test run the checks on this computer instead (as --local) until GitHub Actions runs again.`);
    return { ok: false, run, url: run.html_url, refused, refusedWhy, cancelled: run.conclusion === 'cancelled', failedJobs };
  }

  let existing = await latestWorkflowRun({ slug, sha: head, token, fetchFn });
  // A cancelled run (a stopped command's run) is no result: the checks run again and only a newer run counts.
  let newerThan = null;
  if (existing?.status === 'completed' && existing.conclusion === 'cancelled') { newerThan = existing.id; existing = null; }
  const failed = existing?.status === 'completed' && existing.conclusion !== 'success';
  if (failed && !recheck) {
    log(`GitHub's checks already ended "${existing.conclusion}" on ${short(head)}: ${existing.html_url}\n(run again with --recheck to run them again on this commit)`);
    const result = await report(existing);
    return { wait: async () => result, cleanup: () => {} };
  }
  if (existing?.status === 'completed' && !failed) {
    log(`GitHub's checks already passed on ${short(head)}: ${existing.html_url}`);
    return { wait: async () => report(existing), cleanup: () => {} };
  }
  if (failed) newerThan = existing.id;
  if (existing && ongoing(existing)) log(`GitHub's checks are already running on ${short(head)}: ${existing.html_url}`);
  const needRun = !existing || failed;

  let pushed = null;
  let pushedAt = 0;
  let settled = false;
  let leftRunning = false;
  let forget = () => {};
  // Before the result is in, the branch's run is cancelled first: nobody will read it. Not after a time limit
  // (leftRunning): that run is queued or running, its jobs still fetch the branch, and its result counts for this commit.
  const dropBranch = () => {
    if (!pushed) return;
    const branch = pushed;
    pushed = null;
    if (leftRunning) {
      log(`Left GitHub's run of ${branch} going and kept the branch (only the wait stopped): its result lands on ${short(head)}, and running this again on that same commit waits for it or uses it. Delete the branch afterwards: git push origin --delete ${branch}`);
      return;
    }
    if (!settled) {
      log(`Cancelling GitHub's run of ${branch} (stopped before its result)...`);
      const { cancelled, error } = cancel(branch, { attempts: now() - pushedAt < 60_000 ? 4 : 1 });
      if (cancelled.length) log(`Cancelled GitHub's run ${cancelled.join(', ')} of ${branch}.`);
      if (error) log(`(Could not cancel GitHub's run of ${branch}: ${error}. Cancel it in GitHub's Actions tab; its result is not used.)`);
    }
    git('push', '--no-progress', 'origin', '--delete', `refs/heads/${branch}`);
  };
  const cleanup = () => {
    forget();
    dropBranch();
  };
  if (needRun) {
    // With `since`, the branch's name ends in s<since>: its run checks only what changed since that commit.
    const branch = `check/${agent}-${short(head)}-${suffix}${since ? `s${since}` : ''}`;
    forget = onInterrupt(dropBranch);
    const push = git('push', '--no-progress', 'origin', `${head}:refs/heads/${branch}`);
    if (push.status !== 0) { forget(); throw new Error(`Could not push ${branch} for GitHub's checks:\n${(push.stderr || push.stdout).trim()}`); }
    pushed = branch;
    pushedAt = now();
    log(since
      ? `Pushed ${branch}; GitHub runs every check of verify.mjs --full on it, with the unit tests and screen checks of what changed since ${short(since)}, whose checks passed (as long as GitHub still finds that run).`
      : `Pushed ${branch}; GitHub runs every check of verify.mjs --full on it (the unit tests this commit reaches), with the screen checks for the screens this commit edits.`);
  }

  return {
    cleanup,
    wait: async () => {
      try {
        const { run } = await waitForRun({
          sha: head, slug, token, fetchFn, log, newerThan,
          ...(deps.wait ? { wait: deps.wait, now: deps.now } : {}),
        });
        settled = true;
        return await report(run);
      } catch (error) {
        // A timeout with a run (queued or running) leaves it going; with none (no run appeared in time), a late run
        // would go unread, so it is cancelled.
        if (error instanceof CheckTimeout && error.run) leftRunning = true;
        throw error;
      } finally { cleanup(); }
    },
  };
}

/**
 * A passing GitHub result of another commit with exactly the files of `head`, on a parent with exactly the files of
 * `head`'s ({ head, url }: that commit), or null (also when GitHub cannot be asked): the same diff, so the same checks
 * and results (scripts/ci/skip-run.mjs sameFilesPassed; owner, 14 Dec 2026).
 */
export async function sameFilesPassOf({ root, head, deps = {} }) {
  try {
    const slug = deps.slug ?? repoSlug(root);
    const token = deps.token ?? githubToken(root);
    const fetchFn = deps.fetchFn ?? fetch;
    const git = deps.git ?? ((...args) => {
      const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
      return { ok: result.status === 0, out: result.stdout ?? '' };
    });
    const { sameFilesPassed } = await import('./skip-run.mjs');
    const run = await sameFilesPassed({ sha: head, api: (path) => api({ slug, token, fetchFn, path }), git });
    return run ? { head: run.head_sha, url: run.html_url } : null;
  } catch {
    return null;
  }
}

/** The passing GitHub result of exactly commit `head` ({ head, url }), or null (also when GitHub cannot be asked). */
export async function githubPassOf({ root, head, deps = {} }) {
  try {
    const run = await latestWorkflowRun({ slug: deps.slug ?? repoSlug(root), sha: head, token: deps.token ?? githubToken(root), fetchFn: deps.fetchFn ?? fetch });
    return run?.status === 'completed' && run.conclusion === 'success' ? { head, url: run.html_url } : null;
  } catch {
    return null;
  }
}

/** The nightly run is late past this many hours (it runs every 24; coordinator, 7 Dec 2026, BW-3). */
export const NIGHTLY_LATE_HOURS = 26;

/**
 * A warning when GitHub's nightly run of every screen check (ci.yml, schedule) has not run for NIGHTLY_LATE_HOURS or its
 * last result failed, or null. ship and release-test print it; it holds nothing. Never throws: GitHub not answering is
 * no warning.
 */
export async function nightlyWarning({ root, deps = {} }) {
  try {
    const slug = deps.slug ?? repoSlug(root);
    const token = deps.token ?? githubToken(root);
    const now = (deps.now ?? Date.now)();
    const answer = await api({ slug, token, fetchFn: deps.fetchFn ?? fetch, path: `actions/workflows/${WORKFLOW}/runs?event=schedule&per_page=10` });
    const runs = (answer?.workflow_runs ?? []).filter((run) => run.event === 'schedule' && String(run.path ?? '').split('@')[0] === WORKFLOW_PATH).sort((a, b) => b.id - a.id);
    const where = 'GitHub → Actions → Independent foundation';
    if (!runs.length) return `NOTE: GitHub has no nightly run of every screen check on record (${where}; it runs at 12:17 am Riyadh). If one should have run by now, the schedule is off: tell the coordinating session.`;
    const hours = (now - Date.parse(runs[0].created_at)) / 3_600_000;
    if (hours > NIGHTLY_LATE_HOURS) return `NOTE: GitHub's nightly run of every screen check last ran ${Math.floor(hours)} h ago (${runs[0].html_url}); it should run every night at 12:17 am Riyadh. Look at ${where} (is the schedule off?) and tell the coordinating session.`;
    const last = runs.find((run) => run.status === 'completed');
    if (last && last.conclusion !== 'success') return `NOTE: GitHub's last nightly run of every screen check ended "${last.conclusion}" (${last.html_url}; issue "Nightly screen checks failed"). It holds nothing, but a screen is failing on main: tell the coordinating session.`;
    return null;
  } catch {
    return null;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv[2] === 'cancel') {
  const [, , , slug, branch, attempts] = process.argv;
  const result = await cancelOwnRuns({ slug, branch, attempts: Math.max(1, Number(attempts) || 1), token: process.env.GH_TOKEN ?? '' });
  console.log(JSON.stringify(result));
}
