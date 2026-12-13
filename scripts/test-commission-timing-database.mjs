// Local PGlite checks for 20261213205000 (Sales review point 29): when a broker's commission may be paid,
// and the proof of the payment. The chain of test-broker-campaigns-database.mjs, then this migration. The numbers
// in the labels are the test list in the plan. Synthetic data only; nothing is sent.
// Run with: node scripts/test-commission-timing-database.mjs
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
// Released just before this one (20261213200000). It also changes client_interest_detect_links, which this chain does not have.
{
  const links = readdirSync('supabase/migrations').map((file) => /CREATE OR REPLACE FUNCTION public\.client_interest_detect_links[\s\S]*?\n\$function\$;?/.exec(readFileSync('supabase/migrations/' + file, 'utf8'))?.[0]).filter(Boolean);
  await db.exec(links[links.length - 1]);
  await load('_not_interested_lost.sql');
}
// A commission of each kind is made before the migration, to see what release day does to it (RELEASE below).
const beforeRelease = async (make) => { const made = await make(); await load('_commission_timing.sql'); return made; };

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
// ---------------------------------------------------------------- release day: one commission of each kind from before
const PJ = await insert('all_projects', { project_name: 'Synthetic project one' });
const P2 = await insert('all_projects', { project_name: 'Synthetic project two' });
const B1 = (await bAction(U.manager, 'broker_save', { name: 'Synthetic Broker', phone: '0501112233', commission_percent: 3 })).id;
const dealFor = async ({ owner = U.yusuf, project = PJ } = {}) => {
  const c = await client(nextPhone(), { client_owner: owner });
  await bAction(U.manager, 'registration_save', { broker_id: B1, client_id: c, project_id: project });
  const deal = await confirm(await requested({ owner, project, c }));
  return { ...deal, id: (await commissionOf(deal.tx)).id };
};
const approve = async (deal) => { await crAction(U.reviewer, 'basis_confirm', deal.id); await cAction(U.approver, 'approve', deal.id); return deal; };
const dAction = (user, action, tx, p = {}) => asUser(user, () => scalar('select public.app_deal_action($1,$2,$3)', [action, tx, JSON.stringify(p)]));
const transfer = async (deal) => {
  await dAction(deal.owner, 'set_method', deal.tx, { payment_method: 'cash' });
  await dAction(deal.owner, 'transfer_step', deal.tx, { status: 'completed', deed_number: 'DEED-' + deal.id.slice(0, 6) });
  return deal;
};
const upload = async (user, { record = null, confidentiality = 'internal' } = {}) => {
  const id = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path,confidentiality) values($1,'application/pdf',$2,$3,'r',$4)`, [id, record, user, confidentiality]);
  return id;
};
// The company already saved its rules before the setting existed.
await bAction(U.manager, 'rules_save', { registration_valid_days: 60, multiple_brokers: false, default_commission_percent: 2.5 });
const RELEASE = await beforeRelease(async () => {
  const pending = await dealFor(), approved = await approve(await dealFor()), paid = await approve(await dealFor()), cancelled = await dealFor();
  await cAction(U.payer, 'pay', paid.id);
  await cAction(U.manager, 'cancel', cancelled.id, { reason: 'Disputed' });
  const money = await q('select id, status, amount, paid_on, payment_reference, cancel_reason from app_commissions order by id');
  return { pending, approved, paid, cancelled, money };
});
// Files are read through the table's own rules here, as the app reads them.
await db.exec(`ALTER TABLE public.files ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.files TO authenticated;`);
const sees = (user, id) => asUser(user, async () => (await q('select id from files where id=$1', [id])).length === 1);
const rulesNow = () => asUser(U.manager, () => scalar('select public.app_broker_rules()'));
const row = async (id, user = U.manager) => (await commissions(user)).commissions.find((x) => x.id === id);
const RULES = { registration_valid_days: 60, multiple_brokers: false, default_commission_percent: 2.5 };
const setDue = (commission_due) => bAction(U.manager, 'rules_save', { ...RULES, commission_due });

await test('10: on release day nothing paid, cancelled or worked out changes; unpaid ones wait for the title transfer', async () => {
  assert.deepEqual(await q('select id, status, amount, paid_on, payment_reference, cancel_reason from app_commissions order by id'), RELEASE.money);
  assert.equal((await rulesNow()).commission_due, 'title_transfer');
  assert.equal((await rulesNow()).registration_valid_days, 60, 'the company keeps what it saved before');
  for (const d of [RELEASE.pending, RELEASE.approved]) assert.equal((await commissionOf(d.tx)).due_rule, 'title_transfer');
  await refused(cAction(U.payer, 'pay', RELEASE.approved.id, { reference: 'TRX-0' }), 'WS409', /commission_not_due/);
  await refused(cAction(U.payer, 'pay', RELEASE.paid.id, { reference: 'TRX-0' }), 'WS409', /commission_state/);
});

await test('1, 2, 8: approved early, refused until the title transfer, then paid with a reference', async () => {
  const deal = await approve(await dealFor());
  assert.equal((await commissionOf(deal.tx)).status, 'approved', 'review and approval do not wait');
  await refused(cAction(U.payer, 'pay', deal.id, { reference: 'TRX-1' }), 'WS409', /commission_not_due/);
  // Every step before the completed transfer still waits.
  await dAction(deal.owner, 'set_method', deal.tx, { payment_method: 'cash' });
  await dAction(deal.owner, 'transfer_step', deal.tx, { status: 'scheduled' });
  await refused(cAction(U.payer, 'pay', deal.id, { reference: 'TRX-1' }), 'WS409', /commission_not_due/);
  assert.equal((await commissionOf(deal.tx)).status, 'approved', 'a refusal changes nothing');
  await dAction(deal.owner, 'transfer_step', deal.tx, { status: 'completed', deed_number: 'DEED-1' });
  await cAction(U.payer, 'pay', deal.id, { reference: 'TRX-1' });
  const m = await commissionOf(deal.tx);
  assert.deepEqual([m.status, m.payment_reference, m.payment_receipt_file_id, m.paid_by], ['paid', 'TRX-1', null, U.payer]);
});

await test('7: a pending commission is not paid, even on a sold unit', async () => {
  const deal = await transfer(await dealFor());
  await refused(cAction(U.payer, 'pay', deal.id, { reference: 'TRX-2' }), 'WS409', /commission_state/);
});

await test('4, 5, 6: a payment needs a reference or the payer’s own receipt', async () => {
  const deal = await transfer(await approve(await dealFor()));
  for (const p of [{}, { reference: '' }, { reference: '   ' }, { receipt_file_id: '' }]) await refused(cAction(U.payer, 'pay', deal.id, p), 'WS422', /payment_proof/);
  const onDeal = await upload(U.payer, { record: deal.tx });
  const others = await upload(U.yusuf);
  for (const id of [onDeal, others, crypto.randomUUID(), 'not-a-file']) await refused(cAction(U.payer, 'pay', deal.id, { receipt_file_id: id }), 'WS422', /receipt_missing/);
  // A bad file is refused even beside a good reference: what is stored is what was meant.
  await refused(cAction(U.payer, 'pay', deal.id, { reference: 'TRX-3', receipt_file_id: others }), 'WS422', /receipt_missing/);
  assert.equal((await commissionOf(deal.tx)).status, 'approved');
  const receipt = await upload(U.payer);
  await cAction(U.payer, 'pay', deal.id, { receipt_file_id: receipt });
  const m = await commissionOf(deal.tx);
  assert.deepEqual([m.status, m.payment_reference, m.payment_receipt_file_id], ['paid', null, receipt]);
  assert.equal((await row(deal.id)).payment_receipt_file_id, receipt);
});

await test('18: a receipt opens for whoever may see the commission, and for nobody else', async () => {
  const deal = await transfer(await approve(await dealFor()));
  const receipt = await upload(U.payer);
  assert.equal(await sees(U.manager, receipt), false, 'before the payment it is only an upload');
  await cAction(U.payer, 'pay', deal.id, { receipt_file_id: receipt });
  assert.equal(await sees(U.manager, receipt), true);
  assert.equal(await sees(U.approver, receipt), true);
  assert.equal(await sees(U.yusuf, receipt), false, 'the client’s own agent sees the deal, not its commission');
  assert.equal(await sees(U.outsider, receipt), false);
  await q(`update files set confidentiality='restricted' where id=$1`, [receipt]);
  assert.equal(await sees(U.manager, receipt), false, 'a restricted file never opens this way');
});

await test('3, 9: the setting decides for new commissions; the ones that exist keep their moment', async () => {
  const before = await approve(await dealFor());
  assert.equal((await setDue('confirmation')).commission_due, 'confirmation');
  const after = await approve(await dealFor());
  assert.equal((await commissionOf(before.tx)).due_rule, 'title_transfer');
  assert.equal((await commissionOf(after.tx)).due_rule, 'confirmation');
  await refused(cAction(U.payer, 'pay', before.id, { reference: 'TRX-4' }), 'WS409', /commission_not_due/);
  await cAction(U.payer, 'pay', after.id, { reference: 'TRX-4' });
  assert.equal((await commissionOf(after.tx)).status, 'paid');
  // And back: the one made under «confirmation» keeps it.
  const kept = await approve(await dealFor());
  await setDue('title_transfer');
  await cAction(U.payer, 'pay', kept.id, { reference: 'TRX-5' });
  assert.equal((await commissionOf((await dealFor()).tx)).due_rule, 'title_transfer');
});

await test('11, 12, 17: an old screen keeps the stored choice, an unknown one is refused, and the permission decides', async () => {
  await setDue('confirmation');
  assert.equal((await bAction(U.manager, 'rules_save', { ...RULES, default_commission_percent: 2 })).commission_due, 'confirmation', 'not sent: kept');
  assert.equal((await rulesNow()).commission_due, 'confirmation');
  for (const bad of ['', 'handover', null, 5]) await refused(bAction(U.manager, 'rules_save', { ...RULES, commission_due: bad }), 'WS422', /rules_commission_due/);
  for (const user of [U.yusuf, U.payer, U.approver]) await refused(bAction(user, 'rules_save', { ...RULES, commission_due: 'title_transfer' }), 'WS403', /brokers.settings/);
  assert.equal((await rulesNow()).commission_due, 'confirmation', 'a refusal changes nothing');
  await setDue('title_transfer');
});

await test('13, 14: cancelling the deal cancels an unpaid commission; a paid one waits for a decision', async () => {
  const unpaid = await approve(await dealFor());
  await inv(U.manager, 'cancel_reservation', unpaid.u, unpaid.tx, { reason: 'Client withdrew' });
  assert.equal((await commissionOf(unpaid.tx)).status, 'cancelled');
  await refused(cAction(U.payer, 'pay', unpaid.id, { reference: 'TRX-6' }), 'WS409', /commission_state/);
  await setDue('confirmation');
  const paid = await approve(await dealFor());
  await cAction(U.payer, 'pay', paid.id, { reference: 'TRX-7' });
  await inv(U.manager, 'cancel_reservation', paid.u, paid.tx, { reason: 'Client withdrew' });
  const m = await commissionOf(paid.tx);
  assert.deepEqual([m.status, m.recovery_status, m.payment_reference], ['paid', 'needed', 'TRX-7']);
  await setDue('title_transfer');
});

await test('15, 16: one payment, never dated in the future', async () => {
  const deal = await transfer(await approve(await dealFor()));
  await refused(cAction(U.payer, 'pay', deal.id, { reference: 'TRX-8', paid_on: await dayFrom(1) }), 'WS422', /date_future/);
  await cAction(U.payer, 'pay', deal.id, { reference: 'TRX-8' });
  await refused(cAction(U.manager, 'pay', deal.id, { reference: 'TRX-9' }), 'WS409', /commission_state/);
  assert.equal((await commissionOf(deal.tx)).payment_reference, 'TRX-8');
  assert.equal((await log('commission', deal.id)).filter((l) => l.action === 'commission_paid').length, 1);
});

await test('17: paying needs its own permission, and a person sees only the commissions in their scope', async () => {
  const deal = await transfer(await approve(await dealFor()));
  for (const user of [U.approver, U.reviewer, U.yusuf]) await refused(cAction(user, 'pay', deal.id, { reference: 'X' }), 'WS403', /commissions.pay/);
  await refused(commissions(U.yusuf), 'WS403', /commissions.view/);
  const agent = await roleIn(SALES, 'agent');
  await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1,'commissions.view','own')`, [agent]);
  const mine = await dealFor({ owner: U.nora });
  assert.ok(await row(mine.id, U.nora));
  assert.equal(await row(deal.id, U.nora), undefined);
  const receipt = await upload(U.payer);
  await cAction(U.payer, 'pay', deal.id, { receipt_file_id: receipt });
  assert.equal(await sees(U.yusuf, receipt), true, 'own scope reaches the client’s agent');
  assert.equal(await sees(U.nora, receipt), false, 'and not another agent');
  await q(`delete from app_workspace_role_permissions where role_id=$1 and permission_key='commissions.view'`, [agent]);
});

await test('19: the log keeps who paid, when, with which proof, and each change of the setting', async () => {
  const deal = await transfer(await approve(await dealFor()));
  const receipt = await upload(U.payer);
  await cAction(U.payer, 'pay', deal.id, { reference: 'TRX-10', receipt_file_id: receipt, paid_on: today });
  const rows = await log('commission', deal.id);
  assert.equal(rows.find((l) => l.action === 'commission_created').details.due_rule, 'title_transfer');
  const paid = rows.find((l) => l.action === 'commission_paid');
  assert.equal(paid.actor_id, U.payer);
  assert.deepEqual({ reference: paid.details.reference, receipt: paid.details.receipt_file_id, on: paid.details.paid_on }, { reference: 'TRX-10', receipt, on: today });
  await setDue('confirmation'); await setDue('title_transfer');
  const saved = await q(`select actor_id, details->>'commission_due' due from app_commerce_log where entity='rules' order by id desc limit 2`);
  assert.deepEqual(saved, [{ actor_id: U.manager, due: 'title_transfer' }, { actor_id: U.manager, due: 'confirmation' }]);
});

await test('20: the list says the deal’s facts for its stage, when it is due, and nothing private about the financing', async () => {
  const deal = await approve(await dealFor());
  let c = await row(deal.id);
  assert.deepEqual([c.is_due, c.due_at, c.due_rule], [false, null, 'title_transfer']);
  assert.deepEqual(c.deal, { status: 'confirmed', payment_method: null, refund_status: null, handover: {}, financing: null, transfer: null });
  await dAction(deal.owner, 'set_method', deal.tx, { payment_method: 'financing' });
  await dAction(deal.owner, 'financing_step', deal.tx, { status: 'bank_submitted', bank_name: 'Synthetic Private Bank', requested_amount: 700000 });
  c = await row(deal.id);
  assert.deepEqual(c.deal.financing, { status: 'bank_submitted' });
  assert.ok(!JSON.stringify(c).includes('Synthetic Private Bank') && !JSON.stringify(c).includes('700000'));
  await transfer(deal);
  c = await row(deal.id);
  assert.equal(c.is_due, true);
  assert.equal(new Date(c.due_at).getTime(), new Date((await data(deal.tx)).sold_at).getTime());
  assert.deepEqual([c.deal.status, c.deal.transfer], ['sold', { status: 'completed' }]);
  await inv(U.manager, 'cancel_reservation', RELEASE.pending.u, RELEASE.pending.tx, { reason: 'Client withdrew' });
  c = await row(RELEASE.pending.id);
  assert.deepEqual([c.is_due, c.deal.status], [false, 'cancelled']);
});

// Saad, 13 Dec 2026: a change of the setting asks whether the unpaid commissions follow.
const apply = (commission_due, apply_to_unpaid) => bAction(U.manager, 'rules_save', { ...RULES, commission_due, ...(apply_to_unpaid === undefined ? {} : { apply_to_unpaid }) });
const dues = async () => Object.fromEntries((await q('select id, due_rule from app_commissions')).map((r) => [r.id, r.due_rule]));
const unpaidIds = async () => (await q("select id from app_commissions where status in ('pending','approved') order by id")).map((r) => r.id);
const lastRules = async () => (await q("select actor_id, details from app_commerce_log where entity='rules' order by id desc limit 1"))[0];

await test('apply: no, and an old screen that does not ask, leave every commission as it was', async () => {
  const before = await dues();
  for (const answer of [undefined, false, null, 'true', 1]) {
    const out = await apply('confirmation', answer);
    assert.equal(out.applied, 0, String(answer));
    assert.deepEqual(await dues(), before);
    assert.deepEqual((await lastRules()).details.applied_to, []);
    await apply('title_transfer', false);
  }
});

await test('apply: yes moves the unpaid ones both ways, never a paid or cancelled one, and the log says which', async () => {
  const waiting = await approve(await dealFor()), pending = await dealFor();
  const closed = await q("select id, due_rule, status, amount, paid_on from app_commissions where status in ('paid','cancelled') order by id");
  const before = await dues(), open = await unpaidIds();
  const toMove = open.filter((id) => before[id] === 'title_transfer');
  assert.deepEqual((await rulesNow()).unpaid, { title_transfer: toMove.length, confirmation: open.length - toMove.length });
  const out = await apply('confirmation', true);
  assert.deepEqual([out.applied, out.unpaid], [toMove.length, { title_transfer: 0, confirmation: open.length }]);
  const entry = await lastRules();
  assert.equal(entry.actor_id, U.manager);
  assert.deepEqual([entry.details.commission_due_before, entry.details.commission_due, [...entry.details.applied_to].sort()], ['title_transfer', 'confirmation', [...toMove].sort()]);
  const own = (await log('commission', waiting.id)).at(-1);
  assert.deepEqual([own.action, own.actor_id, own.details], ['commission_due_changed', U.manager, { from: 'title_transfer', to: 'confirmation' }]);
  assert.ok((await log('commission', waiting.id))[0].at);
  // The approved one can be paid now; the pending one still needs its approval.
  await cAction(U.payer, 'pay', waiting.id, { reference: 'TRX-A1' });
  await refused(cAction(U.payer, 'pay', pending.id, { reference: 'TRX-A2' }), 'WS409', /commission_state/);
  // Back, with yes: an approved one waits again; the one just paid stays paid with the moment it had.
  await approve(pending);
  await apply('title_transfer', true);
  await refused(cAction(U.payer, 'pay', pending.id, { reference: 'TRX-A2' }), 'WS409', /commission_not_due/);
  const paid = await commissionOf(waiting.tx);
  assert.deepEqual([paid.status, paid.due_rule], ['paid', 'confirmation']);
  assert.deepEqual(await q("select id, due_rule, status, amount, paid_on from app_commissions where status in ('paid','cancelled') and id <> $1 order by id", [waiting.id]), closed);
});

await test('apply: one paid after the screen counted is left alone; saving again without a change moves nothing', async () => {
  await apply('confirmation', true);
  const paidMeanwhile = await approve(await dealFor()), other = await dealFor();
  const counted = (await rulesNow()).unpaid.confirmation;
  await cAction(U.payer, 'pay', paidMeanwhile.id, { reference: 'TRX-A3' });
  assert.equal((await apply('title_transfer', true)).applied, counted - 1);
  assert.equal((await commissionOf(paidMeanwhile.tx)).due_rule, 'confirmation');
  assert.equal((await commissionOf(other.tx)).due_rule, 'title_transfer');
  const before = await dues();
  await setDue('confirmation');
  assert.equal((await apply('confirmation', true)).applied, 0, 'no change of the setting, nothing to follow');
  assert.deepEqual(await dues(), before);
  assert.equal((await lastRules()).details.applied_to, undefined);
  await apply('title_transfer', false);
});

await test('apply: none unpaid, refused rules and people without the permission move nothing', async () => {
  const before = await dues();
  for (const user of [U.yusuf, U.payer, U.approver]) await refused(bAction(user, 'rules_save', { ...RULES, commission_due: 'confirmation', apply_to_unpaid: true }), 'WS403', /brokers.settings/);
  await refused(bAction(U.manager, 'rules_save', { ...RULES, registration_valid_days: 0, commission_due: 'confirmation', apply_to_unpaid: true }), 'WS422', /rules_valid_days/);
  assert.deepEqual(await dues(), before);
  assert.equal((await rulesNow()).commission_due, 'title_transfer');
  // An agent reads the rules without the count of commissions.
  assert.equal((await asUser(U.yusuf, () => scalar('select public.app_broker_rules()'))).unpaid, undefined);
  for (const id of await unpaidIds()) await cAction(U.manager, 'cancel', id, { reason: 'Synthetic clean-up' });
  const out = await apply('confirmation', true);
  assert.deepEqual([out.applied, out.unpaid], [0, { title_transfer: 0, confirmation: 0 }]);
  await apply('title_transfer', false);
});

await test('no commission step failed on the way', async () => {
  assert.equal(await scalar(`select count(*)::int from system_alerts where kind='commission_step_failed'`), 0);
});

console.log(`\n${passed} commission timing checks passed`);
