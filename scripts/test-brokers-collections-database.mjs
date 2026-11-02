// Local PGlite checks for 20261102200000-200200 (owner, 2026-11-01): broker registration and
// commission, instalments and collections, and their reminders. Same chain as the
// reservation signing checks, then these migrations. Synthetic data only; nothing is sent.
// Run with: node scripts/test-brokers-collections-database.mjs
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
const U = { owner: uuid(1), manager: uuid(2), service: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6), approver: uuid(7), payer: uuid(8), collector: uuid(9) };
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

// ---------------------------------------------------------------- the chain, as in the reservation signing checks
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
  '_level_zero_journey.sql', '_level_zero_monitoring.sql']) await load(suffix);
await db.exec(`CREATE OR REPLACE TRIGGER zz_alk_capture_call AFTER INSERT OR UPDATE OF status ON public.call_logs FOR EACH ROW
  WHEN (pg_catalog.current_setting('app.maqsam_import', true) IS DISTINCT FROM 'client_link_only') EXECUTE FUNCTION app_private.capture_call_log()`);
for (const suffix of ['_maqsam_incoming_alerts.sql', '_maqsam_voice_receiving.sql', '_sales_remove_offers_and_payment_followup.sql',
  '_sales_schedules_service_rules.sql', '_sales_duty_roster.sql']) await load(suffix);
await db.exec(`INSERT INTO records(model_id, data) SELECT m.id, jsonb_build_object('project_name', n) FROM models m,
  unnest(ARRAY['سما الواحة العربية','الواحة 58','سكينة','ديار الواحة','الواحة 70','الواحة 25','ابتاون لايت']) n WHERE m.name = 'all_projects'`);
await db.exec(`INSERT INTO app_manychat_reply_settings(account_id, requests_enabled, worker_enabled) VALUES ('1569714', true, true)
  ON CONFLICT (account_id) DO UPDATE SET requests_enabled = true, worker_enabled = true`);
for (const suffix of ['_sales_settings_into_workspace.sql', '_manychat_signals.sql', '_go_live_task_scope.sql']) await load(suffix);
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.app_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.service, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await reset();
await load('_whatsapp_button_taps.sql');
await load('_call_duty_credit.sql');
await load('_capture_queue.sql');
await load('_call_capture_queue.sql');
await load('20261012170000_flow_replies.sql');
await load('_manychat_no_whatsapp_followups.sql');
await db.exec(`CREATE OR REPLACE FUNCTION public._link_client_id_of(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(d->'client_link') = 'array' THEN nullif(d->'client_link'->>0, '') ELSE nullif(d->>'client_link', '') END $$`);
for (const suffix of ['_sales_request_close_on_reply.sql', '_broadcast_tags.sql', '_broadcast_groups.sql',
  '_broadcast_contacts.sql', '_broadcast_missing_list.sql', '_broadcast_button_options.sql',
  '_manychat_watch.sql', '_broadcast_cap.sql', '_broadcast_once.sql']) await load(suffix);
await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS model_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()`);
await load('_call_result_task.sql');
await load('_bot_call_tasks.sql');
for (const suffix of ['_sales_auto_ids.sql', '_call_result_retire.sql', '_callback_correction.sql',
  '_booking_completes_task.sql']) await load(suffix);
await load('_same_day_no_confirmation_call.sql');
await load('_appointment_noshow_next_day.sql');
await load('_appointment_date_offset.sql');
await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS original_name text, ADD COLUMN IF NOT EXISTS size_bytes bigint, ADD COLUMN IF NOT EXISTS kind text`);
await load('_reservation_signing.sql');
await load('_reservation_open_without_code.sql');
await load('_deals.sql');
// The scope rules as production has them (sales_scope_client_ids and the latest-result rule).
await db.exec(`CREATE OR REPLACE FUNCTION public.try_timestamptz(p text) RETURNS timestamptz LANGUAGE plpgsql STABLE AS $f$
  BEGIN RETURN p::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN NULL; END $f$`);
for (const suffix of ['_sales_read_all_fast.sql', '_sales_read_scoped_fallback.sql', '_sales_read_scope_once.sql', '_callback_own_call.sql', '_sales_scope_latest_result.sql']) await load(suffix);

// ---------------------------------------------------------------- this feature
await load('_brokers_commissions.sql');
await load('_instalments_collections.sql');
await load('_collection_reminders.sql');

// Two roles that hold exactly one money permission each, and a collector who records payments.
await as(U.owner);
const mkRole = async (name, permissions) => {
  await access('role_save', { name_en: name, name_ar: name, permissions });
  return scalar('select id from app_workspace_roles where workspace_id=$1 and name_en=$2', [SALES, name]);
};
await access('member_save', { user_id: U.approver, role_ids: [await mkRole('Approver', [{ key: 'commissions.view', scope: 'all' }, { key: 'commissions.approve' }, { key: 'collections.view', scope: 'all' }])] });
await access('member_save', { user_id: U.payer, role_ids: [await mkRole('Payer', [{ key: 'commissions.view', scope: 'all' }, { key: 'commissions.pay' }])] });
await access('member_save', { user_id: U.collector, role_ids: [await mkRole('Collector', [{ key: 'collections.view', scope: 'all' }, { key: 'collections.record' }])] });
await reset();

// Enough capacity that every task stays with its client's owner: overflow would put clients in another agent's scope.
await q(`update app_capacity set per_day = 1000`);
const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const insert = async (name, d, id = crypto.randomUUID()) => {
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(d)]);
  return id;
};
const client = async (phone, extra = {}) => insert('clients', { client_name: 'Synthetic ' + phone, phone_number: phone, initial_action: 'none', ...extra });
const tasksOf = async (cid) => q(`select r.id, r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1 order by r.created_at, r.id`, [cid]);
const inv = async (user, action, unit, tx, payload = {}) => asUser(user, () => scalar('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx ?? null, JSON.stringify(payload)]));
const generate = async (user, unitId, clientId, extra = {}) => asUser(user, () => scalar('select public.app_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), unitId, JSON.stringify({
  client_id: clientId, sales_rep: user, agreed_price: 1000000, reservation_amount: 999, reservation_days: 30, payment_status: 'pending',
  document_fields: { client_id_number: '1000000001', client_phone: '0551234567', bank_iban: 'SA' + '0'.repeat(22) }, ...extra }), JSON.stringify({ type: 'doc', content: [] })]));
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');
const formGet = async (user) => asUser(user, () => scalar('select public.app_reservation_form_get()'));
const formSave = async (user, form, base) => asUser(user, () => scalar('select public.app_reservation_form_save($1,$2)', [JSON.stringify(form), base]));
// The seeded form is blank on purpose (each company writes its own), so the check fills in its terms and bank.
{ const f = await formGet(U.manager); await formSave(U.manager, { ...f.form, terms: ['Synthetic term'], bank: { name: 'Synthetic bank', account_name: 'Synthetic developer', iban: 'SA' + '0'.repeat(22) },
  fee: 20000, signatory: { name: 'Synthetic Signatory', title: 'المدير' }, signature_image: PNG }, f.version); }
const PJ = await insert('all_projects', { project_name: 'Synthetic project one' });
const P2 = await insert('all_projects', { project_name: 'Synthetic project two' });
let unitSeq = 0;
const PLAN = { plan: 'Thirty seventy', down: 10, before_handover: 60, on_handover: 30, after_handover: 0 };
const mkUnit = async (project, extra = {}) => insert('units', { project_id: project, unit_number: 'S' + (++unitSeq), total_price: 1000000, unit_status: 'available', unit_type: 'دور', ...extra });
let phoneSeq = 0;
const nextPhone = () => '05512' + String(10000 + ++phoneSeq);
const requested = async ({ owner = U.yusuf, project = PJ, unit: unitExtra = {}, c: known } = {}) => {
  const c = known ?? await client(nextPhone(), { client_owner: owner });
  const u = await mkUnit(project, unitExtra);
  const tx = (await generate(owner, u, c)).transaction_id;
  const f1 = crypto.randomUUID(), f2 = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'application/pdf',$3,$4,'a'),($2,'image/jpeg',$3,$4,'b')`, [f1, f2, tx, owner]);
  await inv(owner, 'mark_reservation_sent', u, tx, { channel: 'other' });
  await inv(owner, 'attach_reservation_file', u, tx, { kind: 'signed_document', file_id: f1 });
  await inv(owner, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: f2 });
  return { c, u, tx, owner };
};
const confirm = async (deal) => { await inv(deal.owner, 'confirm_reservation', deal.u, deal.tx); return deal; };
const confirmed = async (o) => confirm(await requested(o));

const broker = async (user, p) => asUser(user, () => scalar('select public.app_broker_action($1,$2)', [p.action ?? 'broker_save', JSON.stringify(p)]));
const bAction = async (user, action, p = {}) => asUser(user, () => scalar('select public.app_broker_action($1,$2)', [action, JSON.stringify(p)]));
const directory = async (user) => asUser(user, () => scalar('select public.app_broker_directory()'));
const registrations = async (user, broker_ = null, project = null, state = null) => asUser(user, () => scalar('select public.app_broker_registration_list($1,$2,$3)', [broker_, project, state]));
const commissions = async (user, status = null, project = null, b = null) => asUser(user, () => scalar('select public.app_commission_list($1,$2,$3)', [status, project, b]));
const cAction = async (user, action, id, p = {}) => asUser(user, () => scalar('select public.app_commission_action($1,$2,$3)', [action, id, JSON.stringify(p)]));
const collect = async (user, action, tx, p = {}) => asUser(user, () => scalar('select public.app_collection_action($1,$2,$3)', [action, tx, JSON.stringify(p)]));
const schedule = async (user, tx) => asUser(user, () => scalar('select public.app_deal_schedule($1)', [tx]));
const list = async (user, project = null, owner = null, window = 'open') => asUser(user, () => scalar('select public.app_collection_list($1,$2,$3)', [project, owner, window]));
const commissionOf = async (tx) => (await q('select * from app_commissions where reservation_id=$1', [tx]))[0];
const log = async (entity, id) => q('select * from app_commerce_log where entity=$1 and entity_id=$2 order by id', [entity, id]);
const today = async () => scalar('select app_private.commerce_today()::text');
const dayFrom = async (n) => scalar('select (app_private.commerce_today() + $1::int)::text', [n]);
const tick = async (at = null) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.app_ops_tick(coalesce($1::timestamptz, now()))', [at]); } finally { await reset(); } };
const rules = async () => scalar('select app_private.collection_rules($1)', [SALES]);
const saveRules = async (user, patch) => asUser(user, async () => scalar('select public.app_collection_rules_save($1)', [JSON.stringify(patch)]));

/** Refused with this code; the message says why. */
const refused = async (promise, code, pattern) => {
  await assert.rejects(promise, (e) => { assert.equal(e.code, code, `${e.message} (${e.code})`); if (pattern) assert.match(e.message, pattern); return true; });
  await reset();
};

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) {
    console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ') ?? '');
    await reset(); console.error('system alerts:', JSON.stringify(await q(`select kind, detail from system_alerts order by id desc limit 5`)));
    process.exit(1);
  }
}

// ---------------------------------------------------------------- access
const KEYS = { 'brokers.view': false, 'brokers.manage': false, 'brokers.registrations.view': true, 'brokers.registrations.manage': false, 'brokers.settings': false,
  'commissions.view': true, 'commissions.approve': false, 'commissions.pay': false, 'commissions.cancel': false,
  'collections.view': true, 'collections.schedule': false, 'collections.record': false, 'collections.void': false, 'collections.waive': false, 'collections.settings': false };

await test('every action has a catalog key with both labels, seeded to the default roles', async () => {
  const rows = await q(`select key, scoped, label_ar, label_en, workspace_kind from app_permission_catalog where key = any($1)`, [Object.keys(KEYS)]);
  assert.equal(rows.length, Object.keys(KEYS).length);
  for (const r of rows) {
    assert.equal(r.scoped, KEYS[r.key], r.key);
    assert.equal(r.workspace_kind, 'sales');
    assert.ok(r.label_ar && r.label_en && /[؀-ۿ]/.test(r.label_ar), r.key);
  }
  const held = async (key_) => Object.fromEntries((await q(`select permission_key, scope from app_workspace_role_permissions where role_id=$1`, [await role(key_)])).map((x) => [x.permission_key, x.scope]));
  const manager = await held('manager');
  for (const k of Object.keys(KEYS)) assert.equal(manager[k], 'all', k);
  const agent = await held('agent');
  assert.equal(agent['collections.view'], 'own');
  assert.equal(agent['brokers.registrations.view'], 'own');
  for (const k of ['brokers.manage', 'commissions.view', 'commissions.approve', 'commissions.pay', 'collections.record', 'collections.waive', 'collections.settings']) assert.equal(agent[k], undefined, k);
  assert.equal((await held('customer_service'))['brokers.view'], 'all');
});

await test('browsers cannot touch the tables; every list and action needs its permission', async () => {
  for (const t of ['app_brokers', 'app_broker_registrations', 'app_commissions', 'app_instalments', 'app_instalment_payments', 'app_commerce_log']) {
    await assert.rejects(asUser(U.manager, () => q(`select * from ${t}`)), /permission denied/, t);
  }
  await assert.rejects(asUser(U.manager, () => q(`insert into app_commissions(reservation_id) values ($1)`, [uuid(5)])), /permission denied/);
  await assert.rejects(asUser(U.manager, () => scalar(`select app_private.commission_create(null::public.records)`)), /permission denied/);
  await assert.rejects(asUser(U.manager, () => scalar(`select public.app_ops_tick()`)), /permission denied/);
  await refused(directory(U.outsider), 'WS403', /brokers.view/);
  await refused(commissions(U.yusuf), 'WS403', /commissions.view/);
  await refused(list(U.outsider), 'WS403', /collections.view/);
  await refused(registrations(U.outsider), 'WS403', /brokers.registrations.view/);
  await refused(bAction(U.yusuf, 'rules_save', { registration_valid_days: 30, multiple_brokers: true, default_commission_percent: 1 }), 'WS403', /brokers.settings/);
  await refused(saveRules(U.yusuf, await rules()), 'WS403', /collections.settings/);
});

// ---------------------------------------------------------------- brokers
let B1, B2;
await test('the directory: managers add and edit; agents read; duplicates and bad values are refused', async () => {
  await refused(broker(U.yusuf, { name: 'Synthetic Broker', phone: '0501112233' }), 'WS403', /brokers.manage/);
  await refused(broker(U.manager, { name: 'X', phone: '0501112233' }), 'WS422', /broker_name/);
  await refused(broker(U.manager, { name: 'Synthetic Broker', phone: '12' }), 'WS422', /broker_phone/);
  await refused(broker(U.manager, { name: 'Synthetic Broker', phone: '0501112233', commission_percent: 101 }), 'WS422', /broker_commission/);
  await refused(broker(U.manager, { name: 'Synthetic Broker', phone: '0501112233', status: 'nope' }), 'WS422', /broker_status/);
  B1 = (await broker(U.manager, { name: 'Synthetic Broker', company: 'Synthetic Offices', phone: '٠٥٠١١١٢٢٣٣', fal_licence: 'FAL-1000', commission_percent: 3 })).id;
  B2 = (await broker(U.manager, { name: 'Second Broker', phone: '0501112244', fal_licence: 'FAL-2000' })).id;
  await refused(broker(U.manager, { name: 'Copy', phone: '966501112233' }), 'WS409', /broker_duplicate/);
  await refused(broker(U.manager, { name: 'Copy', phone: '0501112255', fal_licence: 'fal-1000' }), 'WS409', /broker_duplicate/);
  const dir = await directory(U.yusuf);
  const row = dir.brokers.find((b) => b.id === B1);
  assert.equal(row.phone, '966501112233');
  assert.equal(Number(row.commission_percent), 3);
  assert.equal(row.status, 'active');
  assert.equal(dir.rules.registration_valid_days, 90);
  assert.equal((await broker(U.manager, { id: B2, name: 'Second Broker', phone: '0501112244', fal_licence: 'FAL-2000', status: 'active', expected_version: 1 })).version, 2);
  await refused(broker(U.manager, { id: B2, name: 'Second Broker', phone: '0501112244', expected_version: 1 }), 'WS409', /stale/);
  assert.deepEqual((await log('broker', B1)).map((l) => l.action), ['broker_created']);
  assert.equal((await log('broker', B1))[0].actor_id, U.manager);
});

await test('registrations follow the rules in settings, and an agent registers only their own clients', async () => {
  const c = await client(nextPhone(), { client_owner: U.yusuf });
  await refused(bAction(U.nora, 'registration_save', { broker_id: B1, client_id: c, project_id: PJ }), 'WS403', /client_out_of_scope/);
  await refused(bAction(U.outsider, 'registration_save', { broker_id: B1, client_id: c, project_id: PJ }), 'WS403', /brokers.registrations.manage/);
  await refused(bAction(U.yusuf, 'registration_save', { broker_id: B1, client_id: c, project_id: uuid(555) }), 'WS404', /project_not_found/);
  const made = await bAction(U.yusuf, 'registration_save', { broker_id: B1, client_id: c, project_id: PJ, note: 'Phoned in' });
  const days = (new Date(made.expires_at) - Date.now()) / 86400_000;
  assert.ok(days > 90 && days <= 91.01, `expires in ${days}`);
  await refused(bAction(U.yusuf, 'registration_save', { broker_id: B1, client_id: c, project_id: PJ }), 'WS409', /already_registered/);
  await refused(bAction(U.yusuf, 'registration_save', { broker_id: B2, client_id: c, project_id: PJ }), 'WS409', /client_has_broker/);
  await refused(bAction(U.yusuf, 'registration_save', { broker_id: B2, client_id: c, project_id: P2 }), 'WS409', /client_has_broker/);
  // The rule is a setting: allow a second broker, and shorten the validity.
  await bAction(U.manager, 'rules_save', { registration_valid_days: 10, multiple_brokers: true, default_commission_percent: 2 });
  const second = await bAction(U.yusuf, 'registration_save', { broker_id: B2, client_id: c, project_id: PJ });
  assert.ok((new Date(second.expires_at) - Date.now()) / 86400_000 <= 11.01);
  await bAction(U.manager, 'rules_save', { registration_valid_days: 90, multiple_brokers: false, default_commission_percent: 2.5 });
  await refused(bAction(U.manager, 'rules_save', { registration_valid_days: 0, multiple_brokers: false, default_commission_percent: 2.5 }), 'WS422', /rules_valid_days/);
  await refused(bAction(U.manager, 'rules_save', { registration_valid_days: 9, multiple_brokers: 'no', default_commission_percent: 2.5 }), 'WS422', /rules_multiple_brokers/);
  // Scope: own for the agent, all for the manager and for customer service.
  const mine = await registrations(U.yusuf);
  assert.equal(mine.total, 2);
  assert.equal(mine.registrations[0].client.id, c);
  assert.equal((await registrations(U.nora)).total, 0);
  assert.equal((await registrations(U.service)).total, 2);
  assert.equal((await registrations(U.manager, B1)).total, 1);
  // A suspended broker takes no new clients; ending needs a reason and is logged.
  const other = await client(nextPhone(), { client_owner: U.yusuf });
  await broker(U.manager, { id: B2, name: 'Second Broker', phone: '0501112244', fal_licence: 'FAL-2000', status: 'suspended' });
  await refused(bAction(U.yusuf, 'registration_save', { broker_id: B2, client_id: other, project_id: PJ }), 'WS409', /broker_not_active/);
  await broker(U.manager, { id: B2, name: 'Second Broker', phone: '0501112244', fal_licence: 'FAL-2000', status: 'active' });
  await refused(bAction(U.yusuf, 'registration_end', { id: made.id }), 'WS422', /reason_required/);
  await refused(bAction(U.nora, 'registration_end', { id: made.id, reason: 'x' }), 'WS404', /registration_not_found/);
  await bAction(U.yusuf, 'registration_end', { id: made.id, reason: 'The broker withdrew' });
  await bAction(U.yusuf, 'registration_end', { id: second.id, reason: 'The broker withdrew' });
  assert.deepEqual((await log('registration', made.id)).map((l) => l.action), ['registration_created', 'registration_ended']);
  assert.equal((await registrations(U.yusuf, null, null, 'ended')).total, 2);
  assert.equal((await registrations(U.yusuf, null, null, 'active')).total, 0);
});

await test('only a client the caller may register comes back from the search', async () => {
  const c = await client(nextPhone(), { client_owner: U.yusuf, client_name: 'Findable Synthetic' });
  const phone = (await data(c)).phone_number;
  const search = (user, text) => asUser(user, () => scalar('select public.app_broker_client_search($1)', [text]));
  assert.equal((await search(U.yusuf, 'findable'))[0].id, c);
  assert.equal((await search(U.yusuf, phone.slice(-6)))[0].id, c);
  assert.deepEqual(await search(U.nora, 'findable'), []);
  assert.equal((await search(U.manager, 'findable'))[0].id, c);
  await refused(search(U.service, 'findable'), 'WS403', /brokers.registrations.manage/);
});

// ---------------------------------------------------------------- commissions
const registered = async (b = B1, project = PJ, owner = U.yusuf) => {
  const c = await client(nextPhone(), { client_owner: owner });
  const id = (await bAction(owner, 'registration_save', { broker_id: b, client_id: c, project_id: project })).id;
  return { c, id, owner };
};

await test('a confirmed reservation for a registered client creates the commission from the deal value', async () => {
  const { c, id, owner } = await registered();
  const deal = await requested({ c, owner });
  assert.equal(await commissionOf(deal.tx), undefined, 'nothing before confirmation');
  await confirm(deal);
  const m = await commissionOf(deal.tx);
  assert.equal(m.status, 'pending');
  assert.equal(m.broker_id, B1);
  assert.equal(m.registration_id, id);
  assert.equal(Number(m.deal_value), 1000000);
  assert.equal(Number(m.percent), 3);
  assert.equal(Number(m.amount), 30000);
  assert.equal(m.unit_id, deal.u);
  assert.deepEqual((await log('commission', m.id)).map((l) => l.action), ['commission_created']);
  // Off the deal's timeline: a person can see the deal without holding commissions.view.
  assert.equal(await scalar(`select count(*)::int from app_inventory_events where transaction_id=$1 and action like 'commission%'`, [deal.tx]), 0);
  // A broker without a percent falls back to the setting.
  const b3 = (await broker(U.manager, { name: 'Default Percent', phone: '0501112266' })).id;
  const two = await registered(b3);
  const d2 = await confirmed({ c: two.c, owner: two.owner });
  assert.equal(Number((await commissionOf(d2.tx)).percent), 2.5);
  assert.equal(Number((await commissionOf(d2.tx)).amount), 25000);
  // Changing the rate later does not move what was frozen.
  await broker(U.manager, { id: B1, name: 'Synthetic Broker', company: 'Synthetic Offices', phone: '0501112233', fal_licence: 'FAL-1000', commission_percent: 9 });
  assert.equal(Number((await commissionOf(deal.tx)).amount), 30000);
  await broker(U.manager, { id: B1, name: 'Synthetic Broker', company: 'Synthetic Offices', phone: '0501112233', fal_licence: 'FAL-1000', commission_percent: 3 });
});

await test('no commission without a live registration for that project', async () => {
  const plain = await confirmed();
  assert.equal(await commissionOf(plain.tx), undefined, 'no registration');
  const other = await registered(B1, P2);
  assert.equal(await commissionOf((await confirmed({ c: other.c, owner: other.owner })).tx), undefined, 'registered for another project');
  const old = await registered();
  await q(`update app_broker_registrations set expires_at = now() - interval '1 day' where id=$1`, [old.id]);
  assert.equal(await commissionOf((await confirmed({ c: old.c, owner: old.owner })).tx), undefined, 'expired before the request');
  const ended = await registered();
  await bAction(U.yusuf, 'registration_end', { id: ended.id, reason: 'Withdrawn' });
  assert.equal(await commissionOf((await confirmed({ c: ended.c, owner: ended.owner })).tx), undefined, 'ended by staff');
  assert.equal((await q(`select count(*)::int n from system_alerts where kind='commission_step_failed'`))[0].n, 0);
  // Live when the reservation was requested, run out before it was confirmed: the broker keeps it.
  const late = await registered();
  const deal = await requested({ c: late.c, owner: late.owner });
  await db.exec("select set_config('app.inventory_action','on',false)");
  await q(`update records set created_at = now() - interval '2 days' where id=$1`, [deal.tx]);
  await db.exec("select set_config('app.inventory_action','off',false)");
  await q(`update app_broker_registrations set expires_at = now() - interval '1 day' where id=$1`, [late.id]);
  await confirm(deal);
  assert.equal((await commissionOf(deal.tx)).status, 'pending');
});

await test('with several brokers allowed, the earliest registration earns the one commission', async () => {
  await bAction(U.manager, 'rules_save', { registration_valid_days: 90, multiple_brokers: true, default_commission_percent: 2.5 });
  const first = await registered(B1);
  const second = await bAction(first.owner, 'registration_save', { broker_id: B2, client_id: first.c, project_id: PJ });
  await q(`update app_broker_registrations set registered_at = now() - interval '5 days' where id=$1`, [first.id]);
  const deal = await confirmed({ c: first.c, owner: first.owner });
  const rows = await q('select * from app_commissions where reservation_id=$1', [deal.tx]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].broker_id, B1);
  assert.notEqual(rows[0].registration_id, second.id);
  await bAction(U.manager, 'rules_save', { registration_valid_days: 90, multiple_brokers: false, default_commission_percent: 2.5 });
});

let PAID;
await test('who approves and who marks paid are separate permissions; the steps go in order', async () => {
  const { c, owner } = await registered();
  const deal = await confirmed({ c, owner });
  const id = (await commissionOf(deal.tx)).id;
  await refused(cAction(U.payer, 'approve', id), 'WS403', /commissions.approve/);
  await refused(cAction(U.approver, 'pay', id), 'WS403', /commissions.pay/);
  await refused(cAction(U.yusuf, 'approve', id), 'WS403', /commissions.approve/);
  await refused(cAction(U.manager, 'pay', id), 'WS409', /commission_state/);
  await cAction(U.approver, 'approve', id);
  let m = await commissionOf(deal.tx);
  assert.equal(m.status, 'approved');
  assert.equal(m.approved_by, U.approver);
  await refused(cAction(U.approver, 'approve', id), 'WS409', /commission_state/);
  await refused(cAction(U.payer, 'pay', id, { paid_on: await dayFrom(1) }), 'WS422', /date_future/);
  await cAction(U.payer, 'pay', id, { reference: 'TRX-1', paid_on: await today() });
  m = await commissionOf(deal.tx);
  assert.equal(m.status, 'paid');
  assert.equal(m.paid_by, U.payer);
  assert.equal(m.payment_reference, 'TRX-1');
  await refused(cAction(U.manager, 'cancel', id, { reason: 'x' }), 'WS409', /commission_state/);
  assert.deepEqual((await log('commission', id)).map((l) => l.action), ['commission_created', 'commission_approved', 'commission_paid']);
  PAID = { ...deal, id };
});

await test('a cancelled or expired reservation cancels an unpaid commission; a paid one stays and is flagged', async () => {
  // Pending, then cancelled by the reservation.
  const a = await registered();
  const d1 = await confirmed({ c: a.c, owner: a.owner });
  await inv(U.manager, 'cancel_reservation', d1.u, d1.tx, { notes: 'Client withdrew' });
  let m = await commissionOf(d1.tx);
  assert.equal(m.status, 'cancelled');
  assert.equal(m.cancel_reason, 'reservation_cancelled');
  assert.equal(m.cancelled_by, U.manager);
  // Approved, then cancelled.
  const b = await registered();
  const d2 = await confirmed({ c: b.c, owner: b.owner });
  await cAction(U.approver, 'approve', (await commissionOf(d2.tx)).id);
  await inv(U.manager, 'cancel_reservation', d2.u, d2.tx);
  assert.equal((await commissionOf(d2.tx)).status, 'cancelled');
  // Expired while pending.
  const e = await registered();
  const d3 = await confirmed({ c: e.c, owner: e.owner });
  await db.exec("select set_config('app.inventory_action','on',false)");
  await q(`update records set data=data||jsonb_build_object('expires_at', now() - interval '1 hour') where id=$1`, [d3.tx]);
  await db.exec("select set_config('app.inventory_action','off',false)");
  await inv(U.owner, 'refresh', null, null);
  assert.equal((await data(d3.tx)).reservation_status, 'expired');
  assert.equal((await commissionOf(d3.tx)).cancel_reason, 'reservation_expired');
  // Paid money is a fact.
  await inv(U.manager, 'cancel_reservation', PAID.u, PAID.tx);
  const paid = await commissionOf(PAID.tx);
  assert.equal(paid.status, 'paid');
  assert.ok((await log('commission', PAID.id)).some((l) => l.action === 'commission_paid_reservation_closed'));
  const shown = (await commissions(U.manager)).commissions.find((x) => x.id === PAID.id);
  assert.equal(shown.reservation_status, 'cancelled');
  // By hand, with a reason, and only with the permission.
  const f = await registered();
  const d4 = await confirmed({ c: f.c, owner: f.owner });
  const id = (await commissionOf(d4.tx)).id;
  await refused(cAction(U.approver, 'cancel', id, { reason: 'Disputed' }), 'WS403', /commissions.cancel/);
  await refused(cAction(U.manager, 'cancel', id), 'WS422', /reason_required/);
  await cAction(U.manager, 'cancel', id, { reason: 'Disputed registration' });
  assert.equal((await commissionOf(d4.tx)).cancel_reason, 'Disputed registration');
});

await test('the commission list and its totals are scoped and come from one SQL query', async () => {
  const before = (await commissions(U.manager)).totals;
  const a = await registered(B2, P2);
  const d = await confirmed({ c: a.c, owner: a.owner, project: P2 });
  const all = await commissions(U.manager);
  assert.equal(all.totals.pending.count, before.pending.count + 1);
  assert.equal(Number(all.totals.pending.amount), Number(before.pending.amount) + 25000);
  assert.ok(all.projects.some((p) => p.id === P2));
  const narrow = await commissions(U.manager, null, P2, B2);
  assert.ok(narrow.commissions.every((x) => x.project.id === P2 && x.broker.id === B2));
  assert.equal(narrow.totals.pending.count, narrow.commissions.filter((x) => x.status === 'pending').length);
  assert.ok((await commissions(U.manager, 'paid')).commissions.every((x) => x.status === 'paid'));
  assert.equal(all.commissions.find((x) => x.reservation_id === d.tx).client.id, a.c);
  // A role scoped to its own clients sees only those.
  await as(U.owner);
  await access('role_save', { id: await role('agent'), name_en: 'Agent', name_ar: 'وكيل مبيعات', permissions: [
    ...(await q(`select permission_key as key, scope from app_workspace_role_permissions where role_id=$1`, [await role('agent')])), { key: 'commissions.view', scope: 'own' }] });
  await reset();
  const nora = await commissions(U.nora);
  assert.ok(!nora.commissions.some((x) => x.reservation_id === d.tx));
  assert.equal(nora.totals.pending.count, nora.commissions.filter((x) => x.status === 'pending').length);
  const yusuf = await commissions(U.yusuf);
  assert.ok(yusuf.commissions.some((x) => x.reservation_id === d.tx));
  await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='commissions.view'`, [await role('agent')]);
});

// ---------------------------------------------------------------- schedules
const manualRows = async (...offsets) => Promise.all(offsets.map(async ([days, amount, label]) => ({ due_date: await dayFrom(days), amount, label_en: label, label_ar: label })));
const scheduled = async (rows, o = {}) => {
  const d = await confirmed(o);
  await collect(U.manager, 'schedule_save', d.tx, { source: 'manual', rows: await manualRows(...rows) });
  return { ...d, s: await schedule(U.manager, d.tx) };
};
const SPLIT = [[-20, 200000, 'First'], [10, 300000, 'Second'], [40, 480000, 'Third']];

await test('a schedule is generated from the unit\'s plan: dated, exact to the halala, the fee taken off, saved by a person', async () => {
  const d = await requested({ unit: { payment_plans: [PLAN, { plan: 'Bad', down: 50 }] } });
  await refused(collect(U.manager, 'schedule_preview', d.tx, {}), 'WS409', /confirm_first/);
  await confirm(d);
  await refused(collect(U.yusuf, 'schedule_preview', d.tx, {}), 'WS403', /collections.schedule/);
  await refused(collect(U.manager, 'schedule_preview', d.tx, { plan_index: 1 }), 'WS422', /plan_not_100/);
  await refused(collect(U.manager, 'schedule_preview', d.tx, { plan_index: 7 }), 'WS422', /plan_not_found/);
  await refused(collect(U.manager, 'schedule_preview', d.tx, { plan_index: 0 }), 'WS422', /handover_date_required/);
  const start = await dayFrom(5);
  const p = await collect(U.manager, 'schedule_preview', d.tx, { plan_index: 0, start_date: start, handover_date: await dayFrom(400), interval_months: 3, during_count: 7 });
  assert.equal(p.rows.length, 9);
  assert.equal(Number(p.deal_value), 1000000);
  assert.equal(Number(p.fee_deducted), 20000);
  assert.equal(Number(p.target), 980000);
  assert.equal(Number(p.rows[0].amount), 80000, '10% down less the 20,000 fee');
  assert.equal(p.rows[0].kind, 'down');
  assert.equal(p.rows[0].due_date, start);
  assert.equal(Number(p.rows[1].amount), 85714.28, 'trunc to the halala');
  assert.equal(Number(p.rows[7].amount), 85714.32, 'the last line of the part takes the rest');
  assert.equal(p.rows[8].kind, 'handover');
  const cents = p.rows.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
  assert.equal(cents, 98000000);
  assert.deepEqual((await schedule(U.manager, d.tx)).lines, [], 'a preview saves nothing');
  await collect(U.manager, 'schedule_save', d.tx, { source: 'plan', plan: p.plan, rows: p.rows });
  const s = await schedule(U.manager, d.tx);
  assert.equal(s.lines.length, 9);
  assert.equal(s.schedule.source, 'plan');
  assert.equal(Number(s.totals.scheduled), 980000);
  assert.equal(s.lines[0].status, 'due');
  assert.equal((await q(`select plan->'row'->>'plan' as name from app_instalment_schedules where reservation_id=$1`, [d.tx]))[0].name, 'Thirty seventy');
  assert.deepEqual((await q(`select action from app_commerce_log where reservation_id=$1 and entity='schedule'`, [d.tx])).map((r) => r.action), ['schedule_saved']);
});

await test('a schedule entered by hand must add up unless the rules say otherwise', async () => {
  const d = await confirmed();
  await refused(collect(U.manager, 'schedule_save', d.tx, { rows: await manualRows([1, 100, 'Short']) }), 'WS422', /schedule_total/);
  await refused(collect(U.manager, 'schedule_save', d.tx, { rows: [] }), 'WS422', /schedule_rows/);
  await refused(collect(U.manager, 'schedule_save', d.tx, { rows: [{ due_date: 'soon', amount: 980000 }] }), 'WS422', /schedule_date/);
  await refused(collect(U.manager, 'schedule_save', d.tx, { rows: [{ due_date: await today(), amount: 'lots' }] }), 'WS422', /schedule_amount/);
  await refused(collect(U.manager, 'schedule_save', d.tx, { rows: [{ due_date: await today(), amount: 980000.001 }] }), 'WS422', /schedule_amount/);
  await refused(collect(U.nora, 'schedule_save', d.tx, { rows: await manualRows([1, 980000, 'All']) }), 'WS403', /collections.schedule/);
  await collect(U.manager, 'schedule_save', d.tx, { rows: await manualRows([1, 980000, 'All']) });
  const r = await rules();
  await saveRules(U.manager, { ...r, schedule_must_match_deal: false, deduct_reservation_fee: false });
  const free = await confirmed();
  await collect(U.manager, 'schedule_save', free.tx, { rows: await manualRows([1, 100, 'Part only']) });
  assert.equal(Number((await schedule(U.manager, free.tx)).fee_deducted), 0);
  await saveRules(U.manager, r);
  await refused(saveRules(U.manager, { ...r, grace_days: 400 }), 'WS422', /rules_grace/);
  await refused(saveRules(U.manager, { ...r, reminder_days_before: [1.5] }), 'WS422', /rules_reminder_days/);
  await refused(saveRules(U.manager, { ...r, payment_methods: [] }), 'WS422', /rules_methods/);
});

await test('editing a schedule keeps what was paid and needs the version it was opened at', async () => {
  const d = await scheduled(SPLIT);
  const [first, second, third] = d.s.lines;
  await collect(U.manager, 'payment_record', d.tx, { instalment_id: first.id, amount: 50000, paid_on: await today(), method: 'cash' });
  const rows = [first, second, third].map((l) => ({ id: l.id, due_date: l.due_date, amount: Number(l.amount), label_ar: l.label_ar, label_en: l.label_en }));
  await refused(collect(U.manager, 'schedule_save', d.tx, { rows, expected_version: 9 }), 'WS409', /stale/);
  await refused(collect(U.manager, 'schedule_save', d.tx, { expected_version: 1, rows: [{ ...rows[0], amount: 40000 }, { ...rows[1], amount: 460000 }, rows[2]] }), 'WS422', /amount_below_paid/);
  await refused(collect(U.manager, 'schedule_save', d.tx, { expected_version: 1, rows: [{ ...rows[1], amount: 500000 }, rows[2]] }), 'WS409', /row_has_payments/);
  await collect(U.manager, 'schedule_save', d.tx, { expected_version: 1, rows: [rows[0], { ...rows[1], amount: 780000 }] });
  const s = await schedule(U.manager, d.tx);
  assert.equal(s.lines.length, 2);
  assert.equal(s.schedule.version, 2);
  assert.equal(Number(s.lines[0].paid), 50000);
});

// ---------------------------------------------------------------- payments
await test('payments: a part leaves it partly paid, the rest pays it, and more than what is left is refused', async () => {
  const d = await scheduled([[10, 300000, 'Second'], [40, 680000, 'Third']]);
  const line = d.s.lines[0];
  const pay = (over = {}, user = U.collector) => collect(user, 'payment_record', d.tx, { instalment_id: line.id, amount: 100000, paid_on: '2026-10-01', method: 'bank_transfer', reference: 'T-1', ...over });
  await refused(pay({}, U.yusuf), 'WS403', /collections.record/);
  await refused(pay({ amount: 0 }), 'WS422', /payment_amount/);
  await refused(pay({ amount: 10.123 }), 'WS422', /payment_amount/);
  await refused(pay({ amount: 300000.01 }), 'WS422', /payment_over/);
  await refused(pay({ method: 'gold' }), 'WS422', /payment_method/);
  await refused(pay({ reference: ' ' }), 'WS422', /payment_reference/);
  await refused(pay({ paid_on: await dayFrom(1) }), 'WS422', /date_future/);
  await refused(pay({ paid_on: '' }), 'WS422', /payment_date/);
  await refused(pay({ receipt_file_id: uuid(404) }), 'WS422', /receipt_missing/);
  const elsewhere = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'image/jpeg',$2,$3,'r')`, [elsewhere, d.u, U.collector]);
  await refused(pay({ receipt_file_id: elsewhere }), 'WS422', /receipt_missing/);
  const request = crypto.randomUUID();
  const first = await pay({ request_id: request });
  assert.equal((await pay({ request_id: request })).replayed, true, 'the same press twice records one payment');
  let s = await schedule(U.collector, d.tx);
  assert.equal(s.lines[0].status, 'partly_paid');
  assert.equal(Number(s.lines[0].paid), 100000);
  assert.equal(Number(s.lines[0].outstanding), 200000);
  assert.equal(s.lines[0].payments.length, 1);
  assert.equal(s.lines[0].payments[0].by_en, 'collector');
  assert.equal(Number(s.totals.paid), 100000);
  assert.equal(Number(s.totals.outstanding), 880000);
  // A receipt from the deal's files, and cash needs no reference.
  const receipt = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'image/jpeg',$2,$3,'r')`, [receipt, d.tx, U.collector]);
  await pay({ amount: 200000, method: 'cash', reference: null, receipt_file_id: receipt });
  s = await schedule(U.collector, d.tx);
  assert.equal(s.lines[0].status, 'paid');
  assert.equal(Number(s.lines[0].outstanding), 0);
  assert.equal(s.lines[0].payments[1].receipt_file_id, receipt);
  await refused(pay({ amount: 1 }), 'WS409', /instalment_settled/);
  assert.deepEqual((await log('payment', first.payment_id)).map((l) => l.action), ['payment_recorded']);
  assert.equal(Number((await log('payment', first.payment_id))[0].details.amount), 100000);
  // On the deal's timeline by name, without the money.
  const ev = await q(`select details from app_inventory_events where transaction_id=$1 and action='payment_recorded'`, [d.tx]);
  assert.equal(ev.length, 2);
  assert.deepEqual(ev[0].details, {});
  // Reversing one puts it back, and needs its own permission.
  await refused(collect(U.collector, 'payment_void', d.tx, { payment_id: first.payment_id, reason: 'Bounced' }), 'WS403', /collections.void/);
  await refused(collect(U.manager, 'payment_void', d.tx, { payment_id: first.payment_id }), 'WS422', /reason_required/);
  await collect(U.manager, 'payment_void', d.tx, { payment_id: first.payment_id, reason: 'Bounced' });
  await refused(collect(U.manager, 'payment_void', d.tx, { payment_id: first.payment_id, reason: 'Again' }), 'WS409', /payment_voided/);
  s = await schedule(U.collector, d.tx);
  assert.equal(s.lines[0].status, 'partly_paid');
  assert.equal(Number(s.lines[0].paid), 200000);
  assert.equal(s.lines[0].payments[0].void_reason, 'Bounced');
});

await test('overdue is worked out from the date and the rules, never stored', async () => {
  const columns = (await q(`select column_name from information_schema.columns where table_name='app_instalments'`)).map((c) => c.column_name);
  assert.ok(!columns.some((c) => /status|overdue/.test(c)), columns.join());
  const d = await scheduled(SPLIT);
  let s = await schedule(U.manager, d.tx);
  assert.deepEqual(s.lines.map((l) => l.status), ['overdue', 'due', 'due']);
  assert.equal(s.lines[0].days_late, 20);
  assert.equal(s.totals.overdue_count, 1);
  assert.equal(Number(s.totals.overdue_amount), 200000);
  assert.equal(s.totals.due_count, 2);
  // Part paid and late is still overdue, for what is left.
  await collect(U.manager, 'payment_record', d.tx, { instalment_id: s.lines[0].id, amount: 50000, paid_on: await today(), method: 'cash' });
  s = await schedule(U.manager, d.tx);
  assert.equal(s.lines[0].status, 'overdue');
  assert.equal(Number(s.lines[0].outstanding), 150000);
  assert.equal(Number(s.totals.overdue_amount), 150000);
  // Grace is a setting: inside it, the line is not overdue yet.
  const r = await rules();
  await saveRules(U.manager, { ...r, grace_days: 30 });
  s = await schedule(U.manager, d.tx);
  assert.equal(s.lines[0].status, 'partly_paid');
  assert.equal(s.totals.overdue_count, 0);
  await saveRules(U.manager, r);
  // Today is not late.
  const due = await scheduled([[0, 980000, 'Today']]);
  assert.equal(due.s.lines[0].status, 'due');
  // One function decides, from the facts it is given.
  const status = (amount, paid, days, waived, active, grace) => scalar(`select app_private.instalment_status($1, $2, current_date - $3::int, $4, $5, current_date, $6)`, [amount, paid, days, waived, active, grace]);
  assert.equal(await status(100, 0, 1, false, true, 0), 'overdue');
  assert.equal(await status(100, 0, 1, false, true, 1), 'due');
  assert.equal(await status(100, 40, 0, false, true, 0), 'partly_paid');
  assert.equal(await status(100, 100, 9, false, true, 0), 'paid');
  assert.equal(await status(100, 40, 9, true, true, 0), 'waived');
  assert.equal(await status(100, 40, 9, false, false, 0), 'closed');
});

await test('waiving needs its own permission and a reason, leaves nothing owing and can be undone', async () => {
  const d = await scheduled(SPLIT);
  const id = d.s.lines[0].id;
  await refused(collect(U.collector, 'waive', d.tx, { instalment_id: id, reason: 'Goodwill' }), 'WS403', /collections.waive/);
  await refused(collect(U.manager, 'waive', d.tx, { instalment_id: id }), 'WS422', /reason_required/);
  await collect(U.manager, 'payment_record', d.tx, { instalment_id: id, amount: 50000, paid_on: await today(), method: 'cash' });
  await collect(U.manager, 'waive', d.tx, { instalment_id: id, reason: 'Goodwill' });
  let s = await schedule(U.manager, d.tx);
  assert.equal(s.lines[0].status, 'waived');
  assert.equal(s.lines[0].waive_reason, 'Goodwill');
  assert.equal(Number(s.lines[0].outstanding), 0);
  assert.equal(Number(s.totals.waived), 150000);
  assert.equal(Number(s.totals.overdue_amount), 0);
  await refused(collect(U.manager, 'payment_record', d.tx, { instalment_id: id, amount: 1, paid_on: await today(), method: 'cash' }), 'WS409', /instalment_settled/);
  await collect(U.manager, 'unwaive', d.tx, { instalment_id: id });
  s = await schedule(U.manager, d.tx);
  assert.equal(s.lines[0].status, 'overdue');
  assert.deepEqual((await log('instalment', id)).map((l) => l.action), ['instalment_waived', 'instalment_unwaived']);
});

await test('Collections: scoped rows, filters by project and owner, totals from SQL, and the deal panel agrees', async () => {
  await db.exec(`delete from app_instalment_reminders`);
  const before = (await list(U.manager)).totals;
  const mine = await scheduled(SPLIT, { project: P2 });
  const hers = await scheduled([[-5, 980000, 'Only']], { owner: U.nora, project: P2 });
  const all = await list(U.manager);
  assert.equal(Number(all.totals.overdue_amount), Number(before.overdue_amount) + 200000 + 980000);
  assert.equal(Number(all.totals.due_amount), Number(before.due_amount) + 300000 + 480000);
  assert.equal(all.total, all.rows.length);
  assert.ok(all.rows.every((r, i) => i === 0 || all.rows[i - 1].due_date <= r.due_date), 'by due date');
  assert.equal(all.scope, 'all');
  const row = all.rows.find((r) => r.reservation_id === mine.tx && r.status === 'overdue');
  assert.equal(row.days_late, 20);
  assert.equal(row.project.name, 'Synthetic project two');
  assert.equal(row.owner.id, U.yusuf);
  assert.ok(row.client.name.startsWith('Synthetic'));
  assert.ok(row.unit.number);
  // An agent sees their own clients; the other agent's stay out of rows and totals.
  const nora = await list(U.nora);
  assert.equal(nora.scope, 'own');
  assert.ok(nora.rows.every((r) => r.reservation_id === hers.tx));
  assert.equal(Number(nora.totals.overdue_amount), 980000);
  assert.deepEqual(nora.owners.map((o) => o.id), [U.nora]);
  await refused(schedule(U.nora, mine.tx), 'WS404', /deal_not_found/);
  await refused(collect(U.manager, 'waive', mine.tx, { instalment_id: hers.s.lines[0].id, reason: 'x' }), 'WS404', /instalment_not_found/);
  // Filters narrow the rows and the totals together.
  const ofProject = await list(U.manager, P2);
  assert.ok(ofProject.rows.every((r) => r.project.id === P2));
  assert.equal(Number(ofProject.totals.overdue_amount), 200000 + 980000);
  const ofOwner = await list(U.manager, P2, U.nora);
  assert.deepEqual(ofOwner.rows.map((r) => r.reservation_id), [hers.tx]);
  assert.equal(Number(ofOwner.totals.outstanding), 980000);
  // The window narrows only the rows; the cards keep the whole picture.
  const late = await list(U.manager, P2, null, 'overdue');
  assert.ok(late.rows.every((r) => r.status === 'overdue'));
  assert.equal(Number(late.totals.due_amount), Number(ofProject.totals.due_amount));
  await refused(list(U.manager, null, null, 'someday'), 'WS422', /unknown_window/);
  // The one implementation: the panel's totals for a deal are the list's for that deal.
  const panel = await schedule(U.manager, hers.tx);
  assert.equal(panel.totals.overdue_amount, ofOwner.totals.overdue_amount);
  assert.equal(panel.totals.outstanding, ofOwner.totals.outstanding);
  // A paid line leaves the list; a paged read keeps the full count.
  await collect(U.manager, 'payment_record', hers.tx, { instalment_id: hers.s.lines[0].id, amount: 980000, paid_on: await today(), method: 'cash' });
  assert.ok(!(await list(U.manager, P2)).rows.some((r) => r.reservation_id === hers.tx));
  const page = await asUser(U.manager, () => scalar('select public.app_collection_list(p_limit => 1)'));
  assert.equal(page.rows.length, 1);
  assert.ok(page.total > 1);
});

await test('a cancelled reservation closes its schedule: out of Collections, nothing overdue, no more payments', async () => {
  const d = await scheduled(SPLIT);
  const [first] = d.s.lines;
  await collect(U.manager, 'payment_record', d.tx, { instalment_id: first.id, amount: 50000, paid_on: await today(), method: 'cash' });
  await inv(U.manager, 'cancel_reservation', d.u, d.tx);
  const s = await schedule(U.manager, d.tx);
  assert.deepEqual(s.lines.map((l) => l.status), ['closed', 'closed', 'closed']);
  assert.equal(s.totals.overdue_count, 0);
  assert.equal(Number(s.totals.outstanding), 0);
  assert.equal(Number(s.totals.paid), 50000, 'what was paid stays on the record');
  assert.ok(!(await list(U.manager)).rows.some((r) => r.reservation_id === d.tx));
  await refused(collect(U.manager, 'payment_record', d.tx, { instalment_id: first.id, amount: 1, paid_on: await today(), method: 'cash' }), 'WS409', /reservation_closed/);
  await refused(collect(U.manager, 'schedule_save', d.tx, { rows: [] }), 'WS409', /reservation_closed/);
  // A wrong payment can still be put right.
  await collect(U.manager, 'payment_void', d.tx, { payment_id: s.lines[0].payments[0].id, reason: 'Recorded on the wrong deal' });
  assert.equal(Number((await schedule(U.manager, d.tx)).totals.paid), 0);
});

// ---------------------------------------------------------------- reminders
const collectionTasks = async (cid) => (await tasksOf(cid)).filter((t) => t.data.followup_type?.[0] === 'instalment_collection_follow_up');

await test('the follow-up type is in the live catalogue, valid, with its task type and options', async () => {
  const cat = await scalar('select catalog from app_sales_policy where id');
  const t = cat.followup_types.find((x) => x.type === 'instalment_collection_follow_up');
  assert.ok(t);
  assert.deepEqual(t.allowed_outcomes.map((o) => o.value), ['instalment_promised', 'instalment_paid_reported', 'no_answer', 'recontact_later']);
  assert.deepEqual(await scalar('select app_private.sales_catalog_validate($1)', [JSON.stringify(cat)]), []);
  assert.ok(!cat.stages.some((s) => (s.followup_types ?? []).includes(t.type)), 'a closed stage stays closed');
  assert.equal(await scalar(`select app_private.sales_closed_stage(catalog, 'مغلق ناجح') from app_sales_policy where id`), true);
  assert.deepEqual((await q(`select r.key from app_task_types tt join app_task_type_roles ttr on ttr.task_type_id=tt.id join app_workspace_roles r on r.id=ttr.role_id where tt.key=$1 order by 1`, [t.type])).map((x) => x.key), ['agent', 'manager']);
  const opts = async (name) => scalar(`select (select jsonb_agg(o->>'value') from jsonb_array_elements(m.schema->'sections') s, jsonb_array_elements(s->'fields') f, jsonb_array_elements(f->'options') o where f->>'name'=$1) from models m where m.name='followups'`, [name]);
  assert.ok((await opts('followup_type')).includes(t.type));
  assert.ok((await opts('call_result')).includes('instalment_promised'));
  assert.ok(await scalar(`select count(*) > 0 from app_sales_policy_versions where note like 'Instalment collection follow-up%'`));
});

await test('reminders are tasks at the set times, once each, for the owner; nothing goes to the customer', async () => {
  await saveRules(U.manager, { ...(await rules()), reminder_days_before: [3], reminder_days_after: [1, 7] });
  const d = await scheduled([[10, 490000, 'Later'], [20, 490000, 'Much later']]);
  const outbox = await scalar('select count(*)::int from app_customer_outbox');
  const at = async (n) => (await scalar(`select ((app_private.commerce_today() + $1::int)::timestamp + time '09:00') at time zone 'Asia/Riyadh'`, [n]));
  // Before the reminder day, nothing.
  await tick(await at(5));
  assert.equal((await collectionTasks(d.c)).length, 0);
  // Three days before the first line.
  const out = await tick(await at(7));
  assert.ok(out.collections.created >= 1, JSON.stringify(out.collections));
  let tasks = await collectionTasks(d.c);
  assert.equal(tasks.length, 1);
  const t = tasks[0];
  assert.equal(t.data.reservation_id, d.tx);
  assert.equal(t.data.sales_rep, U.yusuf, 'the client\'s owner');
  assert.equal(t.data.followup_status, 'open');
  assert.equal(Number(t.data.collection_amount), 490000);
  assert.match(t.data.suggested_message_ar, /490,000\.00/);
  assert.equal(t.data.next_action_rule, 'collections:reminder:-3');
  // Running again creates nothing.
  await tick(await at(7));
  await tick(await at(8));
  assert.equal((await collectionTasks(d.c)).length, 1);
  assert.equal((await q(`select count(*)::int n from app_instalment_reminders r join app_instalments i on i.id=r.instalment_id join app_instalment_schedules s on s.id=i.schedule_id where s.reservation_id=$1`, [d.tx]))[0].n, 1);
  assert.equal(await scalar('select count(*)::int from app_customer_outbox'), outbox, 'nothing queued for the customer');
  assert.ok((await q(`select actor_id from app_commerce_log where action='collection_reminder' and reservation_id=$1`, [d.tx])).every((l) => l.actor_id === null));
  assert.equal(await scalar(`select count(*)::int from app_inventory_events where transaction_id=$1 and action='collection_reminder'`, [d.tx]), 0);
  // A paid line stops; the next line reminds later, and the open task is shared.
  await collect(U.manager, 'payment_record', d.tx, { instalment_id: d.s.lines[0].id, amount: 490000, paid_on: await today(), method: 'cash' });
  await tick(await at(11));
  await tick(await at(17));
  assert.equal((await collectionTasks(d.c)).length, 1, 'one open task of the type per client');
  // After the due date, the first day that has come fires once, not one per missed day.
  const late = await scheduled([[-30, 980000, 'Old']]);
  await tick();
  await tick();
  const rows = await q(`select r.offset_days from app_instalment_reminders r join app_instalments i on i.id=r.instalment_id join app_instalment_schedules s on s.id=i.schedule_id where s.reservation_id=$1`, [late.tx]);
  assert.deepEqual(rows.map((r) => r.offset_days), [7]);
  assert.equal((await collectionTasks(late.c)).length, 1);
});

await test('reminder timing and the switch are settings; opening Collections runs the same step', async () => {
  const r = await rules();
  await saveRules(U.manager, { ...r, reminders_enabled: false });
  const off = await scheduled([[-2, 980000, 'Off']]);
  const res = await tick();
  assert.equal(res.collections.enabled, false);
  assert.equal((await collectionTasks(off.c)).length, 0);
  await saveRules(U.manager, { ...r, reminders_enabled: true, reminder_days_before: [], reminder_days_after: [2] });
  await refused(asUser(U.outsider, () => scalar('select public.app_collection_reminders_run()')), 'WS403', /collections.view/);
  const run = await asUser(U.yusuf, () => scalar('select public.app_collection_reminders_run()'));
  assert.ok(run.created >= 1);
  assert.equal((await collectionTasks(off.c)).length, 1);
  await saveRules(U.manager, r);
});

await test('a cancelled reservation cancels its open collection task', async () => {
  const d = await scheduled([[-2, 980000, 'Due']]);
  await tick();
  assert.equal((await collectionTasks(d.c))[0].data.followup_status, 'open');
  await inv(U.manager, 'cancel_reservation', d.u, d.tx);
  const t = (await collectionTasks(d.c))[0];
  assert.equal(t.data.followup_status, 'cancelled');
  assert.equal(t.data.cancel_reason, 'reservation_closed');
  const n = (await collectionTasks(d.c)).length;
  await tick();
  assert.equal((await collectionTasks(d.c)).length, n, 'and no new one comes');
  assert.equal((await q(`select count(*)::int n from system_alerts where kind in ('collection_close_failed','collection_reminder_failed','commission_step_failed')`))[0].n, 0);
});

await test('the outcomes close the task through the normal engine', async () => {
  const d = await scheduled([[-2, 980000, 'Due']]);
  await tick();
  const t = (await collectionTasks(d.c))[0];
  await q(`update records set data = data || $2 where id=$1`, [t.id, JSON.stringify({ followup_status: 'completed', call_result: 'instalment_paid_reported', actual_datetime: new Date().toISOString() })]);
  const done = (await collectionTasks(d.c)).find((x) => x.id === t.id);
  assert.equal(done.data.followup_status, 'completed');
  assert.equal((await collectionTasks(d.c)).filter((x) => x.data.followup_status === 'open').length, 0, 'waits for the payment to be recorded');
  assert.notEqual((await data(d.c)).client_stage, 'لا يوجد رد');
});

console.log(`\n${passed} broker, commission and collection checks passed`);
