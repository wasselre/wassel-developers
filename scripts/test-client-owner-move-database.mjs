// Local PGlite checks for 20261216120000 (Sales review point 1, owner 13 Dec 2026): moving clients to another employee, and
// who gets the credit for their deals. On every migration of the repository (lib/all-migrations-database.mjs). Two people at
// the same moment are in test-client-owner-move-two-connections.mjs, on a real Postgres.
// Synthetic data only; nothing is sent. Run with: node scripts/test-client-owner-move-database.mjs
import assert from 'node:assert/strict';

// The database takes now() from Date, so the test lives at the moments it names.
const RealDate = globalThis.Date;
let shift = 0;
globalThis.Date = class Date extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift); }
  static now() { return RealDate.now() + shift; }
};
const riyadh = (local) => new RealDate(`${local}:00+03:00`).toISOString();
const at = (local) => { shift = RealDate.parse(riyadh(local)) - RealDate.now(); };
at('2026-11-10T10:00');
const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), service: uuid(3), yusuf: uuid(4), nora: uuid(5), salma: uuid(6), lead: uuid(7), gone: uuid(8), stranger: uuid(9) };
const name = (id) => (id == null ? null : Object.entries(U).find(([, v]) => v === (Array.isArray(id) ? id[0] : id))?.[0] ?? id);
const as = (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false)`);
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const quietly = async (sql, args) => { await db.exec('SET session_replication_role = replica'); try { await q(sql, args); } finally { await db.exec('SET session_replication_role = origin'); } };

for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await quietly('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const save = (fn, action, payload) => asUser(U.owner, () => scalar(`select public.${fn}($1,$2,$3)`, [SALES, action, JSON.stringify(payload)]));
await save('app_access_save', 'member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await save('app_access_save', 'member_save', { user_id: U.service, role_ids: [await role('customer_service')] });
for (const who of ['yusuf', 'nora', 'salma', 'gone']) await save('app_access_save', 'member_save', { user_id: U[who], role_ids: [await role('agent')] });
await q('update app_capacity set per_day = 1000');
await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);

const models = Object.fromEntries((await q('select name, id from models')).map((m) => [m.name, m.id]));
const data = (id) => scalar('select data from records where id=$1', [id]);
const insert = async (model, d, id = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, models[model], JSON.stringify(d)]); return id; };
let seq = 0;
const client = async (owner, extra = {}) => insert('clients', { client_name: `Client ${++seq}`, phone_number: `05514${String(10000 + seq)}`, initial_action: 'none', client_owner: owner && U[owner], ...extra });
/** A task the engine makes, then given to the person the test names. */
const task = async (cid, who, due, { type = 'whatsapp_follow_up', ...extra } = {}) => {
  const id = await insert('followups', { client_id: cid, followup_type: [type], followup_status: 'open', scheduled_datetime: riyadh(due), due_explicit: true });
  await q(`select set_config('alk.sales_reassigning','true',false)`);
  await q('update records set data = data || $2::jsonb where id=$1', [id, JSON.stringify({ sales_rep: who && U[who], scheduled_datetime: riyadh(due), ...extra })]);
  await q('update app_sales_allocations set agent_id=$2 where task_id=$1', [id, who && U[who]]);
  await q(`select set_config('alk.sales_reassigning','',false)`);
  return id;
};
// The map is not part of this: the test databases have no map functions.
await q('alter table records disable trigger records_sync_geo_point');
const PJ = await insert('all_projects', { project_name: 'Synthetic project' }), PJ2 = await insert('all_projects', { project_name: 'Second project' });
const appointment = async (cid, who, when, status = 'confirmed') => {
  const id = await insert('appointments', { client_id: cid, appointment_date: riyadh(when), appointment_status: 'scheduled', project_id: PJ, sales_rep: U[who] });
  await q('update records set data = data || $2::jsonb where id=$1', [id, JSON.stringify({ sales_rep: U[who], appointment_status: status })]);
  return id;
};

// Reservations by the real actions.
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');
{
  const f = await asUser(U.owner, () => scalar('select public.app_reservation_form_get()'));
  await asUser(U.owner, () => scalar('select public.app_reservation_form_save($1,$2)', [JSON.stringify({ ...f.form, terms: ['Synthetic term'],
    bank: { name: 'Synthetic bank', account_name: 'Synthetic developer', iban: 'SA' + '0'.repeat(22) }, fee: 20000, days: 30, signatory: { name: 'Synthetic Signatory', title: 'Manager' }, signature_image: PNG }), f.version]));
}
let units = 0;
const inv = (who, action, unit, tx, payload = {}) => asUser(U[who], () => scalar('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx ?? null, JSON.stringify(payload)]));
const file = async (who, record) => { const id = crypto.randomUUID(); await q(`insert into files(id,original_name,title,kind,document_type,reach,size_bytes,mime_type,record_id,uploaded_by_user_id,owner_user_id,storage_path,confidentiality) values($1,'synthetic.pdf','Synthetic','pdf','other','staff',10,'application/pdf',$2,$3,$3,$4,'internal')`, [id, record, U[who], 'synthetic/' + id]); return id; };
const requested = async (cid, who) => {
  const unit = await insert('units', { project_id: PJ, unit_number: 'M' + (++units), total_price: 800000, unit_status: 'available', unit_type: 'دور' });
  const tx = (await asUser(U[who], () => scalar('select public.app_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), unit, JSON.stringify({ client_id: cid, sales_rep: U[who], agreed_price: 800000,
    reservation_amount: 20000, reservation_days: 30, payment_status: 'pending', document_fields: { client_id_number: '1000000001', client_phone: '055' + '1234567' } }), JSON.stringify({ type: 'doc', content: [] })]))).transaction_id;
  return { unit, tx };
};
const confirm = async (d, who) => {
  await inv(who, 'mark_reservation_sent', d.unit, d.tx, { channel: 'other' });
  await inv(who, 'attach_reservation_file', d.unit, d.tx, { kind: 'signed_document', file_id: await file(who, d.tx) });
  await inv(who, 'attach_reservation_file', d.unit, d.tx, { kind: 'payment_evidence', file_id: await file(who, d.tx) });
  await inv(who, 'confirm_reservation', d.unit, d.tx);
  return d;
};
const confirmed = async (cid, who) => confirm(await requested(cid, who), who);
const deal = (who, action, tx, payload = {}) => asUser(U[who], () => scalar('select public.app_deal_action($1,$2,$3)', [action, tx, JSON.stringify(payload)]));
const sell = async (d, who) => { await deal(who, 'set_method', d.tx, { payment_method: 'cash' }); await inv('manager', 'sell', d.unit, d.tx, { deed_number: '12345' }); };

const summary = (cids, to = null, who = 'manager') => asUser(U[who], () => scalar('select public.app_sales_owner_move_summary($1,$2)', [[].concat(cids), to && U[to]]));
const moveRaw = (moves, who = 'manager', reference = crypto.randomUUID()) => asUser(U[who], () => scalar('select public.app_sales_owner_move($1,$2)', [JSON.stringify(moves), reference]));
/** What the window sends: the summary's own rows, with the sale's person for each open deal. */
const sheet = (s, pick = {}) => s.clients.map((c) => ({ client_id: c.client_id, to: c.to, stamp: c.stamp, deals: c.deals.filter((d) => d.kind === 'open').map((d) => ({ id: d.id, sale_for: pick[d.id] ? U[pick[d.id]] : c.to })) }));
const move = async (cids, to, pick = {}, who = 'manager') => moveRaw(sheet(await summary(cids, to, who), pick), who);
const refused = async (promise, code, pattern) => {
  await assert.rejects(promise, (e) => { assert.equal(e.code, code, `${e.message} (${e.code})`); if (pattern) assert.match(e.message, pattern); return true; });
  await reset();
};
/** Everything the database holds, so "nothing moved" means nothing. */
const everything = async () => JSON.stringify([await q('select id, version, data from records order by id'), await q('select * from app_sales_owner_moves order by id'), await q('select * from app_response_obligations order by id'),
  await q('select * from app_sales_allocations order by task_id'), await q('select * from notifications order by id'), await q('select * from app_customer_outbox order by id'), await q('select * from app_sales_sequence_runs order by id')]);
const board = async (from, to, fn = 'app_private.board_events') => (await q(`select metric, person, count(*)::int n from ${fn}($1,$2,$3,now()) group by 1,2 order by 1,2`, [SALES, riyadh(from), riyadh(to)])).map((r) => `${r.metric} ${name(r.person)} ${r.n}`);
/** What already happened. Open tasks are still to do: they go to the new employee with their old time, and say who had them. */
const past = async (from, to) => (await board(from, to)).filter((x) => !x.startsWith('task_due '));
const count = async (from, to, metric) => Object.fromEntries((await board(from, to)).filter((x) => x.startsWith(metric + ' ')).map((x) => [x.split(' ')[1], Number(x.split(' ')[2])]));

// The board as it was before this migration, to compare with: the same function with its three questions answered the old way.
{
  const def = (await scalar(`select pg_get_functiondef('app_private.board_events(uuid,timestamptz,timestamptz,timestamptz)'::regprocedure)`))
    .replace('FUNCTION app_private.board_events(', 'FUNCTION app_private.board_events_before(')
    .replace(/app_private\.deal_credit\(r\.data, '\w+'\)/g, `app_private.inventory_id(r.data->'sales_rep')`)
    .replace('app_private.held_by_at(c.id, c.created_at, o.owner)', 'o.owner').replace('app_private.held_by_at(q.client_id, q.at, o.owner)', 'o.owner')
    .replace(`app_private.held_by_at(a.id, x.t, app_private.as_uuid(app_private.sales_id(a.data->'sales_rep')))`, `app_private.as_uuid(app_private.sales_id(a.data->'sales_rep'))`);
  assert.doesNotMatch(def, /deal_credit|held_by_at/);
  await db.exec(def);
}

let passed = 0;
const test = async (label, body) => { try { await body(); await reset(); passed += 1; console.log('ok', label); } catch (e) { console.error('FAIL', label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 6).join(' | ')); process.exit(1); } };

// ================================================================ one client
await test('one client: tasks, appointment, series and unsent messages move; finished work and another person’s task stay', async () => {
  const c = await client('yusuf');
  // The booking closes open booking work, so the appointments come first.
  const soon = await appointment(c, 'yusuf', '2026-11-18T17:00'), past = await appointment(c, 'yusuf', '2026-11-05T17:00', 'completed');
  const late = await task(c, 'yusuf', '2026-11-09T17:00'), ahead = await task(c, 'yusuf', '2026-11-20T18:30', { type: 'appointment_booking_call' });
  const other = await task(c, 'service', '2026-11-12T12:00', { type: 'no_show_recovery_call' });
  const done = await task(c, 'yusuf', '2026-11-08T17:00', { type: 'call_result' });
  await q(`update records set data = data || '{"followup_status":"cancelled"}' where id=$1`, [done]);
  await q(`insert into app_sales_sequence_runs(client_id, sequence_key, definition, started_at, anchor_at, owner_user_id, rule) values($1,'x','{}',now(),now(),$2,'synthetic')`, [c, U.yusuf]);
  await q(`insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,status) values($1,'appointment_reminder','whatsapp','official','966' || '551410001','x',$2,'m1',$3,'queued')`, [SALES, JSON.stringify({ owner: U.yusuf }), c]);
  const before = await everything();
  const s = await summary(c, 'nora');
  assert.equal(await everything(), before, 'the summary writes nothing');
  const [row] = s.clients;
  assert.equal(name(row.from), 'yusuf'); assert.equal(name(row.to), 'nora');
  const open = (await q(`select id from records where model_id=$1 and data->>'client_id'=$2 and coalesce(data->>'followup_status','open')='open' and data->>'sales_rep'=$3`, [models.followups, c, U.yusuf])).map((r) => r.id).sort();
  assert.ok(open.includes(late) && open.includes(ahead));
  assert.deepEqual(row.tasks.map((t) => t.id).sort(), open);
  assert.equal(row.tasks.find((t) => t.id === late).late, true); assert.equal(row.tasks.find((t) => t.id === ahead).late, false);
  assert.deepEqual(row.appointments.map((a) => a.id), [soon]); assert.equal(row.series.length, 1); assert.equal(row.messages.length, 1); assert.equal(row.old_line, null);
  const gets = s.load[U.nora].reduce((n, d) => n + d.gets, 0); assert.equal(gets, open.length);

  const r = await moveRaw(sheet(s));
  assert.equal(r.clients, 1); assert.equal(r.tasks, open.length); assert.equal(r.appointments, 1);
  assert.equal(name((await data(c)).client_owner), 'nora');
  for (const id of open) { const d = await data(id); assert.equal(name(d.sales_rep), 'nora'); assert.equal(name(d.moved_from_rep), 'yusuf'); assert.equal(name(await scalar('select agent_id from app_sales_allocations where task_id=$1', [id])), 'nora'); }
  assert.equal(new RealDate((await data(ahead)).scheduled_datetime).toISOString(), riyadh('2026-11-20T18:30'), 'the time stays');
  assert.equal(name((await data(other)).sales_rep), 'service'); assert.equal(name((await data(done)).sales_rep), 'yusuf'); assert.equal(name((await data(past)).sales_rep), 'yusuf'); assert.equal(name((await data(soon)).sales_rep), 'nora');
  assert.equal(name(await scalar('select owner_user_id from app_sales_sequence_runs where client_id=$1', [c])), 'nora');
  assert.equal(name(await scalar(`select payload->>'owner' from app_customer_outbox where client_id=$1`, [c])), 'nora');
  const [log] = await q(`select * from app_sales_owner_moves where client_id=$1 and kind='client'`, [c]);
  assert.deepEqual([name(log.from_user), name(log.to_user), name(log.moved_by)], ['yusuf', 'nora', 'manager']);
  const [told] = await q(`select user_id, title_en, title_ar, url from notifications where kind='clients_moved'`);
  assert.equal(name(told.user_id), 'nora'); assert.match(told.title_en, /A client was moved to you: Client/); assert.match(told.title_ar, /نُقل إليك العميل/); assert.equal(told.url, `/model/clients/${c}`);
  assert.equal((await q(`select 1 from notifications where kind='clients_moved'`)).length, 1, 'the old employee gets nothing');
  // Afterwards a new task is the new employee's, and the clock takes nothing back.
  const next = await insert('followups', { client_id: c, followup_type: ['call_result'], followup_status: 'open', scheduled_datetime: riyadh('2026-11-21T18:00'), due_explicit: true });
  assert.equal(name((await data(next)).sales_rep), 'nora');
  await scalar('select app_private.response_tick(now())'); await scalar('select app_private.duty_tick(now())');
  for (const id of open) assert.equal(name((await data(id)).sales_rep), 'nora');
});

await test('one press is one move: the same reference again changes nothing, and nobody else can use it', async () => {
  const c = await client('yusuf'), moves = sheet(await summary(c, 'nora')), ref = crypto.randomUUID();
  await moveRaw(moves, 'manager', ref);
  const before = await everything();
  assert.deepEqual(await moveRaw(moves, 'manager', ref), { again: true, clients: 1 });
  await refused(moveRaw(moves, 'owner', ref), 'P0001', /reference is used/);
  assert.equal(await everything(), before);
});

// ================================================================ who may
await test('who may not: an employee, customer service, a stranger and nobody; the receiver must be an active Sales member who takes follow-ups', async () => {
  const c = await client('yusuf'), moves = sheet(await summary(c, 'nora')), before = await everything();
  for (const who of ['yusuf', 'nora', 'service', 'stranger']) {
    await refused(moveRaw(moves, who), '42501'); await refused(summary(c, 'nora', who), '42501');
    await refused(asUser(U[who], () => scalar('select public.app_sales_owner_move_people()')), '42501');
    await refused(asUser(U[who], () => scalar('select public.app_sales_owner_clients($1)', [U.yusuf])), '42501');
    await refused(asUser(U[who], () => scalar('select public.app_sales_deal_credit_save($1,$2,$2)', [c, U.nora])), '42501');
  }
  await db.exec('SET ROLE anon'); for (const call of ['app_sales_owner_move_people()', `app_sales_owner_move('[]'::jsonb, gen_random_uuid())`]) await assert.rejects(q(`select public.${call}`), /permission denied/); await reset();
  await as(U.manager); for (const sql of ['select * from app_sales_owner_moves', `select app_private.owner_move_scan('${c}', null, now())`]) await assert.rejects(q(sql), /permission denied/); await reset();
  for (const who of ['service', 'stranger']) { await refused(summary(c, who), 'WS422', /owner_unavailable/); await refused(moveRaw([{ ...moves[0], to: U[who] }]), 'WS422', /owner_unavailable/); }
  await quietly('update users set is_active=false where id=$1', [U.nora]);
  await refused(summary(c, 'nora'), 'WS422', /owner_unavailable/); await refused(moveRaw(moves), 'WS422', /owner_unavailable/);
  await quietly('update users set is_active=true where id=$1', [U.nora]);
  await refused(moveRaw([{ ...moves[0], to: U.yusuf }]), 'WS422', /same_owner/);
  await refused(moveRaw([]), 'WS422'); await refused(moveRaw([moves[0], moves[0]]), 'P0001', /once/);
  assert.equal(await everything(), before);
});

await test('a manager with team scope: only their team’s clients', async () => {
  const roleId = await scalar(`insert into app_workspace_roles(workspace_id,key,name_en,name_ar) values($1,'team_lead_test','Lead','قائد') returning id`, [SALES]);
  for (const [k, scope] of [['clients.view', 'team'], ['clients.reassign', 'all'], ['clients.edit', 'team']]) await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values($1,$2,$3) on conflict do nothing`, [roleId, k, scope]);
  await save('app_access_save', 'member_save', { user_id: U.lead, role_ids: [roleId] });
  const team = await scalar(`insert into app_workspace_teams(workspace_id,name_en,name_ar,leader_user_id) values($1,'T','ف',$2) returning id`, [SALES, U.lead]);
  await q('update app_workspace_members set team_id=$1 where user_id=any($2)', [team, [U.yusuf, U.lead]]);
  const mine = await client('yusuf'), theirs = await client('salma');
  assert.equal((await move(mine, 'nora', {}, 'lead')).clients, 1);
  await refused(summary(theirs, 'nora', 'lead'), '42501', /cannot see/);
  await refused(moveRaw(sheet(await summary(theirs, 'nora')), 'lead'), '42501', /cannot see/);
  assert.deepEqual(await asUser(U.lead, () => scalar('select public.app_sales_owner_clients($1)', [U.salma])), []);
  assert.ok((await asUser(U.lead, () => scalar('select public.app_sales_owner_clients($1)', [U.yusuf]))).length > 0);
  await q('update app_workspace_members set team_id=null where user_id=any($1)', [[U.yusuf, U.lead]]);
  await save('app_access_save', 'member_remove', { user_id: U.lead }).catch(() => q(`update app_workspace_members set status='removed' where user_id=$1`, [U.lead]));
});

// ================================================================ the credit
await test('Saad’s example: the November reservation stays with the first employee, the sale counts as the manager chose', async () => {
  at('2026-11-12T11:00');
  const c = await client('yusuf'), one = await confirmed(c, 'yusuf'), two = await confirmed(c, 'yusuf');
  at('2026-12-03T11:00');
  const november = await past('2026-11-01T00:00', '2026-12-01T00:00');
  for (const d of [one, two]) await q(`select set_config('app.inventory_action','on',false)`).then(() => q(`update records set data = data || $2::jsonb where id=$1`, [d.tx, JSON.stringify({ expires_at: riyadh('2027-02-01T00:00') })])).then(() => q(`select set_config('app.inventory_action','off',false)`));
  const s = await summary(c, 'nora');
  assert.deepEqual(s.clients[0].deals.map((d) => [d.kind, d.status, name(d.employee), name(d.sale_for), d.project_name]), [['open', 'confirmed', 'yusuf', 'yusuf', 'Synthetic project'], ['open', 'confirmed', 'yusuf', 'yusuf', 'Synthetic project']]);
  await moveRaw(sheet(s, { [two.tx]: 'yusuf' }));
  assert.deepEqual(await past('2026-11-01T00:00', '2026-12-01T00:00'), november, 'not one number of November changed');
  const a = await data(one.tx), b = await data(two.tx);
  assert.deepEqual([name(a.sales_rep), name(a.request_credit), name(a.reservation_credit), a.sale_credit], ['nora', 'yusuf', 'yusuf', null]);
  assert.deepEqual([name(b.sales_rep), name(b.request_credit), name(b.reservation_credit), name(b.sale_credit)], ['nora', 'yusuf', 'yusuf', 'yusuf']);
  // The new employee works on both, whoever the sale counts for; the old one on neither.
  for (const d of [one, two]) { await refused(deal('yusuf', 'set_method', d.tx, { payment_method: 'cash' }), '42501', /Deal not found/); await deal('nora', 'set_method', d.tx, { payment_method: 'cash' }); }
  at('2027-01-10T11:00');
  for (const d of [one, two]) await sell(d, 'nora');
  assert.deepEqual(await count('2027-01-01T00:00', '2027-02-01T00:00', 'sale'), { nora: 1, yusuf: 1 });
  assert.deepEqual(await count('2026-11-01T00:00', '2026-12-01T00:00', 'reservation'), { yusuf: 2 });
  // Sold, not handed over: the next move takes the work along and no credit.
  const january = await past('2027-01-01T00:00', '2027-02-01T00:00');
  // One more step of the sold deal's papers is still open; the finished transfer keeps its name.
  const papers = await insert('financing', { client_id: c, reservation_id: one.tx, financing_status: 'checks', sales_rep: U.nora });
  const transfer = await scalar(`select id from records where model_id=$1 and data->>'reservation_id'=$2`, [models.ownership_transfer, one.tx]);
  const later = await summary(c, 'salma');
  assert.deepEqual(later.clients[0].deals.map((d) => d.kind), ['rest', 'rest']);
  await moveRaw(sheet(later));
  assert.deepEqual(await past('2027-01-01T00:00', '2027-02-01T00:00'), january); assert.deepEqual(await past('2026-11-01T00:00', '2026-12-01T00:00'), november);
  assert.equal(name((await data(papers)).sales_rep), 'salma'); assert.equal((await data(transfer)).transfer_status, 'completed'); assert.equal(name((await data(transfer)).sales_rep), 'nora');
  assert.equal(name((await data(one.tx)).sales_rep), 'salma'); assert.equal(name((await data(one.tx)).sale_credit), 'nora'); assert.equal(name((await data(two.tx)).sale_credit), 'yusuf');
});

await test('a requests, b confirms, c sells: three names; an older choice for the sale ends with the next move', async () => {
  at('2027-03-02T11:00');
  const c = await client('yusuf'), d = await requested(c, 'yusuf');
  await move(c, 'nora', { [d.tx]: 'yusuf' });
  assert.deepEqual([name((await data(d.tx)).request_credit), (await data(d.tx)).reservation_credit, name((await data(d.tx)).sale_credit)], ['yusuf', undefined, 'yusuf']);
  at('2027-03-03T11:00');
  await confirm(d, 'nora');
  assert.equal(name(await scalar(`select app_private.deal_credit(data,'confirmed') from records where id=$1`, [d.tx])), 'nora', 'the confirmation is the employee’s who has the deal');
  const s = await summary(c, 'salma');
  assert.equal(name(s.clients[0].deals[0].sale_for), 'yusuf', 'the window can say who it counts for now');
  await moveRaw(sheet(s));
  const x = await data(d.tx);
  assert.deepEqual([name(x.sales_rep), name(x.request_credit), name(x.reservation_credit), x.sale_credit], ['salma', 'yusuf', 'nora', null]);
  at('2027-03-04T11:00');
  await sell(d, 'salma');
  const m = ['2027-03-01T00:00', '2027-04-01T00:00'];
  assert.deepEqual([await count(...m, 'reservation_requested'), await count(...m, 'reservation'), await count(...m, 'sale')], [{ yusuf: 1 }, { nora: 1 }, { salma: 1 }]);
});

await test('only requested and confirmed deals are offered; a cancelled deal with open money goes along, a settled or expired one stays', async () => {
  at('2027-04-02T11:00');
  const c = await client('yusuf');
  const draft = await requested(c, 'yusuf'), live = await confirmed(c, 'yusuf'), dropped = await requested(c, 'yusuf'), owed = await confirmed(c, 'yusuf');
  await inv('manager', 'cancel_reservation', dropped.unit, dropped.tx, { reason: 'Synthetic' });
  await inv('manager', 'cancel_reservation', owed.unit, owed.tx, { reason: 'Synthetic', money: { decision: 'refund' } }).catch(async () => {
    // However the money window words it, an undecided cancelled deal is what this needs.
    await reset(); await q(`select set_config('app.inventory_action','on',false)`);
    await q(`update records set data = data || '{"reservation_status":"cancelled","cancelled_at":"2027-04-02T08:00:00Z","cancel_reason":"Synthetic"}' where id=$1`, [owed.tx]); await q(`select set_config('app.inventory_action','off',false)`);
  });
  assert.equal(await scalar('select settled from app_private.deal_money_rows($1)', [owed.tx]), false);
  const month = await past('2027-04-01T00:00', '2027-05-01T00:00');
  const s = await summary(c, 'nora');
  assert.deepEqual(s.clients[0].deals.map((d) => [d.id, d.kind]).sort(), [[draft.tx, 'open'], [live.tx, 'open'], [owed.tx, 'rest']].sort());
  await refused(moveRaw(sheet(s).map((m) => ({ ...m, deals: [{ id: owed.tx, sale_for: U.nora }] }))), 'WS409', /client_changed/);
  await moveRaw(sheet(s));
  const gone = await data(owed.tx), [row] = await q(`select sale_for, detail from app_sales_owner_moves where record_id=$1`, [owed.tx]);
  assert.deepEqual([name(gone.request_credit), name(gone.reservation_credit), 'sale_credit' in gone, row.sale_for, row.detail.sale_before], ['yusuf', 'yusuf', false, null, null], 'a cancelled deal has no sale');
  assert.equal(name((await data(owed.tx)).sales_rep), 'nora'); assert.equal(name((await data(dropped.tx)).sales_rep), 'yusuf');
  assert.deepEqual(await past('2027-04-01T00:00', '2027-05-01T00:00'), month);
});

await test('the sale only for the new employee, the one before, or whoever has it now', async () => {
  const c = await client('yusuf'), d = await requested(c, 'yusuf'), s = await summary(c, 'nora'), before = await everything();
  await refused(moveRaw(sheet(s, { [d.tx]: 'salma' })), 'WS422', /credit_person/);
  await refused(moveRaw(sheet(s, { [d.tx]: 'service' })), 'WS422', /credit_person/);
  assert.equal(await everything(), before);
});

await test('correcting the credit: the same people, until the deal is sold, with a log row', async () => {
  at('2027-05-02T11:00');
  const c = await client('yusuf'), d = await confirmed(c, 'yusuf');
  const credit = (person, expected, who = 'manager') => asUser(U[who], () => scalar('select public.app_sales_deal_credit_save($1,$2,$3)', [d.tx, U[person], U[expected]]));
  await refused(credit('nora', 'yusuf'), 'WS422', /credit_person/); // never had it
  await move(c, 'nora');
  await refused(credit('yusuf', 'nora', 'nora'), '42501'); await refused(credit('salma', 'nora'), 'WS422', /credit_person/); await refused(credit('yusuf', 'yusuf'), 'WS409', /client_changed/);
  assert.deepEqual(await credit('yusuf', 'nora'), { sale_for: U.yusuf, changed: true }); assert.equal(name((await data(d.tx)).sale_credit), 'yusuf');
  assert.equal((await credit('yusuf', 'yusuf')).changed, false);
  const [log] = await q(`select * from app_sales_owner_moves where kind='credit' and record_id=$1`, [d.tx]); assert.deepEqual([name(log.sale_for), name(log.moved_by), name(log.detail.sale_before)], ['yusuf', 'manager', 'nora']);
  await sell(d, 'nora');
  assert.deepEqual(await count('2027-05-01T00:00', '2027-06-01T00:00', 'sale'), { yusuf: 1 });
  await refused(credit('nora', 'yusuf'), 'WS409', /deal_closed/);
});

await test('nobody else writes the credit: a browser’s save can’t set it, and editing the deal never loses it', async () => {
  const c = await client('yusuf'), unit = await insert('units', { project_id: PJ, unit_number: 'M' + (++units), total_price: 800000, unit_status: 'available', unit_type: 'دور' });
  const body = (who, extra = {}) => ({ client_id: c, sales_rep: U[who], agreed_price: 800000, reservation_amount: 20000, expires_at: riyadh('2027-07-01T00:00'), ...extra });
  const tx = (await inv('yusuf', 'draft_reservation', unit, null, body('yusuf', { sale_credit: U.salma, request_credit: U.salma, reservation_credit: U.salma }))).transaction_id;
  for (const k of ['sale_credit', 'request_credit', 'reservation_credit']) assert.equal((await data(tx))[k], undefined);
  await move(c, 'nora', { [tx]: 'yusuf' });
  const version = await scalar('select version from records where id=$1', [tx]);
  await inv('nora', 'draft_reservation', unit, tx, body('nora', { agreed_price: 810000, expected_version: version, sale_credit: U.nora }));
  const d = await data(tx);
  assert.equal(d.agreed_price, 810000); assert.deepEqual([name(d.request_credit), name(d.sale_credit)], ['yusuf', 'yusuf']);
  await as(U.nora); await assert.rejects(q(`update records set data = data || '{"sale_credit":null}' where id=$1`, [tx])).catch(() => {}); await reset();
  await assert.rejects(asUser(U.nora, () => scalar('select public.record_save($1,$2,$3,$4,$5)', [models.reservations, tx, JSON.stringify({ ...d, sale_credit: U.nora }), U.nora, version + 1])));
  await reset(); assert.equal(name((await data(tx)).sale_credit), 'yusuf');
});

// ================================================================ something changed meanwhile
await test('the deal was sold, cancelled or made after the window opened: nothing moves; a task finished meanwhile just stays', async () => {
  at('2027-06-02T11:00');
  for (const change of [(c, d) => sell(d, 'yusuf'), (c, d) => inv('manager', 'cancel_reservation', d.unit, d.tx, { reason: 'Synthetic' }).catch(async () => { await reset(); await q(`select set_config('app.inventory_action','on',false)`); await q(`update records set data = data || '{"reservation_status":"cancelled"}' where id=$1`, [d.tx]); await q(`select set_config('app.inventory_action','off',false)`); }), (c) => requested(c, 'yusuf')]) {
    const c = await client('yusuf'), d = await confirmed(c, 'yusuf'), quiet = await client('yusuf'), moves = sheet(await summary([quiet, c], 'nora'));
    await change(c, d);
    const before = await everything();
    await refused(moveRaw(moves), 'WS409', /client_changed: This client changed, look again/);
    assert.equal(await everything(), before, 'the other client in the list did not move either');
  }
  const c = await client('yusuf'), t = await task(c, 'yusuf', '2027-06-04T18:00'), moves = sheet(await summary(c, 'nora'));
  await q(`update records set data = data || '{"followup_status":"cancelled"}' where id=$1`, [t]);
  await moveRaw(moves);
  assert.equal(name((await data(t)).sales_rep), 'yusuf'); assert.equal(name((await data(c)).client_owner), 'nora');
});

await test('the second of two managers is told to look again', async () => {
  const c = await client('yusuf'), first = sheet(await summary(c, 'nora')), second = sheet(await summary(c, 'salma', 'owner'));
  await moveRaw(first);
  await refused(moveRaw(second, 'owner'), 'WS409', /client_changed/);
  assert.equal(name((await data(c)).client_owner), 'nora');
});

// ================================================================ the past on the board
await test('new leads, qualified clients and booked appointments of a past month stay with whoever had them', async () => {
  at('2027-08-03T11:00');
  const c = await client('yusuf');
  await q(`update records set data = data || '{"client_stage":"مهتم"}' where id=$1`, [c]);
  const a = await appointment(c, 'yusuf', '2027-09-20T17:00');
  const month = ['2027-08-01T00:00', '2027-09-01T00:00'], was = await past(...month);
  assert.deepEqual([await count(...month, 'new_lead'), await count(...month, 'qualified'), await count(...month, 'appointment')].map((x) => x.yusuf), [1, 1, 1]);
  at('2027-09-05T11:00');
  await move(c, 'nora'); at('2027-09-06T11:00'); await move(c, 'salma');
  assert.deepEqual(await past(...month), was); assert.equal(name((await data(a)).sales_rep), 'salma');
  const home = await scalar(`select pg_get_functiondef(p.oid) from pg_proc p where p.proname='app_home_period'`); assert.match(home, /held_by_at/);
});

await test('an outcome from before the move is corrected after it: what comes back is the new employee’s, the bookings stay counted', async () => {
  at('2027-09-13T11:00'); // a Monday
  const c = await client('yusuf', { client_stage: 'موعد زيارة' });
  await q(`update records set data = data || '{"client_stage":"موعد زيارة"}' where id=$1`, [c]);
  const visit = await appointment(c, 'yusuf', '2027-09-25T17:00', 'scheduled');
  const call = await task(c, 'yusuf', '2027-09-13T10:30', { type: 'appointment_confirmation_call', appointment_id: visit }), after = await task(c, 'yusuf', '2027-09-20T18:00');
  const row = (await q('select data, version from records where id=$1', [call]))[0];
  await asUser(U.yusuf, () => scalar('select public.app_sales_record_save($1,$2,$3,$4,$5)', [models.followups, call, JSON.stringify({ ...row.data, followup_status: 'completed', call_result: 'appointment_cancelled_rebook', outcome_notes: 'Synthetic note',
    actual_datetime: new Date().toISOString(), completed_by_user: U.yusuf, whatsapp_state: null }), U.yusuf, row.version]));
  assert.equal((await data(visit)).appointment_status, 'cancelled', 'the wrong outcome cancelled the visit');
  at('2027-09-13T11:30');
  await q(`select set_config('app.inventory_action','',false)`);
  const month = ['2027-09-01T00:00', '2027-10-01T00:00'], counted = await past(...month);
  await move(c, 'nora');
  assert.deepEqual(await past(...month), counted); assert.equal(name((await data(visit)).sales_rep), 'yusuf', 'a cancelled visit is not moved');
  // The manager corrects it: the client had said yes, so the visit comes back.
  const fields = { outcome_notes: 'Synthetic note' };
  const correct = (choices) => asUser(U.manager, () => scalar('select public.app_outcome_correct($1,$2,$3,$4,$5,$6)', [call, 'attendance_confirmed', JSON.stringify(fields), JSON.stringify(choices), 'owner_move_correct', null]));
  await correct({});
  const open = (await q(`select data from records where model_id=$1 and data->>'client_id'=$2 and app_private.outcome_open(data)`, [models.followups, c])).map((r) => name(r.data.sales_rep));
  assert.ok(open.length > 0); assert.ok(open.every((x) => x === 'nora'), `every open task is the new employee's: ${open}`);
  assert.ok(['scheduled', 'confirmed'].includes((await data(visit)).appointment_status)); assert.equal(name((await data(visit)).sales_rep), 'nora', 'the visit that comes back is the new employee’s');
  assert.equal(name((await data(call)).sales_rep), 'yusuf', 'the finished call is still the first employee’s'); assert.equal(name((await data(c)).client_owner), 'nora');
  assert.deepEqual(await count(...month, 'appointment'), Object.fromEntries(counted.filter((x) => x.startsWith('appointment ')).map((x) => [x.split(' ')[1], Number(x.split(' ')[2])])), 'the booking counts for whoever made it');
});

await test('a company where nothing ever moved: the board is the same as before the migration, for every metric and person', async () => {
  const moved = await q('select * from app_sales_owner_moves');
  assert.ok(moved.length > 0);
  const c = await client('gone'); await confirmed(c, 'gone'); await appointment(c, 'gone', '2027-10-02T17:00'); await task(c, 'gone', '2027-09-07T17:00');
  // Everybody's numbers, with the log and the credits taken out of sight.
  await db.exec('BEGIN'); await q('delete from app_sales_owner_moves'); await q(`select set_config('app.drop_server_keys','on',true), set_config('app.inventory_action','on',true)`);
  await q(`update records set data = data - 'request_credit' - 'reservation_credit' - 'sale_credit' where model_id=$1`, [models.reservations]);
  const all = ['2026-11-01T00:00', '2027-12-01T00:00'], now = await board(...all);
  assert.deepEqual(now, await board(...all, 'app_private.board_events_before')); assert.ok(now.some((x) => x.startsWith('reservation gone')));
  await db.exec('ROLLBACK');
});

// ================================================================ leave, lines, replies
const leave = (who, from, to, cover = null) => q('insert into app_member_absences(workspace_id,user_id,starts_at,ends_at,cover_user_id) values($1,$2,$3,$4,$5)', [SALES, U[who], riyadh(from), riyadh(to), cover && U[cover]]);
const back = () => q('delete from app_member_absences');

await test('leave: the new employee’s cover does what is due then; what a cover did for the old employee moves too', async () => {
  at('2027-10-04T11:00');
  const c = await client('yusuf'), during = await task(c, 'yusuf', '2027-10-05T18:00'), after = await task(c, 'yusuf', '2027-10-25T18:00', { type: 'call_result' }), covered = await task(c, 'salma', '2027-10-26T18:00', { type: 'no_show_recovery_call', covering_for: U.yusuf });
  await leave('nora', '2027-10-04T00:00', '2027-10-10T00:00', 'salma');
  const people = await asUser(U.manager, () => scalar('select public.app_sales_owner_move_people()'));
  assert.ok(people.find((p) => p.user_id === U.nora).away_until); assert.equal(people.find((p) => p.user_id === U.yusuf).away_until, null); assert.ok(!people.some((p) => p.user_id === U.service));
  await move(c, 'nora');
  const [x, y, z] = [await data(during), await data(after), await data(covered)];
  assert.deepEqual([name(x.sales_rep), name(x.covering_for), x.coverage], ['salma', 'nora', true]); assert.deepEqual([name(y.sales_rep), y.covering_for], ['nora', null]); assert.deepEqual([name(z.sales_rep), z.covering_for], ['nora', null]);
  await back();
});

const LINE = 'app_line', SHARED = 'app_shared';
await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, pairing_enabled, paired_phone, inbound_enabled, owner_user_id) values
  ($1,'+966' || '500000099','sales','خط يوسف','Yusuf line',true,'+966' || '500000099',true,$3), ($2,'+966' || '500000098','sales','مشترك','Shared',true,'+966' || '500000098',true,null)`, [LINE, SHARED, U.yusuf]);
let n = 0;
const phone = (i) => `966512660${String(i).padStart(3, '0')}`;
const write = async (number, line) => {
  const id = `false_${number}@c.us_M${++n}`;
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,from_phone,date,meta) values($1,$2,$3,$4,'in','text','Synthetic',$5,now(),'{}')`, [id, `${number}@c.us`, uuid(9000 + Number(number.slice(-3))), line, `+${number}`]);
  await db.exec('SET ROLE service_role'); try { await q('select public.app_sales_intake($1,$2,$3)', [`whatsapp:${id}`, 'whatsapp', JSON.stringify({ phone: number, at: new Date().toISOString() })]); } finally { await reset(); }
  for (let i = 0; i < 40; i += 1) { const r = await scalar('select app_private.capture_drain_one()'); assert.notEqual(r, 'failed'); if (r === 'empty') break; }
  const cid = await scalar('select app_private.lz_client_by_phone($1)', [number]);
  return cid;
};
const state = async (cid) => {
  const [call] = await q(`select id, data from records where data->>'sales_event_key'=$1`, [`initial:${cid}`]);
  const [reply] = await q(`select * from app_response_obligations where client_id=$1 and status in ('open','late_open') order by created_at desc limit 1`, [cid]);
  return { customer: name((await data(cid)).client_owner), call: name(call?.data.sales_rep), reply: name(reply?.assigned_user_id) };
};
const ticks = async () => { await scalar('select app_private.response_tick(now())'); await scalar('select app_private.duty_tick(now())'); };

await test('a customer from the old employee’s own line: the first call and the reply go together and stay; the summary warns about the number', async () => {
  at('2027-11-02T17:00');
  const cid = await write(phone(1), LINE);
  assert.deepEqual(await state(cid), { customer: 'yusuf', call: 'yusuf', reply: 'yusuf' });
  const s = await summary(cid, 'nora'); assert.equal(s.clients[0].old_line.label_en, 'Yusuf line'); assert.equal(s.clients[0].replies[0].moves, true); assert.equal(s.clients[0].tasks[0].first_call, true);
  await moveRaw(sheet(s));
  assert.deepEqual(await state(cid), { customer: 'nora', call: 'nora', reply: 'nora' }); assert.equal((await data(cid)).creation_line, LINE);
  for (const when of ['2027-11-02T17:01', '2027-11-02T21:00', '2027-11-03T17:00']) { at(when); await ticks(); assert.deepEqual(await state(cid), { customer: 'nora', call: 'nora', reply: 'nora' }, when); }
  // Later messages on that line, with the first call open and after it: the client's own employee answers.
  const answered = () => q(`update app_response_obligations set status='responded', responded_at=now() where client_id=$1 and status in ('open','late_open')`, [cid]);
  await answered(); await write(phone(1), LINE); assert.deepEqual(await state(cid), { customer: 'nora', call: 'nora', reply: 'nora' });
  await q(`update records set data = data || '{"followup_status":"cancelled"}' where data->>'sales_event_key'=$1`, [`initial:${cid}`]);
  at('2027-11-04T18:00'); await answered(); await write(phone(1), LINE); assert.equal((await state(cid)).reply, 'nora'); await ticks(); assert.equal((await state(cid)).reply, 'nora');
  // Off shift their deadline counts from their own next shift, as the line's owner's does.
  at('2027-11-05T09:00'); await answered(); await write(phone(1), LINE);
  const opens = await scalar('select app_private.next_shift_of($1,now())', [U.nora]), target = await scalar(`select target_minutes from app_service_rules where workspace_id=$1 and what='message_reply'`, [SALES]);
  const due = await scalar(`select due_at from app_response_obligations where client_id=$1 and status='open'`, [cid]);
  assert.ok(opens, 'nora is off shift in the morning'); assert.equal(new RealDate(due).getTime(), new RealDate(opens).getTime() + target * 60_000); at('2027-11-05T18:00');
  // On leave their cover; gone, whoever the usual routing names; never the line's owner because of the line.
  await answered(); await leave('nora', '2027-11-04T00:00', '2027-11-06T00:00', 'salma'); await write(phone(1), LINE); assert.equal((await state(cid)).reply, 'salma'); await back();
  // They can open that conversation, read it, see the line and send: all the server asks before a send (api/_lib/whatsappSendAuth.ts).
  const wid = `${phone(1)}@c.us`, reads = async (who) => asUser(U[who], async () => ({
    chat: (await q(`select 1 from records where model_id=$1 and data->>'wid'=$2`, [models.chats, wid])).length, messages: (await q('select 1 from chat_messages where chat_wid=$1 and device_id=$2', [wid, LINE])).length > 0,
    line: (await q('select 1 from whatsapp_numbers where device_id=$1', [LINE])).length, send: await scalar(`select public.app_can('sales','conversations.send')`) !== 'none' }));
  if (!(await q(`select 1 from records where model_id=$1 and data->>'wid'=$2`, [models.chats, wid])).length) await insert('chats', { wid, phone: `+${phone(1)}`, client_link: cid, device_id: LINE });
  await q(`insert into whatsapp_numbers(device_id, phone, is_active) values($1,'+966' || '500000099',true) on conflict do nothing`, [LINE]);
  assert.deepEqual(await reads('nora'), { chat: 1, messages: true, line: 1, send: true });
  assert.deepEqual(await reads('yusuf'), { chat: 0, messages: false, line: 1, send: true }, 'the line’s owner no longer opens the conversation in the app');
  const told = await q(`select user_id from notifications where kind='level_zero_duty_whatsapp' and user_id=$1`, [U.nora]); assert.ok(told.length > 0, 'told that a customer waits');
});

await test('what the assistant hands over on that line: the client’s own employee, their cover on leave; a client without one goes by the line', async () => {
  at('2027-11-06T18:00');
  const to = async (cid, line = LINE) => name(await scalar('select app_private.line_handover_person($1,$2,now())', [line, cid]));
  const c = await client('yusuf'); assert.equal(await to(c), 'yusuf');
  await move(c, 'nora'); assert.equal(await to(c), 'nora'); assert.equal(await to(c, SHARED), null, 'a shared line: the usual routing');
  await leave('nora', '2027-11-06T00:00', '2027-11-07T00:00', 'salma'); assert.equal(await to(c), 'salma'); await back();
  await leave('nora', '2027-11-06T00:00', '2027-11-07T00:00'); assert.equal(await to(c), name(await scalar('select assigned_user_id from app_private.response_route($1,$2,now())', [SALES, c]))); await back();
  await q(`update app_workspace_members set status='removed' where user_id=$1`, [U.nora]); assert.equal(await to(c), null, 'gone: the usual routing, not the line’s owner'); await q(`update app_workspace_members set status='active' where user_id=$1`, [U.nora]);
  assert.equal(await to(null), 'yusuf', 'no client yet: the line’s owner, as before');
});

await test('the new employee is on leave: call and reply go to one person, their cover', async () => {
  at('2027-11-08T17:00');
  const cid = await write(phone(2), LINE);
  await leave('nora', '2027-11-08T00:00', '2027-11-12T00:00', 'salma');
  await move(cid, 'nora');
  assert.deepEqual(await state(cid), { customer: 'nora', call: 'salma', reply: 'salma' }); await ticks(); assert.deepEqual(await state(cid), { customer: 'nora', call: 'salma', reply: 'salma' });
  await back();
});

await test('a shared line: the reply moves only to somebody who may hold it now, so the clock takes nothing back', async () => {
  at('2027-11-15T17:00');
  const cid = await write(phone(3), SHARED), who = (await state(cid)).reply;
  if (who && who !== 'manager') {
    await q('update records set data = data || $2::jsonb where id=$1', [cid, JSON.stringify({ client_owner: U[who] })]);
    const to = who === 'nora' ? 'salma' : 'nora', s = await summary(cid, to).catch((e) => { throw e; });
    const moves = s.clients[0].replies[0].moves;
    await moveRaw(sheet(s)); const after = (await state(cid)).reply; assert.equal(after, moves ? to : who);
    await ticks(); assert.equal((await state(cid)).reply, after, 'a minute later it is still there');
  } else assert.fail('the shared line gave the reply to nobody');
});

// ================================================================ an employee leaves
await test('an employee who is gone: the list, sharing out by project and load, one notice each, all or nothing', async () => {
  at('2027-12-01T11:00');
  const ids = []; for (let i = 0; i < 9; i += 1) { const c = await client('gone', i < 3 ? { main_project_id: PJ2 } : {}); ids.push(c); await task(c, 'gone', '2027-12-06T18:00'); }
  const lost = await client('gone'), retired = await client('gone');
  await q(`update records set data = data || '{"client_stage":"خاسر"}' where id=$1`, [lost]); await q(`update records set data = data || '{"is_retired":true}' where id=$1`, [retired]);
  await q(`insert into app_sales_agents(user_id, role, available, project_ids) values($1,'agent',true,$2) on conflict (user_id) do update set available=true, project_ids=excluded.project_ids`, [U.nora, [PJ2]]);
  await q(`update app_workspace_members set status='removed' where user_id=$1`, [U.gone]); await quietly('update users set is_active=false where id=$1', [U.gone]);
  const list = await asUser(U.manager, () => scalar('select public.app_sales_owner_clients($1)', [U.gone]));
  assert.ok(ids.every((id) => list.some((c) => c.id === id && !c.closed && !c.retired))); assert.ok(list.find((c) => c.id === lost).closed); assert.ok(list.find((c) => c.id === retired).retired);
  const s = await summary(ids);
  const to = s.clients.map((c) => name(c.to));
  assert.deepEqual(to.slice(0, 3), ['nora', 'nora', 'nora'], 'the project’s own person first');
  assert.ok(to.every((x) => ['yusuf', 'nora', 'salma'].includes(x)), `only people who take follow-ups: ${to}`);
  const rest = to.slice(3); assert.ok(rest.includes('yusuf') && rest.includes('salma'), `shared, not all to one person: ${to}`);
  await leave('salma', '2027-12-01T00:00', '2027-12-09T00:00'); assert.ok(!(await summary(ids)).clients.some((c) => name(c.to) === 'salma'), 'nobody who is on leave'); await back();

  const bad = sheet(s); bad[8] = { ...bad[8], stamp: 'old' };
  const before = await everything(); await refused(moveRaw(bad), 'WS409'); assert.equal(await everything(), before, 'eight good ones and one old one: none moved');
  const told = (await q(`select count(*)::int n from notifications where kind='clients_moved'`))[0].n;
  const r = await moveRaw(sheet(s)); assert.equal(r.clients, 9); assert.equal(r.tasks, s.clients.reduce((x, c) => x + c.tasks.length, 0));
  assert.equal((await q(`select count(*)::int n from notifications where kind='clients_moved'`))[0].n - told, new Set(to).size);
  for (const [i, id] of ids.entries()) { assert.equal(name((await data(id)).client_owner), to[i]); for (const t of s.clients[i].tasks) assert.equal(name((await data(t.id)).sales_rep), to[i]); }
});

await test('a client with nobody can be given to somebody', async () => {
  const c = await client(null);
  await q(`select set_config('alk.sales_line_owner','true',false)`); await q(`update records set data = data - 'client_owner' where id=$1`, [c]); await q(`select set_config('alk.sales_line_owner','',false)`);
  assert.equal((await move(c, 'nora')).clients, 1); assert.equal(name((await data(c)).client_owner), 'nora');
});

console.log(`${passed} checks passed`);
process.exit(0);
