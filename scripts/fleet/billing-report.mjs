#!/usr/bin/env node
/**
 * Read-only fleet wallet position, service margin and provider-bill reconciliation.
 *
 *   node scripts/fleet/billing-report.mjs [--month YYYY-MM] [--slug s] [--bills <json>]
 *
 * The bills JSON is { "company-slug": { "service_key": provider_total_sar } }.
 * The report lists the month's over-hold amount absorbed by Wassel.
 * Differences above 2%, expired holds, due unclosed months and pending tax exports exit 1.
 */
import { readFileSync } from 'node:fs';
import { runSql } from './lib/supabase.mjs';
import { readOnly } from './lib/apply.mjs';
import {
  companiesFrom, errorText, monthBounds, optionValue, parseProviderBills,
  readWalletPosition, riyadhDate, runBillingReport,
  printHelpIf,
} from './lib/billing.mjs';

const args = process.argv.slice(2);
if (printHelpIf(args, import.meta.url)) process.exit(0);
try {
  const { month } = monthBounds(optionValue(args, 'month') ?? riyadhDate().slice(0, 7));
  const billsPath = optionValue(args, 'bills');
  const bills = billsPath === undefined ? null : parseProviderBills(readFileSync(billsPath, 'utf8'));
  const exitCode = await runBillingReport({
    companies: companiesFrom(args),
    bills,
    readPosition: async (company) => {
      const read = readOnly((sql) => runSql(company.ref, sql));
      return readWalletPosition(company, month, (_company, sql) => read(sql));
    },
  });
  process.exit(exitCode);
} catch (error) {
  console.error(errorText(error));
  process.exit(2);
}
