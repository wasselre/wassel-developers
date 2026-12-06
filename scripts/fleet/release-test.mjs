#!/usr/bin/env node
/**
 * The test company's locked migration release, in one command, with the heavy work in Google Cloud
 * (docs/deployment.md, docs/session-process.md). Run it only when the user explicitly asked to release.
 *
 *   node scripts/fleet/release-test.mjs [--token <t>] [--note <text>] [--check-only] [--keep-lock] [--no-wait]
 *
 *   1. holds the shared release lock (db-release/test; taken here, or by `node scripts/session.mjs lock`, whose token
 *      --token passes), so nobody ships or releases meanwhile, on any computer;
 *   2. rebases onto main, runs the light local checks, and waits for the full checks in Google Cloud on that exact
 *      commit (scripts/ci/cloudCheck.mjs);
 *   3. moves the lock to apply that commit: Google Cloud checks the chain and applies its pending migrations to the test
 *      company's database (trigger test-chain-apply, scripts/fleet/cloud-chain.mjs), and this waits for the result on
 *      the lock commit (about a minute);
 *   4. right after, pushes the commit to main and waits for test.app to serve it (its build's chain check gate finds
 *      every migration applied);
 *   5. records the result on the session board and releases the lock (--keep-lock keeps it).
 *
 * --check-only stops after Google Cloud has run apply-chain's check on the commit (nothing written, nothing pushed).
 * When anything fails after the apply started, the lock stays held, so nothing else ships until the holder has looked.
 * Customer companies are never touched: they follow `release` through scripts/fleet/rollout.mjs.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkInCloud } from '../ci/cloudCheck.mjs';
import { CHAIN_TEST, reportTail, waitForCheck } from '../ci/github.mjs';
import { LEFT_TO_CLOUD, localPassed } from '../ship.mjs';
import { context, run as session, samePath } from '../session.mjs';
import { assertHeld, describeLock, moveLock, readLock } from './lib/releaseLock.mjs';

const COMPANY = 'test';
const PRODUCTION = (process.env.APP_ORIGIN ?? 'https://test.app.wassel.re').trim().replace(/\/+$/, '');
const WAIT_MINUTES = 15;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ok = (cwd, ...args) => spawnSync('git', args, { cwd, stdio: 'ignore' }).status === 0;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
class Stop extends Error {}

export function parseArgs(args) {
  const known = new Set(['--token', '--note', '--check-only', '--keep-lock', '--no-wait']);
  const result = { checkOnly: false, keepLock: false, noWait: false };
  for (let i = 0; i < args.length; i += 1) {
    if (!known.has(args[i])) throw new Stop(`Unknown option ${args[i]}. Options: ${[...known].join(', ')}.`);
    if (args[i] === '--token' || args[i] === '--note') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Stop(`${args[i]} takes a value.`);
      result[args[i].slice(2)] = args[i + 1];
      i += 1;
    } else result[{ '--check-only': 'checkOnly', '--keep-lock': 'keepLock', '--no-wait': 'noWait' }[args[i]]] = true;
  }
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

/** Takes the lock through session.mjs (the board's copy included), or checks the one --token holds. */
function holdLock(ctx, opts) {
  if (opts.token) {
    assertHeld(ctx.root, COMPANY, opts.token);
    return { token: opts.token, taken: false };
  }
  const printed = [];
  const log = console.log;
  console.log = (...line) => { printed.push(line.join(' ')); log(...line); };
  try { session(['lock', '--note', opts.note ?? 'test company migration release (scripts/fleet/release-test.mjs)'], ctx.root); }
  finally { console.log = log; }
  const token = printed.join('\n').match(/Token: ([0-9a-f-]{36})/)?.[1];
  if (!token) throw new Stop('Took the lock but could not read its token: run node scripts/session.mjs list.');
  return { token, taken: true };
}

function release(ctx, token) {
  const local = join(ctx.state, '.release.lock/owner.json');
  if (existsSync(local) && JSON.parse(readFileSync(local, 'utf8')).token === token) session(['unlock', '--token', token], ctx.root);
  else if (readLock(ctx.root, COMPANY)) throw new Stop('The shared lock is held but this computer has no copy of it: release it with node scripts/session.mjs unlock --token <token> from the session that took it.');
}

function rebaseAndCheck(root) {
  git(root, 'fetch', 'origin', 'main');
  if (!ok(root, 'merge-base', '--is-ancestor', 'origin/main', 'HEAD')) {
    if (!ok(root, 'rebase', 'origin/main')) {
      ok(root, 'rebase', '--abort');
      throw new Stop('Rebase onto origin/main has conflicts. Nothing was applied or pushed. Resolve with `git rebase origin/main` (keep main\'s behaviour), then run this again with --token.');
    }
    console.log(`Rebased onto origin/main ${git(root, 'rev-parse', '--short=12', 'origin/main')}.`);
  }
  if (ok(root, 'merge-base', '--is-ancestor', 'HEAD', 'origin/main')) throw new Stop('Nothing to release: origin/main already contains HEAD.');
  const head = git(root, 'rev-parse', 'HEAD');
  const stampPath = join(root, 'node_modules/.cache/verify-pass.json');
  const stamp = existsSync(stampPath) ? JSON.parse(readFileSync(stampPath, 'utf8')) : null;
  if (localPassed(stamp, head, { local: false })) console.log(`Local checks already passed on ${head.slice(0, 12)}; skipping them.`);
  else {
    const verify = fileURLToPath(new URL('../verify.mjs', import.meta.url));
    if (spawnSync(process.execPath, [verify, '--skip', LEFT_TO_CLOUD.join(',')], { cwd: root, stdio: 'inherit' }).status !== 0) throw new Stop('Local checks failed. Nothing was applied or pushed.');
  }
  return head;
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

async function main(args) {
  const opts = parseArgs(args);
  const ctx = context(process.cwd());
  const root = ctx.root;
  if (samePath(root, ctx.main) || !/^(codex|claude)\//.test(ctx.branch)) throw new Stop('Run this from your own codex/ or claude/ worktree.');
  if (git(root, 'status', '--porcelain', '--untracked-files=no')) throw new Stop('Commit or discard tracked changes first; a release takes committed work only.');

  const { token, taken } = holdLock(ctx, opts);
  let applyStarted = false;
  try {
    let head;
    for (;;) {
      head = rebaseAndCheck(root);
      const { ok: passed, run } = await checkInCloud({ root, head, prefix: ctx.branch.split('/')[0], label: 'release' });
      if (!passed) throw new Stop(`The full checks failed in Google Cloud on ${head.slice(0, 12)} (${run.details_url}). Nothing was applied or pushed.`);
      // The lock keeps our tools from moving main; anything else that did means a new commit, checked again.
      git(root, 'fetch', 'origin', 'main');
      if (ok(root, 'merge-base', '--is-ancestor', 'origin/main', 'HEAD')) break;
      console.log('main moved while the checks ran; rebasing (the new commit is checked again).');
    }
    const migrations = git(root, 'diff', '--name-only', 'origin/main...HEAD', '--', 'supabase/migrations').split('\n').filter(Boolean);
    console.log(migrations.length ? `Migrations in this release:\n  ${migrations.join('\n  ')}` : 'No migration files change in this release; the apply records an empty release.');

    const mode = opts.checkOnly ? 'check' : 'apply';
    applyStarted = mode === 'apply';
    const lockCommit = moveLock(root, { company: COMPANY, token, mode, release: head });
    console.log(`Lock moved to ${mode} ${head.slice(0, 12)} (lock commit ${lockCommit.slice(0, 12)}); Google Cloud is on it.`);
    const { ok: done, run } = await waitForCheck({ cwd: root, sha: lockCommit, name: CHAIN_TEST, minutes: 15, appearMinutes: 4, pollSeconds: 5 });
    const tail = reportTail(run, 40);
    if (!done) {
      note(root, `Test company ${mode} of ${head.slice(0, 12)} FAILED in Google Cloud: ${run.details_url}. Lock kept.`);
      throw new Stop(`The ${mode} failed in Google Cloud (${run.details_url}); the lock stays held:\n${tail}\nFix it, then run this again with --token, or release with node scripts/session.mjs unlock --token <token> once the database is understood.`);
    }
    console.log(`${mode === 'apply' ? 'Applied' : 'Checked'} in Google Cloud: ${run.details_url}${tail ? `\n${tail}` : ''}`);
    if (opts.checkOnly) {
      note(root, `Test company chain check of ${head.slice(0, 12)} passed in Google Cloud (nothing written): ${run.details_url}.`);
      if (taken && !opts.keepLock) { release(ctx, token); console.log('Release lock released.'); }
      return;
    }

    // Right after the apply: main gets exactly the commit whose migrations were applied.
    const push = spawnSync('git', ['push', 'origin', `${head}:refs/heads/main`], { cwd: root, encoding: 'utf8' });
    if (push.status !== 0) {
      note(root, `Applied ${head.slice(0, 12)}'s migrations to the test company but the push to main was refused. Lock kept.`);
      throw new Stop(`The migrations are applied but main refused the push (someone pushed main despite the lock):\n${push.stderr.trim()}\nThe lock stays held. Rebase, check and run this again with --token; the applied files are recorded, so nothing applies twice.`);
    }
    console.log(`Pushed ${head} to main.`);
    note(root, `Locked release: applied ${migrations.length} migration file(s) of ${head.slice(0, 12)} to the test company from Google Cloud (${run.details_url}); pushed to main.`);
    if (!opts.noWait) {
      const served = await waitForProduction(root, head);
      if (!served) {
        note(root, `${PRODUCTION} did not serve ${head.slice(0, 12)} within ${WAIT_MINUTES} min. Lock kept.`);
        throw new Stop(`${PRODUCTION} did not serve ${head.slice(0, 12)} within ${WAIT_MINUTES} minutes; the lock stays held. Inspect the Cloud Build build for this SHA (gcloud builds list --region=me-central2 --project=wassel-ksa-shared).`);
      }
      note(root, `${PRODUCTION} serves ${served}, which contains ${head.slice(0, 12)}.`);
      console.log(`Live: ${PRODUCTION} serves ${served}. Smoke-test the changed feature.`);
    }
    if (opts.keepLock) console.log('Lock kept (--keep-lock). Release it with node scripts/session.mjs unlock --token <token>.');
    else { release(ctx, token); console.log('Release lock released.'); }
  } catch (error) {
    // Nothing reached the database or main: give the lock back if this run took it.
    if (taken && !applyStarted && !opts.keepLock) {
      try { release(ctx, token); console.error('Nothing was applied; the lock this run took is released.'); }
      catch (releaseError) { console.error(`Could not release the lock: ${releaseError.message}`); }
    } else if (applyStarted || !taken) {
      console.error(`The release lock is still held (${describeLock(readLock(root, COMPANY))}).`);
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
