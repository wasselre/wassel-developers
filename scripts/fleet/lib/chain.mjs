/**
 * The migration chain as files, and the rules a company's record of it must meet.
 * Pure functions: no network and no database. apply-chain, rollout and the checks share them.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MIGRATIONS_DIR = 'supabase/migrations';
export const ACCEPTED_DRIFT = 'scripts/fleet/accepted-drift.json';
const NAME = /^(\d{14})_[a-z0-9_]+\.sql$/;

/**
 * The only version two files share. Both files were applied on the test company and on Mena
 * before versions had to be unique, so neither may ever be renamed or edited: their hashes are
 * pinned here as well as in each company's record. Like every file, they apply in name order.
 */
export const SHARED_VERSIONS = Object.freeze({
  '20261101120000': Object.freeze({
    '20261101120000_detailed_property_fields.sql': 'dd2fd79a1a662ef15b6b39615cc03ec3f9c07a6a6418d7e437e9b10a356c3ea7',
    '20261101120000_whatsapp_lines_from_settings.sql': 'bee74581c41bc5ce107969b3268d7ba80f154ae400b939c34f6bca4758f64cd9',
  }),
});

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');
export const versionOf = (file) => NAME.exec(file)?.[1] ?? null;

/** Every migration file in name order, with its hash. */
export function readChain(dir = MIGRATIONS_DIR) {
  return readdirSync(dir).filter((file) => file.endsWith('.sql')).sort().map((file) => {
    const sql = readFileSync(join(dir, file), 'utf8');
    return { file, version: versionOf(file), sha256: sha256(sql), sql };
  });
}

/** Outer BEGIN/COMMIT would fight the API's own transaction. */
export const stripOuterTransaction = (sql) => sql
  .replace(/^\s*(?:--[^\n]*\n|\s)*BEGIN\s*;/i, (match) => match.replace(/BEGIN\s*;/i, ''))
  .replace(/COMMIT\s*;\s*(?:--[^\n]*\s*)*$/i, '');

/** The SQL with comments, strings and dollar-quoted bodies blanked, so statements can be read at top level. */
export function topLevelSql(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      out += ' ';
    } else if (c === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith('/*', i)) { depth += 1; i += 2; } else if (sql.startsWith('*/', i)) { depth -= 1; i += 2; } else i += 1;
      }
      out += ' ';
    } else if (c === "'" || c === '"') {
      const backslashes = c === "'" && /[eE]/.test(sql[i - 1] ?? '') && !/\w/.test(sql[i - 2] ?? '');
      i += 1;
      while (i < sql.length) {
        if (backslashes && sql[i] === '\\') { i += 2; continue; }
        if (sql[i] === c) { if (sql[i + 1] === c) { i += 2; continue; } i += 1; break; }
        i += 1;
      }
      out += `${c}${c}`;
    } else if (c === '$' && !/[\w$]/.test(sql[i - 1] ?? '') && /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.test(sql.slice(i, i + 64))) {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64))[0];
      const end = sql.indexOf(tag, i + tag.length);
      i = end === -1 ? sql.length : end + tag.length;
      out += ' $$ ';
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/**
 * A file runs as one transaction together with its record, so it may not open, end or split
 * transactions itself beyond one outer BEGIN … COMMIT. (A procedure's own COMMIT is inside its body.)
 */
const TRANSACTION_CONTROL = /(?:^|;)\s*(BEGIN|COMMIT|ROLLBACK|ABORT|END|START\s+TRANSACTION|SAVEPOINT|RELEASE|PREPARE\s+TRANSACTION)\b/i;
export const controlsTransactions = (sql) => TRANSACTION_CONTROL.exec(topLevelSql(stripOuterTransaction(sql)))?.[1] ?? null;

/** Problems with the files themselves: a bad name, a new shared version, an edit to the pinned pair, its own transactions. */
export function checkFiles(chain) {
  const problems = [];
  const byVersion = new Map();
  for (const { file, sha256: hash, sql } of chain) {
    const version = versionOf(file);
    if (!version) { problems.push(`${file}: a migration is named <14-digit version>_<lowercase_name>.sql`); continue; }
    byVersion.set(version, [...(byVersion.get(version) ?? []), { file, hash }]);
    const control = sql === undefined ? null : controlsTransactions(sql);
    if (control) problems.push(`${file}: ${control.toUpperCase()} outside the outer BEGIN … COMMIT; a file must be one transaction`);
  }
  for (const [version, files] of byVersion) {
    const known = SHARED_VERSIONS[version];
    if (files.length === 1 && !known) continue;
    if (!known) {
      problems.push(`version ${version} is shared by ${files.map((f) => f.file).join(' and ')}: give the newer file its own version`);
      continue;
    }
    for (const { file, hash } of files) {
      if (!(file in known)) problems.push(`version ${version} is shared by ${file} as well as the known pair: give it its own version`);
      else if (known[file] !== hash) problems.push(`${file} was edited: it is applied on every company and must never change`);
    }
    for (const file of Object.keys(known)) {
      if (!files.some((f) => f.file === file)) problems.push(`${file} is missing: it is applied on every company and must never be renamed or removed`);
    }
  }
  return problems;
}

/** The reviewed differences between what a company applied and today's file. Only exact matches count. */
export function readAcceptedDrift(path = ACCEPTED_DRIFT) {
  if (!existsSync(path)) return [];
  return JSON.parse(readFileSync(path, 'utf8')).entries ?? [];
}

/**
 * Compares a company's record with the code. A recorded file whose hash differs from today's
 * file stops a release unless the exact pair of hashes was reviewed for that company; so does a
 * recorded file the code does not have, or a row that is not a file and a hash.
 *
 * Returns what is pending (in name order), what matches, and the reasons to stop.
 */
export function compareLedger({ chain, applied, accepted = [], ref }) {
  const files = new Map(chain.map((entry) => [entry.file, entry]));
  const stops = [];
  const warnings = [];
  const drift = [];
  const recorded = new Set();
  let matching = 0;
  for (const row of applied) {
    recorded.add(row.file);
    if (typeof row.file !== 'string' || !/^[0-9a-f]{64}$/.test(row.sha256 ?? '')) {
      stops.push(`the record holds a row that is not a file and a hash: ${JSON.stringify(row).slice(0, 160)}`);
      continue;
    }
    const current = files.get(row.file);
    if (!current) {
      stops.push(`${row.file} is recorded as applied, but the code has no such file`);
      continue;
    }
    if (current.sha256 === row.sha256) { matching += 1; continue; }
    const reviewed = accepted.find((entry) => entry.ref === ref && entry.file === row.file
      && entry.applied === row.sha256 && entry.current === current.sha256);
    drift.push({ file: row.file, applied: row.sha256, current: current.sha256, accepted: reviewed?.reason ?? null });
    if (reviewed) warnings.push(`${row.file} was applied in an earlier form; accepted: ${reviewed.reason}`);
    else stops.push(`${row.file} was applied in a different form than today's file`);
  }
  const pending = chain.filter((entry) => !recorded.has(entry.file)).map((entry) => entry.file);
  const newest = [...recorded].filter((file) => files.has(file)).sort().at(-1);
  for (const file of pending) {
    if (newest && file < newest) warnings.push(`${file} applies after newer files already applied (${newest}); check it does not depend on order`);
  }
  return { applied: applied.length, matching, pending, drift, stops, warnings };
}
