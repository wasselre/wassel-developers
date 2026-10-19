// Local PGlite checks for 20261019200000 (2026-10-19): the device record
// cache's database functions page, count and repair exactly the rows the
// login read returns to the same caller — ordinary models from records_boot
// (without the server-only keys), frozen models from unified_records — under
// the caller's own row security, and signed-in users may read the two
// device-cache flags and no other. Synthetic data only.
// Run: node scripts/test-record-cache-database.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const OWNER = '00000000-0000-4000-8000-000000000001';
const REP = '00000000-0000-4000-8000-000000000002';
const NOBODY = '00000000-0000-4000-8000-000000000009';
const ZERO = '00000000-0000-0000-0000-000000000000';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
GRANT USAGE ON SCHEMA public, auth, alkhoyool_private TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE NOT NULL, is_hardcoded boolean NOT NULL DEFAULT false);
GRANT SELECT ON public.models TO anon, authenticated, service_role;
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL,
  created_by_user_id uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1);
ALTER TABLE public.records ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.records TO anon, authenticated, service_role;
-- Shape of production: the owner sees every row, anyone else only rows they own.
CREATE POLICY owner_all ON public.records FOR ALL TO authenticated USING (auth.uid() = '${OWNER}') WITH CHECK (auth.uid() = '${OWNER}');
CREATE POLICY own_rows ON public.records FOR ALL TO authenticated USING (created_by_user_id = auth.uid()) WITH CHECK (created_by_user_id = auth.uid());
-- The production triggers every change relies on.
CREATE FUNCTION public.records_bump_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF OLD.version = NEW.version THEN NEW.version := OLD.version + 1; END IF; RETURN NEW; END $$;
CREATE TRIGGER records_bump_version_trigger BEFORE UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION records_bump_version();
CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = clock_timestamp(); RETURN NEW; END $$;
CREATE TRIGGER set_updated_at_records BEFORE UPDATE ON public.records FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
-- A frozen model in its own table, read through unified_records like cities.
CREATE TABLE public.cities(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 1);
ALTER TABLE public.cities ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.cities TO authenticated, service_role;
CREATE POLICY signed_in ON public.cities FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE TRIGGER bump_version_trigger BEFORE UPDATE ON public.cities FOR EACH ROW EXECUTE FUNCTION records_bump_version();
CREATE TRIGGER set_updated_at_cities BEFORE UPDATE ON public.cities FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TABLE public.feature_flags(key text PRIMARY KEY, enabled boolean NOT NULL DEFAULT true, description text, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.feature_flags TO anon, authenticated, service_role;
CREATE POLICY account_boundary ON public.feature_flags AS RESTRICTIVE FOR ALL TO anon, authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY administrator ON public.feature_flags FOR ALL TO authenticated USING (auth.uid() = '${OWNER}');
INSERT INTO public.feature_flags(key, enabled) VALUES ('sales_assistant_enabled', true);
`);

const boot = readdirSync('supabase/migrations').find((n) => n.endsWith('_alkhoyool_boot_records_slim.sql'));
await db.exec(readFileSync('supabase/migrations/' + boot, 'utf8'));
const q = async (text, args = []) => (await db.query(text, args)).rows;
const one = async (text, args = []) => (await q(text, args))[0];
const CITIES = (await one(`insert into models(name, is_hardcoded) values('cities', true) returning id`)).id;
await db.exec(`
CREATE VIEW public.cities_v WITH (security_invoker = true) AS
  SELECT c.id, '${CITIES}'::uuid AS model_id, jsonb_build_object('name', c.name) AS data, NULL::uuid AS created_by_user_id,
         c.created_at, c.updated_at, c.version FROM public.cities c;
CREATE VIEW public.unified_records WITH (security_invoker = true) AS
  SELECT r.id, r.model_id, r.data, r.created_by_user_id, r.created_at, r.updated_at, r.version FROM public.records r
  UNION ALL
  SELECT v.id, v.model_id, v.data, v.created_by_user_id, v.created_at, v.updated_at, v.version FROM public.cities_v v;
GRANT SELECT ON public.unified_records, public.cities_v TO authenticated, service_role;
`);
const migration = readdirSync('supabase/migrations').find((n) => n.endsWith('_alkhoyool_record_cache.sql'));
const sql = readFileSync('supabase/migrations/' + migration, 'utf8');
await db.exec(sql);

const asUser = async (user, fn) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await fn(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const model = async (name) => (await one('insert into models(name) values($1) returning id', [name])).id;
const CLIENTS = await model('clients');
const OPTIONS = await model('client_property_options');
const insert = async (modelId, data, createdBy = OWNER, updatedAt = null) => (await one(
  `insert into records(model_id, data, created_by_user_id, updated_at) values($1,$2,$3,coalesce($4::timestamptz, now())) returning id`,
  [modelId, JSON.stringify(data), createdBy, updatedAt],
)).id;

const t0 = '2026-10-19T08:00:00+00:00';
const ts = (s) => new Date(Date.parse(t0) + s * 1000).toISOString();
const c1 = await insert(CLIENTS, { client_name: 'A', source_import: { file: 'x.xlsx' } }, OWNER, ts(1));
const c2 = await insert(CLIENTS, { client_name: 'B' }, REP, ts(2));
const o1 = await insert(OPTIONS, { client_id: c1, source_import_hash: 'h1' }, OWNER, ts(3));
const o2 = await insert(OPTIONS, { client_id: c2 }, REP, ts(3));
const o3 = await insert(OPTIONS, { client_id: c2 }, REP, ts(4));
const city = (await one(`insert into cities(name, updated_at) values('Riyadh', $1) returning id`, [ts(5)])).id;

const delta = (models, after, afterId = ZERO, limit = 1000) =>
  q('select id, model_id, data, version, updated_at from record_cache_delta($1::uuid[], $2::timestamptz, $3::uuid, $4)', [models, after, afterId, limit]);
const digest = async (models) => Object.fromEntries((await q('select model_id, n::int, v::int from record_cache_digest($1::uuid[])', [models]))
  .map((r) => [r.model_id, [r.n, r.v]]));

let passed = 0;
async function test(label, body) {
  try { await body(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e); process.exit(1); }
}

await test('the delta pages rows after the cursor in (updated_at, id) order, server-only keys left out', async () => {
  await asUser(OWNER, async () => {
    const all = await delta([CLIENTS, OPTIONS, CITIES], ts(0));
    assert.deepEqual(all.map((r) => r.id), [c1, c2, ...[o1, o2].sort(), o3, city]);
    assert.equal('source_import' in all[0].data, false);
    assert.equal('source_import_hash' in all.find((r) => r.id === o1).data, false);
    assert.equal(all.find((r) => r.id === city).data.name, 'Riyadh');
    // Strictly after (ts, id): the row AT the cursor is not repeated.
    const after = await delta([CLIENTS, OPTIONS], ts(1), c1);
    assert.deepEqual(after.map((r) => r.id), [c2, ...[o1, o2].sort(), o3]);
    // Pages of two, chained by the last row's position, cover everything once.
    const seen = [];
    let cur = { ts: ts(0), id: ZERO };
    for (;;) {
      const page = await delta([CLIENTS, OPTIONS, CITIES], cur.ts, cur.id, 2);
      seen.push(...page.map((r) => r.id));
      if (page.length < 2) break;
      const last = page[page.length - 1];
      cur = { ts: last.updated_at instanceof Date ? last.updated_at.toISOString() : last.updated_at, id: last.id };
    }
    assert.deepEqual(seen, all.map((r) => r.id));
    // Only the models asked for.
    assert.deepEqual((await delta([CITIES], ts(0))).map((r) => r.id), [city]);
    assert.equal((await delta([], ts(0))).length, 0);
    // The limit is capped to 1..1000.
    assert.equal((await delta([CLIENTS, OPTIONS, CITIES], ts(0), ZERO, 0)).length, 1);
  });
});

await test('an update moves the row past the cursor with a higher version', async () => {
  const before = await asUser(OWNER, () => digest([OPTIONS]));
  await q(`update records set data = data || '{"status":"interested"}' where id = $1`, [o2]);
  await asUser(OWNER, async () => {
    const rows = await delta([OPTIONS], ts(4), o3);
    assert.deepEqual(rows.map((r) => [r.id, r.version]), [[o2, 2]]);
    const after = await digest([OPTIONS]);
    assert.deepEqual(after[OPTIONS], [before[OPTIONS][0], before[OPTIONS][1] + 1]);
  });
});

await test('the digest counts rows and sums versions per model under the caller\'s row security', async () => {
  await asUser(OWNER, async () => {
    const d = await digest([CLIENTS, OPTIONS, CITIES]);
    assert.deepEqual(d[CLIENTS], [2, 2]);
    assert.deepEqual(d[OPTIONS], [3, 4]);
    assert.deepEqual(d[CITIES], [1, 1]);
  });
  await asUser(REP, async () => {
    const d = await digest([CLIENTS, OPTIONS]);
    assert.deepEqual(d[CLIENTS], [1, 1]);
    assert.deepEqual(d[OPTIONS], [2, 3]);
    // A model with no visible rows is simply absent (the browser reads 0/0).
    assert.equal((await digest([CITIES]))[CITIES][0], 1);
  });
  await asUser(NOBODY, async () => {
    const d = await digest([CLIENTS, OPTIONS]);
    assert.deepEqual(d, {});
  });
});

await test('a delete and a row leaving the caller\'s scope show up in the digest, not the delta', async () => {
  await q('delete from records where id = $1', [o3]);
  await q('update records set created_by_user_id = $2 where id = $1', [o2, OWNER]);
  await asUser(REP, async () => {
    assert.deepEqual((await delta([OPTIONS], ts(4), o3)).map((r) => r.id), []);
    assert.equal((await digest([OPTIONS]))[OPTIONS], undefined);
  });
  await asUser(OWNER, async () => {
    assert.deepEqual((await digest([OPTIONS]))[OPTIONS], [2, 4]);
  });
});

await test('ids lists [id, version] of the visible rows of one model; rows returns them by id', async () => {
  await asUser(OWNER, async () => {
    const ids = (await one('select record_cache_ids($1) as j', [OPTIONS])).j;
    assert.deepEqual(new Map(ids), new Map([[o1, 1], [o2, 3]]));
    const rows = await q('select id, data from record_cache_rows($1, $2::uuid[])', [OPTIONS, [o1, o2, c1, o3]]);
    assert.deepEqual(rows.map((r) => r.id).sort(), [o1, o2].sort());
    assert.equal('source_import_hash' in rows.find((r) => r.id === o1).data, false);
    const cityIds = (await one('select record_cache_ids($1) as j', [CITIES])).j;
    assert.deepEqual(cityIds, [[city, 1]]);
    const cityRows = await q('select id, data from record_cache_rows($1, $2::uuid[])', [CITIES, [city]]);
    assert.equal(cityRows[0].data.name, 'Riyadh');
  });
  await asUser(REP, async () => {
    assert.deepEqual((await one('select record_cache_ids($1) as j', [OPTIONS])).j, []);
    assert.deepEqual(await q('select id from record_cache_rows($1, $2::uuid[])', [CLIENTS, [c1, c2]]), [{ id: c2 }]);
  });
});

await test('a frozen model is read only from its own table, never twice', async () => {
  // A stray records row carrying a frozen model's id must not double-count.
  await q('insert into records(model_id, data, created_by_user_id) values($1, $2, $3)', [CITIES, '{"name":"stray"}', OWNER]);
  await asUser(OWNER, async () => {
    const d = await digest([CITIES]);
    const viaBoot = await one('select count(*)::int n from unified_records where model_id = $1', [CITIES]);
    assert.equal(d[CITIES][0], viaBoot.n, 'the digest counts what the login read of unified_records returns');
    const rows = await delta([CITIES], ts(0));
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  });
  await q('delete from records where model_id = $1', [CITIES]);
});

await test('the clock is the database\'s now()', async () => {
  const r = await asUser(OWNER, () => one('select record_cache_clock() = now() as same'));
  assert.equal(r.same, true);
});

await test('closed to anon, open to signed-in users, STABLE and SECURITY INVOKER', async () => {
  await db.exec('SET ROLE anon');
  try {
    await assert.rejects(q('select * from record_cache_digest($1::uuid[])', [[CLIENTS]]), /permission denied/);
    await assert.rejects(q('select record_cache_clock()'), /permission denied/);
  } finally { await db.exec('RESET ROLE'); }
  const fns = await q(`select p.proname, p.prosecdef, p.provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'record_cache_%' order by 1`);
  assert.equal(fns.length, 5);
  for (const f of fns) {
    assert.equal(f.prosecdef, false, `${f.proname} runs as the caller`);
    assert.equal(f.provolatile, 's', `${f.proname} is STABLE`);
  }
});

await test('signed-in users read the two device-cache flags and no other; both ship off', async () => {
  const rep = await asUser(REP, () => q('select key, enabled from feature_flags order by key'));
  assert.deepEqual(rep, [{ key: 'config_cache', enabled: false }, { key: 'record_cache', enabled: false }]);
  const owner = await asUser(OWNER, () => q('select key from feature_flags order by key'));
  assert.deepEqual(owner.map((r) => r.key), ['config_cache', 'record_cache', 'sales_assistant_enabled']);
  const nobody = await asUser('', () => q('select key from feature_flags'));
  assert.deepEqual(nobody, []);
});

console.log(`${passed} record-cache checks passed.`);
