#!/usr/bin/env node
/**
 * Read-only edition-default drift across registered companies.
 *
 *   node scripts/fleet/defaults-report.mjs [--json] [--slug <slug>]
 *
 * A flag means more than half of that edition's registered companies changed the default.
 * Settings without a compatible current row are reported as unavailable, never as unchanged.
 */
import { pathToFileURL } from 'node:url';
import { companiesFrom, REGISTRY } from './lib/aiBilling.mjs';
import { readOnly } from './lib/apply.mjs';
import { buildDefaultsDrift, readEditionDefaultValues } from './lib/editionDefaults.mjs';
import { formatTable, readCompanyEdition } from './lib/entitlements.mjs';
import { runSql } from './lib/supabase.mjs';

export function formatDefaultsTable(report) {
  return formatTable(['edition', 'default', 'companies', 'read', 'unavailable', 'errors', 'changed', 'changed %', 'flag'], report.rows.map((row) => [
    row.edition,
    row.key,
    row.companies,
    row.read,
    row.unavailable,
    row.errors,
    row.changed ?? '—',
    row.percentage === null ? '—' : `${row.percentage}%`,
    row.flagged ? 'CHANGED BY MOST' : '',
  ]));
}

export async function main(args, {
  companies = companiesFrom,
  runForCompany = (company) => (sql) => runSql(company.ref, sql),
  log = console.log,
} = {}) {
  const selected = companies(args, REGISTRY, { projectRef: false });
  const registry = { companies: Object.fromEntries(selected.map((company) => [company.slug, company])) };
  const snapshots = [];
  for (const company of selected) {
    let edition = company.edition ?? 'unknown';
    try {
      const read = readOnly(runForCompany(company));
      const current = await readCompanyEdition(read);
      edition = current.edition ?? company.edition ?? 'unknown';
      const snapshot = await readEditionDefaultValues({ runSql: read });
      snapshots.push({ slug: company.slug, edition, ...snapshot });
    } catch (error) {
      snapshots.push({ slug: company.slug, edition, error: String(error instanceof Error ? error.message : error).slice(0, 500) });
    }
  }
  const report = buildDefaultsDrift({ registry, snapshots });
  if (args.includes('--json')) log(JSON.stringify(report, null, 2));
  else {
    log(formatDefaultsTable(report));
    for (const error of report.errors) log(`ERROR ${error.slug}: ${error.error}`);
    log('Flag threshold: changed by more than 50% of the edition\'s registered companies.');
  }
  return report.errors.length ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).then((status) => {
    process.exitCode = status;
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
