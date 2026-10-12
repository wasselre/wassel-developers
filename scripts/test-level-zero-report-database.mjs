// Local PGlite checks for Level Zero phase 5: the manager board
// (alk_level_zero_report), quality reviews, the daily digest, the go-live
// escalation switch (log_only | live), readiness, and the phase 3/4 gap fixes
// (agents' own reservation drafts, record_save for non-owner Sales managers,
// switch to cash). Loads the real migrations in release order (Sales,
// Inventory, reservation documents, workspaces, Level Zero phases 0–5) with
// the real foundation record_save body; synthetic data only. Nothing is sent.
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
  '_alkhoyool_sales_schedules_service_rules.sql', '_alkhoyool_sales_duty_roster.sql',
  // The live escalation dedupe (lz_notify) and the overdue tick that visits only tasks still needing a reminder.
  '_alkhoyool_overdue_tick_speed.sql', '_alkhoyool_overdue_tick_pending_only.sql']) await load(suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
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

// ---------------------------------------------------------------- setup: people, shifts, capture
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.salma, role_ids: [await role('agent')] });
{
  // Working schedules (20261010200100) replace the shifts: the role defaults
  // give customer service Sun–Thu 08–16 (Ahmed) and the agents every evening
  // 16–22 (Yusuf); Nora and Salma are off duty, the manager is the backup.
  const always = { days: [0, 1, 2, 3, 4, 5, 6], start_time: '00:00', end_time: '24:00' };
  await cover('member_schedule_save', { user_id: U.nora, mode: 'off', ...always });
  await cover('member_schedule_save', { user_id: U.salma, mode: 'off', ...always });
  await cover('member_schedule_save', { user_id: U.manager, role_id: await role('customer_service'), level: 'backup', days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00' });
  await cover('member_schedule_save', { user_id: U.manager, role_id: await role('agent'), level: 'backup', ...always, start_time: '16:00', end_time: '22:00' });
}
await reset();
// These Phase 5 checks measure the Phase 0 targets: the service rules are
// switched off (their own board cards are tested in test-service-rules-database).
await q(`update alk_service_rules set enabled = false where workspace_id = $1`, [SALES]);
// Capture on since Sunday; the log is then rewritten to a synthetic history:
// on Sun 00:00, off Tue 00:00, on again Wed 00:00 (Riyadh).
await q(`update alk_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', $2::text)) where id=$1`, [SALES, riyadh('2026-01-04T00:00')]);
// config/sales-catalog.json is the catalog after every migration. This chain
// stops before 20261011093000_alkhoyool_manychat_signals, which appends two
// follow-up types (production keeps them last, the generator lists them earlier).
// Expect the config without the types it appends; a check below confirms the
// migration appends exactly what config.ts generates.
const CONFIG = JSON.parse(readFileSync('config/sales-catalog.json', 'utf8'));
const LATER_TYPES = JSON.parse(readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith('_alkhoyool_manychat_signals.sql')), 'utf8')
  .match(/\$types\$(\[[\s\S]*?\])\$types\$/)[1]);
const SEED = { ...CONFIG, followup_types: CONFIG.followup_types.filter((t) => !LATER_TYPES.some((l) => l.type === t.type)) };
const project = async (name) => insert('all_projects', { project_name: name });
const P1 = await project('Synthetic Project One');
let unitSeq = 0;
const unit = async (price = 1000000) => insert('units', { project_id: P1, unit_number: String(++unitSeq), total_price: price, unit_status: 'available' });
const TEMPLATE = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Synthetic reservation {{unit_number}}' }] }] };
const inv = async (user, action, u, tx, payload = {}) => asUser(user, () => scalar('select public.alkhoyool_inventory_action($1,$2,$3,$4)', [action, u, tx ?? null, JSON.stringify({ template_json: TEMPLATE, ...payload })]));
const future = (days) => new Date(Date.now() + days * DAY).toISOString();

// ---------------------------------------------------------------- the synthetic Monday (2026-01-05)
const C = {};
for (const [k, phone] of Object.entries({ missing: '0501100002', missed: '0501100003', abandoned: '0501100004', late: '0501100005', early: '0501100007',
  threadA: '0501200001', threadB: '0501200002', threadC: '0501200003', backlog: '0501200004' })) C[k] = await client(phone, { client_owner: U.yusuf });
const CALL = {};
CALL.answered = await call({ phone: '0501100001', status: 'completed', agent: U.ahmed, pickup: '2026-01-05T09:00:20', at: '2026-01-05T09:00' }); // new lead L2
CALL.missing = await call({ phone: '0501100002', status: 'completed', at: '2026-01-05T09:30' });
CALL.missed = await call({ phone: '0501100003', status: 'no_answer', at: '2026-01-05T10:00' });
CALL.callback = await call({ direction: 'outbound', phone: '0501100003', status: 'completed', agent: U.ahmed, pickup: '2026-01-05T10:10', at: '2026-01-05T10:10' });
CALL.abandoned = await call({ phone: '0501100004', status: 'abandoned', at: '2026-01-05T11:00' });
CALL.late = await call({ phone: '0501100005', status: 'completed', agent: U.yusuf, pickup: '2026-01-05T23:00', at: '2026-01-05T23:00' });
CALL.early = await call({ phone: '0501100007', status: 'no_answer', at: '2026-01-05T07:00' });
// The callback task for the 10:00 missed call is done.
const missedContact = await contactOf(CALL.missed);
await complete(missedContact.task_id, 'callback_reached', {}, riyadh('2026-01-05T10:11'));
// WhatsApp: thread A 10:00/10:02/10:04, reply 10:06 (late by one minute);
// thread B 11:00, reply 11:03; thread C 12:00, never answered; new lead L1
// 13:00, reply 13:04; new lead L3 14:00, never answered; a 06:00 backlog
// message answered 08:03 (due 08:05).
for (const [contact, phone] of [['900', '0501200001'], ['901', '0501200002'], ['902', '0501200003'], ['903', '0501300001'], ['904', '0501300003'], ['905', '0501200004']]) await mcContact(contact, phone);
await item('900', 'in', '2026-01-05T10:00'); await item('900', 'in', '2026-01-05T10:02'); await item('900', 'in', '2026-01-05T10:04'); await item('900', 'out', '2026-01-05T10:06');
await item('901', 'in', '2026-01-05T11:00'); await item('901', 'out', '2026-01-05T11:03');
await item('902', 'in', '2026-01-05T12:00');
await item('903', 'in', '2026-01-05T13:00'); await item('903', 'out', '2026-01-05T13:04');
await item('904', 'in', '2026-01-05T14:00');
await item('905', 'in', '2026-01-05T06:00'); await item('905', 'out', '2026-01-05T08:03');
// Synthetic capture history.
await q(`delete from alk_capture_log where workspace_id=$1`, [SALES]);
await q(`insert into alk_capture_log(workspace_id,enabled,at) values ($1,true,$2),($1,false,$3),($1,true,$4)`,
  [SALES, riyadh('2026-01-04T00:00'), riyadh('2026-01-06T00:00'), riyadh('2026-01-07T00:00')]);

await test('settings: escalation mode defaults to log_only; quality and digest are validated and kept when a screen omits them', async () => {
  const s = (await asUser(U.owner, () => scalar('select public.alk_coverage_workspace($1)', [SALES]))).settings;
  assert.equal(s.escalation.mode, 'log_only');
  assert.deepEqual(s.quality, { enabled: true, calls_per_week: 3, conversations_per_week: 3, weekday: 4, roles: ['agent', 'customer_service'] });
  assert.deepEqual(s.digest, { daily_enabled: true });
  await as(U.owner);
  await assert.rejects(cover('ops_settings_save', { quality: { weekday: 9 } }), /weekday must be 0/);
  await assert.rejects(cover('ops_settings_save', { quality: { roles: ['nobody'] } }), /Unknown quality role nobody/);
  await assert.rejects(cover('ops_settings_save', { quality: { calls_per_week: 21 } }), /between 0 and 20/);
  await assert.rejects(cover('ops_settings_save', { escalation: { mode: 'loud' } }), /log_only or live/);
  await cover('ops_settings_save', { quality: { calls_per_week: 2, conversations_per_week: 3, roles: ['customer_service', 'agent'], weekday: 4 } });
  const { quality: _q, digest: _d, ...rest } = s;
  const kept = await cover('ops_settings_save', { ...rest, escalation: { ...rest.escalation, mode: undefined } });
  assert.equal(kept.settings.quality.calls_per_week, 2, 'a payload without quality keeps it');
  assert.equal(kept.settings.escalation.mode, 'log_only', 'a payload without mode keeps it');
  await cover('ops_settings_save', { quality: { calls_per_week: 3, conversations_per_week: 3, roles: ['customer_service', 'agent'], weekday: 4 } });
  await reset();
  const cfg = await scalar('select alkhoyool_private.sales_config()');
  assert.equal(cfg.overdue_notify_enabled, true);
  assert.equal(cfg.overdue_max_per_tick, 100);
});

await test('answer rate: human-answered ÷ inbound in covered windows; outside-coverage calls excluded; callbacks never count as answered', async () => {
  const r = await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00');
  const c = r.calls;
  assert.equal(c.measured, true);
  assert.equal(c.total, 4, 'answered, missing evidence, missed, abandoned');
  assert.equal(c.human_answered, 1);
  assert.equal(c.missing_evidence, 1);
  assert.equal(c.missed, 1);
  assert.equal(c.abandoned, 1);
  assert.equal(Number(c.rate_pct), 25, 'the outbound callback does not count');
  assert.equal(c.outside_coverage, 2, '07:00 and 23:00');
  assert.equal(c.callbacks_done, 1);
  assert.equal(c.callbacks_pending, 1, 'the abandoned call still waits for its callback');
  assert.equal(c.target_pct, 95);
  assert.deepEqual(c.items.map((i) => i.kind).sort(), ['abandoned', 'missed', 'missing_evidence']);
  // Only customer service counted: the 23:00 call is outside either way; same rate.
  await as(U.owner);
  const s = (await scalar('select public.alk_coverage_workspace($1)', [SALES])).settings;
  await cover('ops_settings_save', { ...s, targets: { ...s.targets, call_answer_coverages: ['sales'] } });
  await reset();
  const salesOnly = (await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00')).calls;
  assert.equal(salesOnly.total, 0, 'no inbound call in the evening sales window was covered by sales-only');
  assert.equal(salesOnly.rate_pct, null, 'no calls → no rate (never 100%)');
  await as(U.owner);
  await cover('ops_settings_save', { ...s, targets: { ...s.targets, call_answer_coverages: ['customer_service', 'sales'] } });
});

await test('capture off for a range reports "not measured" (no data), never 100%; partial ranges are flagged', async () => {
  const off = await report(U.manager, '2026-01-06T00:00', '2026-01-07T00:00');
  assert.equal(off.capture.status, 'off');
  assert.equal(off.calls.measured, false);
  assert.equal(off.calls.rate_pct, null);
  assert.equal(off.messages.measured, false);
  assert.equal(off.messages.pct_on_time, null);
  assert.equal(off.speed_to_lead.measured, false);
  const before = await report(U.manager, '2025-12-20T00:00', '2025-12-21T00:00');
  assert.equal(before.capture.status, 'off', 'before capture ever started');
  const partial = await report(U.manager, '2026-01-05T00:00', '2026-01-08T00:00');
  assert.equal(partial.capture.status, 'partial');
  assert.equal(partial.capture.windows.length, 2);
  assert.equal(partial.calls.measured, true);
  // The settings trigger logs a switch.
  const n = await scalar('select count(*)::int from alk_capture_log where workspace_id=$1', [SALES]);
  await q(`update alk_workspaces set settings = jsonb_set(settings, '{capture,enabled}', 'false') where id=$1`, [SALES]);
  assert.equal(await scalar('select count(*)::int from alk_capture_log where workspace_id=$1', [SALES]), n + 1);
  assert.equal(await scalar('select enabled from alk_capture_log where workspace_id=$1 order by id desc limit 1', [SALES]), false);
  await q(`update alk_workspaces set settings = jsonb_set(settings, '{capture,enabled}', 'true') where id=$1`, [SALES]);
  await q(`delete from alk_capture_log where workspace_id=$1 and id > (select min(id)+2 from alk_capture_log where workspace_id=$1)`, [SALES]);
});

await test('message response: % within target, open / late lists, median minutes measured from the oldest unanswered message', async () => {
  const m = (await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00')).messages;
  assert.equal(m.total, 5, 'covered arrivals only (the 06:00 backlog is outside hours)');
  assert.equal(m.on_time, 2, 'B (3 min) and L1 (4 min)');
  assert.equal(m.late_responded, 1, 'thread A: three messages, one obligation, answered 6 minutes after the first');
  assert.equal(m.late_open, 2, 'C and L3');
  assert.equal(m.open, 0);
  assert.equal(Number(m.pct_on_time), 40);
  assert.equal(Number(m.median_minutes), 4, 'median of 6, 3 and 4');
  const a = m.items.find((i) => i.kind === 'late_responded');
  assert.equal(Number(a.minutes), 6, 'the clock starts at the oldest message (10:00), not the last (10:04)');
  assert.equal(m.items.filter((i) => i.kind === 'late_open').length, 2);
  // Outside-hours handling: the backlog answered 08:03 (due 08:05); the 07:00 callback was due 08:15.
  const o = (await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00')).outside_hours;
  assert.equal(o.backlog_total, 1);
  assert.equal(o.backlog_on_time, 1);
  assert.equal(o.callbacks_total, 1);
  assert.equal(o.callbacks_late, 1, 'still open after its deadline');
});

await test('speed to lead: first human contact − arrival for leads arriving in covered time; median and over-target list', async () => {
  const s = (await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00')).speed_to_lead;
  assert.equal(s.leads, 3, 'the answered call (09:00), WhatsApp L1 (13:00) and L3 (14:00)');
  assert.equal(s.contacted, 2);
  assert.equal(Number(s.median_minutes), 2.2, 'median of 0.3 (answered after 20 s) and 4');
  assert.equal(s.within_target, 2);
  assert.equal(s.over_target, 1);
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].first_contact_at, null, 'L3 was never contacted');
  assert.equal(s.target_minutes, 5);
});

await test('the invariant: active clients without a next action (target 0); a quality review task never counts as the next action', async () => {
  const r = await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00');
  assert.equal(r.invariant.target, 0);
  const stranded = await client('0501900001', { client_owner: U.nora });
  let inv = (await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00')).invariant;
  assert.ok(inv.items.some((i) => i.client_id === stranded));
  await scalar(`select alkhoyool_private.sales_task($1,'quality_review',now(),'q:test:stranded','{}')`, [stranded]);
  inv = (await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00')).invariant;
  assert.ok(inv.items.some((i) => i.client_id === stranded), 'still without a next action');
  const t = await scalar(`select alkhoyool_private.sales_task($1,'whatsapp_follow_up',now() + interval '1 day','q:test:real','{}')`, [stranded]);
  inv = (await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00')).invariant;
  assert.ok(!inv.items.some((i) => i.client_id === stranded));
  // Agents see their own clients only.
  const mine = (await report(U.nora, '2026-01-05T00:00', '2026-01-06T00:00')).invariant;
  assert.ok(mine.items.every((i) => i.owner?.id === U.nora));
  await q(`update records set data=data||'{"followup_status":"cancelled"}' where id=$1`, [t]);
});

await test('overdue work by assignee, age and escalation state; agents see their own only', async () => {
  const c = await client('0501900002', { client_owner: U.nora });
  const t = await scalar(`select alkhoyool_private.sales_task($1,'whatsapp_follow_up',now() - interval '5 hours','q:test:overdue','{"due_explicit":true}')`, [c]);
  assert.equal(alkhoyoolRep(await data(t)), U.nora);
  const r = await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00');
  const mine = r.overdue.items.find((i) => i.task_id === t);
  assert.equal(mine.state, 'escalated', 'five hours > overdue_escalate_minutes (240)');
  assert.ok(r.overdue.by_assignee.some((g) => g.user_id === U.nora && g.count >= 1));
  const nora = await report(U.nora, '2026-01-05T00:00', '2026-01-06T00:00');
  assert.ok(nora.overdue.items.length >= 1);
  assert.ok(nora.overdue.items.every((i) => i.assignee?.id === U.nora));
  assert.equal(nora.is_manager, false);
  assert.equal(nora.outbox, null, 'held customer messages are for managers');
  await q(`update records set data=data||'{"followup_status":"cancelled"}' where id=$1`, [t]);
});
function alkhoyoolRep(d) { return Array.isArray(d.sales_rep) ? d.sales_rep[0] : d.sales_rep; }

await test('connection health and held customer messages are on the board', async () => {
  await q(`insert into alk_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,dedupe_key,created_at)
    values($1,'outside_hours_ack','whatsapp','manychat:1569714','966501200004','outside_hours_ack','q:held:1',$2)`, [SALES, riyadh('2026-01-05T06:00')]);
  await q(`insert into system_alerts(kind,severity,detail) values('level_zero_channel:manychat_collector','warning','{}')`);
  const r = await report(U.manager, '2026-01-05T00:00', '2026-01-06T00:00');
  assert.equal(r.outbox.held, 1);
  assert.equal(r.outbox.by_kind.outside_hours_ack, 1);
  assert.ok(Array.isArray(r.health.channels));
  assert.ok(r.health.alerts.some((a) => a.kind === 'level_zero_channel:manychat_collector'));
  await assert.rejects(report(U.manager, '2026-01-05T00:00', '2026-04-30T00:00'), /at most 93 days/);
  await assert.rejects(report(U.outsider, '2026-01-05T00:00', '2026-01-06T00:00'), /Sales membership required/);
});

await test('log_only: escalations are logged and create no notification; live: they notify; a key logged earlier never bursts later', async () => {
  const before = await scalar(`select count(*)::int from notifications where kind in ('level_zero_late','level_zero_backup_warning','level_zero_digest')`);
  await tick('2026-01-05T12:06');
  const logged = await q(`select * from alk_escalation_log where kind='level_zero_late' order by id`);
  assert.ok(logged.length >= 1, 'thread C is late');
  assert.ok(logged.every((l) => l.mode === 'log_only' && !l.notified));
  assert.equal(await scalar(`select count(*)::int from notifications where kind in ('level_zero_late','level_zero_backup_warning','level_zero_digest')`), before, 'no notification rows');
  // Overdue escalation is logged too.
  const c = await client('0501900003', { client_owner: U.nora });
  const t = await scalar(`select alkhoyool_private.sales_task($1,'whatsapp_follow_up',$2,'q:test:overdue2','{"due_explicit":true}')`, [c, riyadh('2026-01-05T08:00')]);
  await tick('2026-01-05T12:30');
  assert.ok(await scalar(`select count(*)::int from alk_escalation_log where dedupe_key like 'overdue_supervisor:'||$1||':%'`, [t]) === 1);
  assert.equal(await scalar(`select count(*)::int from notifications where kind like 'level_zero_overdue%'`), 0);
  // Switch to live (manager setting, audited).
  await assert.rejects(asUser(U.nora, () => scalar(`select public.alk_level_zero_switches_save('{"escalation_mode":"live"}')`)), /required|denied|permission/i);
  const readiness = await asUser(U.owner, () => scalar(`select public.alk_level_zero_switches_save('{"escalation_mode":"live"}')`));
  assert.equal(readiness.escalation_mode, 'live');
  assert.equal(await scalar(`select count(*)::int from alk_access_audit where action='level_zero_switches_save'`), 1);
  await tick('2026-01-05T14:06');
  const live = await q(`select * from alk_escalation_log where kind='level_zero_late' and mode='live'`);
  assert.ok(live.length >= 1, 'L3 became late in live mode');
  assert.ok(live.every((l) => l.notified));
  assert.ok(await scalar(`select count(*)::int from notifications where kind='level_zero_late'`) >= 1, 'live mode notifies');
  assert.equal(await scalar(`select count(*)::int from notifications where dedupe_key like 'overdue_supervisor:'||$1||':%'`, [t]), 0, 'logged during log_only: no burst after the switch');
  await asUser(U.owner, () => scalar(`select public.alk_level_zero_switches_save('{"escalation_mode":"log_only"}')`));
  // The overdue switch: off → counted, nothing logged or notified.
  await asUser(U.owner, () => scalar(`select public.alk_level_zero_switches_save('{"overdue_notify_enabled":false}')`));
  const out = await tick('2026-01-05T15:00');
  assert.equal(out.overdue.enabled, false);
  await asUser(U.owner, () => scalar(`select public.alk_level_zero_switches_save('{"overdue_notify_enabled":true}')`));
  await q(`update records set data=data||'{"followup_status":"cancelled"}' where id=$1`, [t]);
});

await test('quality reviews: weekly generation for the supervisor is idempotent per employee-week; sampling, tasks and the review form', async () => {
  assert.equal((await tick('2026-01-07T09:00')).quality.skipped, 'not_the_review_day');
  assert.equal((await tick('2026-01-08T07:30')).quality.skipped, 'before_opening');
  const out = (await tick('2026-01-08T09:00')).quality;
  assert.equal(out.week_start, '2026-01-04');
  const weeks = await q(`select * from alk_quality_weeks order by employee_user_id`);
  assert.deepEqual(weeks.map((w) => who(w.employee_user_id)).sort(), ['ahmed', 'nora', 'salma', 'yusuf']);
  const ahmed = weeks.find((w) => w.employee_user_id === U.ahmed);
  assert.equal(ahmed.reviewer_user_id, U.manager, 'the supervisor (settings.escalation.supervisor_role)');
  assert.equal(ahmed.calls_found, 2, 'the answered call and his outbound callback');
  assert.equal(ahmed.conversations_found, 3, 'threads A, B and L1 (assigned to him, answered)');
  const assignments = await q(`select * from alk_quality_assignments where employee_user_id=$1 order by subject_at`, [U.ahmed]);
  assert.equal(assignments.length, 5);
  for (const a of assignments) {
    const t = await data(a.task_id);
    assert.equal(t.followup_type[0], 'quality_review');
    assert.equal(alkhoyoolRep(t), U.manager);
    assert.equal(t.client_id, a.client_id);
  }
  assert.equal(weeks.find((w) => w.employee_user_id === U.yusuf).calls_found, 1, 'Yusuf answered the 23:00 call');
  assert.equal(await scalar(`select count(*)::int from notifications where kind='level_zero_quality' and user_id=$1`, [U.manager]), 2, 'one per reviewed employee');
  // Idempotent: a later tick the same day (or week) adds nothing.
  await tick('2026-01-08T10:00');
  await tick('2026-01-08T16:30');
  assert.equal(await scalar(`select count(*)::int from alk_quality_assignments`), 6);
  assert.equal(await scalar(`select count(*)::int from alk_quality_weeks`), 4);
  // The queue (reviewer), then a review with a failed point needs corrections.
  const queue = await asUser(U.manager, () => scalar('select public.alk_quality_queue()'));
  assert.equal(queue.items.length, 6);
  const callItem = queue.items.find((i) => i.subject_kind === 'call' && i.employee.id === U.ahmed);
  assert.equal(callItem.subject.kind, 'call');
  const convItem = queue.items.find((i) => i.subject_kind === 'conversation');
  assert.ok(convItem.subject.messages.length >= 2, 'the conversation thread is shown');
  const scores = { identified_self_company: 'pass', answered_question: 'fail', accurate_information: 'pass', clear_next_step: 'na', accurate_record: 'pass' };
  await assert.rejects(asUser(U.manager, () => scalar('select public.alk_quality_review_save($1,$2,$3)', [callItem.assignment_id, JSON.stringify(scores), ''])), /corrections for every failed point/);
  await assert.rejects(asUser(U.manager, () => scalar('select public.alk_quality_review_save($1,$2,$3)', [callItem.assignment_id, JSON.stringify({ ...scores, extra: 'pass' }), 'x'])), /Unknown rubric point/);
  await assert.rejects(asUser(U.nora, () => scalar('select public.alk_quality_review_save($1,$2,$3)', [callItem.assignment_id, JSON.stringify(scores), 'x'])), /Only the reviewer or a manager/);
  const review = await asUser(U.manager, () => scalar('select public.alk_quality_review_save($1,$2,$3)', [callItem.assignment_id, JSON.stringify(scores), 'Answer the price question with the current list.']));
  assert.equal(review.status, 'open');
  const task = await data(callItem.task_id);
  assert.equal(task.followup_status, 'completed');
  assert.equal(task.call_result, 'review_completed');
  await assert.rejects(asUser(U.manager, () => scalar('select public.alk_quality_review_save($1,$2,$3)', [callItem.assignment_id, JSON.stringify(scores), 'again'])), /already been reviewed/);
  assert.equal(await scalar(`select count(*)::int from notifications where kind='level_zero_quality_review' and user_id=$1`, [U.ahmed]), 1);
  // The board: done vs required, open corrections.
  const qb = (await report(U.manager, '2026-01-04T00:00', '2026-01-11T00:00')).quality;
  assert.equal(qb.required, 6);
  assert.equal(qb.done, 1);
  assert.equal(qb.open_corrections, 1);
  assert.equal(qb.pending.length, 5);
});

await test('quality RLS: the employee sees and acknowledges their own reviews only; managers see all', async () => {
  // A second review about Yusuf (synthetic assignment).
  const c = await client('0501900004', { client_owner: U.yusuf });
  const contact = await scalar(`insert into alk_contacts(workspace_id,channel,direction,company_number,customer_phone,arrived_at,source_table,source_id,client_id,outcome,responded_by)
    values($1,'call','inbound','0110000000','966501900004',$2,'synthetic','q:yusuf',$3,'answered',$4) returning id`, [SALES, riyadh('2026-01-06T17:00'), c, U.yusuf]);
  const a = await scalar(`insert into alk_quality_assignments(workspace_id,employee_user_id,reviewer_user_id,week_start,subject_kind,subject_id,subject_at,client_id)
    values($1,$2,$3,'2026-01-04','call',$4,$5,$6) returning id`, [SALES, U.yusuf, U.manager, contact, riyadh('2026-01-06T17:00'), c]);
  const pass = { identified_self_company: 'pass', answered_question: 'pass', accurate_information: 'pass', clear_next_step: 'pass', accurate_record: 'pass' };
  await asUser(U.manager, () => scalar('select public.alk_quality_review_save($1,$2,null)', [a, JSON.stringify(pass)]));
  const seen = async (user) => asUser(user, async () => (await q('select employee_user_id from alk_quality_reviews')).map((r) => who(r.employee_user_id)).sort());
  assert.deepEqual(await seen(U.ahmed), ['ahmed']);
  assert.deepEqual(await seen(U.yusuf), ['yusuf']);
  assert.deepEqual(await seen(U.nora), []);
  assert.deepEqual(await seen(U.manager), ['ahmed', 'yusuf']);
  await assert.rejects(asUser(U.ahmed, () => q(`update alk_quality_reviews set status='acknowledged'`)), /permission denied/);
  const mine = await asUser(U.ahmed, () => scalar('select public.alk_quality_my_reviews()'));
  assert.equal(mine.length, 1);
  assert.match(mine[0].corrections, /price question/);
  await assert.rejects(asUser(U.nora, () => scalar('select public.alk_quality_review_acknowledge($1)', [mine[0].id])), /Only the reviewed employee/);
  const ack = await asUser(U.ahmed, () => scalar('select public.alk_quality_review_acknowledge($1)', [mine[0].id]));
  assert.equal(ack.status, 'acknowledged');
  assert.equal((await report(U.manager, '2026-01-04T00:00', '2026-01-11T00:00')).quality.open_corrections, 0);
  // Ahmed's own board shows his reviews only.
  const own = (await report(U.ahmed, '2026-01-04T00:00', '2026-01-11T00:00')).quality;
  assert.ok(own.pending.every((p) => p.employee.id === U.ahmed));
});

await test('daily digest: once per day after the first covered window, yesterday’s numbers; "No data — capture off" when not measured', async () => {
  const d0 = await scalar('select alkhoyool_private.lz_digest_tick($1)', [riyadh('2026-01-06T07:00')]);
  assert.equal(d0.skipped, 'before_opening', 'customer service opens at 08:00');
  const d1 = await scalar('select alkhoyool_private.lz_digest_tick($1)', [riyadh('2026-01-06T08:30')]);
  assert.equal(d1.sent, true);
  assert.equal((await scalar('select alkhoyool_private.lz_digest_tick($1)', [riyadh('2026-01-06T12:00')])).skipped, 'already_sent');
  const monday = (await q(`select * from notifications where kind='level_zero_daily_digest' and dedupe_key like '%:2026-01-05'`));
  assert.equal(monday.length, 1);
  assert.equal(monday[0].user_id, U.manager);
  assert.match(monday[0].body_en, /Answer rate: 25\.0%/);
  assert.match(monday[0].body_en, /Replies on time: 40\.0%/);
  await scalar('select alkhoyool_private.lz_digest_tick($1)', [riyadh('2026-01-07T08:30')]);
  const tuesday = (await q(`select * from notifications where kind='level_zero_daily_digest' and dedupe_key like '%:2026-01-06'`))[0];
  assert.match(tuesday.body_en, /Answer rate: No data — capture off/);
  assert.match(tuesday.body_ar, /لا توجد بيانات — التسجيل متوقف/);
  // The tick runs it too (and stays idempotent).
  await tick('2026-01-07T09:00');
  assert.equal(await scalar(`select count(*)::int from notifications where kind='level_zero_daily_digest' and dedupe_key like '%:2026-01-06'`), 1);
  // Earlier ticks this week sent Sunday's and Wednesday's: one per day, never twice.
  assert.deepEqual((await q(`select right(dedupe_key, 10) d from notifications where kind='level_zero_daily_digest' order by 1`)).map((r) => r.d), ['2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07']);
});

await test('readiness (manager only): what activation would touch, the switches and the tick schedule', async () => {
  await assert.rejects(asUser(U.nora, () => scalar('select public.alk_level_zero_readiness()')), /Sales manager access required/);
  await client('0501900009', { client_owner: U.nora }); // a historical client with no work
  const r = await asUser(U.manager, () => scalar('select public.alk_level_zero_readiness()'));
  assert.equal(r.escalation_mode, 'log_only');
  assert.equal(r.capture.enabled, true);
  assert.equal(r.tick.pg_cron_installed, false);
  assert.equal(r.tick.scheduled, false);
  assert.equal(r.backstop.enabled, true);
  assert.ok(r.backstop.clients > 0, 'historical clients without work');
  assert.equal(r.backstop.per_tick, 25);
  assert.ok(r.overdue.would_notify_assignee >= 1);
  assert.equal(r.shifts_without_primary, 0);
  assert.ok(r.held_outbox_total >= 1);
  assert.ok(r.escalations_logged >= 1);
  // A coverage role with hours but nobody holding it (20261010200100: schedules replace shifts).
  await as(U.owner);
  await access('role_save', { name_en: 'Unstaffed', name_ar: 'بلا موظفين', permissions: [] });
  await cover('role_schedule_save', { role_id: await scalar(`select id from alk_workspace_roles where workspace_id=$1 and name_en='Unstaffed'`, [SALES]),
    coverage: 'sales', level: 'primary', ranges: [{ days: [5], start_time: '10:00', end_time: '12:00' }] });
  await reset();
  assert.equal((await asUser(U.manager, () => scalar('select public.alk_level_zero_readiness()'))).shifts_without_primary, 1);
});

await test('reservations: an agent drafts (and prepares) for an own client but cannot confirm or cancel; other clients and other reps are refused', async () => {
  const mineC = await client('0501800001', { client_owner: U.salma, client_stage: 'زيارة' });
  const otherC = await client('0501800002', { client_owner: U.yusuf, client_stage: 'زيارة' });
  const u = await unit();
  assert.equal(await scalar(`select count(*)::int from alk_workspace_role_permissions where role_id=$1 and permission_key='reservations.manage'`, [await role('agent')]), 0, 'agents hold no reservations.manage');
  const tx = (await inv(U.salma, 'draft_reservation', u, null, { client_id: mineC, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma, payment_method: 'financing' })).transaction_id;
  assert.equal((await data(tx)).reservation_status, 'draft');
  assert.equal((await data(tx)).sales_rep, U.salma);
  await inv(U.salma, 'mark_reservation_sent', u, tx, { channel: 'whatsapp' });
  assert.ok((await data(tx)).sent_at);
  await assert.rejects(inv(U.salma, 'confirm_reservation', u, tx), /Approved administrator access required/);
  await assert.rejects(inv(U.salma, 'cancel_reservation', u, tx), /Approved administrator access required/);
  await assert.rejects(inv(U.salma, 'block', u, null, { notes: 'x' }), /Approved administrator access required/);
  const u2 = await unit();
  await assert.rejects(inv(U.salma, 'draft_reservation', u2, null, { client_id: otherC, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma }),
    /Approved administrator access required/, 'not her client');
  await assert.rejects(inv(U.salma, 'draft_reservation', u2, null, { client_id: mineC, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.yusuf }),
    /Approved administrator access required/, 'only as herself');
  // The reservation tool path: document generation for an own client.
  const u3 = await unit(900000);
  const gen = await asUser(U.salma, () => scalar('select public.alkhoyool_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), u3, JSON.stringify({
    client_id: mineC, sales_rep: U.salma, agreed_price: 900000, reservation_amount: 10000, payment_status: 'pending', reservation_days: 2,
    document_fields: { client_id_number: '1000000000', client_phone: '0501800001' } }), JSON.stringify(TEMPLATE)]));
  assert.ok(gen.transaction_id);
  const doc = await asUser(U.salma, () => scalar('select public.alkhoyool_reservation_document_read($1)', [gen.document_id]));
  assert.equal(doc.transaction_id, gen.transaction_id);
  await assert.rejects(asUser(U.nora, () => scalar('select public.alkhoyool_reservation_document_read($1)', [gen.document_id])), /not found/);
});

await test('record_save: a non-owner Sales manager drafts through the checked inventory action; other models and direct calls are unchanged', async () => {
  assert.equal(await scalar(`select count(*)::int from alk_system_owners where user_id=$1`, [U.manager]), 0);
  const c = await client('0501800003', { client_owner: U.yusuf, client_stage: 'زيارة' });
  const u = await unit();
  const tx = (await inv(U.manager, 'draft_reservation', u, null, { client_id: c, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.yusuf })).transaction_id;
  assert.equal((await data(tx)).reservation_status, 'draft');
  // Direct foundation saves stay administrator-only (any model, including reservations).
  const MC = await model('clients'), MR = await model('reservations'), MP = await model('our_projects');
  await assert.rejects(asUser(U.manager, () => scalar('select public.record_save($1,$2,$3)', [MC, crypto.randomUUID(), JSON.stringify({ client_name: 'x' })])), /Approved administrator access required/);
  await assert.rejects(asUser(U.manager, () => scalar('select public.record_save($1,$2,$3)', [MR, crypto.randomUUID(), JSON.stringify({ reservation_status: 'draft' })])), /Approved administrator access required/);
  // System owners keep the full foundation save.
  const id = crypto.randomUUID();
  await asUser(U.owner, () => scalar('select public.record_save($1,$2,$3)', [MP, id, JSON.stringify({ project_name: 'Synthetic' })]));
  assert.equal((await data(id)).project_name, 'Synthetic');
});

await test('switch to cash: the reservation becomes a cash purchase and the ownership-transfer checkpoint follows', async () => {
  const c = await client('0501800004', { client_owner: U.salma, client_stage: 'حجز' });
  const u = await unit();
  const tx = (await inv(U.manager, 'draft_reservation', u, null, { client_id: c, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma, payment_method: 'financing' })).transaction_id;
  const f = await insert('financing', { client_id: c, financing_status: 'valuation_below_price' });
  const cp = (await openOf(c)).find((t) => typeOf(t) === 'financing_follow_up');
  assert.ok(cp, 'a financing checkpoint');
  await complete(cp.id, 'valuation_below_price', { financing_next_step: 'switch_to_cash' });
  const r = await data(tx);
  assert.equal(r.payment_method, 'cash');
  assert.equal(r.payment_method_previous, 'financing');
  assert.equal(r.payment_method_rule, 'financing_next_step:switch_to_cash');
  assert.ok((await openOf(c)).some((t) => typeOf(t) === 'ownership_transfer_follow_up'));
  assert.equal(await scalar(`select count(*)::int from alkhoyool_inventory_events where transaction_id=$1 and action='set_payment_method'`, [tx]), 1);
  // Other bank: nothing changes.
  const c2 = await client('0501800005', { client_owner: U.salma, client_stage: 'حجز' });
  const tx2 = (await inv(U.manager, 'draft_reservation', await unit(), null, { client_id: c2, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma, payment_method: 'financing' })).transaction_id;
  await insert('financing', { client_id: c2, financing_status: 'rejected' });
  const cp2 = (await openOf(c2)).find((t) => typeOf(t) === 'financing_follow_up');
  await complete(cp2.id, 'financing_rejected', { financing_next_step: 'other_bank' });
  assert.equal((await data(tx2)).payment_method, 'financing');
  void f;
});

await test('indexes for the tick and report scans exist; the catalog seed is untouched', async () => {
  const idx = (await q(`select indexname from pg_indexes where schemaname='public'`)).map((r) => r.indexname);
  for (const name of ['alk_records_model_followup_status', 'alk_records_model_appointment_status', 'alk_records_model_client', 'alk_records_sales_event_key',
    'alk_contacts_range', 'alk_response_obligations_arrival', 'alk_customer_outbox_created']) assert.ok(idx.includes(name), name);
  assert.deepEqual(await scalar('select catalog from alk_sales_policy'), SEED);
});

await test('the follow-up types appended by the ManyChat signals migration are exactly what config.ts generates', async () => {
  assert.deepEqual(LATER_TYPES.map((t) => t.type), ['sales_request', 'maintenance_request']);
  for (const type of LATER_TYPES) assert.deepEqual(type, CONFIG.followup_types.find((t) => t.type === type.type), type.type);
  assert.deepEqual([...SEED.followup_types, ...LATER_TYPES].map((t) => t.type).sort(), CONFIG.followup_types.map((t) => t.type).sort(), 'no other type is missing');
});

console.log(`\n${passed} Level Zero phase 5 checks passed.`);
