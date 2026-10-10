// Local PGlite checks for Level Zero phases 1 and 2: contact capture (ManyChat
// mirror and call logs), connection health and the response engine
// (obligations, deadlines, routing, escalation, callbacks, people's actions).
// Loads the real migrations in order; synthetic data only.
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
const U = { owner: uuid(1), manager: uuid(2), ahmed: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6) };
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
// --next-action: the same scenarios on top of the Phase 3 next-action engine
// and the Phase 4 sales journey.
if (process.argv.includes('--next-action') || process.argv.includes('--monitoring')) { await db.exec(file('_alkhoyool_level_zero_next_action.sql')); await db.exec(file('_alkhoyool_level_zero_journey.sql')); }
// --monitoring: also on top of Phase 5. Its inventory and foundation fixes need
// those functions; escalations are switched to live so the notifications below
// are asserted as before (Phase 5 defaults to log_only: alk_escalation_log).
if (process.argv.includes('--monitoring')) {
  const stubs = {
    'alkhoyool_private.inventory_action(text,uuid,uuid,jsonb)': `CREATE FUNCTION alkhoyool_private.inventory_action(p_action text,p_unit uuid DEFAULT NULL,p_transaction uuid DEFAULT NULL,p_payload jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql AS $f$ BEGIN IF NOT (alkhoyool_private.is_foundation_administrator() OR (p_action='settings')) THEN RETURN NULL; END IF; RETURN NULL; END $f$`,
    'alkhoyool_private.reservation_document(uuid,uuid,jsonb,jsonb)': `CREATE FUNCTION alkhoyool_private.reservation_document(p_request uuid,p_unit uuid,p_payload jsonb,p_template jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$ BEGIN IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.manage')) THEN RETURN NULL; END IF; RETURN NULL; END $f$`,
    'alkhoyool_private.inventory_attach_document(uuid,uuid)': `CREATE FUNCTION alkhoyool_private.inventory_attach_document(p_document uuid,p_file uuid) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.manage')) THEN RETURN; END IF; END $f$`,
    'public.alkhoyool_inventory_documents': 'CREATE TABLE public.alkhoyool_inventory_documents(id uuid PRIMARY KEY, snapshot jsonb, transaction_id uuid)',
    'public.alkhoyool_inventory_events': 'CREATE TABLE public.alkhoyool_inventory_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), unit_id uuid, transaction_id uuid, action text, before_status text, after_status text, actor_id uuid, details jsonb)',
  };
  for (const [name, sql] of Object.entries(stubs)) {
    const exists = (await db.query(name.includes('(') ? 'select to_regprocedure($1) is not null as e' : 'select to_regclass($1) is not null as e', [name])).rows[0].e;
    if (!exists) await db.exec(sql);
  }
  await db.exec(file('_alkhoyool_level_zero_monitoring.sql'));
  await db.exec(`UPDATE alk_workspaces SET settings = jsonb_set(settings, '{escalation,mode}', '"live"') WHERE kind = 'sales'`);
}
// The catalog cleanup (20261010200000) follows the Level Zero chain.
if (process.argv.includes('--next-action') || process.argv.includes('--monitoring')) await db.exec(file('_alkhoyool_sales_remove_offers_and_payment_followup.sql'));
// Then the working schedules and service rules (20261010200100). Shifts are
// replaced by schedules (set up equivalently below); the service rules are
// switched off so these Phase 2 checks exercise the fallback to the Phase 0
// targets (the rules themselves: test-service-rules-database).
const SCHEDULES = process.argv.includes('--next-action') || process.argv.includes('--monitoring');
if (SCHEDULES) {
  await db.exec(file('_alkhoyool_sales_schedules_service_rules.sql'));
  await db.exec(file('_alkhoyool_sales_duty_roster.sql'));
  await db.exec(`UPDATE alk_service_rules SET enabled = false`);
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
const obligation = async (phone) => (await q(`select * from alk_response_obligations where customer_phone=public.ksa_phone_canon($1) order by created_at desc, first_arrival_at desc limit 1`, [phone]))[0];
const notes = async (kind) => (await q('select user_id, dedupe_key, created_at from notifications where kind=$1 order by created_at', [kind])).map((n) => ({ ...n, user: who(n.user_id) }));

// ManyChat mirror fixtures.
let seq = 0;
const HUMAN = { kind: 'text', bot: false, senderSource: { user_id: '77' }, authorLabel: 'Synthetic agent' };
const BOT = { kind: 'text', bot: true };
const mcContact = async (contact, phone) => q(`insert into alkhoyool_manychat_contacts(account_id,contact_id,display_name,phone,whatsapp_id) values('1569714',$1,'Synthetic',$2,$3)
  on conflict do nothing`, [contact, phone, phone && wa(phone)]);
const wa = (phone) => phone.replace(/^0/, '966');
const item = async (contact, direction, local, payload, text = 'Synthetic message', event) => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'message',$3,$4,$5,$6,$7,$8,$9)`,
    [contact, 'key' + seq, event ?? 'event' + seq, event ? seq : 0, direction, seq, riyadh(local), text, JSON.stringify(payload ?? (direction === 'out' ? HUMAN : { kind: 'text' }))]);
  return event ?? 'event' + seq;
};
const call = async (fields) => {
  const id = crypto.randomUUID();
  await q(`insert into call_logs(id,channel_id,direction,status,caller_number,callee_number,contact_phone,agent_user_id,agent_name,pickup_time,creation_time,provider)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'maqsam')`, [id, uuid(900), fields.direction ?? 'inbound', fields.status, fields.direction === 'outbound' ? '0110000000' : fields.phone,
    fields.direction === 'outbound' ? fields.phone : '0110000000', fields.phone, fields.agent ?? null, fields.agent ? who(fields.agent) : null,
    fields.pickup ? riyadh(fields.pickup) : null, riyadh(fields.at)]);
  return id;
};

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

// ---------------------------------------------------------------- setup: people and shifts
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
if (!SCHEDULES) {
  const shifts = (await scalar('select public.alk_coverage_workspace($1)', [SALES])).shifts;
  const cs = shifts.find((s) => s.coverage === 'customer_service');
  const evening = shifts.find((s) => s.coverage === 'sales');
  await cover('shift_save', { ...cs, members: [{ user_id: U.ahmed, level: 'primary' }, { user_id: U.manager, level: 'backup' }] });
  // Sunday–Thursday evenings: Yusuf; Friday–Saturday: Nora (plan section 3).
  await cover('shift_save', { ...evening, days: [0, 1, 2, 3, 4], members: [{ user_id: U.yusuf }, { user_id: U.manager, level: 'backup' }] });
  await cover('shift_save', { coverage: 'sales', name_en: 'Sales weekend', days: [5, 6], start_time: '16:00', end_time: '22:00', sort: 3,
    members: [{ user_id: U.nora }, { user_id: U.manager, level: 'backup' }] });
} else {
  // The same staffing as working schedules: customer service (Ahmed) by its
  // role default; Yusuf's own evenings Sun–Thu, Nora's Fri–Sat; the manager
  // backs up customer service and the evenings.
  await cover('member_schedule_save', { user_id: U.yusuf, days: [0, 1, 2, 3, 4], start_time: '16:00', end_time: '22:00' });
  await cover('member_schedule_save', { user_id: U.nora, days: [5, 6], start_time: '16:00', end_time: '22:00' });
  await cover('member_schedule_save', { user_id: U.manager, role_id: await role('customer_service'), level: 'backup', days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00' });
  await cover('member_schedule_save', { user_id: U.manager, role_id: await role('agent'), level: 'backup', days: [0, 1, 2, 3, 4, 5, 6], start_time: '16:00', end_time: '22:00' });
}
{
  // Ahmed is away Monday 08:00–10:00 with nobody covering.
  await cover('absence_save', { user_id: U.ahmed, starts_at: riyadh('2027-01-04T08:00'), ends_at: riyadh('2027-01-04T10:00') });
  // Tuesday is closed (synthetic holiday).
  await cover('closure_save', { label: 'Synthetic closure', kind: 'closure', starts_on: '2027-01-05' });
}
await reset();

await test('defaults: capture off, health and acknowledgement settings normalized; nothing captured while off', async () => {
  const s = await scalar('select settings from alk_workspaces where id=$1', [SALES]);
  assert.equal(s.capture.enabled, false);
  assert.equal(s.capture.since, null);
  assert.equal(s.health.stale_minutes, 10);
  assert.equal(s.outside_hours.ack_template, 'outside_hours_ack');
  assert.equal(s.targets.message_response_minutes, 5);
  await mcContact('100', '0501000100');
  await item('100', 'in', '2027-01-03T10:00');
  await call({ phone: '0501000100', status: 'missed', at: '2027-01-03T10:01' });
  assert.equal(await scalar('select count(*)::int from alk_contacts'), 0);
  assert.equal(await scalar('select count(*)::int from alk_response_obligations'), 0);
  // A settings save that does not mention capture keeps it; unknown keys are rejected.
  await as(U.owner);
  await assert.rejects(cover('ops_settings_save', { health: { stale_minutes: 0 } }), /stale after 1–1440/);
  await as(U.owner);
  await assert.rejects(cover('ops_settings_save', { capture: { enabled: 'yes' } }), /capture.enabled/);
  await as(U.owner);
  const out = await cover('ops_settings_save', { health: { stale_minutes: 15 } });
  assert.equal(out.settings.health.stale_minutes, 15);
  assert.equal(out.settings.capture.enabled, false);
  await reset();
  // Activation (a reviewed change; see docs/level-zero.md).
  await q(`update alk_workspaces set settings = jsonb_set(settings, '{capture}', '{"enabled":true,"since":"2027-01-01T00:00:00Z"}') where id=$1`, [SALES]);
  await as(U.owner);
  const kept = await cover('ops_settings_save', { health: { stale_minutes: 10 } });
  assert.equal(kept.settings.capture.enabled, true, 'saving other settings keeps capture on');
});

// With the duty roster (20261010200200, loaded with the schedules) there are no
// backups: the warning before the deadline goes to the person on duty.
const WARN = SCHEDULES ? { kind: 'level_zero_due_soon', user: 'ahmed', event: 'due_soon_warned' } : { kind: 'level_zero_backup_warning', user: 'manager', event: 'backup_warned' };
await test('scenario 1: Sunday 10:00 → customer service, due 10:05; the holder (before: the backup) warned 10:03; late and supervisor at 10:05', async () => {
  await mcContact('101', '0501000101');
  await item('101', 'in', '2027-01-03T10:00', undefined, 'Is the project still available?');
  const contact = (await q(`select * from alk_contacts where source_table='alkhoyool_manychat_items' and customer_phone='966501000101'`))[0];
  assert.ok(contact.client_id, 'a new number becomes a client through the WhatsApp intake');
  assert.equal(contact.direction, 'inbound');
  assert.equal(contact.company_number, 'manychat:1569714');
  const o = await obligation('0501000101');
  assert.equal(o.status, 'open');
  assert.equal(o.coverage, 'customer_service');
  assert.equal(iso(o.due_at), riyadh('2027-01-03T10:05'));
  assert.equal(who(o.assigned_user_id), 'ahmed');
  assert.equal(who(o.backup_user_id), 'manager');
  assert.equal(o.client_id, contact.client_id);
  await tick('2027-01-03T10:02');
  assert.equal((await notes(WARN.kind)).length, 0);
  await tick('2027-01-03T10:03');
  const warned = await notes(WARN.kind);
  assert.deepEqual(warned.map((n) => n.user), [WARN.user]);
  if (SCHEDULES) assert.equal((await notes('level_zero_backup_warning')).length, 0, 'no backup warnings');
  await tick('2027-01-03T10:04');
  assert.equal((await notes(WARN.kind)).length, 1, 'warned once');
  await tick('2027-01-03T10:05');
  const late = await obligation('0501000101');
  assert.equal(late.status, 'late_open');
  assert.equal(iso(late.late_at), riyadh('2027-01-03T10:05'));
  assert.equal(iso(late.due_at), riyadh('2027-01-03T10:05'), 'the deadline never moves');
  assert.deepEqual((await notes('level_zero_late')).map((n) => n.user), ['manager'], 'new lead: real-time supervisor alert');
  assert.ok(late.events.some((e) => e.event === WARN.event) && late.events.some((e) => e.event === 'supervisor_alerted'));
});

await test('scenario 1b: primary absent without cover → the backup answers', async () => {
  await mcContact('102', '0501000102');
  await item('102', 'in', '2027-01-04T09:00');
  const o = await obligation('0501000102');
  assert.equal(who(o.assigned_user_id), 'manager');
  assert.equal(iso(o.due_at), riyadh('2027-01-04T09:05'));
});

await test('scenario 2: three messages 10:00/10:02/10:04, automation at 10:05, reply 10:06 → one obligation, late by one minute', async () => {
  const known = await client('0501000103', { client_owner: U.yusuf, client_stage: 'مهتم' });
  await mcContact('103', '0501000103');
  for (const t of ['10:00', '10:02', '10:04']) await item('103', 'in', '2027-01-04T' + t);
  let o = await obligation('0501000103');
  assert.equal(o.source_ids.length, 3);
  assert.equal(iso(o.due_at), riyadh('2027-01-04T10:05'), 'the oldest unanswered message sets the deadline');
  assert.equal(o.client_id, known, 'existing client attached');
  assert.equal(who(o.assigned_user_id), 'ahmed', 'owner is not on the customer-service shift');
  await tick('2027-01-04T10:05');
  await item('103', 'out', '2027-01-04T10:05:30', BOT, 'Automatic acknowledgement');
  o = await obligation('0501000103');
  assert.equal(o.status, 'late_open', 'automation never satisfies an obligation');
  await item('103', 'out', '2027-01-04T10:06', HUMAN, 'Yes, still available');
  o = await obligation('0501000103');
  assert.equal(o.status, 'late_responded');
  assert.equal(o.resolution, 'human_reply');
  assert.equal(o.responder_label, 'Synthetic agent');
  assert.equal((new Date(o.responded_at) - new Date(o.due_at)) / 60000, 1);
  assert.equal(await scalar(`select count(*)::int from alk_response_obligations where customer_phone='966501000103'`), 1);
  assert.equal(await scalar(`select count(*)::int from alk_contacts where customer_phone='966501000103' and responded_at is not null and direction='inbound'`), 3);
  // A new message after the reply opens a new obligation.
  await item('103', 'in', '2027-01-04T10:10');
  assert.equal(await scalar(`select count(*)::int from alk_response_obligations where customer_phone='966501000103'`), 2);
  assert.equal((await obligation('0501000103')).status, 'open');
});

await test('scenario 3: Thursday 21:58 → due Friday 16:03, kept across the shift end and reassigned at the next opening', async () => {
  await mcContact('104', '0501000104');
  await item('104', 'in', '2027-01-07T21:58');
  let o = await obligation('0501000104');
  assert.equal(o.coverage, 'sales');
  assert.equal(who(o.assigned_user_id), 'yusuf');
  assert.equal(iso(o.due_at), riyadh('2027-01-08T16:03'));
  await tick('2027-01-07T22:05');
  o = await obligation('0501000104');
  assert.equal(who(o.assigned_user_id), 'yusuf', 'nobody on shift: the assignee stays until someone is');
  await tick('2027-01-08T16:00');
  o = await obligation('0501000104');
  assert.equal(who(o.assigned_user_id), 'nora');
  assert.equal(iso(o.due_at), riyadh('2027-01-08T16:03'), 'original deadline kept');
  assert.ok(o.events.some((e) => e.event === 'reassigned' && who(e.previous) === 'yusuf'));
});

await test('scenario 4: Friday 09:00 → acknowledgement held (never sent), due 16:05, assigned at opening', async () => {
  await q(`update alk_workspaces set settings = jsonb_set(settings, '{outside_hours,ack_enabled}', 'true') where id=$1`, [SALES]);
  await mcContact('105', '0501000105');
  await item('105', 'in', '2027-01-08T09:00');
  await item('105', 'in', '2027-01-08T09:10');
  let o = await obligation('0501000105');
  assert.equal(o.outside_hours, true);
  assert.equal(o.assigned_user_id, null);
  assert.equal(iso(o.due_at), riyadh('2027-01-08T16:05'));
  const held = await q(`select * from alk_customer_outbox where customer_phone='966501000105'`);
  assert.equal(held.length, 1, 'one acknowledgement per thread and opening');
  assert.equal(held[0].status, 'held_capability_off');
  assert.equal(held[0].template, 'outside_hours_ack');
  assert.equal(iso(held[0].payload.next_open), riyadh('2027-01-08T16:00'));
  await tick('2027-01-08T16:00');
  o = await obligation('0501000105');
  assert.equal(who(o.assigned_user_id), 'nora');
  assert.equal(o.status, 'open');
  assert.equal(await scalar('select count(*)::int from alkhoyool_manychat_reply_outbox'), 0, 'nothing was queued for the real sender');
  assert.equal(await scalar('select count(*)::int from push_outbox'), 0, 'no device pushes');
  await q(`update alk_workspaces set settings = jsonb_set(settings, '{outside_hours,ack_enabled}', 'false') where id=$1`, [SALES]);
});

await test('scenario 7: missed call → callback task due in five covered minutes; unanswered callback → normal follow-up', async () => {
  const known = await client('0501000106', { client_owner: U.yusuf, client_stage: 'مهتم' });
  const callId = await call({ phone: '0501000106', status: 'no_answer', at: '2027-01-04T11:00' });
  const contact = (await q(`select * from alk_contacts where source_table='call_logs' and source_id=$1`, [callId]))[0];
  assert.equal(contact.outcome, 'missed');
  assert.equal(contact.client_id, known);
  const task = await data(contact.task_id);
  assert.equal(task.followup_type[0], 'missed_call_callback');
  assert.equal(iso(task.scheduled_datetime), riyadh('2027-01-04T11:05'));
  assert.equal(task.missed_call_id, callId);
  // A repeated status update or a second mirror of the same call adds nothing.
  await q(`update call_logs set status='missed' where id=$1`, [callId]);
  await scalar(`select alkhoyool_private.sales_intake($1,'missed_call',$2)`, ['maqsam:' + callId + ':missed', JSON.stringify({ phone: '0501000106', call_id: callId })]);
  assert.equal(await scalar(`select count(*)::int from alk_contacts where source_id=$1`, [callId]), 1);
  assert.equal(await scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1 and r.data->>'followup_status'='open'`, [known]), 1);
  await q(`update records set data=data||$2::jsonb where id=$1`, [contact.task_id, JSON.stringify({ call_result: 'no_answer', actual_datetime: riyadh('2027-01-04T11:04'), followup_status: 'completed' })]);
  const open = await q(`select r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1 and r.data->>'followup_status'='open'`, [known]);
  assert.deepEqual(open.map((t) => t.data.followup_type[0]), ['whatsapp_follow_up']);
  assert.equal((await data(known)).client_stage, 'مهتم', 'the callback outcome never moves the stage');
});

await test('missed call from a new number: the client is created and its first call is the callback; closure day → next opening + 15', async () => {
  const callId = await call({ phone: '0501000107', status: 'missed', at: '2027-01-04T12:00' });
  const contact = (await q(`select * from alk_contacts where source_id=$1`, [callId]))[0];
  const task = await data(contact.task_id);
  assert.equal(task.followup_type[0], 'appointment_booking_call');
  assert.equal(task.missed_call_id, callId);
  assert.equal(iso(task.scheduled_datetime), riyadh('2027-01-04T12:05'));
  assert.equal(await scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1`, [contact.client_id]), 1);
  // Tuesday is closed: the next opening is Wednesday 08:00, plus the outside-hours callback offset.
  const closed = await call({ phone: '0501000108', status: 'missed', at: '2027-01-05T10:00' });
  const t2 = await data((await q(`select task_id from alk_contacts where source_id=$1`, [closed]))[0].task_id);
  assert.equal(iso(t2.scheduled_datetime), riyadh('2027-01-06T08:15'));
});

await test('an answered call satisfies the customer’s open message obligation', async () => {
  await mcContact('109', '0501000109');
  await item('109', 'in', '2027-01-06T09:00');
  await call({ phone: '0501000109', status: 'completed', at: '2027-01-06T09:02', pickup: '2027-01-06T09:02', agent: U.ahmed });
  const o = await obligation('0501000109');
  assert.equal(o.status, 'responded');
  assert.equal(o.resolution, 'answered_call');
  assert.equal(who(o.responded_by), 'ahmed');
});

await test('a reply collected before the message it answers still resolves the obligation', async () => {
  await mcContact('110', '0501000110');
  await item('110', 'out', '2027-01-06T09:30', HUMAN);
  await item('110', 'in', '2027-01-06T09:28');
  const o = await obligation('0501000110');
  assert.equal(o.status, 'responded');
  assert.equal(iso(o.responded_at), riyadh('2027-01-06T09:30'));
});

await test('ManyChat capture is idempotent, links ambiguous phones as exceptions and never breaks the collector', async () => {
  await mcContact('111', '0501000111');
  const ev = await item('111', 'in', '2027-01-06T10:00', undefined, 'part 1', 'shared-event');
  await item('111', 'in', '2027-01-06T10:00', undefined, 'part 2', ev);
  assert.equal(await scalar(`select count(*)::int from alk_contacts where customer_phone='966501000111'`), 1, 'one contact per source event');
  assert.equal((await obligation('0501000111')).source_ids.length, 1);
  // Two clients share a phone: the intake refuses, the contact is still logged and answered.
  await client('0501000112'); await client('0501000112');
  await mcContact('112', '0501000112');
  await item('112', 'in', '2027-01-06T10:01');
  const c = (await q(`select * from alk_contacts where customer_phone='966501000112'`))[0];
  assert.equal(c.client_id, null);
  assert.match(c.exception, /assignment_exception: Multiple clients/);
  assert.equal((await obligation('0501000112')).status, 'open');
  // A failure inside capture becomes a system alert; the mirror insert succeeds.
  await db.exec('ALTER TABLE alk_response_obligations RENAME TO alk_response_obligations_moved');
  await mcContact('113', '0501000113');
  await item('113', 'in', '2027-01-06T10:02');
  await db.exec('ALTER TABLE alk_response_obligations_moved RENAME TO alk_response_obligations');
  assert.equal(await scalar(`select count(*)::int from alkhoyool_manychat_items where contact_id='113'`), 1);
  assert.equal(await scalar(`select count(*)::int from system_alerts where kind='level_zero_capture_failed'`), 1);
  assert.equal(await scalar(`select count(*)::int from alk_contacts where customer_phone='966501000113'`), 0, 'the failed capture rolled back cleanly');
});

await test('a Lost client still gets an obligation; when late it goes to the digest, not a real-time alert', async () => {
  const lost = await client('0501000114', { client_owner: U.yusuf, client_stage: 'خاسر', client_status: 'غير مهتم' });
  await mcContact('114', '0501000114');
  await item('114', 'in', '2027-01-06T11:00');
  const o = await obligation('0501000114');
  assert.equal(o.client_id, lost);
  assert.equal(o.status, 'open');
  assert.equal((await data(lost)).client_stage, 'خاسر', 'intake does not rewrite the closed deal');
  await tick('2027-01-06T11:06');
  assert.equal((await obligation('0501000114')).status, 'late_open');
  assert.equal(await scalar('select count(*)::int from notifications where dedupe_key=$1', ['level_zero_late:' + o.id]), 0, 'no real-time alert for a lost client');
  assert.equal((await obligation('0501000114')).supervisor_notified_at, null);
  const digest = await notes('level_zero_digest');
  assert.ok(digest.length >= 1 && digest.every((n) => n.user === 'manager'));
  assert.ok((await obligation('0501000114')).digested_at);
  await tick('2027-01-06T11:07');
  assert.equal((await notes('level_zero_digest')).length, digest.length, 'digested once');
});

await test('"No reply needed" requires a reason (and a note for other); only the responsible people may use it', async () => {
  await mcContact('115', '0501000115');
  await item('115', 'in', '2027-01-06T12:00', { kind: 'text' }, 'Thanks!');
  const o = await obligation('0501000115');
  assert.equal(who(o.assigned_user_id), 'ahmed');
  const noReply = (reason, note) => scalar('select public.alk_obligation_no_reply_needed($1,$2,$3)', [o.id, reason, note]);
  await as(U.ahmed);
  await assert.rejects(noReply('because', null), /Choose why/);
  await as(U.ahmed);
  await assert.rejects(noReply('other', '  '), /note is required/);
  // Someone who is never responsible: the on-duty check uses the real clock,
  // so a shift member (e.g. Nora on Fri–Sat evenings) would pass at those times.
  await as(U.outsider);
  await assert.rejects(noReply('thanks_or_emoji', null), /Unknown obligation|Only the assignee|Sales membership required/);
  await as(U.ahmed);
  const done = await noReply('thanks_or_emoji', null);
  assert.equal(done.status, 'no_reply_needed');
  assert.equal(done.resolution, 'thanks_or_emoji');
  assert.equal(who(done.responded_by), 'ahmed');
  await as(U.ahmed);
  await assert.rejects(noReply('spam', null), /already been handled/);
});

await test('"I\'ll get back by…" creates a promised_answer task for the responder and answers the obligation', async () => {
  const known = await client('0501000116', { client_owner: U.nora, client_stage: 'مهتم' });
  await mcContact('116', '0501000116');
  await item('116', 'in', '2027-01-06T17:00');
  const o = await obligation('0501000116');
  assert.equal(who(o.assigned_user_id), 'yusuf', 'owner Nora is not on the Wednesday evening shift');
  const due = new Date(Date.now() + 86400000).toISOString();
  await as(U.yusuf);
  await assert.rejects(scalar('select public.alk_obligation_promise($1,$2,$3)', [o.id, new Date(Date.now() - 60000).toISOString(), 'Price list']), /future time/);
  await as(U.yusuf);
  await assert.rejects(scalar('select public.alk_obligation_promise($1,$2,$3)', [o.id, due, '']), /Say what/);
  await as(U.yusuf);
  const done = await scalar('select public.alk_obligation_promise($1,$2,$3)', [o.id, due, 'Send the payment plan']);
  await reset();
  assert.equal(done.resolution, 'promised');
  assert.ok(['responded', 'late_responded'].includes(done.status));
  const task = await data(done.promised_task_id);
  assert.equal(task.followup_type[0], 'promised_answer');
  assert.equal(task.sales_rep, U.yusuf);
  assert.equal(task.client_id, known);
  assert.equal(iso(task.scheduled_datetime), iso(due));
  assert.equal(task.promise_note, 'Send the payment plan');
  assert.equal((await data(known)).client_owner, U.nora, 'ownership unchanged');
  // Completing the promise uses the catalog outcome.
  await q(`update records set data=data||$2::jsonb where id=$1`, [done.promised_task_id, JSON.stringify({ call_result: 'answer_given', actual_datetime: new Date().toISOString(), followup_status: 'completed' })]);
  assert.equal((await data(done.promised_task_id)).followup_status, 'completed');
});

await test('visibility: agents see their own obligations; managers see all; the board lists work and callbacks', async () => {
  const total = await scalar('select count(*)::int from alk_response_obligations');
  await as(U.yusuf);
  const mine = await q('select assigned_user_id, backup_user_id, client_id from alk_response_obligations');
  assert.ok(mine.length > 0 && mine.length < total, 'an agent sees some, not all');
  assert.ok(!mine.some((o) => o.assigned_user_id === U.ahmed && o.client_id === null), 'unlinked work of others stays hidden from agents');
  await as(U.outsider);
  assert.equal(await scalar('select count(*)::int from alk_response_obligations'), 0);
  await assert.rejects(scalar('select public.alk_response_board(false)'), /Sales membership/);
  await as(U.manager);
  const all = await scalar('select count(*)::int from alk_response_obligations');
  assert.equal(all, await (async () => { await reset(); return scalar('select count(*)::int from alk_response_obligations'); })());
  await as(U.manager);
  const board = await scalar('select public.alk_response_board(true)');
  assert.equal(board.is_manager, true);
  assert.equal(board.capture_enabled, true);
  assert.ok(board.obligations.every((o) => ['open', 'late_open'].includes(o.status)));
  assert.ok(board.obligations.some((o) => o.customer_phone === '966501000112' && o.exception));
  assert.ok(board.missed_callbacks.length >= 2);
  await as(U.ahmed);
  const own = await scalar('select public.alk_response_board(true)');
  assert.ok(own.obligations.every((o) => o.assigned_user_id === U.ahmed || o.backup_user_id === U.ahmed || o.assigned_user_id === null), 'non-managers never get the team view');
});

await test('connection health: stale collector raises one alert and one supervisor notification, then resolves', async () => {
  const now = '2027-01-06T13:00';
  let health = await q('select * from alkhoyool_private.channel_health($1)', [riyadh(now)]);
  assert.deepEqual(health.map((h) => h.channel_key).sort(), ['manychat_collector', 'manychat_replies'], 'no sync row yet; Maqsam tables absent');
  assert.ok(health.every((h) => h.status === 'off'), 'everything is off until enabled');
  await q(`update alkhoyool_manychat_collector set enabled=true, heartbeat_at=$1`, [riyadh('2027-01-06T12:30')]);
  await q(`insert into alkhoyool_manychat_sync(account_id,state,last_successful_at) values('1569714','ready',$1)`, [riyadh('2027-01-06T12:58')]);
  health = await q('select * from alkhoyool_private.channel_health($1)', [riyadh(now)]);
  assert.equal(health.find((h) => h.channel_key === 'manychat_collector').status, 'stale');
  assert.equal(health.find((h) => h.channel_key === 'manychat_sync').status, 'ok');
  await tick(now);
  await tick('2027-01-06T13:01');
  assert.equal(await scalar(`select count(*)::int from system_alerts where kind='level_zero_channel:manychat_collector' and resolved_at is null`), 1);
  assert.deepEqual((await notes('level_zero_channel')).map((n) => n.user), ['manager']);
  await q(`update alkhoyool_manychat_collector set heartbeat_at=$1, error_code=null`, [riyadh('2027-01-06T13:02')]);
  await tick('2027-01-06T13:03');
  assert.equal(await scalar(`select count(*)::int from system_alerts where kind like 'level_zero_channel:%' and resolved_at is null`), 0);
  await q(`update alkhoyool_manychat_collector set error_code='source_unavailable'`);
  await tick('2027-01-06T13:04');
  assert.equal(await scalar(`select severity from system_alerts where kind='level_zero_channel:manychat_collector' and resolved_at is null`), 'error');
  await as(U.manager);
  assert.equal(await scalar(`select status from alk_channel_health where channel_key='manychat_collector'`), 'error');
  await as(U.outsider);
  assert.equal(await scalar('select count(*)::int from alk_channel_health'), 0);
});

await test('catalog and model: new follow-up types are in the live catalog with the generated outcomes; options appended', async () => {
  const live = await scalar('select catalog from alk_sales_policy');
  const seed = JSON.parse(readFileSync('config/sales-catalog.json', 'utf8'));
  // The whole generated catalog (which has grown since) is applied and checked
  // by the Phase 3 migration: scripts/test-next-action-database.mjs.
  for (const type of ['missed_call_callback', 'promised_answer']) {
    const a = live.followup_types.find((t) => t.type === type);
    const b = seed.followup_types.find((t) => t.type === type);
    assert.deepEqual(a.allowed_outcomes.map((o) => [o.value, o.next_action_preview]), b.allowed_outcomes.map((o) => [o.value, o.next_action_preview]), type);
  }
  const fields = (await scalar(`select schema from models where name='followups'`)).sections[0].fields;
  assert.ok(fields.find((f) => f.name === 'call_result').options.some((o) => o.value === 'callback_reached'));
  assert.equal(fields.find((f) => f.name === 'call_result').options[0].id, 'o1', 'existing option ids kept');
  assert.ok(fields.find((f) => f.name === 'followup_type').options.some((o) => o.value === 'promised_answer'));
});

await test('the ops tick is service-only and reports each step', async () => {
  await as(U.owner);
  await assert.rejects(scalar('select public.alk_ops_tick()'), /permission denied/);
  const out = await tick('2027-01-06T14:00');
  assert.equal(typeof out.sales_sweep, 'number');
  assert.ok(out.responses && out.health);
  assert.equal(out.responses_error, undefined);
});

console.log(`\n${passed} response database checks passed. Embedded PostgreSQL, synthetic data only.`);
await db.close();
