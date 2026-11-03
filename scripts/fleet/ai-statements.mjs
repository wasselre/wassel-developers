#!/usr/bin/env node
/**
 * The monthly AI statement for every company (docs/ai-billing.md): reads each company's month,
 * checks it against the provider's bill, and with --close closes the month, which freezes the
 * statement, applies prepaid credit and issues the invoice for use beyond the allowance.
 *
 *   node scripts/fleet/ai-statements.mjs --month 2026-11 [--slug <slug>] [--close] [--force] [--connector file]
 *
 * The bill check reads Anthropic's cost report per workspace when ANTHROPIC_ADMIN_KEY is set and
 * the company's workspace is recorded (scripts/fleet/ai-keys.mjs); otherwise it says it did not
 * check. Moonshot, DeepSeek and fal have no per-company bill, so the ledger is their only split.
 *
 * --connector file writes each new invoice, in the neutral shape any ZATCA invoicing tool can
 * take (app_ai_invoice_export), to .fleet/invoices/ and marks it sent there. With no connector
 * the invoice stays "not connected" until a tool is chosen.
 *
 * Needs SUPABASE_ACCESS_TOKEN. Without --close it only reads.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readOnly } from './lib/apply.mjs';
import { runSql } from './lib/supabase.mjs';
import { readCompanySecrets } from './lib/project.mjs';
import { anthropicCostByWorkspace, companiesFrom, compareBill, monthBounds } from './lib/aiBilling.mjs';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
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
for (const company of companiesFrom(args)) {
  const read = readOnly((sql) => runSql(company.ref, sql));
  const [installed] = await read("SELECT to_regprocedure('public.app_ai_month_summary(date)') IS NOT NULL AS ok");
  if (!installed.ok) { console.log(`\n${company.slug}: AI billing is not installed yet`); continue; }
  const [row] = await read(`SELECT public.app_ai_month_summary(${quote(month)}::date) AS s`);
  const s = row.s;
  console.log(`\n${company.slug} ${month.slice(0, 7)}${s.closed_at ? ` (closed ${s.closed_at})` : ''}`);
  console.log(`  used SAR ${s.used_sar} of allowance ${s.allowance_sar}; beyond it ${s.over_sar}: ${s.prepaid_sar} from credit, ${s.extra_sar} to invoice + VAT ${s.vat_sar} = ${s.total_sar}`);
  console.log(`  cost at the provider $${s.cost_usd} (charged calls) + $${s.wassel_cost_usd} Wassel's own; calls ${JSON.stringify(s.calls)}`);
  for (const f of s.by_feature ?? []) console.log(`    ${f.label_en ?? f.feature}: ${f.calls} calls, SAR ${f.sar}, $${f.cost_usd}`);
  if (s.calls?.unknown) console.log(`  ! ${s.calls.unknown} calls of unknown cost: add their price (ai_price_book) and run app_ai_reprice_unknown before closing`);
  if (s.unclassified) console.log(`  ! ${s.unclassified} ledger rows not classified: run app_ai_month_recount before closing`);

  // The bill check: Anthropic bills each company's workspace; the ledger must say the same.
  const anthropicLedger = (s.by_supplier ?? []).filter((x) => x.provider === 'anthropic').reduce((sum, x) => sum + Number(x.cost_usd), 0);
  const workspaceId = readCompanySecrets(company.slug).anthropicWorkspaceId;
  if (!anthropicCosts) console.log('  bill check: not checked (no ANTHROPIC_ADMIN_KEY)');
  else if (!workspaceId) console.log('  bill check: not checked (no Anthropic workspace recorded; run scripts/fleet/ai-keys.mjs)');
  else {
    const verdict = compareBill(anthropicLedger, anthropicCosts.get(workspaceId) ?? 0);
    console.log(`  bill check, Anthropic: ledger $${anthropicLedger.toFixed(2)}, bill $${(anthropicCosts.get(workspaceId) ?? 0).toFixed(2)}: `
      + (verdict.matches ? 'matches' : `DIFFERS by $${verdict.diffUsd} (tolerance $${verdict.tolerance})`));
    if (!verdict.matches) mismatches += 1;
  }

  if (!close || s.closed_at) continue;
  const [closed] = await runSql(company.ref, `SELECT public.app_ai_month_close(${quote(month)}::date, ${args.includes('--force') ? 'true' : 'false'}) AS c`);
  const c = closed.c;
  console.log(`  closed: ${c.invoice_number ? `invoice ${c.invoice_number}, SAR ${c.total_sar} with VAT` : 'within the allowance, no invoice'}`);
  if (c.invoice_id && connector === 'file') {
    const [exported] = await read(`SELECT public.app_ai_invoice_export(${quote(c.invoice_id)}::uuid) AS e`);
    const dir = join('.fleet', 'invoices');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${company.slug}-${c.invoice_number}.json`);
    writeFileSync(path, `${JSON.stringify(exported.e, null, 2)}\n`);
    await runSql(company.ref, `SELECT public.app_ai_invoice_connector_set(${quote(c.invoice_id)}::uuid, 'file', 'sent', ${quote(path)}, NULL, NULL)`);
    console.log(`  invoice written to ${path} for the invoicing tool`);
  }
}
process.exit(mismatches ? 1 : 0);
