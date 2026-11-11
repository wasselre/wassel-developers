#!/usr/bin/env node
/**
 * Monthly AI statements and the fleet-wide Anthropic bill check (docs/ai-billing.md).
 *
 *   node scripts/fleet/ai-statements.mjs --month 2026-11 [--slug <slug>] [--close] [--force] [--connector file]
 *        [--accept-unchecked] [--accept-unknown]
 *
 * Anthropic's wassel-fleet workspace cost report is compared with the SUM of every company's
 * Anthropic ledger, within 2% or half a dollar. --slug limits statements/closing, never that sum.
 * Moonshot, DeepSeek and fal have no per-company bill, so the ledger is their only split.
 *
 * --close closes only a company whose month is in order; the others are listed with why and the
 * exit code is 1. Never closed: ledger rows not classified, a bill that differs from the ledger,
 * an invoice due without Wassel's and the buyer's details. Closed only when asked: a bill not
 * checked (--accept-unchecked), calls whose cost is still unknown (--accept-unknown; such calls
 * are never billed either way). --force is the database's: close within two days of the month's
 * end or with calls still running.
 *
 * --connector file writes each new invoice, in the neutral shape any ZATCA invoicing tool can
 * take (app_ai_invoice_export), to .fleet/invoices/ and records it as exported, waiting for the tax
 * invoice. With no connector the invoice stays "not connected" until a tool is chosen.
 *
 * Needs SUPABASE_ACCESS_TOKEN and, for the bill check, ANTHROPIC_ADMIN_KEY. Without --close it
 * only reads company databases. Usage errors exit 2.
 */
import { readOnly } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';
import {
  anthropicCostByWorkspace,
  companiesFrom,
  compareFleetBill,
  exportInvoiceFile,
  findOrCreateWorkspace,
  monthBounds,
} from './lib/aiBilling.mjs';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
try {
  const { month, start, end } = monthBounds(option('month'));
  const close = args.includes('--close');
  const connector = option('connector') ?? 'none';
  if (!['none', 'file'].includes(connector)) throw new Error('--connector is none or file.');
  const quote = (v) => `'${String(v).replaceAll("'", "''")}'`;
  const selected = companiesFrom(args);
  const selectedSlugs = new Set(selected.map((company) => company.slug));
  const companies = companiesFrom([]);

  const adminKey = process.env.ANTHROPIC_ADMIN_KEY?.trim();
  let providerUsd = null;
  let billReadProblem = adminKey ? '' : 'no ANTHROPIC_ADMIN_KEY';
  if (adminKey) {
    try {
      const { workspace } = await findOrCreateWorkspace(adminKey, 'wassel-fleet', fetch, { create: false });
      if (!workspace) billReadProblem = 'wassel-fleet workspace not found; run provider-keys.mjs --setup --create';
      else {
        const costs = await anthropicCostByWorkspace(adminKey, start, end);
        providerUsd = costs.get(workspace.id) ?? 0;
      }
    } catch (error) { billReadProblem = error instanceof Error ? error.message : String(error); }
  }

  const rows = [];
  for (const company of companies) {
    const read = readOnly((sql) => runSql(company.ref, sql));
    const isSelected = selectedSlugs.has(company.slug);
    try {
      const [installed] = await read("SELECT to_regprocedure('public.app_ai_month_summary(date)') IS NOT NULL AS ok");
      if (!installed.ok) {
        rows.push({ company, isSelected, notInstalled: true });
        continue;
      }
      const [{ s }] = await read(`SELECT public.app_ai_month_summary(${quote(month)}::date) AS s`);
      const position = isSelected ? (await read('SELECT public.app_ai_fleet_position() AS p'))[0].p : null;
      rows.push({ company, isSelected, s, position });
    } catch (error) {
      rows.push({ company, isSelected, error: error instanceof Error ? error.message : String(error) });
    }
  }

  const ledgerComplete = rows.every((row) => row.s || row.notInstalled);
  const verdict = providerUsd !== null && ledgerComplete
    ? compareFleetBill(rows.filter((row) => row.s).map((row) => row.s), providerUsd)
    : { checked: false };
  if (providerUsd === null) console.log(`Fleet bill check: not checked (${billReadProblem})`);
  else if (!ledgerComplete) console.log('Fleet bill check: not checked (at least one company ledger could not be read)');
  else {
    console.log(`Fleet bill check, Anthropic wassel-fleet: ledger $${verdict.ledgerUsd.toFixed(2)}, bill $${providerUsd.toFixed(2)}: `
      + (verdict.matches ? 'matches' : `DIFFERS by $${verdict.diffUsd} (tolerance $${verdict.tolerance})`));
  }

  let notClosed = 0;
  let unsent = 0;
  let unreadable = 0;
  for (const row of rows) {
    const { company, isSelected, s, position, error, notInstalled } = row;
    if (error) {
      unreadable += 1;
      console.log(`\n${company.slug}: could not read${isSelected && close ? ', NOT CLOSED' : ''}: ${String(error).slice(0, 300)}`);
      continue;
    }
    if (!isSelected) continue;
    if (notInstalled) {
      console.log(`\n${company.slug}: AI billing is not installed yet`);
      continue;
    }
    console.log(`\n${company.slug} ${month.slice(0, 7)}${s.closed_at ? ` (closed ${s.closed_at})` : ''}`);
    console.log(`  used SAR ${s.used_sar} of allowance ${s.allowance_sar}; beyond it ${s.over_sar}: ${s.prepaid_sar} from credit, ${s.extra_sar} to invoice + VAT ${s.vat_sar} = ${s.total_sar}`
      + (Number(s.absorbed_sar) > 0 ? `; ${s.absorbed_sar} above the approved ceiling of ${s.approved_ceiling_sar}, Wassel's` : ''));
    console.log(`  cost at the provider $${s.cost_usd} (charged calls) + $${s.wassel_cost_usd} Wassel's own`
      + (Number(s.priced_late_cost_usd) > 0 ? ` + $${s.priced_late_cost_usd} priced late` : '') + `; calls ${JSON.stringify(s.calls)}`);
    for (const f of s.by_feature ?? []) console.log(`    ${f.label_en ?? f.feature}: ${f.calls} calls, SAR ${f.sar}, $${f.cost_usd}`);
    if (s.calls?.unknown) console.log(`  ! ${s.calls.unknown} calls of unknown cost: add their price (ai_price_book), then ai-billing.mjs reprice records their cost (they stay unbilled)`);
    if (s.unclassified) console.log(`  ! ${s.unclassified} ledger rows not classified: run ai-billing.mjs recount before closing`);

    if (!close || s.closed_at) continue;
    const details = position?.invoice_details;
    const blockers = [];
    if (s.unclassified) blockers.push(`${s.unclassified} ledger rows not classified (ai-billing.mjs recount)`);
    if (verdict.checked && !verdict.matches) blockers.push('the fleet Anthropic bill differs from the sum of company ledgers');
    if (!verdict.checked && !args.includes('--accept-unchecked')) blockers.push('the fleet bill was not checked (--accept-unchecked closes anyway)');
    if (s.calls?.unknown && !args.includes('--accept-unknown')) blockers.push(`${s.calls.unknown} calls of unknown cost (price them, or --accept-unknown)`);
    if (Number(s.extra_sar) > 0 && details && (!details.issuer || !details.buyer)) {
      blockers.push(`an invoice is due but ${!details.issuer ? "Wassel's" : "the buyer's"} details are not set (ai-billing.mjs configure)`);
    }
    if (blockers.length) { notClosed += 1; console.log(`  NOT CLOSED: ${blockers.join('; ')}`); continue; }
    let c;
    try {
      const [closed] = await runSql(company.ref, `SELECT public.app_ai_month_close(${quote(month)}::date, ${args.includes('--force') ? 'true' : 'false'}) AS c`);
      c = closed.c;
    } catch (caught) {
      notClosed += 1;
      console.log(`  NOT CLOSED: the database refused: ${String(caught.message).slice(0, 300)}`);
      continue;
    }
    console.log(`  closed: ${c.invoice_number ? `invoice ${c.invoice_number}, SAR ${c.total_sar} with VAT` : 'within the allowance, no invoice'}`);
    if (c.invoice_id && connector === 'file') {
      try {
        const { path } = await exportInvoiceFile({
          slug: company.slug, invoiceId: c.invoice_id, invoiceNumber: c.invoice_number,
          runSql: (sql) => runSql(company.ref, sql),
        });
        console.log(`  invoice written to ${path} for the invoicing tool`);
      } catch (caught) {
        unsent += 1;
        console.log(`  ! invoice ${c.invoice_number} was issued but not written for the invoicing tool: ${String(caught.message).slice(0, 300)}`);
      }
    }
  }
  const mismatches = verdict.checked && !verdict.matches ? 1 : 0;
  if (notClosed) console.log(`\n${notClosed} ${notClosed === 1 ? 'company was' : 'companies were'} not closed: see NOT CLOSED above.`);
  if (unreadable) console.log(`${unreadable} ${unreadable === 1 ? 'company' : 'companies'} could not be read: see above.`);
  if (unsent) console.log(`${unsent} issued ${unsent === 1 ? 'invoice was' : 'invoices were'} not written for the invoicing tool: see ! above.`);
  process.exit(mismatches || notClosed || unsent || unreadable ? 1 : 0);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
