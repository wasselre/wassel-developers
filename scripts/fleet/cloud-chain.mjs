#!/usr/bin/env node
/**
 * The migration apply inside Google Cloud (cloudbuild/chain-test.yaml, trigger test-chain-apply, docs/deployment.md).
 * It runs on a commit of the company's release lock branch (db-release/<company>, lib/releaseLock.mjs), never on a
 * person's computer:
 *
 *   - a lock commit that only takes or holds the lock (mode hold) does nothing;
 *   - a lock commit that asks to check or apply carries the release commit's own tree, so this checkout holds exactly
 *     that commit's supabase/migrations; it is checked against the release commit, then scripts/fleet/apply-chain.mjs
 *     runs its check (mode check stops there, writing nothing) and applies what is pending (mode apply), recording each
 *     file in the chain ledger under the release commit and running the role checks, exactly as it does from a computer
 *     (one transaction per file, behind its lock, nothing applied twice).
 *
 * The database is reached through the tunnel the build opened beside this step (FLEET_DB_TUNNEL=none, lib/directDb.mjs)
 * with the password Cloud Build read from Secret Manager. Exit codes are apply-chain's: 0 applied (or nothing to do),
 * 1 stopped or failed, 4 applied but a role check failed.
 *
 *   node scripts/fleet/cloud-chain.mjs          (in the build; it reads the environment below)
 *   REF, DB_PROJECT, DB_ZONE, DB_INSTANCE, DB_USER, DB_SECRET_NAME, FLEET_DB_HOST, FLEET_DB_PASSWORD, BUILD_ID
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as applyChain } from './apply-chain.mjs';
import { parseLockMessage } from './lib/releaseLock.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** What this lock commit asks for, checked against the build's company. Throws on anything unexpected. */
export function readRequest({ message, company, ref }) {
  const lock = parseLockMessage(message);
  if (!lock) throw new Error('This commit is not a release lock commit (scripts/fleet/lib/releaseLock.mjs): nothing applied.');
  if (lock.company !== company) throw new Error(`This lock is for ${lock.company}, the build is for ${company}: nothing applied.`);
  if (lock.mode !== 'hold' && lock.ref !== ref) throw new Error(`This lock names ref ${lock.ref}, the build's database is ${ref}: nothing applied.`);
  return lock;
}

export async function run(env = process.env, { applyFn = applyChain, gitFn = git, out = console.log } = {}) {
  const started = Date.now();
  const need = (name) => { const value = env[name]?.trim(); if (!value) throw new Error(`${name} is not set.`); return value; };
  const ref = need('REF');
  const company = need('COMPANY');
  const head = gitFn('rev-parse', 'HEAD');
  const lock = readRequest({ message: gitFn('log', '-1', '--format=%B', 'HEAD'), company, ref });
  out(`Lock ${head.slice(0, 12)} held by ${lock.holder?.branch ?? 'unknown'} since ${lock.takenAt ?? lock.at ?? '?'}${lock.note ? ` (${lock.note})` : ''}.`);
  if (lock.mode === 'hold') {
    out('This lock commit only takes or holds the lock: nothing to do.');
    return 0;
  }

  // The lock commit must carry the release commit's tree, so the migrations here are exactly that commit's.
  if (!/^[0-9a-f]{40}$/.test(lock.release ?? '')) throw new Error('The lock names no full release commit: nothing applied.');
  gitFn('fetch', '-q', '--no-tags', '--depth=1', 'origin', lock.release);
  const tree = gitFn('rev-parse', 'HEAD^{tree}');
  const releaseTree = gitFn('rev-parse', `${lock.release}^{tree}`);
  if (tree !== releaseTree) throw new Error(`The lock commit's files differ from release ${lock.release.slice(0, 12)}: nothing applied.`);
  out(`${lock.mode === 'apply' ? 'Applying' : 'Checking'} the migrations of ${lock.release.slice(0, 12)} on ${company} (${ref}).`);

  // apply-chain reaches the database as from a computer, but over the tunnel already open beside this step.
  const target = [need('DB_PROJECT'), need('DB_ZONE'), need('DB_INSTANCE'), need('DB_SECRET_NAME'), need('DB_USER'), 'postgres', '5432'].join('/');
  env.FLEET_DB_TARGETS = JSON.stringify({ [ref]: target });
  env.FLEET_DB_MOVED = ref;
  env.FLEET_DB_TUNNEL = 'none';
  need('FLEET_DB_HOST');
  const release = `cloud-${(env.BUILD_ID ?? 'build').slice(0, 8)}-${lock.release.slice(0, 12)}`;

  const checked = await applyFn(['--ref', ref, '--check'], { sha: lock.release });
  if (checked !== 0) {
    out('The chain check stopped (above): nothing applied.');
    return checked;
  }
  if (lock.mode === 'check') {
    out(`Checked in ${((Date.now() - started) / 1000).toFixed(1)} s; nothing written (mode check).`);
    return 0;
  }
  const code = await applyFn(['--ref', ref, '--release', release], { sha: lock.release });
  out(`${code === 0 ? 'Done' : 'Ended with exit ' + code} in ${((Date.now() - started) / 1000).toFixed(1)} s (release ${release}).`);
  return code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await run();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  // apply-chain keeps its connection for reuse; the build step ends here either way.
  process.exit(process.exitCode);
}
