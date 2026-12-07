// Local PGlite checks for the property management fixes (migration *_pm_fixes_intake.sql,
// docs/property-management.md, "Fixes of November 2026"): search before creating, safe
// retries, a unit always has someone in charge, a sold unit's buyer offered as owner, one bill
// per repair, and the assignee opening their repair. It loads the property management chain and
// the shared groundwork first, as the real chain does. Synthetic data only: no environment
// files, remote database or provider calls.
// Run with: node scripts/test-pm-fixes-database.mjs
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

// What the real chain has and this test database does not (as scripts/test-shared-groundwork-database.mjs).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text, ADD COLUMN document_type text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
for (const suffix of ['_property_management_foundations.sql', '_property_management_portfolio.sql', '_property_management_leasing.sql',
  '_property_management_money.sql', '_property_management_maintenance.sql', '_property_management_ejar_portals.sql']) await load(suffix);
// Every shared groundwork migration on main, in order, whatever its number.
for (const name of readdirSync('supabase/migrations').filter((n) => n.includes('_shared_groundwork')).sort()) await load(name.slice(14));
await load('_pm_fixes_intake.sql');
await load('_pm_fixes_r9.sql');
await load('_pm_routing.sql');
await load('_pm_fixes_r21.sql');
await load('_pm_fixes_r24.sql');
await load('_pm_fixes_r27.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (Array.isArray(a) && a.length && a.every((x) => typeof x === 'string') ? `{${a.join(',')}}`
  : a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
/** Calls public.<fn>(...args) as a person; returns its value or throws the database's refusal. */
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
/** Runs SQL as the database's owner with a person signed in, as a checked function would. */
const sqlAs = async (user, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};

// ---------------------------------------------------------------- people
const U = {
  boss: uuid(401), mgr1: uuid(402), mgr2: uuid(403), leasing: uuid(404), leasing2: uuid(405), maint: uuid(406), acct: uuid(407), clerk: uuid(408),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const PM = await scalar(`select id from app_workspaces where kind = 'property'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, key]);
const member = async (ws, user, roleId) => {
  const m = await scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
    on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [ws, user]);
  await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [m, roleId]);
};
for (const [user, key] of [[U.boss, 'manager'], [U.mgr1, 'property_manager'], [U.mgr2, 'property_manager'], [U.leasing, 'leasing_agent'],
  [U.leasing2, 'leasing_agent'], [U.maint, 'maintenance_coordinator'], [U.acct, 'accountant']]) {
  await member(PM, user, await role(key));
}
// A clerk who adds buildings and units but sees only those they run.
const clerkRole = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
  values ($1, 'test_clerk', 'Clerk', 'Clerk', 'test', 60) returning id`, [PM]);
for (const [k, s] of [['pm.properties.manage', 'all'], ['pm.properties.view', 'own']]) {
  await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [clerkRole, k, s]);
}
await member(PM, U.clerk, clerkRole);
// The boss also works in Sales, seeing their own clients.
const SALES = await scalar(`select id from app_workspaces where kind = 'sales'`);
const salesRole = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
  values ($1, 'test_seller', 'Seller', 'Seller', 'test', 60) returning id`, [SALES]);
await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'clients.view', 'own')`, [salesRole]);
await member(SALES, U.boss, salesRole);

// The developer's inventory and Sales: two sold units, each with a buyer on a sold reservation.
const PROJECT = uuid(900), SOLD = uuid(901), SOLD2 = uuid(902), CLIENT = uuid(950), CLIENT2 = uuid(951), RES = uuid(960), RES2 = uuid(961);
const SOLD3 = uuid(903), SOLD4 = uuid(904), CLIENT3 = uuid(952), CLIENT4 = uuid(953), RES3 = uuid(962), RES4 = uuid(963);
await db.exec(`SET session_replication_role = replica`);
const rec = (id, model, data) => db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = $3`, [id, JSON.stringify(data), model]);
await rec(PROJECT, 'all_projects', { project_name: 'Cedar Hills' });
await rec(SOLD, 'units', { project_id: PROJECT, unit_code: 'CH-101', unit_number: '101', unit_status: 'sold' });
await rec(SOLD2, 'units', { project_id: PROJECT, unit_code: 'CH-102', unit_number: '102', unit_status: 'sold' });
await rec(CLIENT, 'clients', { client_name: 'سارة المشترية', phone_number: '0551112233', client_owner: U.boss });
await rec(CLIENT2, 'clients', { client_name: 'Omar Buyer', phone_number: '0559998877', client_owner: U.boss });
await rec(RES, 'reservations', { unit_id: SOLD, client_id: CLIENT, reservation_status: 'sold', sold_at: '2026-10-01T21:30:00Z' });
await rec(RES2, 'reservations', { unit_id: SOLD2, client_id: CLIENT2, reservation_status: 'sold', sold_at: '2026-10-05T08:00:00Z' });
// A resale whose buyer's phone another person on file already holds, and one with no sale date.
await rec(SOLD3, 'units', { project_id: PROJECT, unit_code: 'CH-103', unit_number: '103', unit_status: 'sold' });
await rec(SOLD4, 'units', { project_id: PROJECT, unit_code: 'CH-104', unit_number: '104', unit_status: 'sold' });
await rec(CLIENT3, 'clients', { client_name: 'Huda Buyer', phone_number: '0554440000', client_owner: U.boss });
await rec(CLIENT4, 'clients', { client_name: 'Sara Again', phone_number: '0551112233', client_owner: U.boss });
await rec(RES3, 'reservations', { unit_id: SOLD3, client_id: CLIENT3, reservation_status: 'sold', sold_at: '2026-09-15T08:00:00Z' });
await rec(RES4, 'reservations', { unit_id: SOLD4, client_id: CLIENT4, reservation_status: 'sold' });
await db.exec(`SET session_replication_role = origin`);
let fileNo = 7000;
const file = async (by) => { const id = uuid(fileNo++); await db.query(`insert into files(id, uploaded_by_user_id, original_name, mime_type) values ($1, $2, 'after.jpg', 'image/jpeg')`, [id, by]); return id; };
const key = (n) => `pm-test-key-${String(n).padStart(4, '0')}`;
const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const S = {};

// ---------------------------------------------------------------- 1. search before creating, safe to retry
await check('a building saved twice with one request key is one building', async () => {
  const fields = { name_en: 'Cedar Court', building_number: '7421', city: 'Riyadh', district: 'Al Malqa', manager_user_id: U.mgr1, request_key: key(1) };
  const first = await call(U.boss, 'app_pm_property_action', 'building_save', fields);
  const again = await call(U.boss, 'app_pm_property_action', 'building_save', fields);
  assert.equal(again.id, first.id);
  assert.equal(again.repeated, true);
  assert.equal(await scalar(`select count(*)::int from app_pm_buildings where name_en = 'Cedar Court'`), 1);
  assert.equal(await refusal(U.clerk, 'app_pm_property_action', 'building_save', fields), 'request_key_used', 'someone else\'s key is refused, not answered');
  S.cedar = first.id;
});

await check('Cedar Court added again: the search shows the first, and a second needs a reason kept in the history', async () => {
  const twin = { name_en: 'cedar  COURT', district: 'al malqa', city: 'Riyadh', request_key: key(2) };
  const matches = await call(U.boss, 'app_pm_property_matches', 'building', twin);
  assert.equal(matches.length, 1);
  assert.deepEqual([matches[0].id, matches[0].why, matches[0].visible], [S.cedar, 'name_district', true]);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', twin), 'possible_duplicate');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', { ...twin, duplicate_reason: 'no' }), 'possible_duplicate', 'a reason has some words');
  // The same building number in the same city, written another way, is a match too.
  const byNumber = await call(U.boss, 'app_pm_property_matches', 'building', { name_en: 'Tower 2', building_number: '٧٤-٢١', city: 'riyadh' });
  assert.deepEqual(byNumber.map((m) => m.why), ['building_number']);
  assert.equal((await call(U.boss, 'app_pm_property_matches', 'building', { name_en: 'Tower 2', building_number: '7421', city: 'Jeddah' })).length, 0,
    'the same number in another city is another building');
  const forced = await call(U.boss, 'app_pm_property_action', 'building_save', { ...twin, manager_user_id: U.mgr2, duplicate_reason: 'A second building of the same name across the street' });
  const log = await q(`select action, reason, details from app_pm_log where entity = 'building' and entity_id = $1 order by id`, [forced.id]);
  assert.deepEqual(log.map((l) => l.action), ['building_created', 'created_despite_matches']);
  assert.equal(log[1].reason, 'A second building of the same name across the street');
  assert.deepEqual(log[1].details.ids, [S.cedar]);
  S.cedar2 = forced.id;
});

await check('a match the person may not open is counted, not named', async () => {
  // The clerk sees only units they run, so neither Cedar Court is theirs to open.
  const matches = await call(U.clerk, 'app_pm_property_matches', 'building', { name_en: 'Cedar Court' });
  assert.equal(matches.length, 2);
  assert.ok(matches.every((m) => m.visible === false && !('id' in m) && !('name' in m)));
  assert.equal(await refusal(U.leasing, 'app_pm_property_matches', 'building', { name_en: 'Cedar Court' }), 'permission_required');
});

await check('a unit in no inventory: the same unit number in the building is a likely duplicate', async () => {
  const first = await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Apartment 4', unit_number: '4', building_id: S.cedar, request_key: key(3) });
  const again = await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Apartment 4', unit_number: '4', building_id: S.cedar, request_key: key(3) });
  assert.equal(again.id, first.id, 'a repeat returns the first unit');
  assert.equal(await scalar(`select count(*)::int from app_pm_units where building_id = $1`, [S.cedar]), 1);
  const matches = await call(U.boss, 'app_pm_property_matches', 'unit', { label: 'Flat four', unit_number: ' 4 ', building_id: S.cedar });
  assert.deepEqual(matches.map((m) => [m.id, m.why]), [[first.id, 'unit_number']]);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Flat four', unit_number: '4', building_id: S.cedar }), 'possible_duplicate');
  assert.equal(await scalar(`select count(*)::int from app_pm_units where building_id = $1`, [S.cedar]), 1, 'the refused unit was not kept');
  assert.equal((await call(U.boss, 'app_pm_property_matches', 'unit', { label: 'Apartment 4', unit_number: '4', building_id: S.cedar2 })).length, 0,
    'the same number in another building is another unit');
  assert.equal((await call(U.boss, 'app_pm_property_matches', 'unit', { inventory_unit_id: SOLD })).length, 0, 'a developer\'s unit is not searched');
  S.apt4 = first.id;
});

// ---------------------------------------------------------------- 2. a unit always has someone in charge
await check('a unit with no building and no manager: the confirmation names who will see it', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Villa 9' }), 'unit_no_manager');
  assert.equal(await scalar(`select count(*)::int from app_pm_units where label = 'Villa 9'`), 0);
  const viewers = await call(U.boss, 'app_pm_unit_viewers', null, null);
  assert.equal(viewers.manager, null);
  const ids = viewers.people.map((p) => p.id);
  for (const u of [U.boss, U.leasing, U.maint, U.acct]) assert.ok(ids.includes(u), `${u} sees every unit`);
  for (const u of [U.mgr1, U.mgr2, U.clerk]) assert.ok(!ids.includes(u), `${u} sees only their own units`);
  assert.ok(viewers.people.some((p) => p.id === PEOPLE.owner && p.system_owner === true), 'system owners are named as such');
  assert.equal(viewers.everyone, false);
  const saved = await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Villa 9', confirm_no_manager: true });
  assert.ok(saved.id);
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = 'no_manager_confirmed'`, [saved.id]), 1);
  // A building with a manager puts someone in charge; one without does not.
  const fromBuilding = await call(U.boss, 'app_pm_unit_viewers', S.cedar, null);
  assert.deepEqual([fromBuilding.manager?.id, fromBuilding.from_building], [U.mgr1, true]);
  const bare = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Bare Block', district: 'Al Yasmin', request_key: key(4) })).id;
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Bare 1', building_id: bare }), 'unit_no_manager');
  assert.ok((await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Bare 1', building_id: bare, manager_user_id: U.mgr2 })).id);
});

// ---------------------------------------------------------------- 3. a sold unit's buyer as its owner
await check('a sold unit: the buyer is offered only to someone who sees that client in Sales', async () => {
  S.sold = (await call(U.boss, 'app_pm_property_action', 'unit_save', { inventory_unit_id: SOLD, building_id: S.cedar, request_key: key(5) })).id;
  const offer = await call(U.boss, 'app_pm_sold_buyer', SOLD);
  assert.deepEqual([offer.found, offer.visible, offer.client.id, offer.client.name, offer.sold_on, offer.owner, offer.party],
    [true, true, CLIENT, 'سارة المشترية', '2026-10-02', false, null], 'the sale on 1 October 21:30 UTC is 2 October in Riyadh');
  assert.equal(offer.can.add, true);
  const hidden = await call(U.clerk, 'app_pm_sold_buyer', SOLD);
  assert.deepEqual(hidden, { found: true, visible: false }, 'someone outside Sales learns only that a buyer is recorded');
  assert.equal(await refusal(U.leasing, 'app_pm_sold_buyer', SOLD), 'permission_required');
  assert.deepEqual(await call(U.boss, 'app_pm_sold_buyer', uuid(999)), { found: false });
});

await check('accepting the buyer makes one linked owner record, and repeating it makes nothing', async () => {
  const added = await call(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold, share: '100' });
  assert.deepEqual([added.party_created, added.repeated], [true, false]);
  const party = (await q(`select * from app_pm_parties where client_id = $1`, [CLIENT]));
  assert.equal(party.length, 1);
  assert.deepEqual([party[0].name_ar, party[0].phone, party[0].id], ['سارة المشترية', '966551112233', added.party_id]);
  const own = await q(`select share::text, effective_from::text from app_pm_ownership where pm_unit_id = $1`, [S.sold]);
  assert.deepEqual(own, [{ share: '100.0000', effective_from: '2026-10-02' }]);
  const again = await call(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold, share: '100' });
  assert.deepEqual([again.repeated, again.party_id, again.ownership_id], [true, added.party_id, added.ownership_id]);
  assert.equal(await scalar(`select count(*)::int from app_pm_parties where client_id = $1`, [CLIENT]), 1);
  assert.equal(await scalar(`select count(*)::int from app_pm_ownership where pm_unit_id = $1`, [S.sold]), 1);
  assert.equal((await call(U.boss, 'app_pm_sold_buyer', SOLD)).owner, true);
  assert.equal(await refusal(U.clerk, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold }), 'unit_not_found', 'the clerk does not see the unit');
});

await check('a person on file with the buyer\'s phone is linked only when the user says it is the buyer; a smaller share is kept as typed', async () => {
  const known = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Omar B.', phone: '+966 55 999 8877' })).id;
  S.sold2 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { inventory_unit_id: SOLD2, manager_user_id: U.mgr1 })).id;
  const offer = await call(U.boss, 'app_pm_sold_buyer', SOLD2);
  assert.deepEqual(offer.phone_match, { id: known, name: 'Omar B.', linked_elsewhere: false }, 'the offer names who already has the phone');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold2, share: '50', request_key: key(6) }), 'buyer_phone_on_file');
  assert.equal(await scalar(`select client_id from app_pm_parties where id = $1`, [known]), null, 'nobody is linked silently');
  const added = await call(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold2, share: '50', phone_match: 'same', request_key: key(6) });
  assert.deepEqual([added.party_created, added.party_id], [false, known]);
  assert.equal(await scalar(`select client_id from app_pm_parties where id = $1`, [known]), CLIENT2);
  assert.equal(await scalar(`select share::text from app_pm_ownership where pm_unit_id = $1`, [S.sold2]), '50.0000');
  const keyed = await call(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold2, share: '50', request_key: key(6) });
  assert.equal(keyed.ownership_id, added.ownership_id);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.apt4 }), 'buyer_not_found');
});

// ---------------------------------------------------------------- 4. one bill per repair
await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved by the accountant on 2026-11-10 (fixture)' });
/** A repair on Apartment 4, its contractor named, the owner paying, its quote approved by the owner. */
const repair = async (title, amount) => {
  const id = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title, category: 'ac' })).id;
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id, contractor_party_id: S.contractor, cost_bearer: 'owner' });
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id, amount, scope: title });
  await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id, route: 'owner', owner_party_id: S.owner4, evidence: 'Owner agreed by phone, 10 Nov 11:00' });
  return id;
};
await check('a bill made twice from a repair is one bill; bills never pass the approved quote', async () => {
  S.owner4 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner of Apartment 4', phone: '0501110000' })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.apt4, party_id: S.owner4, share: '100', effective_from: '2026-01-01' });
  S.contractor = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Cool Air Co', phone: '0503330000', is_contractor: true })).id;
  const contractor = S.contractor;
  const r1 = await repair('AC not cooling', '800');
  const first = await call(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r1 });
  const second = await call(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r1 });
  assert.deepEqual([second.bill_id, second.repeated, first.repeated], [first.bill_id, true, false]);
  assert.equal(await scalar(`select count(*)::int from app_pm_bills where request_id = $1`, [r1]), 1);
  // Paid in full, the repair is billed: nothing more can be billed on that quote.
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: first.bill_id });
  await call(U.acct, 'app_pm_finance_action', 'bill_pay', { id: first.bill_id, amount: '800' });
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r1 }), 'repair_billed');

  // Part now and the rest later: the second bill defaults to what is left and cannot pass it.
  const r2 = await repair('Replace thermostat', '900');
  const part = await call(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r2, amount: '500' });
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r2, amount: '100' }), null, 'asking again returns the open bill');
  assert.equal(await scalar(`select count(*)::int from app_pm_bills where request_id = $1`, [r2]), 1);
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: part.bill_id });
  await call(U.acct, 'app_pm_finance_action', 'bill_pay', { id: part.bill_id, amount: '500' });
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r2, amount: '401' }), 'bill_over_approved');
  const rest = await call(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r2 });
  assert.equal(Number(rest.amount), 400);
  // However a bill names the repair, the total stays within the approved quote.
  await call(U.acct, 'app_pm_finance_action', 'bill_cancel', { id: rest.bill_id, reason: 'Wrong date' });
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_save', { supplier_party_id: contractor, request_id: r2, amount: '450',
    bill_date: '2026-11-10', basis: 'unit', units: [S.apt4], description: 'Direct bill' }), 'bill_over_approved');
  const noQuote = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title: 'Door hinge' })).id;
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_save', { supplier_party_id: contractor, request_id: noQuote, amount: '10',
    bill_date: '2026-11-10', basis: 'unit', units: [S.apt4], description: 'No quote' }), 'quote_not_approved');
  const seen = await call(U.boss, 'app_pm_request', r2);
  assert.deepEqual(seen.bills.map((b) => b.status), ['paid', 'cancelled']);
  assert.equal(seen.can.bill, true);
  assert.equal((await call(U.maint, 'app_pm_request', r2)).bills, null, 'bills show to whoever works with property money');
});

// ---------------------------------------------------------------- 5. the assignee opens their repair
await check('a repair assigned to someone without the repairs view key opens for them, and for nobody else outside the scope', async () => {
  // Apartment 4 is in Cedar Court, which mgr1 runs.
  const id = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title: 'Let the plumber in', assigned_to: U.leasing })).id;
  assert.equal(await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.id = $1 and rp.permission_key like 'pm.maintenance.%'`, [await role('leasing_agent')]), 0, 'a leasing agent holds no repairs key');
  const opened = await call(U.leasing, 'app_pm_request', id);
  assert.deepEqual([opened.title, opened.can.assignee, opened.can.complete, opened.can.manage, opened.can.view], ['Let the plumber in', true, true, false, false]);
  assert.deepEqual(opened.owners, [], 'the owners stay with those who hold the key');
  const list = await call(U.leasing, 'app_pm_maintenance', {});
  assert.deepEqual(list.requests.map((r) => r.id), [id], 'only their own repair');
  assert.deepEqual(list.contractors, []);
  assert.deepEqual((await call(U.leasing, 'app_pm_maintenance', { assigned: 'me' })).requests.map((r) => r.id), [id]);
  // Their step: the after photo and the completion. Nothing else.
  assert.equal(await refusal(U.leasing, 'app_pm_maintenance_action', 'quote_add', { id, amount: '50', scope: 'Visit' }), 'permission_required');
  await call(U.leasing, 'app_pm_maintenance_action', 'photo_link', { id, item_key: 'after', file_id: await file(U.leasing) });
  await call(U.leasing, 'app_pm_maintenance_action', 'complete', { id, note: 'Plumber came at 10 and fixed the tap' });
  assert.equal(await scalar(`select status from app_pm_requests where id = $1`, [id]), 'completed');
  assert.equal((await sqlAs(U.leasing, `select app_private.pm_entity_visible('request', $1) as v`, [id]))[0].v, true, 'its files open for them');

  // Nobody else outside the scope gains anything.
  assert.equal(await refusal(U.leasing2, 'app_pm_request', id), 'permission_required');
  assert.equal(await refusal(U.leasing2, 'app_pm_maintenance', {}), 'permission_required');
  assert.equal(await refusal(U.leasing2, 'app_pm_maintenance_action', 'complete', { id, note: 'Not mine' }), 'permission_required');
  assert.equal((await sqlAs(U.leasing2, `select app_private.pm_entity_visible('request', $1) as v`, [id]))[0].v, false);
  assert.equal(await refusal(U.mgr2, 'app_pm_request', id), 'request_not_found', 'a manager of other units does not see it');
  assert.equal((await call(U.mgr1, 'app_pm_request', id)).id, id, 'the unit\'s own manager still does');
  assert.equal(await refusal(U.leasing, 'app_pm_maintenance_action', 'triage', { id, assigned_to: uuid(98765) }), 'permission_required');
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'triage', { id: (await call(U.maint, 'app_pm_maintenance_action', 'request_save',
    { pm_unit_id: S.apt4, title: 'Paint' })).id, assigned_to: uuid(98765) }), 'assignee_not_staff');
});

// ---------------------------------------------------------------- 6. corrections from review round 1
await check('a resale: someone else holding the buyer\'s phone keeps it, and the owners before the buyer end the day before when asked', async () => {
  // Someone else already holds Huda's phone, and the developer is still recorded as the owner.
  const ahmed = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Ahmed Tenant', phone: '0554440000' })).id;
  const developer = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Developer Co', kind: 'organisation' })).id;
  S.sold3 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { inventory_unit_id: SOLD3, manager_user_id: U.mgr1 })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.sold3, party_id: developer, share: '100', effective_from: '2026-01-01' });
  const offer = await call(U.boss, 'app_pm_sold_buyer', SOLD3);
  assert.deepEqual([Number(offer.free_share), offer.from, offer.owners.map((o) => o.name), offer.phone_match.name], [0, '2026-09-15', ['Developer Co'], 'Ahmed Tenant']);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold3, phone_match: 'different' }), 'ownership_over');
  const added = await call(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold3, phone_match: 'different', end_current: true });
  assert.deepEqual([added.party_created, added.owners_ended], [true, 1]);
  assert.deepEqual((await q(`select name_en, phone, client_id from app_pm_parties where id = $1`, [added.party_id]))[0],
    { name_en: 'Huda Buyer', phone: null, client_id: CLIENT3 }, 'the buyer\'s record is made without the phone Ahmed holds');
  assert.equal(await scalar(`select client_id from app_pm_parties where id = $1`, [ahmed]), null, 'Ahmed is not linked to Huda');
  const rows = await q(`select party_id, effective_from::text f, effective_to::text t from app_pm_ownership where pm_unit_id = $1 order by effective_from`, [S.sold3]);
  assert.deepEqual(rows.map((r) => [r.party_id, r.f, r.t]), [[developer, '2026-01-01', '2026-09-14'], [added.party_id, '2026-09-15', null]]);
});

await check('a buyer whose phone belongs to someone linked to another Sales client is never merged into them; no sale date starts today', async () => {
  S.sold4 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { inventory_unit_id: SOLD4, manager_user_id: U.mgr1 })).id;
  const offer = await call(U.boss, 'app_pm_sold_buyer', SOLD4);
  assert.deepEqual([offer.phone_match.linked_elsewhere, offer.sold_on, offer.from], [true, null, today]);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold4 }), 'buyer_phone_on_file');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold4, phone_match: 'same' }), 'buyer_phone_linked');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold4, phone_match: 'different', effective_from: day(2) }), 'date_future');
  const added = await call(U.boss, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: S.sold4, phone_match: 'different', effective_from: day(-3) });
  assert.equal(await scalar(`select effective_from::text from app_pm_ownership where id = $1`, [added.ownership_id]), day(-3), 'the date the user chose');
});

await check('a unit with nobody in charge is given a manager later; taking a building\'s manager away asks the same', async () => {
  const villa = await scalar(`select id from app_pm_units where label = 'Villa 9' and status = 'active' order by created_at limit 1`);
  assert.equal((await call(U.clerk, 'app_pm_unit_viewers', null, null)).you_see, false, 'the clerk is told they will not see it');
  assert.equal((await call(U.boss, 'app_pm_unit_viewers', null, null)).you_see, true);
  assert.equal((await call(U.boss, 'app_pm_unit_viewers', null, PEOPLE.agent)).manager, null, 'someone outside property management is not named');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_assign', { pm_unit_id: villa, manager_user_id: PEOPLE.agent }), 'manager_not_staff');
  assert.equal(await refusal(U.mgr2, 'app_pm_unit', villa), 'unit_not_found');
  await call(U.boss, 'app_pm_property_action', 'unit_assign', { pm_unit_id: villa, manager_user_id: U.mgr2 });
  assert.equal((await call(U.mgr2, 'app_pm_unit', villa)).id, villa, 'its new manager now sees it');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_assign', { pm_unit_id: villa, manager_user_id: null }), 'unit_no_manager');
  await call(U.boss, 'app_pm_property_action', 'unit_assign', { pm_unit_id: villa, manager_user_id: null, building_id: S.cedar });
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = 'unit_assigned'`, [villa]), 2);
  // Cedar Court's units have no manager of their own: taking its manager away needs the confirmation.
  const cedar = { id: S.cedar, name_en: 'Cedar Court', building_number: '7421', city: 'Riyadh', district: 'Al Malqa' };
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', cedar), 'unit_no_manager');
  assert.equal(await scalar(`select manager_user_id from app_pm_buildings where id = $1`, [S.cedar]), U.mgr1, 'nothing changed');
});

await check('bills stay within the approval when quotes change; Finance bills a closed repair alone, from its list; a second open bill is worded', async () => {
  const r = await repair('Fix the boiler', '800');
  const draft = await call(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id: r });
  assert.equal(draft.repeated, false, 'the accountant makes the bill without the maintenance keys');
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: r, amount: '500', scope: 'A smaller job' }), 'quote_below_billed');
  // A higher quote waits for approval; until then the draft is not posted.
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: r, amount: '900', scope: 'Boiler and valve' });
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_post', { id: draft.bill_id }), 'quote_not_approved');
  await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: r, route: 'owner', owner_party_id: S.owner4, evidence: 'Owner agreed by phone' });
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: draft.bill_id });
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_save', { supplier_party_id: S.contractor, request_id: r, amount: '50', bill_date: today,
    basis: 'unit', units: [S.apt4], description: 'Extra' }), 'bill_open_exists');
  await call(U.acct, 'app_pm_finance_action', 'bill_pay', { id: draft.bill_id, amount: '800' });
  // Finished and closed, then billed for what is left by Finance alone, from its list.
  await call(U.maint, 'app_pm_maintenance_action', 'photo_link', { id: r, item_key: 'after', file_id: await file(U.maint) });
  await call(U.maint, 'app_pm_maintenance_action', 'complete', { id: r, note: 'Boiler replaced' });
  await call(U.maint, 'app_pm_maintenance_action', 'close', { id: r });
  const row = (await call(U.acct, 'app_pm_repairs_to_bill')).find((x) => x.id === r);
  assert.deepEqual([Number(row.approved), Number(row.billed), Number(row.left), row.status], [900, 800, 100, 'closed']);
  const rest = await call(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id: r });
  assert.equal(Number(rest.amount), 100);
  assert.ok(!(await call(U.acct, 'app_pm_repairs_to_bill')).some((x) => x.id === r), 'a repair with a bill open is off the list');
  assert.equal(await refusal(U.maint, 'app_pm_repairs_to_bill'), 'permission_required');
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'bill_from_request', { id: r }), 'permission_required');
});

await check('only property staff are assigned a repair; an assignee without the keys sees the work, not the approvals, and loses it when they leave', async () => {
  const portal = uuid(430), nobody = uuid(431), keyless = uuid(432);
  for (const [n, id] of [['portal', portal], ['nobody', nobody], ['keyless', keyless]]) {
    await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, n, `${n}@example.test`, uuid(100)]);
  }
  await member(PM, portal, await role('owner_portal'));
  await member(PM, keyless, await role('member'));
  const r = await repair('Check the meter', '300');
  for (const u of [portal, nobody, keyless, PEOPLE.agent]) {
    assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, assigned_to: u }), 'assignee_not_staff', `${u} is not property staff`);
  }
  const offered = (await call(U.maint, 'app_pm_assignees')).map((p) => p.id);
  assert.ok(offered.includes(U.leasing) && offered.includes(U.maint));
  assert.ok(![portal, nobody, keyless].some((u) => offered.includes(u)), 'the picker offers the same people the database accepts');
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, assigned_to: U.leasing });
  const seen = await call(U.leasing, 'app_pm_request', r);
  assert.ok(!('office_limit' in seen), 'not the office\'s limit');
  assert.ok(seen.quotes.every((x) => !('approval_evidence' in x) && !('owner' in x) && !('approved_by_party_id' in x)), 'not who approved or how');
  assert.equal(Number(seen.quotes[0].amount), 300, 'the work and its price');
  assert.ok(!('office_limit' in (await call(U.leasing, 'app_pm_maintenance', {})).requests[0]));
  // Removed from the workspace, they no longer open it.
  await db.query(`update app_workspace_members set status = 'removed' where workspace_id = $1 and user_id = $2`, [PM, U.leasing]);
  assert.equal(await refusal(U.leasing, 'app_pm_request', r), 'permission_required');
  await db.query(`update app_workspace_members set status = 'active' where workspace_id = $1 and user_id = $2`, [PM, U.leasing]);
});

await check('request keys: never cut, so two long keys never answer each other', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Long Key Hall', request_key: 'k'.repeat(81) }), 'request_key');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Long Key Hall', request_key: 'short' }), 'request_key');
});

// ---------------------------------------------------------------- 7. corrections from review round 2
await check('a cancelled repair charges nobody: its draft bill goes with it, a posted bill stays for Finance to correct, nothing is posted after', async () => {
  const r = await repair('Replace the heater', '400');
  const draft = await call(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id: r });
  const listed = (await call(U.acct, 'app_pm_repairs_to_bill'));
  assert.ok(!listed.some((x) => x.id === r), 'with a bill open it is off the list');
  // A long reason still fits the bill's own reason.
  await call(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r, reason: 'Owner fixed it himself. '.repeat(20).slice(0, 495) });
  assert.equal(await scalar(`select status from app_pm_bills where id = $1`, [draft.bill_id]), 'cancelled', 'the draft went with the repair');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_post', { id: draft.bill_id }), 'bill_state');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_save', { supplier_party_id: S.contractor, request_id: r, amount: '10', bill_date: today,
    basis: 'unit', units: [S.apt4], description: 'Late invoice' }), 'request_state', 'no bill for a cancelled repair, however it is made');
  const kept = await scalar(`select cancel_reason from app_pm_bills where id = $1`, [draft.bill_id]);
  assert.ok(kept.startsWith('Repair cancelled: ') && kept.length > 480 && kept.length <= 500, 'cut to the bill reason\'s 500 characters');
  // A posted bill is owed already: the repair is cancelled all the same and the answer says Finance must correct it.
  const r2 = await repair('Fix the gate', '200');
  const posted = await call(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id: r2 });
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: posted.bill_id });
  const cancelled = await call(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r2, reason: 'Not needed after all' });
  assert.deepEqual([cancelled.ok, cancelled.posted_bills], [true, 1]);
  assert.equal(await scalar(`select status from app_pm_bills where id = $1`, [posted.bill_id]), 'posted', 'the posted bill stays for Finance to correct');
  // Finished work comes first on Finance's list, and says so.
  const r3 = await repair('Seal the window', '150');
  await call(U.maint, 'app_pm_maintenance_action', 'photo_link', { id: r3, item_key: 'after', file_id: await file(U.maint) });
  await call(U.maint, 'app_pm_maintenance_action', 'complete', { id: r3, note: 'Sealed' });
  const r4 = await repair('Paint the door', '120');
  const list = await call(U.acct, 'app_pm_repairs_to_bill');
  const at = (id) => list.findIndex((x) => x.id === id);
  assert.ok(at(r3) >= 0 && at(r4) >= 0 && at(r3) < at(r4), 'done work first');
  assert.deepEqual([list[at(r3)].done, list[at(r4)].done], [true, false]);
});

await check('the manager pickers and the saves agree: only property staff run a building or a unit', async () => {
  const staff = (await call(U.boss, 'app_pm_staff')).map((p) => p.id);
  assert.ok(staff.includes(U.mgr1) && staff.includes(U.leasing));
  assert.ok(!staff.includes(U.clerk), 'the clerk\'s role opens no Today page');
  assert.ok(!staff.includes(PEOPLE.agent));
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Staff Flat', manager_user_id: PEOPLE.agent }), 'manager_not_staff');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Staff Hall', manager_user_id: U.clerk }), 'manager_not_staff');
  assert.equal(await scalar(`select count(*)::int from app_pm_units where label = 'Staff Flat'`), 0);
});

await check('the buyer step names the person on file only to someone who may see them', async () => {
  // A third sold unit whose buyer's phone a person the clerk cannot see holds; the clerk adds owners here.
  const SOLD5 = uuid(905), CLIENT5 = uuid(954);
  await db.exec(`SET session_replication_role = replica`);
  await rec(SOLD5, 'units', { project_id: PROJECT, unit_code: 'CH-105', unit_number: '105', unit_status: 'sold' });
  await rec(CLIENT5, 'clients', { client_name: 'Nora Buyer', phone_number: '0556660000', client_owner: U.clerk });
  await rec(uuid(964), 'reservations', { unit_id: SOLD5, client_id: CLIENT5, reservation_status: 'sold', sold_at: '2026-10-07T08:00:00Z' });
  await db.exec(`SET session_replication_role = origin`);
  await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Hidden Tenant Name', phone: '0556660000' });
  const ownerOnly = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
    values ($1, 'test_owner_clerk', 'Owner clerk', 'Owner clerk', 'test', 61) returning id`, [PM]);
  for (const k of ['pm.ownership.manage', 'pm.properties.manage', 'pm.today.view']) {
    await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [ownerOnly, k, 'all']);
  }
  await member(PM, U.clerk, ownerOnly);
  await member(SALES, U.clerk, salesRole);
  const offer = await call(U.clerk, 'app_pm_sold_buyer', SOLD5);
  assert.deepEqual(offer.phone_match, { id: null, name: null, linked_elsewhere: false }, 'that someone has the phone, not who');
  const seen = await call(PEOPLE.owner, 'app_pm_sold_buyer', SOLD5);
  assert.equal(seen.phone_match.name, 'Hidden Tenant Name', 'someone who sees People is told who');
  assert.equal(await refusal(U.clerk, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: (await call(U.boss, 'app_pm_property_action', 'unit_save',
    { inventory_unit_id: SOLD5, manager_user_id: U.mgr1 })).id }), 'unit_not_found', 'the clerk does not see the unit itself either');
});

await check('ending the owners before a resale shortens only ownerships still open; one that ended after the sale is left as it was', async () => {
  const short = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Short Owner' })).id;
  const unit = await scalar(`select id from app_pm_units where inventory_unit_id = $1 and status = 'active'`, [uuid(905)]);
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: short, share: '100', effective_from: '2026-01-01', effective_to: day(-1) });
  const rows = async () => q(`select effective_to::text t, end_reason, ended_by from app_pm_ownership where pm_unit_id = $1`, [unit]);
  const before = await rows();
  assert.equal(await refusal(PEOPLE.owner, 'app_pm_property_action', 'buyer_owner_add', { pm_unit_id: unit, phone_match: 'different', end_current: true }), 'ownership_ends_after_sale');
  assert.deepEqual(await rows(), before, 'its end, reason and who ended it are kept');
});

// ---------------------------------------------------------------- 8. corrections from the post-release reviews (R9)
await check('R9: an edit or a move that makes a building or unit look like another needs a reason, as adding one does', async () => {
  // Bare Block takes Cedar Court's number in the same city: a likely duplicate.
  const bare = await scalar(`select id from app_pm_buildings where name_en = 'Bare Block'`);
  const edit = { id: bare, name_en: 'Bare Block', building_number: '74-21', city: 'Riyadh', district: 'Al Yasmin' };
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', edit), 'possible_duplicate');
  await call(U.boss, 'app_pm_property_action', 'building_save', { ...edit, duplicate_reason: 'The plot was renumbered by the municipality' });
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = 'changed_despite_matches'`, [bare]), 1);
  // Saving it again unchanged searches nothing.
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'building_save', edit), null);
  // A loose unit numbered 4 moved into Cedar Court, where Apartment 4 is.
  const loose = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Loose flat', unit_number: '4', manager_user_id: U.mgr1 })).id;
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_assign', { pm_unit_id: loose, building_id: S.cedar }), 'possible_duplicate');
  assert.equal(await scalar(`select building_id from app_pm_units where id = $1`, [loose]), null, 'nothing moved');
  await call(U.boss, 'app_pm_property_action', 'unit_assign', { pm_unit_id: loose, building_id: S.cedar, duplicate_reason: 'Second flat 4 on the roof' });
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = 'changed_despite_matches'`, [loose]), 1);
  // The same through an edit of the unit itself.
  const other = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Other flat', unit_number: '9', building_id: S.cedar })).id;
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { id: other, label: 'Other flat', unit_number: '4', building_id: S.cedar }), 'possible_duplicate');
});

await check('R9: every way a bill opens is checked, and Finance sees posted bills left on cancelled repairs', async () => {
  // The heater repair was cancelled with its draft bill; opening that bill again is refused.
  const heater = await scalar(`select id from app_pm_requests where title = 'Replace the heater'`);
  const cancelledBill = await scalar(`select id from app_pm_bills where request_id = $1`, [heater]);
  await assert.rejects(db.query(`update app_pm_bills set status = 'draft' where id = $1`, [cancelledBill]), /request_state/);
  // A bill written already paid above the approval is refused too.
  const gate = await scalar(`select id from app_pm_requests where title = 'Fix the gate'`);
  await assert.rejects(db.query(`insert into app_pm_bills(workspace_id, supplier_party_id, request_id, description, amount, bill_date, basis, status, paid)
    values ($1, $2, $3, 'Paid twice', 150, current_date, 'unit', 'paid', 150)`, [PM, S.contractor, gate]), /request_state|bill_over_approved|bill_open_exists/);
  // The gate's posted bill stayed with Finance when the repair was cancelled: it is listed to correct.
  const left = await call(U.acct, 'app_pm_cancelled_repair_bills');
  assert.deepEqual(left.map((b) => [b.title, Number(b.amount)]), [['Fix the gate', 200]]);
  assert.equal(await refusal(U.maint, 'app_pm_cancelled_repair_bills'), 'permission_required');
});

// ---------------------------------------------------------------- 9. part 2: routing by cost bearer, warranty, shared contractors, Legal
const SHARED = uuid(970);
await db.query(`insert into app_parties(id, kind, name_en, cr_number, status) values ($1, 'company', 'Cool Air Trading', '1010101010', 'active')`, [SHARED]);
const officeRepair = async (title, amount) => {
  const id = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title, category: 'ac', request_key: `pm-test-repair-${title.length}-${amount}` })).id;
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id, contractor_party_id: S.contractor, cost_bearer: 'office' });
  if (amount) {
    await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id, amount, scope: title });
    await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id, route: 'owner', owner_party_id: S.owner4, evidence: 'Owner agreed by phone' });
  }
  return id;
};

await check('part 2: the new keys exist and go to the Manager and the Maintenance coordinator', async () => {
  const held = await q(`select r.key, rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id = $1 and rp.permission_key in ('pm.repairs.route', 'pm.warranty.manage') order by 1, 2`, [PM]);
  assert.deepEqual(held.map((x) => `${x.key}:${x.permission_key}`), ['maintenance_coordinator:pm.repairs.route', 'maintenance_coordinator:pm.warranty.manage',
    'manager:pm.repairs.route', 'manager:pm.warranty.manage']);
  assert.equal(await scalar(`select count(*)::int from app_permission_catalog where key in ('pm.repairs.route', 'pm.warranty.manage') and label_ar <> '' and label_en <> ''`), 2);
});

await check('part 2: a repeated submit of a new repair makes one repair', async () => {
  const a = await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title: 'Dripping tap', request_key: 'pm-test-repair-key-1' });
  const b = await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title: 'Dripping tap', request_key: 'pm-test-repair-key-1' });
  assert.deepEqual([b.id, b.repeated], [a.id, true]);
  assert.equal(await scalar(`select count(*)::int from app_pm_requests where title = 'Dripping tap'`), 1);
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title: 'Dripping tap', request_key: 'pm-test-repair-key-1' }), 'request_key_used');
});

await check('part 2: a company-paid repair is sent for buying once; an owner-paid one is refused', async () => {
  const owners = await repair('Owner-paid fence', '300');
  assert.equal(await refusal(U.maint, 'app_pm_route_action', 'send_buying', { id: owners }), 'not_company_paid');
  const r = await officeRepair('Lobby lights', null);
  assert.equal(await refusal(U.leasing, 'app_pm_route_action', 'send_buying', { id: r }), 'permission_required');
  // Property approves the work before Procurement records it as approved by Property (R21-B-6).
  assert.equal(await refusal(U.maint, 'app_pm_route_action', 'send_buying', { id: r }), 'quote_not_approved');
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: r, amount: '350', scope: 'Six LED panels' });
  await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: r, route: 'owner', owner_party_id: S.owner4, evidence: 'Owner agreed by phone' });
  const first = await call(U.maint, 'app_pm_route_action', 'send_buying', { id: r, scope: 'Six LED panels for the lobby', need_by: day(10) });
  // Sent again with the same content: the same handoff (R24-B-3: anything else is a new version).
  const again = await call(U.maint, 'app_pm_route_action', 'send_buying', { id: r, scope: 'Six LED panels for the lobby', need_by: day(10) });
  assert.deepEqual([again.handoff_id, again.repeated, first.repeated], [first.handoff_id, true, false]);
  assert.equal(await scalar(`select count(*)::int from app_handoffs where source_id = $1 and type = 'pm_repair_buying'`, [r]), 1);
  const h = (await q(`select payload, status from app_handoffs where id = $1`, [first.handoff_id]))[0];
  assert.deepEqual([h.status, h.payload.repair_id, h.payload.scope, h.payload.need_by, h.payload.quote_version, h.payload.approved_cost.before_vat],
    ['open', r, 'Six LED panels for the lobby', day(10), 1, '350.00']);
  // It went one way: no cost handoff, no change of who pays, and no bill here.
  assert.equal(await refusal(U.maint, 'app_pm_route_action', 'send_cost', { id: r }), 'repair_routed');
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, cost_bearer: 'owner' }), 'repair_routed');
  // Procurement is not set up, so a colleague other than the sender records what happened outside the app.
  assert.equal(await refusal(U.maint, 'app_handoff_record_evidence', first.handoff_id, today, 'Bought by head office', null), 'evidence_by_sender');
  await call(U.boss, 'app_handoff_record_evidence', first.handoff_id, today, 'Bought by head office on PO 77', null);
  const seen = await call(U.maint, 'app_pm_request_routing', r);
  assert.deepEqual([seen.handoffs[0].status, seen.handoffs[0].answered_mode, seen.receiver_on.procurement], ['answered', 'manual', false]);
  // Recorded as done outside the app: nothing here undoes it (R21-B-2).
  assert.equal(await refusal(U.maint, 'app_pm_route_action', 'withdraw', { id: r, handoff_id: first.handoff_id, reason: 'Mistake' }), 'route_outside');
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, cost_bearer: 'owner' }), 'route_outside');
});

await check('part 2: the approved cost goes to Finance once the contractor is on the shared list', async () => {
  const r = await officeRepair('Replace the pump', '800');
  assert.equal(await refusal(U.maint, 'app_pm_route_action', 'send_cost', { id: r, includes_vat: true }), 'contractor_not_linked');
  // Only someone who may read the shared list links to it.
  assert.equal(await refusal(U.boss, 'app_pm_contractor_link', S.contractor, SHARED), 'permission_required');
  const linked = await call(PEOPLE.owner, 'app_pm_contractor_link', S.contractor, SHARED);
  assert.equal(linked.party.name_en, 'Cool Air Trading');
  // Everyone who sees the contractor sees the name it is linked to; the numbers stay with the list's readers.
  assert.deepEqual([(await call(U.boss, 'app_pm_party', S.contractor)).shared_party.name_en, (await call(U.boss, 'app_pm_party', S.contractor)).shared_party.cr_number],
    ['Cool Air Trading', undefined]);
  assert.equal((await call(PEOPLE.owner, 'app_pm_party', S.contractor)).shared_party.cr_number, '1010101010');
  assert.deepEqual([(await call(U.boss, 'app_pm_party', S.contractor)).can_link_shared, (await call(PEOPLE.owner, 'app_pm_party', S.contractor)).can_link_shared], [false, true]);
  const sent = await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r, includes_vat: true, vat_rate: '15' });
  const payload = await scalar(`select payload from app_handoffs where id = $1`, [sent.handoff_id]);
  assert.deepEqual(payload.amount, { before_vat: '695.65', vat_rate: '15.00', vat: '104.35', total: '800.00' });
  assert.deepEqual([payload.contractor_party_id, payload.repair_id, payload.quote_version], [SHARED, r, 1]);
  assert.equal((await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r, includes_vat: true })).repeated, true);
  // Finance's handoff is the bill: nothing is billed here as well.
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r }), 'cost_bearer');
  // Withdrawn by its sender with a reason, the repair may change who pays.
  assert.equal(await refusal(U.maint, 'app_pm_route_action', 'withdraw', { id: r, handoff_id: sent.handoff_id }), 'reason_required');
  await call(U.maint, 'app_pm_route_action', 'withdraw', { id: r, handoff_id: sent.handoff_id, reason: 'The owner pays after all' });
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, cost_bearer: 'owner' });
});

// Counts the groundwork's scope lookups while body runs; lists must not run them per row (docs/shared-groundwork.md).
const countingScopes = async (body) => {
  await db.exec(`ALTER FUNCTION app_private.handoff_key_scope(text, text) RENAME TO handoff_key_scope_counted;
    CREATE FUNCTION app_private.handoff_key_scope(p_kind text, p_key text) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $f$
    BEGIN
      PERFORM set_config('test.scope_calls', (coalesce(nullif(current_setting('test.scope_calls', true), ''), '0')::int + 1)::text, false);
      RETURN app_private.handoff_key_scope_counted(p_kind, p_key);
    END $f$;
    GRANT EXECUTE ON FUNCTION app_private.handoff_key_scope(text, text) TO authenticated;`);
  const lookups = async (user, fn, ...args) => {
    await db.exec(`SELECT set_config('test.scope_calls', '0', false)`);
    const out = await call(user, fn, ...args);
    return [Number(await scalar(`select current_setting('test.scope_calls', true)`)), out];
  };
  try {
    await body(lookups);
  } finally {
    await db.exec(`DROP FUNCTION app_private.handoff_key_scope(text, text);
      ALTER FUNCTION app_private.handoff_key_scope_counted(text, text) RENAME TO handoff_key_scope;`);
  }
};

await check('part 2: every cost send names its repair, so Finance keeps one live bill per repair (R17-B-6); the panels work out scopes once per call', async () => {
  const r = await officeRepair('Fix the chiller', '400');
  const quote = async (amount) => {
    await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: r, amount, scope: `Chiller, ${amount}` });
    await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id: r, route: 'owner', owner_party_id: S.owner4, evidence: 'Owner agreed by phone' });
  };
  const first = await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r });
  await quote('450');
  const second = await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r });
  assert.notEqual(second.handoff_id, first.handoff_id, 'a new approved cost is a new version');
  const sent = await q(`select source_table, source_id, source_version, status, payload->>'repair_id' as repair, (payload->>'quote_version')::int as quote
    from app_handoffs where type = 'pm_repair_cost' and source_id = $1 order by source_version`, [r]);
  assert.deepEqual(sent.map((x) => [x.source_table, x.source_id, x.repair, x.source_version, x.quote]),
    [['app_pm_requests', r, r, 1, 1], ['app_pm_requests', r, r, 2, 2]], "each version names the repair as Finance's one-bill key");
  assert.equal(sent[0].status, 'superseded');

  // Once per call: the groundwork's scope lookups do not grow with the handoffs listed.
  await countingScopes(async (lookups) => {
    const [before, panel] = await lookups(U.maint, 'app_pm_request_routing', r);
    assert.deepEqual(panel.handoffs.map((h) => [h.id, h.visible]), [[second.handoff_id, true], [first.handoff_id, true]]);
    await quote('480');
    await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r });
    const [after, more] = await lookups(U.maint, 'app_pm_request_routing', r);
    assert.equal(more.handoffs.length, 3);
    assert.equal(after, before, 'as many scope lookups with one more handoff');
    assert.ok(before > 0 && before <= 6, `three keys for each of the two repair types, once (${before})`);
  });
});

await check('part 2: a warranty repair records its claim and is never billed while the claim stands', async () => {
  const r = await repair('Cracked tile', '120');
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, cost_bearer: 'warranty' });
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r }), 'cost_bearer');
  assert.equal(await refusal(U.maint, 'app_pm_route_action', 'send_cost', { id: r }), 'not_company_paid');
  assert.equal(await refusal(U.leasing, 'app_pm_warranty_action', 'open', { id: r, against: 'developer', reference: 'AS-1' }), 'permission_required');
  assert.equal(await refusal(U.maint, 'app_pm_warranty_action', 'open', { id: r, against: 'developer' }), 'warranty_fields');
  const claim = (await call(U.maint, 'app_pm_warranty_action', 'open', { id: r, against: 'developer', reference: 'AS-2026-114', opened_on: day(-2) })).id;
  assert.equal((await call(U.maint, 'app_pm_warranty_action', 'open', { id: r, against: 'developer', reference: 'AS-2026-114' })).repeated, true);
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, cost_bearer: 'owner' }), 'warranty_claim_open');
  assert.equal(await refusal(U.maint, 'app_pm_warranty_action', 'answer', { id: r, claim_id: claim, status: 'refused' }), 'reason_required');
  await call(U.maint, 'app_pm_warranty_action', 'answer', { id: r, claim_id: claim, status: 'refused', note: 'Damage by the tenant, not covered' });
  // Refused: the cost falls to someone, and the repair takes the ordinary path.
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, cost_bearer: 'owner' });
  assert.ok((await call(U.boss, 'app_pm_maintenance_action', 'bill_from_request', { id: r })).bill_id);
  const covered = await repair('Door frame', '90');
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id: covered, cost_bearer: 'warranty' });
  const c2 = (await call(U.maint, 'app_pm_warranty_action', 'open', { id: covered, against: 'contractor', contractor_party_id: S.contractor })).id;
  await call(U.maint, 'app_pm_warranty_action', 'answer', { id: covered, claim_id: c2, status: 'accepted' });
  await call(U.maint, 'app_pm_warranty_action', 'close', { id: covered, claim_id: c2 });
  assert.equal(await scalar(`select count(*)::int from app_pm_bills where request_id = $1`, [covered]), 0, 'a warranty repair produces no bill');
  const seen = await call(U.maint, 'app_pm_request_routing', covered);
  assert.deepEqual(seen.warranty.map((w) => w.status), ['closed']);
});

await check('part 2: a tenant-paid repair is billed through the owners and charged to the tenant once', async () => {
  const tenant = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant of Apartment 4', phone: '0505550000' })).id;
  const lease = await scalar(`insert into app_pm_leases(workspace_id, pm_unit_id, number, status, starts_on, ends_on) values ($1, $2, 'L-T4', 'active', $3, $4) returning id`,
    [PM, S.apt4, day(-30), day(330)]);
  await db.query(`insert into app_pm_lease_parties(lease_id, party_id, role) values ($1, $2, 'tenant')`, [lease, tenant]);
  const r = await repair('Broken blind', '150');
  assert.equal(await refusal(U.boss, 'app_pm_maintenance_action', 'charge_tenant', { id: r }), 'not_tenant_paid');
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, cost_bearer: 'tenant' });
  assert.equal(await refusal(U.acct, 'app_pm_maintenance_action', 'charge_tenant', { id: r }), 'not_billed');
  await call(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id: r });
  assert.equal(await refusal(U.acct, 'app_pm_maintenance_action', 'charge_tenant', { id: r, amount: '151' }), 'charge_over');
  const charged = await call(U.acct, 'app_pm_maintenance_action', 'charge_tenant', { id: r });
  assert.equal(Number(charged.amount), 150);
  assert.equal((await call(U.acct, 'app_pm_maintenance_action', 'charge_tenant', { id: r })).repeated, true);
  const due = (await q(`select lease_id, kind, amount::text, posted_journal_id is not null as posted from app_pm_dues where request_id = $1`, [r]))[0];
  assert.deepEqual(due, { lease_id: lease, kind: 'service', amount: '150.00', posted: true });
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'triage', { id: r, cost_bearer: 'office' }), 'bearer_billed');
});

await check('part 2: an agreement goes to Legal; approval waits for the answer and is not made by whoever recorded it (D-2)', async () => {
  const ag = (await call(U.mgr1, 'app_pm_agreement_action', 'save', { number: 'MA-LGL-1', owner_party_id: S.owner4, starts_on: today, units: [S.apt4],
    terms: { fee_basis: 'none' } })).id;
  const detail = await call(U.boss, 'app_pm_agreement', ag);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: ag, terms_id: detail.terms[0].id });
  // The agreement's files go with it, named so Legal may open them (the groundwork's handoff files).
  const paper = await file(U.mgr1);
  await db.query(`insert into app_pm_files(workspace_id, entity, entity_id, file_id, kind, added_by) values ($1, 'agreement', $2, $3, 'contract', $4)`, [PM, ag, paper, U.mgr1]);
  const sent = await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag });
  assert.deepEqual((await q(`select file_id from app_handoff_files where handoff_id = $1`, [sent.handoff_id])).map((x) => x.file_id), [paper]);
  assert.equal((await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag })).handoff_id, sent.handoff_id, 'the same version is sent once');
  assert.equal(await refusal(U.boss, 'app_pm_agreement_action', 'activate', { id: ag }), 'legal_review_open');
  // Legal is not set up: the evidence key (pm.agreements.approve) holder records Legal's clearance.
  await call(U.boss, 'app_handoff_record_evidence', sent.handoff_id, today, 'Cleared by the lawyer by email', null);
  assert.equal(await refusal(U.boss, 'app_pm_agreement_action', 'activate', { id: ag }), 'evidence_recorder');
  await call(PEOPLE.owner, 'app_pm_agreement_action', 'activate', { id: ag });
  assert.equal(await scalar(`select status from app_pm_agreements where id = $1`, [ag]), 'active');
  const review = await call(U.mgr1, 'app_pm_agreement_review', ag);
  assert.deepEqual([review.handoffs[0].status, review.handoffs[0].answered_mode, review.receiver_on], ['answered', 'manual', false]);
  await countingScopes(async (lookups) => {
    const [n, again] = await lookups(U.mgr1, 'app_pm_agreement_review', ag);
    assert.equal(again.handoffs[0].visible, true);
    assert.ok(n > 0 && n <= 3, `three keys for the review type, once (${n})`);
  });
});

const refusalText = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message); }
};

await check('R21: cancelling a repair withdraws what still waits; what Procurement or Finance acted on is cancelled there first', async () => {
  // Stand-ins for Procurement's requests and Finance's bills: Property reads only their state, by name.
  await db.exec(`CREATE TABLE public.app_proc_requests (id uuid PRIMARY KEY, status text NOT NULL);
    CREATE TABLE public.app_fin_bills (id uuid PRIMARY KEY, status text NOT NULL);`);
  const answer = (handoff, table, target, outcome, ans) => db.query(`update app_handoffs set status = 'answered', answered_mode = 'workspace', outcome = $2,
    answer = $3, target_table = $4, target_id = $5 where id = $1`, [handoff, outcome, JSON.stringify(ans), table, target]);
  const r = await officeRepair('Fix the intercom', '200');
  const sent = await call(U.maint, 'app_pm_route_action', 'send_buying', { id: r });
  // Cancelling withdraws it, which takes the routing key.
  assert.equal(await refusal(U.mgr1, 'app_pm_maintenance_action', 'cancel', { id: r, reason: 'The tenant fixed it' }), 'route_withdraw_key');
  const done = await call(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r, reason: 'The tenant fixed it' });
  assert.deepEqual([done.withdrawn, done.outside], [1, 0]);
  assert.deepEqual(await q(`select status, reason from app_handoffs where id = $1`, [sent.handoff_id]),
    [{ status: 'withdrawn', reason: 'Repair cancelled: The tenant fixed it' }]);

  // Procurement made a request from it: the repair is not cancelled, nor its way changed, until that is cancelled there.
  const r2 = await officeRepair('Replace the gate motor', '900');
  const s2 = await call(U.maint, 'app_pm_route_action', 'send_buying', { id: r2 });
  const PR = uuid(7001);
  await db.query(`insert into app_proc_requests values ($1, 'approved')`, [PR]);
  await answer(s2.handoff_id, 'app_proc_requests', PR, 'request_created', { request_id: PR, request_number: 'PR-2026-0042' });
  for (const [fn, action, extra] of [['app_pm_maintenance_action', 'cancel', { reason: 'Not needed' }], ['app_pm_route_action', 'withdraw', { handoff_id: s2.handoff_id, reason: 'Mistake' }],
    ['app_pm_maintenance_action', 'triage', { cost_bearer: 'owner' }], ['app_pm_route_action', 'send_cost', {}]]) {
    const text = await refusalText(U.maint, fn, action, { id: r2, ...extra });
    assert.ok(text?.startsWith('route_acted_on: Procurement') && text.includes('PR-2026-0042'), `${action}: ${text}`);
  }
  assert.equal((await call(U.maint, 'app_pm_request_routing', r2)).handoffs[0].live, true);
  // Procurement cancels its request: the handoff no longer holds the repair, which is sent again or cancelled.
  await db.query(`update app_proc_requests set status = 'cancelled' where id = $1`, [PR]);
  const panel = await call(U.maint, 'app_pm_request_routing', r2);
  assert.deepEqual([panel.handoffs[0].live, panel.handoffs[0].receiver_cancelled], [false, true]);
  const again = await call(U.maint, 'app_pm_route_action', 'send_buying', { id: r2 });
  assert.deepEqual([again.repeated, await scalar(`select source_version from app_handoffs where id = $1`, [again.handoff_id])], [false, 2]);
  assert.equal((await call(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r2, reason: 'Not needed after all' })).withdrawn, 1);

  // Finance registered a bill for its cost: cancelled there first, in Finance's words.
  const r3 = await officeRepair('Fix the boiler valve', '450');
  const s3 = await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r3 });
  const BILL = uuid(7002);
  await db.query(`insert into app_fin_bills values ($1, 'registered')`, [BILL]);
  await answer(s3.handoff_id, 'app_fin_bills', BILL, 'bill_registered', { bill_id: BILL });
  assert.ok((await refusalText(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r3, reason: 'Not needed' }))?.startsWith('route_acted_on: Finance'));
  await db.query(`update app_fin_bills set status = 'cancelled' where id = $1`, [BILL]);
  assert.equal((await call(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r3, reason: 'Not needed' })).withdrawn, 0);

  // Recorded as done outside the app: the repair is cancelled and the record stays.
  const lobby = await scalar(`select id from app_pm_requests where title = 'Lobby lights'`);
  assert.equal((await call(U.maint, 'app_pm_maintenance_action', 'cancel', { id: lobby, reason: 'Done by head office' })).outside, 1);
});

await check('R21: a cost resent with the other VAT reading is a new version; the same reading is the same handoff', async () => {
  const r = await officeRepair('Fix the pump seal', '300');
  const a = await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r, includes_vat: true });
  const b = await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r, includes_vat: false });
  assert.deepEqual([b.repeated, b.handoff_id === a.handoff_id], [false, false]);
  assert.equal(await scalar(`select status from app_handoffs where id = $1`, [a.handoff_id]), 'superseded');
  assert.equal((await scalar(`select payload from app_handoffs where id = $1`, [b.handoff_id])).amount.total, '345.00');
  assert.equal((await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r, includes_vat: false })).handoff_id, b.handoff_id);
});

await check("R21: Legal's clearance covers the terms; a review Legal refused, or one withdrawn, is sent again", async () => {
  // A unit of its own: one active agreement per unit at a time.
  const unit = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Apartment 21', unit_number: '21', building_id: S.cedar })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner4, share: '100', effective_from: '2026-01-01' });
  const ag = (await call(U.mgr1, 'app_pm_agreement_action', 'save', { number: 'MA-LGL-2', owner_party_id: S.owner4, starts_on: today, units: [unit],
    terms: { fee_basis: 'none' } })).id;
  const detail = await call(U.boss, 'app_pm_agreement', ag);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: ag, terms_id: detail.terms[0].id });
  const h1 = (await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag })).handoff_id;
  assert.equal((await call(U.mgr1, 'app_pm_agreement_review', ag)).hold, 'open');
  await call(U.boss, 'app_handoff_record_evidence', h1, today, 'Cleared by the lawyer by email', null);
  let review = await call(U.mgr1, 'app_pm_agreement_review', ag);
  assert.deepEqual([review.hold, review.current, review.handoffs[0].agreement_version], [null, true, review.version]);
  // New fee terms after Legal cleared it: Legal has not seen them (R21-B-4).
  await call(U.mgr1, 'app_pm_agreement_action', 'terms_add', { id: ag, effective_from: day(30), fee_basis: 'fixed_monthly', fee_fixed: '500' });
  review = await call(U.mgr1, 'app_pm_agreement_review', ag);
  assert.deepEqual([review.hold, review.current], ['stale', false]);
  assert.equal(await refusal(PEOPLE.owner, 'app_pm_agreement_action', 'activate', { id: ag }), 'legal_review_stale');
  // Sent again on the same agreement version: the handoff's next version.
  const h2 = (await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag })).handoff_id;
  assert.notEqual(h2, h1);
  // Legal refuses to take it on (R21-B-5): activation waits until it is sent again.
  await db.query(`update app_handoffs set status = 'refused', refusal_code = 'not_ours', reason = 'Send it with the signed copy', closed_at = now() where id = $1`, [h2]);
  assert.equal((await call(U.mgr1, 'app_pm_agreement_review', ag)).hold, 'refused');
  assert.equal(await refusal(PEOPLE.owner, 'app_pm_agreement_action', 'activate', { id: ag }), 'legal_review_refused');
  const h3 = (await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag })).handoff_id;
  assert.ok(h3 !== h2 && h3 !== h1);
  // Withdrawn by its sender, and sent again: also a new handoff, not the withdrawn one.
  await call(U.mgr1, 'app_pm_agreement_review_action', 'withdraw', { id: ag, handoff_id: h3, reason: 'Wrong file' });
  const h4 = (await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag })).handoff_id;
  assert.ok(![h1, h2, h3].includes(h4));
  assert.equal((await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag })).repeated, true, 'sent once while it waits');
  await call(U.boss, 'app_handoff_record_evidence', h4, today, 'Cleared with the new fee', null);
  // Legal asked for nothing more: activated by someone other than the recorder (D-2).
  assert.equal(await refusal(U.boss, 'app_pm_agreement_action', 'activate', { id: ag }), 'evidence_recorder');
  await call(PEOPLE.owner, 'app_pm_agreement_action', 'activate', { id: ag });
  assert.equal(await scalar(`select status from app_pm_agreements where id = $1`, [ag]), 'active');
});

await check('R24: a repair Procurement ordered, or whose bill Finance approved, stays and is completed; a corrected need-by is a new version', async () => {
  const answer = (handoff, table, target, outcome, ans) => db.query(`update app_handoffs set status = 'answered', answered_mode = 'workspace', outcome = $2,
    answer = $3, target_table = $4, target_id = $5 where id = $1`, [handoff, outcome, JSON.stringify(ans), table, target]);
  // A corrected need-by day reaches Procurement as a new version (R24-B-3); the same content is the same handoff.
  const r = await officeRepair('Fix the roof drain', '700');
  const a = await call(U.maint, 'app_pm_route_action', 'send_buying', { id: r, scope: 'Roof drain', need_by: day(5) });
  assert.equal((await call(U.maint, 'app_pm_route_action', 'send_buying', { id: r, scope: 'Roof drain', need_by: day(5) })).handoff_id, a.handoff_id);
  const b = await call(U.maint, 'app_pm_route_action', 'send_buying', { id: r, scope: 'Roof drain', need_by: day(9) });
  assert.deepEqual([b.repeated, b.handoff_id === a.handoff_id], [false, false]);
  // Procurement made the request, then ordered it: the repair stays and is completed (R24-U-2).
  const PR = uuid(7101);
  await db.query(`insert into app_proc_requests values ($1, 'approved')`, [PR]);
  await answer(b.handoff_id, 'app_proc_requests', PR, 'request_created', { request_id: PR, request_number: 'PR-2026-0077' });
  assert.ok((await refusalText(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r, reason: 'Not needed' }))?.startsWith('route_acted_on: Procurement'));
  await answer(b.handoff_id, 'app_proc_requests', PR, 'ordered', { request_id: PR, request_number: 'PR-2026-0077', order_number: 'PO-2026-0031' });
  for (const [fn, action, extra] of [['app_pm_maintenance_action', 'cancel', { reason: 'Not needed' }], ['app_pm_maintenance_action', 'triage', { cost_bearer: 'owner' }],
    ['app_pm_route_action', 'withdraw', { handoff_id: b.handoff_id, reason: 'Mistake' }]]) {
    const text = await refusalText(U.maint, fn, action, { id: r, ...extra });
    assert.ok(text?.startsWith('route_committed: Procurement') && text.includes('PO-2026-0031'), `${action}: ${text}`);
  }
  const row = (await call(U.maint, 'app_pm_request_routing', r)).handoffs[0];
  assert.deepEqual([row.live, row.committed, row.receiver_cancelled], [true, true, false]);
  // Procurement cancelled its request after all: nothing is committed or held any more (R26-B-3), and
  // withdrawing it is already done (R26-B-2).
  await db.query(`update app_proc_requests set status = 'cancelled' where id = $1`, [PR]);
  const freed = (await call(U.maint, 'app_pm_request_routing', r)).handoffs[0];
  assert.deepEqual([freed.live, freed.committed, freed.receiver_cancelled], [false, false, true]);
  const settled = await call(U.maint, 'app_pm_route_action', 'withdraw', { id: r, handoff_id: b.handoff_id, reason: 'Nothing left' });
  assert.deepEqual([settled.settled, settled.status], [true, 'answered']);

  // Finance's bill: cancelled there while it is not approved; once approved, the repair stays.
  const r2 = await officeRepair('Fix the roof hatch', '650');
  const s2 = await call(U.maint, 'app_pm_route_action', 'send_cost', { id: r2 });
  const BILL = uuid(7102);
  await db.query(`insert into app_fin_bills values ($1, 'ready')`, [BILL]);
  await answer(s2.handoff_id, 'app_fin_bills', BILL, 'bill_registered', { bill_id: BILL });
  assert.ok((await refusalText(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r2, reason: 'Not needed' }))?.startsWith('route_acted_on: Finance'));
  await db.exec(`ALTER TABLE app_fin_bills ADD COLUMN IF NOT EXISTS bill_number text`);
  await db.query(`update app_fin_bills set status = 'approved', bill_number = 'INV-2026-77' where id = $1`, [BILL]);
  const approvedText = await refusalText(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r2, reason: 'Not needed' });
  assert.ok(approvedText?.startsWith('route_committed: Finance') && approvedText.includes('INV-2026-77'), approvedText ?? 'no refusal');
  assert.equal((await call(U.maint, 'app_pm_request_routing', r2)).handoffs[0].committed, true);
});

await check('R24: a review Legal refused never covers, so it is sent again even after the new terms are rejected; the terms go with it', async () => {
  const unit = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Apartment 22', unit_number: '22', building_id: S.cedar })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner4, share: '100', effective_from: '2026-01-01' });
  const ag = (await call(U.mgr1, 'app_pm_agreement_action', 'save', { number: 'MA-LGL-3', owner_party_id: S.owner4, starts_on: today, units: [unit],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '7.5', can_collect_rent: true, repair_limit: '1500' } })).id;
  const first = (await call(U.boss, 'app_pm_agreement', ag)).terms[0].id;
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: ag, terms_id: first });
  const h1 = (await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag })).handoff_id;
  const payload = await scalar(`select payload from app_handoffs where id = $1`, [h1]);
  assert.deepEqual([payload.terms_id, payload.terms.fee_basis, Number(payload.terms.fee_percent), payload.terms.can_collect_rent, Number(payload.terms.repair_limit)],
    [first, 'percent_of_collected', 7.5, true, 1500], 'Legal sees the terms it clears (R24-B-5)');
  // Legal's request shows the payload's note: the same terms in words, Arabic then English, with no names.
  assert.ok(payload.note.includes('رسوم 7.5٪ من الإيجار المحصّل') && payload.note.includes('تحصيل الإيجار: نعم'), payload.note);
  assert.ok(payload.note.includes('fee 7.5% of rent collected; may collect rent: yes; may sign leases: no; repair approval limit: 1,500.00 SAR'), payload.note);
  assert.ok(!payload.note.includes('Owner of Apartment 4'));
  // Each line keeps its own direction where Legal shows it (R26-U-6).
  const [arLine, enLine] = payload.note.split(String.fromCharCode(10));
  assert.deepEqual([arLine.endsWith(String.fromCharCode(0x200f)), enLine.endsWith(String.fromCharCode(0x200e))], [true, true]);
  await call(U.boss, 'app_handoff_record_evidence', h1, today, 'Cleared by the lawyer', null);
  // New terms (stale), sent again, refused by Legal, and the new terms rejected: the agreement is as Legal cleared it, but the latest review is refused.
  const added = (await call(U.mgr1, 'app_pm_agreement_action', 'terms_add', { id: ag, effective_from: day(30), fee_basis: 'fixed_monthly', fee_fixed: '400' })).id;
  const h2 = (await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag })).handoff_id;
  await db.query(`update app_handoffs set status = 'refused', refusal_code = 'not_ours', reason = 'Wrong owner', closed_at = now() where id = $1`, [h2]);
  await call(U.boss, 'app_pm_agreement_action', 'terms_reject', { id: ag, terms_id: added, reason: 'Fee stays as it was' });
  const review = await call(U.mgr1, 'app_pm_agreement_review', ag);
  assert.deepEqual([review.hold, review.current], ['refused', false]);
  const h3 = await call(U.mgr1, 'app_pm_agreement_review_action', 'send', { id: ag });
  assert.ok(![h1, h2].includes(h3.handoff_id) && h3.repeated === false, 'a new review, not the one Legal cleared before');
  assert.equal((await call(U.mgr1, 'app_pm_agreement_review', ag)).hold, 'open');
});

await check('R24: the supplier bill takes the repair\'s contractor when the quote names none', async () => {
  const id = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title: 'Fix the letterbox', category: 'other' })).id;
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id, cost_bearer: 'owner' });
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id, amount: '90', scope: 'Letterbox' });
  await call(U.boss, 'app_pm_maintenance_action', 'quote_approve', { id, route: 'owner', owner_party_id: S.owner4, evidence: 'Owner agreed by phone' });
  assert.equal(await scalar(`select contractor_party_id from app_pm_quotes where request_id = $1 and status = 'approved'`, [id]), null);
  assert.equal(await refusal(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id }), 'contractor_not_found');
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id, contractor_party_id: S.contractor });
  const bill = await call(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id });
  assert.equal(await scalar(`select supplier_party_id from app_pm_bills where id = $1`, [bill.bill_id]), S.contractor);
});

await check('part 2 (R13): a posted bill on a cancelled repair is corrected by reversing its entry, and leaves the list', async () => {
  const gate = await scalar(`select b.id from app_pm_bills b join app_pm_requests r on r.id = b.request_id where r.title = 'Fix the gate' and b.status = 'posted'`);
  const posted = await scalar(`select journal_id from app_pm_bills where id = $1`, [gate]);
  assert.equal(await refusal(U.maint, 'app_pm_bill_correct', gate, 'Reversed'), 'permission_required');
  assert.equal(await refusal(U.acct, 'app_pm_bill_correct', gate, '  a '), 'reason_required');
  const done = await call(U.acct, 'app_pm_bill_correct', gate, 'The gate work was cancelled, nothing is owed');
  assert.deepEqual([done.repeated, (await call(U.acct, 'app_pm_bill_correct', gate, 'again')).repeated], [false, true]);
  // The bill's own entry is reversed: line for line, debit for credit.
  const rev = (await q(`select source, reverses_id from app_pm_journals where id = $1`, [done.journal_id]))[0];
  assert.deepEqual(rev, { source: 'reversal', reverses_id: posted });
  assert.equal(await scalar(`select sum(debit - credit)::text from app_pm_journal_lines where journal_id in ($1, $2) and account = 'supplier_payable'`, [posted, done.journal_id]), '0.00');
  const listed = await call(U.acct, 'app_pm_cancelled_repair_bills');
  assert.equal(listed.filter((x) => !x.corrected_at).length, 0, 'nothing is left to correct');
  assert.equal(listed.find((x) => x.id === gate).correction_journal_id, done.journal_id);
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_pay', { id: gate, amount: '200', reference: 'TRF-1' }), 'bill_corrected');
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = 'bill_corrected'`, [gate]), 1);
  // A bill partly paid before the repair was cancelled is not corrected here.
  const r = await repair('Replace the lock', '100');
  const part = await call(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id: r });
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: part.bill_id });
  await call(U.acct, 'app_pm_finance_action', 'bill_pay', { id: part.bill_id, amount: '40', reference: 'TRF-2' });
  await call(U.maint, 'app_pm_maintenance_action', 'cancel', { id: r, reason: 'Owner changed the lock himself' });
  assert.equal(await refusal(U.acct, 'app_pm_bill_correct', part.bill_id, 'Not owed'), 'bill_partly_paid');
  // A bill on a repair that was not cancelled is paid as usual, not corrected here.
  const live = await repair('Paint the rail', '60');
  const open = await call(U.acct, 'app_pm_maintenance_action', 'bill_from_request', { id: live });
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: open.bill_id });
  assert.equal(await refusal(U.acct, 'app_pm_bill_correct', open.bill_id, 'Wrong bill'), 'bill_not_correctable');
});

await check('part 2 (R13): finished work is reopened, with its reason, before it takes a new quote', async () => {
  const r = await repair('Seal the skylight', '90');
  await call(U.maint, 'app_pm_maintenance_action', 'photo_link', { id: r, item_key: 'after', file_id: await file(U.maint) });
  await call(U.maint, 'app_pm_maintenance_action', 'complete', { id: r, note: 'Sealed' });
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: r, amount: '120', scope: 'More sealant' }), 'request_state');
  await call(U.maint, 'app_pm_maintenance_action', 'reopen', { id: r, reason: 'Still leaking' });
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: r, amount: '120', scope: 'More sealant' });
});

await check('what stayed as it was: imports and keyless saves, and the old refusals in their old order', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', {}), 'unit_identity');
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Bad', area: '-3' }), 'unit_facts');
  assert.equal(await refusal(U.leasing, 'app_pm_property_action', 'building_save', { name_en: 'X' }), 'permission_required');
  assert.ok((await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Apartment 5', unit_number: '5', building_id: S.cedar })).id);
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { inventory_unit_id: SOLD, building_id: S.cedar }), 'unit_duplicate');
  // An import keeps its own path: a unit with nobody in charge and a name already in use are
  // imported as before (its source keys stop repeats).
  const preview = await call(U.boss, 'app_pm_import_preview', 'fixture.csv', [{ key: 'row-1', unit_label: 'Villa 9', owner_name: 'Imported Owner', owner_phone: '0507770000', owner_share: '100' }]);
  await call(U.boss, 'app_pm_import_apply', preview.id);
  assert.equal(await scalar(`select count(*)::int from app_pm_units where label = 'Villa 9'`), 2);
  assert.equal(await scalar(`select count(*)::int from app_pm_request_keys where actor_id = $1`, [U.boss]), 6, 'one kept answer per keyed request');
});

// ---------------------------------------------------------------- quote first (owner decision 7 Dec 2026)
await load('_pm_repair_quote_first.sql');
await check('quote first: work is done only with an approved quote, or with the office\'s reason why none was needed', async () => {
  const bare = async (title) => {
    const id = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.apt4, title, category: 'ac' })).id;
    await call(U.maint, 'app_pm_maintenance_action', 'triage', { id, contractor_party_id: S.contractor, cost_bearer: 'owner' });
    await call(U.maint, 'app_pm_maintenance_action', 'photo_link', { id, item_key: 'after', file_id: await file(U.maint) });
    return id;
  };
  const r = await bare('Tighten the door hinge');
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'complete', { id: r, note: 'Tightened' }), 'quote_required', 'no quote, no reason: not done');
  assert.equal(await refusal(U.maint, 'app_pm_request_no_quote', r, '  '), 'reason_required', 'the reason is required');
  assert.equal(await refusal(U.leasing, 'app_pm_request_no_quote', r, 'Small job'), 'permission_required', 'the office decides it');
  const seen = await call(U.maint, 'app_pm_request_no_quote', r, 'Five-minute job by our own handyman');
  assert.equal(seen.no_quote_reason, 'Five-minute job by our own handyman');
  const logged = await q(`select reason, details->>'reason' as said from app_pm_log where entity_id = $1 and action = 'request_no_quote'`, [r]);
  assert.deepEqual(logged.map((x) => [x.reason, x.said]), [['Five-minute job by our own handyman', 'Five-minute job by our own handyman']], 'the reason is in the history');
  await call(U.maint, 'app_pm_maintenance_action', 'complete', { id: r, note: 'Tightened' });
  assert.equal(await scalar(`select status from app_pm_requests where id = $1`, [r]), 'completed');
  assert.equal(await refusal(U.maint, 'app_pm_request_no_quote', r, 'Late'), 'request_state', 'not after the work is done');
  // With an approved quote the work is done as before, and "no quote needed" no longer applies.
  const quoted = await repair('Replace the tap washer', '60');
  assert.equal(await refusal(U.maint, 'app_pm_request_no_quote', quoted, 'Small job'), 'quote_exists');
  await call(U.maint, 'app_pm_maintenance_action', 'photo_link', { id: quoted, item_key: 'after', file_id: await file(U.maint) });
  await call(U.maint, 'app_pm_maintenance_action', 'complete', { id: quoted, note: 'Washer replaced' });
  // A rejected quote is not a quote: still not done without a reason.
  const rejected = await bare('Check the water heater');
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: rejected, amount: '300', scope: 'Heater check' });
  await call(U.boss, 'app_pm_maintenance_action', 'quote_reject', { id: rejected, reason: 'Too much for a check' });
  assert.equal(await refusal(U.maint, 'app_pm_maintenance_action', 'complete', { id: rejected, note: 'Checked' }), 'quote_required');
});

console.log(`\n${passed} pm fixes checks passed`);
