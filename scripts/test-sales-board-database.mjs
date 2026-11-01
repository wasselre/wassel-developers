// Local PGlite checks for the manager board (docs/sales/manager-board.md): alarms opening and
// closing themselves, escalation, answers behind their setting, scope, targets, the pipeline and
// "No data". Loads the real Sales, workspace and Level Zero migrations and the board's own files;
// the few later helpers the board reads are loaded from their migrations or repeated as they are
// there. Synthetic data only. Nothing is sent.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA app_private; CREATE SCHEMA storage;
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
CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT false $$;
CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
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
CREATE FUNCTION app_private.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL, p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END $$;
CREATE FUNCTION public.record_save(p_model_id uuid,p_id uuid,p_data jsonb,p_created_by uuid DEFAULT NULL,p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path TO pg_catalog,app_private,pg_temp
AS $fn$ SELECT app_private.record_save(p_model_id,p_id,p_data,p_created_by,p_expected_version); $fn$;
GRANT USAGE ON SCHEMA app_private TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_save(uuid,uuid,jsonb,uuid,integer), app_private.record_save(uuid,uuid,jsonb,uuid,integer) TO authenticated;
`);

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), ahmed: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6), salma: uuid(7), lead: uuid(8) };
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
await load('_sales_operating_model.sql');
await db.exec(`INSERT INTO models(name) VALUES('appointments'),('visits'),('offer_prices'),('reservations'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects')`);
await db.exec(`INSERT INTO models(name, schema) VALUES
  ('clients','{"sections":[{"id":"s","fields":[{"id":"stage","name":"client_stage","options":[]},{"id":"status","name":"client_status","options":[]}]}]}'),
  ('followups','{"sections":[{"id":"s","fields":[{"id":"result","name":"call_result","options":[{"id":"o1","value":"no_answer"}]},{"id":"type","name":"followup_type","options":[]}]}]}'),
  ('financing','{"sections":[{"id":"s","fields":[{"id":"fs","name":"financing_status","options":[{"id":"f1","value":"documents_required"},{"id":"f2","value":"completed"}]}]}]}'),
  ('units','{"sections":[{"id":"main","fields":[{"id":"status","name":"unit_status","type":"dropdown","options":[]}]}]}')`);
await load('_inventory_commercial.sql');
for (const suffix of ['_whatsapp_connection_structure.sql', '_sales_process_stages.sql', '_reservation_documents.sql',
  '_reservation_entry_controls.sql', '_manychat_read_mirror.sql', '_manychat_client_links.sql', '_manychat_replies.sql',
  '_manychat_inbox.sql', '_manychat_automatic_links.sql', '_manychat_inbox_previews.sql', '_manychat_cloud_collector.sql',
  '_workspaces_access.sql']) await load(suffix);
await db.exec(`INSERT INTO app_system_owners(user_id) VALUES('${U.owner}')`);
for (const suffix of ['_manychat_notifications.sql', '_sales_inventory_access.sql', '_retire_legacy_access.sql',
  '_level_zero_coverage.sql', '_level_zero_response.sql', '_level_zero_next_action.sql',
  '_level_zero_journey.sql', '_level_zero_monitoring.sql', '_sales_remove_offers_and_payment_followup.sql',
  '_sales_schedules_service_rules.sql', '_sales_duty_roster.sql',
  // The live escalation dedupe (lz_notify) and the overdue tick that visits only tasks still needing a reminder.
  '_overdue_tick_speed.sql', '_overdue_tick_pending_only.sql']) await load(suffix);
await db.exec(`CREATE FUNCTION public._link_client_id_of(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT p->>'client_link' $$;
CREATE FUNCTION app_private.sales_reads_all() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;`);
await load('_record_history.sql');
// Later helpers, as they are in their migrations (the files themselves need tables this chain stops before).
await db.exec(`
CREATE TABLE IF NOT EXISTS public.app_ignored_test(id uuid PRIMARY KEY);
CREATE FUNCTION app_private.ts_or(v text, fallback timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN v ~ '^\\d{4}-\\d{2}-\\d{2}' THEN v::timestamptz ELSE fallback END $$;
CREATE FUNCTION app_private.dashboard_ignored_clients() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.app_ignored_test $$;
CREATE FUNCTION app_private.dashboard_ignored(p_client uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.app_ignored_test WHERE id = p_client) $$;
CREATE FUNCTION app_private.chat_target(p_obligation uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION app_private.deal_record(p_model text, p_tx uuid) RETURNS public.records
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
  SELECT r.* FROM public.records r JOIN public.models m ON m.id = r.model_id
  WHERE m.name = p_model AND r.data->>'reservation_id' = p_tx::text
  ORDER BY r.created_at DESC, r.id DESC LIMIT 1 $fn$;
`);
for (const suffix of ['_sales_board_access.sql', '_sales_board_report_people.sql', '_sales_board_alarms.sql', '_sales_board_reads.sql']) await load(suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.app_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const cover = async (action, payload) => scalar('select public.app_coverage_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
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
const report = async (user, fromLocal, toLocal) => asUser(user, () => scalar('select public.app_level_zero_report($1,$2)', [riyadh(fromLocal), riyadh(toLocal)]));
const reportAt = async (fromLocal, toLocal, nowLocal) => scalar('select app_private.lz_report($1,$2,$3,null,true,$4)', [SALES, riyadh(fromLocal), riyadh(toLocal), riyadh(nowLocal)]);
const tick = async (local) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.app_ops_tick($1)', [riyadh(local)]); } finally { await reset(); } };


let passed = 0;
let failed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { await reset(); console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ')); failed++; }
}
const denied = async (promise, code = 'WS403') => assert.rejects(promise, (e) => { assert.equal(e.code, code, e.message); return true; });

// ---------------------------------------------------------------- people
// Manager: every zone, all. Agents and customer service: their own. A team leader's role sees team.
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await reset();
const leadRole = crypto.randomUUID();
await q(`insert into app_workspace_roles(id, workspace_id, key, name_en, name_ar) values($1,$2,'team_lead','Team lead','قائد فريق')`, [leadRole, SALES]);
await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values
  ($1,'board.attention.view','team'),($1,'board.performance.view','team'),($1,'board.alarms.view','team'),($1,'followups.view','team')`, [leadRole]);
await as(U.owner);
await access('member_save', { user_id: U.lead, role_ids: [leadRole] });
await reset();
const TEAM = crypto.randomUUID();
await q(`insert into app_workspace_teams(id, workspace_id, name_en, name_ar, leader_user_id) values($1,$2,'North','الشمال',$3)`, [TEAM, SALES, U.lead]);
await q(`update app_workspace_members set team_id = $1 where workspace_id = $2 and user_id = $3`, [TEAM, SALES, U.yusuf]);

const NOW = '2026-03-10T12:00';            // A Tuesday, at noon in Riyadh.
const at = (local) => riyadh(local);
const sweep = async (local = NOW) => scalar('select app_private.board_sweep($1)', [at(local)]);
const alarms = async (where = 'true') => q(`select * from app_sales_alarms where ${where} order by opened_at, rule`);
const task = async (client, rep, due, extra = {}) => insert('followups', { client_id: client, client_name: 'Synthetic', followup_type: ['whatsapp_follow_up'], followup_status: 'open',
  scheduled_datetime: at(due), sales_rep: rep, due_explicit: true, ...extra });
const close = async (id) => complete(id, 'interested', {}, at(NOW));
// Reservations move through inventory_action; these checks set the facts directly.
const deal = async (fn) => { await db.exec(`SELECT set_config('app.inventory_action', 'on', false)`); try { return await fn(); } finally { await db.exec(`SELECT set_config('app.inventory_action', 'off', false)`); } };
const patch = (id, data) => deal(() => q('update records set data = data || $2::jsonb where id = $1', [id, JSON.stringify(data)]));
const board = async (user, fn = 'public.app_sales_alarm_board($1,$2)') => asUser(user, () => scalar(`select ${fn}`, [at('2026-03-01T00:00'), at('2026-03-20T00:00')]));
const rule = async (user, patch) => asUser(user, () => scalar(`select public.app_sales_board_settings_save('rule_save', $1)`, [JSON.stringify(patch)]));
const stage = (name) => ({ client_stage: name });
// Task rules only, so each check reads one rule at a time.
await q(`update app_sales_alarm_rules set enabled = rule = 'task_overdue', threshold = 24 where workspace_id = $1`, [SALES]);
await q(`update app_sales_alarm_rules set threshold = 24 where rule = 'task_overdue'`);

await test('every zone has its own catalog key with both labels, seeded by role', async () => {
  const rows = await q(`select key, scoped, label_en, label_ar from app_permission_catalog where key like 'board.%' order by key`);
  assert.deepEqual(rows.map((r) => r.key), ['board.alarms.answer', 'board.alarms.rule', 'board.alarms.view', 'board.attention.view', 'board.performance.view', 'board.settings.manage']);
  for (const r of rows) assert.ok(r.label_en && r.label_ar, r.key);
  assert.deepEqual(rows.filter((r) => r.scoped).map((r) => r.key), ['board.alarms.answer', 'board.alarms.view', 'board.attention.view', 'board.performance.view']);
  const seed = async (key, roleKey) => scalar(`select rp.scope from app_workspace_role_permissions rp where rp.role_id = $1 and rp.permission_key = $2`, [await role(roleKey), key]);
  assert.equal(await seed('board.performance.view', 'manager'), 'all');
  assert.equal(await seed('board.attention.view', 'manager'), 'all');
  assert.equal(await seed('board.performance.view', 'agent'), 'own');
  assert.equal(await seed('board.alarms.view', 'agent'), 'own');
  assert.equal(await seed('board.alarms.rule', 'agent'), null);
  assert.equal(await seed('board.settings.manage', 'agent'), null);
  assert.equal(await seed('board.settings.manage', 'manager'), 'all');
});

await test('an alarm opens, is refreshed without a duplicate, and closes itself when the task is done', async () => {
  const c = await client('0500000001', { client_owner: U.yusuf });
  const t = await task(c, U.yusuf, '2026-03-08T10:00');
  const first = await sweep();
  assert.equal(first.opened, 1);
  await sweep();
  const [a] = await alarms(`rule = 'task_overdue' and subject_id = '${t}'`);
  assert.equal(a.status, 'open'); assert.equal(a.owner_user_id, U.yusuf); assert.equal(a.seen_count, 2); assert.equal(a.client_id, c);
  assert.equal((await alarms(`subject_id = '${t}'`)).length, 1, 'no duplicate');
  await close(t);
  const third = await sweep();
  assert.equal(third.closed, 1);
  const [done] = await alarms(`subject_id = '${t}'`);
  assert.equal(done.status, 'closed'); assert.equal(done.closed_kind, 'cleared'); assert.equal(done.fix.task.status, 'completed');
});

await test('a threshold is a setting: moving it closes or opens alarms with no code change', async () => {
  const c = await client('0500000002', { client_owner: U.yusuf });
  const t = await task(c, U.yusuf, '2026-03-09T10:00');   // 26 hours late.
  await sweep();
  assert.equal((await alarms(`subject_id = '${t}' and status = 'open'`)).length, 1);
  await rule(U.manager, { rule: 'task_overdue', enabled: true, threshold: 48, urgency: 'today', escalate_after_minutes: 480 });
  await sweep();
  assert.equal((await alarms(`subject_id = '${t}' and status = 'open'`)).length, 0, 'not late enough any more');
  await rule(U.manager, { rule: 'task_overdue', enabled: true, threshold: 24, urgency: 'today', escalate_after_minutes: 480 });
  await sweep();
  assert.equal((await alarms(`subject_id = '${t}' and status = 'open'`)).length, 1);
  await rule(U.manager, { rule: 'task_overdue', enabled: false, threshold: 24, urgency: 'today', escalate_after_minutes: 480 });
  await sweep();
  const closed = await alarms(`subject_id = '${t}' and status = 'closed'`);
  assert.equal(closed.at(-1).closed_kind, 'rule_off', 'a rule switched off fixed nothing');
  await rule(U.manager, { rule: 'task_overdue', enabled: true, threshold: 24, urgency: 'today', escalate_after_minutes: 480 });
  await close(t); await sweep();
  await denied(rule(U.yusuf, { rule: 'task_overdue', enabled: true, threshold: 1, urgency: 'today', escalate_after_minutes: 1 }));
  await assert.rejects(rule(U.manager, { rule: 'nonsense', enabled: true, threshold: 1, urgency: 'today' }), (e) => e.code === 'WS422');
  assert.ok(await scalar(`select count(*)::int from app_access_audit where action = 'sales_board_settings_save'`) >= 4, 'audited');
});

await test('the reservation model raises its own alarms, on a deal, and each closes when the deal moves', async () => {
  await q(`update app_sales_alarm_rules set enabled = rule in ('reservation_hold_ending', 'reservation_unconfirmed', 'handover_overdue', 'refund_pending', 'financing_stalled') where workspace_id = $1`, [SALES]);
  const c = await client('0500000003', { client_owner: U.nora });
  const r = crypto.randomUUID();
  const base = { client_id: c, sales_rep: U.nora, reservation_number: 'R-1', unit_id: uuid(801) };
  await deal(async () => q(`insert into records(id, model_id, data) values($1, $2, $3)`, [r, await model('reservations'), JSON.stringify({ ...base, reservation_status: 'confirmed', confirmed_at: at('2026-03-01T10:00'), expires_at: at('2026-03-11T23:59') })]));
  await sweep();
  const [hold] = await alarms(`rule = 'reservation_hold_ending' and subject_id = '${r}'`);
  assert.equal(hold.status, 'open'); assert.equal(hold.is_deal, true); assert.equal(hold.urgency, 'now'); assert.equal(hold.owner_user_id, U.nora);
  // A manager extends the hold: the old alarm closes.
  await patch(r, { expires_at: at('2026-04-01T23:59') });
  await sweep();
  assert.equal((await alarms(`rule = 'reservation_hold_ending' and subject_id = '${r}'`)).at(-1).status, 'closed');
  // A sale with a handover date that passed.
  await patch(r, { reservation_status: 'sold', sold_at: at('2026-03-02T10:00'), handover_planned_date: '2026-03-05' });
  await sweep();
  assert.equal((await alarms(`rule = 'handover_overdue' and subject_id = '${r}' and status = 'open'`)).length, 1);
  await patch(r, { handover_completed_at: at('2026-03-09T10:00') });
  await sweep();
  assert.equal((await alarms(`rule = 'handover_overdue' and subject_id = '${r}'`)).at(-1).status, 'closed');
  await q(`update app_sales_alarm_rules set enabled = rule = 'task_overdue' where workspace_id = $1`, [SALES]);
  await sweep();
});

await test('escalation counts from when the alarm opened, tells the supervisor once, and log_only stays log_only', async () => {
  await q(`update app_sales_alarm_rules set escalate_after_minutes = 60 where rule = 'task_overdue'`);
  await q(`update app_sales_board_state set repeat_alarms = 0 where workspace_id = $1`, [SALES]);
  const always = { days: [0, 1, 2, 3, 4, 5, 6], start_time: '00:00', end_time: '24:00' };
  await as(U.owner);
  await cover('member_schedule_save', { user_id: U.nora, role_id: await role('customer_service'), level: 'backup', ...always });
  await reset();
  const c = await client('0500000004', { client_owner: U.yusuf });
  const t = await task(c, U.yusuf, '2026-03-02T10:00');   // Late for a week, found only now.
  await sweep('2026-03-10T12:00');
  assert.equal((await alarms(`subject_id = '${t}'`))[0].escalated_at, null, 'a backlog still gets its full hour');
  await sweep('2026-03-10T13:30');
  const [a] = await alarms(`subject_id = '${t}'`);
  assert.ok(a.escalated_at); assert.equal(a.escalation_reason, 'time');
  const logged = await scalar(`select count(*)::int from app_escalation_log where kind = 'sales_board_escalation'`);
  assert.equal(await scalar(`select count(*)::int from notifications where kind = 'sales_board_escalation'`), 0, 'log_only sends nothing');
  assert.ok(logged >= 1, 'recorded for the baseline week');
  await sweep('2026-03-10T14:00');
  assert.equal(await scalar(`select count(*)::int from app_escalation_log where kind = 'sales_board_escalation'`), logged, 'told once');
  const need = await asUser(U.manager, () => scalar('select public.app_sales_board_attention()'));
  assert.equal(need.scope, 'all');
  assert.ok(need.escalations.some((x) => x.subject_id === t));
  await close(t); await sweep('2026-03-10T14:05');
});

await test('scope: all, team and own read different rows; nobody reads past their scope; no key is refused', async () => {
  const cy = await client('0500000005', { client_owner: U.yusuf });
  const cn = await client('0500000006', { client_owner: U.nora });
  const ty = await task(cy, U.yusuf, '2026-03-01T10:00');
  const tn = await task(cn, U.nora, '2026-03-01T10:00');
  await sweep();
  const ids = (b) => b.active.map((x) => x.subject_id);
  assert.ok(ids(await board(U.manager)).includes(ty) && ids(await board(U.manager)).includes(tn), 'manager: all');
  assert.ok(ids(await board(U.yusuf)).includes(ty)); assert.ok(!ids(await board(U.yusuf)).includes(tn), 'agent: own');
  assert.ok(ids(await board(U.lead)).includes(ty), 'team lead: their team'); assert.ok(!ids(await board(U.lead)).includes(tn), 'not another team');
  await denied(asUser(U.outsider, () => scalar('select public.app_sales_board_attention()')));
  await denied(asUser(U.outsider, () => scalar('select public.app_sales_board_performance($1,$2)', [at('2026-03-01T00:00'), at('2026-03-20T00:00')])));
  await denied(asUser(U.yusuf, () => scalar('select public.app_sales_board_performance($1,$2,$3)', [at('2026-03-01T00:00'), at('2026-03-20T00:00'), U.nora])), 'WS403');
  await denied(asUser(U.lead, () => scalar('select public.app_sales_alarm_board($1,$2,$3)', [at('2026-03-01T00:00'), at('2026-03-20T00:00'), U.nora])), 'WS403');
  // The owner of the database objects is the only reader of the tables: no direct read for a person.
  await assert.rejects(asUser(U.manager, () => q('select * from app_sales_alarms')), /permission denied/);
  const picker = await asUser(U.yusuf, () => scalar('select public.app_sales_board_people()'));
  assert.equal(picker.timezone, 'Asia/Riyadh'); assert.deepEqual(picker.people.map((u) => u.id), [U.yusuf], 'the person filter follows the scope');
  await denied(asUser(U.outsider, () => scalar('select public.app_sales_board_people()')));
  const own = await asUser(U.yusuf, () => scalar('select public.app_sales_board_attention()'));
  assert.equal(own.scope, 'own'); assert.equal(own.faults.channels.length, 0);
  await close(ty); await close(tn); await sweep();
});

await test('No data: nothing measured is never 0 or 100', async () => {
  // A quiet March before any capture: no calls, no tasks, no appointments in these two days.
  const p = await asUser(U.manager, () => scalar('select public.app_sales_board_performance($1,$2)', [at('2026-02-02T00:00'), at('2026-02-04T00:00')]));
  assert.equal(p.report.capture.status, 'off');
  assert.equal(p.report.calls.measured, false); assert.equal(p.report.calls.rate_pct, null);
  assert.equal(p.report.messages.pct_on_time, null);
  assert.equal(p.outcomes.tasks.pct, null, 'no tasks due is not 100%');
  assert.equal(p.outcomes.attendance.pct, null, 'no appointments is not 0%');
  for (const r of p.report.service_rules) { assert.equal(r.pct_on_time, null, r.key); assert.equal(r.meets, null, r.key); }
  const need = await asUser(U.manager, () => scalar('select public.app_sales_board_attention()'));
  assert.equal(need.capture_enabled, false, 'the screen can say calls and messages are not measured');
});

await test('answers stay hidden until switched on; an exception and a dispute run their course', async () => {
  const c = await client('0500000007', { client_owner: U.yusuf });
  const t = await task(c, U.yusuf, '2026-03-01T10:00');
  await sweep();
  const [a] = await alarms(`subject_id = '${t}'`);
  const act = (user, action, payload) => asUser(user, () => scalar('select public.app_sales_alarm_action($1,$2,$3)', [a.id, action, JSON.stringify(payload)]));
  const until = new Date(Date.now() + 5 * 86400_000).toISOString();
  await denied(act(U.yusuf, 'dispute', { note: 'Not a problem at all' }));
  await asUser(U.manager, () => scalar(`select public.app_sales_board_settings_save('board_save', $1)`, ['{"answers_enabled":true}']));
  await denied(act(U.nora, 'dispute', { note: 'Not mine at all' }));                         // Own scope: another person's alarm.
  assert.equal((await act(U.yusuf, 'exception', { reason: 'customer_travelling', until })).status, 'snoozed');
  await denied(act(U.yusuf, 'rule', { ruling: 'rejected' }));                                 // Ruling is another key.
  assert.equal((await act(U.manager, 'rule', { ruling: 'rejected', note: 'Call today' })).status, 'open');
  assert.equal((await act(U.yusuf, 'dispute', { note: 'The client asked for April' })).status, 'disputed');
  const need = await asUser(U.manager, () => scalar('select public.app_sales_board_attention()'));
  assert.ok(need.rulings.some((x) => x.id === a.id), 'the ruling waits in the first zone');
  assert.equal((await act(U.manager, 'rule', { ruling: 'accepted' })).closed_kind, 'dispute_accepted');
  await sweep();
  assert.equal((await alarms(`subject_id = '${t}' and status <> 'closed'`)).length, 0, 'the accepted key stays closed');
  await close(t);
  await asUser(U.manager, () => scalar(`select public.app_sales_board_settings_save('board_save', $1)`, ['{"answers_enabled":false}']));
});

await test('targets: a person, else their role, else the team; a monthly count never inherits the team number', async () => {
  const save = (p) => asUser(U.manager, () => scalar(`select public.app_sales_board_settings_save('target_save', $1)`, [JSON.stringify(p)]));
  const target = async (metric, person) => Number(await scalar('select app_private.board_target($1,$2,$3)', [SALES, metric, person]));
  await save({ metric: 'appointments', subject: 'team', value: 40 });
  await save({ metric: 'tasks_on_time', subject: 'role', role_id: await role('agent'), value: 90 });
  await save({ metric: 'tasks_on_time', subject: 'person', user_id: U.yusuf, value: 99 });
  await save({ metric: 'appointments', subject: 'person', user_id: U.yusuf, value: 12 });
  assert.equal(await target('tasks_on_time', U.yusuf), 99, 'person');
  assert.equal(await target('tasks_on_time', U.nora), 90, 'role');
  assert.equal(await target('tasks_on_time', U.ahmed), 95, 'team');
  assert.equal(await target('appointments', U.yusuf), 12);
  assert.equal(await scalar('select app_private.board_target($1,$2,$3)', [SALES, 'appointments', U.nora]), null, 'a person never inherits the team count');
  assert.equal(await target('appointments', null), 40);
  await save({ metric: 'appointments', subject: 'person', user_id: U.yusuf, value: null });
  assert.equal(await scalar('select app_private.board_target($1,$2,$3)', [SALES, 'appointments', U.yusuf]), null, 'clearing removes it');
  const half = Number(await scalar(`select app_private.board_month_share($1,$2,'Asia/Riyadh')`, [at('2026-04-01T00:00'), at('2026-04-16T00:00')]));
  assert.equal(half, 0.5, 'fifteen days of April');
  await assert.rejects(save({ metric: 'tasks_on_time', subject: 'team', value: 140 }), (e) => e.code === 'WS422');
  await assert.rejects(save({ metric: 'nonsense', subject: 'team', value: 1 }), (e) => e.code === 'WS422');
});

await test('the pipeline counts unique clients, and every figure opens the same rows; test numbers stay out', async () => {
  const from = '2026-03-15T00:00', to = '2026-03-20T00:00';
  const lead = async (phone, extra = {}) => insert('clients', { client_name: 'Lead ' + phone, phone_number: phone, initial_action: 'none', client_owner: U.yusuf, ...extra }, crypto.randomUUID(), at('2026-03-16T10:00'));
  const a = await lead('0500000011'); const b = await lead('0500000012'); const test1 = await lead('0500000013');
  await q(`insert into app_ignored_test values($1)`, [test1]);
  await q(`update records set data = data || $2::jsonb where id = $1`, [a, JSON.stringify(stage('مهتم'))]);
  await q(`update app_record_history set at = $2 where record_id = $1 and op = 'update'`, [a, at('2026-03-16T12:00')]);
  await q(`insert into records(model_id, data, created_at) values($1,$2,$3)`, [await model('visits'), JSON.stringify({ client_id: a, sales_rep: U.yusuf, scheduled_datetime: at('2026-03-17T12:00') }), at('2026-03-17T12:00')]);
  await q(`insert into records(model_id, data, created_at) values($1,$2,$3)`, [await model('visits'), JSON.stringify({ client_id: a, sales_rep: U.yusuf, scheduled_datetime: at('2026-03-18T12:00') }), at('2026-03-18T12:00')]);
  const p = await asUser(U.manager, () => scalar('select public.app_sales_board_performance($1,$2)', [at(from), at(to)]));
  const s = Object.fromEntries(p.pipeline.map((x) => [x.key, x]));
  assert.equal(s.new_leads.clients, 2, 'the test number is left out');
  assert.equal(s.qualified.clients, 1);
  assert.equal(s.visit.clients, 1, 'two visits, one client');
  assert.equal(s.new_leads.moved_on, 1);
  assert.equal(s.qualified.where_now.visited, 1, 'where they are now');
  assert.equal(p.outcomes.visits, 2, 'the count of visits sits beside it');
  const drill = await asUser(U.manager, () => scalar('select public.app_sales_board_drill($1,$2,$3)', ['new_lead', at(from), at(to)]));
  assert.equal(drill.total, 2);
  assert.deepEqual(drill.rows.map((r) => r.client_id).sort(), [a, b].sort());
  const mine = await asUser(U.nora, () => scalar('select public.app_sales_board_drill($1,$2,$3)', ['new_lead', at(from), at(to)]));
  assert.equal(mine.total, 0, 'own scope reads own rows');
  await assert.rejects(asUser(U.manager, () => scalar('select public.app_sales_board_drill($1,$2,$3)', ['nope', at(from), at(to)])), (e) => e.code === 'WS422');
});

await test('every salesperson gets a row: no cap on the number of people', async () => {
  for (let i = 0; i < 15; i++) {
    const id = uuid(1000 + i);
    await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, 'agent' + i, `agent${i}@example.test`, uuid(100)]);
    await q(`insert into app_workspace_members(workspace_id, user_id, status) values($1,$2,'active')`, [SALES, id]);
  }
  const p = await asUser(U.manager, () => scalar('select public.app_sales_board_performance($1,$2)', [at('2026-03-15T00:00'), at('2026-03-20T00:00')]));
  assert.ok(p.people.length >= 20, `rows: ${p.people.length}`);
  const one = await asUser(U.yusuf, () => scalar('select public.app_sales_board_performance($1,$2)', [at('2026-03-15T00:00'), at('2026-03-20T00:00')]));
  assert.equal(one.people.length, 0, 'own scope has no team table'); assert.equal(one.person.id, U.yusuf);
  assert.equal(one.outcomes.new_leads, 2, 'their own leads, without the test number');
});

console.log(`\n${passed} manager board checks passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
