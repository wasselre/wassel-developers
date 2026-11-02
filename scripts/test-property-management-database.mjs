// Local PGlite checks for property management (migrations 20261103100000-100500): the
// workspace and its permissions, people, buildings, managed units and their four rental
// states, ownership, agreements, imports, leasing, rent and owner money, repairs,
// inspections, the Ejar ledger and the portals. The scenario ids (PM01-PM22) are the
// acceptance scenarios of the build plan (docs/specs/property-management-build-plan.md).
// Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-property-management-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};

await load('_workspace_kinds.sql');
for (const suffix of ['_property_management_foundations.sql', '_property_management_portfolio.sql']) await load(suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
};

// ---------------------------------------------------------------- people in their roles
const U = {
  boss: uuid(201), mgr1: uuid(202), mgr2: uuid(203), leasing: uuid(204), maint: uuid(205), acct: uuid(206), outsider: uuid(207),
  ownerA: uuid(211), ownerB: uuid(212), tenantT: uuid(213), contractorC: uuid(214), buyer: uuid(215),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const PM = await scalar(`select id from app_workspaces where kind = 'property'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, key]);
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
/** Calls public.<fn>(...args) as a person; returns its value or throws the database's refusal. */
const call = async (user, fn, ...args) => {
  await as(user);
  try {
    const marks = args.map((_, i) => `$${i + 1}`).join(',');
    const res = await db.query(`select public.${fn}(${marks}) as v`, args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a)));
    return res.rows[0]?.v;
  } finally { await reset(); }
};
/** The refusal code a call ends with (the text before the colon), or null when it succeeds. */
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; }
};
await as(PEOPLE.owner);
for (const [user, key] of [[U.boss, 'manager'], [U.mgr1, 'property_manager'], [U.mgr2, 'property_manager'], [U.leasing, 'leasing_agent'],
  [U.maint, 'maintenance_coordinator'], [U.acct, 'accountant']]) {
  await db.query('select public.app_access_save($1,$2,$3)', [PM, 'member_save', JSON.stringify({ user_id: user, role_ids: [await role(key)] })]);
}
await reset();
const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);

// The developer's inventory: one project, a sold unit and an available one.
const PROJECT = uuid(900), SOLD = uuid(901), FREE = uuid(902), CLIENT = uuid(950);
await db.exec(`SET session_replication_role = replica`);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'all_projects'`, [PROJECT, JSON.stringify({ project_name: 'Narjis Towers' })]);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'units'`,
  [SOLD, JSON.stringify({ project_id: PROJECT, unit_code: 'NT-101', unit_number: '101', unit_status: 'sold', unit_area: 120, bedrooms: 3, building_number: 'B1' })]);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'units'`,
  [FREE, JSON.stringify({ project_id: PROJECT, unit_code: 'NT-102', unit_number: '102', unit_status: 'available', unit_area: 95, bedrooms: 2 })]);
await db.query(`INSERT INTO records(id, model_id, data, created_by_user_id) SELECT $1, id, $2, $3 FROM models WHERE name = 'clients'`,
  [CLIENT, JSON.stringify({ client_name: 'Buyer Person', phone_number: '0551112233', client_owner: U.mgr1 }), U.mgr1]);
await db.exec(`SET session_replication_role = origin`);

await check('the workspace exists with its roles', async () => {
  const ws = await scalar(`select id from app_workspaces where kind = 'property'`);
  assert.ok(ws);
  const roles = (await q(`select key from app_workspace_roles where workspace_id = $1 order by sort`, [ws])).map((r) => r.key);
  assert.deepEqual(roles, ['manager', 'property_manager', 'leasing_agent', 'maintenance_coordinator', 'accountant', 'owner_portal', 'tenant_portal', 'contractor_portal', 'member']);
  const member = await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id where r.workspace_id = $1 and r.key = 'member'`, [ws]);
  assert.equal(member, 0, 'the default role holds nothing');
  const managerPortal = await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id = $1 and r.key = 'manager' and rp.permission_key like 'pm.portal.%'`, [ws]);
  assert.equal(managerPortal, 0, 'staff roles hold no portal key');
});

// ---------------------------------------------------------------- stage 1: the portfolio
const S = {};
await check('someone outside the workspace is refused', async () => {
  assert.equal(await refusal(U.outsider, 'app_pm_portfolio', {}, 200, 0), 'permission_required');
  assert.equal(await refusal(U.outsider, 'app_pm_property_action', 'building_save', { name_en: 'X' }), 'permission_required');
});

await check('a building and units: one standalone, one a developer\'s sold unit, one for another manager', async () => {
  S.b1 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_ar: 'برج النرجس', name_en: 'Narjis Tower', project_id: PROJECT,
    building_number: 'B1', city: 'Riyadh', manager_user_id: U.mgr1, common_areas: [{ key: 'lobby', label_ar: 'الردهة', label_en: 'Lobby' }] })).id;
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Twin', project_id: PROJECT, building_number: 'b1' }), 'building_duplicate');
  S.u1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Apartment 12', building_id: S.b1, floor: '3', area: '110', bedrooms: '2' })).id;
  S.u2 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { inventory_unit_id: SOLD, building_id: S.b1 })).id;
  S.u3 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Villa 7', manager_user_id: U.mgr2 })).id;
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { inventory_unit_id: SOLD }), 'unit_duplicate');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', {}), 'unit_identity');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Bad', area: '-3' }), 'unit_facts');
  const u2 = await call(U.boss, 'app_pm_unit', S.u2);
  assert.equal(u2.label, 'NT-101');
  assert.equal(u2.inventory.sales_status, 'sold', 'the sales status is read from the developer\'s unit');
  assert.equal(u2.project.name, 'Narjis Towers');
  assert.equal(u2.area, 120);
  assert.deepEqual([u2.occupancy, u2.lease_state, u2.readiness, u2.marketing], ['unknown', 'none', 'inspection_required', 'not_authorised']);
});

await check('scope: a property manager sees only the units they run', async () => {
  const mine = await call(U.mgr1, 'app_pm_portfolio', {}, 200, 0);
  assert.deepEqual(mine.units.map((u) => u.id).sort(), [S.u1, S.u2].sort(), 'the building\'s manager runs its units');
  const theirs = await call(U.mgr2, 'app_pm_portfolio', {}, 200, 0);
  assert.deepEqual(theirs.units.map((u) => u.id), [S.u3]);
  assert.equal(await refusal(U.mgr2, 'app_pm_unit', S.u1), 'unit_not_found');
  assert.equal(await refusal(U.mgr2, 'app_pm_property_action', 'state_set', { pm_unit_id: S.u1, field: 'occupancy', value: 'vacant', reason: 'Checked' }), 'unit_not_found');
  const all = await call(U.leasing, 'app_pm_portfolio', {}, 200, 0);
  assert.equal(all.total, 3, 'the leasing agent holds the portfolio with scope all');
  const filtered = await call(U.boss, 'app_pm_portfolio', { q: 'villa' }, 200, 0);
  assert.deepEqual(filtered.units.map((u) => u.id), [S.u3]);
});

await check('people: one record, phone and identity kept unique, identity hidden without its permission', async () => {
  S.pA = (await call(U.mgr1, 'app_pm_party_action', 'save', { name_ar: 'مالك أ', name_en: 'Owner A', phone: '0501234567', id_type: 'national_id', id_number: '1012345678' })).id;
  S.pB = (await call(U.mgr1, 'app_pm_party_action', 'save', { name_en: 'Owner B', phone: '+966 50 765 4321' })).id;
  S.pC = (await call(U.mgr1, 'app_pm_party_action', 'save', { name_en: 'Owner C', phone: '0509990000' })).id;
  assert.equal(await refusal(U.mgr1, 'app_pm_party_action', 'save', { name_en: 'Copy', phone: '966501234567' }), 'party_duplicate');
  assert.equal(await refusal(U.mgr1, 'app_pm_party_action', 'save', { name_en: 'Copy', id_type: 'national_id', id_number: '1012345678' }), 'party_duplicate');
  assert.equal(await refusal(U.mgr1, 'app_pm_party_action', 'save', { phone: '0500000000' }), 'party_name');
  const seenByManager = await call(U.mgr1, 'app_pm_party', S.pA);
  assert.equal(seenByManager.id_number, '••••78', 'a property manager sees that a number is on file, not the number');
  const seenByAccountant = await call(U.acct, 'app_pm_party', S.pA);
  assert.equal(seenByAccountant.id_number, '1012345678');
  // An edit by someone who cannot see the number keeps it.
  await call(U.mgr1, 'app_pm_party_action', 'save', { id: S.pA, name_ar: 'مالك أ', name_en: 'Owner A', phone: '0501234567' });
  assert.equal(await scalar('select id_number from app_pm_parties where id = $1', [S.pA]), '1012345678');
  assert.equal(await refusal(U.mgr1, 'app_pm_party_action', 'save', { id: S.pA, name_en: 'Owner A', expected_version: 1 }), 'stale');
});

await check('a person links to a Sales client only when the caller sees that client', async () => {
  S.pBuyer = (await call(U.mgr1, 'app_pm_party_action', 'save', { name_en: 'Buyer Person', phone: '0551112233' })).id;
  assert.equal(await refusal(U.mgr2, 'app_pm_party_action', 'link_client', { id: S.pBuyer, client_id: CLIENT }), 'party_not_found');
  // mgr1 is not in Sales, so cannot see the client there.
  assert.equal(await refusal(U.mgr1, 'app_pm_party_action', 'link_client', { id: S.pBuyer, client_id: CLIENT }), 'client_out_of_scope');
  await call(PEOPLE.owner, 'app_pm_party_action', 'link_client', { id: S.pBuyer, client_id: CLIENT });
  const p = await call(U.boss, 'app_pm_party', S.pBuyer);
  assert.ok(p.roles.includes('buyer'), 'the linked person counts as a buyer');
});

await check('ownership: shares on any one day stay at or under 100 percent', async () => {
  await call(U.mgr1, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u1, party_id: S.pA, share: '60', effective_from: '2026-01-01' });
  await call(U.mgr1, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u1, party_id: S.pB, share: '40', effective_from: '2026-01-01' });
  assert.equal(await refusal(U.mgr1, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u1, party_id: S.pC, share: '1', effective_from: '2026-06-01' }), 'ownership_over');
  // Two halves of a year and one owner across it: never more than 100 on a day.
  await call(U.mgr1, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u2, party_id: S.pA, share: '50', effective_from: '2026-01-01', effective_to: '2026-06-30' });
  await call(U.mgr1, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u2, party_id: S.pB, share: '50', effective_from: '2026-07-01' });
  await call(U.mgr1, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u2, party_id: S.pBuyer, share: '50', effective_from: '2026-01-01' });
  assert.equal(await refusal(U.mgr1, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u2, party_id: S.pC, share: '0.5', effective_from: '2026-03-01', effective_to: '2026-03-02' }), 'ownership_over');
  const u2 = await call(U.mgr1, 'app_pm_unit', S.u2);
  assert.equal(u2.owners.reduce((n, o) => n + Number(o.share), 0), 100);
  const owner = await call(U.mgr1, 'app_pm_party', S.pA);
  assert.ok(owner.roles.includes('owner'));
});

await check('a sold unit is managed for its buyer with no change to its sales status', async () => {
  await call(U.mgr1, 'app_pm_property_action', 'state_set', { pm_unit_id: S.u2, field: 'keys_with', value: 'owner', reason: 'Owner holds the keys' });
  assert.equal(await scalar(`select data->>'unit_status' from records where id = $1`, [SOLD]), 'sold');
  assert.equal(await scalar(`select version from records where id = $1`, [SOLD]), 1, 'the developer\'s record was not written');
});

await check('agreements: terms approved before activation, no overlap, effective-dated fee changes', async () => {
  S.a1 = (await call(U.mgr1, 'app_pm_agreement_action', 'save', { number: 'MA-001', owner_party_id: S.pA, starts_on: '2026-01-01', units: [S.u1, S.u2],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '7', can_market: true, can_collect_rent: true, repair_limit: '500' } })).id;
  assert.equal(await refusal(U.mgr1, 'app_pm_agreement_action', 'activate', { id: S.a1 }), 'permission_required', 'a property manager cannot approve');
  assert.equal(await refusal(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a1 }), 'agreement_no_terms');
  const draft = await call(U.boss, 'app_pm_agreement', S.a1);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a1, terms_id: draft.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a1 });
  S.a2 = (await call(U.mgr1, 'app_pm_agreement_action', 'save', { number: 'MA-002', owner_party_id: S.pB, starts_on: '2026-06-01', units: [S.u1],
    terms: { fee_basis: 'none' } })).id;
  const d2 = await call(U.boss, 'app_pm_agreement', S.a2);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a2, terms_id: d2.terms[0].id });
  assert.equal(await refusal(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a2 }), 'agreement_overlap');
  assert.equal(await refusal(U.mgr1, 'app_pm_agreement_action', 'save', { id: S.a1, number: 'MA-001', owner_party_id: S.pA, starts_on: '2026-01-01', units: [S.u1] }), 'agreement_state');
  // A fee change is new terms: never backdated on an active agreement.
  const back = (await call(U.mgr1, 'app_pm_agreement_action', 'terms_add', { id: S.a1, effective_from: '2026-02-01', fee_basis: 'percent_of_collected', fee_percent: '8' })).id;
  assert.equal(await refusal(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a1, terms_id: back }), 'terms_backdated');
  const ahead = (await call(U.mgr1, 'app_pm_agreement_action', 'terms_add', { id: S.a1, effective_from: day(10), fee_basis: 'percent_of_collected', fee_percent: '8', can_market: true })).id;
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a1, terms_id: ahead });
  assert.equal(Number((await call(U.mgr1, 'app_pm_unit', S.u1)).agreement.terms.fee_percent), 7, 'today the 7 percent terms are in force');
  assert.equal(Number(await scalar(`select app_private.pm_unit_agreement($1, $2::date)->'terms'->>'fee_percent'`, [S.u1, day(11)])), 8);
});

await check('marketing: approved under the agreement\'s authority, published only when vacant and ready', async () => {
  assert.equal(await refusal(U.mgr1, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'approved' }), 'permission_required');
  await call(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'approved' });
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u3, value: 'approved' }), 'state_blocked');
  const blocked = await refusal(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'published' });
  assert.equal(blocked, 'state_blocked');
  const why = (await call(U.boss, 'app_pm_unit', S.u1)).blockers.publish;
  assert.deepEqual(why.sort(), ['not_ready', 'not_vacant']);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'state_set', { pm_unit_id: S.u1, field: 'readiness', value: 'ready', reason: 'Cleaned' }), 'state_blocked');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'state_set', { pm_unit_id: S.u1, field: 'occupancy', value: 'vacant' }), 'reason_required');
  await call(U.boss, 'app_pm_property_action', 'state_set', { pm_unit_id: S.u1, field: 'occupancy', value: 'vacant', reason: 'Checked on site' });
  await call(U.boss, 'app_pm_property_action', 'state_set', { pm_unit_id: S.u1, field: 'keys_with', value: 'office', reason: 'Keys in the office safe' });
  await call(U.boss, 'app_pm_property_action', 'state_set', { pm_unit_id: S.u1, field: 'readiness', value: 'ready', reason: 'Cleaned and checked' });
  await call(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'published' });
  const u1 = await call(U.boss, 'app_pm_unit', S.u1);
  assert.deepEqual([u1.occupancy, u1.readiness, u1.marketing, u1.keys_with], ['vacant', 'ready', 'published', 'office']);
  const history = await call(U.boss, 'app_pm_history', 'unit', S.u1, 100);
  assert.ok(history.some((h) => h.action === 'occupancy_changed' && h.reason === 'Checked on site'), 'every change is in the history with its reason');
  assert.equal(await refusal(U.leasing, 'app_pm_history', 'unit', S.u1, 100), 'permission_required');
});

await check('settings: rent stays off until the accountant\'s rules are written down', async () => {
  assert.equal((await call(U.boss, 'app_pm_settings')).rent_enabled, false);
  assert.equal(await refusal(U.boss, 'app_pm_settings_save', { rent_enabled: true }), 'rent_rules_required');
  assert.equal(await refusal(U.mgr1, 'app_pm_settings_save', { lease_notice_days: 30 }), 'permission_required');
  assert.equal(await refusal(U.boss, 'app_pm_settings_save', { anything: 1 }), 'settings_key');
  const saved = await call(U.boss, 'app_pm_settings_save', { lease_notice_days: 45, portals: { owner: false, tenant: false, contractor: false } });
  assert.equal(saved.lease_notice_days, 45);
});

console.log(`\n${passed} checks passed`);
