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


/** Files after this version, in the company chain and in Control's, are held to the row security rule below. */
export const RLS_RULE_AFTER = '20261205100000';

/** Top-level tokens: a quoted name keeps its exact text, a plain name folds to lower case, anything else is one character. */
function sqlTokens(text, offset) {
  const out = [];
  for (const m of text.matchAll(/"((?:[^"]|"")*)"|([\p{L}_][\p{L}\p{N}_$]*)|(\S)/gu)) {
    if (m[1] !== undefined) out.push({ name: m[1].replaceAll('""', '"'), at: offset + m.index });
    else if (m[2] !== undefined) out.push({ name: m[2].toLowerCase(), word: m[2].toUpperCase(), at: offset + m.index });
    else out.push({ punct: m[3], at: offset + m.index });
  }
  return out;
}

const isWord = (token, ...words) => Boolean(token?.word && words.includes(token.word));
const shown = (name) => (/^[a-z_][a-z0-9_$]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`);

/** A possibly schema-qualified name at tokens[i]: { schema, table, next }, the schema null when not written. */
function qualifiedName(tokens, i) {
  if (tokens[i]?.name === undefined) return null;
  if (tokens[i + 1]?.punct === '.' && tokens[i + 2]?.name !== undefined) return { schema: tokens[i].name, table: tokens[i + 2].name, next: i + 3 };
  return { schema: null, table: tokens[i].name, next: i + 1 };
}

/** The pieces of tokens split at commas outside parentheses. */
function splitAtCommas(tokens) {
  const parts = [[]];
  let depth = 0;
  for (const token of tokens) {
    if (token.punct === '(') depth += 1;
    if (token.punct === ')') depth -= 1;
    if (token.punct === ',' && depth === 0) parts.push([]);
    else parts.at(-1).push(token);
  }
  return parts;
}

/** The table a statement creates (CREATE TABLE, CREATE TABLE AS, SELECT … INTO), or null; temporary tables are not counted. */
function createdTable(t) {
  if (isWord(t[0], 'CREATE')) {
    let i = 1;
    if (isWord(t[i], 'GLOBAL', 'LOCAL')) i += 1;
    if (isWord(t[i], 'TEMP', 'TEMPORARY')) return null;
    if (isWord(t[i], 'UNLOGGED')) i += 1;
    if (!isWord(t[i], 'TABLE')) return null;
    i += 1;
    if (isWord(t[i], 'IF') && isWord(t[i + 1], 'NOT') && isWord(t[i + 2], 'EXISTS')) i += 3;
    return qualifiedName(t, i);
  }
  if (!isWord(t[0], 'SELECT', 'WITH')) return null;
  let depth = 0;
  for (let i = 0; i < t.length; i += 1) {
    if (t[i].punct === '(') depth += 1;
    else if (t[i].punct === ')') depth -= 1;
    else if (depth === 0 && isWord(t[i], 'INSERT', 'UPDATE', 'DELETE', 'MERGE')) return null;
    else if (depth === 0 && isWord(t[i], 'INTO')) {
      let j = i + 1;
      if (isWord(t[j], 'TEMP', 'TEMPORARY')) return null;
      if (isWord(t[j], 'UNLOGGED')) j += 1;
      if (isWord(t[j], 'TABLE')) j += 1;
      return qualifiedName(t, j);
    }
  }
  return null;
}

/**
 * New files only (after RLS_RULE_AFTER): every table a file creates in public (named public.x, or unqualified, which
 * lands in public), by CREATE TABLE, CREATE TABLE AS or SELECT … INTO, must have row security on at the end of the same
 * file (ALTER TABLE … ENABLE ROW LEVEL SECURITY, alone or among other actions). Names compare exactly: "Foo" is not foo.
 * A new file may not turn row security off on a public table, nor move a table into public with SET SCHEMA.
 * The ensure_rls event trigger does it on the stack as well; check-roles checks after a release. Statements inside
 * function or DO bodies are not read here; the trigger and check-roles cover them.
 */
export function checkNewTablesRls(chain, after = RLS_RULE_AFTER) {
  const problems = [];
  for (const { file, version, sql } of chain) {
    if (!version || version <= after || typeof sql !== 'string') continue;
    const topLevel = outsideFunctionBodies(sql);
    const lineOf = (at) => topLevel.slice(0, at).split('\n').length;
    const created = new Map();
    const rls = new Map();
    let offset = 0;
    for (const text of topLevel.split(';')) {
      const t = sqlTokens(text, offset);
      offset += text.length + 1;
      if (!t.length) continue;
      const made = createdTable(t);
      if (made && (made.schema ?? 'public') === 'public') created.set(made.table, t[0].at);
      if (!(isWord(t[0], 'ALTER') && isWord(t[1], 'TABLE'))) continue;
      let i = 2;
      if (isWord(t[i], 'IF') && isWord(t[i + 1], 'EXISTS')) i += 2;
      if (isWord(t[i], 'ONLY')) i += 1;
      const target = qualifiedName(t, i);
      if (!target) continue;
      const inPublic = (target.schema ?? 'public') === 'public';
      const name = `${target.schema ?? 'public'}.${shown(target.table)}`;
      for (const action of splitAtCommas(t.slice(target.next))) {
        if (!action.length) continue;
        const words = action.map((token) => token.word ?? token.name ?? token.punct).join(' ');
        if (inPublic && words === 'ENABLE ROW LEVEL SECURITY') rls.set(target.table, true);
        else if (inPublic && words === 'DISABLE ROW LEVEL SECURITY') {
          rls.set(target.table, false);
          problems.push(`${file}:${lineOf(action[0].at)} turns row security off on ${name}; a new file may not (DISABLE ROW LEVEL SECURITY)`);
        } else if (!inPublic && isWord(action[0], 'SET') && isWord(action[1], 'SCHEMA') && action[2]?.name === 'public' && action.length === 3) {
          problems.push(`${file}:${lineOf(action[0].at)} moves ${name} into public with SET SCHEMA; create it there with row security on instead`);
        } else if (inPublic && isWord(action[0], 'RENAME') && isWord(action[1], 'TO') && action[2]?.name !== undefined) {
          for (const map of [created, rls]) if (map.has(target.table)) { map.set(action[2].name, map.get(target.table)); map.delete(target.table); }
        }
      }
    }
    for (const [table, at] of created) {
      if (rls.get(table) === true) continue;
      problems.push(`${file}:${lineOf(at)} creates public.${shown(table)} without ALTER TABLE public.${shown(table)} ENABLE ROW LEVEL SECURITY in the same file`);
    }
  }
  return problems;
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
