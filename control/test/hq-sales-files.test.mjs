// HQ sales, second part (control migration 20261215100000): the geography picker, a company's location and values,
// its files and voice notes, the transcript written by the service role only, and the storage rule. On the full chain.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const ADMIN = '00000000-0000-4000-8000-000000000501';
const SELLER = '00000000-0000-4000-8000-000000000502';
const VIEWER = '00000000-0000-4000-8000-000000000503';
const OUTSIDER = '00000000-0000-4000-8000-000000000504';
const SA = '10000000-0000-4000-8000-000000000001';
const OTHER_COUNTRY = '10000000-0000-4000-8000-000000000002';
const RIYADH_REGION = '20000000-0000-4000-8000-000000000001';
const EAST_REGION = '20000000-0000-4000-8000-000000000002';
const RIYADH = '30000000-0000-4000-8000-000000000001';
const DAMMAM = '30000000-0000-4000-8000-000000000002';
const MALQA = '40000000-0000-4000-8000-000000000001';
const SHATI = '40000000-0000-4000-8000-000000000002';
const db = new PGlite();

async function as(user, sql, params = [], aal = 'aal2') {
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`,
    [user ?? '', user ? JSON.stringify({ sub: user, aal }) : '']);
  await db.exec(`SET ROLE ${user ? 'authenticated' : 'service_role'}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
  }
}

async function call(user, fn, ...args) {
  const placeholders = args.map((arg, i) => `$${i + 1}${typeof arg === 'object' && arg !== null ? '::jsonb' : ''}`);
  const [row] = await as(user, `SELECT public.${fn}(${placeholders.join(', ')}) AS r`,
    args.map((arg) => (typeof arg === 'object' && arg !== null ? JSON.stringify(arg) : arg)));
  return row.r;
}

async function refusal(promise, code, message, detail) {
  const error = await promise.then(() => { throw new Error(`Expected ${message}`); }, (cause) => cause);
  expect(error).toMatchObject({ code, message });
  if (detail !== undefined) expect(error.detail).toBe(detail);
}

/** Reserves a place, stores an object there (as storage would), and returns the file to register. */
async function stored(user, prospect, name = 'offer.pdf', mime = 'application/pdf') {
  const { path } = await call(user, 'hq_sales_file_reserve', prospect, name);
  await db.query(`INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-sales', $1)`, [path]);
  return { path, name, mime, size: 1200 };
}

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();
  for (const file of files.filter((name) => name < '20261214200000')) await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  await db.exec(`
    INSERT INTO auth.users VALUES ('${ADMIN}');
    INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES ('${ADMIN}', 'admin@example.test', 'Admin Example');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${ADMIN}', 'hq.users.manage');
  `);
  for (const file of files.filter((name) => name >= '20261214200000')) await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  await db.exec(`
    INSERT INTO auth.users VALUES ('${SELLER}'), ('${VIEWER}'), ('${OUTSIDER}');
    INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES
      ('${SELLER}', 'seller@example.test', 'Seller Example'), ('${VIEWER}', 'viewer@example.test', NULL),
      ('${OUTSIDER}', 'outsider@example.test', NULL);
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES
      ('${SELLER}', 'hq.sales.view'), ('${SELLER}', 'hq.sales.manage'),
      ('${VIEWER}', 'hq.sales.view'), ('${OUTSIDER}', 'hq.tickets.view');
    INSERT INTO public.hq_geo_countries VALUES ('${SA}', 'SA', 'السعودية', 'Saudi Arabia', true), ('${OTHER_COUNTRY}', 'AE', 'الإمارات', 'UAE', true);
    INSERT INTO public.hq_geo_regions VALUES ('${RIYADH_REGION}', '${SA}', 'منطقة الرياض', 'Riyadh Region', true),
      ('${EAST_REGION}', '${SA}', 'المنطقة الشرقية', 'Eastern Region', true);
    INSERT INTO public.hq_geo_cities VALUES ('${RIYADH}', '${RIYADH_REGION}', 'الرياض', 'Riyadh', 24.7, 46.7, true),
      ('${DAMMAM}', '${EAST_REGION}', 'الدمام', 'Dammam', 26.4, 50.1, true);
    INSERT INTO public.hq_geo_districts VALUES ('${MALQA}', '${RIYADH}', 'الملقا', 'Al Malqa', 24.81, 46.61, true),
      ('${SHATI}', '${DAMMAM}', 'الشاطئ', 'Ash Shati', 26.45, 50.12, true);
  `);
}, 120_000);

beforeEach(async () => {
  await db.exec(`DELETE FROM public.hq_sales_prospects; DELETE FROM storage.objects;`);
});

afterAll(async () => { await db.close(); });

describe('geography', () => {
  it('lists each level under its parent, and every city for picking a city alone', async () => {
    const countries = await call(VIEWER, 'hq_sales_geo', 'countries', null);
    expect(countries.map((c) => c.ar)).toEqual(['السعودية', 'الإمارات']);
    expect((await call(VIEWER, 'hq_sales_geo', 'regions', SA)).map((r) => r.en)).toEqual(['Eastern Region', 'Riyadh Region']);
    expect((await call(VIEWER, 'hq_sales_geo', 'cities', RIYADH_REGION)).map((c) => c.id)).toEqual([RIYADH]);
    const all = await call(VIEWER, 'hq_sales_geo', 'cities', null);
    expect(all.map((c) => c.ar)).toEqual(['الدمام', 'الرياض']);
    expect(all[1]).toMatchObject({ regionAr: 'منطقة الرياض', countryId: SA, parentId: RIYADH_REGION });
    expect(await call(VIEWER, 'hq_sales_geo', 'districts', RIYADH)).toEqual([
      { id: MALQA, ar: 'الملقا', en: 'Al Malqa', parentId: RIYADH, lat: 24.81, lng: 46.61 }]);
    await refusal(call(VIEWER, 'hq_sales_geo', 'streets', null), '22023', 'invalid_request', 'level');
    await refusal(call(OUTSIDER, 'hq_sales_geo', 'countries', null), '42501', 'permission_required', 'hq.sales.view');
  });

  it('keeps the tables closed to signed-in people', async () => {
    await refusal(as(SELLER, 'SELECT * FROM public.hq_geo_cities'), '42501', /permission denied/);
    await refusal(as(SELLER, 'SELECT * FROM public.hq_sales_files'), '42501', /permission denied/);
  });
});

describe('location and values', () => {
  it('fills the levels above the deepest one given and refuses levels that do not match', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Location Example' });
    await call(SELLER, 'hq_sales_prospect_save', id, { districtId: MALQA });
    let detail = await call(VIEWER, 'hq_sales_prospect', id);
    expect(detail.location).toMatchObject({ countryId: SA, regionId: RIYADH_REGION, cityId: RIYADH, districtId: MALQA,
      cityAr: 'الرياض', districtEn: 'Al Malqa' });
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { cityId: DAMMAM, districtId: MALQA }), '22023', 'invalid_request', 'districtId');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { regionId: RIYADH_REGION, cityId: DAMMAM }), '22023', 'invalid_request', 'cityId');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { countryId: OTHER_COUNTRY, regionId: RIYADH_REGION }), '22023', 'invalid_request', 'regionId');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { cityId: 'not-an-id' }), '22023', 'invalid_request', 'cityId');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { cityId: SA }), '22023', 'invalid_request', 'cityId');
    // Sent alone, a level replaces the location as a whole: choosing a city clears the district.
    await call(SELLER, 'hq_sales_prospect_save', id, { cityId: DAMMAM });
    detail = await call(VIEWER, 'hq_sales_prospect', id);
    expect(detail.location).toMatchObject({ regionId: EAST_REGION, cityId: DAMMAM, districtId: null });
    await call(SELLER, 'hq_sales_prospect_save', id, { countryId: null, regionId: null, cityId: null, districtId: null });
    expect((await call(VIEWER, 'hq_sales_prospect', id)).location).toMatchObject({ countryId: null, cityId: null });
  });

  it('keeps the office coordinates as a pair within range, with its maps link', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Office Example' });
    await call(SELLER, 'hq_sales_prospect_save', id, { officeLat: 24.7742101, officeLng: 46.7386219,
      officeMapsUrl: 'https://www.google.com/maps/place/x/@24.7742101,46.7386219,17z' });
    const detail = await call(VIEWER, 'hq_sales_prospect', id);
    expect(detail.prospect).toMatchObject({ officeLat: 24.77421, officeLng: 46.738622 });
    expect(detail.prospect.officeMapsUrl).toMatch(/^https:\/\/www\.google\.com\/maps/);
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { officeLat: null }), '22023', 'invalid_request', 'office');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { officeLat: 91, officeLng: 46 }), '22023', 'invalid_request', 'officeLat');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { officeLat: 24, officeLng: '46' }), '22023', 'invalid_request', 'officeLng');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { officeMapsUrl: 'javascript:alert(1)' }), '22023', 'invalid_request', 'officeMapsUrl');
    await call(SELLER, 'hq_sales_prospect_save', id, { officeLat: null, officeLng: null, officeMapsUrl: null });
    expect((await call(VIEWER, 'hq_sales_prospect', id)).prospect).toMatchObject({ officeLat: null, officeLng: null, officeMapsUrl: null });
  });

  it('keeps both values in riyals, never below zero', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Value Example' });
    await call(SELLER, 'hq_sales_prospect_save', id, { projectsValueSar: 450000000, dealValueSar: 36000.555 });
    expect((await call(VIEWER, 'hq_sales_prospect', id)).prospect).toMatchObject({ projectsValueSar: 450000000, dealValueSar: 36000.56 });
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { dealValueSar: -1 }), '22023', 'invalid_request', 'dealValueSar');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { projectsValueSar: 'a lot' }), '22023', 'invalid_request', 'projectsValueSar');
    await refusal(call(VIEWER, 'hq_sales_prospect_save', id, { dealValueSar: 1 }), '42501', 'permission_required', 'hq.sales.manage');
  });

  it('shows the place names, coordinates, values and a map position in the list', async () => {
    const exact = (await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Exact', districtId: MALQA, officeLat: 24.8, officeLng: 46.6, dealValueSar: 1000 })).id;
    const district = (await call(SELLER, 'hq_sales_prospect_save', null, { name: 'District', districtId: SHATI })).id;
    const typed = (await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Typed', city: ' الرياض ' })).id;
    const nowhere = (await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Nowhere', city: 'Atlantis' })).id;
    const items = Object.fromEntries((await call(VIEWER, 'hq_sales_list')).items.map((item) => [item.id, item]));
    expect(items[exact]).toMatchObject({ regionAr: 'منطقة الرياض', cityAr: 'الرياض', districtAr: 'الملقا', districtEn: 'Al Malqa',
      officeLat: 24.8, officeLng: 46.6, dealValueSar: 1000, approxLat: null, approxOf: null });
    expect(items[district]).toMatchObject({ approxLat: 26.45, approxLng: 50.12, approxOf: 'district' });
    expect(items[typed]).toMatchObject({ cityId: null, approxLat: 24.7, approxLng: 46.7, approxOf: 'city' });
    expect(items[nowhere]).toMatchObject({ approxLat: null, approxOf: null });
    expect(items[typed]).toMatchObject({ approxCityId: RIYADH, approxCityAr: 'الرياض' });
    expect(items[district]).toMatchObject({ approxCityId: null });
  });

  it('reads the research city text as a place, suggests it to the editor, and backfills it once', async () => {
    const id = async (name, city) => (await call(SELLER, 'hq_sales_prospect_save', null, { name, city })).id;
    const noted = await id('Noted', 'الرياض (المقر)');
    const unsure = await id('Unsure', 'الدمام (محتمل)');
    const east = await id('East', 'الشرقية');
    const guessed = await id('Guessed', 'الشرقية (الدمام) - غير مؤكد');
    const nowhere = await id('Nowhere', 'Atlantis');
    const chosen = (await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Chosen', city: 'الدمام', cityId: RIYADH })).id;
    const items = Object.fromEntries((await call(VIEWER, 'hq_sales_list')).items.map((item) => [item.id, item]));
    expect(items[noted]).toMatchObject({ approxOf: 'city', approxCityId: RIYADH });
    // A guess (محتمل, غير مؤكد…) is only suggested to the editor, and not drawn on the map.
    expect((await call(VIEWER, 'hq_sales_prospect', unsure)).location.suggested).toEqual({ countryId: SA, regionId: EAST_REGION, cityId: DAMMAM, uncertain: true });
    expect(items[unsure]).toMatchObject({ approxLat: null, approxCityId: null });
    expect((await call(VIEWER, 'hq_sales_prospect', east)).location.suggested).toEqual({ countryId: SA, regionId: EAST_REGION, cityId: null, uncertain: false });
    // «الشرقية (الدمام)»: the city the bracket names.
    expect((await call(VIEWER, 'hq_sales_prospect', guessed)).location.suggested).toEqual({ countryId: SA, regionId: EAST_REGION, cityId: DAMMAM, uncertain: true });
    expect((await call(VIEWER, 'hq_sales_prospect', chosen)).location.suggested).toBeNull();

    // Only the service role runs it; ids already set are never overwritten; a second run changes nothing.
    await refusal(as(SELLER, 'SELECT control_private.hq_sales_backfill_places()'), '42501', 'permission denied for schema control_private');
    const first = (await as(null, 'SELECT control_private.hq_sales_backfill_places() AS r'))[0].r;
    expect(first).toEqual({ cities: 1, regionsOnly: 1, unmatched: [{ text: 'Atlantis', count: 1 }],
      uncertain: [{ text: 'الدمام (محتمل)', count: 1 }, { text: 'الشرقية (الدمام) - غير مؤكد', count: 1 }] });
    const rows = Object.fromEntries((await db.query('SELECT id, country_id, region_id, city_id FROM public.hq_sales_prospects')).rows.map((row) => [row.id, row]));
    expect(rows[noted]).toMatchObject({ country_id: SA, region_id: RIYADH_REGION, city_id: RIYADH });
    expect(rows[east]).toMatchObject({ region_id: EAST_REGION, city_id: null });
    expect(rows[chosen]).toMatchObject({ city_id: RIYADH });
    expect(rows[nowhere]).toMatchObject({ city_id: null, region_id: null });
    expect(rows[unsure]).toMatchObject({ city_id: null, region_id: null });
    expect(rows[guessed]).toMatchObject({ city_id: null, region_id: null });
    expect((await as(null, 'SELECT control_private.hq_sales_backfill_places() AS r'))[0].r).toEqual(
      { cities: 0, regionsOnly: 0, unmatched: [{ text: 'Atlantis', count: 1 }], uncertain: first.uncertain });
  });

  it('audits the keys sent, never a place, a value or a name', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Secret Developer' });
    await call(SELLER, 'hq_sales_prospect_save', id, { districtId: MALQA, officeLat: 24.81, officeLng: 46.61, dealValueSar: 777777 });
    const rows = (await db.query(`SELECT action, detail::text AS detail FROM public.fleet_audit WHERE action LIKE 'sales_%' ORDER BY id`)).rows;
    expect(rows.at(-1).detail).toContain('"fields": ["dealValueSar", "districtId", "officeLat", "officeLng"]');
    for (const row of rows) expect(row.detail).not.toMatch(/Secret|777777|24\.81|الملقا/);
  });
});

describe('files', () => {
  it('reserves, registers, lists and lets a file go, only with manage', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Files Example' });
    await refusal(call(VIEWER, 'hq_sales_file_reserve', id, 'offer.pdf'), '42501', 'permission_required', 'hq.sales.manage');
    const file = await stored(SELLER, id, 'عرض سعر.pdf');
    expect(file.path).toMatch(/^up\/[0-9a-f-]{36}\/pdf$|^up\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+$/);
    const kept = await call(SELLER, 'hq_sales_file_register', id, file);
    expect(kept).toMatchObject({ kind: 'file', name: 'عرض سعر.pdf', mime: 'application/pdf', size: 1200, byName: 'Seller Example' });
    expect(kept.path).toBeUndefined();
    expect((await call(VIEWER, 'hq_sales_prospect', id)).files.map((f) => f.id)).toEqual([kept.id]);
    expect((await call(VIEWER, 'hq_sales_file_get', kept.id)).path).toBe(file.path);
    await refusal(call(VIEWER, 'hq_sales_file_delete', kept.id), '42501', 'permission_required', 'hq.sales.manage');
    expect(await call(SELLER, 'hq_sales_file_delete', kept.id)).toEqual({ ok: true, deleted: kept.id, path: file.path });
    await refusal(call(SELLER, 'hq_sales_file_get', kept.id), 'P0002', 'file_not_found');
  });

  it('refuses a slot that is not the operator’s, a missing object, a wrong type or size', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Refusals Example' });
    const other = (await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Other Example' })).id;
    const file = await stored(SELLER, id);
    await refusal(call(SELLER, 'hq_sales_file_register', other, file), '22023', 'invalid_path', 'path');
    await refusal(call(SELLER, 'hq_sales_file_register', id, { ...file, mime: 'application/x-msdownload' }), '22023', 'file_type_not_allowed');
    await refusal(call(SELLER, 'hq_sales_file_register', id, { ...file, size: 60_000_000 }), '22023', 'file_too_large');
    const { path } = await call(SELLER, 'hq_sales_file_reserve', id, 'missing.pdf');
    await refusal(call(SELLER, 'hq_sales_file_register', id, { path, name: 'missing.pdf', mime: 'application/pdf', size: 5 }), 'P0002', 'file_not_stored');
  });
});

describe('voice notes', () => {
  it('logs a contact with only a voice note and copies its transcript into what happened', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Voice Example' });
    await refusal(call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit' }), '22023', 'invalid_request', 'outcome');
    const voice = { ...(await stored(SELLER, id, 'voice-note.webm', 'audio/webm')), durationS: 42.4 };
    await refusal(call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', voice: { ...voice, mime: 'application/pdf' } }),
      '22023', 'file_type_not_allowed');
    expect(await db.query('SELECT 1 FROM public.hq_sales_activities')).toMatchObject({ rows: [] });
    const added = await call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', voice });
    expect(added.voiceId).toBeTruthy();
    let detail = await call(VIEWER, 'hq_sales_prospect', id);
    expect(detail.activities[0]).toMatchObject({ outcome: null,
      voice: { id: added.voiceId, kind: 'voice', durationS: 42, transcriptStatus: 'none', activityId: added.id } });

    // A contact logged in words keeps its words; one with a voice note (or no text) takes its text afterwards.
    const plain = await call(SELLER, 'hq_sales_activity_add', id, { kind: 'call', outcome: 'Called' });
    await refusal(call(SELLER, 'hq_sales_activity_outcome', plain.id, 'x'), 'P0002', 'activity_not_found');
    await refusal(call(VIEWER, 'hq_sales_activity_outcome', added.id, 'x'), '42501', 'permission_required');
    await call(SELLER, 'hq_sales_activity_outcome', added.id, 'اتفقنا على عرض تجريبي');
    detail = await call(VIEWER, 'hq_sales_prospect', id);
    expect(detail.activities.find((a) => a.id === added.id).outcome).toBe('اتفقنا على عرض تجريبي');
    const audit = (await db.query(`SELECT detail::text AS d FROM public.fleet_audit WHERE action = 'sales_activity_added' ORDER BY id`)).rows;
    expect(audit.some((row) => row.d.includes('"voice": true'))).toBe(true);

    // Deleting the voice note leaves a line on the contact, and its text can still be changed.
    const gone = await call(SELLER, 'hq_sales_file_delete', added.voiceId);
    expect(gone.path).toBe(voice.path);
    detail = await call(VIEWER, 'hq_sales_prospect', id);
    expect(detail.activities.find((a) => a.id === added.id)).toMatchObject({ voice: null, voiceRemoved: true });
    await call(SELLER, 'hq_sales_activity_outcome', added.id, 'كتبتها بعد حذف التسجيل');
  });

  it('gives the function the time a transcript was asked, so a lost request can be marked failed', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Lost Example' });
    const voice = { ...(await stored(SELLER, id, 'v.webm', 'audio/webm')), durationS: 3 };
    const added = await call(SELLER, 'hq_sales_activity_add', id, { kind: 'call', voice });
    await call(SELLER, 'hq_sales_transcript_begin', added.voiceId);
    const job = await call(SELLER, 'hq_sales_transcript_job', added.voiceId);
    expect(job).toMatchObject({ status: 'pending', job: null });
    expect(Date.now() - new Date(job.at).getTime()).toBeLessThan(60_000);
  });

  it('lets only the service role write a transcript, and only for the current job', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Transcript Example' });
    const voice = await call(SELLER, 'hq_sales_file_register', id, { ...(await stored(SELLER, id, 'note.m4a', 'audio/mp4')), kind: 'voice' });
    await refusal(call(VIEWER, 'hq_sales_transcript_begin', voice.id), '42501', 'permission_required', 'hq.sales.manage');
    expect(await call(SELLER, 'hq_sales_transcript_begin', voice.id)).toMatchObject({ mime: 'audio/mp4' });
    await refusal(call(SELLER, 'hq_sales_transcript_begin', voice.id), '55000', 'transcript_pending');
    await refusal(as(SELLER, `SELECT public.hq_sales_transcript_result($1, 'auto:x', 'text', 'ar', NULL)`, [voice.id]), '42501', /permission denied/);
    await as(null, `SELECT public.hq_sales_transcript_result($1, 'auto:job-00000001', NULL, NULL, NULL)`, [voice.id]);
    expect(await call(SELLER, 'hq_sales_transcript_job', voice.id)).toMatchObject({ status: 'pending', job: 'auto:job-00000001' });
    await as(null, `SELECT public.hq_sales_transcript_result($1, 'auto:job-old', 'old text', 'ar', NULL)`, [voice.id]);
    expect((await call(VIEWER, 'hq_sales_file_get', voice.id)).transcriptStatus).toBe('pending');
    await as(null, `SELECT public.hq_sales_transcript_result($1, 'auto:job-00000001', 'زرنا المكتب', 'ar', NULL)`, [voice.id]);
    expect(await call(VIEWER, 'hq_sales_file_get', voice.id)).toMatchObject({ transcriptStatus: 'done', transcript: 'زرنا المكتب', transcriptLang: 'ar' });
    const audit = (await db.query(`SELECT detail::text AS d FROM public.fleet_audit WHERE action LIKE 'sales_%'`)).rows;
    for (const row of audit) expect(row.d).not.toMatch(/زرنا|note\.m4a/);
  });

  it('refuses to transcribe a document', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Document Example' });
    const doc = await call(SELLER, 'hq_sales_file_register', id, await stored(SELLER, id));
    await refusal(call(SELLER, 'hq_sales_transcript_begin', doc.id), 'P0002', 'file_not_found');
  });
});

describe('storage rule', () => {
  // Through storage's own row rules, as the signed-in operator: the policies call control_private.hq_sales_storage_ok,
  // which the operator may execute without any use of the schema.
  const reads = async (user, name, aal = 'aal2') => (await as(user, 'SELECT count(*)::int AS n FROM storage.objects WHERE name = $1', [name], aal))[0].n > 0;
  const puts = (user, name) => as(user, `INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-sales', $1)`, [name]).then(() => true, () => false);
  const removes = async (user, name) => (await as(user, 'DELETE FROM storage.objects WHERE name = $1 RETURNING 1', [name])).length > 0;

  it('lets an operator upload into their own fresh slot, read company files, and remove only an unregistered upload', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Storage Example' });
    const { path } = await call(SELLER, 'hq_sales_file_reserve', id, 'plan.pdf');
    expect(await puts(VIEWER, path)).toBe(false);
    expect(await puts(SELLER, path)).toBe(true);
    expect(await reads(SELLER, path)).toBe(true);
    expect(await reads(VIEWER, path)).toBe(false);
    expect(await removes(VIEWER, path)).toBe(false);
    expect(await removes(SELLER, path)).toBe(true);
    expect(await puts(SELLER, path)).toBe(true);
    await call(SELLER, 'hq_sales_file_register', id, { path, name: 'plan.pdf', mime: 'application/pdf', size: 10 });
    expect(await reads(VIEWER, path)).toBe(true);
    expect(await reads(OUTSIDER, path)).toBe(false);
    expect(await removes(SELLER, path)).toBe(false);
    expect(await puts(SELLER, path)).toBe(false);
    await db.query(`INSERT INTO public.control_settings(key, value) VALUES ('hq_require_aal2', 'on') ON CONFLICT (key) DO UPDATE SET value = 'on'`);
    expect(await reads(VIEWER, path, 'aal1')).toBe(false);
    // The rule itself stays out of reach by name: no use of control_private.
    await refusal(as(VIEWER, 'SELECT control_private.hq_sales_storage_ok($1, $2)', [path, 'read']), '42501', 'permission denied for schema control_private');
    const [bucket] = (await db.query(`SELECT public, file_size_limit FROM storage.buckets WHERE id = 'hq-sales'`)).rows;
    expect(bucket).toEqual({ public: false, file_size_limit: 52428800 });
  });
});
