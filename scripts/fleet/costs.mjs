#!/usr/bin/env node
/**
 * Print monthly cost per company and provider, including the even split of shared rows. The default
 * is a dry run with provider reads off. --manual adds a local JSON file; --apply writes control rows
 * only when FLEET_CONTROL_REF is set. Real provider reads also need FLEET_ALLOW_PROVIDER_READS=1.
 * Active and suspended companies share costs; --slug filters only what is printed.
 *
 *   node scripts/fleet/costs.mjs --month 2026-11 [--manual <file>] [--apply] [--slug <slug>]
 *
 * A local JSON export for GCP can be named by FLEET_GCP_EXPORT. The Supabase organisation row needs
 * FLEET_SUPABASE_ORG_FEE_USD. Vercel reads use VERCEL_TOKEN and exactly one of VERCEL_TEAM_ID,
 * VERCEL_TEAM_SLUG or VERCEL_ORG_ID. Fly has no documented billing response and is not called.
 * No secrets are printed.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readOnly } from './lib/apply.mjs';
import { monthBounds, optionValue } from './lib/aiBilling.mjs';
import { readRegistry, releasable } from './lib/registry.mjs';
import { api, runSql } from './lib/supabase.mjs';
import {
  aiCosts,
  flyCosts,
  gcpCosts,
  manualCosts,
  margin,
  splitShared,
  supabaseCosts,
  toControlRows,
  vercelCosts,
} from './lib/costs.mjs';

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const money = (value) => Number(value).toFixed(4);

function readExport(path) {
  return path ? JSON.parse(readFileSync(path, 'utf8')) : [];
}

async function vercelApi(path, env) {
  const token = env.VERCEL_TOKEN?.trim();
  if (!token) throw new Error('VERCEL_TOKEN is not set.');
  const response = await fetch(`https://api.vercel.com${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/jsonl' },
  });
  const body = await response.text();
  if (!response.ok) {
    let detail = '';
    try { detail = JSON.parse(body).error?.message ?? ''; } catch { /* The documented error is JSON; tolerate another body. */ }
    throw new Error(`Vercel ${path.split('?')[0]}: HTTP ${response.status}${detail ? ` ${String(detail).slice(0, 300)}` : ''}`);
  }
  return body;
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
    vercel: ({ month }) => vercelCosts({
      month,
      companies,
      api: (path) => vercelApi(path, env),
      teamId: env.VERCEL_TEAM_ID,
      teamSlug: env.VERCEL_TEAM_SLUG,
      orgId: env.VERCEL_ORG_ID,
    }),
    fly: () => flyCosts({ machines: [] }),
    gcp: ({ month }) => gcpCosts({ month, companies, rows: readExport(env.FLEET_GCP_EXPORT) }),
    ai: ({ month }) => aiCosts({ month, companies, readCompanyCosts: (company) => readAiLedger(company, month) }),
  };
}

async function writeControl({ ref, rows }) {
  await runSql(ref, `SELECT control_private.costs_record(${quote(JSON.stringify(rows))}::jsonb)`);
}

async function raiseMarginAlert({ ref, alert }) {
  await runSql(ref, `SELECT control_private.alert_raise(
    ${quote(alert.slug)}, 'margin_negative', 'today',
    ${quote(JSON.stringify({ paid: alert.paid, collected: alert.collected, margin: alert.margin }))}::jsonb
  )`);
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

function sharingCompanies(companies) {
  return releasable({ companies: Object.fromEntries(companies.map((company) => [company.slug, company])) });
}

/** Run the CLI with injectable providers, collection reader, control writers and output for offline tests. */
export async function runCosts({
  args,
  companies,
  env = process.env,
  providers = {},
  readManual = manualCosts,
  readCollected,
  collectedBySlug = {},
  write = writeControl,
  raiseAlert = raiseMarginAlert,
  log = console.log,
}) {
  const { month: controlMonth } = monthBounds(optionValue(args, 'month'));
  const month = controlMonth.slice(0, 7);
  const apply = args.includes('--apply');
  const controlRef = env.FLEET_CONTROL_REF?.trim();
  if (apply && !controlRef) throw new Error('control project not configured');
  const selectedSlug = optionValue(args, 'slug');
  if (selectedSlug && !companies.some((company) => company.slug === selectedSlug)) {
    throw new Error(`No company ${selectedSlug} in the registry.`);
  }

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
  const sharedWith = sharingCompanies(companies);
  const rows = splitShared(sourceRows, sharedWith.map((company) => company.slug));
  const controlRows = toControlRows(month, rows);
  const collected = readCollected
    ? await readCollected({ month, companies: sharedWith })
    : collectedBySlug;
  const costsBySlug = Object.fromEntries(sharedWith.map((company) => [
    company.slug,
    rows.filter((row) => row.slug === company.slug),
  ]));
  const marginReport = margin({ costsBySlug, collectedBySlug: collected ?? {} });
  const shown = (row) => !selectedSlug || row.slug === selectedSlug;

  log(`Fleet running cost for ${month}`);
  printRows('Provider rows (originals kept for display)', sourceRows.filter(shown), log);
  printRows('Shared split', rows.filter((row) => row.allocated && shown(row)), log);
  log('\nPer company and provider');
  log('slug | provider | allocated USD');
  log('--- | --- | ---:');
  const totals = companyProviderTotals(rows).filter(shown);
  if (!totals.length) log('(none)');
  for (const total of totals) log(`${total.slug} | ${total.provider} | ${money(total.amountUsd)}`);

  log('\nMargin per company (collected is unknown until the wallet provides it)');
  log('slug | allocated USD | collected USD | margin USD');
  log('--- | ---: | ---: | ---:');
  for (const [slug, entry] of Object.entries(marginReport.bySlug)) {
    if (!shown({ slug })) continue;
    log(`${slug} | ${money(entry.paid)} | ${entry.collected === null ? 'unknown' : money(entry.collected)} | ${entry.margin === null ? 'unknown' : money(entry.margin)}`);
  }

  if (apply) {
    await write({ ref: controlRef, month, rows: controlRows });
    for (const alert of marginReport.alerts) {
      const values = marginReport.bySlug[alert.slug];
      await raiseAlert({ ref: controlRef, alert: { ...alert, ...values } });
    }
    log(`\nWrote ${controlRows.length} rows through control_private.costs_record; raised ${marginReport.alerts.length} negative-margin alerts.`);
  } else {
    log(`\nDRY RUN: nothing written (${controlRows.length} control rows prepared).`);
  }
  return { month, rows, controlRows, margins: marginReport };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const registry = await readRegistry({
      source: process.env.FLEET_REGISTRY === 'control' ? 'control' : 'file',
      allowFileFallback: !args.includes('--apply'),
    });
    const companies = Object.values(registry.companies ?? {});
    await runCosts({ args, companies, providers: realProviderReaders(companies, process.env) });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
