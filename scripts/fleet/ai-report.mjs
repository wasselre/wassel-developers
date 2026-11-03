#!/usr/bin/env node
/**
 * Every company's AI position this month, for Wassel's operator (docs/ai-billing.md): use against
 * the allowance and the ceiling, paused features, calls whose price is unknown, rows the ledger
 * could not classify, holds still open, months not closed and invoices not paid.
 *
 *   node scripts/fleet/ai-report.mjs [--slug <slug> | --ref <ref>] [--json]
 *
 * Needs SUPABASE_ACCESS_TOKEN. Reads only, in read-only transactions.
 */
import { readOnly } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';
import { companiesFrom } from './lib/aiBilling.mjs';

const args = process.argv.slice(2);
const rows = [];
let trouble = 0;
for (const company of companiesFrom(args)) {
  try {
    const read = readOnly((sql) => runSql(company.ref, sql));
    // A company the release has not reached yet has no such function, and naming it would fail.
    const [installed] = await read("SELECT to_regprocedure('public.app_ai_fleet_position()') IS NOT NULL AS ok");
    const position = installed.ok ? (await read('SELECT public.app_ai_fleet_position() AS p'))[0].p : null;
    rows.push({ slug: company.slug, position });
  } catch (error) {
    rows.push({ slug: company.slug, error: error.message });
  }
}

if (args.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  for (const { slug, position: p, error } of rows) {
    if (error) { trouble += 1; console.log(`${slug}: could not read: ${error}`); continue; }
    if (!p) { console.log(`${slug}: AI billing is not installed yet`); continue; }
    const share = p.ceiling_sar > 0 ? Math.round((p.used_sar / p.ceiling_sar) * 100) : 0;
    console.log(`${slug} ${p.month.slice(0, 7)}: SAR ${p.used_sar} of ${p.ceiling_sar} (${share}%), allowance ${p.allowance_sar}, cost $${p.cost_usd}, `
      + `${p.calls.billable} charged / ${p.calls.failed} failed / ${p.calls.unknown} unknown / ${p.calls.free} Wassel / ${p.calls.refused} refused`);
    const problems = [];
    if (p.reached_at) problems.push(`ceiling reached ${p.reached_at}`);
    for (const f of p.paused) problems.push(`${f.feature} paused (${f.reason}${f.detail ? `: ${String(f.detail).slice(0, 80)}` : ''})`);
    for (const u of p.unknown_prices) problems.push(`no price for ${u.provider}/${u.model} (${u.calls} calls)`);
    if (p.unclassified) problems.push(`${p.unclassified} ledger rows not classified (run app_ai_month_recount)`);
    if (p.open_months.length) problems.push(`months to close: ${p.open_months.join(', ')}`);
    for (const i of p.open_invoices) problems.push(`invoice ${i.number} SAR ${i.total_sar} due ${i.due_on} (${i.connector_status})`);
    if (p.repair_until) problems.push(`repair window open until ${p.repair_until}`);
    for (const line of problems) console.log(`  - ${line}`);
    trouble += p.paused.length + p.unknown_prices.length + (p.unclassified ? 1 : 0);
  }
}
process.exit(trouble ? 1 : 0);
