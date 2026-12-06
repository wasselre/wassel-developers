/**
 * The full checks of one commit, in Google Cloud (cloudbuild/checks.yaml and cloudbuild/screens.yaml,
 * docs/deployment.md). scripts/ship.mjs and scripts/fleet/release-test.mjs call this instead of running the full or
 * screen checks on the computer.
 *
 * It pushes the commit to a temporary branch of its own (<claude|codex>/<label>-<sha12>-<random>; triggers
 * wassel-developers-checks and wassel-developers-screens run on every claude/ and codex/ branch), waits for both
 * results on exactly that commit, then deletes the branch (the results stay on the commit). Results that already exist
 * for the commit are reused: a pass counts, a failure stops, unless `recheck` asks for new runs of failed ones (a result
 * that depends on the date or on timing); a run still going is waited for. Both must pass. A failure is reported with
 * the end of its build's log.
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { FULL_CHECKS, githubToken, latestRun, repoSlug, reportTail, waitForCheck } from './github.mjs';
import { onInterrupt } from './onInterrupt.mjs';

const failedRun = (run) => run?.status === 'completed' && run.conclusion !== 'success';

/**
 * Starts the cloud checks of `head` (or finds their results) without waiting: the caller runs its light local checks
 * meanwhile. Returns { wait, cleanup }: `wait()` resolves to { ok, run, runs } (`run`: the first failed run, else the
 * last); `cleanup()` deletes the temporary branch and must run once the results are in (wait does it; it also runs if
 * the process is stopped).
 */
export async function startCloudCheck({ root, head, prefix, label, recheck = false, names = FULL_CHECKS, log = console.log, deps = {} }) {
  if (!/^(claude|codex)$/.test(prefix)) throw new Error('The check branch must start with claude/ or codex/.');
  const slug = deps.slug ?? repoSlug(root);
  const token = deps.token ?? githubToken(root);
  const fetchFn = deps.fetchFn ?? fetch;
  const git = deps.git ?? ((...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }));
  const suffix = deps.suffix ?? randomBytes(3).toString('hex');

  const existing = {};
  for (const name of names) existing[name] = await latestRun({ slug, sha: head, name, token, fetchFn });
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
  let forget = () => {};
  const cleanup = () => {
    forget();
    if (pushed) { git('push', '--no-progress', 'origin', '--delete', `refs/heads/${pushed}`); pushed = null; }
  };
  if (needRun) {
    const branch = `${prefix}/${label}-${head.slice(0, 12)}-${suffix}`;
    forget = onInterrupt(() => { if (pushed) git('push', '--no-progress', 'origin', '--delete', `refs/heads/${pushed}`); });
    const push = git('push', '--no-progress', 'origin', `${head}:refs/heads/${branch}`);
    if (push.status !== 0) { forget(); throw new Error(`Could not push ${branch} for the cloud checks:\n${(push.stderr || push.stdout).trim()}`); }
    pushed = branch;
    log(`Pushed ${branch}; the full checks run in Google Cloud on two machines (about 15 min).`);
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
            newerThan: !reuse && existing[name] ? existing[name].id : null,
            ...(deps.wait ? { wait: deps.wait, now: deps.now } : {}),
          });
          runs.push(run);
        }
        return report(runs);
      } finally { cleanup(); }
    },
  };
}

/** Starts the cloud checks of `head` and waits for them: { ok, run, runs }. */
export async function checkInCloud(options) {
  const started = await startCloudCheck(options);
  return started.wait();
}
