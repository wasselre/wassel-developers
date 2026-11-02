#!/usr/bin/env node
/**
 * Exports one company's database and its file list, restores them into a disposable local
 * database and compares every table's row count (lib/backup.mjs; acceptance test X02).
 *
 *   node scripts/fleet/backup-restore.mjs --company test          export, restore, compare
 *   node scripts/fleet/backup-restore.mjs --restore <folder>      restore and compare an earlier export
 *
 * Reads only, in read-only transactions, with SUPABASE_ACCESS_TOKEN. The export stays on this
 * computer in the ignored .fleet/backups/<company>-<time> folder, with manifest.json and
 * restore-report.json beside the rows. It holds the company's business rows: keep it as you would
 * the database itself, and delete it when the exercise is done. Exit code 1 when anything differs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readOnly } from './lib/apply.mjs';
import { exportCompany, restoreAndCompare } from './lib/backup.mjs';
import { runSql } from './lib/supabase.mjs';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
const log = (line) => console.log(line);

async function main() {
  let dir = option('restore');
  if (!dir) {
    const slug = option('company');
    const company = slug && JSON.parse(readFileSync('fleet/companies.json', 'utf8')).companies[slug];
    if (!company) throw new Error('Pass --company <slug from fleet/companies.json>, or --restore <folder>.');
    dir = join('.fleet', 'backups', `${slug}-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`);
    await exportCompany({ read: readOnly((sql) => runSql(company.ref, sql)), out: dir, ref: company.ref, log });
  }
  const report = await restoreAndCompare({ dir, log });
  for (const table of report.failed) log(`DIFFERS ${table.table}: exported ${table.exported}, restored ${table.restored}, live ${table.live_before}/${table.live_after}${table.intact ? '' : ', export file changed'}`);
  if (report.files && !report.files.ok) log(`DIFFERS files: ${JSON.stringify(report.files.by_bucket)}${report.files.intact ? '' : ', export file changed'}`);
  if (report.kept_as_text.length) log(`kept as text locally: ${report.kept_as_text.join(', ')}`);
  if (report.logins !== null) log(`${report.logins} logins counted; they stay with Supabase's own backup`);
  log(`${report.ok ? 'Restore matches' : 'Restore DIFFERS'}. Report: ${join(dir, 'restore-report.json')}`);
  process.exit(report.ok ? 0 : 1);
}

main().catch((error) => { console.error(error.message); process.exit(1); });
