// Local PGlite checks for "from lead to keys" (wave 4, docs/sales/lead-to-keys.md), migrations
// 20261103300000-300500, on the real chain (scripts/lib/lead-to-keys-database.mjs). Each check names
// the Nuzul audit test it proves. Synthetic data only; nothing is sent anywhere.
// Run with: node scripts/test-lead-to-keys-database.mjs
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { bootLeadToKeys, FEATURE, load, loadBeforeMoney, U, uuid } from './lib/lead-to-keys-database.mjs';

const db = await bootLeadToKeys();
for (const file of FEATURE) if (existsSync('supabase/migrations/' + file)) await load(db, file);
// A cancelled deal's money came later (docs/sales/deal-money.md): the same journey holds with it.
await loadBeforeMoney(db);
for (const suffix of ['_deal_money.sql', '_deal_moves.sql']) await load(db, suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.app_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);

// People: a manager (all), customer service, two agents (own) and a collector who records payments.
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.service, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await access('role_save', { name_en: 'Collector', name_ar: 'محصل', permissions: [{ key: 'collections.view', scope: 'all' }, { key: 'collections.record' }, { key: 'collections.void' }] });
await access('member_save', { user_id: U.collector, role_ids: [await scalar(`select id from app_workspace_roles where workspace_id=$1 and name_en='Collector'`, [SALES])] });
await reset();
// Enough capacity that every task stays with its client's owner.
await q(`update app_capacity set per_day = 1000`);

const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const insert = async (name, d, id = crypto.randomUUID(), created = null) => {
  await q('insert into records(id,model_id,data,created_at) values($1,$2,$3,coalesce($4::timestamptz, now()))', [id, await model(name), JSON.stringify(d), created]);
  return id;
};
let phoneSeq = 0;
const nextPhone = () => '05513' + String(10000 + ++phoneSeq);
const client = async (owner, extra = {}) => insert('clients', { client_name: 'Synthetic client ' + (phoneSeq + 1), phone_number: nextPhone(), initial_action: 'none', client_owner: owner, ...extra });
/** Everything the client paid goes back (docs/sales/deal-money.md). */
const refundAll = () => ({ money: { kind: 'refund', request_id: crypto.randomUUID() } });
const inv = async (user, action, unit, tx, payload = {}) => asUser(user, () => scalar('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx ?? null, JSON.stringify(payload)]));
const generate = async (user, unitId, clientId, extra = {}) => {
  // The reservation tool sends the unit's own list price; the database refuses any other.
  const price = (await scalar('select data from records where id=$1', [unitId])).total_price;
  return asUser(user, () => scalar('select public.app_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), unitId, JSON.stringify({
    client_id: clientId, sales_rep: user, agreed_price: price, reservation_amount: 999, reservation_days: 30, payment_status: 'pending',
    document_fields: { client_id_number: '1000000001', client_phone: '0551234567' }, ...extra }), JSON.stringify({ type: 'doc', content: [] })]));
};
const staff = async (user, action, tx, payload = {}) => asUser(user, () => scalar('select public.app_reservation_staff($1,$2,$3)', [action, tx, JSON.stringify(payload)]));
const pub = async (action, p) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.app_reservation_public($1,$2)', [action, JSON.stringify(p)]); } finally { await reset(); } };
const openSession = async (p) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.app_reservation_open_session($1)', [JSON.stringify(p)]); } finally { await reset(); } };
const deal = async (user, action, tx, payload = {}) => asUser(user, () => scalar('select public.app_deal_action($1,$2,$3)', [action, tx, JSON.stringify(payload)]));
const deals = async (user) => asUser(user, () => scalar('select public.app_deals()'));
const tick = async (at = null) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.app_ops_tick(coalesce($1::timestamptz, now()))', [at]); } finally { await reset(); } };
const events = async (tx) => q(`select action, actor_id, before_status, after_status, details, created_at from app_inventory_events where transaction_id=$1 order by created_at, id`, [tx]);
const linkEvents = async (tx) => q(`select event, details, at from app_reservation_link_events where transaction_id=$1 order by at, id`, [tx]);
const sha = async (text) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex');
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');

// The company's reservation form, with its signatory, as Sales settings would hold it.
{
  const f = await asUser(U.manager, () => scalar('select public.app_reservation_form_get()'));
  await asUser(U.manager, () => scalar('select public.app_reservation_form_save($1,$2)', [JSON.stringify({ ...f.form, title: 'Synthetic reservation form',
    terms: ['Synthetic term'], bank: { name: 'Synthetic bank', account_name: 'Synthetic developer', iban: 'SA' + '0'.repeat(22) }, fee: 999, days: 30,
    signatory: { name: 'Synthetic Signatory', title: 'Manager' }, signature_image: PNG }), f.version]));
}
const PJ = await insert('all_projects', { project_name: 'Synthetic project one' });
let unitSeq = 0;
const PLAN = { plan: 'Ten sixty thirty', down: 10, before_handover: 60, on_handover: 30, after_handover: 0 };
const mkUnit = async (extra = {}) => insert('units', { project_id: PJ, unit_number: 'L' + (++unitSeq), total_price: 1000000, unit_status: 'available', unit_type: 'دور', payment_plans: [PLAN], ...extra });
const file = async (tx, owner, mime = 'application/pdf') => {
  const id = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,$2,$3,$4,$5)`, [id, mime, tx, owner, 'synthetic/' + id]);
  return id;
};
/** A request sent, signed on paper and with a receipt: ready for confirmation. */
const requested = async ({ owner = U.yusuf, unit = null, c = null } = {}) => {
  const cid = c ?? await client(owner);
  const u = unit ?? await mkUnit();
  const tx = (await generate(owner, u, cid)).transaction_id;
  await inv(owner, 'mark_reservation_sent', u, tx, { channel: 'other' });
  await inv(owner, 'attach_reservation_file', u, tx, { kind: 'signed_document', file_id: await file(tx, owner) });
  await inv(owner, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: await file(tx, owner, 'image/jpeg') });
  return { c: cid, u, tx, owner };
};
const confirm = async (d) => { await inv(d.owner, 'confirm_reservation', d.u, d.tx); return d; };
const confirmed = async (o) => confirm(await requested(o));
const unitStatus = async (u) => (await data(u)).unit_status;
const setData = async (id, patch) => {
  await db.exec(`select set_config('app.inventory_action','on',false)`);
  try { await q('update records set data = data || $2::jsonb where id = $1', [id, JSON.stringify(patch)]); }
  finally { await db.exec(`select set_config('app.inventory_action','off',false)`); }
};

/** Refused with this code; the message says why. */
const refused = async (promise, code, pattern) => {
  await assert.rejects(promise, (e) => { assert.equal(e.code, code, `${e.message} (${e.code})`); if (pattern) assert.match(e.message, pattern); return true; });
  await reset();
};
let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) {
    console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ') ?? '');
    await reset(); console.error('system alerts:', JSON.stringify(await q(`select kind, detail from system_alerts order by id desc limit 5`)));
    process.exit(1);
  }
}

// ================================================================ I02: one winner
await test('I02: two confirmations for one unit give one winner and one clear conflict, kept on the loser\'s record', async () => {
  const unit = await mkUnit();
  const a = await requested({ owner: U.yusuf, unit });
  const b = await requested({ owner: U.nora, unit });
  assert.equal(await unitStatus(unit), 'requested_reservation');
  await confirm(a);
  await refused(inv(U.nora, 'confirm_reservation', unit, b.tx), 'WS409', /^unit_taken: This unit is already reserved for another client \(reservation \d{4}-\d{2}-\d{2}-[0-9A-F]{8}\)/);
  assert.equal((await data(a.tx)).reservation_status, 'confirmed');
  assert.equal((await data(b.tx)).reservation_status, 'draft', 'the loser keeps its request (and its receipt) for a person to decide');
  assert.equal(await unitStatus(unit), 'reserved');
  assert.equal(await scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='reservations' and r.data->>'unit_id'=$1 and r.data->>'reservation_status' in ('confirmed','sold')`, [unit]), 1);
  // The conflict is on the loser's record: who confirmed the winner, which one, when.
  const taken = (await events(b.tx)).filter((e) => e.action === 'unit_taken');
  assert.equal(taken.length, 1);
  assert.equal(taken[0].actor_id, U.yusuf);
  assert.equal(taken[0].details.by_reservation, a.tx);
  assert.equal(taken[0].details.reason, 'another_reservation_confirmed');
  // The staff view names the holder; no link can be sent for the loser.
  const st = await staff(U.nora, 'state', b.tx);
  assert.equal(st.unit_taken.id, a.tx);
  await refused(staff(U.nora, 'create_link', b.tx, { channel: 'link' }), 'WS409', /unit_taken/);
  // Even a write that skips the actions cannot make a second confirmed reservation for the unit.
  await assert.rejects(setData(b.tx, { reservation_status: 'confirmed' }), /app_one_confirmed_reservation|duplicate key/);
  // When the winner is cancelled (with its reason) the unit is free again, and the loser can be confirmed.
  await refused(inv(U.manager, 'cancel_reservation', unit, a.tx), 'WS422', /reason_required/);
  await inv(U.manager, 'cancel_reservation', unit, a.tx, { reason: 'The client withdrew', ...refundAll() });
  assert.equal(await unitStatus(unit), 'requested_reservation');
  await confirm(b);
  assert.equal(await unitStatus(unit), 'reserved');
  assert.equal((await data(b.tx)).reservation_status, 'confirmed');
});

await test('I02: the losing customer link stops taking a signature or a receipt and says the unit is taken', async () => {
  const unit = await mkUnit();
  const c = await client(U.nora);
  const loser = (await generate(U.nora, unit, c)).transaction_id;
  const made = await staff(U.nora, 'create_link', loser, { channel: 'link' });
  const th = await sha(made.token);
  assert.equal((await pub('open', { token_hash: th })).state, 'active');
  assert.equal((await openSession({ token_hash: th, session_hash: await sha('s-loser') })).ok, true);
  await confirmed({ owner: U.yusuf, unit });
  assert.equal((await pub('open', { token_hash: th })).state, 'unit_taken');
  assert.equal((await pub('view', { token_hash: th, session_hash: await sha('s-loser') })).error, 'unit_taken');
  assert.equal((await pub('sign', { token_hash: th, session_hash: await sha('s-loser'), name: 'Synthetic Client', image: PNG, document_hash: 'x' })).error, 'unit_taken');
  assert.equal((await pub('receipt_target', { token_hash: th, session_hash: await sha('s-loser'), mime: 'application/pdf', size: 100 })).error, 'unit_taken');
});

// ================================================================ I03: the unit and its reservations agree
await test('I03: a request expires on its date, as the system with the reason, and its unit changes with it', async () => {
  // A request without a receipt past its date, and one with a receipt (it waits for a person).
  const c1 = await client(U.yusuf);
  const lapsed = (await generate(U.yusuf, await mkUnit(), c1)).transaction_id;
  const lapsedUnit = (await data(lapsed)).unit_id;
  await setData(lapsed, { expires_at: new Date(Date.now() - 60_000).toISOString() });
  await scalar('select app_private.inventory_reconcile($1)', [lapsedUnit]);
  assert.equal(await unitStatus(lapsedUnit), 'requested_reservation', 'the unit follows the request until the expiry is processed');
  const paid = await requested();
  await setData(paid.tx, { expires_at: new Date(Date.now() - 60_000).toISOString() });
  const res = await tick();
  assert.ok(res.reservations.expired >= 1, JSON.stringify(res.reservations));
  assert.equal(res.reservations.failed, 0);
  const l = await data(lapsed);
  assert.equal(l.reservation_status, 'expired');
  assert.equal(l.expired_reason, 'request_expired');
  assert.equal(await unitStatus(lapsedUnit), 'available');
  const e = (await events(lapsed)).find((x) => x.action === 'expired');
  assert.equal(e.actor_id, null, 'nobody is blamed for a date passing');
  assert.equal(e.details.by, 'system');
  assert.equal(e.details.reason, 'request_expired');
  assert.equal(e.details.via, 'tick');
  assert.equal(e.after_status, 'available');
  assert.equal((await data(paid.tx)).reservation_status, 'draft', 'a receipt holds the request until someone decides');
  assert.equal(await unitStatus(paid.u), 'requested_reservation');
  // A write by a person on a unit with a lapsed request processes it first, still as the system.
  const c2 = await client(U.yusuf);
  const u2 = await mkUnit();
  const old = (await generate(U.yusuf, u2, c2)).transaction_id;
  await setData(old, { expires_at: new Date(Date.now() - 60_000).toISOString() });
  await generate(U.nora, u2, await client(U.nora));
  const e2 = (await events(old)).find((x) => x.action === 'expired');
  assert.equal(e2.actor_id, null);
  assert.equal(e2.details.via, 'write');
  assert.equal(await unitStatus(u2), 'requested_reservation');
});

await test('I03: a confirmed hold that ends keeps the unit for the client until a manager extends or cancels it', async () => {
  const held = await confirmed();
  await deal(U.yusuf, 'set_method', held.tx, { payment_method: 'cash' });
  await setData(held.tx, { expires_at: new Date(Date.now() - 3600_000).toISOString() });
  await tick();
  await inv(U.owner, 'refresh', null, null);
  assert.equal((await data(held.tx)).reservation_status, 'confirmed', 'neither the tick nor opening the inventory page ends a paid deal');
  assert.equal(await unitStatus(held.u), 'reserved');
  await assert.rejects(generate(U.nora, held.u, await client(U.nora)), /not open for sale/);
  await reset();
  await assert.rejects(inv(U.manager, 'sell', held.u, held.tx, { deed_number: 'D-HOLD' }), /hold has ended; a sales manager extends it first/);
  await reset();
  await assert.rejects(deal(U.yusuf, 'transfer_step', held.tx, { status: 'completed', deed_number: 'D-HOLD' }), /hold has ended/);
  await reset();
  const tomorrow = new Date(Date.now() + 3 * 3600_000 + 86400_000).toISOString().slice(0, 10);
  await deal(U.manager, 'extend_hold', held.tx, { date: tomorrow, note: 'Waiting for the bank' });
  const ext = (await events(held.tx)).find((x) => x.action === 'deal_extend_hold');
  assert.equal(ext.actor_id, U.manager);
  assert.equal(ext.details.note, 'Waiting for the bank');
  await deal(U.yusuf, 'transfer_step', held.tx, { status: 'completed', deed_number: 'D-HOLD' });
  assert.equal(await unitStatus(held.u), 'sold');
});

await test('I03: cancelling keeps the unit and the reservation consistent, and keeps who, why and when (D02)', async () => {
  const d = await confirmed();
  // Its client paid: the cancellation carries the decision on the money, or nothing is cancelled.
  await refused(inv(U.manager, 'cancel_reservation', d.u, d.tx, { notes: 'Client asked to stop' }), 'WS422', /money_decision_required/);
  assert.equal((await data(d.tx)).reservation_status, 'confirmed');
  await inv(U.manager, 'cancel_reservation', d.u, d.tx, { notes: 'Client asked to stop', ...refundAll() });
  const r = await data(d.tx);
  assert.equal(r.reservation_status, 'cancelled');
  assert.equal(r.cancelled_by, U.manager);
  assert.equal(r.cancel_reason, 'Client asked to stop');
  assert.ok(r.cancelled_at);
  assert.equal(await unitStatus(d.u), 'available');
  const e = (await events(d.tx)).find((x) => x.action === 'cancel_reservation');
  assert.equal(e.actor_id, U.manager);
  assert.equal(e.details.reason, 'Client asked to stop');
  assert.equal(e.after_status, 'available');
});

// ================================================================ D02: reasons
await test('D02: withdrawing a customer link needs a reason; replacing a link is recorded too', async () => {
  const c = await client(U.yusuf);
  const tx = (await generate(U.yusuf, await mkUnit(), c)).transaction_id;
  await staff(U.yusuf, 'create_link', tx, { channel: 'link' });
  await staff(U.yusuf, 'create_link', tx, { channel: 'link' });
  await refused(staff(U.yusuf, 'revoke_link', tx), 'WS422', /reason_required/);
  await staff(U.yusuf, 'revoke_link', tx, { reason: 'Sent to the wrong number' });
  const revoked = (await linkEvents(tx)).filter((e) => e.event === 'link_revoked');
  assert.equal(revoked.length, 2);
  assert.equal(revoked[0].details.reason, 'replaced_by_new_link');
  assert.equal(revoked[1].details.reason, 'Sent to the wrong number');
  assert.equal(revoked[1].details.by, U.yusuf);
  assert.ok(revoked[1].at);
  assert.equal(await scalar(`select count(*)::int from app_reservation_links where transaction_id=$1 and revoked_at is null`, [tx]), 0);
});

await test('D02: a price below the list price needs a reason; who approved it, why and when are kept', async () => {
  const c = await client(U.manager);
  const u = await mkUnit();
  const future = new Date(Date.now() + 5 * 86400_000).toISOString();
  const base = { client_id: c, sales_rep: U.manager, agreed_price: 950000, reservation_amount: 1000, expires_at: future };
  await refused(inv(U.manager, 'draft_reservation', u, null, base), 'WS422', /reason_required/);
  const made = await inv(U.manager, 'draft_reservation', u, null, { ...base, discount_reason: 'Launch price agreed by the director' });
  const r = await data(made.transaction_id);
  assert.equal(r.discount_approved_by, U.manager);
  assert.equal(r.discount_reason, 'Launch price agreed by the director');
  assert.ok(r.discount_approved_at);
  assert.equal(Number(r.list_price_at_request), 1000000);
  // An agent cannot approve a discount at all.
  const own = await client(U.yusuf);
  await refused(inv(U.yusuf, 'draft_reservation', await mkUnit(), null, { ...base, client_id: own, sales_rep: U.yusuf, discount_reason: 'x' }), '42501', /below the list price/);
});

await test('D02: an offer\'s discount approval keeps who, why and when', async () => {
  const c = await client(U.manager);
  const u = await mkUnit();
  const offer = (await inv(U.manager, 'draft_offer', u, null, { client_id: c, sales_rep: U.manager, offer_amount: 900000,
    valid_until: new Date(Date.now() + 5 * 86400_000).toISOString() })).transaction_id;
  await inv(U.manager, 'issue_offer', u, offer);
  assert.equal((await data(offer)).offer_status, 'pending_approval');
  const template_json = { type: 'doc', content: [] };
  await refused(inv(U.manager, 'approve_offer', u, offer, { template_json }), 'WS422', /reason_required/);
  await inv(U.manager, 'approve_offer', u, offer, { template_json, reason: 'Bulk buyer' });
  const o = await data(offer);
  assert.equal(o.offer_status, 'sent');
  assert.equal(o.approved_by, U.manager);
  assert.equal(o.approval_reason, 'Bulk buyer');
  assert.ok(o.approved_at);
});

// ================================================================ D03: a receipt alone never sells
await test('D03: a receipt alone confirms nothing and sells nothing, whatever path tries', async () => {
  const c = await client(U.yusuf);
  const u = await mkUnit();
  const tx = (await generate(U.yusuf, u, c)).transaction_id;
  await inv(U.yusuf, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: await file(tx, U.yusuf, 'image/jpeg') });
  await assert.rejects(inv(U.manager, 'confirm_reservation', u, tx), /cannot be confirmed yet: the reservation form was not marked as sent; the client has not signed/);
  await reset();
  await assert.rejects(inv(U.manager, 'sell', u, tx, { deed_number: 'D-1' }), /A confirmed reservation is required to record the sale/);
  await reset();
  await assert.rejects(deal(U.manager, 'transfer_step', tx, { status: 'completed', deed_number: 'D-1' }), /Confirm the reservation first/);
  await reset();
  await refused(setData(tx, { reservation_status: 'sold', sale_evidence: { deed_number: 'D-1' } }), 'WS409', /sale_needs_evidence/);
  assert.equal((await data(tx)).reservation_status, 'draft');
  assert.equal(await unitStatus(u), 'requested_reservation');
});

await test('D03: the sale is the title transfer with its evidence, the same from the unit drawer and from the deal', async () => {
  const d = await confirmed();
  await assert.rejects(inv(U.manager, 'sell', d.u, d.tx, { deed_number: 'D-2' }), /Choose the payment method first/);
  await reset();
  await deal(U.yusuf, 'set_method', d.tx, { payment_method: 'cash' });
  await refused(inv(U.manager, 'sell', d.u, d.tx), 'WS422', /evidence_required/);
  await refused(setData(d.tx, { reservation_status: 'sold' }), 'WS409', /sale_needs_evidence/);
  await inv(U.manager, 'sell', d.u, d.tx, { deed_number: 'D-2', date: '2026-11-03' });
  const r = await data(d.tx);
  assert.equal(r.reservation_status, 'sold');
  assert.equal(r.sold_by, U.manager);
  assert.equal(r.sale_evidence.deed_number, 'D-2');
  assert.equal(await unitStatus(d.u), 'sold');
  const st = await deal(U.yusuf, 'state', d.tx);
  assert.equal(st.transfer.transfer_status, 'completed');
  assert.equal(st.transfer.deed_number, 'D-2');
  assert.equal(st.transfer.transfer_date, '2026-11-03');
  assert.equal(st.transfer.steps.at(-1).by, U.manager);
  assert.equal(r.sale_evidence.transfer_id, st.transfer.id);
  await assert.rejects(deal(U.yusuf, 'transfer_step', d.tx, { status: 'completed', deed_number: 'D-3' }), /already done/);
  await reset();
});

await test('D01/D03: financing, transfer and keys each keep their own evidence, in order', async () => {
  const d = await confirmed();
  await deal(U.yusuf, 'set_method', d.tx, { payment_method: 'financing' });
  await assert.rejects(deal(U.yusuf, 'transfer_step', d.tx, { status: 'completed', deed_number: 'D-4' }), /Finish the bank financing first/);
  await reset();
  await assert.rejects(inv(U.manager, 'sell', d.u, d.tx, { deed_number: 'D-4' }), /Finish the bank financing first/);
  await reset();
  await deal(U.yusuf, 'financing_step', d.tx, { status: 'documents_required' });
  await deal(U.yusuf, 'financing_step', d.tx, { status: 'bank_submitted', bank_name: 'Synthetic Bank', requested_amount: 800000 });
  await deal(U.yusuf, 'financing_step', d.tx, { status: 'approval' });
  await refused(deal(U.yusuf, 'financing_step', d.tx, { status: 'completed' }), 'WS422', /evidence_required/);
  const elsewhere = await confirmed();
  await refused(deal(U.yusuf, 'financing_step', d.tx, { status: 'completed', file_id: await file(elsewhere.tx, U.yusuf) }), 'WS422', /evidence_file/);
  await deal(U.yusuf, 'financing_step', d.tx, { status: 'completed', reference: 'APPROVAL-77' });
  let st = await deal(U.yusuf, 'state', d.tx);
  assert.equal(st.financing.financing_status, 'completed');
  assert.equal(st.financing.completion_reference, 'APPROVAL-77');
  assert.equal(st.financing.steps.at(-1).reference, 'APPROVAL-77');
  assert.equal((await data(d.tx)).reservation_status, 'confirmed', 'financing completed is not a sale');
  await deal(U.yusuf, 'transfer_step', d.tx, { status: 'scheduled', date: '2026-11-20' });
  assert.equal((await data(d.tx)).reservation_status, 'confirmed', 'a scheduled transfer is not a sale');
  await refused(deal(U.yusuf, 'transfer_step', d.tx, { status: 'completed' }), 'WS422', /evidence_required/);
  const doc = await file(d.tx, U.yusuf);
  await deal(U.yusuf, 'transfer_step', d.tx, { status: 'completed', file_id: doc, date: '2026-11-21' });
  st = await deal(U.yusuf, 'state', d.tx);
  assert.equal(st.transfer.transfer_file_id, doc);
  assert.equal((await data(d.tx)).sale_evidence.file_id, doc);
  assert.equal(await unitStatus(d.u), 'sold');
  assert.equal((await data(d.tx)).handover_completed_at, undefined, 'the sale is not the keys');
  await assert.rejects(deal(U.yusuf, 'handover', d.tx, { keys_handed: true }), /Write who received the keys/);
  await reset();
  await deal(U.yusuf, 'handover', d.tx, { keys_handed: true, received_by: 'Synthetic Client', date: '2026-12-01' });
  const r = await data(d.tx);
  assert.equal(r.handover_received_by, 'Synthetic Client');
  assert.equal(r.handover_completed_by, U.yusuf);
  const actions = (await events(d.tx)).map((e) => e.action);
  for (const a of ['confirm_reservation', 'deal_set_method', 'deal_financing_step', 'deal_transfer_step', 'deal_handover']) assert.ok(actions.includes(a), a);
  assert.ok((await events(d.tx)).filter((e) => e.action.startsWith('deal_')).every((e) => e.actor_id === U.yusuf));
});

await test('I03: a deal step locks the unit before the reservation, like every other path', async () => {
  const def = await scalar(`select pg_get_functiondef('public.app_deal_action(text,uuid,jsonb)'::regprocedure)`);
  const unitLock = def.indexOf('PERFORM 1 FROM public.records u WHERE u.id =');
  const txLock = def.indexOf('SELECT * INTO tx FROM public.records WHERE id = p_tx AND model_id = rm FOR UPDATE');
  assert.ok(unitLock > 0 && txLock > unitLock);
});

// ================================================================ C01: collections
const collect = async (user, action, tx, p = {}) => asUser(user, () => scalar('select public.app_collection_action($1,$2,$3)', [action, tx, JSON.stringify(p)]));
const schedule = async (user, tx) => asUser(user, () => scalar('select public.app_deal_schedule($1)', [tx]));
const dayFrom = async (n) => scalar('select (app_private.commerce_today() + $1::int)::text', [n]);
const rules = async () => scalar('select app_private.collection_rules($1)', [SALES]);
const saveRules = async (user, patch) => asUser(user, () => scalar('select public.app_collection_rules_save($1)', [JSON.stringify(patch)]));
const sumOf = async (rows) => scalar(`select sum((x->>'amount')::numeric)::text from jsonb_array_elements($1::jsonb) x`, [JSON.stringify(rows)]);
const manual = async (...rows) => Promise.all(rows.map(async ([days, amount, label]) => ({ due_date: await dayFrom(days), amount, label_en: label, label_ar: label })));
const lineOf = async (tx, n) => (await schedule(U.manager, tx)).lines[n];

await test('C01: a schedule from the plan adds up exactly to the deal less the fee, to the halala, on an awkward price', async () => {
  const d = await confirmed({ unit: await mkUnit({ total_price: 1234567.89 }) });
  const p = await collect(U.manager, 'schedule_preview', d.tx, { plan_index: 0, start_date: await dayFrom(5), handover_date: await dayFrom(400), interval_months: 3, during_count: 7 });
  assert.equal(await sumOf(p.rows), '1233568.89', 'deal 1,234,567.89 less the fee 999');
  assert.ok(p.rows.every((r) => Math.round(Number(r.amount) * 100) === Number(r.amount) * 100), 'two decimals at most');
  await collect(U.manager, 'schedule_save', d.tx, { source: 'plan', plan: p.plan, rows: p.rows });
  const s = await schedule(U.manager, d.tx);
  assert.equal(String(s.totals.scheduled), '1233568.89');
  assert.equal(String(s.target), '1233568.89');
  // Typed by hand, a cent off either way is refused while the schedule must match the deal.
  await refused(collect(U.manager, 'schedule_save', d.tx, { source: 'manual', expected_version: s.schedule.version,
    rows: [...(await manual([10, 1233568.88, 'One']))] }), 'WS422', /schedule_total/);
});

await test('C01: with "must match the deal" off, a schedule may add up to less, never to more', async () => {
  const r = await rules();
  await saveRules(U.manager, { ...r, schedule_must_match_deal: false });
  try {
    const d = await confirmed();
    await refused(collect(U.manager, 'schedule_save', d.tx, { source: 'manual', rows: await manual([10, 600000, 'One'], [40, 400000, 'Two']) }), 'WS422', /schedule_total: The instalments add up to 1000000/);
    await collect(U.manager, 'schedule_save', d.tx, { source: 'manual', rows: await manual([10, 500000, 'One']) });
    assert.equal(String((await schedule(U.manager, d.tx)).totals.scheduled), '500000');
  } finally { await saveRules(U.manager, r); }
});

let PAY;
await test('C01: the same payment request twice records one payment and one event; a reused id is refused', async () => {
  const d = await confirmed();
  await collect(U.manager, 'schedule_save', d.tx, { source: 'manual', rows: await manual([-5, 400000, 'First'], [30, 599001, 'Second']) });
  const [first, second] = (await schedule(U.manager, d.tx)).lines;
  const request_id = crypto.randomUUID();
  const body = { instalment_id: first.id, amount: 100000, paid_on: await dayFrom(-1), method: 'cash', request_id };
  await refused(collect(U.collector, 'payment_record', d.tx, { ...body, request_id: undefined }), 'WS422', /request_required/);
  const one = await collect(U.collector, 'payment_record', d.tx, body);
  const again = await collect(U.collector, 'payment_record', d.tx, body);
  assert.equal(again.replayed, true);
  assert.equal(again.payment_id, one.payment_id);
  assert.equal(await scalar(`select count(*)::int from app_instalment_payments where request_id=$1`, [request_id]), 1);
  assert.equal(await scalar(`select count(*)::int from app_commerce_log where action='payment_recorded' and entity_id=$1`, [one.payment_id]), 1);
  await refused(collect(U.collector, 'payment_record', d.tx, { ...body, amount: 90000 }), 'WS409', /request_reused/);
  await refused(collect(U.collector, 'payment_record', d.tx, { ...body, instalment_id: second.id }), 'WS409', /request_reused/);
  assert.equal(String((await lineOf(d.tx, 0)).paid), '100000');
  PAY = { d, first, second, payment: one.payment_id };
});

await test('C01: overpayment is refused; paying exactly the rest settles the instalment', async () => {
  const { d, first } = PAY;
  await refused(collect(U.collector, 'payment_record', d.tx, { instalment_id: first.id, amount: 300000.01, paid_on: await dayFrom(-1), method: 'cash', request_id: crypto.randomUUID() }),
    'WS422', /payment_over: The payment is more than what is left on this instalment \(300000/);
  await collect(U.collector, 'payment_record', d.tx, { instalment_id: first.id, amount: 300000, paid_on: await dayFrom(-1), method: 'cash', request_id: crypto.randomUUID() });
  assert.equal((await lineOf(d.tx, 0)).status, 'paid');
  await refused(collect(U.collector, 'payment_record', d.tx, { instalment_id: first.id, amount: 1, paid_on: await dayFrom(-1), method: 'cash', request_id: crypto.randomUUID() }), 'WS409', /instalment_settled/);
  const t = (await schedule(U.manager, d.tx)).totals;
  assert.ok(Number(t.paid) <= Number(t.scheduled));
});

await test('C01: a reversal keeps the payment and its history; a recorded payment is never edited or deleted', async () => {
  const { d, payment } = PAY;
  await refused(collect(U.collector, 'payment_void', d.tx, { payment_id: payment }), 'WS422', /reason_required/);
  await collect(U.collector, 'payment_void', d.tx, { payment_id: payment, reason: 'The transfer bounced' });
  const row = (await q(`select * from app_instalment_payments where id=$1`, [payment]))[0];
  assert.equal(String(row.amount), '100000.00');
  assert.equal(row.void_reason, 'The transfer bounced');
  assert.equal(row.voided_by, U.collector);
  assert.ok(row.voided_at);
  const line = await lineOf(d.tx, 0);
  assert.equal(String(line.paid), '300000');
  assert.equal(line.status, 'overdue', 'what the reversal took back is owed again');
  assert.equal(line.payments.find((x) => x.id === payment).void_reason, 'The transfer bounced');
  await refused(collect(U.collector, 'payment_void', d.tx, { payment_id: payment, reason: 'again' }), 'WS409', /payment_voided/);
  assert.deepEqual((await q(`select action from app_commerce_log where entity='payment' and entity_id=$1 order by id`, [payment])).map((x) => x.action), ['payment_recorded', 'payment_voided']);
  // Whatever path writes: no edit, no second reversal, no delete. A removed account's name may go.
  await refused(q(`update app_instalment_payments set amount = 1 where id=$1`, [payment]), 'WS409', /payment_history/);
  await refused(q(`update app_instalment_payments set void_reason = 'changed' where id=$1`, [payment]), 'WS409', /payment_history/);
  await refused(q(`delete from app_instalment_payments where id=$1`, [payment]), 'WS409', /payment_history/);
  const live = (await q(`select id from app_instalment_payments where instalment_id=$1 and voided_at is null limit 1`, [PAY.first.id]))[0].id;
  await refused(q(`update app_instalment_payments set voided_at = now() where id=$1`, [live]), 'WS409', /payment_history/);
  await q(`update app_instalment_payments set recorded_by = null where id=$1`, [live]);
});

// ================================================================ R02: reminders only from the tick
const collectionTasks = async (cid) => q(`select r.id, r.data from records r join models m on m.id=r.model_id where m.name='followups'
  and r.data->>'client_id'=$1 and r.data->'followup_type'->>0 = 'instalment_collection_follow_up'`, [cid]);
const status = async (user) => asUser(user, () => scalar('select public.app_collection_reminder_status()'));

await test('R02: opening Collections creates no reminder; the tick does, and the page sees when it last ran', async () => {
  const d = await confirmed();
  await collect(U.manager, 'schedule_save', d.tx, { source: 'manual', rows: await manual([-2, 500000, 'Late'], [60, 499001, 'Later']) });
  await refused(asUser(U.outsider, () => scalar('select public.app_collection_reminders_run()')), 'WS403', /collections.view/);
  const opened = await asUser(U.yusuf, () => scalar('select public.app_collection_reminders_run()'));
  assert.equal(opened.created, 0);
  assert.equal(opened.ran, false);
  assert.equal((await collectionTasks(d.c)).length, 0, 'opening the page made nothing');
  let s = await status(U.yusuf);
  assert.ok(s.waiting >= 1, 'the due reminder is shown as waiting for the tick');
  assert.equal(s.tick.pg_cron_installed, false);
  assert.equal(s.tick.scheduled, false, 'no schedule exists here, and none was added');
  const before = s.step.runs;
  const res = await tick();
  assert.ok(res.collections.created >= 1, JSON.stringify(res.collections));
  assert.equal((await collectionTasks(d.c)).length, 1);
  s = await status(U.yusuf);
  assert.equal(s.waiting, 0);
  assert.equal(s.step.freshness, 'fresh');
  assert.equal(Number(s.step.runs), Number(before) + 1);
  assert.ok(s.step.last_result.created >= 1);
  assert.ok(s.source.schedules_changed_at);
  // An hour without a run reads as stale; the page says so rather than implying all is well.
  await q(`update app_collection_reminder_runs set last_run_at = now() - interval '1 hour'`);
  assert.equal((await status(U.manager)).step.freshness, 'stale');
  await tick();
  assert.equal((await collectionTasks(d.c)).length, 1, 'the tick makes each reminder once');
});

await test('R02: the tick has no other trigger: no browser can run it, and the step records its failures', async () => {
  await assert.rejects(asUser(U.manager, () => scalar('select public.app_ops_tick()')), /permission denied/);
  await assert.rejects(asUser(U.manager, () => scalar(`select app_private.collection_reminder_tick(now())`)), /permission denied/);
  await reset();
  // A failing step is recorded and alerted, and the tick goes on.
  await db.exec(`ALTER FUNCTION app_private.collection_reminders_due(uuid, timestamptz) RENAME TO collection_reminders_due_hidden`);
  let res;
  try { res = await tick(); }
  finally { await db.exec(`ALTER FUNCTION app_private.collection_reminders_due_hidden(uuid, timestamptz) RENAME TO collection_reminders_due`); }
  assert.ok(res.collections.error, JSON.stringify(res.collections));
  assert.ok('reservations' in res, 'the steps after it still ran');
  const s = await status(U.manager);
  assert.match(s.step.last_error, /collection_reminders_due/);
  assert.ok(s.step.last_error_at);
  assert.equal(await scalar(`select count(*)::int from system_alerts where kind='collection_reminder_failed'`), 1);
  await q(`delete from system_alerts where kind='collection_reminder_failed'`);
});

// ================================================================ R01: the board's counts match their rows
const performance = async (user, from, to, person = null) => asUser(user, () => scalar('select public.app_sales_board_performance($1,$2,$3)', [from, to, person]));
const drill = async (user, key, from, to, person = null) => asUser(user, () => scalar('select public.app_sales_board_drill($1,$2,$3,$4)', [key, from, to, person]));
const ago = (days) => new Date(Date.now() - days * 86400_000).toISOString();

await test('R01: the board\'s activity for the check (synthetic: leads, stages, visits, appointments, tasks, reservations, sales)', async () => {
  const deals_ = [];
  for (const owner of [U.yusuf, U.yusuf, U.nora]) {
    const c = await insert('clients', { client_name: 'Board lead', phone_number: nextPhone(), initial_action: 'none', client_owner: owner }, crypto.randomUUID(), ago(3));
    await q(`update records set data = data || '{"client_stage":"مهتم"}' where id=$1`, [c]);
    deals_.push({ c, owner });
  }
  // One client visits twice (one client in the pipeline, two visits in the outcomes).
  for (const at of [ago(2), ago(1)]) await insert('visits', { client_id: deals_[0].c, sales_rep: U.yusuf, scheduled_datetime: at }, crypto.randomUUID(), at);
  await insert('visits', { client_id: deals_[2].c, sales_rep: U.nora }, crypto.randomUUID(), ago(1));
  // Appointments due in the period: attended, no-show, awaiting a result, cancelled.
  for (const [st, who] of [['completed', U.yusuf], ['no_show', U.yusuf], ['scheduled', U.yusuf], ['cancelled', U.nora]]) {
    await insert('appointments', { client_id: deals_[1].c, sales_rep: who, appointment_date: ago(1), appointment_status: st }, crypto.randomUUID(), ago(2));
  }
  // Tasks due in the period: on time, late, not done.
  const fm = await model('followups');
  for (const [status, done, due] of [['completed', ago(2), ago(2)], ['completed', ago(0.1), ago(3)], ['open', null, ago(2)]]) {
    const id = await insert('followups', { client_id: deals_[0].c, client_name: 'Board lead', followup_type: ['whatsapp_follow_up'],
      followup_status: 'open', scheduled_datetime: due, due_explicit: true, sales_rep: U.yusuf });
    if (status === 'completed') await q(`update records set data = data || $2::jsonb where id=$1`, [id, JSON.stringify({ followup_status: 'completed', call_result: 'interested', actual_datetime: done })]);
    assert.ok(fm);
  }
  // Reservations: two confirmed (one by each agent) and one sold, through the real actions.
  const r1 = await confirmed({ owner: U.yusuf, c: deals_[0].c });
  await confirmed({ owner: U.nora, c: deals_[2].c });
  await deal(U.yusuf, 'set_method', r1.tx, { payment_method: 'cash' });
  await deal(U.yusuf, 'transfer_step', r1.tx, { status: 'completed', deed_number: 'D-BOARD' });
  await requested({ owner: U.yusuf, c: deals_[1].c });
});

/** Every figure on "How sales is going", with the key of the list it opens. */
function figures(p) {
  const out = [];
  for (const s of p.pipeline) {
    out.push([`pipeline ${s.key}`, s.clients, `stage:${s.key}`], [`pipeline ${s.key} moved on`, s.moved_on, `stage:${s.key}:moved`]);
    for (const [b, n] of Object.entries(s.where_now)) out.push([`pipeline ${s.key} now ${b}`, n, `stage:${s.key}:now:${b}`]);
  }
  const o = p.outcomes;
  out.push(['new leads', o.new_leads, 'new_lead'], ['leads called', o.leads_called, 'lead_called'], ['appointments', o.appointments, 'appointment'],
    ['appointments cancelled', o.appointments_cancelled, 'appointment:cancelled'], ['visits', o.visits, 'visit'],
    ['attendance due', o.attendance.due, 'attendance'], ['attended', o.attendance.attended, 'attendance:attended'], ['no-show', o.attendance.no_show, 'attendance:no_show'],
    ['awaiting', o.attendance.awaiting, 'attendance:awaiting'], ['attendance denominator', o.attendance.decided, 'attendance:decided'],
    ['reservations requested', o.reservations_requested, 'reservation_requested'], ['reservations', o.reservations, 'reservation'], ['sales', o.sales, 'sale'],
    ['tasks due', o.tasks.due, 'task_due'], ['tasks on time', o.tasks.on_time, 'task_due:on_time'], ['tasks late', o.tasks.late, 'task_due:late'],
    ['tasks not done', o.tasks.not_done, 'task_due:not_done'], ['tasks pending', o.tasks.pending, 'task_due:pending'], ['tasks denominator', o.tasks.counted, 'task_due:counted'],
    ['appointments ahead', p.open_work.appointments_ahead, 'appointments_ahead']);
  if (p.scope === 'all' && !p.person) out.push(['unassigned tasks', p.open_work.unassigned_tasks, 'unassigned_tasks']);
  return out;
}
const reconcile = async (user, person, label) => {
  const from = ago(14), to = new Date(Date.now() + 3600_000).toISOString();
  const p = await performance(user, from, to, person);
  let checked = 0;
  for (const [name, value, key] of figures(p)) {
    const d = await drill(user, key, from, to, person);
    assert.equal(Number(d.total), Number(value), `${label}: ${name} shows ${value} but its list (${key}) has ${d.total}`);
    checked++;
  }
  // The previous period's figures open the previous period's rows.
  const prev = p.previous_outcomes;
  for (const [name, value, key] of [['previous new leads', prev.new_leads, 'new_lead'], ['previous visits', prev.visits, 'visit'], ['previous sales', prev.sales, 'sale'],
    ['previous reservations', prev.reservations, 'reservation'], ['previous appointments', prev.appointments, 'appointment']]) {
    assert.equal(Number((await drill(user, key, p.previous.from, p.previous.to, person)).total), Number(value), `${label}: ${name}`);
    checked++;
  }
  // Each person's row opens that person's rows; a rate is its numerator over its denominator.
  for (const r of p.people) {
    for (const [field, key] of [['new_leads', 'new_lead'], ['appointments', 'appointment'], ['visits', 'visit'], ['reservations', 'reservation'], ['sales', 'sale']]) {
      assert.equal(Number((await drill(user, key, from, to, r.user.id)).total), Number(r[field].value), `${label}: ${r.user.en} ${field}`);
      checked++;
    }
    const on = Number((await drill(user, 'task_due:on_time', from, to, r.user.id)).total);
    const counted = Number((await drill(user, 'task_due:counted', from, to, r.user.id)).total);
    assert.equal(r.tasks_on_time.value === null ? null : Number(r.tasks_on_time.value), await scalar('select app_private.lz_pct($1,$2)::float8', [on, counted]), `${label}: ${r.user.en} tasks on time`);
    checked++;
  }
  return { p, checked };
};

await test('R01: for the manager, every figure equals the rows its list opens (same scope, period, definition)', async () => {
  const { p, checked } = await reconcile(U.manager, null, 'manager');
  assert.ok(checked > 40, `checked ${checked} figures`);
  const visit = p.pipeline.find((s) => s.key === 'visit');
  assert.ok(p.outcomes.visits > visit.clients, 'the check has a client with two visits: two visits, one client in the pipeline');
  assert.ok(p.outcomes.attendance.due > p.outcomes.attendance.decided, 'and an appointment still awaiting its result');
  assert.ok(p.people.length >= 2);
});

await test('R01: the same holds for one person picked by the manager, and for an agent who sees only their own', async () => {
  await reconcile(U.manager, U.yusuf, 'manager picking yusuf');
  const { p } = await reconcile(U.yusuf, null, 'yusuf');
  assert.equal(p.scope, 'own');
  await refused(drill(U.yusuf, 'visit', ago(14), new Date().toISOString(), U.nora), 'WS403');
});

await test('R01: an unknown denominator stays unknown; an unknown figure is refused', async () => {
  const from = ago(14), to = new Date(Date.now() + 3600_000).toISOString();
  const p = await performance(U.manager, from, to, U.nora);
  assert.equal(p.outcomes.attendance.decided, 0);
  assert.equal(p.outcomes.attendance.pct, null, 'nothing decided: no rate, not 0% or 100%');
  assert.equal(Number((await drill(U.manager, 'attendance:decided', from, to, U.nora)).total), 0);
  await refused(drill(U.manager, 'stage:visit:somewhere', from, to), 'WS422', /Unknown figure/);
  await refused(drill(U.manager, 'stage:nothing', from, to), 'WS422', /Unknown figure/);
  await refused(drill(U.manager, 'visit:a:b', from, to), 'WS422', /Unknown figure/);
});

// ================================================================ the website hand-off (gate)
// The sales request task type, as the live catalogue has it (its own migration needs tables this chain leaves out).
{
  const type = JSON.parse((await import('node:fs')).readFileSync('config/sales-catalog.json', 'utf8')).followup_types.find((t) => t.type === 'sales_request');
  await q(`UPDATE app_sales_policy SET catalog=jsonb_set(catalog,'{followup_types}',catalog->'followup_types'||$1::jsonb) WHERE NOT catalog->'followup_types' @> '[{"type":"sales_request"}]'`, [JSON.stringify([type])]);
  await db.exec(`INSERT INTO app_task_types(workspace_id,key,name_en,name_ar,kind,duration_value,duration_unit,sort)
      SELECT workspace_id,'sales_request','Sales request','طلب موظف مبيعات',kind,duration_value,duration_unit,sort FROM app_task_types WHERE key='whatsapp_follow_up' ON CONFLICT DO NOTHING;
    INSERT INTO app_task_type_roles(task_type_id,role_id)
      SELECT n.id,r.role_id FROM app_task_types n JOIN app_task_types o ON o.workspace_id=n.workspace_id AND o.key='whatsapp_follow_up'
      JOIN app_task_type_roles r ON r.task_type_id=o.id WHERE n.key='sales_request' ON CONFLICT DO NOTHING;`);
}
const fromSite = async (p) => scalar('select app_private.reservation_request_create($1)', [JSON.stringify({ source: 'website', source_ref: 'website:' + crypto.randomUUID(), ...p })]);
const siteRequests = async (user, status = 'open') => asUser(user, () => scalar('select public.app_reservation_requests($1)', [status]));
const requestAction = async (user, action, id, p = {}) => asUser(user, () => scalar('select public.app_reservation_request_action($1,$2,$3)', [action, id, JSON.stringify(p)]));

await test('Gate: the first reservation started on the website reaches confirmation', async () => {
  // The website's intake has the client (sales_intake) and hands over what the customer sent.
  const unit = await mkUnit();
  const c = await client(U.yusuf);
  const source_ref = 'website:' + crypto.randomUUID();
  const made = await fromSite({ client_id: c, unit_id: unit, source_ref, name: 'Synthetic Buyer', phone: '0551112222', message: 'I want this unit', lang: 'ar' });
  assert.equal(made.status, 'new');
  assert.ok(made.task_id, 'the client\'s owner has a next step');
  const task = await data(made.task_id);
  assert.equal(task.followup_type[0], 'sales_request');
  assert.equal(task.sales_rep, U.yusuf);
  const again = await fromSite({ client_id: c, unit_id: unit, source_ref });
  assert.equal(again.request_id, made.request_id);
  assert.equal(again.duplicate, true);
  // Seen in scope, like deals.
  assert.ok((await siteRequests(U.yusuf)).requests.some((r) => r.id === made.request_id));
  assert.ok(!(await siteRequests(U.nora)).requests.some((r) => r.id === made.request_id));
  const row = (await siteRequests(U.manager)).requests.find((r) => r.id === made.request_id);
  assert.equal(row.submitted.name, 'Synthetic Buyer');
  assert.equal(row.unit.id, unit);
  await refused(siteRequests(U.outsider), 'WS403', /reservation_requests.view/);
  // The agent starts it with the reservation tool: the draft links the request.
  const tx = (await generate(U.yusuf, unit, c, { source_request_id: made.request_id })).transaction_id;
  const started = (await q(`select * from app_reservation_requests where id=$1`, [made.request_id]))[0];
  assert.equal(started.status, 'started');
  assert.equal(started.reservation_id, tx);
  assert.equal(started.started_by, U.yusuf);
  assert.equal((await data(tx)).source_request_id, made.request_id);
  await refused(generate(U.yusuf, await mkUnit(), c, { source_request_id: made.request_id }), 'WS409', /request_closed/);
  // The customer's link: opened, the frozen document signed, the receipt uploaded.
  const link = await staff(U.yusuf, 'create_link', tx, { channel: 'link' });
  const th = await sha(link.token), session = await sha('s-website');
  assert.equal((await pub('open', { token_hash: th })).state, 'active');
  assert.equal((await openSession({ token_hash: th, session_hash: session })).ok, true);
  const view = await pub('view', { token_hash: th, session_hash: session });
  assert.deepEqual(await pub('sign', { token_hash: th, session_hash: session, name: 'Synthetic Buyer', image: PNG, document_hash: view.document_hash }), { ok: true });
  const target = await pub('receipt_target', { token_hash: th, session_hash: session, mime: 'image/jpeg', size: 50_000 });
  await q(`insert into storage.objects(bucket_id,name,metadata) values('wassel-files',$1,$2)`, [target.path, JSON.stringify({ size: 50000, mimetype: 'image/jpeg' })]);
  assert.deepEqual(await pub('receipt_attach', { token_hash: th, session_hash: session, file_id: target.file_id, path: target.path }), { ok: true });
  const before = await data(tx);
  assert.equal(before.reservation_status, 'draft', 'the receipt alone confirms nothing');
  assert.ok(before.sent_at && before.client_signed_at && before.payment_evidence_file_id);
  // Confirmed by the agent who owns the client: the reservation and the unit together.
  await inv(U.yusuf, 'confirm_reservation', unit, tx);
  assert.equal((await data(tx)).reservation_status, 'confirmed');
  assert.equal(await unitStatus(unit), 'reserved');
  assert.equal((await siteRequests(U.yusuf, 'all')).requests.find((r) => r.id === made.request_id).reservation.status, 'confirmed');
  const evs = (await linkEvents(tx)).map((e) => e.event);
  for (const e of ['link_created', 'link_opened', 'client_signed', 'receipt_uploaded']) assert.ok(evs.includes(e), e);
  assert.ok((await events(tx)).some((e) => e.action === 'confirm_reservation' && e.actor_id === U.yusuf));
});

await test('Website hand-off: a unit no longer open keeps the request; declining needs a reason; failures are visible', async () => {
  const sold = await confirmed();
  await deal(U.yusuf, 'set_method', sold.tx, { payment_method: 'cash' });
  await deal(U.yusuf, 'transfer_step', sold.tx, { status: 'completed', deed_number: 'D-SITE' });
  const c = await client(U.nora);
  const late = await fromSite({ client_id: c, unit_id: sold.u, name: 'Synthetic Late Buyer', phone: '0551113333' });
  assert.equal(late.status, 'unit_unavailable', 'kept, so the client is still called');
  await refused(requestAction(U.yusuf, 'decline', late.request_id, { reason: 'x' }), 'WS404', /request_not_found/);
  await refused(requestAction(U.nora, 'decline', late.request_id), 'WS422', /reason_required/);
  await requestAction(U.nora, 'decline', late.request_id, { reason: 'Sold; offered unit L-2 instead' });
  const r = (await q(`select * from app_reservation_requests where id=$1`, [late.request_id]))[0];
  assert.equal(r.status, 'declined');
  assert.equal(r.declined_by, U.nora);
  assert.equal(r.decline_reason, 'Sold; offered unit L-2 instead');
  assert.ok(r.declined_at);
  await refused(requestAction(U.nora, 'decline', late.request_id, { reason: 'again' }), 'WS409', /request_closed/);
  await assert.rejects(scalar('select app_private.reservation_request_create($1)', [JSON.stringify({ source: 'website', source_ref: 'website:x', client_id: uuid(999) })]), /client_not_found/);
  // The task cannot be made: the request still stands, says so, and raises an alert.
  const owner = await client(U.yusuf), plot = await mkUnit();
  await db.exec(`ALTER FUNCTION app_private.sales_task(uuid,text,timestamptz,text,jsonb) RENAME TO sales_task_hidden`);
  let other;
  try { other = await fromSite({ client_id: owner, unit_id: plot, name: 'Synthetic Buyer Two', phone: '0551114444' }); }
  finally { await db.exec(`ALTER FUNCTION app_private.sales_task_hidden(uuid,text,timestamptz,text,jsonb) RENAME TO sales_task`); }
  assert.equal(other.status, 'new');
  assert.match(other.task_error, /sales_task/, 'the request says it has no task');
  assert.equal((await siteRequests(U.yusuf)).requests.find((x) => x.id === other.request_id).task_error, other.task_error);
  assert.equal(await scalar(`select count(*)::int from system_alerts where kind='reservation_request_task_failed'`), 1);
  await q(`delete from system_alerts where kind='reservation_request_task_failed'`);
  // Every catalogue key has both labels.
  for (const k of ['reservation_requests.view', 'reservation_requests.manage']) {
    const row = (await q(`select * from app_permission_catalog where key=$1`, [k]))[0];
    assert.ok(row.label_ar && row.label_en && /[؀-ۿ]/.test(row.label_ar), k);
  }
  const seeded = Object.fromEntries((await q(`select permission_key, scope from app_workspace_role_permissions where role_id=$1`, [await role('agent')])).map((x) => [x.permission_key, x.scope]));
  assert.equal(seeded['reservation_requests.view'], seeded['deals.view'], 'the same scope as deals');
});

console.log(`\n${passed} lead-to-keys checks passed, 0 failed`);
