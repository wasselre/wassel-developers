/**
 * One company's own data out and back in (acceptance test X02): every table of its own schemas
 * (public, app_private and the release record in fleet), and the list of its stored files, are
 * exported as JSON lines; then a disposable in-memory database is built from the export alone and
 * every table's rows are counted against the export and the live counts.
 *
 * The export reads only, in read-only transactions. Logins (Supabase's auth schema) and secrets
 * (the vault) are not exported: the export counts the logins, and Supabase's own daily backup
 * keeps them. The files' bytes stay in storage; their list is exported and compared.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { activeCompanies } from './registry.mjs';
import { SUPABASE_INTERNAL_SCHEMAS } from './outsideBackup.mjs';

const SCHEMAS = ['public', 'app_private', 'fleet'];
const PAGE = 500;
const ident = (name) => `"${String(name).replaceAll('"', '""')}"`;
const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
const qualified = (table) => `${ident(table.schema)}.${ident(table.name)}`;
const fileOf = (table) => `${table.schema}.${table.name}.jsonl`;

const TABLES_SQL = `SELECT n.nspname AS schema, c.relname AS name,
    (SELECT json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'notnull', a.attnotnull) ORDER BY a.attnum)
       FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
    coalesce((SELECT json_agg(a.attname ORDER BY array_position(i.indkey::int2[], a.attnum))
       FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = c.oid AND i.indisprimary), '[]'::json) AS pk
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN (${SCHEMAS.map(literal).join(', ')}) AND c.relkind IN ('r', 'p')
   AND NOT (n.nspname = 'fleet' AND c.relname LIKE 'payload%')
   AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.deptype = 'e' AND e.classid = 'pg_class'::regclass AND e.objid = c.oid)
 ORDER BY 1, 2`;

const FILES_COLUMNS = "bucket_id, name, (metadata->>'size')::bigint AS size, metadata->>'mimetype' AS mimetype, metadata->>'eTag' AS etag, created_at, updated_at";

/** Rows in pages, by primary key where there is one; a table without one is read in one piece. */
async function* pages(read, table) {
  if (!table.pk.length) {
    yield (await read(`SELECT row_to_json(fleet_row.*)::text AS r FROM ${qualified(table)} fleet_row`)).map((row) => row.r);
    return;
  }
  const key = table.pk.map(ident).join(', ');
  let after = null;
  for (;;) {
    const where = after === null ? '' : `WHERE (${key}) > (SELECT ${key} FROM json_populate_record(NULL::${qualified(table)}, ${literal(after)}::json))`;
    const rows = (await read(`SELECT row_to_json(fleet_row.*)::text AS r FROM ${qualified(table)} fleet_row ${where} ORDER BY ${key} LIMIT ${PAGE}`)).map((row) => row.r);
    if (rows.length) yield rows;
    if (rows.length < PAGE) return;
    after = rows.at(-1);
  }
}

const count = async (read, from) => Number((await read(`SELECT count(*)::bigint AS n FROM ${from}`))[0].n);

/** Every table's count in one request. */
async function countAll(read, tables) {
  const rows = await read(`SELECT t, (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM ' || t, false, true, '')))[1]::text::bigint AS n
    FROM unnest(ARRAY[${tables.map((table) => literal(qualified(table))).join(', ')}]::text[]) t`);
  return new Map(rows.map((row) => [row.t, Number(row.n)]));
}

const DUMP_SCHEMA_EXCLUSIONS = [...SUPABASE_INTERNAL_SCHEMAS, 'pg_catalog', 'information_schema'];
const DUMP_TABLES_SQL = `SELECT n.nspname AS schema, c.relname AS name,
    (SELECT json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'notnull', a.attnotnull) ORDER BY a.attnum)
       FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
    coalesce((SELECT json_agg(a.attname ORDER BY array_position(i.indkey::int2[], a.attnum))
       FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = c.oid AND i.indisprimary), '[]'::json) AS pk
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname NOT IN (${DUMP_SCHEMA_EXCLUSIONS.map(literal).join(', ')})
   AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%' AND n.nspname NOT LIKE 'pg_toast_temp%'
   AND c.relkind IN ('r', 'p')
   AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.deptype = 'e' AND e.classid = 'pg_class'::regclass AND e.objid = c.oid)
 ORDER BY 1, 2`;

/** Count every table included in pg_dump, including auth.users, without exporting auth rows. */
export async function countDumpTables(read) {
  const tables = await read(DUMP_TABLES_SQL);
  if (!tables.length) return {};
  const counts = await countAll(read, tables);
  const result = {};
  for (const table of tables) {
    result[table.schema] ??= {};
    result[table.schema][table.name] = counts.get(qualified(table));
  }
  return result;
}

/** Small tables travel together, a few dozen per request; a table bigger than a page is paged on its own. */
const SMALL = 200;
const BATCH_ROWS = 2000;
function batches(tables, counts) {
  const groups = [];
  let group = [];
  let size = 0;
  for (const table of tables) {
    const n = counts.get(qualified(table));
    if (n > SMALL) continue;
    if (group.length && (size + n > BATCH_ROWS || group.length >= 40)) { groups.push(group); group = []; size = 0; }
    group.push(table);
    size += n;
  }
  if (group.length) groups.push(group);
  return groups;
}

export async function exportCompany({ read, out, ref, log = () => {} }) {
  mkdirSync(join(out, 'tables'), { recursive: true });
  const started = Date.now();
  const tables = await read(TABLES_SQL);
  const manifest = {
    ref, exported_at: new Date().toISOString(), schemas: SCHEMAS, tables: [], files: null, logins: null,
    counts: await countDumpTables(read),
  };
  const before = await countAll(read, tables);
  const lines = new Map(tables.map((table) => [qualified(table), []]));
  for (const group of batches(tables, before)) {
    const rows = await read(group.map((table, i) => `SELECT ${i} AS t, row_to_json(fleet_row.*)::text AS r FROM ${qualified(table)} fleet_row`).join('\nUNION ALL\n'));
    for (const row of rows) lines.get(qualified(group[row.t])).push(row.r);
  }
  for (const table of tables.filter((t) => before.get(qualified(t)) > SMALL)) {
    for await (const rows of pages(read, table)) lines.get(qualified(table)).push(...rows);
  }
  const after = await countAll(read, tables);
  for (const table of tables) {
    const rows = lines.get(qualified(table));
    const text = rows.length ? `${rows.join('\n')}\n` : '';
    writeFileSync(join(out, 'tables', fileOf(table)), text);
    manifest.tables.push({ schema: table.schema, name: table.name, columns: table.columns, pk: table.pk, rows: rows.length,
      before: before.get(qualified(table)), after: after.get(qualified(table)), sha256: createHash('sha256').update(text).digest('hex') });
  }
  const [{ present, auth }] = await read(`SELECT to_regclass('storage.objects') IS NOT NULL AS present, to_regclass('auth.users') IS NOT NULL AS auth`);
  if (present) {
    const files = [];
    let after = null;
    for (;;) {
      const where = after ? `WHERE (bucket_id, name) > (${literal(after.bucket_id)}, ${literal(after.name)})` : '';
      const rows = await read(`SELECT ${FILES_COLUMNS} FROM storage.objects ${where} ORDER BY bucket_id, name LIMIT ${PAGE}`);
      files.push(...rows);
      if (rows.length < PAGE) break;
      after = rows.at(-1);
    }
    const text = files.map((file) => JSON.stringify(file)).join('\n') + (files.length ? '\n' : '');
    writeFileSync(join(out, 'files.jsonl'), text);
    const live = await read('SELECT bucket_id, count(*)::bigint AS n FROM storage.objects GROUP BY 1');
    manifest.files = { rows: files.length, live: Object.fromEntries(live.map((row) => [row.bucket_id, Number(row.n)])), sha256: createHash('sha256').update(text).digest('hex') };
  }
  if (auth) manifest.logins = await count(read, 'auth.users');
  manifest.seconds = Math.round((Date.now() - started) / 1000);
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  log(`exported ${manifest.tables.length} tables, ${manifest.tables.reduce((sum, t) => sum + t.rows, 0)} rows, ${manifest.files?.rows ?? 0} files in ${manifest.seconds}s`);
  return manifest;
}

/** A type the local database knows keeps its type; one it does not (a map geometry, a vector, a company enum) becomes text. */
async function localType(db, type, cache) {
  if (!cache.has(type)) {
    let known = true;
    try { await db.query(`SELECT NULL::${type}`); } catch { known = false; /* not built into PGlite: kept as its text form */ }
    cache.set(type, known ? type : (type.endsWith('[]') ? 'text[]' : 'text'));
  }
  return cache.get(type);
}

export function compareRecordedCounts(recorded, restored) {
  const failed = [];
  if (!recorded || typeof recorded !== 'object' || Array.isArray(recorded) || !Object.keys(recorded).length) {
    return { ok: false, checked: 0, failed: [{ error: 'recorded_counts_missing', ok: false }] };
  }
  let checked = 0;
  const schemas = [...new Set([...Object.keys(recorded), ...Object.keys(restored ?? {})])].sort();
  for (const schema of schemas) {
    if (!recorded[schema] || !restored?.[schema]) {
      failed.push({ schema, error: 'missing_schema', ok: false });
      continue;
    }
    const names = [...new Set([...Object.keys(recorded[schema]), ...Object.keys(restored[schema])])].sort();
    for (const name of names) {
      checked += 1;
      const before = recorded[schema][name] === undefined ? null : Number(recorded[schema][name]);
      const after = restored[schema][name] === undefined ? null : Number(restored[schema][name]);
      if (before !== after || !Number.isSafeInteger(before) || !Number.isSafeInteger(after)) {
        failed.push({ table: `${schema}.${name}`, recorded: before, restored: after, ok: false });
      }
    }
  }
  return { ok: failed.length === 0, checked, failed };
}

/**
 * Builds a disposable in-memory database from the export alone and counts every table. With
 * expectedCounts, the restored manifest counts (including auth.users) must match the nightly record.
 */
export async function restoreAndCompare({ dir, expectedCounts, log = () => {} }) {
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const db = new PGlite();
  const types = new Map();
  const tables = [];
  try {
    for (const schema of manifest.schemas) await db.exec(`CREATE SCHEMA IF NOT EXISTS ${ident(schema)}`);
    for (const table of manifest.tables) {
      const text = readFileSync(join(dir, 'tables', fileOf(table)), 'utf8');
      const intact = createHash('sha256').update(text).digest('hex') === table.sha256;
      const columns = [];
      for (const column of table.columns) columns.push(`${ident(column.name)} ${await localType(db, column.type, types)}${column.notnull ? ' NOT NULL' : ''}`);
      if (table.pk.length) columns.push(`PRIMARY KEY (${table.pk.map(ident).join(', ')})`);
      await db.exec(`CREATE TABLE ${qualified(table)} (${columns.join(', ')})`);
      const lines = text.split('\n').filter(Boolean);
      for (let at = 0; at < lines.length; at += PAGE) {
        await db.query(`INSERT INTO ${qualified(table)} SELECT * FROM json_populate_recordset(NULL::${qualified(table)}, $1::json)`, [`[${lines.slice(at, at + PAGE).join(',')}]`]);
      }
      const restored = Number((await db.query(`SELECT count(*)::bigint AS n FROM ${qualified(table)}`)).rows[0].n);
      const ok = intact && restored === table.rows && (table.rows === table.before || table.rows === table.after);
      tables.push({ table: `${table.schema}.${table.name}`, exported: table.rows, restored, live_before: table.before, live_after: table.after, intact, ok });
    }
    let files = null;
    if (manifest.files) {
      const text = readFileSync(join(dir, 'files.jsonl'), 'utf8');
      await db.exec(`CREATE SCHEMA restored_storage; CREATE TABLE restored_storage.objects (bucket_id text NOT NULL, name text NOT NULL, size bigint,
        mimetype text, etag text, created_at timestamptz, updated_at timestamptz, PRIMARY KEY (bucket_id, name))`);
      const lines = text.split('\n').filter(Boolean);
      for (let at = 0; at < lines.length; at += PAGE) {
        await db.query('INSERT INTO restored_storage.objects SELECT * FROM json_populate_recordset(NULL::restored_storage.objects, $1::json)', [`[${lines.slice(at, at + PAGE).join(',')}]`]);
      }
      const byBucket = Object.fromEntries((await db.query('SELECT bucket_id, count(*)::bigint AS n FROM restored_storage.objects GROUP BY 1')).rows.map((row) => [row.bucket_id, Number(row.n)]));
      const buckets = [...new Set([...Object.keys(byBucket), ...Object.keys(manifest.files.live)])].sort();
      const intact = createHash('sha256').update(text).digest('hex') === manifest.files.sha256;
      files = { exported: manifest.files.rows, restored: lines.length, by_bucket: buckets.map((bucket) => ({ bucket, live: manifest.files.live[bucket] ?? 0, restored: byBucket[bucket] ?? 0 })), intact };
      files.ok = intact && buckets.every((bucket) => (manifest.files.live[bucket] ?? 0) === (byBucket[bucket] ?? 0));
    }
    const counts = expectedCounts === undefined ? null : compareRecordedCounts(expectedCounts, manifest.counts);
    const failed = [...tables.filter((t) => !t.ok), ...(counts?.failed ?? [])];
    const report = {
      ref: manifest.ref, exported_at: manifest.exported_at, restored_at: new Date().toISOString(), tables: tables.length,
      rows: { exported: tables.reduce((sum, t) => sum + t.exported, 0), restored: tables.reduce((sum, t) => sum + t.restored, 0) },
      kept_as_text: [...types].filter(([from, to]) => from !== to).map(([from]) => from),
      logins: manifest.logins, files, counts, failed,
      ok: !failed.length && (files?.ok ?? true) && (counts?.ok ?? true), every_table: tables,
    };
    writeFileSync(join(dir, 'restore-report.json'), `${JSON.stringify(report, null, 2)}\n`);
    log(`restored ${report.tables} tables: ${report.rows.restored} of ${report.rows.exported} rows; ${failed.length} tables differ; files ${files ? `${files.restored} of ${files.exported}` : 'none'}`);
    return report;
  } finally {
    await db.close();
  }
}

/** Oldest restore test first; never-tested companies lead, with a monthly tie-break rotation. */
export function monthlyRestorePick(registry, history = [], now = new Date()) {
  const companies = activeCompanies(registry)
    .filter((company) => (company.status ?? 'active') === 'active')
    .sort((a, b) => a.slug.localeCompare(b.slug));
  if (!companies.length) return null;
  const latest = new Map();
  for (const entry of history) {
    if (entry.kind !== 'restore_test' || !companies.some((company) => company.slug === entry.slug)) continue;
    const value = entry.finished_at ?? entry.finishedAt ?? entry.started_at ?? entry.startedAt;
    const time = value ? Date.parse(value) : Number.NaN;
    if (!Number.isFinite(time)) continue;
    latest.set(entry.slug, Math.max(latest.get(entry.slug) ?? Number.NEGATIVE_INFINITY, time));
  }
  const date = new Date(now);
  const tieStart = (date.getUTCFullYear() * 12 + date.getUTCMonth()) % companies.length;
  const tieRank = new Map(companies.map((company, index) => [company.slug, (index - tieStart + companies.length) % companies.length]));
  return [...companies].sort((a, b) => {
    const aTime = latest.get(a.slug) ?? Number.NEGATIVE_INFINITY;
    const bTime = latest.get(b.slug) ?? Number.NEGATIVE_INFINITY;
    return aTime - bTime || tieRank.get(a.slug) - tieRank.get(b.slug);
  })[0];
}

/**
 * Decrypts the selected outside dump, restores it through an injected throwaway local database,
 * then reuses restoreAndCompare on that database's export. The clear dump and export are cleaned up
 * by the injected adapter. A mismatch is both recorded and returned as an alert candidate.
 */
function recordedBackupCounts(deps, company, downloaded) {
  if (downloaded.counts) return downloaded.counts;
  if (typeof deps.recordedCounts === 'function') return deps.recordedCounts({ company, downloaded });
  if (deps.recordedCounts) return deps.recordedCounts;
  const candidates = (deps.history ?? []).filter((entry) => {
    if (entry.slug !== company.slug || entry.kind !== 'nightly' || !entry.detail?.counts) return false;
    return !entry.location || !downloaded.location || downloaded.location.startsWith(entry.location);
  }).sort((a, b) => Date.parse(b.started_at ?? b.startedAt) - Date.parse(a.started_at ?? a.startedAt));
  return candidates[0]?.detail.counts;
}

export async function restoreOutsideAndCompare(deps) {
  const company = monthlyRestorePick(deps.registry, deps.history, deps.now);
  if (!company) return { ok: true, skipped: true, company: null, alert: null };
  const record = deps.record ?? (async () => {});
  let restored;
  let outcome;
  try {
    const downloaded = await deps.download({ company });
    const expectedCounts = await recordedBackupCounts(deps, company, downloaded);
    if (!expectedCounts) throw new Error('The nightly backup has no recorded table counts.');
    const decrypt = deps.decrypt ?? (await import('./outsideBackup.mjs')).decrypt;
    const clear = await decrypt(downloaded.stream ?? downloaded.body ?? downloaded, deps.privateKey);
    restored = await deps.restoreDump({ company, dump: clear, log: deps.log });
    const dir = typeof restored === 'string' ? restored : restored.dir;
    const report = await (deps.compare ?? restoreAndCompare)({ dir, expectedCounts, log: deps.log });
    const alert = report.ok ? null : {
      slug: company.slug, kind: 'restore_test', level: 'alert',
      message: `${company.slug}: monthly restore test differs.`,
      detail: { failedTables: report.failed?.length ?? 0, filesOk: report.files?.ok ?? true },
    };
    outcome = {
      slug: company.slug, kind: 'restore_test', ok: report.ok,
      sizeBytes: downloaded.sizeBytes ?? null, checksum: downloaded.checksum ?? null, location: downloaded.location ?? null,
      detail: {
        tables: report.tables, rows: report.rows, failedTables: report.failed?.length ?? 0,
        filesOk: report.files?.ok ?? true, counts: report.counts ?? null,
      },
    };
    await record(outcome);
    return { company, ok: report.ok, report, alert, record: outcome };
  } catch {
    outcome = {
      slug: company.slug, kind: 'restore_test', ok: false, sizeBytes: 0, checksum: null, location: null,
      detail: { error: 'Restore test failed; provider detail redacted.' },
    };
    try { await record(outcome); } catch { /* The alert below also reports a missing control record. */ }
    return {
      company, ok: false, report: null, record: outcome,
      alert: { slug: company.slug, kind: 'restore_test', level: 'alert', message: `${company.slug}: monthly restore test failed.`, detail: outcome.detail },
    };
  } finally {
    if (restored?.cleanup) await restored.cleanup();
  }
}
