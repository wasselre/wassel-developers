/**
 * Checks and applies the migration chain on one company database through a SQL runner
 * (`run(sql)` returns the last statement's rows). apply-chain.mjs binds it to the Management
 * API or prints the same statements for a connector; the tests bind it to a throwaway PGlite database.
 *
 * Nothing is applied before the checks pass, and the checks only read. A standalone first statement
 * binds the database to its own project; a live apply knows that ref, while a connector operator runs
 * --emit-bind only after checking the connector. Every plan write then requires that identity and the
 * exact ledger position. Each file runs in one transaction with its own record, behind a lock and a
 * guard that it is not recorded yet: a file is applied and recorded together or not at all, and a retry
 * after a lost answer never applies it twice.
 */
import { createHash } from 'node:crypto';
import { checkFiles, checkNewTablesRls, compareLedger, stripOuterTransaction } from './chain.mjs';
import {
  BUCKETS_SQL, CATALOGUE_SQL, CRON_SQL, PROBE_SQL, readFingerprint, summarize,
} from './fingerprint.mjs';

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;

export const readOnlySql = (sql) => `SET LOCAL transaction_read_only = on;\n${sql}`;

/** Every read runs in a read-only transaction, so a check can never write. */
export const readOnly = (run) => (sql) => run(readOnlySql(sql));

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

export const STATE_SQL = `SELECT to_regclass('fleet.applied') IS NOT NULL AS ledger,
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.deptype = 'e' AND e.classid = 'pg_class'::regclass AND e.objid = c.oid)) AS tables,
  to_regclass('fleet.identity') IS NOT NULL AS identity,
  to_regclass('fleet.moved_to') IS NOT NULL AS moved`;
export const APPLIED_SQL = 'SELECT file, sha256, applied_at FROM fleet.applied ORDER BY file';
export const IDENTITY_SQL = 'SELECT ref, bound_at FROM fleet.identity ORDER BY ref';

/** The exact reads checkCompany makes, in the order it makes them. */
export function checkStatements() {
  return [
    { id: 'state', purpose: 'Check for the migration ledger, existing public tables and project identity', readOnly: true, sql: readOnlySql(STATE_SQL) },
    { id: 'applied', purpose: 'Read the recorded migration files and hashes when the ledger exists', readOnly: true, sql: readOnlySql(APPLIED_SQL) },
    { id: 'identity', purpose: 'Read the bound project ref when the identity table exists', readOnly: true, sql: readOnlySql(IDENTITY_SQL) },
  ];
}

/** The same name-ordered "file sha256" lines hashed by the SQL plan guard. */
export function ledgerSnapshot(rows) {
  const ordered = [...rows].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  return {
    count: ordered.length,
    last: ordered.at(-1)?.file ?? null,
    digest: createHash('sha256').update(ordered.map((row) => `${row.file} ${row.sha256}`).join('\n'), 'utf8').digest('hex'),
  };
}

// A hosted copy left behind by a move carries fleet.moved_to (docs/fleet/google.md). Every way of releasing
// refuses it: the check stops, and every write's guard and the first bind raise fleet-retired.
const MOVED_STOP = 'this database is marked moved (fleet.moved_to): the company runs on its own stack now; release there';
const REFUSE_MOVED = `  IF to_regclass('fleet.moved_to') IS NOT NULL THEN
    RAISE EXCEPTION 'fleet-retired: this copy has moved (fleet.moved_to)';
  END IF;`;

/** Compares connector or database rows with the code, without needing a SQL runner. */
export function checkCompanyRows({ stateRows, appliedRows, chain, accepted = [], ref }) {
  // A new file that leaves a public table without row security stops every chain this runs (company and Control).
  const stops = [...checkFiles(chain), ...checkNewTablesRls(chain)];
  const [state] = stateRows;
  if (!state) throw new Error('The state query returned no row.');
  if (state.moved) stops.push(MOVED_STOP);
  if (!appliedRows.length && state.tables > 0) {
    stops.push(`the database has ${state.tables} tables but no record of its migrations: it was not built by this chain, or its record is lost`);
  }
  if (appliedRows.length && state.tables === 0) {
    stops.push(`the record says ${appliedRows.length} files are applied, but the database has no tables`);
  }
  const ledger = compareLedger({ chain, applied: appliedRows, accepted, ref });
  return { ...ledger, stops: [...stops, ...ledger.stops], newDatabase: !state.ledger && state.tables === 0 };
}

async function inspectCompany({ run, chain, accepted = [], ref }) {
  const read = readOnly(run);
  const stateRows = await read(STATE_SQL);
  const appliedRows = stateRows[0]?.ledger ? await read(APPLIED_SQL) : [];
  const identityRows = stateRows[0]?.identity ? await read(IDENTITY_SQL) : [];
  return { appliedRows, identityRows, check: checkCompanyRows({ stateRows, appliedRows, chain, accepted, ref }) };
}

/** What the company's record says, and every reason it must not be released to. Read-only. */
export async function checkCompany({ run, chain, accepted = [], ref }) {
  return (await inspectCompany({ run, chain, accepted, ref })).check;
}

const EMPTY_LEDGER_DIGEST = ledgerSnapshot([]).digest;
const matchesLedger = (expected) => `(actual_count = ${expected.count}
    AND actual_last = ${quote(expected.last ?? '')}
    AND actual_digest = ${quote(expected.digest)})`;

/** One transaction guard for the planned ledger position and bound project, sent before every write. */
function planGuard({ expected, ref, alternateExpected = null, recordedFile = null }) {
  const matches = alternateExpected
    ? `(${matchesLedger(expected)} OR ${matchesLedger(alternateExpected)})`
    : matchesLedger(expected);
  return `DO $fleetplan$
DECLARE
  actual_count integer := 0;
  actual_last text := '';
  actual_digest text := ${quote(EMPTY_LEDGER_DIGEST)};
  identity_count integer := 0;
  matching_identity integer := 0;
  already_recorded boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(7302, 1);
${REFUSE_MOVED}
${recordedFile ? `  IF to_regclass('fleet.applied') IS NOT NULL THEN
    EXECUTE $fleetrecorded$SELECT EXISTS (SELECT 1 FROM fleet.applied WHERE file = ${quote(recordedFile)})$fleetrecorded$
      INTO already_recorded;
    IF already_recorded THEN
      RAISE EXCEPTION 'fleet-already-recorded %', ${quote(recordedFile)};
    END IF;
  END IF;
` : ''}  IF to_regclass('fleet.applied') IS NOT NULL THEN
    EXECUTE $fleetledger$SELECT count(*)::int,
      COALESCE((SELECT file FROM fleet.applied ORDER BY file DESC LIMIT 1), ''),
      encode(sha256(convert_to(COALESCE(string_agg(file || ' ' || sha256, E'\\n' ORDER BY file), ''), 'UTF8')), 'hex')
      FROM fleet.applied$fleetledger$
      INTO actual_count, actual_last, actual_digest;
  END IF;
  IF NOT ${matches} THEN
    RAISE EXCEPTION 'fleet-plan-stale: expected % files ending %, found % ending %',
      ${expected.count}, COALESCE(${quote(expected.last ?? '')}, '-'),
      actual_count, COALESCE(NULLIF(actual_last, ''), '-');
  END IF;
  IF to_regclass('fleet.identity') IS NOT NULL THEN
    EXECUTE $fleetidentity$SELECT count(*)::int,
      count(*) FILTER (WHERE ref = ${quote(ref)})::int FROM fleet.identity$fleetidentity$
      INTO identity_count, matching_identity;
    IF identity_count <> matching_identity THEN
      RAISE EXCEPTION 'fleet-plan-wrong-project';
    END IF;
  END IF;
  IF identity_count = 0 THEN
    RAISE EXCEPTION 'fleet-plan-wrong-project';
  END IF;
END $fleetplan$;`;
}

function planWrite({ sql, ...guard }) {
  return `${planGuard(guard)}\n${sql}`;
}

/** The standalone first write binds a database whose connector project id was checked independently. */
export function identityBind({ ref }) {
  return `DO $fleetbind$
BEGIN
${REFUSE_MOVED}
  CREATE SCHEMA IF NOT EXISTS fleet;
  REVOKE ALL ON SCHEMA fleet FROM PUBLIC, anon, authenticated;
  CREATE TABLE IF NOT EXISTS fleet.identity (
    ref text PRIMARY KEY,
    bound_at timestamptz DEFAULT now()
  );
  IF EXISTS (SELECT 1 FROM fleet.identity WHERE ref <> ${quote(ref)}) THEN
    RAISE EXCEPTION 'fleet-plan-wrong-project';
  END IF;
  INSERT INTO fleet.identity(ref) VALUES (${quote(ref)}) ON CONFLICT (ref) DO NOTHING;
END $fleetbind$;`;
}

/** Ledger setup runs only after the standalone bind and the first plan guard. */
function ledgerWrite({ expected, ref }) {
  return `${planGuard({ expected, ref })}
${LEDGER_SQL}`;
}

/** One request: the plan guard, the file and its record. Bigger files are staged first (see stage()). */
export function guardedApply({ file, sha256, body, release, expected, ref }) {
  return `${planGuard({ expected, ref, recordedFile: file })}
${body}
;
INSERT INTO fleet.applied(file, sha256, release_id) VALUES (${quote(file)}, ${quote(sha256)}, ${quote(release)});
UPDATE fleet.releases SET files = array_append(files, ${quote(file)}) WHERE id = ${quote(release)};`;
}

/** The release-row statements are shared by a live apply and the printed connector plan. */
export function releaseInsert({ release, sha }) {
  return `INSERT INTO fleet.releases(id, sha) VALUES (${quote(release)}, ${sha ? quote(sha) : 'NULL'})
    ON CONFLICT (id) DO UPDATE SET result = 'running', finished_at = NULL`;
}

export function releaseFinish({ release, fingerprint }) {
  return `UPDATE fleet.releases SET result = 'applied', finished_at = now(), schema_digest = ${quote(fingerprint.digest)},
    detail = detail || ${quote(JSON.stringify({ counts: fingerprint.counts }))}::jsonb WHERE id = ${quote(release)}`;
}

const failureMessage = (error) => String(error).slice(0, 1500);

export function releaseFailure({ release, file, error }) {
  const message = failureMessage(error);
  return `UPDATE fleet.releases SET result = 'failed', finished_at = now(),
        detail = detail || ${quote(JSON.stringify({ failed: file, error: message }))}::jsonb WHERE id = ${quote(release)}`;
}

/** The API refuses large bodies, so a big file travels in parts to its own table and runs as one statement. */
export const MAX_REQUEST_BYTES = 900_000;
export const PART_CHARS = 350_000;

/** The staging requests and the body that executes them, without sending anything. */
export function stagedSql({ sql, table, partChars = PART_CHARS }) {
  const statements = [`CREATE TABLE ${table} (part integer PRIMARY KEY, fragment text NOT NULL)`];
  let part = 0;
  for (let at = 0; at < sql.length; at += partChars) {
    part += 1;
    statements.push(`INSERT INTO ${table} VALUES (${part}, $fleetpart$${sql.slice(at, at + partChars)}$fleetpart$)`);
  }
  return {
    statements,
    body: `DO $fleetrun$ BEGIN EXECUTE (SELECT string_agg(fragment, '' ORDER BY part) FROM ${table}); END $fleetrun$;\nDROP TABLE ${table}`,
    cleanup: `DROP TABLE IF EXISTS ${table}`,
  };
}

const randomPayloadTable = () => `fleet.payload_${Math.random().toString(36).slice(2, 10)}`;

/** Reproducible printed plans use the release and file, while live applies keep random table names. */
export const emittedPayloadTable = ({ release, file }) =>
  `fleet.payload_${createHash('sha256').update(`${release}\0${file}`).digest('hex').slice(0, 16)}`;

async function stage(run, sql, { partChars = PART_CHARS, expected, ref }) {
  const staged = stagedSql({ sql, table: randomPayloadTable(), partChars });
  for (const statement of staged.statements) await run(planWrite({ sql: statement, expected, ref }));
  return {
    body: staged.body,
    cleanup: (cleanupExpected, alternateExpected = null) => run(planWrite({
      sql: staged.cleanup, expected: cleanupExpected, alternateExpected, ref,
    })),
  };
}

const alreadyRecorded = (error) => /fleet-already-recorded/.test(String(error?.message ?? error));

async function applyFile({ run, entry, release, maxRequestBytes, partChars, appliedRows, ref }) {
  const expected = ledgerSnapshot(appliedRows);
  const sql = stripOuterTransaction(entry.sql);
  const staged = Buffer.byteLength(sql) > maxRequestBytes
    ? await stage(run, sql, { partChars, expected, ref })
    : null;
  let committed = false;
  try {
    await run(guardedApply({ file: entry.file, sha256: entry.sha256, body: staged ? staged.body : sql, release, expected, ref }));
    committed = true;
    return 'applied';
  } catch (error) {
    if (!alreadyRecorded(error)) throw error;
    // An earlier attempt committed (its answer was lost) or another run applied it meanwhile.
    const [row] = await readOnly(run)(`SELECT sha256 FROM fleet.applied WHERE file = ${quote(entry.file)}`);
    if (row?.sha256 !== entry.sha256) throw new Error(`${entry.file} was recorded meanwhile with a different hash`);
    committed = true;
    return 'recorded earlier';
  } finally {
    if (staged) {
      const cleanupExpected = committed ? ledgerSnapshot([...appliedRows, entry]) : expected;
      await staged.cleanup(cleanupExpected, committed ? expected : null).catch(() => { /* the guarded request already dropped it */ });
    }
  }
}

/** The read-only fingerprint queries and the row-based digest used by --emit-finish. */
export function fingerprintStatement() {
  const query = (id, purpose, sql) => ({ id, purpose, readOnly: true, sql: readOnlySql(sql) });
  return {
    id: 'fingerprint',
    purpose: 'Read the schema objects needed for the release fingerprint',
    readOnly: true,
    queries: [
      query('probe', 'Check which optional catalogues exist', PROBE_SQL),
      query('catalogue', 'Read the company schema objects', CATALOGUE_SQL),
      query('buckets', 'Read storage buckets when present', BUCKETS_SQL),
      query('cron', 'Read scheduled jobs when present', CRON_SQL),
    ],
  };
}

export function fingerprintFromRows({ probe, catalogue, buckets = [], cron = [] }) {
  const rows = [...catalogue];
  if (probe[0]?.buckets) rows.push(...buckets);
  if (probe[0]?.cron) rows.push(...cron);
  return summarize(rows);
}

/** Prints the same writes applyChain would send after the supplied check answers. */
export function emittedSql({
  ref, release, sha = null, chain, accepted = [], answers,
  maxRequestBytes = MAX_REQUEST_BYTES, partChars = PART_CHARS,
}) {
  const stateRows = answers.state;
  const appliedRows = stateRows[0]?.ledger ? answers.applied : [];
  const identityRows = stateRows[0]?.identity ? answers.identity ?? [] : [];
  const expectedLedger = ledgerSnapshot(appliedRows);
  const check = checkCompanyRows({ stateRows, appliedRows, chain, accepted, ref });
  const stops = [...check.stops];
  if (!identityRows.length) {
    stops.push(`this database is not bound; run --emit-bind first, after checking the connector's project id is ${ref}`);
  } else if (identityRows.some((row) => row.ref !== ref)) {
    stops.push(`this database is bound to another project, not ${ref}`);
  }
  if (stops.length) return { ref, expectedLedger, release, sha, ...check, stops, result: 'stopped', steps: [] };
  const steps = [
    { id: 'ledger', purpose: 'Create or update the fleet release tables', sql: ledgerWrite({ expected: expectedLedger, ref }) },
    { id: 'release', purpose: 'Start the release record', sql: planWrite({ sql: releaseInsert({ release, sha }), expected: expectedLedger, ref }) },
  ];
  const byFile = new Map(chain.map((entry) => [entry.file, entry]));
  const plannedRows = [...appliedRows];
  for (const file of check.pending) {
    const entry = byFile.get(file);
    const expected = ledgerSnapshot(plannedRows);
    const sql = stripOuterTransaction(entry.sql);
    const staged = Buffer.byteLength(sql) > maxRequestBytes
      ? stagedSql({ sql, table: emittedPayloadTable({ release, file }), partChars })
      : null;
    if (staged) {
      staged.statements.forEach((statement, index) => steps.push({
        id: index === 0 ? `stage:${file}:create` : `stage:${file}:part:${index}`,
        purpose: index === 0 ? 'Create the staging table for a large migration' : 'Stage one part of a large migration',
        file,
        sql: planWrite({ sql: statement, expected, ref }),
      }));
    }
    steps.push({
      id: `apply:${file}`,
      purpose: 'Apply and record one migration in a transaction',
      file,
      sql: guardedApply({ file, sha256: entry.sha256, body: staged ? staged.body : sql, release, expected, ref }),
    });
    plannedRows.push(entry);
    if (staged) steps.push({
      id: `cleanup:${file}`,
      purpose: 'Remove the staging table after the guarded request',
      file,
      sql: planWrite({
        sql: staged.cleanup, expected: ledgerSnapshot(plannedRows), alternateExpected: expected, ref,
      }),
    });
  }
  steps.push(fingerprintStatement());
  return { ref, expectedLedger, release, sha, ...check, steps };
}

/**
 * Checks, then applies what is pending. Stops with nothing applied when the checks fail; stops at
 * the first failing file otherwise, so a company is never left past a broken step. The release row
 * (fleet.releases) says which files this run applied and the schema's digest afterwards.
 */
export async function applyChain({
  run, chain, accepted = [], ref, release, sha = null, log = () => {},
  maxRequestBytes = MAX_REQUEST_BYTES, partChars = PART_CHARS,
}) {
  const { check, appliedRows } = await inspectCompany({ run, chain, accepted, ref });
  if (check.stops.length) return { ...check, result: 'stopped', appliedNow: [] };
  const expected = ledgerSnapshot(appliedRows);
  await run(identityBind({ ref }));
  await run(ledgerWrite({ expected, ref }));
  await run(planWrite({ sql: releaseInsert({ release, sha }), expected, ref }));
  const byFile = new Map(chain.map((entry) => [entry.file, entry]));
  const plannedRows = [...appliedRows];
  const appliedNow = [];
  for (const [index, file] of check.pending.entries()) {
    const started = Date.now();
    try {
      const entry = byFile.get(file);
      const outcome = await applyFile({
        run, entry, release, maxRequestBytes, partChars, appliedRows: plannedRows, ref,
      });
      plannedRows.push(entry);
      appliedNow.push(file);
      log(`ok ${file} ${((Date.now() - started) / 1000).toFixed(1)}s${outcome === 'applied' ? '' : ` (${outcome})`}`);
    } catch (error) {
      const message = failureMessage(error.message);
      // With the connection gone this fails too, and the row stays 'running' until the rerun finishes it.
      await run(releaseFailure({ release, file, error: message }))
        .catch((recordError) => log(`could not record the failure on the company: ${recordError.message}`));
      return { ...check, result: 'failed', failed: { file, position: index + 1, error: message }, appliedNow };
    }
  }
  const fingerprint = await readFingerprint(readOnly(run));
  await run(releaseFinish({ release, fingerprint }));
  return { ...check, result: 'applied', appliedNow, fingerprint };
}
