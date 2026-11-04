#!/usr/bin/env node
/**
 * Every company's AI position this month, for Wassel's operator (docs/ai-billing.md): use against
 * the allowance and the ceiling, paused features, calls whose price is unknown, rows the ledger
 * could not classify, holds still open, months not closed, invoices not paid, invoice details not
 * set, and an Anthropic spend limit below what the ceiling needs (as recorded by ai-keys.mjs).
 *
 *   node scripts/fleet/ai-report.mjs [--slug <slug> | --ref <ref>] [--json]
 *
 * Needs SUPABASE_ACCESS_TOKEN. Reads only, in read-only transactions. Exit code 1 when anything
 * needs Wassel, so a scheduled run can alert. Usage errors exit 2.
 */
import { readOnly } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';
import { readCompanySecrets } from './lib/project.mjs';
import { companiesFrom, runAiReport } from './lib/aiBilling.mjs';

const args = process.argv.slice(2);
try {
  const exitCode = await runAiReport({
    args,
    companies: companiesFrom(args),
    readPosition: async (company) => {
      const read = readOnly((sql) => runSql(company.ref, sql));
      // A company the release has not reached yet has no such function, and naming it would fail.
      const [installed] = await read("SELECT to_regprocedure('public.app_ai_fleet_position()') IS NOT NULL AS ok");
      return installed.ok ? (await read('SELECT public.app_ai_fleet_position() AS p'))[0].p : null;
    },
    secretsFor: readCompanySecrets,
  });
  process.exit(exitCode);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
