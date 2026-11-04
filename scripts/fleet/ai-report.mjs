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
import { companiesFrom, spendLimitUsd } from './lib/aiBilling.mjs';

const args = process.argv.slice(2);
try {
const rows = [];
/** The first day of the month before `month` (YYYY-MM-DD). */
const previousMonth = (month) => {
  const d = new Date(`${String(month).slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 10);
};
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
      + `${p.calls.billable} charged / ${p.calls.failed} failed / ${p.calls.unknown} unknown / ${p.calls.priced_late ?? 0} priced late / ${p.calls.free} Wassel / ${p.calls.refused} refused`);
    const problems = [];
    let needsWassel = 0; // what makes the exit code 1: things Wassel must act on
    if (p.reached_at) problems.push(`ceiling reached ${p.reached_at}`);
    // A pause an admin chose is theirs; a key, an account or failing calls are Wassel's to fix.
    const wasselPauses = p.paused.filter((f) => f.reason !== 'manual');
    for (const f of p.paused) {
      problems.push(`${f.feature} paused (${f.reason === 'manual' ? "the company's admin chose it" : f.reason}${f.detail ? `: ${String(f.detail).slice(0, 80)}` : ''})`);
    }
    for (const u of p.unknown_prices) problems.push(`no price for ${u.provider}/${u.model} (${u.calls} calls)`);
    if (p.unclassified) problems.push(`${p.unclassified} ledger rows not classified (run ai-billing.mjs recount)`);
    // The database closes a month two days after it ends (late calls count); before that it is not due.
    const riyadhDay = Number(new Date(Date.now() + 3 * 3600_000).toISOString().slice(8, 10));
    const closable = p.open_months.filter((m) => String(m) < p.month.slice(0, 7) + '-01' && (riyadhDay >= 3 || String(m) < previousMonth(p.month)));
    if (p.open_months.length) problems.push(`months to close: ${p.open_months.join(', ')}${closable.length ? '' : ' (not yet: two days after the month)'} (ai-statements.mjs --close)`);
    for (const m of p.uninvoiced_months ?? []) problems.push(`${String(m.month).slice(0, 7)}: SAR ${m.extra_sar} to invoice and no live invoice (ai-billing.mjs reissue --slug ${slug} --month ${String(m.month).slice(0, 7)})`);
    const today = new Date().toISOString().slice(0, 10);
    const overdue = p.open_invoices.filter((i) => String(i.due_on) < today);
    // Until a tax invoice is linked the reminder lasts after payment too. An older release lists
    // only unpaid invoices, so its open-invoice rule remains the fallback.
    const hasMissingTax = p.missing_tax_invoices !== undefined;
    const noTaxInvoice = hasMissingTax ? p.missing_tax_invoices : p.open_invoices.filter((i) => i.connector_status !== 'sent');
    for (const i of p.open_invoices) {
      problems.push(`invoice ${i.number} SAR ${i.total_sar} due ${i.due_on}${String(i.due_on) < today ? ' OVERDUE' : ''}`
        + (hasMissingTax || i.connector_status === 'sent' ? '' : ` (${i.connector_status}: issue the tax invoice, then ai-billing.mjs tax-invoice)`));
    }
    if (hasMissingTax) {
      for (const i of noTaxInvoice) {
        problems.push(`invoice ${i.number} SAR ${i.total_sar} (${i.status}, ${i.connector_status === 'pending'
          ? 'exported to a file, waiting for the tax invoice' : i.connector_status}): issue the tax invoice, then ai-billing.mjs tax-invoice`);
      }
    }
    if (p.repair_until) problems.push(`repair window open until ${p.repair_until}`);
    if (p.support_set === false) problems.push('Wassel\'s support contact is not set: the page says "contact Wassel" with no contact (ai-billing.mjs configure --support-email)');
    needsWassel += wasselPauses.length + (closable.length ? 1 : 0) + (p.uninvoiced_months ?? []).length + overdue.length + noTaxInvoice.length
      + (p.support_set === false ? 1 : 0);
    // Before the first invoice: a ceiling above the allowance can lead to one.
    const d = p.invoice_details;
    if (d && Number(p.admin_ceiling_sar) > Number(p.allowance_sar) && (!d.issuer || !d.buyer || !d.prefix)) {
      problems.push(`invoice details missing (${[!d.issuer && "Wassel's", !d.buyer && "the buyer's", !d.prefix && 'the number prefix'].filter(Boolean).join(', ')}): ai-billing.mjs configure`);
      needsWassel += 1;
    }
    // The provider refuses calls past the workspace's spend limit, before the ceiling would. The
    // company's database holds the workspace and limit; this computer's .fleet copy is the fallback.
    const secrets = readCompanySecrets(slug);
    if (!p.provider_workspace_id && !secrets.anthropicWorkspaceId) {
      problems.push(`no Anthropic workspace recorded: the spend limit and the bill check cannot be checked (ai-keys.mjs --slug ${slug})`);
      needsWassel += 1;
    } else {
      const needed = spendLimitUsd({ ceilingSar: Number(p.ceiling_sar), usdToSar: Number(p.usd_to_sar), marginPct: Number(p.margin_pct) });
      const recorded = Number(p.provider_limit_usd ?? secrets.anthropicSpendLimitUsd ?? 0);
      if (!recorded) { problems.push(`Anthropic spend limit not recorded (set it in the Console, then ai-keys.mjs --slug ${slug} --limit-set ${needed ?? '<usd>'})`); needsWassel += 1; }
      else if (needed !== null && recorded < needed) { problems.push(`Anthropic spend limit $${recorded} is below the $${needed} the ceiling needs: raise it in the Console, then ai-keys.mjs --limit-set ${needed}`); needsWassel += 1; }
    }
    for (const line of problems) console.log(`  - ${line}`);
    trouble += p.unknown_prices.length + (p.unclassified ? 1 : 0) + needsWassel;
  }
}
process.exit(trouble ? 1 : 0);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
