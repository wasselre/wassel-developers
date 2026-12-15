#!/usr/bin/env node
/**
 * Takes the current main to every active and suspended company, in stages (lib/rollout.mjs).
 *
 *   node scripts/fleet/rollout.mjs             check every company, migrate every test company, pause
 *   node scripts/fleet/rollout.mjs --continue  migrate every other company, then deploy code
 *   node scripts/fleet/rollout.mjs --dry-run   check every company, read-only; nothing is recorded
 *   node scripts/fleet/rollout.mjs --decide "<what and why>" --decide-kind retry|forward-fix|rollback|abandon
 *   node scripts/fleet/rollout.mjs --status [--json]  the latest release record
 *
 * --registry file|control overrides the registry mode. FLEET_RELEASES selects file or control
 * records. FLEET_CODE_DEPLOY=branch keeps the single release-branch push; waves deploys company
 * by company and moves release only after every wave. Provider adapters need the owner's explicit
 * FLEET_ALLOW_PROVIDER_WRITES=1. Every release records its evidence and decisions.
 */
import { execFileSync } from 'node:child_process';
import { readAcceptedDrift, readChain } from './lib/chain.mjs';
import { deployCode, deploymentState, deployFunctions, deployWorker, functionVersions, promoteCode, workerExists } from './lib/deploy.mjs';
import { codeSwitches, recordsFor } from './lib/release.mjs';
import { readRegistry, releasable, testSlugs } from './lib/registry.mjs';
import { continueRelease, DECISION_KINDS, decide, readHealth, startRelease } from './lib/rollout.mjs';
import { readOnly } from './lib/apply.mjs';
import { checkRoles } from './lib/roles.mjs';
import { runSql } from './lib/supabase.mjs';
import { ensureCloudTick } from './lib/cloudTick.mjs';

const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
const option = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
const git = (...argv) => execFileSync('git', argv, { encoding: 'utf8' }).trim();

function fail(message) {
  console.error(`Stopped: ${message}`);
  process.exit(1);
}

// Asks the hosting address first. Some networks cut connections to it, so a connection that
// fails outright falls back to the company's own address; an HTTP error answer never does.
async function served(company) {
  const origins = [...new Set([company.versionOrigin, company.origin].filter(Boolean))];
  let failure;
  for (const origin of origins) {
    let response;
    try { response = await fetch(`${origin}/api/version`, { cache: 'no-store' }); } catch (error) { failure = error; continue; }
    if (!response.ok) throw new Error(`${company.slug} answered ${response.status} at /api/version`);
    const body = await response.json();
    return { sha: body.sha, deployedAt: body.deployedAt ?? null };
  }
  throw failure;
}

async function smoke(company) {
  const response = await fetch(company.origin, { cache: 'no-store' });
  if (response.status !== 200) throw new Error(`${company.slug} sign-in page answered ${response.status}`);
  const health = await readHealth(readOnly((sql) => runSql(company.ref, sql)));
  if (!health) throw new Error(`${company.slug} app_health is unavailable`);
  if (!Array.isArray(health.blocked)) throw new Error(`${company.slug} app_health has no blocked-items report`);
  if (health.blocked.length) throw new Error(`${company.slug} app_health reports ${health.blocked.length} blocked items`);
  return { ok: true, signInStatus: response.status, blocked: 0 };
}

async function dependencies({ allowFileFallback = false, records = recordsFor() } = {}) {
  const registry = await readRegistry({ source: option('registry'), allowFileFallback });
  const companies = releasable(registry);
  return {
    registry: { companies: Object.fromEntries(companies.map((company) => [company.slug, company])) },
    testSlug: 'test',
    testSlugs: testSlugs(registry),
    chain: readChain(),
    accepted: readAcceptedDrift(),
    codeSwitches: codeSwitches(),
    codeDeploy: process.env.FLEET_CODE_DEPLOY ?? 'branch',
    sha: git('rev-parse', 'HEAD'),
    who: process.env.GITHUB_ACTOR || git('config', 'user.name') || 'unknown',
    runFor: (company) => (sql) => runSql(company.ref, sql),
    ensureCloudTick: (company) => ensureCloudTick({ ref: company.ref, projectName: company.hosting ?? `wd-${company.slug}`, run: runSql }),
    served,
    smoke,
    checkRoles,
    pushRelease: (sha) => git('push', 'origin', `${sha}:refs/heads/release`),
    deployCode,
    deployFunctions,
    deployWorker,
    functionVersions,
    promoteCode,
    deploymentState,
    // True when main reached the served commit after the release commit (the test company follows main).
    servedIsNewer: (served, releaseSha) => {
      if (!served || releaseSha.startsWith(served)) return false;
      try { execFileSync('git', ['merge-base', '--is-ancestor', releaseSha, served], { stdio: 'ignore' }); return true; } catch { return false; }
    },
    workerImage: process.env.FLEET_WORKER_IMAGE,
    capabilityOn: async (company, name) => company.capabilities?.[name] === true,
    workerExists: (company) => workerExists(company),
    records,
    log: (line) => console.log(line),
    now: () => new Date(),
    wait: { timeoutMs: 15 * 60_000, intervalMs: 20_000, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
  };
}

function show(record) {
  if (!record) { console.log('No release recorded yet.'); return; }
  console.log(`${record.id}: ${record.stage}${record.stopped ? ` (${record.stopped.reason})` : ''}`);
  for (const [slug, entry] of Object.entries(record.companies ?? {})) {
    const applied = entry.migrated?.appliedNow?.length;
    console.log(`  ${slug}: ${entry.result}${applied === undefined ? '' : `, ${applied} files applied`}${entry.served ? `, serves ${entry.served.sha ?? '?'}` : ''}${entry.waves ? `, wave ${entry.waves.wave} ${entry.waves.result}` : ''}`);
  }
  for (const reason of record.stopped?.reasons ?? []) console.log(`  reason: ${reason}`);
  for (const decision of record.decisions ?? []) console.log(`  decided ${decision.at} by ${decision.by} [${decision.kind}]: ${decision.text}`);
}

async function main() {
  const registrySource = option('registry');
  if (registrySource && !['file', 'control'].includes(registrySource)) fail('--registry is file or control.');
  const records = recordsFor();
  if (has('status')) {
    const record = await records.latest();
    if (has('json')) console.log(JSON.stringify(record, null, 2));
    else show(record);
    return;
  }
  if (has('decide')) {
    const kind = option('decide-kind');
    if (!DECISION_KINDS.has(kind)) fail('--decide-kind is required: retry, forward-fix, rollback, or abandon.');
    show(await decide(await dependencies({ records }), option('decide'), kind));
    return;
  }

  if (git('status', '--porcelain')) fail('commit your work first.');
  const continuing = has('continue');
  const recorded = continuing ? await records.latest() : null;
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  const ciDetached = process.env.CI === 'true' && process.env.GITHUB_REF_NAME === 'main' && branch === 'HEAD';
  if (branch !== 'main' && !ciDetached) fail('run this from main.');
  git('fetch', 'origin', 'main');
  const originMain = git('rev-parse', 'origin/main');
  const deps = await dependencies({ records });
  if (continuing && ciDetached && deps.sha !== recorded?.sha) {
    fail(`check out the latest release record's commit (${recorded?.sha ?? 'none'}) before --continue.`);
  }
  if (!continuing && ciDetached && deps.sha !== originMain) fail('run this from main.');
  if (continuing) {
    const record = await continueRelease(deps);
    show(record);
    if (record.stage !== 'released') process.exit(1);
    return;
  }
  if (deps.sha !== originMain) fail('push main first, so the test company can build it.');
  const record = await startRelease(deps, { dryRun: has('dry-run') });
  if (!has('dry-run')) show(record);
  if (record.stage === 'stopped' || (has('dry-run') && Object.values(record.companies).some((c) => c.before.stops.length))) process.exit(1);
}

main().catch((error) => fail(error.message));
