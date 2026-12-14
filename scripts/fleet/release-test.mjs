#!/usr/bin/env node
/**
 * The test company's locked migration release, in one command, with the apply in Google Cloud (docs/deployment.md,
 * docs/session-process.md). Run it only when the user explicitly asked to release. Run it in the background and wait
 * for it; never interrupt it. If it stops, run the same command again from the same worktree: it finds the lock this
 * session holds and carries on.
 *
 *   node scripts/fleet/release-test.mjs [--note <text>] [--token <t>] [--check-only] [--keep-lock] [--no-wait]
 *                                       [--local | --cloud] [--recheck]
 *   node scripts/fleet/release-test.mjs --clear-abandoned <lock commit>
 *
 *   1. rebases onto main and runs the full checks: on GitHub on that exact commit (owner decision, 7 Dec 2026: GitHub
 *      does all the checks, Google Cloud only applies and deploys; scripts/ci/githubChecks.mjs, a check/ branch: every
 *      check of verify.mjs --full but the screen checks, and of those only the ones for the screens the release's diff
 *      edits) with the light local checks meanwhile, the default (CLOUD_CHECKS_BY_DEFAULT, scripts/ci/switches.mjs);
 *      or with --local on this computer (verify.mjs --full, with the same screen checks). While GitHub Actions refuses
 *      to run (billing or its spending limit) it does the latter by itself, after a loud notice. Nothing waits for
 *      GitHub's nightly run of every screen check; a note says when it is late or failed;
 *   2. holds the release lock: this computer's and the shared one on GitHub (db-release/test), taken here once the
 *      checks passed, or already held by this session: by an earlier run of this command, or by
 *      `node scripts/session.mjs lock --shared yes`, whose token --token passes; a commit main gained meanwhile is
 *      rebased and checked again under the lock (on GitHub, a rebased commit whose difference from one that passed
 *      there is only documentation no GitHub check reads, all of it from main, reuses that result:
 *      scripts/ci/docsOnly.mjs; the light local checks still run on it);
 *   3. moves the lock to apply that commit: Google Cloud checks the chain and applies its pending migrations to the test
 *      company's database (trigger test-chain-apply, scripts/fleet/cloud-chain.mjs), and this waits for the result on
 *      the lock commit (about a minute);
 *   4. right after, pushes the commit to main and waits for test.app to serve it (its build's chain check gate finds
 *      every migration applied);
 *   5. records the result on the session board and releases the lock (--keep-lock keeps it).
 *
 * --check-only stops after Google Cloud has run apply-chain's check on the commit (nothing written, nothing pushed).
 * --recheck runs GitHub's checks again on a commit whose earlier result failed.
 * When anything fails after the apply started, the lock stays held, so nothing else ships until the holder has looked.
 * --clear-abandoned removes a lock whose holder is gone (their computer is off), naming its lock commit as
 * `node scripts/session.mjs list` shows it; only after asking the holder, and never while Google Cloud is working on it.
 * Customer companies are never touched: they follow `release` through scripts/fleet/rollout.mjs.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docsOnlySince, reuseMessage } from '../ci/docsOnly.mjs';
import { CHAIN_TEST, CheckTimeout, githubToken, latestRun, repoSlug, reportTail, waitForCheck } from '../ci/github.mjs';
import { githubPassOf, nightlyWarning, startGitHubChecks } from '../ci/githubChecks.mjs';
import { onInterrupt } from '../ci/onInterrupt.mjs';
import { checksInCloud } from '../ci/switches.mjs';
import { failedMessage, LEFT_TO_CLOUD, localPassed, refusedFallback } from '../ship.mjs';
import { context, run as session, samePath } from '../session.mjs';
import { assertHeld, describeLock, lockBranch, moveLock, readLock, tokenHash } from './lib/releaseLock.mjs';

const COMPANY = 'test';
const PRODUCTION = (process.env.APP_ORIGIN ?? 'https://test.app.wassel.re').trim().replace(/\/+$/, '');
const WAIT_MINUTES = 15;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ok = (cwd, ...args) => spawnSync('git', args, { cwd, stdio: 'ignore' }).status === 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
class Stop extends Error {}

export function parseArgs(args) {
  const valued = { '--token': 'token', '--note': 'note', '--clear-abandoned': 'clearAbandoned' };
  const flags = { '--check-only': 'checkOnly', '--keep-lock': 'keepLock', '--no-wait': 'noWait', '--cloud': 'cloud', '--local': 'local', '--recheck': 'recheck' };
  const result = { checkOnly: false, keepLock: false, noWait: false, cloud: false, local: false, recheck: false };
  for (let i = 0; i < args.length; i += 1) {
    if (valued[args[i]]) {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Stop(`${args[i]} takes a value.`);
      result[valued[args[i]]] = args[i + 1];
      i += 1;
    } else if (flags[args[i]]) result[flags[args[i]]] = true;
    else throw new Stop(`Unknown option ${args[i]}. Options: ${[...Object.keys(valued), ...Object.keys(flags)].join(', ')}.`);
  }
  try { result.cloud = checksInCloud({ cloud: result.cloud, local: result.local }); } catch (error) { throw new Stop(error.message); }
  result.local = !result.cloud;
  if (result.local && result.recheck) throw new Stop('--recheck reruns GitHub\'s checks; it does not go with --local.');
  return result;
}

function note(cwd, text) {
  for (let i = 0; ; i++) {
    try { return session(['status', '--note', text], cwd); } catch (error) {
      if (!/Lock held/.test(error.message) || i === 20) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
    }
  }
}

const localCopyPath = (ctx) => join(ctx.state, '.release.lock/owner.json');
function localCopy(ctx) {
  const path = localCopyPath(ctx);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

/** The token of the lock this session already holds on this computer (session.mjs lock or an earlier run), or null. */
export function ownToken(ctx, copy = localCopy(ctx)) {
  return copy && copy.branch === ctx.branch && samePath(copy.worktree, ctx.root) ? copy.token : null;
}

/**
 * Holds the lock: the one this session already holds, the one --token names, or a new one taken through session.mjs,
 * always with its shared part (the apply in Google Cloud starts from it).
 */
function holdLock(ctx, opts) {
  const held = opts.token ?? ownToken(ctx);
  if (held) {
    try { assertHeld(ctx.root, COMPANY, held); } catch (error) {
      throw new Stop(`${error.message}\nThis session's lock on this computer (${localCopyPath(ctx)}) no longer matches GitHub. Release it with node scripts/session.mjs unlock --token <the token in that file>, then run this again.`);
    }
    console.log(opts.token ? 'Using the release lock --token holds.' : 'This session already holds the release lock; carrying on with it.');
    return { token: held, taken: false };
  }
  const printed = [];
  const log = console.log;
  console.log = (...line) => { printed.push(line.join(' ')); log(...line); };
  try { session(['lock', '--shared', 'yes', '--note', opts.note ?? 'test company migration release (scripts/fleet/release-test.mjs)'], ctx.root); }
  finally { console.log = log; }
  const token = printed.join('\n').match(/Token: ([0-9a-f-]{36})/)?.[1];
  if (!token) throw new Stop('Took the lock but could not read its token: run node scripts/session.mjs list.');
  return { token, taken: true };
}

function release(ctx, token) {
  if (localCopy(ctx)?.token === token) session(['unlock', '--token', token], ctx.root);
  else if (readLock(ctx.root, COMPANY)) throw new Stop('The shared lock is held but this computer has no copy of it: release it with node scripts/session.mjs unlock --token <token> from the session that took it.');
}

function rebase(root) {
  git(root, 'fetch', 'origin', 'main');
  if (!ok(root, 'merge-base', '--is-ancestor', 'origin/main', 'HEAD')) {
    if (!ok(root, 'rebase', 'origin/main')) {
      ok(root, 'rebase', '--abort');
      throw new Stop('Rebase onto origin/main has conflicts. Nothing was applied or pushed. Resolve with `git rebase origin/main` (keep main\'s behaviour), then run this again.');
    }
    console.log(`Rebased onto origin/main ${git(root, 'rev-parse', '--short=12', 'origin/main')}.`);
  }
  if (ok(root, 'merge-base', '--is-ancestor', 'HEAD', 'origin/main')) throw new Stop('Nothing to release: origin/main already contains HEAD.');
  return git(root, 'rev-parse', 'HEAD');
}

/** verify.mjs on this computer: the light checks (the rendered ones left to GitHub), or every full check. */
function localChecks(root, head, { full }) {
  const stampPath = join(root, 'node_modules/.cache/verify-pass.json');
  const stamp = existsSync(stampPath) ? JSON.parse(readFileSync(stampPath, 'utf8')) : null;
  if (full ? stamp?.head === head && stamp.clean && stamp.full && !stamp.skipped?.length : localPassed(stamp, head, { local: false })) {
    console.log(`Local ${full ? 'full ' : ''}checks already passed on ${head.slice(0, 12)}; skipping them.`);
    return true;
  }
  const verify = fileURLToPath(new URL('../verify.mjs', import.meta.url));
  const args = full ? [verify, '--full'] : [verify, '--skip', LEFT_TO_CLOUD.join(',')];
  return spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' }).status === 0;
}

/**
 * Rebases and checks until a commit passed with nothing new on main meanwhile: { head, checked }. On GitHub, a rebased
 * commit that differs from the last one that passed there (this commit before the rebase, if it passed earlier) only in
 * documentation from main reuses that result (scripts/ci/docsOnly.mjs).
 */
async function checkedHead(ctx, opts) {
  const root = ctx.root;
  const before = git(root, 'rev-parse', 'HEAD');
  let passed;
  for (;;) {
    const head = rebase(root);
    // The main commit this one sits on: what its checks compare it with (sync and rebase leave it on origin/main).
    const checkedOn = git(root, 'merge-base', 'origin/main', head);
    if (!opts.local && passed === undefined) passed = head === before ? null : await githubPassOf({ root, head: before });
    const reuse = !opts.local && passed && passed.head !== head ? docsOnlySince({ root, checked: passed.head, head, main: git(root, 'rev-parse', 'origin/main'), knownBase: passed.base }) : null;
    let checked;
    if (opts.local) {
      if (!localChecks(root, head, { full: true })) throw new Stop('The full checks failed on this computer. Nothing was applied or pushed.');
      checked = `full checks on this computer on ${head.slice(0, 12)}`;
    } else if (reuse?.ok) {
      console.log(reuseMessage(passed, head, reuse));
      if (!localChecks(root, head, { full: false })) throw new Stop('Local checks failed. Nothing was applied or pushed.');
      checked = `full checks passed on GitHub on ${passed.head.slice(0, 12)} (${passed.url}), and ${head.slice(0, 12)} differs from it only in documentation (${reuse.paths.join(', ') || 'no file'}), all main gained meanwhile being documentation`;
    } else {
      if (reuse) console.log(`Checking ${head.slice(0, 12)} on GitHub: ${reuse.why}, so the result of ${passed.head.slice(0, 12)} does not carry over.`);
      const started = await startGitHubChecks({ root, head, agent: ctx.branch.split('/')[0], recheck: opts.recheck });
      if (!localChecks(root, head, { full: false })) { started.cleanup(); throw new Stop('Local checks failed. Nothing was applied or pushed.'); }
      const result = await started.wait().catch((error) => {
        throw error instanceof CheckTimeout ? new Stop(`${error.message}\nNothing was applied or pushed.`) : error;
      });
      if (!result.ok && result.refused) {
        // GitHub would not start the jobs (billing or its spending limit): every full check runs here instead (BW-6).
        console.log(refusedFallback(head, result.url, 'release-test.mjs', result.refusedWhy));
        if (!localChecks(root, head, { full: true })) throw new Stop('The full checks failed on this computer. Nothing was applied or pushed.');
        checked = `full checks on this computer on ${head.slice(0, 12)}, because GitHub Actions refused to run (${result.url})`;
      } else if (!result.ok) {
        throw new Stop(failedMessage(head, result, 'Nothing was applied or pushed.'));
      } else {
        passed = { head, url: result.url, base: checkedOn };
        checked = `full checks passed on GitHub on ${head.slice(0, 12)}: ${result.url}`;
      }
    }
    if (git(root, 'rev-parse', 'HEAD') !== head) throw new Stop(`HEAD moved while the checks ran (they passed on ${head.slice(0, 12)}). Nothing was applied or pushed; run this again.`);
    git(root, 'fetch', 'origin', 'main');
    if (ok(root, 'merge-base', '--is-ancestor', 'origin/main', head)) return { head, checked };
    console.log('main moved while the checks ran; rebasing (the new commit is checked again, on GitHub unless all main gained is documentation).');
  }
}

async function waitForProduction(root, head) {
  const deadline = Date.now() + WAIT_MINUTES * 60_000;
  let lastLog = 0;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${PRODUCTION}/api/version`, { cache: 'no-store', redirect: 'manual' });
      if (response.ok) {
        const { sha } = await response.json();
        if (sha === head.slice(0, 12)) return sha;
        if (sha && sha !== 'unknown' && ok(root, 'fetch', 'origin', 'main') && ok(root, 'merge-base', '--is-ancestor', head, sha)) return sha;
      }
    } catch { /* deployment switching or a network blip */ }
    if (Date.now() - lastLog > 60_000) { lastLog = Date.now(); console.log(`Waiting for ${PRODUCTION} to serve ${head.slice(0, 12)}...`); }
    await sleep(10_000);
  }
  return null;
}

/** Removes a lock whose holder is gone, after checking Google Cloud is not working on it. */
async function clearAbandoned(ctx, named) {
  const root = ctx.root;
  const lock = readLock(root, COMPANY);
  if (!lock) throw new Stop('Nobody holds the release lock; nothing to clear.');
  if (!/^[0-9a-f]{12,40}$/.test(named) || !lock.sha.startsWith(named)) throw new Stop(`Name the lock commit as node scripts/session.mjs list shows it (12 characters). The lock is now ${describeLock(lock)}.`);
  const copy = localCopy(ctx);
  if (copy && tokenHash(copy.token) === lock.tokenHash) throw new Stop('This computer holds this lock: release it with node scripts/session.mjs unlock --token <token> from the session that took it.');
  const run = await latestRun({ slug: repoSlug(root), sha: lock.sha, name: CHAIN_TEST, token: githubToken(root) });
  if (run && run.status !== 'completed') throw new Stop(`Google Cloud is still working on this lock (${run.details_url}); wait for it to finish.`);
  if (lock.mode === 'apply' && !ok(root, 'merge-base', '--is-ancestor', lock.release, 'origin/main')) {
    console.log(`Note: this lock was applying ${String(lock.release).slice(0, 12)}, which main does not contain${run ? ` (last run: ${run.conclusion}, ${run.details_url})` : ''}. Any migrations it applied stay recorded on the test company; the next release applies only what is still pending.`);
  }
  const removed = spawnSync('git', ['push', '--no-progress', 'origin', '--delete', `refs/heads/${lockBranch(COMPANY)}`], { cwd: root, encoding: 'utf8' });
  if (removed.status !== 0) throw new Stop(`Could not remove the lock:\n${(removed.stderr || removed.stdout).trim()}`);
  note(root, `Cleared an abandoned release lock: ${describeLock(lock)}; last Google Cloud run on it: ${run ? `${run.conclusion} ${run.details_url}` : 'none'}.`);
  console.log(`Cleared the release lock (${describeLock(lock)}). Its holder's computer still has its own copy, which their next unlock removes.`);
}

async function main(args) {
  const opts = parseArgs(args);
  const ctx = context(process.cwd());
  const root = ctx.root;
  if (samePath(root, ctx.main) || !/^(codex|claude)\//.test(ctx.branch)) throw new Stop('Run this from your own codex/ or claude/ worktree.');
  if (opts.clearAbandoned) return clearAbandoned(ctx, opts.clearAbandoned);
  if (git(root, 'status', '--porcelain', '--untracked-files=no')) throw new Stop('Commit or discard tracked changes first; a release takes committed work only.');

  // GitHub's nightly run of every screen check is late or failed: said here, since it holds nothing (BW-3).
  const nightly = await nightlyWarning({ root });
  if (nightly) console.log(nightly);
  // The checks run before the lock is taken, so the lock is held only for the apply and the deploy; a session that
  // already holds it checks under it.
  let checkedBefore = null;
  if (!opts.token && !ownToken(ctx)) {
    const here = localCopy(ctx);
    if (here) throw new Stop(`A release is in progress on this computer (${localCopyPath(ctx)}: ${here.branch}, ${here.note || 'no note'}). Wait for it.`);
    const shared = readLock(root, COMPANY);
    if (shared) throw new Stop(`The test company's release lock is ${describeLock(shared)}. Wait for it.`);
    checkedBefore = await checkedHead(ctx, opts);
  }
  const { token, taken } = holdLock(ctx, opts);
  let applyStarted = false;
  const forget = onInterrupt(() => {
    if (taken && !applyStarted && !opts.keepLock) { release(ctx, token); console.error('Nothing was applied; the lock this run took is released.'); }
    else console.error('The release lock stays held. Run the same command again from this worktree to carry on.');
  });
  try {
    git(root, 'fetch', 'origin', 'main');
    const stillGood = checkedBefore && git(root, 'rev-parse', 'HEAD') === checkedBefore.head && ok(root, 'merge-base', '--is-ancestor', 'origin/main', checkedBefore.head);
    if (checkedBefore && !stillGood) console.log('main moved before the lock was taken; rebasing and checking again under the lock.');
    const { head, checked } = stillGood ? checkedBefore : await checkedHead(ctx, opts);
    const migrations = git(root, 'diff', '--name-only', 'origin/main...HEAD', '--', 'supabase/migrations').split('\n').filter(Boolean);
    console.log(migrations.length ? `Migrations in this release:\n  ${migrations.join('\n  ')}` : 'No migration files change in this release; the apply records an empty release.');

    const mode = opts.checkOnly ? 'check' : 'apply';
    applyStarted = mode === 'apply';
    const lockCommit = moveLock(root, { company: COMPANY, token, mode, release: head });
    console.log(`Lock moved to ${mode} ${head.slice(0, 12)} (lock commit ${lockCommit.slice(0, 12)}); Google Cloud is on it.`);
    let result;
    try {
      result = await waitForCheck({ cwd: root, sha: lockCommit, name: CHAIN_TEST, minutes: 15, appearMinutes: 4, pollSeconds: 5 });
    } catch (error) {
      if (!(error instanceof CheckTimeout)) throw error;
      const where = error.run?.details_url ?? `the test-chain-apply build of lock commit ${lockCommit.slice(0, 12)} (gcloud builds list --region=me-central2 --project=wassel-ksa-shared)`;
      note(root, `Test company ${mode} of ${head.slice(0, 12)}: no result from Google Cloud in time (${where}).${applyStarted ? ' Lock kept.' : ''}`);
      throw new Stop(`${error.message}\nThe ${mode} may still be running, or done: open ${where} before running this again.${applyStarted ? ' Nothing was pushed to main.' : ''}`);
    }
    const { ok: done, run } = result;
    const tail = reportTail(run, 40);
    if (!done) {
      if (!applyStarted) {
        note(root, `Test company chain check of ${head.slice(0, 12)} FAILED in Google Cloud (nothing written): ${run.details_url}.`);
        throw new Stop(`The chain check failed in Google Cloud (${run.details_url}); nothing was written or pushed.${tail ? `\n${tail}` : ''}`);
      }
      note(root, `Test company apply of ${head.slice(0, 12)} FAILED in Google Cloud: ${run.details_url}. Lock kept.`);
      throw new Stop(`The apply failed in Google Cloud (${run.details_url}); nothing was pushed to main and the lock stays held.${tail ? `\n${tail}` : ''}\nThe build log says what was written: apply-chain checks the chain first and writes nothing when that fails; a failure while applying leaves the files it applied recorded in the ledger. Fix it, then run this again (it carries on with this lock).`);
    }
    console.log(`${mode === 'apply' ? 'Applied' : 'Checked'} in Google Cloud: ${run.details_url}${tail ? `\n${tail}` : ''}`);
    if (opts.checkOnly) {
      note(root, `Test company chain check of ${head.slice(0, 12)} passed in Google Cloud (nothing written): ${run.details_url}. ${checked}.`);
      if (taken && !opts.keepLock) { release(ctx, token); console.log('Release lock released.'); }
      forget();
      return;
    }

    // Right after the apply: main gets exactly the commit whose migrations were applied.
    const push = spawnSync('git', ['push', 'origin', `${head}:refs/heads/main`], { cwd: root, encoding: 'utf8' });
    if (push.status !== 0) {
      note(root, `Applied ${head.slice(0, 12)}'s migrations to the test company but the push to main was refused (main moved during the apply). Lock kept.`);
      throw new Stop(`The migrations are applied but main refused the push: main moved during the apply (a ship that checked the lock just before it was taken can land then).\n${push.stderr.trim()}\nThe lock stays held. Run this again: it rebases, checks the new commit and applies it (the applied files are recorded, so nothing applies twice). Until then test.app may hold the other commit's deploy.`);
    }
    console.log(`Pushed ${head} to main.`);
    note(root, `Locked release: applied ${migrations.length} migration file(s) of ${head.slice(0, 12)} to the test company from Google Cloud (${run.details_url}); pushed to main. ${checked}.`);
    if (!opts.noWait) {
      const served = await waitForProduction(root, head);
      if (!served) {
        note(root, `${PRODUCTION} did not serve ${head.slice(0, 12)} within ${WAIT_MINUTES} min. Lock kept.`);
        throw new Stop(`${PRODUCTION} did not serve ${head.slice(0, 12)} within ${WAIT_MINUTES} minutes; the lock stays held. Inspect the Cloud Build build for this SHA (gcloud builds list --region=me-central2 --project=wassel-ksa-shared).`);
      }
      note(root, `${PRODUCTION} serves ${served}, which contains ${head.slice(0, 12)}.`);
      console.log(`Live: ${PRODUCTION} serves ${served}. Smoke-test the changed feature.`);
    }
    forget();
    if (opts.keepLock) console.log('Lock kept (--keep-lock). Release it with node scripts/session.mjs unlock --token <token>.');
    else { release(ctx, token); console.log('Release lock released.'); }
  } catch (error) {
    forget();
    // Nothing reached the database or main: give the lock back if this run took it.
    if (taken && !applyStarted && !opts.keepLock) {
      try { release(ctx, token); console.error('Nothing was applied; the lock this run took is released.'); }
      catch (releaseError) { console.error(`Could not release the lock: ${releaseError.message}`); }
    } else {
      console.error(`The release lock is still held (${describeLock(readLock(root, COMPANY))}). Run the same command again from this worktree to carry on (it finds the lock's token in ${localCopyPath(ctx)}), or release it with node scripts/session.mjs unlock --token <that token> once the database is understood.`);
    }
    throw error;
  }
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Stop ? error.message : error);
    process.exitCode = 1;
  });
}
