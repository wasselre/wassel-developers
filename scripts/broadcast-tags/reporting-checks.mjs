// Local PGlite checks for broadcast reporting (migration 20261015160000,
// docs/manychat-broadcasts.md): ManyChat send status per contact, every tap on
// the broadcast's own message, typed replies (reply = JSON null), anchors,
// calls/bookings/visits/reservations kept apart, linked vs after, follow-up
// groups, the collector's status jobs and the watch-list tiers. Synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA alkhoyool_private;
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text DEFAULT '', name_en text DEFAULT '', email text);
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE);
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid REFERENCES models, data jsonb NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE public.alkhoyool_manychat_contacts(account_id text, contact_id text, display_name text NOT NULL DEFAULT '', phone text, whatsapp_id text, profile jsonb NOT NULL DEFAULT '{}',
  history_complete boolean NOT NULL DEFAULT false, updated_at timestamptz DEFAULT now(), PRIMARY KEY(account_id, contact_id));
CREATE TABLE public.alkhoyool_manychat_client_links(account_id text, contact_id text, client_id uuid, matched_phone text, match_method text DEFAULT 'exact_normalized_phone', linked_at timestamptz DEFAULT now(), PRIMARY KEY(account_id, contact_id));
CREATE TABLE public.alkhoyool_manychat_items(account_id text, contact_id text, channel text NOT NULL DEFAULT 'whatsapp', source_key text, item_kind text, direction text, sort_id bigint, occurred_at timestamptz, text_content text, payload jsonb,
  PRIMARY KEY(account_id, contact_id, source_key));
CREATE TABLE public.alkhoyool_manychat_collector(account_id text PRIMARY KEY, enabled boolean, heartbeat_at timestamptz, last_cycle_at timestamptz, last_source_read_at timestamptz, error_code text, checkpoint jsonb);
INSERT INTO public.alkhoyool_manychat_collector VALUES ('1569714', true, now(), now() - interval '20 minutes', now(), null, '{"pending":[],"scanActive":false}');
CREATE TABLE public.alk_sales_requests(client_id uuid, contact_id text, requested_at timestamptz);
CREATE TABLE public.alk_manychat_signal_events(account_id text, contact_id text, meaning text, at timestamptz);
CREATE TABLE public.alk_bot_call_requests(contact_id text, client_id uuid, event text, event_at timestamptz, task_id uuid, broadcast_id uuid, source text, outcome text);
CREATE FUNCTION public._link_client_id_of(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(d->'client_link') = 'array' THEN nullif(d->'client_link'->>0, '') ELSE nullif(d->>'client_link', '') END $$;
CREATE FUNCTION alkhoyool_private.sales_id(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE jsonb_typeof(p) WHEN 'array' THEN p->>0 WHEN 'object' THEN coalesce(p->>'user_id',p->>'id') ELSE p#>>'{}' END $$;
CREATE FUNCTION alkhoyool_private.manychat_client_phone(raw text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT raw $$;
CREATE FUNCTION alkhoyool_private.workspace_of_kind(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-4000-8000-000000000900'::uuid $$;
CREATE FUNCTION alkhoyool_private.app_user_id() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user', true), '')::uuid $$;
CREATE FUNCTION alkhoyool_private.require(ws uuid, k text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF coalesce(current_setting('test.manager', true), '') <> 'yes' THEN RAISE EXCEPTION 'Permission required: %', k USING ERRCODE = '42501'; END IF; END $$;
`);
for (const m of ['20261011180000_alkhoyool_broadcast_tags', '20261011190000_alkhoyool_broadcast_groups', '20261011200000_alkhoyool_broadcast_contacts',
  '20261011223000_alkhoyool_broadcast_missing_list', '20261011234500_alkhoyool_broadcast_button_options', '20261012143000_alkhoyool_manychat_watch',
  '20261012213500_alkhoyool_broadcast_cap', '20261013093000_alkhoyool_broadcast_once', '20261015160000_alkhoyool_broadcast_reporting', '20261015170000_alkhoyool_broadcast_report_speed', '20261015180000_alkhoyool_broadcast_message_posts_only']) {
  await db.exec(readFileSync(`supabase/migrations/${m}.sql`, 'utf8'));
}

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANAGER = uuid(1), OTHER = uuid(2), REP = uuid(3);
await db.query(`insert into users(id, name_ar, email) values ($1, 'مدير', 'm@example.test'), ($2, 'آخر', 'o@example.test'), ($3, 'أحمد', 'r@example.test')`, [MANAGER, OTHER, REP]);
const model = async (name) => (await db.query('insert into models(name) values ($1) returning id', [name])).rows[0].id;
const M = {};
for (const name of ['clients', 'all_projects', 'phone_calls', 'appointments', 'visits', 'reservations', 'followups']) M[name] = await model(name);
const rec = async (m, data, createdAt) => (await db.query('insert into records(model_id, data, created_at) values ($1, $2, coalesce($3, now())) returning id', [M[m], data, createdAt ?? null])).rows[0].id;

// Nine clients with WhatsApp contacts 101..109 (109 will be outside the app list).
const C = {};
for (let i = 1; i <= 9; i++) {
  C[i] = await rec('clients', { client_name: `عميل ${i}`, client_stage: 'مهتم', client_status: 'مهتم', client_owner: REP });
  await db.query(`insert into alkhoyool_manychat_contacts(account_id, contact_id, display_name, whatsapp_id, history_complete) values ('1569714', $1, $2, $3, true)`, [`10${i}`, `C${i}`, `96655000010${i}`]);
  await db.query(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id) values ('1569714', $1, $2)`, [`10${i}`, C[i]]);
}
const as = async (user, manager, fn) => {
  await db.query(`select set_config('test.user', $1, false), set_config('test.manager', $2, false)`, [user ?? '', manager ? 'yes' : 'no']);
  return fn();
};
const rpc = async (sql, params) => (await db.query(sql, params)).rows[0];
const results = [];
const check = async (name, fn) => { await fn(); results.push(name); console.log('ok -', name); };

// The broadcast: c101..c108 tagged an hour ago, sent by ManyChat 50 minutes ago (T).
const B = uuid(50);
await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'سما',null,null,$2,'{}',0) r`, [B, [1, 2, 3, 4, 5, 6, 7, 8].map((i) => C[i])]));
await db.query(`update alk_broadcast_recipients set status = 'tagged', tagged_at = now() - interval '60 minutes' where broadcast_id = $1`, [B]);
await db.query(`update alk_broadcasts set status = 'tagged', tagging_started_at = now() - interval '61 minutes', tagged_at = now() - interval '60 minutes', manychat_tag_id = 777 where id = $1`, [B]);
const T = (min) => new Date(Date.now() - 50 * 60000 + min * 60000).toISOString();
let sort = 1;
const item = (contact, key, kind, direction, min, text, payload) => db.query(
  `insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, sort_id, occurred_at, text_content, payload) values ('1569714',$1,$2,$3,$4,$5,$6,$7,$8)`,
  [contact, key, kind, direction, sort++, T(min), text, payload]);
const KEYBOARD = [{ caption: 'بيانات المشروع' }, { caption: 'حجز موعد زيارة' }, { caption: 'تحدث مع المبيعات' }];
const template = (contact, mid, min, extra = {}, oid = 'O1') => item(contact, `t-${mid}`, 'message', 'out', min, 'نص', {
  sourceId: mid, kind: 'template', sourceEventType: 'msgout_whatsapp', model: { type: 'template', _mid: mid, _oid: oid, keyboard: KEYBOARD, content: { name: 'samma_general_2' }, ...extra } });
const reply = (contact, key, min, text, mid) => item(contact, key, 'message', 'in', min, text, { model: { type: 'text', text, reply: mid ? { _mid: mid } : null } });

// c101: taps two buttons on the broadcast message, uses the bot, types; a teammate replies in Live Chat.
await template('101', 'm101', 0);
await reply('101', 'r1', 2, 'بيانات المشروع', 'm101'); await reply('101', 'r2', 5, 'حجز موعد زيارة', 'm101');
await reply('101', 'r3', 6, 'سما', 'bot-list'); await reply('101', 'r4', 8, 'كم السعر؟', null);
await item('101', 'lc1', 'message', 'out', 9, 'أهلاً', { sourceEventType: 'msgout_lc_whatsapp', model: { type: 'text' } });
// A stray template (another identity) to c101 later: not the broadcast; a reply to it is a bot reply, not a tap.
await template('101', 'mx', 20, {}, 'OTHER'); await reply('101', 'r5', 21, 'تحدث مع المبيعات', 'mx');
// c102: taps, asks for Sales; nobody calls back. A typed message with no staff reply.
await template('102', 'm102', 0); await reply('102', 'r6', 3, 'تحدث مع المبيعات', 'm102'); await reply('102', 'r7', 4, 'اتصلوا بي', null);
await db.query(`insert into alk_sales_requests values ($1, '102', $2)`, [C[2], T(4)]);
// c103: ManyChat reports the message failed (error 2) and never delivered.
await template('103', 'm103', 0, { error_code: 2 });
// c104: delivered and read, no reaction (ManyChat shows no activity after the send).
// c105: ManyChat never sent it (not in the sent list).
// c106: delivered; ManyChat shows activity after the send, which the mirror does not hold yet.
// c107: had an open appointment before; after the send: a missed call, then a connected one; books a visit whose date has passed, no outcome.
await template('107', 'm107', 0);
await rec('appointments', { client_id: C[7], appointment_status: 'scheduled', appointment_date: T(60 * 24) }, T(-60 * 24));
await rec('phone_calls', { client_link: [C[7]], direction: 'outbound', status: 'no_answer', call_time: T(30) });
await rec('phone_calls', { client_link: [C[7]], direction: 'outbound', status: 'completed', call_time: T(35) });
await rec('appointments', { client_id: C[7], appointment_status: 'scheduled', appointment_date: T(40) }, T(36));
// c108: a bot booking request linked to this broadcast created a task; an appointment from that task; a visit and a reservation follow.
await template('108', 'm108', 0); await reply('108', 'r8', 1, 'حجز موعد زيارة', 'm108');
const TASK = await rec('followups', { client_id: C[8], followup_type: 'appointment_booking_call', followup_status: 'completed', broadcast_id: B, call_result: 'appointment_booked' }, T(2));
await db.query(`insert into alk_bot_call_requests values ('108', $1, 'visit_request', $2, $3, $4, 'manychat_request', 'task_created')`, [C[8], T(1), TASK, B]);
await rec('appointments', { client_id: C[8], appointment_status: 'completed', appointment_date: T(10), source_followup_id: TASK }, T(3));
await rec('visits', { client_id: C[8], visit_result: 'interested' }, T(12));
await rec('reservations', { client_id: C[8], reservation_status: 'confirmed' }, T(15));
// An inbound call from c104 a year ago (before the broadcast) does not count.
await rec('phone_calls', { client_link: [C[4]], direction: 'inbound', status: 'completed', call_time: T(-60 * 24 * 365) });

const report = async (days) => (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_report($1, $2) r`, [B, days ?? null]))).r;
const by = (r) => Object.fromEntries(r.recipients.map((x) => [x.contact_id, x]));

await check('before ManyChat status is read: taps, typed replies and anchors from the chats only', async () => {
  const r = await report();
  const x = by(r);
  assert.deepEqual(x['101'].taps.map((t) => t.caption), ['بيانات المشروع', 'حجز موعد زيارة']); // both buttons, in order
  assert.equal(x['101'].tap_count, 2); assert.equal(x['101'].typed, 1); assert.equal(x['101'].bot_replies, 2); // list reply + reply to the stray template
  assert.equal(x['101'].staff_reply_after_typed, true);
  assert.equal(x['102'].typed, 1); assert.ok(x['102'].groups.includes('wrote_no_staff_reply'));
  assert.equal(x['101'].anchor_source, 'recipient_message');
  assert.equal(x['104'].anchor_source, 'group_message'); // no message of its own, no ManyChat send time yet
  assert.equal(x['103'].response, 'failed_reported'); assert.equal(x['103'].message_error, 2);
  assert.equal(x['104'].response, 'unknown'); // never "no response" without evidence
  assert.equal(r.totals.status_known, false);
  assert.equal(r.totals.tapped, 3); assert.equal(r.totals.tap_events, 4); assert.equal(r.totals.multi_button, 1);
  const info = r.totals.buttons.find((b) => b.caption === 'حجز موعد زيارة');
  assert.deepEqual([info.clients, info.taps], [2, 2]);
  assert.deepEqual(r.totals.button_options, ['بيانات المشروع', 'حجز موعد زيارة', 'تحدث مع المبيعات']);
  assert.equal(r.collector.state, 'degraded'); // last cycle 20 minutes ago
});

await check('the collector finds the ManyChat broadcast by its tag and reads the status lists page by page', async () => {
  let job = (await rpc(`select public.alk_broadcast_status_next() j`)).j;
  assert.equal(job.kind, 'discover'); assert.deepEqual(job.broadcasts.map((b) => b.tag_id), [777]);
  const posts = [
    { post_id: 31204074, name: 'Samma-General.2 - BC-…-سما', timestamp: Math.floor(Date.parse(T(0)) / 1000), content_holder: 'post20261014142352_082403',
      content_id: 1294742238, tags: [777, 98765], stats: { sent: 7, delivered: 5, read: 3, clicked: 3 } },
    { post_id: 1, name: 'another', timestamp: Math.floor(Date.now() / 1000), content_holder: 'post20261014142352_000001', content_id: 5, tags: [555], stats: { delivered: 0 } },
    // An actions-only broadcast (sets fields) that targets the tag too: no delivery numbers, not this broadcast's message.
    { post_id: 2, name: 'تحديث اوقات الاستهداف', timestamp: Math.floor(Date.now() / 1000), content_holder: 'post20261014142352_000002', content_id: 6, tags: [777],
      stats: { sent: 1959, delivered: null, read: null, clicked: null } },
  ];
  assert.equal((await rpc(`select public.alk_broadcast_posts_found($1, $2) n`, [[B], JSON.stringify(posts)])).n, 1);
  job = (await rpc(`select public.alk_broadcast_status_next() j`)).j;
  assert.deepEqual([job.kind, job.post_id, job.state, job.cursor], ['states', 31204074, 'sent', null]);
  const li = (min) => Math.floor(Date.parse(T(min)) / 1000);
  const page = (ids) => JSON.stringify(ids.map(([id, at]) => ({ contact_id: id, last_interaction: at ?? null })));
  const save = (state, rows, cursor, done) => rpc(`select public.alk_broadcast_states_save($1, 31204074, $2, $3, $4, $5) s`, [B, state, rows, cursor, done]);
  // sent: 101,102,103,104,106,107,108 + 109 (not in the app list); 105 was never sent.
  let s = (await save('sent', page([['101', li(9)], ['102', li(4)], ['103'], ['104', li(-600)]]), '40', false)).s;
  assert.deepEqual([s.state, s.cursor], ['sent', '40']);
  assert.equal((await rpc(`select public.alk_broadcast_status_next() j`)).j.cursor, '40'); // resumes where it stopped
  s = (await save('sent', page([['106', li(30)], ['107'], ['108'], ['109']]), null, true)).s;
  assert.equal(s.state, 'delivered');
  await save('delivered', page([['101'], ['102'], ['104'], ['106', li(30)], ['107'], ['108']]), null, true);
  await save('read', page([['101'], ['102'], ['104']]), null, true);
  s = (await save('clicked', page([['101'], ['102'], ['108']]), null, true)).s;
  assert.equal(s.state, null);
  const post = (await db.query(`select synced_at, sync_state from alk_broadcast_posts where post_id = 31204074`)).rows[0];
  assert.ok(post.synced_at); assert.equal(post.sync_state, null);
  // c106 is active in ManyChat after our newest message from them: watched, first in line.
  const watch = (await db.query(`select reason, activity_at from alk_manychat_watch where contact_id = '106'`)).rows[0];
  assert.equal(watch.reason, 'manychat_activity');
  const due = (await db.query(`select contact_id from public.alk_manychat_watch_due(5)`)).rows.map((x) => x.contact_id);
  assert.equal(due[0], '106');
  // c101's last activity in ManyChat (+9) is older than the newest message we hold from them (+21): no re-read.
  assert.equal((await db.query(`select count(*)::int n from alk_manychat_watch where contact_id = '101'`)).rows[0].n, 0);
});

await check('after the status lists: every recipient has an evidence-based state; extras are counted apart', async () => {
  const r = await report();
  const x = by(r);
  assert.equal(r.totals.status_known, true);
  assert.equal(x['104'].response, 'no_response'); assert.equal(x['104'].anchor_source, 'manychat_send');
  assert.equal(x['105'].response, 'not_sent');
  assert.equal(x['103'].response, 'not_delivered'); // failed: ManyChat sent it, never delivered
  assert.equal(x['106'].response, 'pending'); assert.ok(x['106'].groups.includes('data_pending'));
  assert.equal(x['101'].response, 'responded'); assert.equal(x['101'].mc.clicked, true);
  assert.equal(x['109'].in_app_list, false);
  const t = r.totals;
  assert.deepEqual([t.recipients, t.sent, t.delivered, t.read, t.clicked, t.manychat_extra], [8, 7, 6, 3, 3, 1]);
  assert.deepEqual([t.not_sent, t.not_delivered, t.no_response, t.pending, t.responded], [1, 1, 2, 1, 3]);
  assert.equal(r.coverage.recipients, 8); assert.equal(r.coverage.pending, 1);
});

// Owner, 2026-10-15: delivery as totals only (migration 20261015190000). The per-client lists above are dropped.
await check('totals only: ManyChat’s numbers or a manager’s, gaps derived; no per-client delivery', async () => {
  await db.exec(readFileSync('supabase/migrations/20261015190000_alkhoyool_broadcast_totals_only.sql', 'utf8'));
  assert.equal((await db.query(`select count(*)::int n from alk_broadcast_contact_states`)).rows[0].n, 0);
  await db.query(`update alk_broadcasts set manychat_checked_at = now() - interval '1 hour' where id = $1`, [B]);
  const job = (await rpc(`select public.alk_broadcast_status_next() j`)).j;
  assert.equal(job.kind, 'discover'); // only finds broadcasts and refreshes their totals
  await db.query(`update alk_broadcasts set manychat_checked_at = now() where id = $1`, [B]);
  assert.equal((await rpc(`select public.alk_broadcast_status_next() j`)).j, null); // never a per-client list
  let r = await report();
  assert.deepEqual([r.totals.sent, r.totals.delivered, r.totals.read, r.totals.clicked, r.totals.manychat_totals.source], [7, 5, 3, 3, 'manychat']);
  assert.deepEqual([r.totals.not_sent, r.totals.not_delivered, r.totals.not_read], [1, 2, 2]); // 8 tagged − 7 sent; 7 − 5; 5 − 3
  assert.equal(r.totals.responded, 3); assert.equal(r.totals.no_reply, 5);
  assert.equal(by(r)['104'].response, 'unknown'); // no per-client delivery state any more
  await as(MANAGER, true, () => rpc(`select public.alk_broadcast_set_stats($1, 8, 6, 4) r`, [B]));
  r = await report();
  assert.deepEqual([r.totals.sent, r.totals.delivered, r.totals.read, r.totals.manychat_totals.source, r.totals.manychat_totals.by], [8, 6, 4, 'manual', 'مدير']);
  await assert.rejects(as(MANAGER, true, () => rpc(`select public.alk_broadcast_set_stats($1, 5, 6, 4) r`, [B])), /invalid_stats/);
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcast_set_stats($1, 8, 6, 4) r`, [B])), /Permission required/);
  await as(MANAGER, true, () => rpc(`select public.alk_broadcast_set_stats($1, null, null, null) r`, [B]));
  assert.equal((await report()).totals.manychat_totals.source, 'manychat');
});

await check('totals refresh every 5 minutes for 24 hours after the send, then only when asked', async () => {
  await db.exec(readFileSync('supabase/migrations/20261015200000_alkhoyool_broadcast_refresh_on_request.sql', 'utf8'));
  const next = async () => (await rpc(`select public.alk_broadcast_status_next() j`)).j;
  await db.query(`update alk_broadcasts set manychat_checked_at = now() - interval '6 minutes' where id = $1`, [B]);
  assert.equal((await next()).kind, 'discover'); // sent 50 minutes ago: due after 5 minutes
  await db.query(`update alk_broadcasts set manychat_checked_at = now() - interval '4 minutes' where id = $1`, [B]);
  assert.equal(await next(), null);
  await db.query(`update alk_broadcast_posts set sent_at = now() - interval '30 hours' where broadcast_id = $1`, [B]);
  await db.query(`update alk_broadcasts set manychat_checked_at = now() - interval '5 hours' where id = $1`, [B]);
  assert.equal(await next(), null); // past 24 hours: never by itself
  const s = (await as(MANAGER, true, () => rpc(`select public.alk_broadcast_request_refresh($1) r`, [B]))).r;
  assert.ok(s.manychat.refresh_requested_at);
  assert.deepEqual((await next()).broadcasts.map((b) => b.id), [B]); // asked: read on the next run
  await rpc(`select public.alk_broadcast_posts_found($1, '[]') n`, [[B]]);
  assert.equal(await next(), null); // read once, then quiet again
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcast_request_refresh($1) r`, [B])), /Permission required/);
  await db.query(`update alk_broadcast_posts set sent_at = now() - interval '50 minutes' where broadcast_id = $1`, [B]);
});

await check('calls, bookings, visits and reservations are kept apart; linked differs from after', async () => {
  const x = by(await report());
  const c7 = x['107'];
  assert.deepEqual([c7.calls.outbound, c7.calls.outbound_connected, c7.calls.inbound], [2, 1, 0]);
  assert.equal(c7.prior.open_appointment, true); // booked before the broadcast
  assert.equal(c7.booked.length, 1); assert.equal(c7.booked[0].linked, false); // after, not linked
  assert.ok(c7.groups.includes('booked_outcome_missing')); // its date passed with no visit or status: not assumed attended
  assert.ok(!c7.groups.includes('attempted_not_reached'));
  const c8 = x['108'];
  assert.equal(c8.linked_requests.length, 1); assert.equal(c8.linked_tasks.length, 1);
  assert.equal(c8.booked[0].linked, true); assert.equal(c8.visits.length, 1); assert.equal(c8.reservations.length, 1);
  assert.ok(!c8.groups.includes('booked_outcome_missing'));
  assert.equal(x['104'].calls.inbound, 0); // a call a year before the broadcast does not count
  const c2 = x['102'];
  assert.equal(c2.sales_request, true); assert.ok(c2.groups.includes('requested_no_attempt'));
  assert.equal(c2.client.owner, 'أحمد'); assert.equal(c2.client.stage, 'مهتم');
  const t = (await report()).totals;
  assert.deepEqual([t.call_attempted, t.call_connected, t.reached, t.booked, t.booked_linked, t.visited, t.reserved, t.prior_open_appointment], [1, 1, 1, 2, 1, 1, 1, 1]);
  assert.equal(t.groups.requested_no_attempt, 1); assert.equal(t.groups.booked_outcome_missing, 1);
});

await check('the window is the manager’s choice and moves with the send time', async () => {
  const r1 = await report(1);
  assert.equal(r1.totals.window_days, 1);
  const c1 = by(r1)['101'];
  assert.equal(Date.parse(c1.window_end) - Date.parse(c1.anchor_at), 86400000);
  await as(MANAGER, true, () => rpc(`select public.alk_broadcast_set_window($1, 14) r`, [B]));
  assert.equal((await report()).totals.window_days, 14);
  await assert.rejects(as(MANAGER, true, () => rpc(`select public.alk_broadcast_set_window($1, 0) r`, [B])), /invalid_window/);
  await assert.rejects(as(OTHER, false, () => rpc(`select public.alk_broadcast_report($1) r`, [B])), /Permission required/);
});

await check('a ManyChat broadcast that targets two app broadcasts keeps each one’s own recipients', async () => {
  const B2 = uuid(60);
  await as(MANAGER, true, () => rpc(`select public.alk_broadcast_create($1,'سما-٢',null,null,$2,'{}',0) r`, [B2, [C[9]]]));
  await db.query(`insert into alk_broadcasts(id, workspace_id, tag_name, label, status, manychat_tag_id, tagged_at) values ($1, $2, 'BC-x-shared', 'مشترك', 'tagged', 888, now())
    on conflict (id) do update set status = 'tagged', manychat_tag_id = 888, tagged_at = now()`, [B2, uuid(900)]);
  const post = [{ post_id: 42, name: 'both', timestamp: Math.floor(Date.now() / 1000) - 60, content_holder: 'post20261015120000_000042', content_id: 9, tags: [777, 888], stats: { delivered: 0 } }];
  await rpc(`select public.alk_broadcast_posts_found($1, $2) n`, [[B, B2], JSON.stringify(post)]);
  assert.equal((await db.query(`select shared_with from alk_broadcast_posts where broadcast_id = $1 and post_id = 42`, [B])).rows[0].shared_with, 2);
  await db.query(`update alk_broadcast_posts set sync_state = 'sent' where post_id = 42`);
  await rpc(`select public.alk_broadcast_states_save($1, 42, 'sent', $2, null, true) s`, [B, JSON.stringify([{ contact_id: '101' }, { contact_id: '555' }])]);
  const kept = (await db.query(`select contact_id from alk_broadcast_contact_states where broadcast_id = $1 and post_id = 42`, [B])).rows.map((x) => x.contact_id);
  assert.deepEqual(kept, ['101']); // 555 belongs to neither list: not attributed
});

await check('first ingestion time is kept on re-read; history stays unknown', async () => {
  await db.query(`insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, sort_id, occurred_at, text_content, payload, first_observed_at)
    values ('1569714','101','old','message','in',0,now() - interval '30 days','قديم','{}', null)`);
  await db.query(`insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, sort_id, occurred_at, text_content, payload)
    values ('1569714','101','new','message','in',0,now(),'جديد','{}')`);
  const first = (await db.query(`select first_observed_at from alkhoyool_manychat_items where source_key = 'new'`)).rows[0].first_observed_at;
  await new Promise((r) => setTimeout(r, 20));
  await db.query(`insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, sort_id, occurred_at, text_content, payload)
    values ('1569714','101','new','message','in',0,now(),'جديد','{}') on conflict (account_id, contact_id, source_key) do update set text_content = excluded.text_content`);
  const again = (await db.query(`select first_observed_at from alkhoyool_manychat_items where source_key = 'new'`)).rows[0].first_observed_at;
  assert.equal(again.getTime(), first.getTime());
  assert.equal((await db.query(`select first_observed_at from alkhoyool_manychat_items where source_key = 'old'`)).rows[0].first_observed_at, null);
});

await check('watch tiers: silent app-created contacts every 4 hours, recently active ones every 30 minutes', async () => {
  await db.query(`insert into alk_manychat_watch(contact_id, reason, until, checked_at) values ('201', 'created_by_app', now() + interval '20 days', now() - interval '45 minutes'),
    ('202', 'created_by_app', now() + interval '20 days', now() - interval '45 minutes'), ('203', 'created_by_app', now() + interval '20 days', now() - interval '5 hours')`);
  await db.query(`insert into alkhoyool_manychat_items(account_id, contact_id, source_key, item_kind, direction, sort_id, occurred_at, text_content, payload)
    values ('1569714','202','w','message','in',0,now() - interval '1 day','مرحبا','{}')`);
  await db.query(`update alk_manychat_watch set checked_at = now() where contact_id = '106'`); // the activity re-read happened
  const due = (await db.query(`select contact_id from public.alk_manychat_watch_due(20)`)).rows.map((x) => x.contact_id);
  assert.ok(due.includes('202')); assert.ok(due.includes('203')); assert.ok(!due.includes('201')); assert.ok(!due.includes('106'));
});

await check('the list shows stored totals in the new shape', async () => {
  const list = (await as(MANAGER, true, () => rpc(`select public.alk_broadcasts_list() r`))).r;
  const row = list.find((b) => b.id === B);
  assert.equal(row.totals.tapped, 3); assert.equal(row.totals.sent, 7); assert.ok(row.manychat.posts.length >= 1);
});

console.log(`\n${results.length} broadcast reporting checks passed.`);
