// National Address checks (20261208073201_national_address.sql) on real PostgreSQL (PGlite): the migration twice,
// then who may check and see a buyer's or building's address, the reuse window, the pauses after Saudi Post's
// refusals, the company's monthly share, the hourly limit and what a check may record. Stand-ins only for what its functions read elsewhere (access helpers, users, records, buildings).
// Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-national-address-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION = readFileSync(new URL('../supabase/migrations/20261208073201_national_address.sql', import.meta.url), 'utf8');
const db = new PGlite();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const refusal = async (sql, args, code) => {
  try { await q(sql, args); } catch (e) { assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`); return; }
  assert.fail(`expected ${code}`);
};
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
};

const ALICE = '10000000-0000-4000-8000-000000000001';  // users.id
const ALICE_AUTH = '20000000-0000-4000-8000-000000000001';
const BOB = '10000000-0000-4000-8000-000000000002';
const BOB_AUTH = '20000000-0000-4000-8000-000000000002';
const CLIENT = '30000000-0000-4000-8000-000000000001';
const OTHER_CLIENT = '30000000-0000-4000-8000-000000000002';
const NOT_CLIENT = '30000000-0000-4000-8000-000000000003';
const BUILDING = '40000000-0000-4000-8000-000000000001';
const HIDDEN_BUILDING = '40000000-0000-4000-8000-000000000002';
const N = ['8228', '12643', '2121'];
const ADDRESS = { street: ' شارع تجريبي ', district: 'حي تجريبي', city: 'الرياض', region: null, latitude: 24.7, longitude: 46.6, building_number: '0000', extra: 'dropped' };

try {
await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA app_private;
 -- The signed-in person and their permissions come from settings a test sets.
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
 CREATE TABLE public.users(id uuid PRIMARY KEY, auth_uid uuid, is_active boolean DEFAULT true, name_ar text, name_en text, email text);
 CREATE FUNCTION app_private.app_user_id() RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active LIMIT 1 $$;
 CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
 CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql AS $$
   SELECT p_kind || ':' || p_key = ANY(string_to_array(coalesce(current_setting('test.keys', true), ''), ',')) $$;
 -- Scope stand-ins: the client or building ids the person sees.
 CREATE FUNCTION app_private.sales_client_scope(p_client uuid, p_key text) RETURNS boolean LANGUAGE sql AS $$
   SELECT app_private.has('sales', p_key) AND p_client::text = ANY(string_to_array(coalesce(current_setting('test.sees', true), ''), ',')) $$;
 CREATE FUNCTION app_private.pm_require(p_key text) RETURNS void LANGUAGE plpgsql AS $$
 BEGIN
   IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
   IF NOT app_private.has('property', p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
 END $$;
 CREATE FUNCTION app_private.pm_sees(p_key text, p_assignee uuid, p_unit uuid) RETURNS boolean LANGUAGE sql AS $$
   SELECT coalesce(p_assignee::text = ANY(string_to_array(coalesce(current_setting('test.sees', true), ''), ',')), false) $$;
 CREATE TABLE app_permission_catalog(key text PRIMARY KEY,workspace_kind text,scoped boolean,external boolean,label_en text,label_ar text,sort int);
 CREATE TABLE app_workspaces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text);
 CREATE TABLE app_workspace_roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid REFERENCES app_workspaces,key text);
 CREATE TABLE app_workspace_role_permissions(role_id uuid REFERENCES app_workspace_roles,permission_key text,scope text,PRIMARY KEY(role_id,permission_key));
 CREATE TABLE models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
 CREATE TABLE records(id uuid PRIMARY KEY, model_id uuid REFERENCES models, data jsonb DEFAULT '{}');
 CREATE TABLE app_pm_buildings(id uuid PRIMARY KEY, manager_user_id uuid);
`);
await db.exec(`
 INSERT INTO users(id, auth_uid, name_ar, name_en) VALUES ('${ALICE}', '${ALICE_AUTH}', 'أليس', 'Alice'), ('${BOB}', '${BOB_AUTH}', NULL, 'Bob');
 INSERT INTO models(name) VALUES ('clients'), ('projects');
 INSERT INTO records(id, model_id) SELECT '${CLIENT}', id FROM models WHERE name = 'clients';
 INSERT INTO records(id, model_id) SELECT '${OTHER_CLIENT}', id FROM models WHERE name = 'clients';
 INSERT INTO records(id, model_id) SELECT '${NOT_CLIENT}', id FROM models WHERE name = 'projects';
 INSERT INTO app_pm_buildings VALUES ('${BUILDING}', '${ALICE}'), ('${HIDDEN_BUILDING}', '${BOB}');
 INSERT INTO app_workspaces(id, kind) VALUES ('50000000-0000-4000-8000-000000000001', 'sales'), ('50000000-0000-4000-8000-000000000002', 'property');
 INSERT INTO app_workspace_roles(id, workspace_id, key) VALUES
  ('60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'agent'),
  ('60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', 'reception'),
  ('60000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000002', 'manager'),
  ('60000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000002', 'viewer');
 INSERT INTO app_workspace_role_permissions VALUES
  ('60000000-0000-4000-8000-000000000001', 'deals.view', 'own'),
  ('60000000-0000-4000-8000-000000000003', 'pm.properties.manage', 'all'),
  ('60000000-0000-4000-8000-000000000004', 'pm.properties.view', 'all');
`);
await db.exec(MIGRATION);
await db.exec(MIGRATION);

const as = async (uid, keys, sees = []) => {
  await db.query(`SELECT set_config('test.uid', $1, false), set_config('test.keys', $2, false), set_config('test.sees', $3, false)`, [uid ?? '', keys.join(','), sees.join(',')]);
};
const record = (auth, target, id, outcome, address = null, reason = null, reused = false, numbers = N, call = null) =>
  q(`SELECT app_national_address_record($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) AS r`, [auth, target, id, ...numbers, outcome, reason, address && JSON.stringify(address), reused, call]);
/** begin's answer without the reserved call's id, which differs every run. */
const plain = (answer) => { const { call, ...rest } = answer; if (answer.limited === false) assert.match(call, /^[0-9a-f-]{36}$/); return rest; };

await check('the migration replays, adds the keys and seeds them to the roles that had the access', async () => {
  assert.deepEqual((await q(`SELECT key, workspace_kind, scoped FROM app_permission_catalog ORDER BY key`)).map((r) => [r.key, r.workspace_kind, r.scoped]),
    [['national_address.verify', 'sales', true], ['national_address.view', 'sales', true], ['pm.ejar.address_verify', 'property', false]]);
  assert.deepEqual((await q(`SELECT r.key, p.permission_key, p.scope FROM app_workspace_role_permissions p JOIN app_workspace_roles r ON r.id = p.role_id
      WHERE p.permission_key IN ('national_address.view', 'national_address.verify', 'pm.ejar.address_verify') ORDER BY 1, 2`)).map((r) => [r.key, r.permission_key, r.scope]),
    [['agent', 'national_address.verify', 'own'], ['agent', 'national_address.view', 'own'], ['manager', 'pm.ejar.address_verify', 'all']]);
  for (const table of ['app_national_address_checks', 'app_national_address_calls', 'app_national_address_settings']) {
    assert.equal(await scalar(`SELECT relrowsecurity FROM pg_class WHERE relname = $1`, [table]), true, table);
  }
  assert.deepEqual(await q(`SELECT monthly_calls, hourly_calls_per_person FROM app_national_address_settings`), [{ monthly_calls: 15, hourly_calls_per_person: 5 }]);
});

await check('signed-in people cannot read or write the checks table, nor call the server steps', async () => {
  for (const sql of ['SELECT * FROM app_national_address_checks', 'SELECT * FROM app_national_address_calls', 'UPDATE app_national_address_settings SET monthly_calls = 99',
    `SELECT app_national_address_begin('${ALICE_AUTH}', '8228', '12643', '2121')`]) {
    await db.exec('SET ROLE authenticated');
    try { await refusal(sql, [], '42501'); } finally { await db.exec('RESET ROLE'); }
  }
  const grants = await q(`SELECT p.proname, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth, has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc
      FROM pg_proc p WHERE p.proname LIKE 'app_national_address_%' OR p.proname LIKE 'national_address_%' ORDER BY 1`);
  assert.deepEqual(grants.map((g) => [g.proname, g.auth, g.svc]), [
    ['app_national_address_begin', false, true], ['app_national_address_may_verify', true, true],
    ['app_national_address_record', false, true], ['app_national_address_saved', true, true], ['national_address_actor', false, true],
    ['national_address_reach', false, true]]);
});

await check('a buyer: the key and the scope decide, and only a client record counts', async () => {
  const may = (id) => q(`SELECT app_national_address_may_verify('client', $1)`, [id]);
  await as(null, []);
  await refusal(`SELECT app_national_address_may_verify('client', $1)`, [CLIENT], 'WS403');
  await as(ALICE_AUTH, []);
  await refusal(`SELECT app_national_address_may_verify('client', $1)`, [CLIENT], 'WS403');
  await as(ALICE_AUTH, ['sales:national_address.verify'], [CLIENT]);
  await may(CLIENT);
  await refusal(`SELECT app_national_address_may_verify('client', $1)`, [OTHER_CLIENT], 'WS404');
  await as(ALICE_AUTH, ['sales:national_address.verify'], [NOT_CLIENT]);
  await refusal(`SELECT app_national_address_may_verify('client', $1)`, [NOT_CLIENT], 'WS404');
  await refusal(`SELECT app_national_address_may_verify('unit', $1)`, [CLIENT], 'WS400');
  // Seeing a buyer's address is its own key: it reads the saved address but may not check.
  await as(ALICE_AUTH, ['sales:national_address.view'], [CLIENT]);
  assert.equal(await scalar(`SELECT app_national_address_saved('client', $1)`, [CLIENT]), null);
  await refusal(`SELECT app_national_address_may_verify('client', $1)`, [CLIENT], 'WS403');
  await refusal(`SELECT app_national_address_saved('client', $1)`, [OTHER_CLIENT], 'WS404');
  await as(ALICE_AUTH, ['sales:deals.view'], [CLIENT]);
  await refusal(`SELECT app_national_address_saved('client', $1)`, [CLIENT], 'WS403');
});

await check('a building: its own key, and only a building the person sees', async () => {
  await as(ALICE_AUTH, ['property:pm.properties.view'], [ALICE]);
  await refusal(`SELECT app_national_address_may_verify('building', $1)`, [BUILDING], 'WS403');
  await as(ALICE_AUTH, ['property:pm.ejar.address_verify'], [ALICE]);
  await q(`SELECT app_national_address_may_verify('building', $1)`, [BUILDING]);
  await refusal(`SELECT app_national_address_may_verify('building', $1)`, [HIDDEN_BUILDING], 'WS404');
  await refusal(`SELECT app_national_address_may_verify('building', $1)`, ['40000000-0000-4000-8000-000000000009'], 'WS404');
});

await check('a verified check keeps only the reviewed keys, with the numbers checked', async () => {
  const [{ r }] = await record(ALICE_AUTH, 'client', CLIENT, 'verified', ADDRESS);
  assert.ok(r.checked_at);
  const saved = await scalar(`SELECT address FROM app_national_address_checks WHERE client_id = $1`, [CLIENT]);
  assert.deepEqual(saved, { building_number: '8228', postal_code: '12643', additional_number: '2121', street: 'شارع تجريبي',
    district: 'حي تجريبي', city: 'الرياض', region: null, latitude: 24.7, longitude: 46.6 });
});

await check('the saved address is the latest verified one, with who checked it, under the reader’s own access', async () => {
  await record(BOB_AUTH, 'client', CLIENT, 'not_found');
  await as(ALICE_AUTH, ['sales:national_address.verify'], [CLIENT]);
  const saved = await scalar(`SELECT app_national_address_saved('client', $1)`, [CLIENT]);
  assert.equal(saved.address.street, 'شارع تجريبي');
  assert.equal(saved.checked_by_ar, 'أليس');
  assert.equal(saved.checked_by_en, 'Alice');
  assert.equal(await scalar(`SELECT app_national_address_saved('client', $1)`, [OTHER_CLIENT]).catch((e) => e.code), 'WS404');
  await as(ALICE_AUTH, ['sales:national_address.verify'], [OTHER_CLIENT]);
  assert.equal(await scalar(`SELECT app_national_address_saved('client', $1)`, [OTHER_CLIENT]), null);
  await record(BOB_AUTH, 'client', OTHER_CLIENT, 'verified', { street: 'ب' }, null, false, ['1111', '22222', '3333']);
  const bob = await scalar(`SELECT app_national_address_saved('client', $1)`, [OTHER_CLIENT]);
  assert.deepEqual([bob.checked_by_ar, bob.checked_by_en], ['Bob', 'Bob']);
});

await check('the table refuses inconsistent checks', async () => {
  await refusal(`SELECT app_national_address_record($1, 'client', $2, '8228', '12643', '2121', 'failed', NULL, NULL, false)`, [ALICE_AUTH, CLIENT], '23514');
  await refusal(`SELECT app_national_address_record($1, 'client', $2, '8228', '12643', '2121', 'verified', NULL, NULL, false)`, [ALICE_AUTH, CLIENT], 'WS400');
  await refusal(`SELECT app_national_address_record($1, 'client', $2, '822', '12643', '2121', 'not_found', NULL, NULL, false)`, [ALICE_AUTH, CLIENT], '23514');
  await refusal(`SELECT app_national_address_record($1, 'client', $2, '8228', '12643', '2121', 'not_found', NULL, NULL, false)`, [ALICE_AUTH, '30000000-0000-4000-8000-000000000009'], '23503');
  await refusal(`SELECT app_national_address_record($1, 'client', $2, '8228', '12643', '2121', 'not_found', NULL, NULL, false)`, ['20000000-0000-4000-8000-000000000009', CLIENT], 'WS403');
  await refusal(`SELECT app_national_address_record($1, 'unit', $2, '8228', '12643', '2121', 'not_found', NULL, NULL, false)`, [ALICE_AUTH, CLIENT], 'WS400');
});

await check('a definitive answer for the same numbers is reused for a day; failures and reused answers are not', async () => {
  const begin = (auth, n = N) => scalar(`SELECT app_national_address_begin($1, $2, $3, $4)`, [auth, ...n]);
  const reuse = await begin(BOB_AUTH);
  assert.equal(reuse.reuse.outcome, 'not_found');
  await db.exec(`UPDATE app_national_address_checks SET checked_at = now() - interval '25 hours'`);
  assert.deepEqual(plain(await begin(BOB_AUTH)), { limited: false });
  await record(BOB_AUTH, 'client', CLIENT, 'failed', null, 'busy');
  await record(BOB_AUTH, 'client', CLIENT, 'verified', ADDRESS, null, true);
  assert.deepEqual(plain(await begin(BOB_AUTH)), { limited: false });
  await record(BOB_AUTH, 'building', BUILDING, 'verified', ADDRESS);
  const fresh = await begin(ALICE_AUTH);
  assert.equal(fresh.reuse.outcome, 'verified');
  assert.equal(fresh.reuse.address.city, 'الرياض');
});

await check("each call is reserved; a person's hourly calls hold them, and reused answers do not count", async () => {
  const other = ['5555', '66666', '7777'];
  const begin = (auth, n = other) => scalar(`SELECT app_national_address_begin($1, $2, $3, $4)`, [auth, ...n]);
  await db.exec(`DELETE FROM app_national_address_checks; DELETE FROM app_national_address_calls`);
  for (let i = 0; i < 5; i += 1) assert.deepEqual(plain(await begin(ALICE_AUTH)), { limited: false });
  assert.equal(Number(await scalar(`SELECT count(*) FROM app_national_address_calls WHERE called_by = $1`, [ALICE])), 5);
  assert.deepEqual(plain(await begin(ALICE_AUTH)), { limited: true });
  assert.deepEqual(plain(await begin(BOB_AUTH)), { limited: false });
  // A definitive answer for the same numbers is still given, without a call.
  await record(BOB_AUTH, 'client', CLIENT, 'not_found', null, null, false, other);
  assert.equal((await begin(ALICE_AUTH)).reuse.outcome, 'not_found');
  assert.equal(Number(await scalar(`SELECT count(*) FROM app_national_address_calls`)), 6);
  await db.exec(`UPDATE app_national_address_calls SET called_at = now() - interval '61 minutes'`);
  assert.deepEqual(plain(await begin(ALICE_AUTH, ['5556', '66666', '7777'])), { limited: false });
});

await check("the company's monthly share of Wassel's calls holds everyone until the next Riyadh month", async () => {
  const begin = (auth, n) => scalar(`SELECT app_national_address_begin($1, $2, $3, $4)`, [auth, ...n]);
  await db.exec(`DELETE FROM app_national_address_checks; DELETE FROM app_national_address_calls; UPDATE app_national_address_settings SET monthly_calls = 3`);
  assert.deepEqual(plain(await begin(ALICE_AUTH, ['1001', '11111', '1111'])), { limited: false });
  assert.deepEqual(plain(await begin(ALICE_AUTH, ['1002', '11111', '1111'])), { limited: false });
  assert.deepEqual(plain(await begin(BOB_AUTH, ['1003', '11111', '1111'])), { limited: false });
  assert.deepEqual(await begin(BOB_AUTH, ['1004', '11111', '1111']), { company_limited: true });
  // A call one minute after the Riyadh month began still counts; one minute before it does not, whatever the
  // session's time zone.
  const start = `date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh'`;
  for (const zone of ['UTC', 'Asia/Riyadh', 'America/Los_Angeles']) {
    await db.exec(`SET TIME ZONE '${zone}'; DELETE FROM app_national_address_calls`);
    await db.exec(`INSERT INTO app_national_address_calls(called_by, called_at) SELECT '${ALICE}', ${start} + interval '1 minute' FROM generate_series(1, 3)`);
    assert.deepEqual(await begin(BOB_AUTH, ['1004', '11111', '1111']), { company_limited: true }, zone);
    await db.exec(`UPDATE app_national_address_calls SET called_at = ${start} - interval '1 minute'`);
    assert.deepEqual(plain(await begin(BOB_AUTH, ['1004', '11111', '1111'])), { limited: false }, zone);
  }
  await db.exec(`RESET TIME ZONE; UPDATE app_national_address_settings SET monthly_calls = 15`);
});

await check("after Saudi Post says the allowance is used up or refuses the key, nobody calls for a while", async () => {
  const begin = (n) => scalar(`SELECT app_national_address_begin($1, $2, $3, $4)`, [BOB_AUTH, ...n]);
  await db.exec(`DELETE FROM app_national_address_checks; DELETE FROM app_national_address_calls`);
  await record(ALICE_AUTH, 'client', CLIENT, 'failed', null, 'limit_reached', false, ['2001', '22222', '2222']);
  assert.deepEqual(await begin(['2002', '22222', '2222']), { paused: 'limit_reached' });
  assert.equal(Number(await scalar(`SELECT count(*) FROM app_national_address_calls`)), 0);
  await record(ALICE_AUTH, 'client', CLIENT, 'verified', ADDRESS, null, false, ['2003', '22222', '2222']);
  assert.equal((await begin(['2003', '22222', '2222'])).reuse.outcome, 'verified');
  await db.exec(`UPDATE app_national_address_checks SET checked_at = now() - interval '25 hours'`);
  assert.deepEqual(plain(await begin(['2002', '22222', '2222'])), { limited: false });
  await record(ALICE_AUTH, 'client', CLIENT, 'failed', null, 'key_refused', false, ['2001', '22222', '2222']);
  assert.deepEqual(await begin(['2004', '22222', '2222']), { paused: 'key_refused' });
  await db.exec(`UPDATE app_national_address_checks SET checked_at = now() - interval '61 minutes' WHERE reason = 'key_refused'`);
  assert.deepEqual(plain(await begin(['2004', '22222', '2222'])), { limited: false });
  await record(ALICE_AUTH, 'client', CLIENT, 'failed', null, 'busy', false, ['2001', '22222', '2222']);
  assert.deepEqual(plain(await begin(['2005', '22222', '2222'])), { limited: false });
});

await check('a call Saudi Post turned away as busy is given back; other failures stay counted', async () => {
  await db.exec(`DELETE FROM app_national_address_checks; DELETE FROM app_national_address_calls`);
  const calls = async () => Number(await scalar(`SELECT count(*) FROM app_national_address_calls`));
  const first = await scalar(`SELECT app_national_address_begin($1, '3001', '33333', '3333')`, [BOB_AUTH]);
  await record(BOB_AUTH, 'client', CLIENT, 'failed', null, 'busy', false, ['3001', '33333', '3333'], first.call);
  assert.equal(await calls(), 0);
  const second = await scalar(`SELECT app_national_address_begin($1, '3001', '33333', '3333')`, [BOB_AUTH]);
  await record(BOB_AUTH, 'client', CLIENT, 'failed', null, 'unavailable', false, ['3001', '33333', '3333'], second.call);
  assert.equal(await calls(), 1);
  // Only the caller's own reserved call can be given back.
  const third = await scalar(`SELECT app_national_address_begin($1, '3002', '33333', '3333')`, [BOB_AUTH]);
  await record(ALICE_AUTH, 'client', CLIENT, 'failed', null, 'busy', false, ['3002', '33333', '3333'], third.call);
  assert.equal(await calls(), 2);
});

await check("a buyer's or building's checks go with it", async () => {
  await record(ALICE_AUTH, 'building', BUILDING, 'not_found');
  await db.exec(`DELETE FROM records WHERE id = '${CLIENT}'; DELETE FROM app_pm_buildings WHERE id = '${BUILDING}'`);
  assert.equal(Number(await scalar(`SELECT count(*) FROM app_national_address_checks`)), 0);
});
} finally {
  await db.close();
}
console.log(`${passed} National Address database checks passed`);
