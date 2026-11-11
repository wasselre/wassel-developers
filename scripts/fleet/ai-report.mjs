#!/usr/bin/env node
/**
 * Every company's AI position this month, for Wassel's operator (docs/ai-billing.md), plus one
 * fleet Anthropic month-spend check against the organization cap (default Build tier: $1,000).
 *
 *   node scripts/fleet/ai-report.mjs [--slug <slug> | --ref <ref>] [--json] [--org-cap-usd 1000]
 *
 * FLEET_ANTHROPIC_ORG_CAP_USD sets the same cap. Warn at 80%; exit 1 at 95%. Company reads are
 * read-only. Needs SUPABASE_ACCESS_TOKEN. Usage errors exit 2.
 */
import { readOnly } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';
import { anthropicCostFromSummary, companiesFrom, optionValue, runAiReport } from './lib/aiBilling.mjs';

const args = process.argv.slice(2);
try {
  const capOption = optionValue(args, 'org-cap-usd') ?? process.env.FLEET_ANTHROPIC_ORG_CAP_USD ?? '1000';
  const orgCapUsd = Number(capOption);
  if (!Number.isFinite(orgCapUsd) || orgCapUsd <= 0) throw new Error('--org-cap-usd / FLEET_ANTHROPIC_ORG_CAP_USD must be a positive dollar amount.');
  const exitCode = await runAiReport({
    args,
    companies: companiesFrom(args),
    orgCapUsd,
    readPosition: async (company) => {
      const read = readOnly((sql) => runSql(company.ref, sql));
      const [installed] = await read("SELECT to_regprocedure('public.app_ai_fleet_position()') IS NOT NULL AS ok");
      if (!installed.ok) return null;
      const position = (await read('SELECT public.app_ai_fleet_position() AS p'))[0].p;
      const month = String(position.month).replaceAll("'", "''");
      const [{ s }] = await read(`SELECT public.app_ai_month_summary('${month}'::date) AS s`);
      return { ...position, anthropic_cost_usd: anthropicCostFromSummary(s) };
    },
  });
  process.exit(exitCode);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
