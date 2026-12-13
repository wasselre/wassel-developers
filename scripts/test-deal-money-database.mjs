// Local PGlite checks for 20261213210000 and 20261213211000 (Sales review points 22 and 23): a cancelled deal's money,
// its refunds, deductions and the two-person rule. The chain of "from lead to keys", the broker
// review, the commission timing and, when its file is there, «not interested», in
// their release order; then this migration. The numbers in the labels are the test list in the
// design. Synthetic data only; nothing is sent.
// Run with: node scripts/test-deal-money-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootLeadToKeys, FEATURE, load, loadBeforeMoney, U, uuid } from './lib/lead-to-keys-database.mjs';

// On a Postgres on this computer instead, followed by the pairs of actions at the same moment:
// DEAL_MONEY_POSTGRES=postgres://tester@127.0.0.1:54999/postgres node scripts/test-deal-money-database.mjs
const LOCAL = process.env.DEAL_MONEY_POSTGRES;
const db = LOCAL ? await bootLeadToKeys(await (await import('./lib/local-postgres.mjs')).emptyLocalPostgres(LOCAL)) : await bootLeadToKeys();
for (const file of FEATURE) await load(db, file);
await loadBeforeMoney(db);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.app_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);

const P = { ...U, manager2: uuid(21), asker: uuid(22), approver: uuid(23), payer: uuid(24), reader: uuid(25), stock: uuid(26), owner2: uuid(27) };
for (const name of ['manager2', 'asker', 'approver', 'payer', 'reader', 'stock', 'owner2']) {
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [P[name], name, `${name}@example.test`, uuid(100)]);
}
await q('insert into app_system_owners(user_id) values($1)', [P.owner2]);
await as(P.owner);
for (const u of ['manager', 'manager2']) await access('member_save', { user_id: P[u], role_ids: [await role('manager')] });
await access('member_save', { user_id: P.service, role_ids: [await role('customer_service')] });
for (const u of ['yusuf', 'nora']) await access('member_save', { user_id: P[u], role_ids: [await role('agent')] });
await reset();
await q(`update app_capacity set per_day = 1000`);

const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const insert = async (name, d, id = crypto.randomUUID()) => {
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(d)]);
  return id;
};
let phoneSeq = 0, unitSeq = 0;
const client = async (owner) => insert('clients', { client_name: 'Synthetic client ' + (++phoneSeq), phone_number: '05514' + String(10000 + phoneSeq), initial_action: 'none', client_owner: owner });
const inv = async (user, action, unit, tx, payload = {}) => asUser(user, () => scalar('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx ?? null, JSON.stringify(payload)]));
const setData = async (id, patch) => {
  await db.exec(`select set_config('app.inventory_action','on',false)`);
  try { await q('update records set data = data || $2::jsonb where id = $1', [id, JSON.stringify(patch)]); } finally { await db.exec(`select set_config('app.inventory_action','off',false)`); }
};
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');
{
  const f = await asUser(P.manager, () => scalar('select public.app_reservation_form_get()'));
  await asUser(P.manager, () => scalar('select public.app_reservation_form_save($1,$2)', [JSON.stringify({ ...f.form, terms: ['Synthetic term'],
    bank: { name: 'Synthetic bank', account_name: 'Synthetic developer', iban: 'SA' + '0'.repeat(22) }, fee: 20000, days: 30,
    signatory: { name: 'Synthetic Signatory', title: 'Manager' }, signature_image: PNG }), f.version]));
}
const PJ = await insert('all_projects', { project_name: 'Synthetic project one' });
const PJ2 = await insert('all_projects', { project_name: 'Synthetic project two' });
const mkUnit = async (project = PJ) => insert('units', { project_id: project, unit_number: 'M' + (++unitSeq), total_price: 800000, unit_status: 'available', unit_type: 'دور' });
const file = async (user, record = null, confidentiality = 'internal') => {
  const id = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path,confidentiality) values($1,'application/pdf',$2,$3,$4,$5)`, [id, record, user, 'synthetic/' + id, confidentiality]);
  return id;
};
/** A request: sent and signed, with a receipt unless told otherwise. The deposit is 20,000. */
const requested = async ({ owner = P.yusuf, receipt = true, c = null, project = PJ } = {}) => {
  const cid = c ?? await client(owner), u = await mkUnit(project);
  const tx = (await asUser(owner, () => scalar('select public.app_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), u, JSON.stringify({ client_id: cid, sales_rep: owner, agreed_price: 800000,
    reservation_amount: 20000, reservation_days: 30, payment_status: 'pending', document_fields: { client_id_number: '1000000001', client_phone: '0551234567' } }), JSON.stringify({ type: 'doc', content: [] })]))).transaction_id;
  await inv(owner, 'mark_reservation_sent', u, tx, { channel: 'other' });
  await inv(owner, 'attach_reservation_file', u, tx, { kind: 'signed_document', file_id: await file(owner, tx) });
  if (receipt) await inv(owner, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: await file(owner, tx) });
  return { c: cid, u, tx, owner };
};
const confirmed = async (o) => { const d = await requested(o); await inv(d.owner, 'confirm_reservation', d.u, d.tx); return d; };
const collect = async (user, action, tx, p = {}) => asUser(user, () => scalar('select public.app_collection_action($1,$2,$3)', [action, tx, JSON.stringify(p)]));
const dayFrom = async (n) => scalar('select (app_private.commerce_today() + $1::int)::text', [n]);
const today = await dayFrom(0);
/** Instalments of 100,000 and the rest, with the first one paid. */
const withPayment = async (o, amount = 100000) => {
  const d = await confirmed(o);
  await collect(P.manager, 'schedule_save', d.tx, { source: 'manual', rows: [{ due_date: today, amount: 100000, label_en: 'One' }, { due_date: await dayFrom(90), amount: 680000, label_en: 'Two' }] });
  const line = (await asUser(P.manager, () => scalar('select public.app_deal_schedule($1)', [d.tx]))).lines[0];
  d.line = line.id;
  if (amount) d.payment = (await pay(d, amount)).payment_id;
  return d;
};
const pay = async (d, amount) => collect(P.manager, 'payment_record', d.tx, { instalment_id: d.line, amount, paid_on: today, method: 'bank_transfer', reference: 'IN-1', request_id: crypto.randomUUID() });

/** Refused with this code; the message says why; nothing about the deal's money changed. */
const refused = async (promise, code, pattern) => {
  await assert.rejects(promise, (e) => { assert.equal(e.code, code, `${e.message} (${e.code})`); if (pattern) assert.match(e.message, pattern); return true; });
  await reset();
};
let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) {
    console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 5).join(' | ') ?? '');
    await reset(); console.error('system alerts:', JSON.stringify(await q(`select kind, detail from system_alerts order by id desc limit 5`)));
    process.exit(1);
  }
}

// ================================================================ before the release
// Refunds as they were recorded until now, then the migration.
const OLD = {};
{
  const closed = async (d) => { await inv(P.manager, 'cancel_reservation', d.u, d.tx, { reason: 'Client withdrew' }); return d; };
  OLD.none = await closed(await confirmed());
  OLD.empty = await closed(await requested({ receipt: false }));
  OLD.requested = await closed(await confirmed()); await inv(P.manager, 'request_refund', OLD.requested.u, OLD.requested.tx, { refund_amount: 15000, notes: 'Old note' });
  OLD.approved = await closed(await confirmed()); await inv(P.manager, 'request_refund', OLD.approved.u, OLD.approved.tx, { refund_amount: 20000 }); await inv(P.manager2, 'approve_refund', OLD.approved.u, OLD.approved.tx);
  OLD.paid = await closed(await confirmed());
  OLD.left = await closed(await withPayment());
  for (const d of [OLD.paid, OLD.left]) { await inv(P.manager, 'request_refund', d.u, d.tx, { refund_amount: 20000 }); await inv(P.manager, 'approve_refund', d.u, d.tx); await inv(P.manager, 'mark_refund_paid', d.u, d.tx); }
  OLD.reversed = await withPayment();
  await collect(P.manager, 'payment_void', OLD.reversed.tx, { payment_id: OLD.reversed.payment, reason: 'Wrong entry' });
  await setData(OLD.reversed.tx, { payment_evidence_file_id: null, payment_confirmed_at: null, confirmed_at: null, payment_status: 'pending' });
  await inv(P.manager2, 'cancel_reservation', OLD.reversed.u, OLD.reversed.tx, { reason: 'Client withdrew' });
  OLD.data = await q(`select id, data from records where data ? 'refund_status' order by id`);
}
await load(db, '_deal_money.sql');
{
  const d = await confirmed();
  await refused(inv(P.manager, 'cancel_reservation', d.u, d.tx, { reason: 'x', money: { kind: 'move', request_id: crypto.randomUUID() } }), 'WS422', /move_not_ready/);
}
await load(db, '_deal_moves.sql');
const BEFORE_190000 = await q('select id, data, version from records order by id');
await load(db, '_unconfirmed_payment.sql');
assert.deepEqual(await q('select id, data, version from records order by id'), BEFORE_190000, 'the rule for payments nobody confirmed changes no record');
await db.exec(`ALTER TABLE public.files ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.files TO authenticated;`);

// One refund permission each, and a person who cancels only through the inventory permission.
await as(P.owner);
const mkRole = async (name, permissions) => {
  await access('role_save', { name_en: name, name_ar: name, permissions });
  return scalar('select id from app_workspace_roles where workspace_id=$1 and name_en=$2', [SALES, name]);
};
const sees = { key: 'deals.view', scope: 'all' };
await access('member_save', { user_id: P.asker, role_ids: [await mkRole('Asker', [sees, { key: 'refunds.request' }])] });
await access('member_save', { user_id: P.approver, role_ids: [await mkRole('Approver', [sees, { key: 'refunds.approve' }])] });
await access('member_save', { user_id: P.payer, role_ids: [await mkRole('Payer', [sees, { key: 'refunds.pay' }])] });
await access('member_save', { user_id: P.reader, role_ids: [await mkRole('Deal reader', [sees])] });
await reset();

const money = (user, tx) => asUser(user, () => scalar('select public.app_deal_money($1)', [tx]));
const act = (user, action, tx, p = {}) => asUser(user, () => scalar('select public.app_deal_money_action($1,$2,$3)', [action, tx, JSON.stringify(p)]));
const ask = (user, d, kind, amount, extra = {}) => act(user, 'request', d.tx, { kind, amount, reason: 'Agreed with the client', request_id: crypto.randomUUID(), ...(kind === 'deduction' ? { deduction_type: 'admin_fee' } : {}), ...extra });
const PROOF = { paid_on: today, method: 'bank_transfer', reference: 'OUT-1' };
const decision = (kind, extra = {}) => ({ reason: 'Client withdrew', money: { kind, request_id: crypto.randomUUID(), ...(kind === 'keep' ? { reason: 'The contract keeps it' } : {}), ...extra } });
const cancel = async (d, payload, user = P.manager) => { await inv(user, 'cancel_reservation', d.u, d.tx, payload); return d; };
const steps = async (tx) => q('select * from app_deal_money_steps where reservation_id=$1 order by requested_at, id', [tx]);
const totals = async (tx) => { const t = (await money(P.manager, tx)).totals; return [t.paid, t.kept, t.refunded, t.waiting, t.available].map(Number); };
const state = async (tx) => (await money(P.manager, tx)).state;
const deals = async (user) => (await asUser(user, () => scalar('select public.app_deals()'))).deals;
const row = async (tx, user = P.manager) => (await deals(user)).find((d) => d.id === tx);
const log = async (id) => q('select action, actor_id, details from app_commerce_log where entity_id=$1 order by id', [id]);
const settings = (user, two_people) => asUser(user, () => scalar('select public.app_refund_settings_save($1)', [JSON.stringify({ two_people })]));

// ================================================================ the amounts
await test('1: the worked example, line by line: paid 120,000; 5,000 kept; refunds of 50,000 and 25,000; the rest kept', async () => {
  const d = await withPayment();
  await cancel(d, decision('refund', { amount: 50000 }));
  assert.deepEqual(await totals(d.tx), [120000, 0, 0, 50000, 70000]);
  const [first] = await steps(d.tx);
  const fee = (await ask(P.asker, d, 'deduction', 5000, { evidence: 'Clause 7' })).step_id;
  assert.deepEqual(await totals(d.tx), [120000, 0, 0, 55000, 65000], 'what waits holds its amount');
  await act(P.approver, 'approve', d.tx, { step_id: fee });
  assert.deepEqual(await totals(d.tx), [120000, 5000, 0, 50000, 65000]);
  await act(P.approver, 'approve', d.tx, { step_id: first.id });
  assert.equal(await state(d.tx), 'to_pay');
  await act(P.payer, 'pay', d.tx, { step_id: first.id, ...PROOF });
  assert.deepEqual(await totals(d.tx), [120000, 5000, 50000, 0, 65000]);
  assert.equal(await state(d.tx), 'open');
  const second = (await ask(P.asker, d, 'refund', 25000)).step_id;
  await act(P.approver, 'approve', d.tx, { step_id: second });
  await act(P.payer, 'pay', d.tx, { step_id: second, ...PROOF, reference: 'OUT-2' });
  const rest = (await ask(P.asker, d, 'keep')).step_id;
  await act(P.approver, 'approve', d.tx, { step_id: rest });
  assert.deepEqual(await totals(d.tx), [120000, 45000, 75000, 0, 0]);
  assert.equal(await state(d.tx), 'settled');
  assert.equal((await steps(d.tx)).find((s) => s.id === rest).deduction_type, 'no_refund');
});

await test('2, 3: more than available is refused, to the halala; a rejected request frees its amount', async () => {
  const d = await cancel(await withPayment(), decision('refund', { amount: 100000 }));
  await refused(ask(P.asker, d, 'refund', 20000.01), 'WS422', /money_over: .*20000/);
  for (const bad of [0, -5, 10.005, 'abc', null]) await refused(ask(P.asker, d, 'refund', bad), 'WS422', /money_amount/);
  const half = (await ask(P.asker, d, 'refund', 19999.99)).step_id;
  await refused(ask(P.asker, d, 'refund', 0.02), 'WS422', /money_over/);
  await act(P.approver, 'reject', d.tx, { step_id: half, reason: 'Wrong amount' });
  assert.deepEqual(await totals(d.tx), [120000, 0, 0, 100000, 20000]);
  await ask(P.asker, d, 'refund', 20000);
  assert.deepEqual(await totals(d.tx), [120000, 0, 0, 120000, 0]);
  assert.notEqual(await state(d.tx), 'settled', 'a request that waits is not settled');
});

const check = async (user, tx) => (await money(user, tx)).deposit_checks[0];
const lastCheck = async (tx) => (await q('select id from app_deal_deposit_checks where reservation_id=$1 order by requested_at desc, id limit 1', [tx]))[0].id;
const typed = (amount, extra = {}) => decision('refund', { received_amount: amount, received_note: 'Bank statement', ...extra });
const unsettled = async (tx) => {
  assert.ok(!['settled', null].includes((await row(tx)).money_state), 'it stays in the list, saying what it waits for');
  const alarm = (await q(`select detail from app_private.board_alarm_conditions($1, now() + interval '30 days') where rule='refund_pending' and subject_id=$2`, [SALES, tx]))[0];
  assert.equal(alarm?.detail.money_state, (await row(tx)).money_state, 'and on the board');
};

await test('4: a deposit saved as 0 or never confirmed is typed, with its limits', async () => {
  const zero = await confirmed(); await setData(zero.tx, { reservation_amount: 0 });
  await refused(cancel(zero, decision('refund')), 'WS422', /received_amount/);
  await refused(cancel(zero, typed(800000.01)), 'WS422', /received_amount/);
  await refused(cancel(zero, decision('refund', { received_amount: 12500 })), 'WS422', /received_note/);
  await cancel(zero, typed(12500));
  assert.deepEqual(await totals(zero.tx), [12500, 0, 0, 12500, 0]);
  assert.equal((await money(P.manager, zero.tx)).settlement.deposit_source, 'typed');
  // The amount on the reservation itself needs nobody else.
  const full = await cancel(await requested(), decision('refund', { received_amount: 20000 }));
  assert.equal(await state(full.tx), 'to_approve');
  await refused(act(P.asker, 'correct_deposit', full.tx, { received_amount: 10000, reason: 'Bank statement' }), 'WS409', /deposit_used/);
  await refused(act(P.asker, 'correct_deposit', full.tx, { received_amount: 25000 }), 'WS422', /reason_required/);
  await act(P.asker, 'correct_deposit', full.tx, { received_amount: 25000, reason: 'Bank statement' });
  assert.equal(await state(full.tx), 'deposit_check', 'nobody confirmed more than the reservation amount either');
  await act(P.approver, 'approve_deposit', full.tx, { check_id: await lastCheck(full.tx) });
  assert.deepEqual(await totals(full.tx), [25000, 0, 0, 20000, 5000]);
  const sure = await cancel(await confirmed(), decision('refund'));
  await refused(act(P.asker, 'correct_deposit', sure.tx, { received_amount: 1, reason: 'x' }), 'WS409', /deposit_confirmed/);
});

await test('28: nobody makes the client\'s money disappear alone by typing 0, system owners included', async () => {
  for (const who of [P.manager, P.owner]) {
    const d = await requested();
    for (const note of [undefined, '  ']) await refused(cancel(d, decision('refund', { received_amount: 0, received_note: note }), who), 'WS422', /received_note/);
    await cancel(d, { reason: 'Client withdrew', money: { received_amount: 0, received_note: 'The transfer bounced' } }, who);
    assert.equal((await data(d.tx)).reservation_status, 'cancelled');
    assert.deepEqual(await steps(d.tx), []);
    assert.equal(await state(d.tx), 'deposit_check');
    await unsettled(d.tx);
    const c = await check(who, d.tx);
    assert.deepEqual([Number(c.amount), Number(c.reservation_amount), c.note, c.status, c.blocked], [0, 20000, 'The transfer bounced', 'requested', 'own_request']);
    const receipt = (await data(d.tx)).payment_evidence_file_id;
    assert.equal((await money(P.approver, d.tx)).evidence_file_id, receipt);
    const opens = (user) => asUser(user, async () => (await q('select id from files where id=$1', [receipt])).length === 1);
    assert.deepEqual([await opens(P.approver), await opens(P.reader), await opens(P.outsider)], [true, false, false], 'whoever agrees to the amount opens the receipt');
    await refused(act(who, 'approve_deposit', d.tx, { check_id: c.id }), 'WS403', /two_people_request/);
    for (const user of [P.asker, P.payer, P.reader, P.yusuf]) for (const action of ['approve_deposit', 'reject_deposit']) await refused(act(user, action, d.tx, { check_id: c.id, reason: 'x' }), 'WS403', /refunds.approve/);
    await act(P.approver, 'approve_deposit', d.tx, { check_id: c.id });
    assert.equal(await state(d.tx), null);
    await refused(act(P.approver, 'approve_deposit', d.tx, { check_id: c.id }), 'WS409', /money_state/);
    assert.equal((await money(P.manager, d.tx)).settlement.deposit_agreed, true);
  }
});

await test('28: a smaller amount refunded in full waits too; not agreed to, it is typed again', async () => {
  const d = await requested(); await setData(d.tx, { reservation_amount: 100000 });
  await cancel(d, typed(20000));
  assert.deepEqual(await totals(d.tx), [20000, 0, 0, 20000, 0]);
  const [s] = await steps(d.tx);
  await refused(act(P.approver, 'approve', d.tx, { step_id: s.id }), 'WS409', /deposit_waiting/);
  assert.equal(await state(d.tx), 'deposit_check');
  await refused(act(P.approver, 'reject_deposit', d.tx, { check_id: await lastCheck(d.tx) }), 'WS422', /reason_required/);
  await act(P.approver, 'reject_deposit', d.tx, { check_id: await lastCheck(d.tx), reason: 'The bank shows 100,000' });
  assert.equal(await state(d.tx), 'deposit_retype');
  await unsettled(d.tx);
  await refused(act(P.approver, 'approve', d.tx, { step_id: s.id }), 'WS409', /deposit_waiting/);
  // Typed again, still below: it waits again. Then the whole amount: nobody else is needed.
  await act(P.asker, 'correct_deposit', d.tx, { received_amount: 60000, reason: 'Another statement' });
  const stale = await lastCheck(d.tx);
  assert.equal(await state(d.tx), 'deposit_check');
  await act(P.asker, 'correct_deposit', d.tx, { received_amount: 100000, reason: 'It did arrive' });
  await refused(act(P.approver, 'approve_deposit', d.tx, { check_id: stale }), 'WS409', /money_state/);
  assert.deepEqual(await totals(d.tx), [100000, 0, 0, 20000, 80000]);
  await act(P.approver, 'approve', d.tx, { step_id: s.id });
  await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
  assert.equal(await state(d.tx), 'open');
  assert.deepEqual((await q('select amount::int a, status from app_deal_deposit_checks where reservation_id=$1 order by requested_at', [d.tx])).map((c) => [c.a, c.status]), [[20000, 'rejected'], [60000, 'replaced']]);
});

await test('28: lowering an amount later waits for somebody else; until then the old one counts', async () => {
  for (const who of [P.manager, P.owner]) {
    const d = await cancel(await requested(), typed(50000, { amount: 5000 }), who);
    await act(P.approver, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) });
    assert.equal(await state(d.tx), 'to_approve');
    await act(who, 'correct_deposit', d.tx, { received_amount: 30000, reason: 'Typed too much' });
    assert.equal(await state(d.tx), 'deposit_check', 'above the reservation amount, but lower than before');
    assert.deepEqual(await totals(d.tx), [50000, 0, 0, 5000, 45000]);
    await refused(act(who, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) }), 'WS403', /two_people_request/);
    // What is asked for meanwhile is safe: the lower amount no longer covers it.
    const big = (await ask(P.asker, d, 'refund', 45000)).step_id;
    await refused(act(P.approver, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) }), 'WS409', /deposit_used/);
    await act(P.approver, 'reject', d.tx, { step_id: big, reason: 'Too much' });
    await act(P.approver, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) });
    assert.deepEqual(await totals(d.tx), [30000, 0, 0, 5000, 25000]);
    await act(who, 'correct_deposit', d.tx, { received_amount: 6000, reason: 'Again' });
    await act(P.approver, 'reject_deposit', d.tx, { check_id: await lastCheck(d.tx), reason: 'No' });
    assert.deepEqual([await state(d.tx), await totals(d.tx)], ['to_approve', [30000, 0, 0, 5000, 25000]], 'not agreed to: the old amount stays');
    // Typing back what already counts only takes the waiting one away.
    await act(who, 'correct_deposit', d.tx, { received_amount: 6000, reason: 'Again' });
    await act(who, 'correct_deposit', d.tx, { received_amount: 30000, reason: 'It was right' });
    assert.equal(await state(d.tx), 'to_approve');
  }
});

await test('28: with no reservation amount every typed amount is checked; the company switch turns the second person off', async () => {
  for (const amount of [0, null]) {
    const d = await requested(); await setData(d.tx, { reservation_amount: amount });
    await cancel(d, typed(70000));
    assert.equal(await state(d.tx), 'deposit_check');
    await act(P.manager, 'correct_deposit', d.tx, { received_amount: 90000, reason: 'Two transfers' });
    assert.equal(await state(d.tx), 'deposit_check', 'a higher one too: there is nothing to compare it to');
    await refused(act(P.manager, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) }), 'WS403', /two_people_request/);
    await settings(P.manager, false);
    await act(P.manager, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) });
    await settings(P.manager, true);
    assert.deepEqual(await totals(d.tx), [90000, 0, 0, 70000, 20000]);
  }
});

await test('29: somebody other than the client receives a refund only as approved', async () => {
  const d = await confirmed();
  await refused(cancel(d, decision('refund', { payee: 'The client\'s father' })), 'WS422', /payee_reason/);
  await refused(cancel(d, decision('keep', { payee: 'A', payee_reason: 'B' })), 'WS422', /payee_refund/);
  await cancel(d, decision('refund', { amount: 15000, payee: 'The client\'s father', payee_reason: 'He paid the deposit' }));
  const [s] = await steps(d.tx);
  const shown = (await money(P.approver, d.tx)).steps[0];
  assert.deepEqual([shown.payee, shown.payee_reason], ['The client\'s father', 'He paid the deposit']);
  await act(P.approver, 'approve', d.tx, { step_id: s.id });
  for (const user of [P.payer, P.owner2]) for (const payee of ['Somebody else', '', null]) await refused(act(user, 'pay', d.tx, { step_id: s.id, ...PROOF, payee }), 'WS409', /payee_fixed/);
  await refused(q(`update app_deal_money_steps set payee='Somebody else' where id=$1`, [s.id]), 'WS409', /money_history/);
  await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
  assert.equal((await steps(d.tx))[0].payee, 'The client\'s father');
  // No name means the client, and the payer cannot put one in.
  const own = (await ask(P.asker, d, 'refund', 1000)).step_id;
  await act(P.approver, 'approve', d.tx, { step_id: own });
  await refused(act(P.payer, 'pay', d.tx, { step_id: own, ...PROOF, payee: 'Somebody else' }), 'WS409', /payee_fixed/);
  // The same request id with another payee is not the same request.
  const p = { kind: 'refund', amount: 500, reason: 'x', request_id: crypto.randomUUID() };
  await act(P.asker, 'request', d.tx, p);
  await refused(act(P.asker, 'request', d.tx, { ...p, payee: 'Somebody else', payee_reason: 'x' }), 'WS409', /request_reused/);
});

await test('30: money may have arrived with no receipt on the deal: cancelling asks', async () => {
  const cases = [
    ['confirmed, older than the receipt rule', await confirmed(), { payment_evidence_file_id: null, payment_confirmed_at: null, confirmed_at: null }],
    ['a cheque received', await requested({ receipt: false }), { payment_status: 'cheque_received' }],
    ['paid', await requested({ receipt: false }), { payment_status: 'paid' }],
  ];
  for (const [label, d, patch] of cases) {
    await setData(d.tx, patch);
    await refused(cancel(d, { reason: 'Client withdrew' }), 'WS422', /money_decision_required/);
    await refused(cancel(d, decision('refund')), 'WS422', /received_amount/);
    await cancel(d, { reason: 'Client withdrew', money: { received_amount: 0, received_note: 'Nothing arrived' } });
    assert.equal(await state(d.tx), 'deposit_check', label);
  }
  // Confirmed at its amount, with the receipt missing: that amount.
  const sure = await confirmed(); await setData(sure.tx, { payment_evidence_file_id: null });
  await cancel(sure, decision('refund'));
  assert.deepEqual(await totals(sure.tx), [20000, 0, 0, 20000, 0]);
  // Nothing says money arrived: it closes as it always did.
  const none = await cancel(await requested({ receipt: false }), { reason: 'Client withdrew' });
  assert.equal(await state(none.tx), null);
});

// A payment nobody confirmed (20261215210000).
const CHEQUE = { payment_status: 'cheque_received' };
await test('unconfirmed: what counts without a colleague, and what waits for one', async () => {
  const cases = [ // what stands behind the payment, the amount typed on a reservation of 20,000, whether a colleague is needed
    ['receipt', true, {}, 20000, false], ['receipt', true, {}, 19999, true], ['receipt', true, {}, 20001, true], ['receipt', true, {}, 0, true],
    ['cheque', true, CHEQUE, 20000, true], ['cheque', true, CHEQUE, 5000, true], ['cheque', true, CHEQUE, 30000, true], ['cheque', true, CHEQUE, 0, true],
    ['cheque', false, CHEQUE, 20000, true], ['cheque', false, CHEQUE, 0, true], ['none', false, { payment_status: 'paid' }, 20000, true],
  ];
  for (const [behind, receipt, patch, amount, waits] of cases) {
    const label = `${behind}, receipt ${receipt}, ${amount}`, d = await requested({ receipt }); await setData(d.tx, patch);
    assert.equal((await money(P.manager, d.tx)).unconfirmed, behind, label);
    const p = { received_amount: amount, ...(amount ? { kind: 'refund', amount, request_id: crypto.randomUUID() } : {}) };
    if (waits) await refused(cancel(d, { reason: 'x', money: p }), 'WS422', /received_note/);
    await cancel(d, { reason: 'x', money: { ...p, ...(waits ? { received_note: 'Bank statement' } : {}) } });
    assert.equal(await state(d.tx), waits ? 'deposit_check' : 'to_approve', label);
    const m = await money(P.approver, d.tx); assert.equal(m.unconfirmed, behind, 'whoever agrees or approves is told');
    if (!waits) continue;
    const [s] = await steps(d.tx), check_id = await lastCheck(d.tx);
    for (const user of [P.approver, P.manager]) if (s) await refused(act(user, 'approve', d.tx, { step_id: s.id }), 'WS409', /deposit_waiting/);
    await refused(act(P.manager, 'approve_deposit', d.tx, { check_id }), 'WS403', /two_people_request/);
    await act(P.approver, 'approve_deposit', d.tx, { check_id });
    if (!s) { assert.equal(await state(d.tx), null, 'nothing arrived: nothing is left'); continue; }
    await act(P.approver, 'approve', d.tx, { step_id: s.id }); await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
    assert.equal(await state(d.tx), 'settled', label);
  }
});
await test('unconfirmed: more than the deal\'s price is refused, and a refused amount lets nothing through', async () => {
  const d = await requested(); await setData(d.tx, CHEQUE);
  await refused(cancel(d, typed(800000.01)), 'WS422', /received_amount/);
  await cancel(d, typed(20000)); const [s] = await steps(d.tx);
  await act(P.approver, 'reject_deposit', d.tx, { check_id: await lastCheck(d.tx), reason: 'It bounced' });
  assert.equal(await state(d.tx), 'deposit_retype');
  await refused(act(P.approver, 'approve', d.tx, { step_id: s.id }), 'WS409', /deposit_waiting/);
});
await test('unconfirmed: a move or «no refund» is not approved before the colleague agrees either', async () => {
  for (const kind of ['move', 'keep']) {
    const a = await requested(), b = await confirmed({ c: a.c }); await setData(a.tx, CHEQUE);
    await cancel(a, { reason: 'x', money: { kind, received_amount: 20000, received_note: 'Bank statement', reason: 'r', request_id: crypto.randomUUID(), ...(kind === 'move' ? { amount: 20000, target_reservation_id: b.tx } : {}) } });
    const [s] = await steps(a.tx), yes = { step_id: s.id, ...(kind === 'move' ? { target_reservation_id: b.tx } : {}) };
    await refused(act(P.approver, 'approve', a.tx, yes), 'WS409', /deposit_waiting/);
    assert.equal(Number((await money(P.manager, b.tx)).totals.moved_in), 0, 'nothing reached the other deal');
    await act(P.approver, 'approve_deposit', a.tx, { check_id: await lastCheck(a.tx) });
    await act(P.approver, 'approve', a.tx, yes); assert.equal(await state(a.tx), 'settled');
  }
});
await test('unconfirmed: a changed amount needs the colleague again, also a higher one, and stops what was approved', async () => {
  const d = await requested(); await setData(d.tx, CHEQUE); await cancel(d, typed(20000, { amount: 5000 })); const [s] = await steps(d.tx);
  await act(P.approver, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) }); await act(P.approver, 'approve', d.tx, { step_id: s.id });
  for (const amount of [25000, 15000]) {
    await act(P.manager, 'correct_deposit', d.tx, { received_amount: amount, reason: 'The bank says so' });
    assert.equal(await state(d.tx), 'deposit_check');
    await refused(act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF }), 'WS409', /deposit_waiting/);
    await refused(act(P.manager, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) }), 'WS403', /two_people_request/);
    await act(P.approver, 'approve_deposit', d.tx, { check_id: await lastCheck(d.tx) });
  }
  await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
  assert.deepEqual(await totals(d.tx), [15000, 0, 5000, 0, 10000]);
});
await test('the rule itself, asked directly: true or false, never unknown', async () => {
  const ask = (typed_, reservation, agreed, d) => scalar('select app_private.deal_deposit_needs_check($1,$2,$3,$4)', [typed_, reservation, agreed, JSON.stringify(d)]);
  const sure = { payment_confirmed_at: '2026-12-01T09:00:00Z' }, receipt = { payment_status: 'paid', payment_evidence_file_id: 'x' }, cheque = { payment_status: 'cheque_received', payment_evidence_file_id: 'x' };
  for (const [args, want] of [[[20000, 20000, null, sure], false], [[20000, 20000, null, { ...sure, ...cheque }], false], [[12500, 0, null, sure], true], [[20000, 20000, null, receipt], false], [[20000, 20000, null, cheque], true],
    [[20000, 20000, null, {}], true], [[0, 20000, null, receipt], true], [[20000, null, null, receipt], true], [[20000, 20000, 20000, cheque], false], [[20000, 20000, 25000, receipt], true], [[null, null, null, receipt], false]]) {
    assert.equal(await ask(...args), want, JSON.stringify(args));
  }
});
await test('a closed reservation takes neither another payment status nor a receipt, so a cheque stays a cheque', async () => {
  for (const status of ['cancelled', 'expired']) {
    const d = await requested({ receipt: false }); await setData(d.tx, { ...CHEQUE, reservation_status: status });
    const before = await data(d.tx), file = crypto.randomUUID(); await q(`insert into files(id, mime_type, record_id, uploaded_by_user_id) values($1,'application/pdf',$2,$3)`, [file, d.tx, P.manager]);
    await assert.rejects(inv(P.manager, 'attach_reservation_file', d.u, d.tx, { kind: 'payment_evidence', file_id: file }), /requested reservation/);
    await assert.rejects(inv(P.manager, 'draft_reservation', d.u, d.tx, { client_id: d.c, sales_rep: P.yusuf, agreed_price: 800000, reservation_amount: 20000, payment_status: 'paid', expires_at: '2030-01-01T00:00:00Z', expected_version: 1 }), /Only drafts|Draft changed/);
    await assert.rejects(asUser(P.manager, () => scalar('select public.record_save($1,$2,$3,$4,$5)', [before.model_id ?? null, d.tx, JSON.stringify({ ...before, payment_status: 'paid' }), P.manager, null])));
    assert.deepEqual(await data(d.tx), before);
  }
});
await test('a confirmed payment goes exactly as before: no amount is typed, no colleague agrees to it, cheque or not', async () => {
  for (const patch of [{}, CHEQUE, { payment_evidence_file_id: null }]) {
    const d = await confirmed(); await setData(d.tx, patch);
    assert.equal((await money(P.manager, d.tx)).unconfirmed, null);
    await cancel(d, decision('refund')); const [s] = await steps(d.tx);
    assert.equal(await state(d.tx), 'to_approve'); assert.deepEqual((await money(P.approver, d.tx)).deposit_checks, []); assert.equal((await money(P.approver, d.tx)).unconfirmed, null);
    await act(P.approver, 'approve', d.tx, { step_id: s.id }); await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
    assert.equal(await state(d.tx), 'settled');
  }
});
await test('the deals list says what stands behind the payment while nobody has decided', async () => {
  const d = await requested({ receipt: false }); await setData(d.tx, { ...CHEQUE, reservation_status: 'expired', expired_at: '2026-12-10T00:00:00Z' });
  const listed = async () => (await deals(P.manager)).find((x) => x.id === d.tx)?.unconfirmed ?? null;
  assert.equal(await listed(), 'cheque');
  await act(P.manager, 'decide', d.tx, { received_amount: 0, received_note: 'It never cleared' }); assert.equal(await listed(), null);
});

await test('30: an old request that ran out with "cheque received" on it: back in the list, and closed whether the cheque arrived or not', async () => {
  for (const arrived of [0, 20000]) {
    const d = await requested({ receipt: false });
    await setData(d.tx, { payment_status: 'cheque_received', reservation_status: 'expired', expired_at: '2026-11-01T00:00:00Z' });
    assert.equal(await state(d.tx), 'decision'); await unsettled(d.tx);
    const m = await money(P.manager, d.tx);
    assert.deepEqual([m.totals.deposit_known, Number(m.totals.paid), m.evidence_file_id ?? null], [false, 0, null], 'the amount is asked for, not assumed');
    if (arrived) {
      const all = { received_amount: arrived, kind: 'refund', amount: arrived, reason: 'x', request_id: crypto.randomUUID() };
      await refused(act(P.manager, 'decide', d.tx, all), 'WS422', /received_note/);
      await act(P.manager, 'decide', d.tx, { ...all, received_note: 'Cleared, bank statement of 2 November' });
      assert.equal(await state(d.tx), 'deposit_check', 'the whole amount too: nobody confirmed the cheque');
      await act(P.approver, 'approve_deposit', d.tx, { check_id: (await check(P.approver, d.tx)).id });
      assert.equal(await state(d.tx), 'to_approve'); continue;
    }
    await act(P.manager, 'decide', d.tx, { received_amount: 0, received_note: 'The cheque never arrived' });
    assert.equal(await state(d.tx), 'deposit_check');
    await act(P.approver, 'approve_deposit', d.tx, { check_id: (await check(P.approver, d.tx)).id });
    assert.equal(await state(d.tx), null, 'nothing is left to settle');
    assert.equal((await deals(P.manager)).find((x) => x.id === d.tx)?.money_state ?? null, null);
  }
});

const reverse = (user, d, payment, reason = 'Wrong entry') => collect(user, 'payment_void', d.tx, { payment_id: payment, reason });
const reversed = async (user, tx) => (await money(user, tx)).reversed_payments;

await test('31: a payment reversed before the cancellation waits for somebody who neither reversed it nor cancelled', async () => {
  for (const who of [P.manager, P.owner]) {
    const d = await withPayment();
    await reverse(who, d, d.payment, 'Entered by mistake');
    // Whoever cancels sees it first: the amount, the date, who and why.
    const [seen] = await reversed(P.manager2, d.tx);
    assert.deepEqual([Number(seen.amount), seen.paid_on, seen.reason, seen.status, !!seen.reversed_by.name_en], [100000, today, 'Entered by mistake', 'waiting', true]);
    await cancel(d, decision('refund'), P.manager2);
    assert.deepEqual(await totals(d.tx), [20000, 0, 0, 20000, 0]);
    assert.equal(await state(d.tx), 'reversal_check');
    await unsettled(d.tx);
    const [s] = await steps(d.tx);
    await act(P.approver, 'approve', d.tx, { step_id: s.id });
    await refused(act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF }), 'WS409', /reversal_waiting/);
    assert.deepEqual([(await reversed(who, d.tx))[0].blocked, (await reversed(P.manager2, d.tx))[0].blocked, (await reversed(P.approver, d.tx))[0].blocked], ['own_reversal', 'own_decision', undefined]);
    for (const user of [who, P.manager2]) await refused(act(user, 'agree_reversal', d.tx, { payment_id: d.payment }), 'WS403', /two_people_reversal/);
    for (const user of [P.asker, P.payer, P.reader, P.yusuf]) await refused(act(user, 'agree_reversal', d.tx, { payment_id: d.payment }), 'WS403', /refunds.approve/);
    await act(P.approver, 'agree_reversal', d.tx, { payment_id: d.payment });
    await refused(act(P.approver, 'refuse_reversal', d.tx, { payment_id: d.payment, reason: 'x' }), 'WS409', /money_state/);
    await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
    assert.equal(await state(d.tx), 'settled');
  }
});

await test('31: everything reversed and nothing paid: cancelling still asks, and the deal does not close by itself', async () => {
  const d = await withPayment(); await setData(d.tx, { payment_evidence_file_id: null, payment_confirmed_at: null, confirmed_at: null, reservation_status: 'draft', payment_status: 'pending' });
  await reverse(P.manager, d, d.payment).catch(async (e) => { assert.match(e.message, /confirm_first/); await reset(); await setData(d.tx, { reservation_status: 'confirmed' }); await reverse(P.manager, d, d.payment); await setData(d.tx, { reservation_status: 'draft' }); });
  await refused(cancel(d, { reason: 'Client withdrew' }), 'WS422', /money_decision_required/);
  await cancel(d, { reason: 'Client withdrew', money: {} });
  assert.deepEqual(await totals(d.tx), [0, 0, 0, 0, 0]);
  assert.equal(await state(d.tx), 'reversal_check');
  await unsettled(d.tx);
  await act(P.approver, 'agree_reversal', d.tx, { payment_id: d.payment });
  assert.equal(await state(d.tx), null);
});

await test('31: recorded again it needs nobody; a later instalment does not hide it, and one payment replaces one', async () => {
  const fixed = await withPayment();
  await reverse(P.manager, fixed, fixed.payment);
  await pay(fixed, 100000);
  assert.equal((await reversed(P.manager, fixed.tx))[0].status, 'replaced');
  await cancel(fixed, decision('refund'));
  assert.equal(await state(fixed.tx), 'to_approve');
  // Less than before is not the same money.
  const less = await withPayment(); await reverse(P.manager, less, less.payment); await pay(less, 99999.99);
  assert.equal((await reversed(P.manager, less.tx))[0].status, 'waiting');
  // Another instalment, paid on another day, is the client's next payment.
  const next = await withPayment();
  const second = (await asUser(P.manager, () => scalar('select public.app_deal_schedule($1)', [next.tx]))).lines[1].id;
  const record = (line, amount, paid_on) => collect(P.manager, 'payment_record', next.tx, { instalment_id: line, amount, paid_on, method: 'bank_transfer', reference: 'IN-2', request_id: crypto.randomUUID() });
  await reverse(P.manager, next, next.payment);
  await record(second, 100000, await dayFrom(-1));
  assert.equal((await reversed(P.manager, next.tx))[0].status, 'waiting');
  // The same day, put on the right instalment: the same money. It answers for one reversal, not two.
  const right = (await record(second, 100000, today)).payment_id;
  assert.equal((await reversed(P.manager, next.tx))[0].status, 'replaced');
  await reverse(P.manager, next, right);
  assert.deepEqual((await reversed(P.manager, next.tx)).map((v) => v.status), ['waiting', 'waiting']);
  await record(second, 100000, today);
  assert.deepEqual((await reversed(P.manager, next.tx)).map((v) => v.status).sort(), ['replaced', 'waiting']);
  // One recorded before the reversal is a payment of its own.
  const twice = await withPayment(undefined, 50000); await pay(twice, 50000);
  await reverse(P.manager, twice, twice.payment);
  assert.equal((await reversed(P.manager, twice.tx))[0].status, 'waiting');
});

await test('31: a refused reversal: the payment is recorded again in Collections, at its amount, and then decided on', async () => {
  const d = await withPayment();
  await reverse(P.manager, d, d.payment);
  await cancel(d, decision('refund'));
  const again = (amount) => pay(d, amount);
  await refused(again(100000), 'WS409', /reservation_closed/);
  await refused(act(P.approver, 'refuse_reversal', d.tx, { payment_id: d.payment }), 'WS422', /reason_required/);
  await act(P.approver, 'refuse_reversal', d.tx, { payment_id: d.payment, reason: 'The bank shows it' });
  assert.equal(await state(d.tx), 'reversal_record');
  await unsettled(d.tx);
  for (const amount of [99999, 100001]) await refused(again(amount), 'WS422', /record_again/);
  await again(100000);
  assert.deepEqual(await totals(d.tx), [120000, 0, 0, 20000, 100000]);
  await refused(again(100000), 'WS409', /reservation_closed/);
  assert.equal(await state(d.tx), 'to_approve');
  // Refused by mistake: agreed to after all.
  const back = await withPayment(); await reverse(P.manager, back, back.payment); await cancel(back, decision('refund'));
  await act(P.approver, 'refuse_reversal', back.tx, { payment_id: back.payment, reason: 'Not sure' });
  await act(P.approver, 'agree_reversal', back.tx, { payment_id: back.payment });
  assert.equal(await state(back.tx), 'to_approve');
});

await test('31: reversing after the cancellation is the same; so is a deal cancelled before this, and the switch', async () => {
  const d = await cancel(await withPayment(), decision('refund', { amount: 20000 }));
  await reverse(P.manager, d, d.payment);
  assert.deepEqual([await state(d.tx), await totals(d.tx)], ['reversal_check', [20000, 0, 0, 20000, 0]]);
  await settings(P.manager, false);
  await act(P.manager, 'agree_reversal', d.tx, { payment_id: d.payment });
  await settings(P.manager, true);
  assert.equal(await state(d.tx), 'to_approve');
  assert.equal(await state(OLD.reversed.tx), 'decision', 'nothing paid, but a payment was reversed');
  await refused(act(P.approver, 'agree_reversal', OLD.reversed.tx, { payment_id: OLD.reversed.payment }), 'WS409', /money_decision_required/);
  await act(P.owner2, 'decide', OLD.reversed.tx, {});
  // Neither whoever cancelled it then, nor whoever decided now.
  await refused(act(P.owner2, 'agree_reversal', OLD.reversed.tx, { payment_id: OLD.reversed.payment }), 'WS403', /two_people_reversal/);
  await refused(act(P.manager2, 'agree_reversal', OLD.reversed.tx, { payment_id: OLD.reversed.payment }), 'WS403', /two_people_reversal/);
  await act(P.approver, 'agree_reversal', OLD.reversed.tx, { payment_id: OLD.reversed.payment });
  assert.equal(await state(OLD.reversed.tx), null);
  for (const sql of ['delete from app_deal_reversal_checks where payment_id=$1', 'update app_deal_reversal_checks set agreed=false, reason=$$x$$ where payment_id=$1']) await refused(q(sql, [d.payment]), 'WS409', /money_history/);
});

await test('32: nobody edits a reservation\'s amount, a system owner included', async () => {
  const d = await confirmed();
  const model_ = await model('reservations'), now = await data(d.tx);
  await q('grant select, insert, update, delete on records to authenticated');
  for (const user of [P.owner, P.manager]) {
    let changed = 0;
    try { changed = await asUser(user, async () => (await db.query(`update records set data = data || '{"reservation_amount":1}' where id=$1`, [d.tx])).affectedRows ?? 0); }
    catch (e) { assert.match(e.message, /inventory transaction workflow|permission|policy/i); await reset(); }
    assert.equal(changed, 0);
  }
  await refused(q(`update records set data = data || '{"reservation_amount":1}' where id=$1 and model_id=$2`, [d.tx, model_]), '42501', /inventory transaction workflow/);
  assert.equal((await data(d.tx)).reservation_amount, now.reservation_amount);
});

await test('5: the total is the same whether the deposit comes off the first instalments or not', async () => {
  const rules = await scalar('select app_private.collection_rules($1)', [SALES]);
  await asUser(P.manager, () => scalar('select public.app_collection_rules_save($1)', [JSON.stringify({ ...rules, deduct_reservation_fee: false, schedule_must_match_deal: false })]));
  const d = await withPayment();
  await asUser(P.manager, () => scalar('select public.app_collection_rules_save($1)', [JSON.stringify(rules)]));
  await cancel(d, decision('refund'));
  assert.deepEqual(await totals(d.tx), [120000, 0, 0, 120000, 0]);
});

await test('6, 7: a payment kept during the cancellation raises what is available; a reversal never takes it below zero', async () => {
  const d = await cancel(await withPayment(), decision('refund'));
  assert.deepEqual(await totals(d.tx), [120000, 0, 0, 120000, 0]);
  // A payment recorded at the same instant as the cancellation stays on record (app_collection_action).
  await q(`insert into app_instalment_payments(instalment_id, amount, paid_on, method, reference, request_id, recorded_by) select id, 7000, current_date, 'cash', null, gen_random_uuid(), $2 from app_instalments where id=$1`, [d.line, P.manager]);
  assert.deepEqual(await totals(d.tx), [127000, 0, 0, 120000, 7000]);
  assert.equal(await state(d.tx), 'to_approve');
  await refused(collect(P.manager, 'payment_void', d.tx, { payment_id: d.payment, reason: 'Wrong deal' }), 'WS409', /void_settled/);
  const [s] = await steps(d.tx);
  await act(P.approver, 'reject', d.tx, { step_id: s.id, reason: 'Payment was wrong' });
  await collect(P.manager, 'payment_void', d.tx, { payment_id: d.payment, reason: 'Wrong deal' });
  assert.deepEqual(await totals(d.tx), [27000, 0, 0, 0, 27000]);
  // On an open deal a reversal works as before.
  const open = await withPayment();
  await collect(P.manager, 'payment_void', open.tx, { payment_id: open.payment, reason: 'Wrong deal' });
});

// ================================================================ the people
await test('8: each action needs its own permission, the deal in scope, and a signed-in person', async () => {
  const d = await cancel(await confirmed(), decision('refund', { amount: 10000 }));
  const [s] = await steps(d.tx);
  for (const user of [P.approver, P.payer, P.reader, P.yusuf, P.service]) await refused(ask(user, d, 'refund', 100), 'WS403', /refunds.request/);
  for (const user of [P.asker, P.payer, P.reader, P.yusuf]) {
    for (const action of ['approve', 'reject', 'reverse']) await refused(act(user, action, d.tx, { step_id: s.id, reason: 'x' }), 'WS403', /refunds.approve/);
  }
  await act(P.approver, 'approve', d.tx, { step_id: s.id });
  for (const user of [P.asker, P.reader, P.yusuf]) await refused(act(user, 'pay', d.tx, { step_id: s.id, ...PROOF }), 'WS403', /refunds.pay/);
  await refused(act(P.outsider, 'request', d.tx, {}), 'WS403');
  await refused(money(P.outsider, d.tx), 'WS404', /deal_not_found/);
  await refused(money(P.nora, d.tx), 'WS404', /deal_not_found/);
  // The key without the deal in scope is not enough.
  const agent = await role('agent');
  await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1,'refunds.request','all')`, [agent]);
  await refused(ask(P.nora, d, 'refund', 100), 'WS404', /deal_not_found/);
  await ask(P.yusuf, d, 'refund', 100);
  await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='refunds.request'`, [agent]);
});

await test('9: a refund: the one who asks may approve, the one who approves never records the payout', async () => {
  for (const who of [P.manager, P.owner, P.owner2]) {
    const d = await cancel(await confirmed(), decision('refund'), who);
    const [s] = await steps(d.tx);
    assert.equal(s.requested_by, who);
    await act(who, 'approve', d.tx, { step_id: s.id });
    assert.equal((await money(who, d.tx)).steps[0].blocked, 'own_approval');
    await refused(act(who, 'pay', d.tx, { step_id: s.id, ...PROOF }), 'WS403', /two_people_pay/);
    assert.equal((await money(P.manager2, d.tx)).steps[0].blocked, undefined);
    await act(P.manager2, 'pay', d.tx, { step_id: s.id, ...PROOF });
    assert.equal(await state(d.tx), 'settled');
  }
});

await test('9: a deduction or «no refund» is approved by somebody else, also when it was decided in the cancel window', async () => {
  for (const who of [P.manager, P.owner]) {
    const kept = await cancel(await confirmed(), decision('keep'), who);
    const [s] = await steps(kept.tx);
    assert.equal((await money(who, kept.tx)).steps[0].blocked, 'own_request');
    await refused(act(who, 'approve', kept.tx, { step_id: s.id }), 'WS403', /two_people_request/);
    assert.deepEqual(await totals(kept.tx), [20000, 0, 0, 20000, 0]);
    await act(P.manager2, 'approve', kept.tx, { step_id: s.id });
    assert.equal(await state(kept.tx), 'settled');
    const part = await cancel(await confirmed(), decision('refund', { amount: 1000 }), who);
    const fee = (await ask(who, part, 'deduction', 500)).step_id;
    await refused(act(who, 'approve', part.tx, { step_id: fee }), 'WS403', /two_people_request/);
    await act(P.manager2, 'approve', part.tx, { step_id: fee });
  }
});

await test('9: the switch needs its own permission, is logged with both values, and is read when the step is taken', async () => {
  for (const user of [P.asker, P.approver, P.payer, P.yusuf]) await refused(settings(user, false), 'WS403', /refunds.settings/);
  for (const bad of ['false', null, 0]) await refused(settings(P.manager, bad), 'WS422', /refund_two_people/);
  const d = await cancel(await confirmed(), decision('refund', { amount: 5000 }));
  const [s] = await steps(d.tx);
  const fee = (await ask(P.manager, d, 'deduction', 500)).step_id;
  assert.deepEqual(await settings(P.manager, false), { two_people: false });
  await act(P.manager, 'approve', d.tx, { step_id: fee });
  await act(P.manager, 'approve', d.tx, { step_id: s.id });
  assert.equal((await money(P.manager, d.tx)).steps[0].blocked, undefined);
  // On again before the payout: it applies again.
  await settings(P.manager, true);
  await refused(act(P.manager, 'pay', d.tx, { step_id: s.id, ...PROOF }), 'WS403', /two_people_pay/);
  await settings(P.manager, false);
  await act(P.manager, 'pay', d.tx, { step_id: s.id, ...PROOF });
  await settings(P.manager, true);
  const changes = await q(`select actor_id, details from app_commerce_log where action='refund_settings_saved' order by id`);
  assert.deepEqual(changes.slice(-4).map((c) => [c.actor_id, c.details.two_people_before, c.details.two_people]), [[P.manager, true, false], [P.manager, false, true], [P.manager, true, false], [P.manager, false, true]]);
  // The other Sales settings are not touched by it.
  assert.equal((await scalar(`select settings->'refunds' from app_workspaces where id=$1`, [SALES])).two_people, true);
});

await test('10: whoever sees the deal but not its amounts gets the state, and no figure anywhere', async () => {
  const d = await cancel(await withPayment(), decision('refund', { amount: 33333 }));
  assert.deepEqual(await money(P.reader, d.tx), { state: 'to_approve', visible: false });
  assert.equal((await row(d.tx, P.reader)).money_state, 'to_approve');
  assert.ok(!JSON.stringify(await row(d.tx, P.reader)).includes('33333'));
  assert.equal((await money(P.yusuf, d.tx)).visible, true, 'the client\'s agent sees instalments, so the amounts too');
  const timeline = await q(`select action, details from app_inventory_events where transaction_id=$1`, [d.tx]);
  assert.ok(!JSON.stringify(timeline).includes('33333'));
});

// ================================================================ the path
await test('11: cancelling with money and no decision saves nothing; with nothing paid it works as before', async () => {
  const d = await withPayment();
  await refused(cancel(d, { reason: 'Client withdrew' }), 'WS422', /money_decision_required/);
  await refused(cancel(d, decision('keep', { reason: '  ' })), 'WS422', /reason_required/);
  await refused(cancel(d, decision('refund', { amount: 120000.01 })), 'WS422', /money_over/);
  await refused(cancel(d, decision('refund', { amount: 0 })), 'WS422', /money_amount/);
  await refused(cancel(d, decision('nothing')), 'WS422', /money_decision/);
  assert.equal((await data(d.tx)).reservation_status, 'confirmed');
  assert.equal((await data(d.u)).unit_status, 'reserved');
  assert.equal(await scalar('select count(*)::int from app_deal_settlements where reservation_id=$1', [d.tx]), 0);
  await cancel(d, decision('refund'));
  assert.equal((await data(d.u)).unit_status, 'available');
  const [s] = await steps(d.tx);
  assert.deepEqual([Number(s.amount), s.reason], [120000, 'Client withdrew'], 'all of it, with the cancellation\'s own reason');
  const nothing = await requested({ receipt: false });
  await cancel(nothing, { reason: 'Client withdrew' });
  assert.equal(await scalar('select count(*)::int from app_deal_settlements where reservation_id=$1', [nothing.tx]), 0);
  assert.equal((await row(nothing.tx)).money_state, null);
});

await test('11: a person who cancels only through the inventory permission cannot decide on money', async () => {
  const inventory = await scalar(`select id from app_workspaces where kind='inventory'`);
  await as(P.owner);
  await scalar('select public.app_access_save($1,$2,$3)', [inventory, 'role_save', JSON.stringify({ name_en: 'Stock', name_ar: 'Stock', permissions: [{ key: 'projects.edit' }] })]);
  const stockRole = await scalar(`select id from app_workspace_roles where workspace_id=$1 and name_en='Stock'`, [inventory]);
  await scalar('select public.app_access_save($1,$2,$3)', [inventory, 'member_save', JSON.stringify({ user_id: P.stock, role_ids: [stockRole] })]);
  await reset();
  const paid = await confirmed(), empty = await requested({ receipt: false });
  await refused(cancel(paid, decision('refund'), P.stock), 'WS403', /refunds.request/);
  assert.equal((await data(paid.tx)).reservation_status, 'confirmed');
  await cancel(empty, { reason: 'Client withdrew' }, P.stock);
  assert.equal((await data(empty.tx)).reservation_status, 'cancelled');
});

await test('12: the steps go in order, once each', async () => {
  const d = await cancel(await confirmed(), decision('refund', { amount: 8000 }));
  const [s] = await steps(d.tx);
  await refused(act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF }), 'WS409', /money_state/);
  await refused(act(P.approver, 'reverse', d.tx, { step_id: s.id, reason: 'x' }), 'WS409', /money_state/);
  await act(P.approver, 'approve', d.tx, { step_id: s.id });
  await refused(act(P.approver, 'approve', d.tx, { step_id: s.id }), 'WS409', /money_state/);
  await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
  await refused(act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF }), 'WS409', /money_state/);
  await refused(act(P.approver, 'reject', d.tx, { step_id: s.id, reason: 'x' }), 'WS409', /money_state/);
  // Recorded by mistake: reversed with a reason, and the amount is available again.
  await refused(act(P.approver, 'reverse', d.tx, { step_id: s.id }), 'WS422', /reason_required/);
  await act(P.approver, 'reverse', d.tx, { step_id: s.id, reason: 'The bank returned it' });
  assert.deepEqual(await totals(d.tx), [20000, 0, 0, 0, 20000]);
  // Taking back one's own request, before anybody approved it.
  const mine = (await ask(P.asker, d, 'refund', 100)).step_id;
  const others = (await ask(P.manager, d, 'refund', 100)).step_id;
  await refused(act(P.asker, 'withdraw', d.tx, { step_id: others, reason: 'x' }), 'WS403', /not_yours/);
  await act(P.asker, 'withdraw', d.tx, { step_id: mine, reason: 'Typed twice' });
  await refused(act(P.approver, 'approve', d.tx, { step_id: crypto.randomUUID() }), 'WS404', /step_not_found/);
  const open = await confirmed();
  await refused(ask(P.manager, open, 'refund', 100), 'WS409', /deal_open/);
});

await test('13: a payout needs its date, a method and proof of the payer\'s own', async () => {
  const d = await cancel(await confirmed(), decision('refund'));
  const [s] = await steps(d.tx);
  await act(P.approver, 'approve', d.tx, { step_id: s.id });
  const go = (p) => act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF, ...p });
  await refused(go({ reference: '  ' }), 'WS422', /payment_proof/);
  await refused(go({ paid_on: await dayFrom(1) }), 'WS422', /date_future/);
  await refused(go({ paid_on: '' }), 'WS422', /payment_date/);
  await refused(go({ method: 'gold' }), 'WS422', /payment_method/);
  for (const id of [await file(P.manager), await file(P.payer, d.tx), crypto.randomUUID()]) await refused(go({ receipt_file_id: id }), 'WS422', /receipt_missing/);
  const receipt = await file(P.payer);
  await go({ reference: '', receipt_file_id: receipt, paid_from: 'Main account' });
  const [paid] = await steps(d.tx);
  assert.deepEqual([paid.status, paid.reference, paid.receipt_file_id, paid.paid_from, paid.payee, paid.paid_by], ['paid', null, receipt, 'Main account', null, P.payer]);
  const opens = (user) => asUser(user, async () => (await q('select id from files where id=$1', [receipt])).length === 1);
  for (const [user, can] of [[P.manager, true], [P.approver, true], [P.yusuf, true], [P.nora, false], [P.reader, false], [P.outsider, false]]) assert.equal(await opens(user), can, user);
});

await test('14: the same press twice is one step; the same request id for something else is refused', async () => {
  const d = await cancel(await confirmed(), decision('refund', { amount: 1000 }));
  const p = { kind: 'refund', amount: 2000, reason: 'Again', request_id: crypto.randomUUID() };
  const a = await act(P.asker, 'request', d.tx, p), b = await act(P.asker, 'request', d.tx, p);
  assert.equal(a.step_id, b.step_id);
  assert.equal(b.replayed, true);
  assert.equal((await steps(d.tx)).length, 2);
  assert.equal(await scalar(`select count(*)::int from app_inventory_events where transaction_id=$1 and action='money_requested'`, [d.tx]), 1);
  await refused(act(P.asker, 'request', d.tx, { ...p, amount: 2001 }), 'WS409', /request_reused/);
  await refused(act(P.asker, 'request', d.tx, { ...p, kind: 'keep' }), 'WS409', /request_reused/);
  await refused(act(P.asker, 'request', d.tx, { ...p, request_id: null }), 'WS422', /request_required/);
  const other = await cancel(await confirmed(), decision('refund', { amount: 1000 }));
  await refused(act(P.asker, 'request', other.tx, p), 'WS409', /request_reused/);
});

await test('15: the three old refund actions are refused and change nothing', async () => {
  const d = await cancel(await confirmed(), decision('refund', { amount: 1000 }));
  const before = await data(d.tx);
  for (const action of ['request_refund', 'approve_refund', 'mark_refund_paid']) await refused(inv(P.manager, action, d.u, d.tx, { refund_amount: 500 }), 'WS409', /use_deal_money/);
  assert.deepEqual(await data(d.tx), before);
});

await test('16: what was recorded is never edited or deleted, whatever path writes', async () => {
  const d = await cancel(await confirmed(), decision('refund', { amount: 1000 }));
  const [s] = await steps(d.tx);
  for (const sql of ['delete from app_deal_money_steps where id=$1', 'update app_deal_money_steps set amount=1 where id=$1', `update app_deal_money_steps set reason='x' where id=$1`,
    `update app_deal_money_steps set kind='move' where id=$1`, `update app_deal_money_steps set status='paid', reference='x' where id=$1`]) await refused(q(sql, [s.id]), 'WS409', /money_(history|state)/);
  await refused(q('delete from app_deal_settlements where reservation_id=$1', [d.tx]), 'WS409', /money_history/);
  const typedOne = await cancel(await requested(), typed(5000));
  for (const sql of ['delete from app_deal_deposit_checks where id=$1', 'update app_deal_deposit_checks set amount=20000 where id=$1', `update app_deal_deposit_checks set note='x' where id=$1`]) await refused(q(sql, [await lastCheck(typedOne.tx)]), 'WS409', /money_history/);
  await act(P.approver, 'approve_deposit', typedOne.tx, { check_id: await lastCheck(typedOne.tx) });
  await refused(q(`update app_deal_deposit_checks set status='requested' where id=$1`, [await lastCheck(typedOne.tx)]), 'WS409', /money_history/);
  for (const t of ['app_deal_money_steps', 'app_deal_settlements', 'app_deal_deposit_checks', 'app_deal_reversal_checks']) await refused(asUser(P.owner, () => q(`select * from ${t}`)), '42501');
  // Removing a person's account only clears their name.
  await q('update app_deal_money_steps set requested_by=null where id=$1', [s.id]);
});

// ================================================================ moves
const moveTo = (target, amount, extra = {}) => ({ amount, ...(target ? { target_reservation_id: target.tx } : {}), ...extra });
/** Deal A, cancelled with 120,000 and nothing decided but a small refund; deal B of the same client. */
const pair = async (b = {}, kind = requested) => {
  const a = await withPayment();
  const target = await kind({ c: a.c, receipt: false, ...b });
  await cancel(a, decision('refund', { amount: 1000 }));
  return [a, target];
};
const okMove = (user, a, id, b, transfer_reference) => act(user, 'approve', a.tx, { step_id: id, target_reservation_id: b.tx, transfer_reference });
const move = async (a, b, amount, extra) => { const id = (await ask(P.asker, a, 'move', amount, moveTo(b, amount, extra))).step_id; await okMove(P.approver, a, id, b, extra?.transfer_reference); return id; };
const lines = async (tx) => (await asUser(P.manager, () => scalar('select public.app_deal_schedule($1)', [tx]))).lines;
const plan = (tx, rows) => collect(P.manager, 'schedule_save', tx, { source: 'manual', rows });
const instalments = async (d) => plan(d.tx, [{ due_date: today, amount: 60000, label_en: 'One' }, { due_date: await dayFrom(90), amount: 720000, label_en: 'Two' }]);
const inB = async (tx) => (await money(P.manager, tx)).totals;

await test('the worked example with a move: 40,000 covers deal B\'s deposit, then 20,000 of its first instalment', async () => {
  const a = await withPayment(), b = await requested({ c: a.c, receipt: false });
  await cancel(a, decision('move', moveTo(b, 40000)));
  const [s] = await steps(a.tx);
  assert.deepEqual([s.kind, Number(s.amount), s.target_reservation_id, s.reason], ['move', 40000, b.tx, 'Client withdrew']);
  assert.deepEqual(await totals(a.tx), [120000, 0, 0, 40000, 80000]);
  // Shown before the approval: where it goes, and whose deal.
  const shown = (await money(P.approver, a.tx)).steps[0];
  assert.deepEqual([shown.preview.to_deposit, shown.preview.lines, shown.preview.unplaced, shown.target.id], [20000, [], 20000, b.tx]);
  assert.equal((await money(P.approver, b.tx)).moved_in.length, 0, 'nothing moves before it is approved');
  await refused(inv(P.manager, 'confirm_reservation', b.u, b.tx), 'P0001', /payment evidence/);
  await okMove(P.approver, a, s.id, b);
  assert.deepEqual(await totals(a.tx), [120000, 0, 0, 0, 80000]);
  assert.deepEqual([Number((await inB(b.tx)).paid), Number((await inB(b.tx)).moved_in), Number((await inB(b.tx)).own_deposit)], [40000, 40000, 0]);
  // 19: the covered deposit confirms the new reservation, with no receipt of its own.
  await inv(P.manager, 'confirm_reservation', b.u, b.tx);
  assert.equal((await data(b.tx)).reservation_status, 'confirmed');
  assert.equal(Number((await inB(b.tx)).paid), 40000, 'confirming does not count the deposit again');
  // 18: the schedule saved later takes the rest, in date order, once.
  await instalments(b);
  assert.deepEqual((await lines(b.tx)).map((l) => [Number(l.paid), l.payments.map((p) => [Number(p.amount), p.method, p.move_step_id])]), [[20000, [[20000, 'deal_move', s.id]]], [0, []]]);
  const now = await asUser(P.manager, () => scalar('select public.app_deal_schedule($1)', [b.tx]));
  await collect(P.manager, 'schedule_save', b.tx, { source: 'manual', expected_version: now.schedule.version, rows: now.lines.map((l) => ({ id: l.id, due_date: l.due_date, amount: l.amount, label_en: l.label_en })) });
  assert.equal(Number((await inB(b.tx)).paid), 40000);
  assert.equal(Number((await lines(b.tx))[0].paid), 20000, 'saving it again places nothing twice');
  assert.equal((await money(P.manager, b.tx)).moved_in[0].unplaced, 0);
  // The rest of A is refunded as before.
  const rest = (await ask(P.asker, a, 'refund', 80000)).step_id;
  await act(P.approver, 'approve', a.tx, { step_id: rest }); await act(P.payer, 'pay', a.tx, { step_id: rest, ...PROOF });
  assert.equal(await state(a.tx), 'settled');
});

await test('17: only an open reservation of the same client, and not more than it still needs', async () => {
  const [a, b] = await pair();
  const other = await requested({ receipt: false }), sold = await confirmed({ c: a.c }), gone = await requested({ c: a.c, receipt: false }), late = await requested({ c: a.c, receipt: false });
  await setData(sold.tx, { reservation_status: 'sold', sale_evidence: { deed_number: 'D-1' } }); await cancel(gone, { reason: 'x' });
  await setData(late.tx, { expires_at: '2026-01-01T00:00:00Z' });
  for (const t of [other, a, { tx: crypto.randomUUID() }, { tx: 'nonsense' }]) await refused(ask(P.asker, a, 'move', 5000, moveTo(t, 5000)), 'WS422', /move_target/);
  for (const t of [sold, gone, late]) await refused(ask(P.asker, a, 'move', 5000, moveTo(t, 5000)), 'WS409', /move_target_closed/);
  await refused(ask(P.asker, a, 'move', 119000.01, moveTo(b, 119000.01)), 'WS422', /money_over/);
  await setData(b.tx, { agreed_price: 50000 });
  await refused(ask(P.asker, a, 'move', 50000.01, moveTo(b, 50000.01)), 'WS422', /move_over: .*50000/);
  await refused(ask(P.asker, a, 'refund', 5000, { target_reservation_id: b.tx }), 'WS422', /move_target/);
  // Two moves, each small enough alone: the second no longer fits when it is approved.
  const one = (await ask(P.asker, a, 'move', 30000, moveTo(b, 30000))).step_id, two = (await ask(P.asker, a, 'move', 30000, moveTo(b, 30000))).step_id;
  await okMove(P.approver, a, one, b);
  await refused(okMove(P.approver, a, two, b), 'WS422', /move_over: .*20000/);
  // A receipt of its own that is not confirmed yet is taken into account.
  const own = await requested({ c: a.c }); await setData(own.tx, { agreed_price: 50000 });
  await refused(ask(P.asker, a, 'move', 30000.01, moveTo(own, 30000.01)), 'WS422', /move_over: .*30000/);
  assert.deepEqual((await money(P.asker, a.tx)).targets.map((t) => t.id).sort(), [b.tx, own.tx].sort(), 'the choices offered are the ones that work');
});

await test('9: a move is approved by neither the one who asked nor the one who chose the deal, system owners included', async () => {
  for (const who of [P.manager, P.owner]) {
    const a = await withPayment(), b = await requested({ c: a.c, receipt: false });
    await cancel(a, decision('move', moveTo(b, 5000)), who);
    const [s] = await steps(a.tx);
    assert.equal((await money(who, a.tx)).steps[0].blocked, 'own_request');
    await refused(okMove(who, a, s.id, b), 'WS403', /two_people_request/);
    // Somebody else chooses the deal: now neither of the two.
    const c = await requested({ c: a.c, receipt: false });
    await act(P.manager2, 'choose_target', a.tx, { step_id: s.id, target_reservation_id: c.tx });
    for (const user of [who, P.manager2]) await refused(okMove(user, a, s.id, c), 'WS403', /two_people_request/);
    // The approver had the old deal on the screen.
    for (const target of [b.tx, undefined]) await refused(act(P.approver, 'approve', a.tx, { step_id: s.id, target_reservation_id: target }), 'WS409', /stale/);
    assert.equal(Number((await inB(b.tx)).paid) + Number((await inB(c.tx)).paid), 0);
    await okMove(P.approver, a, s.id, c);
    await refused(act(P.asker, 'choose_target', a.tx, { step_id: s.id, target_reservation_id: b.tx }), 'WS409', /money_state/);
    await refused(q('update app_deal_money_steps set target_reservation_id=$2 where id=$1', [s.id, b.tx]), 'WS409', /money_history/);
  }
  for (const user of [P.approver, P.payer, P.reader, P.yusuf]) await refused(act(user, 'choose_target', (await confirmed()).tx, {}), 'WS403', /refunds.request/);
});

await test('20: two projects need the reference of the transfer between their accounts', async () => {
  const [a, b] = await pair({ project: PJ2 });
  await refused(ask(P.asker, a, 'move', 5000, moveTo(b, 5000)), 'WS422', /move_transfer/);
  await refused(ask(P.asker, a, 'move', 5000, moveTo(b, 5000, { transfer_reference: ' ' })), 'WS422', /move_transfer/);
  const id = (await ask(P.asker, a, 'move', 5000, moveTo(b, 5000, { transfer_reference: 'TR-6' }))).step_id;
  // The same deal, another reference: the approver still has the first one on the screen.
  await act(P.manager2, 'choose_target', a.tx, { step_id: id, target_reservation_id: b.tx, transfer_reference: 'TR-7' });
  for (const seen of ['TR-6', undefined, '']) await refused(okMove(P.approver, a, id, b, seen), 'WS409', /stale/);
  assert.equal(Number((await inB(b.tx)).paid), 0);
  await okMove(P.approver, a, id, b, 'TR-7');
  const s = (await money(P.manager, a.tx)).steps.find((x) => x.kind === 'move');
  assert.deepEqual([s.transfer_reference, s.status, s.to_deposit], ['TR-7', 'approved', 5000]);
});

await test('18: a confirmed deal\'s instalments, the earliest first, skipping what is paid or waived', async () => {
  const [a, b] = await pair({ receipt: true }, confirmed);
  await plan(b.tx, [{ due_date: await dayFrom(90), amount: 730000, label_en: 'Last' }, { due_date: today, amount: 10000, label_en: 'First' }, { due_date: await dayFrom(10), amount: 15000, label_en: 'Waived' }, { due_date: await dayFrom(30), amount: 25000, label_en: 'Third' }]);
  const rows = await lines(b.tx), by = (n) => rows.find((l) => l.label_en === n).id;
  await collect(P.manager, 'payment_record', b.tx, { instalment_id: by('First'), amount: 4000, paid_on: today, method: 'bank_transfer', reference: 'IN-3', request_id: crypto.randomUUID() });
  await collect(P.manager, 'waive', b.tx, { instalment_id: by('Waived'), reason: 'Agreed' });
  const id = (await ask(P.asker, a, 'move', 40000, moveTo(b, 40000))).step_id;
  const shown = (await money(P.approver, a.tx)).steps.find((x) => x.id === id).preview;
  assert.deepEqual([shown.to_deposit, shown.unplaced, shown.lines.map((l) => [l.label_en, Number(l.amount)])], [0, 0, [['First', 6000], ['Third', 25000], ['Last', 9000]]]);
  await okMove(P.approver, a, id, b);
  assert.deepEqual(Object.fromEntries((await lines(b.tx)).map((l) => [l.label_en, Number(l.paid)])), { First: 10000, Waived: 0, Third: 25000, Last: 9000 }, 'what was shown is what happened');
  assert.deepEqual([Number((await inB(b.tx)).paid), Number((await inB(b.tx)).payments), Number((await inB(b.tx)).deposit)], [64000, 4000, 20000], 'moved money is not one of the client\'s own payments');
  const moved = (await lines(b.tx)).flatMap((l) => l.payments).find((p) => p.move_step_id);
  await refused(collect(P.manager, 'payment_void', b.tx, { payment_id: moved.id, reason: 'x' }), 'WS409', /payment_moved/);
});

await test('a part of the deposit: the client pays the rest with a receipt, and it counts once', async () => {
  const [a, b] = await pair();
  await move(a, b, 5000);
  await refused(inv(P.manager, 'confirm_reservation', b.u, b.tx), 'P0001', /payment evidence/);
  await inv(b.owner, 'attach_reservation_file', b.u, b.tx, { kind: 'payment_evidence', file_id: await file(b.owner, b.tx) });
  await inv(P.manager, 'confirm_reservation', b.u, b.tx);
  assert.deepEqual([Number((await inB(b.tx)).paid), Number((await inB(b.tx)).deposit)], [20000, 15000]);
  // With the deposit saved as 0 an approved move is the evidence, and the money waits for the schedule.
  const [c, d] = await pair(); await setData(d.tx, { reservation_amount: 0 });
  await move(c, d, 7000);
  await inv(P.manager, 'confirm_reservation', d.u, d.tx);
  assert.deepEqual([Number((await inB(d.tx)).paid), (await money(P.manager, d.tx)).moved_in[0].unplaced], [7000, 7000]);
});

await test('a covered deposit holds the unit past its expiry, as a receipt does', async () => {
  const [a, b] = await pair(), [c, d] = await pair();
  await move(a, b, 20000); await move(c, d, 19999);
  for (const x of [b, d]) await setData(x.tx, { expires_at: '2026-01-01T00:00:00Z' });
  await q('select app_private.reservation_expiry_tick(now())');
  assert.deepEqual([(await data(b.tx)).reservation_status, (await data(d.tx)).reservation_status], ['draft', 'expired']);
  assert.equal(await state(d.tx), 'decision', 'the part that was moved to the one that expired is not lost');
  await inv(P.manager, 'confirm_reservation', b.u, b.tx);
});

await test('a covered deposit stays covered: nothing raises the reservation amount afterwards', async () => {
  const [a, b] = await pair(); await move(a, b, 20000);
  await q('grant select, insert, update, delete on records to authenticated');
  const raise = `update records set data = data || '{"reservation_amount":90000}' where id=$1`;
  for (const user of [P.owner, P.manager]) {
    let changed = 0;
    try { changed = await asUser(user, async () => (await db.query(raise, [b.tx])).affectedRows ?? 0); } catch (e) { assert.match(e.message, /inventory transaction workflow|permission|policy/i); await reset(); }
    assert.equal(changed, 0);
  }
  await refused(q(raise, [b.tx]), '42501', /inventory transaction workflow/);
  // Asked for again, and through each step a request still takes: the amount stays what it was.
  await inv(b.owner, 'mark_reservation_sent', b.u, b.tx, { channel: 'other', reservation_amount: 90000 });
  await inv(b.owner, 'set_payment_method', b.u, b.tx, { payment_method: 'cash', reservation_amount: 90000 });
  await inv(b.owner, 'attach_reservation_file', b.u, b.tx, { kind: 'signed_document', file_id: await file(b.owner, b.tx), reservation_amount: 90000 });
  await inv(P.manager, 'confirm_reservation', b.u, b.tx, { reservation_amount: 90000 });
  assert.equal(Number((await data(b.tx)).reservation_amount), 20000);
});

await test('21: deal B cancelled: the moved money is available there, once, and B\'s own rules hold', async () => {
  const [a, b] = await pair({ receipt: true }, confirmed);
  await instalments(b); await move(a, b, 40000);
  await cancel(b, decision('refund'));
  assert.deepEqual(await totals(b.tx), [60000, 0, 0, 60000, 0]);
  assert.deepEqual(await totals(a.tx), [120000, 0, 0, 1000, 79000], 'and not on deal A');
  // Covered deposit, no receipt: nothing to type, nothing asked twice.
  const [c, d] = await pair(); await move(c, d, 20000); await inv(P.manager, 'confirm_reservation', d.u, d.tx);
  await refused(cancel(d, { reason: 'x' }), 'WS422', /money_decision_required/);
  await cancel(d, decision('refund'));
  assert.deepEqual([await totals(d.tx), await state(d.tx)], [[20000, 0, 0, 20000, 0], 'to_approve']);
  // On to a third deal.
  const e = await requested({ c: c.c, receipt: false });
  const [s] = await steps(d.tx); await act(P.approver, 'reject', d.tx, { step_id: s.id, reason: 'Moves on' });
  await move(d, e, 20000);
  assert.deepEqual([await state(d.tx), Number((await inB(e.tx)).paid)], ['settled', 20000]);
});

await test('22: reversing a move gives everything back, unless the money is used on the other deal', async () => {
  const [a, b] = await pair({ receipt: true }, confirmed); await instalments(b);
  const id = await move(a, b, 70000);
  await refused(act(P.approver, 'reverse', a.tx, { step_id: id }), 'WS422', /reason_required/);
  await act(P.approver, 'reverse', a.tx, { step_id: id, reason: 'Wrong unit' });
  assert.deepEqual([await totals(a.tx), Number((await inB(b.tx)).paid), (await lines(b.tx)).map((l) => Number(l.paid))], [[120000, 0, 0, 1000, 119000], 20000, [0, 0]]);
  await cancel(b, decision('refund'));
  assert.equal(await state(b.tx), 'to_approve', 'the payments undone with the move are not payments somebody reversed');
  // The deposit of a confirmed reservation stays until that one is cancelled.
  const [c, d] = await pair(); const dep = await move(c, d, 20000); await inv(P.manager, 'confirm_reservation', d.u, d.tx);
  await refused(act(P.approver, 'reverse', c.tx, { step_id: dep, reason: 'x' }), 'WS409', /move_in_use/);
  await cancel(d, decision('refund'));
  await refused(act(P.approver, 'reverse', c.tx, { step_id: dep, reason: 'x' }), 'WS409', /move_spent/);
  const [s] = await steps(d.tx); await act(P.approver, 'reject', d.tx, { step_id: s.id, reason: 'Back to the first deal' });
  await act(P.approver, 'reverse', c.tx, { step_id: dep, reason: 'Back' });
  assert.deepEqual([await totals(c.tx), await totals(d.tx)], [[120000, 0, 0, 1000, 119000], [0, 0, 0, 0, 0]]);
  // Still a request: it loses the deposit, and cannot be confirmed on it.
  const [e, g] = await pair(); const draft = await move(e, g, 20000);
  assert.ok((await data(g.tx)).deposit_moved_step);
  await act(P.approver, 'reverse', e.tx, { step_id: draft, reason: 'x' });
  assert.ok(!(await data(g.tx)).deposit_moved_step);
  await refused(inv(P.manager, 'confirm_reservation', g.u, g.tx), 'P0001', /payment evidence/);
});

await test('23: the deal chosen later; one that closed meanwhile is refused and another is chosen', async () => {
  const a = await withPayment(); await cancel(a, decision('move'));
  assert.equal(await state(a.tx), 'choose_target');
  await unsettled(a.tx);
  const [s] = await steps(a.tx);
  assert.equal(Number(s.amount), 120000);
  await refused(act(P.approver, 'approve', a.tx, { step_id: s.id }), 'WS409', /move_choose/);
  await refused(act(P.asker, 'choose_target', a.tx, { step_id: s.id, target_reservation_id: null }), 'WS422', /move_target/);
  const b = await requested({ c: a.c, receipt: false }), c = await requested({ c: a.c, receipt: false });
  await act(P.asker, 'choose_target', a.tx, { step_id: s.id, target_reservation_id: b.tx });
  assert.equal(await state(a.tx), 'to_approve');
  await cancel(b, { reason: 'x' });
  await refused(okMove(P.approver, a, s.id, b), 'WS409', /move_target_closed/);
  await act(P.asker, 'choose_target', a.tx, { step_id: s.id, target_reservation_id: c.tx });
  await okMove(P.approver, a, s.id, c);
  assert.equal(await state(a.tx), 'settled');
  for (const user of [P.reader]) assert.deepEqual(await money(user, c.tx), { state: null, visible: false });
  const said = await q(`select action, details from app_inventory_events where transaction_id=$1 and action='money_moved_in'`, [c.tx]);
  assert.equal(said.length, 1);
  assert.ok(!JSON.stringify(said).includes('120000'));
});

// ================================================================ around it
await test('24, 25: the unit goes back on sale, the commission follows the cancellation, no sale is touched', async () => {
  const broker = (await asUser(P.manager, () => scalar('select public.app_broker_action($1,$2)', ['broker_save', JSON.stringify({ name: 'Synthetic Broker', phone: '0501112233', commission_percent: 3 })]))).id;
  const c = await client(P.yusuf);
  await asUser(P.manager, () => scalar('select public.app_broker_action($1,$2)', ['registration_save', JSON.stringify({ broker_id: broker, client_id: c, project_id: PJ })]));
  const d = await confirmed({ c });
  const sold = await scalar(`select count(*)::int from records where data ? 'sold_at'`);
  await cancel(d, decision('refund'));
  assert.equal((await data(d.u)).unit_status, 'available');
  assert.equal(await scalar('select status from app_commissions where reservation_id=$1', [d.tx]), 'cancelled');
  assert.equal(await scalar(`select count(*)::int from records where data ? 'sold_at'`), sold);
  const listed = (await asUser(P.manager, () => scalar('select public.app_commission_list()'))).commissions.find((x) => x.reservation_id === d.tx);
  assert.equal(listed.deal.money_state, 'to_approve');
});

await test('26: the list and the board keep an unsettled deal however old it is, and let a settled one go', async () => {
  const d = await cancel(await confirmed(), decision('refund'));
  const age = async (tx) => { await db.exec('alter table records disable trigger user'); await q(`update records set updated_at = now() - interval '200 days' where id=$1`, [tx]); await db.exec('alter table records enable trigger user'); };
  await age(d.tx);
  assert.equal((await row(d.tx)).money_state, 'to_approve');
  const alarms = async () => (await q(`select subject_id, detail from app_private.board_alarm_conditions($1, now() + interval '30 days') where rule='refund_pending'`, [SALES])).map((r) => [r.subject_id, r.detail.money_state, Number(r.detail.refund_amount)]);
  assert.deepEqual((await alarms()).find(([id]) => id === d.tx), [d.tx, 'to_approve', 20000]);
  assert.deepEqual((await alarms()).find(([id]) => id === OLD.none.tx), [OLD.none.tx, 'decision', 20000]);
  const listed = (await deals(P.manager)).filter((x) => x.money_state && x.money_state !== 'settled').map((x) => x.id).sort();
  assert.deepEqual((await alarms()).map(([id]) => id).sort(), listed, 'the board and the list name the same deals');
  const [s] = await steps(d.tx);
  await act(P.approver, 'approve', d.tx, { step_id: s.id }); await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
  await age(d.tx);
  assert.equal(await row(d.tx), undefined);
  assert.equal((await alarms()).find(([id]) => id === d.tx), undefined);
});

await test('27: refunds recorded before come over as they were, and nothing is refunded twice', async () => {
  assert.deepEqual(await q(`select id, data from records where data ? 'refund_status' order by id`), OLD.data, 'the old fields stay as they were');
  const one = async (tx) => (await steps(tx)).map((s) => [s.kind, Number(s.amount), s.status, s.reason, s.before_rules, s.requested_by, s.approved_by, s.paid_by]);
  assert.deepEqual(await one(OLD.requested.tx), [['refund', 15000, 'requested', 'Old note', true, P.manager, null, null]]);
  assert.deepEqual(await one(OLD.approved.tx), [['refund', 20000, 'approved', '', true, P.manager, P.manager2, null]]);
  assert.deepEqual(await one(OLD.paid.tx), [['refund', 20000, 'paid', '', true, P.manager, P.manager, P.manager]]);
  assert.deepEqual([await state(OLD.requested.tx), await state(OLD.approved.tx), await state(OLD.paid.tx), await state(OLD.left.tx), await state(OLD.none.tx), await state(OLD.empty.tx)],
    ['to_approve', 'to_pay', 'settled', 'open', 'decision', null]);
  assert.deepEqual(await totals(OLD.left.tx), [120000, 0, 20000, 0, 100000], 'the instalment paid is still the client\'s');
  await refused(ask(P.asker, OLD.paid, 'refund', 1), 'WS422', /money_over/);
  // The one waiting for its payout follows the new rules.
  const [s] = await steps(OLD.approved.tx);
  await refused(act(P.manager2, 'pay', OLD.approved.tx, { step_id: s.id, ...PROOF }), 'WS403', /two_people_pay/);
  await act(P.payer, 'pay', OLD.approved.tx, { step_id: s.id, ...PROOF });
  // Cancelled before with a receipt and no refund: decided now.
  await refused(ask(P.asker, OLD.none, 'refund', 1), 'WS409', /money_decision_required/);
  await act(P.asker, 'decide', OLD.none.tx, { kind: 'refund', request_id: crypto.randomUUID() });
  assert.deepEqual(await totals(OLD.none.tx), [20000, 0, 0, 20000, 0]);
  await refused(act(P.asker, 'decide', OLD.none.tx, { kind: 'keep', reason: 'x', request_id: crypto.randomUUID() }), 'WS409', /money_decided/);
  await refused(act(P.asker, 'decide', OLD.empty.tx, { kind: 'refund', request_id: crypto.randomUUID() }), 'WS409', /money_nothing/);
});

await test('the card names the ways to pay and nothing else about them, also when account details were sent with the rules', async () => {
  const rules = await scalar('select app_private.collection_rules($1)', [SALES]);
  const sneaky = rules.payment_methods.map((m) => ({ ...m, iban: 'SA' + '0'.repeat(22), account_name: 'Synthetic account' }));
  await asUser(P.manager, () => scalar('select public.app_collection_rules_save($1)', [JSON.stringify({ ...rules, payment_methods: sneaky })]));
  const d = await cancel(await confirmed(), decision('refund'));
  for (const user of [P.payer, P.manager]) {
    const { payment_methods: shown } = await money(user, d.tx);
    assert.ok(shown.length > 0);
    for (const m of shown) assert.deepEqual(Object.keys(m).sort(), ['label_ar', 'label_en', 'needs_reference', 'value']);
  }
  assert.equal((await money(P.reader, d.tx)).payment_methods, undefined);
  await asUser(P.manager, () => scalar('select public.app_collection_rules_save($1)', [JSON.stringify(rules)]));
});

await test('the log keeps who did each step, when, with the amount and the reason', async () => {
  const d = await cancel(await confirmed(), decision('refund'));
  const [s] = await steps(d.tx);
  await act(P.approver, 'approve', d.tx, { step_id: s.id }); await act(P.payer, 'pay', d.tx, { step_id: s.id, ...PROOF });
  assert.deepEqual((await log(s.id)).map((l) => [l.action, l.actor_id, Number(l.details.amount)]), [['money_requested', P.manager, 20000], ['money_approved', P.approver, 20000], ['money_paid', P.payer, 20000]]);
  const settlement = await scalar('select id from app_deal_settlements where reservation_id=$1', [d.tx]);
  assert.deepEqual((await log(settlement)).map((l) => [l.action, l.details.decision, Number(l.details.deposit)]), [['money_decided', 'refund', 20000]]);
});

if (LOCAL) {
  const { twoConnections } = await import('./lib/deal-money-two-connections.mjs');
  await twoConnections({ db, test, P, act, inv, collect, asUser, scalar, setData, dayFrom, today, withPayment, confirmed, requested, moveTo, lines, instalments, inB });
  await db.close();
}
console.log(`\n${passed} deal money checks passed, with «not interested» loaded before it`);
