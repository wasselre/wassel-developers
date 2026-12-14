// Local PGlite checks for 20261216180000 (Sales review point 6, docs/client-retire.md): a reason when a client is retired, and
// the day they come back. On every migration of the repository. Synthetic data only; nothing is sent.
//   node scripts/test-client-retire-database.mjs
// A client somebody is working on while the clock runs: scripts/test-sales-clock-database.mjs, on a Postgres on this computer.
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
at('2026-12-14T09:00'); // a Monday
const { allMigrationsDatabase } = await import('./lib/all-migrations-database.mjs');
const db = await allMigrationsDatabase();

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), sara: uuid(3), nora: uuid(4), omar: uuid(5), outsider: uuid(6) };
const name = (id) => Object.entries(U).find(([, value]) => value === (Array.isArray(id) ? id[0] : id))?.[0] ?? null;
const reset = () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`);
/** Calls a public function as this person, with the rights the app has. */
const rpc = async (who, fn, ...args) => {
  await db.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await scalar(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map((a) => (a && typeof a === 'object' ? JSON.stringify(a) : a))); } finally { await reset(); }
};
const refused = async (call, pattern, label) => { let error = null; try { await call(); } catch (e) { error = e; } assert.ok(error, `${label ?? pattern}: it was allowed`); assert.match(error.message, pattern, label); return error; };
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await db.exec('SET session_replication_role = replica');
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
  await db.exec('SET session_replication_role = origin');
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
for (const [who, key] of [['manager', 'manager'], ['sara', 'agent'], ['nora', 'agent'], ['omar', 'agent']]) await rpc('owner', 'app_access_save', SALES, 'member_save', { user_id: U[who], role_ids: [await role(key)] });
const M = Object.fromEntries((await q(`select name, id from models where name in ('clients','followups','appointments','visits','reservations','units')`)).map((r) => [r.name, r.id]));
const CATALOG = await scalar('select catalog from app_sales_policy where id');
const STAGE = { new: 'جديد', interested: 'مهتم', booked: 'موعد زيارة', visited: 'زيارة', requested: 'طلب حجز', lost: 'خاسر', unqualified: 'غير مؤهل' };

let n = 1000, ref = 0;
const id = () => uuid((n += 1));
const reference = () => `test_reference_${(ref += 1)}`;
const day = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const make = async (model, data, rid = id()) => { await q('insert into records(id,model_id,data,created_by_user_id) values($1,$2,$3,$4)', [rid, M[model], JSON.stringify(data), U.sara]); return rid; };
const data = async (rid) => scalar('select data from records where id=$1', [rid]);
const client = (stage = STAGE.visited, more = {}) => make('clients', { client_name: `Synthetic ${n}`, phone_number: `966512${String(n).padStart(6, '0')}`, client_owner: U.sara, client_stage: stage, client_status: 'مهتم', initial_action: 'none', ...more });
const task = (cid, type, due = Date.now(), more = {}, key = `test:${id()}`) => scalar('select app_private.sales_task_distinct($1,$2,$3,$4,$5)', [cid, type, iso(due), key, JSON.stringify(more)]);
const appointment = (cid, when, more = {}) => make('appointments', { client_id: cid, appointment_date: iso(when), appointment_status: 'scheduled', sales_rep: U.sara, project_id: uuid(77), ...more });
const save = async (who, cid, change) => {
  const r = (await q('select data, version from records where id=$1', [cid]))[0];
  return rpc(who, 'app_sales_record_save', M.clients, cid, { ...r.data, ...change }, U[who], r.version);
};
/** As the app retires: from the client page, the full form and the delete warning alike. */
const retire = (cid, more = { retired_note: 'Buying after the school year' }, who = 'sara') => save(who, cid, { is_retired: true, retired_at: iso(Date.now()), retired_reason: 'manual', ...more });
const unretire = (cid, who = 'sara') => save(who, cid, { is_retired: false, retired_at: null, retired_reason: null });
const followups = async (cid) => (await q("select id, data from records where model_id=$1 and app_private.sales_id(data->'client_id')=$2 order by created_at, id", [M.followups, cid])).map((r) => ({ id: r.id, ...r.data }));
const open = async (cid) => (await followups(cid)).filter((t) => ['open', 'in_progress', 'scheduled'].includes(t.followup_status ?? 'open'));
/** The clock's step until nobody is left: one round stops after a third of a second, and this database is slow. */
const tick = async (when) => {
  if (when) at(when);
  const all = { returned: 0, busy: 0, failed: 0 };
  for (;;) { const out = await scalar('select app_private.client_return_tick(now())'); all.returned += out.returned; all.busy = Math.max(all.busy, out.busy); all.failed = Math.max(all.failed, out.failed); if (!out.returned) return all; }
};
const clock = async () => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.app_ops_tick(now())'); } finally { await db.exec('RESET ROLE'); } };
const retirements = (cid, who = 'sara') => rpc(who, 'app_client_retirements', cid);
const fields = async (cid) => { const d = await data(cid); return [d.is_retired ?? false, d.retired_note ?? null, d.retired_return_on ?? null, name(d.retired_by) ?? null]; };
const outside = () => scalar("select (select count(*) from app_customer_outbox)||'/'||(select count(*) from app_wa_agent_outbox)||'/'||(select count(*) from push_outbox)");
const local = (t) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'short', timeStyle: 'short' }).format(new RealDate(t));
const leaves = async (who, active) => { await db.exec('SET session_replication_role = replica'); await q('update users set is_active=$2 where id=$1', [U[who], active]); await db.exec('SET session_replication_role = origin'); };

let passed = 0;
const ONLY = process.env.ONLY && new RegExp(process.env.ONLY);
const test = async (label, body) => {
  if (ONLY && !ONLY.test(label)) return;
  at('2026-12-14T10:00');
  try { await body(); passed += 1; console.log('ok', label); } catch (e) { console.error('FAIL', label); console.error(e.message, e.where ?? '', e.stack?.split('\n').filter((l) => l.includes('retire')).slice(0, 3).join('\n')); process.exitCode = 1; await reset(); }
  // No client of one test comes back in the next.
  await reset(); await db.exec('SET session_replication_role = replica'); await q("update records set data=data-'retired_return_on' where model_id=$1", [M.clients]); await db.exec('SET session_replication_role = origin');
};

await test('the reason, the day and who did it are kept on a retired client, and nobody changes them by a later save', async () => {
  const c = await client(); await retire(c, { retired_note: '  Buying after the school year ', retired_return_on: '2027-06-01' });
  assert.deepEqual(await fields(c), [true, 'Buying after the school year', '2027-06-01', 'sara']);
  // Another edit of the client, also one from a form that knows none of the three or names somebody else.
  await save('manager', c, { client_name: 'New name', retired_note: 'Other', retired_return_on: '2027-01-01', retired_by: U.manager });
  assert.deepEqual(await fields(c), [true, 'Buying after the school year', '2027-06-01', 'sara']);
  const d = await data(c); delete d.retired_note; delete d.retired_return_on; delete d.retired_by; await q('update records set data=$2 where id=$1', [c, JSON.stringify(d)]);
  assert.deepEqual(await fields(c), [true, 'Buying after the school year', '2027-06-01', 'sara']);
});
await test('an empty reason, one over 500 letters, a day without a reason, today, a past day and no real day are refused; tomorrow is accepted', async () => {
  const c = await client();
  await refused(() => retire(c, { retired_note: '  ' }), /Say why/); await refused(() => retire(c, { retired_note: 'x'.repeat(501) }), /too long/);
  await refused(() => retire(c, { retired_return_on: '2027-06-01' }), /Say why/);
  const on = (day) => ({ retired_note: 'Synthetic', retired_return_on: day });
  for (const day of ['2026-12-14', '2026-12-01']) await refused(() => retire(c, on(day)), /after today/, day);
  for (const day of ['2027-02-30', '1 June', '20270-01-01']) await refused(() => retire(c, on(day)), /valid day|out of range/, day);
  assert.equal((await data(c)).is_retired ?? false, false);
  // 00:30 in Riyadh on the 15th is still the 14th elsewhere: the workspace's day counts.
  at('2026-12-15T00:30'); await refused(() => retire(c, on('2026-12-15')), /after today/); await retire(c, on('2026-12-16'));
  assert.deepEqual(await fields(c), [true, 'Synthetic', '2026-12-16', 'sara']);
});
await test('a browser still open on the version before, and the system, retire without a reason; neither has a return day', async () => {
  const c = await client(); await retire(c, {});
  assert.deepEqual(await fields(c), [true, null, null, 'sara']); assert.equal((await data(c)).retired_reason, 'manual');
  const s = await client(); await q("update records set data=data||jsonb_build_object('is_retired',true,'retired_at',now(),'retired_reason','caller_supplier','retired_by',$2::text) where id=$1", [s, U.nora]);
  assert.deepEqual(await fields(s), [true, null, null, 'nora']); assert.equal((await data(s)).retired_reason, 'caller_supplier');
  assert.deepEqual(await tick('2030-01-01T09:00'), { returned: 0, busy: 0, failed: 0 });
  assert.equal((await data(c)).is_retired, true); assert.equal((await data(s)).is_retired, true);
  // The old version brings a client back with its own three fields; nothing stays behind.
  const n_ = await client(); await retire(n_, { retired_note: 'Synthetic', retired_return_on: '2031-06-01' }); await unretire(n_, 'manager');
  assert.deepEqual(await fields(n_), [false, null, null, null]);
});
await test('a client retired before this is untouched by the clock and by other edits', async () => {
  const c = await client(); await db.exec('SET session_replication_role = replica');
  await q("update records set data=data||'{\"is_retired\":true,\"retired_at\":\"2026-10-01T08:00:00Z\",\"retired_reason\":\"pre_aug_2026_bulk\"}' where id=$1", [c]); await db.exec('SET session_replication_role = origin');
  const before = await data(c); await tick('2027-06-01T09:00'); assert.deepEqual(await data(c), before); assert.equal((await followups(c)).length, 0);
  await save('sara', c, { client_name: 'Edited' }); assert.deepEqual(await fields(c), [true, null, null, null]); assert.equal((await data(c)).retired_at, '2026-10-01T08:00:00Z');
});
await test('on the day: nothing the evening before, then active again with one follow-up for the owner at the start of their work, and nothing is sent to the client', async () => {
  const c = await client(); await retire(c, { retired_note: 'Buying after the school year', retired_return_on: '2027-01-06' });
  for (const early of ['2027-01-05T23:59', '2027-01-06T00:00', '2027-01-06T08:59']) assert.deepEqual(await tick(early), { returned: 0, busy: 0, failed: 0 }, early);
  assert.equal((await data(c)).is_retired, true); assert.equal((await followups(c)).length, 0);
  const sent = await outside(); assert.deepEqual(await tick('2027-01-06T09:00'), { returned: 1, busy: 0, failed: 0 }); // 9:00 in Riyadh
  const d = await data(c); assert.deepEqual(await fields(c), [false, null, null, null]); assert.equal(d.reactivation_source, 'return_date'); assert.equal(d.client_stage, STAGE.visited);
  const [t, ...more] = await open(c); assert.equal(more.length, 0);
  assert.deepEqual([t.followup_type, name(t.sales_rep), t.next_action_rule, t.client_return_note, name(t.client_return_by)], [['follow_up_call_after_visit'], 'sara', 'client_return', 'Buying after the school year', 'sara']);
  console.log('   the call is due', local(t.scheduled_datetime)); const hour = Number(local(t.scheduled_datetime).slice(-5, -3)); assert.ok(hour >= 7 && hour < 23, local(t.scheduled_datetime));
  assert.equal(await outside(), sent);
  // Again, and through the whole clock: still one.
  assert.deepEqual(await tick(), { returned: 0, busy: 0, failed: 0 }); for (let i = 0; i < 3; i += 1) { const out = await clock(); assert.equal(out.client_returns.returned, 0); at('2027-01-06T1' + (i + 2) + ':00'); }
  assert.equal((await followups(c)).length, 1); assert.equal(await outside(), sent);
});
await test('the call fits the client: after a visit also when they were lost since; before one, the call to book it; one with no work at all is no new-client alarm', async () => {
  const cases = [[STAGE.new, {}, 'appointment_booking_call'], [STAGE.interested, {}, 'appointment_booking_call'], [STAGE.booked, {}, 'appointment_booking_call'], [STAGE.visited, {}, 'follow_up_call_after_visit'],
    [STAGE.lost, { sales_milestones: { [STAGE.visited]: '2026-11-01T08:00:00Z' } }, 'follow_up_call_after_visit'], [STAGE.lost, {}, 'appointment_booking_call']];
  const made = []; for (const [stage, more] of cases) { const c = await client(stage, more); await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' }); made.push(c); }
  const sent = await outside(); assert.equal((await tick('2027-01-06T09:00')).returned, cases.length);
  for (const [i, [stage, , type]] of cases.entries()) { const list = await open(made[i]); assert.equal(list.length, 1, stage); assert.deepEqual([list[0].followup_type, name(list[0].sales_rep)], [[type], 'sara'], stage); assert.equal((await data(made[i])).client_stage, stage); }
  assert.equal(await outside(), sent);
});
await test('the owner has left: the follow-up goes to the manager, and the client keeps their owner', async () => {
  const c = await client(); await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' }); await leaves('sara', false);
  try { assert.equal((await tick('2027-01-06T10:00')).returned, 1); const list = await open(c); assert.equal(list.length, 1); assert.equal(name(list[0].sales_rep), 'manager'); assert.equal(name((await data(c)).client_owner), 'sara'); } finally { await leaves('sara', true); }
});
await test('a client without an owner: the follow-up is given out as any other new work', async () => {
  const c = await client(STAGE.visited, { client_owner: null }); await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' }, 'manager');
  assert.equal((await tick('2027-01-06T10:00')).returned, 1); const list = await open(c); assert.equal(list.length, 1); assert.ok(['sara', 'nora', 'omar'].includes(name(list[0].sales_rep)), String(name(list[0].sales_rep)));
});
await test('retired again later with another day: only the new day counts, and it makes its own follow-up', async () => {
  const c = await client(); await retire(c, { retired_note: 'First', retired_return_on: '2027-01-06' }); at('2026-12-16T10:00'); await unretire(c); at('2026-12-17T10:00'); await retire(c, { retired_note: 'Second', retired_return_on: '2027-01-20' });
  assert.equal((await tick('2027-01-06T10:00')).returned, 0); assert.equal((await followups(c)).length, 0); assert.deepEqual(await fields(c), [true, 'Second', '2027-01-20', 'sara']);
  assert.equal((await tick('2027-01-20T10:00')).returned, 1); assert.deepEqual((await open(c)).map((t) => t.client_return_note), ['Second']);
  // And once more after they returned.
  at('2027-01-21T10:00'); await retire(c, { retired_note: 'Third', retired_return_on: '2027-02-01' }); assert.equal((await tick('2027-02-01T10:00')).returned, 1); assert.deepEqual((await open(c)).map((t) => t.client_return_note), ['Third']);
  assert.equal((await followups(c)).length, 2);
});
await test('the client calls before the day: a missed call brings them back and the day is gone; a call that leaves them retired leaves the day, and there is no second follow-up', async () => {
  const c = await client(); await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' }); at('2026-12-20T12:00');
  await q("insert into records(id,model_id,data) select $1,id,$2 from models where name='phone_calls'", [id(), JSON.stringify({ direction: 'inbound', status: 'missed', customer_phone: (await data(c)).phone_number, call_time: iso(Date.now()) })]);
  assert.deepEqual(await fields(c), [false, null, null, null]); assert.equal((await open(c)).length, 1);
  assert.equal((await tick('2027-01-06T10:00')).returned, 0); assert.equal((await open(c)).length, 1);
  // As the call capture of Level Zero: the call back is made, and the client stays retired until its result says otherwise.
  at('2026-12-14T10:00'); const d = await client(); await retire(d, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' }); at('2026-12-20T12:00');
  await scalar("select app_private.sales_intake($1,'inbound_call',$2)", ['synthetic:' + d, JSON.stringify({ phone: (await data(d)).phone_number, call_id: id(), at: iso(Date.now()), status: 'no_answer' })]);
  await task(d, 'missed_call_callback'); assert.equal((await data(d)).is_retired, true);
  assert.equal((await tick('2027-01-06T10:00')).returned, 1); assert.deepEqual((await open(d)).map((t) => t.followup_type), [['missed_call_callback']]); assert.deepEqual(await fields(d), [false, null, null, null]);
});
await test('a client moved to another employee while retired: the follow-up goes to the one they have now', async () => {
  const c = await client(); await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' }); await q("update records set data=data||jsonb_build_object('client_owner',$2::text) where id=$1", [c, U.nora]).catch(() => null);
  if (name((await data(c)).client_owner) !== 'nora') await save('manager', c, { client_owner: U.nora });
  await tick('2027-01-06T10:00'); assert.deepEqual((await open(c)).map((t) => name(t.sales_rep)), ['nora']);
});
await test('a clock that stood still for days brings each client back once, with one follow-up', async () => {
  const list = []; for (const day of ['2027-01-03', '2027-01-04', '2027-01-06']) { const c = await client(); await retire(c, { retired_note: 'Synthetic', retired_return_on: day }); list.push(c); }
  // It starts again in the night: they return from 9:00 of that day.
  assert.equal((await tick('2027-01-09T03:00')).returned, 0); assert.equal((await tick('2027-01-09T08:59')).returned, 0);
  assert.deepEqual(await tick('2027-01-09T11:00'), { returned: 3, busy: 0, failed: 0 }); await tick('2027-01-09T11:01'); await tick('2027-01-10T11:01');
  for (const c of list) { const [t, ...more] = await open(c); assert.equal(more.length, 0); assert.ok(RealDate.parse(t.scheduled_datetime) >= RealDate.parse(riyadh('2027-01-09T11:00'))); }
});
await test('the client writes before the day: they come back as today, the return day is gone, and the day makes nothing', async () => {
  for (const way of ['chat', 'intake']) {
    at('2026-12-14T10:00'); const c = await client(); await retire(c, { retired_note: 'Buying after the school year', retired_return_on: '2027-01-06' }); at('2026-12-20T12:00'); const phone = (await data(c)).phone_number;
    if (way === 'intake') await scalar('select app_private.sales_intake($1,$2,$3)', ['synthetic:' + c, 'whatsapp', JSON.stringify({ phone, at: iso(Date.now()) })]);
    else { await db.exec('ALTER TABLE chat_messages DISABLE TRIGGER USER; ALTER TABLE chat_messages ENABLE TRIGGER chat_messages_auto_unretire'); const chat = id(); await db.exec('SET session_replication_role = replica'); await q("insert into records(id,model_id,data) select $1,id,'{}' from models where name='chats'", [chat]); await db.exec('SET session_replication_role = origin');
      await q("insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,date,from_phone) values($1,$2,$3,'synthetic','in','text',now(),$4)", ['synthetic:' + c, phone + '@c.us', chat, phone]); }
    assert.deepEqual(await fields(c), [false, null, null, null], way); const had = (await followups(c)).length;
    assert.equal((await tick('2027-01-06T10:00')).returned, 0); assert.equal((await followups(c)).length, had);
    const [h] = await retirements(c); assert.deepEqual([h.note, h.return_on, name(h.by), h.back_source], ['Buying after the school year', '2027-01-06', 'sara', way === 'intake' ? 'whatsapp' : null]);
  }
});
await test('the history keeps every retirement: why, who, the day, and how they came back; only for people who may see the client', async () => {
  const c = await client(); await retire(c, { retired_note: 'First', retired_return_on: '2027-01-06' }); await tick('2027-01-06T10:00');
  at('2027-01-10T09:00'); await retire(c, { retired_note: 'Second' }, 'manager'); at('2027-01-11T09:00'); await unretire(c, 'manager'); at('2027-01-12T09:00'); await retire(c, { retired_note: 'Third', retired_return_on: '2027-01-14' }); await tick('2027-01-14T10:00');
  const h = await retirements(c); assert.deepEqual(h.map((x) => [x.note, name(x.by), x.return_on, x.back_source, name(x.back_by), x.reason]), [['Third', 'sara', '2027-01-14', 'return_date', null, 'manual'], ['Second', 'manager', null, null, 'manager', 'manual'], ['First', 'sara', '2027-01-06', 'return_date', null, 'manual']]);
  assert.ok(h.every((x) => x.at && x.back_at > x.at));
  await refused(() => retirements(c, 'outsider'), /Permission required/);
});
await test('undo after bringing a client back puts the same retirement back, with its reason, day and person', async () => {
  const c = await client(); await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' }); const was = await data(c); at('2026-12-15T10:00'); await unretire(c, 'manager');
  const back = Object.fromEntries(Object.entries(was).filter(([k]) => k === 'is_retired' || k.startsWith('retired_'))); await save('manager', c, back);
  assert.deepEqual(await fields(c), [true, 'Synthetic', '2027-01-06', 'sara']); assert.equal((await data(c)).retired_at, was.retired_at);
  assert.equal((await tick('2027-01-06T10:00')).returned, 1); assert.equal((await open(c)).length, 1);
});
await test("retiring as decided before: waiting messages stop, the booked visit stays and only its reminder waits; by the date the visit's reminder is the one thing that comes back", async () => {
  const c = await client(STAGE.interested); const visit = await make('appointments', { client_id: c, appointment_date: riyadh('2027-01-20T17:00'), appointment_status: 'scheduled', sales_rep: U.sara, project_id: uuid(77) });
  await scalar("select app_private.sales_sequence_start($1,'unknown_interest',now(),'test',null)", [c]);
  const phone = (await data(c)).phone_number;
  for (const [kind, key] of [['sequence_step', 'a'], ['appointment_reminder', 'b']]) await q("insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,scheduled_for) values($1,$2,'whatsapp','synthetic',$3,'t',$4,$5,$6,now()+interval '30 days')", [SALES, kind, phone, JSON.stringify({ appointment_date: riyadh('2027-01-20T17:00') }), key + c, c]);
  await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' });
  const messages = async () => Object.fromEntries((await q("select left(dedupe_key,1) k, status, cancel_reason from app_customer_outbox where client_id=$1 and dedupe_key in ('a'||$1::text,'b'||$1::text)", [c])).map((r) => [r.k, r.status + (r.cancel_reason ? ' ' + r.cancel_reason : '')]));
  const held = { a: 'cancelled client_retired', b: 'held_capability_off' }; assert.deepEqual(await messages(), held);
  assert.equal((await open(c)).length, 0); assert.equal((await data(visit)).appointment_status, 'scheduled'); assert.equal(await scalar("select count(*)::int from app_sales_sequence_runs where client_id=$1 and status='active'", [c]), 0);
  assert.equal((await tick('2027-01-06T10:00')).returned, 1);
  assert.deepEqual(await messages(), held); assert.equal((await open(c)).length, 1); assert.equal((await data(visit)).appointment_status, 'scheduled'); assert.equal(await scalar("select count(*)::int from app_sales_sequence_runs where client_id=$1 and status='active'", [c]), 0);
});
await test("the day of return is the day of their visit: its reminder, overdue since yesterday, is not sent at night; from 9:00 it may go", async () => {
  const c = await client(STAGE.interested); await make('appointments', { client_id: c, appointment_date: riyadh('2027-01-06T17:00'), appointment_status: 'scheduled', sales_rep: U.sara, project_id: uuid(77) });
  await q("insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,payload,dedupe_key,client_id,scheduled_for) values($1,'appointment_reminder','whatsapp','synthetic',$2,'t',$3,$4,$5,$6)", [SALES, (await data(c)).phone_number, JSON.stringify({ appointment_date: riyadh('2027-01-06T17:00') }), 'visit' + c, c, riyadh('2027-01-05T17:00')]);
  await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' });
  // What the assistant's round would take now: its own rule, a retired client's reminder for a visit still ahead stays (20261213120000).
  const due = () => scalar("select count(*)::int from app_customer_outbox o where o.client_id=$1 and o.dedupe_key=$2 and o.status='held_capability_off' and o.scheduled_for<=now() and not (o.kind='appointment_reminder' and app_private.client_is_retired(o.client_id) and (o.payload->>'appointment_date')::timestamptz>now())", [c, 'visit' + c]);
  const sent = () => scalar('select count(*)::int from app_wa_agent_outbox where client_id=$1', [c]);
  for (const night of ['2027-01-06T00:00', '2027-01-06T00:01', '2027-01-06T03:30', '2027-01-06T08:59']) { at(night); const out = await clock(); assert.equal(out.client_returns.returned, 0, night); assert.equal(await due(), 0, night); await scalar('select app_private.wa_agent_followup_tick(50)'); assert.equal(await sent(), 0, night); assert.equal((await data(c)).is_retired, true, night); }
  at('2027-01-06T09:00'); assert.equal((await clock()).client_returns.returned, 1); assert.equal(await due(), 1); assert.equal((await followups(c)).filter((t) => t.next_action_rule === 'client_return').length, 1);
});
await test('one client that fails is told once and stops nobody else', async () => {
  const bad = await client(), good = await client(); for (const c of [bad, good]) await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' });
  await db.exec("CREATE FUNCTION public.synthetic_stop() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.id = '" + bad + "' THEN RAISE EXCEPTION 'synthetic'; END IF; RETURN NEW; END $f$; CREATE TRIGGER aaa_synthetic BEFORE UPDATE ON records FOR EACH ROW EXECUTE FUNCTION public.synthetic_stop()");
  try { assert.deepEqual(await tick('2027-01-06T10:00'), { returned: 1, busy: 0, failed: 1 }); assert.deepEqual(await tick(), { returned: 0, busy: 0, failed: 1 }); } finally { await db.exec('DROP TRIGGER aaa_synthetic ON records; DROP FUNCTION public.synthetic_stop()'); }
  assert.equal(await scalar("select count(*)::int from system_alerts where kind='client_return_failed' and detail->>'client_id'=$1", [bad]), 1);
  assert.equal((await data(bad)).is_retired, true); assert.equal((await followups(bad)).length, 0); assert.equal((await open(good)).length, 1);
  assert.equal((await tick('2027-01-06T10:05')).returned, 1); assert.equal((await open(bad)).length, 1);
});
await test('enough failing clients in front to fill the time of a round: they are tried last from then on, and the one behind them returns', async () => {
  const bad = []; for (let i = 0; i < 12; i += 1) { const c = await client(STAGE.visited, { client_code: 'synthetic-stop' }); await retire(c, { retired_note: 'Synthetic', retired_return_on: '2027-01-04' }); bad.push(c); }
  const good = await client(); await retire(good, { retired_note: 'Synthetic', retired_return_on: '2027-01-06' });
  await db.exec("CREATE FUNCTION public.synthetic_slow() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.data->>'client_code' = 'synthetic-stop' THEN PERFORM pg_sleep(0.06); RAISE EXCEPTION 'synthetic'; END IF; RETURN NEW; END $f$; CREATE TRIGGER aaa_synthetic BEFORE UPDATE ON records FOR EACH ROW EXECUTE FUNCTION public.synthetic_slow()");
  try {
    at('2027-01-06T10:00'); const once = () => scalar('select app_private.client_return_tick(now())'), first = await once(); assert.equal(first.returned, 0); assert.ok(first.failed > 1 && first.failed < 12, JSON.stringify(first));
    let rounds = 1, out = first; while (!out.returned && rounds < 12) { out = await once(); rounds += 1; } assert.equal(out.returned, 1, 'the good one waits for ever'); assert.equal((await open(good)).length, 1); console.log('   returned in round', rounds);
    // Still tried again, and told once.
    assert.ok((await once()).failed > 0); assert.equal(await scalar("select count(*)::int = count(distinct detail->>'client_id')::int from system_alerts where kind='client_return_failed' and detail->>'client_id' = any($1)", [bad]), true);
  } finally { await db.exec('DROP TRIGGER aaa_synthetic ON records; DROP FUNCTION public.synthetic_slow()'); }
});
await test('nobody signed in may run the return, and the clock names the step', async () => {
  for (const sql of ['select app_private.client_return_tick(now())', "select app_private.client_return('" + uuid(1) + "',now())"]) { await db.exec("SELECT set_config('test.auth_uid','" + U.manager + "',false); SET ROLE authenticated"); let e = null; try { await q(sql); } catch (x) { e = x; } await reset(); assert.match(e?.message ?? '', /permission denied/); }
  const out = await clock(); assert.deepEqual(out.client_returns, { returned: 0, busy: 0, failed: 0 });
});
console.log('\n' + passed + ' tests passed.');
process.exit(process.exitCode ?? 0);
