#!/usr/bin/env node
/**
 * The monthly AI statement for every company (docs/ai-billing.md): reads each company's month,
 * checks it against the provider's bill, and with --close closes the month, which freezes the
 * statement, applies prepaid credit and issues the invoice for use beyond the allowance.
 *
 *   node scripts/fleet/ai-statements.mjs --month 2026-11 [--slug <slug>] [--close] [--force] [--connector file]
 *        [--accept-unchecked] [--accept-unknown]
 *
 * The bill check reads Anthropic's cost report per workspace when ANTHROPIC_ADMIN_KEY is set and
 * the company's workspace is recorded (scripts/fleet/ai-keys.mjs); otherwise it says it did not
 * check. Moonshot, DeepSeek and fal have no per-company bill, so the ledger is their only split.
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
 * Needs SUPABASE_ACCESS_TOKEN. Without --close it only reads. Usage errors exit 2.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readOnly } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';
import { readCompanySecrets } from './lib/project.mjs';
import { anthropicCostByWorkspace, companiesFrom, compareBill, monthBounds } from './lib/aiBilling.mjs';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
try {
const { month, start, end } = monthBounds(option('month'));
const close = args.includes('--close');
const connector = option('connector') ?? 'none';
if (!['none', 'file'].includes(connector)) throw new Error('--connector is none or file.');
const quote = (v) => `'${String(v).replaceAll("'", "''")}'`;

const adminKey = process.env.ANTHROPIC_ADMIN_KEY?.trim();
let anthropicCosts = null;
if (adminKey) {
  try { anthropicCosts = await anthropicCostByWorkspace(adminKey, start, end); }
  catch (error) { console.log(`Anthropic cost report not read: ${error.message}`); }
}

let mismatches = 0;
let notClosed = 0;
let unsent = 0;
let unreadable = 0;
for (const company of companiesFrom(args)) {
  const read = readOnly((sql) => runSql(company.ref, sql));
  // A company that cannot be read is listed and the others go on.
  let s; let position;
  try {
    const [installed] = await read("SELECT to_regprocedure('public.app_ai_month_summary(date)') IS NOT NULL AS ok");
    if (!installed.ok) { console.log(`\n${company.slug}: AI billing is not installed yet`); continue; }
    [{ s }] = await read(`SELECT public.app_ai_month_summary(${quote(month)}::date) AS s`);
    [{ p: position }] = await read('SELECT public.app_ai_fleet_position() AS p');
  } catch (error) {
    unreadable += 1;
    console.log(`\n${company.slug}: could not read${close ? ', NOT CLOSED' : ''}: ${String(error.message).slice(0, 300)}`);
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

  // The bill check: Anthropic bills each company's workspace; the ledger must say the same.
  const anthropicLedger = (s.by_supplier ?? []).filter((x) => x.provider === 'anthropic').reduce((sum, x) => sum + Number(x.cost_usd), 0);
  // The company's database holds its workspace; this computer's .fleet copy is the fallback.
  const workspaceId = position?.provider_workspace_id ?? readCompanySecrets(company.slug).anthropicWorkspaceId;
  let verdict = { checked: false };
  if (!anthropicCosts) console.log('  bill check: not checked (no ANTHROPIC_ADMIN_KEY)');
  else if (!workspaceId) console.log('  bill check: not checked (no Anthropic workspace recorded; run scripts/fleet/ai-keys.mjs)');
  else {
    verdict = compareBill(anthropicLedger, anthropicCosts.get(workspaceId) ?? 0);
    console.log(`  bill check, Anthropic: ledger $${anthropicLedger.toFixed(2)}, bill $${(anthropicCosts.get(workspaceId) ?? 0).toFixed(2)}: `
      + (verdict.matches ? 'matches' : `DIFFERS by $${verdict.diffUsd} (tolerance $${verdict.tolerance})`));
    if (!verdict.matches) mismatches += 1;
  }

  if (!close || s.closed_at) continue;
  // Closing freezes the month and may issue an invoice, so only a month in order is closed.
  const details = position?.invoice_details;
  const blockers = [];
  if (s.unclassified) blockers.push(`${s.unclassified} ledger rows not classified (ai-billing.mjs recount)`);
  if (verdict.checked && !verdict.matches) blockers.push('the Anthropic bill differs from the ledger');
  if (!verdict.checked && !args.includes('--accept-unchecked')) blockers.push('the bill was not checked (--accept-unchecked closes anyway)');
  if (s.calls?.unknown && !args.includes('--accept-unknown')) blockers.push(`${s.calls.unknown} calls of unknown cost (price them, or --accept-unknown)`);
  if (Number(s.extra_sar) > 0 && details && (!details.issuer || !details.buyer)) {
    blockers.push(`an invoice is due but ${!details.issuer ? "Wassel's" : "the buyer's"} details are not set (ai-billing.mjs configure)`);
  }
  if (blockers.length) { notClosed += 1; console.log(`  NOT CLOSED: ${blockers.join('; ')}`); continue; }
  // One company the database refuses (an earlier month still open, calls still running) never
  // stops the others.
  let c;
  try {
    const [closed] = await runSql(company.ref, `SELECT public.app_ai_month_close(${quote(month)}::date, ${args.includes('--force') ? 'true' : 'false'}) AS c`);
    c = closed.c;
  } catch (error) {
    notClosed += 1;
    console.log(`  NOT CLOSED: the database refused: ${String(error.message).slice(0, 300)}`);
    continue;
  }
  console.log(`  closed: ${c.invoice_number ? `invoice ${c.invoice_number}, SAR ${c.total_sar} with VAT` : 'within the allowance, no invoice'}`);
  if (c.invoice_id && connector === 'file') {
    try {
      const [exported] = await read(`SELECT public.app_ai_invoice_export(${quote(c.invoice_id)}::uuid) AS e`);
      const dir = join('.fleet', 'invoices');
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `${company.slug}-${c.invoice_number}.json`);
      writeFileSync(path, `${JSON.stringify(exported.e, null, 2)}\n`);
      await runSql(company.ref, `SELECT public.app_ai_invoice_connector_set(${quote(c.invoice_id)}::uuid, 'file', 'pending', ${quote(path)}, NULL, NULL)`);
      console.log(`  invoice written to ${path} for the invoicing tool`);
    } catch (error) {
      unsent += 1;
      console.log(`  ! invoice ${c.invoice_number} was issued but not written for the invoicing tool: ${String(error.message).slice(0, 300)}`);
    }
  }
}
if (notClosed) console.log(`\n${notClosed} ${notClosed === 1 ? 'company was' : 'companies were'} not closed: see NOT CLOSED above.`);
if (unreadable) console.log(`${unreadable} ${unreadable === 1 ? 'company' : 'companies'} could not be read: see above.`);
if (unsent) console.log(`${unsent} issued ${unsent === 1 ? 'invoice was' : 'invoices were'} not written for the invoicing tool: see ! above.`);
process.exit(mismatches || notClosed || unsent || unreadable ? 1 : 0);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
