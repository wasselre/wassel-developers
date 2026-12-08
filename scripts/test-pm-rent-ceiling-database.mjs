// Local PGlite checks for the rent rule (migration *_pm_rent_ceiling.sql, 8 Dec 2026). Riyadh's rent regulation (in force
// 25 September 2025, five years) keeps a lease's rent at or below the unit's last lease rent inside Riyadh's urban boundary.
// The checks are the regulation's worked examples: warn by default, refuse at approval when chosen, nothing when off; a
// unit never let has no ceiling; another city is outside the rule unless it is set to every unit; an unknown city counts;
// an amendment's ceiling is the lease's approved rent; an Ejar import passes. Synthetic data only.
// Run with: node scripts/test-pm-rent-ceiling-database.mjs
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
await load('_pm_rent_ceiling.sql');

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



const rule = (mode, scope = 'riyadh') => sqlAs(U.boss, 'select 1').then(async () => {
  const cur = await call(U.boss, 'app_pm_rent_ceiling_rule');
  return call(U.boss, 'app_pm_rent_ceiling_save', { mode, scope, expected: { mode: cur.mode, scope: cur.scope } });
});
const lease = (unit, party, number, rent, startsOn, endsOn) => call(U.boss, 'app_pm_lease_create', { pm_unit_id: unit, party_id: party, number,
  annual_rent: String(rent), payment_cycle: 'quarterly', starts_on: startsOn, ends_on: endsOn });
const end = async (id, unit) => {
  await db.query(`update app_pm_leases set status = 'ended' where id = $1`, [id]);
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [unit]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [unit]);
};
const history = (leaseId, action) => scalar(`select count(*)::int from app_pm_log where entity = 'lease' and entity_id = $1 and action = $2`, [leaseId, action]);

await check('the key is in the catalogue and goes exactly to the roles that may change property settings', async () => {
  const k = (await q(`select label_ar, label_en, workspace_kind from app_permission_catalog where key = 'pm.settings.rent_ceiling'`))[0];
  assert.ok(k && k.workspace_kind === 'property' && k.label_ar.length > 3 && k.label_en.length > 3);
  const settings = await holders('pm.settings');
  assert.ok(settings.length > 0); assert.deepEqual(await holders('pm.settings.rent_ceiling'), settings);
});

await check('fixture: Riyadh, Jeddah and no-city buildings under an agreement that lets the office sign', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Cap', phone: '0544600001' })).id;
  for (const n of [1, 2, 3, 4, 5, 6]) S['t' + n] = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Cap ' + n, phone: '054460001' + n })).id;
  S.ruh = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Cap Riyadh', city: 'الرياض', manager_user_id: U.mgr1 })).id;
  S.jed = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Cap Jeddah', city: 'Jeddah', manager_user_id: U.mgr1 })).id;
  S.none = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Cap Unknown', manager_user_id: U.mgr1 })).id;
  const add = async (key, label, building) => { S[key] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label, building_id: building, manager_user_id: U.mgr1 })).id; };
  await add('r1', 'Cap R1', S.ruh); await add('r2', 'Cap R2', S.ruh); await add('r3', 'Cap R3', S.ruh); await add('new', 'Cap New', S.ruh);
  await add('j1', 'Cap J1', S.jed); await add('x1', 'Cap X1', S.none);
  const units = [S.r1, S.r2, S.r3, S.new, S.j1, S.x1];
  for (const unit of units) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2024-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-CAP1', owner_party_id: S.owner, starts_on: '2024-01-01', units,
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [units]);
  // Each let unit's last lease: 120,000 a year in 2025, ended.
  for (const [unit, t, n] of [[S.r1, S.t1, 1], [S.r2, S.t2, 2], [S.r3, S.t3, 3], [S.j1, S.t4, 4], [S.x1, S.t5, 5]]) {
    const res = await lease(unit, t, 'L-CAP-0' + n, 120000, '2025-01-01', '2025-12-31');
    assert.equal(res.status, 'approved'); await end(res.id, unit);
  }
});

await check('the rule is warn, for Riyadh, until someone changes it', async () => {
  const r = await call(U.boss, 'app_pm_rent_ceiling_rule');
  assert.equal(r.mode, 'warn'); assert.equal(r.scope, 'riyadh');
  const o = await call(U.boss, 'app_pm_lease_create_options', null, S.r1);
  assert.deepEqual({ ...o.unit.rent_ceiling, ceiling: Number(o.unit.rent_ceiling.ceiling) },
    { mode: 'warn', scope: 'riyadh', from: '2025-09-25', applies: true, refuses: false, city_unknown: false, ceiling: 120000, amendment: false });
  assert.ok(!('ceiling_lease' in o.unit.rent_ceiling), 'no other lease\'s number in the read (RV-RC-2)');
  const p = await call(U.boss, 'app_pm_lease_request_prefill', S.r1);
  assert.equal(Number(p.rent_ceiling.ceiling), 120000, 'the vacant-unit request has it too');
});

await check('example 1, warn: a Riyadh unit last let at 120,000 is let at 130,000; approved, and the history says it was above', async () => {
  const res = await lease(S.r1, S.t6, 'L-CAP-11', 130000, '2026-02-01', '2027-01-31');
  assert.equal(res.status, 'approved'); assert.equal(res.not_approved, null);
  assert.equal(await history(res.id, 'approved_above_ceiling'), 1);
});

await check('example 2, refuse: 130,000 on a unit last let at 120,000 is saved and waits, refused at approval', async () => {
  await rule('refuse');
  const res = await lease(S.r2, S.t6, 'L-CAP-21', 130000, '2026-02-01', '2027-01-31');
  assert.equal(res.status, 'submitted'); assert.equal(res.not_approved, 'rent_above_ceiling');
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: res.id }), 'rent_above_ceiling');
  assert.equal(await scalar('select status from app_pm_leases where id = $1', [res.id]), 'draft');
  await db.query(`update app_pm_leases set status = 'cancelled' where id = $1`, [res.id]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [S.r2]);
});

await check('examples 3 and 4, refuse: the same 120,000 and a lower 110,000 are approved', async () => {
  const same = await lease(S.r2, S.t6, 'L-CAP-22', 120000, '2026-03-01', '2027-02-28');
  assert.equal(same.status, 'approved');
  const lower = await lease(S.r3, S.t6, 'L-CAP-31', 110000, '2026-03-01', '2027-02-28');
  assert.equal(lower.status, 'approved');
});

await check('example 5, refuse: a unit never let has no ceiling; its first rent is by agreement', async () => {
  const o = await call(U.boss, 'app_pm_lease_create_options', null, S.new);
  assert.equal(o.unit.rent_ceiling.ceiling, null);
  const res = await lease(S.new, S.t6, 'L-CAP-41', 200000, '2026-03-01', '2027-02-28');
  assert.equal(res.status, 'approved');
});

await check('example 6: Jeddah is outside a Riyadh rule, and inside a rule for every unit', async () => {
  const o = await call(U.boss, 'app_pm_lease_create_options', null, S.j1);
  assert.equal(o.unit.rent_ceiling.applies, false);
  await rule('refuse', 'all');
  const res = await lease(S.j1, S.t6, 'L-CAP-51', 130000, '2026-03-01', '2027-02-28');
  assert.equal(res.not_approved, 'rent_above_ceiling', 'every unit');
  await db.query(`update app_pm_leases set status = 'cancelled' where id = $1`, [res.id]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [S.j1]);
  await rule('refuse', 'riyadh');
  const ok = await lease(S.j1, S.t6, 'L-CAP-52', 130000, '2026-03-01', '2027-02-28');
  assert.equal(ok.status, 'approved', 'outside Riyadh');
});

await check('example 7, refuse: a building with no city written is warned, never refused, and recorded as such (BW-RC-3)', async () => {
  const o = await call(U.boss, 'app_pm_lease_create_options', null, S.x1);
  assert.equal(o.unit.rent_ceiling.applies, true); assert.equal(o.unit.rent_ceiling.city_unknown, true); assert.equal(o.unit.rent_ceiling.refuses, false);
  const res = await lease(S.x1, S.t6, 'L-CAP-61', 125000, '2026-03-01', '2027-02-28');
  assert.equal(res.status, 'approved');
  assert.equal(await scalar(`select (details->>'city_unknown')::boolean from app_pm_log where entity = 'lease' and entity_id = $1 and action = 'approved_above_ceiling'`, [res.id]), true);
});

await check('example 8, refuse: raising an approved lease\'s rent in a new version is refused; the same rent passes', async () => {
  const leaseId = await scalar(`select id from app_pm_leases where number = 'L-CAP-22'`);
  const add = async (rent, no) => scalar(`insert into app_pm_lease_versions(lease_id, version_no, status, starts_on, ends_on, annual_rent, payment_cycle)
    select lease_id, $2, 'submitted', starts_on, ends_on, $3, payment_cycle from app_pm_lease_versions where lease_id = $1 and status = 'approved' returning id`, [leaseId, no, rent]);
  const up = await add(126000, 2);
  await assert.rejects(sqlAs(U.boss, 'select app_private.pm_version_approve($1, $2)', [leaseId, up]), /rent_above_ceiling/);
  const keep = await add(120000, 3);
  await sqlAs(U.boss, 'select app_private.pm_version_approve($1, $2)', [leaseId, keep]);
  assert.equal(await scalar('select status from app_pm_lease_versions where id = $1', [keep]), 'approved');
});

await check('example 10, refuse: a lease approved above its ceiling passes that ceiling on, not its higher rent (BW-RC-1)', async () => {
  // L-CAP-11 was approved at 130,000 in warn mode against 120,000 (example 1). Its next tenant at 130,000 is still above 120,000.
  const res = await lease(S.r1, S.t5, 'L-CAP-12', 130000, '2027-02-01', '2028-01-31');
  assert.equal(res.not_approved, 'rent_above_ceiling');
  // The approver reads the same line (BW-RC-2): the waiting version's rent, the ceiling, and no other lease's number.
  const r = await call(U.boss, 'app_pm_lease_rent_ceiling', res.id);
  assert.equal(Number(r.ceiling), 120000); assert.equal(Number(r.annual_rent), 130000); assert.equal(r.refuses, true); assert.ok(!('ceiling_lease' in r));
  S.capped = res.id;
});

await check('example 9, refuse: a contract imported (from Ejar or a file) is already registered and passes', async () => {
  const leaseId = S.capped;
  const v = await scalar(`select id from app_pm_lease_versions where lease_id = $1 order by version_no desc limit 1`, [leaseId]);
  await sqlAs(U.boss, `select app_private.pm_version_approve($1, $2, 'import')`, [leaseId, v]);
  assert.equal(await scalar('select status from app_pm_leases where id = $1', [leaseId]), 'approved');
});

await check('example 11, refuse: a lease starting before 25 September 2025 is not checked, nor compared with later leases (BW-RC-4)', async () => {
  // L-CAP-03 started on 1 January 2025: the rule is not in force for it, and the later L-CAP-31 is not its ceiling.
  const old = (await q(`select l.id, l.current_version_id as v from app_pm_leases l where number = 'L-CAP-03'`))[0];
  const r = await sqlAs(U.boss, 'select app_private.pm_rent_ceiling($1, $2, $3) as r', [S.r3, old.id, old.v]);
  assert.equal(r[0].r.applies, false); assert.equal(r[0].r.ceiling, null);
  // A lease starting today on the same unit is compared with the latest that started before it, L-CAP-31 at 110,000.
  const now = await call(U.boss, 'app_pm_lease_create_options', null, S.r3);
  assert.equal(Number(now.unit.rent_ceiling.ceiling), 110000);
});

await check('example 12: Riyadh is a whole city name in either language, not a city that contains it', async () => {
  const is = (city) => scalar('select app_private.pm_city_is_riyadh($1)', [city]);
  for (const city of ['الرياض', 'Riyadh', 'riyad', 'Ar-Riyad', 'RUH', 'Riyadh City', 'الرياض، حي النرجس', 'مدينة الرياض', 'KSA - Riyadh']) assert.equal(await is(city), true, city);
  for (const city of ['رياض الخبراء', 'Riyadh Al Khabra', 'Riyad al-Khabra', 'Jeddah', 'جدة', 'Ruhama']) assert.equal(await is(city), false, city);
  assert.equal(await is(''), null);
});

await check('off: nothing is checked and nothing is recorded', async () => {
  await rule('off');
  const o = await call(U.boss, 'app_pm_lease_create_options', null, S.r3);
  assert.equal(o.unit.rent_ceiling.applies, false);
});

await check('the rule: its own key, the value read, and only the choices it has', async () => {
  const cur = await call(U.boss, 'app_pm_rent_ceiling_rule');
  assert.equal(await refusal(U.boss, 'app_pm_rent_ceiling_save', { mode: 'warn', scope: 'riyadh', expected: { mode: 'refuse', scope: cur.scope } }), 'stale');
  assert.equal(await refusal(U.boss, 'app_pm_rent_ceiling_save', { mode: 'sometimes', scope: 'riyadh', expected: cur }), 'rent_ceiling_invalid');
  assert.equal(await refusal(U.boss, 'app_pm_rent_ceiling_save', { mode: 'warn', scope: 'jeddah', expected: cur }), 'rent_ceiling_invalid');
  assert.equal(await refusal(U.mgr1, 'app_pm_rent_ceiling_rule'), 'permission_required');
  assert.equal(await refusal(U.mgr1, 'app_pm_rent_ceiling_save', { mode: 'warn', scope: 'riyadh', expected: cur }), 'permission_required');
  await without('manager', 'pm.settings.rent_ceiling', async () => {
    assert.equal(await refusal(U.boss, 'app_pm_rent_ceiling_save', { mode: 'warn', scope: 'riyadh', expected: cur }), 'permission_required');
  });
  const saved = await call(U.boss, 'app_pm_rent_ceiling_save', { mode: 'warn', scope: 'riyadh', expected: cur });
  assert.equal(saved.mode, 'warn');
  assert.ok(await scalar(`select count(*)::int from app_pm_log where action = 'rent_ceiling_saved'`) >= 1, 'history');
  const settings = await call(U.boss, 'app_pm_settings_save', { next_tenant_days: 60 });
  assert.equal(settings.next_tenant_days, 60);
  assert.equal((await call(U.boss, 'app_pm_rent_ceiling_rule')).mode, 'warn', 'saving the other settings keeps the rule');
});

console.log(`rent rule database checks: ${passed} passed`);
