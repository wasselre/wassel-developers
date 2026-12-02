#!/usr/bin/env node
/**
 * The database tool for Claude sessions once a company runs on its own Supabase stack in Dammam
 * (docs/cloud-run.md). The Supabase connector cannot reach those servers; this can, through Google's
 * IAP tunnel, as the person signed in to gcloud.
 *
 *   node scripts/db.mjs "select count(*) from public.records"                     read (the default)
 *   node scripts/db.mjs --file query.sql --json
 *   node scripts/db.mjs --write --step <release>:<step> --ref <APP_PROJECT_REF> --confirm-target <project> --file change.sql
 *
 * The target comes from --target or DB_TOOL_TARGET (never the releases' FLEET_DB_TARGET, so a target
 * left in the shell by a release is not picked up): project/zone/server/secret[/user[/database[/port]]].
 *
 * Reading: only statements that read are accepted (SELECT, WITH, TABLE, VALUES, SHOW, EXPLAIN). They
 * run in one read-only transaction that is rolled back, each sent alone over the extended protocol,
 * where Postgres itself refuses a second statement, so a COMMIT can never be slipped in. For a third
 * wall, read as a role whose transactions are read-only by default (docs/cloud-run.md).
 *
 * Writing needs --write, --step <release>:<step>, --ref with the company's APP_PROJECT_REF, and
 * --confirm-target with the target's project typed again. Before anything is written the database must
 * prove it is that company (fleet.identity holds exactly that ref), and the target and identity are
 * printed and logged. The text then runs as one transaction, named in the database (application_name).
 *
 * Every run is appended to the log (.fleet/db-log/<date>.jsonl, or DB_TOOL_LOG) before it runs and
 * again with its outcome. The log holds the SQL as sent, never the password.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, describeTarget, parseTarget } from './fleet/lib/directDb.mjs';

const READ_START = /^(select|with|table|values|show|explain)\b/i;
const STEP = /^[a-z0-9][a-z0-9._-]{1,60}:[a-z0-9][a-z0-9._-]{1,60}$/;
const IDENT = /[A-Za-z0-9_$\u0080-￿]/;

/**
 * The SQL with comments and quoted text blanked, read as Postgres reads it: block comments nest,
 * and `$` inside an identifier (a$x$) is part of it, not a dollar quote.
 */
export function blankLiterals(sql) {
  let out = '';
  let i = 0;
  const blank = (end) => { out += sql.slice(i, end).replace(/[^\n]/g, ' '); i = end; };
  while (i < sql.length) {
    const rest = sql.slice(i);
    if (rest.startsWith('--')) { const end = sql.indexOf('\n', i); blank(end === -1 ? sql.length : end); continue; }
    if (rest.startsWith('/*')) {
      let depth = 0, j = i;
      while (j < sql.length) {
        if (sql.startsWith('/*', j)) { depth++; j += 2; } else if (sql.startsWith('*/', j)) { depth--; j += 2; if (depth === 0) break; } else j++;
      }
      blank(j);
      continue;
    }
    if (sql[i] === "'" || sql[i] === '"') {
      const quote = sql[i];
      let j = i + 1;
      while (j < sql.length) { if (sql[j] === quote) { if (sql[j + 1] === quote) { j += 2; continue; } j++; break; } j++; }
      blank(j);
      continue;
    }
    const dollar = rest.match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
    if (dollar && !(i > 0 && IDENT.test(sql[i - 1]))) {
      const close = sql.indexOf(dollar[0], i + dollar[0].length);
      blank(close === -1 ? sql.length : close + dollar[0].length);
      continue;
    }
    out += sql[i];
    i++;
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

/** Throws unless every statement only reads; returns them. */
export function assertReadOnly(sql) {
  const parts = statements(sql);
  if (!parts.length) throw new Error('No SQL statement given.');
  for (const part of parts) {
    if (!READ_START.test(part.bare)) throw new Error(`Read-only: "${part.bare.split(/\s+/)[0]}" is not a reading statement. Writing needs --write (see the header of scripts/db.mjs).`);
  }
  return parts;
}

export function logLine(path, entry) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(entry)}\n`);
}

function parseArgs(args) {
  const valued = new Set(['--target', '--file', '--step', '--timeout', '--ref', '--confirm-target']);
  const flag = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
  const sqlArgs = args.filter((arg, i) => !arg.startsWith('--') && !valued.has(args[i - 1]));
  return { target: flag('target'), file: flag('file'), step: flag('step'), timeout: flag('timeout'), ref: flag('ref'), confirm: flag('confirm-target'),
    write: args.includes('--write'), json: args.includes('--json'), sql: sqlArgs.join(' ') };
}

export async function main(args = process.argv.slice(2), { env = process.env, connectFn = connect, out = console.log, error = console.error,
  readStdin = () => readFileSync(0, 'utf8'), now = () => new Date(), root = resolve(dirname(fileURLToPath(import.meta.url)), '..') } = {}) {
  const opts = parseArgs(args);
  const sql = opts.file ? readFileSync(opts.file, 'utf8') : opts.sql || readStdin();
  let target;
  try { target = parseTarget(opts.target ?? env.DB_TOOL_TARGET); } catch (cause) { error(`${cause.message} Set DB_TOOL_TARGET or pass --target.`); return 2; }
  let parts;
  if (opts.write) {
    if (!STEP.test(opts.step ?? '')) { error('Writing needs --step <release>:<step>, such as switch-1:backfill.'); return 2; }
    if (!/^[a-z0-9]{20}$/.test(opts.ref ?? '')) { error('Writing needs --ref <the company\'s APP_PROJECT_REF>; the database must prove it is that company.'); return 2; }
    if (opts.confirm !== target.project) { error(`Writing needs --confirm-target ${target.project}: type the target's project again.`); return 2; }
    parts = statements(sql);
    if (!parts.length) { error('No SQL statement given.'); return 2; }
  } else {
    if (opts.step || opts.ref || opts.confirm) { error('--step, --ref and --confirm-target are for writing: add --write, or drop them to read.'); return 2; }
    try { parts = assertReadOnly(sql); } catch (cause) { error(cause.message); return 2; }
  }

  const log = env.DB_TOOL_LOG ?? join(root, '.fleet', 'db-log', `${now().toISOString().slice(0, 10)}.jsonl`);
  const id = `${now().toISOString()}-${Math.random().toString(36).slice(2, 8)}`;
  const base = { id, target: describeTarget(target), mode: opts.write ? 'write' : 'read', step: opts.step ?? null, ref: opts.ref ?? null, user: env.USERNAME ?? env.USER ?? null };
  logLine(log, { ...base, at: now().toISOString(), event: 'start', sql });

  const started = Date.now();
  let db;
  try {
    db = await connectFn(target, {
      readOnly: !opts.write, application: opts.write ? `wassel-db-tool:${opts.step}` : 'wassel-db-tool:read', env,
      statementTimeoutMs: Number(opts.timeout ?? (opts.write ? 0 : 60_000)), expectRef: opts.write ? opts.ref : null,
    });
    const identity = await db.identity();
    error(`${opts.write ? 'WRITING to' : 'reading'} ${describeTarget(target)}, bound to ${identity.length ? identity.join(', ') : 'no company'}`);
    let answers;
    if (opts.write) {
      answers = await db.query(sql);
    } else {
      answers = [];
      await db.one('BEGIN TRANSACTION READ ONLY');
      try { for (const part of parts) answers.push(await db.one(part.text)); } finally { await db.one('ROLLBACK').catch(() => {}); }
    }
    logLine(log, { ...base, at: now().toISOString(), event: 'done', ms: Date.now() - started, identity, statements: answers.map((r) => ({ command: r.command, rowCount: r.rowCount })) });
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
