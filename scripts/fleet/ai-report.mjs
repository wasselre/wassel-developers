#!/usr/bin/env node
/**
 * Every company's AI position this month, for Wassel's operator (docs/ai-billing.md), plus one
 * fleet Anthropic month-spend check against the organization cap (default Build tier: $1,000).
 *
 *   node scripts/fleet/ai-report.mjs [--slug <slug> | --ref <ref>] [--json] [--org-cap-usd 1000]
 *   node scripts/fleet/ai-report.mjs --alert [--send]
 *
 * FLEET_ANTHROPIC_ORG_CAP_USD sets the same cap. Warn at 80%; exit 1 at 95%. Company reads are
 * read-only. Needs SUPABASE_ACCESS_TOKEN. --alert dry-runs one email on exit 1 unless --send is
 * present. FLEET_ONCALL_EMAIL and RESEND_API_KEY configure delivery. Usage errors exit 2.
 */
import { pathToFileURL } from 'node:url';
import { readOnly } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';
import { sendAlertEmail } from './lib/alertEmail.mjs';
import { anthropicCostFromSummary, companiesFrom, optionValue, runAiReport } from './lib/aiBilling.mjs';

const ALERT_SUBJECT = 'Wassel AI fleet report needs attention';

async function readCompanyPosition(company) {
  const read = readOnly((sql) => runSql(company.ref, sql));
  const [installed] = await read("SELECT to_regprocedure('public.app_ai_fleet_position()') IS NOT NULL AS ok");
  if (!installed.ok) return null;
  const position = (await read('SELECT public.app_ai_fleet_position() AS p'))[0].p;
  const month = String(position.month).replaceAll("'", "''");
  const [{ s }] = await read(`SELECT public.app_ai_month_summary('${month}'::date) AS s`);
  return { ...position, anthropic_cost_usd: anthropicCostFromSummary(s) };
}

export async function runAiReportCli(args, {
  env = process.env,
  companies,
  readPosition = readCompanyPosition,
  runReport = runAiReport,
  sendAlert = sendAlertEmail,
  fetchImpl = fetch,
  log = console.log,
  error = console.error,
} = {}) {
  try {
    const capOption = optionValue(args, 'org-cap-usd') ?? env.FLEET_ANTHROPIC_ORG_CAP_USD ?? '1000';
    const orgCapUsd = Number(capOption);
    if (!Number.isFinite(orgCapUsd) || orgCapUsd <= 0) throw new Error('--org-cap-usd / FLEET_ANTHROPIC_ORG_CAP_USD must be a positive dollar amount.');
    if (args.includes('--send') && !args.includes('--alert')) throw new Error('--send needs --alert.');
    const reportLines = [];
    const exitCode = await runReport({
      args,
      companies: companies ?? companiesFrom(args),
      orgCapUsd,
      readPosition,
      log: (line = '') => {
        const text = String(line);
        reportLines.push(text);
        log(text);
      },
    });
    if (exitCode === 1 && args.includes('--alert')) {
      try {
        await sendAlert({
          subject: ALERT_SUBJECT,
          text: `The Wassel fleet AI report exited 1.\n\n${reportLines.join('\n')}`,
          dryRun: !args.includes('--send'),
          env,
          fetchImpl,
          log: args.includes('--json') ? error : log,
        });
      } catch (caught) {
        error(`The fleet report needs attention, but its email alert failed: ${caught instanceof Error ? caught.message : String(caught)}`);
      }
    }
    return exitCode;
  } catch (caught) {
    error(caught instanceof Error ? caught.message : String(caught));
    return 2;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await runAiReportCli(process.argv.slice(2));
}
