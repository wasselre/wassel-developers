#!/usr/bin/env node
/**
 * Print monthly cost per company and provider, including the even split of shared rows. The default
 * is a dry run with provider reads off. --manual adds a local JSON file; --apply writes control rows
 * only when FLEET_CONTROL_REF is set. Real provider reads also need FLEET_ALLOW_PROVIDER_READS=1.
 *
 *   node scripts/fleet/costs.mjs --month 2026-11 [--manual <file>] [--apply]
 *
 * Optional local JSON exports for an enabled read are named by FLEET_VERCEL_EXPORT,
 * FLEET_FLY_EXPORT and FLEET_GCP_EXPORT. The Supabase organisation row needs
 * FLEET_SUPABASE_ORG_SLUG and FLEET_SUPABASE_ORG_FEE_USD. No secrets are printed.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readOnly } from './lib/apply.mjs';
import { companiesFrom, monthBounds, optionValue } from './lib/aiBilling.mjs';
import { api, runSql } from './lib/supabase.mjs';
import {
  aiCosts,
  flyCosts,
  gcpCosts,
  manualCosts,
  splitShared,
  supabaseCosts,
  toControlRows,
  vercelCosts,
} from './lib/costs.mjs';

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const money = (value) => Number(value).toFixed(4);
const activeCompanies = (companies) => companies.filter((company) => company.active !== false && company.status !== 'inactive');

function readExport(path) {
  return path ? JSON.parse(readFileSync(path, 'utf8')) : [];
}

async function readAiLedger(company, month) {
  const read = readOnly((sql) => runSql(company.ref, sql));
  const [installed] = await read("SELECT to_regprocedure('public.app_ai_month_summary(date)') IS NOT NULL AS ok");
  if (!installed.ok) return [];
  const [{ summary }] = await read(`SELECT public.app_ai_month_summary(${quote(`${month}-01`)}::date) AS summary`);
  return summary?.by_supplier ?? [];
}

function realProviderReaders(companies, env) {
  return {
    supabase: ({ month }) => supabaseCosts({
      month,
      companies,
      api,
      organizationSlug: env.FLEET_SUPABASE_ORG_SLUG,
      organizationFeeUsd: env.FLEET_SUPABASE_ORG_FEE_USD,
    }),
    vercel: ({ month }) => vercelCosts({ month, companies, rows: readExport(env.FLEET_VERCEL_EXPORT) }),
    fly: ({ month }) => flyCosts({ month, companies, rows: readExport(env.FLEET_FLY_EXPORT) }),
    gcp: ({ month }) => gcpCosts({ month, companies, rows: readExport(env.FLEET_GCP_EXPORT) }),
    ai: ({ month }) => aiCosts({ month, companies, readCompanyCosts: (company) => readAiLedger(company, month) }),
  };
}

async function writeControl({ ref, rows }) {
  if (!rows.length) return;
  await runSql(ref, `
    INSERT INTO control_private.fleet_costs (month, slug, provider, item, amount_usd, source)
    SELECT month::date, slug, provider, item, amount_usd, source
    FROM jsonb_to_recordset(${quote(JSON.stringify(rows))}::jsonb)
      AS input(month text, slug text, provider text, item text, amount_usd numeric, source text)
    ON CONFLICT (month, (COALESCE(slug, '*')), provider, item) DO UPDATE
    SET amount_usd = EXCLUDED.amount_usd, source = EXCLUDED.source`);
}

function printRows(title, rows, log) {
  log(`\n${title}`);
  log('slug | provider | item | USD | source');
  log('--- | --- | --- | ---: | ---');
  if (!rows.length) log('(none)');
  for (const row of rows) log(`${row.slug ?? 'shared'} | ${row.provider} | ${row.item} | ${money(row.amountUsd)} | ${row.source}`);
}

function companyProviderTotals(rows) {
  const totals = new Map();
  for (const row of rows) {
    if (row.slug === null) continue;
    const key = `${row.slug}\0${row.provider}`;
    const current = totals.get(key) ?? { slug: row.slug, provider: row.provider, amountUsd: 0 };
    current.amountUsd += row.amountUsd;
    totals.set(key, current);
  }
  return [...totals.values()].sort((a, b) => a.slug.localeCompare(b.slug) || a.provider.localeCompare(b.provider));
}

/** Run the CLI with injectable providers, manual-file reader, writer and output for offline tests. */
export async function runCosts({
  args,
  companies,
  env = process.env,
  providers = {},
  readManual = manualCosts,
  write = writeControl,
  log = console.log,
}) {
  const { month: controlMonth } = monthBounds(optionValue(args, 'month'));
  const month = controlMonth.slice(0, 7);
  const apply = args.includes('--apply');
  const controlRef = env.FLEET_CONTROL_REF?.trim();
  if (apply && !controlRef) throw new Error('control project not configured');

  const sourceRows = [];
  if (env.FLEET_ALLOW_PROVIDER_READS === '1') {
    for (const [name, read] of Object.entries(providers)) {
      const rows = await read({ month, companies });
      sourceRows.push(...rows);
      log(`${name}: ${rows.length} cost rows read.`);
    }
  } else {
    log('Provider reads skipped: set FLEET_ALLOW_PROVIDER_READS=1 to enable them; only --manual rows are used.');
  }

  const manualFile = optionValue(args, 'manual');
  if (manualFile) sourceRows.push(...await readManual({ file: manualFile, month, companies }));
  const rows = splitShared(sourceRows, activeCompanies(companies).map((company) => company.slug));
  const controlRows = toControlRows(month, rows);

  log(`Fleet running cost for ${month}`);
  printRows('Provider rows (originals kept for display)', sourceRows, log);
  printRows('Shared split', rows.filter((row) => row.allocated), log);
  log('\nPer company and provider');
  log('slug | provider | allocated USD');
  log('--- | --- | ---:');
  const totals = companyProviderTotals(rows);
  if (!totals.length) log('(none)');
  for (const total of totals) log(`${total.slug} | ${total.provider} | ${money(total.amountUsd)}`);

  if (apply) {
    await write({ ref: controlRef, month, rows: controlRows });
    log(`\nWrote ${controlRows.length} rows through control_private.`);
  } else {
    log(`\nDRY RUN: nothing written (${controlRows.length} control rows prepared).`);
  }
  return { month, rows, controlRows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const companies = companiesFrom(args);
    await runCosts({ args, companies, providers: realProviderReaders(companies, process.env) });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
