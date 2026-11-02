/**
 * A database's schema as one digest per object: tables and their columns, views, functions,
 * policies, triggers, indexes, constraints, types, grants, buckets and scheduled jobs. Two
 * companies on the same release must have the same digests; the names of the objects that differ
 * say where. Read-only, catalogue queries only: no business rows are read.
 */
import { createHash } from 'node:crypto';

const SCHEMAS = "('public', 'app_private')";
const NOT_EXTENSION = (classid, objid) =>
  `NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.deptype = 'e' AND e.classid = '${classid}'::regclass AND e.objid = ${objid})`;

export const CATALOGUE_SQL = `
WITH ns AS (SELECT oid, nspname FROM pg_namespace WHERE nspname IN ${SCHEMAS}),
rels AS (
  SELECT c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.reloptions, c.relacl
  FROM pg_class c JOIN ns n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p','f','v','m','S') AND ${NOT_EXTENSION('pg_class', 'c.oid')}
)
SELECT 'table' AS kind, r.nspname || '.' || r.relname AS name,
  md5(concat_ws('|', r.relkind, r.relrowsecurity, r.relforcerowsecurity, r.reloptions::text, r.relacl::text,
    (SELECT string_agg(concat_ws(':', a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull,
       pg_get_expr(d.adbin, d.adrelid), a.attidentity, a.attgenerated), ',' ORDER BY a.attnum)
     FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped))) AS digest
FROM rels r WHERE r.relkind IN ('r','p','f')
UNION ALL
SELECT 'view', r.nspname || '.' || r.relname, md5(concat_ws('|', r.relkind, r.reloptions::text, r.relacl::text, pg_get_viewdef(r.oid, true)))
FROM rels r WHERE r.relkind IN ('v','m')
UNION ALL
SELECT 'sequence', r.nspname || '.' || r.relname, md5(coalesce(r.relacl::text, ''))
FROM rels r WHERE r.relkind = 'S'
UNION ALL
SELECT 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
  md5(concat_ws('|', pg_get_functiondef(p.oid), p.proacl::text))
FROM pg_proc p JOIN ns n ON n.oid = p.pronamespace
WHERE p.prokind IN ('f','p','w') AND ${NOT_EXTENSION('pg_proc', 'p.oid')}
UNION ALL
SELECT 'policy', pol.schemaname || '.' || pol.tablename || ' ' || pol.policyname,
  md5(concat_ws('|', pol.permissive, pol.roles::text, pol.cmd, pol.qual, pol.with_check))
FROM pg_policies pol WHERE pol.schemaname IN ('public', 'app_private', 'storage')
UNION ALL
SELECT 'trigger', n.nspname || '.' || c.relname || ' ' || t.tgname, md5(concat_ws('|', pg_get_triggerdef(t.oid), t.tgenabled))
FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal AND n.nspname IN ('public', 'app_private', 'storage') AND ${NOT_EXTENSION('pg_class', 'c.oid')}
UNION ALL
SELECT 'index', n.nspname || '.' || i.relname, md5(pg_get_indexdef(x.indexrelid))
FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class t ON t.oid = x.indrelid JOIN ns n ON n.oid = t.relnamespace
WHERE ${NOT_EXTENSION('pg_class', 't.oid')}
UNION ALL
SELECT 'constraint', n.nspname || '.' || c.relname || ' ' || con.conname, md5(pg_get_constraintdef(con.oid))
FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN ns n ON n.oid = c.relnamespace
WHERE ${NOT_EXTENSION('pg_class', 'c.oid')}
UNION ALL
SELECT 'type', n.nspname || '.' || t.typname,
  md5(concat_ws('|', t.typtype, (SELECT string_agg(enumlabel, ',' ORDER BY enumsortorder) FROM pg_enum WHERE enumtypid = t.oid),
    CASE WHEN t.typtype = 'd' THEN format_type(t.typbasetype, t.typtypmod) END))
FROM pg_type t JOIN ns n ON n.oid = t.typnamespace
WHERE t.typtype IN ('e','d') AND ${NOT_EXTENSION('pg_type', 't.oid')}
UNION ALL
SELECT 'event trigger', et.evtname, md5(concat_ws('|', et.evtevent, et.evtfoid::regproc::text, et.evtenabled, et.evttags::text))
FROM pg_event_trigger et JOIN pg_proc p ON p.oid = et.evtfoid JOIN ns n ON n.oid = p.pronamespace`;

/**
 * Parts that exist only where Supabase's own schemas do: buckets and scheduled jobs. A job's
 * schedule and command are schema; whether it is switched on is a capability, read by the health
 * report, and a job only one company has is a capability that company activated.
 */
export const PROBE_SQL = `SELECT to_regclass('storage.buckets') IS NOT NULL AS buckets, to_regclass('cron.job') IS NOT NULL AS cron`;
export const BUCKETS_SQL = `SELECT 'bucket' AS kind, id AS name, md5(concat_ws('|', public, file_size_limit, allowed_mime_types::text)) AS digest FROM storage.buckets`;
export const CRON_SQL = `SELECT 'scheduled job' AS kind, jobname AS name, md5(concat_ws('|', schedule, command)) AS digest FROM cron.job`;

/** Reads the fingerprint through any read-only SQL runner that returns rows. */
export async function readFingerprint(query) {
  const [probe] = await query(PROBE_SQL);
  const rows = [...await query(CATALOGUE_SQL)];
  if (probe?.buckets) rows.push(...await query(BUCKETS_SQL));
  if (probe?.cron) rows.push(...await query(CRON_SQL));
  return summarize(rows);
}

export function summarize(rows) {
  const objects = new Map();
  for (const { kind, name, digest } of rows) objects.set(`${kind} ${name}`, digest);
  const keys = [...objects.keys()].sort();
  const digest = createHash('sha256').update(keys.map((key) => `${key} ${objects.get(key)}`).join('\n')).digest('hex');
  const counts = {};
  for (const { kind } of rows) counts[kind] = (counts[kind] ?? 0) + 1;
  return { digest, counts, objects };
}

/** What differs between two fingerprints, by object name. */
export function compareFingerprints(a, b) {
  const onlyA = [];
  const onlyB = [];
  const changed = [];
  for (const [key, digest] of a.objects) {
    if (!b.objects.has(key)) onlyA.push(key);
    else if (b.objects.get(key) !== digest) changed.push(key);
  }
  for (const key of b.objects.keys()) if (!a.objects.has(key)) onlyB.push(key);
  return { same: a.digest === b.digest, onlyA: onlyA.sort(), onlyB: onlyB.sort(), changed: changed.sort() };
}

/**
 * The differences that make a company's database wrong after a release: every object must match
 * the test company's, except a scheduled job only one of them has (an activated capability).
 */
export function schemaMismatches(test, company) {
  const diff = compareFingerprints(test, company);
  const capability = (key) => key.startsWith('scheduled job ');
  return {
    missing: diff.onlyA.filter((key) => !capability(key)),
    extra: diff.onlyB.filter((key) => !capability(key)),
    changed: diff.changed,
    jobsOnlyOnOne: [...diff.onlyA, ...diff.onlyB].filter(capability),
  };
}

/** Objects with their digests, for a record that can be compared later without the database. */
export const serialize = (fingerprint) => ({ digest: fingerprint.digest, counts: fingerprint.counts, objects: Object.fromEntries(fingerprint.objects) });
export const deserialize = (stored) => ({ ...stored, objects: new Map(Object.entries(stored.objects ?? {})) });
