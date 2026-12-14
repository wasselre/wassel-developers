// The geography loader on the real bundle: its SQL loads into the control chain, counts every row, and a second run
// changes nothing. The loader never connects; this test runs its SQL in PGlite.
import { PGlite } from '@electric-sql/pglite';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mapBundle, upsertSql } from '../scripts/load-geography.mjs';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../scripts/load-geography.mjs', import.meta.url));
const db = new PGlite();
const dir = mkdtempSync(join(tmpdir(), 'hq-geo-'));
const out = join(dir, 'geography.sql');

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
  `);
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
}, 120_000);

afterAll(async () => {
  await db.close();
  rmSync(dir, { recursive: true, force: true });
});

const counts = async () => Object.fromEntries(await Promise.all(['countries', 'regions', 'cities', 'districts'].map(async (level) =>
  [level, (await db.query(`SELECT count(*)::int AS n FROM public.hq_geo_${level}`)).rows[0].n])));

describe('load-geography', () => {
  it('writes SQL for the whole bundle that loads into the control chain, and loads again without a change', async () => {
    const report = execFileSync(process.execPath, [SCRIPT, '--out', out], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    expect(report).toBe('');
    const sql = readFileSync(out, 'utf8');
    // The companies' places from their research city text, once the cities are in.
    expect(sql.trimEnd().endsWith('SELECT control_private.hq_sales_backfill_places() AS backfill;')).toBe(true);
    await db.exec(sql);
    expect(await counts()).toEqual({ countries: 2, regions: 20, cities: 190, districts: 5129 });
    const [riyadh] = (await db.query(`SELECT c.center_lat, c.center_lng, r.name_ar FROM public.hq_geo_cities c
      JOIN public.hq_geo_regions r ON r.id = c.region_id WHERE c.name_ar = 'الرياض'`)).rows;
    expect(Number(riyadh.center_lat)).toBeGreaterThan(24);
    expect(Number(riyadh.center_lat)).toBeLessThan(25.5);
    expect(Number(riyadh.center_lng)).toBeGreaterThan(46);
    expect(Number(riyadh.center_lng)).toBeLessThan(47.5);
    const before = (await db.query(`SELECT xmin::text AS x FROM public.hq_geo_districts ORDER BY id LIMIT 1`)).rows[0].x;
    await db.exec(sql);
    expect(await counts()).toEqual({ countries: 2, regions: 20, cities: 190, districts: 5129 });
    expect((await db.query(`SELECT xmin::text AS x FROM public.hq_geo_districts ORDER BY id LIMIT 1`)).rows[0].x).toBe(before);
  }, 120_000);

  it('leaves out a row whose parent is missing, and quotes names', () => {
    const { rows, skipped } = mapBundle({
      countries: [{ id: '10000000-0000-4000-8000-000000000001', data: { iso_code: 'SA', name_ar: 'السعودية', name_en: "King's", is_active: true } }],
      regions: [{ id: '20000000-0000-4000-8000-000000000001', country_lookup: '10000000-0000-4000-8000-000000000001', name_ar: 'منطقة' },
        { id: '20000000-0000-4000-8000-000000000002', country_lookup: '10000000-0000-4000-8000-000000000099', name_ar: 'يتيمة' }],
      cities: [], districts: [],
    });
    expect(rows.regions).toHaveLength(1);
    expect(skipped.regions).toBe(1);
    expect(upsertSql('countries', rows.countries)[0]).toContain("'King''s'");
  });
});
