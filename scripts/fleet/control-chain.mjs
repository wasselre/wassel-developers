#!/usr/bin/env node
/**
 * Control's database changes (control/supabase/migrations) through apply-chain's main(), with Control's own chain
 * and a registry that names only Control.
 *
 *   node scripts/fleet/control-chain.mjs --check                 read-only: Control's record against the code
 *   node scripts/fleet/control-chain.mjs --release <id>          check, then apply what is pending
 *   (--json and the --emit-* modes pass through to apply-chain.mjs)
 *
 * Control's project is the one in scripts/jobs/control-binding.json. It is reached through runSql: over its own
 * stack's direct connection when FLEET_DB_TARGETS lists it (docs/cloud-run.md), else through the Management API.
 * While Control has moved, the direct connection is required, so a check or a release can never land on the old
 * hosted copy.
 *
 * Three control files were applied by hand on 28–29 Nov 2026 and are not in fleet.applied. They are left out of the
 * chain by name (HAND_APPLIED), so a check reports neither them as pending nor runs them again; each run lists them.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as applyChainMain } from './apply-chain.mjs';
import { readChain } from './lib/chain.mjs';
import { controlMoved, readControlBinding } from './lib/controlBinding.mjs';

export const CONTROL_MIGRATIONS = 'control/supabase/migrations';

/** Applied by hand, before the ledger recorded every control file; accepted by name, never re-run. */
export const HAND_APPLIED = Object.freeze([
  '20261128120000_cloud_signup_company_key.sql',
  '20261129120000_line_service_timers.sql',
  '20261129130000_control_cron_history_trim.sql',
]);

/** Control's chain: every control file in order, without the ones applied by hand. */
export function controlChain(files) {
  return files.filter((entry) => !HAND_APPLIED.includes(entry.file));
}

/** The direct-connection targets this shell names (FLEET_DB_TARGETS, a JSON object of ref → target). */
function directTargets(env) {
  try { return JSON.parse(env.FLEET_DB_TARGETS || '{}') ?? {}; } catch { return {}; }
}

export async function main(args = process.argv.slice(2), {
  env = process.env, control = readControlBinding(), files, run = applyChainMain, out = console.log, error = console.error,
} = {}) {
  const ref = control.ref;
  if (args.includes('--ref') && args[args.indexOf('--ref') + 1] !== ref) { error(`This runs only for Control (${ref}).`); return 2; }
  if (controlMoved(ref, control, env) && !directTargets(env)[ref]) {
    error(`Control has moved to its own stack: set FLEET_DB_TARGETS with its target (docs/cloud-run.md), and FLEET_DB_MOVED=${ref}.`);
    return 2;
  }
  const all = files ?? readChain(CONTROL_MIGRATIONS);
  const present = HAND_APPLIED.filter((file) => all.some((entry) => entry.file === file));
  if (present.length !== HAND_APPLIED.length) {
    error(`A hand-applied file is missing from ${CONTROL_MIGRATIONS}: ${HAND_APPLIED.filter((file) => !present.includes(file)).join(', ')}`);
    return 2;
  }
  if (!args.includes('--json')) out(`applied by hand, not in the ledger, accepted by name: ${HAND_APPLIED.join(', ')}`);
  const registry = { companies: { 'wd-control': { slug: 'wd-control', ref, ring: 'test' } } };
  const rest = args.filter((value, i) => value !== '--ref' && args[i - 1] !== '--ref');
  return run(['--ref', ref, ...rest], { chain: controlChain(all), accepted: [], registry, out, error });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main();
  } catch (cause) {
    console.error(cause.message);
    process.exitCode = 1;
  }
}
