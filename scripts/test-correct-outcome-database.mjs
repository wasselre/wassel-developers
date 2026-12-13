// Local PGlite checks for 20261216100000 (Sales review point 9 B, docs/correct-outcome.md): «تصحيح النتيجة» Correct outcome.
// On every migration of the repository (lib/all-migrations-database.mjs). The broad test: every outcome of every follow-up
// type corrected to every other one must leave the client exactly as if the right outcome had been recorded at first.
// Then the rules, one by one. Synthetic data only; nothing is sent. Run with: node scripts/test-correct-outcome-database.mjs
// Two people at the same moment: scripts/test-correct-outcome-two-people.mjs, on a Postgres on this computer.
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
/** Closes a follow-up as this person, through the app's own save. */
const close = async (tid, result, fields = {}, who = 'sara') => {
  const r = (await q('select data, version from records where id=$1', [tid]))[0];
  return rpc(who, 'app_sales_record_save', M.followups, tid, { ...r.data, followup_status: 'completed', call_result: result, actual_datetime: iso(Date.now()), completed_by_user: U[who], whatsapp_state: null, ...fields }, U[who], r.version);
};
const open = async (cid) => (await q(`select id, data from records where model_id=$1 and app_private.sales_id(data->'client_id')=$2 and app_private.outcome_open(data) order by data->>'scheduled_datetime', data->'followup_type'`, [M.followups, cid]));
const types = async (cid) => (await open(cid)).map((t) => [].concat(t.data.followup_type)[0]).sort();
const LOST = { lost_reason: 'price', outcome_notes: 'Synthetic note' };
const correct = (who, f, result, fields = {}, choices = {}, more = {}) => rpc(who, 'app_outcome_correct', f, result, fields, choices, more.reference ?? reference(), more.note ?? null);
const stageOf = async (cid) => (await data(cid)).client_stage;
const noPicture = (f) => q('delete from app_sales_outcome_pictures where followup_id=$1', [f]);

/** Earlier tests fill a salesperson's day, and the routing then names a colleague. Each case starts with an empty day. */
const emptyDay = async () => { await db.exec('SET session_replication_role = replica'); await q('delete from app_sales_allocations'); await q(`update records set data=data||'{"followup_status":"skipped"}' where model_id=$1 and app_private.outcome_open(data)`, [M.followups]);
  await q(`update records set data=data||'{"appointment_status":"cancelled"}' where model_id=$1`, [M.appointments]); await db.exec('SET session_replication_role = origin'); };

let passed = 0;
const ONLY = process.env.ONLY && new RegExp(process.env.ONLY); // a part of the tests, by their names
const test = async (label, body) => { if (ONLY && !ONLY.test(label)) return; try { await emptyDay(); await body(); passed += 1; console.log('ok', label); } catch (e) { console.error('FAIL', label); console.error(e.message, e.where ?? '', e.stack?.split('\n').filter((l) => l.includes('test-correct')).slice(0, 3).join('\n')); process.exit(1); } };

// ------------------------------------------------------------------------------------------------ every outcome to every other
/** What the engine left on a client, without ids and names of the two follow-ups. Times to the minute. */
const standing = async (cid) => {
  const minute = (t) => (t ? iso(Math.round(RealDate.parse(t) / 60000) * 60000) : null);
  const c = await data(cid);
  return {
    stage: c.client_stage, status: c.client_status, lost: c.lost_reason ?? null, dormant: c.dormant_previous_status ?? null, milestones: Object.keys(c.sales_milestones ?? {}).sort(), owner: name(c.client_owner),
    tasks: (await open(cid)).map(({ data: t }) => [[].concat(t.followup_type)[0], minute(t.scheduled_datetime), name(t.sales_rep), t.followup_status, t.whatsapp_state ?? null, t.followup_number, t.sequence_step ?? null].join(' ')).sort(),
    series: (await q(`select sequence_key, step_index, (current_task_id is not null) as task from app_sales_sequence_runs where client_id=$1 and status='active'`, [cid])).map((r) => `${r.sequence_key} ${r.step_index} ${r.task}`),
    messages: (await q(`select kind, scheduled_for from app_customer_outbox where client_id=$1 and status='held_capability_off' order by 2`, [cid])).map((r) => `${r.kind} ${minute(r.scheduled_for)}`),
    appointments: (await q(`select data from records where model_id=$1 and data->>'client_id'=$2 order by data->>'appointment_date'`, [M.appointments, cid])).map(({ data: a }) => `${a.appointment_status} ${minute(a.appointment_date)} ${name(a.sales_rep)}`),
  };
};
const ABOUT_DEAL = new Set(['sale_completed', 'payment_received', 'instalment_paid_reported']);
const valuesFor = (o, ctx) => {
  const r = o.requires ?? {}, f = {};
  if (r.outcome_notes) f.outcome_notes = 'Synthetic note';
  if (r.lost_reason) f.lost_reason = ['invalid_number', 'duplicate'].includes(o.value) ? o.value : 'price';
  if (r.reschedule_contact_date) f.reschedule_contact_date = iso(ctx.now + 5 * day);
  if (r.new_appointment_datetime) f.new_appointment_datetime = iso(ctx.now + 6 * day);
  if (r.appointment_created || r.appointment_id) f.appointment_id = ctx.appointment;
  if (r.reservation_id) f.reservation_id = ctx.reservation;
  if (o.choice?.required) f[o.choice.field] = o.choice.options.find((x) => x !== 'switch_to_cash');
  return f;
};
const outcomesOf = (t) => [...t.allowed_outcomes].filter((o) => !ABOUT_DEAL.has(o.value));
const matrix = async ({ pictures, everyPair }) => {
  let pairs = 0;
  for (const t of CATALOG.followup_types) {
    if (process.env.TYPE && !process.env.TYPE.split(',').includes(t.type)) continue;
    const list = outcomesOf(t);
    for (const wrong of list) for (const right of list) {
      if (wrong.value === right.value) continue;
      if (!everyPair && !wrong.is_terminal && !wrong.appointment_status) continue;
      at('2026-12-14T10:00'); await emptyDay();
      const set = async () => {
        const cid = await client(t.type.includes('reservation') ? STAGE.requested : STAGE.interested);
        // Made the day before, so no deal "followed" the outcome.
        at('2026-12-13T10:00');
        const needsDeal = list.some((o) => o.requires?.reservation_id);
        let reservation = null;
        if (needsDeal) { await db.exec('SET session_replication_role = replica'); reservation = await make('reservations', { client_id: cid, reservation_status: 'cancelled' }); await q(`update records set created_at=now(), updated_at=now() where id=$1`, [reservation]); await db.exec('SET session_replication_role = origin'); }
        const ctx = { now: RealDate.parse(riyadh('2026-12-14T10:00')), reservation };
        ctx.appointment = await appointment(cid, ctx.now + 3 * day);
        at('2026-12-14T10:00');
        if (t.type !== 'sales_request' && t.type !== 'quality_review') await task(cid, t.type === 'promised_answer' ? 'sales_request' : 'promised_answer', ctx.now + 2 * day);
        let tid;
        if (t.type === 'whatsapp_follow_up') {
          await scalar(`select app_private.sales_sequence_start($1,'unknown_interest',now(),'test',null)`, [cid]);
          tid = (await open(cid)).find((x) => x.data.sequence_run_id).id;
        } else tid = await task(cid, t.type, ctx.now, { appointment_id: ctx.appointment, ...(reservation ? { reservation_id: reservation } : {}) });
        return { cid, tid, ctx };
      };
      const label = `${t.type}: ${wrong.value} to ${right.value}${pictures ? '' : ', without a picture'}`;
      const a = await set(), b = await set();
      await close(a.tid, wrong.value, valuesFor(wrong, a.ctx));
      if (!pictures) await noPicture(a.tid);
      at('2026-12-14T10:20');
      await close(b.tid, right.value, valuesFor(right, b.ctx));
      const fields = valuesFor(right, a.ctx);
      const preview = await rpc('sara', 'app_outcome_preview', a.tid, right.value, fields, {});
      // The second client's appointment is at the same time with the same employee, so the window asks: it goes back.
      const choices = { ...(preview.needs.includes('stage') ? { stage: preview.stage_choice.stage } : {}), appointments: Object.fromEntries(preview.appointments.map((x) => [x.id, 'back'])) };
      assert.ok(preview.needs.every((x) => x === 'appointment' || (x === 'stage' && !pictures)), `${label}: needs ${preview.needs}`);
      const said = preview.needs.length ? await rpc('sara', 'app_outcome_preview', a.tid, right.value, fields, choices) : preview;
      const done = await correct('sara', a.tid, right.value, fields, choices);
      assert.equal(done.status, 'corrected', label);
      const got = await standing(a.cid), want = await standing(b.cid);
      assert.deepEqual(got, want, label);
      assert.deepEqual([said.client.stage[1], said.open.map((x) => x.type).sort()], [got.stage, await types(a.cid)], `${label}: the preview said what happened`);
      const old = await data(a.tid);
      assert.deepEqual([old.call_result, old.result_corrected_to, old.result_corrected_by_user], [wrong.value, right.value, U.sara], `${label}: the old outcome stays`);
      pairs += 1;
    }
  }
  return pairs;
};
let pairs = 0;
await test('every outcome corrected to every other one ends as if the right one had been recorded at first', async () => { pairs = await matrix({ pictures: true, everyPair: true }); assert.ok(pairs > 300 || process.env.TYPE, `${pairs} pairs`); });
if (pairs) console.log(`   ${pairs} pairs`); pairs = 0;
await test('the same for old outcomes, which have no picture, where the outcome closed the client or touched the appointment', async () => { pairs = await matrix({ pictures: false, everyPair: false }); assert.ok(pairs > 100 || process.env.TYPE, `${pairs} pairs`); });
if (pairs) console.log(`   ${pairs} pairs`); pairs = 0;

// ------------------------------------------------------------------------------------------------ what comes back, and what never does
await test('the example of the plan: "Not interested" by mistake, then "Recontact later": the stage, the call and the reason', async () => {
  at('2026-12-15T10:00');
  const cid = await client(), f = await task(cid, 'follow_up_call_after_visit');
  await task(cid, 'promised_answer', Date.now() + day);
  await close(f, 'not_interested', LOST);
  let c = await data(cid);
  assert.deepEqual([c.client_stage, c.lost_reason, await types(cid)], [STAGE.lost, 'price', []]);
  at('2026-12-15T15:00');
  await correct('sara', f, 'recontact_later', { reschedule_contact_date: riyadh('2026-12-20T11:00') });
  c = await data(cid);
  assert.deepEqual([c.client_stage, c.client_status, c.lost_reason ?? null, c.lost_at ?? null], [STAGE.visited, 'إعادة تواصل لاحقًا', null, null]);
  assert.deepEqual(await types(cid), ['follow_up_call_after_visit', 'promised_answer']);
  const g = await data((await data(f)).result_corrected_by);
  assert.deepEqual([g.completed_by_user, g.corrected_by_user, g.sales_rep, g.corrects_followup_id], [U.sara, U.sara, U.sara, f]);
  assert.equal(new Date(g.actual_datetime).toISOString().slice(0, 16), riyadh('2026-12-15T10:00').slice(0, 16), 'the right outcome keeps the old one\'s time');
});

await test('a task whose time has passed needs a new time, before anything is saved', async () => {
  at('2026-12-15T10:00');
  const cid = await client(), f = await task(cid, 'follow_up_call_after_visit'), due = Date.now() + 3600000, soon = await task(cid, 'promised_answer', due);
  await close(f, 'not_interested', LOST);
  at('2026-12-15T13:00');
  const p = await rpc('sara', 'app_outcome_preview', f, 'no_answer', {}, {});
  assert.deepEqual(p.needs, ['time']);
  assert.deepEqual(p.open.filter((x) => x.needs_time).map((x) => x.id), [soon]);
  await refused(() => correct('sara', f, 'no_answer'), /Choose a new time/);
  await refused(() => correct('sara', f, 'no_answer', {}, { times: { [soon]: riyadh('2026-12-15T12:00') } }), /still ahead/);
  assert.equal((await data(cid)).client_stage, STAGE.lost, 'nothing changed');
  await correct('sara', f, 'no_answer', {}, { times: { [soon]: riyadh('2026-12-16T12:00') } });
  const back = await data(soon);
  assert.deepEqual([back.followup_status, iso(RealDate.parse(back.scheduled_datetime)), iso(RealDate.parse(back.original_due_at))], ['open', riyadh('2026-12-16T12:00'), iso(due)]);
  // A right outcome that closes the client too asks for no time: nothing stays open.
  const c2 = await client(), f2 = await task(c2, 'follow_up_call_after_visit'); await task(c2, 'promised_answer', Date.now() + 600000);
  await close(f2, 'not_interested', LOST); at('2026-12-15T14:00');
  await correct('sara', f2, 'invalid_number', { lost_reason: 'invalid_number' });
  assert.deepEqual([(await data(c2)).client_stage, await types(c2)], [STAGE.unqualified, []]);
});

await test('a visit recorded since stays and lifts the stage; an appointment booked since stays', async () => {
  for (const pictures of [true, false]) {
    at('2026-12-15T10:00');
    const cid = await client(STAGE.interested), f = await task(cid, 'appointment_booking_call');
    await close(f, 'not_interested', LOST); if (!pictures) await noPicture(f);
    at('2026-12-15T11:00');
    const visit = await make('visits', { client_id: cid, project_id: uuid(77), scheduled_datetime: iso(Date.now()), sales_representative: U.sara });
    assert.equal((await data(cid)).client_stage, STAGE.lost, 'a visit alone does not reopen a lost client');
    const p = await rpc('sara', 'app_outcome_preview', f, 'no_answer', {}, {});
    await correct('sara', f, 'no_answer', {}, pictures ? {} : { stage: p.stage_choice.stage });
    assert.equal((await data(cid)).client_stage, STAGE.visited);
    assert.ok(await data(visit));
    at('2026-12-15T10:00');
    const c2 = await client(STAGE.new), f2 = await task(c2, 'appointment_booking_call');
    await close(f2, 'invalid_number', { lost_reason: 'invalid_number' });
    at('2026-12-15T11:00');
    const a = await appointment(c2, Date.now() + 2 * day);
    await correct('sara', f2, 'appointment_booked', { appointment_id: a });
    assert.deepEqual([(await data(c2)).client_stage, (await data(a)).appointment_status], [STAGE.booked, 'scheduled']);
  }
});

await test('a message already sent stays sent and is never sent again; one still held is stopped', async () => {
  at('2026-12-15T10:00');
  const definition = { label_en: 'Synthetic', end_after_days: 2, end_status: null, steps: [{ day: 1, mode: 'auto', message_ar: 'نص', message_en: 'Text' }, { day: 2, mode: 'auto', message_ar: 'نص', message_en: 'Text' }] };
  const cid = await client(), f = await task(cid, 'follow_up_call_after_visit');
  const run = await scalar(`insert into app_sales_sequence_runs(client_id,sequence_key,definition,started_at,anchor_at,rule) values($1,'synthetic',$2,now(),now(),'test') returning id`, [cid, JSON.stringify(definition)]);
  await scalar('select app_private.sales_sequence_fire($1,now())', [run]);
  const held = async () => q(`select id, status, cancel_reason from app_customer_outbox where client_id=$1 order by scheduled_for`, [cid]);
  assert.deepEqual((await held()).map((m) => m.status), ['held_capability_off', 'held_capability_off']);
  const first = (await held())[0].id;
  await q(`update app_customer_outbox set status='queued' where id=$1`, [first]); // picked up for sending
  await close(f, 'not_interested', LOST);
  assert.deepEqual((await held()).map((m) => m.status), ['queued', 'cancelled']);
  at('2026-12-15T12:00');
  const p = await rpc('sara', 'app_outcome_preview', f, 'invalid_number', { lost_reason: 'invalid_number' }, {});
  assert.deepEqual(p.messages, { back: 1, left: 0, stopped: 0 });
  // "Interested" is a reached call, which ends the series as it always does. "No answer" keeps it.
  await correct('sara', f, 'no_answer');
  assert.deepEqual((await held()).map((m) => m.status), ['queued', 'held_capability_off']);
  assert.equal(await scalar('select status from app_sales_sequence_runs where id=$1', [run]), 'active');
  // One whose time has passed does not come back: it would go out late.
  const c2 = await client(), f2 = await task(c2, 'follow_up_call_after_visit');
  const r2 = await scalar(`insert into app_sales_sequence_runs(client_id,sequence_key,definition,started_at,anchor_at,rule) values($1,'synthetic',$2,now(),now() - interval '20 hours','test') returning id`, [c2, JSON.stringify(definition)]);
  await scalar('select app_private.sales_sequence_fire($1,now())', [r2]);
  const firstDue = RealDate.parse(await scalar(`select min(scheduled_for) from app_customer_outbox where client_id=$1`, [c2]));
  await close(f2, 'not_interested', LOST);
  const night = RealDate.parse(riyadh('2026-12-15T23:50'));
  if (firstDue < night) { at('2026-12-15T23:50'); const p2 = await rpc('sara', 'app_outcome_preview', f2, 'no_answer', {}, {}); assert.deepEqual([p2.messages.back, p2.messages.left], [1, 1]); }
});

await test('the engine moved an open task of the same type: it gets its old time back, it is not cancelled', async () => {
  at('2026-12-15T10:00');
  const cid = await client(STAGE.interested), f = await task(cid, 'appointment_booking_call'), was = Date.now() + 3 * day, other = await task(cid, 'promised_answer', was);
  await close(f, 'no_answer', { override_next_action: { type: 'promised_answer', due_at: iso(Date.now() + 8 * day) }, override_reason: 'customer_request' });
  assert.equal(iso(RealDate.parse((await data(other)).scheduled_datetime)), iso(Date.now() + 8 * day).replace(/\d{3}Z$/, '') && iso(RealDate.parse((await data(other)).scheduled_datetime)));
  assert.notEqual(RealDate.parse((await data(other)).scheduled_datetime), was);
  await correct('sara', f, 'interested');
  const t = await data(other);
  assert.deepEqual([t.followup_status, RealDate.parse(t.scheduled_datetime), t.override_applied_from ?? null], ['open', was, null]);
});

await test('a newer open task of the same type wins: the old one stays cancelled and the window says why', async () => {
  at('2026-12-15T10:00');
  const cid = await client(), f = await task(cid, 'follow_up_call_after_visit'), old = await task(cid, 'promised_answer', Date.now() + day);
  await close(f, 'not_interested', LOST);
  const newer = await task(cid, 'promised_answer', Date.now() + 2 * day);
  const r = await correct('sara', f, 'no_answer');
  assert.deepEqual(r.stays_cancelled.map((x) => [x.id, x.why]), [[old, 'newer_task']]);
  assert.deepEqual([(await data(old)).followup_status, (await data(newer)).followup_status], ['cancelled', 'open']);
});

// ------------------------------------------------------------------------------------------------ appointments
const APPT = async (status = 'scheduled', more = {}) => {
  at('2026-12-15T10:00'); await emptyDay();
  const cid = await client(STAGE.interested), a = await appointment(cid, Date.now() + 2 * day, more);
  if (status !== 'scheduled') await q(`update records set data=data||jsonb_build_object('appointment_status',$2::text) where id=$1`, [a, status]);
  const f = (await open(cid)).find((t) => t.data.appointment_reminder_key === 'day_before_call')?.id ?? await task(cid, 'appointment_confirmation_call', Date.now(), { appointment_id: a });
  return { cid, a, f };
};
await test('an appointment the wrong outcome cancelled or moved goes back, with its reminder, when nobody touched it since', async () => {
  for (const [wrong, fields] of [['appointment_cancelled_rebook', { outcome_notes: 'x' }], ['rescheduled', { new_appointment_datetime: riyadh('2026-12-24T16:00') }], ['attendance_confirmed', {}]]) {
    const { cid, a, f } = await APPT(); const was = (await data(a)).appointment_date;
    await close(f, wrong, { ...fields, appointment_id: a });
    const p = await rpc('sara', 'app_outcome_preview', f, 'recontact_later', { reschedule_contact_date: riyadh('2026-12-16T12:00') }, {});
    assert.deepEqual(p.appointments.map((x) => [x.id, x.back]), [[a, true]], wrong);
    await correct('sara', f, 'recontact_later', { reschedule_contact_date: riyadh('2026-12-16T12:00') });
    const d = await data(a);
    assert.deepEqual([d.appointment_status, RealDate.parse(d.appointment_date)], ['scheduled', RealDate.parse(was)], wrong);
    assert.deepEqual(await types(cid), ['appointment_confirmation_call'], wrong);
  }
});
await test('touched since, or its time has passed: the appointment stays as it is, and the window says so', async () => {
  let { a, f } = await APPT();
  await close(f, 'appointment_cancelled_rebook', { outcome_notes: 'x', appointment_id: a });
  await q(`update records set data=data||'{"appointment_status":"no_show"}' where id=$1`, [a]);
  let r = await correct('sara', f, 'recontact_later', { reschedule_contact_date: riyadh('2026-12-16T12:00') });
  assert.deepEqual([r.appointments[0].back, r.appointments[0].why, (await data(a)).appointment_status], [false, 'changed_since', 'no_show']);
  at('2026-12-15T10:00');
  const cid = await client(STAGE.interested), soon = await appointment(cid, Date.now() + 3600000), g = await task(cid, 'appointment_confirmation_call', Date.now(), { appointment_id: soon });
  await close(g, 'appointment_cancelled_rebook', { outcome_notes: 'x', appointment_id: soon });
  at('2026-12-15T12:00');
  r = await correct('sara', g, 'recontact_later', { reschedule_contact_date: riyadh('2026-12-16T12:00') });
  assert.deepEqual([r.appointments[0].why, (await data(soon)).appointment_status], ['time_passed', 'cancelled']);
});
await test('its unit has been sold, or its employee is busy then: the employee chooses, and nothing is put back silently', async () => {
  for (const issue of ['unit_sold', 'employee_busy']) for (const choice of ['back', 'leave']) {
    await db.exec('SET session_replication_role = replica'); const unit = await make('units', { unit_status: 'available' }); await db.exec('SET session_replication_role = origin');
    const { a, f } = await APPT('scheduled', { units: [unit] }); const when = RealDate.parse((await data(a)).appointment_date);
    await close(f, 'appointment_cancelled_rebook', { outcome_notes: 'x', appointment_id: a });
    if (issue === 'unit_sold') { await db.exec('SET session_replication_role = replica'); await q(`update records set data='{"unit_status":"sold"}' where id=$1`, [unit]); await db.exec('SET session_replication_role = origin'); }
    else await appointment(await client(STAGE.interested), when + 1800000);
    const fields = { reschedule_contact_date: riyadh('2026-12-16T12:00') };
    const p = await rpc('sara', 'app_outcome_preview', f, 'recontact_later', fields, {});
    assert.deepEqual([p.needs, p.appointments[0].why, p.appointments[0].issues], [['appointment'], 'choose', [issue]]);
    await refused(() => correct('sara', f, 'recontact_later', fields), /Choose what happens to the appointment/);
    assert.equal((await data(a)).appointment_status, 'cancelled', 'nothing changed');
    await correct('sara', f, 'recontact_later', fields, { appointments: { [a]: choice } });
    assert.equal((await data(a)).appointment_status, choice === 'back' ? 'scheduled' : 'cancelled', `${issue} ${choice}`);
    await q(`update records set data=data||'{"appointment_status":"cancelled"}' where model_id=$1 and data->>'appointment_status'='scheduled'`, [M.appointments]);
  }
});
await test('an appointment the wrong outcome booked stays, with its own call, and the window says so', async () => {
  at('2026-12-15T10:00');
  const cid = await client(STAGE.interested), f = await task(cid, 'appointment_booking_call'), a = await appointment(cid, Date.now() + 2 * day, { source_followup_id: f });
  assert.equal((await data(f)).call_result, 'appointment_booked', 'booked from the task');
  const before = await types(cid);
  const r = await correct('sara', f, 'no_answer');
  assert.deepEqual([(await data(a)).appointment_status, (await data(cid)).client_stage], ['scheduled', STAGE.booked]);
  assert.ok((await types(cid)).includes('appointment_confirmation_call') && before.includes('appointment_confirmation_call'));
  assert.deepEqual(r.appointments.map((x) => [x.id, x.back, x.why]), [[a, false, 'booked']]);
  const moved = await client(STAGE.booked), g = await task(moved, 'no_show_recovery_call');
  await close(g, 'rescheduled', { new_appointment_datetime: riyadh('2026-12-24T16:00') });
  const s = await correct('sara', g, 'still_interested');
  assert.deepEqual(s.appointments.map((x) => [x.back, x.why]), [[false, 'booked']]);
  assert.ok((await types(moved)).includes('appointment_confirmation_call'));
});

// ------------------------------------------------------------------------------------------------ later outcomes, old outcomes
await test('the two clients of the test company: "Not interested", later "No answer": the stage comes back, the later outcome keeps the rest', async () => {
  for (const pictures of [true, false]) {
    at('2026-12-15T10:00');
    const cid = await client(), f = await task(cid, 'follow_up_call_after_visit');
    await task(cid, 'promised_answer', Date.now() + day);
    await close(f, 'not_interested', LOST); if (!pictures) await noPicture(f);
    at('2026-12-15T11:00');
    const later = await task(cid, 'follow_up_call_after_visit'); await close(later, 'no_answer');
    assert.deepEqual([(await data(cid)).client_stage, (await data(cid)).client_status], [STAGE.lost, 'لا يوجد رد']);
    const before = await types(cid);
    const p = await rpc('sara', 'app_outcome_preview', f, 'interested', {}, {});
    assert.equal(p.later_outcome, true);
    await correct('sara', f, 'interested', {}, pictures ? {} : { stage: p.stage_choice.stage });
    const c = await data(cid);
    assert.deepEqual([c.client_stage, c.client_status, c.lost_reason ?? null, await types(cid)], [STAGE.visited, 'لا يوجد رد', null, before]);
    assert.equal(await scalar(`select app_private.outcome_later(r) from records r where id=$1`, [later]), false, 'the correction does not count as later than what it corrects');
  }
});
await test('a later outcome without a next step: with nothing open the cancelled tasks come back, with something open they do not', async () => {
  for (const pictures of [true, false]) for (const other of [false, true]) {
    at('2026-12-15T10:00');
    const cid = await client(), f = await task(cid, 'follow_up_call_after_visit'), ahead = await task(cid, 'promised_answer', Date.now() + day), soon = await task(cid, 'sales_request', Date.now() + 3600000, { due_explicit: true });
    await close(f, 'not_interested', LOST); if (!pictures) await noPicture(f);
    at('2026-12-15T10:30');
    const callback = await task(cid, 'missed_call_callback'); await close(callback, 'callback_reached');
    const open2 = other ? await task(cid, 'evening_intro_call', Date.now() + day) : null;
    at('2026-12-15T13:00');
    const p = await rpc('sara', 'app_outcome_preview', f, 'interested', {}, {}), stage = pictures ? {} : { stage: p.stage_choice.stage };
    assert.equal(p.later_outcome, true);
    if (other) {
      assert.deepEqual([p.needs.includes('time'), p.open.map((x) => [x.id, x.how])], [false, [[open2, 'kept']]]);
      await correct('sara', f, 'interested', {}, stage);
      assert.deepEqual([await stageOf(cid), await types(cid)], [STAGE.visited, ['evening_intro_call']]);
      continue;
    }
    assert.deepEqual(p.open.map((x) => [x.id, x.how, x.needs_time]).sort(), [[ahead, 'back', false], [soon, 'back', true]].sort(), 'the window shows what comes back');
    await refused(() => correct('sara', f, 'interested', {}, stage), /Choose a new time/);
    await correct('sara', f, 'interested', {}, { ...stage, times: { [soon]: riyadh('2026-12-16T12:00') } });
    assert.deepEqual([await stageOf(cid), await types(cid)], [STAGE.visited, ['promised_answer', 'sales_request']]);
  }
  // The right outcome closes the client: there is nothing to do next, so nothing comes back.
  at('2026-12-15T10:00'); const cid = await client(), f = await task(cid, 'follow_up_call_after_visit'); await task(cid, 'promised_answer', Date.now() + day); await close(f, 'not_interested', LOST);
  at('2026-12-15T10:30'); await close(await task(cid, 'missed_call_callback'), 'callback_reached');
  await correct('sara', f, 'invalid_number', { lost_reason: 'invalid_number' });
  assert.deepEqual([await stageOf(cid), await types(cid)], [STAGE.unqualified, []]);
});
await test('an old outcome: the employee confirms the stage, from the history or from what visits prove', async () => {
  at('2026-12-15T10:00');
  const cid = await client(), f = await task(cid, 'follow_up_call_after_visit');
  await close(f, 'not_interested', LOST); await noPicture(f);
  let p = await rpc('sara', 'app_outcome_open', f);
  assert.deepEqual([p.stage.stage, p.stage.source, p.stage.confirm], [STAGE.visited, 'history', true]);
  await refused(() => correct('sara', f, 'no_answer'), /Confirm the stage/);
  await refused(() => correct('sara', f, 'no_answer', {}, { stage: 'مغلق ناجح' }), /proposed stages/);
  await correct('sara', f, 'no_answer', {}, { stage: STAGE.interested });
  assert.equal((await data(cid)).client_stage, STAGE.interested);
  // Without any history.
  const c2 = await client(STAGE.interested), f2 = await task(c2, 'appointment_booking_call');
  await appointment(c2, Date.now() - 3 * day);
  await close(f2, 'not_interested', LOST); await noPicture(f2); await q('delete from app_record_history where client_id=$1', [c2]);
  p = await rpc('sara', 'app_outcome_open', f2);
  assert.deepEqual([p.stage.source, p.stage.stage, p.stage.confirm], ['none', STAGE.booked, true]);
  // Moved between Not qualified and Lost by the tool of 20261213200000: still the same wrong outcome's stage.
  const c3 = await client(), f3 = await task(c3, 'follow_up_call_after_visit');
  await close(f3, 'not_interested', LOST); await noPicture(f3); await q(`update records set data=data||jsonb_build_object('client_stage',$2::text) where id=$1`, [c3, STAGE.unqualified]);
  assert.equal((await rpc('sara', 'app_outcome_open', f3)).stage.ours, true);
});

// ------------------------------------------------------------------------------------------------ who, when, twice
const DEAL = async (cid, status = 'draft') => { await db.exec('SET session_replication_role = replica'); const r = await make('reservations', { client_id: cid, reservation_status: status, sales_rep: U.sara }); await db.exec('SET session_replication_role = origin'); return r; };
const WRONG = async (who = 'sara') => { at('2026-12-15T10:00'); const cid = await client(undefined, { client_owner: U[who] }), f = await task(cid, 'follow_up_call_after_visit', Date.now(), { sales_rep: U[who] }); await close(f, 'not_interested', LOST, who); return { cid, f }; };
await test('the same day alone, to the last minute by Riyadh time; after midnight it is a request and nothing changes until the manager approves', async () => {
  const a = await WRONG(); at('2026-12-15T23:59');
  assert.equal((await correct('sara', a.f, 'no_answer')).status, 'corrected');
  const b = await WRONG(); at('2026-12-16T00:01'); // 9:01 pm UTC on the same UTC day
  const r = await correct('sara', b.f, 'no_answer', {}, {}, { note: 'Pressed the wrong one' });
  assert.deepEqual([r.status, r.why], ['requested', ['day']]);
  assert.equal(await stageOf(b.cid), STAGE.lost);
  assert.deepEqual((await q(`select user_id from notifications where kind='outcome_correction_request' and dedupe_key like $1`, [`outcome_request:${r.request_id}:%`])).map((x) => name(x.user_id)), ['manager'], 'the manager is told');
  await refused(() => correct('sara', b.f, 'interested'), /already waiting for the manager/);
  for (const who of ['sara', 'nora']) await refused(() => rpc(who, 'app_outcome_decide', r.request_id, 'approve', null, null), /manager|not found/);
  const list = await rpc('manager', 'app_outcome_requests');
  assert.ok(list.approver && list.requests.some((x) => x.id === r.request_id && x.note === 'Pressed the wrong one'));
  assert.equal((await rpc('nora', 'app_outcome_requests')).requests.length, 0, 'nobody else sees it');
  const done = await rpc('manager', 'app_outcome_decide', r.request_id, 'approve', null, null);
  assert.deepEqual([done.status, await stageOf(b.cid)], ['approved', STAGE.visited]);
  const g = await data(done.correction_id);
  assert.deepEqual([g.completed_by_user, g.corrected_by_user, g.correction_approved_by], [U.sara, U.sara, U.manager]);
  assert.equal((await rpc('manager', 'app_outcome_decide', r.request_id, 'approve', null, null)).replayed, true, 'approved twice does it once');
  await refused(() => rpc('manager', 'app_outcome_decide', r.request_id, 'reject', 'no', null), /already decided/);
  assert.equal(await scalar(`select count(*)::int from notifications where dedupe_key=$1 and user_id=$2`, [`outcome_decided:${r.request_id}`, U.sara]), 1);
});
await test('rejected with a reason, or withdrawn by whoever asked: nothing changes, and it can be asked again', async () => {
  const a = await WRONG(); at('2026-12-16T10:00');
  const r = await correct('sara', a.f, 'no_answer');
  await refused(() => rpc('manager', 'app_outcome_decide', r.request_id, 'reject', ' ', null), /Write why/);
  await rpc('manager', 'app_outcome_decide', r.request_id, 'reject', 'The client confirmed it', null);
  assert.equal(await stageOf(a.cid), STAGE.lost);
  const again = await correct('sara', a.f, 'no_answer');
  await refused(() => rpc('manager', 'app_outcome_decide', again.request_id, 'withdraw', null, null), /Only the person who asked/);
  assert.equal((await rpc('sara', 'app_outcome_decide', again.request_id, 'withdraw', null, null)).status, 'withdrawn');
  assert.equal(await stageOf(a.cid), STAGE.lost);
});
await test('a reservation after it, also a cancelled one or a changed one: always a request, also the same day', async () => {
  for (const status of ['draft', 'confirmed', 'cancelled']) { const a = await WRONG(); at('2026-12-15T11:00'); await DEAL(a.cid, status); assert.deepEqual((await rpc('sara', 'app_outcome_open', a.f)).gate.why, ['deal_since'], status);
    const r = await correct('sara', a.f, 'no_answer'); assert.equal(r.status, 'requested', status);
    if (status === 'confirmed') { const d = await scalar(`select id from records where model_id=$1 and data->>'client_id'=$2`, [M.reservations, a.cid]), was = JSON.stringify(await data(d)); await rpc('manager', 'app_outcome_decide', r.request_id, 'approve', null, null); assert.equal(await stageOf(a.cid), 'حجز'); assert.equal(JSON.stringify(await data(d)), was, 'the reservation is untouched'); } }
  // It was there before and has not changed: the employee corrects alone. Changed since: a request.
  at('2026-12-14T10:00'); const cid = await client(STAGE.requested), d = await DEAL(cid); at('2026-12-15T10:00');
  const f = await task(cid, 'reservation_document_follow_up', Date.now(), { reservation_id: d }); await close(f, 'no_answer');
  assert.equal((await rpc('sara', 'app_outcome_open', f)).gate.mode, 'direct');
  at('2026-12-15T11:00'); await db.exec('SET session_replication_role = replica'); await q('update records set updated_at=now() where id=$1', [d]); await db.exec('SET session_replication_role = origin');
  assert.equal((await rpc('sara', 'app_outcome_open', f)).gate.mode, 'request');
  // Payments, refunds and commissions count too.
  const pay = await WRONG(); at('2026-12-15T11:00'); await db.exec('SET session_replication_role = replica');
  await q(`insert into app_instalment_schedules(workspace_id,reservation_id,client_id,source,deal_value) values($1,$2,$3,'manual',1)`, [SALES, uuid(5), pay.cid]); await db.exec('SET session_replication_role = origin');
  assert.deepEqual((await rpc('sara', 'app_outcome_open', pay.f)).gate.why, ['deal_since']);
});
await test('outcomes about a deal are left out, both ways', async () => {
  at('2026-12-15T10:00');
  const cid = await client(STAGE.requested), f = await task(cid, 'reservation_document_follow_up'); await close(f, 'payment_received');
  assert.deepEqual([(await rpc('sara', 'app_outcome_open', f)).gate.mode, (await rpc('sara', 'app_outcome_open', f)).gate.blocked], ['blocked', 'deal']);
  assert.deepEqual(Object.keys(await rpc('manager', 'app_outcome_preview', f, 'no_answer', {}, {})), ['gate']);
  await refused(() => correct('manager', f, 'no_answer'), /corrected on the deal/);
  const g = await task(await client(STAGE.requested), 'reservation_document_follow_up'); await close(g, 'no_answer');
  await refused(() => correct('sara', g, 'payment_received'), /corrected on the deal/);
  const sale = await task(await client('الإفراغ'), 'ownership_transfer_follow_up'); await close(sale, 'sale_completed', { outcome_notes: 'x' });
  await refused(() => correct('manager', sale, 'no_answer'), /corrected on the deal/);
});
await test('the same press twice corrects once; a corrected one is not corrected again, its correction is', async () => {
  const a = await WRONG(), key = reference();
  const one = await correct('sara', a.f, 'no_answer', {}, {}, { reference: key }), two = await correct('sara', a.f, 'no_answer', {}, {}, { reference: key });
  assert.deepEqual([one.replayed, two.replayed, one.correction_id === two.correction_id], [false, true, true]);
  await refused(() => correct('sara', a.f, 'interested'), /already corrected/);
  const r = await correct('sara', one.correction_id, 'interested');
  assert.equal((await data(a.cid)).client_status, 'مهتم');
  assert.equal(await scalar(`select count(*)::int from records where model_id=$1 and data->>'client_id'=$2 and app_private.outcome_open(data)`, [M.followups, a.cid]), 1);
  assert.equal((await data(one.correction_id)).result_corrected_by, r.correction_id);
  // A second correction the next day still counts from the first outcome's day.
  at('2026-12-16T10:00'); assert.equal((await rpc('sara', 'app_outcome_open', r.correction_id)).gate.mode, 'request');
});
await test('the same outcome with another loss reason: Lost becomes Not qualified', async () => {
  at('2026-12-15T10:00');
  const cid = await client(STAGE.interested), f = await task(cid, 'appointment_booking_call'); await close(f, 'not_interested', LOST);
  assert.equal(await stageOf(cid), STAGE.lost);
  await refused(() => correct('sara', f, 'not_interested', LOST), /different result/);
  await correct('sara', f, 'not_interested', { lost_reason: 'not_serious', outcome_notes: 'x' });
  assert.deepEqual([await stageOf(cid), (await data(cid)).lost_reason], [STAGE.unqualified, 'not_serious']);
});
await test('who may not: a colleague, somebody outside Sales, nobody; and no one reads the tables', async () => {
  const a = await WRONG();
  for (const call of ['app_outcome_open', 'app_outcome_preview', 'app_outcome_correct']) {
    const args = { app_outcome_open: [a.f], app_outcome_preview: [a.f, 'no_answer', {}, {}], app_outcome_correct: [a.f, 'no_answer', {}, {}, reference(), null] }[call];
    await refused(() => rpc('nora', call, ...args), /cannot see this client/, call);
    await refused(() => rpc('outsider', call, ...args), /membership required|cannot see/, call);
    await db.exec('SET ROLE anon'); await refused(() => scalar(`select public.${call}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map((x) => (x && typeof x === 'object' ? JSON.stringify(x) : x))), /permission denied/, call); await reset();
  }
  for (const r of ['anon', 'authenticated', 'service_role']) for (const t of ['app_sales_outcome_pictures', 'app_sales_outcome_requests']) for (const sql of [`select * from ${t}`, `delete from ${t}`, `update ${t} set client_id=client_id`]) {
    await db.exec(`SET ROLE ${r}`); await refused(() => q(sql), /permission denied/, `${r} ${sql}`); await reset(); }
  for (const r of ['anon', 'authenticated', 'service_role']) assert.equal(await scalar(`select count(*)::int from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='app_private' and p.proname like 'outcome\\_%' and has_function_privilege($1,p.oid,'execute')`, [r]), 0, r);
  assert.deepEqual((await q(`select r.key from app_workspace_role_permissions p join app_workspace_roles r on r.id=p.role_id where p.permission_key='outcomes.approve'`)).map((x) => x.key), ['manager']);
  assert.equal(await stageOf(a.cid), STAGE.lost);
});
await test('a picture holds no name, phone or note', async () => {
  const a = await WRONG(); const c = await data(a.cid), p = JSON.stringify(await scalar('select to_jsonb(p) from app_sales_outcome_pictures p where followup_id=$1', [a.f]));
  for (const secret of [c.client_name, c.phone_number, LOST.outcome_notes]) assert.ok(!p.includes(secret), secret);
});
await test('a retired client is not corrected: their tasks would come back', async () => {
  const a = await WRONG(); await q(`update records set data=data||'{"is_retired":true}' where id=$1`, [a.cid]);
  await refused(() => correct('sara', a.f, 'no_answer'), /retired/);
});

// ------------------------------------------------------------------------------------------------ the owner, the line
await test('the client moved to a colleague since: the tasks come back to the colleague; the recorded work stays with the employee', async () => {
  const a = await (async () => { at('2026-12-15T10:00'); const cid = await client(), f = await task(cid, 'follow_up_call_after_visit'), later = await task(cid, 'promised_answer', Date.now() + day); await close(f, 'not_interested', LOST); return { cid, f, later }; })();
  await q(`select set_config('alk.sales_line_owner','true',false)`); await q(`update records set data=data||jsonb_build_object('client_owner',$2::text) where id=$1`, [a.cid, U.nora]); await q(`select set_config('alk.sales_line_owner','',false)`);
  const r = await correct('manager', a.f, 'no_answer');
  assert.deepEqual((await open(a.cid)).map((t) => name(t.data.sales_rep)), ['nora', 'nora']);
  assert.deepEqual([name((await data(r.correction_id)).sales_rep), name((await data(r.correction_id)).completed_by_user), name((await data(r.correction_id)).corrected_by_user)], ['sara', 'sara', 'manager']);
});
await test('the owner is gone: the task goes to somebody who can work, or waits without a person, never with the one who left', async () => {
  for (const moved of [true, false]) {
    at('2026-12-15T10:00');
    const cid = await client(undefined, { client_owner: U.omar }), f = await task(cid, 'follow_up_call_after_visit', Date.now(), { sales_rep: U.omar }), later = await task(cid, 'promised_answer', Date.now() + day);
    await q(`update records set data=data where id=$1`, [f]);
    assert.equal(name((await data(later)).sales_rep), 'omar');
    await close(f, 'not_interested', LOST, 'omar');
    await q(`update app_workspace_members set status='removed' where user_id=$1`, [U.omar]);
    if (moved) { await q(`select set_config('alk.sales_line_owner','true',false)`); await q(`update records set data=data||jsonb_build_object('client_owner',$2::text) where id=$1`, [cid, U.sara]); await q(`select set_config('alk.sales_line_owner','',false)`); }
    const p = await rpc('manager', 'app_outcome_preview', f, 'no_answer', {}, {});
    const r = await correct('manager', f, 'no_answer');
    const reps = (await open(cid)).map((t) => name(t.data.sales_rep));
    assert.ok(reps.length === 2 && !reps.includes('omar'), `${moved}: ${reps}`);
    if (moved) assert.deepEqual(reps, ['sara', 'sara']);
    assert.deepEqual(p.open.map((x) => x.how).sort(), r.open.map((x) => x.how).sort());
    await q(`update app_workspace_members set status='active' where user_id=$1`, [U.omar]);
  }
});
await test('a first call from a person\'s own line comes back to whoever has the open reply, and the minute\'s check leaves both there', async () => {
  at('2026-12-15T10:00');
  await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, pairing_enabled, paired_phone, inbound_enabled, owner_user_id) values ('app_own','+966' || '500000099','sales','خط','Line',true,'+966' || '500000099',true,$1)`, [U.sara]);
  const phone = `966513${String(n).padStart(6, '0')}`, mid = `false_${phone}@c.us_M1`;
  await q(`insert into chat_messages(id,chat_wid,conversation_record_id,device_id,flow,kind,body,from_phone,date,meta) values($1,$2,$3,'app_own','in','text','Synthetic',$4,now(),'{}')`, [mid, `${phone}@c.us`, id(), `+${phone}`]);
  await db.exec('SET ROLE service_role'); try { await q('select public.app_sales_intake($1,$2,$3)', [`whatsapp:${mid}`, 'whatsapp', JSON.stringify({ phone, at: iso(Date.now()) })]); } finally { await reset(); }
  const cid = await scalar('select app_private.lz_client_by_phone($1)', [phone]), call = await scalar(`select id from records where data->>'sales_event_key'=$1`, [`initial:${cid}`]);
  assert.equal(name((await data(call)).sales_rep), 'sara');
  await q(`insert into app_response_obligations(workspace_id,channel,company_number,customer_phone,client_id,first_arrival_at,last_arrival_at,due_at,assigned_user_id) values($1,'whatsapp','waha:app_own',$2,$3,now(),now(),now()+interval '2 hours',$4)`, [SALES, phone, cid, U.sara]);
  const f = await task(cid, 'promised_answer', Date.now(), { sales_rep: U.sara });
  await close(f, 'answer_given');
  const g = await task(cid, 'evening_intro_call'); await close(g, 'not_interested', LOST);
  assert.equal((await data(call)).followup_status, 'cancelled');
  // The reply went to the stand-in while the call was closed.
  await q(`update app_response_obligations set assigned_user_id=$2 where client_id=$1`, [cid, U.nora]);
  const r = await correct('manager', g, 'recontact_later', { reschedule_contact_date: riyadh('2026-12-17T12:00') }, { times: { [call]: riyadh('2026-12-15T13:00') } });
  assert.equal((await data(call)).followup_status, 'open', JSON.stringify(r.stays_cancelled));
  const who = async () => [name((await data(call)).sales_rep), name(await scalar('select assigned_user_id from app_response_obligations where client_id=$1', [cid]))];
  assert.deepEqual(await who(), ['nora', 'nora']);
  await scalar('select app_private.response_tick(now())'); await scalar('select app_private.duty_tick(now())');
  assert.equal(new Set(await who()).size, 1, `together after the minute's check: ${await who()}`);
  // The whole minute clock, all its steps (20261215200000), now and when the call is due.
  const alerts = () => scalar('select count(*)::int from system_alerts'), before = await alerts();
  for (const moment of ['2026-12-15T10:02', '2026-12-15T13:01']) {
    at(moment); await db.exec('SET ROLE service_role'); try { await scalar('select public.app_ops_tick(now())'); } finally { await reset(); }
    assert.deepEqual([new Set(await who()).size, (await data(call)).followup_status, await alerts()], [1, 'open', before], `${moment}: ${await who()}, no alert`);
  }
});

// ------------------------------------------------------------------------------------------------ the picture fails; the preview; the tool
await test('a picture that fails: the outcome is saved, an alert is written, and it is corrected like an old one', async () => {
  for (const step of ['before', 'after']) {
    const broken = step === 'before' ? `BEFORE INSERT` : `BEFORE UPDATE`;
    await db.exec(`CREATE FUNCTION pg_temp.break_it() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$; CREATE TRIGGER break_it ${broken} ON app_sales_outcome_pictures FOR EACH ROW EXECUTE FUNCTION pg_temp.break_it();`);
    const a = await WRONG();
    await db.exec('DROP TRIGGER break_it ON app_sales_outcome_pictures; DROP FUNCTION pg_temp.break_it()');
    assert.equal(await stageOf(a.cid), STAGE.lost, 'the outcome is saved');
    assert.equal(await scalar(`select count(*)::int from system_alerts where kind='outcome_picture_failed' and detail->>'task'=$1 and detail->>'step'=$2`, [a.f, step]), 1);
    const p = await rpc('sara', 'app_outcome_open', a.f);
    assert.deepEqual([p.stage.source, p.stage.stage], ['history', STAGE.visited]);
    await correct('sara', a.f, 'no_answer', {}, { stage: p.stage.stage });
    assert.equal(await stageOf(a.cid), STAGE.visited);
  }
});
/** Every row of every table, as one value per table. */
const everything = async () => Object.fromEntries(await Promise.all((await q(`select format('%I.%I', n.nspname, c.relname) t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','app_private','net','cron','realtime','storage','auth') order by 1`)).map(async ({ t }) => [t, (await q(`select count(*)::int n, md5(coalesce(string_agg(x::text, '' order by x::text), '')) h, coalesce(max(x.xmin::text::bigint),0)::text m from ${t} x`))[0]])));
await test('the preview leaves nothing behind: no row of any table is new, changed or rewritten', async () => {
  const { cid, a, f } = await APPT(); await task(cid, 'promised_answer', Date.now() + day, {}); await close(f, 'appointment_cancelled_rebook', { outcome_notes: 'x', appointment_id: a });
  const b = await WRONG(); await task(b.cid, 'sales_request', Date.now() + day);
  const old = await WRONG(); await noPicture(old.f);
  const fp = await scalar('select app_private.wa_agent_client_fp($1)', [cid]), version = await scalar('select version from records where id=$1', [cid]);
  const was = await everything();
  for (const [x, result, fields] of [[f, 'not_interested', LOST], [f, 'rescheduled', { appointment_id: a, new_appointment_datetime: riyadh('2026-12-24T16:00') }], [b.f, 'interested', {}], [b.f, 'recontact_later', { reschedule_contact_date: riyadh('2026-12-20T11:00') }], [old.f, 'no_answer', {}]]) {
    const p = await rpc('sara', 'app_outcome_preview', x, result, fields, {}); assert.equal(p.to, result);
  }
  await refused(() => rpc('sara', 'app_outcome_preview', b.f, 'not_an_outcome', {}, {}), /not allowed/);
  assert.deepEqual(await everything(), was);
  // Named, because each of them matters: notices, push, queued and assistant messages, history, the client's version.
  for (const t of ['notifications', 'push_outbox', 'app_customer_outbox', 'app_wa_agent_outbox', 'app_wa_agent_jobs', 'app_record_history', 'app_next_action_events', 'app_sales_events', 'system_alerts', 'workflow_jobs']) assert.ok(`public.${t}` in was, t);
  assert.deepEqual([await scalar('select app_private.wa_agent_client_fp($1)', [cid]), await scalar('select version from records where id=$1', [cid])], [fp, version], 'the assistant\'s reply is not dropped');
  assert.equal(await scalar(`select count(*)::int from pg_locks where locktype='advisory'`), 0, 'no lock is kept');
  await correct('sara', b.f, 'interested'); assert.notDeepEqual(await everything(), was, 'the comparison does see a correction');
});
await test('one piece of work: after a correction nobody has one more finished task, and the on-time share stays', async () => {
  at('2026-12-15T10:00');
  const figures = async () => {
    at('2026-12-15T10:05');
    const from = riyadh('2026-12-15T00:00'), to = riyadh('2026-12-16T00:00'), card = (measure, breakdown) => rpc('owner', 'app_dashboard_card', { period: { from, to }, group: { kind: 'all' }, measure, breakdown }, null, null, null).then((c) => c.rows.filter((r) => measure !== 'events' || ['task_created', 'task_done'].includes(r.key)));
    const home = await rpc('owner', 'app_home_period', 'today'), keys = await rpc('owner', 'app_key_numbers', from, to, 0);
    const board = await rpc('manager', 'app_sales_board_performance', from, to, null), load = (await q('select agent_id, count(*)::int n from app_sales_allocations group by 1 order by 1'));
    return JSON.parse(JSON.stringify({ home, keys, people: board.people, outcomes: board.outcomes, rules: board.report.service_rules, load, tasks: await card('tasks', 'type'), done: await card('task_results', 'person'), events: await card('events', 'kind') },
      (key, value) => (['now', 'to', 'at', 'generated_at', 'examples', 'sample', 'samples'].includes(key) ? undefined : value)));
  };
  const cid = await client(STAGE.interested), f = await task(cid, 'appointment_booking_call'); await close(f, 'not_interested', LOST);
  const was = await figures();
  assert.ok(JSON.stringify(was.done).includes(U.sara), 'the first outcome is counted');
  await correct('sara', f, 'invalid_number', { lost_reason: 'invalid_number' });
  const now = await figures();
  for (const key of Object.keys(was)) assert.deepEqual(now[key], was[key], key);
  // The same two outcomes as two pieces of work would count twice: the comparison does see them.
  const second = await task(cid, 'appointment_booking_call'); await close(second, 'no_answer');
  assert.notDeepEqual((await figures()).done, was.done); assert.notDeepEqual((await figures()).home, was.home);
});
await test('nothing goes out: after a correction no new row in any queue to customers or phones; only held messages come back', async () => {
  const queues = ['app_wa_agent_outbox', 'app_wa_agent_jobs', 'push_outbox', 'app_private.maqsam_incoming_deliveries', 'notifications'], count = async () => Object.fromEntries(await Promise.all(queues.map(async (t) => [t, await scalar(`select count(*)::int from ${t}`)])));
  at('2026-12-15T10:00');
  const cid = await client(), f = await task(cid, 'follow_up_call_after_visit');
  const steps = [1, 2].map((d) => ({ day: d, mode: 'auto', message_ar: 'نص', message_en: 'Text' }));
  const run = await scalar(`insert into app_sales_sequence_runs(client_id,sequence_key,definition,started_at,anchor_at,rule) values($1,'synthetic',$2,now(),now(),'test') returning id`, [cid, JSON.stringify({ label_en: 'Synthetic', steps })]);
  await scalar('select app_private.sales_sequence_fire($1,now())', [run]); await close(f, 'not_interested', LOST);
  const was = await count(), messages = async () => q('select id, status from app_customer_outbox where client_id=$1 order by id', [cid]), before = await messages();
  await rpc('sara', 'app_outcome_preview', f, 'no_answer', {}, {}); assert.deepEqual([await count(), await messages()], [was, before], 'the preview');
  await correct('sara', f, 'no_answer');
  assert.deepEqual(await count(), was, 'the correction');
  const after = await messages(); assert.deepEqual([after.map((m) => m.id), after.map((m) => m.status)], [before.map((m) => m.id), ['held_capability_off', 'held_capability_off']], 'the same messages, held again');
  // Nothing that runs on the tables a correction touches calls the outside from inside the transaction.
  const source = new Map(); for (const r of await q(`select p.proname n, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname in ('public','app_private') and p.prokind='f'`)) source.set(r.n, (source.get(r.n) ?? '') + r.d);
  const start = (await q(`select distinct p.proname n from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid where not t.tgisinternal and t.tgenabled<>'D' and c.relname = any($1)`, [['records', 'app_sales_sequence_runs', 'app_customer_outbox', 'app_sales_allocations', 'app_sales_events', 'app_next_action_events', 'app_sales_outcome_pictures', 'app_sales_outcome_requests', 'app_record_history', 'system_alerts', 'workflow_jobs', ...queues.map((t) => t.replace('app_private.', ''))]])).map((r) => r.n);
  const seen = new Set(), walk = (fn) => { if (seen.has(fn) || !source.has(fn)) return; seen.add(fn); for (const m of source.get(fn).matchAll(/\b([a-z_][a-z0-9_]{4,})\s*\(/g)) walk(m[1]); };
  for (const fn of [...start, 'outcome_apply', 'app_outcome_correct', 'app_outcome_decide']) walk(fn);
  assert.ok(seen.size > 200, `${seen.size} functions`);
  assert.deepEqual([...seen].filter((fn) => /net\.http_|\bhttp_(get|post)\(|pg_notify|\bNOTIFY\b|dblink|realtime\.send/.test(source.get(fn))), []);
});
await test('the call-back tool: free for an unanswered client, also days later and after a reservation; other outcomes follow the rules', async () => {
  const tool = (who, f, result, fields = {}) => rpc(who, 'app_callback_correct', f, result, fields, reference());
  at('2026-12-15T10:00'); const cid = await client(STAGE.interested), f = await task(cid, 'appointment_booking_call'); await close(f, 'no_answer');
  at('2026-12-18T10:00'); await DEAL(cid);
  const r = await tool('sara', f, 'interested');
  assert.deepEqual([r.from, r.to, r.cancelled_tasks.length, r.created.tasks.length], ['no_answer', 'interested', 1, 1]);
  const g = await data(r.correction_id); assert.deepEqual([g.contact_channel, g.creation_source, iso(RealDate.parse(g.actual_datetime)).slice(0, 10)], ['outside_unified_number', 'callback_correction', '2026-12-18']);
  const a = await WRONG(); const same = await tool('sara', a.f, 'no_answer');
  assert.deepEqual([await stageOf(a.cid), same.to], [STAGE.visited, 'no_answer'], 'it now puts the stage back too');
  const b = await WRONG(); at('2026-12-16T10:00');
  await refused(() => tool('sara', b.f, 'no_answer'), /manager approves/);
  const c = await WRONG(); at('2026-12-15T11:00'); await DEAL(c.cid); await refused(() => tool('sara', c.f, 'no_answer'), /manager approves/);
  const d = await WRONG(); await task(d.cid, 'sales_request', Date.now() + day); await refused(() => tool('nora', d.f, 'no_answer'), /cannot see/);
  assert.equal(await stageOf(b.cid), STAGE.lost);
});

console.log(`\n${passed} tests passed.`);
process.exit(0);
