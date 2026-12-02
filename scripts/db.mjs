#!/usr/bin/env node
/**
 * The database tool for Claude sessions once a company runs on its own Supabase stack in Dammam
 * (docs/cloud-run.md). The Supabase connector cannot reach those servers; this can, through Google's
 * IAP tunnel, as the person signed in to gcloud.
 *
 *   node scripts/db.mjs "select count(*) from public.records"          read (the default)
 *   node scripts/db.mjs --file query.sql --json
 *   node scripts/db.mjs --write --step <release step> --file change.sql  write, inside one named release step
 *
 * The target (which company's database) comes from FLEET_DB_TARGET or --target:
 *   project/zone/instance/secret[/user[/database[/port]]]      (lib/directDb.mjs; me-central2 only)
 *
 * Reading is the default and is enforced twice: only statements that read are accepted (SELECT, WITH,
 * TABLE, VALUES, SHOW, EXPLAIN), and they run in one read-only transaction that is rolled back, on a
 * session whose transactions are read-only. Connect as a read-only database role for a third wall.
 * Writing needs --write and --step <name>: the text runs as one transaction, named in the database
 * (application_name) and in the log. Every statement, read or write, is appended to the log
 * (.fleet/db-log/<date>.jsonl, or DB_TOOL_LOG) before it runs and again with its outcome. The log
 * never holds the password; it holds the SQL as sent.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, describeTarget, parseTarget } from './fleet/lib/directDb.mjs';

const READ_START = /^(select|with|table|values|show|explain)\b/i;
const STEP = /^[a-z0-9][a-z0-9._:-]{2,80}$/;

/** The SQL with comments and quoted text blanked, so keywords and semicolons inside them count for nothing. */
export function blankLiterals(sql) {
  let out = '';
  for (let i = 0; i < sql.length;) {
    const rest = sql.slice(i);
    const dollar = rest.match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
    let end = -1;
    if (rest.startsWith('--')) end = sql.indexOf('\n', i) === -1 ? sql.length : sql.indexOf('\n', i);
    else if (rest.startsWith('/*')) end = sql.indexOf('*/', i + 2) === -1 ? sql.length : sql.indexOf('*/', i + 2) + 2;
    else if (sql[i] === "'" || sql[i] === '"') {
      const quote = sql[i];
      let j = i + 1;
      while (j < sql.length && !(sql[j] === quote && sql[j + 1] !== quote)) j += sql[j] === quote ? 2 : 1;
      end = Math.min(j + 1, sql.length);
    } else if (dollar) {
      const close = sql.indexOf(dollar[0], i + dollar[0].length);
      end = close === -1 ? sql.length : close + dollar[0].length;
    }
    if (end === -1) { out += sql[i]; i += 1; } else { out += ' '.repeat(end - i); i = end; }
  }
  return out;
}

/** The statements of a SQL text, split on semicolons outside comments and quotes. */
export function statements(sql) {
  const blank = blankLiterals(sql);
  const parts = [];
  let start = 0;
  for (let i = 0; i <= blank.length; i++) {
    if (i === blank.length || blank[i] === ';') {
      if (blank.slice(start, i).trim()) parts.push({ text: sql.slice(start, i).trim(), bare: blank.slice(start, i).trim() });
      start = i + 1;
    }
  }
  return parts;
}

/** Throws unless every statement only reads. */
export function assertReadOnly(sql) {
  const parts = statements(sql);
  if (!parts.length) throw new Error('No SQL statement given.');
  for (const part of parts) {
    if (!READ_START.test(part.bare)) throw new Error(`Read-only: "${part.bare.split(/\s+/)[0]}" is not a reading statement. Writing needs --write --step <release step>.`);
  }
  return parts;
}

export function logLine(path, entry) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(entry)}\n`);
}

function parseArgs(args) {
  const flag = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
  const valued = new Set(['--target', '--file', '--step', '--timeout']);
  const sqlArgs = args.filter((arg, i) => !arg.startsWith('--') && !valued.has(args[i - 1]));
  return { target: flag('target'), file: flag('file'), step: flag('step'), timeout: flag('timeout'), write: args.includes('--write'), json: args.includes('--json'), sql: sqlArgs.join(' ') };
}

export async function main(args = process.argv.slice(2), { env = process.env, connectFn = connect, out = console.log, error = console.error,
  readStdin = () => readFileSync(0, 'utf8'), now = () => new Date(), root = resolve(dirname(fileURLToPath(import.meta.url)), '..') } = {}) {
  const opts = parseArgs(args);
  const sql = opts.file ? readFileSync(opts.file, 'utf8') : opts.sql || readStdin();
  let target;
  try { target = parseTarget(opts.target ?? env.FLEET_DB_TARGET); } catch (cause) { error(`${cause.message} Set FLEET_DB_TARGET or pass --target.`); return 2; }
  if (opts.write && !STEP.test(opts.step ?? '')) { error('Writing needs --step <release step>: lowercase letters, digits, . _ : -'); return 2; }
  if (!opts.write && opts.step) { error('--step names a release step that writes: add --write, or drop --step to read.'); return 2; }
  try { if (!opts.write) assertReadOnly(sql); else if (!statements(sql).length) throw new Error('No SQL statement given.'); } catch (cause) { error(cause.message); return 2; }

  const log = env.DB_TOOL_LOG ?? join(root, '.fleet', 'db-log', `${now().toISOString().slice(0, 10)}.jsonl`);
  const id = `${now().toISOString()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = { id, target: describeTarget(target), mode: opts.write ? 'write' : 'read', step: opts.step ?? null, user: env.USERNAME ?? env.USER ?? null };
  logLine(log, { ...base, at: now().toISOString(), event: 'start', sql });

  const started = Date.now();
  let db;
  try {
    db = await connectFn(target, { readOnly: !opts.write, application: opts.write ? `wassel-db-tool:${opts.step}` : 'wassel-db-tool:read',
      env, statementTimeoutMs: Number(opts.timeout ?? (opts.write ? 0 : 60_000)) });
    const results = opts.write ? await db.query(sql) : await db.query(`BEGIN TRANSACTION READ ONLY;\n${sql};\nROLLBACK;`);
    const answers = opts.write ? results : results.slice(1, -1);
    logLine(log, { ...base, at: now().toISOString(), event: 'done', ms: Date.now() - started, statements: answers.map((r) => ({ command: r.command, rowCount: r.rowCount })) });
    const last = answers[answers.length - 1]?.rows ?? [];
    if (opts.json) out(JSON.stringify(answers.length > 1 ? answers.map((r) => r.rows) : last));
    else if (last.length) console.table(last);
    else out(`${answers.map((r) => `${r.command} ${r.rowCount ?? ''}`.trim()).join('; ')}`);
    error(`logged to ${log}`);
    return 0;
  } catch (cause) {
    logLine(log, { ...base, at: now().toISOString(), event: 'failed', ms: Date.now() - started, error: String(cause.message).slice(0, 2000) });
    error(cause.message);
    return 1;
  } finally {
    await db?.close().catch(() => {});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
