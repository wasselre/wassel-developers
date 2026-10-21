// Local PGlite checks for Level Zero phase 3: the configurable next-action
// engine (catalog-driven next steps, delay units inside coverage, shift-aware
// allocation, absence cover, caps, changed next actions with a reason, the
// catalog editor's validator, versions and restore, supersede rules, the
// invariant backstop and overdue escalation). Loads the real migrations in
// order; synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL DEFAULT '', name_en text NOT NULL DEFAULT '', email text UNIQUE,
  auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles, preferred_language text);
CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, schema jsonb NOT NULL DEFAULT '{"sections":[]}');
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
-- Foundation tables Level Zero writes to (shapes as in foundation_02/10).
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
`);

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), ahmed: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6), salma: uuid(7) };
const who = (id) => Object.keys(U).find((k) => U[k] === id) ?? id;
await db.exec(`INSERT INTO profiles VALUES ('${uuid(100)}', false);`);
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const file = (suffix) => readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith(suffix)), 'utf8');
await db.exec(file('_alkhoyool_sales_operating_model.sql'));
await db.exec(`INSERT INTO models(name) VALUES('appointments'),('visits'),('offer_prices'),('reservations'),('financing'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects'),('units')`);
await db.exec(`INSERT INTO models(name, schema) VALUES
  ('clients','{"sections":[{"id":"s","fields":[{"id":"stage","name":"client_stage","options":[]},{"id":"status","name":"client_status","options":[]}]}]}'),
  ('followups','{"sections":[{"id":"s","fields":[{"id":"result","name":"call_result","options":[{"id":"o1","value":"no_answer"}]},{"id":"type","name":"followup_type","options":[]}]}]}')`);
for (const suffix of ['_alkhoyool_whatsapp_connection_structure.sql', '_alkhoyool_sales_process_stages.sql', '_alkhoyool_manychat_read_mirror.sql',
  '_alkhoyool_manychat_client_links.sql', '_alkhoyool_manychat_replies.sql', '_alkhoyool_manychat_inbox.sql', '_alkhoyool_manychat_automatic_links.sql', '_alkhoyool_manychat_inbox_previews.sql', '_alkhoyool_manychat_cloud_collector.sql',
  '_alkhoyool_workspaces_access.sql']) await db.exec(file(suffix));
await db.exec(`INSERT INTO alk_system_owners(user_id) VALUES('${U.owner}')`);
for (const suffix of ['_alkhoyool_manychat_notifications.sql', '_alkhoyool_sales_inventory_access.sql', '_alkhoyool_retire_legacy_access.sql',
  '_alkhoyool_level_zero_coverage.sql', '_alkhoyool_level_zero_response.sql']) await db.exec(file(suffix));
for (const suffix of ['_alkhoyool_level_zero_next_action.sql', '_alkhoyool_next_step_assignee.sql']) {
  try { await db.exec(file(suffix)); }
  catch (e) { const sql = file(suffix); console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
}


const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec('RESET ROLE');
const SALES = await scalar(`select id from alk_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from alk_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.alk_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const cover = async (action, payload) => scalar('select public.alk_coverage_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
// Riyadh is UTC+3 all year. Dates are a synthetic future week:
// Sun 2027-01-03 … Sat 2027-01-09.
const riyadh = (local) => new Date(local + '+03:00').toISOString();
const iso = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());
const tick = async (local) => { await db.exec('SET ROLE service_role'); const out = await scalar('select public.alk_ops_tick($1)', [riyadh(local)]); await reset(); return out; };
const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const client = async (phone, extra = {}) => {
  const id = crypto.randomUUID();
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model('clients'), JSON.stringify({ client_name: 'Synthetic ' + phone, phone_number: phone, initial_action: 'none', ...extra })]);
  return id;
};
const tickAt = async (when) => { await db.exec('SET ROLE service_role'); const out = await scalar('select public.alk_ops_tick($1)', [new Date(when).toISOString()]); await reset(); return out; };
const tasksOf = async (cid) => (await q(`select r.id, r.data, r.version from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1 order by r.created_at, r.id`, [cid]));
const openOf = async (cid) => (await tasksOf(cid)).filter((t) => ['open', 'in_progress'].includes(t.data.followup_status));
const task = async (cid, type, due, key, extra = {}) => scalar('select alkhoyool_private.sales_task($1,$2,$3,$4,$5)', [cid, type, due, key, JSON.stringify(extra)]);
const complete = async (id, outcome, fields = {}) => q('update records set data=data||$2::jsonb where id=$1',
  [id, JSON.stringify({ actual_datetime: new Date().toISOString(), ...fields, call_result: outcome, followup_status: 'completed' })]);
const due = async (action, anchor, user) => iso(await scalar('select alkhoyool_private.sales_due($1,$2,$3,$4)', [SALES, JSON.stringify(action), anchor, user]));
const catalogRpc = async () => scalar('select public.alk_sales_catalog()');
const saveCatalog = async (catalog, note) => scalar('select public.alk_sales_catalog_save($1,$2)', [JSON.stringify(catalog), note ?? null]);
const outcomeOf = (catalog, type, value) => catalog.followup_types.find((t) => t.type === type).allowed_outcomes.find((o) => o.value === value);
const riyadhDate = (d) => new Date(new Date(d).getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const HOUR = 3600_000;
let phoneSeq = 0;
const phone = () => '05020' + String(++phoneSeq).padStart(5, '0');

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 3).join(' | ') ?? ''); process.exit(1); }
}

// ---------------------------------------------------------------- setup: people and shifts (as in the response suite)
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.salma, role_ids: [await role('agent')] });
{
  const shifts = (await scalar('select public.alk_coverage_workspace($1)', [SALES])).shifts;
  const cs = shifts.find((s) => s.coverage === 'customer_service');
  const evening = shifts.find((s) => s.coverage === 'sales');
  await cover('shift_save', { ...cs, members: [{ user_id: U.ahmed, level: 'primary' }, { user_id: U.manager, level: 'backup' }] });
  await cover('shift_save', { ...evening, days: [0, 1, 2, 3, 4], members: [{ user_id: U.yusuf }, { user_id: U.manager, level: 'backup' }] });
  await cover('shift_save', { coverage: 'sales', name_en: 'Sales weekend', days: [5, 6], start_time: '16:00', end_time: '22:00', sort: 3,
    members: [{ user_id: U.nora }, { user_id: U.manager, level: 'backup' }] });
  await cover('absence_save', { user_id: U.ahmed, starts_at: riyadh('2027-01-04T08:00'), ends_at: riyadh('2027-01-04T10:00') });
  await cover('closure_save', { label: 'Synthetic closure', kind: 'closure', starts_on: '2027-01-05' });
}
await reset();
// The catalog this migration seeded (config/sales-catalog.json moved on with
// phase 4; scripts/test-journey-database.mjs checks the current seed).
const SEED = JSON.parse(file('_alkhoyool_level_zero_next_action.sql').match(/SET catalog = \$catalog\$([\s\S]*?)\$catalog\$/)[1]);

await test('migration: live catalog equals the generated seed; every follow-up type is a Sales task type with seeded roles', async () => {
  assert.deepEqual(await scalar('select catalog from alk_sales_policy'), SEED);
  const types = await q(`select tt.key, tt.active, coalesce(array_agg(r.key order by r.key) filter (where r.key is not null), '{}') as roles
    from alk_task_types tt left join alk_task_type_roles ttr on ttr.task_type_id=tt.id left join alk_workspace_roles r on r.id=ttr.role_id
    where tt.workspace_id=$1 group by tt.key, tt.active`, [SALES]);
  const byKey = Object.fromEntries(types.map((t) => [t.key, t]));
  for (const t of SEED.followup_types) assert.ok(byKey[t.type]?.active, 'registered: ' + t.type);
  for (const k of ['missed_call_callback', 'promised_answer', 'evening_intro_call', 'reservation_document_follow_up', 'quality_review', 'inbound_response', 'followup']) assert.ok(byKey[k], k);
  assert.deepEqual(byKey.appointment_booking_call.roles, ['agent', 'customer_service']);
  assert.deepEqual(byKey.missed_call_callback.roles, ['agent', 'customer_service']);
  assert.deepEqual(byKey.inbound_response.roles, ['agent', 'customer_service']);
  assert.deepEqual(byKey.whatsapp_follow_up.roles, ['agent']);
  assert.deepEqual(byKey.quality_review.roles, ['manager']);
  const config = await scalar('select config from alk_sales_policy');
  assert.equal(config.default_contact_time, '10:00');
  assert.deepEqual(config.live_response_types.sort(), ['appointment_booking_call', 'missed_call_callback']);
  assert.equal(config.backstop_grace_minutes, 60);
  assert.equal(config.overdue_notify_assignee_minutes, 30);
  assert.equal(config.overdue_escalate_minutes, 240);
  assert.equal(await scalar('select count(*)::int from alk_sales_policy_versions'), 1);
  const fields = (await scalar(`select schema from models where name='followups'`)).sections[0].fields;
  assert.ok(fields.find((f) => f.name === 'followup_type').options.some((o) => o.value === 'quality_review'));
  assert.ok(fields.find((f) => f.name === 'call_result').options.some((o) => o.value === 'review_completed'));
});

await test('delay units resolve inside the assignee’s covered time (minutes, hours, days, next_period, next_open, at_time)', async () => {
  const sun2150 = riyadh('2027-01-03T21:50');
  // Yusuf works Sunday–Thursday 16:00–22:00; Tuesday is closed.
  assert.equal(await due({ delay: { value: 30, unit: 'minutes' } }, sun2150, U.yusuf), riyadh('2027-01-04T16:20'), '10 covered minutes Sunday + 20 Monday');
  assert.equal(await due({ delay: { value: 1, unit: 'hours' } }, sun2150, U.yusuf), riyadh('2027-01-04T16:50'));
  assert.equal(await due({ delay: { value: 0, unit: 'days' } }, sun2150, U.yusuf), sun2150, 'now, already covered');
  assert.equal(await due({ delay_days: 1 }, sun2150, U.yusuf), riyadh('2027-01-04T16:00'), 'legacy delay_days: tomorrow 10:00 → his next opening');
  assert.equal(await due({ delay: { value: 1, unit: 'days' } }, riyadh('2027-01-04T17:00'), U.yusuf), riyadh('2027-01-06T16:00'), 'Tuesday is closed');
  assert.equal(await due({ delay: { value: 0, unit: 'next_open' } }, riyadh('2027-01-03T22:30'), U.yusuf), riyadh('2027-01-04T16:00'));
  assert.equal(await due({ delay: { value: 0, unit: 'next_period' } }, sun2150, U.yusuf), riyadh('2027-01-04T16:00'));
  assert.equal(await due({ delay: { value: 0, unit: 'at_time' }, at_time: '17:30' }, sun2150, U.yusuf), riyadh('2027-01-04T17:30'), 'today 17:30 passed → tomorrow');
  assert.equal(await due({ delay: { value: 0, unit: 'at_time' }, at_time: '17:30' }, riyadh('2027-01-03T12:00'), U.yusuf), riyadh('2027-01-03T17:30'));
  assert.equal(await due({ delay: { value: 1, unit: 'days' }, coverage: 'customer_service' }, sun2150, U.yusuf), riyadh('2027-01-04T10:00'), 'forced coverage');
  // Nora works Friday–Saturday; Ahmed is customer service on weekdays.
  assert.equal(await due({ delay_days: 1 }, riyadh('2027-01-06T12:00'), U.nora), riyadh('2027-01-08T16:00'));
  assert.equal(await due({ delay_days: 1 }, riyadh('2027-01-03T12:00'), U.ahmed), riyadh('2027-01-04T10:00'));
  // No person: any coverage. Morning customer service → the evening sales period.
  assert.equal(await due({ delay: { value: 0, unit: 'next_period' } }, riyadh('2027-01-04T11:00'), null), riyadh('2027-01-04T16:00'));
  // The default contact time is a setting, not code.
  await as(U.owner);
  await scalar('select public.alk_sales_timing_save($1)', [JSON.stringify({ default_contact_time: '17:00' })]);
  await reset();
  assert.equal(await due({ delay_days: 1 }, sun2150, U.yusuf), riyadh('2027-01-04T17:00'));
  await as(U.owner);
  await scalar('select public.alk_sales_timing_save($1)', [JSON.stringify({ default_contact_time: '10:00' })]);
});

await test('timings: validated and audited; only workspace settings managers save them; the legacy page still saves', async () => {
  await as(U.owner);
  await assert.rejects(scalar('select public.alk_sales_timing_save($1)', [JSON.stringify({ surprise: 1 })]), /unknown setting surprise/);
  await as(U.owner);
  await assert.rejects(scalar('select public.alk_sales_timing_save($1)', [JSON.stringify({ default_contact_time: '25:00' })]), /HH:MM/);
  await as(U.owner);
  await assert.rejects(scalar('select public.alk_sales_timing_save($1)', [JSON.stringify({ live_response_types: ['nope'] })]), /unknown follow-up type nope/);
  await as(U.owner);
  await assert.rejects(scalar('select public.alk_sales_timing_save($1)', [JSON.stringify({ overdue_notify_assignee_minutes: 300, overdue_escalate_minutes: 60 })]), /supervisor is alerted after/);
  await as(U.yusuf);
  await assert.rejects(scalar('select public.alk_sales_timing_save($1)', [JSON.stringify({ backstop_grace_minutes: 30 })]), /Permission required: workspace.settings.manage/);
  await as(U.owner);
  const out = await scalar('select public.alk_sales_timing_save($1)', [JSON.stringify({ backstop_max_per_tick: 500 })]);
  assert.equal(out.config.backstop_max_per_tick, 500);
  await reset();
  assert.ok(await scalar(`select count(*)::int from alk_access_audit where action='sales_timing_save'`) >= 3);
  // The legacy Sales settings page sends only the old keys; new keys are kept.
  await as(U.owner);
  const legacy = await scalar('select public.alk_sales_settings()');
  await q('select public.alk_sales_settings_save($1)', [JSON.stringify({ policy: { hot_lead_minutes: 7, whatsapp_wait_hours: 24, whatsapp_escalation_days: 5,
    after_visit_attempt_cap: 3, no_show_hours: 24, unknown_project: 'any_available', cancelled_tasks_count: true }, agents: legacy.agents, mappings: legacy.mappings })]);
  await reset();
  const config = await scalar('select config from alk_sales_policy');
  assert.equal(config.hot_lead_minutes, 7);
  assert.equal(config.backstop_max_per_tick, 500);
  await as(U.owner);
  await assert.rejects(q('select public.alk_sales_settings_save($1)', [JSON.stringify({ policy: { no_show_hours: 0 }, agents: [], mappings: [] })]), /Invalid sales policy/);
});

await test('live response: new leads go to whoever is on shift (customer service does not become owner); callbacks too', async () => {
  const morning = await scalar('select public.alk_sales_intake($1,$2,$3)', ['nx:lead:1', 'lead_form', JSON.stringify({ phone: phone(), at: riyadh('2027-01-04T10:00') })]);
  let t = (await tasksOf(morning))[0].data;
  assert.equal(t.sales_rep, U.ahmed);
  assert.equal(t.routing_reason, 'on_shift');
  assert.equal(t.live_response, true);
  assert.equal(t.shift_coverage, 'customer_service');
  assert.equal(iso(t.scheduled_datetime), riyadh('2027-01-04T10:00'), 'live work keeps its due time');
  assert.equal((await data(morning)).client_owner ?? null, null, 'customer service answers without owning the client');
  const evening = await scalar('select public.alk_sales_intake($1,$2,$3)', ['nx:lead:2', 'lead_form', JSON.stringify({ phone: phone(), at: riyadh('2027-01-04T17:00') })]);
  t = (await tasksOf(evening))[0].data;
  assert.equal(t.sales_rep, U.yusuf);
  assert.equal((await data(evening)).client_owner, U.yusuf, 'the salesperson on shift becomes the owner');
  // Night lead: allocated to whoever opens next (Tuesday is closed → Wednesday 08:00 customer service).
  const night = await scalar('select public.alk_sales_intake($1,$2,$3)', ['nx:lead:3', 'lead_form', JSON.stringify({ phone: phone(), at: riyadh('2027-01-04T23:30') })]);
  assert.equal((await tasksOf(night))[0].data.sales_rep, U.ahmed);
  // Missed-call callbacks for a known client: the owner when on shift, else whoever is.
  const known = await client(phone(), { client_owner: U.nora, client_stage: 'مهتم' });
  const fri = await task(known, 'missed_call_callback', riyadh('2027-01-08T16:35'), 'nx:cb:1');
  assert.equal((await data(fri)).sales_rep, U.nora);
  assert.equal((await data(fri)).routing_reason, 'on_shift_owner');
  await complete(fri, 'callback_reached');
  const mon = await task(known, 'missed_call_callback', riyadh('2027-01-04T11:05'), 'nx:cb:2');
  assert.equal((await data(mon)).sales_rep, U.ahmed);
  assert.equal(iso((await data(mon)).scheduled_datetime), riyadh('2027-01-04T11:05'));
  // A booking call for a client who is no longer new is planned work for the owner.
  const planned = await task(known, 'appointment_booking_call', riyadh('2027-01-04T11:00'), 'nx:booking:planned');
  assert.equal((await data(planned)).sales_rep, U.nora);
  assert.equal((await data(planned)).live_response ?? false, false);
});

await test('planned follow-up created Friday morning is moved into the owner’s sales shift; original due kept', async () => {
  const c = await client(phone(), { client_owner: U.nora, client_stage: 'مهتم' });
  const t = await data(await task(c, 'whatsapp_follow_up', riyadh('2027-01-08T09:00'), 'nx:fri'));
  assert.equal(t.sales_rep, U.nora);
  assert.equal(iso(t.scheduled_datetime), riyadh('2027-01-08T16:00'));
  assert.equal(iso(t.original_due_at), riyadh('2027-01-08T09:00'));
  assert.equal(t.due_adjusted_rule, 'assignee_next_covered_period');
  // Off-shift owner keeps the task: Yusuf's next shift is Sunday.
  const y = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const ty = await data(await task(y, 'whatsapp_follow_up', riyadh('2027-01-08T09:00'), 'nx:fri:y'));
  assert.equal(ty.sales_rep, U.yusuf);
  assert.equal(iso(ty.scheduled_datetime), riyadh('2027-01-10T16:00'));
  // A promise to the customer and a time a person chose are never moved.
  const p = await data(await task(c, 'promised_answer', riyadh('2027-01-08T09:00'), 'nx:promise'));
  assert.equal(iso(p.scheduled_datetime), riyadh('2027-01-08T09:00'));
  const e = await data(await task(c, 'offer_follow_up', riyadh('2027-01-08T09:00'), 'nx:explicit', { due_explicit: true }));
  assert.equal(iso(e.scheduled_datetime), riyadh('2027-01-08T09:00'));
});

await test('absence cover: an absent owner’s task goes to the cover with coverage flagged; the owner is unchanged', async () => {
  await as(U.owner);
  await cover('absence_save', { user_id: U.yusuf, starts_at: riyadh('2027-01-06T00:00'), ends_at: riyadh('2027-01-07T00:00'), cover_user_id: U.manager, note: 'Synthetic leave' });
  await reset();
  const c = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const t = await data(await task(c, 'whatsapp_follow_up', riyadh('2027-01-06T17:00'), 'nx:absent'));
  assert.equal(t.sales_rep, U.manager);
  assert.equal(t.routing_reason, 'absence_cover');
  assert.equal(t.covering_for, U.yusuf);
  assert.equal(t.coverage, true);
  assert.equal(iso(t.scheduled_datetime), riyadh('2027-01-06T17:00'));
  assert.equal((await data(c)).client_owner, U.yusuf);
  // Thursday he is back.
  const back = await data(await task(c, 'offer_follow_up', riyadh('2027-01-07T17:00'), 'nx:back'));
  assert.equal(back.sales_rep, U.yusuf);
});

await test('booking-call no answer is capped (10 → WhatsApp); campaign and escalated calls go to WhatsApp (catalog variants)', async () => {
  const c = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const t9 = await task(c, 'appointment_booking_call', riyadh('2027-01-04T17:00'), 'nx:cap', { followup_number: 9 });
  await complete(t9, 'no_answer');
  assert.equal((await data(t9)).default_next_action.type, 'appointment_booking_call');
  const t10 = (await openOf(c)).find((t) => t.data.followup_type[0] === 'appointment_booking_call');
  assert.equal(t10.data.followup_number, 10);
  await complete(t10.id, 'no_answer');
  const after = await openOf(c);
  assert.deepEqual(after.map((t) => t.data.followup_type[0]), ['whatsapp_follow_up']);
  assert.equal(after[0].data.followup_number, 1);
  assert.equal((await data(c)).client_status, 'لا يوجد رد');
  assert.match((await data(t10.id)).default_next_action.rule, /no_answer\.max_attempts$/);
  // Variants: a campaign-day lead and a call escalated from WhatsApp silence.
  for (const [key, extra] of [['camp', { campaign_day: 'day-1' }], ['esc', { escalation_reason: 'whatsapp_no_response_5d' }]]) {
    const cv = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
    const tv = await task(cv, 'appointment_booking_call', riyadh('2027-01-04T17:00'), 'nx:variant:' + key, extra);
    await complete(tv, 'no_answer');
    assert.deepEqual((await openOf(cv)).map((t) => t.data.followup_type[0]), ['whatsapp_follow_up'], key);
    assert.match((await data(tv)).default_next_action.rule, /variant/);
  }
});

await test('after-visit cap and WhatsApp silence come from the catalog (same journey as before, plus a next action at the cap)', async () => {
  const v = await client(phone(), { client_owner: U.yusuf, client_stage: 'زيارة' });
  const tv = await task(v, 'follow_up_call_after_visit', riyadh('2027-01-04T17:00'), 'nx:visit-cap', { followup_number: 3 });
  await complete(tv, 'no_answer');
  assert.equal((await data(v)).client_status, 'تعذّر التواصل بعد الزيارة');
  assert.deepEqual((await openOf(v)).map((t) => t.data.followup_type[0]), ['whatsapp_follow_up'], 'intentional change: the client keeps a next action');
  // WhatsApp: send → no reply → second attempt → no reply → booking call.
  const c = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  await task(c, 'whatsapp_follow_up', riyadh('2027-01-04T17:00'), 'nx:wa');
  const sent = new Date(Date.now() - 25 * HOUR).toISOString();
  const first = await scalar('select public.alk_sales_wait($1,$2,$3,null)', [c, 'nx:send:1', sent]);
  await scalar('select public.alk_sales_sweep(now())');
  assert.equal((await data(first)).call_result, 'no_response');
  assert.match((await data(first)).default_next_action.rule, /whatsapp_follow_up\.no_response$/, 'SQL-created completions store the default too');
  const second = (await openOf(c)).find((t) => t.data.whatsapp_attempt_number === 2);
  assert.ok(second, 'second WhatsApp attempt');
  assert.equal(second.data.first_whatsapp_sent_at, (await data(first)).first_whatsapp_sent_at, 'carried from the first attempt');
  await scalar('select public.alk_sales_wait($1,$2,$3,null)', [c, 'nx:send:2', new Date(Date.now() - 6 * 24 * HOUR).toISOString()]);
  await scalar(`select public.alk_sales_sweep(now()+interval '6 day')`);
  const call = (await openOf(c)).find((t) => t.data.followup_type[0] === 'appointment_booking_call');
  assert.equal(call?.data.escalation_reason, 'whatsapp_no_response_5d');
  // A person cannot record the engine's own outcome.
  const w = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const tw = await task(w, 'whatsapp_follow_up', riyadh('2027-01-04T17:00'), 'nx:wa:manual');
  await assert.rejects(complete(tw, 'no_response'), /Outcome is not allowed/);
});

await test('changed next action: reason required (and a note for other); the change is honoured and recorded', async () => {
  const c = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const t = await task(c, 'whatsapp_follow_up', riyadh('2027-01-04T17:00'), 'nx:override');
  const chosen = new Date(Date.now() + 2 * 24 * HOUR).toISOString(); // chosen by a person: never moved
  const ov = { override_next_action: { type: 'appointment_booking_call', due_at: chosen } };
  await assert.rejects(complete(t, 'interested', ov), /Choose why the next action was changed/);
  await assert.rejects(complete(t, 'interested', { ...ov, override_reason: 'other', override_note: ' ' }), /note is required/);
  await assert.rejects(complete(t, 'interested', { ...ov, override_reason: 'because' }), /Choose why/);
  await assert.rejects(complete(t, 'interested', { override_next_action: { type: 'made_up', due_at: chosen }, override_reason: 'better_time' }), /Unknown or inactive next task type made_up/);
  await assert.rejects(complete(t, 'interested', { override_next_action: { type: 'appointment_booking_call', due_at: '2020-01-01T00:00:00Z' }, override_reason: 'better_time' }), /within the coming year/);
  await assert.rejects(complete(t, 'not_interested', { ...ov, override_reason: 'better_time', lost_reason: 'x', outcome_notes: 'y' }), /closing outcome/);
  // The salesperson completes it through the checked save.
  const row = (await q('select model_id, data, version from records where id=$1', [t]))[0];
  await as(U.yusuf);
  const preview = await scalar('select public.alk_sales_next_action_preview($1,$2,$3)', [t, 'interested', '{}']);
  assert.equal(preview.type, 'whatsapp_follow_up');
  assert.equal(preview.person_user_id, U.yusuf);
  assert.equal(preview.person_name_en, 'yusuf');
  await q('select public.alk_sales_record_save($1,$2,$3,null,$4)', [row.model_id, t, JSON.stringify({ ...row.data, call_result: 'interested',
    actual_datetime: new Date().toISOString(), followup_status: 'completed', completed_by_user: U.yusuf, whatsapp_state: null,
    ...ov, override_reason: 'customer_request', override_note: 'Customer asked for a call in two days' }), row.version]);
  await reset();
  const done = await data(t);
  assert.equal(done.default_next_action.type, 'whatsapp_follow_up', 'the engine default is stored');
  assert.equal(iso(done.default_next_action.due_at), iso(preview.due_at), 'the screen previewed the same default');
  assert.equal(done.override_reason, 'customer_request');
  assert.equal(done.override_by, U.yusuf);
  const next = await openOf(c);
  assert.deepEqual(next.map((x) => x.data.followup_type[0]), ['appointment_booking_call']);
  assert.equal(iso(next[0].data.scheduled_datetime), chosen);
  assert.equal(next[0].data.due_explicit, true);
  assert.equal(next[0].data.next_action_rule, 'override:customer_request');
  assert.equal(await scalar(`select count(*)::int from alk_next_action_events where kind='override' and task_id=$1`, [t]), 1);
  // A recontact date the employee typed is the due time, as before.
  await as(U.yusuf);
  const when = new Date(Date.now() + 3 * 24 * HOUR).toISOString();
  const p2 = await scalar('select public.alk_sales_next_action_preview($1,$2,$3)', [next[0].id, 'recontact_later', JSON.stringify({ reschedule_contact_date: when })]);
  assert.equal(iso(p2.due_at), when);
  assert.equal(p2.explicit, true);
  // The preview is only for people who see the task.
  await as(U.outsider);
  await assert.rejects(scalar('select public.alk_sales_next_action_preview($1,$2,$3)', [next[0].id, 'interested', '{}']), /Task access denied|permission denied/);
});

await test('the next step names who will get it when the owner is not on the sales team (20261021120000)', async () => {
  // An imported names-only rep: an active user who is not a sales member.
  const gone = uuid(8);
  await q('insert into users(id,name_ar,name_en,email,is_active,profile_id) values($1,$2,$2,$3,true,$4)', [gone, 'gone', 'gone@example.test', uuid(100)]);
  const c = await client(phone(), { client_owner: gone, client_stage: 'مهتم' });
  const t = await task(c, 'whatsapp_follow_up', riyadh('2027-01-04T17:00'), 'nx:gone-owner');
  await as(U.manager);
  const preview = await scalar('select public.alk_sales_next_action_preview($1,$2,$3)', [t, 'interested', '{}']);
  await reset();
  assert.equal(preview.type, 'whatsapp_follow_up');
  assert.equal(preview.owner_user_id, gone, 'the stored owner is still reported');
  assert.ok(preview.person_user_id && preview.person_user_id !== gone, 'not the names-only owner');
  assert.equal(preview.routing_reason, 'overflow');
  await complete(t, 'interested');
  const next = await openOf(c);
  assert.equal(next.length, 1);
  assert.equal(next[0].data.sales_rep, preview.person_user_id, `previewed ${who(preview.person_user_id)}, created for ${who(next[0].data.sales_rep)}`);
  assert.equal(iso(next[0].data.scheduled_datetime), iso(preview.due_at), 'at the previewed time');
  assert.equal(await scalar('select reason from alk_sales_allocations where task_id=$1', [next[0].id]), 'overflow');
  assert.equal((await data(c)).client_owner, gone, 'the owner stays put');
  // The same client with a sales agent as owner: the owner, as before.
  await q(`update records set data=data||jsonb_build_object('client_owner',$2::text) where id=$1`, [c, U.yusuf]);
  await as(U.manager);
  const own = await scalar('select public.alk_sales_next_action_preview($1,$2,$3)', [next[0].id, 'interested', '{}']);
  await reset();
  assert.equal(own.person_user_id, U.yusuf);
  assert.equal(own.routing_reason, 'owner');
});

await test('catalog editor validation: dead ends, unknown types, bad delays and unknown keys are rejected; only settings managers save', async () => {
  await as(U.owner);
  const base = (await catalogRpc()).catalog;
  const reject = async (mutate, pattern) => {
    const c = structuredClone(base); mutate(c);
    await as(U.owner);
    await assert.rejects(saveCatalog(c), pattern);
  };
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'interested').next_action_preview = { kind: 'none' }; }, /a non-terminal outcome needs a next action, a waiting state or an appointment/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'interested').next_action_preview.create_followup_type = 'nonexistent'; }, /unknown follow-up type "nonexistent"/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'interested').next_action_preview.delay = { value: 999, unit: 'days' }; }, /a delay in days must be a whole number from 0 to 365/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'interested').next_action_preview.delay = { value: 1, unit: 'fortnights' }; }, /unknown delay unit/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'interested').surprise = true; }, /unknown key "surprise"/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'no_answer').on_max_attempts = { next_action: null }; }, /at the maximum attempts the client would have no next action/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'interested').next_action_preview.assignee = 'role:astronaut'; }, /assignee must be owner, responder or role/);
  await reject((c) => { c.followup_types.push({ ...structuredClone(c.followup_types[0]), type: 'brand_new' }); }, /brand_new: not an active Sales task type/);
  await reject((c) => { c.milestones.appointment_booked.creates[0].type = 'nonexistent'; }, /Milestone appointment_booked: unknown follow-up type/);
  await reject((c) => { c.followup_types = c.followup_types.filter((t) => t.type !== 'no_show_recovery_call'); for (const s of c.stages) s.followup_types = s.followup_types.filter((x) => x !== 'no_show_recovery_call');
    for (const m of Object.values(c.milestones)) if (m.creates) m.creates = m.creates.filter((x) => x.type !== 'no_show_recovery_call');
    for (const m of Object.values(c.milestones)) if (Array.isArray(m.supersedes)) m.supersedes = m.supersedes.filter((x) => x !== 'no_show_recovery_call'); }, /Sales timings use follow-up type "no_show_recovery_call"/);
  await as(U.yusuf);
  await assert.rejects(saveCatalog(base), /Permission required: workspace.settings.manage/);
  await as(U.outsider);
  await assert.rejects(catalogRpc(), /Sales membership required/);
  await reset();
  assert.equal(await scalar('select count(*)::int from alk_sales_policy_versions'), 1, 'nothing was saved');
});

await test('scenario 15: changing the after-visit delay 2 → 3 days changes the next task, with no code change', async () => {
  // Salma works an all-day shift so the due date is exactly the configured delay.
  await as(U.owner);
  const allDay = (await cover('shift_save', { coverage: 'sales', name_en: 'Synthetic all day', days: [0, 1, 2, 3, 4, 5, 6], start_time: '00:00', end_time: '24:00', sort: 9,
    members: [{ user_id: U.salma }] })).shifts.find((s) => s.name_en === 'Synthetic all day');
  await reset();
  const run = async (key) => {
    const c = await client(phone(), { client_owner: U.salma, client_stage: 'زيارة' });
    const t = await task(c, 'follow_up_call_after_visit', new Date().toISOString(), key);
    await complete(t, 'still_interested');
    return (await openOf(c))[0].data;
  };
  const today = riyadhDate(Date.now());
  const before = await run('nx:s15:before');
  assert.equal(before.sales_rep, U.salma);
  assert.equal(riyadhDate(before.scheduled_datetime), addDays(today, 2));
  assert.equal(new Date(before.scheduled_datetime).toISOString().slice(11, 16), '07:00', '10:00 Riyadh, the default contact time');
  await as(U.owner);
  const catalog = (await catalogRpc()).catalog;
  outcomeOf(catalog, 'follow_up_call_after_visit', 'still_interested').next_action_preview.delay_days = 3;
  await as(U.owner);
  const saved = await saveCatalog(catalog, 'Post-visit follow-up after 3 days');
  assert.ok(saved.saved_version > 1);
  await reset();
  const after = await run('nx:s15:after');
  assert.equal(riyadhDate(after.scheduled_datetime), addDays(today, 3));
  const audit = (await q(`select payload from alk_access_audit where action='sales_catalog_save' order by at desc limit 1`))[0].payload;
  assert.deepEqual(audit.changed_types, ['follow_up_call_after_visit']);
  assert.equal(audit.note, 'Post-visit follow-up after 3 days');
  // A unit and an assignee from the catalog: an hour later, for whoever completed it.
  await as(U.owner);
  const c2 = (await catalogRpc()).catalog;
  outcomeOf(c2, 'follow_up_call_after_visit', 'family_discussion').next_action_preview = { kind: 'create_followup', create_followup_type: 'follow_up_call_after_visit',
    delay: { value: 1, unit: 'hours' }, assignee: 'responder', priority: 'high' };
  await as(U.owner);
  await saveCatalog(c2, 'Family discussion: call back in an hour');
  await reset();
  const c = await client(phone(), { client_owner: U.yusuf, client_stage: 'زيارة' });
  const t = await task(c, 'follow_up_call_after_visit', riyadh('2027-01-04T17:00'), 'nx:responder');
  // Salma covered this call (a manager reassignment).
  await q('select set_config($1,$2,false)', ['alk.sales_reassigning', 'true']);
  await q(`update records set data=data||jsonb_build_object('sales_rep',$2::text) where id=$1`, [t, U.salma]);
  await q('select set_config($1,$2,false)', ['alk.sales_reassigning', 'false']);
  const startedAt = Date.now();
  await complete(t, 'family_discussion');
  const next = (await openOf(c))[0].data;
  assert.equal(next.sales_rep, U.salma, 'responder, not the owner');
  assert.equal(next.routing_reason, 'catalog_assignee:responder');
  assert.equal(next.priority, 'high');
  assert.ok(Math.abs(new Date(next.scheduled_datetime) - (startedAt + HOUR)) < 5 * 60_000, 'an hour of Salma’s covered time');
  assert.equal((await data(c)).client_owner, U.yusuf);
  await as(U.owner);
  await cover('shift_delete', { id: allDay.id });
});

await test('supersede rules come from the catalog: appointments cancel acquisition nudges; a reply cancels configured steps', async () => {
  const c = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const wa = await task(c, 'whatsapp_follow_up', riyadh('2027-01-04T17:00'), 'nx:sup:wa');
  const appt = crypto.randomUUID();
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [appt, await model('appointments'), JSON.stringify({ client_id: c, appointment_date: riyadh('2027-01-07T18:00'), appointment_status: 'scheduled' })]);
  assert.equal((await data(wa)).followup_status, 'cancelled');
  assert.equal((await data(wa)).cancel_reason, 'appointment_booked');
  const confirmations = await openOf(c);
  assert.deepEqual(confirmations.map((t) => t.data.followup_type[0]).sort(), ['appointment_confirmation_call', 'same_day_appointment_confirmation']);
  assert.ok(confirmations.every((t) => t.data.appointment_id === appt));
  const before = confirmations.find((t) => t.data.followup_type[0] === 'appointment_confirmation_call').data;
  assert.equal(iso(before.scheduled_datetime), riyadh('2027-01-06T16:00'), 'day before at the contact time, moved into his shift');
  const same = confirmations.find((t) => t.data.followup_type[0] === 'same_day_appointment_confirmation').data;
  assert.equal(iso(same.scheduled_datetime), riyadh('2027-01-07T16:00'));
  assert.equal(await scalar(`select count(*)::int from alk_next_action_events where kind='superseded' and client_id=$1 and rule='appointment_booked'`, [c]), 1);
  // Configured, not coded: keep WhatsApp open when an appointment is booked;
  // a customer's reply cancels open offer follow-ups.
  await as(U.owner);
  const catalog = (await catalogRpc()).catalog;
  catalog.milestones.appointment_booked.supersedes = catalog.milestones.appointment_booked.supersedes.filter((x) => x !== 'whatsapp_follow_up');
  catalog.milestones.customer_reply.supersedes = ['offer_follow_up'];
  await as(U.owner);
  await saveCatalog(catalog, 'Supersede rules');
  await reset();
  const c2 = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const wa2 = await task(c2, 'whatsapp_follow_up', riyadh('2027-01-04T17:00'), 'nx:sup:wa2');
  await q('insert into records(model_id,data) values($1,$2)', [await model('appointments'), JSON.stringify({ client_id: c2, appointment_date: riyadh('2027-01-07T18:00'), appointment_status: 'scheduled' })]);
  assert.equal((await data(wa2)).followup_status, 'open');
  const p3 = phone();
  const c3 = await client(p3, { client_owner: U.yusuf, client_stage: 'مهتم' });
  const offer = await task(c3, 'offer_follow_up', riyadh('2027-01-04T17:00'), 'nx:sup:offer');
  await scalar('select public.alk_sales_intake($1,$2,$3)', ['nx:reply:1', 'whatsapp', JSON.stringify({ phone: p3, at: riyadh('2027-01-04T18:00') })]);
  assert.equal((await data(offer)).followup_status, 'cancelled');
  assert.equal((await data(offer)).cancel_reason, 'customer_reply');
  assert.deepEqual((await openOf(c3)).map((t) => t.data.followup_type[0]), ['whatsapp_follow_up']);
});

await test('versions: listed for settings managers and restorable (restore is validated, versioned and audited)', async () => {
  await as(U.owner);
  const versions = await scalar('select public.alk_sales_catalog_versions()');
  assert.ok(versions.length >= 4);
  assert.equal(versions.at(-1).note, 'Level Zero phase 3 seed (migration 20261010014300)');
  assert.equal(versions[0].saved_by, U.owner);
  await as(U.yusuf);
  await assert.rejects(scalar('select public.alk_sales_catalog_versions()'), /Workspace settings access required/);
  await as(U.yusuf);
  await assert.rejects(scalar('select public.alk_sales_catalog_restore($1)', [versions.at(-1).id]), /Permission required/);
  await as(U.owner);
  const restored = await scalar('select public.alk_sales_catalog_restore($1,$2)', [versions.at(-1).id, null]);
  assert.deepEqual(restored.catalog, SEED);
  await reset();
  const latest = (await q('select * from alk_sales_policy_versions order by id desc limit 1'))[0];
  assert.equal(Number(latest.restored_from), Number(versions.at(-1).id));
  assert.equal(latest.note, 'Restored version ' + versions.at(-1).id);
  assert.equal(await scalar(`select count(*)::int from alk_access_audit where action='sales_catalog_restore'`), 1);
  assert.deepEqual(await scalar('select catalog from alk_sales_policy'), SEED);
});

await test('scenario 16: an active client whose only task is cancelled gets a backstop task within the grace, once', async () => {
  const c = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const t = await task(c, 'whatsapp_follow_up', new Date().toISOString(), 'nx:backstop', { due_explicit: true });
  await q(`update records set data=data||jsonb_build_object('followup_status','cancelled','cancelled_at',now()) where id=$1`, [t]);
  const closed = await client(phone(), { client_owner: U.yusuf, client_stage: 'خاسر' });
  const retired = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم', is_retired: true });
  const now = Date.now();
  await as(U.manager);
  const board = await scalar('select public.alk_next_action_board()');
  assert.ok(board.stranded.some((s) => s.client_id === c), 'visible on the dashboard at once');
  assert.ok(!board.stranded.some((s) => [closed, retired].includes(s.client_id)));
  await reset();
  await tickAt(now + 30 * 60_000);
  assert.equal((await openOf(c)).length, 0, 'still inside the 60-minute grace');
  const out = await tickAt(now + 61 * 60_000);
  assert.ok(out.next_action.created >= 1, JSON.stringify(out));
  const open = await openOf(c);
  assert.deepEqual(open.map((x) => x.data.followup_type[0]), ['whatsapp_follow_up']);
  assert.equal(open[0].data.sales_rep, U.yusuf);
  assert.equal(open[0].data.next_action_rule, 'backstop:no_next_action');
  assert.equal(await scalar(`select count(*)::int from alk_next_action_events where kind='backstop' and client_id=$1`, [c]), 1);
  await tickAt(now + 62 * 60_000);
  assert.equal((await openOf(c)).length, 1, 'once');
  assert.equal((await openOf(closed)).length + (await openOf(retired)).length, 0, 'closed and retired clients are left alone');
  // After a no-show the backstop recovers the visit instead.
  const ns = await client(phone(), { client_owner: U.yusuf, client_stage: 'موعد زيارة' });
  const a = crypto.randomUUID();
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [a, await model('appointments'), JSON.stringify({ client_id: ns, appointment_date: new Date(now - 30 * HOUR).toISOString(), appointment_status: 'scheduled' })]);
  await q(`update records set data=data||'{"appointment_status":"no_show"}'::jsonb where id=$1`, [a]);
  for (const x of await openOf(ns)) await q(`update records set data=data||jsonb_build_object('followup_status','cancelled','cancelled_at',now()) where id=$1`, [x.id]);
  await tickAt(now + 61 * 60_000);
  assert.deepEqual((await openOf(ns)).map((x) => x.data.followup_type[0]), ['no_show_recovery_call']);
});

await test('overdue escalation: assignee after 30 minutes, supervisor after 4 hours, each once; the due time never moves', async () => {
  const c = await client(phone(), { client_owner: U.yusuf, client_stage: 'مهتم' });
  const dueAt = new Date(Date.now() - 40 * 60_000).toISOString();
  const t = await task(c, 'offer_follow_up', dueAt, 'nx:overdue', { due_explicit: true });
  const key = (k) => `${k}:${t}:${Math.floor(new Date(dueAt).getTime() / 1000)}`;
  const count = async (k) => scalar('select count(*)::int from notifications where dedupe_key=$1', [key(k)]);
  await tickAt(Date.now() - 15 * 60_000);
  assert.equal(await count('overdue_assignee'), 0, 'not yet 30 minutes overdue');
  await tickAt(Date.now());
  await tickAt(Date.now() + 60_000);
  assert.equal(await count('overdue_assignee'), 1);
  assert.equal(await scalar('select user_id from notifications where dedupe_key=$1', [key('overdue_assignee')]), U.yusuf);
  assert.equal(await count('overdue_supervisor'), 0);
  await tickAt(Date.now() + 4 * HOUR);
  await tickAt(Date.now() + 5 * HOUR);
  assert.equal(await count('overdue_supervisor'), 1);
  assert.equal(await scalar('select user_id from notifications where dedupe_key=$1', [key('overdue_supervisor')]), U.manager);
  assert.equal(iso((await data(t)).scheduled_datetime), iso(dueAt), 'deadline unchanged');
  assert.equal(await scalar(`select count(*)::int from alk_next_action_events where task_id=$1 and kind in ('overdue_assignee','overdue_supervisor')`, [t]), 2);
  await as(U.yusuf);
  const mine = await scalar('select public.alk_next_action_board()');
  assert.equal(mine.is_manager, false);
  assert.equal(mine.stranded, null, 'the team view is for managers');
  assert.ok(mine.overdue.count >= 1);
});

await test('the ops tick reports every step and stays service-only', async () => {
  await as(U.owner);
  await assert.rejects(scalar('select public.alk_ops_tick()'), /permission denied/);
  const out = await tick('2027-01-06T14:00');
  for (const k of ['sales_sweep', 'responses', 'health', 'next_action', 'overdue']) assert.ok(k in out, k);
  for (const k of ['responses_error', 'health_error', 'next_action_error', 'overdue_error']) assert.equal(out[k], undefined, k);
});

console.log(`\n${passed} next-action database checks passed. Embedded PostgreSQL, synthetic data only.`);
await db.close();
