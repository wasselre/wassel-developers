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

// ---------------------------------------------------------------- stage 2: leasing
await load('_property_management_leasing.sql');
let fileNo = 3000;
const file = async () => { const id = uuid(fileNo++); await db.query(`insert into files(id, original_name, mime_type) values ($1, $2, 'image/jpeg')`, [id, `photo-${fileNo}.jpg`]); return id; };
/** Fills a whole inspection: every item good, every reading, every required photo. */
const passInspection = async (user, inspectionId) => {
  const i = await call(user, 'app_pm_inspection', inspectionId);
  const results = Object.fromEntries(i.items.map((it) => [it.key, { condition: 'good', reading: it.reading ? '12345' : '' }]));
  await call(user, 'app_pm_inspection_action', 'save', { id: inspectionId, results, keys_count: 3 });
  for (const it of i.items.filter((x) => x.photo_required)) await call(user, 'app_pm_inspection_action', 'photo_link', { id: inspectionId, item_key: it.key, file_id: await file() });
};

await check('templates: every company starts with move-in, move-out and routine checklists', async () => {
  const t = await call(U.boss, 'app_pm_inspection_templates');
  assert.deepEqual(t.map((x) => x.kind).sort(), ['move_in', 'move_out', 'routine']);
});

await check('from enquiry to an approved lease without typing the unit or the person twice', async () => {
  S.e1 = (await call(U.leasing, 'app_pm_leasing_action', 'enquiry_save', { name: 'Tenant T', phone: '0561112222', source: 'website', pm_unit_id: S.u1 })).id;
  S.v1 = (await call(U.leasing, 'app_pm_leasing_action', 'viewing_book', { enquiry_id: S.e1, at: new Date(Date.now() + 86400000).toISOString() })).id;
  await call(U.leasing, 'app_pm_leasing_action', 'viewing_result', { id: S.v1, status: 'done', outcome: 'Liked it' });
  assert.equal(await refusal(U.leasing, 'app_pm_leasing_action', 'viewing_result', { id: S.v1, status: 'done' }), 'viewing_state');
  const app = await call(U.leasing, 'app_pm_leasing_action', 'application_save', { enquiry_id: S.e1, pm_unit_id: S.u1, annual_rent: '60000', payment_cycle: 'quarterly', starts_on: today, months: '12' });
  S.app1 = app.id; S.pT = app.party_id;
  assert.ok(S.pT, 'the enquirer became one person record');
  assert.equal(await scalar('select name_ar from app_pm_parties where id = $1', [S.pT]), 'Tenant T');
  assert.equal(await refusal(U.leasing, 'app_pm_leasing_action', 'application_decide', { id: S.app1, decision: 'approved' }), 'permission_required');
  await call(U.boss, 'app_pm_leasing_action', 'application_decide', { id: S.app1, decision: 'approved' });
  S.l1 = (await call(U.leasing, 'app_pm_leasing_action', 'lease_draft', { application_id: S.app1, number: 'L-001', deposit: '5000' })).id;
  assert.equal(await refusal(U.leasing, 'app_pm_leasing_action', 'lease_draft', { application_id: S.app1, number: 'L-009' }), 'application_used');
  const draft = await call(U.leasing, 'app_pm_lease', S.l1);
  assert.equal(draft.current.annual_rent, 60000, 'the rent came from the application');
  assert.equal(draft.tenants[0].id, S.pT, 'the tenant came from the application');
  assert.equal(draft.unit, 'Apartment 12');
  assert.equal((await call(U.boss, 'app_pm_unit', S.u1)).lease_state, 'draft');
  await call(U.leasing, 'app_pm_leasing_action', 'version_submit', { lease_id: S.l1 });
  // The agreement lets the office market, not sign: approval waits for that authority.
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: S.l1 }), 'no_lease_authority');
  const terms = (await call(U.mgr1, 'app_pm_agreement_action', 'terms_add', { id: S.a1, effective_from: today, fee_basis: 'percent_of_collected', fee_percent: '7',
    can_market: true, can_sign_leases: true, can_collect_rent: true, repair_limit: '500' })).id;
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a1, terms_id: terms });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: S.l1 });
  const approved = await call(U.boss, 'app_pm_lease', S.l1);
  assert.equal(approved.status, 'approved');
  assert.equal((await call(U.boss, 'app_pm_unit', S.u1)).lease_state, 'pending');
  const enquiry = (await call(U.boss, 'app_pm_leasing', { closed: 'true' })).enquiries.find((e) => e.id === S.e1);
  assert.equal(enquiry.status, 'won');
});

await check('two leases never hold one unit on the same day', async () => {
  const other = (await call(U.leasing, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u1, party_id: S.pC, number: 'L-002',
    starts_on: day(100), ends_on: day(400), annual_rent: '50000', payment_cycle: 'annual' })).id;
  await call(U.leasing, 'app_pm_leasing_action', 'version_submit', { lease_id: other });
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: other }), 'lease_overlap');
  await call(U.boss, 'app_pm_leasing_action', 'cancel', { lease_id: other, reason: 'Overlaps L-001' });
  assert.equal(await refusal(U.leasing, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u1, party_id: S.pC, number: 'l-001',
    starts_on: day(500), ends_on: day(800), annual_rent: '1', payment_cycle: 'annual' }), 'lease_duplicate');
});

await check('the Ejar number is typed by a named person and the lease starts; the unit leaves the market', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.l1 }), 'ejar_number_required');
  assert.equal(await refusal(U.leasing, 'app_pm_leasing_action', 'ejar_record', { lease_id: S.l1, ejar_number: '20261103001' }), 'permission_required');
  assert.equal(await refusal(U.mgr1, 'app_pm_leasing_action', 'ejar_record', { lease_id: S.l1, ejar_number: 'x' }), 'ejar_number');
  await call(U.mgr1, 'app_pm_leasing_action', 'ejar_record', { lease_id: S.l1, ejar_number: '20261103001' });
  const l = await call(U.boss, 'app_pm_lease', S.l1);
  assert.equal(l.ejar.source, 'typed', 'the number is labelled as typed, not confirmed');
  assert.equal(l.ejar.entered_by.id, U.mgr1);
  await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.l1 });
  const u1 = await call(U.boss, 'app_pm_unit', S.u1);
  assert.equal(u1.lease_state, 'active');
  assert.equal(u1.marketing, 'withdrawn', 'a let unit is withdrawn from the market');
});

await check('PM10: move-in needs its inspection, and an inspection needs every required photo', async () => {
  assert.equal(await refusal(U.leasing, 'app_pm_leasing_action', 'move_in', { lease_id: S.l1 }), 'move_in_inspection_required');
  S.i1 = (await call(U.leasing, 'app_pm_inspection_action', 'start', { pm_unit_id: S.u1, lease_id: S.l1, kind: 'move_in' })).id;
  assert.equal(await refusal(U.leasing, 'app_pm_inspection_action', 'start', { pm_unit_id: S.u1, lease_id: S.l1, kind: 'move_in' }), 'inspection_exists');
  assert.equal(await refusal(U.leasing, 'app_pm_inspection_action', 'complete', { id: S.i1 }), 'inspection_incomplete');
  const i = await call(U.leasing, 'app_pm_inspection', S.i1);
  const results = Object.fromEntries(i.items.map((it) => [it.key, { condition: 'good', reading: it.reading ? '4512' : '' }]));
  await call(U.leasing, 'app_pm_inspection_action', 'save', { id: S.i1, results });
  let left = await call(U.leasing, 'app_pm_inspection', S.i1);
  assert.ok(left.missing.every((m) => m.startsWith('photo:')), 'only the photos are missing now');
  assert.equal(left.missing.length, 7);
  // The same refusal names the missing photo whatever the path (PM10).
  const msg = await (async () => { try { await call(U.leasing, 'app_pm_inspection_action', 'complete', { id: S.i1 }); return ''; } catch (e) { return e.message; } })();
  assert.match(msg, /photo:kitchen/);
  await passInspection(U.leasing, S.i1);
  await call(U.leasing, 'app_pm_inspection_action', 'complete', { id: S.i1 });
  assert.equal(await refusal(U.leasing, 'app_pm_inspection_action', 'save', { id: S.i1, results: {} }), 'inspection_state');
  await call(U.leasing, 'app_pm_leasing_action', 'move_in', { lease_id: S.l1 });
  const u1 = await call(U.boss, 'app_pm_unit', S.u1);
  assert.deepEqual([u1.occupancy, u1.keys_with, u1.readiness], ['occupied', 'tenant', 'inspection_required']);
});

await check('PM15: a tenant\'s WhatsApp never starts the buyer assistant; others are unaffected', async () => {
  await db.exec(`UPDATE app_wa_agent_policy SET runtime_enabled = true, config = config || '{"mode":"on"}'::jsonb`);
  await db.query(`INSERT INTO app_wa_agent_conversations(session, chat_wid, client_id, last_inbound, status) VALUES ('app_sales', '966561112222@c.us', $1, now(), 'active'),
    ('app_sales', '966500000001@c.us', $1, now(), 'active')`, [CLIENT]);
  assert.equal(await scalar(`select app_private.wa_agent_block('app_sales', '966561112222@c.us')`), 'property_contact');
  // The buyer chat is linked to a client who is no tenant, owner or applicant: any other reason, never this one.
  await db.query(`UPDATE app_pm_parties SET client_id = NULL WHERE id = $1`, [S.pBuyer]);
  const other = await scalar(`select app_private.wa_agent_block('app_sales', '966500000001@c.us')`);
  assert.notEqual(other, 'property_contact');
  // Linked again, as the same person who owns a share of a unit: theirs too.
  await db.query(`UPDATE app_pm_parties SET client_id = $2 WHERE id = $1`, [S.pBuyer, CLIENT]);
  assert.equal(await scalar(`select app_private.wa_agent_block('app_sales', '966500000001@c.us')`), 'property_contact');
  const body = await scalar(`select pg_get_functiondef('app_private.wa_agent_followup_tick(integer)'::regprocedure)`);
  assert.match(body, /'reply_cap','property_contact'/, 'their follow-ups end at once');
});

await check('PM22: an ended lease with keys and inspection outstanding never makes the unit vacant, ready or published', async () => {
  await call(U.boss, 'app_pm_leasing_action', 'end', { lease_id: S.l1, reason: 'Tenant gave notice' });
  let u1 = await call(U.boss, 'app_pm_unit', S.u1);
  assert.equal(u1.lease_state, 'ended');
  assert.deepEqual([u1.occupancy, u1.keys_with, u1.readiness], ['occupied', 'tenant', 'inspection_required'], 'ending the contract changed nothing else');
  assert.ok(u1.alerts.includes('move_out_open'));
  assert.deepEqual(u1.blockers.ready.sort(), ['keys_not_returned', 'move_out_inspection_missing', 'move_out_open', 'not_vacant']);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'state_set', { pm_unit_id: S.u1, field: 'readiness', value: 'ready', reason: 'Looks fine' }), 'state_blocked');
  await call(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'approved' });
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'published' }), 'state_blocked');
  assert.equal(await refusal(U.leasing, 'app_pm_leasing_action', 'move_out', { lease_id: S.l1 }), 'keys_required');
  await call(U.leasing, 'app_pm_leasing_action', 'move_out', { lease_id: S.l1, keys_returned: true });
  u1 = await call(U.boss, 'app_pm_unit', S.u1);
  assert.deepEqual([u1.occupancy, u1.keys_with, u1.readiness], ['vacant', 'office', 'inspection_required']);
  assert.deepEqual(u1.blockers.ready, ['move_out_inspection_missing'], 'still not ready without the move-out inspection');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'published' }), 'state_blocked');
  S.i2 = (await call(U.leasing, 'app_pm_inspection_action', 'start', { pm_unit_id: S.u1, lease_id: S.l1, kind: 'move_out' })).id;
  await passInspection(U.leasing, S.i2);
  assert.equal(await refusal(U.leasing, 'app_pm_inspection_action', 'complete', { id: S.i2 }), 'inspection_outcome');
  await call(U.leasing, 'app_pm_inspection_action', 'complete', { id: S.i2, outcome: 'ready' });
  u1 = await call(U.boss, 'app_pm_unit', S.u1);
  assert.equal(u1.readiness, 'ready');
  await call(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'published' });
  assert.equal((await call(U.boss, 'app_pm_unit', S.u1)).marketing, 'published');
});

await check('an amendment is a new version; the agreed one is kept and superseded', async () => {
  const l2 = (await call(U.leasing, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u2, party_id: S.pC, number: 'L-003',
    starts_on: today, ends_on: day(365), annual_rent: '80000', payment_cycle: 'monthly' })).id;
  await call(U.leasing, 'app_pm_leasing_action', 'version_submit', { lease_id: l2 });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: l2 });
  assert.equal(await refusal(U.leasing, 'app_pm_leasing_action', 'version_save', { lease_id: l2, starts_on: today, ends_on: day(365), annual_rent: '85000', payment_cycle: 'monthly' }), 'reason_required');
  await call(U.leasing, 'app_pm_leasing_action', 'version_save', { lease_id: l2, starts_on: today, ends_on: day(365), annual_rent: '85000', payment_cycle: 'monthly', reason: 'Parking added' });
  await call(U.leasing, 'app_pm_leasing_action', 'version_submit', { lease_id: l2 });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: l2 });
  const l = await call(U.boss, 'app_pm_lease', l2);
  assert.equal(l.current.annual_rent, 85000);
  assert.deepEqual(l.versions.map((v) => [v.version_no, v.status]), [[2, 'approved'], [1, 'superseded']]);
  S.l2 = l2;
});

await check('a checklist change is a new version; a running inspection keeps the one it started with', async () => {
  const running = (await call(U.leasing, 'app_pm_inspection_action', 'start', { pm_unit_id: S.u3, kind: 'routine' })).id;
  assert.equal(await refusal(U.leasing, 'app_pm_inspection_action', 'template_save', { kind: 'routine', items: [] }), 'permission_required');
  const saved = await call(U.boss, 'app_pm_inspection_action', 'template_save', { kind: 'routine', name_ar: 'فحص دوري', name_en: 'Routine',
    items: [{ key: 'roof', label_ar: 'السطح', label_en: 'Roof', photo_required: true }] });
  assert.equal(saved.version_no, 2);
  const i = await call(U.boss, 'app_pm_inspection', running);
  assert.deepEqual(i.items.map((x) => x.key), ['general', 'safety'], 'the running inspection kept version 1');
  assert.equal(i.template_version, 1);
});

await check('the import: preview first, refused with errors, repeated without duplicates, undone only if untouched (PM18, I04)', async () => {
  const rows = [
    { key: 'r1', building: 'Olaya House', unit_label: 'Olaya 1', owner_name: 'Imported Owner', owner_phone: '0533000001', owner_since: '2025-01-01',
      tenant_name: 'Imported Tenant', tenant_phone: '0533000002', lease_start: day(-100), lease_end: day(265), annual_rent: '40000', payment_cycle: 'semiannual',
      deposit: '2000', ejar_number: '1122334455' },
    { key: 'r2', unit_ref: 'NT-102', owner_name: 'Imported Owner', owner_phone: '0533000001', owner_since: '2025-01-01' },
    { key: 'r2', unit_label: 'Copy' },
    { key: 'r4', unit_label: 'Bad dates', tenant_name: 'X', lease_start: '2026-05-01', lease_end: '2026-01-01', annual_rent: '100' },
  ];
  assert.equal(await refusal(U.mgr1, 'app_pm_import_preview', 'portfolio.csv', rows), 'permission_required');
  const bad = await call(U.boss, 'app_pm_import_preview', 'portfolio.csv', rows);
  assert.equal(bad.errors, 2);
  assert.deepEqual(bad.rows[2].errors, ['duplicate_row']);
  assert.ok(bad.rows[3].errors.includes('lease_dates_invalid'));
  assert.equal(await scalar(`select count(*)::int from app_pm_units where label = 'Olaya 1'`), 0, 'the preview wrote nothing');
  assert.equal(await refusal(U.boss, 'app_pm_import_apply', bad.id), 'import_errors');
  const good = await call(U.boss, 'app_pm_import_preview', 'portfolio.csv', rows.slice(0, 2));
  assert.equal(good.errors, 0);
  const made = await call(U.boss, 'app_pm_import_apply', good.id);
  assert.deepEqual(made, { units: 2, parties: 2, ownership: 2, leases: 1, skipped: 0 });
  const olaya = await scalar(`select id from app_pm_units where label = 'Olaya 1'`);
  const unit = await call(U.boss, 'app_pm_unit', olaya);
  assert.deepEqual([unit.occupancy, unit.lease_state], ['occupied', 'active']);
  const lease = (await call(U.boss, 'app_pm_leasing', { unit: olaya })).leases[0];
  assert.equal(lease.ejar.source, 'imported', 'an imported Ejar number says so');
  // The same file again: nothing twice.
  const again = await call(U.boss, 'app_pm_import_preview', 'portfolio.csv', rows.slice(0, 2));
  assert.deepEqual(again.rows.map((r) => r.unit.action), ['existing', 'existing']);
  const second = await call(U.boss, 'app_pm_import_apply', again.id);
  assert.deepEqual(second, { units: 0, parties: 0, ownership: 0, leases: 0, skipped: 2 });
  assert.equal(await scalar(`select count(*)::int from app_pm_leases where pm_unit_id = $1`, [olaya]), 1);
  // A later edit stops the undo; it never erases a person's change.
  await call(U.boss, 'app_pm_property_action', 'state_set', { pm_unit_id: olaya, field: 'keys_with', value: 'office', reason: 'Spare set in the office' });
  assert.equal(await refusal(U.boss, 'app_pm_import_revert', good.id), 'import_touched');
  assert.equal(await scalar(`select count(*)::int from app_pm_units where label = 'Olaya 1'`), 1);
  const list = await call(U.boss, 'app_pm_imports');
  assert.equal(list.length, 3);
  S.olaya = olaya;
});

console.log(`\n${passed} checks passed`);
