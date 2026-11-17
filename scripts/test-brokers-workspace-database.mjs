// Local PGlite checks for 20261117800000_brokers_workspace.sql (owner, 2026-11-17: "brokers management should be
// in its own workspace"). The chain is the broker campaign checks' chain (the real migrations: brokers and
// commissions, the portal and the reviews), then the workspace kinds and this file. Before and after it, every
// person's answer for every old Sales key is read, and must not change: the new Brokers keys answer the same,
// the old keys asked under Sales answer from them, and the Brokers roles decide from then on.
// Synthetic data only; nothing is sent.
// Run with: node scripts/test-brokers-workspace-database.mjs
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


// ---------------------------------------------------------------- the access as it was
await load('_workspace_kinds.sql');
const MOVES = {
  'brokers.view': 'brokerage.directory.view', 'brokers.manage': 'brokerage.directory.manage',
  'brokers.registrations.view': 'brokerage.registrations.view', 'brokers.registrations.manage': 'brokerage.registrations.manage',
  'brokers.registrations.review': 'brokerage.registrations.review', 'brokers.portal.view': 'brokerage.portal.view',
  'brokers.portal.manage': 'brokerage.portal.manage', 'brokers.mandates.manage': 'brokerage.mandates.manage',
  'brokers.files.manage': 'brokerage.files.manage', 'brokers.settings': 'brokerage.settings',
  'commissions.view': 'brokerage.commissions.view', 'commissions.review': 'brokerage.commissions.review',
  'commissions.approve': 'brokerage.commissions.approve', 'commissions.pay': 'brokerage.commissions.pay',
  'commissions.cancel': 'brokerage.commissions.cancel', 'commissions.recovery': 'brokerage.commissions.recovery',
};
const OLD = Object.keys(MOVES);
// A team lead whose registrations scope is her Sales team (Nora and Yusuf), a default role that reads the
// directory, and a person removed from Sales, so the default role does not reach him.
await as(U.owner);
const TEAM = (await scalar(`select public.app_access_save($1,'team_save',$2)`, [SALES, JSON.stringify({ name_en: 'Team one', name_ar: 'الفريق الأول', leader_user_id: U.nora })]));
await reset();
const teamId = await scalar(`select id from app_workspace_teams where workspace_id=$1 and name_en='Team one'`, [SALES]);
assert.ok(teamId, `team made (${JSON.stringify(TEAM)})`);
await q(`update app_workspace_members set team_id=$1 where workspace_id=$2 and user_id = any($3)`, [teamId, SALES, [U.nora, U.yusuf]]);
await as(U.owner);
const lead = await mkRole(SALES, 'Team lead', [{ key: 'brokers.registrations.view', scope: 'team' }, { key: 'workspace.roles.manage' }]);
const noraRoles = (await q(`select mr.role_id from app_workspace_member_roles mr join app_workspace_members m on m.id=mr.member_id where m.workspace_id=$1 and m.user_id=$2`, [SALES, U.nora])).map((r) => r.role_id);
await accessIn(SALES, 'member_save', { user_id: U.nora, role_ids: [...noraRoles, lead] });
await reset();
// The default role as 20261102100400_default_roles.sql gives a new company («عضو»).
let salesDefault = await scalar(`select default_role_id from app_workspaces where id=$1`, [SALES]);
if (!salesDefault) {
  salesDefault = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, sort) values ($1, 'member', 'Member', 'عضو', 1000)
    on conflict (workspace_id, key) do update set name_en = excluded.name_en returning id`, [SALES]);
  await q(`update app_workspaces set default_role_id=$1 where id=$2`, [salesDefault, SALES]);
}
await q(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'brokers.view', 'all') on conflict do nothing`, [salesDefault]);
await q(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'removed')
  on conflict (workspace_id, user_id) do update set status = 'removed'`, [SALES, U.collector]);
const insert = async (name, d, id = crypto.randomUUID()) => {
  await q('insert into records(id,model_id,data) values($1,(select id from models where name=$2),$3)', [id, name, JSON.stringify(d)]);
  return id;
};
const yusufClient = await insert('clients', { client_name: 'Synthetic team client', phone_number: '0551999001', initial_action: 'none', client_owner: U.yusuf });

const people = Object.entries(U);
const answers = async () => {
  const out = {};
  for (const [name, id] of people) {
    out[name] = await asUser(id, async () => Object.fromEntries(await Promise.all(OLD.map(async (k) => [k, await scalar(`select app_private.can('sales', $1)`, [k])]))));
    out[name].scope = await asUser(id, () => scalar(`select app_private.sales_client_scope($1, 'brokers.registrations.view')`, [yusufClient]));
  }
  return out;
};
const before = await answers();
assert.equal(before.nora['brokers.registrations.view'], 'team');
assert.equal(before.nora.scope, true, 'the team lead sees her team member\'s client');
assert.equal(before.outsider['brokers.view'], 'all', 'the default role reads the directory');
assert.equal(before.collector['brokers.view'], 'none', 'not for someone removed from Sales');
const directoryBefore = await asUser(U.manager, () => scalar('select public.app_broker_directory()'));

// ---------------------------------------------------------------- this file
await load('_brokers_workspace.sql');
const BROKERS = await scalar(`select id from app_workspaces where kind='brokers'`);

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ') ?? ''); await reset(); process.exit(1); }
}
const refused = async (promise, code, pattern) => {
  await assert.rejects(promise, (e) => { assert.equal(e.code, code, `${e.message} (${e.code})`); if (pattern) assert.match(e.message, pattern); return true; });
  await reset();
};

await test('the Brokers workspace exists with sixteen keys of its own, and the old Sales keys are gone from the catalogue', async () => {
  assert.ok(BROKERS);
  const kind = (await q(`select * from app_workspace_kinds where kind='brokers'`))[0];
  assert.equal(kind.name_ar, 'الوسطاء'); assert.equal(kind.name_en, 'Brokers'); assert.equal(kind.is_workspace, true);
  const rows = await q(`select key, workspace_kind, scoped, label_ar, label_en from app_permission_catalog where key like 'brokerage.%' order by key`);
  assert.equal(rows.length, 16);
  for (const r of rows) {
    assert.equal(r.workspace_kind, 'brokers', r.key);
    assert.ok(r.label_en && /[؀-ۿ]/.test(r.label_ar), r.key);
    assert.equal(r.scoped, ['brokerage.registrations.view', 'brokerage.commissions.view'].includes(r.key), r.key);
  }
  assert.equal(await scalar(`select count(*)::int from app_permission_catalog where key = any($1)`, [OLD]), 0);
  assert.equal(await scalar(`select count(*)::int from app_workspace_role_permissions where permission_key = any($1)`, [OLD]), 0);
});

await test('every person keeps exactly the access they had: old keys under Sales, and new keys under Brokers', async () => {
  const after = await answers();
  assert.deepEqual(after, before);
  for (const [name, id] of people) {
    for (const k of OLD) {
      assert.equal(await asUser(id, () => scalar(`select app_private.can('brokers', $1)`, [MOVES[k]])), before[name][k], `${name} ${k}`);
      assert.equal(await scalar(`select public.app_user_holds($1, 'sales', $2)`, [id, k]), before[name][k] !== 'none', `${name} holds ${k}`);
      assert.equal(await scalar(`select public.app_user_holds($1, 'brokers', $2)`, [id, MOVES[k]]), before[name][k] !== 'none', `${name} holds ${MOVES[k]}`);
    }
  }
  assert.deepEqual(await asUser(U.manager, () => scalar('select public.app_broker_directory()')), directoryBefore);
});

await test('each Sales role with a broker key has a twin in Brokers, with its members and administration keys', async () => {
  const twins = await q(`select r.key, r.name_en, array_agg(rp.permission_key || ':' || rp.scope order by rp.permission_key) perms
    from app_workspace_roles r join app_workspace_role_permissions rp on rp.role_id=r.id where r.workspace_id=$1 group by r.key, r.name_en`, [BROKERS]);
  const byName = Object.fromEntries(twins.map((t) => [t.name_en, t.perms]));
  assert.ok(byName['Team lead'].includes('brokerage.registrations.view:team'));
  assert.ok(byName['Team lead'].includes('workspace.roles.manage:all'), 'whoever could change broker access still can');
  assert.ok(!byName['Team lead'].some((p) => p.startsWith('workspace.capacity') || p.startsWith('workspace.reports')));
  assert.deepEqual(byName.Payer, ['brokerage.commissions.pay:all', 'brokerage.commissions.view:all']);
  // The Sales default role read the directory, so its twin is the Brokers default.
  const def = await scalar(`select r.key from app_workspaces w join app_workspace_roles r on r.id = w.default_role_id where w.id=$1`, [BROKERS]);
  assert.equal(def, await scalar(`select key from app_workspace_roles where id=$1`, [salesDefault]));
  assert.equal(await scalar(`select status from app_workspace_members where workspace_id=$1 and user_id=$2`, [BROKERS, U.collector]), 'removed');
  assert.equal(await scalar(`select count(*)::int from app_access_audit where workspace_id=$1 and action='workspace_split'`, [BROKERS]), 1);
});

await test('the access payload lists the Brokers workspace with its keys; Sales no longer carries them', async () => {
  const me = await asUser(U.manager, () => scalar('select public.app_access_me()'));
  const ws = Object.fromEntries(me.workspaces.map((w) => [w.kind, w]));
  if (me.kinds) assert.ok(me.kinds.some((k) => k.kind === 'brokers'));
  assert.equal(ws.brokers.member, true);
  assert.equal(ws.brokers.permissions['brokerage.commissions.pay'], 'all');
  assert.ok(!Object.keys(ws.sales.permissions).some((k) => OLD.includes(k) || k.startsWith('brokerage.')));
});

await test('from now on the Brokers roles decide; Sales roles cannot hold broker keys', async () => {
  await as(U.owner);
  await assert.rejects(accessIn(SALES, 'role_save', { name_en: 'Old way', name_ar: 'القديم', permissions: [{ key: 'brokerage.directory.view' }] }), /not available in this workspace/);
  await reset();
  // Taking the directory from the Brokers default role closes it for the outsider, under either name.
  await as(U.owner);
  const defRole = await scalar(`select default_role_id from app_workspaces where id=$1`, [BROKERS]);
  const held = (await q(`select permission_key as key, scope from app_workspace_role_permissions where role_id=$1 and permission_key <> 'brokerage.directory.view'`, [defRole]));
  const r = (await q(`select name_en, name_ar from app_workspace_roles where id=$1`, [defRole]))[0];
  await accessIn(BROKERS, 'role_save', { id: defRole, name_en: r.name_en, name_ar: r.name_ar, permissions: held });
  await reset();
  assert.equal(await asUser(U.outsider, () => scalar(`select app_private.can('sales', 'brokers.view')`)), 'none');
  await refused(asUser(U.outsider, () => scalar('select public.app_broker_directory()')), 'WS403', /brokers.view/);
  // Giving a Brokers role commission viewing opens the old Sales check too.
  await as(U.owner);
  await accessIn(BROKERS, 'member_save', { user_id: U.outsider, role_ids: [await mkRole(BROKERS, 'Commission reader', [{ key: 'brokerage.commissions.view', scope: 'all' }])] });
  await reset();
  assert.equal(await asUser(U.outsider, () => scalar(`select app_private.can('sales', 'commissions.view')`)), 'all');
  assert.ok(await asUser(U.outsider, () => scalar('select public.app_commission_list(null, null, null)')));
});

await test('replaying the file changes nothing', async () => {
  const snapshot = async () => q(`select r.workspace_id, r.name_en, rp.permission_key, rp.scope from app_workspace_role_permissions rp
    join app_workspace_roles r on r.id = rp.role_id order by 1, 2, 3`);
  const members = async () => scalar(`select count(*)::int from app_workspace_members where workspace_id=$1`, [BROKERS]);
  const a = await snapshot(); const m = await members();
  await load('_brokers_workspace.sql');
  assert.deepEqual(await snapshot(), a);
  assert.equal(await members(), m);
  assert.equal(await scalar(`select count(*)::int from app_workspaces where kind='brokers'`), 1);
});


// ---------------------------------------------------------------- 20261117900000: the twins follow Sales
await load('_brokers_follow_sales.sql');
const memberOf = async (ws, user) => (await q(`select m.status, coalesce(array_agg(r.key order by r.key) filter (where r.key is not null), '{}') roles
  from app_workspace_members m left join app_workspace_member_roles mr on mr.member_id = m.id left join app_workspace_roles r on r.id = mr.role_id
  where m.workspace_id = $1 and m.user_id = $2 group by m.status`, [ws, user]))[0] ?? null;

await test('each twin follows its Sales role; the default role and hand-made Brokers roles follow nothing', async () => {
  const links = await q(`select b.key, b.name_en, s.workspace_id = $2 as from_sales from app_workspace_roles b left join app_workspace_roles s on s.id = b.follows_role_id
    where b.workspace_id = $1 order by b.sort, b.name_en`, [BROKERS, SALES]);
  const byName = Object.fromEntries(links.map((l) => [l.name_en, l.from_sales]));
  assert.equal(byName.Manager, true); assert.equal(byName.Agent, true); assert.equal(byName['Customer service'], true);
  assert.equal(byName['Team lead'], true, 'a role a person made in Sales, by its names');
  assert.equal(byName.Payer, true);
  assert.equal(byName['Commission reader'], null, 'made in Brokers by hand');
  const def = await scalar(`select follows_role_id from app_workspace_roles where id = (select default_role_id from app_workspaces where id = $1)`, [BROKERS]);
  assert.equal(def, null);
  assert.equal(await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id = $1 and rp.permission_key = 'workspace.teams.manage'`, [BROKERS]), 0, 'BW-2: no teams key in Brokers');
  assert.equal(await scalar(`select description from app_workspace_roles where workspace_id = $1 and key = 'agent'`, [BROKERS]), 'يسجّل عملاءه لدى الوسطاء');
});

await test('a salesperson given the Sales agent role gets the Brokers agent role, and loses it with it', async () => {
  const agentSales = await role('agent');
  assert.equal(await memberOf(BROKERS, U.writer), null, 'not in Brokers before');
  await as(U.owner);
  await accessIn(SALES, 'member_save', { user_id: U.writer, role_ids: [agentSales] });
  await reset();
  assert.deepEqual(await memberOf(BROKERS, U.writer), { status: 'active', roles: ['agent'] });
  assert.equal(await asUser(U.writer, () => scalar(`select app_private.can('sales', 'brokers.registrations.view')`)), 'own');
  assert.equal(await asUser(U.writer, () => scalar(`select app_private.can('brokers', 'brokerage.directory.view')`)), 'all');
  // Taken away in Sales: taken away in Brokers.
  await as(U.owner);
  await accessIn(SALES, 'member_save', { user_id: U.writer, role_ids: [] });
  await reset();
  assert.deepEqual((await memberOf(BROKERS, U.writer)).roles, []);
  assert.equal(await asUser(U.writer, () => scalar(`select app_private.can('sales', 'brokers.registrations.view')`)), 'none');
  // Removed from Sales: not active in Brokers either; restored: active again.
  await as(U.owner);
  await accessIn(SALES, 'member_save', { user_id: U.writer, role_ids: [agentSales] });
  await accessIn(SALES, 'member_remove', { user_id: U.writer });
  await reset();
  assert.equal((await memberOf(BROKERS, U.writer)).status, 'removed');
  assert.deepEqual((await memberOf(BROKERS, U.writer)).roles, []);
  await as(U.owner);
  await accessIn(SALES, 'member_save', { user_id: U.writer, role_ids: [agentSales], status: 'active' });
  await reset();
  assert.deepEqual(await memberOf(BROKERS, U.writer), { status: 'active', roles: ['agent'] });
  const audit = await q(`select action from app_access_audit where workspace_id = $1 and action like 'role_follow_%' and payload->>'user_id' = $2 order by id`, [BROKERS, U.writer]);
  assert.deepEqual([...new Set(audit.map((a) => a.action))].sort(), ['role_follow_add', 'role_follow_remove', 'role_follow_status']);
});

await test('the settings screens can read which roles follow which, for a workspace the caller configures', async () => {
  const links = await asUser(U.owner, () => scalar('select public.app_access_role_links($1)', [SALES]));
  assert.ok(links.followed_by.some((l) => l.kind === 'brokers' && l.name_en === 'Agent'));
  const back = await asUser(U.owner, () => scalar('select public.app_access_role_links($1)', [BROKERS]));
  assert.ok(back.follows.some((l) => l.kind === 'sales' && l.name_en === 'Agent'));
  await assert.rejects(asUser(U.yusuf, () => scalar('select public.app_access_role_links($1)', [SALES])), /settings access required/);
});

await test('replaying the follow file changes nothing and keeps following', async () => {
  const before = await q(`select id, follows_role_id from app_workspace_roles where workspace_id = $1 order by id`, [BROKERS]);
  await load('_brokers_follow_sales.sql');
  assert.deepEqual(await q(`select id, follows_role_id from app_workspace_roles where workspace_id = $1 order by id`, [BROKERS]), before);
  assert.equal(await scalar(`select count(*)::int from pg_trigger where tgname in ('app_role_follow_roles', 'app_role_follow_members')`), 2);
});

console.log(`\n${passed} brokers workspace checks passed`);
