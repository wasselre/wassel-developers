// Local PGlite checks for the shared unit (migration 20261218300000_shared_unit.sql, docs/shared-unit.md,
// owner-approved rules research/shared-unit/APPROVED-RULES.md). Every rule of section 3 has its check,
// on the real Sales chain (reservations, deals, transfers) and the real Property Management chain.
// Synthetic data only; nothing is sent anywhere.
// Run with: node scripts/test-shared-unit-database.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { bootLeadToKeys, FEATURE, load, U } from './lib/lead-to-keys-database.mjs';

const db = await bootLeadToKeys();
for (const file of FEATURE) if (existsSync('supabase/migrations/' + file)) await load(db, file);
await load(db, '_workspace_kinds.sql');
// The WhatsApp assistant's two functions PM's leasing migration patches; that chain is not loaded here.
await db.exec(`
  CREATE FUNCTION app_private.wa_agent_block(p_phone text, p_chat text, p_at timestamptz, p_a boolean, p_b boolean) RETURNS text LANGUAGE plpgsql AS $f$
  DECLARE c record; BEGIN
 IF c.status='paused' THEN RETURN 'paused'; END IF;
  RETURN NULL; END $f$;
  CREATE FUNCTION app_private.wa_agent_followup_tick(p_n integer) RETURNS integer LANGUAGE plpgsql AS $f$
  DECLARE why text; BEGIN IF why IN ('human','paused','opted_out','reply_cap') THEN RETURN 1; END IF; RETURN 0; END $f$;`);
for (const s of ['_property_management_foundations.sql', '_property_management_portfolio.sql', '_property_management_leasing.sql',
  '_property_management_money.sql', '_property_management_maintenance.sql', '_property_management_ejar_portals.sql']) await load(db, s);
// What the real chain has and this one does not, as the Finance checks add it.
await db.exec(`
  CREATE OR REPLACE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $f$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $f$;
  CREATE TABLE IF NOT EXISTS public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN IF NOT EXISTS confidentiality text, ADD COLUMN IF NOT EXISTS document_type text;`);
for (const name of readdirSync('supabase/migrations').filter((n) => n.includes('_shared_groundwork')).sort()) await load(db, name.slice(14));
for (const s of ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql']) await load(db, s);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };

// What the roles held before this feature, to prove nobody's access changes.
const grantsBefore = await q(`select role_id, permission_key, scope from app_workspace_role_permissions order by 1, 2`);
await load(db, '20261218300000_shared_unit.sql');

const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const PM = await scalar(`select id from app_workspaces where kind='property'`);
const role = async (ws, key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [ws, key]);
await as(U.owner);
const access = async (ws, action, payload) => scalar('select public.app_access_save($1,$2,$3)', [ws, action, JSON.stringify(payload)]);
await access(SALES, 'member_save', { user_id: U.manager, role_ids: [await role(SALES, 'manager')] });
await access(SALES, 'member_save', { user_id: U.yusuf, role_ids: [await role(SALES, 'agent')] });
await access(SALES, 'member_save', { user_id: U.nora, role_ids: [await role(SALES, 'agent')] });
await access(PM, 'member_save', { user_id: U.lead, role_ids: [await role(PM, 'leasing_agent')] });
await reset();
await q(`update app_capacity set per_day = 1000`);

const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const insert = async (name, d, id = crypto.randomUUID()) => {
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(d)]);
  return id;
};
let phoneSeq = 0;
const nextPhone = () => '05514' + String(10000 + ++phoneSeq);
const client = async (owner) => insert('clients', { client_name: 'Synthetic buyer ' + (phoneSeq + 1), phone_number: nextPhone(), initial_action: 'none', client_owner: owner });
const inv = async (user, action, unit, tx, payload = {}) => asUser(user, () => scalar('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx ?? null, JSON.stringify(payload)]));
const generate = async (user, unitId, clientId) => {
  const price = (await data(unitId)).total_price;
  return asUser(user, () => scalar('select public.app_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), unitId, JSON.stringify({
    client_id: clientId, sales_rep: user, agreed_price: price, reservation_amount: 999, reservation_days: 30, payment_status: 'pending',
    document_fields: { client_id_number: '1000000001', client_phone: '0551234567' } }), JSON.stringify({ type: 'doc', content: [] })]));
};
const deal = async (user, action, tx, payload = {}) => asUser(user, () => scalar('select public.app_deal_action($1,$2,$3)', [action, tx, JSON.stringify(payload)]));
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');
{
  const f = await asUser(U.manager, () => scalar('select public.app_reservation_form_get()'));
  await asUser(U.manager, () => scalar('select public.app_reservation_form_save($1,$2)', [JSON.stringify({ ...f.form, title: 'Synthetic reservation form',
    terms: ['Synthetic term'], bank: { name: 'Synthetic bank', account_name: 'Synthetic developer', iban: 'SA' + '0'.repeat(22) }, fee: 999, days: 30,
    signatory: { name: 'Synthetic Signatory', title: 'Manager' }, signature_image: PNG }), f.version]));
}
const DEV = await insert('developers', { name: 'Synthetic Developer Co' }).catch(async () => {
  await q(`insert into models(name) values('developers') on conflict do nothing`);
  return insert('developers', { name: 'Synthetic Developer Co' });
});
const PJ = await insert('all_projects', { project_name: 'Synthetic shared project', developer: DEV });
let unitSeq = 0;
const PLAN = { plan: 'Ten sixty thirty', down: 10, before_handover: 60, on_handover: 30, after_handover: 0 };
const mkUnit = async (extra = {}) => insert('units', { project_id: PJ, unit_number: 'S' + (++unitSeq), total_price: 900000, unit_status: 'available', unit_type: 'شقة', payment_plans: [PLAN], ...extra });
const file = async (tx, owner, mime = 'application/pdf') => {
  const id = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,$2,$3,$4,$5)`, [id, mime, tx, owner, 'synthetic/' + id]);
  return id;
};
/** A request sent and signed; `paid` adds the payment receipt (a firm commitment). */
const request = async (unit, { owner = U.yusuf, paid = true } = {}) => {
  const c = await client(owner);
  const tx = (await generate(owner, unit, c)).transaction_id;
  await inv(owner, 'mark_reservation_sent', unit, tx, { channel: 'other' });
  await inv(owner, 'attach_reservation_file', unit, tx, { kind: 'signed_document', file_id: await file(tx, owner) });
  if (paid) await inv(owner, 'attach_reservation_file', unit, tx, { kind: 'payment_evidence', file_id: await file(tx, owner, 'image/jpeg') });
  return { c, tx, owner, unit };
};
const setData = async (id, patch) => {
  await db.exec(`select set_config('app.inventory_action','on',false)`);
  try { await q('update records set data = data || $2::jsonb where id = $1', [id, JSON.stringify(patch)]); }
  finally { await db.exec(`select set_config('app.inventory_action','off',false)`); }
};
const parts = async (unit, view = 'inventory', user = U.owner) => asUser(user, () => scalar('select public.app_unit_parts($1,null,$2)', [unit, view]));
const offers = async (user, unit, sale, rent, withTenant = false, reason = null) =>
  asUser(user, () => scalar('select public.app_unit_offers_set($1,$2,$3,$4,$5)', [unit, sale, rent, withTenant, reason]));
const pmUnitOf = async (unit) => scalar(`select id from app_pm_units where inventory_unit_id=$1 and status='active'`, [unit]);
let leaseSeq = 0;
/** A lease on the PM unit, written as PM's own steps write it (straight to the table, so the triggers decide). */
const lease = async (pmUnit, status, { ends = '2027-03-31', starts = '2026-04-01' } = {}) => scalar(
  `insert into app_pm_leases(workspace_id, pm_unit_id, number, status, starts_on, ends_on) values($1,$2,$3,$4,$5,$6) returning id`,
  [PM, pmUnit, 'L-SU-' + (++leaseSeq), status, starts, ends]);
const code = async (promise) => { try { await promise; return null; } catch (e) { await reset(); return String(e.message).split(':')[0]; } };

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('ok ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label + '\n  ' + e.message, e.where ?? ''); await reset(); process.exitCode = 1; }
}

// ================================================================ migration and access
await test('migration: nobody loses access, and each new key goes exactly to the roles that held the access it follows', async () => {
  const after = await q(`select role_id, permission_key, scope from app_workspace_role_permissions order by 1, 2`);
  const key = (r) => `${r.role_id}|${r.permission_key}|${r.scope}`;
  const afterSet = new Set(after.map(key));
  for (const r of grantsBefore) assert.ok(afterSet.has(key(r)), 'kept ' + key(r));
  const NEW = { 'projects.unit_parts_view': 'projects.view', 'projects.units_offer': 'projects.edit', 'projects.units_block': 'projects.edit',
    'deals.unit_parts_view': 'deals.view', 'deals.management_offer': 'deals.view', 'pm.unit_parts.view': 'pm.properties.view' };
  const added = after.filter((r) => !grantsBefore.some((b) => key(b) === key(r)));
  for (const r of added) assert.ok(NEW[r.permission_key], 'only the new keys are added: ' + r.permission_key);
  for (const [k, from] of Object.entries(NEW)) {
    const holders = new Set(grantsBefore.filter((r) => r.permission_key === from).map((r) => r.role_id));
    const got = new Set(after.filter((r) => r.permission_key === k).map((r) => r.role_id));
    assert.deepEqual([...got].sort(), [...holders].sort(), k + ' follows ' + from);
  }
  for (const k of Object.keys(NEW)) assert.ok(await scalar('select label_ar from app_permission_catalog where key=$1', [k]), k + ' has an Arabic label');
});

await test('migration: old fields stay as they were and read as the parts', async () => {
  const unit = await mkUnit();
  await setData(unit, { unit_status: 'requested_reservation' });
  const p = await parts(unit);
  assert.equal(p.sale.state, 'reservation_requested');
  assert.equal(p.sale.legacy_status, 'requested_reservation');
  assert.equal((await data(unit)).unit_status, 'requested_reservation', 'the inventory status is not rewritten');
  assert.equal(p.rent.state, 'not_for_rent');
  assert.equal(p.condition.state, 'ready');
  assert.equal(p.owner.kind, 'developer');
  assert.equal(p.owner.developer.name, 'Synthetic Developer Co');
});

// ================================================================ the owner chooses
await test('3.1 the owner chooses per unit: for sale, for rent or both, under its own permission, and logged', async () => {
  const unit = await mkUnit();
  let p = await parts(unit);
  assert.deepEqual([p.offers.for_sale, p.offers.for_rent], [true, false], 'a developer unit is for sale until chosen otherwise');
  assert.equal(await code(offers(U.nora, unit, true, true)), 'permission_required');
  p = await offers(U.owner, unit, true, true);
  assert.equal(p.sale.state, 'available');
  assert.equal(p.rent.state, 'available', 'both offers can be open at once');
  assert.ok(await pmUnitOf(unit), 'renting puts the unit in Property Management, its facts still in Inventory');
  p = await offers(U.owner, unit, false, true, false, 'Owner keeps it to rent');
  assert.equal(p.sale.state, 'not_for_sale');
  const ev = await q(`select kind, before, after, reason, actor_id from app_unit_events where unit_id=$1 and kind='offers_changed' order by id`, [unit]);
  assert.equal(ev.length, 2);
  assert.equal(ev[1].reason, 'Owner keeps it to rent');
  assert.equal(ev[1].actor_id, U.owner);
  assert.equal(await code(generate(U.yusuf, unit, await client(U.yusuf))), 'unit_not_for_sale');
});

// ================================================================ first firm commitment wins
await test('3.2 a paid reservation closes the rent offer; a lease cannot then be signed', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  const r = await request(unit, { paid: true });
  const p = await parts(unit);
  assert.equal(p.rent.state, 'not_for_rent');
  assert.equal(p.rent.closed_by, 'paid_reservation');
  assert.equal(await code(lease(pmu, 'approved')), 'unit_committed_to_sale');
  assert.ok(await lease(pmu, 'draft'), 'a lease draft is not a commitment');
  await inv(U.yusuf, 'confirm_reservation', unit, r.tx);
  assert.equal((await parts(unit)).rent.closed_by, 'reserved');
});

await test('3.2 an inquiry or an unpaid request closes nothing; the signed lease then wins over it', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  const r = await request(unit, { paid: false });
  assert.equal((await parts(unit)).rent.state, 'available', 'an unpaid request does not close the rent offer');
  await lease(pmu, 'approved', { ends: '2027-03-31' });
  const p = await parts(unit);
  assert.equal(p.rent.state, 'leased');
  assert.equal(p.rent.until, '2027-03-31');
  assert.equal(await code(inv(U.yusuf, 'attach_reservation_file', unit, r.tx, { kind: 'payment_evidence', file_id: await file(r.tx, U.yusuf, 'image/jpeg') })), 'unit_leased');
  assert.equal(await code(generate(U.nora, unit, await client(U.nora))), 'unit_leased');
});

await test('3.2 a cancelled reservation reopens the other offer', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const r = await request(unit, { paid: true });
  await inv(U.yusuf, 'confirm_reservation', unit, r.tx);
  assert.equal((await parts(unit)).rent.state, 'not_for_rent');
  await inv(U.manager, 'cancel_reservation', unit, r.tx, { reason: 'Client withdrew', refund_amount: 0 }).catch(async () =>
    inv(U.owner, 'cancel_reservation', unit, r.tx, { reason: 'Client withdrew', refund_amount: 0 }));
  assert.equal((await data(r.tx)).reservation_status, 'cancelled');
  const p = await parts(unit);
  assert.equal(p.rent.state, 'available');
  assert.equal(p.sale.state, 'available');
  assert.ok(await lease(await pmUnitOf(unit), 'approved'), 'a lease can be signed again');
});

await test('3.2 two commitments at once: the reservation and the lease serialise on one unit lock', async () => {
  const src = await scalar(`select pg_get_functiondef('app_private.unit_sale_gate(uuid,text)'::regprocedure)`);
  const rent = await scalar(`select pg_get_functiondef('app_private.unit_rent_gate(uuid)'::regprocedure)`);
  assert.match(src, /unit_commit_lock\(p_unit\)/);
  assert.match(rent, /unit_commit_lock\(inv\)/);
});

// ================================================================ the sale moves ownership
let T = {};
await test('3.3 at transfer the buyer becomes the owner, the unit leaves the developer\'s offers, and the buyer is asked about management', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const r = await request(unit, { paid: true });
  await inv(U.yusuf, 'confirm_reservation', unit, r.tx);
  await deal(U.yusuf, 'set_method', r.tx, { payment_method: 'cash' });
  await deal(U.yusuf, 'transfer_step', r.tx, { status: 'completed', deed_number: 'D-SU-1', date: '2026-12-01' });
  const p = await parts(unit, 'sales');
  assert.equal(p.sale.state, 'transferred');
  assert.equal(p.owner.kind, 'buyer');
  assert.equal(p.owner.client_id, r.c);
  assert.deepEqual([p.offers.for_sale, p.offers.for_rent], [false, false]);
  assert.equal(p.rent.state, 'not_for_rent', 'the unit leaves the developer\'s stock for rent');
  assert.equal(p.management.buyer_question.answer, null, 'the question waits for an answer');
  const ev = await q(`select before, after from app_unit_events where unit_id=$1 and kind='owner_changed'`, [unit]);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].before.kind, 'developer');
  assert.equal(ev[0].after.since, '2026-12-01');
  assert.equal(await code(offers(U.owner, unit, true, false)), 'unit_transferred');
  assert.equal(await code(offers(U.owner, unit, false, false)), 'unit_transferred', 'after the transfer renting is the owner\'s, through PM');
  T = { unit, r };
});

await test('3.3 «هل يرغب المشتري أن ندير وحدته؟» yes makes the owner and a draft management agreement in PM, once', async () => {
  const transfer = await scalar(`select transfer_id from app_unit_management_offers where unit_id=$1`, [T.unit]);
  assert.equal(await code(asUser(U.outsider, () => scalar('select public.app_unit_management_offer($1,$2)', [transfer, 'yes']))), 'permission_required');
  const out = await asUser(U.yusuf, () => scalar('select public.app_unit_management_offer($1,$2)', [transfer, 'yes']));
  assert.ok(out.agreement_id);
  const agr = await q(`select a.status, a.owner_party_id, p.client_id from app_pm_agreements a join app_pm_parties p on p.id=a.owner_party_id where a.id=$1`, [out.agreement_id]);
  assert.equal(agr[0].status, 'draft', 'PM approves it as any agreement');
  assert.equal(agr[0].client_id, T.r.c, 'the owner is the same person as the Sales buyer');
  const own = await q(`select share::int, effective_from::text from app_pm_ownership where pm_unit_id=$1 and party_id=$2`, [out.pm_unit_id, out.party_id]);
  assert.deepEqual(own, [{ share: 100, effective_from: '2026-12-01' }]);
  const p = await parts(T.unit, 'property', U.owner);
  assert.equal(p.management.pending, true);
  assert.equal(p.offers.for_rent, true, 'the new owner\'s managed unit is for rent');
  assert.equal(await code(asUser(U.yusuf, () => scalar('select public.app_unit_management_offer($1,$2)', [transfer, 'no']))), 'already_answered');
  const roles = await asUser(U.owner, () => scalar('select public.app_person_roles($1,$2)', ['client', T.r.c]));
  assert.ok(roles.roles.includes('buyer') && roles.roles.includes('owner'), 'a buyer becomes an owner: ' + roles.roles);
});

await test('3.3 a no is recorded and makes nothing in PM', async () => {
  const unit = await mkUnit();
  const r = await request(unit, { paid: true });
  await inv(U.yusuf, 'confirm_reservation', unit, r.tx);
  await deal(U.yusuf, 'set_method', r.tx, { payment_method: 'cash' });
  await deal(U.yusuf, 'transfer_step', r.tx, { status: 'completed', deed_number: 'D-SU-2' });
  const transfer = await scalar(`select transfer_id from app_unit_management_offers where unit_id=$1`, [unit]);
  const out = await asUser(U.yusuf, () => scalar('select public.app_unit_management_offer($1,$2,$3)', [transfer, 'no', 'Lives in it himself']));
  assert.equal(out.answer, 'no');
  assert.equal(await pmUnitOf(unit), null);
  assert.equal(await scalar(`select reason from app_unit_events where unit_id=$1 and kind='management_offer_answered'`, [unit]), 'Lives in it himself');
});

// ================================================================ sale with a tenant
await test('3.4 a leased unit can still be sold: Sales sees «مؤجرة حتى …», the lease carries over and rent from the transfer goes to the buyer', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  const landlord = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en) values($1,'organisation','Synthetic Developer Co') returning id`, [PM]);
  await q(`insert into app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from) values($1,$2,$3,100,'2026-01-01')`, [PM, pmu, landlord]);
  const leaseId = await lease(pmu, 'active', { ends: '2027-03-31' });
  let p = await parts(unit, 'sales');
  assert.equal(p.sale.state, 'not_for_sale');
  assert.equal(p.sale.closed_by, 'leased', 'the signed lease closed the sale offer');
  assert.equal(p.owner.kind, 'managed_landlord');
  assert.equal(await code(generate(U.yusuf, unit, await client(U.yusuf))), 'unit_leased');
  p = await offers(U.owner, unit, true, true, true, 'Owner sells with the tenant');
  assert.equal(p.sale.state, 'available');
  assert.equal(p.sale.with_tenant, true);
  assert.equal(p.rent.state, 'leased');
  assert.equal(p.rent.until, '2027-03-31', 'Sales sees the lease end');
  const r = await request(unit, { paid: true });
  await inv(U.yusuf, 'confirm_reservation', unit, r.tx);
  await deal(U.yusuf, 'set_method', r.tx, { payment_method: 'cash' });
  await deal(U.yusuf, 'transfer_step', r.tx, { status: 'completed', deed_number: 'D-SU-3', date: '2026-12-10' });
  assert.equal(await scalar(`select status from app_pm_leases where id=$1`, [leaseId]), 'active', 'the lease carries over unchanged');
  const owners = await q(`select p.client_id, o.share::int, o.effective_from::text, o.effective_to::text from app_pm_ownership o join app_pm_parties p on p.id=o.party_id
    where o.pm_unit_id=$1 order by o.effective_from`, [pmu]);
  assert.deepEqual(owners, [{ client_id: null, share: 100, effective_from: '2026-01-01', effective_to: '2026-12-09' },
    { client_id: r.c, share: 100, effective_from: '2026-12-10', effective_to: null }], 'rent from the transfer date belongs to the buyer');
  const carried = await q(`select details from app_unit_events where unit_id=$1 and kind='lease_carried_over'`, [unit]);
  assert.equal(carried[0].details.lease_id, leaseId);
  assert.equal(carried[0].details.rent_to_buyer_from, '2026-12-10');
  p = await parts(unit, 'property');
  assert.equal(p.owner.kind, 'buyer');
  assert.equal(p.rent.state, 'leased');
});

// ================================================================ maintenance pauses both offers
await test('3.5 maintenance or "not usable" pauses both offers until the unit is ready again', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  await q(`update app_pm_units set readiness='repair' where id=$1`, [pmu]);
  let p = await parts(unit);
  assert.equal(p.condition.state, 'under_maintenance');
  assert.equal(p.sale.paused, true);
  assert.equal(p.rent.paused, true);
  assert.equal(await code(generate(U.yusuf, unit, await client(U.yusuf))), 'unit_paused');
  assert.equal(await code(lease(pmu, 'approved')), 'unit_paused');
  await q(`update app_pm_units set readiness='blocked' where id=$1`, [pmu]);
  assert.equal((await parts(unit)).condition.state, 'not_usable');
  await q(`update app_pm_units set readiness='ready' where id=$1`, [pmu]);
  const req = await scalar(`insert into app_pm_requests(workspace_id, pm_unit_id, source, title, blocks_letting) values($1,$2,'staff','Water leak',true) returning id`, [PM, pmu]);
  assert.equal((await parts(unit)).condition.state, 'under_maintenance', 'an open repair that stops letting pauses too');
  await q(`update app_pm_requests set status='completed' where id=$1`, [req]);
  p = await parts(unit);
  assert.equal(p.condition.state, 'ready');
  assert.equal(p.sale.paused, false);
  assert.ok((await generate(U.yusuf, unit, await client(U.yusuf))).transaction_id, 'ready again: the sale takes requests');
});

// ================================================================ price changes feed Marketing
await test('3.6 a price change is an event Marketing\'s outdated-materials warnings read', async () => {
  const unit = await mkUnit();
  const since = await scalar('select now()');
  await setData(unit, { total_price: 950000 });
  await setData(unit, { unit_number: 'renamed' });
  await offers(U.owner, unit, true, true);
  await q(`update app_pm_units set asking_rent=60000 where id=$1`, [await pmUnitOf(unit)]).catch(() => null);
  const changes = await asUser(U.owner, () => scalar('select public.app_unit_price_changes($1,$2)', [since, PJ]));
  const sale = changes.filter((c) => c.unit_id === unit && c.kind === 'price_changed');
  assert.equal(sale.length, 1, 'only the price, not other edits');
  assert.equal(sale[0].before.total_price, 900000);
  assert.equal(sale[0].after.total_price, 950000);
  assert.equal(sale[0].project_id, PJ);
  assert.equal(await code(asUser('00000000-0000-4000-8000-000000009999', () => scalar('select public.app_unit_price_changes($1)', [since]))), 'sign_in_required');
});

// ================================================================ blocking
await test('2 blocking is the one manual action: its own permission, a reason, and logged', async () => {
  const unit = await mkUnit();
  await q(`delete from app_workspace_role_permissions where permission_key='projects.units_block'`);
  const inventoryWs = await scalar(`select id from app_workspaces where kind='inventory'`);
  const editor = await role(inventoryWs, 'manager');
  assert.ok(editor, 'the inventory workspace has its manager role');
  if (editor) await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values($1,'projects.edit','all') on conflict do nothing`, [editor]);
  if (editor) await asUser(U.owner, () => access(inventoryWs, 'member_save', { user_id: U.service, role_ids: [editor] }));
  if (editor) assert.equal(await code(inv(U.service, 'block', unit, null, { notes: 'Owner hold' })), 'Approved administrator access required', 'projects.edit alone no longer blocks');
  assert.match(String(await code(inv(U.owner, 'block', unit, null, {}))), /reason/);
  await inv(U.owner, 'block', unit, null, { notes: 'Held for the owner\'s family' });
  const p = await parts(unit);
  assert.equal(p.hold.blocked, true);
  assert.equal(p.hold.reason, 'Held for the owner\'s family');
  assert.equal(await scalar(`select count(*)::int from app_inventory_events where unit_id=$1 and action='block'`, [unit]), 1);
});

// ================================================================ people and inquiries
await test('4 one person record: a Sales client who rents is the same person, with the tenant and buyer roles from their records', async () => {
  const c = await client(U.yusuf);
  const routed = await asUser(U.owner, () => scalar('select public.app_inquiry_route($1,$2,$3,$4)', ['rent', JSON.stringify({ client_id: c }), null, 'sales']));
  assert.equal(routed.route, 'property');
  const party = await q(`select client_id from app_pm_parties where id=$1`, [routed.party_id]);
  assert.equal(party[0].client_id, c, 'the PM person is linked to the Sales client');
  const again = await asUser(U.owner, () => scalar('select public.app_inquiry_route($1,$2,$3,$4)', ['rent', JSON.stringify({ client_id: c }), null, 'sales']));
  assert.equal(again.enquiry_id, routed.enquiry_id, 'an open enquiry is reused, not doubled');
  assert.equal(again.person_id, routed.person_id);
  const links = await q(`select kind from app_person_links where person_id=$1 order by kind`, [routed.person_id]);
  assert.deepEqual(links.map((l) => l.kind), ['client', 'pm_party']);
  const roles = await asUser(U.owner, () => scalar('select public.app_person_roles($1,$2)', ['client', c]));
  assert.deepEqual(roles.roles, []);
  const pmu = await scalar(`select id from app_pm_units limit 1`);
  const l = await scalar(`insert into app_pm_leases(workspace_id, pm_unit_id, number, status, imported) values($1,$2,'L-SU-T','active',true) returning id`, [PM, pmu]);
  await q(`insert into app_pm_lease_parties(lease_id, party_id, role) values($1,$2,'tenant')`, [l, routed.party_id]);
  assert.ok((await asUser(U.owner, () => scalar('select public.app_person_roles($1,$2)', ['client', c]))).roles.includes('tenant'));
  assert.ok(await scalar(`select count(*)::int from app_person_links where kind='developer' and ref_id=$1`, [DEV]), 'the developer is a record of the same kind');
});

await test('5 inquiries: buying goes to Sales, renting to PM «التأجير والعقود», on the same person; the agent uses the same route', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const phone = '0551999001';
  await db.exec('SET ROLE service_role');
  const rent = await scalar('select public.app_inquiry_route_agent($1,$2,$3)', ['rent', JSON.stringify({ name: 'Synthetic renter', phone }), unit]);
  await reset();
  assert.equal(rent.route, 'property');
  const enq = await q(`select source, pm_unit_id, status from app_pm_enquiries where id=$1`, [rent.enquiry_id]);
  assert.deepEqual(enq[0], { source: 'whatsapp', pm_unit_id: await pmUnitOf(unit), status: 'new' });
  const buy = await asUser(U.yusuf, () => scalar('select public.app_inquiry_route($1,$2,$3,$4)', ['buy', JSON.stringify({ phone }), unit, 'phone']));
  assert.equal(buy.route, 'sales');
  assert.equal(await code(asUser(U.yusuf, () => scalar('select public.app_inquiry_route($1,$2)', ['rent', JSON.stringify({ name: 'x', phone })]))), 'permission_required');
  assert.ok(await asUser(U.lead, () => scalar('select public.app_inquiry_route($1,$2)', ['rent', JSON.stringify({ name: 'Synthetic renter', phone })])), 'a leasing agent routes renting');
  assert.equal(await code(asUser(U.yusuf, () => scalar('select public.app_inquiry_route_agent($1,$2)', ['rent', JSON.stringify({ name: 'x' })]))), 'permission denied for function app_inquiry_route_agent');
  assert.equal(await scalar(`select count(*)::int from app_unit_events where unit_id=$1 and kind='inquiry_routed'`, [unit]), 2);
});

// ================================================================ the strip's access
await test('6 the strip is read under each workspace\'s own key; a rent part shows in Sales and PM alike', async () => {
  const unit = await mkUnit();
  const held = await q(`delete from app_workspace_role_permissions where permission_key='projects.unit_parts_view' returning role_id, permission_key, scope`);
  assert.equal(await code(parts(unit, 'inventory', U.outsider)), 'permission_required', 'without the key the line is refused');
  for (const r of held) await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values($1,$2,$3)`, [r.role_id, r.permission_key, r.scope]);
  assert.ok(await parts(unit, 'inventory', U.outsider), 'with it, as before');
  assert.equal(await code(parts(unit, 'property', U.yusuf)), 'permission_required');
  const p = await parts(unit, 'sales', U.yusuf);
  assert.equal(p.sale.state, 'available');
  assert.equal(p.can.offers, false);
  assert.equal(await code(parts(unit, 'property', U.owner)), 'permission_required', 'a unit not in PM has no PM line');
  await offers(U.owner, unit, true, true);
  assert.equal((await parts(unit, 'property', U.owner)).rent.state, 'available');
});

// ================================================================ after the round-1 reviews (15 Dec)
const sellAndTransfer = async (unit, deed, date = '2026-12-01') => {
  const r = await request(unit, { paid: true });
  await inv(U.yusuf, 'confirm_reservation', unit, r.tx);
  await deal(U.yusuf, 'set_method', r.tx, { payment_method: 'cash' });
  await deal(U.yusuf, 'transfer_step', r.tx, { status: 'completed', deed_number: deed, date });
  return r;
};

await test('3.3 after the buyer\'s yes the unit is theirs to let: PM signs a new lease and the strip shows it leased', async () => {
  const unit = await mkUnit();
  await sellAndTransfer(unit, 'D-SU-R1');
  const transfer = await scalar(`select transfer_id from app_unit_management_offers where unit_id=$1`, [unit]);
  const out = await asUser(U.yusuf, () => scalar('select public.app_unit_management_offer($1,$2)', [transfer, 'yes']));
  let p = await parts(unit, 'property');
  assert.equal(p.rent.state, 'available', 'the finished sale holds nothing back: ' + JSON.stringify(p.rent));
  await lease(out.pm_unit_id, 'approved');
  p = await parts(unit, 'property');
  assert.equal(p.rent.state, 'leased');
  assert.equal(p.sale.state, 'transferred');
});

await test('3.3 a buyer who said no at the deed can still ask PM later: PM\'s agreement with them offers the unit for rent', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  await sellAndTransfer(unit, 'D-SU-R4');
  const transfer = await scalar(`select transfer_id from app_unit_management_offers where unit_id=$1`, [unit]);
  await asUser(U.yusuf, () => scalar('select public.app_unit_management_offer($1,$2)', [transfer, 'no']));
  assert.equal(await code(lease(pmu, 'approved')), 'unit_not_for_rent', 'no agreement yet: not offered');
  const buyer = await scalar(`select party_id from app_pm_ownership where pm_unit_id=$1 and effective_to is null`, [pmu]);
  assert.ok(buyer, 'the transfer made the buyer the PM owner');
  const ma = await scalar(`insert into app_pm_agreements(workspace_id, number, owner_party_id, starts_on) values($1,'MA-SU-LATER',$2,'2026-12-20') returning id`, [PM, buyer]);
  await q(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values($1,$2)`, [ma, pmu]);
  assert.equal((await parts(unit, 'property')).rent.state, 'available');
  assert.ok(await lease(pmu, 'approved'), 'six months later PM lets it');
});

await test('3.3 a unit sold before this change, its buyer already a PM owner, still takes a new tenant', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, false, true);
  const pmu = await pmUnitOf(unit);
  const buyer = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en) values($1,'person','Synthetic earlier buyer') returning id`, [PM]);
  await q(`insert into app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from) values($1,$2,$3,100,'2025-06-01')`, [PM, pmu, buyer]);
  await setData(unit, { unit_status: 'sold' });
  assert.ok(await lease(pmu, 'approved'), 'the lease is approved');
  assert.equal((await parts(unit, 'property')).rent.state, 'leased');
  const other = await mkUnit();
  await offers(U.owner, other, true, true);
  await setData(other, { unit_status: 'sold' });
  assert.equal(await code(lease(await pmUnitOf(other), 'approved')), 'unit_committed_to_sale', 'sold with no owner handed over yet still holds');
});

await test('3.2 a sold unit not yet handed over stays committed while the developer is still its PM owner', async () => {
  // Today «sell» completes the transfer itself: the buyer owns it, and renting waits for the buyer's choice.
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  const dev = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en) values($1,'person','Synthetic developer owner') returning id`, [PM]);
  await q(`insert into app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from) values($1,$2,$3,100,'2026-01-01')`, [PM, pmu, dev]);
  const r = await request(unit, { paid: true });
  await inv(U.yusuf, 'confirm_reservation', unit, r.tx);
  await deal(U.yusuf, 'set_method', r.tx, { payment_method: 'cash' });
  await inv(U.owner, 'sell', unit, r.tx, { deed_number: 'D-SU-R5' });
  assert.notEqual(await scalar(`select party_id from app_pm_ownership where pm_unit_id=$1 and effective_to is null`, [pmu]), dev, 'the developer no longer owns it');
  assert.equal(await code(lease(pmu, 'approved')), 'unit_not_for_rent', 'the buyer has not offered it for rent');
  // Older data: sold with no transfer record, the developer still PM's owner. The sale still holds.
  const old = await mkUnit();
  await offers(U.owner, old, true, true);
  const opm = await pmUnitOf(old);
  await q(`insert into app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from) values($1,$2,$3,100,'2026-01-01')`, [PM, opm, dev]);
  const o = await request(old, { paid: true });
  await inv(U.yusuf, 'confirm_reservation', old, o.tx);
  // Written as older data was, around today's sale guards.
  await db.exec(`set session_replication_role = replica`);
  try {
    await q(`update records set data = data || '{"reservation_status":"sold","sold_at":"2026-11-01T09:00:00Z"}'::jsonb where id=$1`, [o.tx]);
    await q(`update records set data = data || '{"unit_status":"sold"}'::jsonb where id=$1`, [old]);
  } finally { await db.exec(`set session_replication_role = origin`); }
  assert.equal(await code(lease(opm, 'approved')), 'unit_committed_to_sale', 'the seller as owner is not the buyer');
  assert.equal((await parts(old, 'property')).rent.closed_by, 'sold');
});

await test('3.3 the seller\'s management of the unit ends the day before the transfer; the buyer\'s agreement can then start', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  const seller = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en) values($1,'organisation','Synthetic seller') returning id`, [PM]);
  await q(`insert into app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from) values($1,$2,$3,100,'2026-01-01')`, [PM, pmu, seller]);
  const ma = await scalar(`insert into app_pm_agreements(workspace_id, number, owner_party_id, status, starts_on) values($1,'MA-SU-1',$2,'active','2026-01-01') returning id`, [PM, seller]);
  await q(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values($1,$2)`, [ma, pmu]);
  const r = await sellAndTransfer(unit, 'D-SU-R2', '2026-12-05');
  const ended = await q(`select status, ends_on::text from app_pm_agreements where id=$1`, [ma]);
  assert.deepEqual(ended[0], { status: 'ended', ends_on: '2026-12-04' });
  assert.equal(await scalar(`select count(*)::int from app_unit_events where unit_id=$1 and kind='agreement_ended_at_sale'`, [unit]), 1);
  const transfer = await scalar(`select transfer_id from app_unit_management_offers where unit_id=$1`, [unit]);
  const out = await asUser(U.yusuf, () => scalar('select public.app_unit_management_offer($1,$2)', [transfer, 'yes']));
  const p = await parts(unit, 'property');
  assert.equal(p.management.agreement.id, out.agreement_id, 'the strip shows the buyer\'s agreement, not the seller\'s');
  assert.equal(p.management.pending, true);
  assert.ok(r.c);
});

await test('3.3 the transfer ends only the seller\'s agreement, never one PM already made with the new owner', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  const seller = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en) values($1,'organisation','Synthetic seller two') returning id`, [PM]);
  const owner = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en) values($1,'person','Synthetic new owner') returning id`, [PM]);
  await q(`insert into app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from, effective_to) values($1,$2,$3,100,'2026-01-01','2026-12-05')`, [PM, pmu, seller]);
  await q(`insert into app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from) values($1,$2,$3,100,'2026-12-06')`, [PM, pmu, owner]);
  const sellerMa = await scalar(`insert into app_pm_agreements(workspace_id, number, owner_party_id, status, starts_on) values($1,'MA-SU-S2',$2,'active','2026-01-01') returning id`, [PM, seller]);
  const ownerMa = await scalar(`insert into app_pm_agreements(workspace_id, number, owner_party_id, status, starts_on) values($1,'MA-SU-O2',$2,'active','2026-12-06') returning id`, [PM, owner]);
  // Two units each, so the seller's would be flagged; the owner's must not be touched at all.
  await q(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values($1,$2)`, [sellerMa, pmu]);
  await q(`update app_pm_agreements set ends_on = '2026-12-05' where id=$1`, [sellerMa]);
  await q(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values($1,$2)`, [ownerMa, pmu]);
  await sellAndTransfer(unit, 'D-SU-R6', '2026-12-06');
  assert.equal(await scalar(`select status from app_pm_agreements where id=$1`, [ownerMa]), 'active', 'the new owner\'s agreement stays');
  assert.equal(await scalar(`select count(*)::int from app_unit_events where unit_id=$1 and kind in ('agreement_ended_at_sale','agreement_needs_split') and details->>'agreement_id'=$2`, [unit, ownerMa]), 0);
});

await test('3.3 while PM confirms who the buyer is, the seller\'s shared agreement does not offer the sold unit for rent', async () => {
  const unit = await mkUnit(); const other = await mkUnit();
  await offers(U.owner, unit, true, true); await offers(U.owner, other, true, true);
  const pmu = await pmUnitOf(unit), pmo = await pmUnitOf(other);
  const seller = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en) values($1,'organisation','Synthetic seller three') returning id`, [PM]);
  for (const u of [pmu, pmo]) await q(`insert into app_pm_ownership(workspace_id, pm_unit_id, party_id, share, effective_from) values($1,$2,$3,100,'2026-01-01')`, [PM, u, seller]);
  const ma = await scalar(`insert into app_pm_agreements(workspace_id, number, owner_party_id, status, starts_on) values($1,'MA-SU-S3',$2,'active','2026-01-01') returning id`, [PM, seller]);
  await q(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values($1,$2), ($1,$3)`, [ma, pmu, pmo]);
  const c = await client(U.yusuf); const c2 = await client(U.yusuf);
  const phone = await scalar(`select data->>'phone_number' from records where id=$1`, [c]);
  await q(`insert into app_pm_parties(workspace_id, kind, name_en, phone, client_id) values($1,'person','Synthetic other client',app_private.pm_phone_of($2),$3)`, [PM, phone, c2]);
  const tx = (await generate(U.yusuf, unit, c)).transaction_id;
  await inv(U.yusuf, 'mark_reservation_sent', unit, tx, { channel: 'other' });
  await inv(U.yusuf, 'attach_reservation_file', unit, tx, { kind: 'signed_document', file_id: await file(tx, U.yusuf) });
  await inv(U.yusuf, 'attach_reservation_file', unit, tx, { kind: 'payment_evidence', file_id: await file(tx, U.yusuf, 'image/jpeg') });
  await inv(U.yusuf, 'confirm_reservation', unit, tx);
  await deal(U.yusuf, 'set_method', tx, { payment_method: 'cash' });
  await deal(U.yusuf, 'transfer_step', tx, { status: 'completed', deed_number: 'D-SU-R7', date: '2026-12-03' });
  assert.equal(await scalar(`select details->>'pm_ownership' from app_unit_events where unit_id=$1 and kind='owner_changed'`, [unit]), 'needs_pm_confirmation');
  assert.equal(await scalar(`select status from app_pm_agreements where id=$1`, [ma]), 'active', 'shared: flagged, not ended');
  assert.equal(await code(lease(pmu, 'approved')), 'unit_not_for_rent', 'the seller\'s agreement is not the buyer\'s authority');
});

await test('4 the buyer\'s phone already in PM is the same person: no second record at the transfer', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const c = await client(U.yusuf);
  const phone = await scalar(`select data->>'phone_number' from records where id=$1`, [c]);
  const existing = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en, phone) values($1,'person','Synthetic same person',app_private.pm_phone_of($2)) returning id`, [PM, phone]);
  const tx = (await generate(U.yusuf, unit, c)).transaction_id;
  await inv(U.yusuf, 'mark_reservation_sent', unit, tx, { channel: 'other' });
  await inv(U.yusuf, 'attach_reservation_file', unit, tx, { kind: 'signed_document', file_id: await file(tx, U.yusuf) });
  await inv(U.yusuf, 'attach_reservation_file', unit, tx, { kind: 'payment_evidence', file_id: await file(tx, U.yusuf, 'image/jpeg') });
  await inv(U.yusuf, 'confirm_reservation', unit, tx);
  await deal(U.yusuf, 'set_method', tx, { payment_method: 'cash' });
  await deal(U.yusuf, 'transfer_step', tx, { status: 'completed', deed_number: 'D-SU-R3', date: '2026-12-02' });
  assert.equal(await scalar(`select client_id from app_pm_parties where id=$1`, [existing]), c, 'the PM person is linked to the buyer');
  assert.equal(await scalar(`select count(*)::int from app_pm_parties where client_id=$1`, [c]), 1, 'one PM record for the buyer');
  assert.equal(await scalar(`select count(*)::int from app_pm_ownership where pm_unit_id=$1 and party_id=$2`, [await pmUnitOf(unit), existing]), 1);
});

await test('4 two person records found to be one merge into the earlier, keeping every link', async () => {
  const c = await client(U.yusuf);
  const phone = await scalar(`select data->>'phone_number' from records where id=$1`, [c]);
  const party = await scalar(`insert into app_pm_parties(workspace_id, kind, name_en, phone) values($1,'person','Synthetic tenant first',app_private.pm_phone_of($2)) returning id`, [PM, phone]);
  const first = await scalar(`select app_private.person_of('pm_party',$1,'Synthetic tenant first',$2)`, [party, phone]);
  const routed = await asUser(U.owner, () => scalar('select public.app_inquiry_route($1,$2,$3,$4)', ['rent', JSON.stringify({ client_id: c }), null, 'sales']));
  assert.equal(routed.party_id, party, 'the PM person with the phone is reused');
  const people = await q(`select distinct person_id from app_person_links where (kind='client' and ref_id=$1) or (kind='pm_party' and ref_id=$2)`, [c, party]);
  assert.deepEqual(people.map((x) => x.person_id), [first], 'the client and the PM person are one person, the earlier one');
  assert.equal(routed.person_id, first, 'the inquiry answers with the person that stayed');
});

await test('3.2 a paid reservation already won: a repair or an untick afterwards does not stop its confirmation', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const r = await request(unit, { paid: true });
  await q(`update app_pm_units set readiness='repair' where id=$1`, [await pmUnitOf(unit)]);
  await inv(U.yusuf, 'confirm_reservation', unit, r.tx);
  assert.equal(await scalar(`select data->>'reservation_status' from records where id=$1`, [r.tx]), 'confirmed');
  await q(`update app_pm_units set readiness='ready' where id=$1`, [await pmUnitOf(unit)]);
});

await test('2 a blocked unit pauses the rent offer as well as the sale', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  await inv(U.owner, 'block', unit, null, { notes: 'Held for the owner' });
  assert.equal(await code(lease(await pmUnitOf(unit), 'approved')), 'unit_blocked');
});

await test('the unit history keeps no hold on the unit: a unit with events can still be deleted, its history stays', async () => {
  const unit = await mkUnit();
  await setData(unit, { total_price: 910000 });
  const before = await scalar(`select count(*)::int from app_unit_events where unit_id=$1`, [unit]);
  assert.ok(before >= 1);
  await db.exec(`select set_config('app.inventory_action','on',false)`);
  try { await q(`delete from records where id=$1`, [unit]); } finally { await db.exec(`select set_config('app.inventory_action','off',false)`); }
  assert.equal(await scalar(`select count(*)::int from app_unit_events where unit_id=$1`, [unit]), before);
});

await test('6 the PM line reads only the unit whose access it checked', async () => {
  const a = await mkUnit(); const b = await mkUnit();
  await offers(U.owner, a, true, true); await offers(U.owner, b, true, true);
  const pa = await pmUnitOf(a), pb = await pmUnitOf(b);
  assert.equal(await code(asUser(U.owner, () => scalar('select public.app_unit_parts($1,$2,$3)', [a, pb, 'property']))), 'unit_not_found');
  assert.ok(await asUser(U.owner, () => scalar('select public.app_unit_parts($1,$2,$3)', [a, pa, 'property'])));
  assert.equal(await code(asUser(U.owner, () => scalar('select public.app_inquiry_route($1,$2,$3)', ['buy', JSON.stringify({ name: 'x' }), crypto.randomUUID()]))), 'unit_not_found');
});

// ---------------------------------------------------------------- «تحويل لفريق التأجير» (20261218800000)
const routeGrantsBefore = await q(`select role_id, permission_key, scope from app_workspace_role_permissions order by 1, 2`);
// The module switch is from the plans chain, not loaded here: a stand-in that the property check can turn off.
const hasModuleOn = await scalar(`select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname='module_on'`);
if (!hasModuleOn) await db.exec(`CREATE FUNCTION app_private.module_on(p text) RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT coalesce(current_setting('test.module_off', true), '') <> p $f$;`);
// The record grants are from the model-grants chain, not loaded here: the same rule for chats (Sales
// conversations.view: all, or the linked client in scope), as 20261102100100 has it.
if (!(await scalar(`select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname='record_allowed'`)))
  await db.exec(`CREATE FUNCTION app_private.record_allowed(p_action text, p_model text, p_id uuid, p_data jsonb, p_creator uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $f$
    DECLARE s text := app_private.can('sales', 'conversations.view'); cid uuid := app_private.lz_uuid(p_data->>'client_link');
    BEGIN
      IF app_private.is_system_owner() OR s = 'all' THEN RETURN true; END IF;
      RETURN p_model = 'chats' AND s <> 'none' AND cid IS NOT NULL AND app_private.sales_client_scope(cid, 'conversations.view');
    END $f$;`);
await load(db, '20261218800000_route_to_leasing.sql');
const toLeasing = (user, from, ref, name = null, note = null) =>
  asUser(user, () => scalar('select public.app_inquiry_route_to_leasing($1,$2,$3,$4)', [from, ref, name, note]));

await test('5 the leasing key goes only to the Sales roles that answer chats or edit clients; nobody else changes', async () => {
  const after = await q(`select role_id, permission_key, scope from app_workspace_role_permissions order by 1, 2`);
  const key = (r) => r.role_id + '|' + r.permission_key;
  const added = after.filter((r) => !routeGrantsBefore.some((b) => key(b) === key(r)));
  for (const r of added) assert.equal(r.permission_key, 'clients.route_rent');
  assert.equal(after.length - added.length, routeGrantsBefore.length, 'no grant removed');
  const holders = new Set((await q(`select p.role_id from app_workspace_role_permissions p join app_workspace_roles r on r.id=p.role_id
     join app_workspaces w on w.id=r.workspace_id and w.kind='sales' where p.permission_key in ('conversations.send','clients.edit')`, [])).map((r) => r.role_id));
  assert.deepEqual([...new Set(added.map((r) => r.role_id))].sort(), [...holders].sort());
  assert.ok(await scalar(`select label_ar from app_permission_catalog where key='clients.route_rent'`));
});

await test('5 a Sales agent sends their own client to «التأجير والعقود»: one enquiry, reused, on the same person', async () => {
  const c = await client(U.yusuf);
  const first = await toLeasing(U.yusuf, 'client', c, null, 'Two-bedroom flat to rent');
  assert.equal(first.route, 'property');
  assert.ok(first.enquiry_id);
  assert.equal(first.reused, false);
  assert.deepEqual(Object.keys(first).sort(), ['enquiry_id', 'reused', 'route'], 'no client or person id goes back');
  assert.ok(await scalar(`select next_step_at <= now() from app_pm_enquiries where id=$1`, [first.enquiry_id]), 'due now: it shows in «استفسارات حان موعدها»');
  const person = await scalar(`select person_id from app_person_links where kind='client' and ref_id=$1`, [c]);
  assert.ok(person);
  assert.equal(await scalar(`select client_id from app_pm_enquiries where id=$1`, [first.enquiry_id]), c);
  assert.equal(await scalar(`select source from app_pm_enquiries where id=$1`, [first.enquiry_id]), 'sales');
  await q(`update app_pm_enquiries set next_step_at = now() + interval '3 days' where id=$1`, [first.enquiry_id]);
  const again = await toLeasing(U.yusuf, 'client', c, null, 'Now wants three bedrooms');
  assert.equal(again.enquiry_id, first.enquiry_id, 'an open enquiry is reused');
  assert.equal(again.reused, true);
  const notes = await scalar(`select notes from app_pm_enquiries where id=$1`, [first.enquiry_id]);
  assert.ok(notes.includes('Two-bedroom flat to rent') && notes.includes('Now wants three bedrooms'), 'the new note is added');
  assert.ok(await scalar(`select next_step_at <= now() from app_pm_enquiries where id=$1`, [first.enquiry_id]), 'due again');
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id=$1 and action='enquiry_routed_again'`, [first.enquiry_id]), 1);
  assert.equal(await scalar(`select person_id from app_person_links where kind='client' and ref_id=$1`, [c]), person);
});

await test('5 refused: another agent\'s client, a person without the key, a company without Property Management', async () => {
  const c = await client(U.yusuf);
  assert.equal(await code(toLeasing(U.nora, 'client', c)), 'client_out_of_scope');
  assert.equal(await code(toLeasing(U.lead, 'client', c)), 'permission_required', 'the PM leasing agent has no Sales key');
  assert.equal(await code(toLeasing(U.yusuf, 'client', crypto.randomUUID())), 'client_out_of_scope');
  assert.equal(await code(toLeasing(U.yusuf, 'nowhere', c)), 'from_invalid');
  const noPhone = await insert('clients', { client_name: 'Synthetic client without phone', initial_action: 'none', client_owner: U.yusuf });
  assert.equal(await code(toLeasing(U.yusuf, 'client', noPhone)), 'no_phone');
  if (!hasModuleOn) {
    await db.exec(`select set_config('test.module_off','property',false)`);
    try { assert.equal(await code(toLeasing(U.yusuf, 'client', c)), 'no_property_workspace'); }
    finally { await db.exec(`select set_config('test.module_off','',false)`); }
  }
  assert.equal(await scalar(`select count(*)::int from app_pm_enquiries where client_id=$1`, [c]), 0, 'nothing was opened');
});

await test('5 from a chat with no client: the chat\'s number and the name given; a chat the person cannot open is refused', async () => {
  const mine = await client(U.yusuf);
  const phone = nextPhone();
  const chat = await insert('chats', { wid: '966' + phone.slice(1) + '@c.us', phone, name: 'Synthetic chat renter', client_link: null });
  assert.equal(await code(toLeasing(U.yusuf, 'chat', chat, '')), 'chat_not_found', 'an unlinked chat is the manager\'s, not the agent\'s');
  const routed = await toLeasing(U.manager, 'chat', chat, 'Synthetic renter', 'Looking for a villa');
  assert.equal(routed.route, 'property');
  assert.equal(await scalar(`select source from app_pm_enquiries where id=$1`, [routed.enquiry_id]), 'whatsapp');
  assert.equal(await scalar(`select p.phone from app_pm_parties p join app_pm_enquiries e on e.party_id=p.id where e.id=$1`, [routed.enquiry_id]), await scalar(`select app_private.pm_phone_of($1)`, [phone]));
  // The agent's own client's chat: the client goes along.
  const own = await insert('chats', { wid: '9665' + String(Date.now()).slice(-8) + '@c.us', client_link: mine });
  const viaChat = await toLeasing(U.yusuf, 'chat', own);
  assert.equal(await scalar(`select client_id from app_pm_enquiries where id=$1`, [viaChat.enquiry_id]), mine);
  assert.equal(await code(toLeasing(U.nora, 'chat', own)), 'chat_not_found');
  // A hidden-number chat whose client has no phone either: nothing to call.
  const bare = await insert('clients', { client_name: 'Synthetic client no phone two', initial_action: 'none', client_owner: U.yusuf });
  const lid = await insert('chats', { wid: '12345678901234@lid', client_link: bare });
  assert.equal(await code(toLeasing(U.yusuf, 'chat', lid)), 'no_phone');
  // Full notes keep the newest words.
  await q(`update app_pm_enquiries set notes = repeat('x', 1990) where id=$1`, [viaChat.enquiry_id]);
  await toLeasing(U.yusuf, 'chat', own, null, 'Newest request');
  assert.ok((await scalar(`select notes from app_pm_enquiries where id=$1`, [viaChat.enquiry_id])).endsWith('Newest request'));
});

// ---------------------------------------------------------------- the handoff in Sales' activity (20261219500000)
if (!(await scalar(`select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname='can_see_client'`)))
  await db.exec(`CREATE FUNCTION app_private.can_see_client(p_client uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, public, app_private, pg_temp AS $f$ SELECT coalesce(app_private.sales_client_scope(p_client, 'clients.view'), false) $f$;`);
await load(db, '20261219500000_route_to_leasing_timeline.sql');
const handoffs = (user, c) => asUser(user, () => scalar('select public.app_client_leasing_handoffs($1)', [c]));

await test('6 the client\'s activity says «حُوّل لفريق التأجير»: who, when, the note, and a repeat; only for those who see the client', async () => {
  const c = await client(U.yusuf);
  const first = await toLeasing(U.yusuf, 'client', c, null, 'Wants a flat near the metro');
  await toLeasing(U.yusuf, 'client', c);
  const list = await handoffs(U.yusuf, c);
  assert.equal(list.length, 2);
  const [latest, earliest] = list;
  assert.equal(earliest.by, U.yusuf);
  assert.equal(earliest.source, 'client');
  assert.equal(earliest.note, 'Wants a flat near the metro');
  assert.equal(earliest.reused, false);
  assert.equal(latest.reused, true);
  assert.equal(latest.note, null);
  assert.ok(Date.parse(earliest.at) <= Date.parse(latest.at));
  assert.equal(await scalar(`select enquiry_id from app_client_leasing_handoffs where id=$1`, [earliest.id]), first.enquiry_id);
  await assert.rejects(handoffs(U.nora, c), /Permission required/, 'another agent does not read it');
  // From the client's chat: recorded on the client, as a chat.
  const own = await insert('chats', { wid: '9665' + String(Date.now()).slice(-8) + '@c.us', client_link: c });
  await toLeasing(U.yusuf, 'chat', own, null, 'From the chat');
  assert.equal((await handoffs(U.yusuf, c))[0].source, 'chat');
  // A chat with no client records nothing on any client.
  const before = await scalar(`select count(*)::int from app_client_leasing_handoffs`);
  const phone = nextPhone();
  const loose = await insert('chats', { wid: '966' + phone.slice(1) + '@c.us', phone, name: 'Synthetic loose chat', client_link: null });
  await toLeasing(U.manager, 'chat', loose, 'Synthetic loose renter');
  assert.equal(await scalar(`select count(*)::int from app_client_leasing_handoffs`), before);
  // Refused routes leave nothing.
  assert.equal(await code(toLeasing(U.nora, 'client', c)), 'client_out_of_scope');
  assert.equal(await scalar(`select count(*)::int from app_client_leasing_handoffs`), before);
});

await test('6 the handoff is written by the routing itself: a chat found by its number, and the assistant', async () => {
  // An unlinked chat whose number is the agent's own client: recorded on that client, as a chat.
  const c = await client(U.yusuf);
  const phone = await scalar(`select data->>'phone_number' from records where id=$1`, [c]);
  const unlinked = await insert('chats', { wid: '966' + phone.slice(1) + '@c.us', phone, name: 'Synthetic unlinked chat', client_link: null });
  const routed = await toLeasing(U.manager, 'chat', unlinked, null, 'Asked on WhatsApp');
  assert.equal(await scalar(`select client_id from app_pm_enquiries where id=$1`, [routed.enquiry_id]), c);
  const [h] = await handoffs(U.yusuf, c);
  assert.equal(h.source, 'chat');
  assert.equal(h.by, U.manager);
  assert.equal(h.note, 'Asked on WhatsApp');
  // The assistant: always recorded, with nobody as the sender.
  const c2 = await client(U.yusuf);
  await scalar('select public.app_inquiry_route_agent($1,$2)', ['rent', JSON.stringify({ client_id: c2 })]);
  const [a] = await handoffs(U.yusuf, c2);
  assert.equal(a.source, 'assistant');
  assert.equal(a.by, null);
  // A buyer is not a leasing handoff.
  const c3 = await client(U.yusuf);
  await scalar('select public.app_inquiry_route_agent($1,$2)', ['buy', JSON.stringify({ client_id: c3 })]);
  assert.equal((await handoffs(U.yusuf, c3)).length, 0);
});

await test('6 a fair window before «متأخرة»: due now, a reply deadline from the setting, in the leasing list', async () => {
  const c = await client(U.yusuf);
  const r = await toLeasing(U.yusuf, 'client', c);
  const row = (await q(`select next_step_at <= now() due, reply_due_at - created_at gap from app_pm_enquiries where id=$1`, [r.enquiry_id]))[0];
  assert.equal(row.due, true, 'still due now, in «استفسارات حان موعدها»');
  assert.equal(await scalar(`select extract(epoch from reply_due_at - created_at)::int / 60 from app_pm_enquiries where id=$1`, [r.enquiry_id]), 60, 'default: 60 minutes (no working hours set: on the clock)');
  const listed = await asUser(U.owner, () => scalar(`select public.app_pm_leasing('{}'::jsonb)`));
  assert.ok(listed.enquiries.some((e) => e.id === r.enquiry_id && e.reply_due_at), 'the leasing list returns the deadline');
  // The setting: saved by pm.settings, 0 to 1440 whole minutes.
  assert.equal(await code(asUser(U.lead, () => scalar(`select public.app_pm_settings_save('{"enquiry_reply_minutes": 30}'::jsonb)`))), 'permission_required', 'a leasing agent does not change it');
  for (const bad of ['-1', '1441', '1.5', '"30"'])
    assert.equal(await code(asUser(U.owner, () => scalar(`select public.app_pm_settings_save('{"enquiry_reply_minutes": ${bad}}'::jsonb)`))), 'rules_enquiry_reply_minutes');
  assert.equal((await asUser(U.owner, () => scalar(`select public.app_pm_settings_save('{"enquiry_reply_minutes": 0}'::jsonb)`))).enquiry_reply_minutes, 0);
  const c2 = await client(U.yusuf);
  const r2 = await toLeasing(U.yusuf, 'client', c2);
  assert.ok(await scalar(`select reply_due_at <= created_at + interval '1 second' from app_pm_enquiries where id=$1`, [r2.enquiry_id]), '0 means at once');
  await asUser(U.owner, () => scalar(`select public.app_pm_settings_save('{"enquiry_reply_minutes": 60}'::jsonb)`));
});

await test('6 a person who chases an unanswered enquiry stays late; after an answer, a fresh deadline', async () => {
  const c = await client(U.yusuf);
  const r = await toLeasing(U.yusuf, 'client', c);
  await q(`update app_pm_enquiries set reply_due_at = now() - interval '30 minutes', next_step_at = now() - interval '90 minutes' where id=$1`, [r.enquiry_id]);
  await toLeasing(U.yusuf, 'client', c, null, 'Still waiting');
  assert.ok(await scalar(`select reply_due_at < now() from app_pm_enquiries where id=$1`, [r.enquiry_id]), 'the first deadline stands');
  await q(`update app_pm_enquiries set status = 'contacted' where id=$1`, [r.enquiry_id]);
  await toLeasing(U.yusuf, 'client', c, null, 'A new question');
  assert.ok(await scalar(`select reply_due_at > now() from app_pm_enquiries where id=$1`, [r.enquiry_id]), 'answered already: a fresh deadline');
});

await test('6 the reply deadline counts the workspace\'s working hours', async () => {
  // Working hours come from the workspace's duty schedules (ws_add_covered, as Sales counts a new lead's deadline);
  // here a stand-in that answers "the next opening plus the minutes" proves the deadline is read from it.
  const original = await scalar(`select pg_get_functiondef('app_private.ws_add_covered(uuid,text,timestamptz,numeric)'::regprocedure)`);
  await db.exec(`CREATE OR REPLACE FUNCTION app_private.ws_add_covered(p_ws uuid, p_coverage text, p_at timestamptz, p_minutes numeric) RETURNS timestamptz
    LANGUAGE sql STABLE AS $f$ SELECT date_trunc('day', p_at) + interval '1 day 8 hours' + make_interval(mins => p_minutes::integer) $f$;`);
  try {
    const c = await client(U.yusuf);
    const r = await toLeasing(U.yusuf, 'client', c);
    assert.ok(await scalar(`select reply_due_at = date_trunc('day', created_at) + interval '1 day 9 hours' from app_pm_enquiries where id=$1`, [r.enquiry_id]),
      'the deadline is 60 minutes into the next opening, not an hour on the clock');
  } finally { await db.exec(original); }
});

// ---------------------------------------------------------------- the sale part and the inventory list (20261222800000)
await load(db, '20261222800000_unit_parts_block_offer.sql');
await load(db, '20261223100000_unit_repair_pause_list.sql');
await load(db, '20261223500000_unit_sale_status_everywhere.sql');
// Every status the inventory list shows (src/lib/inventory/commercial.ts) and what the unit's sale part must
// read for it. A new list status without a row here fails this check.
const LIST_STATUSES = [...readFileSync('src/lib/inventory/commercial.ts', 'utf8').match(/COMMERCIAL_STATUSES = \[([^\]]*)\]/)[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
const SALE_FOR = {
  available: { state: 'available', paused: false },
  under_offer: { state: 'under_offer', paused: false },
  requested_reservation: { state: 'reservation_requested', paused: false },
  reserved: { state: 'reserved', paused: false },
  sold: { state: 'sold', paused: false },
  blocked: { state: 'available', paused: true },
  // Not stored statuses: the list reads them from the keys the database keeps.
  leased: { state: 'not_for_sale', paused: false },
  under_repair: { state: 'available', paused: true },
  not_usable: { state: 'available', paused: true },
};

await test('the sale part agrees with the inventory list for every unit status', async () => {
  assert.deepEqual([...LIST_STATUSES].sort(), Object.keys(SALE_FOR).sort(), 'every inventory status has its sale reading');
  for (const status of LIST_STATUSES) {
    const unit = await mkUnit();
    await offers(U.owner, unit, true, true);
    if (status === 'blocked') await inv(U.owner, 'block', unit, null, { notes: 'Synthetic hold' });
    else if (status === 'leased') await lease(await pmUnitOf(unit), 'active');
    else if (status === 'under_repair') await q(`update app_pm_units set readiness='repair' where id=$1`, [await pmUnitOf(unit)]);
    else if (status === 'not_usable') await q(`update app_pm_units set readiness='blocked' where id=$1`, [await pmUnitOf(unit)]);
    else await setData(unit, { unit_status: status });
    const row = await data(unit);
    assert.equal(row.sale_status, status, `${status}: the sale_status the list reads`);
    assert.equal(await scalar(`select app_private.unit_list_status(data) from records where id=$1`, [unit]), status);
    const p = await parts(unit);
    assert.equal(p.sale.state, SALE_FOR[status].state, `${status}: sale state`);
    assert.equal(p.sale.paused, SALE_FOR[status].paused, `${status}: sale paused`);
    assert.equal(p.sale.legacy_status, ['leased', 'under_repair', 'not_usable'].includes(status) ? 'available' : status);
    if (status === 'leased') assert.equal(p.sale.closed_by, 'leased');
    // Open for sale on the list ⇔ open and not paused in the part.
    const listOpen = ['available', 'under_offer', 'requested_reservation'].includes(status);
    const partOpen = ['available', 'under_offer'].includes(p.sale.state) && !p.sale.paused;
    if (status !== 'requested_reservation') assert.equal(partOpen, listOpen, `${status}: open for sale on both`);
    assert.equal(p.hold.blocked, status === 'blocked', `${status}: hold`);
    if (status === 'under_repair' || status === 'not_usable') await q(`update app_pm_units set readiness='ready' where id=$1`, [await pmUnitOf(unit)]);
    if (status === 'blocked') {
      assert.equal(p.rent.paused, true, 'a block pauses the rent offer too');
      assert.equal(p.hold.reason, 'Synthetic hold');
    }
  }
});

await test('the sale part: a blocked unit under repair, an under-offer unit under repair, and the lease rule', async () => {
  // Under offer pauses with repairs, like an available unit.
  const offered = await mkUnit();
  await offers(U.owner, offered, true, true);
  await setData(offered, { unit_status: 'under_offer' });
  await q(`update app_pm_units set readiness='repair' where id=$1`, [await pmUnitOf(offered)]);
  assert.deepEqual([(await parts(offered)).sale.state, (await parts(offered)).sale.paused], ['under_offer', true]);
  await q(`update app_pm_units set readiness='ready' where id=$1`, [await pmUnitOf(offered)]);
  // Released from the block, the unit reads available again and its offers reopen.
  const held = await mkUnit();
  await offers(U.owner, held, true, true);
  await inv(U.owner, 'block', held, null, { notes: 'Synthetic hold' });
  await inv(U.owner, 'unblock', held, null, { notes: 'Released' });
  const free = await parts(held);
  assert.deepEqual([free.sale.state, free.sale.paused, free.rent.paused, free.hold.blocked], ['available', false, false, false]);
  // Imported Arabic statuses, and a status the inventory does not know.
  for (const [st, want] of [['مباعة', 'sold'], ['محجوز', 'reserved'], ['unexpected', 'not_for_sale']]) {
    const u = await mkUnit();
    await setData(u, { unit_status: st });
    assert.equal((await parts(u)).sale.state, want, st);
  }
});

await test('the list\'s lease keys follow the lease, the sale with its tenant and the PM link, and nobody else sets them', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  const keys = async () => { const d = await data(unit); return [d.sale_closed_by_lease ?? null, d.leased_until ?? null]; };
  assert.deepEqual(await keys(), [null, null]);
  const draft = await lease(pmu, 'draft', { ends: '2027-06-30' });
  assert.deepEqual(await keys(), [null, null], 'a draft lease closes nothing');
  await q(`update app_pm_leases set status='approved' where id=$1`, [draft]);
  assert.deepEqual(await keys(), [true, '2027-06-30'], 'an approved lease closes the sale');
  const counts = async () => (await data(PJ)).inventory_counts;
  const leasedNow = (await counts()).leased;
  assert.ok(leasedNow >= 1, 'the project counts the leased unit apart');
  const v = await scalar(`select version from records where id=$1`, [unit]);
  await q(`update app_pm_leases set status='active' where id=$1`, [draft]);
  assert.equal(await scalar(`select version from records where id=$1`, [unit]), v, 'no rewrite when nothing changes');
  await offers(U.owner, unit, true, true, true, 'Sell with the tenant');
  assert.deepEqual(await keys(), [null, null], 'reopened with its tenant: open for sale again');
  assert.equal((await counts()).leased, leasedNow - 1, 'and the project counts it open again');
  assert.equal((await parts(unit)).sale.state, 'available');
  await offers(U.owner, unit, true, true, false, 'Not with the tenant');
  assert.deepEqual(await keys(), [true, '2027-06-30']);
  await q(`update app_pm_leases set status='ended' where id=$1`, [draft]);
  assert.deepEqual(await keys(), [null, null], 'the lease ended: open again');
  // A person's save cannot put the keys on or take them off.
  await setData(unit, { sale_closed_by_lease: true, leased_until: '2030-01-01' });
  assert.deepEqual(await keys(), [null, null]);
  await q(`update app_pm_leases set status='active' where id=$1`, [draft]);
  await setData(unit, { sale_closed_by_lease: false });
  assert.deepEqual(await keys(), [true, '2027-06-30']);
});

await test('the list\'s repair key follows readiness and open repairs that stop letting', async () => {
  const unit = await mkUnit();
  await offers(U.owner, unit, true, true);
  const pmu = await pmUnitOf(unit);
  const key = async () => (await data(unit)).sale_paused_for_repair ?? null;
  assert.equal(await key(), null);
  await q(`update app_pm_units set readiness='repair' where id=$1`, [pmu]);
  assert.equal(await key(), true);
  assert.ok((await data(PJ)).inventory_counts.under_repair >= 1, 'the project counts it apart');
  await q(`update app_pm_units set readiness='ready' where id=$1`, [pmu]);
  assert.equal(await key(), null);
  const req = await scalar(`insert into app_pm_requests(workspace_id, pm_unit_id, blocks_letting, source, title) values($1,$2,true,'staff','Synthetic leak') returning id`, [PM, pmu]);
  assert.equal(await key(), true, 'an open repair that stops letting');
  await q(`update app_pm_requests set status='completed' where id=$1`, [req]);
  assert.equal(await key(), null, 'the repair is done');
  await setData(unit, { sale_paused_for_repair: true });
  assert.equal(await key(), null, 'a person cannot set it');
});

await test('one sale status: every reader offers only what the list calls available', async () => {
  const read = async (d) => (await q(`select app_private.unit_list_status($1::jsonb) s, app_private.unit_offered($1::jsonb) o`, [JSON.stringify(d)]))[0];
  const cases = [
    [{ unit_status: 'available' }, 'available', true],
    [{ unit_status: 'متاحة' }, 'available', true],
    [{ unit_status: 'under_construction', management_hold: true }, 'available', true],
    [{ unit_status: 'available', sale_closed_by_lease: true }, 'leased', false],
    [{ unit_status: 'under_offer', sale_paused_for_repair: true }, 'under_repair', false],
    [{ unit_status: 'available', management_hold: true }, 'blocked', false],
    [{ unit_status: 'under_offer' }, 'under_offer', false],
    [{ unit_status: 'محجوزة' }, 'reserved', false],
    [{ unit_status: 'مباع' }, 'sold', false],
    [{ unit_status: 'whatever' }, 'unknown', false],
  ];
  for (const [d, status, offered] of cases) assert.deepEqual(await read(d), { s: status, o: offered }, JSON.stringify(d));
  assert.equal(await asUser(U.owner, () => scalar(`select app_private.unit_offered('{"unit_status":"available"}'::jsonb)`)), true,
    'a signed-in person reads it, as the material read does');
  // The server writes records as service_role: no trigger on records may call a function it cannot run.
  const anyUnit = await mkUnit();
  await db.exec('GRANT SELECT, UPDATE ON public.records TO service_role'); // as the hosted database gives it
  await db.exec('SET ROLE service_role');
  try {
    await q(`update records set data = data || '{"management_hold":true}' where id=$1`, [anyUnit]);
    await q(`update records set data = data || '{"note":"x"}' where id=$1`, [PJ]);
  } finally { await db.exec('RESET ROLE'); }
  assert.ok(['available', 'blocked'].includes((await data(anyUnit)).sale_status), 'the write went through');
  const unit = await mkUnit();
  await setData(unit, { unit_status: 'available', sale_status: 'sold' });
  assert.equal((await data(unit)).sale_status, 'available', 'kept by the server, never by a save');
  await offers(U.owner, unit, true, true);
  await setData(unit, { unit_status: 'requested_reservation' });
  await q(`update app_pm_units set readiness='repair' where id=$1`, [await pmUnitOf(unit)]);
  assert.equal((await data(unit)).sale_status, 'under_repair', 'a request made before the repair is not counted open');
  await q(`update app_pm_units set readiness='ready' where id=$1`, [await pmUnitOf(unit)]);
  assert.equal((await data(unit)).sale_status, 'requested_reservation');
  await setData(unit, { unit_status: 'متاح' });
  assert.equal((await scalar(`select (app_private.unit_parts($1)->'sale'->>'state')`, [unit])), 'available', 'the sale part reads imported Arabic as the list does');
  await setData(unit, { unit_status: 'requested_reservation' });
  await lease(await pmUnitOf(unit), 'active');
  assert.equal((await data(unit)).sale_status, 'leased', 'a request made before a lease is not counted open');
});

console.log(`${passed} shared unit checks passed, ${process.exitCode ? 'some' : 0} failed`);
