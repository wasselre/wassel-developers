// Local PGlite checks for the next tenant and contractors in People (migration *_pm_next_tenant_contractors.sql,
// coordinator-approved 6 Dec 2026): a unit whose last approved or running lease ends within the next-tenant window
// (a property setting, default 90 days) is offered with the day it is free; the new lease must start after that day;
// a lease being prepared still blocks a second; the overlap check at approval stays. At own and team scope People also
// shows a contractor on a repair of a unit or building the person (or their team) manages. Synthetic data only.
// Run with: node scripts/test-pm-next-tenant-database.mjs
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


const terms = (extra) => ({ annual_rent: '50000', payment_cycle: 'monthly', ...extra });
/** A lease that is running now (approved in the same save, then moved in), ending on the given day. */
const running = async (unit, party, number, endsOn) => {
  const res = await call(U.boss, 'app_pm_lease_create', terms({ pm_unit_id: unit, party_id: party, number, starts_on: day(-300), ends_on: endsOn }));
  assert.equal(res.status, 'approved', `${number} approved`);
  await db.query(`update app_pm_leases set status = 'active' where id = $1`, [res.id]);
  await db.query(`update app_pm_units set occupancy = 'occupied' where id = $1`, [unit]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [unit]);
  return res.id;
};
const asAgent = async (fn) => (await holds('leasing_agent', 'pm.leases.approve') ? without('leasing_agent', 'pm.leases.approve', fn) : fn());

await check('fixture: a building of four units under an agreement that lets the office sign; three are let', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Next', phone: '0544300001' })).id;
  for (const n of [1, 2, 3, 4]) S['t' + n] = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Next ' + n, phone: '054430001' + n })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Next Court', manager_user_id: U.mgr1 })).id;
  for (const n of [1, 2, 3, 4, 5]) S['n' + n] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Next ' + n, building_id: S.b, manager_user_id: U.mgr1 })).id;
  const units = [S.n1, S.n2, S.n3, S.n4, S.n5];
  for (const unit of units) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2025-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-NX1', owner_party_id: S.owner, starts_on: '2025-01-01', units,
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [units]);
  S.l1 = await running(S.n1, S.t1, 'L-NX-1', day(60));
  S.l2 = await running(S.n2, S.t2, 'L-NX-2', day(91));
  S.l3 = await running(S.n3, S.t3, 'L-NX-3', day(60));
  S.l5 = await running(S.n5, S.t1, 'L-NX-5', day(300));
});

await check('the window is a property setting, 90 days by default', async () => {
  assert.equal(Number(await sqlAs(U.boss, `select app_private.pm_settings()->>'next_tenant_days' v`).then((r) => r[0].v)), 90);
  assert.equal((await call(U.boss, 'app_pm_lease_create_options', null, null)).next_tenant_days, 90);
});

await check('options: a unit whose lease ends within 90 days is offered with the day it is free; one ending in 91 is not', async () => {
  const o = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
  const b = o.buildings.find((x) => x.id === S.b);
  assert.equal(Number(b.available), 1, 'the vacant unit'); assert.equal(Number(b.soon), 2, 'the two units freeing within 90 days');
  const byId = Object.fromEntries(o.units.map((u) => [u.id, u]));
  assert.equal(byId[S.n1]?.free_from, day(61)); assert.equal(byId[S.n3]?.free_from, day(61));
  assert.equal(byId[S.n4]?.free_from, null, 'a vacant unit is free now');
  assert.ok(!byId[S.n2], 'an end at 91 days is not offered');
  const one = await call(U.boss, 'app_pm_lease_create_options', null, S.n1);
  assert.equal(one.unit.available, true); assert.equal(one.unit.free_from, day(61));
  const far = await call(U.boss, 'app_pm_lease_create_options', null, S.n2);
  assert.equal(far.unit.available, false); assert.equal(far.unit.free_from, null);
});

await check('create: a start on or before the end is refused; the next day is created; a second create is refused as being prepared', async () => {
  await asAgent(async () => {
    const base = terms({ pm_unit_id: S.n1, party_id: S.t4, ends_on: day(425) });
    assert.equal(await refusal(U.leasing, 'app_pm_lease_create', { ...base, starts_on: day(60) }), 'starts_before_free');
    assert.equal(await refusal(U.leasing, 'app_pm_lease_create', { ...base, starts_on: day(10) }), 'starts_before_free');
    assert.equal(await scalar('select count(*)::int from app_pm_leases where pm_unit_id = $1', [S.n1]), 1, 'a refusal saves nothing');
    const res = await call(U.leasing, 'app_pm_lease_create', { ...base, starts_on: day(61) });
    assert.equal(res.ok, true); assert.equal(res.status, 'submitted'); assert.equal(res.free_from, day(61));
    assert.equal(await scalar('select status from app_pm_leases where id = $1', [res.id]), 'draft');
    assert.equal(await scalar('select lease_state from app_pm_units where id = $1', [S.n1]), 'active', 'the running lease still shows on the unit');
    assert.equal(await refusal(U.leasing, 'app_pm_lease_create', { ...base, party_id: S.t2, starts_on: day(70) }), 'unit_has_draft');
    const o = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
    assert.ok(!o.units.some((u) => u.id === S.n1), 'no longer offered while that lease is being prepared');
    S.next1 = res.id;
  });
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', terms({ pm_unit_id: S.n2, party_id: S.t4, starts_on: day(92), ends_on: day(400) })), 'unit_in_use',
    'outside the window the unit is still in use');
});

await check('approved next lease: the approver of a next-tenant lease gets it approved, and the unit is then not offered again', async () => {
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: S.next1 });
  assert.equal(await scalar('select status from app_pm_leases where id = $1', [S.next1]), 'approved');
  const o = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
  assert.ok(!o.units.some((u) => u.id === S.n1), 'its last lease now ends beyond the window');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', terms({ pm_unit_id: S.n1, party_id: S.t2, starts_on: day(500), ends_on: day(800) })), 'unit_in_use');
});

await check('an overlap is still refused at approval', async () => {
  let made;
  await asAgent(async () => {
    made = await call(U.leasing, 'app_pm_lease_create', terms({ pm_unit_id: S.n3, party_id: S.t4, starts_on: day(61), ends_on: day(425) }));
    assert.equal(made.status, 'submitted');
  });
  // The running lease is extended after the next one was drafted: approval refuses the clash.
  await db.query('update app_pm_leases set ends_on = $2 where id = $1', [S.l3, day(80)]);
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: made.id }), 'lease_overlap');
  assert.equal(await scalar('select status from app_pm_leases where id = $1', [made.id]), 'draft');
  await db.query('update app_pm_leases set ends_on = $2 where id = $1', [S.l3, day(60)]);
});

await check('the setting: saved under pm.settings, 0 to 365 whole days, and it moves the window', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_settings_save', { next_tenant_days: -1 }), 'rules_next_tenant_days');
  assert.equal(await refusal(U.boss, 'app_pm_settings_save', { next_tenant_days: 400 }), 'rules_next_tenant_days');
  assert.equal(await refusal(U.boss, 'app_pm_settings_save', { next_tenant_days: 10.5 }), 'rules_next_tenant_days');
  assert.equal(await refusal(U.boss, 'app_pm_settings_save', { next_tenant_days: '120' }), 'rules_next_tenant_days');
  const roleWithout = (await q(`select r.key from app_workspace_roles r join app_workspaces w on w.id = r.workspace_id and w.kind = 'property'
    where not exists (select 1 from app_workspace_role_permissions rp where rp.role_id = r.id and rp.permission_key = 'pm.settings') and r.key = 'leasing_agent'`)).length;
  if (roleWithout) assert.equal(await refusal(U.leasing, 'app_pm_settings_save', { next_tenant_days: 120 }), 'permission_required');
  const saved = await call(U.boss, 'app_pm_settings_save', { next_tenant_days: 120 });
  assert.equal(saved.next_tenant_days, 120);
  let o = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
  assert.equal(o.units.find((u) => u.id === S.n2)?.free_from, day(92), 'a lease ending in 91 days is now within the window');
  await call(U.boss, 'app_pm_settings_save', { next_tenant_days: 0 });
  o = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
  assert.deepEqual(o.units.map((u) => u.id), [S.n4], 'with 0 days only vacant units are offered');
  await call(U.boss, 'app_pm_settings_save', { next_tenant_days: 90 });
});

await check('a lease terminated early still holds the unit until move-out: the next lease is lined up from its end day (BW-1)', async () => {
  assert.ok(!(await call(U.boss, 'app_pm_lease_create_options', S.b, null)).units.some((u) => u.id === S.n5), 'a lease ending in 300 days: not offered');
  // Notice given: terminated with an end day in 30 days; the keys are not back yet.
  await db.query(`update app_pm_leases set status = 'terminated', ended_on = $2 where id = $1`, [S.l5, day(30)]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [S.n5]);
  assert.equal(await scalar('select occupancy from app_pm_units where id = $1', [S.n5]), 'occupied');
  const o = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
  assert.equal(o.units.find((u) => u.id === S.n5)?.free_from, day(31), 'offered, free the day after the early end');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', terms({ pm_unit_id: S.n5, party_id: S.t4, starts_on: day(20), ends_on: day(400) })), 'starts_before_free');
  // Approval counts it too: a lease drafted to start before that end day is refused when approved.
  await db.query(`update app_pm_leases set ended_on = $2 where id = $1`, [S.l5, day(10)]);
  let made;
  await asAgent(async () => { made = await call(U.leasing, 'app_pm_lease_create', terms({ pm_unit_id: S.n5, party_id: S.t4, starts_on: day(11), ends_on: day(400) })); });
  assert.equal(made.status, 'submitted');
  await db.query(`update app_pm_leases set ended_on = $2 where id = $1`, [S.l5, day(30)]);
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: made.id }), 'lease_overlap');
  // Once the tenant has moved out, the old lease no longer holds the unit.
  await db.query(`update app_pm_leases set moved_out_at = now() where id = $1`, [S.l5]);
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: made.id });
  assert.equal(await scalar('select status from app_pm_leases where id = $1', [made.id]), 'approved');
});

await check('a tenant who stayed past the lease end is not lined up behind (RV-01); an old ended lease on a vacant unit blocks nothing', async () => {
  await db.query('update app_pm_leases set ends_on = $2 where id = $1', [S.l2, day(-5)]);
  assert.ok(!(await call(U.boss, 'app_pm_lease_create_options', S.b, null)).units.some((u) => u.id === S.n2), 'its free day has passed: not offered');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', terms({ pm_unit_id: S.n2, party_id: S.t4, starts_on: day(-4), ends_on: day(360) })), 'unit_in_use');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', terms({ pm_unit_id: S.n2, party_id: S.t4, starts_on: day(5), ends_on: day(360) })), 'unit_in_use');
  // The unit checks still come before the terms, as before this release.
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', terms({ pm_unit_id: S.n2, party_id: S.t4, starts_on: day(5), ends_on: day(1) })), 'unit_in_use');
  // A vacant unit whose old lease ended long ago with no move-out recorded (as imports often are) is offered as before.
  await db.query(`insert into app_pm_leases(workspace_id, pm_unit_id, number, starts_on, ends_on, status, ended_on, created_by, updated_by)
    values ($1, $2, 'L-OLD-4', $3, $4, 'ended', $4, $5, $5)`, [await ws('property'), S.n4, day(-500), day(-100), U.boss]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [S.n4]);
  const o = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
  const n4 = o.units.find((u) => u.id === S.n4);
  assert.ok(n4 && n4.free_from === null, 'still offered as vacant');
  const made = await call(U.boss, 'app_pm_lease_create', terms({ pm_unit_id: S.n4, party_id: S.t4, starts_on: day(1), ends_on: day(365) }));
  assert.equal(made.status, 'approved');
});

await check('People at own and team scope: a contractor on a repair of a managed unit or building; others stay hidden; all unchanged', async () => {
  const W = await ws('property');
  const contractor = async (name) => scalar(`insert into app_pm_parties(workspace_id, kind, name_en, is_contractor, created_by) values ($1, 'organisation', $2, true, $3) returning id`, [W, name, U.boss]);
  for (const k of ['c1', 'c2', 'c3', 'c4', 'c5']) S[k] = await contractor('Contractor ' + k);
  S.b2 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Far Court', manager_user_id: U.acct })).id;
  S.far = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Far 1', building_id: S.b2, manager_user_id: U.acct })).id;
  const repair = async (unit, building, who, title) => db.query(`insert into app_pm_requests(workspace_id, pm_unit_id, building_id, source, title, contractor_party_id)
    values ($1, $2, $3, 'staff', $4, $5)`, [W, unit, building, title, who]);
  await repair(S.n1, S.b, S.c1, 'Leak in Next 1');            // a unit mgr1 manages
  await repair(S.far, S.b2, S.c2, 'Leak in Far 1');           // a unit another manager manages
  await repair(null, S.b, S.c3, 'Lift in Next Court');        // a building mgr1 manages, as a whole
  await repair(null, S.b2, S.c4, 'Lift in Far Court');        // a building another manager manages
  // c5 is on no repair; c6 only on a cancelled one.
  S.c6 = await contractor('Contractor c6');
  await db.query(`insert into app_pm_requests(workspace_id, pm_unit_id, building_id, source, title, contractor_party_id, status) values ($1, $2, $3, 'staff', 'Cancelled leak', $4, 'cancelled')`, [W, S.n1, S.b, S.c6]);
  const setScope = async (scope) => db.query(`update app_workspace_role_permissions set scope = $2 where role_id = $1 and permission_key = 'pm.parties.view'`, [await roleId('property_manager'), scope]);
  const ids = async (user) => new Set((await call(user, 'app_pm_parties', {}, 500, 0)).parties.map((r) => r.id));
  const visible = async (user, id) => (await sqlAs(user, `select app_private.pm_party_visible(p) v from app_pm_parties p where p.id = $1`, [id]))[0].v;
  const expect = async (label, want) => {
    const got = await ids(U.mgr1);
    for (const [k, seen] of Object.entries(want)) {
      assert.equal(got.has(S[k]), seen, `${label}: list ${k}`);
      assert.equal(await visible(U.mgr1, S[k]), seen, `${label}: single read ${k}`);
    }
  };
  await setScope('own');
  await expect('own', { c1: true, c2: false, c3: true, c4: false, c5: false, c6: false });
  // A team led by the property manager, with the other manager in it.
  const team = await scalar(`insert into app_workspace_teams(workspace_id, name_en, name_ar, leader_user_id) values ($1, 'Next team', 'فريق', $2) returning id`, [W, U.mgr1]);
  await member('property', U.acct);
  await db.query('update app_workspace_members set team_id = $3 where workspace_id = $1 and user_id = $2', [W, U.acct, team]);
  await db.query('update app_workspace_members set team_id = $3 where workspace_id = $1 and user_id = $2', [W, U.mgr1, team]);
  await setScope('team');
  await expect('team', { c1: true, c2: true, c3: true, c4: true, c5: false, c6: false });
  await setScope('all');
  await expect('all', { c1: true, c2: true, c3: true, c4: true, c5: true, c6: true });
  await setScope('own');
  assert.equal(await refusal(U.none, 'app_pm_parties', {}, 500, 0), 'permission_required', 'no role, no list');
  assert.equal(await visible(U.none, S.c1), false, 'no role, no single read');
  // A contractor flag is needed: the same link for a person who is not a contractor shows nothing.
  await db.query('update app_pm_parties set is_contractor = false where id = $1', [S.c1]);
  await expect('not a contractor', { c1: false });
  await db.query('update app_pm_parties set is_contractor = true where id = $1', [S.c1]);
  await setScope('own');
});

await check('the People list still shows exactly what pm_party_visible and pm_party_row give, for every scope and user', async () => {
  const setScope = async (roleKey, scope) => db.query(`update app_workspace_role_permissions set scope = $3 where role_id = $1 and permission_key = $2`, [await roleId(roleKey), 'pm.parties.view', scope]);
  const compare = async (user, label) => {
    if (await refusal(user, 'app_pm_parties', {}, 500, 0)) return;
    const got = await call(user, 'app_pm_parties', {}, 500, 0);
    const want = await sqlAs(user, `select coalesce(jsonb_agg(app_private.pm_party_row(p) order by app_private.pm_party_name(p), p.id), '[]') v,
      count(*)::int n from public.app_pm_parties p where p.workspace_id = app_private.pm_ws() and p.status = 'active' and app_private.pm_party_visible(p)`);
    assert.equal(got.total, want[0].n, `${label}: total`);
    assert.deepEqual(got.parties, want[0].v, `${label}: rows`);
  };
  for (const scope of ['all', 'team', 'own']) {
    for (const roleKey of ['property_manager', 'leasing_agent', 'accountant']) await setScope(roleKey, scope);
    for (const [name, user] of Object.entries(U)) await compare(user, `${name} ${scope}`);
  }
  for (const roleKey of ['property_manager', 'leasing_agent', 'accountant']) await setScope(roleKey, 'all');
});

await check('the helpers are closed to callers; the public functions keep their grants', async () => {
  for (const fn of ['app_private.pm_lease_holds_unit(public.app_pm_leases)', 'app_private.pm_unit_free_from(public.app_pm_units)', 'app_private.pm_next_tenant_days()', 'app_private.pm_unit_freeing(public.app_pm_units, date, integer)']) {
    assert.equal(await scalar(`select has_function_privilege('authenticated', '${fn}', 'execute')`), false, fn);
  }
  for (const fn of ['app_pm_lease_create_options(uuid, uuid, boolean)', 'app_pm_lease_create(jsonb)', 'app_pm_settings_save(jsonb)', 'app_pm_parties(jsonb, integer, integer)']) {
    assert.equal(await scalar(`select has_function_privilege('anon', 'public.${fn}', 'execute')`), false, fn);
    assert.equal(await scalar(`select has_function_privilege('authenticated', 'public.${fn}', 'execute')`), true, fn);
  }
});

console.log(`${passed} pm next tenant checks passed`);
