// Local PGlite checks for the change history (20261016090000), the client
// timeline (20261016100000) and dashboards (20261016110000, cards on large groups
// 20261016120000, client lists in pages 20261016130000, the report 20261016140000,
// groups that follow the period 20261018090000, everyone sees all 20261018100000,
// imported records dated by their real dates 20261018150000,
// cheaper events for large groups 20261018180000, checked against the previous events function),
// the home page's functions (20261018233000), «تجاهل» left out (20261020150000, 20261025100000, as a set
// 20261025110000) and test numbers left out the same way (20261025120000).
// Synthetic data only.
// Run: node scripts/dashboards/database-checks.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA alkhoyool_private;
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text DEFAULT '', name_en text DEFAULT '', email text, is_active boolean DEFAULT true);
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid REFERENCES models, data jsonb NOT NULL,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), created_by_user_id uuid, version int DEFAULT 1);
CREATE TABLE public.alkhoyool_manychat_client_links(account_id text, contact_id text, client_id uuid, matched_phone text, linked_at timestamptz DEFAULT now(), PRIMARY KEY(account_id, contact_id));
CREATE TABLE public.alkhoyool_manychat_items(account_id text, contact_id text, channel text DEFAULT 'whatsapp', source_key text, item_kind text, direction text,
  sort_id bigint DEFAULT 0, occurred_at timestamptz, text_content text, payload jsonb, PRIMARY KEY(account_id, contact_id, channel, source_key));
CREATE TABLE public.alk_manychat_signal_events(source_key text PRIMARY KEY, account_id text, contact_id text, client_id uuid, meaning text, project_id uuid,
  campaign text, label text, at timestamptz);
CREATE TABLE public.alk_broadcasts(id uuid PRIMARY KEY, label text, tag_name text, created_by uuid, status text DEFAULT 'tagged', created_at timestamptz DEFAULT now(), tagged_at timestamptz DEFAULT now());
CREATE TABLE public.alk_broadcast_recipients(broadcast_id uuid, contact_id text, client_id uuid, status text, tagged_at timestamptz);
CREATE TABLE public.alk_sales_allocations(task_id uuid, agent_id uuid, working_day date, reason text, project_id uuid, allocated_at timestamptz);
CREATE TABLE public.alk_manychat_ignored(contact_id text PRIMARY KEY, tag_id text, tagged_at timestamptz DEFAULT now(), removed_at timestamptz, updated_at timestamptz DEFAULT now());
CREATE TABLE public.alk_contacts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_phone text, arrived_at timestamptz, client_id uuid, outcome text, task_id uuid);
CREATE TABLE public.call_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), direction text, status text, agent_user_id uuid, contact_phone text, creation_time timestamptz, created_at timestamptz DEFAULT now());
CREATE TABLE public.alkhoyool_manychat_contacts(account_id text, contact_id text, display_name text, phone text, whatsapp_id text, PRIMARY KEY(account_id, contact_id));
CREATE TABLE public.alk_task_exclusions(phone text PRIMARY KEY, label text, created_by uuid, created_at timestamptz DEFAULT now());
CREATE FUNCTION public.ksa_phone_canon(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN d = '' THEN NULL WHEN d ~ '^966' THEN d WHEN d ~ '^0' THEN '966' || substring(d from 2) WHEN length(d) = 9 THEN '966' || d ELSE d END
    FROM (SELECT CASE WHEN d0 ~ '^00' THEN substring(d0 from 3) ELSE d0 END AS d FROM (SELECT regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') AS d0) z) y $$;
CREATE FUNCTION public._link_client_id_of(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(d->'client_link') = 'array' THEN nullif(d->'client_link'->>0, '') ELSE nullif(d->>'client_link', '') END $$;
CREATE FUNCTION alkhoyool_private.sales_id(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE jsonb_typeof(p) WHEN 'array' THEN p->>0 WHEN 'object' THEN coalesce(p->>'user_id',p->>'id') ELSE p#>>'{}' END $$;
CREATE FUNCTION alkhoyool_private.app_user_id() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user', true), '')::uuid $$;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.admin', true), '') = 'yes' $$;
CREATE FUNCTION alkhoyool_private.sales_member() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.role', true), '') IN ('manager', 'rep') $$;
CREATE FUNCTION alkhoyool_private.sales_reads_all() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.role', true), '') = 'manager' $$;
CREATE FUNCTION alkhoyool_private.sales_record_access(p_model uuid, p_id uuid, p_data jsonb) RETURNS boolean LANGUAGE sql AS $$
  SELECT p_data->>'client_owner' = current_setting('test.user', true) $$;
`);
for (const m of ['20261016090000_alkhoyool_record_history', '20261016100000_alkhoyool_client_timeline', '20261016110000_alkhoyool_dashboards', '20261016120000_alkhoyool_dashboard_card_speed', '20261016130000_alkhoyool_dashboard_drill_pages', '20261016140000_alkhoyool_dashboard_report', '20261018090000_alkhoyool_standard_dashboards', '20261018100000_alkhoyool_dashboards_show_all', '20261018150000_alkhoyool_timeline_import_dates']) {
  await db.exec(readFileSync(`supabase/migrations/${m}.sql`, 'utf8'));
}
// The switch as the migration ships it returns true; here a setting turns it off to check the
// "own clients only" rule that comes back when the switch is turned off.
await db.exec(`CREATE OR REPLACE FUNCTION alkhoyool_private.dashboards_show_all() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT coalesce(current_setting('test.show_all', true), 'on') <> 'off' $$`);
const showAll = (on) => db.query(`select set_config('test.show_all', $1, false)`, [on ? 'on' : 'off']);
// the events function as it was before 20261018180000, to compare with
{
  const src = readFileSync('supabase/migrations/20261018150000_alkhoyool_timeline_import_dates.sql', 'utf8');
  const start = src.indexOf('CREATE OR REPLACE FUNCTION alkhoyool_private.timeline_events(');
  await db.exec(src.slice(start, src.indexOf('$$;', start) + 3).replace('alkhoyool_private.timeline_events(', 'alkhoyool_private.timeline_events_before('));
}
await db.exec(readFileSync('supabase/migrations/20261018180000_alkhoyool_dashboard_events_speed.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261018233000_alkhoyool_home.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/20261019090000_alkhoyool_dashboard_pins.sql', 'utf8'));
// The key numbers migration: only its «تجاهل» part runs here (the rest needs Meta and working-hours tables).
{
  const src = readFileSync('supabase/migrations/20261020150000_alkhoyool_key_numbers.sql', 'utf8');
  await db.exec(src.slice(src.indexOf('CREATE FUNCTION alkhoyool_private.dashboard_ignored('), src.indexOf('-- paid ads leave them out too')));
}
// The home page's «تجاهل» test (20261025100000); the WhatsApp report's part needs its tables.
{
  const src = readFileSync('supabase/migrations/20261025100000_alkhoyool_ignored_dashboards.sql', 'utf8');
  await db.exec(src.slice(src.indexOf('BEGIN;') + 6, src.indexOf('-- the WhatsApp report')));
}
// The test as a set (20261025110000): here only the cards' client group exists of the functions it rewrites.
{
  const src = readFileSync('supabase/migrations/20261025110000_alkhoyool_ignored_set.sql', 'utf8');
  await db.exec(src.slice(src.indexOf('BEGIN;') + 6, src.indexOf('SELECT pg_temp.ignored_as_set(')));
  await db.exec(`SELECT pg_temp.ignored_as_set('alkhoyool_private.dashboard_group(jsonb,timestamptz,timestamptz)')`);
}
// Test numbers (20261025120000): the tests themselves; the «الأهم» patches need its tables.
{
  const src = readFileSync('supabase/migrations/20261025120000_alkhoyool_test_numbers_dashboards.sql', 'utf8');
  await db.exec(src.slice(src.indexOf('BEGIN;') + 6, src.indexOf('-- «الأهم»: a call or a conversation is also tested by its own phone')));
}

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANAGER = uuid(1), REP = uuid(2), OTHER_REP = uuid(3);
await db.query(`insert into users(id, name_ar) values ($1, 'مدير'), ($2, 'أحمد'), ($3, 'نورة')`, [MANAGER, REP, OTHER_REP]);
const M = {};
for (const name of ['clients', 'followups', 'phone_calls', 'appointments', 'visits', 'reservations', 'units', 'all_projects']) {
  M[name] = (await db.query('insert into models(name) values ($1) returning id', [name])).rows[0].id;
}
const as = async (user, role) => db.query(`select set_config('test.user', $1, false), set_config('test.role', $2, false)`, [user ?? '', role ?? '']);
const rpc = async (sql, params) => (await db.query(sql, params)).rows[0];
const history = async (id) => (await db.query(`select op, changed, before, after, actor_user_id, client_id, model_name from alk_record_history where record_id = $1 order by id`, [id])).rows;
const results = [];
const check = async (name, fn) => { await fn(); results.push(name); console.log('ok -', name); };

let CLIENT, TASK;
await check('every create, change and delete of a sales record is kept, with who and what changed', async () => {
  await as(REP, 'rep');
  CLIENT = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.clients, { client_name: 'عميل', client_stage: 'جديد', client_owner: REP }])).id;
  await db.query(`update records set data = data || '{"client_stage":"مهتم"}', version = version + 1 where id = $1`, [CLIENT]);
  await db.query(`update records set data = data || '{"last_activity_at":"2026-10-15T10:00:00Z"}' where id = $1`, [CLIENT]); // recomputed field: not kept
  await as(null, null); // a system write (no user)
  await db.query(`update records set data = data || '{"client_status":"مهتم جدًا"}' where id = $1`, [CLIENT]);
  const h = await history(CLIENT);
  assert.deepEqual(h.map((x) => x.op), ['create', 'update', 'update']);
  assert.deepEqual(h[1].changed, ['client_stage']); assert.deepEqual([h[1].before.client_stage, h[1].after.client_stage], ['جديد', 'مهتم']);
  assert.equal(h[1].actor_user_id, REP); assert.equal(h[2].actor_user_id, null); // the system
  assert.equal(h[0].client_id, CLIENT);
  await as(REP, 'rep');
  TASK = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.followups,
    { client_id: CLIENT, followup_type: 'appointment_booking_call', followup_status: 'open', sales_rep: REP, scheduled_datetime: '2026-10-16T09:00:00Z' }])).id;
  await db.query(`update records set data = data || '{"scheduled_datetime":"2026-10-17T09:00:00Z"}' where id = $1`, [TASK]);
  const t = await history(TASK);
  assert.equal(t[1].client_id, CLIENT); assert.deepEqual(t[1].changed, ['scheduled_datetime']);
  const unit = (await rpc(`insert into records(model_id, data) values ($1, '{}') returning id`, [M.units])).id;
  assert.equal((await history(unit)).length, 0); // not a tracked record type
  const gone = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.appointments, { client_id: CLIENT, appointment_status: 'scheduled' }])).id;
  await db.query(`delete from records where id = $1`, [gone]);
  assert.deepEqual((await history(gone)).map((x) => x.op), ['create', 'delete']);
});

await check('history never blocks a save', async () => {
  await db.exec(`alter table alk_record_history add constraint broken check (false) not valid`);
  await db.query(`update records set data = data || '{"notes":"still saved"}' where id = $1`, [CLIENT]);
  assert.equal((await rpc(`select data->>'notes' n from records where id = $1`, [CLIENT])).n, 'still saved');
  await db.exec(`alter table alk_record_history drop constraint broken`);
});

await check('history and the timeline follow the client’s access (switch off)', async () => {
  await showAll(false);
  await as(OTHER_REP, 'rep');
  await assert.rejects(db.query(`select public.alk_record_history_for($1)`, [CLIENT]), /Permission required/);
  await assert.rejects(db.query(`select public.alk_client_timeline($1)`, [CLIENT]), /Permission required/);
  await as(REP, 'rep'); // the owner
  assert.ok((await rpc(`select public.alk_record_history_for($1) h`, [CLIENT])).h.length >= 3);
  await as(MANAGER, 'manager'); // reads all
  const h = (await rpc(`select public.alk_record_history_for($1) h`, [TASK])).h;
  assert.equal(h[0].changed[0], 'scheduled_datetime'); assert.equal(h[1].by, 'أحمد');
});

await check('the timeline joins every source for a client, newest first', async () => {
  const at = (min) => new Date(Date.now() - 600 * 60000 + min * 60000).toISOString();
  await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', 'c1', $1)`, [CLIENT]);
  await db.query(`insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, occurred_at, text_content, payload) values
    ('1569714','c1','m1','message','out',$1,'قالب','{"sourceEventType":"msgout_whatsapp","model":{"type":"template","content":{"name":"samma_general_2"}}}'),
    ('1569714','c1','m2','message','in',$2,'بيانات المشروع','{"model":{"type":"text","reply":{"_mid":"x"}}}'),
    ('1569714','c1','m3','message','out',$3,'أهلاً','{"sourceEventType":"msgout_lc_whatsapp","authorLabel":"أحمد","model":{"type":"text"}}')`, [at(0), at(2), at(5)]);
  await db.query(`insert into alk_manychat_signal_events values ('s1','1569714','c1',null,'register_interest',null,'Samma-General.2','سجل اهتمام',$1)`, [at(3)]);
  const B = uuid(90);
  await db.query(`insert into alk_broadcasts values ($1, 'سما', 'BC-x', $2)`, [B, MANAGER]);
  await db.query(`insert into alk_broadcast_recipients values ($1, 'c1', $2, 'tagged', $3)`, [B, CLIENT, at(-10)]);
  await db.query(`insert into records(model_id, data) values ($1, $2)`, [M.phone_calls, { client_link: [CLIENT], direction: 'outbound', status: 'completed', call_time: at(20), duration_seconds: 75, agent_name: 'أحمد' }]);
  await db.query(`insert into alk_sales_allocations values ($1, $2, current_date, 'owner', null, $3)`, [TASK, REP, at(1)]);
  await db.query(`update records set data = data || $2 where id = $1`, [TASK, { followup_status: 'completed', call_result: 'appointment_booked', actual_datetime: at(21), completed_by_user: REP }]);
  await db.query(`insert into records(model_id, data) values ($1, $2)`, [M.appointments, { client_id: CLIENT, appointment_status: 'scheduled', appointment_date: at(2000), source_followup_id: TASK }]);
  await as(MANAGER, 'manager');
  const tl = (await rpc(`select public.alk_client_timeline($1) t`, [CLIENT])).t;
  const kinds = tl.map((e) => e.kind);
  for (const k of ['client_created', 'broadcast', 'whatsapp_out', 'whatsapp_in', 'whatsapp_staff', 'bot_signal', 'call_out', 'task_created', 'task_assigned', 'task_done', 'appointment', 'change']) {
    assert.ok(kinds.includes(k), `missing ${k}`);
  }
  for (let i = 1; i < tl.length; i++) assert.ok(Date.parse(tl[i - 1].at) >= Date.parse(tl[i].at)); // newest first
  const call = tl.find((e) => e.kind === 'call_out');
  assert.deepEqual([call.detail.connected, call.by], [true, 'أحمد']);
  const done = tl.find((e) => e.kind === 'task_done');
  assert.deepEqual([done.detail.result, done.by], ['appointment_booked', 'أحمد']);
  const stage = tl.find((e) => e.kind === 'change' && e.detail.field === 'client_stage');
  assert.deepEqual([stage.detail.before, stage.detail.after, stage.by], ['جديد', 'مهتم', 'أحمد']);
  assert.ok(tl.find((e) => e.kind === 'change' && e.detail.field === 'scheduled_datetime')); // a reschedule
  assert.ok(!tl.find((e) => e.kind === 'change' && e.detail.field === 'notes')); // kept in the record's history only
  assert.equal(tl.find((e) => e.kind === 'whatsapp_staff').by, 'أحمد');
});

await check('a large group reads WhatsApp by time and gives the same events', async () => {
  const many = [CLIENT, ...Array.from({ length: 600 }, (_, i) => uuid(1000 + i))];
  const big = (await db.query(`select count(*)::int n from alkhoyool_private.timeline_events($1, '-infinity', 'infinity') where kind like 'whatsapp%'`, [many])).rows[0].n;
  const one = (await db.query(`select count(*)::int n from alkhoyool_private.timeline_events($1, '-infinity', 'infinity') where kind like 'whatsapp%'`, [[CLIENT]])).rows[0].n;
  assert.equal(big, one); assert.equal(one, 3);
});

// ------------------------------------------------------------------ dashboards
const card = async (spec, key) => (await rpc(`select public.alk_dashboard_card($1, $2) r`, [JSON.stringify(spec), key ?? null])).r;
const page = async (spec, key, offset, limit) => (await rpc(`select public.alk_dashboard_card($1, $2, $3, $4) r`, [JSON.stringify(spec), key, offset, limit])).r;
const period = (hoursBack) => ({ from: new Date(Date.now() - hoursBack * 3600_000).toISOString(), to: new Date(Date.now() + 60_000).toISOString() });
let C2, C3;
await check('dashboards are saved per manager, shared on purpose, edited only by their owner', async () => {
  await as(MANAGER, 'manager');
  const D = uuid(500);
  const d = (await rpc(`select public.alk_dashboard_save($1, 'متابعتي', false, '[{"title":"x"}]') r`, [D])).r;
  assert.equal(d.name, 'متابعتي');
  await as(REP, 'rep');
  assert.equal((await rpc(`select public.alk_dashboards_list() r`)).r.length, 0); // private
  await assert.rejects(db.query(`select public.alk_dashboard_save($1, 'x', true, '[]')`, [D]), /only its owner/);
  await as(MANAGER, 'manager');
  await rpc(`select public.alk_dashboard_save($1, 'متابعتي', true, '[]') r`, [D]);
  await as(REP, 'rep');
  const list = (await rpc(`select public.alk_dashboards_list() r`)).r;
  assert.deepEqual([list.length, list[0].mine, list[0].owner], [1, false, 'مدير']);
  await as(null, null);
  await assert.rejects(db.query(`select public.alk_dashboards_list()`), /Permission required/);
  await showAll(true);
});

await check('with the switch off, a card counts only clients the person may see', async () => {
  await showAll(false);
  await as(MANAGER, 'manager');
  C2 = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.clients, { client_name: 'ثاني', client_stage: 'جديد', client_owner: OTHER_REP }])).id;
  const all = await card({ group: { kind: 'all' }, period: period(48), measure: 'clients', breakdown: 'stage' });
  assert.equal(all.clients, 2);
  assert.deepEqual(Object.fromEntries(all.rows.map((r) => [r.key, r.value])), { 'مهتم': 1, 'جديد': 1 });
  await as(REP, 'rep');
  assert.equal((await card({ group: { kind: 'all' }, period: period(48), measure: 'clients' })).clients, 1); // only their own
  const drill = await card({ group: { kind: 'all' }, period: period(48), measure: 'clients' }, 'all');
  assert.deepEqual(drill.map((x) => x.client_id), [CLIENT]);
  // In pages: the total, one page at a time, every client reachable once.
  await as(MANAGER, 'manager');
  const spec = { group: { kind: 'all' }, period: period(48), measure: 'clients' };
  const [p1, p2, p3] = [await page(spec, 'all', 0, 1), await page(spec, 'all', 1, 1), await page(spec, 'all', 2, 1)];
  assert.deepEqual([p1.total, p1.clients.length, p2.offset, p2.clients.length, p3.clients.length], [2, 1, 1, 1, 0]);
  assert.deepEqual(new Set([p1.clients[0].client_id, p2.clients[0].client_id]), new Set([CLIENT, C2]));
  assert.equal((await page(spec, 'all', 0, 1000)).clients.length, 2); // a page is capped, never an error
  await as(REP, 'rep');
  assert.equal((await page(spec, 'all', 0, 10)).total, 1); // still only their own
  await showAll(true);
});

await check('with the switch on (owner decision, 18 October): everyone in Sales sees every client', async () => {
  await as(REP, 'rep');
  const spec = { group: { kind: 'all' }, period: period(48), measure: 'clients' };
  assert.equal((await card(spec)).clients, 2); // their own and OTHER_REP's
  assert.deepEqual((await page(spec, 'all', 0, 10)).clients.map((x) => x.client_id).sort(), [CLIENT, C2].sort());
  await as(OTHER_REP, 'rep');
  assert.ok((await rpc(`select public.alk_client_timeline($1) t`, [CLIENT])).t.length > 0); // another rep's client opens
  await assert.rejects(db.query(`select public.alk_record_history_for($1)`, [CLIENT]), /Permission required/); // history keeps its own rule
  await as(null, null);
  await assert.rejects(db.query(`select public.alk_client_timeline($1)`, [CLIENT]), /Permission required/); // not outside Sales
  await assert.rejects(db.query(`select public.alk_dashboard_card('{}')`), /Permission required/);
});

await check('new arrivals are counted by their first contact, not when the record was created', async () => {
  await as(MANAGER, 'manager');
  C3 = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.clients, { client_name: 'قديم', client_stage: 'جديد', source_import: 'x' }])).id;
  await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', 'c3', $1)`, [C3]);
  await db.query(`insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, occurred_at, text_content, payload) values
    ('1569714','c3','o1','message','in',now() - interval '30 days','قديم','{"model":{"type":"text","reply":null}}'),
    ('1569714','c3','o2','message','in',now() - interval '1 hour','مرة ثانية','{"model":{"type":"text","reply":null}}')`);
  const spec = { group: { kind: 'new_arrivals', channel: 'any' }, period: period(24), measure: 'clients' };
  const r = await card(spec);
  const who = (await card(spec, 'all')).map((x) => x.client_id);
  assert.ok(who.includes(CLIENT)); // first WhatsApp message 10 hours ago (and created in the app)
  assert.ok(!who.includes(C3)); // wrote today, but first wrote 30 days ago: not new
  assert.equal(r.clients, who.length);
});

await check('tasks, results, funnel and journey for a broadcast group, counted from each client’s own start', async () => {
  await as(MANAGER, 'manager');
  const spec = { group: { kind: 'broadcasts', broadcast_ids: [uuid(90)] }, period: period(24) };
  const tasks = await card({ ...spec, measure: 'tasks', breakdown: 'status' });
  assert.equal(tasks.clients, 1);
  assert.deepEqual(tasks.rows.map((r) => [r.key, r.value]), [['completed', 1]]);
  const late = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.followups,
    { client_id: CLIENT, followup_type: 'whatsapp_follow_up', followup_status: 'open', sales_rep: REP, scheduled_datetime: new Date(Date.now() - 3600_000).toISOString() }])).id;
  const t2 = await card({ ...spec, measure: 'tasks', breakdown: 'status' });
  assert.equal(t2.rows.find((r) => r.key === 'overdue').value, 1);
  const byType = await card({ ...spec, measure: 'tasks', breakdown: 'type' });
  assert.deepEqual(byType.rows.map((r) => r.key).sort(), ['appointment_booking_call', 'whatsapp_follow_up']);
  const results = await card({ ...spec, measure: 'task_results' });
  assert.deepEqual(results.rows.map((r) => [r.key, r.value]), [['appointment_booked', 1]]);
  const funnel = await card({ ...spec, measure: 'funnel' });
  assert.deepEqual(funnel.rows.map((r) => r.key), ['1_in_group', '2_contacted', '3_reached', '4_interested', '5_booked']);
  const journey = await card({ ...spec, measure: 'journey' });
  assert.ok(journey.rows.find((r) => r.key === 'appointment_booking_call|done:appointment_booked'));
  assert.ok(journey.rows.find((r) => r.key === 'whatsapp_follow_up|open'));
  await db.query("insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, occurred_at, text_content, payload) values ('1569714','c1','early','message','in',now() - interval '15 hours','قبل البث','{}')");
  const events = await card({ ...spec, measure: 'events', breakdown: 'kind' });
  assert.equal(events.rows.find((r) => r.key === 'whatsapp_in').value, 1); // the message before the client's tag is not counted
  const who = await card({ ...spec, measure: 'task_results' }, 'appointment_booked');
  assert.equal(who[0].client_id, CLIENT); assert.equal(who[0].owner, 'أحمد');
  await db.query(`delete from records where id = $1`, [late]);
});

await check('campaign groups and the pickers', async () => {
  await as(MANAGER, 'manager');
  const r = await card({ group: { kind: 'campaigns', campaigns: ['Samma-General.2'] }, period: period(24), measure: 'clients' });
  assert.equal(r.clients, 1);
  const o = (await rpc(`select public.alk_dashboard_options() r`)).r;
  assert.equal(o.broadcasts[0].label, 'سما'); assert.equal(o.campaigns[0].name, 'Samma-General.2'); assert.ok(o.owners.length >= 3);
  await assert.rejects(db.query(`select public.alk_dashboard_card('{"measure":"nope"}')`), /invalid_measure/);
});

await check('a report: every client with what they tapped, their tasks and how each ended', async () => {
  await as(MANAGER, 'manager');
  const B = uuid(90);
  await db.query(`insert into alk_broadcast_recipients values ($1, 'c2', $2, 'tagged', $3)`, [B, C2, new Date(Date.now() - 3600_000).toISOString()]);
  await db.query(`insert into alk_manychat_signal_events values ('s9','1569714','c1',null,'campaign',null,'Samma-General.2','الحملة',now())`);
  const spec = { group: { kind: 'broadcasts', broadcast_ids: [B] }, period: period(24), measure: 'report' };
  const r = await card(spec);
  const by = Object.fromEntries(r.rows.map((x) => [x.key, x.clients]));
  assert.equal(r.clients, 2);
  assert.deepEqual([by['tap:register_interest'], by['tap:none'], by['task:yes'], by['task:none'], by['out:done:appointment_booked']], [1, 1, 1, 1, 1]);
  assert.equal(by['tap:campaign'], undefined); // a campaign label is not a tap
  assert.equal(by.tapped_no_task, undefined);
  const p = await page(spec, '0_all', 0, 10);
  assert.equal(p.total, 2);
  assert.equal(p.clients[0].client_id, CLIENT); // the most active first
  assert.deepEqual(p.clients[0].taps.map((x) => [x.tap, x.label]), [['register_interest', 'سجل اهتمام']]);
  assert.deepEqual(p.clients[0].tasks.map((x) => [x.type, x.outcome]), [['appointment_booking_call', 'done:appointment_booked']]);
  assert.ok(p.clients[0].tasks[0].rep);
  assert.deepEqual([p.clients[1].taps, p.clients[1].tasks], [[], []]);
  const none = await page(spec, 'task:none', 0, 10);
  assert.deepEqual(none.clients.map((x) => x.client_id), [C2]);
  assert.equal((await page({ ...spec, measure: 'clients' }, 'all', 0, 10)).clients[0].taps, undefined); // other cards stay lean
});

await check('groups that follow the period: broadcasts and campaigns in it, clients active in it', async () => {
  await as(MANAGER, 'manager');
  const OLD = uuid(91);
  const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
  await db.query(`insert into alk_broadcasts(id, label, tag_name, created_by, created_at, tagged_at) values ($1, 'قديم', 'BC-old', $2, $3, $3)`, [OLD, MANAGER, old]);
  await db.query(`insert into alk_broadcast_recipients values ($1, 'c3', $2, 'tagged', $3)`, [OLD, C3, old]);
  await db.query(`insert into alk_manychat_signal_events values ('s-old','1569714','c3',null,'campaign',null,'Old-1','Old-1',$1)`, [old]);
  const ids = async (group, hours) => (await page({ group, period: period(hours), measure: 'clients' }, 'all', 0, 100)).clients.map((x) => x.client_id).sort();
  // broadcasts in the period: today's broadcast only; a wider period reaches the old one
  assert.deepEqual(await ids({ kind: 'broadcasts', in_period: true }, 24), [CLIENT, C2].sort());
  assert.ok((await ids({ kind: 'broadcasts', in_period: true }, 24 * 45)).includes(C3));
  // campaigns tapped in the period; the old campaign only when picked by name
  assert.deepEqual(await ids({ kind: 'campaigns', in_period: true }, 24), [CLIENT]);
  assert.deepEqual(await ids({ kind: 'campaigns', campaigns: ['Old-1'] }, 24), [C3]);
  // active: a message, a tap, a task or a client added in the app; an untouched import is not
  const C4 = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.clients, { client_name: 'مستورد', client_stage: 'جديد', source_import: 'x' }])).id;
  const everyone = await ids({ kind: 'all' }, 24);
  const active = await ids({ kind: 'all', active: true }, 24);
  assert.ok(everyone.includes(C4) && !active.includes(C4));
  assert.deepEqual(active, [CLIENT, C2, C3].sort());
  const funnel = await card({ group: { kind: 'all', active: true }, period: period(24), measure: 'funnel' });
  assert.equal(funnel.clients, 3);
  assert.equal(funnel.rows.find((r) => r.key === '1_in_group').value, 3);
});

await check('imported records count when they really happened, not on the import day', async () => {
  await as(MANAGER, 'manager');
  const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const imp = { source_import: { file: 'x.xlsx' } };
  // saved today by the import, but they happened 60 days ago (or on an unknown day)
  await db.query(`insert into records(model_id, data) values ($1, $2), ($3, $4), ($5, $6), ($5, $7)`, [
    M.appointments, { ...imp, client_id: C3, appointment_date: old, appointment_status: 'completed' },
    M.followups, { ...imp, client_id: C3, followup_type: 'appointment_booking_call', followup_status: 'completed', call_result: 'interested', scheduled_datetime: old, actual_datetime: old },
    M.visits, { ...imp, client_id: C3, scheduled_datetime: old, visit_result: 'visited' },
    { ...imp, client_id: C3, visit_result: 'visited' }]); // no date at all
  const kinds = async (hours) => Object.fromEntries((await card({ group: { kind: 'all' }, period: period(hours), measure: 'events', breakdown: 'kind' })).rows.map((r) => [r.key, r.value]));
  const today = await kinds(24);
  assert.equal(today.client_imported, 2); // C3 and C4: imported, not "added"
  assert.equal(today.client_created, 2); // CLIENT and C2 were added in the app
  const c3 = (await rpc(`select public.alk_client_timeline($1) t`, [C3])).t;
  assert.ok(!c3.some((e) => ['appointment', 'visit'].includes(e.kind) && Date.parse(e.at) > Date.now() - 86_400_000)); // nothing on the import day
  const tasksToday = (await card({ group: { kind: 'all' }, period: period(24), measure: 'tasks', breakdown: 'status' })).rows.reduce((n, r) => n + r.value, 0);
  const wide = await kinds(24 * 90);
  assert.equal(wide.appointment - (today.appointment ?? 0), 1); // the old appointment, on its own date
  assert.equal(wide.visit - (today.visit ?? 0), 1); // the dated visit; the undated one is in no period
  const tasksWide = (await card({ group: { kind: 'all' }, period: period(24 * 90), measure: 'tasks', breakdown: 'status' })).rows.reduce((n, r) => n + r.value, 0);
  assert.equal(tasksWide - tasksToday, 1); // the imported task counts 60 days ago
  // "since": first activity for active clients; nothing for every client
  const active = await page({ group: { kind: 'all', active: true }, period: period(24), measure: 'clients' }, 'all', 0, 10);
  assert.ok(active.clients.every((c) => c.since && Date.parse(c.since) > Date.now() - 24 * 3600_000 + 60_000));
  const everyone = await page({ group: { kind: 'all' }, period: period(24), measure: 'clients' }, 'all', 0, 10);
  assert.ok(everyone.clients.every((c) => c.since === null));
});

await check('the cheaper events function gives exactly the events of the previous one', async () => {
  // odd shapes the old function handled: client ids as objects and lists, a call linked with capital letters
  // (no match, as before), a tap whose contact is linked but whose client is someone else, and repeated ids
  await as(null, null);
  const t2 = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.followups,
    { client_id: { id: C2 }, followup_type: ['missed_call_callback'], followup_status: 'cancelled', cancelled_at: new Date().toISOString(), sales_rep: { user_id: REP } }])).id;
  await db.query(`insert into records(model_id, data) values ($1, $2)`, [M.followups, { client_id: [C3], followup_status: 'completed', actual_datetime: 'soon', completed_by_user: 'nobody' }]);
  await db.query(`insert into alk_sales_allocations values ($1, $2, current_date, 'rotation', null, now())`, [t2, OTHER_REP]);
  await db.query(`insert into records(model_id, data) values ($1, $2), ($1, $3), ($4, $5), ($6, $7)`, [M.phone_calls,
    { client_link: CLIENT.toUpperCase(), direction: 'inbound', status: 'missed', call_time: new Date().toISOString() },
    { client_link: [C2], direction: 'inbound', status: 'completed', call_time: 'yesterday' },
    M.visits, { client_id: C2, visit_result: 'interested', sales_representative: [REP] }, M.reservations, { client_id: [C3], reservation_status: 'confirmed', agreed_price: 900000 }]);
  await db.query(`insert into alk_manychat_signal_events values ('s-other','1569714','c1',$1,'visit_request',null,null,'زيارة',now()), ('s-free','1569714','c1',null,'sales_request',null,null,'مبيعات',now())`, [C2]);
  const all = (await db.query(`select array_agg(id) ids from records where model_id = $1`, [M.clients])).rows[0].ids;
  const many = [...all, ...Array.from({ length: 600 }, (_, i) => uuid(5000 + i))]; // more than 500: WhatsApp by time
  const rows = async (fn, ids, from, to) => (await db.query(
    `select coalesce(jsonb_agg(to_jsonb(e) order by to_jsonb(e)::text), '[]') r from alkhoyool_private.${fn}($1, $2, $3) e`, [ids, from, to])).rows[0].r;
  const hour = new Date(Date.now() - 3600_000).toISOString(), soon = new Date(Date.now() + 60_000).toISOString();
  let compared = 0;
  for (const ids of [[CLIENT], [CLIENT, CLIENT], [C2], [C3], [], null, all, many]) {
    for (const [from, to] of [['-infinity', 'infinity'], [hour, soon]]) {
      const before = await rows('timeline_events_before', ids, from, to), after = await rows('timeline_events', ids, from, to);
      assert.deepEqual(after, before, `different events for ${ids === null ? 'null' : ids.length} ids from ${from}`);
      compared += before.length;
    }
  }
  assert.ok(compared > 100, `only ${compared} events compared`);
  const kinds = new Set((await rows('timeline_events', many, '-infinity', 'infinity')).map((e) => e.kind));
  for (const k of ['client_created', 'client_imported', 'whatsapp_in', 'bot_signal', 'broadcast', 'call_out', 'task_created', 'task_done', 'task_cancelled', 'task_assigned', 'appointment', 'visit', 'reservation', 'change']) {
    assert.ok(kinds.has(k), `no ${k} event compared`);
  }
});

await check('the home page: what needs attention now, and how today went', async () => {
  await as(MANAGER, 'manager');
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const C4 = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.clients, { client_name: 'كاتب', client_stage: 'جديد', source_import: 'x' }])).id;
  const P = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.all_projects, { project_name: 'سما' }])).id;
  const late = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.followups,
    { client_id: C2, followup_type: 'whatsapp_follow_up', followup_status: 'open', sales_rep: REP, scheduled_datetime: ago(120) }])).id;
  const callback = (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M.followups,
    { client_id: C2, followup_type: 'missed_call_callback', followup_status: 'open', sales_rep: REP, scheduled_datetime: ago(-60) }])).id;
  await db.query(`insert into alk_contacts(customer_phone, arrived_at, client_id, outcome, task_id) values ('0500', $1, $2, 'missed', $3)`, [ago(30), C2, callback]);
  // C4 wrote two hours ago, nobody answered, and has no task
  await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', 'c9', $1)`, [C4]);
  await db.query(`insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, occurred_at, text_content, payload) values ('1569714','c9','h1','message','in',$1,'كم السعر؟','{}')`, [ago(120)]);
  await db.query(`insert into alk_manychat_signal_events values ('h-visit','1569714',null,$1,'visit_request',$2,null,'حجز موعد زيارة',$3)`, [C2, P, ago(60)]);
  let n = (await rpc(`select public.alk_home_now() r`)).r;
  assert.ok(n.overdue.rows.some((r) => r.task_id === late && r.rep === 'أحمد'));
  assert.ok(n.waiting.rows.some((r) => r.client_id === C4 && r.text === 'كم السعر؟'));
  assert.deepEqual(n.missed_calls.rows.map((r) => r.task_id), [callback]);
  assert.ok(n.no_task.rows.some((r) => r.client_id === C4)); // C2 has open tasks, so not here
  assert.ok(!n.no_task.rows.some((r) => r.client_id === C2));
  assert.ok(n.hot.some((r) => r.client_id === C2 && r.why === 'visit_request'));
  const base = { today: (await rpc(`select public.alk_home_period('today') r`)).r, week: (await rpc(`select public.alk_home_period('week') r`)).r };
  // booking C2 for tomorrow takes them off the hot list and onto the visits list
  const tomorrow = new Date(Date.now() + 26 * 3600_000).toISOString();
  await as(REP, 'rep');
  await db.query(`insert into records(model_id, data) values ($1, $2)`, [M.appointments, { client_id: C2, project_id: P, appointment_status: 'confirmed', appointment_date: tomorrow, sales_rep: REP }]);
  await db.query(`insert into records(model_id, data) values ($1, $2)`, [M.appointments, { client_id: C3, project_id: P, appointment_status: 'completed', appointment_date: ago(60 * 24 * 90), source_import: { file: 'x' } }]);
  await as(MANAGER, 'manager');
  n = (await rpc(`select public.alk_home_now() r`)).r;
  assert.ok(!n.hot.some((r) => r.client_id === C2));
  assert.ok(n.visits.some((v) => v.client_id === C2 && v.project === 'سما' && v.status === 'confirmed' && v.rep === 'أحمد'));
  // today: the app booking counts, the imported one does not; the person and the project get it
  const d = (await rpc(`select public.alk_home_period('today') r`)).r;
  const w = (await rpc(`select public.alk_home_period('week') r`)).r;
  const rep = (p) => p.team.find((t) => t.user_id === REP) ?? { booked: 0, overdue: 0 };
  for (const [p, b] of [[d, base.today], [w, base.week]]) {
    assert.equal(p.now.booked - b.now.booked, 1); // the app booking; the imported one is not counted
    assert.equal(rep(p).booked - rep(b).booked, 1);
    assert.ok(rep(p).overdue >= 1);
    const proj = p.projects.find((x) => x.id === P);
    assert.deepEqual([proj.booked, proj.interest], [1, 1]);
  }
  assert.ok(w.now.new_clients >= 1 && w.sources.length >= 1);
  await assert.rejects(db.query(`select public.alk_home_period('month')`), /invalid_range/);
  await as(null, null);
  await assert.rejects(db.query(`select public.alk_home_now()`), /Permission required/);
});

await check('«my dashboards»: each person’s own list, in their order', async () => {
  await as(MANAGER, 'manager');
  const pins = async () => (await rpc(`select public.alk_dashboard_pins_list() r`)).r;
  const before = await pins();
  const D = (await rpc(`select public.alk_dashboard_save(gen_random_uuid(), 'لوحة للتثبيت', false, '[]') r`)).r.id;
  await rpc(`select public.alk_dashboard_pin('std:sales-pipeline', true) r`);
  const after = (await rpc(`select public.alk_dashboard_pin($1, true) r`, [`dash:${D}`])).r;
  assert.deepEqual(after.slice(before.length), ['std:sales-pipeline', `dash:${D}`]); // added at the end
  assert.deepEqual((await rpc(`select public.alk_dashboard_pin('std:sales-pipeline', true) r`)).r, after); // adding twice changes nothing
  const reordered = (await rpc(`select public.alk_dashboard_pins_order($1) r`, [[`dash:${D}`, 'std:sales-pipeline']])).r;
  assert.deepEqual(reordered.slice(0, 2), [`dash:${D}`, 'std:sales-pipeline']);
  await assert.rejects(db.query(`select public.alk_dashboard_pin('drop table x', true)`), /check/i);
  // someone else's list is their own
  await as(REP, 'rep');
  assert.ok(!(await pins()).includes('std:sales-pipeline'));
  await as(MANAGER, 'manager');
  // deleting the dashboard takes it off every list; removing a ready-made one works too
  await rpc(`select public.alk_dashboard_delete($1) r`, [D]);
  assert.ok(!(await pins()).includes(`dash:${D}`));
  assert.ok(!(await rpc(`select public.alk_dashboard_pin('std:sales-pipeline', false) r`)).r.includes('std:sales-pipeline'));
  await as(null, null);
  await assert.rejects(db.query(`select public.alk_dashboard_pins_list()`), /Permission required/);
});

await check('a client tagged «تجاهل» in ManyChat is never counted in a dashboard', async () => {
  await as(MANAGER, 'manager');
  const spec = { group: { kind: 'all' }, period: period(24 * 90), measure: 'clients' };
  const before = (await page(spec, 'all', 0, 100)).clients.map((x) => x.client_id);
  assert.ok(before.includes(C3));
  await db.query(`insert into alk_manychat_ignored(contact_id, tag_id) values ('c3', '49031439')`);
  const after = await page(spec, 'all', 0, 100);
  assert.ok(!after.clients.some((x) => x.client_id === C3));
  assert.equal(after.total, before.length - 1);
  assert.ok(!(await page({ group: { kind: 'broadcasts', in_period: true }, period: period(24 * 45), measure: 'clients' }, 'all', 0, 100)).clients.some((x) => x.client_id === C3));
  // the tag removed in ManyChat: counted again
  await db.query(`update alk_manychat_ignored set removed_at = now() where contact_id = 'c3'`);
  assert.ok((await page(spec, 'all', 0, 100)).clients.some((x) => x.client_id === C3));
});

// A client who did everything «ملخص اليوم» counts: a late task, a missed call, a message waiting,
// a bot visit request, a call that reached them, a completed task, a booking for tomorrow, a visit,
// a reservation and a rep's call. snap() reads what the home page shows of them.
const busyClient = async (name, phone, contact, project) => {
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const add = async (model, data) => (await rpc(`insert into records(model_id, data) values ($1, $2) returning id`, [M[model], data])).id;
  const P = await add('all_projects', { project_name: project });
  const C = await add('clients', { client_name: name, client_stage: 'جديد', phone_number: `0${phone.slice(3)}` });
  await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', $1, $2)`, [contact, C]);
  await db.query(`insert into alkhoyool_manychat_contacts(account_id, contact_id, phone) values ('1569714', $1, $2)`, [contact, `+${phone}`]);
  await add('followups', { client_id: C, followup_type: 'whatsapp_follow_up', followup_status: 'open', sales_rep: REP, scheduled_datetime: ago(120) });
  const callback = await add('followups', { client_id: C, followup_type: 'missed_call_callback', followup_status: 'open', sales_rep: REP, scheduled_datetime: ago(-60) });
  await db.query(`insert into alk_contacts(customer_phone, arrived_at, client_id, outcome, task_id) values ($1, $2, $3, 'missed', $4)`, [phone, ago(3), C, callback]);
  await db.query(`insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, occurred_at, text_content, payload) values ('1569714',$1,$2,'message','in',$3,'السعر؟','{}')`, [contact, `${contact}1`, ago(90)]);
  await db.query(`insert into alk_manychat_signal_events values ($1,'1569714',$2,null,'visit_request',$3,null,'حجز موعد زيارة',$4)`, [`${contact}-visit`, contact, P, ago(4)]);
  await add('phone_calls', { status: 'completed', direction: 'outbound', call_time: ago(5), client_link: C });
  await add('followups', { client_id: C, followup_type: 'call', followup_status: 'completed', call_result: 'interested', sales_rep: REP, completed_by_user: REP, scheduled_datetime: ago(6), actual_datetime: ago(5) });
  await add('appointments', { client_id: C, project_id: P, appointment_status: 'confirmed', appointment_date: new Date(Date.now() + 26 * 3600_000).toISOString(), sales_rep: REP });
  await add('visits', { client_id: C, project_id: P });
  await add('reservations', { client_id: C, project_id: P });
  await db.query(`insert into call_logs(direction, status, agent_user_id, contact_phone, creation_time) values ('outbound', 'completed', $1, $2, $3)`, [REP, `+${phone}`, ago(5)]);
  const snap = async () => {
    const n = (await rpc(`select public.alk_home_now() r`)).r, d = (await rpc(`select public.alk_home_period('today') r`)).r;
    const lists = ['overdue', 'waiting', 'missed_calls', 'no_task'].flatMap((k) => n[k].rows).concat(n.hot, n.visits);
    const rep = d.team.find((t) => t.user_id === REP) ?? {}, proj = d.projects.find((x) => x.id === P) ?? {};
    return { listed: lists.filter((r) => r.client_id === C).length, now: d.now,
      team: [rep.done, rep.overdue, rep.calls, rep.booked], project: [proj.interest ?? 0, proj.booked ?? 0, proj.visits ?? 0, proj.reserved ?? 0] };
  };
  return { C, snap };
};
// What leaving one client out takes off «ملخص اليوم».
const assertLeftOut = (off, on) => {
  assert.equal(off.listed, 0);
  for (const k of ['reached', 'booked', 'visits', 'reserved']) assert.equal(off.now[k], on.now[k] - 1, k);
  assert.deepEqual(off.team, on.team.map((x) => x - 1)); // done, overdue, calls, booked
  assert.deepEqual(off.project, [0, 0, 0, 0]);
};

await check('«تجاهل» clients leave «ملخص اليوم» too, and the browser reports get them', async () => {
  await as(MANAGER, 'manager');
  const { C: CI, snap } = await busyClient('غير مؤهل', '966500000077', 'ci', 'سكينة');
  const on = await snap();
  assert.ok(on.listed >= 4); // overdue, waiting, missed call, visit tomorrow
  assert.deepEqual(on.project, [1, 1, 1, 1]);
  await db.query(`insert into alk_manychat_ignored(contact_id, tag_id) values ('ci', '49031439')`);
  assertLeftOut(await snap(), on);
  // what the calls and sales results reports leave out
  const ig = (await rpc(`select public.alk_dashboard_ignored() r`)).r;
  assert.ok(ig.clients.includes(CI));
  assert.ok(ig.phones.includes('966500000077'));
  // the tag removed in ManyChat: counted again
  await db.query(`update alk_manychat_ignored set removed_at = now() where contact_id = 'ci'`);
  assert.deepEqual(await snap(), on);
  await as(null, null);
  await assert.rejects(db.query(`select public.alk_dashboard_ignored()`), /Permission required/);
});

await check('a test number is never counted either, and counts again when it leaves the list', async () => {
  await as(MANAGER, 'manager');
  // a staff member testing from their own number, and their second phone writing on WhatsApp with no client yet
  const t = await busyClient('Abdulrahman', '966500000088', 'ct', 'تجربة');
  await db.query(`insert into alkhoyool_manychat_contacts(account_id, contact_id, whatsapp_id) values ('1569714', 'cn', '966511111199')`);
  const spec = { group: { kind: 'all' }, period: period(24 * 90), measure: 'clients' };
  const cardIds = async () => (await page(spec, 'all', 0, 100)).clients.map((x) => x.client_id).sort();
  const on = { t: await t.snap(), card: await page(spec, 'all', 0, 100) };
  assert.ok(on.t.listed >= 4);
  assert.ok(on.card.clients.some((x) => x.client_id === t.C));
  await db.query(`insert into alk_task_exclusions(phone, label) values ('966500000088', 'Abdulrahman (test)'), ('966511111199', 'Abdulrahman 2 (test)')`);
  assertLeftOut(await t.snap(), on.t);
  const card = await page(spec, 'all', 0, 100);
  assert.ok(!card.clients.some((x) => x.client_id === t.C));
  assert.equal(card.total, on.card.total - 1);
  // the one test, its sets, and what the browser reports and «الأهم» leave out
  const one = async (c) => (await rpc(`select alkhoyool_private.dashboard_ignored($1) r`, [c])).r;
  assert.deepEqual([await one(t.C), await one(C2), await one(null)], [true, false, false]);
  const ig = (await rpc(`select public.alk_dashboard_ignored() r`)).r;
  assert.ok(ig.clients.includes(t.C) && !ig.clients.includes(C2));
  for (const p of ['966500000088', '966511111199']) assert.ok(ig.phones.includes(p), p);
  const contacts = async () => (await db.query(`select alkhoyool_private.dashboard_ignored_contacts() c`)).rows.map((r) => r.c);
  assert.ok((await contacts()).includes('ct')); // linked to the test client
  assert.ok((await contacts()).includes('cn')); // no client: its own WhatsApp number is listed
  // the cheap phone key is ksa_phone_canon, value for value
  const formats = ['+966 50 000 0088', '0500000088', '00966500000088', '500000088', '966500000088', '05-0000-0088', '+971501234567',
    '0', '966', '12345', '0123456789', '0966500000088', '', null];
  const keys = (await db.query(`select alkhoyool_private.phone_key(v) k, public.ksa_phone_canon(v) c from unnest($1::text[]) v`, [formats])).rows;
  assert.deepEqual(keys.map((r) => r.k), keys.map((r) => r.c));
  // a rep gets the same contacts; someone outside Sales none
  await as(REP, 'rep');
  assert.ok((await contacts()).includes('cn'));
  await as(OTHER_REP, null);
  assert.equal((await contacts()).length, 0);
  // removed from the list: counted again everywhere
  await as(MANAGER, 'manager');
  await db.query(`delete from alk_task_exclusions`);
  assert.deepEqual(await t.snap(), on.t);
  assert.deepEqual(await cardIds(), on.card.clients.map((x) => x.client_id).sort());
  assert.ok(!(await contacts()).includes('cn'));
});

console.log(`\n${results.length} dashboard database checks passed.`);
