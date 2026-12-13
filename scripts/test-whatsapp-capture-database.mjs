// Local PGlite checks for 20261101100000 (owner, 2026-11-01): there is no ManyChat.
// A WhatsApp message on a sales line (chat_messages, written by the WAHA webhook)
// reaches Level Zero: the trigger only queues, the drain finds or creates the
// client through sales_intake('whatsapp'), a reply obligation opens and a person's
// reply satisfies it. Automation answers nothing. An opening message's ad referral
// records an ad lead. The historic chain up to the migration is the ad attribution
// chain; the marketing tables are stand-ins of production's. Synthetic data only;
// nothing is sent.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

// The same answer at every hour: who is on shift decides who gets a client, so the test lives on Monday 14 Dec 2026,
// from 10:30 in Riyadh (customer service's shift), and at(…) moves it. PGlite takes now() from this Date.
const RealDate = Date;
let shift = 0;
const at = (local) => { shift = RealDate.parse(`${local}:00+03:00`) - RealDate.now(); };
globalThis.Date = class extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift); }
  static now() { return RealDate.now() + shift; }
};
at('2026-12-14T10:30');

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
// Main's Maqsam importer runs its staging with app.maqsam_import =
// client_link_only so the Level Zero call trigger skips imported calls
// (20261010145241 recreates the trigger with this condition; the rest of that
// migration needs the production file and storage tables, not loaded here).
await db.exec(`CREATE OR REPLACE TRIGGER zz_alk_capture_call AFTER INSERT OR UPDATE OF status ON public.call_logs FOR EACH ROW
  WHEN (pg_catalog.current_setting('app.maqsam_import', true) IS DISTINCT FROM 'client_link_only') EXECUTE FUNCTION app_private.capture_call_log()`);
for (const suffix of ['_maqsam_incoming_alerts.sql', '_maqsam_voice_receiving.sql', '_sales_remove_offers_and_payment_followup.sql',
  '_sales_schedules_service_rules.sql', '_sales_duty_roster.sql']) await load(suffix);

// The projects the seeded mapping names (all_projects.project_name).
await db.exec(`INSERT INTO records(model_id, data) SELECT m.id, jsonb_build_object('project_name', n) FROM models m,
  unnest(ARRAY['سما الخيول العربية','الخيول 58','سكينة','ديار الخيول','الخيول 70','الخيول 25','ابتاون لايت']) n WHERE m.name = 'all_projects'`);
await db.exec(`INSERT INTO app_manychat_reply_settings(account_id, requests_enabled, worker_enabled) VALUES ('1569714', true, true)
  ON CONFLICT (account_id) DO UPDATE SET requests_enabled = true, worker_enabled = true`);
for (const suffix of ['_sales_settings_into_workspace.sql', '_manychat_signals.sql', '_go_live_task_scope.sql']) await load(suffix);
// Tables the line capture reads (shapes as in production).
await db.exec(`CREATE TABLE IF NOT EXISTS public.chat_messages(id text PRIMARY KEY, chat_wid text NOT NULL, conversation_record_id uuid, device_id text NOT NULL, flow text NOT NULL, kind text NOT NULL DEFAULT 'text',
  body text, from_phone text, to_phone text, ack text, date timestamptz NOT NULL, media_file_id text, media_caption text, transcript text, reference text, quoted jsonb, meta jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), send_source text);
ALTER TABLE public.files ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS original_name text, ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS primary_category text, ADD COLUMN IF NOT EXISTS document_type text, ADD COLUMN IF NOT EXISTS confidentiality text, ADD COLUMN IF NOT EXISTS size_bytes bigint, ADD COLUMN IF NOT EXISTS usage_rights text;
CREATE TABLE IF NOT EXISTS public.file_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
CREATE TABLE IF NOT EXISTS public.whatsapp_numbers(device_id text PRIMARY KEY, phone text, friendly_name_ar text, friendly_name_en text, is_default boolean, is_active boolean,
  provider text, session_name text, is_operations boolean, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.office_outreach_settings(id integer PRIMARY KEY, device_id text);
CREATE TABLE IF NOT EXISTS public.scheduled_whatsapp_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), chat_wid text, reference text, status text, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz);`);
await load('_sales_lines_project_send.sql');
await load('_project_sendable_files_fix.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.app_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const cover = async (action, payload) => scalar('select public.app_coverage_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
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
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await reset();
const wa = (phone) => phone.replace(/^0/, '966');
const project = async (name) => scalar(`select r.id from records r join models m on m.id=r.model_id where m.name='all_projects' and r.data->>'project_name'=$1`, [name]);
const P = { sama: await project('سما الخيول العربية') };
await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);

// ---------------------------------------------------------------- the chain up to this migration
await load('_whatsapp_button_taps.sql');
await load('_call_duty_credit.sql');
await load('_capture_queue.sql');
await load('_call_capture_queue.sql');
await load('20261012170000_flow_replies.sql');
await load('_manychat_no_whatsapp_followups.sql');
await db.exec(`CREATE OR REPLACE FUNCTION public._link_client_id_of(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(d->'client_link') = 'array' THEN nullif(d->'client_link'->>0, '') ELSE nullif(d->>'client_link', '') END $$`);
for (const suffix of ['_sales_request_close_on_reply.sql', '_broadcast_tags.sql', '_broadcast_groups.sql', '_broadcast_contacts.sql', '_broadcast_missing_list.sql',
  '_broadcast_button_options.sql', '_manychat_watch.sql', '_broadcast_cap.sql', '_broadcast_once.sql']) await load(suffix);
await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS model_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()`);
await load('_call_result_task.sql');
await load('_bot_call_tasks.sql');
await load('_task_exclusions.sql');

// ---------------------------------------------------------------- production pieces outside this chain
// Minimal stand-ins (the columns this migration reads) for the marketing tables
// and the source history, the «تجاهل» list, then the dashboards' latest group.
await db.exec(`
CREATE TABLE IF NOT EXISTS public.app_manychat_ignored (contact_id text PRIMARY KEY, tag_id bigint NOT NULL, tagged_at timestamptz NOT NULL,
  removed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.mos_campaigns (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, project_id uuid, project_ids jsonb DEFAULT '[]');
CREATE TABLE public.mos_campaign_executions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid NOT NULL REFERENCES mos_campaigns,
  platform text, platform_campaign_id text);
CREATE TABLE public.mos_ad_sets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid NOT NULL, name text NOT NULL);
CREATE TABLE public.mos_execution_ads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid NOT NULL REFERENCES mos_campaign_executions,
  ad_set_id uuid, label text, platform_ad_id text, content_id uuid, archived_at timestamptz);
CREATE FUNCTION public.mos_resolve_ad(p_platform_ad_id text)
 RETURNS TABLE(ad_id uuid, ad_name text, ad_set_id uuid, ad_set_name text, execution_id uuid, platform text, platform_campaign_id text, campaign_id uuid,
   campaign_name text, project_id uuid, project_ids jsonb, content_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT a.id, a.label, a.ad_set_id, s.name, a.execution_id, e.platform, e.platform_campaign_id, c.id, c.name,
    COALESCE(c.project_id, NULLIF(c.project_ids->>0, '')::uuid), c.project_ids, a.content_id
  FROM public.mos_execution_ads a JOIN public.mos_campaign_executions e ON e.id = a.execution_id JOIN public.mos_campaigns c ON c.id = e.campaign_id
  LEFT JOIN public.mos_ad_sets s ON s.id = a.ad_set_id WHERE a.platform_ad_id = p_platform_ad_id AND a.archived_at IS NULL LIMIT 1 $f$;
CREATE TABLE public.client_attributions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_record_id uuid NOT NULL, campaign_id uuid REFERENCES mos_campaigns,
  execution_id uuid REFERENCES mos_campaign_executions, ad_id uuid REFERENCES mos_execution_ads, touch_type text NOT NULL DEFAULT 'first', occurred_at timestamptz NOT NULL,
  source text NOT NULL, note text, supersedes_id uuid, created_by_user_id uuid, created_at timestamptz NOT NULL DEFAULT now(), channel text NOT NULL DEFAULT 'paid_ad',
  CONSTRAINT client_attributions_channel_spend_check CHECK (channel <> 'paid_ad' OR campaign_id IS NOT NULL OR execution_id IS NOT NULL OR ad_id IS NOT NULL),
  CONSTRAINT client_attributions_source_check CHECK (source = ANY (ARRAY['lead_form', 'manual', 'import', 'inferred'])),
  CONSTRAINT client_attributions_touch_check CHECK (touch_type = ANY (ARRAY['first', 'last'])));
CREATE VIEW public.client_attributions_effective WITH (security_invoker=true) AS
  SELECT * FROM public.client_attributions a WHERE NOT EXISTS (SELECT 1 FROM public.client_attributions b WHERE b.supersedes_id = a.id);
`);
// The dashboards' helpers (20261016110000), as production.
await db.exec(`CREATE OR REPLACE FUNCTION app_private.sales_reads_all() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION app_private.as_uuid(v text) RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v::uuid END $$`);
await load('_dashboards_show_all.sql');
await load('_ad_leads.sql');
await load('_whatsapp_reply_rules.sql');

// ---------------------------------------------------------------- this migration
await load('_remove_manychat.sql');
// Who gets a new client today: the assignment functions as later migrations left them (that of 20261021120000 whole, the
// rest of those files concern screens this chain does not have).
await load('_next_step_assignee.sql');
const today = (suffix, name) => {
  const sql = readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith(suffix)), 'utf8').replace(/\r/g, '');
  const from = sql.indexOf(`CREATE OR REPLACE FUNCTION app_private.${name}(`);
  const quote = sql.slice(from).match(/\bAS (\$\w*\$)/)?.[1];
  assert.ok(from >= 0 && quote, `${name} in ${suffix}`);
  return sql.slice(from, sql.indexOf(`${quote};`, sql.indexOf(quote, from) + quote.length) + quote.length + 1);
};
await db.exec('CREATE TABLE IF NOT EXISTS public.app_model_grants(model_name text PRIMARY KEY, view_key text)'); // empty: the default keys
for (const [suffix, name] of [['_sales_s7_fixes.sql', 'sales_can_take'], ['_sales_s7_fixes.sql', 'sales_allocate_pick_data'], ['_sales_s7_fixes.sql', 'sales_allocate_pick'],
  ['_sales_s7_recheck1.sql', 'client_kept_by'], ['_sales_s7_recheck1.sql', 'sales_allocate'],
  ['_sales_s7_fixes.sql', 'client_creator_keeps'], ['_sales_s7_recheck1.sql', 'duty_assign_task']]) await db.exec(today(suffix, name));
await db.exec('CREATE TRIGGER ab_app_creator_keeps_client BEFORE INSERT ON public.records FOR EACH ROW EXECUTE FUNCTION app_private.client_creator_keeps()');
await load('_line_owner_customer.sql');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log('ok', name); };
const clientByPhone = async (phone) => scalar(`select app_private.lz_client_by_phone($1)`, [wa(phone)]);
const bookingCalls = async (cid) => (await q(`select r.id, r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1`, [cid]));
const queue = async () => scalar('select count(*)::int from app_capture_queue');
const drainAll = async () => { for (let i = 0; i < 40; i += 1) { if ((await scalar('select app_private.capture_drain_one()')) === 'empty') return; } throw new Error('the queue did not empty'); };
const obligationsOf = async (phone) => q(`select * from app_response_obligations where customer_phone=$1 order by created_at`, [wa(phone)]);
const contactsOf = async (phone) => q(`select * from app_contacts where customer_phone=$1 order by arrived_at, created_at`, [wa(phone)]);
const SHARED = 'app_sales_shared', OWNED = 'app_rep_ahmed';
await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, pairing_enabled, paired_phone, inbound_enabled) values
  ($1,'+966500000099','sales','خط المبيعات','Sales line',true,'+966500000099',true),
  ($2,'+966511112222','sales','خط أحمد','Ahmed line',true,'+966511112222',true),
  ('app_ops','+966500000098','operations','العمليات','Operations',true,'+966500000098',true)`, [SHARED, OWNED]);
await q(`update app_whatsapp_connections set owner_user_id=$1 where session_name=$2`, [U.ahmed, OWNED]);
let seq = 0;
const message = async (device, phone, flow, at, extra = {}) => {
  seq += 1;
  const id = extra.id ?? `${flow === 'out' ? 'true' : 'false'}_${wa(phone)}@c.us_M${seq}`;
  await q(`insert into chat_messages(id, chat_wid, conversation_record_id, device_id, flow, kind, body, from_phone, to_phone, date, send_source, ack, meta) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [id, extra.wid ?? wa(phone) + '@c.us', crypto.randomUUID(), device, flow, extra.kind ?? 'text', extra.body ?? 'رسالة تجريبية', flow === 'in' ? '+' + wa(phone) : null, flow === 'out' ? '+' + wa(phone) : null,
     new Date(at).toISOString(), extra.source ?? null, extra.ack ?? null, JSON.stringify(extra.meta ?? {})]);
  return id;
};
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

await test('a message on a shared sales line only queues; the drain makes the client, the first task and the obligation', async () => {
  await message(SHARED, '0512000001', 'in', ago(30), { body: 'مرحبا' });
  assert.equal(await queue(), 1, 'the trigger only queues');
  assert.equal(await clientByPhone('0512000001'), null, 'nothing else happens in the write');
  await drainAll();
  assert.equal(await queue(), 0);
  const cid = await clientByPhone('0512000001');
  assert.ok(cid, 'the client is found or created');
  const c = await data(cid);
  assert.equal(c.creation_source, 'whatsapp');
  assert.equal(c.phone_number, wa('0512000001'));
  assert.ok((await bookingCalls(cid)).some((t) => typeOf(t) === 'appointment_booking_call'), 'the first task is created');
  const [o] = await obligationsOf('0512000001');
  assert.equal(o.status, 'open');
  assert.equal(o.company_number, 'waha:' + SHARED);
  assert.equal(o.client_id, cid);
  assert.ok(o.due_at, 'it has a deadline');
  assert.equal(o.clock_basis, 'first_message');
  const [k] = await contactsOf('0512000001');
  assert.equal(k.outcome, 'message');
  assert.equal(k.obligation_id, o.id);
  assert.equal(k.source_table, 'chat_messages');
});

await test('one message is one intake: the webhook and the capture use the same event', async () => {
  const id = await message(SHARED, '0512000002', 'in', ago(25));
  // The webhook's own intake runs first with the same key.
  const first = await scalar(`select app_private.sales_intake($1, 'whatsapp', $2)`, ['whatsapp:' + id, JSON.stringify({ phone: wa('0512000002'), at: ago(25) })]);
  await drainAll();
  assert.equal(await clientByPhone('0512000002'), first);
  assert.equal(await scalar(`select count(*)::int from app_sales_interactions where event_key=$1`, ['whatsapp:' + id]), 1);
  assert.equal((await contactsOf('0512000002')).length, 1);
});

await test('later messages join the open obligation; replays are idempotent', async () => {
  const before = (await obligationsOf('0512000001')).length;
  const id = await message(SHARED, '0512000001', 'in', ago(20));
  await drainAll();
  const list = await obligationsOf('0512000001');
  assert.equal(list.length, before);
  assert.equal(list[0].source_ids.length, 2);
  const m = (await q('select * from chat_messages where id=$1', [id]))[0];
  assert.equal(await scalar(`select app_private.capture_line_message(m) from chat_messages m where m.id=$1`, [m.id]), null, 'a contact already logged is not logged twice');
  assert.equal((await contactsOf('0512000001')).length, 2);
});

await test('automation answers nothing: the assistant, bulk and document sends, a failed send', async () => {
  await message(SHARED, '0512000001', 'out', ago(19), { source: 'ai' });
  await message(SHARED, '0512000001', 'out', ago(18.5), { source: 'bulk' });
  await message(SHARED, '0512000001', 'out', ago(18.2), { source: 'document' });
  await message(SHARED, '0512000001', 'out', ago(18), { ack: 'failed', source: 'composer' });
  await drainAll();
  assert.equal((await obligationsOf('0512000001'))[0].status, 'open');
  const outcomes = (await contactsOf('0512000001')).map((k) => k.outcome);
  assert.deepEqual(outcomes, ['message', 'message', 'automated', 'automated', 'automated'], 'a failed send never reached the customer: not a contact');
});

await test('an echo with no source while the assistant job for that chat is running is the assistant, not a person', async () => {
  await message(SHARED, '0512000003', 'in', ago(16));
  await q(`insert into scheduled_whatsapp_jobs(chat_wid, reference, status, created_at) values($1,'ai:1','running',now() - interval '5 minutes')`, [wa('0512000003') + '@c.us']);
  await message(SHARED, '0512000003', 'out', ago(15));
  await drainAll();
  assert.equal((await obligationsOf('0512000003'))[0].status, 'open');
  assert.equal((await contactsOf('0512000003')).at(-1).outcome, 'automated');
});

await test('a person’s reply satisfies the obligation, in time or late, and names who answered', async () => {
  await message(SHARED, '0512000001', 'out', ago(10), { source: 'composer', meta: { sent_by: U.yusuf } });
  await drainAll();
  const [o] = await obligationsOf('0512000001');
  assert.ok(['responded', 'late_responded'].includes(o.status));
  assert.equal(o.resolution, 'human_reply');
  assert.equal(o.responded_by, U.yusuf, 'meta.sent_by is the sender');
  const k = (await contactsOf('0512000001')).at(-1);
  assert.equal(k.outcome, 'reply');
  assert.equal(k.human, true);
  // Typed on the phone: no source and no sender, still a person; the line answers for them.
  await message(SHARED, '0512000002', 'out', ago(9));
  await drainAll();
  const [o2] = await obligationsOf('0512000002');
  assert.ok(['responded', 'late_responded'].includes(o2.status));
  assert.equal(o2.responded_by, null);
  assert.equal(o2.responder_label, 'خط المبيعات');
});

await test('a project a salesperson sends counts as their reply', async () => {
  await message(SHARED, '0512000004', 'in', ago(8));
  await message(SHARED, '0512000004', 'out', ago(7), { source: 'project_send', meta: { sent_by: U.nora } });
  await drainAll();
  assert.equal((await obligationsOf('0512000004'))[0].responded_by, U.nora);
});

await test('a person’s own line, its owner on shift: the client and the obligation are theirs, and the tick never moves it', async () => {
  await message(OWNED, '0512000005', 'in', ago(6));
  await drainAll();
  const cid = await clientByPhone('0512000005');
  assert.equal((await data(cid)).client_owner, U.ahmed);
  const [o] = await obligationsOf('0512000005');
  assert.equal(o.assigned_user_id, U.ahmed);
  await scalar('select app_private.response_tick(now())');
  assert.equal((await obligationsOf('0512000005'))[0].assigned_user_id, U.ahmed, 'the line’s owner keeps the reply');
  assert.equal(await scalar(`select app_private.wa_line_owned($1)`, ['waha:' + OWNED]), true);
  assert.equal(await scalar(`select app_private.wa_line_owned($1)`, ['waha:' + SHARED]), false);
});

await test('a reply collected before the message it answers still answers it', async () => {
  await message(SHARED, '0512000006', 'out', ago(4), { source: 'composer' });
  await drainAll();
  await message(SHARED, '0512000006', 'in', ago(5));
  await drainAll();
  assert.ok(['responded', 'late_responded'].includes((await obligationsOf('0512000006'))[0].status));
});

await test('out of the funnel: groups, reactions, operations, office outreach and unknown lines', async () => {
  await q(`insert into office_outreach_settings(id, device_id) values (1, 'app_outreach') on conflict (id) do update set device_id = excluded.device_id`);
  await q(`insert into app_whatsapp_connections(session_name, expected_phone, purpose, label_ar, label_en, pairing_enabled, paired_phone, inbound_enabled) values
    ('app_outreach','+966500000097','sales','مكاتب','Offices',true,'+966500000097',true)`);
  await message(SHARED, '0512000007', 'in', ago(3), { wid: '120363@g.us' });
  await message('app_ops', '0512000007', 'in', ago(3));
  await message('app_outreach', '0512000007', 'in', ago(3));
  await message('app_unknown', '0512000007', 'in', ago(3));
  assert.equal(await queue(), 0, 'none of these is even queued');
  await message(SHARED, '0512000007', 'in', ago(3), { kind: 'reaction' });
  await drainAll();
  assert.equal((await contactsOf('0512000007')).length, 0, 'a reaction is not a contact');
  assert.equal(await clientByPhone('0512000007'), null);
});

await test('capture off: nothing is created, and a message before capture started is history', async () => {
  await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', false, 'since', null)) where id=$1`, [SALES]);
  await message(SHARED, '0512000008', 'in', ago(2));
  assert.equal(await queue(), 0);
  await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);
  await message(SHARED, '0512000008', 'in', '2025-12-31T10:00:00Z');
  assert.equal(await queue(), 0);
  assert.equal(await clientByPhone('0512000008'), null);
});

await test('with capture on a message from a known client opens no WhatsApp follow-up; with capture off it does', async () => {
  const cid = await clientByPhone('0512000001');
  const follow = async () => (await bookingCalls(cid)).filter((t) => typeOf(t) === 'whatsapp_follow_up').length;
  const before = await follow();
  await message(SHARED, '0512000001', 'in', ago(1.5));
  await drainAll();
  assert.equal(await follow(), before, 'reply tracking handles it');
  await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', false, 'since', null)) where id=$1`, [SALES]);
  await scalar(`select app_private.sales_intake('whatsapp:off-1', 'whatsapp', $1)`, [JSON.stringify({ phone: wa('0512000001'), at: ago(1) })]);
  assert.equal(await follow(), before + 1, 'nothing else would tell anyone');
  await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);
});

await test('a failure never reaches the write: it is an alert, and the item is retried', async () => {
  await q(`alter table app_response_obligations add constraint test_refuse check (customer_phone <> '966512000009') not valid`);
  await message(SHARED, '0512000009', 'in', ago(1.2), { id: 'broken-1' });
  assert.equal(await queue(), 1, 'the message itself is stored and queued');
  assert.equal(await scalar('select app_private.capture_drain_one()'), 'failed');
  assert.equal(await scalar(`select attempts from app_capture_queue where chat_message_id='broken-1'`), 1);
  assert.equal(await scalar(`select count(*)::int from system_alerts where kind='level_zero_capture_failed'`), 1);
  await q(`alter table app_response_obligations drop constraint test_refuse`);
  await drainAll();
  assert.equal(await queue(), 0, 'the retry succeeds');
  assert.equal((await obligationsOf('0512000009')).length, 1);
});

await test('an ad referral: the first customer lists the ad, records the lead and the source history', async () => {
  const AD = '120252392129360732';
  await message(SHARED, '0512000010', 'in', ago(1), { meta: { ad: { ad_id: AD, ad_title: 'Samma G1 Ad3', source_app: 'instagram', resolved: null } } });
  await drainAll();
  const [link] = await q(`select * from app_ad_tags where meta_ad_id=$1`, [AD]);
  assert.equal(link.label, 'Samma G1 Ad3');
  const [lead] = await q(`select * from app_ad_leads where customer_phone=$1`, [wa('0512000010')]);
  assert.equal(lead.ad_tag_id, link.id);
  assert.equal(lead.source, 'whatsapp');
  assert.equal(lead.new_client, true);
  assert.ok(['task_created', 'task_updated'].includes(lead.outcome));
  const cid = await clientByPhone('0512000010');
  assert.equal(lead.client_id, cid);
  assert.equal((await data(cid)).creation_source, 'whatsapp_ad');
  const task = (await bookingCalls(cid)).find((t) => t.data.call_list_badge);
  assert.match(task.data.call_list_badge, /Samma G1 Ad3/);
  // The same ad again within 30 minutes counts once.
  await message(SHARED, '0512000010', 'in', ago(0.5), { meta: { ad: { ad_id: AD, ad_title: 'Samma G1 Ad3' } } });
  await drainAll();
  assert.equal(await scalar(`select count(*)::int from app_ad_leads where customer_phone=$1`, [wa('0512000010')]), 1);
});

await test('an ad switched off stops its leads; capture off still records the lead, without a task; a test number gets no task', async () => {
  const AD = '120252392129360799';
  await q(`insert into app_ad_tags(workspace_id, meta_ad_id, label, active) values($1,$2,'Off',false)`, [SALES, AD]);
  await message(SHARED, '0512000011', 'in', ago(0.4), { meta: { ad: { ad_id: AD } } });
  await drainAll();
  assert.equal(await scalar(`select count(*)::int from app_ad_leads where customer_phone=$1`, [wa('0512000011')]), 0);
  await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', false, 'since', null)) where id=$1`, [SALES]);
  await message(SHARED, '0512000012', 'in', ago(0.3), { meta: { ad: { ad_id: '120252392129360798', ad_title: 'New' } } });
  assert.equal(await queue(), 1, 'an ad referral is queued even with capture off');
  await drainAll();
  assert.equal((await q(`select outcome from app_ad_leads where customer_phone=$1`, [wa('0512000012')]))[0].outcome, 'capture_off');
  await q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);
  await q(`insert into app_task_exclusions(phone) values($1) on conflict do nothing`, [wa('0512000013')]);
  await message(SHARED, '0512000013', 'in', ago(0.2), { meta: { ad: { ad_id: '120252392129360797' } } });
  await drainAll();
  assert.equal((await q(`select outcome from app_ad_leads where customer_phone=$1`, [wa('0512000013')]))[0].outcome, 'test_number');
});

await test('nothing is left that names ManyChat', async () => {
  assert.equal(await scalar(`select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and (p.proname ~* 'manychat|broadcast' or p.prosrc ~* 'manychat|app_broadcast')`), 0);
  assert.equal(await scalar(`select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private') and c.relkind='r' and c.relname ~* 'manychat|broadcast|bot_call'`), 0);
  assert.equal(await scalar(`select count(*)::int from pg_trigger t join pg_proc p on p.oid=t.tgfoid where p.proname ~ '^mc_' or t.tgname ~* 'manychat'`), 0);
});

// Saad's rule of 13 Dec 2026 for a new client on a person's own line: the line's owner keeps the client, makes the first
// call and gets the reply. Off shift, the deadlines of the call and of the reply count from the owner's next shift. On leave, the client
// is still the owner's; the cover, or without one the person on duty, gets the first call and the reply.
await test('a person’s own line: its owner keeps the new client, on shift, off shift and on leave', async () => {
  const name = Object.fromEntries(Object.entries(U).map(([who, id]) => [id, who]));
  const AD = '120252392129360732';
  const capture = (on) => q(`update app_workspaces set settings = jsonb_set(settings, '{capture}', $2::jsonb) where id=$1`, [SALES, JSON.stringify({ enabled: on, since: on ? '2026-01-01T00:00:00Z' : null })]);
  // The webhook's own call (api/_lib/chatIngest.ts): it usually asks for the client before the queue runs.
  const webhook = async (id, phone, ad) => {
    await db.exec('SET ROLE service_role');
    try { await q('select public.app_sales_intake($1,$2,$3)', ['whatsapp:' + id, ad ? 'whatsapp_ad' : 'whatsapp', JSON.stringify({ ...(ad ? { ad_id: ad } : {}), phone: wa(phone), at: ago(6) })]); } finally { await reset(); }
  };
  // Nora is on leave on two evenings: Ahmed covers the first (Yusuf is on duty too), nobody the second (Yusuf alone).
  await as(U.manager);
  await cover('absence_save', { user_id: U.nora, starts_at: riyadh('2026-12-17T00:00'), ends_at: riyadh('2026-12-18T00:00'), cover_user_id: U.ahmed });
  await cover('absence_save', { user_id: U.nora, starts_at: riyadh('2026-12-20T00:00'), ends_at: riyadh('2026-12-21T00:00') });
  await reset();
  // The minutes each takes are the company's own setting; the reply's is changed here, so a fixed 5 cannot pass.
  await q(`update app_service_rules set target_minutes = 7 where workspace_id=$1 and key='official_whatsapp_reply'`, [SALES]);
  const target = Object.fromEntries((await q('select key, target_minutes from app_service_rules where workspace_id=$1', [SALES])).map((r) => [r.key, r.target_minutes]));
  assert.equal(target.official_whatsapp_reply, 7);
  assert.ok(target.new_lead_first_call > 0, 'the first call has a target');
  const CASES = [
    { line: 'ahmed', when: '2026-12-14T18:00', say: 'off shift', call: 'ahmed', opens: '2026-12-15T08:00' }, // his next shift
    { line: 'nora', when: '2026-12-15T18:00', say: 'on shift', call: 'nora' },
    { line: 'nora', when: '2026-12-16T10:30', say: 'off shift', call: 'nora', opens: '2026-12-16T16:00' }, // hers, the same day
    { line: 'nora', when: '2026-12-17T18:00', say: 'on leave, Ahmed covers', call: 'ahmed' },
    { line: 'nora', when: '2026-12-20T18:00', say: 'on leave, no cover', call: 'yusuf' },
  ];
  const wrong = [];
  let n = 20, cases = 0;
  for (const { line, when, say, call, opens } of CASES) {
    for (const way of ['the queue alone', 'the webhook, then the queue', 'the webhook, capture off', 'an ad, capture off, the queue, then the webhook']) {
      at(when);
      n += 1;
      cases += 1;
      const phone = `05120000${n}`, ad = way.startsWith('an ad') ? AD : null;
      await capture(!way.includes('capture off'));
      await q('update app_whatsapp_connections set owner_user_id=$1 where session_name=$2', [U[line], OWNED]);
      const id = await message(OWNED, phone, 'in', ago(6), ad ? { meta: { ad: { ad_id: ad, ad_title: 'Synthetic ad', resolved: null } } } : {});
      if (way.startsWith('the webhook')) await webhook(id, phone, ad);
      await drainAll();
      if (ad) await webhook(id, phone, ad);
      const cid = await clientByPhone(phone);
      assert.ok(cid, `${way}: the client exists`);
      const task = (await tasksOf(cid))[0]?.data, [reply] = await obligationsOf(phone), bad = [];
      const is = (what, id, person) => { if (id !== U[person]) bad.push(`${what} went to ${name[id] ?? 'nobody'}, not ${person}`); };
      is('the client', (await data(cid)).client_owner, line);
      is('the first call', task?.sales_rep, call);
      if (!way.includes('capture off')) is('the reply', reply?.assigned_user_id, call);
      const due = (what, value, minutes) => { const want = iso(Date.parse(riyadh(opens)) + minutes * 60_000); if (iso(value) !== want) bad.push(`${what} is due ${iso(value)}, not ${want}`); };
      if (opens) due('the first call', task?.service_due_at, target.new_lead_first_call);
      if (opens && !way.includes('capture off')) due('the reply', reply?.due_at, target.official_whatsapp_reply);
      if (bad.length) wrong.push(`${line}'s line, ${say} (${way}): ${bad.join(', ')}`);
    }
  }
  await capture(true);
  assert.deepEqual(wrong, [], `a new client on a salesperson's own WhatsApp line (${wrong.length} of ${cases} cases wrong): ${wrong.join('; ')}`);
});

console.log(`${passed} checks passed`);
