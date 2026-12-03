#!/usr/bin/env node
/**
 * Copies Control's data between its two homes while Control moves from hosted Supabase (OLD) to its own
 * Supabase stack in Dammam (NEW). Both are the same project: fleet.identity holds CONTROL_REF on each.
 *
 *   node scripts/fleet/control-copy.mjs forward --since <ISO time> [--apply]
 *   node scripts/fleet/control-copy.mjs back [--apply --confirm-old <Control's ref>]
 *
 * forward (OLD → NEW, hourly from a timer): what the public website still writes into OLD. Job applications
 * with their upload rows and their files (bucket hq-applications), and website meeting requests. A row
 * missing on NEW is inserted; a row already on NEW is never changed, and a request HQ deleted on NEW (its
 * audit row says so) is not brought back. Then the alarm: any audit row on OLD after --since (the cutover)
 * not written by the website, or any hq_dev_* row created or changed on OLD after it, is printed and the
 * exit code is 3; so is an application held back because its job is not on NEW.
 *
 * back (NEW → OLD), the way back: every public table but BACK_SKIP, in foreign-key order, the sign-ins
 * (auth.users, auth.identities, auth.mfa_factors) and the files in hq-dev and hq-applications. A row
 * missing on OLD is inserted; a row on both is updated only when NEW's copy is newer (newerRule); nothing
 * is deleted. Writing needs --apply --confirm-old with Control's ref typed again.
 *
 * Both modes print their plan as JSON and change nothing without --apply. Before any data is read, both
 * databases must prove they are Control (fleet.identity) and two different databases. The rows go in one
 * transaction on the database being written; a failure rolls it back. Files go first (S3 protocol), so a
 * row never arrives before its file; a file copied by a run that then fails stays, and is not copied
 * again. The summary holds counts only: never row contents, keys or connection strings.
 *
 * Environment (filled from Secret Manager by the caller; values are never printed):
 *   CONTROL_OLD_DB_URL, CONTROL_NEW_DB_URL          Postgres connection strings (direct or session pooler)
 *   CONTROL_OLD_S3_ENDPOINT, CONTROL_OLD_S3_REGION, CONTROL_OLD_S3_KEY_ID, CONTROL_OLD_S3_SECRET
 *   CONTROL_NEW_S3_ENDPOINT, CONTROL_NEW_S3_REGION, CONTROL_NEW_S3_KEY_ID, CONTROL_NEW_S3_SECRET
 *                                                   the stacks' S3 storage addresses (…/storage/v1/s3) and
 *                                                   keys; needed with --apply only
 *
 * Exit codes: 0 done, 1 failed (database writes rolled back), 2 refused (usage, identity, schema), 3 alarm.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { checkIdentity, IDENTITY_EXISTS_SQL, IDENTITY_SQL } from './lib/directDb.mjs';
import { sha256, signAwsRequest } from './lib/outsideBackup.mjs';

/** Control's project ref (wd-control). scripts/jobs/review-binding.json names the same one; a test keeps them equal. */
export const CONTROL_REF = 'kaosxpbflwxggptcfwyr';

/** What the website writes into OLD, parents first: an application's upload row before the application. */
export const FORWARD_TABLES = ['hq_job_uploads', 'hq_applications', 'hq_website_requests'];

/**
 * Public tables the way back leaves alone, and why. Everything else in public is copied.
 * control_settings holds each stack's own switches and timers (the monitor schedule, the line-service
 * timers, the website intake secret's hash, backups on or off): they describe the database they sit in,
 * not work done in HQ, and OLD must keep its own when it takes over again.
 */
export const BACK_SKIP = Object.freeze({
  control_settings: "each stack's own switches and timers; OLD keeps its own",
});

/** Sign-ins copied back, users first (the other two point at auth.users). */
export const AUTH_TABLES = ['users', 'identities', 'mfa_factors'];
export const BACK_BUCKETS = ['hq-dev', 'hq-applications'];
export const FORWARD_BUCKET = 'hq-applications';

export const DB_ENV = ['CONTROL_OLD_DB_URL', 'CONTROL_NEW_DB_URL'];
export const S3_ENV = ['OLD', 'NEW'].flatMap((side) => ['ENDPOINT', 'REGION', 'KEY_ID', 'SECRET'].map((part) => `CONTROL_${side}_S3_${part}`));

const USAGE = `Usage:
  node scripts/fleet/control-copy.mjs forward --since <ISO time with zone> [--apply]
  node scripts/fleet/control-copy.mjs back [--apply --confirm-old <Control's ref>]`;

/** A refusal: nothing was written, and the caller must change something first (exit 2). */
export class Refusal extends Error {}

export const ident = (name) => `"${String(name).replaceAll('"', '""')}"`;
export const qualified = (schema, table) => `${ident(schema)}.${ident(table)}`;
const literal = (text) => `'${String(text).replaceAll("'", "''")}'`;
const parsed = (value) => (typeof value === 'string' ? JSON.parse(value) : value);
const rowsOf = async (db, text, params) => (await db.query(text, params)).rows;
const chunked = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

// ---- Pure parts: the newer rule, the plan, the order and the SQL.

const INTEGER = new Set(['smallint', 'integer', 'bigint']);
const TIME = new Set(['timestamp with time zone', 'timestamp without time zone']);

/**
 * When a row on both sides may be overwritten (back only): by `version` when both tables have an integer
 * one, else by `updated_at`; otherwise never. The stamps are integer strings (a version, or microseconds
 * since 1970), so the comparison is exact. A missing stamp is never newer.
 */
export function newerRule(source, target) {
  const has = (table, name, types) => table.columns.some((column) => column.name === name && types.has(column.type));
  if (has(source, 'version', INTEGER) && has(target, 'version', INTEGER)) return 'version';
  if (has(source, 'updated_at', TIME) && has(target, 'updated_at', TIME)) return 'updated_at';
  return null;
}

export function isNewer(sourceStamp, targetStamp) {
  if (sourceStamp == null || targetStamp == null) return false;
  return BigInt(sourceStamp) > BigInt(targetStamp);
}

/**
 * Compares one table's rows ({ key, hash, stamp }) on both sides. Missing on the target: insert. On both
 * with other contents: update when `updates` and the source is newer, else counted as `differ` and left.
 */
export function planRows(sourceRows, targetRows, { updates = false } = {}) {
  const target = new Map(targetRows.map((row) => [row.key, row]));
  const plan = { insert: [], update: [], differ: 0, same: 0 };
  for (const row of sourceRows) {
    const there = target.get(row.key);
    if (!there) plan.insert.push(row.key);
    else if (row.hash === there.hash) plan.same += 1;
    else if (updates && isNewer(row.stamp, there.stamp)) plan.update.push(row.key);
    else plan.differ += 1;
  }
  plan.insert.sort();
  plan.update.sort();
  return plan;
}

/** Storage objects ({ name, … }) on the source, kept by `keep`, that the target does not have. */
export function planObjects(sourceObjects, targetObjects, keep = () => true) {
  const there = new Set(targetObjects.map((object) => object.name));
  return sourceObjects.filter((object) => keep(object) && !there.has(object.name));
}

/**
 * Tables in foreign-key order, parents first; ties by name. A table's references to itself are left out
 * (its rows go in together). Tables that reference each other in a cycle cannot all come after their
 * parents: such a group goes in name order, and every reference that then points forward is listed in
 * `cycles`. The way back runs with triggers off (session_replication_role = replica), which also skips
 * foreign-key checks, so a cycle cannot fail the copy; the list says where order alone did not hold.
 */
export function topoOrder(tables, edges) {
  const names = [...new Set(tables)].sort();
  const known = new Set(names);
  const parents = new Map(names.map((name) => [name, new Set()]));
  const constraintOf = new Map();
  for (const { child, parent, name } of edges) {
    if (!known.has(child) || !known.has(parent) || child === parent) continue;
    parents.get(child).add(parent);
    if (!constraintOf.has(`${child}\0${parent}`)) constraintOf.set(`${child}\0${parent}`, name ?? null);
  }
  // Strongly connected components (Tarjan), visiting names and parents in name order.
  let index = 0;
  const indexOf = new Map(), low = new Map(), stack = [], onStack = new Set(), groupOf = new Map(), groups = [];
  const visit = (name) => {
    indexOf.set(name, index); low.set(name, index); index += 1;
    stack.push(name); onStack.add(name);
    for (const parent of [...parents.get(name)].sort()) {
      if (!indexOf.has(parent)) { visit(parent); low.set(name, Math.min(low.get(name), low.get(parent))); }
      else if (onStack.has(parent)) low.set(name, Math.min(low.get(name), indexOf.get(parent)));
    }
    if (low.get(name) === indexOf.get(name)) {
      const group = [];
      let member;
      do { member = stack.pop(); onStack.delete(member); group.push(member); groupOf.set(member, groups.length); } while (member !== name);
      groups.push(group.sort());
    }
  };
  for (const name of names) if (!indexOf.has(name)) visit(name);
  // The groups in order: a group is ready once every group it references is placed; ties by first name.
  const order = [], cycles = [], placed = new Set();
  const needs = groups.map((group) => new Set(group.flatMap((name) => [...parents.get(name)].map((p) => groupOf.get(p)))));
  groups.forEach((group, i) => needs[i].delete(i));
  while (placed.size < groups.length) {
    const ready = groups.map((group, i) => i).filter((i) => !placed.has(i) && [...needs[i]].every((n) => placed.has(n)))
      .sort((a, b) => (groups[a][0] < groups[b][0] ? -1 : 1));
    const next = ready[0];
    placed.add(next);
    const group = groups[next];
    order.push(...group);
    if (group.length > 1) {
      for (const child of group) {
        for (const parent of [...parents.get(child)].sort()) {
          if (group.includes(parent) && group.indexOf(parent) > group.indexOf(child)) {
            cycles.push({ table: child, before: parent, constraint: constraintOf.get(`${child}\0${parent}`) });
          }
        }
      }
    }
  }
  return { order, cycles };
}

/**
 * How one table is copied, from both sides' catalogue entries: the key, the columns written (stored
 * columns both sides have; generated ones are computed by the target), the columns an update may set
 * (no key, no GENERATED ALWAYS identity), the newer rule and the sequences behind its columns. `drift`
 * when the target cannot take the source's rows as they are: a lost column would drop data.
 */
export function tableShape(source, target) {
  const label = `${source.schema}.${source.name}`;
  if (!target) return { label, drift: `${label} is missing on the target` };
  if (!source.key.length) return { label, skip: 'no primary key' };
  if (source.key.join(',') !== target.key.join(',')) return { label, drift: `${label} has another primary key on the target` };
  const stored = (table) => table.columns.filter((column) => !column.generated).map((column) => column.name);
  const targetAll = new Set(target.columns.map((column) => column.name));
  const lost = stored(source).filter((name) => !targetAll.has(name));
  if (lost.length) return { label, drift: `${label}: ${lost.join(', ')} not on the target` };
  const sourceStored = new Set(stored(source));
  const columns = stored(target).filter((name) => sourceStored.has(name));
  const targetColumn = (name) => target.columns.find((column) => column.name === name);
  const updatable = columns.filter((name) => !target.key.includes(name) && targetColumn(name).identity !== 'a');
  const sequences = target.columns.filter((column) => column.sequence && INTEGER.has(column.type)).map((column) => ({
    schema: target.schema, table: target.name, column: column.name, sequence: column.sequence,
    sourceSequence: source.columns.find((other) => other.name === column.name)?.sequence ?? null,
  }));
  return { label, schema: target.schema, table: target.name, key: target.key, columns, updatable, rule: newerRule(source, target), sequences };
}

const stampSql = (rule) => (rule === 'version' ? 'copy_row."version"::text'
  : rule === 'updated_at' ? '(extract(epoch FROM copy_row."updated_at") * 1000000)::bigint::text' : 'NULL::text');

/** One table's key, content hash and newer stamp per row (plus `extra` columns as text). Read on both sides. */
export function keysSql({ schema, table, key, rule = null, extra = [] }) {
  const keyJson = `jsonb_build_object(${key.map((name) => `${literal(name)}, copy_row.${ident(name)}`).join(', ')})::text`;
  return `SELECT ${keyJson} AS key, md5(to_jsonb(copy_row.*)::text) AS hash, ${stampSql(rule)} AS stamp${
    extra.map((name) => `, copy_row.${ident(name)}::text AS ${ident(name)}`).join('')}
FROM ${qualified(schema, table)} AS copy_row`;
}

/** Whole rows, as JSON text, for a list of keys ($1: a JSON array of key objects). Read on the source. */
export function rowsSql({ schema, table, key }) {
  const name = qualified(schema, table);
  return `SELECT to_jsonb(copy_row.*)::text AS row FROM ${name} AS copy_row
WHERE (${key.map((column) => `copy_row.${ident(column)}`).join(', ')}) IN (
  SELECT ${key.map((column) => `wanted.${ident(column)}`).join(', ')} FROM jsonb_populate_recordset(NULL::${name}, $1::text::jsonb) AS wanted)`;
}

/**
 * Inserts the rows in $1 (a JSON array of source rows) that the target lacks: an anti-join on the key,
 * and ON CONFLICT DO NOTHING for a row that arrived meanwhile. OVERRIDING SYSTEM VALUE keeps identity
 * values (such as an application's number) as they are on the source.
 */
export function insertMissingSql({ schema, table, columns, key }) {
  const name = qualified(schema, table);
  return `INSERT INTO ${name} (${columns.map(ident).join(', ')}) OVERRIDING SYSTEM VALUE
SELECT ${columns.map((column) => `copy_src.${ident(column)}`).join(', ')}
FROM jsonb_populate_recordset(NULL::${name}, $1::text::jsonb) AS copy_src
WHERE NOT EXISTS (SELECT 1 FROM ${name} AS copy_have WHERE ${key.map((column) => `copy_have.${ident(column)} = copy_src.${ident(column)}`).join(' AND ')})
ON CONFLICT (${key.map(ident).join(', ')}) DO NOTHING
RETURNING 1`;
}

/** Updates the target's rows from $1 only where the source's copy is newer by the rule; null when nothing may change. */
export function updateNewerSql({ schema, table, updatable, key, rule }) {
  if (!rule || !updatable.length) return null;
  const name = qualified(schema, table);
  return `UPDATE ${name} AS copy_dst SET ${updatable.map((column) => `${ident(column)} = copy_src.${ident(column)}`).join(', ')}
FROM jsonb_populate_recordset(NULL::${name}, $1::text::jsonb) AS copy_src
WHERE ${key.map((column) => `copy_dst.${ident(column)} = copy_src.${ident(column)}`).join(' AND ')}
  AND copy_src.${ident(rule)} > copy_dst.${ident(rule)}
RETURNING 1`;
}

/** A sequence's last value ($1: its name), or null when it was never used. */
export const LAST_VALUE_SQL = 'SELECT pg_sequence_last_value($1::text::regclass)::text AS last';

/**
 * Moves the target's sequence ($1) to greatest(the source's last value $2, its own last value, the
 * column's highest value), so the next number follows every copied one. Never moves it back. setval is
 * not undone by a rollback; a sequence left ahead only skips numbers.
 */
export function setSequenceSql({ schema, table, column }) {
  return `SELECT setval($1::text::regclass, wanted, true)::text AS value FROM (
  SELECT greatest($2::text::bigint, coalesce(pg_sequence_last_value($1::text::regclass), 0),
    coalesce((SELECT max(${ident(column)}) FROM ${qualified(schema, table)}), 0)) AS wanted) AS copy_seq
WHERE wanted >= 1`;
}

// ---- Catalogue and storage reads.

/** Every table of a schema (not partitions, not an extension's) with its columns, primary key and sequences. */
export const TABLES_SQL = `SELECT c.relname AS name,
  coalesce((SELECT json_agg(json_build_object(
      'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'generated', a.attgenerated <> '',
      'identity', a.attidentity::text,
      'sequence', coalesce(pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname),
        substring(pg_get_expr(d.adbin, d.adrelid) FROM '^nextval\\(''(.*)''::regclass\\)$'))) ORDER BY a.attnum)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped), '[]'::json) AS columns,
  coalesce((SELECT json_agg(a.attname ORDER BY k.ord)
    FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
    WHERE i.indrelid = c.oid AND i.indisprimary), '[]'::json) AS key
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = $1::text AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.deptype = 'e' AND e.classid = 'pg_class'::regclass AND e.objid = c.oid)
ORDER BY c.relname`;

export const FOREIGN_KEYS_SQL = `SELECT cl.relname AS child, pl.relname AS parent, con.conname AS name
FROM pg_constraint con
JOIN pg_class cl ON cl.oid = con.conrelid JOIN pg_namespace cn ON cn.oid = cl.relnamespace
JOIN pg_class pl ON pl.oid = con.confrelid JOIN pg_namespace pn ON pn.oid = pl.relnamespace
WHERE con.contype = 'f' AND cn.nspname = $1::text AND pn.nspname = $1::text
ORDER BY 1, 2, 3`;

export const OBJECTS_SQL = `SELECT name, metadata->>'mimetype' AS mimetype, metadata->>'cacheControl' AS cache_control,
  coalesce(metadata->>'size', '0') AS size
FROM storage.objects WHERE bucket_id = $1::text ORDER BY name`;

const OBJECT_THERE_SQL = 'SELECT 1 AS there FROM storage.objects WHERE bucket_id = $1::text AND name = $2::text';

/** Requests HQ deleted on NEW (hq_website_request_delete audits the number): never brought back from OLD. */
export const DELETED_REQUESTS_SQL = `SELECT DISTINCT detail->>'number' AS number FROM public.fleet_audit
WHERE action = 'website_request_deleted' AND detail ? 'number'`;

/** Audit rows on OLD after the cutover that the website did not write (hq_website_request_submit writes actor 'website'). */
export const AUDIT_ALARM_SQL = `SELECT id::text AS id, at::text AS at, actor, action FROM public.fleet_audit
WHERE at > $1::text::timestamptz AND actor IS DISTINCT FROM 'website' ORDER BY id`;

export async function readTables(db, schema) {
  const rows = await rowsOf(db, TABLES_SQL, [schema]);
  return new Map(rows.map((row) => [row.name, { schema, name: row.name, columns: parsed(row.columns), key: parsed(row.key) }]));
}

const readObjects = (db, bucket) => rowsOf(db, OBJECTS_SQL, [bucket]);

// ---- Proving the two databases before anything is read.

async function readIdentity(db) {
  if (!(await rowsOf(db, IDENTITY_EXISTS_SQL))[0]?.bound) return [];
  return parsed((await rowsOf(db, IDENTITY_SQL))[0]?.refs ?? []);
}

/**
 * What tells two databases apart: the cluster's system identifier where this role may read it, and the
 * server's start time with the database name either way.
 */
export async function readSystemId(db) {
  let system = null;
  try { system = (await rowsOf(db, 'SELECT system_identifier::text AS id FROM pg_control_system()'))[0]?.id ?? null; } catch { /* Not for this role. */ }
  const started = (await rowsOf(db, "SELECT extract(epoch FROM pg_postmaster_start_time())::text || ' ' || current_database() AS id"))[0]?.id ?? null;
  return { system, started };
}

export function sameDatabase(a, b) {
  if (a?.system && b?.system) return a.system === b.system;
  return Boolean(a?.started) && a.started === b?.started;
}

async function proveControl({ oldDb, newDb, ref, systemIdOf }) {
  for (const [side, db] of [['OLD', oldDb], ['NEW', newDb]]) {
    try { checkIdentity(await readIdentity(db), ref); } catch (error) { throw new Refusal(`${side}: ${error.message}`); }
  }
  if (sameDatabase(await systemIdOf(oldDb), await systemIdOf(newDb))) {
    throw new Refusal('OLD and NEW are the same database (same system identifier): refusing to copy it onto itself.');
  }
}

// ---- Plans.

async function tablePlan({ source, target, shape, updates, extra = [] }) {
  const sourceRows = await rowsOf(source, keysSql({ ...shape, extra }));
  const targetRows = await rowsOf(target, keysSql(shape));
  return { sourceRows, ...planRows(sourceRows, targetRows, { updates: updates && Boolean(shape.rule) }) };
}

async function readAlarm(oldDb, since, oldTables) {
  const audit = await rowsOf(oldDb, AUDIT_ALARM_SQL, [since]);
  const hqDev = [];
  for (const table of [...oldTables.values()].filter((t) => t.name.startsWith('hq_dev_'))) {
    const stamps = ['created_at', 'updated_at'].filter((name) => table.columns.some((column) => column.name === name && TIME.has(column.type)));
    if (!stamps.length) continue;
    const [{ n }] = await rowsOf(oldDb, `SELECT count(*)::text AS n FROM ${qualified('public', table.name)} AS copy_row
WHERE ${stamps.map((name) => `copy_row.${ident(name)} > $1::text::timestamptz`).join(' OR ')}`, [since]);
    if (Number(n) > 0) hqDev.push({ table: `public.${table.name}`, count: Number(n) });
  }
  return {
    since, found: audit.length > 0 || hqDev.length > 0,
    fleetAudit: { count: audit.length, rows: audit.slice(0, 20) }, hqDev,
  };
}

/** forward: OLD → NEW, the website's rows and files only, inserts only. */
export async function planForward({ oldDb, newDb, since }) {
  const oldTables = await readTables(oldDb, 'public');
  const newTables = await readTables(newDb, 'public');
  const drift = [];
  const shapes = {};
  for (const name of FORWARD_TABLES) {
    const shape = oldTables.has(name) ? tableShape(oldTables.get(name), newTables.get(name)) : { drift: `public.${name} is missing on OLD` };
    if (shape.drift || shape.skip) drift.push(shape.drift ?? `public.${name}: ${shape.skip}`);
    shapes[name] = { ...shape, rule: null };
  }
  const alarm = await readAlarm(oldDb, since, oldTables);
  if (drift.length) return { drift, steps: [], files: [], sequences: [], skipped: [], cycles: [], alarm };

  // An application whose job is not on NEW waits (its job_id would not hold there); hq_jobs is not copied.
  const jobsOnNew = new Set((await rowsOf(newDb, 'SELECT id::text AS id FROM public.hq_jobs')).map((row) => row.id));
  const deletedOnNew = new Set((await rowsOf(newDb, DELETED_REQUESTS_SQL)).map((row) => row.number));
  const uploads = await tablePlan({ source: oldDb, target: newDb, shape: shapes.hq_job_uploads, updates: false, extra: ['job_id'] });
  const applications = await tablePlan({ source: oldDb, target: newDb, shape: shapes.hq_applications, updates: false, extra: ['job_id'] });
  const requests = await tablePlan({ source: oldDb, target: newDb, shape: shapes.hq_website_requests, updates: false, extra: ['number'] });

  const jobOf = new Map(applications.sourceRows.map((row) => [row.key, row.job_id]));
  const waiting = new Set([...jobOf].filter(([, job]) => !jobsOnNew.has(job)).map(([key]) => key));
  const ready = (key) => jobOf.has(key) && !waiting.has(key);
  const numberOf = new Map(requests.sourceRows.map((row) => [row.key, row.number]));
  const steps = [
    // Only uploads that became applications; an unfinished one is copied with its application, later.
    { ...shapes.hq_job_uploads, insert: uploads.insert.filter(ready), update: [], differ: uploads.differ,
      notCopied: { noApplication: uploads.insert.filter((key) => !jobOf.has(key)).length, jobNotOnNew: uploads.insert.filter((key) => waiting.has(key)).length } },
    { ...shapes.hq_applications, insert: applications.insert.filter(ready), update: [], differ: applications.differ,
      notCopied: { jobNotOnNew: applications.insert.filter((key) => waiting.has(key)).length } },
    { ...shapes.hq_website_requests, insert: requests.insert.filter((key) => !deletedOnNew.has(numberOf.get(key))), update: [], differ: requests.differ,
      notCopied: { deletedOnNew: requests.insert.filter((key) => deletedOnNew.has(numberOf.get(key))).length } },
  ];
  // Files of applications on OLD (not waiting): every object under "<application id>/" that NEW lacks.
  const folders = new Set([...jobOf.keys()].filter((key) => !waiting.has(key)).map((key) => `${JSON.parse(key).id}/`));
  const objects = planObjects(await readObjects(oldDb, FORWARD_BUCKET), await readObjects(newDb, FORWARD_BUCKET),
    (object) => folders.has(object.name.slice(0, object.name.indexOf('/') + 1)));
  if (waiting.size) alarm.waiting = { applications: waiting.size, why: 'their job is not on NEW' };
  return { drift, steps, files: [{ bucket: FORWARD_BUCKET, objects }], sequences: steps.flatMap((step) => step.sequences), skipped: [], cycles: [], alarm };
}

/** back: NEW → OLD, every public table but BACK_SKIP, the sign-ins and the HQ files; newer rows update. */
export async function planBack({ oldDb, newDb }) {
  const drift = [], skipped = [], shapes = [];
  const newAuth = await readTables(newDb, 'auth');
  const oldAuth = await readTables(oldDb, 'auth');
  for (const name of AUTH_TABLES) {
    const shape = newAuth.has(name) ? tableShape(newAuth.get(name), oldAuth.get(name)) : { drift: `auth.${name} is missing on NEW` };
    if (shape.drift || shape.skip) drift.push(shape.drift ?? `auth.${name}: ${shape.skip}`);
    // Sign-ins follow updated_at only, as the auth service keeps it.
    else {
      const stamped = (table) => table.columns.some((column) => column.name === 'updated_at' && TIME.has(column.type));
      shapes.push({ ...shape, rule: stamped(newAuth.get(name)) && stamped(oldAuth.get(name)) ? 'updated_at' : null, sequences: [] });
    }
  }
  const newTables = await readTables(newDb, 'public');
  const oldTables = await readTables(oldDb, 'public');
  const publicShapes = new Map();
  for (const table of newTables.values()) {
    if (Object.hasOwn(BACK_SKIP, table.name)) { skipped.push({ table: `public.${table.name}`, why: BACK_SKIP[table.name] }); continue; }
    const shape = tableShape(table, oldTables.get(table.name));
    if (shape.skip) skipped.push({ table: shape.label, why: shape.skip });
    else if (shape.drift) drift.push(shape.drift);
    else publicShapes.set(table.name, shape);
  }
  const { order, cycles } = topoOrder([...publicShapes.keys()], await rowsOf(oldDb, FOREIGN_KEYS_SQL, ['public']));
  shapes.push(...order.map((name) => publicShapes.get(name)));
  if (drift.length) return { drift, steps: [], files: [], sequences: [], skipped, cycles };

  const steps = [];
  for (const shape of shapes) {
    const plan = await tablePlan({ source: newDb, target: oldDb, shape, updates: true });
    steps.push({ ...shape, insert: plan.insert, update: plan.update, differ: plan.differ });
  }
  const files = [];
  for (const bucket of BACK_BUCKETS) files.push({ bucket, objects: planObjects(await readObjects(newDb, bucket), await readObjects(oldDb, bucket)) });
  return { drift, steps, files, sequences: steps.flatMap((step) => step.sequences), skipped, cycles };
}

// ---- Running a plan.

async function begin(db, { write }) {
  await db.query(write ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  // Keys and stamps are read as text: the same zone on both sides keeps them comparable.
  await db.query("SET LOCAL TIME ZONE 'UTC'");
  if (!write) return;
  await db.query("SET LOCAL lock_timeout = '10s'");
  // One copy at a time per database.
  await db.query('SELECT pg_advisory_xact_lock(7302, 20)');
}

/**
 * What the way back needs on OLD, checked inside the open transaction without changing anything: that this role may
 * switch triggers off (session_replication_role, set and undone in a savepoint) and write the sign-in tables. A dry
 * run reports it; --apply refuses before writing when either is missing.
 */
export async function backCapabilities(db) {
  let replica = true;
  await db.query('SAVEPOINT copy_caps');
  try { await db.query("SET LOCAL session_replication_role = 'replica'"); } catch { replica = false; }
  await db.query('ROLLBACK TO SAVEPOINT copy_caps');
  const auth = {};
  for (const name of AUTH_TABLES) {
    const [row] = await rowsOf(db, "SELECT has_table_privilege(current_user, $1::text, 'INSERT') AND has_table_privilege(current_user, $1::text, 'UPDATE') AS ok", [`auth.${name}`]);
    auth[name] = row?.ok === true;
  }
  return { replica, auth, ok: replica && Object.values(auth).every(Boolean) };
}

async function copyRows({ source, target, step, keys, sql, chunk }) {
  let written = 0;
  for (const part of chunked(keys, chunk)) {
    const rows = await rowsOf(source, rowsSql(step), [`[${part.join(',')}]`]);
    if (rows.length) written += (await rowsOf(target, sql, [`[${rows.map((row) => row.row).join(',')}]`])).length;
  }
  return written;
}

/** Bytes of each planned object from the source side to the target side, skipping any that arrived meanwhile. */
async function copyFiles({ files, from, to, targetDb }) {
  for (const entry of files) {
    entry.copied = 0;
    for (const object of entry.objects) {
      if ((await rowsOf(targetDb, OBJECT_THERE_SQL, [entry.bucket, object.name])).length) continue;
      const bytes = await from.download(entry.bucket, object.name);
      await to.upload(entry.bucket, object.name, bytes, { contentType: object.mimetype || 'application/octet-stream', cacheControl: object.cache_control || null });
      entry.copied += 1;
    }
  }
}

/** The plan as it may be printed: counts only. */
function summary(mode, apply, plan) {
  return {
    mode, apply, result: 'dry-run',
    tables: plan.steps.map((step) => ({
      table: step.label, insert: step.insert.length, update: step.update.length, differ: step.differ,
      ...(step.rule ? { newerBy: step.rule } : {}),
      ...(step.notCopied && Object.values(step.notCopied).some(Boolean) ? { notCopied: step.notCopied } : {}),
      ...(step.inserted !== undefined ? { inserted: step.inserted, updated: step.updated } : {}),
    })),
    files: plan.files.map((entry) => ({ bucket: entry.bucket, copy: entry.objects.length,
      bytes: entry.objects.reduce((sum, object) => sum + (Number(object.size) || 0), 0), ...(entry.copied !== undefined ? { copied: entry.copied } : {}) })),
    sequences: plan.sequences.map((seq) => ({ column: `${seq.schema}.${seq.table}.${seq.column}`, ...(seq.value !== undefined ? { value: seq.value } : {}) })),
    ...(plan.skipped.length ? { skipped: plan.skipped } : {}),
    ...(plan.cycles.length ? { cycles: plan.cycles } : {}),
    ...(plan.drift.length ? { drift: plan.drift } : {}),
    ...(plan.alarm ? { alarm: plan.alarm } : {}),
    ...(plan.capabilities ? { capabilities: plan.capabilities } : {}),
  };
}

/**
 * Runs one mode. oldDb and newDb answer query(text, params) with { rows } (pg.Client and PGlite both do);
 * storage is { old, new } with download(bucket, name) and upload(bucket, name, bytes, { contentType }),
 * needed with apply. Returns the printable summary; throws Refusal before writing, or Error after a rollback.
 */
export async function copyControl({ mode, apply = false, since = null, confirmOld = null, oldDb, newDb, storage = null,
  ref = CONTROL_REF, systemIdOf = readSystemId, chunk = 200 }) {
  if (mode !== 'forward' && mode !== 'back') throw new Refusal('The mode is forward or back.');
  if (mode === 'forward' && (!since || Number.isNaN(Date.parse(since)))) throw new Refusal('forward needs --since <ISO time>: the cutover.');
  if (mode === 'back' && apply && confirmOld !== ref) throw new Refusal(`Writing to OLD needs --apply --confirm-old ${ref}.`);
  if (apply && (!storage?.old || !storage?.new)) throw new Refusal('Writing needs both storage clients.');
  await proveControl({ oldDb, newDb, ref, systemIdOf });

  const [source, target] = mode === 'forward' ? [oldDb, newDb] : [newDb, oldDb];
  await begin(source, { write: false });
  let open = false;
  try {
    await begin(target, { write: apply });
    open = true;
    const plan = mode === 'forward' ? await planForward({ oldDb, newDb, since }) : await planBack({ oldDb, newDb });
    if (mode === 'back') {
      plan.capabilities = await backCapabilities(target);
      if (apply && !plan.capabilities.ok) throw new Refusal(`OLD does not let this role do the way back: ${JSON.stringify(plan.capabilities)}`);
      // The way back copies rows as they are: no trigger may rewrite them (updated_at, audit or trace rows), which
      // also skips foreign-key checks, so tables in a cycle copy in any order. Switched only after the check above.
      if (apply) await target.query("SET LOCAL session_replication_role = 'replica'");
    }
    if (plan.drift.length || !apply) {
      await target.query('ROLLBACK');
      open = false;
      return { ...summary(mode, apply, plan), result: plan.drift.length ? 'refused' : 'dry-run' };
    }
    const [from, to] = mode === 'forward' ? [storage.old, storage.new] : [storage.new, storage.old];
    await copyFiles({ files: plan.files, from, to, targetDb: target });
    for (const step of plan.steps) {
      step.inserted = await copyRows({ source, target, step, keys: step.insert, sql: insertMissingSql(step), chunk });
      const update = updateNewerSql(step);
      step.updated = update ? await copyRows({ source, target, step, keys: step.update, sql: update, chunk }) : 0;
    }
    for (const seq of plan.sequences) {
      const sourceLast = seq.sourceSequence ? (await rowsOf(source, LAST_VALUE_SQL, [seq.sourceSequence]))[0]?.last ?? null : null;
      seq.value = (await rowsOf(target, setSequenceSql(seq), [seq.sequence, sourceLast]))[0]?.value ?? null;
    }
    await target.query('COMMIT');
    open = false;
    return { ...summary(mode, apply, plan), result: 'applied' };
  } catch (error) {
    if (open) await target.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await source.query('ROLLBACK').catch(() => {});
  }
}

// ---- Storage over the S3 protocol.

/** AWS URI encoding: every byte but A-Z a-z 0-9 _ . ~ - is %XX; '/' kept when asked (as signAwsRequest encodes). */
function awsEncode(value, keepSlash = false) {
  let out = '';
  for (const byte of Buffer.from(String(value))) {
    const char = String.fromCharCode(byte);
    out += /[A-Za-z0-9_.~-]/.test(char) || (keepSlash && char === '/') ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/**
 * A stack's storage through its S3 endpoint (…/storage/v1/s3), path style: {endpoint}/{bucket}/{name},
 * each request signed with SigV4 (signAwsRequest). Errors name the object and status, never a key or
 * signature; the provider's error text is not read.
 */
export function s3Storage({ endpoint, region, accessKeyId, secretAccessKey, fetchImpl = fetch, now = () => new Date() }) {
  const base = new URL(endpoint);
  if (base.protocol !== 'https:') throw new Refusal('An S3 storage endpoint must use HTTPS.');
  const basePath = base.pathname.replace(/\/+$/, '');
  const urlOf = (bucket, name) => {
    if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(bucket)) throw new Error(`Refusing the bucket name ${JSON.stringify(bucket)}.`);
    const path = `${basePath}/${bucket}/${awsEncode(name, true)}`;
    const url = new URL(base);
    url.pathname = path;
    // A name with empty, "." or ".." parts would be read as another path: refused, never rewritten.
    if (url.pathname !== path || String(name).split('/').some((part) => part === '' || part === '.' || part === '..')) {
      throw new Error(`Refusing the object name ${JSON.stringify(`${bucket}/${name}`)}: it is not a plain path.`);
    }
    return url;
  };
  const send = async (method, bucket, name, body = Buffer.alloc(0), headers = {}) => {
    const url = urlOf(bucket, name);
    const signed = signAwsRequest({ method, url, region, accessKeyId, secretAccessKey, body, headers: { 'x-amz-content-sha256': sha256(body), ...headers }, now: now() });
    const response = await fetchImpl(url, { method, headers: signed.headers, body: method === 'GET' ? undefined : body });
    if (!response.ok) throw new Error(`S3 ${method} ${bucket}/${name} failed with status ${response.status}.`);
    return response;
  };
  return {
    async download(bucket, name) { return Buffer.from(await (await send('GET', bucket, name)).arrayBuffer()); },
    async upload(bucket, name, bytes, { contentType = 'application/octet-stream', cacheControl = null } = {}) {
      await send('PUT', bucket, name, Buffer.from(bytes), { 'content-type': contentType, ...(cacheControl ? { 'cache-control': cacheControl } : {}) });
    },
  };
}

// ---- The command.

/** Replaces every secret value from the environment (and the passwords inside the connection strings) in a text. */
export function redactor(env) {
  const pairs = [];
  for (const name of [...DB_ENV, ...S3_ENV.filter((n) => /KEY_ID|SECRET/.test(n))]) {
    const value = env[name];
    if (!value) continue;
    pairs.push([value, `<${name}>`]);
    try {
      const { password } = new URL(value);
      if (password) pairs.push([password, '<password>'], [decodeURIComponent(password), '<password>']);
    } catch { /* Not a URL. */ }
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  return (text) => pairs.reduce((out, [value, label]) => (value.length >= 4 ? out.split(value).join(label) : out), String(text));
}

export function parseArgs(args, ref = CONTROL_REF) {
  const [mode, ...rest] = args;
  if (mode !== 'forward' && mode !== 'back') throw new Error('Say forward or back first.');
  const opts = { mode, apply: false, since: null, confirmOld: null };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--since' && mode === 'forward') opts.since = rest[++i] ?? '';
    else if (arg === '--confirm-old' && mode === 'back') opts.confirmOld = rest[++i] ?? '';
    else throw new Error(`Unknown argument for ${mode}: ${arg}`);
  }
  if (mode === 'forward' && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(opts.since ?? '') || Number.isNaN(Date.parse(opts.since)))) {
    throw new Error('forward needs --since <ISO time with its zone>, such as 2026-12-05T18:00:00Z: the cutover.');
  }
  if (mode === 'back' && opts.apply && opts.confirmOld !== ref) throw new Error(`Writing to OLD needs --apply --confirm-old ${ref}.`);
  return opts;
}

async function connectDb(url, { application }) {
  const client = new pg.Client({ connectionString: url, application_name: application, connectionTimeoutMillis: 20_000 });
  await client.connect();
  return client;
}

export async function main(args = process.argv.slice(2), { env = process.env, connectFn = connectDb, disconnect = (db) => db.end(),
  storageFor = s3Storage, systemIdOf = readSystemId, ref = CONTROL_REF, out = console.log, error = console.error } = {}) {
  let opts;
  try { opts = parseArgs(args, ref); } catch (cause) { error(`${cause.message}\n${USAGE}`); return 2; }
  const missing = [...DB_ENV, ...(opts.apply ? S3_ENV : [])].filter((name) => !env[name]);
  if (missing.length) { error(`Missing in the environment: ${missing.join(', ')}.`); return 2; }
  const redact = redactor(env);
  const opened = [];
  try {
    const storage = opts.apply ? Object.fromEntries(['old', 'new'].map((side) => {
      const name = (part) => env[`CONTROL_${side.toUpperCase()}_S3_${part}`];
      return [side, storageFor({ endpoint: name('ENDPOINT'), region: name('REGION'), accessKeyId: name('KEY_ID'), secretAccessKey: name('SECRET') })];
    })) : null;
    const dbs = {};
    for (const side of ['OLD', 'NEW']) {
      try { dbs[side] = await connectFn(env[`CONTROL_${side}_DB_URL`], { application: `wassel-control-copy:${opts.mode}` }); }
      catch (cause) { throw new Error(`Could not connect to ${side} (CONTROL_${side}_DB_URL): ${cause.message}`); }
      opened.push(dbs[side]);
    }
    const report = await copyControl({ ...opts, oldDb: dbs.OLD, newDb: dbs.NEW, storage, ref, systemIdOf });
    out(redact(JSON.stringify(report, null, 2)));
    if (report.result === 'refused') { error('Refused: the schemas differ (see drift). Bring the target to the same migrations first.'); return 2; }
    return report.alarm?.found || report.alarm?.waiting ? 3 : 0;
  } catch (cause) {
    // Only the message: a database error's detail can quote a row.
    const refused = cause instanceof Refusal;
    error(redact(`${refused ? 'Refused' : 'Failed; the database writes were rolled back'}: ${cause.message}`));
    return refused ? 2 : 1;
  } finally {
    for (const db of opened) await Promise.resolve(disconnect(db)).catch(() => {});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
