#!/usr/bin/env node
/**
 * Takes the current main to every company, in stages (lib/rollout.mjs).
 *
 *   node scripts/fleet/rollout.mjs             check every company, migrate the test company, read it back, pause
 *   node scripts/fleet/rollout.mjs --continue  after a person checked the test company: every other company, then release
 *   node scripts/fleet/rollout.mjs --dry-run   check every company, read-only; nothing changes and nothing is recorded
 *   node scripts/fleet/rollout.mjs --decide "<what and why>"  record a decision on a stopped or unfinished release
 *   node scripts/fleet/rollout.mjs --status    the latest release record
 *
 * The test company follows main. Every other company follows the release branch, so a push to
 * main reaches customers only through this command. A company whose record differs from the code,
 * whose database does not match the test company's after the same release, or whose read-back
 * fails stops the release and leaves the release branch where it was. Each release is recorded in
 * .fleet/releases/<id>.json (commit, migrations, schema digest, switches, each company's result,
 * decisions) and in each company's fleet.releases row.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readAcceptedDrift, readChain } from './lib/chain.mjs';
import { codeSwitches, fileRecords } from './lib/release.mjs';
import { continueRelease, decide, startRelease } from './lib/rollout.mjs';
import { checkRoles } from './lib/roles.mjs';
import { runSql } from './lib/supabase.mjs';

const REGISTRY = 'fleet/companies.json';
const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
const option = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
const git = (...argv) => execFileSync('git', argv, { encoding: 'utf8' }).trim();

function fail(message) {
  console.error(`Stopped: ${message}`);
  process.exit(1);
}

async function served(company) {
  const origin = company.versionOrigin ?? company.origin;
  const response = await fetch(`${origin}/api/version`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${company.slug} answered ${response.status} at /api/version`);
  const body = await response.json();
  return { sha: body.sha, deployedAt: body.deployedAt ?? null };
}

function dependencies() {
  return {
    registry: JSON.parse(readFileSync(REGISTRY, 'utf8')),
    testSlug: 'test',
    chain: readChain(),
    accepted: readAcceptedDrift(),
    codeSwitches: codeSwitches(),
    sha: git('rev-parse', 'HEAD'),
    who: git('config', 'user.name') || 'unknown',
    runFor: (company) => (sql) => runSql(company.ref, sql),
    served,
    checkRoles,
    pushRelease: (sha) => git('push', 'origin', `${sha}:refs/heads/release`),
    records: fileRecords(),
    log: (line) => console.log(line),
    now: () => new Date(),
    wait: { timeoutMs: 15 * 60_000, intervalMs: 20_000, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
  };
}

function show(record) {
  if (!record) { console.log('No release recorded yet.'); return; }
  console.log(`${record.id}: ${record.stage}${record.stopped ? ` (${record.stopped.reason})` : ''}`);
  for (const [slug, entry] of Object.entries(record.companies)) {
    const applied = entry.migrated?.appliedNow?.length;
    console.log(`  ${slug}: ${entry.result}${applied === undefined ? '' : `, ${applied} files applied`}${entry.served ? `, serves ${entry.served.sha ?? '?'}` : ''}`);
  }
  for (const reason of record.stopped?.reasons ?? []) console.log(`  reason: ${reason}`);
  for (const decision of record.decisions ?? []) console.log(`  decided ${decision.at} by ${decision.by}: ${decision.text}`);
}

async function main() {
  const records = fileRecords();
  if (has('status')) { show(records.latest()); return; }
  if (has('decide')) { show(decide(dependencies(), option('decide'))); return; }

  if (git('status', '--porcelain')) fail('commit your work first.');
  if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('run this from main.');
  git('fetch', 'origin', 'main');
  const deps = dependencies();
  if (has('continue')) {
    const record = await continueRelease(deps);
    show(record);
    if (record.stage !== 'released') process.exit(1);
    return;
  }
  if (deps.sha !== git('rev-parse', 'origin/main')) fail('push main first, so the test company can build it.');
  const record = await startRelease(deps, { dryRun: has('dry-run') });
  if (!has('dry-run')) show(record);
  if (record.stage === 'stopped' || (has('dry-run') && Object.values(record.companies).some((c) => c.before.stops.length))) process.exit(1);
}

main().catch((error) => fail(error.message));
