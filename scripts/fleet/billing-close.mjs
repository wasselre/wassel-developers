#!/usr/bin/env node
/**
 * Closes one wallet month in each selected company, in registry order.
 * Dry run by default; --apply calls the service-role month-close rule.
 *
 *   node scripts/fleet/billing-close.mjs --month YYYY-MM [--slug s] [--apply]
 *
 * Prints opening, money in, money out and closing. Any database or identity failure exits 1.
 */
import { runSql } from './lib/supabase.mjs';
import { readOnly } from './lib/apply.mjs';
import { companiesFrom, errorText, monthBounds, optionValue, runBillingClose, printHelpIf } from './lib/billing.mjs';

const args = process.argv.slice(2);
if (printHelpIf(args, import.meta.url)) process.exit(0);
try {
  const month = optionValue(args, 'month');
  monthBounds(month);
  const apply = args.includes('--apply');
  const runSqlFor = (company, sql) => apply ? runSql(company.ref, sql) : readOnly((query) => runSql(company.ref, query))(sql);
  const exitCode = await runBillingClose({ companies: companiesFrom(args), month, apply, runSqlFor });
  process.exit(exitCode);
} catch (error) {
  console.error(errorText(error));
  process.exit(2);
}
