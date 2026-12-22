// One-command release for code-only changes. Run it only when the user
// explicitly asked to push or deploy. Run it in the background and wait for it; never interrupt it
// (docs/deployment.md).
//
//   node scripts/ship.mjs            rebase, run the checks on GitHub on this exact commit (every check of verify.mjs
//                                    --full, with the screen checks for the screens the diff edits) and the light local
//                                    checks meanwhile, push that commit to main, wait for each deployment the push
//                                    rebuilds (the test company app, HQ, both or none: scripts/ci/deployTargets.mjs)
//   node scripts/ship.mjs --no-wait  same, without waiting for the deployments
//   node scripts/ship.mjs --local    the checks on this computer (verify.mjs) instead; ship does this by itself, after
//                                    a loud notice, while GitHub Actions refuses to run (billing or its spending limit)
//   node scripts/ship.mjs --recheck  run GitHub's checks again on a commit whose earlier result failed (a result that
//                                    depends on the date or on timing)
//   node scripts/ship.mjs --cloud    GitHub, said explicitly
//
// Where the checks run by default is CLOUD_CHECKS_BY_DEFAULT (scripts/ci/switches.mjs): GitHub since 7 Dec 2026 (owner
// decision: GitHub does all the checks, Google Cloud only applies and deploys; scripts/ci/githubChecks.mjs,
// .github/workflows/ci.yml). Ship pushes HEAD to a check/ branch of its own, waits for GitHub's result on exactly that
// commit, and pushes exactly that commit to main; locally it runs the fast checks without the two rendered ones, which
// GitHub runs. A run stopped while ship waits for it is a failure. Ship also notes when GitHub's nightly run of every
// screen check is late or failed. Google Cloud's check triggers are no longer used.
//
// No release lock: Git's fast-forward rule serializes pushes, and a rejected
// push is fetched, rebased, rechecked and retried (a rebased commit is a new
// commit, so it is checked again; on GitHub, a commit whose difference from one
// that passed there is only documentation no GitHub check reads, all of it from
// main, reuses that result: scripts/ci/docsOnly.mjs; the light local checks
// still run on it). Changes that add files under
// supabase/migrations are refused; they follow the locked migration release in
// docs/session-process.md, and nothing ships while that lock is held.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docsOnlySince, reuseMessage } from './ci/docsOnly.mjs';
import { deployTargets, TEST_ORIGIN } from './ci/deployTargets.mjs';
import { CheckTimeout } from './ci/github.mjs';
import { githubPassOf, nightlyWarning, REFUSED_WHY, sameFilesPassOf, startGitHubChecks } from './ci/githubChecks.mjs';
import { checksInCloud, SHARED_LOCK } from './ci/switches.mjs';
import { describeLock, readLock } from './fleet/lib/releaseLock.mjs';
import { context, run as session, samePath } from './session.mjs';

// The two rendered checks GitHub runs when the diff reaches them; locally they can take most of an hour.
export const LEFT_TO_CLOUD = ['design rendered', 'design screens'];

export { TEST_ORIGIN };
/**
 * The deployment to wait for: APP_ORIGIN when this shell names one, else the test company's. Without it a ship pushed to
 * main and stopped before waiting (pm-money 7 Dec, pm-buildings 14 Dec 2026; coordinator: every ship waits for TEST).
 */
export function productionOrigin(env = process.env) {
  return ((env.APP_ORIGIN ?? '').trim() || TEST_ORIGIN).replace(/\/+$/, '');
}
const WAIT_MINUTES = 15;
const PUSH_ATTEMPTS = 3;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ok = (cwd, ...args) => spawnSync('git', args, { cwd, stdio: 'ignore' }).status === 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
class Stop extends Error {}

/**
 * Records a line on the session board. The board is bookkeeping: once a commit is on main, a note that cannot be written
 * (a branch not registered, the board's lock held too long) is a warning and the ship still waits for production. Before
 * 14 Dec 2026 it stopped the ship after the push, so nobody waited for TEST (Fix A's temporary branch).
 */
export function note(cwd, text, { record = session, warn = console.warn, pause = 150 } = {}) {
  // The board lock is held for milliseconds; retry briefly instead of failing a release.
  for (let i = 0; ; i++) {
    try { return record(['status', '--note', text], cwd); } catch (error) {
      if (/Lock held/.test(error.message) && i < 20) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
        continue;
      }
      warn(`The session board was not updated (${String(error.message).split('\n')[0]}); the ship goes on. Note it there by hand: ${text}`);
      return undefined;
    }
  }
}

function sync(root) {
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
  return git(root, 'rev-parse', 'HEAD');
}

/** verify.mjs on this computer: every check (local), or the light ones while GitHub runs the rest. */
function localChecks(root, head, { local }) {
  const stampPath = join(root, 'node_modules/.cache/verify-pass.json');
  const stamp = existsSync(stampPath) ? JSON.parse(readFileSync(stampPath, 'utf8')) : null;
  if (localPassed(stamp, head, { local })) {
    console.log(`Local checks already passed on ${head.slice(0, 12)}; skipping them.`);
    return true;
  }
  const verify = fileURLToPath(new URL('./verify.mjs', import.meta.url));
  const args = local ? [verify] : [verify, '--skip', LEFT_TO_CLOUD.join(',')];
  return spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' }).status === 0;
}

/**
 * The test company's shared release lock (null when nobody holds it, or while SHARED_LOCK is off), or a plain stop
 * when GitHub cannot be asked.
 */
export function sharedLock(root, read = readLock, on = SHARED_LOCK) {
  if (!on) return null;
  try { return read(root, 'test'); } catch (error) {
    throw new Stop(`Can't reach GitHub to check the shared release lock (${String(error.message).split('\n')[0]}). Nothing was pushed; try again when GitHub answers.`);
  }
}

/**
 * The stop message when GitHub's checks did not pass: the failure itself was printed above it (scripts/ci/githubChecks.mjs).
 * A run stopped before it finished (a part past its time limit, or cancelled on GitHub) is a failure too: nothing passed.
 */
export function failedMessage(head, { url, cancelled }, nothing) {
  if (cancelled) return `GitHub's checks failed on ${head.slice(0, 12)}: the run was stopped before it finished (${url}; a part ran past its time limit or the run was cancelled on GitHub, as shown above). ${nothing} Nothing passed: find why it stopped before running this again.`;
  return `GitHub's checks failed on ${head.slice(0, 12)} (${url}; what failed is shown above). ${nothing}`;
}

/**
 * The loud notice when GitHub refused to run the checks (billing or its spending limit, or a run it never started:
 * REFUSED_WHY) and this computer runs them.
 */
export function refusedFallback(head, url, tool, why = REFUSED_WHY.billing) {
  const line = '='.repeat(100);
  return [
    line,
    `GITHUB ACTIONS REFUSED TO RUN THE CHECKS ON ${head.slice(0, 12)} (${why}: ${url}).`,
    `Nothing is wrong with the commit. ${tool} now runs every check on this computer instead, as --local does.`,
    why === REFUSED_WHY.billing
      ? 'Tell the coordinating session so the owner can fix GitHub\'s billing; until then each release checks here.'
      : 'Tell the coordinating session so the owner can see why GitHub Actions did not start; until then each release checks here.',
    line,
  ].join('\n');
}

/** Whether verify.mjs's stamp covers this commit: in --local mode only a run that skipped nothing counts. */
export function localPassed(stamp, head, { local }) {
  if (stamp?.head !== head || !stamp.clean) return false;
  const skipped = stamp.skipped ?? [];
  return local ? skipped.length === 0 : skipped.every((name) => LEFT_TO_CLOUD.includes(name));
}

/** Waits until one deployment serves this commit or a later one containing it; null after WAIT_MINUTES. */
async function waitForDeployment(root, head, target) {
  const deadline = Date.now() + WAIT_MINUTES * 60_000;
  let last = '';
  let failure = 'no response yet';
  let lastLog = 0;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(target.url, { cache: 'no-store', redirect: 'manual' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const sha = target.read(await response.json());
      if (sha && head.startsWith(sha)) return sha;
      if (sha && sha !== 'unknown' && sha !== last) {
        last = sha;
        // A later deployment that contains this commit also ships it (both report a short sha).
        if (ok(root, 'fetch', 'origin', 'main') && ok(root, 'merge-base', '--is-ancestor', head, sha)) return sha;
      }
    } catch (error) { failure = error.message; /* deployment switching or network blip; keep polling */ }
    if (Date.now() - lastLog > 60_000) {
      lastLog = Date.now();
      console.log(`Waiting for ${target.name} to serve ${head.slice(0, 12)} (now ${last || `unreachable: ${failure}`})...`);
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
  const known = new Set(['--cloud', '--local', '--no-wait', '--recheck']);
  const unknown = args.find((arg) => !known.has(arg));
  if (unknown) throw new Stop(`Unknown option ${unknown}. Options: ${[...known].join(', ')}.`);
  let cloud;
  try { cloud = checksInCloud({ cloud: args.includes('--cloud'), local: args.includes('--local') }); } catch (error) { throw new Stop(error.message); }
  const local = !cloud;
  if (local && args.includes('--recheck')) throw new Stop('--recheck reruns GitHub\'s checks; it does not go with --local.');
  const lock = join(ctx.state, '.release.lock/owner.json');
  if (existsSync(lock)) throw new Stop(`A locked (migration) release is in progress on this computer; wait for it:\n${readFileSync(lock, 'utf8')}`);
  const shared = sharedLock(root);
  if (shared) throw new Stop(`A locked (migration) release is in progress: the test company's release lock is ${describeLock(shared)}. Wait for it.`);
  // GitHub's nightly run of every screen check is late or failed: said here, since it holds nothing (BW-3).
  const nightly = await nightlyWarning({ root });
  if (nightly) console.log(nightly);

  let head;
  let checked = 'checks on this computer (verify.mjs)';
  // The last commit whose GitHub checks passed: this commit before it is rebased, if they passed on it earlier, then
  // each one checked here. A rebased commit that differs from it only in documentation from main reuses its result.
  const before = git(root, 'rev-parse', 'HEAD');
  let passed;
  let same;
  // The main commit the pushed one sits on: the push rebuilds what changed since it.
  let pushedOn;
  for (let attempt = 1; ; attempt++) {
    head = sync(root);
    // The main commit this one sits on: what its checks compare it with (sync and rebase leave it on origin/main).
    const checkedOn = git(root, 'merge-base', 'origin/main', head);
    pushedOn = checkedOn;
    if (!local && passed === undefined) passed = head === before ? null : await githubPassOf({ root, head: before });
    const reuse = !local && passed && passed.head !== head ? docsOnlySince({ root, checked: passed.head, head, main: git(root, 'rev-parse', 'origin/main'), knownBase: passed.base }) : null;
    if (local) {
      if (!localChecks(root, head, { local })) throw new Stop('Checks failed. Nothing was pushed.');
    } else if (reuse?.ok) {
      console.log(reuseMessage(passed, head, reuse));
      if (!localChecks(root, head, { local })) throw new Stop('Local checks failed. Nothing was pushed.');
      checked = `light local checks; GitHub's checks passed on ${passed.head.slice(0, 12)} (${passed.url}), and ${head.slice(0, 12)} differs from it only in documentation (${reuse.paths.join(', ') || 'no file'}), all main gained meanwhile being documentation`;
    } else if ((same = await sameFilesPassOf({ root, head }))) {
      // The same files on the same main files already passed on GitHub (an amended message, the same change made again).
      console.log(`GitHub's checks already passed on ${same.head.slice(0, 12)} (${same.url}), which has exactly the files of ${head.slice(0, 12)}, on a main with exactly the same files: its result carries over.`);
      if (!localChecks(root, head, { local })) throw new Stop('Local checks failed. Nothing was pushed.');
      passed = { head, url: same.url, base: checkedOn };
      checked = `light local checks; GitHub's checks passed on ${same.head.slice(0, 12)} (${same.url}), which has exactly the files of ${head.slice(0, 12)} and its parent`;
    } else {
      // The same work passed before this rebase onto a newer main: GitHub checks again only what changed since (what
      // main gained, and anything the rebase changed), owner 14 Dec 2026.
      const since = passed && passed.head !== head ? passed.head : null;
      if (reuse) console.log(`Checking ${head.slice(0, 12)} on GitHub: ${reuse.why}, so the result of ${passed.head.slice(0, 12)} does not carry over${since ? `; only what changed since it is checked again` : ''}.`);
      // GitHub's checks start first; the light local checks run while they do.
      const started = await startGitHubChecks({ root, head, agent: ctx.branch.split('/')[0], recheck: args.includes('--recheck') && attempt === 1, since });
      if (!localChecks(root, head, { local })) { started.cleanup(); throw new Stop('Local checks failed. Nothing was pushed.'); }
      const result = await started.wait().catch((error) => {
        throw error instanceof CheckTimeout ? new Stop(`${error.message}\nNothing was pushed to main.`) : error;
      });
      if (!result.ok && result.refused) {
        // GitHub would not start the jobs (billing or its spending limit): nothing is wrong with the commit, so every
        // check runs on this computer instead, as --local does (BW-6, 7 Dec 2026).
        console.log(refusedFallback(head, result.url, 'ship.mjs', result.refusedWhy));
        if (!localChecks(root, head, { local: true })) throw new Stop('Checks on this computer failed. Nothing was pushed.');
        checked = `checks on this computer (verify.mjs), because GitHub Actions refused to run (${result.url})`;
      } else if (!result.ok) {
        throw new Stop(failedMessage(head, result, 'Nothing was pushed to main.'));
      } else {
        passed = { head, url: result.url, base: checkedOn };
        checked = `light local checks; GitHub's checks passed on ${head.slice(0, 12)}: ${result.url}`;
      }
    }
    // Only the commit that was checked goes to main, whatever happened in this worktree meanwhile.
    if (git(root, 'rev-parse', 'HEAD') !== head) throw new Stop(`HEAD moved while the checks ran (they passed on ${head.slice(0, 12)}). Nothing was pushed; run ship again for the new commit.`);
    const holder = sharedLock(root);
    if (holder) throw new Stop(`A locked (migration) release started while the checks ran: ${describeLock(holder)}. Nothing was pushed; ship again after it.`);
    const push = spawnSync('git', ['push', 'origin', `${head}:refs/heads/main`], { cwd: root, encoding: 'utf8' });
    if (push.status === 0) break;
    git(root, 'fetch', 'origin', 'main');
    const moved = !ok(root, 'merge-base', '--is-ancestor', 'origin/main', 'HEAD');
    if (!moved) throw new Stop(`Push failed:\n${push.stderr.trim()}`);
    if (attempt === PUSH_ATTEMPTS) throw new Stop(`main moved ${attempt} times while this commit was being checked, so it was never the next commit on main. Nothing was pushed; run ship again${local ? '' : ' (each try waits for its own GitHub checks)'}.`);
    console.log(`main moved while shipping; rebasing and retrying${local ? '' : ' (the rebased commit is checked again on GitHub unless all main gained is documentation)'}.`);
  }
  console.log(`Pushed ${head} to main.`);
  note(root, `Pushed ${head} to main via scripts/ship.mjs (${checked}; no migrations).`);
  if (args.includes('--no-wait')) return;

  // Each Cloud Build trigger rebuilds only for its own files; waiting for one that never starts would end in a false
  // failure after WAIT_MINUTES.
  const files = git(root, 'diff', '--name-only', '--no-renames', pushedOn, head).split('\n').filter(Boolean);
  const targets = deployTargets(files);
  if (!targets.length) {
    note(root, `${head.slice(0, 12)} rebuilds no deployment (only files every build trigger skips); nothing to wait for.`);
    console.log(`Nothing deploys: no build trigger starts for these files (${files.join(', ')}). Done.`);
    return;
  }
  console.log(`This push rebuilds ${targets.map((target) => `${target.name} (${target.trigger})`).join(' and ')}; waiting for ${targets.length > 1 ? 'both' : 'it'}.`);
  const results = await Promise.all(targets.map(async (target) => ({ target, served: await waitForDeployment(root, head, target) })));
  for (const { target, served } of results) {
    if (served) {
      note(root, `${target.origin} serves ${served}, which contains ${head.slice(0, 12)}.`);
      console.log(`Live: ${target.origin} serves ${served}.`);
    } else {
      note(root, `${target.name} did not serve ${head.slice(0, 12)} within ${WAIT_MINUTES} min; inspect the Cloud Build build (${target.trigger}) for this SHA.`);
    }
  }
  const missing = results.filter(({ served }) => !served);
  if (missing.length) {
    throw new Stop(`${missing.map(({ target }) => target.name).join(' and ')} did not serve ${head.slice(0, 12)} within ${WAIT_MINUTES} minutes. Inspect the Cloud Build build for this SHA (gcloud builds list --region=me-central2 --project=wassel-ksa-shared); a failed build leaves the previous version live.`);
  }
  console.log('Check the changed feature, then mark the session complete.');
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Stop ? error.message : error);
    process.exitCode = 1;
  });
}
