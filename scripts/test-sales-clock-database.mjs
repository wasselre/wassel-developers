// The minute clock (public.app_ops_tick) on every migration: it still runs each of its steps, and the expiry of
// reservation requests never makes a person wait (20261215200000). Synthetic data only.
//
//   node scripts/test-sales-clock-database.mjs
// With two connections too, on an empty throwaway Postgres of your own on this computer (docs/sales/deal-money.md):
//   SALES_CLOCK_POSTGRES=postgres://tester@127.0.0.1:<port>/postgres node scripts/test-sales-clock-database.mjs
// OLD_EXPIRY=1 puts the expiry from before that migration into the clock: the two-connection checks must then fail.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allMigrationsDatabase } from './lib/all-migrations-database.mjs';
import { emptyLocalPostgres, LocalPostgres } from './lib/local-postgres.mjs';

// Every step of the clock, by the name it has in the result. A step is taken off this list only when the owner stops it.
const STEPS = ['sales_sweep', 'responses', 'health', 'sequences', 'next_action', 'overdue', 'quality', 'digest', 'duty', 'collections', 'reservations'];
const CORE = ['health'];

const address = process.env.SALES_CLOCK_POSTGRES;
if (address) {
  const server = new LocalPostgres(address);
  await server.exec('DROP DATABASE IF EXISTS wassel_two_connections WITH (FORCE)');
  for (const role of ['supabase_auth_admin', 'supabase_storage_admin', 'supabase_admin', 'authenticator', 'dashboard_user']) await server.exec(`DROP ROLE IF EXISTS ${role}`);
  if (!(await server.query(`SELECT 1 FROM pg_roles WHERE rolname='postgres'`)).rows.length) await server.exec('CREATE ROLE postgres');
  await server.close();
}
const loaded = await allMigrationsDatabase(address ? await emptyLocalPostgres(address) : undefined);
const db = loaded.db ?? loaded;

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), yusuf: uuid(4) };
const on = (c, user) => async (sql, args = []) => {
  await c.exec(`RESET ROLE; SELECT set_config('test.auth_uid','${U[user]}',false); SET ROLE authenticated;`);
  try { return Object.values((await c.query(sql, args)).rows[0] ?? { v: null })[0]; } finally { await c.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`).catch(() => {}); }
};
const clock = async (c = db, at = null) => {
  await c.exec('SET ROLE service_role');
  try { return Object.values((await c.query('select public.app_ops_tick(coalesce($1::timestamptz, now()))', [at])).rows[0])[0]; } finally { await c.exec('RESET ROLE'); }
};
for (const [who, id] of Object.entries(U)) {
  await q('insert into auth.users(id,email) values($1,$2)', [id, `${who}@example.test`]);
  await db.exec('SET session_replication_role = replica');
  await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,(select id from profiles limit 1)) on conflict (id) do nothing', [id, who, `${who}@example.test`]);
  await db.exec('SET session_replication_role = origin');
}
await q('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
for (const [who, key] of [['manager', 'manager'], ['yusuf', 'agent']]) {
  await on(db, 'owner')('select public.app_access_save($1,$2,$3)', [SALES, 'member_save', JSON.stringify({ user_id: U[who],
    role_ids: [await scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key])] })]);
}
const models = Object.fromEntries((await q('select name, id from models')).map((m) => [m.name, m.id]));
const data = (id) => scalar('select data from records where id=$1', [id]);
const insert = async (model, d) => { const id = crypto.randomUUID(); await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, models[model], JSON.stringify(d)]); return id; };
await q('alter table records disable trigger records_sync_geo_point'); // the test databases have no map functions
const PJ = await insert('all_projects', { project_name: 'Synthetic project' });
let seq = 0;
const inv = (c, who, action, unit, tx, p = {}) => on(c, who)('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx, JSON.stringify(p)]);
const isoDay = (n) => new Date(Date.now() + n * 864e5).toISOString();
/** A request without a receipt; `due`: its date has passed. */
const request = async (due = true) => {
  const client = await insert('clients', { client_name: `Client ${++seq}`, phone_number: `05514${String(10000 + seq)}`, initial_action: 'none', client_owner: U.yusuf });
  const unit = await insert('units', { project_id: PJ, unit_number: 'K' + seq, total_price: 800000, unit_status: 'available', unit_type: 'دور' });
  const tx = (await inv(db, 'yusuf', 'draft_reservation', unit, null, { client_id: client, sales_rep: U.yusuf, agreed_price: 800000, reservation_amount: 20000, expires_at: isoDay(9) })).transaction_id;
  if (due) {
    await db.exec('SET session_replication_role = replica');
    await q(`update records set data = data || jsonb_build_object('expires_at', now() - interval '1 hour') where id=$1`, [tx]);
    await db.exec('SET session_replication_role = origin');
  }
  return { client, unit, tx };
};
const state = async (d) => [(await data(d.tx)).reservation_status, (await data(d.unit)).unit_status].join(' / ');
const alerts = () => scalar(`select count(*)::int from system_alerts where kind in ('reservation_expiry_failed','level_zero_tick_failed')`);

if (process.env.OLD_EXPIRY) {
  const sql = readFileSync('supabase/migrations/20261103300000_reservation_one_winner.sql', 'utf8').replace(/\r/g, '');
  const start = sql.indexOf('CREATE FUNCTION app_private.reservation_expiry_tick'), end = sql.indexOf('END $$;', start) + 7;
  await db.exec(sql.slice(start, end).replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION').replace(`nullif(r.data->>'payment_evidence_file_id', '') IS NULL`, 'app_private.deposit_evidence(r.data) IS NULL'));
  console.log('-- the expiry from before 20261215200000');
}

let passed = 0, failures = 0;
const test = async (label, body) => {
  try { await body(); passed += 1; console.log('ok', label); } catch (e) { failures += 1; console.error('FAIL', label); console.error(`  ${e.message.split('\n').slice(0, 12).join('\n  ')}`); }
};

await test('the clock runs every step, and none of them fails', async () => {
  const out = await clock(), ran = Object.keys(out).filter((k) => k !== 'at');
  assert.deepEqual(ran.sort(), [...STEPS].sort());
  assert.equal(await alerts(), 0);
});
await test('a request past its date expires by the clock and frees its unit; one with time left stays', async () => {
  const due = await request(), open = await request(false);
  const out = await clock();
  assert.deepEqual(out.reservations, { expired: 1, units: 1, busy: 0, failed: 0 });
  assert.equal(await state(due), 'expired / available'); assert.equal(await state(open), 'draft / requested_reservation');
  assert.equal(await scalar(`select details->>'via' from app_inventory_events where transaction_id=$1 and action='expired'`, [due.tx]), 'tick');
});
await test('reminders: one whose day is today makes one task, one whose day passed before the clock started makes none, and the next one comes on its day', async () => {
  const d = await request(false);
  await db.exec('SET session_replication_role = replica');
  await q(`update records set data = data || jsonb_build_object('reservation_status','confirmed','confirmed_at',now()) where id=$1`, [d.tx]);
  await db.exec('SET session_replication_role = origin');
  const day = (n) => scalar('select (app_private.commerce_today() + $1::int)::text', [n]), today = await day(0), week = await day(-7), missed = await day(-5), old = await day(-37), later = await scalar('select (app_private.commerce_today()+90)::text');
  await on(db, 'manager')('select public.app_collection_action($1,$2,$3)', ['schedule_save', d.tx, JSON.stringify({ source: 'manual', rows: [{ due_date: old, amount: 100000, label_en: 'Old' }, { due_date: week, amount: 100000, label_en: 'A week late' }, { due_date: missed, amount: 100000, label_en: 'Five days late' }, { due_date: today, amount: 100000, label_en: 'Due today' }, { due_date: later, amount: 380000, label_en: 'Later' }] })]);
  const made = () => scalar(`select string_agg(i.label_en, ', ' order by i.due_date) from app_instalment_reminders r join app_instalments i on i.id = r.instalment_id join app_instalment_schedules s on s.id = i.schedule_id where s.reservation_id=$1`, [d.tx]);
  // After 1, 7 and 14 days, as the company's rules say: today is the day of the week's reminder alone.
  assert.equal(await made(), null);
  const first = await clock(); assert.equal(first.collections.failed, 0);
  const now_ = (await made()).split(', '); assert.ok(now_.includes('A week late')); assert.ok(!now_.includes('Old')); assert.ok(!now_.includes('Five days late'));
  assert.equal((await clock()).collections.created, 0, 'each reminder once');
  // The page counts what waits for the clock: the old ones don't.
  assert.equal((await on(db, 'manager')('select public.app_collection_reminder_status()')).waiting, 0);
  // Two days on, the one that was five days late gets its seventh day's reminder; the old one has none left.
  const due = await q(`select i.label_en, d.line_offset from app_private.collection_reminders_due($1, now() + interval '2 days') d join app_instalments i on i.id = d.line_id join app_instalment_schedules s on s.id = i.schedule_id where s.reservation_id=$2`, [SALES, d.tx]);
  assert.deepEqual(due.filter((x) => x.label_en !== 'Due today'), [{ label_en: 'Five days late', line_offset: 7 }]);
});

// Monday 1 February 2027, 6 pm in Riyadh: Yusuf is on shift, the manager is not.
const EVENING = '2027-02-01T15:00:00Z';
await on(db, 'owner')('select public.app_coverage_save($1,$2,$3)', [SALES, 'member_schedule_save', JSON.stringify({ user_id: U.manager, mode: 'off', days: [0, 1, 2, 3, 4, 5, 6], start_time: '00:00', end_time: '24:00' })]);
/** An open first call in the manager's name, whose shift has ended. */
const call = async (more = {}) => {
  const client = await insert('clients', { client_name: `Client ${++seq}`, phone_number: `05514${10000 + seq}`, initial_action: 'none', client_owner: U.manager });
  const id = crypto.randomUUID();
  await db.exec('SET session_replication_role = replica');
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, models.followups, JSON.stringify({ client_id: client, client_name: 'Synthetic', sales_rep: U.manager, followup_status: 'open', followup_type: ['appointment_booking_call'],
    service_responsible: 'duty:new_lead_calls', service_what: 'new_lead_first_call', scheduled_datetime: '2027-02-01T14:30:00Z', service_due_at: '2027-02-01T15:40:00Z', sales_event_key: `synthetic:${id}`, ...more })]);
  await db.exec('SET session_replication_role = origin');
  return { id, client };
};
const duty = async (c = db, at = EVENING) => Object.values((await c.query('select app_private.duty_tick($1)', [at])).rows[0])[0];
await test('a first call whose person went home goes to the person on duty; a called one, and one past its time, stay', async () => {
  const open = await call(), called = await call({ call_started_at: '2027-02-01T14:50:00Z' }), late = await call({ service_due_at: '2027-02-01T14:45:00Z' });
  assert.equal((await duty()).handed_over, 1);
  assert.equal((await data(open.id)).sales_rep, U.yusuf); assert.equal((await data(open.id)).service_route_reason, 'handover');
  assert.equal((await data(called.id)).sales_rep, U.manager); assert.equal((await data(late.id)).sales_rep, U.manager);
  assert.equal((await duty()).handed_over, 0, 'once');
  // Two minutes before its time the warning is marked once.
  assert.equal((await duty(db, '2027-02-01T15:39:00Z')).warned, 1); assert.equal((await data(open.id)).service_warned_user, U.yusuf);
  assert.equal((await duty(db, '2027-02-01T15:39:30Z')).warned, 0);
  await q(`update records set data = data || '{"followup_status":"cancelled"}' where id = any($1)`, [[open.id, called.id, late.id]]);
});
await test('Sales switched off: its steps wait and say so, the rest goes on', async () => {
  await db.exec('BEGIN');
  try {
    await db.exec(`CREATE OR REPLACE FUNCTION app_private.module_on(p_module text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_module <> 'sales' $$`);
    const due = await request(), out = await clock();
    assert.deepEqual(Object.keys(out).filter((k) => k !== 'at').sort(), STEPS.map((s) => (CORE.includes(s) ? s : `${s}_skipped`)).sort());
    assert.equal(await state(due), 'draft / requested_reservation');
  } finally { await db.exec('ROLLBACK'); }
});

if (address) {
  const person = db.another(), tick = db.another(), N = Number(process.env.ROUNDS || 20), pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, m: `${e.code} ${e.message}` }));
  const pair = async () => { const a = await request(), b = await request(); return a.unit < b.unit ? [a, b] : [b, a]; };
  const asPerson = async (who, body) => { // one transaction, as the app's: the unit first, then the step itself
    await person.exec(`RESET ROLE; SELECT set_config('test.auth_uid','${U[who]}',false); BEGIN;`);
    try { const v = await body(); await person.exec('COMMIT'); return v; } catch (e) { await person.exec('ROLLBACK'); throw e; }
  };
  const clean = async () => { await q(`update system_alerts set resolved_at=now() where resolved_at is null`); await q(`delete from system_alerts where kind='reservation_expiry_failed'`); };

  await test('two due requests, and a person cancelling the later one at that moment: the person is never refused, the rest expires', async () => {
    for (let i = 0; i < Math.min(N, 5); i += 1) {
      const [first, later] = await pair(); let round;
      const mine = await settle(asPerson('manager', async () => {
        await person.query('select 1 from records where id=$1 for update', [later.unit]);
        round = settle(clock(tick)); await pause(250);
        return person.query('select public.app_inventory_action($1,$2,$3,$4)', ['cancel_reservation', later.unit, later.tx, JSON.stringify({ reason: 'Synthetic' })]);
      }));
      const out = await round;
      // Its date has passed, so the person's own step ends the request first and says so; what must never come is a lock refusal.
      assert.ok(mine.ok || /Reservation is closed/.test(mine.m), `the person: ${mine.m}`); assert.ok(out.ok, `the clock: ${out.m}`);
      assert.deepEqual(out.v.reservations, { expired: 1, units: 1, busy: 1, failed: 0 });
      assert.equal(await state(first), 'expired / available');
      assert.equal(await alerts(), 0);
      await clock(tick); assert.match(await state(later), /^(expired|cancelled) \/ available$/);
    }
  });
  await test('a receipt or a later date that comes in while the clock waits its turn wins', async () => {
    for (const change of [{ payment_evidence_file_id: crypto.randomUUID() }, { expires_at: isoDay(5) }, { reservation_status: 'confirmed', confirmed_at: new Date().toISOString() }]) {
      const [first, later] = await pair();
      await person.exec('BEGIN'); await person.exec(`SET LOCAL session_replication_role = replica`);
      await person.query('select 1 from records where id=$1 for update', [later.unit]);
      await person.query('update records set data = data || $2::jsonb where id=$1', [later.tx, JSON.stringify(change)]);
      const round = settle(clock(tick)); await pause(150); await person.exec('COMMIT');
      const out = await round; assert.ok(out.ok, out.m); await clock(tick);
      assert.equal(await state(first), 'expired / available'); assert.notEqual((await data(later.tx)).reservation_status, 'expired', JSON.stringify(change));
    }
  });
  await test('what was skipped is taken the next minute', async () => {
    const [first, later] = await pair();
    await person.exec('BEGIN'); await person.query('select 1 from records where id=$1 for update', [later.unit]);
    assert.deepEqual((await clock(tick)).reservations, { expired: 1, units: 1, busy: 1, failed: 0 });
    await person.exec('COMMIT');
    assert.equal(await state(later), 'draft / requested_reservation');
    assert.deepEqual((await clock(tick)).reservations, { expired: 1, units: 1, busy: 0, failed: 0 });
    assert.equal(await state(first), 'expired / available'); assert.equal(await state(later), 'expired / available');
  });
  await test('somebody holds the request, its client or its project: the clock goes on within seconds and raises no alert', async () => {
    for (const held of ['tx', 'client', 'project']) {
      const d = await request();
      await person.exec('BEGIN'); await person.query('select 1 from records where id=$1 for update', [held === 'project' ? PJ : d[held]]);
      const t = Date.now(), out = await settle(clock(tick)), ms = Date.now() - t;
      await person.exec('COMMIT');
      assert.ok(out.ok, out.m); assert.ok(ms < 5000, `${held}: ${ms} ms`); assert.equal(out.v.reservations.failed, 0); assert.equal(await alerts(), 0);
      await clock(tick); assert.equal(await state(d), 'expired / available', held);
    }
  });
  await test('somebody changes a first call, or makes a task for the client a reminder is for, at that moment: the clock skips it quietly and takes it the next minute', async () => {
    const t = await call(), other = await call();
    await person.exec('BEGIN'); await person.query('select 1 from records where id=$1 for update', [t.id]);
    let from = Date.now(); assert.equal((await duty(tick)).handed_over, 1); assert.ok(Date.now() - from < 3000);
    assert.equal((await data(other.id)).sales_rep, U.yusuf); assert.equal((await data(t.id)).sales_rep, U.manager);
    // The person goes on and asks for the sales lock, as every save does: the clock is gone, so nobody waits for nobody.
    await person.query(`select pg_advisory_xact_lock(hashtextextended('app-sales-transaction',0))`); await person.exec('COMMIT');
    assert.equal((await duty(tick)).handed_over, 1); assert.equal((await data(t.id)).sales_rep, U.yusuf);
    const third = await call(); await person.exec('BEGIN'); await person.query('select 1 from records where id=$1 for update', [third.id]);
    const round = settle((async () => { await tick.exec('BEGIN'); try { const a = await duty(tick); await pause(300); await tick.exec('COMMIT'); return a; } catch (e) { await tick.exec('ROLLBACK'); throw e; } })());
    await pause(100); const mine = await settle(person.query(`update records set data = data || '{"note":"x"}' where id=$1`, [third.id])); await person.exec(mine.ok ? 'COMMIT' : 'ROLLBACK');
    assert.ok(mine.ok, `the person: ${mine.m}`); assert.ok((await round).ok);
    const d = await request(false); await db.exec('SET session_replication_role = replica'); await q(`update records set data = data || jsonb_build_object('reservation_status','confirmed','confirmed_at',now()) where id=$1`, [d.tx]); await db.exec('SET session_replication_role = origin');
    const today = await scalar('select app_private.commerce_today()::text'), later = await scalar('select (app_private.commerce_today()+90)::text');
    await on(db, 'manager')('select public.app_collection_action($1,$2,$3)', ['schedule_save', d.tx, JSON.stringify({ source: 'manual', rows: [{ due_date: today, amount: 100000, label_en: 'Due today' }, { due_date: later, amount: 680000, label_en: 'Later' }] })]);
    await q(`update app_workspaces set settings = settings where id=$1`, [SALES]);
    const waits = async () => (await q('select 1 from app_private.collection_reminders_due($1, now() + interval \'1 day\') x where x.line_reservation=$2', [SALES, d.tx])).length;
    const remind = async (c) => Object.values((await c.query(`select app_private.collection_reminder_tick(now() + interval '1 day')`)).rows[0])[0];
    assert.equal(await waits(), 1);
    await person.exec('BEGIN'); await person.query('select 1 from records where id=$1 for update', [d.client]);
    from = Date.now(); const busy = await remind(tick); assert.ok(Date.now() - from < 4000); assert.equal(busy.failed, 0); await person.exec('COMMIT');
    if (await waits()) await remind(tick);
    assert.equal(await waits(), 0); assert.equal(await scalar(`select count(*)::int from system_alerts where kind='collection_reminder_failed'`), 0);
  });
  await test(`both at any moment, ${N} rounds: no person is refused because of the clock`, async () => {
    const tally = {};
    for (let i = 0; i < N; i += 1) {
      const [first, later] = await pair(), steps = [() => clock(tick), () => inv(person, 'manager', 'cancel_reservation', later.unit, later.tx, { reason: 'Synthetic' })];
      const run = steps.map((f, k) => pause(((i + k) % 5) * 9).then(() => settle(f()))), [out, mine] = await Promise.all(run);
      assert.ok(out.ok, out.m); assert.equal(out.v.reservations.failed, 0);
      // Too late: the clock was first, and the request had already expired.
      if (!mine.ok) assert.doesNotMatch(mine.m, /^(40P01|55P03)/);
      await clock(tick); assert.equal(await state(first), 'expired / available'); assert.match(await state(later), /^(expired|cancelled) \/ available$/);
      const k = `${mine.ok ? 'cancelled' : 'already expired'}, busy ${out.v.reservations.busy}`; tally[k] = (tally[k] ?? 0) + 1;
    }
    console.log('  ', JSON.stringify(tally));
  });
  await clean(); await person.close(); await tick.close();
}
console.log(`${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
