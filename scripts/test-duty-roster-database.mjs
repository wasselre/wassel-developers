// Local PGlite checks for the Sales duty roster (owner decisions, 2026-10-10;
// migration 20261010200200): duties on role default blocks and on personal
// overrides (add, remove, another role's duties, dated, time off); who holds
// which duty when; routing inside a duty (owner first, then the least busy,
// deterministic); no backups (the pre-deadline warning goes to the holder);
// misses attributed to the holder at the time; the four standards with the
// shared hours; rule 4 measuring only ad leads and broadcast replies through
// configured markers ("not measured" for the rest); incoming-call alert
// recipients = whoever holds inbound_calls now; missed-call callbacks (live
// and imported from Maqsam) with an in-app notification for the routed
// holder; My Work's duty line, planned work inside own follow-up hours, the
// right-now panel and gaps.
//
// Loads the real migrations in release order (Sales, Inventory, reservation
// documents, workspaces, Level Zero phases 0–5, the Maqsam incoming alerts and
// voice mapping, the catalog cleanup, the schedules/service rules and this
// migration). Synthetic data only; every time is explicit (a synthetic week,
// Sun 2027-01-03 … Sat 2027-01-09, Riyadh), except the incoming-alert checks,
// which pin the roster around the real clock so they pass at any time.
// Nothing is sent: notifications are in-app rows, pushes are only queued
// delivery rows of the existing (disabled by default) alert path.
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
-- The device registry the incoming-call alerts deliver to (shape as in production).
CREATE TABLE public.push_subscriptions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES public.users, auth_uid uuid NOT NULL,
  endpoint text UNIQUE NOT NULL, p256dh text NOT NULL, auth text NOT NULL, failure_count integer DEFAULT 0, last_success_at timestamptz);
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.files(id uuid PRIMARY KEY, mime_type text, record_id uuid, uploaded_by_user_id uuid, storage_path text, storage_bucket text DEFAULT 'wassel-files');
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text, metadata jsonb);
CREATE TABLE public.wassel_documents(file_id uuid, content_json jsonb);
CREATE TABLE public.document_templates(id uuid, file_id uuid, model_id uuid, is_active boolean, template_key text);
CREATE TABLE public.record_save_blocks(record_id uuid PRIMARY KEY, model_id uuid, blocked_until timestamptz, reason text, created_by uuid, mode text);
CREATE TABLE public.session_save_blocks(session_id text PRIMARY KEY, mode text, blocked_until timestamptz);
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
  '_alkhoyool_level_zero_journey.sql', '_alkhoyool_level_zero_monitoring.sql']) await load(suffix);
// Main's Maqsam importer runs its staging with alkhoyool.maqsam_import =
// client_link_only so the Level Zero call trigger skips imported calls
// (20261010145241 recreates the trigger with this condition; the rest of that
// migration needs the production file and storage tables, not loaded here).
await db.exec(`CREATE OR REPLACE TRIGGER zz_alk_capture_call AFTER INSERT OR UPDATE OF status ON public.call_logs FOR EACH ROW
  WHEN (pg_catalog.current_setting('alkhoyool.maqsam_import', true) IS DISTINCT FROM 'client_link_only') EXECUTE FUNCTION alkhoyool_private.capture_call_log()`);
for (const suffix of ['_alkhoyool_maqsam_incoming_alerts.sql', '_alkhoyool_maqsam_voice_receiving.sql', '_alkhoyool_sales_remove_offers_and_payment_followup.sql',
  '_alkhoyool_sales_schedules_service_rules.sql', '_alkhoyool_sales_duty_roster.sql']) await load(suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const SALES = await scalar(`select id from alk_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from alk_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.alk_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const cover = async (action, payload) => scalar('select public.alk_coverage_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const riyadh = (local) => new Date(local + '+03:00').toISOString();
const iso = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());
const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const insert = async (name, d, id = crypto.randomUUID(), created = null) => {
  await q('insert into records(id,model_id,data,created_at) values($1,$2,$3,coalesce($4::timestamptz, now()))', [id, await model(name), JSON.stringify(d), created]);
  return id;
};
const OLD = '2025-12-01T09:00:00Z';
const client = async (phone, extra = {}) => insert('clients', { client_name: 'Synthetic ' + phone, phone_number: phone, initial_action: 'none', ...extra }, crypto.randomUUID(), OLD);
const tasksOf = async (cid) => q(`select r.id, r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1 order by r.created_at, r.id`, [cid]);
const openOf = async (cid) => (await tasksOf(cid)).filter((t) => ['open', 'in_progress'].includes(t.data.followup_status));
const typeOf = (t) => t.data.followup_type[0];
const openOfType = async (cid, type) => (await openOf(cid)).find((t) => typeOf(t) === type);
const rep = (t) => who(Array.isArray(t.data.sales_rep) ? t.data.sales_rep[0] : t.data.sales_rep);
const tick = async (local) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.alk_ops_tick($1)', [riyadh(local)]); } finally { await reset(); } };
const reportAt = async (fromLocal, toLocal, nowLocal) => scalar('select alkhoyool_private.lz_report($1,$2,$3,null,true,$4)', [SALES, riyadh(fromLocal), riyadh(toLocal), riyadh(nowLocal)]);
const holders = async (duty, local) => (await q('select * from alkhoyool_private.duty_holders($1,$2,$3)', [SALES, duty, riyadh(local)]))
  .map((r) => (r.covering_for ? `${who(r.user_id)}(for ${who(r.covering_for)})` : who(r.user_id)));
const route = async (duty, cid, local) => {
  const r = (await q('select * from alkhoyool_private.duty_route_at($1,$2,$3,$4,null)', [SALES, duty, cid, riyadh(local)]))[0];
  return { user: r.user_id ? who(r.user_id) : null, rule: r.rule, at: iso(r.routed_at) };
};
const due = async (what, local) => {
  const r = (await q('select * from alkhoyool_private.sr_due($1, alkhoyool_private.sr_rule($1,$2), $3)', [SALES, what, riyadh(local)]))[0];
  return { scheduled: iso(r.scheduled_at), due: iso(r.due_at), inside: r.inside };
};
const rule = async (what) => scalar('select alkhoyool_private.sr_rule($1,$2)', [SALES, what]);
const saveRule = async (user, patch) => {
  const current = (await scalar('select to_jsonb(r) from alk_service_rules r where workspace_id=$1 and key=$2', [SALES, patch.key])) ?? {};
  return asUser(user, () => cover('service_rule_save', { ...current, ...patch }));
};
const rejects = async (promise, pattern) => { await assert.rejects(promise, pattern); await reset(); };
const notes = async (user, kind) => q(`select * from notifications where user_id=$1 and kind=$2 order by created_at, id`, [user, kind]);
const logged = async (user, kind) => q(`select * from alk_escalation_log where user_id=$1 and kind=$2 order by at, id`, [user, kind]);

// ManyChat mirror and call fixtures.
let seq = 0;
const HUMAN = { kind: 'text', bot: false, senderSource: { user_id: '77' }, authorLabel: 'Synthetic agent' };
const wa = (phone) => phone.replace(/^0/, '966');
const mcContact = async (contact, phone, profile = {}) => q(`insert into alkhoyool_manychat_contacts(account_id,contact_id,display_name,phone,whatsapp_id,profile)
  values('1569714',$1,'Synthetic',$2,$3,$4) on conflict do nothing`, [contact, phone, wa(phone), JSON.stringify(profile)]);
const message = async (contact, local, direction = 'in', payload = null) => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'message',$3,0,$4,$5,$6,'Synthetic message',$7)`,
    [contact, 'key' + seq, 'event' + seq, direction, seq, riyadh(local), JSON.stringify(payload ?? (direction === 'out' ? HUMAN : { kind: 'text' }))]);
};
const tagAdded = async (contact, local, tag) => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'system',$3,0,null,$4,$5,'',$6)`,
    [contact, 'key' + seq, 'event' + seq, seq, riyadh(local), JSON.stringify({ sourceEventType: 'tag_added', model: { tag_name: tag } })]);
};
const call = async (fields) => {
  const id = fields.id ?? crypto.randomUUID();
  await q(`insert into call_logs(id,channel_id,direction,status,caller_number,callee_number,contact_phone,agent_user_id,agent_name,pickup_time,creation_time,provider)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'maqsam')`, [id, uuid(900), fields.direction ?? 'inbound', fields.status, fields.direction === 'outbound' ? '0110000000' : fields.phone,
    fields.direction === 'outbound' ? fields.phone : '0110000000', fields.phone, fields.agent ?? null, fields.agent ? who(fields.agent) : null,
    fields.pickup ? riyadh(fields.pickup) : null, riyadh(fields.at)]);
  return id;
};
const contactOf = async (callId) => (await q(`select * from alk_contacts where source_table='call_logs' and source_id=$1`, [callId]))[0];
const obligationOf = async (phone) => (await q(`select * from alk_response_obligations where customer_phone=$1 order by created_at desc limit 1`, [wa(phone)]))[0];

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) {
    console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ') ?? '');
    await reset(); console.error('system alerts:', JSON.stringify(await q(`select kind, detail from system_alerts order by id desc limit 5`)));
    process.exit(1);
  }
}

// ---------------------------------------------------------------- people: roles only (no shifts)
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.salma, role_ids: [await role('agent')] });
await reset();
// Membership age is the deterministic tie-break: manager, ahmed, yusuf, nora, salma.
for (const [i, u] of [U.manager, U.ahmed, U.yusuf, U.nora, U.salma].entries()) {
  await q(`update alk_workspace_members set created_at = $2 where workspace_id=$1 and user_id=$3`, [SALES, new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), u]);
}
// Capture on since well before the synthetic week.
await q(`update alk_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-12-01T00:00:00Z'::text)) where id=$1`, [SALES]);
await q(`update alk_capture_log set at = '2026-12-01T00:00:00Z' where workspace_id=$1`, [SALES]);
const FOUR = ['inbound_calls', 'missed_call_callbacks', 'new_lead_calls', 'whatsapp_replies'];
const AGENTS = ['yusuf', 'nora', 'salma'];

await test('seed: role default blocks carry duties (Customer service Sun–Thu 08–16 the four customer-facing duties, Agent every day 16–22 all five); the four standards share Sun–Thu 08–22 / Fri–Sat 16–22 at 95% and point to their duty', async () => {
  const blocks = await q(`select r.key, s.days, s.start_time::text st, s.end_time::text et, s.duties from alk_role_schedules s join alk_workspace_roles r on r.id=s.role_id where s.workspace_id=$1 order by s.sort`, [SALES]);
  assert.deepEqual(blocks.map((b) => [b.key, b.days.join(''), b.st, b.et, [...b.duties].sort()]), [
    ['customer_service', '01234', '08:00:00', '16:00:00', FOUR],
    ['agent', '0123456', '16:00:00', '22:00:00', [...FOUR, 'own_followups'].sort()]]);
  const rules = await q(`select * from alk_service_rules where workspace_id=$1 order by sort`, [SALES]);
  const shared = [{ days: [0, 1, 2, 3, 4], start: '08:00', end: '22:00' }, { days: [5, 6], start: '16:00', end: '22:00' }];
  assert.deepEqual(rules.map((r) => [r.key, r.what, r.responsible, r.target_minutes, r.target_pct, r.enabled]), [
    ['inbound_calls_answered', 'inbound_call_answer', 'duty:inbound_calls', null, 95, true],
    ['missed_call_callback', 'missed_call_callback', 'duty:missed_call_callbacks', 5, 95, true],
    ['official_whatsapp_reply', 'message_reply', 'duty:whatsapp_replies', 5, 95, true],
    ['new_lead_first_call', 'new_lead_first_call', 'duty:new_lead_calls', 5, 95, true]]);
  for (const r of rules) assert.deepEqual(r.hours, shared, r.key);
  assert.equal(rules[0].label_en, 'Inbound calls answered by a person (9200)');
  assert.deepEqual(rules[2].outside, { mode: 'next_open', after_open_minutes: 15 }, 'WhatsApp outside the hours: 15 minutes after the next opening (unchanged)');
  assert.deepEqual(rules[1].outside, { mode: 'window', not_before: '12:00', due_by: '13:00', after_open_minutes: 5 });
  assert.deepEqual(rules[3].outside, rules[1].outside);
  assert.deepEqual(rules[0].outside, { mode: 'not_measured', after_open_minutes: 15 });
  assert.equal(rules[2].clock_start, 'salesperson_requested', 'the "asks for a salesperson" ManyChat signal is kept');
  assert.deepEqual(rules[3].lead_markers, { ad_sources: ['campaign', 'lead_form', 'whatsapp_ad'], ad_fields: true, ad: [], broadcast: [], window_hours: 24 });
  assert.deepEqual(rules.map((r) => r.lead_markers).slice(0, 3), [{}, {}, {}]);
  assert.equal(await scalar(`select count(*)::int from alk_service_rule_versions`), 2, 'seeded, then the duty-roster standards (a version row)');
  assert.match(await scalar(`select note from alk_service_rule_versions order by id desc limit 1`), /Duty roster standards/);
  assert.deepEqual(await scalar(`select alkhoyool_private.duty_keys()`), ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups']);
});

await test('who holds which duty: Customer service in the mornings, nobody in Sales holds a customer-facing duty before 16:00, the whole Sales team holds all four 16–22 (Fri–Sat too), Fri–Sat mornings nobody (outside the standards’ hours)', async () => {
  for (const d of FOUR) assert.deepEqual(await holders(d, '2027-01-03T10:00'), ['ahmed'], `Sunday 10:00 ${d}`);
  assert.deepEqual(await holders('own_followups', '2027-01-03T10:00'), []);
  for (const day of ['03', '04', '05', '06', '07', '08', '09']) {
    for (const t of ['08:00', '12:00', '15:59']) {
      for (const d of FOUR) assert.ok(!(await holders(d, `2027-01-${day}T${t}`)).some((p) => AGENTS.includes(p)), `no agent holds ${d} on 2027-01-${day} ${t}`);
    }
  }
  for (const d of [...FOUR, 'own_followups']) assert.deepEqual(await holders(d, '2027-01-03T17:00'), AGENTS, `Sunday 17:00 ${d}`);
  for (const d of FOUR) {
    assert.deepEqual(await holders(d, '2027-01-08T17:00'), AGENTS, `Friday 17:00 ${d}`);
    assert.deepEqual(await holders(d, '2027-01-09T21:59'), AGENTS, `Saturday 21:59 ${d}`);
    assert.deepEqual(await holders(d, '2027-01-08T10:00'), [], `Friday 10:00 ${d}`);
    assert.deepEqual(await holders(d, '2027-01-03T22:00'), [], `Sunday 22:00 ${d}`);
  }
  // The roster rows (merged per person and duty) behind it.
  const rows = await q(`select * from alkhoyool_private.ws_roster($1,$2,$3) where user_id=$4 order by duty`, [SALES, riyadh('2027-01-03T00:00'), riyadh('2027-01-04T00:00'), U.ahmed]);
  assert.deepEqual(rows.map((r) => [r.duty, iso(r.starts_at), iso(r.ends_at), r.sources]), FOUR.map((d) => [d, riyadh('2027-01-03T08:00'), riyadh('2027-01-03T16:00'), ['role_default']]));
  // The manager's role carries no duty and is not coverage.
  assert.deepEqual(await scalar(`select count(*)::int from alkhoyool_private.ws_roster($1,$2,$3) where user_id=$4`, [SALES, riyadh('2027-01-03T00:00'), riyadh('2027-01-10T00:00'), U.manager]), 0);
});

await test('personal overrides: add and remove duties (weekly or dated), another role’s duties on certain days, own hours with chosen duties, time off; validated and permission-checked', async () => {
  await as(U.owner);
  const save = (payload) => cover('member_schedule_save', payload);
  // Nora also takes inbound calls and missed-call callbacks on Sunday afternoons.
  await save({ user_id: U.nora, mode: 'add', duties: ['inbound_calls', 'missed_call_callbacks'], days: [0], start_time: '12:00', end_time: '16:00', note: 'Sunday afternoons' });
  // Yusuf does not reply on WhatsApp on Monday evenings.
  await save({ user_id: U.yusuf, mode: 'remove', duties: ['whatsapp_replies'], days: [1], start_time: '16:00', end_time: '22:00' });
  // Salma works Customer service on Thursday mornings (brings that role's duties).
  await save({ user_id: U.salma, role_id: await role('customer_service'), days: [4], start_time: '08:00', end_time: '16:00' });
  // Yusuf: own follow-ups (visits) on Tuesday 5 January 10–12 only (a dated addition).
  await save({ user_id: U.yusuf, mode: 'add', duties: ['own_followups'], days: [2], start_time: '10:00', end_time: '12:00', valid_from: '2027-01-05', valid_to: '2027-01-05' });
  // Nora is off on Wednesday evening.
  await save({ user_id: U.nora, mode: 'off', days: [3], start_time: '16:00', end_time: '22:00' });
  // Validation and permissions.
  await as(U.owner);
  await rejects(save({ user_id: U.nora, mode: 'add', days: [1], start_time: '08:00', end_time: '09:00' }), /Choose at least one duty/);
  await as(U.owner);
  await rejects(save({ user_id: U.nora, mode: 'add', duties: ['dancing'], days: [1], start_time: '08:00', end_time: '09:00' }), /Duties are/);
  await as(U.owner);
  await rejects(save({ user_id: U.nora, mode: 'remove', role_id: await role('agent'), duties: ['inbound_calls'], days: [1], start_time: '08:00', end_time: '09:00' }), /not a role/);
  await rejects(asUser(U.yusuf, () => cover('member_schedule_save', { user_id: U.yusuf, mode: 'add', duties: ['inbound_calls'], days: [1], start_time: '08:00', end_time: '09:00' })), /workspace.capacity.manage/);
  await reset();

  assert.deepEqual(await holders('inbound_calls', '2027-01-03T13:00'), ['ahmed', 'nora'], 'Nora added to inbound calls on Sunday 12–16');
  assert.deepEqual(await holders('missed_call_callbacks', '2027-01-03T13:00'), ['ahmed', 'nora']);
  assert.deepEqual(await holders('whatsapp_replies', '2027-01-03T13:00'), ['ahmed'], 'only the added duties');
  assert.deepEqual(await holders('inbound_calls', '2027-01-03T11:59'), ['ahmed']);
  assert.deepEqual(await holders('whatsapp_replies', '2027-01-04T17:00'), ['nora', 'salma'], 'Yusuf’s WhatsApp duty removed on Monday evening');
  assert.deepEqual(await holders('inbound_calls', '2027-01-04T17:00'), AGENTS, 'his other duties stay');
  assert.deepEqual(await holders('whatsapp_replies', '2027-01-05T17:00'), AGENTS, 'only on Mondays');
  for (const d of FOUR) assert.deepEqual(await holders(d, '2027-01-07T10:00'), ['ahmed', 'salma'], `Salma holds Customer service ${d} on Thursday`);
  assert.deepEqual(await holders('own_followups', '2027-01-07T10:00'), [], 'Customer service has no own follow-ups');
  assert.deepEqual(await holders('own_followups', '2027-01-05T11:00'), ['yusuf'], 'the dated addition');
  assert.deepEqual(await holders('own_followups', '2027-01-12T11:00'), [], 'only on that date');
  assert.deepEqual(await holders('whatsapp_replies', '2027-01-06T17:00'), ['yusuf', 'salma'], 'Nora off on Wednesday evening');
  // Own hours with chosen duties replace the role week (Salma: Saturday 10–14, own follow-ups only).
  await asUser(U.owner, () => cover('member_schedule_save', { user_id: U.salma, duties: ['own_followups'], days: [6], start_time: '10:00', end_time: '14:00', valid_from: '2027-01-09', valid_to: '2027-01-09' }));
  assert.deepEqual(await holders('own_followups', '2027-01-09T11:00'), ['salma']);
  assert.deepEqual(await holders('inbound_calls', '2027-01-09T17:00'), ['yusuf', 'nora'], 'her dated own hours replace the agent evening that day');
  assert.equal(await scalar(`select alkhoyool_private.ws_covered($1,null,$2)`, [SALES, riyadh('2027-01-09T11:00')]), false, 'own follow-ups only is not coverage');
  // The settings screen gets the duties, the roster, right now and the gaps.
  const cfg = await asUser(U.owner, () => scalar('select public.alk_coverage_workspace($1)', [SALES]));
  assert.deepEqual(cfg.duty_keys, ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups']);
  assert.deepEqual([...cfg.roles.find((r) => r.key === 'customer_service').schedules[0].duties].sort(), FOUR);
  assert.ok(cfg.member_schedules.some((s) => s.mode === 'add' && s.duties.includes('inbound_calls')));
  assert.ok(Array.isArray(cfg.roster) && Array.isArray(cfg.right_now) && Array.isArray(cfg.gaps));
  assert.equal(cfg.right_now.length, 5);
  assert.deepEqual(cfg.service_rules.map((r) => r.duty), ['inbound_calls', 'missed_call_callbacks', 'whatsapp_replies', 'new_lead_calls']);
  assert.deepEqual(cfg.incoming_alerts, { enabled: false, recipient_scope: 'inbound_calls_duty', has_recipient: false });
  // A role's blocks are saved with their duties.
  const ag = cfg.roles.find((r) => r.key === 'agent');
  await asUser(U.owner, () => cover('role_schedule_save', { role_id: ag.role_id, coverage: 'sales', ranges: [
    { days: [0, 1, 2, 3, 4, 5, 6], start_time: '16:00', end_time: '22:00', duties: [...FOUR, 'own_followups'] },
    { days: [0, 1, 2, 3, 4], start_time: '10:00', end_time: '16:00', duties: ['own_followups'] }] }));
  assert.deepEqual(await holders('own_followups', '2027-01-03T11:00'), AGENTS, 'own-follow-up blocks for visits in the day');
  assert.deepEqual(await holders('inbound_calls', '2027-01-03T11:00'), ['ahmed'], 'still no inbound duty before 16:00');
  await rejects(asUser(U.owner, () => cover('role_schedule_save', { role_id: ag.role_id, coverage: 'sales', ranges: [{ days: [1], start_time: '16:00', end_time: '22:00', duties: ['x'] }] })), /Duties are/);
  // Back to the defaults for the rest of the checks.
  await asUser(U.owner, () => cover('role_schedule_save', { role_id: ag.role_id, coverage: 'sales', ranges: [{ days: [0, 1, 2, 3, 4, 5, 6], start_time: '16:00', end_time: '22:00', duties: [...FOUR, 'own_followups'] }] }));
  for (const id of (await q(`select id from alk_member_schedules where workspace_id=$1`, [SALES])).map((r) => r.id)) await asUser(U.owner, () => cover('member_schedule_delete', { id }));
  assert.deepEqual(await holders('inbound_calls', '2027-01-03T13:00'), ['ahmed']);
});

await test('the four standards with the shared hours: WhatsApp Sunday 21:30 → due 21:35 (now inside), Friday 10:00 → due 16:15; new leads and missed calls outside → next working day 12:00–13:00 or 5 minutes after opening; inbound calls measured 08–22', async () => {
  const W = (scheduled, d, inside) => ({ scheduled: riyadh(scheduled), due: d ? riyadh(d) : null, inside });
  assert.deepEqual(await due('message_reply', '2027-01-03T21:30'), W('2027-01-03T21:30', '2027-01-03T21:35', true));
  assert.deepEqual(await due('message_reply', '2027-01-08T10:00'), W('2027-01-08T16:00', '2027-01-08T16:15', false));
  assert.deepEqual(await due('message_reply', '2027-01-09T22:30'), W('2027-01-10T08:00', '2027-01-10T08:15', false));
  assert.deepEqual(await due('new_lead_first_call', '2027-01-08T10:00'), W('2027-01-08T16:00', '2027-01-08T16:05', false));
  assert.deepEqual(await due('new_lead_first_call', '2027-01-07T23:00'), W('2027-01-08T16:00', '2027-01-08T16:05', false));
  assert.deepEqual(await due('new_lead_first_call', '2027-01-03T02:00'), W('2027-01-03T12:00', '2027-01-03T13:00', false));
  assert.deepEqual(await due('new_lead_first_call', '2027-01-03T07:30'), W('2027-01-03T12:00', '2027-01-03T13:00', false));
  assert.deepEqual(await due('new_lead_first_call', '2027-01-03T19:00'), W('2027-01-03T19:00', '2027-01-03T19:05', true));
  assert.deepEqual(await due('missed_call_callback', '2027-01-08T10:00'), W('2027-01-08T16:00', '2027-01-08T16:05', false));
  assert.deepEqual(await due('missed_call_callback', '2027-01-04T21:58'), W('2027-01-04T21:58', '2027-01-05T08:03', true), 'the deadline pauses at closing');
  assert.equal((await due('inbound_call_answer', '2027-01-03T17:00')).inside, true, 'inbound answers are measured in the evening too');
  assert.equal((await due('inbound_call_answer', '2027-01-08T10:00')).inside, false);
});

await test('routing inside a duty: the client’s owner when they hold it now, else the holder with the least open work (membership age breaks ties); nobody on duty → the holder at the next opening', async () => {
  const owned = async (owner) => client('0503' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), { client_owner: owner });
  assert.deepEqual(await route('whatsapp_replies', null, '2027-01-03T17:00'), { user: 'yusuf', rule: 'duty_least_busy:whatsapp_replies', at: riyadh('2027-01-03T17:00') });
  const ob = async (user) => q(`insert into alk_response_obligations(workspace_id, channel, company_number, customer_phone, first_arrival_at, last_arrival_at, assigned_user_id, status)
    values($1,'whatsapp','manychat:test',$2,$3,$3,$4,'open') returning id`, [SALES, '9665' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), riyadh('2027-01-03T16:30'), user]);
  await ob(U.yusuf);
  assert.equal((await route('whatsapp_replies', null, '2027-01-03T17:00')).user, 'nora', 'Yusuf has one open obligation');
  await ob(U.nora);
  assert.equal((await route('whatsapp_replies', null, '2027-01-03T17:00')).user, 'salma');
  await ob(U.salma); await ob(U.salma); await ob(U.salma);
  assert.equal((await route('whatsapp_replies', null, '2027-01-03T17:00')).user, 'yusuf', 'equal load: membership age');
  const salmas = await owned(U.salma);
  assert.deepEqual(await route('whatsapp_replies', salmas, '2027-01-03T17:00'), { user: 'salma', rule: 'duty_owner:whatsapp_replies', at: riyadh('2027-01-03T17:00') }, 'the owner first even when busiest');
  assert.equal((await route('whatsapp_replies', salmas, '2027-01-03T10:00')).user, 'ahmed', 'the owner does not hold the duty in the morning');
  const ahmeds = await owned(U.ahmed);
  assert.equal((await route('whatsapp_replies', ahmeds, '2027-01-03T17:00')).user, 'yusuf', 'an owner off duty → the least busy holder');
  // Outside the hours: routed to the holder at the next opening.
  assert.deepEqual(await route('new_lead_calls', null, '2027-01-08T10:00'), { user: 'yusuf', rule: 'duty_least_busy:new_lead_calls', at: riyadh('2027-01-08T16:00') });
  // Calls: open tasks of the same kind count too.
  await q(`delete from alk_response_obligations where company_number='manychat:test'`);
  assert.equal(await scalar(`select alkhoyool_private.duty_load($1,$2,'missed_call_callbacks')`, [SALES, U.yusuf]), 0);
});

// Clients used by the timeline below (owned by different people).
const C = {};
for (const [k, owner] of [['nora1', U.nora], ['yusuf1', U.yusuf], ['yusuf2', U.yusuf], ['nora2', U.nora], ['salma1', U.salma], ['yusuf3', U.yusuf], ['nora3', U.nora], ['salma2', U.salma]]) {
  C[k] = { phone: '05088' + String(Object.keys(C).length + 1).padStart(5, '0') };
  C[k].id = await client(C[k].phone, { client_owner: owner });
}

await test('a missed call (Sunday 10:05, the client’s owner is a salesperson) → callback task for the morning duty holder with an in-app notification; nothing else is sent', async () => {
  const id = await call({ status: 'no_answer', phone: C.yusuf1.phone, at: '2027-01-03T10:05' });
  const contact = await contactOf(id);
  assert.equal(contact.outcome, 'missed');
  const [task] = await openOf(C.yusuf1.id);
  assert.equal(typeOf(task), 'missed_call_callback');
  assert.equal(task.data.service_duty, 'missed_call_callbacks');
  assert.equal(task.data.service_responsible, 'duty:missed_call_callbacks');
  assert.equal(rep(task), 'ahmed', 'Customer service holds missed-call callbacks in the morning');
  assert.equal(task.data.routing_reason, 'duty_least_busy:missed_call_callbacks');
  assert.equal(iso(task.data.service_due_at), riyadh('2027-01-03T10:10'));
  const n = await notes(U.ahmed, 'level_zero_duty_call');
  assert.equal(n.length, 1);
  assert.match(n[0].title_en, /Call back a missed call/);
  assert.match(n[0].body_en, /10:10/);
  assert.equal((await notes(U.yusuf, 'level_zero_duty_call')).length, 0);
  assert.equal(await scalar(`select count(*)::int from push_outbox`), 0, 'no push');
  assert.equal(await scalar(`select count(*)::int from alk_customer_outbox where kind='missed_call_apology' and status='held_capability_off'`), 1, 'the apology stays held');
});

const leadMarkers = { ad_sources: ['lead_form', 'whatsapp_ad', 'campaign'], ad_fields: true, ad: [{ kind: 'tag', value: 'Ad lead' }],
  broadcast: [{ kind: 'tag', value: 'Broadcast reply' }, { kind: 'field', field: 'Broadcast', value: 'replied' }], window_hours: 24 };

await test('rule 4 counts ad leads and broadcast replies only (configured markers: intake source, ManyChat tags/fields, events before or after the message); other new leads keep their first call but are not measured', async () => {
  // Markers are validated.
  await rejects(saveRule(U.owner, { key: 'new_lead_first_call', lead_markers: { ...leadMarkers, ad: [{ kind: 'tag', value: '' }] } }), /name the ManyChat tag/);
  await rejects(saveRule(U.owner, { key: 'new_lead_first_call', lead_markers: { ...leadMarkers, ad_sources: ['tv'] } }), /ad sources are intake sources/);
  await rejects(saveRule(U.owner, { key: 'missed_call_callback', lead_markers: leadMarkers }), /only the new-lead rule/);
  await rejects(saveRule(U.owner, { key: 'new_lead_first_call', responsible: 'duty:own_followups' }), /responsible duty is/);
  await saveRule(U.owner, { key: 'new_lead_first_call', lead_markers: leadMarkers, note: 'ManyChat tags for ads and broadcasts' });
  assert.deepEqual((await rule('new_lead_first_call')).lead_markers.broadcast, [{ kind: 'tag', value: 'Broadcast reply', event_type: 'tag_added', field: '' },
    { kind: 'field', value: 'replied', event_type: '', field: 'Broadcast' }]);

  // (a) A Meta lead form (ad intake source).
  const formLead = await scalar('select alkhoyool_private.sales_intake($1,$2,$3)', ['form:1', 'lead_form', JSON.stringify({ phone: '0509900001', at: riyadh('2027-01-03T10:00'), name: 'Form lead' })]);
  const [fa] = await openOf(formLead);
  assert.equal(fa.data.service_what, 'new_lead_first_call');
  assert.equal(fa.data.service_lead_kind, 'ad');
  assert.equal(fa.data.service_lead_marker, 'source:lead_form');
  assert.equal(rep(fa), 'ahmed');
  assert.equal(iso(fa.data.service_due_at), riyadh('2027-01-03T10:05'));
  // (b) A new WhatsApp contact whose ManyChat profile carries the ad tag.
  await mcContact('7001', '0509900002', { tags: [{ name: 'Ad lead' }] });
  await message('7001', '2027-01-03T10:10');
  const adLead = await scalar(`select alkhoyool_private.lz_client_by_phone('966509900002')`);
  const [ta] = await openOf(adLead);
  assert.equal(ta.data.service_lead_kind, 'ad');
  assert.equal(ta.data.service_lead_marker, 'tag:Ad lead');
  // (c) A new WhatsApp contact without markers: a first call, not measured, no duty notification.
  await mcContact('7002', '0509900003');
  await message('7002', '2027-01-03T10:20');
  const plain = await scalar(`select alkhoyool_private.lz_client_by_phone('966509900003')`);
  const [tp] = await openOf(plain);
  assert.equal(typeOf(tp), 'appointment_booking_call');
  assert.equal(tp.data.service_lead_kind, 'other');
  assert.equal(rep(tp), 'ahmed', 'still routed by the duty');
  // (d) The broadcast tag arrives after the message: the first call becomes measured.
  await mcContact('7003', '0509900004');
  await message('7003', '2027-01-03T10:30');
  const late = await scalar(`select alkhoyool_private.lz_client_by_phone('966509900004')`);
  assert.equal((await openOf(late))[0].data.service_lead_kind, 'other');
  await tagAdded('7003', '2027-01-03T10:31', 'Broadcast reply');
  assert.equal((await openOf(late))[0].data.service_lead_kind, 'broadcast');
  assert.equal(await scalar(`select count(*)::int from alk_lead_marks where consumed_at is not null and kind='broadcast'`), 1);
  // (e) A custom field on the profile marks a broadcast reply of a new contact.
  await mcContact('7004', '0509900005', { fields: [{ caption: 'Broadcast', value: 'replied' }] });
  await message('7004', '2027-01-03T10:40');
  assert.equal((await openOf(await scalar(`select alkhoyool_private.lz_client_by_phone('966509900005')`)))[0].data.service_lead_kind, 'broadcast');
  // Notifications: the measured leads only.
  const leadNotes = (await notes(U.ahmed, 'level_zero_duty_call')).filter((x) => /lead|Broadcast/.test(x.title_en));
  assert.equal(leadNotes.length, 4, 'form lead, ad tag, broadcast (late tag), broadcast field');
  assert.ok(leadNotes.some((x) => /Broadcast reply — call now/.test(x.title_en)) && leadNotes.some((x) => /New ad lead — call now/.test(x.title_en)));

  const r = (await reportAt('2027-01-03T10:00', '2027-01-03T11:00', '2027-01-03T23:00')).service_rules.find((x) => x.what === 'new_lead_first_call');
  assert.equal(r.duty, 'new_lead_calls');
  assert.equal(r.total, 4, 'ad + ad + broadcast + broadcast');
  assert.deepEqual(r.by_kind, { ad: 2, broadcast: 2 });
  assert.equal(r.not_measured, 1, 'the plain WhatsApp lead is reported as not measured');
  assert.equal(r.not_measured_items[0].client_id, plain);
  assert.deepEqual(r.lead_markers.ad, [{ kind: 'tag', value: 'Ad lead', event_type: 'tag_added', field: '' }]);
});

await test('handover and attribution: a WhatsApp message at 15:58 (Customer service) is handed to the owner at 16:00 and missed by them; a message missed at 15:55 stays with Customer service; the warning before the deadline goes to the holder, never a backup', async () => {
  // Messages from clients the evening salespeople own.
  await mcContact('8001', C.yusuf2.phone);
  await mcContact('8002', C.nora2.phone);
  await message('8002', '2027-01-03T15:50');
  await message('8001', '2027-01-03T15:58');
  const early = await obligationOf(C.nora2.phone);
  const handed = await obligationOf(C.yusuf2.phone);
  assert.equal(who(early.assigned_user_id), 'ahmed');
  assert.equal(who(handed.assigned_user_id), 'ahmed');
  assert.equal(early.backup_user_id, null, 'no backups');
  assert.equal(iso(early.due_at), riyadh('2027-01-03T15:55'));
  assert.equal(iso(handed.due_at), riyadh('2027-01-03T16:03'));
  assert.equal((await notes(U.ahmed, 'level_zero_duty_whatsapp')).filter((n) => [early.id, handed.id].some((id) => n.dedupe_key.includes(id))).length, 2, 'the holder is notified of each message');
  // 15:53: shortly before the first deadline — the holder is warned (logged; escalations are log-only by default).
  await tick('2027-01-03T15:53');
  assert.equal((await logged(U.ahmed, 'level_zero_due_soon')).length, 1);
  assert.equal(await scalar(`select count(*)::int from alk_escalation_log where kind='level_zero_backup_warning'`), 0);
  assert.equal(await scalar(`select count(*)::int from notifications where kind in ('level_zero_due_soon','level_zero_backup_warning')`), 0, 'log-only: nobody notified yet');
  await tick('2027-01-03T15:56');
  const missed = await obligationOf(C.nora2.phone);
  assert.equal(missed.status, 'late_open');
  assert.equal(who(missed.late_user_id), 'ahmed', 'missed by the holder at the deadline');
  // 16:01: Customer service is off; both go to the owners who now hold the duty.
  await tick('2027-01-03T16:01');
  const a = await obligationOf(C.yusuf2.phone);
  const b = await obligationOf(C.nora2.phone);
  assert.equal(who(a.assigned_user_id), 'yusuf');
  assert.equal(who(b.assigned_user_id), 'nora');
  assert.ok(a.events.some((e) => e.event === 'reassigned' && e.rule === 'shift_change_duty_owner:whatsapp_replies'));
  assert.equal((await notes(U.yusuf, 'level_zero_duty_whatsapp')).length, 1, 'the new holder is notified');
  assert.equal(who(b.late_user_id), 'ahmed', 'the miss stays with Customer service');
  assert.equal((await logged(U.yusuf, 'level_zero_due_soon')).length, 1, 'warned before 16:03');
  await tick('2027-01-03T16:04');
  const late = await obligationOf(C.yusuf2.phone);
  assert.equal(late.status, 'late_open');
  assert.equal(who(late.late_user_id), 'yusuf');
  assert.ok((await q(`select * from alk_escalation_log where kind='level_zero_late'`)).length >= 2, 'late → supervisor (logged)');
  const card = (await reportAt('2027-01-03T15:00', '2027-01-03T16:30', '2027-01-03T23:00')).service_rules.find((x) => x.what === 'message_reply');
  const misses = Object.fromEntries(card.by_person.map((p) => [who(p.user_id), p.misses]));
  assert.deepEqual(misses, { ahmed: 1, yusuf: 1, nora: 0 }, 'misses per person: the holder at the time');
});

await test('evening: a broadcast reply from an existing client goes to the owner first (tag before or after the message), a missed call to the owner on duty, the call-task handover before its deadline', async () => {
  // Tag first, then the message (Yusuf's client).
  await mcContact('8101', C.yusuf3.phone);
  await tagAdded('8101', '2027-01-03T17:10', 'Broadcast reply');
  assert.equal(await scalar(`select count(*)::int from alk_lead_marks where customer_phone=$1 and consumed_at is null`, [wa(C.yusuf3.phone)]), 1, 'kept for the next message');
  await message('8101', '2027-01-03T17:11');
  const call1 = (await openOf(C.yusuf3.id)).find((t) => typeOf(t) === 'appointment_booking_call');
  assert.ok(call1, 'a first call for the broadcast reply');
  assert.equal(call1.data.service_what, 'new_lead_first_call');
  assert.equal(call1.data.service_lead_kind, 'broadcast');
  assert.equal(rep(call1), 'yusuf', 'owner first');
  assert.equal(call1.data.routing_reason, 'duty_owner:new_lead_calls');
  assert.equal(iso(call1.data.service_due_at), riyadh('2027-01-03T17:16'));
  assert.ok((await notes(U.yusuf, 'level_zero_duty_call')).some((n) => /Broadcast reply/.test(n.title_en)));
  // Message first, then the tag (Nora's client).
  await mcContact('8102', C.nora3.phone);
  await message('8102', '2027-01-03T17:20');
  await tagAdded('8102', '2027-01-03T17:21', 'Broadcast reply');
  const call2 = (await openOf(C.nora3.id)).find((t) => typeOf(t) === 'appointment_booking_call');
  assert.equal(call2.data.service_lead_kind, 'broadcast');
  assert.equal(rep(call2), 'nora');
  assert.equal(iso(call2.data.service_arrived_at), riyadh('2027-01-03T17:20'), 'measured from the reply');
  // A missed call while the owner is on duty.
  await call({ status: 'no_answer', phone: C.salma1.phone, at: '2027-01-03T17:30' });
  const cb = await openOfType(C.salma1.id, 'missed_call_callback');
  assert.equal(rep(cb), 'salma');
  assert.equal(cb.data.routing_reason, 'duty_owner:missed_call_callbacks');
  // A callback assigned at 15:58 (Customer service) is handed to the evening holder before its deadline.
  await call({ status: 'no_answer', phone: C.salma2.phone, at: '2027-01-03T15:58' });
  const cb2 = await openOfType(C.salma2.id, 'missed_call_callback');
  assert.equal(rep(cb2), 'ahmed');
  await tick('2027-01-03T16:01:30');
  const after = await openOfType(C.salma2.id, 'missed_call_callback');
  assert.equal(rep(after), 'salma', 'handed to the owner who now holds missed-call callbacks');
  assert.equal(after.data.service_route_reason, 'handover');
  assert.equal(after.data.service_assigned_from, U.ahmed);
  assert.ok((await logged(U.salma, 'level_zero_due_soon')).length >= 1, 'the holder is warned before 16:03');
});

await test('calls answered in the Maqsam app: imported calls are captured by the tick (missed → callback for the routed holder; answered → the agent from the Maqsam login)', async () => {
  const phone = '0507712345';
  const cid = await client(phone, { client_owner: U.nora });
  const missedId = crypto.randomUUID(); const answeredId = crypto.randomUUID();
  await insert('phone_calls', { provider: 'maqsam', maqsam_call_id: 'mq-2', maqsam_payload: { agents: [{ name: 'Nora (Maqsam)', email: 'NORA@example.test' }] } }, answeredId);
  await db.exec(`SELECT set_config('alkhoyool.maqsam_import','client_link_only',false)`);
  await call({ id: missedId, status: 'no_answer', phone, at: '2027-01-03T18:00' });
  await call({ id: answeredId, status: 'completed', phone: '0507712399', at: '2027-01-03T18:02' });
  await db.exec(`SELECT set_config('alkhoyool.maqsam_import','',false)`);
  assert.equal(await contactOf(missedId), undefined, 'the importer itself has no side effects');
  const result = await tick('2027-01-03T18:03');
  assert.equal(result.duty.captured_calls, 2);
  const task = await openOfType(cid, 'missed_call_callback');
  assert.ok(task);
  assert.equal(rep(task), 'nora', 'routed: the owner holds missed-call callbacks at 18:00');
  assert.equal(iso(task.data.service_due_at), riyadh('2027-01-03T18:05'));
  assert.ok((await notes(U.nora, 'level_zero_duty_call')).some((n) => /missed call/.test(n.title_en)));
  const answered = await contactOf(answeredId);
  assert.equal(answered.outcome, 'answered');
  assert.equal(who(answered.responded_by), 'nora');
  assert.equal(answered.responder_label, 'Nora (Maqsam)');
  assert.equal((await tick('2027-01-03T18:04')).duty.captured_calls, 0, 'captured once');
});

await test('the board: per rule on time vs 95%, misses per duty holder, rule 4 with its "not measured" count', async () => {
  const rep2 = await reportAt('2027-01-03T00:00', '2027-01-04T00:00', '2027-01-04T00:00');
  const cards = Object.fromEntries(rep2.service_rules.map((r) => [r.what, r]));
  assert.deepEqual(Object.keys(cards).sort(), ['inbound_call_answer', 'message_reply', 'missed_call_callback', 'new_lead_first_call']);
  for (const c of Object.values(cards)) { assert.equal(c.target_pct, 95); assert.ok(c.duty); }
  assert.ok(cards.new_lead_first_call.not_measured >= 1);
  assert.ok(cards.missed_call_callback.total >= 3);
  assert.ok(cards.missed_call_callback.by_person.some((p) => who(p.user_id) === 'ahmed'));
  assert.equal(cards.inbound_call_answer.answered, 1, 'the imported answered call counts as answered by a person');
});

await test('My Work duty line, planned work in own follow-up hours, the right-now panel and the real gaps', async () => {
  const mine = async (user, local) => asUser(user, () => scalar('select public.alk_my_duty($1)', [riyadh(local)]));
  const a = await mine(U.ahmed, '2027-01-03T10:00');
  assert.deepEqual(a.duties, ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks']);
  assert.equal(a.on_duty, true);
  assert.equal(iso(a.until), riyadh('2027-01-03T16:00'));
  const y = await mine(U.yusuf, '2027-01-03T10:00');
  assert.deepEqual(y.duties, []);
  assert.equal(y.on_duty, false);
  assert.equal(iso(y.next_at), riyadh('2027-01-03T16:00'));
  assert.deepEqual(y.next_duties, ['inbound_calls', 'missed_call_callbacks', 'new_lead_calls', 'own_followups', 'whatsapp_replies']);
  const y2 = await mine(U.yusuf, '2027-01-03T17:00');
  assert.deepEqual(y2.duties, ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups']);
  assert.equal(iso(y2.until), riyadh('2027-01-03T22:00'));
  await rejects(asUser(U.outsider, () => scalar('select public.alk_my_duty()')), /Sales membership required/);
  // Planned follow-ups move into the owner's own-follow-up hours.
  const w = await q(`select starts_at, ends_at from alkhoyool_private.sales_windows($1,$2,null,$3,$4) order by 1`, [SALES, U.yusuf, riyadh('2027-01-03T00:00'), riyadh('2027-01-04T00:00')]);
  assert.deepEqual(w.map((x) => [iso(x.starts_at), iso(x.ends_at)]), [[riyadh('2027-01-03T16:00'), riyadh('2027-01-03T22:00')]]);
  assert.equal(iso(await scalar('select alkhoyool_private.sales_next_open($1,$2,null,$3)', [SALES, U.yusuf, riyadh('2027-01-03T10:00')])), riyadh('2027-01-03T16:00'));
  const cs = await q(`select starts_at from alkhoyool_private.sales_windows($1,$2,null,$3,$4)`, [SALES, U.ahmed, riyadh('2027-01-03T00:00'), riyadh('2027-01-04T00:00')]);
  assert.deepEqual(cs.map((x) => iso(x.starts_at)), [riyadh('2027-01-03T08:00')], 'Customer service keeps its duty hours');
  // Right now: each duty, who holds it, until when, who is next.
  const now = Object.fromEntries((await scalar('select alkhoyool_private.duty_now($1,$2)', [SALES, riyadh('2027-01-03T10:00')])).map((d) => [d.duty, d]));
  assert.deepEqual(now.inbound_calls.holders.map((h) => [who(h.user_id), iso(h.until)]), [['ahmed', riyadh('2027-01-03T16:00')]]);
  assert.equal(iso(now.inbound_calls.next.at), riyadh('2027-01-03T16:00'));
  assert.deepEqual(now.inbound_calls.next.user_ids.map(who).sort(), ['nora', 'salma', 'yusuf']);
  assert.equal(now.inbound_calls.rule.in_hours, true);
  assert.equal(now.inbound_calls.gap, false);
  assert.equal(now.own_followups.rule, null);
  const fri = Object.fromEntries((await scalar('select alkhoyool_private.duty_now($1,$2)', [SALES, riyadh('2027-01-08T10:00')])).map((d) => [d.duty, d]));
  assert.equal(fri.whatsapp_replies.holders.length, 0);
  assert.equal(fri.whatsapp_replies.gap, false, 'Friday morning is outside the standards’ hours: not a gap');
  // A real gap: Customer service absent all Monday without a cover.
  await asUser(U.owner, () => cover('absence_save', { user_id: U.ahmed, starts_at: riyadh('2027-01-04T00:00'), ends_at: riyadh('2027-01-05T00:00') }));
  const mon = Object.fromEntries((await scalar('select alkhoyool_private.duty_now($1,$2)', [SALES, riyadh('2027-01-04T10:00')])).map((d) => [d.duty, d]));
  assert.equal(mon.inbound_calls.gap, true);
  const gaps = await scalar('select alkhoyool_private.duty_gaps($1,$2,$3)', [SALES, riyadh('2027-01-03T00:00'), riyadh('2027-01-10T00:00')]);
  assert.deepEqual(gaps, [], 'the roster covers every standard hour (absences are shown on the day)');
  await asUser(U.owner, () => cover('member_schedule_save', { user_id: U.ahmed, mode: 'remove', duties: ['inbound_calls'], days: [2], start_time: '08:00', end_time: '16:00' }));
  const gaps2 = await scalar('select alkhoyool_private.duty_gaps($1,$2,$3)', [SALES, riyadh('2027-01-03T00:00'), riyadh('2027-01-10T00:00')]);
  assert.deepEqual(gaps2.map((g) => [g.duty, iso(g.starts_at), iso(g.ends_at)]), [['inbound_calls', riyadh('2027-01-05T08:00'), riyadh('2027-01-05T16:00')]]);
  for (const id of (await q(`select id from alk_member_schedules where workspace_id=$1`, [SALES])).map((r) => r.id)) await asUser(U.owner, () => cover('member_schedule_delete', { id }));
});

await test('incoming-call alerts (main’s recipient-scoped path, gates unchanged) also reach whoever holds inbound_calls at that moment; "fixed" keeps only the configured recipient; RLS lets recipients see their call', async () => {
  // Pin the roster around the real clock: only Nora holds inbound calls yesterday, today and tomorrow.
  const days = [-1, 0, 1].map((d) => new Date(Date.now() + 3 * 3600_000 + d * 86400_000));
  for (const d of days) {
    const date = d.toISOString().slice(0, 10); const dow = d.getUTCDay();
    for (const u of [U.ahmed, U.yusuf, U.salma]) await asUser(U.owner, () => cover('member_schedule_save', { user_id: u, mode: 'remove', duties: ['inbound_calls'], days: [dow], start_time: '00:00', end_time: '24:00', valid_from: date, valid_to: date }));
    await asUser(U.owner, () => cover('member_schedule_save', { user_id: U.nora, mode: 'add', duties: ['inbound_calls'], days: [dow], start_time: '00:00', end_time: '24:00', valid_from: date, valid_to: date }));
  }
  assert.deepEqual((await q(`select user_id from alkhoyool_private.duty_holders($1,'inbound_calls',clock_timestamp())`, [SALES])).map((r) => who(r.user_id)), ['nora']);
  const device = async (user, n) => q(`insert into push_subscriptions(user_id,auth_uid,endpoint,p256dh,auth) values($1,$1,$2,$3,$4)`, [user, `https://web.push.apple.com/duty-${n}`, 'a'.repeat(87), 'b'.repeat(22)]);
  await device(U.owner, 1); await device(U.nora, 2); await device(U.yusuf, 3);
  const stage = async (id) => q(`select public.alk_maqsam_incoming_stage($1, clock_timestamp(), 'inbound', 'ringing', '+966500000001')`, [id]);
  await stage('off-call');
  assert.equal(await scalar(`select count(*)::int from alk_maqsam_incoming_calls`), 0, 'routing still off: nothing rings');
  await q(`update alk_maqsam_incoming_settings set enabled = true, recipient_id = $1`, [U.owner]);
  await stage('duty-call');
  const deliveries = await q(`select user_id, phase from alkhoyool_private.maqsam_incoming_deliveries where provider_id='duty-call' order by user_id`);
  assert.deepEqual(deliveries.map((d) => [who(d.user_id), d.phase]), [['owner', 'ringing'], ['nora', 'ringing']]);
  assert.deepEqual((await q(`select user_id, reason from alk_maqsam_incoming_recipients`)).map((r) => [who(r.user_id), r.reason]), [['nora', 'inbound_calls']]);
  assert.equal(who(await scalar(`select recipient_id from alk_maqsam_incoming_calls where provider_id='duty-call'`)), 'owner', 'the configured recipient keeps the call');
  assert.equal(await asUser(U.nora, () => scalar(`select count(*)::int from alk_maqsam_incoming_calls where provider_id='duty-call'`)), 1, 'the duty holder sees the call');
  assert.equal(await asUser(U.yusuf, () => scalar(`select count(*)::int from alk_maqsam_incoming_calls`)), 0, 'not on inbound calls: not alerted');
  await stage('duty-call');
  assert.equal(await scalar(`select count(*)::int from alkhoyool_private.maqsam_incoming_deliveries where provider_id='duty-call'`), 2, 'replays deliver nothing new');
  await q(`select public.alk_maqsam_incoming_stage('duty-call', clock_timestamp(), 'inbound', 'completed', null)`);
  assert.deepEqual((await q(`select user_id from alkhoyool_private.maqsam_incoming_deliveries where provider_id='duty-call' and phase='ended' order by user_id`)).map((d) => who(d.user_id)), ['owner', 'nora'], 'the update reaches the same people');
  await q(`update alk_maqsam_incoming_settings set recipient_scope = 'fixed'`);
  await stage('fixed-call');
  assert.deepEqual((await q(`select user_id from alkhoyool_private.maqsam_incoming_deliveries where provider_id='fixed-call'`)).map((d) => who(d.user_id)), ['owner']);
  await q(`update alk_maqsam_incoming_settings set recipient_scope = 'inbound_calls_duty', enabled = false`);
  for (const id of (await q(`select id from alk_member_schedules where workspace_id=$1`, [SALES])).map((r) => r.id)) await asUser(U.owner, () => cover('member_schedule_delete', { id }));
});

await test('service rules point to duties: saves validate the duty, legacy values stay readable, every save is versioned', async () => {
  const before = await scalar('select count(*)::int from alk_service_rule_versions');
  await saveRule(U.owner, { key: 'official_whatsapp_reply', responsible: 'duty:inbound_calls', note: 'Phone team answers WhatsApp too' });
  assert.equal((await route('inbound_calls', null, '2027-01-03T10:00')).user, 'ahmed');
  assert.equal((await rule('message_reply')).responsible, 'duty:inbound_calls');
  await saveRule(U.owner, { key: 'official_whatsapp_reply', responsible: 'duty:whatsapp_replies' });
  await rejects(saveRule(U.owner, { key: 'official_whatsapp_reply', responsible: 'everyone' }), /responsible must be a duty/);
  await rejects(saveRule(U.yusuf, { key: 'official_whatsapp_reply', target_minutes: 30 }), /workspace.settings.manage/);
  assert.equal(await scalar('select count(*)::int from alk_service_rule_versions'), before + 2);
  assert.equal(await scalar(`select alkhoyool_private.sr_duty('{"what":"message_reply","responsible":"role:customer_service"}'::jsonb)`), 'whatsapp_replies', 'a legacy role value maps to the work’s duty');
});

console.log(`\n${passed} duty-roster database checks passed (synthetic data, explicit times; nothing sent).`);
await db.close();
