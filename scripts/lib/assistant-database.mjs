// A throwaway PGlite database with the real Sales, access, Level Zero and assistant
// migrations, for testing what the assistant's settings bind. Synthetic data only: no
// environment files, remote database or provider calls.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

const MIGRATIONS = 'supabase/migrations/';
const CHAIN = [
  '_sales_operating_model.sql', '_inventory_commercial.sql', '_whatsapp_connection_structure.sql', '_whatsapp_project_agent.sql', '_sales_process_stages.sql',
  '_reservation_documents.sql', '_reservation_entry_controls.sql', '_manychat_read_mirror.sql', '_manychat_client_links.sql', '_manychat_replies.sql',
  '_manychat_inbox.sql', '_manychat_automatic_links.sql', '_manychat_inbox_previews.sql', '_manychat_cloud_collector.sql', '_workspaces_access.sql',
  '_manychat_notifications.sql', '_sales_inventory_access.sql', '_retire_legacy_access.sql', '_level_zero_coverage.sql', '_level_zero_response.sql',
  '_level_zero_next_action.sql', '_level_zero_journey.sql', '_sales_remove_offers_and_payment_followup.sql', '_sales_schedules_service_rules.sql',
  '_sales_duty_roster.sql', '_assistant_settings.sql', '_whatsapp_line_state.sql', '_assistant_waits_for_line.sql', '_whatsapp_broadcasts_flows.sql', '_transcription_lane.sql', '_assistant_rules.sql', '_assistant_rules_fixes.sql', '_assistant_stop_handover_checks.sql',
  '_assistant_own_turn_client_version.sql', '_assistant_client_meaning_check.sql', '_assistant_context_media_kind.sql', '_assistant_save_where.sql', '_assistant_opt_out_everywhere.sql', '_assistant_cap_handover_ack.sql', '_assistant_pause_per_line.sql',
  '_wa_agent_settings_simple.sql',
];

const FOUNDATION = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA app_private; CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA public, auth, app_private TO authenticated, service_role;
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
CREATE TABLE public.files(id uuid PRIMARY KEY, mime_type text, record_id uuid, uploaded_by_user_id uuid, storage_path text, storage_bucket text DEFAULT 'wassel-files', status text DEFAULT 'active', original_name text);
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text, metadata jsonb);
CREATE TABLE public.wassel_documents(file_id uuid, content_json jsonb);
CREATE TABLE public.document_templates(id uuid, file_id uuid, model_id uuid, is_active boolean, template_key text);
CREATE TABLE public.chat_messages(id text PRIMARY KEY, device_id text, chat_wid text, conversation_record_id uuid, flow text, kind text DEFAULT 'text', body text, transcript text, transcript_lang text, transcript_status text,
  media_caption text, date timestamptz DEFAULT now(), created_at timestamptz DEFAULT now(), send_source text, ack text);
CREATE FUNCTION public.app_company_profile_public() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"display_name_ar":"شركة الاختبار","display_name_en":"Test Developer"}'::jsonb $$;
CREATE FUNCTION app_private.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL, p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO records(id, model_id, data, created_by_user_id) VALUES (p_id, p_model_id, p_data, p_created_by)
  ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now();
  RETURN p_id;
END $$;
`;

const load = async (db, suffix, root) => {
  const name = readdirSync(root + MIGRATIONS).find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  const sql = readFileSync(root + MIGRATIONS + name, 'utf8');
  try { await db.exec(sql); } catch (error) {
    throw new Error(`${suffix}: ${error.message} ${error.where ?? ''} ${error.position ? sql.slice(Math.max(0, error.position - 200), Number(error.position) + 100) : ''}`, { cause: error });
  }
};

/**
 * The sales request task the handover uses. It arrives in a migration this chain leaves
 * out (it needs tables a later one removed), so it comes from the catalogue file here.
 */
async function addSalesRequest(db, root) {
  const type = JSON.parse(readFileSync(root + 'config/sales-catalog.json', 'utf8')).followup_types.find((t) => t.type === 'sales_request');
  await db.query(`UPDATE app_sales_policy SET catalog=jsonb_set(catalog,'{followup_types}',catalog->'followup_types'||$1::jsonb)`, [JSON.stringify([type])]);
  await db.exec(`INSERT INTO app_task_types(workspace_id,key,name_en,name_ar,kind,duration_value,duration_unit,sort)
      SELECT workspace_id,'sales_request','Sales request','طلب موظف مبيعات',kind,duration_value,duration_unit,sort FROM app_task_types WHERE key='whatsapp_follow_up';
    INSERT INTO app_task_type_roles(task_type_id,role_id)
      SELECT n.id,r.role_id FROM app_task_types n JOIN app_task_types o ON o.workspace_id=n.workspace_id AND o.key='whatsapp_follow_up'
      JOIN app_task_type_roles r ON r.task_type_id=o.id WHERE n.key='sales_request';`);
}

export const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const PEOPLE = { owner: uuid(1), manager: uuid(2), agent: uuid(3), other: uuid(4) };

/** A database at the end of the chain above, with people in their roles and one approved project's worth of rows. */
export async function bootAssistantDatabase(root = './') {
  const db = new PGlite();
  await db.exec(FOUNDATION);
  await db.exec(`INSERT INTO profiles VALUES ('${uuid(100)}', false);`);
  for (const [name, id] of Object.entries(PEOPLE)) {
    await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
  }
  for (const suffix of CHAIN) {
    if (suffix === '_inventory_commercial.sql') {
      await db.exec(`INSERT INTO models(name) VALUES('appointments'),('visits'),('offer_prices'),('reservations'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects')`);
      await db.exec(`INSERT INTO models(name, schema) VALUES
        ('clients','{"sections":[{"id":"s","fields":[{"id":"stage","name":"client_stage","options":[]},{"id":"status","name":"client_status","options":[]}]}]}'),
        ('followups','{"sections":[{"id":"s","fields":[{"id":"result","name":"call_result","options":[{"id":"o1","value":"no_answer"}]},{"id":"type","name":"followup_type","options":[]}]}]}'),
        ('financing','{"sections":[{"id":"s","fields":[{"id":"fs","name":"financing_status","options":[{"id":"f1","value":"documents_required"},{"id":"f2","value":"completed"}]}]}]}'),
        ('units','{"sections":[{"id":"main","fields":[{"id":"status","name":"unit_status","type":"dropdown","options":[]}]}]}')`);
    }
    if (suffix === '_assistant_settings.sql') await addSalesRequest(db, root);
    await load(db, suffix, root);
    if (suffix === '_workspaces_access.sql') await db.exec(`INSERT INTO app_system_owners(user_id) VALUES('${PEOPLE.owner}')`);
  }
  return db;
}

/** The assistant's database as a company runs it today: the chain above, then the line rules and every later assistant migration, up to the file `upTo` when a test is about an earlier one. */
export async function bootAssistantLatestDatabase(root = './', upTo = '9') {
  const db = await bootAssistantDatabase(root);
  // As the scenario lab boots it (scripts/ai-lab/scenarios.mjs): the shared chain, then the line rules and every v2 migration.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS public.app_project_payment_plans (project_id uuid PRIMARY KEY, plans jsonb NOT NULL DEFAULT '[]', updated_at timestamptz DEFAULT now(), updated_by uuid);
    CREATE TABLE IF NOT EXISTS public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, name text NOT NULL, phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.app_project_messages (project_id uuid PRIMARY KEY, body_ar text, body_en text, file_ids uuid[] NOT NULL DEFAULT '{}', source text, updated_at timestamptz DEFAULT now(), updated_by uuid);
    ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reference text, ADD COLUMN IF NOT EXISTS media_file_id text, ADD COLUMN IF NOT EXISTS from_phone text;
    CREATE TABLE IF NOT EXISTS public.chat_message_projects (message_wid text PRIMARY KEY, chat_wid text NOT NULL, project_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS public.client_project_interest (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL, project_id uuid NOT NULL, source text NOT NULL, score integer, chat_wid text, suggestion_id uuid,
      detected_at timestamptz NOT NULL DEFAULT now(), portal_done_at timestamptz, portal_result jsonb, officer_done_at timestamptz, officer_result jsonb);
    CREATE TABLE IF NOT EXISTS public.app_site_leads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid, data jsonb);
    CREATE TABLE IF NOT EXISTS public.file_links (file_id uuid NOT NULL, record_id uuid NOT NULL);
    CREATE TABLE IF NOT EXISTS public.app_project_type_plans (project_id uuid NOT NULL, unit_model text NOT NULL, file_id uuid NOT NULL, updated_at timestamptz DEFAULT now(), updated_by uuid, PRIMARY KEY (project_id, unit_model));
    ALTER TABLE public.files ADD COLUMN IF NOT EXISTS primary_category text, ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS size_bytes bigint;
    CREATE OR REPLACE FUNCTION app_private.call_task_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $f$ SELECT ARRAY['appointment_booking_call','follow_up_call_after_visit','evening_intro_call','promised_answer','no_show_recovery_call',
      'missed_call_callback','appointment_confirmation_call','same_day_appointment_confirmation'] $f$;
    CREATE SCHEMA IF NOT EXISTS vault; CREATE TABLE IF NOT EXISTS vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
    CREATE SCHEMA IF NOT EXISTS net;
    CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
    CREATE OR REPLACE FUNCTION app_private.pm_property_contact(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    ALTER TABLE app_whatsapp_connections ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'waha', ADD COLUMN IF NOT EXISTS owner_user_id uuid;`);
  // Who reads a record by a model grant: the list, its two functions and the policy, word for word from their migration,
  // whose other half (the Builder, saving) this small database does not have.
  const grants = readFileSync(root + MIGRATIONS + '20261102100100_model_grants.sql', 'utf8').replaceAll('\r\n', '\n');
  const part = (from, to) => { const i = grants.indexOf(from), j = grants.indexOf(to, i); if (i < 0 || j < 0) throw new Error(`model grants: ${from} not found`); return grants.slice(i, j + to.length); };
  await db.exec(['SET check_function_bodies = off;',
    "CREATE OR REPLACE FUNCTION app_private.as_uuid(v text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$ SELECT CASE WHEN v ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN v::uuid END $f$;", part('CREATE TABLE public.app_model_grants (', 'USING (true);').replace(' REFERENCES public.app_workspace_kinds(kind)', ''), part('CREATE FUNCTION app_private.record_allowed(', 'TO authenticated, service_role;'),
    part('CREATE FUNCTION app_private.readable_models(', 'created_by_user_id)));'), "INSERT INTO public.app_model_grants(model_name, workspace_kind, view_key, edit_key, client_field, sales_flow) VALUES ('chats', 'sales', 'conversations.view', 'conversations.send', 'client_link', true);",
    'RESET check_function_bodies;'].join('\n'));
  const EXTRA = ['_wa_agent_tick.sql', '_whatsapp_line_orders.sql', '_whatsapp_phone_reminder.sql', '_whatsapp_line_failure_kind.sql', '_whatsapp_line_restrictions.sql', '_whatsapp_agent_block_reasons.sql', '_reservation_requests.sql', '_assistant_linked_people.sql'];
  for (const name of readdirSync(root + MIGRATIONS).sort()) {
    if (name > upTo) break;
    if (!(EXTRA.some((s) => name.endsWith(s)) || (name >= '20261209300000' && /_wa_agent_/.test(name) && !name.endsWith('_wa_agent_settings_simple.sql')))) continue;
    if (name.endsWith('_assistant_linked_people.sql')) {
      // Its other half is Sales' (the client's page, who may read the chat): only the list and the two questions it asks.
      const people = readFileSync(root + MIGRATIONS + '20261216125000_client_people.sql', 'utf8').replaceAll('\r\n', '\n');
      const cut = (from, to) => { const i = people.indexOf(from), j = people.indexOf(to, i); if (i < 0 || j < 0) throw new Error(`client people: ${from} not found`); return people.slice(i, j + to.length); };
      await db.exec([cut('CREATE TABLE public.app_client_people (', '\n);'), cut('CREATE FUNCTION app_private.linked_person_only(', '\n$$;'), cut('CREATE FUNCTION app_private.chat_number(', '\n$$;'),
        // Who may open a relative's chat is Sales' reading of lines and scopes: here nobody, so the other ways in are tested
        // alone. scripts/test-assistant-linked-people-database.mjs checks it on every migration.
        "CREATE FUNCTION app_private.linked_chats_visible() RETURNS text[] LANGUAGE sql STABLE AS $f$ SELECT '{}'::text[] $f$;"].join('\n'));
    }
    await db.exec(readFileSync(root + MIGRATIONS + name, 'utf8'));
    // This one is older than three the chain above already ran, and writes wa_agent_block afresh: their changes to
    // that function go on again, in order, as a company got them. Without them a stopped customer is not blocked.
    if (name.endsWith('_whatsapp_agent_block_reasons.sql')) for (const later of ['_assistant_opt_out_everywhere.sql', '_assistant_cap_handover_ack.sql', '_assistant_pause_per_line.sql']) {
      const sql = readFileSync(root + MIGRATIONS + readdirSync(root + MIGRATIONS).find((n) => n.endsWith(later)), 'utf8');
      for (const patch of sql.match(/SELECT pg_temp\.fn_patch\('app_private\.wa_agent_block\([\s\S]*?\$p\$\);/g)) await db.exec(patch);
    }
  }
  return db;
}
