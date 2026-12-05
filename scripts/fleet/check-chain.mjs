#!/usr/bin/env node
/**
 * The migration files' own rules, offline (lib/chain.mjs): every file named
 * <14-digit version>_<name>.sql, one version per file except the one known pair, that pair
 * unchanged, and no file that opens or ends transactions of its own. Files after the fixed
 * cut-off may seed catalogues and settings, but may not write business rows. Part of
 * scripts/verify.mjs; apply-chain and rollout refuse to run while it fails.
 */
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checkFiles, checkNewTablesRls, outsideFunctionBodies, readChain } from './lib/chain.mjs';

export { checkNewTablesRls, outsideFunctionBodies, RLS_RULE_AFTER } from './lib/chain.mjs';
export const CONTROL_MIGRATIONS_DIR = 'control/supabase/migrations';

export const NEW_MIGRATION_CUTOFF = '20261111171000';
export const DATA_EXCEPTIONS_PATH = 'scripts/fleet/migration-data-exceptions.json';
const ALLOWED_TABLES = new Set([
  'app_permission_catalog',
  'app_workspace_kinds',
  'app_modules',
  'app_entitlements',
  'app_price_list',
]);

export function readMigrationDataExceptions(path = DATA_EXCEPTIONS_PATH) {
  if (!existsSync(path)) return [];
  const document = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(document.exceptions)) throw new Error(`${path} must have an exceptions array`);
  return document.exceptions;
}

const DATA_WRITE = /\b(INSERT\s+INTO|UPDATE(?!\s+(?:OR|OF|SET|ON)\b)|DELETE\s+FROM)\s+(?:ONLY\s+)?(?:(?:"?([A-Za-z_][A-Za-z0-9_$]*)"?\s*)\.\s*)?"?([A-Za-z_][A-Za-z0-9_$]*)"?/gi;
const allowedTable = (table) => ALLOWED_TABLES.has(table) || /^app_.*_(?:settings|catalog|kinds|types)$/.test(table);

/** New files only: return a file/line/table problem for every top-level business-row write. */
export function checkMigrationData(chain, exceptions = readMigrationDataExceptions()) {
  const excepted = new Set(exceptions.filter((entry) => typeof entry.reason === 'string' && entry.reason.trim())
    .map((entry) => String(entry.table).replace(/^public\./, '').toLowerCase()));
  const problems = [];
  for (const { file, version, sql } of chain) {
    if (!version || version <= NEW_MIGRATION_CUTOFF || typeof sql !== 'string') continue;
    const topLevel = outsideFunctionBodies(sql);
    for (const match of topLevel.matchAll(DATA_WRITE)) {
      const [, operation, schema, rawTable] = match;
      if (schema && schema.toLowerCase() !== 'public') continue;
      const table = rawTable.toLowerCase();
      if (allowedTable(table) || excepted.has(table)) continue;
      const line = topLevel.slice(0, match.index).split('\n').length;
      problems.push(`${file}:${line} ${operation.replace(/\s+/g, ' ').toUpperCase()} writes business table public.${table}; new migrations may write only catalogues/settings/seeds, or a table listed with a reason in ${DATA_EXCEPTIONS_PATH}`);
    }
  }
  return problems;
}

function main() {
  const chain = readChain();
  const control = readChain(CONTROL_MIGRATIONS_DIR);
  const problems = [...checkFiles(chain), ...checkMigrationData(chain), ...checkNewTablesRls(chain), ...checkNewTablesRls(control)];
  for (const problem of problems) console.error(`migration chain: ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`migration chain: ${chain.length} files, names, versions, new-file data and row security rules in order; Control's ${control.length} files, row security rule`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
