/**
 * The staged release, step by step. Everything outside is passed in (each company's database,
 * its /api/version, the release branch, the records, the clock), so the tests run the same steps
 * on throwaway databases.
 *
 * start:    every company is checked first, read-only; any reason to stop stops before anything
 *           changes. Then every test company is migrated and read back, and the release pauses.
 * continue: a person has looked at the test companies. Each other company is checked, migrated and
 *           compared with the first test company. Branch mode then pushes release once; waves mode
 *           deploys functions, workers and code company by company before pushing release.
 * decide:   records a typed retry, forward-fix, rollback or abandon decision. Retry permits a
 *           stopped branch release or wave to continue; the other kinds close it for a new release.
 */
import { applyChain, checkCompany, readOnly } from './apply.mjs';
import { deserialize, readFingerprint, schemaMismatches, serialize } from './fingerprint.mjs';
import { chainDigest, releaseId } from './release.mjs';
import { testCompanySelection } from './registry.mjs';
import { runWaves, waitForVersion } from './waves.mjs';

export const DECISION_KINDS = new Set(['retry', 'forward-fix', 'rollback', 'abandon']);
const HEALTH_PROBE = `SELECT to_regprocedure('app_private.health_report()') IS NOT NULL AS present`;

/** The company's own health report (capability switches, lines, jobs, blocked work), once the chain has it. */
export async function readHealth(read) {
  const [probe] = await read(HEALTH_PROBE);
  if (!probe?.present) return null;
  const [row] = await read('SELECT app_private.health_report() AS report');
  return row?.report ?? null;
}

function ordered(registry, testSlug, suppliedTestSlugs) {
  return testCompanySelection(registry, { testSlug, testSlugs: suppliedTestSlugs });
}

const summary = (check) => ({
  recorded: check.applied, matching: check.matching, pending: check.pending,
  drift: check.drift.map(({ file, accepted }) => ({ file, accepted })), stops: check.stops, warnings: check.warnings,
});

async function readBack(deps, company, run, fingerprint) {
  const read = readOnly(run);
  const after = await checkCompany({ run, chain: deps.chain, accepted: deps.accepted, ref: company.ref });
  const problems = [...after.stops];
  if (after.pending.length) problems.push(`${after.pending.length} files are still pending after the apply`);
  const roles = deps.checkRoles ? await deps.checkRoles(read) : null;
  if (roles?.failed?.length) problems.push(...roles.failed.map((failure) => `role check failed: ${failure}`));
  let version = null;
  try { version = await deps.served(company); } catch (error) { version = { error: String(error.message) }; }
  return { at: deps.now().toISOString(), ledger: summary(after), roles, version, health: await readHealth(read), fingerprint, problems };
}

async function stop(deps, record, reason, details = {}) {
  const previousStage = record.stage;
  record.stage = 'stopped';
  record.stopped = { at: deps.now().toISOString(), stage: previousStage, reason, ...details };
  record.events.push({ at: record.stopped.at, what: `stopped: ${reason}` });
  await deps.records.save(record);
  deps.log(`Stopped: ${reason}`);
  return record;
}

export async function startRelease(deps, { dryRun = false } = {}) {
  const latest = await deps.records.latest();
  if (latest && !['released', 'closed'].includes(latest.stage)) {
    if (latest.stage === 'stopped' && !latest.decisions?.length) {
      throw new Error(`release ${latest.id} stopped (${latest.stopped?.reason}) and no decision is recorded: use --decide "<what and why>" --decide-kind retry|forward-fix|rollback|abandon`);
    }
    throw new Error(`release ${latest.id} is ${latest.stage}; a new release requires the latest to be released or closed`);
  }
  const { test, tests, others } = ordered(deps.registry, deps.testSlug, deps.testSlugs);
  for (const company of tests) {
    const served = await deps.served(company);
    if (!served?.sha || !deps.sha.startsWith(served.sha)) {
      const subject = tests.length === 1 ? 'the test company' : company.slug;
      throw new Error(`${subject} serves ${served?.sha}, not ${deps.sha.slice(0, 12)}. Wait for its build, then check it.`);
    }
  }
  const at = deps.now();
  const record = {
    id: releaseId(at, deps.sha), sha: deps.sha, startedAt: at.toISOString(), stage: 'preflight',
    code: { migrations: deps.chain.length, chainDigest: chainDigest(deps.chain), switches: deps.codeSwitches },
    companies: {}, events: [{ at: at.toISOString(), what: `started ${deps.sha.slice(0, 12)}` }], decisions: [],
  };
  const stops = [];
  for (const company of [...tests, ...others]) {
    const check = await checkCompany({ run: deps.runFor(company), chain: deps.chain, accepted: deps.accepted, ref: company.ref });
    record.companies[company.slug] = { ref: company.ref, before: summary(check), result: 'waiting' };
    stops.push(...check.stops.map((reason) => `${company.slug}: ${reason}`));
    deps.log(`${company.slug}: ${check.applied} recorded, ${check.pending.length} pending, ${check.drift.length} differ (${check.drift.filter((d) => d.accepted).length} reviewed)${check.stops.length ? `, ${check.stops.length} reasons to stop` : ''}`);
  }
  if (dryRun) {
    stops.forEach((reason) => deps.log(`STOP: ${reason}`));
    deps.log(stops.length ? 'A release would stop before changing anything.' : `A release would migrate ${tests.map((company) => company.slug).join(', ')}, then pause.`);
    return record;
  }
  if (stops.length) return stop(deps, record, 'a company failed the checks before anything changed', { reasons: stops });

  record.stage = 'test';
  await deps.records.save(record);
  for (const company of tests) {
    const run = deps.runFor(company);
    const result = await applyChain({ run, chain: deps.chain, accepted: deps.accepted, ref: company.ref, release: record.id, sha: deps.sha, log: deps.log });
    const entry = record.companies[company.slug];
    entry.migrated = { at: deps.now().toISOString(), result: result.result, appliedNow: result.appliedNow, failed: result.failed ?? null };
    if (result.result !== 'applied') {
      entry.result = 'failed';
      return stop(deps, record, `migrations ${result.result} on ${company.slug}`, { failed: result.failed ?? null, reasons: result.stops });
    }
    entry.readBack = await readBack(deps, company, run, serialize(result.fingerprint));
    if (entry.readBack.problems.length) {
      entry.result = 'failed';
      return stop(deps, record, `${company.slug} did not read back cleanly`, { reasons: entry.readBack.problems });
    }
    entry.result = 'ok';
    if (tests.length > 1) {
      record.events.push({ at: deps.now().toISOString(), what: `${company.slug} migrated and read back` });
      await deps.records.save(record);
    }
  }
  record.stage = 'paused';
  record.events.push({ at: deps.now().toISOString(), what: tests.length === 1 ? `${test.slug} migrated and read back; waiting for a person` : `${tests.map((company) => company.slug).join(', ')} migrated and read back; waiting for a person` });
  await deps.records.save(record);
  deps.log(tests.length === 1
    ? `${test.slug} is migrated (${record.companies[test.slug].migrated.appliedNow.length} files) and reads back cleanly. Open it, check the change, then run:`
    : `${tests.map((company) => company.slug).join(', ')} are migrated and read back cleanly. Open them, check the change, then run:`);
  deps.log('  node scripts/fleet/rollout.mjs --continue');
  return record;
}

export async function continueRelease(deps) {
  const record = await deps.records.latest();
  const stopped = record?.stage === 'stopped';
  const waveRetry = record?.stage === 'waves' || (stopped && record.stopped?.stage === 'waves');
  // A stop while migrating the other companies resumes in either deploy mode: companies already ok are skipped.
  const branchRetry = stopped && !waveRetry && RESUMABLE_STOPS.has(record.stopped?.stage);
  if (!record || (!['paused', 'others'].includes(record.stage) && !waveRetry && !branchRetry)) throw new Error(`nothing waits to continue (latest release: ${record ? `${record.id}, ${record.stage}` : 'none'})`);
  if (record.stage === 'stopped') {
    const stoppedAt = Date.parse(record.stopped?.at ?? '');
    const freshRetry = record.decisions?.some((decision) => decision.kind === 'retry'
      && Number.isFinite(Date.parse(decision.at)) && Number.isFinite(stoppedAt) && Date.parse(decision.at) > stoppedAt);
    if (!freshRetry) {
      throw new Error(`record a retry decision dated after ${record.stopped?.at ?? 'the stop'} with --decide-kind retry before continuing`);
    }
  }
  if (record.sha !== deps.sha) {
    throw new Error(`release ${record.id} is of ${record.sha.slice(0, 12)}; check out that commit to continue it. If main moved and you want the new main, record a decision, then Start again.`);
  }
  if (record.code.chainDigest !== chainDigest(deps.chain)) throw new Error('the migration files differ from the ones this release started with');
  if (![undefined, 'branch', 'waves'].includes(deps.codeDeploy)) throw new Error(`Unknown code deployment mode: ${deps.codeDeploy}`);
  const { test, tests, others } = ordered(deps.registry, deps.testSlug, deps.testSlugs);
  record.stage = 'others';
  delete record.stopped;
  record.events.push({ at: deps.now().toISOString(), what: 'continued by a person' });
  await deps.records.save(record);

  // Nobody may have changed any test company while the release was being looked at.
  let reference = null;
  for (const company of tests) {
    const current = await readFingerprint(readOnly(deps.runFor(company)));
    const checked = deserialize(record.companies[company.slug].readBack.fingerprint);
    if (current.digest !== checked.digest) {
      const changed = schemaMismatches(checked, current);
      return stop(deps, record, `${company.slug} changed after it was checked`, { mismatches: changed });
    }
    if (company.slug === test.slug) reference = current;
  }

  for (const company of others) {
    const entry = record.companies[company.slug] ?? (record.companies[company.slug] = { ref: company.ref, result: 'waiting' });
    if (entry.result === 'ok' || entry.waves) continue;
    // A standard step of every company: the official lines' timer secret in its vault and deployment (lib/cloudTick.mjs),
    // set before the release branch moves so the deployment it starts reads it. Never stored in the record.
    if (deps.ensureCloudTick && !entry.cloudTick) {
      try {
        entry.cloudTick = { at: deps.now().toISOString(), ...(await deps.ensureCloudTick(company)) };
      } catch (error) {
        entry.result = 'stopped';
        return stop(deps, record, `${company.slug}: the official lines' timer secret could not be set; no later company was touched`,
          { reasons: [error instanceof Error ? error.message : String(error)] });
      }
    }
    const run = deps.runFor(company);
    const check = await checkCompany({ run, chain: deps.chain, accepted: deps.accepted, ref: company.ref });
    entry.before = summary(check);
    if (check.stops.length) {
      entry.result = 'stopped';
      return stop(deps, record, `${company.slug} failed the checks; no later company was touched`, { reasons: check.stops });
    }
    const result = await applyChain({ run, chain: deps.chain, accepted: deps.accepted, ref: company.ref, release: record.id, sha: deps.sha, log: deps.log });
    entry.migrated = { at: deps.now().toISOString(), result: result.result, appliedNow: result.appliedNow, failed: result.failed ?? null };
    if (result.result !== 'applied') {
      entry.result = 'failed';
      return stop(deps, record, `migrations ${result.result} on ${company.slug}; no later company was touched`, { failed: result.failed ?? null, reasons: result.stops });
    }
    const mismatches = schemaMismatches(reference, result.fingerprint);
    entry.readBack = await readBack(deps, company, run, { digest: result.fingerprint.digest, counts: result.fingerprint.counts });
    entry.readBack.mismatches = mismatches;
    const wrong = mismatches.missing.length + mismatches.extra.length + mismatches.changed.length;
    if (wrong || entry.readBack.problems.length) {
      entry.result = 'failed';
      return stop(deps, record, `${company.slug}'s database does not match ${test.slug}'s after the release; no later company was touched`,
        { mismatches, reasons: entry.readBack.problems });
    }
    entry.result = 'ok';
    record.events.push({ at: deps.now().toISOString(), what: `${company.slug} migrated, matches ${test.slug}` });
    await deps.records.save(record);
    deps.log(`${company.slug}: migrated (${result.appliedNow.length} files), schema matches ${test.slug}`);
  }

  if (deps.codeDeploy === 'waves') {
    record.stage = 'waves';
    record.events.push({ at: deps.now().toISOString(), what: 'code deployment in waves' });
    await deps.records.save(record);
    const result = await runWaves(deps, record);
    if (result.stage === 'stopped') return result;
  }

  deps.pushRelease(record.sha);
  record.stage = 'released';
  record.releasedAt = deps.now().toISOString();
  record.events.push({ at: record.releasedAt, what: `release branch moved to ${record.sha.slice(0, 12)}` });
  await deps.records.save(record);

  if (deps.codeDeploy !== 'waves') {
    // Each company builds the release branch; read back the version it serves.
    for (const company of others) {
      const { version, serving } = await waitForVersion(deps, company, record.sha);
      record.companies[company.slug].served = { at: deps.now().toISOString(), ...version, serving };
      deps.log(`${company.slug}: ${serving ? `serves ${version.sha}` : `still serves ${version?.sha ?? 'nothing readable'}; check its build`}`);
    }
    await deps.records.save(record);
  }
  return record;
}

/** Stops that --continue can resume; anything else (the checks before anything changed, the test company) needs a closing decision. */
const RESUMABLE_STOPS = new Set([undefined, 'others', 'waves']);

export async function decide(deps, text, kind) {
  const record = await deps.records.latest();
  if (!record) throw new Error('there is no release to record a decision for');
  if (!text?.trim()) throw new Error('say what was decided and why');
  if (!DECISION_KINDS.has(kind)) throw new Error('--decide-kind is required: retry, forward-fix, rollback, or abandon.');
  if (kind === 'retry') {
    if (['released', 'closed'].includes(record.stage)) throw new Error(`release ${record.id} is ${record.stage}; there is nothing to retry. Start a new release.`);
    if (record.stage === 'stopped' && !RESUMABLE_STOPS.has(record.stopped?.stage)) {
      throw new Error(`release ${record.id} stopped at stage ${record.stopped?.stage}, which --continue cannot resume; record forward-fix, rollback or abandon to close it, then Start again.`);
    }
  }
  const at = deps.now().toISOString();
  const previousStage = record.stage;
  record.decisions ??= [];
  record.events ??= [];
  record.decisions.push({ at, by: deps.who, kind, text: text.trim() });
  if (kind !== 'retry') {
    // A forward fix also ends this record: its reviewed replacement is a new release.
    record.stage = 'closed';
    record.closedAt = at;
    record.events.push({ at, what: `closed (${kind}) at stage ${previousStage}` });
  }
  await deps.records.save(record);
  return record;
}
