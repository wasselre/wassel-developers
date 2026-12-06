// Local PGlite checks for creating a lease in one task (migration *_pm_lease_create_direct.sql, owner 6 Dec 2026): the key
// is seeded only to the roles that could draft leases; the options list buildings with available counts and only units a
// lease can take; creating needs no enquiry or application, refuses a unit that is not free in plain codes, and is
// approved in the same save only for a caller who holds the approval key. Synthetic data only: no environment files,
// remote database or provider calls.
// Run with: node scripts/test-pm-lease-create-database.mjs
// Run with: node scripts/test-pm-lease-pages-database.mjs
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
// The next-tenant release redefines create, options and People; every check here still holds with it.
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

await check('the key is in the catalog for property, not scoped, labelled, and goes to exactly the roles that could draft leases', async () => {
  const r = (await q(`select workspace_kind, scoped, label_ar, label_en from app_permission_catalog where key = 'pm.leasing.create_lease'`))[0];
  assert.equal(r.workspace_kind, 'property'); assert.equal(r.scoped, false); assert.ok(r.label_ar && r.label_en);
  const given = await holders('pm.leasing.create_lease');
  assert.deepEqual(given, await holders('pm.leasing.manage'));
  assert.ok(given.length > 0);
});

await check('fixture: owner, tenants, a building with three units under an agreement that lets the office sign', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Direct', phone: '0544200001' })).id;
  S.t1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Direct', phone: '0544200002' })).id;
  S.t2 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Second', phone: '0544200003' })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Direct Court', manager_user_id: U.mgr1 })).id;
  for (const n of [1, 2, 3]) S['u' + n] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Direct ' + n, building_id: S.b, manager_user_id: U.mgr1 })).id;
  S.loose = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Loose 9', manager_user_id: U.mgr1 })).id;
  for (const unit of [S.u1, S.u2, S.u3]) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2026-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-DC1', owner_party_id: S.owner, starts_on: '2026-01-01', units: [S.u1, S.u2],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  // A new unit's occupancy starts unknown; the office records it vacant (as the pages test does).
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [[S.u1, S.u2, S.u3, S.loose]]);
  const units = await q('select id, occupancy, lease_state from app_pm_units where id = any($1)', [[S.u1, S.u2, S.u3, S.loose]]);
  assert.ok(units.every((u) => u.occupancy === 'vacant'), 'fixture units are vacant');
});

await check('options: buildings with unit and available counts; the units of one building that a lease can take', async () => {
  const o = await call(U.boss, 'app_pm_lease_create_options', null, null);
  const b = o.buildings.find((x) => x.id === S.b);
  assert.equal(Number(b.units), 3); assert.equal(Number(b.available), 3);
  assert.ok(Number(o.unbuilt) >= 1, 'units without a building are counted');
  assert.deepEqual(o.units, []);
  const inB = await call(U.boss, 'app_pm_lease_create_options', S.b, null);
  assert.deepEqual(inB.units.map((u) => u.id).sort(), [S.u1, S.u2, S.u3].sort());
  const unbuilt = await call(U.boss, 'app_pm_lease_create_options', null, null, true);
  assert.deepEqual(unbuilt.units.map((u) => u.id), [S.loose], 'the units without a building, on their own');
  const loose = await call(U.boss, 'app_pm_lease_create_options', null, S.loose);
  assert.ok(loose.units.some((u) => u.id === S.loose), 'with no building, the units without one');
  assert.equal(loose.unit.available, true); assert.equal(loose.unit.my_latest_lease, null);
  assert.equal(o.can.approve, true);
  assert.equal(await refusal(U.none, 'app_pm_lease_create_options', null, null), 'permission_required');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create_options', null, uuid(9999)), 'unit_not_found');
});

await check('create with the approval key: no enquiry or application, approved in the same save, Ejar typed, schedule-ready', async () => {
  const before = Number(await scalar('select count(*) from app_pm_applications')) + Number(await scalar('select count(*) from app_pm_enquiries'));
  const res = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S.u1, party_id: S.t1, starts_on: day(5), ends_on: day(369),
    annual_rent: '60000', payment_cycle: 'quarterly', deposit: '5000', ejar_number: 'ej-90001' });
  assert.equal(res.ok, true); assert.equal(res.status, 'approved'); assert.equal(res.not_approved, null); assert.equal(res.ejar_recorded, true);
  assert.match(res.number, /^L-\d{4}-\d{4}$/, 'an automatic number when none is written');
  const l = (await q('select * from app_pm_leases where id = $1', [res.id]))[0];
  assert.equal(l.status, 'approved'); assert.equal(l.application_id, null); assert.equal(l.ejar_number, 'EJ-90001');
  const v = (await q('select * from app_pm_lease_versions where id = $1', [l.current_version_id]))[0];
  assert.equal(v.status, 'approved'); assert.equal(Number(v.annual_rent), 60000); assert.equal(v.payment_cycle, 'quarterly'); assert.equal(Number(v.deposit), 5000);
  assert.equal(Number(await scalar('select count(*) from app_pm_applications')) + Number(await scalar('select count(*) from app_pm_enquiries')), before, 'nothing in the leads pipeline');
  assert.equal(await scalar('select lease_state from app_pm_units where id = $1', [S.u1]), 'pending');
  const parties = await q('select party_id, role from app_pm_lease_parties where lease_id = $1', [res.id]);
  assert.deepEqual(parties.map((p) => [p.party_id, p.role]), [[S.t1, 'tenant']]);
  const o = await call(U.boss, 'app_pm_lease_create_options', null, S.u1);
  assert.equal(o.unit.my_latest_lease.id, res.id, 'the caller\'s own latest lease on the unit, for a lost reply');
  assert.equal(o.unit.my_latest_lease.party_id, S.t1, 'with its tenant, so a lost reply is matched to the same tenant');
  assert.equal(o.unit.available, false);
  assert.equal(Number(o.buildings.find((x) => x.id === S.b).available), 2);
});

await check('the unit checks refuse in plain codes: taken, being prepared, not vacant, unknown; the tenant and the terms are checked', async () => {
  const base = { party_id: S.t2, starts_on: day(5), ends_on: day(369), annual_rent: '50000', payment_cycle: 'monthly' };
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: S.u1 }), 'unit_in_use');
  await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u2, party_id: S.t2, number: 'L-DRAFT-2', starts_on: day(5), ends_on: day(369), annual_rent: '50000', payment_cycle: 'monthly' });
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: S.u2 }), 'unit_has_draft');
  await db.query(`update app_pm_units set occupancy = 'occupied' where id = $1`, [S.loose]);
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: S.loose }), 'unit_not_vacant');
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [S.loose]);
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: uuid(9999) }), 'unit_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: S.u3, party_id: uuid(9998) }), 'party_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: S.u3, ends_on: day(1) }), 'date_order');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: S.u3, ejar_number: 'x' }), 'ejar_number');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: S.u3, ejar_number: 'EJ-90001' }), 'ejar_duplicate');
  assert.equal(await refusal(U.boss, 'app_pm_lease_create', { ...base, pm_unit_id: S.u3, number: 'l-draft-2' }), 'lease_number_taken');
  assert.equal(await scalar('select count(*) from app_pm_leases where pm_unit_id = $1', [S.u3]), 0, 'a refusal saves nothing');
  assert.equal(await refusal(U.none, 'app_pm_lease_create', { ...base, pm_unit_id: S.u3 }), 'permission_required');
  await without('leasing_agent', 'pm.leasing.view', async () => assert.equal(await refusal(U.leasing, 'app_pm_lease_create', { ...base, pm_unit_id: S.u3 }), 'permission_required'));
});

await check('where approval is refused for the unit (no signing authority), the lease is created and waits for approval', async () => {
  const res = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S.u3, party_id: S.t2, number: 'L-WAIT-3', starts_on: day(5), ends_on: day(369),
    annual_rent: '40000', payment_cycle: 'monthly', ejar_number: 'EJ-90003' });
  assert.equal(res.status, 'submitted'); assert.equal(res.not_approved, 'no_lease_authority'); assert.equal(res.ejar_recorded, false);
  const l = (await q('select status, ejar_number, current_version_id from app_pm_leases where id = $1', [res.id]))[0];
  assert.equal(l.status, 'draft'); assert.equal(l.ejar_number, null, 'Ejar is typed only on an approved lease');
  assert.equal(await scalar('select status from app_pm_lease_versions where id = $1', [l.current_version_id]), 'submitted');
  assert.equal(await scalar('select lease_state from app_pm_units where id = $1', [S.u3]), 'draft');
});

await check('without the approval key the lease is created waiting for approval; approving it is the existing step', async () => {
  const agentApproves = await holds('leasing_agent', 'pm.leases.approve');
  const run = async () => {
    await call(U.boss, 'app_pm_leasing_action', 'cancel', { lease_id: (await q(`select id from app_pm_leases where number = 'L-DRAFT-2'`))[0].id, reason: 'test' }).catch(() => undefined);
    const res = await call(U.leasing, 'app_pm_lease_create', { pm_unit_id: S.u2, party_id: S.t2, starts_on: day(5), ends_on: day(369), annual_rent: '50000', payment_cycle: 'monthly' });
    assert.equal(res.status, 'submitted'); assert.equal(res.not_approved, null);
    await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: res.id });
    assert.equal(await scalar('select status from app_pm_leases where id = $1', [res.id]), 'approved');
  };
  if (agentApproves) await without('leasing_agent', 'pm.leases.approve', run); else await run();
});

await check('a typed Ejar number needs pm.ejar.record', async () => {
  await db.query(`update app_pm_units set lease_state = 'none' where id = $1`, [S.loose]);
  const ejarHolders = await holds('leasing_agent', 'pm.ejar.record');
  const run = async () => assert.equal(await refusal(U.leasing, 'app_pm_lease_create', { pm_unit_id: S.loose, party_id: S.t1, starts_on: day(5), ends_on: day(369),
    annual_rent: '30000', payment_cycle: 'monthly', ejar_number: 'EJ-90009' }), 'permission_required');
  if (ejarHolders) await without('leasing_agent', 'pm.ejar.record', run); else await run();
});

await check('two creates in a row on one unit: the second is refused, so a lost reply never makes a second lease', async () => {
  const unit = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Twice 1', building_id: S.b, manager_user_id: U.mgr1 })).id;
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [unit]);
  const body = { pm_unit_id: unit, party_id: S.t1, starts_on: day(5), ends_on: day(369), annual_rent: '20000', payment_cycle: 'monthly' };
  const first = await call(U.leasing, 'app_pm_lease_create', body);
  assert.ok(['unit_in_use', 'unit_has_draft'].includes(await refusal(U.leasing, 'app_pm_lease_create', body)));
  const o = await call(U.leasing, 'app_pm_lease_create_options', null, unit);
  assert.equal(o.unit.my_latest_lease.id, first.id);
  assert.equal(await scalar('select count(*) from app_pm_leases where pm_unit_id = $1', [unit]), 1);
});

await check('the rent schedule is made on approval when rent is on: same save, a waiting lease approved later, never twice; off, none', async () => {
  const dues = async (lease) => Number(await scalar("select count(*) from app_pm_dues where lease_id = $1 and kind = 'rent' and cancelled_at is null", [lease]));
  const newUnit = async (label) => { const id = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label, building_id: S.b, manager_user_id: U.mgr1 })).id;
    await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [id]);
    await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: id, party_id: S.owner, share: '100', effective_from: '2026-01-01' });
    await db.query('insert into app_pm_agreement_units(agreement_id, pm_unit_id) values ($1, $2)', [S.a, id]);
    return id; };
  const body = (unit) => ({ pm_unit_id: unit, party_id: S.t1, starts_on: day(5), ends_on: day(369), annual_rent: '48000', payment_cycle: 'quarterly' });
  // Rent off (the default): approved, no schedule.
  const offUnit = await newUnit('Sched off');
  const off = await call(U.boss, 'app_pm_lease_create', body(offUnit));
  assert.equal(off.status, 'approved', 'fixture: the new unit is under the signing agreement'); assert.equal(await dues(off.id), 0);
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved by the accountant (fixture)' });
  const onUnit = await newUnit('Sched on');
  const on = await call(U.boss, 'app_pm_lease_create', body(onUnit));
  assert.equal(on.status, 'approved'); assert.equal(await dues(on.id), 4, 'four quarterly rent dues in the same save');
  await call(U.boss, 'app_pm_rent_action', 'schedule', { lease_id: on.id });
  assert.equal(await dues(on.id), 4, 'making it again repeats nothing');
  // A waiting lease (no approval key) gets its schedule when someone approves it.
  const waitUnit = await newUnit('Sched wait');
  const run = async () => {
    const w = await call(U.leasing, 'app_pm_lease_create', body(waitUnit));
    assert.equal(w.status, 'submitted'); assert.equal(await dues(w.id), 0);
    await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: w.id });
    assert.equal(await dues(w.id), 4, 'the schedule follows the later approval');
  };
  if (await holds('leasing_agent', 'pm.leases.approve')) await without('leasing_agent', 'pm.leases.approve', run); else await run();
});

await check('an approved amendment replaces only dues with nothing on them in an open month; money and closed months stay', async () => {
  const lease = await scalar(`select id from app_pm_leases where pm_unit_id = (select id from app_pm_units where label = 'Sched on')`);
  const rent = async () => q(`select id, period_from::text pf, amount::text amount, cancelled_at is not null gone from app_pm_dues
    where lease_id = $1 and kind = 'rent' order by period_from, created_at`, [lease]);
  const before = (await rent()).filter((d) => !d.gone);
  assert.equal(before.length, 4, 'fixture: four quarterly dues');
  const [d1, d2, d3, d4] = before;
  // d2 has money on it (a credit allocated; the due's own counter is left at 0 so only the allocation guards it);
  // d3 falls in a closed month.
  await db.query('insert into app_pm_allocations(due_id, amount) values ($1, 100)', [d2.id]);
  const ws_ = await scalar('select workspace_id from app_pm_leases where id = $1', [lease]);
  await db.query(`insert into app_pm_periods(workspace_id, period, status) values ($1, to_char($2::date, 'YYYY-MM'), 'closed')`, [ws_, d3.pf]);
  const terms = await q('select starts_on::text s, ends_on::text e from app_pm_lease_versions where lease_id = $1 order by version_no desc limit 1', [lease]);
  await call(U.boss, 'app_pm_leasing_action', 'version_save', { lease_id: lease, starts_on: terms[0].s, ends_on: terms[0].e, annual_rent: '60000', payment_cycle: 'quarterly', reason: 'Rent changes (fixture)' });
  await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: lease });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: lease });
  const after = await rent(), live = after.filter((d) => !d.gone), byId = Object.fromEntries(after.map((d) => [d.id, d]));
  assert.equal(byId[d2.id].gone, false, 'the due with money on it stays'); assert.equal(byId[d2.id].amount, d2.amount, 'and keeps its amount');
  assert.equal(byId[d3.id].gone, false, 'the due in a closed month stays'); assert.equal(byId[d3.id].amount, d3.amount);
  assert.equal(byId[d1.id].gone, true, 'an untouched due in an open month is replaced'); assert.equal(byId[d4.id].gone, true);
  assert.equal(live.length, 4, 'one live due per period');
  assert.deepEqual(live.filter((d) => d.pf === d1.pf || d.pf === d4.pf).map((d) => d.amount), ['15000.00', '15000.00'], 'replaced at the new rent');
  await db.query(`delete from app_pm_periods where workspace_id = $1`, [ws_]);
});

await check('the People list is faster but shows exactly what pm_party_visible and pm_party_row give, for every scope', async () => {
  // A unit managed by the property manager, a person added by the leasing agent, an enquiry assigned to the accountant.
  await db.query('update app_pm_units set manager_user_id = $1 where id = $2', [U.mgr1, S.u1]);
  await db.query(`insert into app_pm_parties(workspace_id, kind, name_ar, created_by) values ($1, 'person', 'أضافه الوكيل', $2)`, [await ws('property'), U.leasing]);
  const setScope = async (roleKey, scope) => db.query(`update app_workspace_role_permissions set scope = $3 where role_id = $1 and permission_key = $2`, [await roleId(roleKey), 'pm.parties.view', scope]);
  const compare = async (user, label) => {
    if (await refusal(user, 'app_pm_parties', {}, 500, 0)) return;
    const got = await call(user, 'app_pm_parties', {}, 500, 0);
    const want = await sqlAs(user, `select coalesce(jsonb_agg(app_private.pm_party_row(p) order by app_private.pm_party_name(p), p.id), '[]') v,
      count(*)::int n from public.app_pm_parties p where p.workspace_id = app_private.pm_ws() and p.status = 'active' and app_private.pm_party_visible(p)`);
    assert.equal(got.total, want[0].n, `${label}: total`);
    assert.deepEqual(got.parties, want[0].v, `${label}: rows`);
    for (const role of ['owner', 'tenant']) {
      const byRole = await call(user, 'app_pm_parties', { role }, 500, 0);
      assert.deepEqual(byRole.parties.map((r) => r.id), want[0].v.filter((r) => r.roles.includes(role)).map((r) => r.id), `${label}: ${role} filter`);
    }
  };
  for (const scope of ['all', 'team', 'own']) {
    for (const roleKey of ['property_manager', 'leasing_agent', 'accountant']) await setScope(roleKey, scope);
    for (const [name, user] of Object.entries(U)) await compare(user, `${name} ${scope}`);
    if (scope === 'own') {
      const all = (await call(U.boss, 'app_pm_parties', {}, 500, 0)).total, mine = await call(U.leasing, 'app_pm_parties', {}, 500, 0);
      assert.ok(mine.total < all && mine.parties.some((r) => r.name_ar === 'أضافه الوكيل'), 'own scope narrows the list and keeps people the agent added');
    }
  }
  for (const roleKey of ['property_manager', 'leasing_agent', 'accountant']) await setScope(roleKey, 'all');
});

await check('the new functions are not open to anonymous callers', async () => {
  for (const fn of ['app_pm_lease_create_options(uuid, uuid, boolean)', 'app_pm_lease_create(jsonb)']) {
    assert.equal(await scalar(`select has_function_privilege('anon', 'public.${fn}', 'execute')`), false, fn);
    assert.equal(await scalar(`select has_function_privilege('authenticated', 'public.${fn}', 'execute')`), true, fn);
  }
});

console.log(`${passed} pm lease create checks passed`);
