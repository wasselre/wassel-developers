// Local PGlite checks for the Sales operating rules (owner decisions,
// 2026-10-10; migration 20261010200100): working schedules per role with
// per-person overrides driving who is on duty, the editable service rules and
// their due-time maths, the WhatsApp clock that starts when the customer asks
// for a salesperson, the Call-button tap and the first-call measurement, the
// held missed-call apology, routing by rule, personal numbers, and the
// cancelled / expired reservation follow-up. Loads the real migrations in
// release order (Sales, Inventory, reservation documents, workspaces, Level
// Zero phases 0–5, the catalog cleanup and this migration); synthetic data
// only. Nothing is sent: the apology is a held outbox row.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private; CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL DEFAULT '', name_en text NOT NULL DEFAULT '', email text UNIQUE,
  auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles, preferred_language text);
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, schema jsonb NOT NULL DEFAULT '{"sections":[]}', is_hardcoded boolean DEFAULT false);
CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), created_by_user_id uuid, version int DEFAULT 1);
ALTER TABLE records ENABLE ROW LEVEL SECURITY; ALTER TABLE models ENABLE ROW LEVEL SECURITY; ALTER TABLE users ENABLE ROW LEVEL SECURITY; ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON records, models, users, profiles TO authenticated;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT false $$;
CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
CREATE FUNCTION public.ksa_phone_canon(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN d = '' THEN NULL WHEN d ~ '^966' THEN d WHEN d ~ '^0' THEN '966' || substring(d from 2) WHEN length(d) = 9 THEN '966' || d ELSE d END
  FROM (SELECT CASE WHEN d0 ~ '^00' THEN substring(d0 from 3) ELSE d0 END AS d FROM (SELECT regexp_replace(coalesce(p, ''), '\\D', '', 'g') AS d0) z) y $$;
CREATE TABLE public.workflows(trigger_model_id uuid, is_active boolean); CREATE TABLE public.workflow_capture_models(model_id uuid, enabled boolean);
CREATE FUNCTION public.test_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.version := OLD.version + 1; RETURN NEW; END $$;
CREATE TRIGGER records_bump_version BEFORE UPDATE ON records FOR EACH ROW EXECUTE FUNCTION test_version();
CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, workspace text NOT NULL DEFAULT 'marketing'
  CHECK (workspace IN ('marketing','sales','system')), kind text NOT NULL, title_ar text NOT NULL, title_en text, body_ar text, body_en text, url text,
  read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), dedupe_key text);
CREATE UNIQUE INDEX notifications_dedupe_idx ON public.notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE SEQUENCE public.system_alerts_id_seq;
CREATE TABLE public.system_alerts(id bigint PRIMARY KEY DEFAULT nextval('system_alerts_id_seq'), kind text NOT NULL, severity text NOT NULL DEFAULT 'warning',
  detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz);
CREATE TABLE public.call_logs(id uuid PRIMARY KEY, workspace_id uuid, channel_id uuid NOT NULL, direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
  status text NOT NULL, caller_number text, callee_number text, contact_phone text, contact_id uuid, agent_user_id uuid, agent_name text, ai_agent_id uuid,
  pickup_time timestamptz, hangup_time timestamptz, duration_seconds integer, recording_url text, summary text, sentiment text, transcription jsonb,
  evaluation_criteria_result jsonb, raw_event jsonb NOT NULL DEFAULT '{}', creation_time timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), dtmf_digit text, dtmf_label text, provider text NOT NULL DEFAULT 'hatif');
CREATE TABLE public.push_outbox(id bigserial PRIMARY KEY, user_id uuid, kind text, title text, body text, url text, tag text, dedupe_key text);
CREATE UNIQUE INDEX push_outbox_dedupe ON public.push_outbox(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE public.push_builtin_settings(id int PRIMARY KEY CHECK (id = 1), whatsapp_inbound_enabled boolean DEFAULT false);
CREATE TABLE public.files(id uuid PRIMARY KEY, mime_type text, record_id uuid, uploaded_by_user_id uuid, storage_path text, storage_bucket text DEFAULT 'wassel-files');
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text, metadata jsonb);
CREATE TABLE public.wassel_documents(file_id uuid, content_json jsonb);
CREATE TABLE public.document_templates(id uuid, file_id uuid, model_id uuid, is_active boolean, template_key text);
-- Foundation save guards read by the real record_save body (shapes as in production).
CREATE TABLE public.record_save_blocks(record_id uuid PRIMARY KEY, model_id uuid, blocked_until timestamptz, reason text, created_by uuid, mode text);
CREATE TABLE public.session_save_blocks(session_id text PRIMARY KEY, mode text, blocked_until timestamptz);
-- Placeholder until the phase 5 migration installs the real foundation body.
CREATE FUNCTION alkhoyool_private.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL, p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END $$;
CREATE FUNCTION public.record_save(p_model_id uuid,p_id uuid,p_data jsonb,p_created_by uuid DEFAULT NULL,p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path TO pg_catalog,alkhoyool_private,pg_temp
AS $fn$ SELECT alkhoyool_private.record_save(p_model_id,p_id,p_data,p_created_by,p_expected_version); $fn$;
GRANT USAGE ON SCHEMA alkhoyool_private TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_save(uuid,uuid,jsonb,uuid,integer), alkhoyool_private.record_save(uuid,uuid,jsonb,uuid,integer) TO authenticated;
`);

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), ahmed: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6), salma: uuid(7) };
const who = (id) => Object.entries(U).find(([, v]) => v === id)?.[0] ?? id;
await db.exec(`INSERT INTO profiles VALUES ('${uuid(100)}', false);`);
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const file = (suffix) => readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith(suffix)), 'utf8');
const load = async (suffix) => {
  const sql = file(suffix);
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};
await load('_alkhoyool_sales_operating_model.sql');
await db.exec(`INSERT INTO models(name) VALUES('appointments'),('visits'),('offer_prices'),('reservations'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects')`);
await db.exec(`INSERT INTO models(name, schema) VALUES
  ('clients','{"sections":[{"id":"s","fields":[{"id":"stage","name":"client_stage","options":[]},{"id":"status","name":"client_status","options":[]}]}]}'),
  ('followups','{"sections":[{"id":"s","fields":[{"id":"result","name":"call_result","options":[{"id":"o1","value":"no_answer"}]},{"id":"type","name":"followup_type","options":[]}]}]}'),
  ('financing','{"sections":[{"id":"s","fields":[{"id":"fs","name":"financing_status","options":[{"id":"f1","value":"documents_required"},{"id":"f2","value":"completed"}]}]}]}'),
  ('units','{"sections":[{"id":"main","fields":[{"id":"status","name":"unit_status","type":"dropdown","options":[]}]}]}')`);
await load('_alkhoyool_inventory_commercial.sql');
for (const suffix of ['_alkhoyool_whatsapp_connection_structure.sql', '_alkhoyool_sales_process_stages.sql', '_alkhoyool_reservation_documents.sql',
  '_alkhoyool_reservation_entry_controls.sql', '_alkhoyool_manychat_read_mirror.sql', '_alkhoyool_manychat_client_links.sql', '_alkhoyool_manychat_replies.sql',
  '_alkhoyool_manychat_inbox.sql', '_alkhoyool_manychat_automatic_links.sql', '_alkhoyool_manychat_inbox_previews.sql', '_alkhoyool_manychat_cloud_collector.sql',
  '_alkhoyool_workspaces_access.sql']) await load(suffix);
await db.exec(`INSERT INTO alk_system_owners(user_id) VALUES('${U.owner}')`);
for (const suffix of ['_alkhoyool_manychat_notifications.sql', '_alkhoyool_sales_inventory_access.sql', '_alkhoyool_retire_legacy_access.sql',
  '_alkhoyool_level_zero_coverage.sql', '_alkhoyool_level_zero_response.sql', '_alkhoyool_level_zero_next_action.sql',
  '_alkhoyool_level_zero_journey.sql', '_alkhoyool_level_zero_monitoring.sql', '_alkhoyool_sales_remove_offers_and_payment_followup.sql',
  '_alkhoyool_sales_schedules_service_rules.sql', '_alkhoyool_sales_duty_roster.sql']) await load(suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
// The duty roster (20261010200200) is loaded too and moved the four rules to
// the shared hours and to duties. This suite keeps exercising the
// 20261010200100 rule logic with that migration's seed values (legacy
// 'role:' / 'on_duty' responsibles still validate and route as before); the
// duty-roster standards and routing: test-duty-roster-database.
await db.exec(`
  UPDATE alk_service_rules SET responsible = 'role:customer_service', hours = '[{"days":[0,1,2,3,4,5,6],"start":"08:00","end":"21:00"}]', sort = 1,
    label_en = 'Reply on the official WhatsApp', label_ar = 'الرد على واتساب الرسمي' WHERE what = 'message_reply';
  UPDATE alk_service_rules SET responsible = 'on_duty', sort = 2, label_en = 'First call to a new lead', label_ar = 'أول اتصال بالعميل الجديد', lead_markers = '{}' WHERE what = 'new_lead_first_call';
  UPDATE alk_service_rules SET responsible = 'on_duty', sort = 3, label_en = 'Call back a missed call', label_ar = 'معاودة الاتصال بالمكالمة الفائتة' WHERE what = 'missed_call_callback';
  UPDATE alk_service_rules SET responsible = 'role:customer_service', hours = '[{"days":[0,1,2,3,4],"start":"08:00","end":"16:00"}]', sort = 4,
    label_en = 'Inbound calls answered', label_ar = 'الرد على المكالمات الواردة' WHERE what = 'inbound_call_answer';
  DELETE FROM alk_service_rule_versions WHERE note LIKE 'Duty roster standards%';`);
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const SALES = await scalar(`select id from alk_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from alk_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.alk_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const cover = async (action, payload) => scalar('select public.alk_coverage_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
// Riyadh is UTC+3 all year. Synthetic past week: Sun 2026-01-04 … Sat 2026-01-10.
const riyadh = (local) => new Date(local + '+03:00').toISOString();
const DAY = 86400_000;
const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const insert = async (name, d, id = crypto.randomUUID(), created = null) => {
  await q('insert into records(id,model_id,data,created_at) values($1,$2,$3,coalesce($4::timestamptz, now()))', [id, await model(name), JSON.stringify(d), created]);
  return id;
};
// Existing clients were created long before the synthetic week (not new leads).
const OLD = '2025-12-01T09:00:00Z';
const client = async (phone, extra = {}) => insert('clients', { client_name: 'Synthetic ' + phone, phone_number: phone, initial_action: 'none', ...extra }, crypto.randomUUID(), OLD);
const tasksOf = async (cid) => q(`select r.id, r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1 order by r.created_at, r.id`, [cid]);
const openOf = async (cid) => (await tasksOf(cid)).filter((t) => ['open', 'in_progress'].includes(t.data.followup_status));
const typeOf = (t) => t.data.followup_type[0];
const complete = async (id, outcome, fields = {}, at = new Date().toISOString()) => q('update records set data=data||$2::jsonb where id=$1',
  [id, JSON.stringify({ actual_datetime: at, ...fields, call_result: outcome, followup_status: 'completed' })]);
const report = async (user, fromLocal, toLocal) => asUser(user, () => scalar('select public.alk_level_zero_report($1,$2)', [riyadh(fromLocal), riyadh(toLocal)]));
const reportAt = async (fromLocal, toLocal, nowLocal) => scalar('select alkhoyool_private.lz_report($1,$2,$3,null,true,$4)', [SALES, riyadh(fromLocal), riyadh(toLocal), riyadh(nowLocal)]);
const tick = async (local) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.alk_ops_tick($1)', [riyadh(local)]); } finally { await reset(); } };

// ManyChat mirror and call fixtures (as in test-response-database).
let seq = 0;
const HUMAN = { kind: 'text', bot: false, senderSource: { user_id: '77' }, authorLabel: 'Synthetic agent' };
const wa = (phone) => phone.replace(/^0/, '966');
const mcContact = async (contact, phone) => q(`insert into alkhoyool_manychat_contacts(account_id,contact_id,display_name,phone,whatsapp_id) values('1569714',$1,'Synthetic',$2,$3)
  on conflict do nothing`, [contact, phone, wa(phone)]);
const item = async (contact, direction, local, payload, text = 'Synthetic message') => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'message',$3,0,$4,$5,$6,$7,$8)`,
    [contact, 'key' + seq, 'event' + seq, direction, seq, riyadh(local), text, JSON.stringify(payload ?? (direction === 'out' ? HUMAN : { kind: 'text' }))]);
};
const call = async (fields) => {
  const id = crypto.randomUUID();
  await q(`insert into call_logs(id,channel_id,direction,status,caller_number,callee_number,contact_phone,agent_user_id,agent_name,pickup_time,creation_time,provider)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'maqsam')`, [id, uuid(900), fields.direction ?? 'inbound', fields.status, fields.direction === 'outbound' ? '0110000000' : fields.phone,
    fields.direction === 'outbound' ? fields.phone : '0110000000', fields.phone, fields.agent ?? null, fields.agent ? who(fields.agent) : null,
    fields.pickup ? riyadh(fields.pickup) : null, riyadh(fields.at)]);
  return id;
};
const contactOf = async (callId) => (await q(`select * from alk_contacts where source_table='call_logs' and source_id=$1`, [callId]))[0];

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ') ?? ''); process.exit(1); }
}

const name = (id) => (id ? who(id) : null);
const iso = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());
const onShift = async (coverage, local) => (await q('select * from alkhoyool_private.ws_on_shift($1,$2,$3)', [SALES, coverage, riyadh(local)]))
  .map((r) => (r.covering_for ? `${who(r.user_id)}(${r.level}, for ${who(r.covering_for)})` : r.level === 'backup' ? `${who(r.user_id)}(backup)` : who(r.user_id)));
const rule = async (what) => scalar('select alkhoyool_private.sr_rule($1,$2)', [SALES, what]);
const due = async (what, local) => {
  const r = (await q('select * from alkhoyool_private.sr_due($1, alkhoyool_private.sr_rule($1,$2), $3)', [SALES, what, riyadh(local)]))[0];
  return { scheduled: iso(r.scheduled_at), due: iso(r.due_at), inside: r.inside };
};
const saveRule = async (user, patch) => {
  const current = (await scalar('select to_jsonb(r) from alk_service_rules r where workspace_id=$1 and key=$2', [SALES, patch.key])) ?? {};
  return asUser(user, () => cover('service_rule_save', { ...current, ...patch }));
};
const rejects = async (promise, pattern) => { await assert.rejects(promise, pattern); await reset(); };
const obligationOf = async (phone) => (await q(`select * from alk_response_obligations where customer_phone=$1 order by created_at desc limit 1`, [wa(phone)]))[0];
const systemItem = async (contact, local, model, type = 'tag_added') => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'system',$3,0,null,$4,$5,'',$6)`,
    [contact, 'key' + seq, 'event' + seq, seq, riyadh(local), JSON.stringify({ sourceEventType: type, model })]);
};
const BOT = { kind: 'text' }; // a flow / automation message (no person behind it)
const future = (days) => new Date(Date.now() + days * DAY).toISOString();

// ---------------------------------------------------------------- setup: people (roles only — no shifts)
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.salma, role_ids: [await role('agent')] });
await reset();
// Capture on since well before the synthetic week (Sun 2027-01-03 … Sat 2027-01-09).
await q(`update alk_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-12-01T00:00:00Z'::text)) where id=$1`, [SALES]);
await q(`update alk_capture_log set at = '2026-12-01T00:00:00Z' where workspace_id=$1`, [SALES]);

await test('seed: roles carry coverage and a default week; the four service rules exactly as decided; shifts are history and cannot be saved', async () => {
  const cov = await q(`select r.key, c.coverage, c.level from alk_role_coverage c join alk_workspace_roles r on r.id=c.role_id where c.workspace_id=$1 order by r.key`, [SALES]);
  assert.deepEqual(cov.map((x) => [x.key, x.coverage, x.level]), [['agent', 'sales', 'primary'], ['customer_service', 'customer_service', 'primary'], ['manager', 'none', 'backup']]);
  const sched = await q(`select r.key, s.days, s.start_time::text st, s.end_time::text et from alk_role_schedules s join alk_workspace_roles r on r.id=s.role_id where s.workspace_id=$1 order by s.sort`, [SALES]);
  assert.deepEqual(sched.map((x) => [x.key, x.days.join(''), x.st, x.et]), [['customer_service', '01234', '08:00:00', '16:00:00'], ['agent', '0123456', '16:00:00', '22:00:00']]);
  const rules = await q(`select * from alk_service_rules where workspace_id=$1 order by sort`, [SALES]);
  assert.deepEqual(rules.map((r) => [r.key, r.what, r.channel, r.target_minutes, r.target_pct, r.responsible, r.clock_start, r.done_by, r.outside.mode, r.enabled]), [
    ['official_whatsapp_reply', 'message_reply', 'whatsapp', 5, 95, 'role:customer_service', 'salesperson_requested', 'human_reply', 'next_open', true],
    ['new_lead_first_call', 'new_lead_first_call', 'call', 5, 95, 'on_duty', 'lead_arrival', 'call_tap', 'window', true],
    ['missed_call_callback', 'missed_call_callback', 'call', 5, 95, 'on_duty', 'missed_call', 'call_tap', 'window', true],
    ['inbound_calls_answered', 'inbound_call_answer', 'call', null, 95, 'role:customer_service', 'call_arrival', 'human_answer', 'not_measured', true]]);
  assert.deepEqual(rules[0].hours, [{ days: [0, 1, 2, 3, 4, 5, 6], start: '08:00', end: '21:00' }]);
  assert.deepEqual(rules[0].outside, { mode: 'next_open', after_open_minutes: 15 });
  assert.deepEqual(rules[1].hours, [{ days: [0, 1, 2, 3, 4], start: '08:00', end: '22:00' }, { days: [5, 6], start: '16:00', end: '22:00' }]);
  assert.deepEqual(rules[1].outside, { mode: 'window', not_before: '12:00', due_by: '13:00', after_open_minutes: 5 });
  assert.deepEqual(rules[2].hours, rules[1].hours);
  assert.equal(rules[2].apology.enabled, true);
  assert.match(rules[2].apology.message_ar, /نعتذر/);
  assert.deepEqual(rules[3].hours, [{ days: [0, 1, 2, 3, 4], start: '08:00', end: '16:00' }]);
  // The salesperson-request signal is not configured yet: first-message fallback.
  assert.deepEqual(rules[0].clock_signal, { kind: 'tag', value: '', event_type: 'tag_added', field: '', human_session_hours: 24 });
  assert.equal(await scalar('select alkhoyool_private.sr_signal_configured($1)', [JSON.stringify(rules[0])]), false);
  assert.equal(await scalar('select count(*)::int from alk_service_rule_versions'), 1);
  // Shifts stay as history; saving one is refused with directions.
  assert.equal(await scalar('select count(*)::int from alk_shifts'), 2);
  await rejects(asUser(U.owner, () => cover('shift_save', { coverage: 'sales', name_en: 'X', days: [5], start_time: '09:00', end_time: '12:00' })), /replaced by working schedules/);
});

await test('schedules drive who is on duty: role defaults, a person’s own hours, another role on certain days, dated overrides, time off, holidays and absences', async () => {
  // Defaults only: customer service Sun–Thu 08–16, the agents every evening.
  assert.deepEqual(await onShift('customer_service', '2027-01-03T10:00'), ['ahmed']);
  assert.deepEqual(await onShift('sales', '2027-01-03T17:00'), ['yusuf', 'nora', 'salma']);
  assert.deepEqual(await onShift(null, '2027-01-08T10:00'), [], 'Friday morning: nobody');
  await as(U.owner);
  const sid = async (user, extra) => cover('member_schedule_save', { user_id: user, days: [0, 1, 2, 3, 4, 5, 6], start_time: '00:00', end_time: '24:00', ...extra });
  // Nora works her own hours Sun–Wed 14:00–20:00 (replaces the agent evenings).
  await sid(U.nora, { days: [0, 1, 2, 3], start_time: '14:00', end_time: '20:00', note: 'Afternoons' });
  // Yusuf (a salesperson) covers customer service on Thursdays 08–16, and is off on Fridays.
  await sid(U.yusuf, { role_id: await role('customer_service'), days: [4], start_time: '08:00', end_time: '16:00' });
  await sid(U.yusuf, { mode: 'off', days: [5] });
  // Salma works 10–14 on Tuesday 5 January only (a dated override for that day).
  await sid(U.salma, { days: [2], start_time: '10:00', end_time: '14:00', valid_from: '2027-01-05', valid_to: '2027-01-05' });
  // The manager is the backup: customer service in its hours, the agents in theirs.
  await sid(U.manager, { role_id: await role('customer_service'), level: 'backup', days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00' });
  await sid(U.manager, { role_id: await role('agent'), level: 'backup', start_time: '16:00', end_time: '22:00' });
  await rejects(cover('member_schedule_save', { user_id: U.outsider, days: [1], start_time: '08:00', end_time: '09:00' }), /active member/);
  await as(U.owner);
  await rejects(cover('member_schedule_save', { user_id: U.nora, mode: 'off', role_id: await role('agent'), days: [1], start_time: '08:00', end_time: '09:00' }), /not a role/);
  await as(U.owner);
  await rejects(cover('member_schedule_save', { user_id: U.nora, days: [1], start_time: '18:00', end_time: '09:00' }), /check constraint/);
  await reset();

  assert.deepEqual(await onShift('customer_service', '2027-01-03T10:00'), ['ahmed', 'manager(backup)']);
  assert.deepEqual(await onShift(null, '2027-01-03T15:00'), ['ahmed', 'nora', 'manager(backup)'], 'Nora from 14:00 on her own hours');
  assert.deepEqual(await onShift('sales', '2027-01-03T17:00'), ['yusuf', 'nora', 'salma', 'manager(backup)']);
  assert.deepEqual(await onShift('sales', '2027-01-03T21:00'), ['yusuf', 'salma', 'manager(backup)'], 'Nora’s own hours end at 20:00');
  assert.deepEqual(await onShift('customer_service', '2027-01-07T10:00'), ['ahmed', 'yusuf', 'manager(backup)'], 'Yusuf covers customer service on Thursday');
  assert.deepEqual(await onShift('customer_service', '2027-01-06T10:00'), ['ahmed', 'manager(backup)']);
  assert.deepEqual(await onShift('sales', '2027-01-07T17:00'), ['yusuf', 'salma', 'manager(backup)'], 'Thursday is not one of Nora’s days');
  assert.deepEqual(await onShift('sales', '2027-01-05T11:00'), ['salma'], 'Salma’s dated hours');
  assert.deepEqual(await onShift('sales', '2027-01-05T17:00'), ['yusuf', 'nora', 'manager(backup)'], 'the dated row replaces her evening that day');
  assert.deepEqual(await onShift('sales', '2027-01-06T17:00'), ['yusuf', 'nora', 'salma', 'manager(backup)']);
  assert.deepEqual(await onShift('sales', '2027-01-08T17:00'), ['salma', 'manager(backup)'], 'Yusuf is off on Friday');
  assert.equal(await scalar('select alkhoyool_private.ws_covered($1,$2,$3)', [SALES, 'sales', riyadh('2027-01-05T11:00')]), true, 'a personal window adds coverage');
  // The person's own windows are their planned-work time.
  const nora = await q(`select starts_at, ends_at from alkhoyool_private.sales_windows($1,$2,null,$3,$4) order by 1`, [SALES, U.nora, riyadh('2027-01-03T00:00'), riyadh('2027-01-04T00:00')]);
  assert.deepEqual(nora.map((w) => [iso(w.starts_at), iso(w.ends_at)]), [[riyadh('2027-01-03T14:00'), riyadh('2027-01-03T20:00')]]);
  assert.equal(iso(await scalar('select alkhoyool_private.sales_next_open($1,$2,null,$3)', [SALES, U.nora, riyadh('2027-01-07T10:00')])), riyadh('2027-01-10T14:00'));

  // Holidays and absences keep working.
  await as(U.owner);
  await cover('closure_save', { label: 'Synthetic holiday', kind: 'holiday', starts_on: '2027-01-04' });
  await cover('absence_save', { user_id: U.ahmed, starts_at: riyadh('2027-01-06T00:00'), ends_at: riyadh('2027-01-07T00:00'), cover_user_id: U.salma });
  await reset();
  assert.deepEqual(await onShift(null, '2027-01-04T10:00'), [], 'holiday');
  assert.deepEqual(await onShift(null, '2027-01-04T17:00'), []);
  assert.equal(await scalar('select alkhoyool_private.ws_covered($1,null,$2)', [SALES, riyadh('2027-01-04T17:00')]), false);
  assert.deepEqual(await onShift('customer_service', '2027-01-06T10:00'), ['salma(primary, for ahmed)', 'manager(backup)'], 'absence cover');

  // The settings screen shows the week: covered windows and who is on duty.
  const cfg = await asUser(U.owner, () => scalar('select public.alk_coverage_workspace($1)', [SALES]));
  assert.equal(cfg.roles.find((r) => r.key === 'customer_service').coverage, 'customer_service');
  assert.equal(cfg.roles.find((r) => r.key === 'agent').holders, 3);
  assert.equal(cfg.member_schedules.length, 6);
  assert.ok(Array.isArray(cfg.duty) && Array.isArray(cfg.role_hours) && Array.isArray(cfg.week));
  assert.equal(cfg.legacy_shifts.length, 2);
  await rejects(asUser(U.yusuf, () => scalar('select public.alk_coverage_workspace($1)', [SALES])), /settings access required/);
  // Permissions: schedules need workspace.capacity.manage.
  await rejects(asUser(U.yusuf, () => cover('member_schedule_save', { user_id: U.yusuf, days: [1], start_time: '08:00', end_time: '09:00' })), /workspace.capacity.manage/);
  // A role's default week is saved with its coverage and level, replacing its ranges.
  await asUser(U.owner, () => cover('role_schedule_save', { role_id: cfg.roles.find((r) => r.key === 'manager').role_id, coverage: 'none', level: 'backup', ranges: [] }));
  assert.equal(await scalar(`select count(*)::int from alk_access_audit where action in ('member_schedule_save','role_schedule_save')`), 7);
});

await test('due-time maths of each rule: new-lead first call and missed-call window outside hours, WhatsApp 22:00 → 08:15, covered minutes inside, holidays', async () => {
  const W = (scheduled, d, inside) => ({ scheduled: riyadh(scheduled), due: riyadh(d), inside });
  // First call to a new lead: the four owner examples.
  assert.deepEqual(await due('new_lead_first_call', '2027-01-03T02:00'), W('2027-01-03T12:00', '2027-01-03T13:00', false), 'Sun 02:00 → Sun 12:00–13:00');
  assert.deepEqual(await due('new_lead_first_call', '2027-01-07T23:00'), W('2027-01-08T16:00', '2027-01-08T16:05', false), 'Thu 23:00 → Fri 16:05');
  assert.deepEqual(await due('new_lead_first_call', '2027-01-08T10:00'), W('2027-01-08T16:00', '2027-01-08T16:05', false), 'Fri 10:00 → Fri 16:05');
  assert.deepEqual(await due('new_lead_first_call', '2027-01-03T07:30'), W('2027-01-03T12:00', '2027-01-03T13:00', false), 'Sun 07:30 → Sun 12:00–13:00');
  // Inside the hours: 5 minutes of the rule's hours.
  assert.deepEqual(await due('new_lead_first_call', '2027-01-03T10:00'), W('2027-01-03T10:00', '2027-01-03T10:05', true));
  assert.deepEqual(await due('new_lead_first_call', '2027-01-07T21:58'), W('2027-01-07T21:58', '2027-01-08T16:03', true), 'the deadline pauses outside the hours');
  // Missed-call callback: the same window rule.
  assert.deepEqual(await due('missed_call_callback', '2027-01-08T10:00'), W('2027-01-08T16:00', '2027-01-08T16:05', false));
  assert.deepEqual(await due('missed_call_callback', '2027-01-03T02:00'), W('2027-01-03T12:00', '2027-01-03T13:00', false));
  // Official WhatsApp: every day 08–21; outside, due 15 minutes after the next opening.
  assert.deepEqual(await due('message_reply', '2027-01-09T22:00'), W('2027-01-10T08:00', '2027-01-10T08:15', false), 'Sat 22:00 → Sun 08:15');
  assert.deepEqual(await due('message_reply', '2027-01-08T10:00'), W('2027-01-08T10:00', '2027-01-08T10:05', true), 'Friday morning is inside the WhatsApp hours');
  assert.deepEqual(await due('message_reply', '2027-01-05T20:58'), W('2027-01-05T20:58', '2027-01-06T08:03', true));
  // The Monday holiday closes the rules' hours too.
  assert.deepEqual(await due('message_reply', '2027-01-04T10:00'), W('2027-01-05T08:00', '2027-01-05T08:15', false));
  assert.deepEqual(await due('new_lead_first_call', '2027-01-04T10:00'), W('2027-01-05T12:00', '2027-01-05T13:00', false));
  // Inbound answers: a rate, no deadline; outside its hours not measured.
  assert.deepEqual(await due('inbound_call_answer', '2027-01-03T10:00'), { scheduled: riyadh('2027-01-03T10:00'), due: null, inside: true });
  assert.equal((await due('inbound_call_answer', '2027-01-03T17:00')).inside, false);
});

await test('rule edits change due times with no code change; saves are validated, versioned, audited and need workspace.settings.manage', async () => {
  const versions = await scalar('select count(*)::int from alk_service_rule_versions');
  await saveRule(U.owner, { key: 'new_lead_first_call', outside: { mode: 'window', not_before: '13:00', due_by: '14:00', after_open_minutes: 5 }, note: 'Later window' });
  assert.deepEqual(await due('new_lead_first_call', '2027-01-03T02:00'), { scheduled: riyadh('2027-01-03T13:00'), due: riyadh('2027-01-03T14:00'), inside: false });
  await saveRule(U.owner, { key: 'official_whatsapp_reply', hours: [{ days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '21:00' }], target_minutes: 10 });
  assert.deepEqual(await due('message_reply', '2027-01-09T22:00'), { scheduled: riyadh('2027-01-10T09:00'), due: riyadh('2027-01-10T09:15'), inside: false });
  assert.equal((await due('message_reply', '2027-01-08T10:00')).due, riyadh('2027-01-08T10:10'));
  // Back to the owner's values.
  await saveRule(U.owner, { key: 'new_lead_first_call', outside: { mode: 'window', not_before: '12:00', due_by: '13:00', after_open_minutes: 5 } });
  await saveRule(U.owner, { key: 'official_whatsapp_reply', hours: [{ days: [0, 1, 2, 3, 4, 5, 6], start: '08:00', end: '21:00' }], target_minutes: 5 });
  assert.equal(await scalar('select count(*)::int from alk_service_rule_versions'), versions + 4);
  assert.equal(await scalar(`select note from alk_service_rule_versions order by id desc offset 3 limit 1`), 'Later window');
  assert.equal(await scalar(`select count(*)::int from alk_access_audit where action='service_rule_save'`), 4);
  // Validation.
  await rejects(saveRule(U.owner, { key: 'new_lead_first_call', hours: [{ days: [0], start: '18:00', end: '09:00' }] }), /start before its end/);
  await rejects(saveRule(U.owner, { key: 'new_lead_first_call', responsible: 'role:nobody' }), /responsible must be a duty/);
  await rejects(saveRule(U.owner, { key: 'new_lead_first_call', apology: { enabled: true, message_ar: 'x' } }), /only the missed-call rule/);
  await rejects(saveRule(U.owner, { key: 'inbound_calls_answered', outside: { mode: 'next_open' } }), /outside hours must be not_measured/);
  await rejects(saveRule(U.owner, { key: 'official_whatsapp_reply', clock_signal: { kind: 'event' } }), /name the ManyChat event type/);
  await rejects(saveRule(U.owner, { key: 'missed_call_callback', official_numbers: ['12345'] }), /not a valid KSA number/);
  await rejects(saveRule(U.owner, { key: 'second_whatsapp', label_en: 'Second', label_ar: 'ثاني', what: 'message_reply', hours: [{ days: [1], start: '08:00', end: '09:00' }],
    target_minutes: 5, responsible: 'on_duty', clock_start: 'first_message' }), /Another enabled rule already covers/);
  await rejects(saveRule(U.yusuf, { key: 'new_lead_first_call', target_minutes: 30 }), /workspace.settings.manage/);
  assert.equal((await rule('new_lead_first_call')).target_minutes, 5);
});

const intake = async (event, local, extra = {}) => scalar('select alkhoyool_private.sales_intake($1,$2,$3)', [event, 'lead_form', JSON.stringify({ phone: extra.phone, at: riyadh(local), name: 'Lead ' + event, ...extra })]);
let leadPhone = 0;
const nextPhone = () => '05077' + String(++leadPhone).padStart(5, '0');

await test('a new lead’s first call is timed by its rule: outside hours not before 12:00 (no morning calls), due by 13:00 or 5 minutes after opening; inside within 5 minutes', async () => {
  const night = await intake('lead:thu-night', '2027-01-07T23:00', { phone: nextPhone() });
  const [t1] = await openOf(night);
  assert.equal(typeOf(t1), 'appointment_booking_call');
  assert.equal(iso(t1.data.scheduled_datetime), riyadh('2027-01-08T16:00'));
  assert.equal(iso(t1.data.service_due_at), riyadh('2027-01-08T16:05'));
  assert.equal(t1.data.service_rule, 'new_lead_first_call');
  assert.equal(t1.data.service_inside_hours, false);
  assert.equal(iso(t1.data.service_arrived_at), riyadh('2027-01-07T23:00'));
  assert.equal(name(t1.data.sales_rep), 'salma', 'whoever is on duty then (Yusuf is off on Friday)');

  const early = await intake('lead:sun-early', '2027-01-03T02:00', { phone: nextPhone() });
  const [t2] = await openOf(early);
  assert.equal(iso(t2.data.scheduled_datetime), riyadh('2027-01-03T12:00'), 'never before 12:00');
  assert.equal(iso(t2.data.service_due_at), riyadh('2027-01-03T13:00'));
  assert.equal(name(t2.data.sales_rep), 'ahmed', 'customer service is on duty at 12:00');
  assert.equal((await data(early)).client_owner ?? null, null, 'customer service never becomes the owner');

  const day = await intake('lead:sun-day', '2027-01-03T10:00', { phone: nextPhone() });
  const [t3] = await openOf(day);
  assert.equal(iso(t3.data.scheduled_datetime), riyadh('2027-01-03T10:00'));
  assert.equal(iso(t3.data.service_due_at), riyadh('2027-01-03T10:05'));
  assert.equal(t3.data.service_inside_hours, true);

  // A time a person chose is kept as it is.
  const chosen = await insert('clients', { client_name: 'Chosen time', phone_number: nextPhone(), initial_action: 'scheduled_call', initial_action_at: riyadh('2027-01-03T09:00') });
  const [t4] = await openOf(chosen);
  assert.equal(iso(t4.data.scheduled_datetime), riyadh('2027-01-03T09:00'));
  assert.equal(t4.data.service_rule, undefined);
});

await test('missed calls: callback timed by its rule, an apology WhatsApp held in the outbox on every missed call (never sent); personal numbers are not captured', async () => {
  // A new number at night: the new client's first call is the callback.
  const p1 = nextPhone();
  const c1 = await call({ status: 'missed', phone: p1, at: '2027-01-07T23:00' });
  const x1 = await contactOf(c1);
  assert.equal(x1.outcome, 'missed');
  const [cb1] = await openOf(x1.client_id);
  assert.equal(typeOf(cb1), 'appointment_booking_call');
  assert.equal(cb1.data.service_what, 'missed_call_callback');
  assert.equal(iso(cb1.data.scheduled_datetime), riyadh('2027-01-08T16:00'));
  assert.equal(iso(cb1.data.callback_due_at), riyadh('2027-01-08T16:05'));
  assert.equal(iso(x1.detail.callback_due_at), riyadh('2027-01-08T16:05'));
  // A known client in the hours: a callback task due 5 minutes later.
  const known = await client(nextPhone(), { client_owner: U.yusuf });
  const knownPhone = (await data(known)).phone_number;
  const c2 = await call({ status: 'missed', phone: knownPhone, at: '2027-01-03T10:00' });
  const x2 = await contactOf(c2);
  const [cb2] = await openOf(known);
  assert.equal(typeOf(cb2), 'missed_call_callback');
  assert.equal(iso(cb2.data.scheduled_datetime), riyadh('2027-01-03T10:00'));
  assert.equal(iso(cb2.data.service_due_at), riyadh('2027-01-03T10:05'));
  assert.equal(cb2.id, x2.task_id);
  // One held apology per missed call, with the rule's messages; nothing has a sent state.
  const held = await q(`select * from alk_customer_outbox where kind='missed_call_apology' order by created_at`);
  assert.equal(held.length, 2);
  assert.ok(held.every((h) => h.status === 'held_capability_off'));
  assert.equal(held[1].customer_phone, wa(knownPhone));
  assert.match(held[1].payload.message_ar, /نعتذر/);
  assert.equal(held[1].template, 'missed_call_apology');
  await q(`update call_logs set status='no-answer' where id=$1`, [c2]);
  assert.equal(await scalar(`select count(*)::int from alk_customer_outbox where kind='missed_call_apology'`), 2, 'idempotent');
  await assert.rejects(q(`update alk_customer_outbox set status='sent' where id=$1`, [held[0].id]), /check constraint/);
  // Switching the apology off on the rule stops new rows.
  await saveRule(U.owner, { key: 'missed_call_callback', apology: { ...(await rule('missed_call_callback')).apology, enabled: false } });
  await call({ status: 'missed', phone: nextPhone(), at: '2027-01-03T10:30' });
  assert.equal(await scalar(`select count(*)::int from alk_customer_outbox where kind='missed_call_apology'`), 2);
  await saveRule(U.owner, { key: 'missed_call_callback', apology: { ...(await rule('missed_call_callback')).apology, enabled: true } });

  // F. A member's personal / work number: stored only (validated), never captured.
  await asUser(U.owner, () => cover('member_profile_save', { user_id: U.nora, work_whatsapp: '055 123 4567' }));
  assert.equal(await scalar('select work_whatsapp from alk_member_profiles where user_id=$1', [U.nora]), '966551234567');
  await rejects(asUser(U.owner, () => cover('member_profile_save', { user_id: U.nora, work_whatsapp: '0112345678' })), /Saudi mobile/);
  await rejects(asUser(U.yusuf, () => cover('member_profile_save', { user_id: U.yusuf, work_whatsapp: '0551234560' })), /workspace.members.manage/);
  const cfg = await asUser(U.owner, () => scalar('select public.alk_coverage_workspace($1)', [SALES]));
  assert.deepEqual(cfg.member_profiles, [{ user_id: U.nora, work_whatsapp: '966551234567' }]);
  const personal = crypto.randomUUID();
  await q(`insert into call_logs(id,channel_id,direction,status,caller_number,callee_number,contact_phone,creation_time,provider) values($1,$2,'inbound','missed',$3,'0551234567',$3,$4,'maqsam')`,
    [personal, uuid(900), nextPhone(), riyadh('2027-01-03T11:00')]);
  assert.equal(await contactOf(personal), undefined, 'a call to a personal number is not captured');
});

await test('WhatsApp: the clock starts when the customer asks for a salesperson (configured tag); first-message fallback until the signal is seen; bot replies never satisfy; customer service is responsible in the rule’s hours', async () => {
  // Not configured: the first message starts the clock, flagged as the fallback.
  await mcContact('201', '0508000201');
  await item('201', 'in', '2027-01-03T10:00');
  let o = await obligationOf('0508000201');
  assert.equal(o.clock_basis, 'first_message_fallback');
  assert.equal(iso(o.clock_started_at), riyadh('2027-01-03T10:00'));
  assert.equal(iso(o.due_at), riyadh('2027-01-03T10:05'));
  assert.equal(o.rule_key, 'official_whatsapp_reply');
  assert.equal(name(o.assigned_user_id), 'ahmed');
  // At 17:00 customer service is off its own schedule but the rule's hours (08–21) make it responsible.
  await mcContact('202', '0508000202');
  await item('202', 'in', '2027-01-03T17:00');
  o = await obligationOf('0508000202');
  assert.equal(name(o.assigned_user_id), 'ahmed', 'customer service, not the evening salesperson');
  assert.equal(o.outside_hours, false);
  assert.equal(o.coverage, 'customer_service');
  // The escalation tick keeps the eligible holder (no "shift change" reassignment).
  await db.exec('SET ROLE service_role');
  await scalar('select alkhoyool_private.response_tick($1)', [riyadh('2027-01-03T17:02')]);
  await reset();
  assert.equal(name((await obligationOf('0508000202')).assigned_user_id), 'ahmed');

  // Configure the signal: the tag the ManyChat flow adds when the customer asks for a salesperson.
  await saveRule(U.owner, { key: 'official_whatsapp_reply', clock_signal: { kind: 'tag', value: 'Sales request', human_session_hours: 24 } });
  assert.equal((await rule('message_reply')).signal_seen_at, null);
  await mcContact('203', '0508000203');
  await item('203', 'in', '2027-01-03T10:30');
  assert.equal((await obligationOf('0508000203')).clock_basis, 'first_message_fallback', 'configured but not seen yet: still the fallback');
  // The first matching tag event marks the signal as present (by name or by ID).
  await systemItem('203', '2027-01-03T10:31', { tag_id: 55, tag_name: 'Sales request' });
  assert.equal(iso((await rule('message_reply')).signal_seen_at), riyadh('2027-01-03T10:31'));
  assert.equal((await obligationOf('0508000203')).events.at(-1).event, 'salesperson_requested', 'a running obligation is only annotated');
  // Another tag does not count.
  await mcContact('204', '0508000204');
  await systemItem('204', '2027-01-03T10:32', { tag_id: 56, tag_name: 'Newsletter' });
  assert.equal(await scalar(`select count(*)::int from alk_response_signals where customer_phone=$1`, [wa('0508000204')]), 0);

  // Now a message in a bot conversation waits for the request.
  await mcContact('205', '0508000205');
  await item('205', 'in', '2027-01-03T11:00');
  assert.equal(await obligationOf('0508000205'), undefined, 'no obligation while the bot handles it');
  const waiting = (await q(`select * from alk_contacts where customer_phone=$1`, [wa('0508000205')]))[0];
  assert.equal(waiting.detail.awaiting_signal, true);
  await item('205', 'out', '2027-01-03T11:01', BOT, 'Automated menu');
  await systemItem('205', '2027-01-03T11:04', { tag: { id: 55, name: 'Sales request' } });
  o = await obligationOf('0508000205');
  assert.equal(o.clock_basis, 'salesperson_requested');
  assert.equal(iso(o.first_arrival_at), riyadh('2027-01-03T11:00'));
  assert.equal(iso(o.clock_started_at), riyadh('2027-01-03T11:04'));
  assert.equal(iso(o.due_at), riyadh('2027-01-03T11:09'));
  assert.deepEqual(o.source_ids, [waiting.id]);
  // A bot message never satisfies it; a person's reply does.
  await item('205', 'out', '2027-01-03T11:06', BOT, 'Automated follow-up');
  assert.equal((await obligationOf('0508000205')).status, 'open');
  await item('205', 'out', '2027-01-03T11:08');
  o = await obligationOf('0508000205');
  assert.equal(o.status, 'responded');
  assert.equal(iso(o.responded_at), riyadh('2027-01-03T11:08'));
  // In a conversation a person is already having, the next message starts the clock at once.
  await item('205', 'in', '2027-01-03T13:00');
  o = await obligationOf('0508000205');
  assert.equal(o.clock_basis, 'human_conversation');
  assert.equal(iso(o.clock_started_at), riyadh('2027-01-03T13:00'));
  // The request captured just before the message: the clock starts at the request.
  await mcContact('206', '0508000206');
  await systemItem('206', '2027-01-03T12:00', { tag_name: 'sales REQUEST' });
  assert.equal(await scalar(`select count(*)::int from alk_response_signals where customer_phone=$1 and consumed_at is null`, [wa('0508000206')]), 1);
  await item('206', 'in', '2027-01-03T12:02');
  o = await obligationOf('0508000206');
  assert.equal(o.clock_basis, 'salesperson_requested');
  assert.equal(iso(o.clock_started_at), riyadh('2027-01-03T12:00'));
  assert.equal(iso(o.due_at), riyadh('2027-01-03T12:05'));
  assert.equal(await scalar(`select count(*)::int from alk_response_signals where customer_phone=$1 and consumed_at is not null and obligation_id=$2`, [wa('0508000206'), o.id]), 1);
  // A request outside the WhatsApp hours: due 15 minutes after the next opening.
  await mcContact('207', '0508000207');
  await item('207', 'in', '2027-01-09T21:58');
  await systemItem('207', '2027-01-09T22:00', { tag_name: 'Sales request' });
  o = await obligationOf('0508000207');
  assert.equal(o.outside_hours, true);
  assert.equal(iso(o.due_at), riyadh('2027-01-10T08:15'), 'Sat 22:00 → Sun 08:15');
});

const tap = async (user, task) => asUser(user, () => scalar('select public.alk_followup_call_tap($1)', [task]));

await test('the Call-button tap is logged on the task: assignee (or a manager) only, first tap kept, every tap listed, server time, closed tasks unchanged', async () => {
  const cid = await scalar(`select client_id from alk_sales_interactions where event_key='lead:sun-day'`);
  const [task] = await openOf(cid);
  assert.equal(name(task.data.sales_rep), 'ahmed');
  await rejects(tap(U.nora, task.id), /Only the person assigned/);
  await rejects(tap(U.outsider, task.id), /Sales membership required/);
  await rejects(tap(U.ahmed, crypto.randomUUID()), /Unknown task/);
  const before = Date.now();
  const first = await tap(U.ahmed, task.id);
  assert.equal(first.logged, true);
  assert.equal(first.taps, 1);
  const startedAt = Date.parse(first.call_started_at);
  assert.ok(startedAt >= before - 2000 && startedAt <= Date.now() + 2000, 'server time');
  // A double tap is the same tap.
  assert.deepEqual(await tap(U.ahmed, task.id), { logged: false, reason: 'repeat', call_started_at: first.call_started_at, taps: 1 });
  // A later tap is listed; the first stays.
  await q(`update records set data = jsonb_set(data, '{call_taps,0,at}', to_jsonb(now() - interval '5 minutes')) where id=$1`, [task.id]);
  const second = await tap(U.ahmed, task.id);
  assert.equal(second.logged, true);
  assert.equal(second.taps, 2);
  assert.equal(second.call_started_at, first.call_started_at);
  const d = await data(task.id);
  assert.equal(d.call_started_by, U.ahmed);
  assert.deepEqual(d.call_taps.map((x) => x.by), [U.ahmed, U.ahmed]);
  // Those who manage Sales may log it too; a completed task is left as it is.
  assert.equal((await tap(U.owner, task.id)).logged, true);
  await complete(task.id, 'no_answer', {}, riyadh('2027-01-03T10:20'));
  const closed = await tap(U.ahmed, task.id);
  assert.equal(closed.logged, false);
  assert.equal(closed.reason, 'task_closed');
  assert.equal((await data(task.id)).call_taps.length, 3);
});

await test('board: first call to a new lead measured from the tap (result time when there is none, flagged), inside/outside split, misses per person; capture off = no data', async () => {
  // Three leads on Tuesday 5 January (08–22): tapped in time, never tapped but completed late, and a night lead tapped after 12:00.
  const a = await intake('lead:tue-a', '2027-01-05T09:00', { phone: nextPhone() });
  const b = await intake('lead:tue-b', '2027-01-05T09:10', { phone: nextPhone() });
  const c = await intake('lead:tue-night', '2027-01-05T01:00', { phone: nextPhone() });
  const [ta] = await openOf(a); const [tb] = await openOf(b); const [tc] = await openOf(c);
  assert.equal(iso(tc.data.scheduled_datetime), riyadh('2027-01-05T12:00'));
  await q(`update records set data = data || $2::jsonb where id=$1`, [ta.id, JSON.stringify({ call_started_at: riyadh('2027-01-05T09:03') })]);
  await complete(tb.id, 'interested', {}, riyadh('2027-01-05T09:30'));
  await q(`update records set data = data || $2::jsonb where id=$1`, [tc.id, JSON.stringify({ call_started_at: riyadh('2027-01-05T12:40') })]);
  const r = await reportAt('2027-01-05T00:00', '2027-01-06T00:00', '2027-01-05T23:00');
  const card = r.service_rules.find((x) => x.key === 'new_lead_first_call');
  assert.equal(card.measured, true);
  assert.equal(card.total, 3);
  assert.equal(card.on_time, 2);
  assert.equal(card.late, 1);
  assert.equal(card.pct_on_time, 66.7);
  assert.equal(card.meets, false);
  assert.deepEqual(card.basis, { tap: 2, result_time: 1 });
  assert.deepEqual([card.inside.total, card.inside.on_time, card.outside.total, card.outside.on_time], [2, 1, 1, 1]);
  const late = card.items.find((i) => i.result === 'late');
  assert.equal(late.basis, 'result_time');
  assert.equal(iso(late.due_at), riyadh('2027-01-05T09:15'));
  assert.ok(card.by_person.some((p) => p.misses === 1));
  // Capture off for the range: no data, never 0% or 100%.
  const off = await reportAt('2026-06-01T00:00', '2026-06-02T00:00', '2026-06-01T23:00');
  for (const x of off.service_rules) { assert.equal(x.measured, false); assert.equal(x.pct_on_time, null); assert.equal(x.meets, null); }
});

await test('board: inbound calls answered counted only in customer-service hours; missed-call callbacks measured from the tap; WhatsApp replies with the clock basis', async () => {
  const known = await client(nextPhone(), { client_owner: U.yusuf });
  const ph = (await data(known)).phone_number;
  await call({ status: 'completed', phone: nextPhone(), at: '2027-01-05T10:00', pickup: '2027-01-05T10:00', agent: U.ahmed });
  const missed = await call({ status: 'missed', phone: ph, at: '2027-01-05T11:00' });
  await call({ status: 'missed', phone: nextPhone(), at: '2027-01-05T18:00' });
  const r0 = await reportAt('2027-01-05T00:00', '2027-01-06T00:00', '2027-01-05T23:00');
  const answer = r0.service_rules.find((x) => x.key === 'inbound_calls_answered');
  assert.equal(answer.total, 2, 'the 18:00 call is outside customer-service hours');
  assert.equal(answer.answered, 1);
  assert.equal(answer.pct_on_time, 50);
  assert.equal(answer.outside.total, 1);
  assert.equal(answer.outside.excluded, true);
  // Callbacks: the 11:00 one tapped at 11:03 (on time), the 18:00 one never called back (late).
  const cb = (await contactOf(missed)).task_id;
  await q(`update records set data = data || $2::jsonb where id=$1`, [cb, JSON.stringify({ call_started_at: riyadh('2027-01-05T11:03') })]);
  const r = await reportAt('2027-01-05T00:00', '2027-01-06T00:00', '2027-01-05T23:00');
  const callbacks = r.service_rules.find((x) => x.key === 'missed_call_callback');
  assert.equal(callbacks.total, 2);
  assert.equal(callbacks.on_time, 1);
  assert.equal(callbacks.late, 1);
  assert.equal(callbacks.basis.tap, 1);
  assert.equal(callbacks.apologies_held, 2);
  // WhatsApp on Sunday: the fallback obligations are flagged; the request-based ones are not.
  const s = await reportAt('2027-01-03T00:00', '2027-01-04T00:00', '2027-01-03T23:00');
  const wa1 = s.service_rules.find((x) => x.key === 'official_whatsapp_reply');
  assert.equal(wa1.basis.first_message_fallback, 3);
  assert.equal(wa1.basis.salesperson_requested, 2);
  assert.equal(wa1.basis.human_conversation, 1);
  assert.equal(wa1.signal.configured, true);
  assert.ok(wa1.signal.seen_at);
  assert.ok(wa1.by_person.find((p) => p.user_id === U.ahmed));
  // The Phase 5 cards are still in the report.
  assert.ok(r.calls && r.messages && r.speed_to_lead && r.invariant);
});

const inventoryOn = () => db.exec("select set_config('alkhoyool.inventory_action','on',false)");
const inventoryOff = () => db.exec("select set_config('alkhoyool.inventory_action','off',false)");
const dueAfter = async (days, user) => iso(await scalar('select alkhoyool_private.sales_due($1,$2,now(),$3)', [SALES, JSON.stringify({ delay: { value: days, unit: 'days' } }), user]));

await test('reservation cancelled or expired: the client stays in the reservation stage as «حجز ملغي» / «حجز منتهي»; the owner gets the cancelled-reservation follow-up the next day; no after-visit call', async () => {
  const c = await client(nextPhone(), { client_owner: U.yusuf, client_stage: 'حجز', client_status: 'تم تأكيد الحجز' });
  await inventoryOn();
  const res = await insert('reservations', { client_id: c, reservation_status: 'confirmed', expires_at: future(10) });
  assert.deepEqual((await openOf(c)).map(typeOf), ['reservation_document_follow_up'], 'confirmed without a payment method');
  await q(`update records set data = data || '{"reservation_status":"cancelled"}'::jsonb where id=$1`, [res]);
  await inventoryOff();
  const cd = await data(c);
  assert.equal(cd.client_stage, 'حجز', 'the stage never moves back');
  assert.equal(cd.client_status, 'حجز ملغي');
  const open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['cancelled_reservation_follow_up'], 'the document checkpoint is superseded');
  const t = open[0];
  assert.equal(t.data.next_action_rule, 'milestone:reservation_closed:closed');
  assert.equal(name(t.data.sales_rep), 'yusuf');
  assert.equal(iso(t.data.scheduled_datetime), await dueAfter(1, U.yusuf), 'the next day at the contact time, inside the owner’s schedule');
  assert.equal(t.data.reservation_id, res);
  assert.equal((await tasksOf(c)).filter((x) => typeOf(x) === 'follow_up_call_after_visit').length, 0, 'no after-visit call');

  // Expired: «حجز منتهي». A client already in financing keeps the financing stage; its checkpoint ends.
  const c2 = await client(nextPhone(), { client_owner: U.nora, client_stage: 'تمويل', client_status: 'البنك' });
  await scalar('select alkhoyool_private.sales_task($1,$2,$3,$4)', [c2, 'financing_follow_up', future(2), 'synthetic:financing:' + c2]);
  await inventoryOn();
  await insert('reservations', { client_id: c2, reservation_status: 'expired', expires_at: future(-1) });
  await inventoryOff();
  assert.equal((await data(c2)).client_stage, 'تمويل');
  assert.equal((await data(c2)).client_status, 'حجز منتهي');
  assert.deepEqual((await openOf(c2)).map(typeOf), ['cancelled_reservation_follow_up']);
});

await test('cancelled-reservation follow-up outcomes: wants another unit (the reservation tool records it), interested later → WhatsApp +2 days, not interested → Lost with a reason, no answer ×3 → WhatsApp, contact later', async () => {
  const make = async (owner = U.yusuf) => {
    const c = await client(nextPhone(), { client_owner: owner, client_stage: 'حجز', client_status: 'تم تأكيد الحجز' });
    await inventoryOn();
    await insert('reservations', { client_id: c, reservation_status: 'cancelled', expires_at: future(5) });
    await inventoryOff();
    const [t] = await openOf(c);
    assert.equal(typeOf(t), 'cancelled_reservation_follow_up');
    return { c, t };
  };
  // Wants another unit: a new draft opened from the task completes it and waits for that reservation.
  const a = await make();
  await inventoryOn();
  const draft = await insert('reservations', { client_id: a.c, reservation_status: 'draft', source_followup_id: a.t.id, expires_at: future(5) });
  await inventoryOff();
  const done = await data(a.t.id);
  assert.equal(done.followup_status, 'completed');
  assert.equal(done.call_result, 'wants_another_unit');
  assert.equal(done.reservation_id, draft);
  assert.deepEqual((await openOf(a.c)).map(typeOf), ['reservation_document_follow_up']);
  assert.equal((await data(a.c)).client_stage, 'حجز', 'a new request does not move the stage back');
  // Interested later → WhatsApp follow-up after two days.
  const b = await make();
  await complete(b.t.id, 'interested_later');
  const [wa2] = await openOf(b.c);
  assert.equal(typeOf(wa2), 'whatsapp_follow_up');
  assert.equal(iso(wa2.data.scheduled_datetime), await dueAfter(2, U.yusuf));
  // Not interested → Lost; a lost reason is required.
  const n = await make();
  await assert.rejects(complete(n.t.id, 'not_interested', { outcome_notes: 'Bought elsewhere' }), /lost_reason/);
  await complete(n.t.id, 'not_interested', { outcome_notes: 'Bought elsewhere', lost_reason: 'competitor' });
  assert.equal((await data(n.c)).client_stage, 'خاسر');
  assert.equal((await openOf(n.c)).length, 0);
  // No answer: retried the next day, up to three times, then WhatsApp.
  const x = await make();
  let current = x.t;
  for (let i = 1; i <= 3; i += 1) {
    await complete(current.id, 'no_answer');
    [current] = await openOf(x.c);
    if (i < 3) { assert.equal(typeOf(current), 'cancelled_reservation_follow_up'); assert.equal(current.data.followup_number, i + 1); }
  }
  assert.equal(typeOf(current), 'whatsapp_follow_up', 'after three unanswered calls');
  // Contact later: the same follow-up on the chosen date.
  const l = await make();
  await complete(l.t.id, 'recontact_later', { reschedule_contact_date: riyadh('2027-02-01T11:00') });
  const [later] = await openOf(l.c);
  assert.equal(typeOf(later), 'cancelled_reservation_follow_up');
  assert.equal(iso(later.data.scheduled_datetime), riyadh('2027-02-01T11:00'));
});

await test('catalog: the type, stages, milestone and task type are in the live catalog (validated, versioned); the edit is idempotent and keeps other live edits', async () => {
  const cat = await scalar('select catalog from alk_sales_policy');
  const seed = JSON.parse(readFileSync('config/sales-catalog.json', 'utf8'));
  assert.deepEqual(cat.followup_types.find((t) => t.type === 'cancelled_reservation_follow_up'), seed.followup_types.find((t) => t.type === 'cancelled_reservation_follow_up'),
    'the live type is exactly what config.ts generates');
  assert.deepEqual(cat.milestones.reservation_closed.creates, seed.milestones.reservation_closed.creates);
  assert.deepEqual(cat.milestones.reservation_closed.supersedes, seed.milestones.reservation_closed.supersedes);
  assert.ok(cat.stages.find((s) => s.value === 'حجز').followup_types.includes('cancelled_reservation_follow_up'));
  assert.ok(!JSON.stringify(cat.milestones.reservation_closed).includes('follow_up_call_after_visit'));
  assert.deepEqual(await scalar('select alkhoyool_private.sales_catalog_validate(catalog) from alk_sales_policy'), []);
  assert.equal(await scalar(`select count(*)::int from alk_sales_policy_versions where note like '%20261010200100%'`), 1);
  assert.deepEqual(await q(`select tt.active, array_agg(r.key order by r.key) roles from alk_task_types tt join alk_task_type_roles ttr on ttr.task_type_id=tt.id
    join alk_workspace_roles r on r.id=ttr.role_id where tt.workspace_id=$1 and tt.key='cancelled_reservation_follow_up' group by tt.active`, [SALES]), [{ active: true, roles: ['agent', 'manager'] }]);
  const fn = (c) => scalar('select alkhoyool_private.sales_catalog_with_cancelled_followup($1)', [JSON.stringify(c)]);
  assert.deepEqual(await fn(cat), cat, 'idempotent');
  const older = structuredClone(cat);
  older.followup_types = older.followup_types.filter((t) => t.type !== 'cancelled_reservation_follow_up');
  older.milestones.reservation_closed = { label_en: 'Closed', label_ar: 'إغلاق', supersedes: ['reservation_document_follow_up'], creates: [{ type: 'follow_up_call_after_visit', key: 'closed', delay_days: 1 }] };
  const fixed = await fn(older);
  assert.deepEqual(fixed.milestones.reservation_closed.creates, [{ type: 'cancelled_reservation_follow_up', key: 'closed', delay: { value: 1, unit: 'days' } }], 'the after-visit call gives way');
  assert.ok(fixed.followup_types.some((t) => t.type === 'cancelled_reservation_follow_up'));
  const custom = structuredClone(older);
  custom.milestones.reservation_closed.creates = [{ type: 'appointment_booking_call', delay_days: 2 }];
  assert.deepEqual((await fn(custom)).milestones.reservation_closed.creates, [{ type: 'appointment_booking_call', delay_days: 2 }], 'a live custom task is kept');
  // Statuses and outcomes in the models' options.
  const opts = async (m, f) => (await scalar(`select schema from models where name=$1`, [m])).sections[0].fields.find((x) => x.name === f).options.map((o) => o.value);
  assert.ok((await opts('clients', 'client_status')).includes('حجز ملغي'));
  assert.ok((await opts('clients', 'client_status')).includes('حجز منتهي'));
  assert.ok((await opts('followups', 'call_result')).includes('wants_another_unit'));
  assert.ok((await opts('followups', 'followup_type')).includes('cancelled_reservation_follow_up'));
});

await test('routing by rule: a role-responsible rule hands new-lead first calls to that role; readiness reports schedules and rules', async () => {
  await saveRule(U.owner, { key: 'new_lead_first_call', responsible: 'role:customer_service' });
  const c = await intake('lead:routed', '2027-01-03T17:00', { phone: nextPhone() });
  const [t] = await openOf(c);
  assert.equal(name(t.data.sales_rep), 'ahmed', 'customer service, although the evening agents are on duty');
  assert.equal(t.data.routing_reason, 'service_rule_role:customer_service');
  assert.equal(await scalar('select agent_id from alk_sales_allocations where task_id=$1', [t.id]), U.ahmed);
  await saveRule(U.owner, { key: 'new_lead_first_call', responsible: 'on_duty' });
  const r = await asUser(U.owner, () => scalar('select public.alk_level_zero_readiness()'));
  assert.deepEqual(r.shifts.map((s) => [s.coverage, s.members]).sort(), [['customer_service', 1], ['sales', 3]]);
  assert.equal(r.shifts_without_primary, 0);
  assert.equal(r.service_rules.length, 4);
  assert.equal(r.service_rules[0].signal.configured, true);
  assert.ok(r.service_rules[0].signal.seen_at);
  assert.equal(r.service_rules[0].responsible_staffed, true);
  assert.ok(r.held_outbox.missed_call_apology >= 2);
  // A coverage role with hours but nobody holding it is flagged.
  await asUser(U.owner, () => access('role_save', { name_en: 'Night desk', name_ar: 'مكتب ليلي', permissions: [] }));
  const night = await scalar(`select id from alk_workspace_roles where workspace_id=$1 and name_en='Night desk'`, [SALES]);
  await asUser(U.owner, () => cover('role_schedule_save', { role_id: night, coverage: 'customer_service', level: 'primary', ranges: [{ days: [5, 6], start_time: '10:00', end_time: '12:00' }] }));
  assert.equal((await asUser(U.owner, () => scalar('select public.alk_level_zero_readiness()'))).shifts_without_primary, 1);
});

console.log(`\n${passed} service-rule checks passed.`);
