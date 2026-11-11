#!/usr/bin/env node
/**
 * Wassel's wallet operations. Mutations are dry runs unless --apply is explicit.
 *
 *   node scripts/fleet/billing.mjs mode --slug s --wallet|--postpaid --reason "…" [--force] [--apply]
 *   Wallet mode switches are for Riyadh days 1–3; --force with --reason records an exception.
 *   node scripts/fleet/billing.mjs subscriptions --slug s --on|--off --reason "…" [--apply]
 *   Turns add-on billing on in the database (app_wallet_subscriptions_set); shadow add-ons become paid, prorated.
 *   node scripts/fleet/billing.mjs price set --service k --cost N --basis usd|sar|fixed [--margin 30] [--factor 1]
 *        [--fixed N|--unset] --from YYYY-MM-01 (--slug s|--all) [--now --reason "…"] [--apply]
 *   node scripts/fleet/billing.mjs price list --slug s
 *   node scripts/fleet/billing.mjs topup --slug s --amount N --ref <bank ref> [--note …] [--apply]
 *   node scripts/fleet/billing.mjs adjust --slug s --amount ±N --ref <idempotency ref> --reason "…" [--apply]
 *   node scripts/fleet/billing.mjs refund --slug s --amount N --to card|transfer --credit-note <ref> [--reason "…"] [--apply]
 *   node scripts/fleet/billing.mjs discount --slug s --pct N --reason "…" [--apply]
 *   node scripts/fleet/billing.mjs floor --slug s --sar N --reason "…" [--apply]
 *   node scripts/fleet/billing.mjs credit-limit --slug s --sar N --reason "…" [--apply]
 *   node scripts/fleet/billing.mjs storage-gb --slug s --gb N --reason "…" [--apply]
 *
 * Needs SUPABASE_ACCESS_TOKEN for database access. No key is printed.
 */
import { runSql } from './lib/supabase.mjs';
import { readOnly } from './lib/apply.mjs';
import { companiesFrom, errorText, runBillingCommand, printHelpIf } from './lib/billing.mjs';

const args = process.argv.slice(2);
if (printHelpIf(args, import.meta.url)) process.exit(0);
try {
  const apply = args.includes('--apply');
  const companies = companiesFrom(args, undefined, { projectRef: !['topup', 'adjust', 'refund'].includes(args[0]) });
  const runSqlFor = (company, sql) => apply ? runSql(company.ref, sql) : readOnly((query) => runSql(company.ref, query))(sql);
  const exitCode = await runBillingCommand({ args, companies, apply, runSqlFor });
  process.exit(exitCode);
} catch (error) {
  console.error(errorText(error));
  process.exit(2);
}
