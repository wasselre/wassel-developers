/**
 * Checks and applies the migration chain on one company database through a SQL runner
 * (`run(sql)` returns the last statement's rows). apply-chain.mjs binds it to the Management
 * API; the tests bind it to a throwaway PGlite database.
 *
 * Nothing is applied before the checks pass, and the checks only read. Each file then runs in
 * one transaction with its own record, behind a lock and a guard that it is not recorded yet:
 * a file is applied and recorded together or not at all, and sending a file again (a retry
 * after a lost answer, or a rerun after an interruption) never applies it twice.
 */
import { checkFiles, compareLedger, stripOuterTransaction } from './chain.mjs';
import { readFingerprint } from './fingerprint.mjs';

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;

/** Every read runs in a read-only transaction, so a check can never write. */
export const readOnly = (run) => (sql) => run(`SET LOCAL transaction_read_only = on;\n${sql}`);

export const LEDGER_SQL = `
  CREATE SCHEMA IF NOT EXISTS fleet;
  REVOKE ALL ON SCHEMA fleet FROM PUBLIC, anon, authenticated;
  CREATE TABLE IF NOT EXISTS fleet.applied (
    file text PRIMARY KEY,
    sha256 text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE fleet.applied ADD COLUMN IF NOT EXISTS release_id text;
  CREATE TABLE IF NOT EXISTS fleet.releases (
    id text PRIMARY KEY,
    sha text,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    result text NOT NULL DEFAULT 'running' CHECK (result IN ('running', 'applied', 'failed')),
    files text[] NOT NULL DEFAULT '{}',
    schema_digest text,
    detail jsonb NOT NULL DEFAULT '{}'
  );`;

const STATE_SQL = `SELECT to_regclass('fleet.applied') IS NOT NULL AS ledger,
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.deptype = 'e' AND e.classid = 'pg_class'::regclass AND e.objid = c.oid)) AS tables`;

/** What the company's record says, and every reason it must not be released to. Read-only. */
export async function checkCompany({ run, chain, accepted = [], ref }) {
  const read = readOnly(run);
  const stops = checkFiles(chain);
  const [state] = await read(STATE_SQL);
  const applied = state.ledger ? await read('SELECT file, sha256, applied_at FROM fleet.applied ORDER BY file') : [];
  if (!applied.length && state.tables > 0) {
    stops.push(`the database has ${state.tables} tables but no record of its migrations: it was not built by this chain, or its record is lost`);
  }
  if (applied.length && state.tables === 0) {
    stops.push(`the record says ${applied.length} files are applied, but the database has no tables`);
  }
  const ledger = compareLedger({ chain, applied, accepted, ref });
  return { ...ledger, stops: [...stops, ...ledger.stops], newDatabase: !state.ledger && state.tables === 0 };
}

/** One request: the lock, the guard, the file and its record. Bigger files are staged first (see stage()). */
export function guardedApply({ file, sha256, body, release }) {
  return `SELECT pg_advisory_xact_lock(7302, 1);
DO $fleetguard$ BEGIN
  IF EXISTS (SELECT 1 FROM fleet.applied WHERE file = ${quote(file)}) THEN
    RAISE EXCEPTION 'fleet-already-recorded %', ${quote(file)};
  END IF;
END $fleetguard$;
${body}
;
INSERT INTO fleet.applied(file, sha256, release_id) VALUES (${quote(file)}, ${quote(sha256)}, ${quote(release)});
UPDATE fleet.releases SET files = array_append(files, ${quote(file)}) WHERE id = ${quote(release)};`;
}

/** The API refuses large bodies, so a big file travels in parts to its own table and runs as one statement. */
const MAX_REQUEST_BYTES = 900_000;
const PART_CHARS = 350_000;

async function stage(run, sql) {
  const table = `fleet.payload_${Math.random().toString(36).slice(2, 10)}`;
  await run(`CREATE TABLE ${table} (part integer PRIMARY KEY, fragment text NOT NULL)`);
  let part = 0;
  for (let at = 0; at < sql.length; at += PART_CHARS) {
    part += 1;
    await run(`INSERT INTO ${table} VALUES (${part}, $fleetpart$${sql.slice(at, at + PART_CHARS)}$fleetpart$)`);
  }
  return {
    body: `DO $fleetrun$ BEGIN EXECUTE (SELECT string_agg(fragment, '' ORDER BY part) FROM ${table}); END $fleetrun$;\nDROP TABLE ${table}`,
    cleanup: () => run(`DROP TABLE IF EXISTS ${table}`),
  };
}

const alreadyRecorded = (error) => /fleet-already-recorded/.test(String(error?.message ?? error));

async function applyFile({ run, entry, release }) {
  const sql = stripOuterTransaction(entry.sql);
  const staged = Buffer.byteLength(sql) > MAX_REQUEST_BYTES ? await stage(run, sql) : null;
  try {
    await run(guardedApply({ file: entry.file, sha256: entry.sha256, body: staged ? staged.body : sql, release }));
    return 'applied';
  } catch (error) {
    if (!alreadyRecorded(error)) throw error;
    // An earlier attempt committed (its answer was lost) or another run applied it meanwhile.
    const [row] = await readOnly(run)(`SELECT sha256 FROM fleet.applied WHERE file = ${quote(entry.file)}`);
    if (row?.sha256 !== entry.sha256) throw new Error(`${entry.file} was recorded meanwhile with a different hash`);
    return 'recorded earlier';
  } finally {
    await staged?.cleanup().catch(() => { /* the guarded request already dropped it */ });
  }
}

/**
 * Checks, then applies what is pending. Stops with nothing applied when the checks fail; stops at
 * the first failing file otherwise, so a company is never left past a broken step. The release row
 * (fleet.releases) says which files this run applied and the schema's digest afterwards.
 */
export async function applyChain({ run, chain, accepted = [], ref, release, sha = null, log = () => {} }) {
  const check = await checkCompany({ run, chain, accepted, ref });
  if (check.stops.length) return { ...check, result: 'stopped', appliedNow: [] };
  await run(LEDGER_SQL);
  await run(`INSERT INTO fleet.releases(id, sha) VALUES (${quote(release)}, ${sha ? quote(sha) : 'NULL'})
    ON CONFLICT (id) DO UPDATE SET result = 'running', finished_at = NULL`);
  const byFile = new Map(chain.map((entry) => [entry.file, entry]));
  const appliedNow = [];
  for (const [index, file] of check.pending.entries()) {
    const started = Date.now();
    try {
      const outcome = await applyFile({ run, entry: byFile.get(file), release });
      appliedNow.push(file);
      log(`ok ${file} ${((Date.now() - started) / 1000).toFixed(1)}s${outcome === 'applied' ? '' : ` (${outcome})`}`);
    } catch (error) {
      const message = String(error.message).slice(0, 1500);
      // With the connection gone this fails too, and the row stays 'running' until the rerun finishes it.
      await run(`UPDATE fleet.releases SET result = 'failed', finished_at = now(),
        detail = detail || ${quote(JSON.stringify({ failed: file, error: message }))}::jsonb WHERE id = ${quote(release)}`)
        .catch((recordError) => log(`could not record the failure on the company: ${recordError.message}`));
      return { ...check, result: 'failed', failed: { file, position: index + 1, error: message }, appliedNow };
    }
  }
  const fingerprint = await readFingerprint(readOnly(run));
  await run(`UPDATE fleet.releases SET result = 'applied', finished_at = now(), schema_digest = ${quote(fingerprint.digest)},
    detail = detail || ${quote(JSON.stringify({ counts: fingerprint.counts }))}::jsonb WHERE id = ${quote(release)}`);
  return { ...check, result: 'applied', appliedNow, fingerprint };
}
