#!/usr/bin/env node
/**
 * Applies supabase/migrations to one company database, in order, and records each file.
 *
 *   node scripts/fleet/apply-chain.mjs --ref <project ref>          check, then apply what is pending
 *   node scripts/fleet/apply-chain.mjs --ref <project ref> --check  read-only: what is pending and why it would stop
 *   (--dry-run is the same as --check; --json prints the result as one JSON line; --release <id> names the run)
 *
 * The --emit-checks, --emit-bind, --emit-sql, --emit-finish and --emit-failed modes print the same
 * statements for a test-company SQL connector on a hosted project. They read local files or connector
 * answers and never need a token. They refuse a company whose hosted project is retired (DELETED_HOSTED in
 * lib/supabase.mjs): such a company takes the chain with --check and --release over its direct connection. Binding is a separate first statement; every emitted plan write requires that identity
 * and the exact ledger position, so a changed database or a skipped, reordered or repeated migration
 * is refused before its migration body runs.
 *
 * Before anything is applied it compares the company's record with the code (lib/chain.mjs). A
 * recorded file whose hash differs from today's file, a recorded file the code does not have, a
 * database with tables but no record, or a new shared version stops it with nothing applied. A
 * difference reviewed for one company is listed, with its reason, in scripts/fleet/accepted-drift.json.
 *
 * Each file runs in one transaction with its own record, behind a lock and a guard that it is not
 * recorded yet, so an interrupted run (a dropped connection, a lost answer, a closed laptop) is
 * rerun with the same command and resumes at the next file without applying any file twice.
 *
 * After a run that applies, the read-only role checks run on the same connection (lib/roles.mjs; Control passes its own
 * through control-chain.mjs): a table open to clients without row security, or the other role failures, end the run
 * with exit 4. The release stays applied; the failure is for a person to look at before anything else ships.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAcceptedDrift, readChain } from './lib/chain.mjs';
import {
  MAX_REQUEST_BYTES, PART_CHARS, applyChain, checkCompany, checkStatements,
  emittedSql, fingerprintFromRows, identityBind, readOnly, releaseFailure, releaseFinish,
} from './lib/apply.mjs';
import { readControlBinding } from './lib/controlBinding.mjs';
import { checkControlRoles, checkRoles } from './lib/roles.mjs';

const head = () => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } };

function report(result, say) {
  say(`${result.applied} recorded (${result.matching} match the code), ${result.pending.length} pending`);
  for (const item of result.drift) say(`${item.accepted ? 'accepted' : 'CHANGED '} ${item.file}${item.accepted ? `: ${item.accepted}` : ''}`);
  for (const warning of result.warnings.filter((w) => !w.includes('applied in an earlier form'))) say(`warning: ${warning}`);
  for (const stop of result.stops) say(`STOP: ${stop}`);
}

function jsonInput(path) {
  return JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8'));
}

function rows(value, name) {
  if (!Array.isArray(value) || value.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error(`${name} must be the connector's array of row objects.`);
  }
  return value;
}

async function emitRefAllowed(ref, suppliedRegistry) {
  const { readRegistry, testCompanySelection } = await import('./lib/registry.mjs');
  const registry = suppliedRegistry ?? await readRegistry({ source: 'file' });
  return testCompanySelection(registry).tests.some((company) => company.ref === ref);
}

/** Runs the command and returns its exit code; options inject local fixtures for tests. */
export async function main(args = process.argv.slice(2), {
  chain: suppliedChain, accepted: suppliedAccepted, registry, now = () => new Date(),
  sha: suppliedSha, maxRequestBytes = MAX_REQUEST_BYTES, partChars = PART_CHARS,
  out = console.log, error = console.error, rolesCheck,
} = {}) {
  const flag = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
  const ref = flag('ref');
  const checkOnly = args.includes('--check') || args.includes('--dry-run');
  const json = args.includes('--json');
  const say = (line) => { if (!json) out(line); };
  if (!ref) { error('Pass --ref <project ref>.'); return 2; }

  const emitNames = ['emit-checks', 'emit-bind', 'emit-sql', 'emit-finish', 'emit-failed'];
  const emit = emitNames.filter((name) => args.includes(`--${name}`));
  if (emit.length > 1 || (emit.length && checkOnly)) { error('Choose only one emit or check mode.'); return 2; }
  if (emit.length && !await emitRefAllowed(ref, registry)) {
    error('emit-sql only targets a test company');
    return 2;
  }
  if (emit.length) {
    // The emitted statements are for a SQL connector on the hosted project, which no longer exists for a deleted one.
    const deleted = (await import('./lib/supabase.mjs')).hostedRefusal(ref, 'sql');
    if (deleted) { error(`${deleted} The --emit-* modes reach only a hosted project: use --check or --release over the direct connection.`); return 2; }
  }

  if (args.includes('--emit-checks')) {
    out(JSON.stringify({ ref, steps: checkStatements() }));
    return 0;
  }

  if (args.includes('--emit-bind')) {
    out(JSON.stringify({
      ref,
      steps: [{ id: 'bind', purpose: 'Bind this database to the checked connector project ref', sql: identityBind({ ref }) }],
    }));
    return 0;
  }

  const sha = suppliedSha === undefined ? head() : suppliedSha;
  if (args.includes('--emit-sql')) {
    const statePath = flag('state');
    if (!statePath) { error('Pass --state <file|-> with the emit-checks answers.'); return 2; }
    const release = flag('release') ?? `connector-${now().toISOString()}-${sha?.slice(0, 12) ?? 'unknown'}`;
    const answers = jsonInput(statePath);
    rows(answers.state, 'state');
    rows(answers.applied, 'applied');
    rows(answers.identity ?? [], 'identity');
    const plan = emittedSql({
      ref, release, sha,
      chain: suppliedChain ?? readChain(),
      accepted: suppliedAccepted ?? readAcceptedDrift(),
      answers, maxRequestBytes, partChars,
    });
    out(JSON.stringify(plan));
    return plan.steps.length ? 0 : 1;
  }

  if (args.includes('--emit-finish')) {
    const release = flag('release');
    const fingerprintPath = flag('fingerprint');
    if (!release || !fingerprintPath) { error('Pass --release <id> and --fingerprint <file|->.'); return 2; }
    const answers = jsonInput(fingerprintPath);
    const fingerprint = fingerprintFromRows({
      probe: rows(answers.probe, 'probe'),
      catalogue: rows(answers.catalogue, 'catalogue'),
      buckets: rows(answers.buckets ?? [], 'buckets'),
      cron: rows(answers.cron ?? [], 'cron'),
    });
    out(JSON.stringify({
      ref, release, digest: fingerprint.digest, counts: fingerprint.counts,
      steps: [{ id: 'finish', purpose: 'Mark the release applied with its schema fingerprint', sql: releaseFinish({ release, fingerprint }) }],
    }));
    return 0;
  }

  if (args.includes('--emit-failed')) {
    const release = flag('release');
    const file = flag('file');
    const failure = flag('error');
    if (!release || !file || failure === undefined) { error('Pass --release <id>, --file <file> and --error <text>.'); return 2; }
    out(JSON.stringify({
      ref, release, file,
      steps: [{ id: 'failed', purpose: 'Mark the release failed with its migration error', file, sql: releaseFailure({ release, file, error: failure }) }],
    }));
    return 0;
  }

  const chain = suppliedChain ?? readChain();
  const accepted = suppliedAccepted ?? readAcceptedDrift();
  const { runSql } = await import('./lib/supabase.mjs');
  const run = (sql) => runSql(ref, sql);
  if (checkOnly) {
    const result = await checkCompany({ run, chain, accepted, ref });
    report(result, say);
    result.pending.forEach((file) => say(`would apply ${file}`));
    if (json) out(JSON.stringify({ ref, ...result }));
    return result.stops.length ? 1 : 0;
  }
  const release = flag('release') ?? `manual-${now().toISOString()}`;
  const result = await applyChain({ run, chain, accepted, ref, release, sha, log: say });
  report(result, say);
  if (result.result === 'failed') say(`FAILED ${result.failed.file} (${result.failed.position}/${result.pending.length})\n${result.failed.error}`);
  if (result.result === 'applied') say(`chain complete; schema ${result.fingerprint.digest.slice(0, 16)}`);
  const fingerprint = result.fingerprint && { digest: result.fingerprint.digest, counts: result.fingerprint.counts };
  if (result.result !== 'applied') {
    if (json) out(JSON.stringify({ ref, ...result, fingerprint }));
    return 1;
  }
  // The role checks Control needs differ from a company's: chosen by ref, as check-roles.mjs does, unless the caller
  // passes its own. A check that throws is a failed check too: the release is applied either way.
  let roles;
  try {
    const check = rolesCheck ?? (ref === readControlBinding().ref ? checkControlRoles : checkRoles);
    roles = await check(readOnly(run));
  } catch (cause) {
    roles = { passed: 0, failed: [`the role checks could not run: ${cause.message}`], notes: ['not run'] };
  }
  say(`${roles.passed} role checks passed, ${roles.failed.length} failed (${roles.notes.join('; ')})`);
  if (json) out(JSON.stringify({ ref, ...result, fingerprint, roles }));
  if (!roles.failed.length) return 0;
  for (const failure of roles.failed) error(`ROLE CHECK FAILED: ${failure}`);
  error('The release is applied, but the role checks failed: look before anything else ships.');
  return 4;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main();
  } catch (cause) {
    console.error(cause.message);
    process.exitCode = 1;
  }
}
