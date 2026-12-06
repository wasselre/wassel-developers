// One-command release for code-only changes. Run it only when the user
// explicitly asked to push or deploy.
//
//   node scripts/ship.mjs            rebase, light local checks, full checks in Google Cloud on this exact commit,
//                                    push main, wait for production
//   node scripts/ship.mjs --no-wait  same, without waiting for production
//   node scripts/ship.mjs --local    the fallback: the local fast checks only (every one, none left to the cloud),
//                                    no cloud checks; for when Google Cloud's checks cannot run
//
// The full checks (scripts/verify.mjs --full, screen checks included) run in Google Cloud
// (cloudbuild/checks.yaml, docs/deployment.md): ship pushes HEAD to a branch of its own and waits for the result on
// exactly that commit. Locally it runs the fast checks without the two rendered ones, which the cloud runs.
//
// No release lock: Git's fast-forward rule serializes pushes, and a rejected
// push is fetched, rebased, rechecked and retried (a rebased commit is a new
// commit, so it is checked again in the cloud). Changes that add files under
// supabase/migrations are refused; they follow the locked migration release in
// docs/session-process.md, and nothing ships while that lock is held.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkInCloud } from './ci/cloudCheck.mjs';
import { describeLock, readLock } from './fleet/lib/releaseLock.mjs';
import { context, run as session, samePath } from './session.mjs';

// The two rendered checks the cloud runs on every commit; locally they would take most of an hour.
export const LEFT_TO_CLOUD = ['design rendered', 'design screens'];

// The deployment to wait for: each company has its own, named in this shell.
const PRODUCTION = (process.env.APP_ORIGIN ?? '').trim().replace(/\/+$/, '');
const WAIT_MINUTES = 15;
const PUSH_ATTEMPTS = 3;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ok = (cwd, ...args) => spawnSync('git', args, { cwd, stdio: 'ignore' }).status === 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
class Stop extends Error {}

function note(cwd, text) {
  // The board lock is held for milliseconds; retry briefly instead of failing a release.
  for (let i = 0; ; i++) {
    try { return session(['status', '--note', text], cwd); } catch (error) {
      if (!/Lock held/.test(error.message) || i === 20) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
    }
  }
}

function syncAndCheck(root, { local }) {
  git(root, 'fetch', 'origin', 'main');
  if (!ok(root, 'merge-base', '--is-ancestor', 'origin/main', 'HEAD')) {
    if (!ok(root, 'rebase', 'origin/main')) {
      ok(root, 'rebase', '--abort');
      throw new Stop('Rebase onto origin/main has conflicts. Nothing was pushed and your branch is unchanged. Run `git rebase origin/main`, resolve keeping main\'s behavior, then rerun ship.');
    }
    console.log(`Rebased onto origin/main ${git(root, 'rev-parse', '--short=12', 'origin/main')}.`);
  }
  if (git(root, 'diff', '--name-only', 'origin/main...HEAD', '--', 'supabase/migrations')) {
    throw new Stop('This change adds or edits supabase/migrations. Use the locked migration release in docs/session-process.md.');
  }
  if (ok(root, 'merge-base', '--is-ancestor', 'HEAD', 'origin/main')) throw new Stop('Nothing to ship: origin/main already contains HEAD.');
  const head = git(root, 'rev-parse', 'HEAD');
  const stampPath = join(root, 'node_modules/.cache/verify-pass.json');
  const stamp = existsSync(stampPath) ? JSON.parse(readFileSync(stampPath, 'utf8')) : null;
  if (localPassed(stamp, head, { local })) {
    console.log(`Local checks already passed on ${head.slice(0, 12)}; skipping them.`);
  } else {
    const verify = fileURLToPath(new URL('./verify.mjs', import.meta.url));
    const args = local ? [verify] : [verify, '--skip', LEFT_TO_CLOUD.join(',')];
    if (spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' }).status !== 0) throw new Stop('Checks failed. Nothing was pushed.');
  }
  return head;
}

/** Whether verify.mjs's stamp covers this commit: in --local mode only a run that skipped nothing counts. */
export function localPassed(stamp, head, { local }) {
  if (stamp?.head !== head || !stamp.clean) return false;
  const skipped = stamp.skipped ?? [];
  return local ? skipped.length === 0 : skipped.every((name) => LEFT_TO_CLOUD.includes(name));
}

async function waitForProduction(root, head) {
  if (!PRODUCTION) throw new Stop('Set APP_ORIGIN to the deployment to wait for, or pass --no-wait.');
  const deadline = Date.now() + WAIT_MINUTES * 60_000;
  let last = '';
  let failure = 'no response yet';
  let lastLog = 0;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${PRODUCTION}/api/version`, { cache: 'no-store', redirect: 'manual' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { sha } = await response.json();
      if (sha === head.slice(0, 12)) return sha;
      if (sha && sha !== 'unknown' && sha !== last) {
        last = sha;
        // A later deployment that contains this commit also ships it.
        if (ok(root, 'fetch', 'origin', 'main') && ok(root, 'merge-base', '--is-ancestor', head, sha)) return sha;
      }
    } catch (error) { failure = error.message; /* deployment switching or network blip; keep polling */ }
    if (Date.now() - lastLog > 60_000) {
      lastLog = Date.now();
      console.log(`Waiting for production to serve ${head.slice(0, 12)} (now ${last || `unreachable: ${failure}`})...`);
    }
    await sleep(10_000);
  }
  return null;
}

async function main(args) {
  const ctx = context(process.cwd());
  const root = ctx.root;
  if (samePath(root, ctx.main) || !/^(codex|claude)\//.test(ctx.branch)) throw new Stop('Run ship from your own codex/ or claude/ worktree.');
  if (git(root, 'status', '--porcelain', '--untracked-files=no')) throw new Stop('Commit or discard tracked changes first; ship releases committed work only.');
  const local = args.includes('--local');
  const lock = join(ctx.state, '.release.lock/owner.json');
  if (existsSync(lock)) throw new Stop(`A locked (migration) release is in progress on this computer; wait for it:\n${readFileSync(lock, 'utf8')}`);
  const shared = readLock(root, 'test');
  if (shared) throw new Stop(`A locked (migration) release is in progress: the test company's release lock is ${describeLock(shared)}. Wait for it.`);

  let head;
  let checked = 'local fast checks only (--local)';
  for (let attempt = 1; ; attempt++) {
    head = syncAndCheck(root, { local });
    if (!local) {
      const { ok: passed, run } = await checkInCloud({ root, head, prefix: ctx.branch.split('/')[0], label: 'ship' });
      if (!passed) throw new Stop(`The full checks failed in Google Cloud on ${head.slice(0, 12)} (${run.details_url}). Nothing was pushed to main.`);
      checked = `light local checks; full checks passed in Google Cloud on ${head.slice(0, 12)}: ${run.details_url}`;
      const holder = readLock(root, 'test');
      if (holder) throw new Stop(`A locked (migration) release started while the checks ran: ${describeLock(holder)}. Nothing was pushed; ship again after it.`);
    }
    const push = spawnSync('git', ['push', 'origin', 'HEAD:main'], { cwd: root, encoding: 'utf8' });
    if (push.status === 0) break;
    git(root, 'fetch', 'origin', 'main');
    const moved = !ok(root, 'merge-base', '--is-ancestor', 'origin/main', 'HEAD');
    if (!moved || attempt === PUSH_ATTEMPTS) throw new Stop(`Push failed:\n${push.stderr.trim()}`);
    console.log(`main moved while shipping; rebasing and retrying${local ? '' : ' (the rebased commit is checked again in Google Cloud)'}.`);
  }
  console.log(`Pushed ${head} to main.`);
  note(root, `Pushed ${head} to main via scripts/ship.mjs (${checked}; no migrations).`);
  if (args.includes('--no-wait')) return;

  const served = await waitForProduction(root, head);
  if (!served) {
    note(root, `Production did not serve ${head.slice(0, 12)} within ${WAIT_MINUTES} min; inspect the Cloud Build build for this SHA.`);
    throw new Stop(`Production did not serve ${head.slice(0, 12)} within ${WAIT_MINUTES} minutes. Inspect the Cloud Build build for this SHA (gcloud builds list --region=me-central2 --project=wassel-ksa-shared); a failed build leaves the previous version live.`);
  }
  note(root, `Production ${PRODUCTION} serves ${served}, which contains ${head.slice(0, 12)}.`);
  console.log(`Live: ${PRODUCTION} serves ${served}. Check the changed feature, then mark the session complete.`);
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Stop ? error.message : error);
    process.exitCode = 1;
  });
}
