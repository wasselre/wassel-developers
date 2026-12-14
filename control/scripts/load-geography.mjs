#!/usr/bin/env node
// Turns the reference geography bundle (data/geography, docs/geography.md) into the SQL that fills HQ's own copy of it
// (public.hq_geo_countries, hq_geo_regions, hq_geo_cities, hq_geo_districts; control migration 20261215100000), for the
// sales location picker and map. Names, parents and centres only, no shapes. It never connects to a database: it writes
// the SQL to the file given with --out (or prints it), and someone runs it with scripts/db.mjs --write against Control.
//
//   node control/scripts/load-geography.mjs [--dir data/geography] --out /tmp/hq-geography.sql
//
// Every row is an upsert by the bundle's own id that changes a row only when a value differs, so a second run writes
// nothing. Rows whose parent is not in the bundle are left out and counted. A city's centre is the middle of its
// districts' centres (the bundle has no city point).
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const LEVELS = ['countries', 'regions', 'cities', 'districts'];
const BATCH = 500;

export function readBundle(dir) {
  const read = (name) => gunzipSync(readFileSync(join(dir, `${name}.ndjson.gz`))).toString('utf8')
    .split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  return Object.fromEntries(LEVELS.map((level) => [level, read(level)]));
}

const text = (value, max) => {
  if (value === null || value === undefined) return null;
  const clean = String(value).trim();
  return clean ? clean.slice(0, max) : null;
};
const coord = (value, limit) => (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit ? Math.round(value * 1e6) / 1e6 : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The bundle as HQ's four tables, with the rows left out (no name, a bad id, or a parent that is not there). */
export function mapBundle(bundle) {
  const skipped = { countries: 0, regions: 0, cities: 0, districts: 0 };
  const countries = [];
  for (const row of bundle.countries) {
    const data = row.data ?? row;
    const nameAr = text(data.name_ar ?? data.display_name, 120);
    if (!UUID.test(row.id ?? '') || !nameAr) { skipped.countries += 1; continue; }
    countries.push({ id: row.id, iso_code: /^[A-Z]{2}$/.test(data.iso_code ?? '') ? data.iso_code : null, name_ar: nameAr,
      name_en: text(data.name_en, 120), active: data.is_active !== false });
  }
  const known = (rows) => new Set(rows.map((row) => row.id));
  const countryIds = known(countries);
  const regions = [];
  for (const row of bundle.regions) {
    const nameAr = text(row.name_ar, 120);
    if (!UUID.test(row.id ?? '') || !nameAr || !countryIds.has(row.country_lookup)) { skipped.regions += 1; continue; }
    regions.push({ id: row.id, country_id: row.country_lookup, name_ar: nameAr, name_en: text(row.name_en, 120), active: row.is_active !== false });
  }
  const regionIds = known(regions);
  const cityRows = [];
  for (const row of bundle.cities) {
    const nameAr = text(row.name_ar ?? row.display_name, 120);
    if (!UUID.test(row.id ?? '') || !nameAr || !regionIds.has(row.region_lookup)) { skipped.cities += 1; continue; }
    cityRows.push({ id: row.id, region_id: row.region_lookup, name_ar: nameAr, name_en: text(row.name_en, 120), active: row.is_active !== false });
  }
  const cityIds = known(cityRows);
  const districts = [];
  const sums = new Map();
  for (const row of bundle.districts) {
    const nameAr = text(row.name_ar ?? row.display_name, 160);
    if (!UUID.test(row.id ?? '') || !nameAr || !cityIds.has(row.city_lookup)) { skipped.districts += 1; continue; }
    const lat = coord(row.center_lat ?? row.centroid_lat, 90);
    const lng = coord(row.center_lng ?? row.centroid_lng, 180);
    const both = lat !== null && lng !== null;
    districts.push({ id: row.id, city_id: row.city_lookup, name_ar: nameAr, name_en: text(row.name_en, 160),
      center_lat: both ? lat : null, center_lng: both ? lng : null, active: row.is_active !== false });
    if (both && row.is_active !== false) {
      const sum = sums.get(row.city_lookup) ?? { lat: 0, lng: 0, n: 0 };
      sums.set(row.city_lookup, { lat: sum.lat + lat, lng: sum.lng + lng, n: sum.n + 1 });
    }
  }
  const cities = cityRows.map((city) => {
    const sum = sums.get(city.id);
    return { ...city, center_lat: sum ? Math.round((sum.lat / sum.n) * 1e6) / 1e6 : null, center_lng: sum ? Math.round((sum.lng / sum.n) * 1e6) / 1e6 : null };
  });
  const order = (rows) => rows.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { rows: { countries: order(countries), regions: order(regions), cities: order(cities), districts: order(districts) }, skipped };
}

const COLUMNS = {
  countries: ['id', 'iso_code', 'name_ar', 'name_en', 'active'],
  regions: ['id', 'country_id', 'name_ar', 'name_en', 'active'],
  cities: ['id', 'region_id', 'name_ar', 'name_en', 'center_lat', 'center_lng', 'active'],
  districts: ['id', 'city_id', 'name_ar', 'name_en', 'center_lat', 'center_lng', 'active'],
};

const literal = (value) => {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
};

/** One idempotent upsert per batch of rows: inserted when missing, updated only when a value differs. */
export function upsertSql(level, rows) {
  const table = `public.hq_geo_${level}`;
  const columns = COLUMNS[level];
  const statements = [];
  for (let start = 0; start < rows.length; start += BATCH) {
    const values = rows.slice(start, start + BATCH).map((row) => `(${columns.map((column) => `${literal(row[column])}${column === 'id' || column.endsWith('_id') ? '::uuid' : ''}`).join(', ')})`);
    const rest = columns.filter((column) => column !== 'id');
    statements.push(`INSERT INTO ${table} AS t (${columns.join(', ')}) VALUES\n${values.join(',\n')}\n`
      + `ON CONFLICT (id) DO UPDATE SET ${rest.map((column) => `${column} = EXCLUDED.${column}`).join(', ')}\n`
      + `WHERE (${rest.map((column) => `t.${column}`).join(', ')}) IS DISTINCT FROM (${rest.map((column) => `EXCLUDED.${column}`).join(', ')});`);
  }
  return statements;
}

export function geographySql(bundle) {
  const { rows, skipped } = mapBundle(bundle);
  const parts = ['-- HQ geography (control/scripts/load-geography.mjs). Rerunning it changes nothing.', 'BEGIN;'];
  for (const level of LEVELS) parts.push(...upsertSql(level, rows[level]));
  // Then, once the cities are there, the companies whose location is empty take the place their research city text
  // reads as (control_private.hq_sales_backfill_places: ids already set are never touched; a rerun changes nothing).
  // Its answer lists how many got a city, a region only, and the spellings left unmatched.
  parts.push('COMMIT;', 'SELECT control_private.hq_sales_backfill_places() AS backfill;', '');
  return { sql: parts.join('\n'), counts: Object.fromEntries(LEVELS.map((level) => [level, rows[level].length])), skipped };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const dir = resolve(option('--dir') ?? join(ROOT, 'data/geography'));
  const { sql, counts, skipped } = geographySql(readBundle(dir));
  const out = option('--out');
  if (out) writeFileSync(out, sql);
  else process.stdout.write(sql);
  console.error(`Rows: ${JSON.stringify(counts)}; left out: ${JSON.stringify(skipped)}; ${Buffer.byteLength(sql)} bytes${out ? ` written to ${out}` : ''}.`);
}
