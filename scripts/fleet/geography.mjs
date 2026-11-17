#!/usr/bin/env node
/**
 * Loads the reference geography bundle (data/geography/, docs/geography.md) into one company:
 * countries (records of the `countries` model), regions, cities, districts, district_boundaries
 * (built from districts.boundary_geojson), city_metro_groups, geo_zone_overrides and geo_elements.
 *
 *   node scripts/fleet/geography.mjs --slug test                    dry run (default): checks the files, prints counts
 *   node scripts/fleet/geography.mjs --slug test --apply            load (SUPABASE_ACCESS_TOKEN; never printed)
 *   node scripts/fleet/geography.mjs --slug acme --allow-company acme --apply
 *   [--dir <bundle folder>]                                         another bundle (tests, a newer export)
 *
 * - Only a test-ring company is written unless --allow-company repeats the slug; the project the
 *   bundle was copied from is refused as a target whatever the flags.
 * - Every file's SHA-256 must match manifest.json before anything is sent.
 * - Upsert by the rows' own ids (district_boundaries by spl_district_id, zone overrides by their
 *   key): a row is inserted when missing and updated only when a value differs, so a rerun writes
 *   nothing and `updated_at` / `version` move only for real changes, through the tables' triggers.
 * - Statements stay under the Management API's request limit (about 700 KB each).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = fileURLToPath(new URL('../../data/geography/', import.meta.url));
export const COUNTRIES_MODEL = 'd15a0001-0000-4000-8000-000000000003';
/** SHA-256 of the project the bundle was copied from (its ref is not written in this repository). */
const SOURCE_REF_SHA256 = '5938964debdd74893fd0cf4e4158322dd1e6ef88d5bdb63ed155245319610441';
export const MAX_STATEMENT_BYTES = 700_000;

/** Load order and columns written (the export keeps exactly these). */
export const TABLES = {
  countries: [],
  regions: ['name_ar', 'name_en', 'spl_region_id', 'country_code', 'source', 'source_updated_at', 'is_active', 'country_lookup'],
  cities: ['name_ar', 'name_en', 'display_name', 'spl_city_id', 'region_lookup', 'region_name_ar', 'region_name_en', 'source', 'source_updated_at',
    'has_districts', 'is_active', 'country_code'],
  districts: ['district_id', 'name_ar', 'name_en', 'municipality', 'center_lat', 'center_lng', 'boundary_geojson', 'region', 'precise_location', 'city',
    'spl_district_id', 'display_name', 'city_lookup', 'city_id', 'city_name_ar', 'city_name_en', 'region_lookup', 'region_id', 'region_name_ar',
    'region_name_en', 'centroid_lat', 'centroid_lng', 'source', 'source_updated_at', 'is_active', 'legacy_status', 'country_code'],
  city_metro_groups: [],
  geo_zone_overrides: ['source'],
  geo_elements: ['element_type', 'geom_kind', 'name_ar', 'name_en', 'display_name', 'city_id', 'region_id', 'validation_status', 'source', 'is_active',
    'external_id', 'category', 'type', 'city', 'latitude', 'longitude', 'review_status', 'is_searchable', 'confidence_score', 'is_verified',
    'is_approximate', 'source_url', 'source_type', 'country_code'],
};
const COUNTRY_KEYS = ['name_ar', 'name_en', 'display_name', 'iso_code', 'is_active'];

export const isSourceRef = (ref) => createHash('sha256').update(String(ref ?? '')).digest('hex') === SOURCE_REF_SHA256;

/** Reads and verifies the bundle; throws on a missing file or a hash that does not match. */
export function readBundle(dir = DATA_DIR) {
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) throw new Error(`No geography bundle in ${dir} (manifest.json missing).`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.format !== 'wassel-reference-geography/2') throw new Error('Unknown bundle format.');
  const tables = {};
  for (const table of Object.keys(TABLES)) {
    const entry = manifest.files?.find((f) => f.file === `${table}.ndjson.gz`);
    if (!entry) throw new Error(`manifest.json does not list ${table}.ndjson.gz.`);
    const gz = readFileSync(join(dir, entry.file));
    if (createHash('sha256').update(gz).digest('hex') !== entry.sha256) throw new Error(`${entry.file} does not match its SHA-256 in manifest.json.`);
    const text = gunzipSync(gz).toString('utf8');
    if (createHash('sha256').update(text).digest('hex') !== entry.ndjson_sha256) throw new Error(`${entry.file} content does not match manifest.json.`);
    const rows = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    if (rows.length !== entry.rows) throw new Error(`${entry.file}: ${rows.length} rows, manifest says ${entry.rows}.`);
    tables[table] = rows;
  }
  return { manifest, tables };
}

/** Counts, and links that point at nothing in the bundle (reported, not fatal). */
export function summarize({ tables }) {
  const ids = (t) => new Set(tables[t].map((r) => r.id));
  const countries = ids('countries'), regions = ids('regions'), cities = ids('cities'), districts = ids('districts');
  const orphans = {
    regions_without_country: tables.regions.filter((r) => r.country_lookup && !countries.has(r.country_lookup)).length,
    cities_without_region: tables.cities.filter((r) => r.region_lookup && !regions.has(r.region_lookup)).length,
    districts_without_city: tables.districts.filter((r) => r.city_lookup && !cities.has(r.city_lookup)).length,
    zone_overrides_without_district: tables.geo_zone_overrides.filter((r) => !districts.has(r.district_id)).length,
    metro_groups_without_city: tables.city_metro_groups.filter((r) => !cities.has(r.parent_city_id) || !cities.has(r.member_city_id)).length,
  };
  for (const t of ['countries', 'regions', 'cities', 'districts', 'geo_elements']) {
    if (ids(t).size !== tables[t].length) throw new Error(`${t}: duplicate ids in the bundle.`);
  }
  const counts = Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, rows.length]));
  counts.boundaries = tables.districts.filter((r) => r.boundary_geojson && r.spl_district_id).length;
  return { counts, orphans };
}

const dollar = (text) => {
  for (let n = 0; ; n += 1) {
    const tag = `geo${n}`;
    if (!text.includes(`$${tag}$`)) return `$${tag}$${text}$${tag}$`;
  }
};

const list = (cols, prefix = '') => cols.map((c) => `${prefix}${c}`).join(', ');

/** One upsert statement for a batch of rows of one table. */
export function upsertSql(table, rows) {
  const doc = dollar(JSON.stringify(rows));
  if (table === 'countries') {
    const kept = rows.map((r) => ({ id: r.id, data: Object.fromEntries(COUNTRY_KEYS.filter((k) => k in (r.data ?? {})).map((k) => [k, r.data[k]])) }));
    return `INSERT INTO public.records AS t (id, model_id, data)
SELECT (x ->> 'id')::uuid, '${COUNTRIES_MODEL}'::uuid, x -> 'data' FROM jsonb_array_elements(${dollar(JSON.stringify(kept))}::jsonb) x
ON CONFLICT (id) DO UPDATE SET data = t.data || EXCLUDED.data
WHERE t.model_id = EXCLUDED.model_id AND NOT t.data @> EXCLUDED.data;`;
  }
  const cols = TABLES[table];
  if (table === 'city_metro_groups') {
    return `INSERT INTO public.city_metro_groups (parent_city_id, member_city_id)
SELECT (x ->> 'parent_city_id')::uuid, (x ->> 'member_city_id')::uuid FROM jsonb_array_elements(${doc}::jsonb) x
ON CONFLICT (parent_city_id, member_city_id) DO NOTHING;`;
  }
  if (table === 'geo_zone_overrides') {
    return `INSERT INTO public.geo_zone_overrides AS t (city_id, zone, district_id, source)
SELECT p.city_id, p.zone, p.district_id, p.source FROM jsonb_populate_recordset(NULL::public.geo_zone_overrides, ${doc}::jsonb) p
ON CONFLICT (city_id, zone, district_id) DO UPDATE SET source = EXCLUDED.source WHERE t.source IS DISTINCT FROM EXCLUDED.source;`;
  }
  if (table === 'geo_elements') {
    const geom = "extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(x ->> 'geom'), 4326)";
    const centroid = "CASE WHEN jsonb_typeof(x -> 'centroid_geog') = 'object' THEN extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(x ->> 'centroid_geog'), 4326)::extensions.geography END";
    return `INSERT INTO public.geo_elements AS t (id, ${list(cols)}, geom, centroid_geog, created_at, updated_at)
SELECT p.id, ${list(cols, 'p.')}, ${geom}, ${centroid}, now(), now()
FROM jsonb_array_elements(${doc}::jsonb) x, jsonb_populate_record(NULL::public.geo_elements, x - 'geom' - 'centroid_geog') p
ON CONFLICT (id) DO UPDATE SET (${list(cols)}, geom, centroid_geog, updated_at) = (${list(cols, 'EXCLUDED.')}, EXCLUDED.geom, EXCLUDED.centroid_geog, now())
WHERE (${list(cols, 't.')}, extensions.ST_AsBinary(t.geom), extensions.ST_AsBinary(t.centroid_geog::extensions.geometry))
  IS DISTINCT FROM (${list(cols, 'EXCLUDED.')}, extensions.ST_AsBinary(EXCLUDED.geom), extensions.ST_AsBinary(EXCLUDED.centroid_geog::extensions.geometry));`;
  }
  // regions, cities, districts: their own triggers move updated_at and version on a real update.
  return `INSERT INTO public.${table} AS t (id, ${list(cols)}, custom_data)
SELECT p.id, ${list(cols, 'p.')}, '{}'::jsonb FROM jsonb_populate_recordset(NULL::public.${table}, ${doc}::jsonb) p
ON CONFLICT (id) DO UPDATE SET (${list(cols)}) = (${list(cols, 'EXCLUDED.')})
WHERE (${list(cols, 't.')}) IS DISTINCT FROM (${list(cols, 'EXCLUDED.')});`;
}

/**
 * The map's boundaries, built in the database from the districts just loaded: one row per district
 * with an SPL id and a boundary. A boundary that is not valid GeoJSON is skipped (counted in a notice).
 */
export function boundariesSql(districtIds) {
  return `DO $geo_boundaries$
DECLARE d record; g jsonb; bad int := 0;
BEGIN
  FOR d IN SELECT id, spl_district_id, city_id, region_id, boundary_geojson FROM public.districts
           WHERE id = ANY (${dollar(`{${districtIds.join(',')}}`)}::uuid[]) AND boundary_geojson IS NOT NULL AND spl_district_id IS NOT NULL LOOP
    BEGIN
      g := d.boundary_geojson::jsonb;
      IF g ->> 'type' = 'Feature' THEN g := g -> 'geometry'; END IF;
      INSERT INTO public.district_boundaries AS b (district_record_id, spl_district_id, city_id, region_id, geom, geometry_type, boundary_source, is_active)
      VALUES (d.id, d.spl_district_id, d.city_id, d.region_id,
        extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(g::text), 4326), g ->> 'type', 'reference', true)
      ON CONFLICT (spl_district_id) DO UPDATE SET district_record_id = EXCLUDED.district_record_id, city_id = EXCLUDED.city_id,
        region_id = EXCLUDED.region_id, geom = EXCLUDED.geom, geometry_type = EXCLUDED.geometry_type, boundary_updated_at = now(), is_active = true
      WHERE (b.district_record_id, b.city_id, b.region_id, b.geometry_type, extensions.ST_AsBinary(b.geom))
        IS DISTINCT FROM (EXCLUDED.district_record_id, EXCLUDED.city_id, EXCLUDED.region_id, EXCLUDED.geometry_type, extensions.ST_AsBinary(EXCLUDED.geom));
    EXCEPTION WHEN others THEN bad := bad + 1;
    END;
  END LOOP;
  IF bad > 0 THEN RAISE NOTICE 'geography: % boundaries were not valid GeoJSON and were skipped', bad; END IF;
END
$geo_boundaries$;`;
}

/** Splits rows into batches whose statement stays under the limit. */
export function batches(table, rows, limit = MAX_STATEMENT_BYTES) {
  const out = [];
  let batch = [], size = 0;
  for (const row of rows) {
    const bytes = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes + 4000 > limit) throw new Error(`${table} ${row.id ?? ''}: one row is over the request limit.`);
    if (batch.length && size + bytes + 4000 > limit) { out.push(batch); batch = []; size = 0; }
    batch.push(row); size += bytes;
  }
  if (batch.length) out.push(batch);
  return out.map((b) => ({ table, rows: b.length, sql: upsertSql(table, b) }));
}

/** Every statement of a load, in order. */
export function plan(bundle, limit = MAX_STATEMENT_BYTES) {
  const steps = [];
  for (const table of ['countries', 'regions', 'cities', 'city_metro_groups', 'districts']) steps.push(...batches(table, bundle.tables[table], limit));
  const withBoundary = bundle.tables.districts.filter((r) => r.boundary_geojson && r.spl_district_id).map((r) => r.id);
  for (let i = 0; i < withBoundary.length; i += 5000) {
    steps.push({ table: 'district_boundaries', rows: Math.min(5000, withBoundary.length - i), sql: boundariesSql(withBoundary.slice(i, i + 5000)) });
  }
  for (const table of ['geo_zone_overrides', 'geo_elements']) steps.push(...batches(table, bundle.tables[table], limit));
  return steps;
}

export const COUNT_SQL = `SELECT
  (SELECT count(*) FROM public.records WHERE model_id = '${COUNTRIES_MODEL}') AS countries,
  (SELECT count(*) FROM public.regions) AS regions, (SELECT count(*) FROM public.cities) AS cities,
  (SELECT count(*) FROM public.districts) AS districts, (SELECT count(*) FROM public.district_boundaries) AS boundaries,
  (SELECT count(*) FROM public.city_metro_groups) AS city_metro_groups, (SELECT count(*) FROM public.geo_zone_overrides) AS geo_zone_overrides, (SELECT count(*) FROM public.geo_elements) AS geo_elements;`;

async function registryFor(supplied) {
  if (supplied) return supplied;
  const { readRegistry } = await import('./lib/registry.mjs');
  return readRegistry({ source: 'file' });
}

/** The target company; one outside the test ring needs its slug repeated with --allow-company. */
export async function resolveTarget({ slug, ref, allowCompany }, suppliedRegistry) {
  if (isSourceRef(ref)) throw new Error('That is the project the geography was copied from; it is never a target.');
  const registry = await registryFor(suppliedRegistry);
  const { testCompanySelection } = await import('./lib/registry.mjs');
  const company = Object.values(registry.companies ?? {}).find((c) => (slug && c.slug === slug) || (ref && c.ref === ref));
  if (!company) throw new Error(`No registered company for ${slug ?? ref}.`);
  if (isSourceRef(company.ref)) throw new Error('That is the project the geography was copied from; it is never a target.');
  if (slug && ref && company.ref !== ref) throw new Error('--slug and --ref name different companies.');
  const isTest = testCompanySelection(registry).tests.some((t) => t.slug === company.slug);
  if (!isTest && allowCompany !== company.slug) {
    throw new Error(`${company.slug} is not a test company; repeat its slug with --allow-company ${company.slug} to load it.`);
  }
  return { company, isTest };
}

/** Sends the plan; returns the target's counts afterwards. */
export async function load(ref, bundle, runSql, log = () => {}) {
  if (isSourceRef(ref)) throw new Error('That is the project the geography was copied from; it is never a target.');
  const steps = plan(bundle);
  let n = 0;
  for (const step of steps) {
    n += 1;
    await runSql(ref, step.sql);
    log(`  ${n}/${steps.length} ${step.table}: ${step.rows} rows`);
  }
  const [after] = await runSql(ref, COUNT_SQL);
  return after;
}

export async function main(args = process.argv.slice(2), { registry, runSql, out = console.log, error = console.error } = {}) {
  const flag = (name) => { const i = args.indexOf(`--${name}`); return i === -1 ? undefined : args[i + 1]; };
  const slug = flag('slug');
  const ref = flag('ref');
  if (!slug && !ref) { error('Pass --slug <company> or --ref <project ref>.'); return 2; }
  let target, bundle, summary;
  try {
    target = await resolveTarget({ slug, ref, allowCompany: flag('allow-company') }, registry);
    bundle = readBundle(resolve(flag('dir') ?? DATA_DIR));
    summary = summarize(bundle);
  } catch (e) { error(e.message); return 2; }
  const { counts, orphans } = summary;
  out(`Company ${target.company.slug} (${target.company.ref})${target.isTest ? ', test ring' : ''}`);
  out(`Bundle: ${bundle.manifest.source}, exported ${bundle.manifest.exported_on}`);
  out(`  ${Object.entries(counts).map(([t, c]) => `${t} ${c}`).join(', ')}`);
  const loose = Object.entries(orphans).filter(([, c]) => c > 0);
  if (loose.length) out(`  links to rows not in the bundle: ${loose.map(([k, c]) => `${k} ${c}`).join(', ')}`);
  const steps = plan(bundle);
  out(`  ${steps.length} statements, largest ${Math.max(...steps.map((s) => Buffer.byteLength(s.sql)))} bytes`);
  if (!args.includes('--apply')) { out('Dry run: nothing written. Add --apply to load.'); return 0; }
  const query = runSql ?? (await import('./lib/supabase.mjs')).runSql;
  const after = await load(target.company.ref, bundle, query, out);
  out(`Now in ${target.company.slug}: ${Object.entries(after ?? {}).map(([t, c]) => `${t} ${c}`).join(', ')}`);
  return 0;
}

/** Onboarding step for new-company.mjs: loads the bundle into the new company (skipped until the bundle is in the repository). */
export async function geographyStep(ctx, { dir = DATA_DIR } = {}) {
  if (ctx.dryRun) return { status: 'skipped', detail: 'dry run' };
  if (!existsSync(join(dir, 'manifest.json'))) return { status: 'skipped', detail: 'no reference geography bundle in data/geography yet (docs/geography.md)' };
  const present = await ctx.runSql(ctx.ref, "SELECT to_regclass('public.geo_elements') IS NOT NULL AND to_regclass('public.district_boundaries') IS NOT NULL AS present");
  if (!present[0]?.present) return { status: 'skipped', detail: 'the geography tables are not in this chain yet' };
  const bundle = readBundle(dir);
  summarize(bundle);
  const after = await load(ctx.ref, bundle, ctx.runSql);
  return `reference geography: ${Object.entries(after ?? {}).map(([t, c]) => `${t} ${c}`).join(', ')}`;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((code) => { process.exitCode = code; }).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
