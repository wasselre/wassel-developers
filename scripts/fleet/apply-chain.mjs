#!/usr/bin/env node
/**
 * Applies supabase/migrations to one company database, in order, and records each file.
 *
 *   node scripts/fleet/apply-chain.mjs --ref <project ref> [--dry-run]
 *
 * Stops at the first failure, so a company is never left past a broken step. Files already
 * recorded in fleet.applied are skipped, which makes a rerun or a later release safe.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSql, stripOuterTransaction } from './lib/supabase.mjs';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
const ref = flag('ref');
const dryRun = args.includes('--dry-run');
if (!ref) { console.error('Pass --ref <project ref>.'); process.exit(2); }

const DIR = 'supabase/migrations';
const LEDGER = `
  CREATE SCHEMA IF NOT EXISTS fleet;
  REVOKE ALL ON SCHEMA fleet FROM PUBLIC, anon, authenticated;
  CREATE TABLE IF NOT EXISTS fleet.applied (
    file text PRIMARY KEY,
    sha256 text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  );`;

const quote = (value) => `'${value.replaceAll("'", "''")}'`;

/** The API refuses large bodies, so a big file travels in parts and runs as one statement. */
const MAX_REQUEST_BYTES = 900_000;
const PART_CHARS = 350_000;

async function runLarge(sql) {
  await runSql(ref, `
    CREATE TABLE IF NOT EXISTS fleet.payload (part integer PRIMARY KEY, fragment text NOT NULL);
    TRUNCATE fleet.payload;`);
  let part = 0;
  for (let at = 0; at < sql.length; at += PART_CHARS) {
    part += 1;
    const fragment = sql.slice(at, at + PART_CHARS);
    await runSql(ref, `INSERT INTO fleet.payload VALUES (${part}, $fleetpart$${fragment}$fleetpart$)`);
  }
  await runSql(ref, `DO $fleetrun$ BEGIN
    EXECUTE (SELECT string_agg(fragment, '' ORDER BY part) FROM fleet.payload);
  END $fleetrun$;`);
  await runSql(ref, 'DROP TABLE fleet.payload');
}

const apply = (sql) => (Buffer.byteLength(sql) > MAX_REQUEST_BYTES ? runLarge(sql) : runSql(ref, sql));

async function main() {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  await runSql(ref, LEDGER);
  const rows = await runSql(ref, 'SELECT file FROM fleet.applied');
  const done = new Set(rows.map((row) => row.file));
  const pending = files.filter((f) => !done.has(f));
  console.log(`${files.length} files, ${done.size} applied, ${pending.length} pending`);
  if (dryRun) { pending.forEach((f) => console.log(`would apply ${f}`)); return; }
  for (const [index, file] of pending.entries()) {
    const sql = readFileSync(join(DIR, file), 'utf8');
    const hash = createHash('sha256').update(sql).digest('hex');
    const started = Date.now();
    try {
      await apply(stripOuterTransaction(sql));
      await runSql(ref, `INSERT INTO fleet.applied(file, sha256) VALUES (${quote(file)}, ${quote(hash)})`);
    } catch (error) {
      console.error(`FAILED ${file} (${index + 1}/${pending.length})\n${error.message}`);
      process.exit(1);
    }
    console.log(`ok ${file} ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }
  console.log('chain complete');
}

main().catch((error) => { console.error(error.message); process.exit(1); });
