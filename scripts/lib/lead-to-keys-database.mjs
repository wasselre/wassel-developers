// A throwaway PGlite database with the real chain from the sales model through reservations,
// signing, deals, collections and the manager board, for the "from lead to keys" checks
// (scripts/test-lead-to-keys-database.mjs). Same chain and stand-ins as the broker and collection
// checks, then the later migrations those leave out. Synthetic data only: no environment files,
// remote database or provider calls.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

const FOUNDATION = `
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
`;

export const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** The people: owner, sales manager, customer service, two agents, a team lead and someone outside Sales. */
export const U = { owner: uuid(1), manager: uuid(2), service: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6), lead: uuid(7), collector: uuid(8) };

const migrationText = (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  return readFileSync('supabase/migrations/' + name, 'utf8');
};

/** Loads one migration by the end of its file name; a failure stops the run with where it failed. */
export async function load(db, suffix) {
  const sql = migrationText(suffix);
  try { await db.exec(sql); }
  catch (e) {
    throw new Error(`MIGRATION FAILED: ${suffix}: ${e.message} ${e.where ?? ''} ${e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''}`, { cause: e });
  }
}

/**
 * The database at the end of the chain this feature builds on: everything the broker and collection
 * checks load, the deals permission, the manager board and the unit edit guard. Returns the database;
 * this feature's own migrations are loaded by the caller, so a check can also run without them.
 */
export async function bootLeadToKeys() {
  const db = new PGlite();
  await db.exec(FOUNDATION);
  await db.exec(`INSERT INTO profiles VALUES ('${uuid(100)}', false);`);
  for (const [name, id] of Object.entries(U)) {
    await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
  }
  const L = (suffix) => load(db, suffix);
  await L('_sales_operating_model.sql');
  await db.exec(`INSERT INTO models(name) VALUES('appointments'),('visits'),('offer_prices'),('reservations'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects')`);
  await db.exec(`INSERT INTO models(name, schema) VALUES
    ('clients','{"sections":[{"id":"s","fields":[{"id":"stage","name":"client_stage","options":[]},{"id":"status","name":"client_status","options":[]}]}]}'),
    ('followups','{"sections":[{"id":"s","fields":[{"id":"result","name":"call_result","options":[{"id":"o1","value":"no_answer"}]},{"id":"type","name":"followup_type","options":[]}]}]}'),
    ('financing','{"sections":[{"id":"s","fields":[{"id":"fs","name":"financing_status","options":[{"id":"f1","value":"documents_required"},{"id":"f2","value":"completed"}]}]}]}'),
    ('units','{"sections":[{"id":"main","fields":[{"id":"status","name":"unit_status","type":"dropdown","options":[]}]}]}')`);
  await L('_inventory_commercial.sql');
  for (const s of ['_whatsapp_connection_structure.sql', '_sales_process_stages.sql', '_reservation_documents.sql',
    '_reservation_entry_controls.sql', '_manychat_read_mirror.sql', '_manychat_client_links.sql', '_manychat_replies.sql',
    '_manychat_inbox.sql', '_manychat_automatic_links.sql', '_manychat_inbox_previews.sql', '_manychat_cloud_collector.sql',
    '_workspaces_access.sql']) await L(s);
  await db.exec(`INSERT INTO app_system_owners(user_id) VALUES('${U.owner}')`);
  for (const s of ['_manychat_notifications.sql', '_sales_inventory_access.sql', '_retire_legacy_access.sql',
    '_level_zero_coverage.sql', '_level_zero_response.sql', '_level_zero_next_action.sql',
    '_level_zero_journey.sql', '_level_zero_monitoring.sql']) await L(s);
  await db.exec(`CREATE OR REPLACE TRIGGER zz_alk_capture_call AFTER INSERT OR UPDATE OF status ON public.call_logs FOR EACH ROW
    WHEN (pg_catalog.current_setting('app.maqsam_import', true) IS DISTINCT FROM 'client_link_only') EXECUTE FUNCTION app_private.capture_call_log()`);
  for (const s of ['_maqsam_incoming_alerts.sql', '_maqsam_voice_receiving.sql', '_sales_remove_offers_and_payment_followup.sql',
    '_sales_schedules_service_rules.sql', '_sales_duty_roster.sql']) await L(s);
  await db.exec(`INSERT INTO records(model_id, data) SELECT m.id, jsonb_build_object('project_name', n) FROM models m,
    unnest(ARRAY['Synthetic oasis','Synthetic oasis 58','Synthetic calm','Synthetic homes']) n WHERE m.name = 'all_projects'`);
  await db.exec(`INSERT INTO app_manychat_reply_settings(account_id, requests_enabled, worker_enabled) VALUES ('1569714', true, true)
    ON CONFLICT (account_id) DO UPDATE SET requests_enabled = true, worker_enabled = true`);
  for (const s of ['_sales_settings_into_workspace.sql', '_manychat_signals.sql', '_go_live_task_scope.sql']) await L(s);
  await L('_whatsapp_button_taps.sql');
  await L('_call_duty_credit.sql');
  await L('_capture_queue.sql');
  await L('_call_capture_queue.sql');
  await L('20261012170000_flow_replies.sql');
  await L('_manychat_no_whatsapp_followups.sql');
  await db.exec(`CREATE OR REPLACE FUNCTION public._link_client_id_of(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN jsonb_typeof(d->'client_link') = 'array' THEN nullif(d->'client_link'->>0, '') ELSE nullif(d->>'client_link', '') END $$`);
  for (const s of ['_sales_request_close_on_reply.sql', '_broadcast_tags.sql', '_broadcast_groups.sql',
    '_broadcast_contacts.sql', '_broadcast_missing_list.sql', '_broadcast_button_options.sql',
    '_manychat_watch.sql', '_broadcast_cap.sql', '_broadcast_once.sql']) await L(s);
  await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS model_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()`);
  await L('_call_result_task.sql');
  await L('_bot_call_tasks.sql');
  for (const s of ['_sales_auto_ids.sql', '_call_result_retire.sql', '_callback_correction.sql', '_booking_completes_task.sql']) await L(s);
  await L('_same_day_no_confirmation_call.sql');
  await L('_appointment_noshow_next_day.sql');
  await L('_appointment_date_offset.sql');
  await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS original_name text, ADD COLUMN IF NOT EXISTS size_bytes bigint, ADD COLUMN IF NOT EXISTS kind text`);
  await L('_reservation_signing.sql');
  await L('_reservation_open_without_code.sql');
  await L('_deals.sql');
  await db.exec(`CREATE OR REPLACE FUNCTION public.try_timestamptz(p text) RETURNS timestamptz LANGUAGE plpgsql STABLE AS $f$
    BEGIN RETURN p::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN NULL; END $f$`);
  for (const s of ['_sales_read_all_fast.sql', '_sales_read_scoped_fallback.sql', '_sales_read_scope_once.sql', '_callback_own_call.sql', '_sales_scope_latest_result.sql']) await L(s);
  // Deals get their own permission (20261102100200), and the one patch 20261102100300 makes to
  // inventory_action (that file also patches tables this chain does not have), as it is there.
  await L('_deals_permission.sql');
  await db.exec(fnPatchFrom('_feature_permissions.sql', 'app_private.inventory_action(text,uuid,uuid,jsonb)'));
  await L('_brokers_commissions.sql');
  await L('_instalments_collections.sql');
  await L('_collection_reminders.sql');
  await L('_record_history.sql');
  // Helpers from migrations this chain stops before (their files need tables it leaves out), as there.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS public.app_ignored_test(id uuid PRIMARY KEY);
    CREATE FUNCTION app_private.ts_or(v text, fallback timestamptz) RETURNS timestamptz
    LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
    AS $$ SELECT CASE WHEN v ~ '^\\d{4}-\\d{2}-\\d{2}' THEN v::timestamptz ELSE fallback END $$;
    CREATE FUNCTION app_private.dashboard_ignored_clients() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.app_ignored_test $$;
    CREATE FUNCTION app_private.dashboard_ignored(p_client uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.app_ignored_test WHERE id = p_client) $$;
    CREATE FUNCTION app_private.chat_target(p_obligation uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;`);
  for (const s of ['_sales_board_access.sql', '_sales_board_report_people.sql', '_sales_board_alarms.sql', '_sales_board_reads.sql']) await L(s);
  await L('_schedule_ops_tick.sql');
  await L('_unit_edit_guard.sql');
  return db;
}

/** Only the fn_patch helper and the patches of one function from a migration, applied as that migration applies them. */
function fnPatchFrom(suffix, signature) {
  const sql = migrationText(suffix);
  const helper = sql.match(/CREATE OR REPLACE FUNCTION pg_temp\.fn_patch[\s\S]*?END \$\$;/);
  if (!helper) throw new Error(`${suffix} has no fn_patch helper`);
  const calls = [...sql.matchAll(/SELECT pg_temp\.fn_patch\('([^']+)',[\s\S]*?\);\n/g)].filter((m) => m[1] === signature).map((m) => m[0]);
  if (!calls.length) throw new Error(`${suffix} does not patch ${signature}`);
  return `${helper[0]}\n${calls.join('\n')}`;
}

/** Every migration of this feature, in order. */
export const FEATURE = ['20261103300000_reservation_one_winner.sql', '20261103300100_deal_evidence.sql', '20261103300200_collections_exact.sql',
  '20261103300300_reminders_tick_only.sql', '20261103300400_board_rows.sql', '20261103300500_reservation_requests.sql'];

/** Everything between the lead-to-keys feature and a cancelled deal's money: the broker review's chain and the commission timing. */
export async function loadBeforeMoney(db) {
  // What the broker review's chain reads (as in test-broker-campaigns-database.mjs).
  const foundation = readFileSync('supabase/migrations/20261005154822_foundation_02.sql', 'utf8');
  for (const t of ['file_links', 'tracked_links', 'tracked_link_events']) await db.exec(new RegExp(`CREATE TABLE IF NOT EXISTS public\\."${t}" \\([\\s\\S]*?\\n\\);`).exec(foundation)[0]);
  await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS document_type text, ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS archived_at timestamptz, ADD COLUMN IF NOT EXISTS confidentiality text NOT NULL DEFAULT 'internal', ADD COLUMN IF NOT EXISTS usage_rights text,
    ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'user_upload', ADD COLUMN IF NOT EXISTS primary_category text, ADD COLUMN IF NOT EXISTS width_px integer,
    ADD COLUMN IF NOT EXISTS height_px integer, ADD COLUMN IF NOT EXISTS duration_seconds numeric, ADD COLUMN IF NOT EXISTS checksum_sha256 text, ADD COLUMN IF NOT EXISTS content_etag text;
    CREATE TABLE IF NOT EXISTS public.districts(id uuid PRIMARY KEY, name_ar text, name_en text, display_name text, city_name_ar text, city_name_en text);`);
  for (const s of ['_tracked_links.sql', '_broker_portal_access.sql', '_broker_review.sql']) await load(db, s);
  // «Not interested» (20261213200000) also changes client_interest_detect_links, which the chain above does not have.
  const links = readdirSync('supabase/migrations').map((file) => /CREATE OR REPLACE FUNCTION public\.client_interest_detect_links[\s\S]*?\n\$function\$;?/.exec(readFileSync('supabase/migrations/' + file, 'utf8'))?.[0]).filter(Boolean);
  await db.exec(links[links.length - 1]);
  for (const s of ['_not_interested_lost.sql', '_commission_timing.sql']) await load(db, s);
}
