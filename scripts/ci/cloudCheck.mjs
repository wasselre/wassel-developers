/**
 * The full checks of one commit, in Google Cloud (cloudbuild/checks.yaml, docs/deployment.md). scripts/ship.mjs and
 * scripts/fleet/release-test.mjs call this instead of running the full or screen checks on the computer.
 *
 * It pushes the commit to a branch of its own (<claude|codex>/<label>-<sha12>; trigger wassel-developers-checks runs on
 * every claude/ and codex/ branch), waits for that trigger's result on exactly that commit, then deletes the branch (the
 * result stays on the commit). A result that already exists for the commit is reused: a pass counts, a failure stops.
 * Nothing is retried: a failure is reported with the end of the build's log.
 */
import { spawnSync } from 'node:child_process';
import { CHECKS, githubToken, latestRun, repoSlug, reportTail, waitForCheck } from './github.mjs';

export async function checkInCloud({ root, head, prefix, label, log = console.log, deps = {} }) {
  const token = deps.token ?? githubToken(root);
  const slug = deps.slug ?? repoSlug(root);
  const fetchFn = deps.fetchFn ?? fetch;
  const git = deps.git ?? ((...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }));
  if (!/^(claude|codex)$/.test(prefix)) throw new Error('The check branch must start with claude/ or codex/.');

  let pushed = null;
  const existing = await latestRun({ slug, sha: head, name: CHECKS, token, fetchFn });
  if (existing?.status === 'completed') {
    log(`${CHECKS} already ${existing.conclusion === 'success' ? 'passed' : `ended "${existing.conclusion}"`} on ${head.slice(0, 12)}: ${existing.details_url}`);
  } else if (!existing) {
    pushed = `${prefix}/${label}-${head.slice(0, 12)}`;
    const push = git('push', '--no-progress', 'origin', `${head}:refs/heads/${pushed}`);
    if (push.status !== 0) throw new Error(`Could not push ${pushed} for the cloud checks:\n${(push.stderr || push.stdout).trim()}`);
    log(`Pushed ${pushed}; the full checks run in Google Cloud (about 15 min).`);
  }

  try {
    const { ok, run } = existing?.status === 'completed'
      ? { ok: existing.conclusion === 'success', run: existing }
      : await waitForCheck({ cwd: root, sha: head, name: CHECKS, token, slug, fetchFn, log, ...(deps.wait ? { wait: deps.wait, now: deps.now } : {}) });
    if (!ok) {
      const tail = reportTail(run);
      log(`${CHECKS} ended "${run.conclusion}" on ${head.slice(0, 12)}: ${run.details_url}${tail ? `\n----- end of the build log -----\n${tail}\n-----` : ''}`);
    }
    return { ok, run };
  } finally {
    if (pushed) git('push', '--no-progress', 'origin', '--delete', `refs/heads/${pushed}`);
  }
}
