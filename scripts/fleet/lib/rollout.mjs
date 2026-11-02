/**
 * The staged release, step by step. Everything outside is passed in (each company's database,
 * its /api/version, the release branch, the records, the clock), so the tests run the same steps
 * on throwaway databases.
 *
 * start:    every company is checked first, read-only; any reason to stop stops before anything
 *           changes. Then the test company is migrated and read back, and the release pauses.
 * continue: a person has looked at the test company. Each other company is checked, migrated and
 *           compared with the test company: its schema must match object for object. The first
 *           problem stops the release, leaving the release branch and every later company as they
 *           were. When all match, the release branch moves and each company's version is read back.
 * decide:   records what a person decided about a stopped or unfinished release (a forward fix,
 *           a rollback, a retry). A stopped release blocks the next one until a decision is recorded.
 */
import { applyChain, checkCompany, readOnly } from './apply.mjs';
import { deserialize, readFingerprint, schemaMismatches, serialize } from './fingerprint.mjs';
import { chainDigest, releaseId, UNFINISHED } from './release.mjs';

const HEALTH_PROBE = `SELECT to_regprocedure('app_private.health_report()') IS NOT NULL AS present`;

/** The company's own health report (capability switches, lines, jobs, blocked work), once the chain has it. */
export async function readHealth(read) {
  const [probe] = await read(HEALTH_PROBE);
  if (!probe?.present) return null;
  const [row] = await read('SELECT app_private.health_report() AS report');
  return row?.report ?? null;
}

function ordered(registry, testSlug) {
  const companies = Object.values(registry.companies);
  const test = companies.find((company) => company.slug === testSlug);
  if (!test) throw new Error('the test company is not in the registry');
  return { test, others: companies.filter((company) => company.slug !== testSlug) };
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

function stop(deps, record, reason, details = {}) {
  record.stage = 'stopped';
  record.stopped = { at: deps.now().toISOString(), reason, ...details };
  record.events.push({ at: record.stopped.at, what: `stopped: ${reason}` });
  deps.records.save(record);
  deps.log(`Stopped: ${reason}`);
  return record;
}

export async function startRelease(deps, { dryRun = false } = {}) {
  const latest = deps.records.latest();
  if (latest && UNFINISHED.has(latest.stage)) {
    throw new Error(`release ${latest.id} is ${latest.stage}: continue it with --continue, or record a decision with --decide "<what and why>"`);
  }
  if (latest?.stage === 'stopped' && !latest.decisions?.length) {
    throw new Error(`release ${latest.id} stopped (${latest.stopped?.reason}) and no decision is recorded: record one with --decide "<what and why>"`);
  }
  const { test, others } = ordered(deps.registry, deps.testSlug);
  const served = await deps.served(test);
  if (!served?.sha || !deps.sha.startsWith(served.sha)) {
    throw new Error(`the test company serves ${served?.sha}, not ${deps.sha.slice(0, 12)}. Wait for its build, then check it.`);
  }
  const at = deps.now();
  const record = {
    id: releaseId(at, deps.sha), sha: deps.sha, startedAt: at.toISOString(), stage: 'preflight',
    code: { migrations: deps.chain.length, chainDigest: chainDigest(deps.chain), switches: deps.codeSwitches },
    companies: {}, events: [{ at: at.toISOString(), what: `started ${deps.sha.slice(0, 12)}` }], decisions: [],
  };
  const stops = [];
  for (const company of [test, ...others]) {
    const check = await checkCompany({ run: deps.runFor(company), chain: deps.chain, accepted: deps.accepted, ref: company.ref });
    record.companies[company.slug] = { ref: company.ref, before: summary(check), result: 'waiting' };
    stops.push(...check.stops.map((reason) => `${company.slug}: ${reason}`));
    deps.log(`${company.slug}: ${check.applied} recorded, ${check.pending.length} pending, ${check.drift.length} differ (${check.drift.filter((d) => d.accepted).length} reviewed)${check.stops.length ? `, ${check.stops.length} reasons to stop` : ''}`);
  }
  if (dryRun) {
    stops.forEach((reason) => deps.log(`STOP: ${reason}`));
    deps.log(stops.length ? 'A release would stop before changing anything.' : `A release would migrate ${test.slug}, then pause.`);
    return record;
  }
  if (stops.length) return stop(deps, record, 'a company failed the checks before anything changed', { reasons: stops });

  record.stage = 'test';
  deps.records.save(record);
  const run = deps.runFor(test);
  const result = await applyChain({ run, chain: deps.chain, accepted: deps.accepted, ref: test.ref, release: record.id, sha: deps.sha, log: deps.log });
  const entry = record.companies[test.slug];
  entry.migrated = { at: deps.now().toISOString(), result: result.result, appliedNow: result.appliedNow, failed: result.failed ?? null };
  if (result.result !== 'applied') {
    entry.result = 'failed';
    return stop(deps, record, `migrations ${result.result} on ${test.slug}`, { failed: result.failed ?? null, reasons: result.stops });
  }
  entry.readBack = await readBack(deps, test, run, serialize(result.fingerprint));
  if (entry.readBack.problems.length) {
    entry.result = 'failed';
    return stop(deps, record, `${test.slug} did not read back cleanly`, { reasons: entry.readBack.problems });
  }
  entry.result = 'ok';
  record.stage = 'paused';
  record.events.push({ at: deps.now().toISOString(), what: `${test.slug} migrated and read back; waiting for a person` });
  deps.records.save(record);
  deps.log(`${test.slug} is migrated (${result.appliedNow.length} files) and reads back cleanly. Open it, check the change, then run:`);
  deps.log('  node scripts/fleet/rollout.mjs --continue');
  return record;
}

export async function continueRelease(deps) {
  const record = deps.records.latest();
  if (!record || !['paused', 'others'].includes(record.stage)) throw new Error(`nothing waits to continue (latest release: ${record ? `${record.id}, ${record.stage}` : 'none'})`);
  if (record.sha !== deps.sha) throw new Error(`release ${record.id} is of ${record.sha.slice(0, 12)}; check out that commit to continue it`);
  if (record.code.chainDigest !== chainDigest(deps.chain)) throw new Error('the migration files differ from the ones this release started with');
  const { test, others } = ordered(deps.registry, deps.testSlug);
  record.stage = 'others';
  record.events.push({ at: deps.now().toISOString(), what: 'continued by a person' });
  deps.records.save(record);

  // Nobody may have changed the test company while it was being looked at.
  const reference = await readFingerprint(readOnly(deps.runFor(test)));
  const checked = deserialize(record.companies[test.slug].readBack.fingerprint);
  if (reference.digest !== checked.digest) {
    const changed = schemaMismatches(checked, reference);
    return stop(deps, record, `${test.slug} changed after it was checked`, { mismatches: changed });
  }

  for (const company of others) {
    const entry = record.companies[company.slug] ?? (record.companies[company.slug] = { ref: company.ref, result: 'waiting' });
    if (entry.result === 'ok') continue;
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
    deps.records.save(record);
    deps.log(`${company.slug}: migrated (${result.appliedNow.length} files), schema matches ${test.slug}`);
  }

  deps.pushRelease(record.sha);
  record.stage = 'released';
  record.releasedAt = deps.now().toISOString();
  record.events.push({ at: record.releasedAt, what: `release branch moved to ${record.sha.slice(0, 12)}` });
  deps.records.save(record);

  // Each company builds the release branch; read back the version it serves.
  for (const company of others) {
    const deadline = Date.now() + deps.wait.timeoutMs;
    let version = null;
    for (;;) {
      try { version = await deps.served(company); } catch (error) { version = { error: String(error.message) }; }
      if (version?.sha && record.sha.startsWith(version.sha)) break;
      if (Date.now() >= deadline) break;
      await deps.wait.sleep(deps.wait.intervalMs);
    }
    const serving = Boolean(version?.sha && record.sha.startsWith(version.sha));
    record.companies[company.slug].served = { at: deps.now().toISOString(), ...version, serving };
    deps.log(`${company.slug}: ${serving ? `serves ${version.sha}` : `still serves ${version?.sha ?? 'nothing readable'}; check its build`}`);
  }
  deps.records.save(record);
  return record;
}

export function decide(deps, text) {
  const record = deps.records.latest();
  if (!record) throw new Error('there is no release to record a decision for');
  if (!text?.trim()) throw new Error('say what was decided and why');
  const at = deps.now().toISOString();
  record.decisions.push({ at, by: deps.who, text: text.trim() });
  if (UNFINISHED.has(record.stage)) {
    record.events.push({ at, what: `abandoned at stage ${record.stage}` });
    record.stopped = record.stopped ?? { at, reason: `abandoned at stage ${record.stage}` };
    record.stage = 'stopped';
  }
  deps.records.save(record);
  return record;
}
