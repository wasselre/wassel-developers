#!/usr/bin/env node
/**
 * Takes the current main to every company, in stages.
 *
 *   node scripts/fleet/rollout.mjs            check the test company, migrate every company, then release
 *   node scripts/fleet/rollout.mjs --dry-run  show what would happen
 *
 * The test company follows main. Every other company follows the release branch, so a push to
 * main reaches customers only through this command. It stops at the first failure and leaves
 * the release branch where it was. A migration that succeeds but is wrong needs a forward fix,
 * which is why the test company goes first.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const REGISTRY = 'fleet/companies.json';
const TEST_SLUG = 'test';
const dryRun = process.argv.includes('--dry-run');

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

function fail(message) {
  console.error(`Stopped: ${message}`);
  process.exit(1);
}

async function servedSha(company) {
  const origin = company.versionOrigin ?? company.origin;
  const response = await fetch(`${origin}/api/version`, { cache: 'no-store' });
  if (!response.ok) fail(`${company.slug} answered ${response.status} at /api/version.`);
  return (await response.json()).sha;
}

function migrate(company) {
  console.log(`\n== ${company.slug}: migrations`);
  if (dryRun) return;
  const run = spawnSync(process.execPath, ['scripts/fleet/apply-chain.mjs', '--ref', company.ref], { stdio: 'inherit' });
  if (run.status !== 0) fail(`migrations failed on ${company.slug}; no later company was touched.`);
}

async function main() {
  if (git('status', '--porcelain')) fail('commit your work first.');
  if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('run this from main.');
  git('fetch', 'origin', 'main');
  const head = git('rev-parse', 'HEAD');
  if (head !== git('rev-parse', 'origin/main')) fail('push main first, so the test company can build it.');

  const { companies } = JSON.parse(readFileSync(REGISTRY, 'utf8'));
  const test = companies[TEST_SLUG];
  if (!test) fail('the test company is not in the registry.');
  const others = Object.values(companies).filter((company) => company.slug !== TEST_SLUG);

  const served = await servedSha(test);
  if (!head.startsWith(served)) fail(`the test company serves ${served}, not ${head.slice(0, 12)}. Wait for its build, then check it.`);
  migrate(test);

  for (const company of others) migrate(company);

  console.log(`\n== release ${head.slice(0, 12)} to ${others.map((c) => c.slug).join(', ') || 'no other company'}`);
  if (dryRun) return;
  git('push', 'origin', `${head}:refs/heads/release`);
  console.log('Pushed. Each company builds the release branch; check /api/version on each.');
}

main().catch((error) => fail(error.message));
