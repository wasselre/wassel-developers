// Two people at the same moment, for 20261216120000 (moving clients to another employee). PGlite has one connection, so
// this runs on a real Postgres on this computer, an empty one of your own: it makes and drops its own database and roles.
// Never a deadlock, and after each pair the client, the tasks and the deal are with one person.
// Run with: OWNER_MOVE_POSTGRES=postgres://tester@127.0.0.1:<port>/postgres node scripts/test-client-owner-move-two-connections.mjs
import assert from 'node:assert/strict';
import { allMigrationsDatabase } from './lib/all-migrations-database.mjs';
import { emptyLocalPostgres, LocalPostgres } from './lib/local-postgres.mjs';

const address = process.env.OWNER_MOVE_POSTGRES;
if (!address) { console.error('Set OWNER_MOVE_POSTGRES to your own throwaway Postgres on this computer.'); process.exit(2); }
// The whole chain makes these roles too; the database that used them goes first.
{
  const server = new LocalPostgres(address);
  await server.exec('DROP DATABASE IF EXISTS wassel_two_connections WITH (FORCE)');
  for (const role of ['supabase_auth_admin', 'supabase_storage_admin', 'supabase_admin', 'authenticator', 'dashboard_user']) await server.exec(`DROP ROLE IF EXISTS ${role}`);
  // Some migrations grant to it; the throwaway server's own user may have another name.
  if (!(await server.query(`SELECT 1 FROM pg_roles WHERE rolname='postgres'`)).rows.length) await server.exec('CREATE ROLE postgres');
  await server.close();
}
const db = await allMigrationsDatabase(await emptyLocalPostgres(address));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), manager2: uuid(3), yusuf: uuid(4), nora: uuid(5), salma: uuid(6) };
const on = (c, user) => async (sql, args = []) => {
  await c.exec(`RESET ROLE; SELECT set_config('test.auth_uid','${U[user]}',false); SET ROLE authenticated;`);
  try { return Object.values((await c.query(sql, args)).rows[0] ?? { v: null })[0]; } finally { await c.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`); }
};
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await db.exec('SET session_replication_role = replica');
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
  await db.exec('SET session_replication_role = origin');
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
for (const [who, key] of [['manager', 'manager'], ['manager2', 'manager'], ['yusuf', 'agent'], ['nora', 'agent'], ['salma', 'agent']]) {
  await on(db, 'owner')('select public.app_access_save($1,$2,$3)', [SALES, 'member_save', JSON.stringify({ user_id: U[who], role_ids: [await role(key)] })]);
}
await q('update app_capacity set per_day = 1000');
const models = Object.fromEntries((await q('select name, id from models')).map((m) => [m.name, m.id]));
const data = (id) => scalar('select data from records where id=$1', [id]);
const insert = async (model, d) => { const id = crypto.randomUUID(); await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, models[model], JSON.stringify(d)]); return id; };
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');
{
  const f = await on(db, 'owner')('select public.app_reservation_form_get()');
  await on(db, 'owner')('select public.app_reservation_form_save($1,$2)', [JSON.stringify({ ...f.form, terms: ['Synthetic term'], bank: { name: 'Synthetic bank', account_name: 'Synthetic developer', iban: 'SA' + '0'.repeat(22) },
    fee: 20000, days: 30, signatory: { name: 'Synthetic Signatory', title: 'Manager' }, signature_image: PNG }), f.version]);
}
// The map is not part of this: the test databases have no map functions.
await q('alter table records disable trigger records_sync_geo_point');
const PJ = await insert('all_projects', { project_name: 'Synthetic project' });
let seq = 0;
const inv = (c, who, action, unit, tx, p = {}) => on(c, who)('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx, JSON.stringify(p)]);
const client = async () => {
  const c = await insert('clients', { client_name: `Client ${++seq}`, phone_number: `05514${String(10000 + seq)}`, initial_action: 'none', client_owner: U.yusuf });
  const t = await insert('followups', { client_id: c, followup_type: ['call_result'], followup_status: 'open', scheduled_datetime: new Date(Date.now() + 3 * 864e5).toISOString(), due_explicit: true });
  return { c, t };
};
const requested = async (receipt = true) => {
  const { c, t } = await client();
  const unit = await insert('units', { project_id: PJ, unit_number: 'M' + seq, total_price: 800000, unit_status: 'available', unit_type: 'دور' });
  const tx = (await on(db, 'yusuf')('select public.app_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), unit, JSON.stringify({ client_id: c, sales_rep: U.yusuf, agreed_price: 800000, reservation_amount: 20000, reservation_days: 30,
    payment_status: 'pending', document_fields: { client_id_number: '1000000001', client_phone: '055' + '1234567' } }), JSON.stringify({ type: 'doc', content: [] })])).transaction_id;
  await inv(db, 'yusuf', 'mark_reservation_sent', unit, tx, { channel: 'other' });
  for (const kind of receipt ? ['signed_document', 'payment_evidence'] : ['signed_document']) {
    const id = crypto.randomUUID();
    await q(`insert into files(id,original_name,title,kind,document_type,reach,size_bytes,mime_type,record_id,uploaded_by_user_id,owner_user_id,storage_path,confidentiality) values($1,'synthetic.pdf','Synthetic','pdf','other','staff',10,'application/pdf',$2,$3,$3,$4,'internal')`, [id, tx, U.yusuf, 'synthetic/' + id]);
    await inv(db, 'yusuf', 'attach_reservation_file', unit, tx, { kind, file_id: id });
  }
  return { c, t, unit, tx };
};
const sheet = async (clients, to) => {
  const s = await on(db, 'manager')('select public.app_sales_owner_move_summary($1,$2)', [clients, U[to]]);
  return s.clients.map((x) => ({ client_id: x.client_id, to: x.to, stamp: x.stamp, deals: x.deals.filter((d) => d.kind === 'open').map((d) => ({ id: d.id, sale_for: x.to })) }));
};

const one = db.another(), two = db.another(), hold = db.another();
const move = (c, who, moves) => on(c, who)('select public.app_sales_owner_move($1,$2)', [JSON.stringify(moves), crypto.randomUUID()]);
const tally = {};
let round = 0;
/** Both at once: a third connection holds the rows named, so both are waiting when it lets go; which starts first alternates. */
const both = async (label, held, f, g) => {
  await hold.exec('BEGIN'); for (const id of held) await hold.query('select 1 from records where id=$1 for update', [id]);
  const run = (h) => h().then((v) => ({ ok: true, v }), (e) => ({ ok: false, code: e.code, m: e.message }));
  const gap = () => new Promise((r) => setTimeout(r, (round % 3) * 8));
  let a, b;
  if (round++ % 2 === 0) { a = run(f); await gap(); b = run(g); } else { b = run(g); await gap(); a = run(f); }
  await new Promise((r) => setTimeout(r, 25)); await hold.exec('COMMIT');
  const out = await Promise.all([a, b]);
  for (const o of out) if (!o.ok) assert.match(String(o.code), /^(WS\d+|P0001|42501)$/, `${label}: ${o.code} ${o.m}`);
  const k = out.map((o) => (o.ok ? 'done' : /^\w+/.exec(o.m)[0])).join(' + ');
  (tally[label] ??= {})[k] = (tally[label][k] ?? 0) + 1;
  return out;
};
const N = Number(process.env.ROUNDS || 20);
const withOne = async (d) => {
  const owner = (await data(d.c)).client_owner;
  assert.equal((await data(d.t)).sales_rep, owner, 'the task is with the client’s employee');
  if (d.tx) assert.equal((await data(d.tx)).sales_rep, owner, 'the deal is with the client’s employee');
  return owner;
};
let passed = 0;
const test = async (label, body) => { try { for (let i = 0; i < N; i += 1) await body(i); passed += 1; console.log('ok', label); } catch (e) { console.error('FAIL', label); console.error(e.message, e.where ?? '', JSON.stringify(tally)); process.exit(1); } };

await test('two managers move the same client: one wins, the other is told to look again', async () => {
  const d = await requested(), a = await sheet([d.c], 'nora'), b = await sheet([d.c], 'salma');
  const out = await both('same client', [d.unit], () => move(one, 'manager', a), () => move(two, 'manager2', b));
  assert.equal(out.filter((o) => o.ok).length, 1); assert.match(out.find((o) => !o.ok).m, /client_changed/);
  assert.equal(await withOne(d), out[0].ok ? U.nora : U.salma);
});

await test('two managers with the same two clients in opposite order: no deadlock', async () => {
  const d = await requested(), e = await requested(), a = await sheet([d.c, e.c], 'nora'), b = await sheet([e.c, d.c], 'salma');
  const out = await both('opposite order', [d.unit, e.unit], () => move(one, 'manager', a), () => move(two, 'manager2', b));
  assert.equal(out.filter((o) => o.ok).length, 1); assert.equal(await withOne(d), await withOne(e));
});

await test('a move against a confirmation of the same deal: the confirmation counts for the employee it had', async () => {
  const d = await requested(), a = await sheet([d.c], 'nora');
  const [m, c] = await both('move + confirm', [d.unit], () => move(one, 'manager', a), () => inv(two, 'manager2', 'confirm_reservation', d.unit, d.tx));
  assert.ok(c.ok, c.m);
  const x = await data(d.tx), owner = await withOne(d);
  assert.equal(owner, m.ok ? U.nora : U.yusuf); assert.equal(x.reservation_status, 'confirmed');
  assert.equal(await scalar(`select app_private.deal_credit(data,'confirmed') from records where id=$1`, [d.tx]), owner);
});

await test('a move against a cancellation: both can’t be half done', async () => {
  const d = await requested(), a = await sheet([d.c], 'nora');
  await inv(db, 'yusuf', 'confirm_reservation', d.unit, d.tx); const b = await sheet([d.c], 'nora');
  assert.notEqual(a[0].stamp, b[0].stamp);
  const [m] = await both('move + cancel', [d.unit], () => move(one, 'manager', b), () => inv(two, 'manager2', 'cancel_reservation', d.unit, d.tx, { reason: 'Synthetic', money: { kind: 'refund', amount: 20000, request_id: crypto.randomUUID() } }));
  assert.equal(await withOne(d), m.ok ? U.nora : U.yusuf);
});

await test('a move against a payment on the deal: the payment is recorded once, whoever comes first', async () => {
  const d = await requested(); await inv(db, 'yusuf', 'confirm_reservation', d.unit, d.tx);
  const today = await scalar('select app_private.commerce_today()::text'), later = await scalar('select (app_private.commerce_today()+90)::text');
  const coll = (c, who, action, p) => on(c, who)('select public.app_collection_action($1,$2,$3)', [action, d.tx, JSON.stringify(p)]);
  await coll(db, 'manager', 'schedule_save', { source: 'manual', rows: [{ due_date: today, amount: 100000, label_en: 'One' }, { due_date: later, amount: 680000, label_en: 'Two' }] });
  const line = (await on(db, 'manager')('select public.app_deal_schedule($1)', [d.tx])).lines[0].id, a = await sheet([d.c], 'nora');
  const [m, p] = await both('move + payment', [d.unit], () => move(one, 'manager', a), () => coll(two, 'manager2', 'payment_record', { instalment_id: line, amount: 50000, paid_on: today, method: 'bank_transfer', reference: 'IN-1', request_id: crypto.randomUUID() }));
  assert.ok(m.ok, m.m); assert.ok(p.ok, p.m); assert.equal(await withOne(d), U.nora);
  assert.equal(Number(await scalar('select sum(amount) from app_instalment_payments where instalment_id=$1 and voided_at is null', [line])), 50000);
});

await test('a move against a new reservation for the same client: the new deal is never left with the old employee unseen', async () => {
  const d = await requested(), a = await sheet([d.c], 'nora');
  const unit = await insert('units', { project_id: PJ, unit_number: 'N' + (++seq), total_price: 800000, unit_status: 'available', unit_type: 'دور' });
  await both('move + new deal', [d.unit, unit], () => move(one, 'manager', a), () => on(two, 'yusuf')('select public.app_inventory_action($1,$2,$3,$4)', ['draft_reservation', unit, null,
    JSON.stringify({ client_id: d.c, sales_rep: U.yusuf, agreed_price: 800000, reservation_amount: 20000, expires_at: new Date(Date.now() + 9 * 864e5).toISOString() })]));
  const owner = await withOne(d);
  for (const x of await q(`select data->>'sales_rep' rep from records where model_id=$1 and data->>'client_id'=$2`, [models.reservations, d.c])) assert.equal(x.rep, owner);
});

await test('a move against a background job on the task: never half; the manager may be asked to look again', async () => {
  const d = await client(), a = await sheet([d.c], 'nora');
  const [m] = await both('move + task', [d.c], () => move(one, 'manager', a), () => two.query(`update records set data = data || '{"followup_status":"cancelled"}' where id=$1`, [d.t]));
  if (!m.ok) assert.match(m.m, /client_changed/);
  assert.equal((await data(d.c)).client_owner, m.ok ? U.nora : U.yusuf);
  if ((await data(d.t)).followup_status === 'open') await withOne(d);
});

await test('a move against the employee saving the task: one after the other', async () => {
  const d = await client(), a = await sheet([d.c], 'nora'), version = (await q('select version from records where id=$1', [d.t]))[0].version, body = { ...(await data(d.t)), followup_status: 'cancelled', cancel_reason: 'Synthetic' };
  const [m] = await both('move + save', [], () => move(one, 'manager', a), () => on(two, 'yusuf')('select public.record_save($1,$2,$3,$4,$5)', [models.followups, d.t, JSON.stringify(body), U.yusuf, version]));
  assert.ok(m.ok, m.m); assert.equal((await data(d.c)).client_owner, U.nora);
});

await test('a move against the two clocks', async () => {
  const d = await requested(), a = await sheet([d.c], 'nora');
  const [m] = await both('move + clocks', [d.unit], () => move(one, 'manager', a), async () => { await two.query('select app_private.response_tick(now())'); await two.query('select app_private.duty_tick(now())'); });
  if (!m.ok) assert.match(m.m, /client_changed/);
  assert.equal(await withOne(d), m.ok ? U.nora : U.yusuf);
});

await test('a move against the clock that ends an expired reservation: the deal is expired for the employee it had, or moves first', async () => {
  const d = await requested(false);
  await db.exec(`select set_config('app.inventory_action','on',false)`);
  await q('update records set data = data || $2::jsonb where id=$1', [d.tx, JSON.stringify({ expires_at: new Date(Date.now() - 60_000).toISOString() })]);
  await db.exec(`select set_config('app.inventory_action','',false)`);
  const a = await sheet([d.c], 'nora');
  const [m, k] = await both('move + expiry', [], () => move(one, 'manager', a), () => two.query('select app_private.reservation_expiry_tick(now()) r').then((r) => r.rows[0].r));
  assert.ok(k.ok, k.m); assert.equal(k.v.failed, 0);
  if (!m.ok) assert.match(m.m, /client_changed/);
  const owner = (await data(d.c)).client_owner, x = await data(d.tx);
  assert.equal(owner, m.ok ? U.nora : U.yusuf); assert.equal(x.sales_rep, owner); assert.equal((await data(d.t)).sales_rep, owner);
  // What the clock left for the next minute is ended then.
  await two.query('select app_private.reservation_expiry_tick(now())'); assert.equal((await data(d.tx)).reservation_status, 'expired');
});

// How long a big move holds the sales lock: an employee who leaves with many clients.
if (process.env.MANY) {
  const many = []; for (let i = 0; i < Number(process.env.MANY); i += 1) many.push((await client()).c);
  let t = Date.now(); const moves = await sheet(many, 'nora'); const read = Date.now() - t; t = Date.now(); await move(one, 'manager', moves);
  console.log(`${many.length} clients: summary ${read} ms, move ${Date.now() - t} ms`);
}
// A full company: how long the summary and the move take, and how long another person waits for the sales lock.
if (process.env.FULL) {
  const size = Number(process.env.FULL), each = (sql, args = []) => q(sql, args);
  await db.exec('SET session_replication_role = replica');
  await each(`insert into records(id, model_id, data, created_at) select gen_random_uuid(), $1, jsonb_build_object('client_name', 'Full ' || g, 'phone_number', '0552' || lpad(g::text, 6, '0'), 'client_owner', (array[$3,$4,$5]::text[])[1 + g % 3], 'client_stage', 'مهتم', 'full', true), now() - (g % 300) * interval '1 day' from generate_series(1, $2::int) g`, [models.clients, size, U.yusuf, U.nora, U.salma]);
  // Five follow-ups each, one of them open; a visit for every third; a chat with twenty messages' worth of text.
  await each(`insert into records(id, model_id, data, created_at) select gen_random_uuid(), $1, jsonb_build_object('client_id', c.id, 'sales_rep', c.data->>'client_owner', 'followup_type', jsonb_build_array('whatsapp_follow_up'), 'followup_status', case when g = 5 then 'open' else 'completed' end, 'scheduled_datetime', now() + (g - 5) * interval '3 days', 'actual_datetime', now() + (g - 5) * interval '3 days', 'call_result', 'no_answer', 'outcome_notes', repeat('n', 300)), now() - interval '20 days' from records c, generate_series(1, 5) g where c.model_id = $2 and c.data ? 'full'`, [models.followups, models.clients]);
  await each(`insert into records(id, model_id, data) select gen_random_uuid(), $1, jsonb_build_object('client_link', c.id, 'phone', c.data->>'phone_number', 'wid', c.id || '@c.us', 'last_message_preview', repeat('m', 200)) from records c where c.model_id = $2 and c.data ? 'full'`, [models.chats, models.clients]);
  await each(`insert into records(id, model_id, data) select gen_random_uuid(), $1, jsonb_build_object('client_id', c.id, 'sales_representative', c.data->>'client_owner', 'scheduled_datetime', now() - interval '9 days') from records c where c.model_id = $2 and c.data ? 'full' and left(c.id::text, 1) < '5'`, [models.visits, models.clients]);
  await each(`insert into app_sales_allocations(task_id, agent_id, working_day, reason) select r.id, (r.data->>'sales_rep')::uuid, current_date - 5, 'full' from records r where r.model_id = $1 and r.data->>'outcome_notes' is not null on conflict do nothing`, [models.followups]);
  await db.exec('SET session_replication_role = origin'); await db.exec('ANALYZE');
  const ids = (await q(`select id from records where model_id = $1 and data ? 'full' and data->>'client_owner' = $2 order by id limit 120`, [models.clients, U.yusuf])).map((r) => r.id);
  const run = async (label, clients) => {
    let t = performance.now(); const moves = await sheet(clients, 'nora'); const read = performance.now() - t; t = performance.now(); await move(one, 'manager', moves);
    console.log(`${label}: summary ${Math.round(read)} ms (takes no lock), the whole move ${Math.round(performance.now() - t)} ms (the sales lock is held a little less)`);
  };
  console.log(`${size} clients, ${(await q('select count(*)::int n from records'))[0].n} records`);
  for (let i = 0; i < 3; i += 1) await run('one client', [ids[i]]);
  await run('ten clients', ids.slice(3, 13)); await run('a hundred clients', ids.slice(13, 113));
}
console.log(JSON.stringify(tally, null, 1));
console.log(`${passed} pairs, ${N} rounds each`);
process.exit(0);
