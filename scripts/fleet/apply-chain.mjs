#!/usr/bin/env node
/**
 * Applies supabase/migrations to one company database, in order, and records each file.
 *
 *   node scripts/fleet/apply-chain.mjs --ref <project ref>          check, then apply what is pending
 *   node scripts/fleet/apply-chain.mjs --ref <project ref> --check  read-only: what is pending and why it would stop
 *   (--dry-run is the same as --check; --json prints the result as one JSON line; --release <id> names the run)
 *
 * Before anything is applied it compares the company's record with the code (lib/chain.mjs). A
 * recorded file whose hash differs from today's file, a recorded file the code does not have, a
 * database with tables but no record, or a new shared version stops it with nothing applied. A
 * difference reviewed for one company is listed, with its reason, in scripts/fleet/accepted-drift.json.
 *
 * Each file runs in one transaction with its own record, behind a lock and a guard that it is not
 * recorded yet, so an interrupted run (a dropped connection, a lost answer, a closed laptop) is
 * rerun with the same command and resumes at the next file without applying any file twice.
 */
import { execFileSync } from 'node:child_process';
import { readAcceptedDrift, readChain } from './lib/chain.mjs';
import { applyChain, checkCompany } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
const ref = flag('ref');
const checkOnly = args.includes('--check') || args.includes('--dry-run');
const json = args.includes('--json');
if (!ref) { console.error('Pass --ref <project ref>.'); process.exit(2); }

const head = () => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } };
const say = (line) => { if (!json) console.log(line); };

function report(result) {
  say(`${result.applied} recorded (${result.matching} match the code), ${result.pending.length} pending`);
  for (const item of result.drift) say(`${item.accepted ? 'accepted' : 'CHANGED '} ${item.file}${item.accepted ? `: ${item.accepted}` : ''}`);
  for (const warning of result.warnings.filter((w) => !w.includes('applied in an earlier form'))) say(`warning: ${warning}`);
  for (const stop of result.stops) say(`STOP: ${stop}`);
}

async function main() {
  const chain = readChain();
  const accepted = readAcceptedDrift();
  const run = (sql) => runSql(ref, sql);
  if (checkOnly) {
    const result = await checkCompany({ run, chain, accepted, ref });
    report(result);
    result.pending.forEach((file) => say(`would apply ${file}`));
    if (json) console.log(JSON.stringify({ ref, ...result }));
    process.exit(result.stops.length ? 1 : 0);
  }
  const release = flag('release') ?? `manual-${new Date().toISOString()}`;
  const result = await applyChain({ run, chain, accepted, ref, release, sha: head(), log: say });
  report(result);
  if (result.result === 'failed') say(`FAILED ${result.failed.file} (${result.failed.position}/${result.pending.length})\n${result.failed.error}`);
  if (result.result === 'applied') say(`chain complete; schema ${result.fingerprint.digest.slice(0, 16)}`);
  if (json) console.log(JSON.stringify({ ref, ...result, fingerprint: result.fingerprint && { digest: result.fingerprint.digest, counts: result.fingerprint.counts } }));
  process.exit(result.result === 'applied' ? 0 : 1);
}

main().catch((error) => { console.error(error.message); process.exit(1); });
