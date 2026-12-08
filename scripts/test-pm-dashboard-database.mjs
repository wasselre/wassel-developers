// Local PGlite checks for the Dashboard place (migration *_property_management_dashboard.sql, docs/pm-dashboard.md): the new key goes
// only to the roles that hold Today's key, the read is refused without it, every section comes back only for the keys
// that open its area and follows that area's own scope, money stays out while rent is off, the building and owner
// filters narrow every section, and filtering by owner needs pm.parties.view. It builds the fixture of
// scripts/test-pm-daily-money-database.mjs on the same chain. Synthetic data only.
// Run with: node scripts/test-pm-dashboard-database.mjs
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

// What the real chain has and this test database does not (as scripts/test-pm-contract-requests-database.mjs).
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
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
const later = migrations.filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
await load('_pm_contract_requests.sql');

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
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; }
};
const n = (v) => Number(v);

// ---------------------------------------------------------------- people
const U = { boss: uuid(601), mgr1: uuid(602), mgr2: uuid(603), leasing: uuid(604), maint: uuid(605), acct: uuid(606) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const PM = await scalar(`select id from app_workspaces where kind = 'property'`);
const member = async (user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [PM, user]);
const joinRole = async (roleKey, users) => {
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, roleKey]);
  assert.ok(role, `role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(u), role]);
};
await joinRole('manager', [U.boss]);
await joinRole('property_manager', [U.mgr1, U.mgr2]);
await joinRole('leasing_agent', [U.leasing]);
await joinRole('maintenance_coordinator', [U.maint]);
await joinRole('accountant', [U.acct]);

await load('_pm_daily_money.sql');
const heldBefore = await q(`select r.key role, rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  where r.workspace_id = $1 order by 1, 2`, [PM]);
const holds = (rows, role, key) => rows.some((r) => r.role === role && r.k === key);
await load('_property_management_dashboard.sql');
const heldAfter = await q(`select r.key role, rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  where r.workspace_id = $1 order by 1, 2`, [PM]);
const roleOf = { boss: 'manager', mgr1: 'property_manager', mgr2: 'property_manager', leasing: 'leasing_agent', maint: 'maintenance_coordinator', acct: 'accountant' };
const userHolds = (who, key) => holds(heldAfter, roleOf[who], key);

const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);

await check('D01 pm.dashboard.view goes to exactly the roles holding pm.today.view; no other grant changes', async () => {
  assert.equal(n(await scalar(`select count(*) from app_permission_catalog where key = 'pm.dashboard.view' and workspace_kind = 'property' and label_ar <> '' and label_en <> ''`)), 1);
  for (const role of [...new Set(heldAfter.map((r) => r.role))]) assert.equal(holds(heldAfter, role, 'pm.dashboard.view'), holds(heldBefore, role, 'pm.today.view'), role);
  assert.deepEqual(heldAfter.filter((r) => r.k !== 'pm.dashboard.view'), heldBefore);
});

const OUTSIDER = uuid(699);
await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [OUTSIDER, 'outsider', 'outsider@example.test', uuid(100)]);
await member(OUTSIDER);

await check('D02 without the key the read is refused, signed in or not', async () => {
  assert.equal(await refusal(OUTSIDER, 'app_pm_dashboard', 12, null, null), 'permission_required');
  assert.equal(await refusal(null, 'app_pm_dashboard', 12, null, null), 'sign_in_required');
});

await check('D03 with rent off: no money, the money sections say so instead of zeros', async () => {
  const d = await call(U.boss, 'app_pm_dashboard', 12, null, null);
  assert.equal(d.rent_enabled, false);
  assert.deepEqual(d.collections, { rent_enabled: false });
  assert.deepEqual(d.owner_money, { rent_enabled: false });
  assert.equal(d.maintenance.spend, null);
  assert.equal(n(d.portfolio.units), 0);
  assert.equal(d.months, 12);
  assert.equal(d.leasing.new_by_month.length, 12);
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved by the accountant (fixture)' });
});

const S = {};
await check('D00 fixture: two buildings, two monthly leases run by two managers, one owner payout proposed', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Money Owner', phone: '0544100001' })).id;
  S.t1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant One', phone: '0544100002' })).id;
  S.t2 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Two', phone: '0544100003' })).id;
  S.b1 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'North Court', manager_user_id: U.mgr1 })).id;
  S.b2 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'South Court', manager_user_id: U.mgr2 })).id;
  S.u1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'N-1', building_id: S.b1 })).id;
  S.u2 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'S-1', building_id: S.b2 })).id;
  for (const unit of [S.u1, S.u2]) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2026-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-900', owner_party_id: S.owner, starts_on: '2026-01-01', units: [S.u1, S.u2],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '5', vat_percent: '0', can_collect_rent: true, can_sign_leases: true, repair_limit: '1000' } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  const lease = async (unit, party, number) => {
    const id = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: unit, party_id: party, number, starts_on: day(-70),
      ends_on: day(294), annual_rent: '120000', payment_cycle: 'monthly' })).id;
    await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: id });
    await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: id });
    await call(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: id, ejar_number: 'EJ-' + number });
    await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: id });
    await call(U.acct, 'app_pm_rent_action', 'schedule', { lease_id: id });
    return id;
  };
  S.l1 = await lease(S.u1, S.t1, 'L-901');
  S.l2 = await lease(S.u2, S.t2, 'L-902');
  // L-901 pays 12,000 (the first month and 2,000 of the second); L-902 pays nothing.
  S.rec = (await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l1, amount: '12000', received_on: day(-1), method: 'bank_transfer', reference: 'TRX-901' })).id;
  S.pending = (await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l2, amount: '500', received_on: day(0), method: 'cash' })).id;
});


await check('D04 the manager sees every section with the fixture\'s figures', async () => {
  await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: S.rec });
  const d = await call(U.boss, 'app_pm_dashboard', 6, null, null);
  assert.equal(d.months, 6);
  assert.equal(n(d.portfolio.units), 2);
  assert.equal(n(d.portfolio.buildings), 2);
  assert.equal(d.portfolio.by_building.length, 2);
  assert.ok(d.portfolio.by_building.every((b) => b.name_en && n(b.units) === 1));
  assert.equal(n(d.leasing.active), 2);
  assert.equal(n(d.leasing.average_annual_rent), 120000);
  assert.equal(d.leasing.new_by_month.length, 6);
  assert.equal(d.leasing.new_by_month.reduce((s, x) => s + n(x.count), 0), 2);
  const c = d.collections;
  assert.equal(c.rent_enabled, true);
  assert.equal(c.by_month.length, 6);
  assert.equal(n(c.late_leases) >= 1, true, 'L-902 has paid nothing');
  const bands = c.late_by_age.reduce((s, x) => s + n(x.amount), 0);
  assert.equal(bands, n(c.late_total), 'the age bands add up to the late total');
  assert.equal(c.top_late[0].number, 'L-902');
  assert.equal(c.top_late[0].tenant.name, 'Tenant Two');
  assert.equal(c.top_late[0].unit.label, 'S-1');
  const month = c.by_month[c.by_month.length - 1];
  assert.equal(n(month.due), n(c.due_month));
  assert.equal(n(month.collected), n(c.collected_month));
  assert.ok(d.owner_money.rent_enabled);
  assert.equal(d.owner_money.paid_by_month.length, 6);
  assert.equal(n(d.agreements.active), 1);
  assert.equal(n(d.agreements.open_ended), 1);
  if (userHolds('boss', 'pm.papers.view')) {
    assert.equal(n(d.agreements.papers.agreements_unsigned), 1);
    assert.equal(n(d.agreements.papers.leases_without_ejar), 0);
    assert.equal(n(d.agreements.papers.leases_without_paper), 2);
  } else assert.equal(d.agreements.papers, null, 'no papers key, no paper counts');
  // Giving the role the papers key brings the missing-paper counts.
  await db.query(`insert into app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) values ('pm.papers.view','property',false,false,'Papers','الأوراق',90) on conflict (key) do nothing`);
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) select id, 'pm.papers.view', 'all' from app_workspace_roles where workspace_id = $1 and key = 'manager' on conflict do nothing`, [PM]);
  const p = await call(U.boss, 'app_pm_dashboard', 6, null, null);
  assert.equal(n(p.agreements.papers.agreements_unsigned), 1);
  assert.equal(n(p.agreements.papers.leases_without_ejar), 0, 'both leases carry their Ejar number');
  assert.equal(n(p.agreements.papers.leases_without_paper), 2, 'no paper is attached to either lease');
  assert.equal(d.owner_money.scope, 'all');
  assert.deepEqual(d.options.buildings.map((b) => b.name_en).sort(), ['North Court', 'South Court']);
  assert.deepEqual(d.options.owners.map((o) => o.name), ['Money Owner']);
});

await check('D05 maintenance: open repairs by status and urgency; spend only with Finance\'s key', async () => {
  await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u1, title: 'Leaking tap', category: 'plumbing', urgency: 'high' });
  await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u2, title: 'AC not cooling', category: 'ac' });
  const d = await call(U.boss, 'app_pm_dashboard', 12, null, null);
  assert.equal(n(d.maintenance.open), 2);
  assert.equal(n(d.maintenance.by_status.new), 2);
  assert.equal(n(d.maintenance.by_urgency.high) + n(d.maintenance.by_urgency.normal), 2);
  assert.ok(d.maintenance.spend, 'the manager holds pm.finance.view');
  assert.equal(d.maintenance.spend.by_month.length, 12);
  const m = await call(U.maint, 'app_pm_dashboard', 12, null, null);
  if (userHolds('maint', 'pm.dashboard.view')) {
    assert.equal(n(m.maintenance.open), 2);
    assert.equal(m.maintenance.spend, userHolds('maint', 'pm.finance.view') ? m.maintenance.spend : null);
    if (!userHolds('maint', 'pm.rent.view')) assert.equal(m.collections, null, 'no rent key, no collections');
    if (!userHolds('maint', 'pm.finance.view')) assert.equal(m.owner_money, null, 'no finance key, no owner money');
  } else assert.equal(await refusal(U.maint, 'app_pm_dashboard', 12, null, null), 'permission_required');
});

await check('D06 each section follows its area\'s scope: a property manager sees only what they run', async () => {
  if (!userHolds('mgr1', 'pm.dashboard.view')) { assert.equal(await refusal(U.mgr1, 'app_pm_dashboard', 12, null, null), 'permission_required'); return; }
  const d = await call(U.mgr1, 'app_pm_dashboard', 12, null, null);
  if (d.portfolio) assert.equal(n(d.portfolio.units), 1);
  if (d.collections?.rent_enabled) assert.deepEqual(d.collections.top_late.map((x) => x.number).filter((x) => x === 'L-902'), [], 'not the other manager\'s lease');
  if (d.leasing) assert.equal(n(d.leasing.active), 1);
  assert.deepEqual(d.options.buildings.map((b) => b.name_en), ['North Court']);
});

await check('D07 the building and owner filters narrow every section; owner filtering needs pm.parties.view', async () => {
  const d = await call(U.boss, 'app_pm_dashboard', 12, S.b2, null);
  assert.equal(n(d.portfolio.units), 1);
  assert.equal(n(d.leasing.active), 1);
  assert.equal(n(d.maintenance.open), 1);
  assert.deepEqual(d.collections.top_late.map((x) => x.number), ['L-902']);
  assert.equal(d.filters.building, S.b2);
  // Owner money is kept per owner: under a building filter it is those owners' whole totals, and says so.
  assert.equal(d.owner_money.scope, 'owners');
  assert.equal(n(d.owner_money.owners), 1);
  const o = await call(U.boss, 'app_pm_dashboard', 12, null, S.owner);
  assert.equal(n(o.portfolio.units), 2);
  assert.equal(n(o.agreements.active), 1);
  const nobody = await call(U.boss, 'app_pm_dashboard', 12, null, S.t1);
  assert.equal(n(nobody.portfolio.units), 0, 'a tenant owns nothing');
  for (const who of Object.keys(roleOf)) {
    if (!userHolds(who, 'pm.dashboard.view') || userHolds(who, 'pm.parties.view')) continue;
    assert.equal(await refusal(U[who], 'app_pm_dashboard', 12, null, S.owner), 'permission_required', who);
    assert.equal((await call(U[who], 'app_pm_dashboard', 12, null, null)).options.owners, null, who);
  }
});

await check('D09 ending leases: a lease past its end date shows, a renewed one does not', async () => {
  await db.query('update app_pm_leases set ends_on = $1 where id = $2', [day(-5), S.l1]);
  let d = await call(U.boss, 'app_pm_dashboard', 12, null, null);
  assert.equal(n(d.leasing.expiring.past), 1, 'held over past its end');
  assert.equal(n(d.leasing.expiring.d30), 0);
  await db.query('update app_pm_leases set ends_on = $1 where id = $2', [day(20), S.l1]);
  d = await call(U.boss, 'app_pm_dashboard', 12, null, null);
  assert.equal(n(d.leasing.expiring.past), 0);
  assert.equal(n(d.leasing.expiring.d30), 1);
  const next = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u1, party_id: S.t1, number: 'L-903', starts_on: day(21),
    ends_on: day(385), annual_rent: '126000', payment_cycle: 'monthly' })).id;
  await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: next });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: next });
  d = await call(U.boss, 'app_pm_dashboard', 12, null, null);
  assert.equal(n(d.leasing.expiring.d30), 0, 'the renewal is approved, so L-901 is no longer ending work');
  assert.equal(n(d.agreements.expiring.past), 0);
});

await check('D08 an unknown period falls back to twelve months; the read writes nothing', async () => {
  const before = await scalar('select count(*) from app_pm_log');
  const d = await call(U.boss, 'app_pm_dashboard', 7, null, null);
  assert.equal(d.months, 12);
  assert.equal(await scalar('select count(*) from app_pm_log'), before);
  assert.equal(await scalar(`select provolatile from pg_proc where proname = 'app_pm_dashboard'`), 's', 'STABLE');
  // Every function in its call tree is STABLE or IMMUTABLE too, so nothing it calls can write (READ_ONLY_RPCS).
  const called = ['pm_agreement_visible', 'pm_dashboard_building', 'pm_dashboard_units', 'pm_holds', 'pm_lease_visible', 'pm_owner_position', 'pm_party_name',
    'pm_rent_late_since', 'pm_rent_visible', 'pm_request_visible', 'pm_require', 'pm_sees', 'pm_settings', 'pm_tenant_of', 'pm_today', 'pm_unit_facts', 'pm_ws'];
  const rows = (await db.query(`select p.proname, p.provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app_private' and p.proname = any($1)`, [called])).rows;
  for (const name of called) assert.ok(rows.some((row) => row.proname === name), `${name} exists`);
  const volatile = rows.filter((row) => row.provolatile === 'v').map((row) => row.proname);
  assert.deepEqual(volatile, [], `volatile functions in the call tree: ${volatile.join(', ')}`);
});

console.log(`${passed} pm dashboard checks passed`);
if (process.exitCode) process.exit(process.exitCode);
