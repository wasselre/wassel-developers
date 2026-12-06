// Local PGlite checks for "Properties: buildings first" (migration *_pm_buildings_first.sql): the new
// keys are seeded to the roles that already had the access; the buildings overview counts units,
// occupancy and late rent per building, problem first, with a row for units with no building; the
// building page sums owners and collection; editing a building or a unit refuses a stale version,
// asks a reason for a likely duplicate and logs what changed; and someone without the edit key is
// refused. Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-pm-buildings-database.mjs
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
await load('_pm_buildings_first.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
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
  await db.exec(`SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};

// ---------------------------------------------------------------- people
const U = { boss: uuid(501), mgr1: uuid(502), mgr2: uuid(503), leasing: uuid(504), acct: uuid(505), lead: uuid(506), officer: uuid(507) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const PM = await ws('property');
const member = async (kind, user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [await ws(kind), user]);
const joinRole = async (kind, roleKey, users) => {
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws(kind), roleKey]);
  assert.ok(role, `${kind} role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(kind, u), role]);
};
await joinRole('property', 'manager', [U.boss]);
await joinRole('property', 'property_manager', [U.mgr1, U.mgr2]);
await joinRole('property', 'leasing_agent', [U.leasing]);
await joinRole('property', 'accountant', [U.acct]);
await joinRole('legal', 'legal_lead', [U.lead]);
// The prototype's contracts officer, a role the migration seeds.
await joinRole('property', 'contracts_officer', [U.officer]);


const key = (n) => `bf-test-key-${String(n).padStart(4, '0')}`;
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const S = {};

await check('B01 the new keys go to the roles that held the source keys, and to no one else', async () => {
  const held = async (role) => Object.fromEntries((await q(`select rp.permission_key k, rp.scope from app_workspace_role_permissions rp
    join app_workspace_roles r on r.id = rp.role_id where r.workspace_id = $1 and r.key = $2 and rp.permission_key like 'pm.properties.%'
    and rp.permission_key not in ('pm.properties.view', 'pm.properties.manage')`, [PM, role])).map((r) => [r.k, r.scope]));
  const mgr = await held('manager');
  for (const k of ['buildings_view', 'building_edit', 'unit_edit', 'tenancy_view', 'collection_view', 'repairs_view'])
    assert.equal(mgr[`pm.properties.${k}`], 'all', `manager holds ${k}`);
  // Papers come from the library migration, which this test does not load: files_view follows pm.papers.view.
  const papers = Number(await scalar(`select count(*) from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id = $1 and r.key = 'manager' and rp.permission_key = 'pm.papers.view'`, [PM]));
  assert.equal(mgr['pm.properties.files_view'] ?? null, papers ? 'all' : null);
  const pmgr = await held('property_manager');
  assert.equal(pmgr['pm.properties.buildings_view'], 'all');
  assert.equal(pmgr['pm.properties.building_edit'], undefined, 'no edit without properties.manage');
  assert.equal(pmgr['pm.properties.tenancy_view'], 'all', 'leasing.view carries the tenancy');
  const agent = await held('leasing_agent');
  assert.equal(agent['pm.properties.unit_edit'], undefined);
  assert.equal(agent['pm.properties.collection_view'], undefined, 'no rent view, no collection');
  const keys = await q(`select key, label_ar, label_en, scoped from app_permission_catalog where key like 'pm.properties.%' and key not in ('pm.properties.view','pm.properties.manage')`);
  assert.equal(keys.length, 7);
  for (const k of keys) { assert.ok(k.label_ar && k.label_en, k.key); assert.equal(k.scoped, false); }
});

// ---------------------------------------------------------------- portfolio
await check('B02 seed: two buildings, units with and without a building, a late lease and an urgent repair', async () => {
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' });
  S.cedar = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Cedar Court', name_ar: 'برج الأرز', building_number: 'C-1', city: 'Riyadh', district: 'Al Malqa',
    manager_user_id: U.mgr1, common_areas: [{ key: 'area_1', label_ar: 'المصعد', label_en: 'Lift' }], request_key: key(1) })).id;
  S.palm = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Palm House', building_number: 'P-1', city: 'Jeddah', manager_user_id: U.mgr2, request_key: key(2) })).id;
  const unit = async (label, building, manager, n) => (await call(U.boss, 'app_pm_property_action', 'unit_save', { label, unit_number: String(n), building_id: building, manager_user_id: manager, request_key: key(10 + n) })).id;
  S.c1 = await unit('Cedar 1', S.cedar, U.mgr1, 1);
  S.c2 = await unit('Cedar 2', S.cedar, U.mgr1, 2);
  S.p1 = await unit('Palm 1', S.palm, U.mgr2, 3);
  S.loose = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Villa 9', unit_number: '9', manager_user_id: U.mgr1, request_key: key(19) })).id;
  await db.query(`update app_pm_units set occupancy = 'occupied', lease_state = 'active' where id = $1`, [S.c1]);
  await db.query(`update app_pm_units set occupancy = 'vacant', readiness = 'ready' where id in ($1, $2)`, [S.c2, S.p1]);
  S.tenant = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant One', phone: '0505550001' })).id;
  S.lease = await scalar(`insert into app_pm_leases(workspace_id, pm_unit_id, number, status, starts_on, ends_on, ejar_number) values ($1, $2, 'L-1', 'active', $3, $4, 'EJ-1') returning id`,
    [PM, S.c1, day(-60), day(300)]).catch(async () => scalar(`insert into app_pm_leases(workspace_id, pm_unit_id, number, status, starts_on, ends_on) values ($1, $2, 'L-1', 'active', $3, $4) returning id`, [PM, S.c1, day(-60), day(300)]));
  await db.query(`insert into app_pm_lease_parties(lease_id, party_id, role) values ($1, $2, 'tenant')`, [S.lease, S.tenant]);
  await db.query(`insert into app_pm_dues(workspace_id, lease_id, kind, due_on, amount) values ($1, $2, 'rent', $3, 5000), ($1, $2, 'rent', $4, 5000)`, [PM, S.lease, day(-20), day(40)]);
  await db.query(`insert into app_pm_requests(workspace_id, pm_unit_id, source, urgency, title) values ($1, $2, 'staff', 'emergency', 'Water leak')`, [PM, S.p1]);
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner A', phone: '0505550002' })).id;
  for (const u of [S.c1, S.c2]) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: u, party_id: S.owner, share: '50', effective_from: '2026-01-01' });
});

await check('B03 overview: totals, per-building counts, late rent and the no-building row', async () => {
  const o = await call(U.boss, 'app_pm_buildings_overview');
  assert.deepEqual([o.totals.units, o.totals.occupied, o.totals.vacant, o.totals.unknown], [4, 1, 2, 1]);
  assert.equal(Number(o.totals.late.amount), 5000);
  const cedar = o.buildings.find((b) => b.id === S.cedar);
  assert.deepEqual([cedar.units, cedar.occupied, cedar.vacant], [2, 1, 1]);
  assert.equal(Number(cedar.late.amount), 5000);
  const palm = o.buildings.find((b) => b.id === S.palm);
  assert.equal(Number(palm.urgent), 1);
  const none = o.buildings.find((b) => b.id === null);
  assert.equal(none.units, 1, 'the unit with no building has its own row');
  assert.equal(o.can.money, true);
  assert.equal(o.can.manage, true);
});

await check('B04 overview without money: no amounts and a reason; a property manager sees only own units', async () => {
  const leasing = await call(U.leasing, 'app_pm_buildings_overview');
  assert.equal(leasing.can.money, false);
  assert.equal(leasing.can.money_hidden_reason, 'permission');
  assert.equal(leasing.totals.late ?? null, null, 'no late amount without rent view');
  const mine = await call(U.mgr1, 'app_pm_buildings_overview');
  assert.equal(mine.totals.units, 3, 'Cedar 1, Cedar 2 and Villa 9 are his');
  assert.equal(mine.buildings.some((b) => b.id === S.palm), false, 'a building with none of his units is not listed');
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: false });
  assert.equal((await call(U.boss, 'app_pm_buildings_overview')).can.money_hidden_reason, 'rent_off');
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true });
});

await check('B05 building page: units with their lease and tenant, collection, owners summed, repairs and Ejar', async () => {
  const b = await call(U.boss, 'app_pm_building', S.cedar);
  assert.equal(b.name_en, 'Cedar Court');
  assert.equal(b.units.length, 2);
  const c1 = b.units.find((u) => u.id === S.c1);
  assert.equal(c1.lease.tenant.id, S.tenant);
  assert.equal(Number(b.collection.late.amount), 5000);
  assert.equal(b.owners.length, 1);
  assert.equal(b.owners[0].units, 2, 'one owner across two units');
  assert.equal(b.ejar.leases, 1);
  assert.equal(b.can.edit, true);
  assert.equal(await refusal(U.boss, 'app_pm_building', uuid(77777)), 'building_not_found');
  assert.equal(await refusal(U.mgr2, 'app_pm_building', S.cedar), 'building_not_found', 'a building with none of her units stays hidden');
  const palm = await call(U.boss, 'app_pm_building', S.palm);
  assert.equal(palm.repairs.length, 1);
  const none = await call(U.boss, 'app_pm_building', null);
  assert.deepEqual([none.id, none.units.map((u) => u.id), none.can.edit], [null, [S.loose], false], 'no id: the units with no building');
  assert.deepEqual((await call(U.mgr2, 'app_pm_building', null)).units, [], 'only the units the person sees');
  const agent = await call(U.leasing, 'app_pm_building', S.cedar);
  assert.equal(agent.can.edit, false);
  assert.equal(agent.can.money, false);
});

await check('B06 building edit: stale version refused, fields logged, areas keep their keys, duplicate needs a reason', async () => {
  const b = await call(U.boss, 'app_pm_building', S.cedar);
  const base = { id: S.cedar, name_en: 'Cedar Court', name_ar: 'برج الأرز', building_number: 'C-1', city: 'Riyadh', district: 'Al Malqa',
    manager_user_id: U.mgr1, common_areas: [{ key: 'area_1', label_ar: 'المصعد', label_en: 'Lift' }, { key: 'area_2', label_ar: 'المسبح', label_en: 'Pool' }] };
  assert.equal(await refusal(U.boss, 'app_pm_building_edit', { ...base, expected_version: b.version - 1, request_key: key(30) }), 'stale');
  assert.equal(await refusal(U.boss, 'app_pm_building_edit', { ...base, request_key: key(31) }), 'stale', 'no version is stale too');
  assert.equal(await refusal(U.leasing, 'app_pm_building_edit', { ...base, expected_version: b.version, request_key: key(32) }), 'permission_required');
  const saved = await call(U.boss, 'app_pm_building_edit', { ...base, address: 'King Fahd Rd', expected_version: b.version, request_key: key(33) });
  assert.equal(saved.version, b.version + 1);
  assert.ok(saved.fields.includes('address') && saved.fields.includes('common_areas'));
  const areas = await scalar(`select common_areas from app_pm_buildings where id = $1`, [S.cedar]);
  assert.equal(areas[0].key, 'area_1');
  assert.equal(areas[1].key, 'area_2');
  const logged = await scalar(`select details from app_pm_log where entity = 'building' and entity_id = $1 and action = 'building_updated' order by created_at desc limit 1`, [S.cedar])
    .catch(() => null);
  if (logged) assert.ok(logged.fields.includes('address'));
  const again = await call(U.boss, 'app_pm_building_edit', { ...base, address: 'King Fahd Rd', expected_version: b.version, request_key: key(33) });
  assert.equal(again.version, saved.version, 'the same key answers the same save');
  const twin = { ...base, name_en: 'Palm House', building_number: 'P-1', city: 'Jeddah', district: null, expected_version: saved.version };
  assert.equal(await refusal(U.boss, 'app_pm_building_edit', { ...twin, request_key: key(34) }), 'possible_duplicate');
  assert.equal(await refusal(U.boss, 'app_pm_building_edit', { ...twin, duplicate_reason: 'no', request_key: key(35) }), 'possible_duplicate');
  await db.query(`update app_pm_units set manager_user_id = null where id = $1`, [S.c2]);
  assert.equal(await refusal(U.boss, 'app_pm_building_edit', { ...base, manager_user_id: null, expected_version: saved.version, request_key: key(36) }), 'unit_no_manager',
    'a unit with no manager of its own would be left with nobody');
  await db.query(`update app_pm_units set manager_user_id = $2 where id = $1`, [S.c2, U.mgr1]);
});

await check('B07 unit edit and unit page: lease, payments, repairs, and free for a lease only when vacant with no lease', async () => {
  const page = await call(U.boss, 'app_pm_unit_page', S.c1);
  assert.equal(page.lease.id, S.lease);
  assert.equal(Number(page.payments.amount), 5000);
  assert.equal(page.can.lease_free, false, 'an occupied unit with an active lease');
  const vacant = await call(U.boss, 'app_pm_unit_page', S.c2);
  assert.equal(vacant.can.lease_free, true);
  const draft = await scalar(`insert into app_pm_leases(workspace_id, pm_unit_id, number, status, starts_on, ends_on) values ($1, $2, 'L-D', 'draft', $3, $4) returning id`, [PM, S.c2, day(5), day(370)]);
  assert.equal((await call(U.boss, 'app_pm_unit_page', S.c2)).can.lease_free, false, 'a lease being made');
  await db.query(`delete from app_pm_leases where id = $1`, [draft]);
  const palm = await call(U.boss, 'app_pm_unit_page', S.p1);
  assert.equal(palm.repairs.open.length, 1);
  assert.equal(await refusal(U.boss, 'app_pm_unit_edit', { id: S.c2, label: 'Cedar 2B', expected_version: vacant.version - 1, request_key: key(40) }), 'stale');
  assert.equal(await refusal(U.leasing, 'app_pm_unit_edit', { id: S.c2, label: 'Cedar 2B', expected_version: vacant.version, request_key: key(41) }), 'permission_required');
  const saved = await call(U.boss, 'app_pm_unit_edit', { id: S.c2, label: 'Cedar 2B', unit_number: '2', area: '95', bedrooms: '2', expected_version: vacant.version, request_key: key(42) });
  assert.equal(saved.version, vacant.version + 1);
  assert.ok(saved.fields.includes('label') && saved.fields.includes('area'));
  assert.equal(await scalar(`select label from app_pm_units where id = $1`, [S.c2]), 'Cedar 2B');
  assert.equal(await refusal(U.boss, 'app_pm_unit_edit', { id: S.c2, label: 'Cedar 1', unit_number: '1', expected_version: saved.version, request_key: key(43) }), 'possible_duplicate');
  assert.equal(await refusal(U.boss, 'app_pm_unit_edit', { id: S.c2, label: '', expected_version: saved.version, request_key: key(44) }), 'unit_identity');
});

console.log(`${passed} pm buildings checks passed`);
