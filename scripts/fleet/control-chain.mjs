#!/usr/bin/env node
/**
 * Control's database changes (control/supabase/migrations) through apply-chain's main(), with Control's own chain
 * and a registry that names only Control.
 *
 *   node scripts/fleet/control-chain.mjs --check                          read-only: Control's record against the code
 *   node scripts/fleet/control-chain.mjs --check --expect-none-pending    the same, and any pending file or stop fails
 *   node scripts/fleet/control-chain.mjs --release <id>                   check, then apply what is pending
 *   (--json passes through to apply-chain.mjs)
 *
 * Control's project is the one in scripts/jobs/control-binding.json. It is reached through runSql: over its own
 * stack's direct connection when FLEET_DB_TARGETS (or FLEET_DB_TARGET with FLEET_DB_REF) names it (docs/cloud-run.md),
 * else through the Management API. While Control has moved, the direct connection is required and the connector's
 * --emit-* modes are refused, so a check or a release can never land on the old hosted copy.
 *
 * Three control files were applied by hand on 28–29 Nov 2026 and are not in fleet.applied. They are left out of the
 * chain by name (HAND_APPLIED), so a check reports neither them as pending nor runs them again; each run lists them on
 * stderr, so --json output stays one JSON line.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as applyChainMain } from './apply-chain.mjs';
import { readChain } from './lib/chain.mjs';
import { controlMoved, readControlBinding } from './lib/controlBinding.mjs';
import { checkControlRoles } from './lib/roles.mjs';
import { directTargets } from './lib/supabase.mjs';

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

export async function main(args = process.argv.slice(2), {
  env = process.env, control = readControlBinding(), files, run = applyChainMain, out = console.log, error = console.error,
} = {}) {
  const ref = control.ref;
  if (args.includes('--ref') && args[args.indexOf('--ref') + 1] !== ref) { error(`This runs only for Control (${ref}).`); return 2; }
  const moved = controlMoved(ref, control, env);
  if (moved && args.some((value) => value.startsWith('--emit-'))) {
    error('Control has moved to its own stack: the connector --emit-* modes reach only the old hosted copy. Use --check or --release over the direct connection.');
    return 2;
  }
  if (moved && !directTargets(env)[ref]) {
    error(`Control has moved to its own stack: set FLEET_DB_TARGETS (or FLEET_DB_TARGET with FLEET_DB_REF) with its target (docs/cloud-run.md), and FLEET_DB_MOVED=${ref}.`);
    return 2;
  }
  const all = files ?? readChain(CONTROL_MIGRATIONS);
  const missing = HAND_APPLIED.filter((file) => !all.some((entry) => entry.file === file));
  if (missing.length) { error(`A hand-applied file is missing from ${CONTROL_MIGRATIONS}: ${missing.join(', ')}`); return 2; }
  error(`applied by hand, not in the ledger, accepted by name: ${HAND_APPLIED.join(', ')}`);

  const strict = args.includes('--expect-none-pending');
  const json = args.includes('--json');
  const rest = args.filter((value, i) => value !== '--ref' && args[i - 1] !== '--ref' && value !== '--expect-none-pending');
  if (strict && !json) rest.push('--json');
  const registry = { companies: { 'wd-control': { slug: 'wd-control', ref, ring: 'test' } } };
  let last = null;
  const capture = (line) => { last = line; if (!strict || json) out(line); };
  const code = await run(['--ref', ref, ...rest], { chain: controlChain(all), accepted: [], registry, out: capture, error, rolesCheck: checkControlRoles });
  if (!strict) return code;
  let result;
  try { result = JSON.parse(last); } catch { error('--expect-none-pending: no result to read'); return 1; }
  const pending = result.pending ?? [];
  const stops = result.stops ?? [];
  if (!json) out(`Control ${ref}: ${result.applied ?? '?'} recorded, ${pending.length} pending, ${stops.length} stops${pending.length ? `: ${pending.join(', ')}` : ''}${stops.length ? `\n${stops.join('\n')}` : ''}`);
  return code !== 0 || pending.length || stops.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main();
  } catch (cause) {
    console.error(cause.message);
    process.exitCode = 1;
  }
}
