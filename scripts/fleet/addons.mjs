#!/usr/bin/env node
/**
 * Applies requested PITR add-ons through Supabase's documented Management API.
 * Dry run by default: prints the work and changes neither the database nor Supabase.
 *
 *   node scripts/fleet/addons.mjs [--slug s] [--apply]
 *
 * --apply needs SUPABASE_ACCESS_TOKEN. Provider calls are sequential and at most one per second.
 */
import { runSql } from './lib/supabase.mjs';
import { readOnly } from './lib/apply.mjs';
import { companiesFrom, errorText, riyadhDate, runAddons } from './lib/billing.mjs';

const args = process.argv.slice(2);
try {
  const apply = args.includes('--apply');
  const exitCode = await runAddons({
    companies: companiesFrom(args),
    apply,
    runSqlFor: (company, sql) => apply ? runSql(company.ref, sql) : readOnly((query) => runSql(company.ref, query))(sql),
    token: process.env.SUPABASE_ACCESS_TOKEN,
    today: riyadhDate(),
  });
  process.exit(exitCode);
} catch (error) {
  console.error(errorText(error));
  process.exit(2);
}
