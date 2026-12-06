/**
 * The full checks of one commit, in Google Cloud (cloudbuild/checks.yaml, docs/deployment.md). scripts/ship.mjs and
 * scripts/fleet/release-test.mjs call this instead of running the full or screen checks on the computer.
 *
 * It pushes the commit to a temporary branch of its own (<claude|codex>/<label>-<sha12>-<random>; trigger
 * wassel-developers-checks runs on every claude/ and codex/ branch), waits for that trigger's result on exactly that
 * commit, then deletes the branch (the result stays on the commit). A result that already exists for the commit is
 * reused: a pass counts, a failure stops, unless `recheck` asks for a new run of a failed one (a result that depends on
 * the date or on timing); a run still going is waited for. A failure is reported with the end of the build's log.
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { CHECKS, githubToken, latestRun, repoSlug, reportTail, waitForCheck } from './github.mjs';
import { onInterrupt } from './onInterrupt.mjs';

/**
 * Starts the cloud checks of `head` (or finds their result) without waiting: the caller runs its light local checks
 * meanwhile. Returns { wait, cleanup }: `wait()` resolves to { ok, run }; `cleanup()` deletes the temporary branch and
 * must run once the result is in (wait does it; it also runs if the process is stopped).
 */
export async function startCloudCheck({ root, head, prefix, label, recheck = false, log = console.log, deps = {} }) {
  if (!/^(claude|codex)$/.test(prefix)) throw new Error('The check branch must start with claude/ or codex/.');
  const slug = deps.slug ?? repoSlug(root);
  const token = deps.token ?? githubToken(root);
  const fetchFn = deps.fetchFn ?? fetch;
  const git = deps.git ?? ((...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }));
  const suffix = deps.suffix ?? randomBytes(3).toString('hex');

  const existing = await latestRun({ slug, sha: head, name: CHECKS, token, fetchFn });
  const failed = existing?.status === 'completed' && existing.conclusion !== 'success';
  const reuse = existing && !(failed && recheck);
  if (reuse && existing.status === 'completed') {
    log(`${CHECKS} already ${failed ? `ended "${existing.conclusion}"` : 'passed'} on ${head.slice(0, 12)}: ${existing.details_url}${failed ? '\n(run ship again with --recheck to run them again on this commit)' : ''}`);
    return { wait: async () => report({ ok: !failed, run: existing }), cleanup: () => {} };
  }
  if (reuse) log(`${CHECKS} already running on ${head.slice(0, 12)}: ${existing.details_url}`);

  let pushed = null;
  let forget = () => {};
  const cleanup = () => {
    forget();
    if (pushed) { git('push', '--no-progress', 'origin', '--delete', `refs/heads/${pushed}`); pushed = null; }
  };
  if (!reuse) {
    const branch = `${prefix}/${label}-${head.slice(0, 12)}-${suffix}`;
    forget = onInterrupt(() => { if (pushed) git('push', '--no-progress', 'origin', '--delete', `refs/heads/${pushed}`); });
    const push = git('push', '--no-progress', 'origin', `${head}:refs/heads/${branch}`);
    if (push.status !== 0) { forget(); throw new Error(`Could not push ${branch} for the cloud checks:\n${(push.stderr || push.stdout).trim()}`); }
    pushed = branch;
    log(`Pushed ${branch}; the full checks run in Google Cloud (about 15 min).`);
  }

  function report({ ok, run }) {
    if (!ok) {
      const tail = reportTail(run);
      log(`${CHECKS} ended "${run.conclusion}" on ${head.slice(0, 12)}: ${run.details_url}${tail ? `\n----- end of the build log -----\n${tail}\n-----` : ''}`);
    }
    return { ok, run };
  }

  return {
    cleanup,
    wait: async () => {
      try {
        return report(await waitForCheck({
          cwd: root, sha: head, name: CHECKS, token, slug, fetchFn, log,
          newerThan: failed && recheck ? existing.id : null,
          ...(deps.wait ? { wait: deps.wait, now: deps.now } : {}),
        }));
      } finally { cleanup(); }
    },
  };
}

/** Starts the cloud checks of `head` and waits for them: { ok, run }. */
export async function checkInCloud(options) {
  const started = await startCloudCheck(options);
  return started.wait();
}
