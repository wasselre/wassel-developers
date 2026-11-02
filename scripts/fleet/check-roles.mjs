#!/usr/bin/env node
/**
 * The read-only role checks (lib/roles.mjs) on one company, the same ones the rollout runs after
 * migrating each company.
 *
 *   node scripts/fleet/check-roles.mjs --ref <project ref>
 *
 * Needs SUPABASE_ACCESS_TOKEN. Reads only, in read-only transactions.
 */
import { readOnly } from './lib/apply.mjs';
import { checkRoles } from './lib/roles.mjs';
import { runSql } from './lib/supabase.mjs';

const args = process.argv.slice(2);
const ref = args[args.indexOf('--ref') + 1];
if (!args.includes('--ref') || !ref) { console.error('Pass --ref <project ref>.'); process.exit(2); }

const result = await checkRoles(readOnly((sql) => runSql(ref, sql)));
console.log(`${result.passed} role checks passed, ${result.failed.length} failed (${result.notes.join('; ')})`);
for (const failure of result.failed) console.log(`FAIL ${failure}`);
process.exit(result.failed.length ? 1 : 0);
