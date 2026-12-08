// Local PGlite checks for a unit's asking rent (migration *_pm_unit_asking_rent.sql, 8 Dec 2026): the column, its own
// permission seeded to whoever may edit a unit, the one function that sets it (version, request key, refusals, history),
// and the two lease reads that return it as the starting rent. Synthetic data only.
// Run with: node scripts/test-pm-asking-rent-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const migrations = readdirSync('supabase/migrations');
const loadName = async (name) => {
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', name, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};
const load = async (suffix) => {
  const name = migrations.find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  await loadName(name);
};

// What the real chain has and this test database does not (as scripts/test-pm-fixes-database.mjs).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'internal', ADD COLUMN document_type text,
    ADD COLUMN IF NOT EXISTS folder_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS title text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
for (const suffix of ['_property_management_foundations.sql', '_property_management_portfolio.sql', '_property_management_leasing.sql',
  '_property_management_money.sql', '_property_management_maintenance.sql', '_property_management_ejar_portals.sql']) await load(suffix);
for (const name of migrations.filter((n) => n.includes('_shared_groundwork')).sort()) await loadName(name);
// Keys the other workspaces' own migrations add; here only so Legal's migrations load (as the Legal checks do).
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
// Property management's fixes and every Legal migration, in the chain's order, then this one.
const later = migrations.filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
await load('_pm_contract_requests.sql');
await load('_pm_lease_tenant_owner_pages.sql');
for (const name of migrations.filter((n) => /_pm_buildings_first\.sql$|_pm_daily_money\.sql$|_pm_repairs_contractors_bills\.sql$/.test(n)).sort()) await loadName(name);
await load('_pm_lease_create_direct.sql');
// pm-access-speed's helpers (can, pm_scope, team_user_ids, pm_unit_manager), which these functions call.
// The Brokers workspace's permission_moves table, which access speed's can() reads (as its own test sets it up).
await db.exec(`CREATE TABLE IF NOT EXISTS app_private.permission_moves (from_kind text NOT NULL, from_key text NOT NULL, to_kind text NOT NULL,
  to_key text NOT NULL, moved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (from_kind, from_key))`);
await load('_access_speed.sql');
await load('_pm_next_tenant_contractors.sql');
await load('_pm_unit_asking_rent.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
/** A user's sign-in id. The leasing agent's differs from its users.id, as in the real app, so a check that mixes the two fails here. */
const AUTH = {};
const authOf = (user) => AUTH[user] ?? user ?? '';
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${authOf(user)}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
const call = async (user, fn, ...args) => {
  await as(user);
  try {
    const res = await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value));
    return res.rows[0]?.v;
  } finally { await reset(); }
};
const code = (e) => String(e.message).split(':')[0];
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return code(e); }
};
const sqlAs = async (user, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${authOf(user)}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};


const U = { boss: uuid(601), mgr1: uuid(602), leasing: uuid(603), acct: uuid(604), none: uuid(605) };
AUTH[U.leasing] = uuid(703);
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$4,true,$5)', [id, name, `${name}@example.test`, authOf(id), uuid(100)]);
}
/** Runs fn with a key taken from a role, then puts back exactly what was there (its own scope), so later checks see the seeded roles. */
const without = async (roleKey, key, fn) => {
  const role = await roleId(roleKey);
  const had = (await db.query('select scope from app_workspace_role_permissions where role_id = $1 and permission_key = $2', [role, key])).rows;
  await db.query('delete from app_workspace_role_permissions where role_id = $1 and permission_key = $2', [role, key]);
  try { return await fn(); }
  finally { for (const r of had) await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3) on conflict do nothing', [role, key, r.scope]); }
};
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const member = async (kind, user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [await ws(kind), user]);
const roleId = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws('property'), key]);
const joinRole = async (roleKey, users) => {
  const role = await roleId(roleKey);
  assert.ok(role, `property role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member('property', u), role]);
};
await joinRole('manager', [U.boss]);
await joinRole('property_manager', [U.mgr1]);
await joinRole('leasing_agent', [U.leasing]);
await joinRole('accountant', [U.acct]);
await member('property', U.none);

const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const S = {};
const holders = async (key) => (await q(`select rp.role_id from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  join app_workspaces w on w.id = r.workspace_id and w.kind = 'property' where rp.permission_key = $1 order by 1`, [key])).map((r) => r.role_id);
const holds = async (roleKey, key) => (await holders(key)).includes(await roleId(roleKey));



await check('the key is in the catalogue with Arabic and English labels, and goes exactly to the roles that may edit a unit', async () => {
  const k = (await q(`select label_ar, label_en, workspace_kind, scoped from app_permission_catalog where key = 'pm.properties.asking_rent_manage'`))[0];
  assert.ok(k, 'catalogue row'); assert.equal(k.workspace_kind, 'property'); assert.equal(k.scoped, false);
  assert.ok(k.label_ar.length > 3 && k.label_en.length > 3);
  const edit = await holders('pm.properties.unit_edit');
  assert.ok(edit.length > 0, 'some role edits units');
  assert.deepEqual(await holders('pm.properties.asking_rent_manage'), edit);
});

await check('fixture: a building with two vacant units; one had a lease that has ended', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Ask', phone: '0544500001' })).id;
  S.t1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Ask', phone: '0544500011' })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Ask Court', manager_user_id: U.mgr1 })).id;
  for (const n of [1, 2]) S['u' + n] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Ask ' + n, building_id: S.b, manager_user_id: U.mgr1 })).id;
  for (const unit of [S.u1, S.u2]) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2025-01-01' });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [[S.u1, S.u2]]);
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-ASK1', owner_party_id: S.owner, starts_on: '2025-01-01', units: [S.u1, S.u2],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  // u1's last lease: approved, ended; the unit is vacant again.
  const lease = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S.u1, party_id: S.t1, number: 'L-ASK-1', annual_rent: '120000',
    payment_cycle: 'quarterly', starts_on: '2025-01-01', ends_on: '2025-12-31' });
  assert.equal(lease.status, 'approved', 'the last lease is approved');
  await db.query(`update app_pm_leases set status = 'ended' where id = $1`, [lease.id]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [S.u1]);
  assert.equal(await scalar('select asking_rent from app_pm_units where id = $1', [S.u1]), null, 'nothing is backfilled');
});

const version = async (unit) => Number(await scalar('select version from app_pm_units where id = $1', [unit]));
const set = (user, unit, asking_rent, extra = {}) => version(unit).then((v) => call(user, 'app_pm_unit_asking_rent_set', { id: unit, expected_version: String(v), asking_rent, ...extra }));

await check('set: saves the rent, moves the version once, and records the change with the old and new values', async () => {
  const before = await version(S.u1);
  const res = await set(U.boss, S.u1, '62000.50');
  assert.equal(res.ok, true); assert.equal(Number(res.asking_rent), 62000.5); assert.equal(Number(res.version), before + 1);
  assert.equal(Number(await scalar('select asking_rent from app_pm_units where id = $1', [S.u1])), 62000.5);
  const log = (await q(`select details from app_pm_log where entity = 'unit' and entity_id = $1 and action = 'asking_rent_changed' order by at desc limit 1`, [S.u1]))[0];
  assert.ok(log, 'history row'); assert.equal(log.details.from, null); assert.equal(Number(log.details.to), 62000.5);
  const same = await set(U.boss, S.u1, '62000.5');
  assert.equal(Number(same.version), before + 1, 'the same value changes nothing');
});

await check('set: refuses a stale version and a rent that is not a positive amount in halalas, and saves nothing', async () => {
  const v = await version(S.u1);
  assert.equal(await refusal(U.boss, 'app_pm_unit_asking_rent_set', { id: S.u1, expected_version: String(v - 1), asking_rent: '70000' }), 'stale');
  for (const bad of ['0', '-5', '12.345', 'abc', '1e13', '1e12', 'Infinity', 'NaN']) {
    assert.equal(await refusal(U.boss, 'app_pm_unit_asking_rent_set', { id: S.u1, expected_version: String(v), asking_rent: bad }), 'asking_rent_invalid', bad);
  }
  assert.equal(await refusal(U.boss, 'app_pm_unit_asking_rent_set', { id: S.u1, expected_version: String(v) }), 'asking_rent_invalid',
    'a payload without the rent is refused, never read as a clear');
  assert.equal(Number(await scalar('select asking_rent from app_pm_units where id = $1', [S.u1])), 62000.5);
  assert.equal(await version(S.u1), v);
});

await check('set: the largest amount the column holds is taken', async () => {
  const res = await set(U.boss, S.u2, '999999999999.99');
  assert.equal(String(res.asking_rent), '999999999999.99');
});

await check('set: without the key, or for a unit not in reach, it is refused', async () => {
  assert.ok(await refusal(U.none, 'app_pm_unit_asking_rent_set', { id: S.u1, expected_version: String(await version(S.u1)), asking_rent: '1' }));
  assert.equal(await refusal(U.mgr1, 'app_pm_unit_asking_rent_set', { id: S.u1, expected_version: String(await version(S.u1)), asking_rent: '1' }),
    'permission_required', 'a property manager cannot edit a unit, so does not get the key either');
  await without('manager', 'pm.properties.asking_rent_manage', async () => {
    assert.equal(await refusal(U.boss, 'app_pm_unit_asking_rent_set', { id: S.u1, expected_version: String(await version(S.u1)), asking_rent: '1' }), 'permission_required', 'key taken away');
  });
  assert.equal(await refusal(U.boss, 'app_pm_unit_asking_rent_set', { id: uuid(9999), expected_version: '1', asking_rent: '1' }), 'unit_not_found');
  assert.equal(Number(await scalar('select asking_rent from app_pm_units where id = $1', [S.u1])), 62000.5);
});

await check('set: a repeated request key answers the first result and changes nothing more', async () => {
  const key = 'ask-key-0001';
  const first = await set(U.boss, S.u2, '48000', { request_key: key });
  const again = await call(U.boss, 'app_pm_unit_asking_rent_set', { id: S.u2, expected_version: String(first.version - 1), asking_rent: '48000', request_key: key });
  assert.equal(again.repeated, true); assert.equal(Number(again.version), Number(first.version));
  assert.equal(Number(await scalar('select asking_rent from app_pm_units where id = $1', [S.u2])), 48000);
});

await check('set: an empty value clears it', async () => {
  const res = await set(U.boss, S.u2, '');
  assert.equal(res.asking_rent, null); assert.equal(res.asking_rent_set_at, null, 'its date goes with it');
  assert.equal(await scalar('select asking_rent from app_pm_units where id = $1', [S.u2]), null);
  await set(U.boss, S.u2, '48000');
});

await check('reads: the lease create options and the request from a vacant unit return the asking rent beside the last rent', async () => {
  const o = await call(U.boss, 'app_pm_lease_create_options', null, S.u1);
  assert.equal(Number(o.unit.asking_rent), 62000.5, 'the asking rent');
  assert.equal(Number(o.unit.last_rent), 120000, 'beside the last lease rent');
  assert.equal(o.unit.last_starts_on, '2025-01-01'); assert.ok(o.unit.asking_rent_set_at, 'with when the asking rent was set');
  const set1 = await scalar('select asking_rent_set_at from app_pm_units where id = $1', [S.u1]);
  assert.ok(set1, 'the date is stored');
  const none = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
  assert.ok(none.units.some((u) => u.id === S.u1), 'the unit is still offered as before');
  const p = await call(U.boss, 'app_pm_lease_request_prefill', S.u2);
  assert.equal(Number(p.asking_rent), 48000); assert.ok('last_rent' in p, 'the last rent key stays');
});

console.log(`asking rent database checks: ${passed} passed`);
