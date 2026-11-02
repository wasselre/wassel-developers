// Local PGlite checks for 20261103400000-400300 (owner, 2026-11-02; build plan wave 5): tracked links rebuilt,
// the broker portal's access, people deciding broker entitlements (Nuzul audit B01, B02, C02), and campaign
// identity carried into visits and reservations with each campaign's cost per signed reservation (M01).
// The chain is the broker and collection checks' chain (the real migrations), then these four. The tables
// the foundation migration creates and these read (file_links, tracked_links, tracked_link_events,
// client_attributions and its view) are made from the foundation's own DDL; the marketing, Meta-ad and
// district tables are stand-ins of production's shape, as in the Meta insights checks, and the real
// Meta insights migration is loaded on them. Synthetic data only; nothing is sent.
// Run with: node scripts/test-broker-campaigns-database.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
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
const U = { owner: uuid(1), manager: uuid(2), service: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6), approver: uuid(7), payer: uuid(8), collector: uuid(9),
  reviewer: uuid(10), recoverer: uuid(11), marketer: uuid(12), writer: uuid(13), portalAdmin: uuid(14) };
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

// ---------------------------------------------------------------- the broker and collection migrations
await load('_brokers_commissions.sql');
await load('_instalments_collections.sql');
await load('_collection_reminders.sql');

// ---------------------------------------------------------------- what these read
const foundation = readFileSync('supabase/migrations/20261005154822_foundation_02.sql', 'utf8');
const ddl = (table) => {
  const m = new RegExp(`CREATE TABLE IF NOT EXISTS public\\."${table}" \\([\\s\\S]*?\\n\\);`).exec(foundation);
  if (!m) throw new Error(`no DDL for ${table}`);
  return m[0];
};
for (const t of ['file_links', 'tracked_links', 'tracked_link_events', 'client_attributions']) await db.exec(ddl(t));
await db.exec(/CREATE OR REPLACE VIEW public\."client_attributions_effective"[\s\S]*?;\n/.exec(readFileSync('supabase/migrations/20261005155125_foundation_08.sql', 'utf8'))[0]);
// The source list as 20261101100000_remove_manychat.sql left it.
await db.exec(`ALTER TABLE public.client_attributions DROP CONSTRAINT client_attributions_source_check;
ALTER TABLE public.client_attributions ADD CONSTRAINT client_attributions_source_check CHECK (source = ANY (ARRAY['lead_form', 'manual', 'import', 'inferred', 'whatsapp_ad']));`);
await db.exec(`
ALTER TABLE public.files ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS document_type text, ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS archived_at timestamptz, ADD COLUMN IF NOT EXISTS confidentiality text NOT NULL DEFAULT 'internal', ADD COLUMN IF NOT EXISTS usage_rights text,
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'user_upload', ADD COLUMN IF NOT EXISTS primary_category text, ADD COLUMN IF NOT EXISTS width_px integer,
  ADD COLUMN IF NOT EXISTS height_px integer, ADD COLUMN IF NOT EXISTS duration_seconds numeric, ADD COLUMN IF NOT EXISTS checksum_sha256 text, ADD COLUMN IF NOT EXISTS content_etag text;
CREATE TABLE public.districts(id uuid PRIMARY KEY, name_ar text, name_en text, display_name text, city_name_ar text, city_name_en text);
CREATE TABLE public.mos_campaigns(id uuid PRIMARY KEY, name text NOT NULL, status text DEFAULT 'active', archived_at timestamptz);
CREATE TABLE public.mos_campaign_executions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid, platform text, platform_campaign_id text);
CREATE TABLE public.mos_execution_ads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid, label text, platform_ad_id text, content_id uuid, archived_at timestamptz);
CREATE TABLE public.mos_content_versions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), content_id uuid NOT NULL, round integer NOT NULL, data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (content_id, round));
CREATE FUNCTION public.mos_resolve_ad(p text) RETURNS TABLE(ad_id uuid, campaign_id uuid) LANGUAGE sql STABLE AS $$
  SELECT a.id, e.campaign_id FROM public.mos_execution_ads a JOIN public.mos_campaign_executions e ON e.id = a.execution_id WHERE a.platform_ad_id = p LIMIT 1 $$;
CREATE TABLE public.app_ad_tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, meta_ad_id text, label text, campaign_id uuid, project_id uuid,
  active boolean DEFAULT true, updated_at timestamptz DEFAULT now(), tag_id text, tag_name text);
CREATE TABLE public.app_ad_leads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, client_id uuid, ad_tag_id uuid, meta_ad_id text, label text,
  ad_row_id uuid, execution_id uuid, campaign_id uuid, project_id uuid, source text NOT NULL DEFAULT 'whatsapp', source_key text UNIQUE, event_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(), new_client boolean NOT NULL DEFAULT false, outcome text NOT NULL DEFAULT 'task_created', detail text, task_id uuid,
  attribution_id uuid, customer_phone text);
`);
await load('_meta_insights.sql');

// ---------------------------------------------------------------- this feature
await load('_tracked_links.sql');
await load('_broker_portal_access.sql');
await load('_broker_review.sql');
await load('_campaign_attribution.sql');

const svc = async (fn) => { await db.exec('SET ROLE service_role'); try { return await fn(); } finally { await reset(); } };
const bypass = async (fn) => {
  await db.exec("select set_config('app.inventory_action','on',false)");
  try { return await fn(); } finally { await db.exec("select set_config('app.inventory_action','off',false)"); }
};
const MARKETING = await scalar(`select id from app_workspaces where kind='marketing'`);
const roleIn = async (ws, key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [ws, key]);
const accessIn = async (ws, action, payload) => scalar('select public.app_access_save($1,$2,$3)', [ws, action, JSON.stringify(payload)]);
const mkRole = async (ws, name, permissions) => {
  await accessIn(ws, 'role_save', { name_en: name, name_ar: name, permissions });
  return scalar('select id from app_workspace_roles where workspace_id=$1 and name_en=$2', [ws, name]);
};
await as(U.owner);
// One money permission each, as in the broker checks, plus a reviewer, a recovery decider and a portal viewer.
await accessIn(SALES, 'member_save', { user_id: U.approver, role_ids: [await mkRole(SALES, 'Approver', [{ key: 'commissions.view', scope: 'all' }, { key: 'commissions.approve' }])] });
await accessIn(SALES, 'member_save', { user_id: U.payer, role_ids: [await mkRole(SALES, 'Payer', [{ key: 'commissions.view', scope: 'all' }, { key: 'commissions.pay' }])] });
await accessIn(SALES, 'member_save', { user_id: U.reviewer, role_ids: [await mkRole(SALES, 'Reviewer', [{ key: 'commissions.view', scope: 'all' }, { key: 'commissions.review' },
  { key: 'brokers.registrations.review' }, { key: 'brokers.registrations.view', scope: 'all' }])] });
await accessIn(SALES, 'member_save', { user_id: U.recoverer, role_ids: [await mkRole(SALES, 'Recoverer', [{ key: 'commissions.view', scope: 'all' }, { key: 'commissions.recovery' }])] });
await accessIn(SALES, 'member_save', { user_id: U.portalAdmin, role_ids: [await mkRole(SALES, 'Portal viewer', [{ key: 'brokers.portal.view' }])] });
await accessIn(MARKETING, 'member_save', { user_id: U.marketer, role_ids: [await roleIn(MARKETING, 'manager')] });
await accessIn(MARKETING, 'member_save', { user_id: U.writer, role_ids: [await roleIn(MARKETING, 'content_writer')] });
await reset();
await q(`update app_capacity set per_day = 1000`);

const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const insert = async (name, d, id = crypto.randomUUID()) => {
  await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(d)]);
  return id;
};
const client = async (phone, extra = {}) => insert('clients', { client_name: 'Synthetic ' + phone, phone_number: phone, initial_action: 'none', ...extra });
const inv = async (user, action, unit, tx, payload = {}) => asUser(user, () => scalar('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx ?? null, JSON.stringify(payload)]));
const generate = async (user, unitId, clientId, extra = {}) => asUser(user, () => scalar('select public.app_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), unitId, JSON.stringify({
  client_id: clientId, sales_rep: user, agreed_price: 1000000, reservation_amount: 999, reservation_days: 30, payment_status: 'pending',
  document_fields: { client_id_number: '1000000001', client_phone: '0551234567', bank_iban: 'SA' + '0'.repeat(22) }, ...extra }), JSON.stringify({ type: 'doc', content: [] })]));
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');
{
  const f = await asUser(U.manager, () => scalar('select public.app_reservation_form_get()'));
  await asUser(U.manager, () => scalar('select public.app_reservation_form_save($1,$2)',
    [JSON.stringify({ ...f.form, terms: ['Synthetic term'], bank: { name: 'Synthetic Bank', account_name: 'Synthetic Company', iban: 'SA' + '0'.repeat(22) },
      signatory: { name: 'Synthetic Signatory', title: 'Manager' }, signature_image: PNG }), f.version]));
}
let unitSeq = 0;
let phoneSeq = 0;
const nextPhone = () => '05513' + String(10000 + ++phoneSeq);
const mkUnit = async (project, extra = {}) => insert('units', { project_id: project, unit_number: 'S' + (++unitSeq), total_price: 1000000, unit_status: 'available', unit_type: 'villa', ...extra });
const requested = async ({ owner = U.yusuf, project, c: known } = {}) => {
  const c = known ?? await client(nextPhone(), { client_owner: owner });
  const u = await mkUnit(project);
  const tx = (await generate(owner, u, c)).transaction_id;
  const f1 = crypto.randomUUID(), f2 = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'application/pdf',$3,$4,'a'),($2,'image/jpeg',$3,$4,'b')`, [f1, f2, tx, owner]);
  await inv(owner, 'mark_reservation_sent', u, tx, { channel: 'other' });
  await inv(owner, 'attach_reservation_file', u, tx, { kind: 'signed_document', file_id: f1 });
  await inv(owner, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: f2 });
  return { c, u, tx, owner };
};
const confirm = async (deal) => { await inv(deal.owner, 'confirm_reservation', deal.u, deal.tx); return deal; };

const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const portal = (token, action, p = {}) => svc(() => scalar('select public.app_broker_portal_public($1,$2)', [action, JSON.stringify({ token_hash: sha(token), ...p })]));
const tl = (action, p) => svc(() => scalar('select public.app_tracked_link_public($1,$2)', [action, JSON.stringify(p)]));
const pAction = (user, action, p) => asUser(user, () => scalar('select public.app_broker_portal_action($1,$2)', [action, JSON.stringify(p)]));
const pAdmin = (user, b = null) => asUser(user, () => scalar('select public.app_broker_portal_admin($1)', [b]));
const filesList = (user, project) => asUser(user, () => scalar('select public.app_broker_files_list($1)', [project]));
const bAction = (user, action, p = {}) => asUser(user, () => scalar('select public.app_broker_action($1,$2)', [action, JSON.stringify(p)]));
const review = (user, action, p) => asUser(user, () => scalar('select public.app_broker_review_action($1,$2)', [action, JSON.stringify(p)]));
const reviewList = (user, status = 'pending') => asUser(user, () => scalar('select public.app_broker_review_list($1)', [status]));
const cAction = (user, action, id, p = {}) => asUser(user, () => scalar('select public.app_commission_action($1,$2,$3)', [action, id, JSON.stringify(p)]));
const crAction = (user, action, id, p = {}) => asUser(user, () => scalar('select public.app_commission_review_action($1,$2,$3)', [action, id, JSON.stringify(p)]));
const commissions = (user, status = null) => asUser(user, () => scalar('select public.app_commission_list($1,$2,$3)', [status, null, null]));
const report = (user, from, to, modelName = 'last', campaign = null, meta = null) =>
  asUser(user, () => scalar('select public.app_campaign_cost_report($1::date,$2::date,$3,$4,$5)', [from, to, modelName, campaign, meta]));
const correct = (user, record, m, p) => asUser(user, () => scalar('select public.app_attribution_correct($1,$2,$3)', [record, m, JSON.stringify(p)]));
const commissionOf = async (tx) => (await q('select * from app_commissions where reservation_id=$1', [tx]))[0];
const log = async (entity, id) => q('select * from app_commerce_log where entity=$1 and entity_id=$2 order by id', [entity, id]);
const today = await scalar('select app_private.commerce_today()::text');
const dayFrom = async (n) => scalar('select (app_private.commerce_today() + $1::int)::text', [n]);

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

// ---------------------------------------------------------------- fixtures
const DIST = uuid(900);
await q(`insert into districts values ($1,'حي التجربة','Test District','حي التجربة','مدينة التجربة','Test City')`, [DIST]);
await q(`update models set schema = $2 where name = $1`, ['units', JSON.stringify({ sections: [{ id: 'main', fields: [
  { id: 'status', name: 'unit_status', type: 'dropdown', options: [{ value: 'available', label_ar: 'متاحة', label_en: 'Available' }] },
  { id: 'type', name: 'unit_type', type: 'dropdown', options: [{ value: 'villa', label_ar: 'فيلا', label_en: 'Villa' }] }] }] })]);
// Fields no outsider may see, on every project and unit: none of these strings may ever leave.
const PRIVATE = { internal_notes: 'SECRET-NOTE', project_analysis: 'SECRET-ANALYSIS', cost_per_m2: 777777, owner_phone: '0599999999',
  source_notes: 'SECRET-SOURCE', broucher_developer: 'https://internal.example.test/SECRET-LINK', commission_structure: 'SECRET-COMMISSION' };
const UNIT_PRIVATE = { cost_price: 654321, owner_name: 'SECRET-OWNER', notes: 'SECRET-UNIT-NOTE', deed_number: 'SECRET-DEED' };
const leaks = (value) => ['SECRET', '0599999999', '654321', '777777'].filter((s) => JSON.stringify(value).includes(s));
const P1 = await insert('all_projects', { project_name: 'Portal project one', project_status: 'selling', construction_status: 'under_construction',
  unit_types: ['villa'], location: { district: DIST }, latitude: 24.7, longitude: 46.6, marketing_document: 'Marketing words',
  features: [{ feature: 'Pool' }], payment_plan_schedule: [{ plan: '10/90', down: 10 }], payment_plan_summary: 'Ten down',
  down_payment_percent: 10, handover_date: '2027-06-30', ...PRIVATE });
const P2 = await insert('all_projects', { project_name: 'Portal project two', ...PRIVATE });
const avail1 = await mkUnit(P1, { unit_area: 300, bedrooms: 4, total_price: 2000000, payment_plans: [{ plan: '10/90', down: 10 }], ...UNIT_PRIVATE });
const avail2 = await mkUnit(P1, { unit_area: 200, bedrooms: 3, total_price: 1500000, ...UNIT_PRIVATE });
const reservedU = await mkUnit(P1, UNIT_PRIVATE);
const soldU = await mkUnit(P1, UNIT_PRIVATE);
const heldU = await mkUnit(P1, UNIT_PRIVATE);
await bypass(async () => {
  await q(`update records set data = data || '{"unit_status":"reserved"}' where id = $1`, [reservedU]);
  await q(`update records set data = data || '{"unit_status":"sold"}' where id = $1`, [soldU]);
  await q(`update records set data = data || '{"management_hold":"true"}' where id = $1`, [heldU]);
});
const p2Unit = await mkUnit(P2, UNIT_PRIVATE);

const mkFile = async (record, extra = {}, roleName = 'gallery_image') => {
  const id = crypto.randomUUID();
  const f = { kind: 'image', mime_type: 'image/jpeg', title: 'Photo', original_name: 'photo.jpg', width_px: 1600, height_px: 1000, size_bytes: 500000, ...extra };
  await q(`insert into files(id, mime_type, record_id, uploaded_by_user_id, storage_path, kind, title, original_name, width_px, height_px, size_bytes,
      status, archived_at, confidentiality, usage_rights, origin, primary_category, document_type, duration_seconds)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,coalesce($12,'active'),$13,coalesce($14,'internal'),$15,coalesce($16,'user_upload'),$17,$18,$19)`,
    [id, f.mime_type, record, U.manager, 'p/' + id, f.kind, f.title, f.original_name, f.width_px, f.height_px, f.size_bytes, f.status ?? null, f.archived_at ?? null,
      f.confidentiality ?? null, f.usage_rights ?? null, f.origin ?? null, f.primary_category ?? null, f.document_type ?? null, f.duration_seconds ?? null]);
  await q(`insert into file_links(file_id, model_id, record_id, role) values ($1,(select model_id from records where id=$2),$2,$3)`, [id, record, roleName]);
  return id;
};
const photo1 = await mkFile(P1, { title: 'Main photo' }, 'main_image');
await q(`update records set data = data || jsonb_build_object('main_image', $2::text) where id = $1`, [P1, photo1]);
const photo2 = await mkFile(P1, { title: 'Second photo', width_px: 1200, height_px: 800 });
const restrictedPhoto = await mkFile(P1, { title: 'Restricted', confidentiality: 'restricted' });
const internalOnlyPhoto = await mkFile(P1, { title: 'Competitor poster', usage_rights: 'internal_only' });
const socialPhoto = await mkFile(P1, { title: 'Collected poster', origin: 'social_intake' });
const designPhoto = await mkFile(P1, { title: 'Our design', primary_category: 'design' });
const iconPhoto = await mkFile(P1, { title: 'Icon', width_px: 120, height_px: 120 });
const floorPlan = await mkFile(avail1, { title: 'Plan A', document_type: 'floor_plan' }, 'floor_plan');
await bypass(() => q(`update records set data = data || jsonb_build_object('unit_plan', $2::text) where id = $1`, [avail1, floorPlan]));
const priceList = await mkFile(P1, { kind: 'pdf', mime_type: 'application/pdf', title: 'قائمة الأسعار', original_name: 'prices.pdf', primary_category: 'brochure', width_px: null, height_px: null });
const brochure = await mkFile(P1, { kind: 'pdf', mime_type: 'application/pdf', title: 'بروشور المشروع', original_name: 'brochure.pdf', width_px: null, height_px: null });
const video1 = await mkFile(P1, { kind: 'video', mime_type: 'video/mp4', title: 'Walkthrough', duration_seconds: 60, width_px: null, height_px: null });
const socialVideo = await mkFile(P1, { kind: 'video', mime_type: 'video/mp4', title: 'Their reel', origin: 'social_intake', duration_seconds: 300, width_px: null, height_px: null });
const p2Photo = await mkFile(P2, { title: 'Other project photo' });

// ---------------------------------------------------------------- access
const NEW_KEYS = {
  'brokers.portal.view': 'sales', 'brokers.portal.manage': 'sales', 'brokers.mandates.manage': 'sales', 'brokers.files.manage': 'sales',
  'brokers.registrations.review': 'sales', 'commissions.review': 'sales', 'commissions.recovery': 'sales',
  'campaigns.cost_report': 'marketing', 'attribution.override': 'marketing' };
const held = async (ws, key) => Object.fromEntries((await q(`select permission_key, scope from app_workspace_role_permissions where role_id=$1`, [await roleIn(ws, key)]))
  .map((x) => [x.permission_key, x.scope]));

await test('every new feature has its own permission with both labels, seeded only where that access already was', async () => {
  const rows = await q(`select key, workspace_kind, scoped, label_ar, label_en from app_permission_catalog where key = any($1)`, [Object.keys(NEW_KEYS)]);
  assert.equal(rows.length, Object.keys(NEW_KEYS).length);
  for (const r of rows) {
    assert.equal(r.workspace_kind, NEW_KEYS[r.key], r.key);
    assert.equal(r.scoped, false, r.key);
    assert.ok(/[؀-ۿ]/.test(r.label_ar) && r.label_en.length > 10, r.key);
  }
  const manager = await held(SALES, 'manager');
  for (const k of Object.keys(NEW_KEYS).filter((x) => NEW_KEYS[x] === 'sales')) assert.equal(manager[k], 'all', k);
  for (const roleKey of ['agent', 'customer_service']) {
    const r = await held(SALES, roleKey);
    for (const k of Object.keys(NEW_KEYS)) assert.equal(r[k], undefined, `${roleKey} ${k}`);
  }
  const mkt = await held(MARKETING, 'manager');
  assert.equal(mkt['campaigns.cost_report'], 'all');
  assert.equal(mkt['attribution.override'], 'all');
  const writer = await held(MARKETING, 'content_writer');
  assert.equal(writer['campaigns.cost_report'], 'all', 'writers already see performance');
  assert.equal(writer['attribution.override'], undefined);
});

await test('browsers reach none of the new tables; only the service role opens the two public doors', async () => {
  for (const t of ['app_broker_mandates', 'app_broker_files', 'app_broker_portal_links', 'app_broker_registration_requests', 'app_broker_portal_events',
    'app_attribution_stamps', 'app_attribution_overrides']) {
    await assert.rejects(asUser(U.manager, () => q(`select * from ${t}`)), /permission denied/, t);
  }
  await assert.rejects(asUser(U.manager, () => scalar(`select public.app_broker_portal_public('overview','{}')`)), /permission denied/);
  await assert.rejects(asUser(U.manager, () => scalar(`select public.app_tracked_link_public('page','{}')`)), /permission denied/);
  await assert.rejects(asUser(U.manager, () => scalar(`select app_private.attribution_sweep(10)`)), /permission denied/);
  await db.exec('SET ROLE anon');
  try { await assert.rejects(q(`select public.app_broker_portal_public('overview','{}')`), /permission denied/); } finally { await reset(); }
  await refused(pAdmin(U.yusuf), 'WS403', /brokers.portal.view/);
  await refused(pAction(U.yusuf, 'mandate_save', {}), 'WS403', /brokers.mandates.manage/);
  await refused(pAction(U.portalAdmin, 'link_issue', {}), 'WS403', /brokers.portal.manage/);
  await refused(filesList(U.portalAdmin, P1), 'WS403', /brokers.files.manage/);
  await refused(reviewList(U.yusuf), 'WS403', /brokers.registrations.review/);
  await refused(report(U.outsider, today, today), 'WS403', /campaigns.cost_report/);
});

// ---------------------------------------------------------------- B01 the broker portal
let B1, B2, B3, TOKEN, LINK;
await test('B01 mandates: a person chooses each project, its dates and whether prices show; a change keeps the history', async () => {
  B1 = (await bAction(U.manager, 'broker_save', { name: 'Portal Broker', company: 'Synthetic Brokers', phone: '0502223344', fal_licence: 'FAL-7001' })).id;
  B2 = (await bAction(U.manager, 'broker_save', { name: 'No Mandate Broker', phone: '0502223355' })).id;
  B3 = (await bAction(U.manager, 'broker_save', { name: 'Later Suspended', phone: '0502223366' })).id;
  const end = await dayFrom(60);
  await refused(pAction(U.manager, 'mandate_save', { broker_id: B1, project_id: P1, ends_on: await dayFrom(-1), show_prices: false }), 'WS422', /mandate_dates/);
  await refused(pAction(U.manager, 'mandate_save', { broker_id: B1, project_id: P1, ends_on: await dayFrom(800), show_prices: false }), 'WS422', /mandate_dates/);
  await refused(pAction(U.manager, 'mandate_save', { broker_id: B1, project_id: P1, ends_on: end }), 'WS422', /mandate_prices/);
  await refused(pAction(U.manager, 'mandate_save', { broker_id: B1, project_id: P1, ends_on: end, show_prices: true, prices_valid_until: await dayFrom(61) }), 'WS422', /mandate_prices/);
  await refused(pAction(U.manager, 'mandate_save', { broker_id: B1, project_id: uuid(777), ends_on: end, show_prices: false }), 'WS404', /project_not_found/);
  const first = await pAction(U.manager, 'mandate_save', { broker_id: B1, project_id: P1, ends_on: end, show_prices: false, note: 'Pilot' });
  const second = await pAction(U.manager, 'mandate_save', { broker_id: B1, project_id: P1, ends_on: end, show_prices: true, prices_valid_until: await dayFrom(30) });
  assert.equal(second.replaced, first.id);
  const rows = await q(`select status, show_prices, end_reason from app_broker_mandates where broker_id=$1 order by granted_at, id`, [B1]);
  assert.deepEqual(rows.map((r) => [r.status, r.show_prices]), [['replaced', false], ['active', true]]);
  assert.equal(rows[0].end_reason, 'terms_changed');
  await pAction(U.manager, 'mandate_save', { broker_id: B3, project_id: P1, ends_on: end, show_prices: false });
  assert.equal(await scalar(`select count(*)::int from app_access_audit where action='broker_mandate_saved'`), 3);
  const admin = await pAdmin(U.manager, B1);
  assert.equal(admin.mandates[0].live, true);
  assert.equal(admin.mandates[0].project.name, 'Portal project one');
});

await test('B01 links: only for a broker with a live mandate; shown once, and only its hash is kept', async () => {
  await refused(pAction(U.manager, 'link_issue', { broker_id: B2 }), 'WS409', /no_mandate/);
  await refused(pAction(U.manager, 'link_issue', { broker_id: B1, valid_days: 400 }), 'WS422', /link_days/);
  const made = await pAction(U.manager, 'link_issue', { broker_id: B1, label: 'WhatsApp', valid_days: 30 });
  TOKEN = made.token;
  LINK = made.id;
  assert.match(TOKEN, /^[0-9a-f]{48}$/);
  const row = (await q('select * from app_broker_portal_links where id=$1', [LINK]))[0];
  assert.equal(row.token_hash, sha(TOKEN));
  assert.equal(row.token_hint, TOKEN.slice(-4));
  assert.ok(!JSON.stringify(await q('select * from app_broker_portal_links')).includes(TOKEN), 'the token is stored nowhere');
  const admin = await pAdmin(U.portalAdmin, B1);
  assert.equal(admin.links[0].hint, TOKEN.slice(-4));
  assert.ok(!JSON.stringify(admin).includes(TOKEN));
  assert.deepEqual(admin.can, { links: false, mandates: false, files: false });
});

await test('B01 what leaves: mandated projects only, offered units only, listed fields only, prices only while shared', async () => {
  const o = await portal(TOKEN, 'overview');
  assert.deepEqual(o.projects.map((p) => p.id), [P1]);
  assert.deepEqual(o.broker, { name: 'Portal Broker', company: 'Synthetic Brokers' });
  const card = o.projects[0];
  assert.deepEqual([card.unit_count, card.available_units, card.reserved_units, card.sold_units], [2, 2, 0, 0]);
  assert.deepEqual(card.available_price_range, { min: 1500000, max: 2000000 });
  assert.equal(card.avg_price_per_m2, 7000);
  assert.equal(card.location.district.en, 'Test District');
  assert.equal(card.prices_valid_until, await dayFrom(30));
  assert.deepEqual(leaks(o), []);
  const d = await portal(TOKEN, 'project', { project_id: P1 });
  assert.deepEqual(d.units.map((u) => u.id).sort(), [avail1, avail2].sort(), 'reserved, sold and held units never appear');
  const KEYS = ['area', 'bathrooms', 'bedrooms', 'building', 'code', 'components', 'floor', 'id', 'model', 'number', 'payment_plans', 'plan_file_id', 'price', 'status', 'status_label', 'type'];
  for (const u of d.units) assert.deepEqual(Object.keys(u).sort(), KEYS);
  assert.equal(d.units.find((u) => u.id === avail1).type.en, 'Villa');
  assert.equal(d.units.find((u) => u.id === avail1).price, 2000000);
  assert.equal(d.project.description, 'Marketing words');
  assert.deepEqual(d.project.links, { developer_brochure: null, brochure: null, page: null });
  assert.deepEqual(d.hosted_videos, []);
  assert.deepEqual(leaks(d), []);
  // The price day passes while the mandate still runs: prices and plans go, the rest stays.
  await q(`update app_broker_mandates set prices_valid_until = app_private.commerce_today() - 1 where broker_id=$1 and status='active'`, [B1]);
  const later = await portal(TOKEN, 'project', { project_id: P1 });
  assert.equal(later.project.available_price_range, null);
  assert.equal(later.project.avg_price_per_m2, null);
  assert.equal(later.project.down_payment_percent, null);
  assert.deepEqual(later.project.payment_plans, []);
  assert.ok(later.units.every((u) => u.price === null && u.payment_plans.length === 0));
  assert.equal(later.units.length, 2);
  await q(`update app_broker_mandates set prices_valid_until = app_private.commerce_today() + 30 where broker_id=$1 and status='active'`, [B1]);
});

await test('B01 files: only files a person approved for the project, and only while they may still leave', async () => {
  await refused(pAction(U.manager, 'file_approve', { project_id: P1, file_id: restrictedPhoto, section: 'photos' }), 'WS409', /file_not_shareable/);
  await refused(pAction(U.manager, 'file_approve', { project_id: P1, file_id: internalOnlyPhoto, section: 'photos' }), 'WS409', /file_not_shareable/);
  await refused(pAction(U.manager, 'file_approve', { project_id: P1, file_id: p2Photo, section: 'photos' }), 'WS404', /file_not_in_project/);
  await refused(pAction(U.manager, 'file_approve', { project_id: P1, file_id: photo1, section: 'nowhere' }), 'WS422', /file_section/);
  assert.deepEqual((await portal(TOKEN, 'project', { project_id: P1 })).files, [], 'nothing approved yet, nothing shown');
  const a1 = await pAction(U.manager, 'file_approve', { project_id: P1, file_id: photo1, section: 'photos' });
  await pAction(U.manager, 'file_approve', { project_id: P1, file_id: floorPlan, section: 'plans' });
  await pAction(U.manager, 'file_approve', { project_id: P1, file_id: brochure, section: 'documents' });
  await pAction(U.manager, 'file_approve', { project_id: P1, file_id: video1, section: 'videos' });
  await refused(pAction(U.manager, 'file_approve', { project_id: P1, file_id: photo1, section: 'photos' }), 'WS409', /file_approved/);
  const list = await filesList(U.manager, P1);
  assert.equal(list.find((f) => f.id === restrictedPhoto).shareable, false);
  assert.equal(list.find((f) => f.id === photo1).approval.section, 'photos');
  assert.equal(list.find((f) => f.id === photo2).approval, null);
  assert.equal(list.find((f) => f.id === floorPlan).linked_to, 'unit');
  assert.ok(!list.some((f) => f.id === p2Photo));
  const d = await portal(TOKEN, 'project', { project_id: P1 });
  assert.deepEqual(d.files.map((f) => f.id).sort(), [photo1, floorPlan, brochure, video1].sort());
  assert.ok(d.files.every((f) => !('bucket' in f) && !('path' in f)), 'no storage address in a listing');
  assert.equal(d.units.find((u) => u.id === avail1).plan_file_id, floorPlan);
  assert.equal(d.units.find((u) => u.id === avail2).plan_file_id, null);
  assert.deepEqual(d.files.find((f) => f.id === floorPlan).unit_ids, [avail1]);
  assert.equal((await portal(TOKEN, 'overview')).projects[0].cover.id, photo1);
  // A file opens one at a time, and only an approved one.
  assert.equal((await portal(TOKEN, 'file', { file_id: photo1 })).path, 'p/' + photo1);
  assert.deepEqual(await portal(TOKEN, 'file', { file_id: photo2 }), { state: 'gone' });
  assert.deepEqual(await portal(TOKEN, 'file', { file_id: 'not-an-id' }), { state: 'gone' });
  // Archived after approval: gone everywhere at once.
  await q(`update files set status='archived', archived_at=now() where id=$1`, [brochure]);
  assert.ok(!(await portal(TOKEN, 'project', { project_id: P1 })).files.some((f) => f.id === brochure));
  assert.deepEqual(await portal(TOKEN, 'file', { file_id: brochure }), { state: 'gone' });
  await q(`update files set status='active', archived_at=null where id=$1`, [brochure]);
  // Removing the approval takes it away; approving again brings it back.
  await pAction(U.manager, 'file_remove', { id: a1.id, reason: 'Old render' });
  assert.deepEqual(await portal(TOKEN, 'file', { file_id: photo1 }), { state: 'gone' });
  await pAction(U.manager, 'file_approve', { project_id: P1, file_id: photo1, section: 'photos' });
  // A download leaves a trace.
  await portal(TOKEN, 'file', { file_id: photo1, variant: 'download' });
  assert.equal(await scalar(`select count(*)::int from app_broker_portal_events where link_id=$1 and event='file_downloaded' and file_id=$2`, [LINK, photo1]), 1);
  assert.equal(await scalar(`select count(*)::int from app_access_audit where action in ('broker_file_approved','broker_file_removed')`), 6);
});

await test('B01 scope: another project, its units and its files stay closed, even with their ids', async () => {
  await pAction(U.manager, 'file_approve', { project_id: P2, file_id: p2Photo, section: 'photos' });
  assert.deepEqual(await portal(TOKEN, 'project', { project_id: P2 }), { state: 'gone' });
  assert.deepEqual(await portal(TOKEN, 'file', { file_id: p2Photo }), { state: 'gone' });
  assert.deepEqual(await portal(TOKEN, 'unit_link', { project_id: P2, unit_id: p2Unit, token: 'ScopeTok22222' }), { state: 'gone' });
  assert.deepEqual(await portal(TOKEN, 'unit_link', { project_id: P1, unit_id: p2Unit, token: 'ScopeTok33333' }), { state: 'gone' });
  assert.deepEqual(await portal(TOKEN, 'unit_link', { project_id: P1, unit_id: soldU, token: 'ScopeTok44444' }), { state: 'gone' });
  assert.deepEqual(await portal(TOKEN, 'register', { project_id: P2, client_name: 'Someone', client_phone: '0507770099' }), { state: 'gone' });
  const lib = await portal(TOKEN, 'library');
  assert.deepEqual(lib.projects.map((p) => p.id), [P1]);
  assert.ok(!lib.files.some((f) => f.id === p2Photo));
  assert.ok(lib.files.length === 4 && lib.files.every((f) => f.project_ids.length === 1 && f.project_ids[0] === P1));
  assert.deepEqual((await portal(TOKEN, 'allowed', { file_ids: [photo1, p2Photo, photo2, 'nonsense'] })).file_ids, [photo1]);
  assert.equal(await scalar(`select count(*)::int from tracked_links where token like 'ScopeTok%'`), 0);
});

const BROKER_UNIT = 'BrkUnitA1b2C3d4';
await test('B01 a customer page a broker makes follows the broker: approved files only, prices only while shared', async () => {
  const made = await portal(TOKEN, 'unit_link', { project_id: P1, unit_id: avail1, token: BROKER_UNIT });
  assert.deepEqual(made, { ok: true, token: BROKER_UNIT });
  const row = (await q(`select * from tracked_links where token=$1`, [BROKER_UNIT]))[0];
  assert.deepEqual([row.broker_id, row.sent_via, row.focus, row.unit_id], [B1, 'broker', 'unit', avail1]);
  const page = await tl('page', { token: BROKER_UNIT, lang: 'en' });
  assert.equal(page.kind, 'unit');
  assert.equal(page.unit.price, 2000000);
  assert.equal(page.unit.type, 'Villa');
  assert.equal(page.unit.plan.id, floorPlan, 'the plan is approved for brokers');
  assert.equal(page.project.cover.id, photo1);
  assert.deepEqual(leaks(page), []);
  await q(`update app_broker_mandates set show_prices=false, prices_valid_until=null where broker_id=$1 and status='active'`, [B1]);
  const hidden = await tl('page', { token: BROKER_UNIT });
  assert.equal(hidden.unit.price, null);
  assert.equal(hidden.project.price_from, null);
  await q(`update app_broker_mandates set show_prices=true, prices_valid_until=app_private.commerce_today()+30 where broker_id=$1 and status='active'`, [B1]);
  // The project message link shows only the files approved for brokers.
  const msg = await portal(TOKEN, 'message', { project_id: P1, token: 'BrkMsgZz9Yy8Xx' });
  assert.equal(msg.ok, true);
  assert.deepEqual(msg.sections, ['photos', 'videos', 'brochure', 'units', 'location']);
  const photos = await tl('page', { token: 'BrkMsgZz9Yy8Xx', section: 'photos' });
  assert.deepEqual(photos.photos.map((p) => p.id), [photo1], 'photo2 is customer-safe but not approved for brokers');
  assert.deepEqual((await tl('page', { token: 'BrkMsgZz9Yy8Xx', section: 'videos' })).videos.map((v) => v.id), [video1]);
  assert.deepEqual(await tl('file', { token: 'BrkMsgZz9Yy8Xx', file_id: photo2 }), { state: 'gone' });
  // At most 60 links an hour for one broker.
  await q(`insert into tracked_links(token, project_id, sent_via, broker_id, sections) select 'Rate' || lpad(g::text, 8, '0'), $1, 'broker', $2, '{}' from generate_series(1, 60) g`, [P1, B1]);
  assert.deepEqual(await portal(TOKEN, 'unit_link', { project_id: P1, unit_id: avail2, token: 'RateTokOver61' }), { ok: false, reason: 'rate' });
  await q(`delete from tracked_links where token like 'Rate%'`);
});

await test('B02 a request from the portal is only a request: no registration, and the broker learns nothing about the client', async () => {
  await client('0507770001', { client_owner: U.yusuf, client_name: 'Known Client' });
  const regs = await scalar(`select count(*)::int from app_broker_registrations`);
  const a = await portal(TOKEN, 'register', { project_id: P1, client_name: 'Known Client', client_phone: '0507770001', note: 'Met at the show' });
  const b = await portal(TOKEN, 'register', { project_id: P1, client_name: 'New Client', client_phone: '٠٥٠٧٧٧٠٠٠٢' });
  assert.deepEqual(a, { ok: true, status: 'pending' });
  assert.deepEqual(b, a, 'the same answer whether or not the client is known');
  assert.deepEqual(await portal(TOKEN, 'register', { project_id: P1, client_name: 'Known Client', client_phone: '0507770001' }), a, 'a repeat is the same request');
  await assert.rejects(portal(TOKEN, 'register', { project_id: P1, client_name: 'X', client_phone: '0507770003' }), /client_name/);
  await reset();
  await assert.rejects(portal(TOKEN, 'register', { project_id: P1, client_name: 'Bad Phone', client_phone: '12' }), /client_phone/);
  await reset();
  const rows = await q(`select client_phone, status, origin from app_broker_registration_requests where broker_id=$1 order by created_at, id`, [B1]);
  assert.deepEqual(rows.map((r) => [r.client_phone, r.status, r.origin]), [['966507770001', 'pending', 'portal'], ['966507770002', 'pending', 'portal']]);
  assert.equal(await scalar(`select count(*)::int from app_broker_registrations`), regs);
});

await test('B02 views, clicks, downloads, messages and requests never create an entitlement', async () => {
  const c = await client('0507770002', { client_owner: U.yusuf, client_name: 'New Client' });
  const deal = await confirm(await requested({ c, project: P1 }));
  assert.equal(await commissionOf(deal.tx), undefined, 'a pending request earns nothing');
  const events = await q(`select event, count(*)::int n from app_broker_portal_events where broker_id=$1 group by event order by event`, [B1]);
  const seen = Object.fromEntries(events.map((e) => [e.event, e.n]));
  for (const e of ['opened', 'project_viewed', 'library_viewed', 'file_downloaded', 'unit_link_made', 'message_made', 'registration_requested']) assert.ok(seen[e] > 0, e);
  assert.equal(await scalar(`select count(*)::int from app_broker_registrations where broker_id=$1`, [B1]), 0);
  assert.equal(await scalar(`select count(*)::int from app_commissions where broker_id=$1`, [B1]), 0);
  // The log of what brokers did cannot be changed.
  await assert.rejects(q(`update app_broker_portal_events set event='opened'`), /cannot be changed/);
  await assert.rejects(q(`delete from app_broker_portal_events`), /cannot be changed/);
});

await test('B01 revocation takes effect on the next request: the link, the broker, the mandate, the expiry', async () => {
  const two = await pAction(U.manager, 'link_issue', { broker_id: B1, label: 'Second phone' });
  assert.equal((await portal(two.token, 'overview')).projects.length, 1);
  await refused(pAction(U.manager, 'link_revoke', { id: two.id }), 'WS422', /reason_required/);
  await pAction(U.manager, 'link_revoke', { id: two.id, reason: 'Phone lost' });
  assert.deepEqual(await portal(two.token, 'overview'), { state: 'gone' });
  assert.deepEqual(await portal(two.token, 'file', { file_id: photo1 }), { state: 'gone' });
  assert.deepEqual(await portal(two.token, 'register', { project_id: P1, client_name: 'After Revoke', client_phone: '0507770005' }), { state: 'gone' });
  assert.ok(await scalar(`select count(*)::int from app_broker_portal_events where link_id=$1 and event='refused'`, [two.id]) >= 1, 'the attempt leaves a trace');
  await refused(pAction(U.manager, 'link_revoke', { id: two.id, reason: 'Again' }), 'WS409', /link_revoked/);
  assert.equal((await portal(TOKEN, 'overview')).projects.length, 1, 'the other link still opens');
  // A suspended broker: every link closes.
  const three = await pAction(U.manager, 'link_issue', { broker_id: B3 });
  assert.equal((await portal(three.token, 'overview')).projects.length, 1);
  await bAction(U.manager, 'broker_save', { id: B3, name: 'Later Suspended', phone: '0502223366', status: 'suspended' });
  assert.deepEqual(await portal(three.token, 'overview'), { state: 'gone' });
  await refused(pAction(U.manager, 'link_issue', { broker_id: B3 }), 'WS409', /broker_not_active/);
  // A revoked mandate: the project, the broker's customer pages and (as it was the only one) the link close.
  const m = await scalar(`select id from app_broker_mandates where broker_id=$1 and status='active'`, [B1]);
  await refused(pAction(U.manager, 'mandate_revoke', { id: m }), 'WS422', /reason_required/);
  await pAction(U.manager, 'mandate_revoke', { id: m, reason: 'Contract ended' });
  assert.deepEqual(await portal(TOKEN, 'overview'), { state: 'gone' });
  assert.deepEqual(await tl('page', { token: BROKER_UNIT }), { state: 'gone' });
  // Mandated again, it opens again; the ended mandate stays in the history.
  await pAction(U.manager, 'mandate_save', { broker_id: B1, project_id: P1, ends_on: await dayFrom(60), show_prices: true });
  assert.equal((await portal(TOKEN, 'overview')).projects.length, 1);
  assert.equal(await scalar(`select count(*)::int from app_broker_mandates where broker_id=$1 and status='revoked'`, [B1]), 1);
  // A mandate past its end day, and a link past its expiry, close too.
  await q(`update app_broker_mandates set starts_on = app_private.commerce_today() - 10, ends_on = app_private.commerce_today() - 1 where broker_id=$1 and status='active'`, [B1]);
  assert.deepEqual(await portal(TOKEN, 'overview'), { state: 'gone' });
  await q(`update app_broker_mandates set ends_on = app_private.commerce_today() + 60 where broker_id=$1 and status='active'`, [B1]);
  assert.equal((await portal(TOKEN, 'overview')).projects.length, 1);
  await q(`update app_broker_portal_links set expires_at = now() - interval '1 minute' where id=$1`, [LINK]);
  assert.deepEqual(await portal(TOKEN, 'overview'), { state: 'gone' });
  await q(`update app_broker_portal_links set expires_at = now() + interval '30 days' where id=$1`, [LINK]);
  // Unknown and malformed tokens answer the same.
  assert.deepEqual(await portal('f'.repeat(48), 'overview'), { state: 'gone' });
  assert.deepEqual(await svc(() => scalar(`select public.app_broker_portal_public('overview', '{"token_hash":"x"}')`)), { state: 'gone' });
});

await test('B01 a broker without approval sees nothing: no mandate, no link; a revoked mandate, nothing at all', async () => {
  const lonely = (await bAction(U.manager, 'broker_save', { name: 'Unapproved Broker', phone: '0502223377' })).id;
  await refused(pAction(U.manager, 'link_issue', { broker_id: lonely }), 'WS409', /no_mandate/);
  // Mandated, given a link, then the mandate withdrawn before they open it.
  const m = await pAction(U.manager, 'mandate_save', { broker_id: lonely, project_id: P1, ends_on: await dayFrom(10), show_prices: true });
  const link = await pAction(U.manager, 'link_issue', { broker_id: lonely });
  await pAction(U.manager, 'mandate_revoke', { id: m.id, reason: 'Not approved after all' });
  for (const [action, p] of [['overview', {}], ['project', { project_id: P1 }], ['library', {}], ['file', { file_id: photo1 }],
    ['unit_link', { project_id: P1, unit_id: avail1, token: 'LonelyTok1234' }], ['message', { project_id: P1, token: 'LonelyTok5678' }],
    ['register', { project_id: P1, client_name: 'Someone', client_phone: '0507770010' }]]) {
    assert.deepEqual(await portal(link.token, action, p), { state: 'gone' }, action);
  }
  assert.equal(await scalar(`select count(*)::int from tracked_links where token like 'LonelyTok%'`), 0);
});

// ---------------------------------------------------------------- tracked links
let REP, UNITS_ONLY;
await test('tracked links: a rep\'s link is made only for a real project and its own units', async () => {
  const someone = await client(nextPhone(), { client_owner: U.yusuf });
  const chat = await insert('chats', { wid: '966500000001@c.us', client_link: [someone] });
  assert.deepEqual(await tl('mint', { token: 'RepTok000001', project_id: uuid(778), sent_via: 'rep' }), { error: 'project_not_found' });
  assert.deepEqual(await tl('mint', { token: 'RepTok000001', project_id: P1, unit_id: p2Unit, sent_via: 'rep' }), { error: 'unit_not_in_project' });
  assert.deepEqual(await tl('mint', { token: 'RepTok000001', project_id: P1, unit_ids: [avail1, p2Unit], sent_via: 'rep' }), { error: 'units_not_in_project' });
  assert.deepEqual(await tl('mint', { token: 'bad token!', project_id: P1, sent_via: 'rep' }), { error: 'bad_token' });
  assert.deepEqual(await tl('mint', { token: 'RepTok000001', project_id: P1, sent_via: 'broker' }), { error: 'bad_sender' });
  const made = await tl('mint', { token: 'RepTok000001', project_id: P1, sent_via: 'rep', chat_wid: '966500000001@c.us', conversation_record_id: chat, user_id: U.yusuf });
  REP = made.token;
  assert.deepEqual(made.sections, ['photos', 'videos', 'brochure', 'units', 'location']);
  assert.equal(made.cover_file_id, photo1);
  const row = (await q(`select * from tracked_links where token=$1`, [REP]))[0];
  assert.deepEqual([row.client_id, row.sent_via, row.focus, row.broker_id], [someone, 'rep', 'project', null]);
  assert.ok(Date.parse(row.expires_at) - Date.now() > 364 * 86400_000);
  UNITS_ONLY = (await tl('mint', { token: 'RepTok000002', project_id: P1, unit_ids: [avail2], sent_via: 'bulk' })).token;
  assert.equal(await scalar(`select focus from tracked_links where token=$1`, [UNITS_ONLY]), 'units');
});

await test('tracked links: the page shows customer-safe files and offered units only, in the page\'s language', async () => {
  const photos = await tl('page', { token: REP, section: 'photos' });
  assert.equal(photos.kind, 'project');
  assert.deepEqual(photos.photos.map((p) => p.id), [photo1, photo2], 'no restricted, competitor, collected, design, icon or plan image');
  assert.equal(photos.project.name, 'Portal project one');
  assert.equal(photos.project.district, 'حي التجربة');
  assert.equal(photos.project.price_from, 1500000);
  assert.equal(photos.project.readiness, 'off_plan');
  assert.equal((await tl('page', { token: REP, section: 'photos', lang: 'en' })).project.district, 'Test District');
  assert.deepEqual((await tl('page', { token: REP, section: 'videos' })).videos.map((v) => v.id), [video1, socialVideo], 'ours first');
  assert.equal((await tl('page', { token: REP, section: 'brochure' })).brochure.id, brochure, 'never the price list');
  const units = await tl('page', { token: REP, section: 'units', lang: 'en' });
  assert.deepEqual(units.units.map((u) => u.id), [avail2, avail1], 'available only, cheapest first');
  assert.equal(units.units[0].type, 'Villa');
  assert.deepEqual((await tl('page', { token: UNITS_ONLY, section: 'units' })).units.map((u) => u.id), [avail2]);
  const loc = await tl('page', { token: REP, section: 'location' });
  assert.match(loc.location.maps_url, /query=24\.7,46\.6/);
  assert.equal((await tl('page', { token: REP, section: 'nowhere' })).section, 'photos', 'an unknown section opens the first one');
  for (const s of ['photos', 'videos', 'brochure', 'units', 'location']) assert.deepEqual(leaks(await tl('page', { token: REP, section: s })), [], s);
  assert.deepEqual((await tl('unit', { token: REP, unit_id: avail1 })).unit.id, avail1);
  assert.deepEqual(await tl('unit', { token: REP, unit_id: soldU }), { state: 'gone' });
  assert.deepEqual(await tl('unit', { token: REP, unit_id: p2Unit }), { state: 'gone' });
  assert.deepEqual(await tl('unit', { token: UNITS_ONLY, unit_id: avail1 }), { state: 'gone' }, 'outside the chosen units');
});

await test('tracked links: a file opens only when the link shows it', async () => {
  assert.equal((await tl('file', { token: REP, file_id: photo2 })).path, 'p/' + photo2);
  assert.equal((await tl('file', { token: REP, file_id: brochure })).path, 'p/' + brochure);
  assert.equal((await tl('file', { token: REP, file_id: floorPlan })).path, 'p/' + floorPlan, 'a unit plan from the units page');
  for (const f of [restrictedPhoto, internalOnlyPhoto, socialPhoto, designPhoto, priceList, p2Photo]) assert.deepEqual(await tl('file', { token: REP, file_id: f }), { state: 'gone' }, f);
  const unitLink = (await tl('mint', { token: 'RepTok000003', project_id: P1, unit_id: avail1, sent_via: 'rep' })).token;
  assert.equal((await tl('file', { token: unitLink, file_id: floorPlan })).path, 'p/' + floorPlan);
  assert.equal((await tl('file', { token: unitLink, file_id: photo1 })).path, 'p/' + photo1, 'the cover heads every page');
  assert.deepEqual(await tl('file', { token: unitLink, file_id: photo2 }), { state: 'gone' });
});

await test('tracked links: what the customer opens is recorded, validated and bounded', async () => {
  const before = await scalar(`select count(*)::int from tracked_link_events`);
  const out = await tl('track', { token: REP, session: 'visit-abc123', events: [
    { kind: 'view', section: 'photos' }, { kind: 'photo_open', section: 'photos', item: photo1 }, { kind: 'time', section: 'photos', value: 500 },
    { kind: 'video_progress', section: 'videos', value: 140 }, { kind: 'time', section: 'photos', value: 0 }, { kind: 'hack', section: 'photos' },
    { kind: 'unit_open', section: 'nowhere', item: avail1 }] });
  assert.deepEqual(out, { recorded: 5 });
  const rows = await q(`select kind, section, value::float from tracked_link_events order by id desc limit 5`);
  assert.deepEqual(rows.map((r) => [r.kind, r.section, r.value]).reverse(),
    [['view', 'photos', null], ['photo_open', 'photos', null], ['time', 'photos', 120], ['video_progress', 'videos', 100], ['unit_open', null, null]]);
  assert.deepEqual(await tl('track', { token: REP, session: 'x', events: [{ kind: 'view' }] }), { recorded: 0 }, 'a bad session records nothing');
  const many = Array.from({ length: 60 }, () => ({ kind: 'view', section: 'units' }));
  assert.deepEqual(await tl('track', { token: REP, session: 'visit-abc123', events: many }), { recorded: 40 }, 'at most 40 a call');
  await q(`insert into tracked_link_events(link_id, session_id, kind, section) select (select id from tracked_links where token=$1), 'flood-session', 'view', 'units' from generate_series(1, 2000)`, [REP]);
  assert.deepEqual(await tl('track', { token: REP, session: 'visit-abc123', events: [{ kind: 'view', section: 'units' }] }), { recorded: 0, reason: 'rate' });
  assert.equal(await scalar(`select count(*)::int from tracked_link_events`) - before, 5 + 40 + 2000);
});

await test('tracked links: a revoked or expired link answers gone to every action', async () => {
  const t = (await tl('mint', { token: 'RepTok000004', project_id: P1, sent_via: 'rep' })).token;
  await q(`update tracked_links set revoked_at = now() where token=$1`, [t]);
  for (const a of ['page', 'unit', 'file', 'track']) assert.deepEqual(await tl(a, { token: t, unit_id: avail1, file_id: photo1, session: 'visit-abc123', events: [] }), { state: 'gone' }, a);
  const old = (await tl('mint', { token: 'RepTok000005', project_id: P1, sent_via: 'rep' })).token;
  await q(`update tracked_links set expires_at = null, created_at = now() - interval '366 days' where token=$1`, [old]);
  assert.deepEqual(await tl('page', { token: old }), { state: 'gone' }, 'an old link without an expiry lasts a year');
  assert.deepEqual(await tl('page', { token: 'NoSuchToken1' }), { state: 'gone' });
});

// ---------------------------------------------------------------- B02 people review registrations
let B4;
await test('B02 a person reviews each request; a conflict needs a reason and an explicit choice; what they saw is kept', async () => {
  B4 = (await bAction(U.manager, 'broker_save', { name: 'Earlier Broker', phone: '0502223388' })).id;
  const known = await scalar(`select id from records where data->>'phone_number' = '0507770001'`);
  // The known client is already another broker's.
  await bAction(U.yusuf, 'registration_save', { broker_id: B4, client_id: known, project_id: P1 });
  const list = await reviewList(U.reviewer);
  const req = list.requests.find((r) => r.client_phone === '966507770001');
  assert.equal(req.broker.id, B1);
  const match = req.matches[0];
  assert.equal(match.client.id, known);
  assert.equal(match.client_known_before, true);
  assert.equal(match.phone_matches, true);
  assert.equal(match.other_brokers[0].broker.id, B4);
  assert.equal(match.multiple_brokers, false);
  await refused(review(U.yusuf, 'request_approve', { id: req.id, client_id: known }), 'WS403', /brokers.registrations.review/);
  await refused(review(U.reviewer, 'request_approve', { id: req.id }), 'WS404', /client_not_found/);
  await refused(review(U.reviewer, 'request_approve', { id: req.id, client_id: known }), 'WS422', /reason_required/);
  await refused(review(U.reviewer, 'request_approve', { id: req.id, client_id: known, reason: 'The broker brought them' }), 'WS409', /conflict_resolution_required/);
  const ok = await review(U.reviewer, 'request_approve', { id: req.id, client_id: known, resolution: 'replace', reason: 'The broker brought them; the earlier one lapsed in practice' });
  assert.equal(ok.ended_registrations, 1);
  const reg = (await q(`select * from app_broker_registrations where id=$1`, [ok.registration_id]))[0];
  assert.deepEqual([reg.broker_id, reg.client_id, reg.request_id, reg.reviewed_by, reg.created_by], [B1, known, req.id, U.reviewer, U.reviewer]);
  assert.equal(await scalar(`select status from app_broker_registrations where broker_id=$1 and client_id=$2`, [B4, known]), 'ended');
  assert.match(await scalar(`select end_reason from app_broker_registrations where broker_id=$1 and client_id=$2`, [B4, known]), /Replaced after review/);
  const decided = (await q(`select * from app_broker_registration_requests where id=$1`, [req.id]))[0];
  assert.equal(decided.status, 'approved');
  assert.equal(decided.reviewed_by, U.reviewer);
  assert.equal(decided.review.other_brokers[0].broker.id, B4, 'what the reviewer saw is kept');
  assert.equal(decided.review.resolution, 'replace');
  await refused(review(U.reviewer, 'request_approve', { id: req.id, client_id: known, resolution: 'replace', reason: 'Again' }), 'WS409', /request_decided/);
  assert.deepEqual((await log('registration', ok.registration_id)).map((l) => l.action), ['registration_approved_from_request']);
  // The other request: rejected with a reason.
  const other = (await reviewList(U.reviewer)).requests.find((r) => r.client_phone === '966507770002');
  await refused(review(U.reviewer, 'request_reject', { id: other.id }), 'WS422', /reason_required/);
  await review(U.reviewer, 'request_reject', { id: other.id, reason: 'Client came through our own ad first' });
  assert.equal((await reviewList(U.reviewer, 'rejected')).requests[0].decision_reason, 'Client came through our own ad first');
  assert.equal((await reviewList(U.reviewer)).requests.length, 0);
});

await test('B02 a registration the rules refuse can be sent to review, and approved there with both brokers when allowed', async () => {
  const c = await client(nextPhone(), { client_owner: U.yusuf });
  await bAction(U.yusuf, 'registration_save', { broker_id: B4, client_id: c, project_id: P1 });
  await refused(bAction(U.yusuf, 'registration_save', { broker_id: B1, client_id: c, project_id: P1 }), 'WS409', /client_has_broker/);
  await refused(review(U.nora, 'request_file', { broker_id: B1, client_id: c, project_id: P1, reason: 'x' }), 'WS403', /client_out_of_scope/);
  await refused(review(U.yusuf, 'request_file', { broker_id: B1, client_id: c, project_id: P1 }), 'WS422', /reason_required/);
  const filed = await review(U.yusuf, 'request_file', { broker_id: B1, client_id: c, project_id: P1, reason: 'Both brokers claim the client' });
  await refused(review(U.yusuf, 'request_file', { broker_id: B1, client_id: c, project_id: P1, reason: 'Again' }), 'WS409', /request_pending/);
  await bAction(U.manager, 'rules_save', { registration_valid_days: 90, multiple_brokers: true, default_commission_percent: 2.5 });
  const ok = await review(U.reviewer, 'request_approve', { id: filed.id, reason: 'Both may hold this client' });
  assert.equal(ok.ended_registrations, 0, 'with several brokers allowed nobody is replaced');
  assert.equal(await scalar(`select count(*)::int from app_broker_registrations where client_id=$1 and status='active'`, [c]), 2);
  await bAction(U.manager, 'rules_save', { registration_valid_days: 90, multiple_brokers: false, default_commission_percent: 2.5 });
  assert.equal(await scalar(`select origin from app_broker_registration_requests where id=$1`, [filed.id]), 'staff');
});

// ---------------------------------------------------------------- C02 commissions
const commissioned = async () => {
  const c = await client(nextPhone(), { client_owner: U.yusuf });
  await bAction(U.yusuf, 'registration_save', { broker_id: B1, client_id: c, project_id: P1 });
  const deal = await confirm(await requested({ c, project: P1 }));
  return { ...deal, id: (await commissionOf(deal.tx)).id };
};
let PAID;
await test('C02 the basis is reviewed before approval; a correction keeps the original values and needs a reason', async () => {
  const k = await commissioned();
  const before = await commissionOf(k.tx);
  assert.equal(before.status, 'pending');
  assert.equal(before.basis_reviewed_at, null);
  await refused(cAction(U.approver, 'approve', k.id), 'WS409', /basis_review_required/);
  const preview = await asUser(U.reviewer, () => scalar('select public.app_commission_basis($1)', [k.id]));
  assert.deepEqual([preview.status, preview.reviewed_at, preview.broker.id, Number(preview.percent), preview.registered_after_reservation_request], ['pending', null, B1, 2.5, false]);
  await refused(asUser(U.approver, () => scalar('select public.app_commission_basis($1)', [k.id])), 'WS403', /commissions.review/);
  await refused(crAction(U.approver, 'basis_confirm', k.id), 'WS403', /commissions.review/);
  await refused(crAction(U.reviewer, 'basis_confirm', k.id, { percent: 2 }), 'WS422', /reason_required/);
  await refused(crAction(U.reviewer, 'basis_confirm', k.id, { percent: 101, reason: 'x' }), 'WS422', /basis_percent/);
  const r = await crAction(U.reviewer, 'basis_confirm', k.id, { percent: 2, reason: 'Agreed 2% with the broker in writing' });
  assert.equal(Number(r.amount), 20000);
  const after = await commissionOf(k.tx);
  assert.deepEqual([Number(after.original_deal_value), Number(after.original_percent), Number(after.percent), Number(after.amount)], [1000000, 2.5, 2, 20000]);
  assert.equal(after.basis_reviewed_by, U.reviewer);
  assert.equal(after.basis_review.registration.request_id, null);
  assert.equal(after.basis_review.reservation.agreed_price, 1000000);
  assert.ok(after.basis_review.reservation.signed_at, 'the signing time is part of the evidence');
  assert.equal(after.basis_review.percent_source, 'rules');
  assert.equal(after.basis_review.reason, 'Agreed 2% with the broker in writing');
  // A second review keeps the first original values.
  await crAction(U.reviewer, 'basis_confirm', k.id, { percent: 2.25, reason: 'Corrected again' });
  const again = await commissionOf(k.tx);
  assert.deepEqual([Number(again.original_percent), Number(again.percent)], [2.5, 2.25]);
  assert.deepEqual((await log('commission', k.id)).map((l) => l.action), ['commission_created', 'commission_basis_reviewed', 'commission_basis_reviewed']);
  PAID = k;
});

await test('C02 approving and paying are separate permissions; who did each is recorded', async () => {
  await refused(cAction(U.payer, 'approve', PAID.id), 'WS403', /commissions.approve/);
  await refused(cAction(U.reviewer, 'approve', PAID.id), 'WS403', /commissions.approve/);
  await cAction(U.approver, 'approve', PAID.id);
  await refused(cAction(U.approver, 'pay', PAID.id), 'WS403', /commissions.pay/);
  await refused(crAction(U.reviewer, 'basis_confirm', PAID.id, {}), 'WS409', /commission_state/);
  await cAction(U.payer, 'pay', PAID.id, { reference: 'TRX-1' });
  const m = await commissionOf(PAID.tx);
  assert.deepEqual([m.status, m.approved_by, m.paid_by, m.basis_reviewed_by], ['paid', U.approver, U.payer, U.reviewer]);
  const row = (await commissions(U.approver)).commissions.find((x) => x.id === PAID.id);
  assert.deepEqual([row.approved_by, row.paid_by, row.basis_reviewed_by], ['approver', 'payer', 'reviewer']);
  assert.deepEqual((await log('commission', PAID.id)).map((l) => [l.action, l.actor_id]).slice(-2), [['commission_approved', U.approver], ['commission_paid', U.payer]]);
});

await test('C02 a cancelled deal keeps every piece of the paid commission\'s evidence, and waits for a recovery decision', async () => {
  const before = await commissionOf(PAID.tx);
  await inv(U.manager, 'cancel_reservation', PAID.u, PAID.tx, { notes: 'Client withdrew' });
  const m = await commissionOf(PAID.tx);
  assert.equal(m.status, 'paid', 'money paid stays a fact');
  assert.equal(m.recovery_status, 'needed');
  for (const k of ['basis_reviewed_at', 'basis_reviewed_by', 'basis_review', 'original_percent', 'approved_at', 'approved_by', 'paid_at', 'paid_by', 'payment_reference', 'amount']) {
    assert.deepEqual(m[k], before[k], k);
  }
  assert.equal((await commissions(U.recoverer, 'recovery')).commissions.length, 1);
  assert.equal((await commissions(U.recoverer)).recovery_needed, 1);
  await refused(crAction(U.payer, 'recovery_decide', PAID.id, { outcome: 'keep_paid', reason: 'x' }), 'WS403', /commissions.recovery/);
  await refused(crAction(U.recoverer, 'recovery_decide', PAID.id, { outcome: 'forget', reason: 'x' }), 'WS422', /recovery_outcome/);
  await refused(crAction(U.recoverer, 'recovery_decide', PAID.id, { outcome: 'recover_from_broker' }), 'WS422', /reason_required/);
  await crAction(U.recoverer, 'recovery_decide', PAID.id, { outcome: 'recover_from_broker', reason: 'Deducted from the next commission' });
  const done = await commissionOf(PAID.tx);
  assert.deepEqual([done.status, done.recovery_status, done.recovery_outcome, done.recovery_reviewed_by], ['paid', 'resolved', 'recover_from_broker', U.recoverer]);
  assert.deepEqual(done.basis_review, before.basis_review);
  await refused(crAction(U.recoverer, 'recovery_decide', PAID.id, { outcome: 'keep_paid', reason: 'Again' }), 'WS409', /recovery_state/);
  assert.deepEqual((await log('commission', PAID.id)).map((l) => l.action),
    ['commission_created', 'commission_basis_reviewed', 'commission_basis_reviewed', 'commission_approved', 'commission_paid', 'commission_paid_reservation_closed', 'commission_recovery_decided']);
  await assert.rejects(q(`delete from app_commerce_log where entity_id=$1`, [PAID.id]), /cannot be changed/);
});

await test('C02 an unpaid commission closes with its deal and keeps its basis review', async () => {
  const k = await commissioned();
  await crAction(U.reviewer, 'basis_confirm', k.id, {});
  await cAction(U.approver, 'approve', k.id);
  await inv(U.manager, 'cancel_reservation', k.u, k.tx);
  const m = await commissionOf(k.tx);
  assert.deepEqual([m.status, m.cancel_reason, m.recovery_status], ['cancelled', 'reservation_cancelled', 'none']);
  assert.ok(m.basis_review && m.basis_reviewed_by === U.reviewer && m.approved_by === U.approver, 'the review and approval stay on record');
});

// ---------------------------------------------------------------- M01 campaign identity
const CAMP_A = uuid(1001), CAMP_B = uuid(1002), CAMP_ORGANIC = uuid(1003), CAMP_FOREIGN = uuid(1004);
const MC_A = '120200000000000001', MC_B = '120200000000000002', MC_FOREIGN = '120200000000000009', MC_UNLINKED = '120200000000000007';
const SET_A = '120210000000000001', AD_A = '120220000000000001', AD_B = '120220000000000002';
const CONTENT_A = uuid(1101);
await q(`insert into mos_campaigns(id, name) values ($1,'Campaign A'),($2,'Campaign B'),($3,'Organic push'),($4,'Other account')`, [CAMP_A, CAMP_B, CAMP_ORGANIC, CAMP_FOREIGN]);
const EXEC_A = await scalar(`insert into mos_campaign_executions(campaign_id, platform, platform_campaign_id) values ($1,'meta',$2) returning id`, [CAMP_A, MC_A]);
const EXEC_B = await scalar(`insert into mos_campaign_executions(campaign_id, platform, platform_campaign_id) values ($1,'meta',$2) returning id`, [CAMP_B, MC_B]);
await q(`insert into mos_campaign_executions(campaign_id, platform, platform_campaign_id) values ($1,'meta',$2)`, [CAMP_FOREIGN, MC_FOREIGN]);
const ADROW_A = await scalar(`insert into mos_execution_ads(execution_id, label, platform_ad_id, content_id) values ($1,'Ad A',$2,$3) returning id`, [EXEC_A, AD_A, CONTENT_A]);
const ADROW_B = await scalar(`insert into mos_execution_ads(execution_id, label, platform_ad_id) values ($1,'Ad B',$2) returning id`, [EXEC_B, AD_B]);
await q(`insert into mos_content_versions(content_id, round, created_at) values ($1, 1, now() - interval '20 days'), ($1, 2, now() - interval '12 days'), ($1, 3, now() - interval '1 day')`, [CONTENT_A]);
await q(`insert into app_meta_objects(meta_id, level, name, campaign_meta_id, adset_meta_id) values
  ($1,'campaign','Meta A',null,null),($2,'campaign','Meta B',null,null),($3,'adset','Set A',$1,null),($4,'ad','Ad A',$1,$3),($5,'ad','Ad B',$2,null),($6,'campaign','Unlinked',null,null)`,
  [MC_A, MC_B, SET_A, AD_A, AD_B, MC_UNLINKED]);
const touch = async (cid, { campaign, exec = null, adrow = null, type, daysAgo, recordedDaysAgo = daysAgo, meta = null, supersedes = null }) => {
  const id = crypto.randomUUID();
  await q(`insert into client_attributions(id, client_record_id, campaign_id, execution_id, ad_id, touch_type, occurred_at, source, channel, created_at, supersedes_id)
    values ($1,$2,$3,$4,$5,$6, now() - make_interval(days => $7), 'whatsapp_ad', 'paid_ad', now() - make_interval(days => $8), $9)`,
    [id, cid, campaign, exec, adrow, type, daysAgo, recordedDaysAgo, supersedes]);
  if (meta) {
    await q(`insert into app_ad_leads(client_id, meta_ad_id, campaign_id, project_id, source_key, event_at, received_at, attribution_id)
      values ($1,$2,$3,$4,$5, now() - make_interval(days => $6), now() - make_interval(days => $7), $8)`, [cid, meta, campaign, P1, 'lead-' + id, daysAgo, recordedDaysAgo, id]);
  }
  return id;
};
const backdate = (id, days) => bypass(() => q(`update records set created_at = now() - make_interval(days => $2) where id=$1`, [id, days]));
const stampOf = async (id) => (await q(`select * from app_attribution_stamps where record_id=$1`, [id]))[0];

let M_CLIENT, M_DEAL, M_VISIT;
await test('M01 each visit and reservation keeps the campaign, ad set, ad and version that touched the client before it, as known then', async () => {
  M_CLIENT = await client(nextPhone(), { client_owner: U.yusuf });
  await touch(M_CLIENT, { campaign: CAMP_A, exec: EXEC_A, adrow: ADROW_A, type: 'first', daysAgo: 15, meta: AD_A });
  await touch(M_CLIENT, { campaign: CAMP_B, exec: EXEC_B, adrow: ADROW_B, type: 'last', daysAgo: 6, meta: AD_B });
  // Happened before the visit, but recorded after it: not known then.
  await touch(M_CLIENT, { campaign: CAMP_ORGANIC, type: 'last', daysAgo: 4, recordedDaysAgo: 2 });
  M_VISIT = await insert('visits', { client_id: M_CLIENT, visit_status: 'done' });
  await backdate(M_VISIT, 3);
  M_DEAL = await confirm(await requested({ c: M_CLIENT, project: P1 }));
  const swept = await scalar(`select app_private.attribution_sweep(5000)`);
  assert.ok(swept >= 2);
  const visit = await stampOf(M_VISIT);
  assert.equal(visit.record_kind, 'visit');
  assert.equal(visit.first_touch.campaign_id, CAMP_A);
  assert.equal(visit.first_touch.campaign_name, 'Campaign A');
  assert.equal(visit.first_touch.meta_ad_id, AD_A);
  assert.equal(visit.first_touch.meta_adset_id, SET_A);
  assert.equal(visit.first_touch.meta_campaign_id, MC_A);
  assert.equal(visit.first_touch.ad_row_id, ADROW_A);
  assert.equal(visit.first_touch.content_id, CONTENT_A);
  assert.equal(visit.first_touch.content_round, 1, 'the version live when the client came');
  assert.equal(visit.last_touch.campaign_id, CAMP_B, 'the organic touch was recorded after the visit');
  assert.equal(visit.last_touch.meta_campaign_id, MC_B);
  const deal = await stampOf(M_DEAL.tx);
  assert.equal(deal.record_kind, 'reservation');
  assert.equal(deal.first_touch.campaign_id, CAMP_A);
  assert.equal(deal.last_touch.campaign_id, CAMP_ORGANIC, 'known by the reservation');
  assert.equal(deal.client_id, M_CLIENT);
  assert.equal(await scalar(`select app_private.attribution_sweep(5000)`), 0, 'stamped once');
});

await test('M01 later changes never rewrite a stamp; a correction is added on top, with who and why', async () => {
  const before = await stampOf(M_DEAL.tx);
  await q(`update mos_campaigns set name = 'Renamed A' where id=$1`, [CAMP_A]);
  await q(`update app_ad_leads set campaign_id = $1`, [CAMP_B]);
  const sup = await scalar(`select id from client_attributions where client_record_id=$1 and campaign_id=$2`, [M_CLIENT, CAMP_A]);
  await touch(M_CLIENT, { campaign: CAMP_B, type: 'first', daysAgo: 15, recordedDaysAgo: 0, supersedes: sup });
  await inv(U.manager, 'sell', M_DEAL.u, M_DEAL.tx);
  assert.equal(await scalar(`select app_private.attribution_sweep(5000)`), 0);
  assert.deepEqual(await stampOf(M_DEAL.tx), before);
  await assert.rejects(q(`update app_attribution_stamps set last_touch = '{}' where record_id=$1`, [M_DEAL.tx]), /cannot be changed/);
  await assert.rejects(q(`delete from app_attribution_stamps where record_id=$1`, [M_DEAL.tx]), /cannot be changed/);
  await refused(correct(U.writer, M_DEAL.tx, 'last', { campaign_id: CAMP_B, reason: 'The call said so' }), 'WS403', /attribution.override/);
  await refused(correct(U.marketer, M_DEAL.tx, 'last', { campaign_id: CAMP_B }), 'WS422', /reason_required/);
  await refused(correct(U.marketer, M_DEAL.tx, 'last', { campaign_id: uuid(1999), reason: 'Wrong one' }), 'WS404', /campaign_not_found/);
  await refused(correct(U.marketer, P1, 'last', { campaign_id: CAMP_B, reason: 'Not a visit' }), 'WS404', /record_not_found/);
  const fix = await correct(U.marketer, M_DEAL.tx, 'last', { campaign_id: CAMP_B, reason: 'The client named campaign B on the call' });
  assert.equal(fix.ok, true);
  assert.deepEqual(await stampOf(M_DEAL.tx), before, 'the stamp itself stays');
  const eff = await scalar(`select app_private.attribution_effective($1,'last')`, [M_DEAL.tx]);
  assert.equal(eff.campaign_id, CAMP_B);
  assert.equal(eff.meta_campaign_id, MC_B);
  await assert.rejects(q(`delete from app_attribution_overrides`), /cannot be changed/);
});

// ---------------------------------------------------------------- the report
await test('the report: cost per signed reservation per campaign; spend not imported is unknown, never zero', async () => {
  const from = await dayFrom(-30);
  const r0 = await report(U.writer, from, today);
  assert.equal(r0.coverage.state, 'never_imported');
  const a0 = r0.campaigns.find((c) => c.campaign_id === CAMP_B);
  assert.deepEqual([a0.spend, a0.spend_status, a0.spend_reason, a0.cost_per_signed, a0.cost_reason], [null, 'unknown', 'never_imported', null, 'spend_unknown']);
  assert.equal(a0.signed, 1, 'the corrected reservation counts for campaign B');
  // Meta's numbers imported for the last 90 days.
  await q(`update app_private.meta_insights_state set enabled = true, backfilled_from = app_private.commerce_today() - 90, last_success_at = now(), timezone = 'Asia/Riyadh', currency = 'SAR'`);
  await q(`insert into app_meta_insights_daily(level, meta_id, day, spend) values
    ('campaign',$1, app_private.commerce_today() - 5, 1200), ('campaign',$1, app_private.commerce_today() - 4, 800),
    ('campaign',$2, app_private.commerce_today() - 3, 3000), ('campaign',$3, app_private.commerce_today() - 2, 450),
    ('campaign',$2, app_private.commerce_today() - 60, 9999)`, [MC_A, MC_B, MC_UNLINKED]);
  const r = await report(U.writer, from, today);
  assert.equal(r.currency, 'SAR');
  assert.equal(r.coverage.state, 'covered');
  const b = r.campaigns.find((c) => c.campaign_id === CAMP_B);
  assert.deepEqual([Number(b.spend), b.spend_status, b.signed, Number(b.cost_per_signed)], [3000, 'known', 1, 3000]);
  assert.equal(b.sold, 1);
  const a = r.campaigns.find((c) => c.campaign_id === CAMP_A);
  assert.deepEqual([Number(a.spend), a.spend_status, a.signed, a.cost_per_signed, a.cost_reason], [2000, 'known', 0, null, 'no_signed_reservations']);
  const organic = r.campaigns.find((c) => c.campaign_id === CAMP_ORGANIC);
  assert.deepEqual([organic.spend, organic.spend_status, organic.spend_reason, organic.cost_reason], [null, 'unknown', 'no_meta_campaign', 'spend_unknown']);
  const foreign = r.campaigns.find((c) => c.campaign_id === CAMP_FOREIGN);
  assert.deepEqual([foreign.spend, foreign.spend_status, foreign.spend_reason], [null, 'unknown', 'meta_campaign_not_in_account']);
  const unlinked = r.unlinked_meta.find((u) => u.meta_campaign_id === MC_UNLINKED);
  assert.deepEqual([Number(unlinked.spend), unlinked.spend_status, unlinked.name], [450, 'known', 'Unlinked']);
  assert.ok(r.unattributed.signed_total >= 1);
  // The first touch credits the same reservation to campaign A instead.
  const first = await report(U.writer, from, today, 'first');
  assert.equal(first.campaigns.find((c) => c.campaign_id === CAMP_A).signed, 1);
  assert.equal(Number(first.campaigns.find((c) => c.campaign_id === CAMP_A).cost_per_signed), 2000);
  assert.equal(first.campaigns.find((c) => c.campaign_id === CAMP_B).signed, 0);
  // A period reaching before the import: partial, the known part shown, no cost.
  const wide = await report(U.writer, await dayFrom(-120), today);
  const bw = wide.campaigns.find((c) => c.campaign_id === CAMP_B);
  assert.deepEqual([Number(bw.spend), bw.spend_status, bw.spend_reason, bw.cost_per_signed, bw.cost_reason], [12999, 'partial', 'outside_import', null, 'spend_partial']);
  await refused(report(U.writer, today, from), 'WS422', /report_period/);
  await refused(report(U.writer, from, today, 'middle'), 'WS422', /report_model/);
});

await test('the report: a line\'s rows share its period and definitions, and show the stamp beside any correction (R01)', async () => {
  const from = await dayFrom(-30);
  const r = await report(U.marketer, from, today, 'last', CAMP_B);
  const line = r.campaigns.find((c) => c.campaign_id === CAMP_B);
  assert.equal(r.reservations.length, line.signed);
  const row = r.reservations[0];
  assert.equal(row.record_id, M_DEAL.tx);
  assert.equal(row.status, 'sold');
  assert.equal(row.touch.campaign_id, CAMP_B);
  assert.equal(row.stamped.campaign_id, CAMP_ORGANIC, 'the original stamp beside the correction');
  assert.equal(row.corrections[0].reason, 'The client named campaign B on the call');
  assert.equal(row.corrections[0].by, 'marketer');
  assert.ok(!JSON.stringify(r.reservations).includes('Synthetic 0551'), 'no client details in the rows');
  assert.equal(r.can_correct, true);
  assert.equal((await report(U.writer, from, today)).can_correct, false);
  // A signed reservation whose signing time was never kept is counted apart, not guessed.
  const legacy = await commissioned();
  await bypass(() => q(`update records set data = data - 'signed_document_at' where id=$1`, [legacy.tx]));
  await touch(legacy.c, { campaign: CAMP_B, exec: EXEC_B, type: 'first', daysAgo: 20, recordedDaysAgo: 20 });
  const r2 = await report(U.writer, from, today);
  const b2 = r2.campaigns.find((c) => c.campaign_id === CAMP_B);
  assert.equal(b2.signed, 1, 'its signing time is unknown, so it is not placed in the period');
  assert.equal(b2.signed_time_unknown, 1);
});

console.log(`\n${passed} broker portal, tracked link, review and campaign checks passed`);
