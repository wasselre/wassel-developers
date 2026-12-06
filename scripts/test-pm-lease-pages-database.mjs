// Local PGlite checks for the lease, tenant and owner pages (migration *_pm_lease_tenant_owner_pages.sql, prototype 3 of
// the Osool study): the four new keys are seeded only to the roles that already had that access; each read requires its
// own key and the existing key of every fact it shows; the lease schedule is the rent register for that lease; the
// tenant and owner pages show the existing balances; a lease from a vacant unit submits a leasing application through
// application_save and is refused for a unit that is not vacant. Synthetic data only: no environment files, remote
// database or provider calls.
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
const NEW = { 'pm.leases.schedule_view': 'pm.rent.view', 'pm.parties.tenant_page': 'pm.parties.view', 'pm.parties.owner_page': 'pm.parties.view', 'pm.leasing.request_from_unit': 'pm.leasing.manage' };
const S = {};

await check('the four keys are in the catalog for property, not scoped, with Arabic and English labels', async () => {
  const rows = await q(`select key, workspace_kind, scoped, label_ar, label_en from app_permission_catalog where key = any($1) order by key`, [Object.keys(NEW)]);
  assert.equal(rows.length, 4);
  for (const r of rows) { assert.equal(r.workspace_kind, 'property'); assert.equal(r.scoped, false); assert.ok(r.label_ar && r.label_en); }
});

await check('each key goes to exactly the property roles that held the access before', async () => {
  for (const [key, old] of Object.entries(NEW)) {
    const holders = (await q(`select rp.role_id from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
      join app_workspaces w on w.id = r.workspace_id and w.kind = 'property' where rp.permission_key = $1 order by 1`, [old])).map((r) => r.role_id);
    const given = (await q(`select role_id from app_workspace_role_permissions where permission_key = $1 order by 1`, [key])).map((r) => r.role_id);
    assert.deepEqual(given, holders, key);
    assert.ok(given.length > 0, `${key} reaches at least one role`);
  }
});

await check('fixture: owner, tenant, a building with two units, an agreement and an active monthly lease with its schedule', async () => {
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved by the accountant (fixture)' });
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner One', phone: '0544100001' })).id;
  S.tenant = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant One', phone: '0544100002' })).id;
  S.next = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Next Tenant', phone: '0544100003' })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Pages Court', manager_user_id: U.mgr1 })).id;
  S.u1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Court 1', building_id: S.b, manager_user_id: U.mgr1 })).id;
  S.u2 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Court 2', building_id: S.b, manager_user_id: U.mgr1 })).id;
  for (const unit of [S.u1, S.u2]) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2026-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-PG1', owner_party_id: S.owner, starts_on: '2026-01-01', units: [S.u1, S.u2],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true, repair_limit: '1500' } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  S.l = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u1, party_id: S.tenant, number: 'L-PG1', starts_on: day(-40),
    ends_on: day(324), annual_rent: '96000', payment_cycle: 'monthly' })).id;
  await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: S.l });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: S.l });
  await call(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: S.l, ejar_number: 'EJ-77001' });
  await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.l });
  assert.equal((await call(U.acct, 'app_pm_rent_action', 'schedule', { lease_id: S.l })).made, 12);
  S.receipt = (await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l, amount: '8000', received_on: day(-1), method: 'bank_transfer', reference: 'PG-1' })).id;
  assert.ok(S.receipt);
});

await check('lease schedule: the rent register for that lease plus what is paid, behind its own key and pm.rent.view', async () => {
  const s = await call(U.acct, 'app_pm_lease_schedule', S.l);
  const r = await call(U.acct, 'app_pm_rent', { lease: S.l });
  assert.deepEqual(s.dues, r.dues, 'the same dues as the Rent section');
  assert.deepEqual(s.receipts, r.receipts, 'the same receipts as the Rent section');
  assert.equal(s.dues.length, 12);
  assert.equal(Number(s.paid), s.dues.reduce((n, d) => n + Number(d.allocated), 0));
  assert.equal(s.today, today);
  assert.equal(await refusal(U.none, 'app_pm_lease_schedule', S.l), 'permission_required');
  // The leasing agent holds no pm.rent.view, so no schedule key either.
  assert.equal(await refusal(U.leasing, 'app_pm_lease_schedule', S.l), 'permission_required');
});

await check('lease schedule: taking the key away refuses it even with pm.rent.view', async () => {
  await without('accountant', 'pm.leases.schedule_view', async () => assert.equal(await refusal(U.acct, 'app_pm_lease_schedule', S.l), 'permission_required'));
  assert.ok((await call(U.acct, 'app_pm_lease_schedule', S.l)).dues.length);
});

await check('tenant page: the person\'s leases with the existing balance, and the latest payments', async () => {
  const p = await call(U.boss, 'app_pm_tenant_page', S.tenant);
  assert.equal(p.id, S.tenant);
  assert.ok(p.roles.includes('tenant'));
  assert.equal(p.leases.length, 1);
  const l = p.leases[0];
  assert.equal(l.id, S.l); assert.equal(l.role, 'tenant'); assert.equal(l.building.id, S.b);
  assert.deepEqual(l.balance, await scalar('select app_private.pm_lease_balance($1)', [S.l]), 'the balance is the existing lease balance');
  assert.equal(p.receipts.length, 1); assert.equal(p.receipts[0].id, S.receipt); assert.equal(p.receipts[0].status, 'pending');
  assert.equal(p.can.money, true);
});

await check('tenant page: each part follows its own key; the page itself needs its key and pm.parties.view', async () => {
  assert.equal(await refusal(U.none, 'app_pm_tenant_page', S.tenant), 'permission_required');
  await without('property_manager', 'pm.rent.view', async () => {
    const p = await call(U.mgr1, 'app_pm_tenant_page', S.tenant);
    assert.equal(p.leases.length, 1, 'the manager sees the lease on their unit');
    assert.equal(p.can.money, false); assert.equal(p.receipts, null);
    for (const l of p.leases) assert.equal(l.balance, null, 'no balance without pm.rent.view');
  });
  await without('property_manager', 'pm.parties.tenant_page', async () => assert.equal(await refusal(U.mgr1, 'app_pm_tenant_page', S.tenant), 'permission_required'));
  assert.equal(await refusal(U.boss, 'app_pm_tenant_page', uuid(9999)), 'party_not_found');
});

await check('owner page: units and shares, the agreement\'s fee and office repair limit, the owner position and payouts', async () => {
  const p = await call(U.boss, 'app_pm_owner_page', S.owner);
  assert.equal(p.units.length, 2);
  assert.deepEqual(p.units.map((u) => u.pm_unit_id).sort(), [S.u1, S.u2].sort());
  assert.equal(Number(p.units[0].share), 100);
  assert.equal(p.agreements.length, 1);
  assert.equal(p.agreements[0].id, S.a);
  assert.equal(Number(p.agreements[0].terms.repair_limit), 1500);
  assert.equal(Number(p.agreements[0].terms.fee_percent), 8);
  assert.deepEqual(p.position, await scalar('select app_private.pm_owner_position($1)', [S.owner]), 'the existing owner position');
  assert.deepEqual(p.payouts, []);
  assert.equal(await refusal(U.none, 'app_pm_owner_page', S.owner), 'permission_required');
});

await check('owner page: without pm.finance.view there is no position or payouts', async () => {
  // The manager of the owner's units sees the owner; without the finance view the money parts are absent.
  const before = await call(U.mgr1, 'app_pm_owner_page', S.owner);
  assert.equal(before.units.length, 2);
  await without('property_manager', 'pm.finance.view', async () => {
    const p = await call(U.mgr1, 'app_pm_owner_page', S.owner);
    assert.equal(p.units.length, 2);
    assert.equal(p.can.money, false); assert.equal(p.position, null); assert.equal(p.payouts, null);
  });
});

await check('own scope: another property manager sees none of this lease, its schedule or the owner\'s units', async () => {
  const mgr2 = uuid(606);
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [mgr2, 'mgr2', 'mgr2@example.test', uuid(100)]);
  await joinRole('property_manager', [mgr2]);
  const scopes = (await db.query(`select permission_key, scope from app_workspace_role_permissions where role_id = $1 and permission_key in ('pm.leasing.view','pm.rent.view','pm.properties.view')`, [await roleId('property_manager')])).rows;
  assert.ok(scopes.length && scopes.every((r) => r.scope !== 'all'), 'the seeded property manager role is scoped (own/team), not all: ' + JSON.stringify(scopes));
  const tenant = await call(mgr2, 'app_pm_tenant_page', S.tenant).catch((e) => ({ refused: code(e) }));
  if (!tenant.refused) assert.equal(tenant.leases.length, 0, 'a lease on another manager\'s unit is not listed');
  else assert.equal(tenant.refused, 'party_not_found');
  const schedule = await call(mgr2, 'app_pm_lease_schedule', S.l).catch((e) => ({ refused: code(e) }));
  if (!schedule.refused) assert.equal(schedule.dues.length, 0, 'no dues of another manager\'s lease');
  const owner = await call(mgr2, 'app_pm_owner_page', S.owner).catch((e) => ({ refused: code(e) }));
  if (!owner.refused) { assert.equal(owner.units.length, 0); assert.equal(owner.agreements.length, 0); }
  else assert.equal(owner.refused, 'party_not_found');
  assert.equal(await refusal(mgr2, 'app_pm_lease_request_prefill', S.u1) ?? 'leasing_key_absent', await scalar(`select count(*) from app_workspace_role_permissions where role_id = $1 and permission_key = 'pm.leasing.request_from_unit'`, [await roleId('property_manager')]).then((n) => Number(n) ? 'unit_not_found' : 'permission_required'));
});

await check('prefill for a vacant unit: unit, building, owners, the latest lease\'s rent and cycle', async () => {
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [S.u2]);
  // A lease on unit 2 earlier, ended: its rent is the starting value.
  const pre = await call(U.leasing, 'app_pm_lease_request_prefill', S.u2);
  assert.equal(pre.pm_unit_id, S.u2); assert.equal(pre.occupancy, 'vacant'); assert.equal(pre.building.id, S.b);
  assert.equal(pre.owners.length, 1); assert.equal(pre.can_sign_leases, true);
  assert.equal(pre.last_rent, null, 'no lease on this unit yet');
  const one = await call(U.boss, 'app_pm_lease_request_prefill', S.u1);
  assert.equal(Number(one.last_rent), 96000); assert.equal(one.last_cycle, 'monthly');
  // A lease the person may not see gives no starting rent (the agent sees only leases they made or on their units).
  const leasingScope = await scalar(`select scope from app_workspace_role_permissions where role_id = $1 and permission_key = 'pm.leasing.view'`, [await roleId('leasing_agent')]);
  if (leasingScope !== 'all') assert.equal((await call(U.leasing, 'app_pm_lease_request_prefill', S.u1)).last_rent, null);
  assert.equal(await refusal(U.acct, 'app_pm_lease_request_prefill', S.u2), 'permission_required');
});

await check('a lease from a vacant unit submits a leasing application through application_save', async () => {
  const before = Number(await scalar('select count(*) from app_pm_applications'));
  const res = await call(U.leasing, 'app_pm_lease_request_from_unit', { pm_unit_id: S.u2, party_id: S.next, annual_rent: '90000', payment_cycle: 'quarterly', starts_on: day(10), months: '12', notes: 'From the unit page' });
  assert.equal(res.ok, true);
  const a = (await q('select * from app_pm_applications where id = $1', [res.id]))[0];
  assert.equal(Number(await scalar('select count(*) from app_pm_applications')), before + 1);
  assert.equal(a.status, 'submitted'); assert.equal(a.pm_unit_id, S.u2); assert.equal(a.party_id, S.next);
  assert.equal(Number(a.annual_rent), 90000); assert.equal(a.payment_cycle, 'quarterly'); assert.equal(a.months, 12); assert.equal(a.enquiry_id, null);
  const open = (await call(U.leasing, 'app_pm_lease_request_prefill', S.u2)).open_request;
  assert.equal(open.id, res.id); assert.equal(open.party_id, S.next); assert.equal(open.created_by, U.leasing);
  const mine = (await call(U.leasing, 'app_pm_lease_request_prefill', S.u2)).my_open_request;
  assert.equal(mine.id, res.id, 'the caller\'s own open request, for recognising a lost reply');
  assert.equal((await call(U.boss, 'app_pm_lease_request_prefill', S.u2)).my_open_request, null, 'another person has none of their own');
  // Approval and the draft follow as today.
  await call(U.boss, 'app_pm_leasing_action', 'application_decide', { id: res.id, decision: 'approved' });
  assert.equal(await scalar('select status from app_pm_applications where id = $1', [res.id]), 'approved');
});

await check('a lease from a unit is refused for an occupied or taken unit, without a tenant, and without its key', async () => {
  await db.query(`update app_pm_units set occupancy = 'occupied' where id = $1`, [S.u2]);
  assert.equal(await refusal(U.leasing, 'app_pm_lease_request_from_unit', { pm_unit_id: S.u2, party_id: S.next, annual_rent: '90000', payment_cycle: 'quarterly', starts_on: day(10), months: '12' }), 'unit_not_vacant');
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [S.u2]);
  // Vacant but with its next lease approved: taken.
  await db.query(`update app_pm_units set lease_state = 'pending' where id = $1`, [S.u2]);
  try { assert.equal(await refusal(U.leasing, 'app_pm_lease_request_from_unit', { pm_unit_id: S.u2, party_id: S.next, annual_rent: '90000', payment_cycle: 'quarterly', starts_on: day(10), months: '12' }), 'unit_in_use'); }
  finally { await db.query(`update app_pm_units set lease_state = 'none' where id = $1`, [S.u2]); }
  assert.equal(await refusal(U.leasing, 'app_pm_lease_request_from_unit', { pm_unit_id: S.u2, annual_rent: '90000', payment_cycle: 'quarterly', starts_on: day(10), months: '12' }), 'party_not_found');
  assert.equal(await refusal(U.acct, 'app_pm_lease_request_from_unit', { pm_unit_id: S.u2, party_id: S.next }), 'permission_required');
  await without('leasing_agent', 'pm.leasing.request_from_unit', async () => assert.equal(await refusal(U.leasing, 'app_pm_lease_request_from_unit', { pm_unit_id: S.u2, party_id: S.next }), 'permission_required'));
  assert.equal(await refusal(U.leasing, 'app_pm_lease_request_from_unit', { pm_unit_id: uuid(9998), party_id: S.next }), 'unit_not_found');
});

await check('the new functions are not open to anonymous callers', async () => {
  for (const fn of ['app_pm_lease_schedule(uuid)', 'app_pm_tenant_page(uuid)', 'app_pm_owner_page(uuid)', 'app_pm_lease_request_prefill(uuid)', 'app_pm_lease_request_from_unit(jsonb)']) {
    assert.equal(await scalar(`select has_function_privilege('anon', 'public.${fn}', 'execute')`), false, fn);
    assert.equal(await scalar(`select has_function_privilege('authenticated', 'public.${fn}', 'execute')`), true, fn);
  }
});

console.log(`${passed} pm lease page checks passed`);
