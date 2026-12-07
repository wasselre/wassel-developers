/**
 * The checks of one commit, in Google Cloud (cloudbuild/checks.yaml and cloudbuild/screens.yaml, docs/deployment.md),
 * when scripts/ship.mjs or scripts/fleet/release-test.mjs is asked for them (--cloud, or by default once
 * CLOUD_CHECKS_BY_DEFAULT is on, scripts/ci/switches.mjs).
 *
 * Two scopes, each with its own triggers, branch prefix and GitHub check names, so one never counts for the other:
 * - 'diff' (ship): ship/<agent>-<sha12>-<random>, triggers wassel-developers-ship-checks and -ship-screens: what
 *   verify.mjs runs for the commit's diff against main, the screen checks only when the diff reaches them;
 * - 'full' (locked release): fullcheck/<agent>-<sha12>-<random>, triggers wassel-developers-checks and -screens: the
 *   same checks as verify.mjs --full but the screen checks, and of those only the ones the commit's diff against main
 *   edits (owner decision, 7 Dec 2026; scripts/product/screen-map.mjs).
 * It pushes the commit to that temporary branch, waits for both results on exactly that commit, then deletes the
 * branch (the results stay on the commit). Stopped before both results are in (local checks failed, Ctrl-C), it also
 * cancels the branch's own builds still queued or running, so a dropped run does not hold the region's build CPUs ahead
 * of everyone else's (cancelBuilds; best effort). A time limit of the wait on a run GitHub shows (CheckTimeout with a
 * run) does not cancel them: they are queued or still running, Google Cloud ends them at its own limits, and their
 * result lands on the commit, where a run on the same commit uses it. Results that already exist for the commit are reused: a pass counts, a
 * failure stops, unless `recheck` asks for new runs of failed ones (a result that depends on the date or on timing); a
 * run still going is waited for. Both must pass. A failure is reported with the end of its build's log.
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { CheckTimeout, DIFF_CHECKS, FULL_CHECKS, githubToken, latestRun, repoSlug, reportTail, waitForCheck } from './github.mjs';
import { onInterrupt } from './onInterrupt.mjs';

const failedRun = (run) => run?.status === 'completed' && run.conclusion !== 'success';

const BUILD_PLACE = ['--region=me-central2', '--project=wassel-ksa-shared'];
const ONGOING = new Set(['PENDING', 'QUEUED', 'WORKING']);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Cancels the Cloud Build builds of `branch` (one temporary check branch) that are still queued or running. Only that
 * branch's builds, never another's. Synchronous, so a stopped process can run it. A branch pushed a moment ago may not
 * have its builds yet, so it looks again (5 s apart, `attempts` times) until it has seen `expected` builds. Best effort:
 * { cancelled: ids, error } and never throws.
 */
export function cancelBuilds(branch, { expected = 2, attempts = 1, run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' }), wait = pause } = {}) {
  if (!/^(ship|fullcheck)\/(claude|codex)-[0-9a-f]{12}-[0-9a-z]+$/.test(branch)) return { cancelled: [], error: `not a check branch: ${branch}` };
  const seen = new Set();
  const cancelled = [];
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const list = run('gcloud', ['builds', 'list', ...BUILD_PLACE, `--filter=substitutions.BRANCH_NAME="${branch}"`, '--limit=10', '--format=value(id,status)']);
    if (list.error || list.status !== 0) return { cancelled, error: String(list.error?.message || list.stderr || list.stdout || 'gcloud failed').trim() };
    const ongoing = [];
    for (const line of String(list.stdout ?? '').split('\n')) {
      const [id, status] = line.trim().split(/\s+/);
      if (!id) continue;
      seen.add(id);
      if (ONGOING.has(status) && !cancelled.includes(id)) ongoing.push(id);
    }
    if (ongoing.length) {
      const cancel = run('gcloud', ['builds', 'cancel', ...ongoing, ...BUILD_PLACE]);
      if (cancel.error || cancel.status !== 0) return { cancelled, error: String(cancel.error?.message || cancel.stderr || 'gcloud builds cancel failed').trim() };
      cancelled.push(...ongoing);
    }
    if (seen.size >= expected || attempt === attempts) break;
    wait(5000);
  }
  return { cancelled, error: null };
}

/** Each scope's branch prefix, GitHub checks and how long it takes. */
export const SCOPES = {
  diff: { prefix: 'ship', names: DIFF_CHECKS, what: "the checks of this commit's diff run in Google Cloud (a few minutes; about 15 when the diff reaches the screen checks)" },
  full: { prefix: 'fullcheck', names: FULL_CHECKS, what: 'the full checks run in Google Cloud on two machines, with the screen checks this diff edits (about 6 minutes; about 15 when it edits a long one)' },
};

/**
 * Starts the cloud checks of `head` (or finds their results) without waiting: the caller runs its light local checks
 * meanwhile. Returns { wait, cleanup }: `wait()` resolves to { ok, run, runs } (`run`: the first failed run, else the
 * last); `cleanup()` deletes the temporary branch and must run once the results are in (wait does it; it also runs if
 * the process is stopped).
 */
export async function startCloudCheck({ root, head, agent, scope, recheck = false, log = console.log, deps = {} }) {
  if (!/^(claude|codex)$/.test(agent)) throw new Error('The check branch names a claude or codex session.');
  if (!SCOPES[scope]) throw new Error(`Unknown cloud check scope: ${scope}`);
  const { prefix, names, what } = SCOPES[scope];
  const slug = deps.slug ?? repoSlug(root);
  const token = deps.token ?? githubToken(root);
  const fetchFn = deps.fetchFn ?? fetch;
  const git = deps.git ?? ((...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }));
  const suffix = deps.suffix ?? randomBytes(3).toString('hex');
  const cancel = deps.cancel ?? cancelBuilds;
  const now = deps.now ?? Date.now;

  const existing = {};
  // A cancelled run (a stopped run's builds, cancelled so they free the region's CPUs) is no result: the checks run
  // again, and only a run newer than it counts.
  const cancelledRun = {};
  for (const name of names) {
    const run = await latestRun({ slug, sha: head, name, token, fetchFn });
    if (run?.status === 'completed' && run.conclusion === 'cancelled') { cancelledRun[name] = run.id; existing[name] = null; } else existing[name] = run;
  }
  const finished = names.every((name) => existing[name]?.status === 'completed');
  const anyFailed = names.some((name) => failedRun(existing[name]));
  // Without --recheck an earlier failure decides at once; with it, every failed or missing check runs again.
  if (anyFailed && !recheck) {
    const runs = names.map((name) => existing[name]).filter(Boolean);
    for (const run of runs.filter(failedRun)) log(`${run.name} already ended "${run.conclusion}" on ${head.slice(0, 12)}: ${run.details_url}\n(run again with --recheck to run the checks again on this commit)`);
    return { wait: async () => report(runs), cleanup: () => {} };
  }
  if (finished && !anyFailed) {
    for (const name of names) log(`${name} already passed on ${head.slice(0, 12)}: ${existing[name].details_url}`);
    return { wait: async () => report(names.map((name) => existing[name])), cleanup: () => {} };
  }
  const needRun = names.some((name) => !existing[name] || (recheck && failedRun(existing[name])));
  for (const name of names) if (existing[name]?.status && existing[name].status !== 'completed') log(`${name} already running on ${head.slice(0, 12)}: ${existing[name].details_url}`);

  let pushed = null;
  let pushedAt = 0;
  let settled = false;
  let leftRunning = false;
  let forget = () => {};
  // Before both results are in, the branch's builds are cancelled first: nobody will read them. Not after a time limit
  // (leftRunning): those builds are queued or running, and their result still counts for this commit.
  const dropBranch = () => {
    if (!pushed) return;
    const branch = pushed;
    pushed = null;
    if (leftRunning) {
      log(`Left the cloud builds of ${branch} running (only the wait stopped): their result lands on ${head.slice(0, 12)}, and running this again on that same commit waits for it or uses it.`);
    } else if (!settled) {
      log(`Cancelling the cloud builds of ${branch} (stopped before its results; up to about 20 s)...`);
      const { cancelled, error } = cancel(branch, { expected: names.length, attempts: now() - pushedAt < 60_000 ? 4 : 1 });
      if (cancelled.length) log(`Cancelled ${cancelled.length} cloud build${cancelled.length === 1 ? '' : 's'} of ${branch} (stopped before its results): ${cancelled.join(', ')}`);
      if (error) log(`(Could not cancel the cloud builds of ${branch}: ${error}. Cancel them with gcloud builds cancel; their results are not used.)`);
    }
    git('push', '--no-progress', 'origin', '--delete', `refs/heads/${branch}`);
  };
  const cleanup = () => {
    forget();
    dropBranch();
  };
  if (needRun) {
    const branch = `${prefix}/${agent}-${head.slice(0, 12)}-${suffix}`;
    forget = onInterrupt(dropBranch);
    const push = git('push', '--no-progress', 'origin', `${head}:refs/heads/${branch}`);
    if (push.status !== 0) { forget(); throw new Error(`Could not push ${branch} for the cloud checks:\n${(push.stderr || push.stdout).trim()}`); }
    pushed = branch;
    pushedAt = now();
    log(`Pushed ${branch}; ${what}.`);
  }

  function report(runs) {
    const failed = runs.filter((run) => run.conclusion !== 'success');
    for (const run of failed) {
      const tail = reportTail(run);
      log(`${run.name} ended "${run.conclusion}" on ${head.slice(0, 12)}: ${run.details_url}${tail ? `\n----- end of the build log -----\n${tail}\n-----` : ''}`);
    }
    return { ok: failed.length === 0 && runs.length === names.length, run: failed[0] ?? runs[runs.length - 1], runs };
  }

  return {
    cleanup,
    wait: async () => {
      try {
        const runs = [];
        for (const name of names) {
          const reuse = existing[name] && !(recheck && failedRun(existing[name]));
          if (reuse && existing[name].status === 'completed') { runs.push(existing[name]); continue; }
          const { run } = await waitForCheck({
            cwd: root, sha: head, name, token, slug, fetchFn, log,
            newerThan: !reuse && existing[name] ? existing[name].id : (cancelledRun[name] ?? null),
            ...(deps.wait ? { wait: deps.wait, now: deps.now } : {}),
          });
          runs.push(run);
        }
        settled = true;
        return report(runs);
      } catch (error) {
        // A timeout with a run (queued or running) leaves its builds; with none (no build appeared in time), a late
        // build would run unread, so it is cancelled as before.
        if (error instanceof CheckTimeout && error.run) leftRunning = true;
        throw error;
      } finally { cleanup(); }
    },
  };
}

/** Starts the cloud checks of `head` and waits for them: { ok, run, runs }. */
export async function checkInCloud(options) {
  const started = await startCloudCheck(options);
  return started.wait();
}
