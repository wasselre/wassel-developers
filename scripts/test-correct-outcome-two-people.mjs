// Two people at the same moment on «تصحيح النتيجة» Correct outcome (20261216100000), and how long its two triggers and
// its preview take with many clients. It needs a throwaway Postgres on this computer, which it empties:
//   CORRECT_OUTCOME_POSTGRES=postgres://tester@127.0.0.1:55003/postgres node scripts/test-correct-outcome-two-people.mjs
// CLIENTS=12000 also measures the time, with that many clients. Synthetic data only; nothing is sent.
import assert from 'node:assert/strict';
import { allMigrationsDatabase } from './lib/all-migrations-database.mjs';
import { emptyLocalPostgres, LocalPostgres } from './lib/local-postgres.mjs';

const address = process.env.CORRECT_OUTCOME_POSTGRES;
if (!address) { console.log('Not run: set CORRECT_OUTCOME_POSTGRES to a throwaway Postgres on this computer.'); process.exit(0); }
const NAME = 'wassel_two_connections';
const url = new URL(address);
if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Only a Postgres on this computer.');
const server = new LocalPostgres(address);
await server.exec(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
for (const role of ['supabase_auth_admin', 'supabase_storage_admin', 'supabase_admin', 'authenticator', 'dashboard_user']) await server.exec(`DROP ROLE IF EXISTS ${role}`);
await server.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres SUPERUSER; END IF; END $$`);
await server.close();
const db = await allMigrationsDatabase(await emptyLocalPostgres(address));

const rows = async (c, sql, args = []) => (await c.query(sql, args)).rows;
const one = async (c, sql, args = []) => Object.values((await rows(c, sql, args))[0] ?? { v: null })[0];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), sara: uuid(3), manager2: uuid(4) };
const rpc = async (c, who, fn, ...args) => {
  await c.exec(`SELECT set_config('test.auth_uid','${U[who]}',false); SET ROLE authenticated`);
  try { return await one(c, `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args.map((a) => (a && typeof a === 'object' ? JSON.stringify(a) : a))); } finally { await c.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false)`); }
};
await db.exec('SET session_replication_role = replica');
const profile = await one(db, 'select id from profiles limit 1');
for (const [who, id] of Object.entries(U)) {
  await db.query('insert into auth.users(id,email) values($1::uuid,$2)', [id, `${who}@example.test`]);
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1::uuid,$2::text,$2::text,$3,$1::uuid,true,$4::uuid) on conflict (id) do nothing', [id, who, `${who}@example.test`, profile]);
}
await db.exec('SET session_replication_role = origin');
await db.query('insert into app_system_owners(user_id) values($1) on conflict do nothing', [U.owner]);
const SALES = await one(db, `select id from app_workspaces where kind='sales'`);
const role = (key) => one(db, 'select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
for (const [who, key] of [['manager', 'manager'], ['manager2', 'manager'], ['sara', 'agent']]) await rpc(db, 'owner', 'app_access_save', SALES, 'member_save', { user_id: U[who], role_ids: [await role(key)] });
const M = Object.fromEntries((await rows(db, `select name, id from models where name in ('clients','followups','reservations')`)).map((r) => [r.name, r.id]));

let n = 1000, ref = 0;
const id = () => uuid((n += 1));
const reference = () => `two_people_${(ref += 1)}`;
const record = async (model, data) => { const rid = id(); await db.query('insert into records(id,model_id,data,created_by_user_id) values($1,$2,$3,$4)', [rid, M[model], JSON.stringify(data), U.sara]); return rid; };
const wrong = async ({ close = true, days = 0 } = {}) => {
  const cid = await record('clients', { client_name: `Synthetic ${n}`, phone_number: `966512${String(n).padStart(6, '0')}`, client_owner: U.sara, client_stage: 'زيارة', client_status: 'مهتم', initial_action: 'none' });
  const task = (type, days2) => one(db, `select app_private.sales_task_distinct($1,$2,now()+make_interval(days=>$3::int),$4,'{}')`, [cid, type, days2, `test:${id()}`]);
  const f = await task('follow_up_call_after_visit', 0); await task('promised_answer', 2);
  if (close) await db.query(`update records set data=data||jsonb_build_object('followup_status','completed','call_result','not_interested','lost_reason','price','outcome_notes','x','actual_datetime',now(),'completed_by_user',$2::text) where id=$1`, [f, U.sara]);
  if (days) await db.query(`update app_sales_events set created_at=created_at-make_interval(days=>$2::int) where event_key=$1`, [`complete:${f}`, days]);
  return { cid, f };
};
const state = async (cid) => ({
  open: (await rows(db, `select data->'followup_type'->>0 t from records where model_id=$1 and app_private.sales_id(data->'client_id')=$2 and app_private.outcome_open(data) order by 1`, [M.followups, cid])).map((r) => r.t),
  corrections: await one(db, `select count(*) from records where model_id=$1 and app_private.sales_id(data->'client_id')=$2 and data->>'corrects_followup_id' is not null`, [M.followups, cid]),
  stage: await one(db, `select data->>'client_stage' from records where id=$1`, [cid]),
});
const a = db.another(), b = db.another(), hold = db.another();
const ROUNDS = Number(process.env.ROUNDS ?? 20);
/** Both wait on the sales lock, then go at once; who is first alternates. */
const together = async (f, g, i) => {
  await hold.exec(`BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('app-sales-transaction',0))`);
  const run = (h) => h().then((value) => ({ value }), (e) => ({ error: e.message, code: e.code }));
  const order = i % 2 ? [g, f] : [f, g], x = run(order[0]); await new Promise((r) => setTimeout(r, (i % 4) * 5)); const y = run(order[1]);
  await new Promise((r) => setTimeout(r, 30)); await hold.exec('COMMIT');
  const out = await Promise.all([x, y]); return i % 2 ? out.reverse() : out;
};
const test = async (label, body) => { const seen = {}; for (let i = 0; i < ROUNDS; i += 1) { const k = await body(i); seen[k] = (seen[k] ?? 0) + 1; } console.log(`ok ${label} (${ROUNDS} times: ${Object.entries(seen).map(([k, v]) => `${k} ${v}`).join(', ')})`); };
const correct = (c, who, f, result, key = reference()) => () => rpc(c, who, 'app_outcome_correct', f, result, {}, {}, key, null);

await test('two people correct the same outcome: one does it, the other is told', async (i) => {
  const { cid, f } = await wrong(); const [x, y] = await together(correct(a, 'sara', f, 'no_answer'), correct(b, 'manager', f, 'interested'), i);
  assert.equal([x, y].filter((r) => r.error).length, 1, JSON.stringify([x, y])); assert.match((x.error ?? y.error), /already corrected/);
  const s = await state(cid); assert.deepEqual([s.corrections, s.stage, s.open.length], [1, 'زيارة', 2]); return x.error ? 'manager first' : 'employee first';
});
await test('the same press twice at once: one correction, both hear yes', async (i) => {
  const { cid, f } = await wrong(), key = reference(); const out = await together(correct(a, 'sara', f, 'no_answer', key), correct(b, 'sara', f, 'no_answer', key), i);
  assert.deepEqual(out.map((r) => r.value?.status), ['corrected', 'corrected'], JSON.stringify(out)); assert.equal(new Set(out.map((r) => r.value.correction_id)).size, 1);
  assert.equal((await state(cid)).corrections, 1); return 'once';
});
await test('two managers decide one request at once: it is decided once', async (i) => {
  const { cid, f } = await wrong({ days: 2 }); const r = await rpc(db, 'sara', 'app_outcome_correct', f, 'no_answer', {}, {}, reference(), null); assert.equal(r.status, 'requested');
  const [x, y] = await together(() => rpc(a, 'manager', 'app_outcome_decide', r.request_id, 'approve', null, null), () => rpc(b, 'manager2', 'app_outcome_decide', r.request_id, 'reject', 'No', null), i);
  assert.equal([x, y].filter((z) => z.error).length, 1, JSON.stringify([x, y])); const s = await state(cid);
  assert.deepEqual([s.corrections, s.stage], x.error ? [0, 'خاسر'] : [1, 'زيارة']); return x.error ? 'rejected' : 'approved';
});
await test('a correction while the client\'s call-back is closed: whoever is first, the client has a next step and no task twice', async (i) => {
  const { cid, f } = await wrong(); const next = await one(db, `select app_private.sales_task_distinct($1,'missed_call_callback',now(),$2,'{}')`, [cid, `test:${id()}`]);
  const out = await together(correct(a, 'sara', f, 'no_answer'), async () => b.query(`update records set data=data||jsonb_build_object('followup_status','completed','call_result','callback_reached','actual_datetime',now(),'completed_by_user',$2::text) where id=$1`, [next, U.sara]), i);
  assert.deepEqual(out.map((r) => r.error ?? null), [null, null]);
  const s = await state(cid); assert.equal(s.corrections, 1); assert.equal(s.stage, 'زيارة'); assert.ok(s.open.length > 0 && new Set(s.open).size === s.open.length, s.open.join()); return `${s.open.length} open`;
});
await test('a preview and a correction at once: the preview changes nothing', async (i) => {
  const { cid, f } = await wrong(); const out = await together(() => rpc(a, 'manager', 'app_outcome_preview', f, 'interested', {}, {}), correct(b, 'sara', f, 'no_answer'), i);
  assert.equal(out[1].error ?? null, null); const s = await state(cid); assert.deepEqual([s.corrections, s.stage, s.open.length], [1, 'زيارة', 2]); return out[0].error ? 'preview came late' : 'preview first';
});

// ------------------------------------------------------------------------------------------------ time
const CLIENTS = Number(process.env.CLIENTS ?? 0);
if (CLIENTS) {
  console.log(`\nWith ${CLIENTS} clients, spread over 40 salespeople, each with six closed and two open follow-ups, four calls and an appointment:`);
  await db.exec('SET session_replication_role = replica');
  await db.query(`insert into records(id,model_id,data,created_by_user_id) select gen_random_uuid(),$1,jsonb_build_object('client_name','Synthetic','phone_number','9665'||lpad((20000000+i)::text,8,'0'),'client_owner','00000000-0000-4000-9000-'||lpad((i%40)::text,12,'0'),'client_stage','زيارة','client_status','مهتم'),$2::uuid from generate_series(1,$3::int) i`, [M.clients, U.sara, CLIENTS]);
  await db.query(`insert into records(id,model_id,data,created_by_user_id) select gen_random_uuid(),$1,jsonb_build_object('client_id',c.id,'sales_rep',c.data->>'client_owner','followup_type',jsonb_build_array('promised_answer'),'scheduled_datetime',now()+interval '1 day','followup_status',case when k>6 then 'open' else 'completed' end,'actual_datetime',now()-make_interval(days=>k),'call_result','answer_given'),$2::uuid from records c, generate_series(1,8) k where c.model_id=$3 and c.data->>'client_name'='Synthetic'`, [M.followups, U.sara, M.clients]);
  await db.query(`insert into records(id,model_id,data,created_by_user_id) select gen_random_uuid(),(select id from models where name='appointments'),jsonb_build_object('client_id',c.id,'appointment_date',now()+interval '3 days','appointment_status','scheduled','sales_rep',$1::text),$1::uuid from records c where c.model_id=$2 and c.data->>'client_name'='Synthetic'`, [U.manager, M.clients]);
  await db.query(`insert into records(id,model_id,data) select gen_random_uuid(),(select id from models where name='phone_calls'),jsonb_build_object('client_link',jsonb_build_array(c.id),'call_time',now()-make_interval(days=>k)) from records c, generate_series(1,4) k where c.model_id=$1 and c.data->>'client_name'='Synthetic'`, [M.clients]);
  await db.exec('SET session_replication_role = origin; ANALYZE');
  const median = (list) => [...list].sort((x, y) => x - y)[Math.floor(list.length / 2)], worst = (list) => Math.max(...list), ms = (t) => `${t.toFixed(1)} ms`;
  const timed = async (body) => { const t = performance.now(); await body(); return performance.now() - t; };
  const closeAll = async (list) => { const out = []; for (const { f } of list) out.push(await timed(() => db.query(`update records set data=data||jsonb_build_object('followup_status','completed','call_result','not_interested','lost_reason','price','outcome_notes','x','actual_datetime',now(),'completed_by_user',$2::text) where id=$1`, [f, U.sara]))); return out; };
  const batch = async () => { const out = []; for (let i = 0; i < 30; i += 1) out.push(await wrong({ close: false })); return out; };
  const switchTriggers = (how) => db.exec(['az_app_outcome_picture_insert', 'az_app_outcome_picture_update', 'zzzzz_app_outcome_picture_insert', 'zzzzz_app_outcome_picture_update'].map((t) => `ALTER TABLE records ${how} TRIGGER ${t};`).join(' '));
  const warm = await batch(); await closeAll(warm);
  const withPicture = [], without = [];
  for (let r = 0; r < 3; r += 1) { await switchTriggers('DISABLE'); without.push(...await closeAll(await batch())); await switchTriggers('ENABLE'); withPicture.push(...await closeAll(await batch())); }
  console.log(`  closing a follow-up: ${ms(median(without))} without the picture, ${ms(median(withPicture))} with it (slowest ${ms(worst(without))} and ${ms(worst(withPicture))})`);
  const list = []; for (let i = 0; i < 40; i += 1) list.push(await wrong());
  // The preview takes the sales lock at its start and gives it back when it is undone: its whole time is the longest anybody waits.
  const previews = []; for (const { f } of list) previews.push(await timed(() => rpc(a, 'sara', 'app_outcome_preview', f, 'no_answer', {}, {})));
  const real = []; for (const { f } of list) real.push(await timed(() => rpc(a, 'sara', 'app_outcome_correct', f, 'no_answer', {}, {}, reference(), null)));
  console.log(`  the preview: ${ms(median(previews))}, slowest ${ms(worst(previews))}; the correction: ${ms(median(real))}, slowest ${ms(worst(real))}`);
  console.log(`  a picture's size: ${Math.round(await one(db, 'select avg(pg_column_size(changes)) from app_sales_outcome_pictures'))} bytes`);
  assert.ok(median(previews) < 500, 'the preview holds the sales lock too long');
}
for (const c of [a, b, hold, db]) await c.close();
console.log('\nDone.');
process.exit(0);
