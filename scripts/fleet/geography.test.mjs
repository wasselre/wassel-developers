import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { batches, geographyStep, isSourceRef, main, plan, readBundle, summarize, TABLES, upsertSql } from './geography.mjs';

const registry = {
  companies: {
    test: { slug: 'test', ref: 'faketestproject00001' },
    acme: { slug: 'acme', ref: 'fakeotherproject0002' },
  },
};
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const square = JSON.stringify({ type: 'Polygon', coordinates: [[[46.6, 24.6], [46.7, 24.6], [46.7, 24.7], [46.6, 24.6]]] });

export const FIXTURE = {
  countries: [{ id: 'd15a0003-0000-4000-8000-000000000001', data: { name_ar: 'السعودية', name_en: 'Saudi Arabia', iso_code: 'SA', is_active: true } }],
  regions: [{ id: id(2), name_ar: 'منطقة الرياض', name_en: 'Riyadh Region', spl_region_id: '1', country_code: 'SA', country_lookup: 'd15a0003-0000-4000-8000-000000000001', is_active: true }],
  cities: [{ id: id(3), name_ar: 'الرياض', name_en: 'Riyadh', display_name: 'الرياض', spl_city_id: '3', region_lookup: id(2), country_code: 'SA', is_active: true }],
  districts: [
    { id: id(4), name_ar: 'العليا', name_en: 'Al Olaya', display_name: 'العليا', spl_district_id: '10', city_lookup: id(3), city_id: '3', region_id: '1',
      centroid_lat: 24.69, centroid_lng: 46.68, boundary_geojson: square, country_code: 'SA', is_active: true },
    { id: id(5), name_ar: 'الملز', name_en: 'Al Malaz', display_name: 'الملز', spl_district_id: '11', city_lookup: id(3), city_id: '3', region_id: '1',
      centroid_lat: 24.66, centroid_lng: 46.73, country_code: 'SA', is_active: true },
  ],
  city_metro_groups: [{ parent_city_id: id(3), member_city_id: id(3) }],
  geo_zone_overrides: [{ city_id: '3', zone: 'north', district_id: id(4), source: 'curated' }],
  geo_elements: [{ id: id(6), element_type: 'road', geom_kind: 'line', name_ar: 'طريق الملك فهد', city_id: '3', validation_status: 'valid', is_active: true,
    review_status: 'approved', is_searchable: true, is_verified: true, is_approximate: false, country_code: 'SA',
    geom: { type: 'LineString', coordinates: [[46.6, 24.6], [46.7, 24.7]] }, centroid_geog: { type: 'Point', coordinates: [46.65, 24.65] } }],
};

/** Writes a bundle the way the export does (gzip NDJSON + manifest with hashes). */
function writeBundle(tables = FIXTURE, tamper) {
  const dir = mkdtempSync(join(tmpdir(), 'geo-bundle-'));
  const files = [];
  for (const table of Object.keys(TABLES)) {
    const ndjson = (tables[table] ?? []).map((r) => JSON.stringify(r)).join('\n') + '\n';
    const gz = gzipSync(Buffer.from(ndjson));
    writeFileSync(join(dir, `${table}.ndjson.gz`), gz);
    files.push({ file: `${table}.ndjson.gz`, rows: (tables[table] ?? []).length, sha256: createHash('sha256').update(gz).digest('hex'),
      ndjson_sha256: createHash('sha256').update(ndjson).digest('hex'), ndjson_bytes: ndjson.length });
  }
  const manifest = { format: 'wassel-reference-geography/2', source: 'Fixture', exported_on: '2026-11-17', files };
  tamper?.(manifest, dir);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  return dir;
}

function run(args, results = []) {
  const lines = [], errors = [], calls = [];
  const runSql = async (ref, query) => { calls.push({ ref, query }); return results.length ? results.shift() : [{ countries: 1 }]; };
  return main(args, { registry, runSql, out: (l) => lines.push(l), error: (l) => errors.push(l) }).then((code) => ({ code, lines, errors, calls }));
}

describe('geography load command', () => {
  it('is a dry run unless --apply is given', async () => {
    const dir = writeBundle();
    const { code, lines, calls } = await run(['--slug', 'test', '--dir', dir]);
    expect(code).toBe(0);
    expect(calls).toHaveLength(0);
    const text = lines.join('\n');
    expect(text).toMatch(/countries 1, regions 1, cities 1, districts 2, city_metro_groups 1, geo_zone_overrides 1, geo_elements 1, boundaries 1/);
    expect(text).toMatch(/Dry run: nothing written/);
  });

  it('loads the test company in order and reports its counts', async () => {
    const dir = writeBundle();
    const { code, calls, lines } = await run(['--slug', 'test', '--dir', dir, '--apply']);
    expect(code).toBe(0);
    expect(new Set(calls.map((c) => c.ref))).toEqual(new Set(['faketestproject00001']));
    const order = calls.map((c) => c.query.match(/public\.(records|regions|city_metro_groups|cities|districts|district_boundaries|geo_zone_overrides|geo_elements)/)?.[1]);
    expect(order).toEqual(['records', 'regions', 'cities', 'city_metro_groups', 'districts', 'districts', 'geo_zone_overrides', 'geo_elements', 'records']);
    expect(calls[5].query).toMatch(/INSERT INTO public\.district_boundaries/);
    expect(calls.at(-1).query).toMatch(/^SELECT/);
    expect(lines.at(-1)).toMatch(/^Now in test: countries 1/);
  });

  it('refuses a company outside the test ring unless its slug is repeated, and never the source project', async () => {
    const dir = writeBundle();
    const refused = await run(['--slug', 'acme', '--dir', dir, '--apply']);
    expect(refused.code).toBe(2);
    expect(refused.calls).toHaveLength(0);
    const allowed = await run(['--slug', 'acme', '--allow-company', 'acme', '--dir', dir, '--apply']);
    expect(allowed.code).toBe(0);
    const source = ['zhqqsx', 'wealdwqzrbpwyv'].join('');
    expect(isSourceRef(source)).toBe(true);
    const bySource = await run(['--ref', source, '--allow-company', 'test', '--dir', dir, '--apply']);
    expect(bySource.code).toBe(2);
    expect(bySource.errors.join()).toMatch(/never a target/);
    expect(bySource.calls).toHaveLength(0);
    const registered = { companies: { ...registry.companies, old: { slug: 'old', ref: source } } };
    const errors = [];
    expect(await main(['--slug', 'old', '--allow-company', 'old', '--dir', dir, '--apply'], { registry: registered, runSql: async () => { throw new Error('sent'); }, out: () => {}, error: (l) => errors.push(l) })).toBe(2);
    expect(errors.join()).toMatch(/never a target/);
  });

  it('refuses a bundle whose files do not match the manifest', async () => {
    const changed = writeBundle(FIXTURE, (manifest, dir) => {
      writeFileSync(join(dir, 'cities.ndjson.gz'), gzipSync(Buffer.from('{"id":"x"}\n')));
    });
    const { code, errors, calls } = await run(['--slug', 'test', '--dir', changed, '--apply']);
    expect(code).toBe(2);
    expect(errors.join()).toMatch(/cities\.ndjson\.gz does not match/);
    expect(calls).toHaveLength(0);
    const missing = mkdtempSync(join(tmpdir(), 'geo-empty-'));
    expect(() => readBundle(missing)).toThrow(/manifest\.json missing/);
  });

  it('writes only what is missing or different (rerunnable)', () => {
    for (const table of ['regions', 'cities', 'districts']) {
      const sql = upsertSql(table, FIXTURE[table]);
      expect(sql).toMatch(/ON CONFLICT \(id\) DO UPDATE SET/);
      expect(sql).toMatch(/WHERE \(t\.[a-z_]+.*\) IS DISTINCT FROM \(EXCLUDED\./s);
      expect(sql).toMatch(/'\{\}'::jsonb/); // custom_data is never copied
      expect(sql).not.toMatch(/created_by_user_id/);
    }
    expect(upsertSql('countries', FIXTURE.countries)).toMatch(/WHERE t\.model_id = EXCLUDED\.model_id AND NOT t\.data @> EXCLUDED\.data/);
    expect(upsertSql('geo_elements', FIXTURE.geo_elements)).toMatch(/IS DISTINCT FROM/);
    expect(upsertSql('geo_zone_overrides', FIXTURE.geo_zone_overrides)).toMatch(/ON CONFLICT \(city_id, zone, district_id\)/);
    expect(upsertSql('city_metro_groups', FIXTURE.city_metro_groups)).toMatch(/ON CONFLICT \(parent_city_id, member_city_id\) DO NOTHING/);
    // Country records keep only geography keys.
    const odd = [{ id: FIXTURE.countries[0].id, data: { ...FIXTURE.countries[0].data, note: 'x' } }];
    expect(upsertSql('countries', odd)).not.toMatch(/"note"/);
    expect(plan(readBundle(writeBundle())).map((s) => s.sql)).toEqual(plan(readBundle(writeBundle())).map((s) => s.sql));
  });

  it('keeps every statement under the request limit', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ ...FIXTURE.districts[0], id: id(1000 + i), spl_district_id: String(1000 + i) }));
    const parts = batches('districts', many, 60_000);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.reduce((n, p) => n + p.rows, 0)).toBe(300);
    for (const p of parts) expect(Buffer.byteLength(p.sql)).toBeLessThan(60_000);
    expect(() => batches('districts', [{ ...FIXTURE.districts[0], boundary_geojson: 'x'.repeat(70_000) }], 60_000)).toThrow(/over the request limit/);
  });

  it('counts links to rows the bundle does not have', () => {
    const tables = { ...FIXTURE, cities: [{ ...FIXTURE.cities[0], region_lookup: id(99) }] };
    expect(summarize({ tables }).orphans).toMatchObject({ cities_without_region: 1, districts_without_city: 0 });
    expect(() => summarize({ tables: { ...FIXTURE, regions: [FIXTURE.regions[0], FIXTURE.regions[0]] } })).toThrow(/duplicate ids/);
  });

  it('new-company step: skipped in a dry run and until the bundle exists, then loads', async () => {
    await expect(geographyStep({ dryRun: true })).resolves.toMatchObject({ status: 'skipped' });
    const empty = mkdtempSync(join(tmpdir(), 'geo-none-'));
    await expect(geographyStep({ dryRun: false, ref: 'fakenewproject000003', runSql: async () => { throw new Error('sent'); } }, { dir: empty }))
      .resolves.toMatchObject({ status: 'skipped', detail: expect.stringMatching(/no reference geography bundle/) });
    const calls = [];
    const ctx = { dryRun: false, ref: 'fakenewproject000003', runSql: async (ref, q) => { calls.push(ref); return q.includes('to_regclass') ? [{ present: true }] : [{ countries: 1, districts: 2 }]; } };
    await expect(geographyStep(ctx, { dir: writeBundle() })).resolves.toMatch(/reference geography: countries 1, districts 2/);
    expect(new Set(calls)).toEqual(new Set(['fakenewproject000003']));
  });

  it('never writes the source project ref in this repository', () => {
    const source = readFileSync(new URL('./geography.mjs', import.meta.url), 'utf8');
    expect(source).not.toMatch(new RegExp(['zhqqsx', 'wealdwqzrbpwyv'].join('')));
  });
});
