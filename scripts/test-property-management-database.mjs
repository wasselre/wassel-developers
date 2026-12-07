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
    // A list of words is a Postgres text[]; any other object or list is jsonb.
    const value = (a) => (Array.isArray(a) && a.length && a.every((x) => typeof x === 'string') ? `{${a.join(',')}}`
      : a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
    const res = await db.query(`select public.${fn}(${marks}) as v`, args.map(value));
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

// ---------------------------------------------------------------- stage 3: rent and owner money
await load('_property_management_money.sql');
const money = (v) => Number(v);
const ownerPayable = async (party) => money(await scalar(`select coalesce(sum(credit - debit), 0) from app_pm_journal_lines where account = 'owner_payable' and party_id = $1`, [party]));

await check('rent and owner money stay off until the accountant\'s rules are written down', async () => {
  assert.equal(await refusal(U.acct, 'app_pm_rent', {}), 'rent_off');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_save', {}), 'rent_off');
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved by the accountant on 2026-11-02 (fixture)' });
  assert.equal((await call(U.acct, 'app_pm_rent', {})).can.verify, true);
});

// A unit with one owner, an agreement at 7 percent (VAT on the fee 0 in this fixture) and a monthly lease.
await check('money fixture: units, owners, an agreement and a monthly lease', async () => {
  S.m1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Money Owner One', phone: '0544000001' })).id;
  S.m2 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Money Owner Two', phone: '0544000002' })).id;
  S.r1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Rent Tenant', phone: '0544000003' })).id;
  S.sup = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Cool Air Co', phone: '0544000004', is_contractor: true, trade: 'AC' })).id;
  S.b2 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Shared Court', manager_user_id: U.mgr1 })).id;
  S.u4 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Money 4', manager_user_id: U.mgr1 })).id;
  S.u5 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Court 5', building_id: S.b2, area: '100' })).id;
  S.u6 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Court 6', building_id: S.b2, area: '100' })).id;
  S.u7 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Court 7', building_id: S.b2, area: '50' })).id;
  for (const [unit, party, share] of [[S.u4, S.m1, '100'], [S.u5, S.m1, '100'], [S.u6, S.m2, '100'], [S.u7, S.m1, '50'], [S.u7, S.m2, '50']]) {
    await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: party, share, effective_from: '2026-01-01' });
  }
  S.a10 = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-010', owner_party_id: S.m1, starts_on: '2026-01-01', units: [S.u4, S.u5, S.u6, S.u7],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '7', vat_percent: '0', can_collect_rent: true, can_sign_leases: true, repair_limit: '1000' } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a10);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a10, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a10 });
  S.l10 = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u4, party_id: S.r1, number: 'L-010', starts_on: day(-70),
    ends_on: day(294), annual_rent: '120000', payment_cycle: 'monthly' })).id;
  await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: S.l10 });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: S.l10 });
  await call(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: S.l10, ejar_number: 'EJ-55501' });
  await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.l10 });
  const made = await call(U.acct, 'app_pm_rent_action', 'schedule', { lease_id: S.l10 });
  assert.equal(made.made, 12);
  const dues = (await call(U.acct, 'app_pm_rent', { lease: S.l10 })).dues;
  assert.equal(dues.reduce((n, d) => n + money(d.amount), 0), 120000);
  S.dues10 = dues;
});

await check('PM01: SAR 10,000 received at 7 percent and a SAR 300 expense leave SAR 700 fee and SAR 9,000 owed to the owner', async () => {
  const rec = await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l10, amount: '10000', received_on: day(-1), method: 'bank_transfer', reference: 'TRX-1' });
  assert.equal(await ownerPayable(S.m1), 0, 'a receipt is evidence until verified');
  const v = await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: rec.id });
  assert.equal(money(v.fee), 700);
  S.rec1 = rec.id;
  const bill = await call(U.acct, 'app_pm_finance_action', 'bill_save', { supplier_party_id: S.sup, amount: '300', bill_date: today, basis: 'unit', units: [S.u4], description: 'AC filter' });
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: bill.id });
  S.bill300 = bill.id;
  assert.equal(await ownerPayable(S.m1), 9000);
  assert.equal(money(await scalar(`select coalesce(sum(credit - debit), 0) from app_pm_journal_lines where account = 'fee_income'`)), 700);
  const fee = (await q(`select percent, base, fee from app_pm_fees where receipt_id = $1`, [rec.id]))[0];
  assert.deepEqual([money(fee.percent), money(fee.base), money(fee.fee)], [7, 10000, 700], 'the fee links to its receipt and terms');
});

await check('PM19 and PM03: a retried request and the same bank payment twice make one receipt', async () => {
  const first = await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l10, amount: '2000', received_on: today, method: 'bank_transfer', request_id: 'device-req-0001', external_key: 'BANK-777' });
  const retry = await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l10, amount: '2000', received_on: today, method: 'bank_transfer', request_id: 'device-req-0001' });
  const bank = await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l10, amount: '2000', received_on: today, method: 'bank_transfer', external_key: 'BANK-777' });
  assert.equal(retry.id, first.id); assert.equal(retry.duplicate, true);
  assert.equal(bank.id, first.id); assert.equal(bank.duplicate, true);
  assert.equal(await scalar(`select count(*)::int from app_pm_receipts where external_key = 'BANK-777' or request_id = 'device-req-0001'`), 1);
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = 'receipt_duplicate_ignored'`, [first.id]), 2, 'each duplicate is recorded');
  S.rec2 = first.id;
});

await check('PM02: SAR 10,000 due and SAR 2,000 paid leaves SAR 8,000, and reminders use what is left', async () => {
  await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: S.rec2 });
  const dues = (await call(U.acct, 'app_pm_rent', { lease: S.l10 })).dues.filter((d) => !d.cancelled);
  assert.equal(money(dues[1].left), 8000);
  const rem = (await call(U.acct, 'app_pm_reminders')).reminders.find((r) => r.lease_id === S.l10);
  assert.equal(money(rem.balance.overdue), 8000 + 10000, 'the second due\'s rest and the third due');
});

await check('PM04: the tenant\'s credit is applied once; a second try finds nothing left', async () => {
  const third = S.dues10[2];
  const rec = await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l10, amount: '25000', received_on: today, method: 'cash' });
  await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: rec.id, allocations: [{ due_id: third.id, amount: '10000' }] });
  let bal = (await call(U.acct, 'app_pm_rent', { lease: S.l10 })).leases[0].balance;
  assert.equal(money(bal.credit), 15000);
  const applied = await call(U.acct, 'app_pm_rent_action', 'credit_apply', { lease_id: S.l10 });
  assert.equal(money(applied.applied), 15000);
  assert.equal(await refusal(U.acct, 'app_pm_rent_action', 'credit_apply', { lease_id: S.l10 }), 'credit_short');
  bal = (await call(U.acct, 'app_pm_rent', { lease: S.l10 })).leases[0].balance;
  assert.equal(money(bal.credit), 0);
  // The database's own ceiling: no allocation can push a receipt past its amount.
  const due = S.dues10[5];
  const err = await (async () => { try { await db.query(`insert into app_pm_allocations(receipt_id, due_id, amount) values ($1, $2, 99999)`, [rec.id, due.id]); return ''; } catch (e) { return e.message; } })();
  assert.match(err, /over_allocated/);
  S.rec3 = rec.id;
});

await check('PM05: a receipt keeps the 7 percent it was charged after the fee moves to 8 percent', async () => {
  const t = (await call(U.boss, 'app_pm_agreement_action', 'terms_add', { id: S.a10, effective_from: today, fee_basis: 'percent_of_collected', fee_percent: '8',
    vat_percent: '15', can_collect_rent: true, can_sign_leases: true, repair_limit: '1000' })).id;
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a10, terms_id: t });
  const rec = await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l10, amount: '5000', received_on: today, method: 'cash' });
  const v = await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: rec.id });
  assert.equal(money(v.fee), 400, '8 percent of 5,000');
  assert.equal(money(v.vat), 60, 'VAT at 15 percent on the fee');
  assert.equal(money(await scalar(`select percent from app_pm_fees where receipt_id = $1`, [S.rec1])), 7, 'the first receipt still shows 7 percent');
});

await check('PM21: rent the owner took in their own bank moves the balances with no cash at the office', async () => {
  const cashBefore = money(await scalar(`select coalesce(sum(debit - credit), 0) from app_pm_journal_lines where account = 'office_cash'`));
  const ownerBefore = await ownerPayable(S.m1);
  const rec = await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l10, amount: '1000', received_on: today, method: 'owner_direct', reference: 'Owner told us' });
  const v = await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: rec.id });
  assert.equal(money(await scalar(`select coalesce(sum(debit - credit), 0) from app_pm_journal_lines where account = 'office_cash'`)), cashBefore, 'no office cash was made up');
  assert.equal(await ownerPayable(S.m1), ownerBefore - 1000 - money(v.fee) - money(v.vat), 'the owner holds the 1,000 and owes the fee');
});

await check('PM06: a supplier bill is owed once and its payment settles it without counting the expense twice', async () => {
  const before = await ownerPayable(S.m1);
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_pay', { id: S.bill300, amount: '301' }), 'payment_over');
  await call(U.acct, 'app_pm_finance_action', 'bill_pay', { id: S.bill300, amount: '300', reference: 'TRF-9' });
  assert.equal(await ownerPayable(S.m1), before, 'paying the bill does not charge the owner again');
  assert.equal(money(await scalar(`select coalesce(sum(credit - debit), 0) from app_pm_journal_lines where account = 'supplier_payable' and party_id = $1`, [S.sup])), 0);
  assert.equal(await scalar(`select status from app_pm_bills where id = $1`, [S.bill300]), 'paid');
});

await check('PM07 and PM08: SAR 100 over three units adds up exactly, and the split keeps its shares after ownership changes', async () => {
  const b = await call(U.acct, 'app_pm_finance_action', 'bill_save', { supplier_party_id: S.sup, amount: '100', bill_date: today, basis: 'equal', units: [S.u5, S.u6, S.u7], description: 'Lobby cleaning' });
  const parts = b.parts.map((p) => money(p.amount));
  assert.equal(parts.reduce((n, x) => n + x, 0), 100);
  assert.deepEqual(parts.slice().sort(), [33.33, 33.33, 33.34]);
  assert.ok(b.parts.every((p) => money(p.denominator) === 3), 'the denominator is kept');
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: b.id });
  const lines = await q(`select party_id, debit, basis from app_pm_journal_lines l join app_pm_journals j on j.id = l.journal_id where j.source = 'bill' and j.source_id = $1 and l.account = 'owner_payable'`, [b.id]);
  assert.equal(lines.reduce((n, l) => n + money(l.debit), 0), 100);
  // A new owner for Court 5 later on: the posted split does not move.
  const before = JSON.stringify(lines);
  const own = (await call(U.boss, 'app_pm_unit', S.u5)).owners[0];
  await call(U.boss, 'app_pm_property_action', 'ownership_end', { pm_unit_id: S.u5, ownership_id: own.ownership_id, effective_to: today, reason: 'Sold to Owner Two' });
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u5, party_id: S.m2, share: '100', effective_from: day(1) });
  const after = await q(`select party_id, debit, basis from app_pm_journal_lines l join app_pm_journals j on j.id = l.journal_id where j.source = 'bill' and j.source_id = $1 and l.account = 'owner_payable'`, [b.id]);
  assert.equal(JSON.stringify(after), before);
  // By area: 100, 100 and 50 square metres.
  const byArea = await call(U.acct, 'app_pm_finance_action', 'bill_save', { supplier_party_id: S.sup, amount: '250', bill_date: today, basis: 'shares', units: [S.u5, S.u6, S.u7], description: 'Painting' });
  assert.deepEqual(byArea.parts.map((p) => money(p.amount)).sort((x, y) => x - y), [50, 100, 100]);
});

await check('PM20: a closed month refuses entries dated in it until reopened with a reason', async () => {
  await call(U.acct, 'app_pm_finance_action', 'accrue_dues', {});
  const lastMonth = new Date(Date.parse(today + 'T00:00:00Z')); lastMonth.setUTCDate(1); lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
  const per = lastMonth.toISOString().slice(0, 7);
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'period_close', { period: today.slice(0, 7) }), 'period_not_over');
  await call(U.acct, 'app_pm_finance_action', 'period_close', { period: per });
  const inClosed = `${per}-15`;
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'adjust', { reason: 'Late correction', posted_on: inClosed,
    lines: [{ account: 'office_cash', debit: '10' }, { account: 'owner_payable', party_id: S.m1, credit: '10' }] }), 'period_closed');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'period_reopen', { period: per }), 'reason_required');
  await call(U.acct, 'app_pm_finance_action', 'period_reopen', { period: per, reason: 'Bank statement arrived late' });
  await call(U.acct, 'app_pm_finance_action', 'adjust', { reason: 'Late correction', posted_on: inClosed,
    lines: [{ account: 'office_cash', debit: '10' }, { account: 'owner_payable', party_id: S.m1, credit: '10' }] });
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'adjust', { reason: 'Bad', lines: [{ account: 'office_cash', debit: '10' }, { account: 'owner_payable', party_id: S.m1, credit: '9' }] }), 'journal_unbalanced');
});

await check('PM18: a correction after posting is a reversing entry; nothing posted changes', async () => {
  const journal = await scalar(`select journal_id from app_pm_receipts where id = $1`, [S.rec2]);
  const err = await (async () => { try { await db.query(`update app_pm_journal_lines set debit = 1 where journal_id = $1`, [journal]); return ''; } catch (e) { return e.message; } })();
  assert.match(err, /journal_immutable/);
  await call(U.acct, 'app_pm_rent_action', 'receipt_reverse', { id: S.rec2, reason: 'Transfer returned by the bank' });
  assert.equal(await scalar(`select count(*)::int from app_pm_journals where reverses_id = $1`, [journal]), 1);
  assert.equal(await scalar(`select status from app_pm_receipts where id = $1`, [S.rec2]), 'reversed');
  assert.equal(await refusal(U.acct, 'app_pm_rent_action', 'receipt_reverse', { id: S.rec2, reason: 'Again' }), 'receipt_state');
});

await check('owner statement, settlement with four eyes, and opening balances signed off by someone else', async () => {
  const st = await call(U.acct, 'app_pm_owner_statement', S.m1, '2026-01-01', today);
  assert.equal(money(st.closing), await ownerPayable(S.m1), 'the statement and the books agree');
  assert.ok(st.lines.every((l) => l.journal_id && l.source), 'every line names its journal and source');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'settlement_propose', { owner_party_id: S.m1, amount: '99999999' }), 'settlement_over');
  const avail = money(st.position.available);
  assert.ok(avail > 0);
  const s = await call(U.acct, 'app_pm_finance_action', 'settlement_propose', { owner_party_id: S.m1, amount: String(Math.min(1000, avail)) });
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'settlement_approve', { id: s.id }), 'four_eyes');
  await call(U.boss, 'app_pm_finance_action', 'settlement_approve', { id: s.id });
  assert.equal(await refusal(U.boss, 'app_pm_finance_action', 'settlement_record', { id: s.id }), 'payment_reference');
  const beforeOwner = await ownerPayable(S.m1);
  await call(U.boss, 'app_pm_finance_action', 'settlement_record', { id: s.id, reference: 'IBAN-TRF-42' });
  assert.equal(await ownerPayable(S.m1), beforeOwner - Math.min(1000, avail));
  const issued = await call(U.acct, 'app_pm_finance_action', 'statement_issue', { owner_party_id: S.m1, from: '2026-01-01', to: today });
  const again = await call(U.acct, 'app_pm_finance_action', 'statement_issue', { owner_party_id: S.m1, from: '2026-01-01', to: today });
  assert.deepEqual((await q(`select version_no from app_pm_statements where owner_party_id = $1 order by version_no`, [S.m1])).map((r) => r.version_no), [1, 2], 'a reissue is a new version');
  assert.ok(issued.id && again.id);
  const op = await call(U.acct, 'app_pm_finance_action', 'opening_add', { kind: 'arrears', lease_id: S.l10, amount: '1500', as_of: day(-5), note: 'Owed before the system' });
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'opening_signoff', { id: op.id }), 'four_eyes');
  await call(U.boss, 'app_pm_finance_action', 'opening_signoff', { id: op.id });
  assert.equal(await scalar(`select status from app_pm_openings where id = $1`, [op.id]), 'signed_off');
});

await check('PM16: thousands of entries are all processed, and the journal pages never cut rows', async () => {
  // 2,100 small opening dues on their own lease, all booked.
  const l12 = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u6, party_id: S.r1, number: 'L-012', starts_on: day(-30), ends_on: day(335), annual_rent: '12000', payment_cycle: 'annual' })).id;
  await db.query(`insert into app_pm_dues(workspace_id, lease_id, kind, due_on, amount) select $1, $2, 'opening', $3::date, 1 from generate_series(1, 2100)`, [PM, l12, day(-3)]);
  await call(U.acct, 'app_pm_finance_action', 'accrue_dues', {});
  const total = await scalar(`select count(*)::int from app_pm_journals`);
  assert.ok(total > 2100);
  const rec = await call(U.acct, 'app_pm_reconcile');
  assert.equal(rec.ok, true, JSON.stringify(rec.checks.filter((c) => !c.ok)));
  const jb = rec.checks.find((c) => c.check === 'journals_balance');
  assert.equal(jb.processed, total); assert.equal(jb.expected, total);
  let seen = 0; let after = null;
  for (let page = 0; page < 100; page += 1) {
    const f = await call(U.acct, 'app_pm_finance', after ? { after } : {});
    if (f.journals.length === 0) break;
    seen += f.journals.length; after = f.journals.at(-1).cursor;
  }
  assert.equal(seen, total, 'every journal reached through the pages');
});

await check('PM17: balanced journals with a missing tenant line fail reconciliation, and the month cannot close', async () => {
  // A booking that balances but skips the tenant ledger, written behind the functions' back.
  const due = await scalar(`select id from app_pm_dues where lease_id = $1 and posted_journal_id is null and cancelled_at is null order by due_on limit 1`, [S.l10]);
  await db.query(`begin`);
  const j = await scalar(`insert into app_pm_journals(workspace_id, posted_on, source, source_id, memo) values ($1, $2, 'due', $3, 'bad') returning id`, [PM, today, due]);
  await db.query(`insert into app_pm_journal_lines(journal_id, account, debit) values ($1, 'office_cash', 10000)`, [j]);
  await db.query(`insert into app_pm_journal_lines(journal_id, account, party_id, credit) values ($1, 'owner_payable', $2, 10000)`, [j, S.m1]);
  await db.query(`update app_pm_dues set posted_journal_id = $1 where id = $2`, [j, due]);
  await db.query(`commit`);
  const rec = await call(U.acct, 'app_pm_reconcile');
  assert.equal(rec.ok, false);
  assert.equal(rec.checks.find((c) => c.check === 'journals_balance').ok, true, 'every journal balances');
  assert.equal(rec.checks.find((c) => c.check === 'tenant_ledger').ok, false, 'yet the tenant ledger does not agree');
  const lastMonth = new Date(Date.parse(today + 'T00:00:00Z')); lastMonth.setUTCDate(1); lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'period_close', { period: lastMonth.toISOString().slice(0, 7) }), 'reconciliation_failed');
});

// ---------------------------------------------------------------- stage 4: maintenance and deposits
await load('_property_management_maintenance.sql');

await check('PM09: the office approves up to its limit; a changed quote needs a new approval, from the owner above the limit', async () => {
  const req = await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u4, title: 'AC not cooling', category: 'ac', urgency: 'normal', source: 'tenant' });
  S.req1 = req.id;
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id: S.req1, contractor_party_id: S.sup, cost_bearer: 'owner', assigned_to: U.maint });
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: S.req1, amount: '800', scope: 'Recharge gas' });
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'quote_approve', { id: S.req1 }), 'permission_required', 'a coordinator records quotes but does not approve');
  await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: S.req1 });
  // The contractor comes back with a bigger job: a new version, and the old approval does not carry over.
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: S.req1, amount: '1200', scope: 'Replace the compressor' });
  const r = await call(U.boss, 'app_pm_request', S.req1);
  assert.deepEqual(r.quotes.map((x) => [x.version_no, x.status]), [[2, 'submitted'], [1, 'superseded']]);
  assert.equal(r.status, 'awaiting_approval');
  assert.equal(money(r.office_limit), 1000);
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: S.req1 }), 'over_office_limit');
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: S.req1, route: 'owner', owner_party_id: S.m2, evidence: 'Call' }), 'owner_not_owner');
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: S.req1, route: 'owner', owner_party_id: S.m1 }), 'approval_evidence');
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: S.req1, route: 'emergency', reason: 'Hot' }), 'not_emergency');
  await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: S.req1, route: 'owner', owner_party_id: S.m1, evidence: 'Owner agreed on WhatsApp, 3 Nov 10:40' });
  const approved = (await call(U.boss, 'app_pm_request', S.req1)).quotes[0];
  assert.deepEqual([approved.status, approved.approval_route, approved.owner], ['approved', 'owner', 'Money Owner One']);
  // The bill can never be more than what was approved.
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: S.req1, amount: '1300' }), 'bill_over_approved');
  const bill = await call(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: S.req1 });
  assert.equal(money(await scalar(`select amount from app_pm_bills where id = $1`, [bill.bill_id])), 1200);
});

await check('completion needs an after photo and a note, and completing is not paying', async () => {
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'complete', { id: S.req1 }), 'completion_evidence');
  const msg = await (async () => { try { await call(U.maint, 'app_pm_maintenance_action', 'complete', { id: S.req1 }); return ''; } catch (e) { return e.message; } })();
  assert.match(msg, /photo:after/); assert.match(msg, /note/);
  await call(U.maint, 'app_pm_maintenance_action', 'photo_link', { id: S.req1, item_key: 'after', file_id: await file() });
  await call(U.maint, 'app_pm_maintenance_action', 'complete', { id: S.req1, note: 'Compressor replaced, cooling to 21 degrees' });
  assert.equal(await scalar(`select status from app_pm_bills where request_id = $1`, [S.req1]), 'draft', 'the bill is still to be posted and paid');
  await call(U.maint, 'app_pm_maintenance_action', 'close', { id: S.req1 });
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'reopen', { id: S.req1 }), 'reason_required');
  await call(U.maint, 'app_pm_maintenance_action', 'reopen', { id: S.req1, reason: 'Warm again after two days' });
  const r = await call(U.maint, 'app_pm_request', S.req1);
  assert.equal(r.reopened, 1);
  assert.equal(r.photos.length, 1, 'the earlier evidence stays');
});

await check('an emergency may pass the limit only with a written reason', async () => {
  const req = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u4, title: 'Water leak', category: 'plumbing', urgency: 'emergency', source: 'tenant' })).id;
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: req, amount: '5000', scope: 'Stop the leak, replace the pipe', contractor_party_id: S.sup });
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: req, route: 'emergency' }), 'reason_required');
  await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: req, route: 'emergency', reason: 'Water reaching the flat below; owner unreachable' });
  assert.equal((await call(U.boss, 'app_pm_request', req)).quotes[0].approval_route, 'emergency');
});

await check('an open repair that blocks letting stops the unit going back on the market', async () => {
  await call(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'paused', reason: 'Repairs first' });
  const req = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u1, title: 'Broken window', urgency: 'high', blocks_letting: true })).id;
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'published' }), 'state_blocked');
  assert.ok((await call(U.boss, 'app_pm_unit', S.u1)).blockers.publish.includes('repair_open'));
  await call(U.maint, 'app_pm_maintenance_action', 'photo_link', { id: req, item_key: 'after', file_id: await file() });
  await call(U.maint, 'app_pm_maintenance_action', 'complete', { id: req, note: 'Glass replaced' });
  await call(U.boss, 'app_pm_property_action', 'marketing_set', { pm_unit_id: S.u1, value: 'published' });
});

await check('PM11: a deposit at move-out: deductions with evidence, four eyes, a dispute keeps it held, nothing forfeited by itself', async () => {
  S.l13 = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u7, party_id: S.r1, number: 'L-013', starts_on: day(-200), ends_on: day(165),
    annual_rent: '36000', payment_cycle: 'annual', deposit: '3000' })).id;
  await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: S.l13 });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: S.l13 });
  await call(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: S.l13, ejar_number: 'EJ-55513' });
  await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.l13 });
  await call(U.acct, 'app_pm_rent_action', 'schedule', { lease_id: S.l13 });
  const dep = (await call(U.acct, 'app_pm_rent', { lease: S.l13 })).dues.find((d) => d.kind === 'deposit');
  const rec = await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l13, amount: '3000', received_on: day(-200), method: 'bank_transfer' });
  await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: rec.id, allocations: [{ due_id: dep.id, amount: '3000' }] });
  assert.equal(await refusal(U.acct, 'app_pm_deposit_action', 'propose', { lease_id: S.l13 }), 'move_out_open');
  await call(U.boss, 'app_pm_leasing_action', 'end', { lease_id: S.l13, reason: 'Left early by agreement' });
  await call(U.boss, 'app_pm_leasing_action', 'move_out', { lease_id: S.l13, keys_returned: true });
  assert.equal(await refusal(U.acct, 'app_pm_deposit_action', 'propose', { lease_id: S.l13, deductions: [{ reason: 'Broken door', amount: '500' }] }), 'deduction_evidence');
  assert.equal(await refusal(U.acct, 'app_pm_deposit_action', 'propose', { lease_id: S.l13, deductions: [{ reason: 'All of it', amount: '3001', evidence: ['x'] }] }), 'deduction_over');
  const heldBefore = money(await scalar(`select coalesce(sum(credit - debit), 0) from app_pm_journal_lines where lease_id = $1 and account = 'deposits_held'`, [S.l13]));
  const first = await call(U.acct, 'app_pm_deposit_action', 'propose', { lease_id: S.l13, deductions: [{ reason: 'Broken door', amount: '500', evidence: [await file()] }] });
  assert.equal(money(first.refund), 2500);
  await call(U.acct, 'app_pm_deposit_action', 'dispute', { id: first.id, reason: 'Tenant says the door was broken at move-in' });
  assert.equal(money(await scalar(`select coalesce(sum(credit - debit), 0) from app_pm_journal_lines where lease_id = $1 and account = 'deposits_held'`, [S.l13])), heldBefore, 'disputed: all still held');
  assert.equal(await refusal(U.boss, 'app_pm_deposit_action', 'settle', { id: first.id, reference: 'X' }), 'deposit_state');
  await call(U.boss, 'app_pm_deposit_action', 'cancel', { id: first.id, reason: 'Agreed a smaller deduction' });
  const second = await call(U.acct, 'app_pm_deposit_action', 'propose', { lease_id: S.l13, deductions: [{ reason: 'Broken door, half', amount: '250', evidence: [await file()] }] });
  assert.equal(await refusal(U.acct, 'app_pm_deposit_action', 'approve', { id: second.id }), 'four_eyes');
  await call(U.boss, 'app_pm_deposit_action', 'approve', { id: second.id });
  assert.equal(await refusal(U.boss, 'app_pm_deposit_action', 'settle', { id: second.id }), 'payment_reference');
  const m1 = await ownerPayable(S.m1), m2 = await ownerPayable(S.m2);
  await call(U.boss, 'app_pm_deposit_action', 'settle', { id: second.id, reference: 'REFUND-13' });
  assert.equal(money(await scalar(`select coalesce(sum(credit - debit), 0) from app_pm_journal_lines where lease_id = $1 and account = 'deposits_held'`, [S.l13])), 0);
  assert.equal(await ownerPayable(S.m1) - m1 + (await ownerPayable(S.m2) - m2), 250, 'the deduction went to the owners, split by share');
  const recon = await call(U.acct, 'app_pm_reconcile');
  assert.equal(recon.checks.find((c) => c.check === 'deposits').ok, true);
});

// ---------------------------------------------------------------- stages 5 and 6, and Today
// The company profile the portals show (its own migration needs tables this chain leaves out).
await db.exec(`CREATE TABLE IF NOT EXISTS public.app_company_profile(id boolean PRIMARY KEY DEFAULT true, display_name_ar text NOT NULL DEFAULT '',
  display_name_en text NOT NULL DEFAULT '', logo_path text, stamp_path text, support_phone text NOT NULL DEFAULT '', version int NOT NULL DEFAULT 1,
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now());
  INSERT INTO app_company_profile(id, display_name_ar, display_name_en) VALUES (true, 'شركة الاختبار', 'Test Developer') ON CONFLICT DO NOTHING;`);
await load('_property_management_ejar_portals.sql');

await check('PM13: an Ejar step whose outcome is unknown blocks a second submission until someone records what Ejar shows', async () => {
  assert.equal(await refusal(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'register_contract', request_key: 'req-ejar-0001', mode: 'connector' }), 'ejar_connector_unavailable');
  const op = await call(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'register_contract', request_key: 'req-ejar-0001' });
  const again = await call(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'register_contract', request_key: 'req-ejar-0001' });
  assert.equal(again.id, op.id); assert.equal(again.duplicate, true);
  assert.equal(await refusal(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'register_contract', request_key: 'req-ejar-0002' }), 'ejar_operation_open');
  await call(U.mgr1, 'app_pm_ejar_action', 'submitted', { id: op.id });
  await call(U.mgr1, 'app_pm_ejar_action', 'unknown', { id: op.id, note: 'Ejar timed out after Send' });
  assert.equal(await refusal(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'register_contract', request_key: 'req-ejar-0003' }), 'ejar_operation_open');
  assert.equal(await refusal(U.mgr1, 'app_pm_ejar_action', 'resolve', { id: op.id, outcome: 'confirmed', external_id: '?' }), 'ejar_number');
  S.ejarOp = op.id;
});

await check('PM14: a stale Ejar check is flagged, a fresh look clears it, and the confirmed number lands on the lease', async () => {
  await db.query(`update app_pm_ejar_operations set last_checked_at = now() - interval '2 days', updated_at = now() - interval '2 days' where id = $1`, [S.ejarOp]);
  let st = await scalar(`select app_private.pm_ejar_status($1)`, [S.l10]);
  assert.equal(st.stale, true);
  const today_ = await call(U.boss, 'app_pm_today');
  assert.ok(today_.ejar.some((e) => e.lease_id === S.l10), 'Today shows the stale Ejar step');
  await call(U.mgr1, 'app_pm_ejar_action', 'checked', { id: S.ejarOp, note: 'Still waiting for the tenant' });
  st = await scalar(`select app_private.pm_ejar_status($1)`, [S.l10]);
  assert.equal(st.stale, false);
  await call(U.mgr1, 'app_pm_ejar_action', 'resolve', { id: S.ejarOp, outcome: 'confirmed', external_id: 'EJ-55501-B' });
  const lease = await call(U.boss, 'app_pm_lease', S.l10);
  assert.equal(lease.ejar.number, 'EJ-55501-B');
  const ev = (await call(U.boss, 'app_pm_ejar')).operations.find((o) => o.id === S.ejarOp).events;
  assert.deepEqual(ev.map((e) => e.to), ['requested', 'awaiting_parties', 'unknown', 'unknown', 'confirmed'], 'every step is in the history');
  assert.equal(await refusal(U.boss, 'app_pm_ejar_action', 'capability_set', { operation: 'create_contract', status: 'supported' }), 'capability_source');
  await call(U.boss, 'app_pm_ejar_action', 'capability_set', { operation: 'create_contract', status: 'awaiting_confirmation', note: 'Enquiry drafted' });
});

await check('portal sign-ins: never a staff member, and an outside person gets no other workspace\'s default role', async () => {
  S.oa = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Portal Owner A', phone: '0577000001' })).id;
  S.ob = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Portal Owner B', phone: '0577000002' })).id;
  S.u8 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Portal 8', manager_user_id: U.mgr1 })).id;
  S.u9 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Portal 9', manager_user_id: U.mgr1 })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u8, party_id: S.oa, share: '100', effective_from: '2026-01-01' });
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u9, party_id: S.ob, share: '100', effective_from: '2026-01-01' });
  assert.equal(await refusal(U.mgr1, 'app_pm_portal_link', S.oa, U.ownerA, ['owner']), 'permission_required');
  assert.equal(await refusal(U.boss, 'app_pm_portal_link', S.oa, U.mgr2, ['owner']), 'portal_staff');
  // A new company's Sales default role lets everyone see their own clients (20261102100400).
  const SALES = await scalar(`select id from app_workspaces where kind = 'sales'`);
  const member = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar) values ($1, 'pm_test_member', 'Member', 'عضو')
    on conflict (workspace_id, key) do update set name_en = excluded.name_en returning id`, [SALES]);
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'clients.view', 'own') on conflict do nothing`, [member]);
  await db.query(`update app_workspaces set default_role_id = $1 where id = $2`, [member, SALES]);
  // Before the link, Sales' default role reaches every active person.
  await as(U.ownerA); const before = await scalar(`select app_private.can('sales', 'clients.view')`); await reset();
  await call(U.boss, 'app_pm_portal_link', S.oa, U.ownerA, ['owner']);
  await call(U.boss, 'app_pm_portal_link', S.ob, U.ownerB, ['owner']);
  await call(U.boss, 'app_pm_portal_link', S.r1, U.tenantT, ['tenant']);
  await call(U.boss, 'app_pm_portal_link', S.sup, U.contractorC, ['contractor']);
  assert.equal(await refusal(U.boss, 'app_pm_portal_link', S.ob, U.ownerA, ['owner']), 'portal_linked');
  await as(U.ownerA); const after = await scalar(`select app_private.can('sales', 'clients.view')`); await reset();
  assert.notEqual(before, 'none', 'the default role applied before');
  assert.equal(after, 'none', 'the outside owner holds nothing in Sales');
  assert.equal(await refusal(U.ownerA, 'app_pm_portfolio', {}, 200, 0), 'permission_required', 'a portal account cannot open the staff screens');
});

await check('portals stay closed until switched on', async () => {
  assert.equal(await refusal(U.ownerA, 'app_pm_portal'), 'portal_closed');
  await call(U.boss, 'app_pm_settings_save', { portals: { owner: true, tenant: true, contractor: true } });
  const mine = await call(U.ownerA, 'app_pm_portal');
  assert.deepEqual(mine.owner.units.map((u) => u.label), ['Portal 8']);
  assert.equal(mine.company.display_name_en, 'Test Developer', 'the company\'s identity, not Wassel\'s');
  assert.equal(await refusal(U.outsider, 'app_pm_portal'), 'portal_closed');
});

await check('PM12: owner A cannot reach owner B\'s units, requests, quotes or statements, even by guessing ids', async () => {
  const reqB = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u9, title: 'Door lock', urgency: 'normal' })).id;
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: reqB, amount: '400', scope: 'New lock' });
  const reqA = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u8, title: 'Heater', urgency: 'normal' })).id;
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: reqA, amount: '700', scope: 'New heater' });
  const a = await call(U.ownerA, 'app_pm_portal');
  assert.deepEqual(a.owner.requests.map((r) => r.id), [reqA]);
  assert.equal(a.owner.requests[0].quote.needs_owner, true, 'no agreement, so the owner decides any amount');
  assert.equal(await refusal(U.ownerA, 'app_pm_portal_action', 'approve_quote', { request_id: reqB, version_no: 1 }), 'request_not_found');
  assert.equal(await refusal(U.ownerA, 'app_pm_portal_action', 'approve_quote', { request_id: reqA, version_no: 2 }), 'quote_state', 'the owner approves the version they saw');
  await call(U.ownerA, 'app_pm_portal_action', 'approve_quote', { request_id: reqA, version_no: 1 });
  const q = (await call(U.boss, 'app_pm_request', reqA)).quotes[0];
  assert.deepEqual([q.status, q.approval_route, q.owner], ['approved', 'owner', 'Portal Owner A']);
  const b = await call(U.ownerB, 'app_pm_portal');
  assert.ok(!JSON.stringify(b).includes('Portal 8') && !JSON.stringify(b).includes(reqA), 'nothing of owner A in owner B\'s portal');
  assert.ok(b.owner.statement, 'with rent on, the owner sees their statement');
  assert.equal(await refusal(U.ownerB, 'app_pm_owner_statement', S.oa, '2026-01-01', today), 'permission_required', 'the staff statement call refuses them');
});

await check('tenant and contractor portals: their own lease and work only', async () => {
  const t = await call(U.tenantT, 'app_pm_portal');
  assert.deepEqual(t.tenant.leases.map((l) => l.number).sort(), ['L-010', 'L-013']);
  assert.ok(t.tenant.leases.find((l) => l.number === 'L-010').balance, 'with rent on, the tenant sees what is due');
  assert.equal(t.owner, undefined, 'no owner portal for a tenant');
  const rep = await call(U.tenantT, 'app_pm_portal_action', 'report_repair', { lease_id: S.l10, title: 'Kitchen tap drips', urgency: 'normal' });
  assert.equal(await scalar(`select source from app_pm_requests where id = $1`, [rep.id]), 'portal');
  assert.equal(await refusal(U.tenantT, 'app_pm_portal_action', 'report_repair', { lease_id: S.l13, title: 'After moving out' }), 'lease_not_found');
  assert.equal(await refusal(U.tenantT, 'app_pm_portal_action', 'report_repair', { lease_id: S.l2, title: 'Not mine' }), 'lease_not_found');
  const c = await call(U.contractorC, 'app_pm_portal');
  assert.ok(c.contractor.requests.some((r) => r.id === S.req1));
  assert.ok(c.contractor.requests.every((r) => !('owners' in r) && !('tenant' in r)), 'a contractor sees the work, not the people');
  const sub = await call(U.contractorC, 'app_pm_portal_action', 'submit_quote', { request_id: S.req1, amount: '950', scope: 'Second look, new capacitor' });
  assert.equal(sub.version_no, 3);
  const other = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.u9, title: 'Not theirs' })).id;
  assert.equal(await refusal(U.contractorC, 'app_pm_portal_action', 'submit_quote', { request_id: other, amount: '1', scope: 'x y' }), 'request_not_found');
  await call(U.boss, 'app_pm_settings_save', { portals: { owner: true, tenant: false, contractor: true } });
  assert.equal(await refusal(U.tenantT, 'app_pm_portal'), 'portal_closed');
  await call(U.boss, 'app_pm_portal_unlink', S.ob, 'Sold the unit');
  assert.equal(await refusal(U.ownerB, 'app_pm_portal'), 'portal_closed');
});

await check('Today: what needs a person now, in the caller\'s own scope', async () => {
  const boss = await call(U.boss, 'app_pm_today');
  assert.equal(boss.rent_enabled, true);
  assert.ok(boss.repairs.length > 0);
  assert.ok(typeof boss.units_unassigned === 'number' || typeof boss.units_unassigned === 'string');
  assert.ok('receipts_to_verify' in boss && 'bills_to_post' in boss);
  const mine = await call(U.mgr2, 'app_pm_today');
  assert.ok(mine.repairs.every((r) => r.unit === null || r.unit === 'Villa 7'), 'a manager sees their own units\' repairs only');
  assert.equal(await refusal(U.outsider, 'app_pm_today'), 'permission_required');
});

// ---------------------------------------------------------------- the Ejar connector's database part
// Migrations 20261122100000 (fields and the office link), 20261122100100 (readiness) and
// 20261124110000 (the server's reads, Ejar's status readings and the manual log kept open).
await load('_pm_ejar_connector_fields.sql');
await load('_pm_ejar_readiness.sql');
await load('_pm_ejar_link_and_status.sql');
/** Calls public.<fn>(...args) as the server (service role), as /api/ejar does. */
const serve = async (fn, ...args) => {
  await db.exec('SET ROLE service_role');
  try {
    const res = await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`,
      args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a)));
    return res.rows[0]?.v;
  } finally { await db.exec('RESET ROLE'); }
};
const serveRefusal = async (fn, ...args) => { try { await serve(fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; } };

await check('Ejar: the office link with its BO UUID is for the server only', async () => {
  assert.equal((await serve('app_pm_ejar_link')).activation_status, 'not_requested');
  await assert.rejects(call(U.boss, 'app_pm_ejar_link'), /permission denied/, 'no signed-in person reads the BO UUID');
  await assert.rejects(call(U.boss, 'app_pm_ejar_status_reading', { operation_id: S.ejarOp, contract_status: 'active' }), /permission denied/,
    'no signed-in person writes what Ejar answered');
});

await check('Ejar: a registered contract\'s number is given to someone who sends leases and sees it, and Ejar\'s answer is recorded beside the outcome', async () => {
  assert.equal(await refusal(U.mgr1, 'app_pm_ejar_status_target', S.ejarOp), 'permission_required', 'pm.ejar.send is the Manager\'s until the owner gives it');
  assert.equal(await refusal(U.outsider, 'app_pm_ejar_status_target', S.ejarOp), 'permission_required');
  const target = await call(U.boss, 'app_pm_ejar_status_target', S.ejarOp);
  assert.equal(target.contract_number, 'EJ-55501-B');
  assert.equal(target.actor, U.boss);
  const read = await serve('app_pm_ejar_status_reading', { operation_id: S.ejarOp, contract_status: 'active', status_date: '2026-11-20', actor: U.boss });
  assert.equal(read.ejar_status, 'active');
  const op = (await call(U.boss, 'app_pm_ejar')).operations.find((o) => o.id === S.ejarOp);
  assert.equal(op.state, 'confirmed', 'reading Ejar never changes the recorded outcome');
  const last = op.events.at(-1);
  assert.deepEqual([last.details.source, last.details.ejar_status, last.actor.id], ['ejar', 'active', U.boss]);
  assert.equal(await serveRefusal('app_pm_ejar_status_reading', { operation_id: S.ejarOp, contract_status: '' }), 'ejar_status_reading');
});

await check('Ejar: only a confirmed registration with its number can be checked', async () => {
  const renew = await call(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'renew', request_key: 'req-ejar-renew-01' });
  assert.equal(await refusal(U.boss, 'app_pm_ejar_status_target', renew.id), 'ejar_status_not_registered');
  assert.equal(await serveRefusal('app_pm_ejar_status_reading', { operation_id: renew.id, contract_status: 'active' }), 'ejar_status_not_registered');
  S.ejarRenew = renew.id;
});

await check('A9: renewing, amending and terminating stay in the manual log once a connector mode is set; registering keeps its rule', async () => {
  const before = await scalar(`select settings->'property' from app_workspaces where id = $1`, [PM]);
  await db.query(`update app_workspaces set settings = jsonb_set(coalesce(settings, '{}'), '{property}', coalesce(settings->'property', '{}') || '{"ejar_mode":"connector"}') where id = $1`, [PM]);
  try {
    assert.equal(await refusal(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'register_contract', request_key: 'req-ejar-reg-09' }), 'ejar_connector_unavailable');
    assert.ok((await call(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'amend', request_key: 'req-ejar-amend-01' })).id);
    assert.ok((await call(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'terminate', request_key: 'req-ejar-term-01' })).id);
    assert.equal(await refusal(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'renew', request_key: 'req-ejar-renew-02', mode: 'connector' }),
      'ejar_connector_unavailable', 'a step is never recorded as done by the connector');
    assert.equal(await refusal(U.mgr1, 'app_pm_ejar_action', 'start', { lease_id: S.l10, operation: 'renew', request_key: 'req-ejar-renew-03' }), 'ejar_operation_open',
      'one open renewal per lease, as before');
  } finally {
    await db.query(`update app_workspaces set settings = jsonb_set(settings, '{property}', coalesce($2::jsonb, '{}')) where id = $1`, [PM, before === null ? null : JSON.stringify(before)]);
  }
});

await load('_pm_rent_receipt_transfer_reference.sql');

await check('Transfer reference: the rent read returns each receipt bank transaction ID, nothing more, to the same people', async () => {
  const receipts = (await call(U.acct, 'app_pm_rent', { lease: S.l10 })).receipts;
  assert.equal(receipts.find((r) => r.id === S.rec2)?.external_key, 'BANK-777', 'the bank ID recorded with the receipt');
  assert.ok(receipts.filter((r) => r.id !== S.rec2).every((r) => r.external_key === null), 'receipts without a bank ID read null');
  assert.deepEqual(Object.keys(receipts.find((r) => r.id === S.rec2)).sort(),
    ['amount', 'decided_by', 'decision_reason', 'evidence', 'external_key', 'fee', 'id', 'method', 'received_on', 'recorded_by', 'reference', 'source', 'status'], 'one new key only');
  assert.deepEqual((await call(U.acct, 'app_pm_rent', {})).receipts, [], 'the list read still carries no receipts');
  assert.equal(await refusal(U.outsider, 'app_pm_rent', { lease: S.l10 }) !== null, true, 'someone without rent view is still refused');
  await reset();
  assert.equal(await scalar(`select has_function_privilege('anon', 'public.app_pm_rent(jsonb)', 'execute')`), false);
  assert.equal(await scalar(`select has_function_privilege('authenticated', 'public.app_pm_rent(jsonb)', 'execute')`), true);
});

console.log(`\n${passed} checks passed`);
