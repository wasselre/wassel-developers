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
import { checkFiles, readChain } from './lib/chain.mjs';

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

/** Blank comments, strings and dollar-quoted bodies without moving any subsequent line. */
export function outsideFunctionBodies(sql) {
  let out = '';
  let i = 0;
  const blank = () => { out += sql[i] === '\n' ? '\n' : ' '; i += 1; };
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') blank();
    } else if (c === '/' && next === '*') {
      let depth = 1;
      blank(); blank();
      while (i < sql.length && depth) {
        if (sql.startsWith('/*', i)) { depth += 1; blank(); blank(); }
        else if (sql.startsWith('*/', i)) { depth -= 1; blank(); blank(); }
        else blank();
      }
    } else if (c === "'") {
      const backslashes = /[eE]/.test(sql[i - 1] ?? '') && !/\w/.test(sql[i - 2] ?? '');
      blank();
      while (i < sql.length) {
        if (backslashes && sql[i] === '\\') { blank(); if (i < sql.length) blank(); continue; }
        if (sql[i] === "'") {
          blank();
          if (sql[i] === "'") { blank(); continue; }
          break;
        }
        blank();
      }
    } else if (c === '"') {
      out += c;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === '"') {
          i += 1;
          if (sql[i] === '"') { out += sql[i]; i += 1; continue; }
          break;
        }
        i += 1;
      }
    } else if (c === '$' && !/[\w$]/.test(sql[i - 1] ?? '') && /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.test(sql.slice(i, i + 64))) {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64))[0];
      const end = sql.indexOf(tag, i + tag.length);
      const stop = end === -1 ? sql.length : end + tag.length;
      while (i < stop) blank();
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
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

/** Files after this version, in the company chain and in Control's, must turn row security on for every public table they create. */
export const RLS_RULE_AFTER = '20261205100000';
export const CONTROL_MIGRATIONS_DIR = 'control/supabase/migrations';

const CREATE_TABLE = /\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?([A-Za-z_][A-Za-z0-9_$]*)"?\s*\.\s*)?"?([A-Za-z_][A-Za-z0-9_$]*)"?/gi;
const enablesRls = (topLevel, table) => new RegExp(
  `\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(?:"?public"?\\s*\\.\\s*)?"?${table.replaceAll('$', '\\$')}"?\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY\\b`, 'i',
).test(topLevel);

/**
 * New files only: every table a file creates in public (named public.x, or unqualified, which lands in public) must have
 * `ALTER TABLE … ENABLE ROW LEVEL SECURITY` in the same file. The ensure_rls event trigger does it on the stack as
 * well; this catches it before release, and check-roles after it. Tables created inside function or DO bodies are not
 * seen here; the trigger and check-roles cover them.
 */
export function checkNewTablesRls(chain, after = RLS_RULE_AFTER) {
  const problems = [];
  for (const { file, version, sql } of chain) {
    if (!version || version <= after || typeof sql !== 'string') continue;
    const topLevel = outsideFunctionBodies(sql);
    for (const match of topLevel.matchAll(CREATE_TABLE)) {
      const [, schema, rawTable] = match;
      if (schema && schema.toLowerCase() !== 'public') continue;
      const table = rawTable.toLowerCase();
      if (enablesRls(topLevel, table)) continue;
      const line = topLevel.slice(0, match.index).split('\n').length;
      problems.push(`${file}:${line} creates public.${table} without ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY in the same file`);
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
