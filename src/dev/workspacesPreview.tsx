/**
 * Local preview of the Workspaces settings. Runs the real access, Sales and
 * Level Zero migrations in an in-browser PGlite database with synthetic
 * people, so every screen (including the Sales outcomes editor and timings)
 * talks to the actual RPCs and guards. Nothing leaves the browser.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { PGlite } from '@electric-sql/pglite';
import { useAppStore } from '@/stores/appStore';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { installNextActionPreviewRpc } from '@/lib/levelZero/nextAction';
import { useAccessStore } from '@/lib/access/useAccess';
import WorkspacesSettings from '@/pages/Settings/Workspaces/WorkspacesSettings';
import migration from '../../supabase/migrations/20261008120000_workspaces_access.sql?raw';
import coverageMigration from '../../supabase/migrations/20261010005256_level_zero_coverage.sql?raw';
import salesModel from '../../supabase/migrations/20261005211355_sales_operating_model.sql?raw';
import salesStages from '../../supabase/migrations/20261007101311_sales_process_stages.sql?raw';
import waStructure from '../../supabase/migrations/20261006084359_whatsapp_connection_structure.sql?raw';
import mcMirror from '../../supabase/migrations/20261007145622_manychat_read_mirror.sql?raw';
import mcLinks from '../../supabase/migrations/20261007154008_manychat_client_links.sql?raw';
import mcReplies from '../../supabase/migrations/20261007160012_manychat_replies.sql?raw';
import mcInbox from '../../supabase/migrations/20261007165234_manychat_inbox.sql?raw';
import mcAutoLinks from '../../supabase/migrations/20261007172251_manychat_automatic_links.sql?raw';
import mcPreviews from '../../supabase/migrations/20261008064741_manychat_inbox_previews.sql?raw';
import mcCollector from '../../supabase/migrations/20261008101611_manychat_cloud_collector.sql?raw';
import mcNotifications from '../../supabase/migrations/20261008120148_manychat_notifications.sql?raw';
import salesAccess from '../../supabase/migrations/20261008150000_sales_inventory_access.sql?raw';
import retireLegacy from '../../supabase/migrations/20261008160000_retire_legacy_access.sql?raw';
import responseMigration from '../../supabase/migrations/20261010011140_level_zero_response.sql?raw';
import nextActionMigration from '../../supabase/migrations/20261010014300_level_zero_next_action.sql?raw';
import journeyMigration from '../../supabase/migrations/20261010023419_level_zero_journey.sql?raw';
import monitoringMigration from '../../supabase/migrations/20261010033907_level_zero_monitoring.sql?raw';
import cleanupMigration from '../../supabase/migrations/20261010200000_sales_remove_offers_and_payment_followup.sql?raw';
import rulesMigration from '../../supabase/migrations/20261010200100_sales_schedules_service_rules.sql?raw';
import dutyMigration from '../../supabase/migrations/20261010200200_sales_duty_roster.sql?raw';
import routingMigration from '../../supabase/migrations/20261011090000_sales_settings_into_workspace.sql?raw';
// Vite pre-bundling hides PGlite's own assets, so hand them over explicitly.
import wasmUrl from '../../node_modules/@electric-sql/pglite/dist/pglite.wasm?url';
import dataUrl from '../../node_modules/@electric-sql/pglite/dist/pglite.data?url';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PEOPLE: Array<[number, string, string, boolean]> = [
  [1, 'Owner · sample', 'المالك · نموذج', true], [2, 'Mona · sample', 'منى · نموذج', false], [3, 'Fahad · sample', 'فهد · نموذج', false],
  [4, 'Lama · sample', 'لمى · نموذج', false], [5, 'Saad · sample', 'سعد · نموذج', false], [6, 'Hind · sample', 'هند · نموذج', false],
  [7, 'Nora · sample', 'نورة · نموذج', false], [8, 'Bader · sample', 'بدر · نموذج', false], [9, 'Amal · sample', 'أمل · نموذج', false],
  [10, 'Rami · sample', 'رامي · نموذج', false], [12, 'Nour · sample', 'نور · نموذج', false],
];

async function boot() {
  const [wasmModule, fsBundle] = await Promise.all([WebAssembly.compileStreaming(fetch(wasmUrl)), fetch(dataUrl).then((r) => r.blob())]);
  const db = new PGlite({ wasmModule, fsBundle });
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA app_private;
    GRANT USAGE ON SCHEMA public, auth, app_private TO authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
    CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL, name_en text NOT NULL, email text NOT NULL UNIQUE,
      auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles, preferred_language text);
    CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
    CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    -- Foundation tables the Sales and Level Zero migrations build on (shapes as in production).
    CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, schema jsonb NOT NULL DEFAULT '{"sections":[]}');
    CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), created_by_user_id uuid, version int DEFAULT 1);
    ALTER TABLE records ENABLE ROW LEVEL SECURITY; ALTER TABLE models ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON records, models, users, profiles TO authenticated;
    CREATE FUNCTION public.ksa_phone_canon(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
      SELECT CASE WHEN d = '' THEN NULL WHEN d ~ '^966' THEN d WHEN d ~ '^0' THEN '966' || substring(d from 2) WHEN length(d) = 9 THEN '966' || d ELSE d END
      FROM (SELECT regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') AS d) y $$;
    CREATE TABLE public.workflows(trigger_model_id uuid, is_active boolean); CREATE TABLE public.workflow_capture_models(model_id uuid, enabled boolean);
    CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, workspace text NOT NULL DEFAULT 'marketing',
      kind text NOT NULL, title_ar text NOT NULL, title_en text, body_ar text, body_en text, url text, read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), dedupe_key text);
    CREATE UNIQUE INDEX notifications_dedupe_idx ON public.notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
    CREATE TABLE public.system_alerts(id bigserial PRIMARY KEY, kind text NOT NULL, severity text NOT NULL DEFAULT 'warning', detail jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz);
    CREATE TABLE public.call_logs(id uuid PRIMARY KEY, workspace_id uuid, channel_id uuid NOT NULL, direction text NOT NULL, status text NOT NULL, caller_number text,
      callee_number text, contact_phone text, contact_id uuid, agent_user_id uuid, agent_name text, ai_agent_id uuid, pickup_time timestamptz, hangup_time timestamptz,
      duration_seconds integer, recording_url text, summary text, sentiment text, transcription jsonb, evaluation_criteria_result jsonb, raw_event jsonb NOT NULL DEFAULT '{}',
      creation_time timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), dtmf_digit text, dtmf_label text,
      provider text NOT NULL DEFAULT 'hatif');
    CREATE TABLE public.push_outbox(id bigserial PRIMARY KEY, user_id uuid, kind text, title text, body text, url text, tag text, dedupe_key text);
    CREATE TABLE public.push_builtin_settings(id int PRIMARY KEY CHECK (id = 1), whatsapp_inbound_enabled boolean DEFAULT false);
    INSERT INTO profiles VALUES ('ed8349bc-e083-46cb-9bcb-34727fb7fb78', true), ('${id(100)}', false);`);
  for (const [n, en, ar, owner] of PEOPLE) {
    await db.query('insert into users values($1,$2,$3,$4,$1,true,$5)', [id(n), ar, en, `person${n}@example.invalid`, owner ? 'ed8349bc-e083-46cb-9bcb-34727fb7fb78' : id(100)]);
  }
  await db.exec(salesModel);
  await db.exec(`INSERT INTO models(name) VALUES('appointments'),('visits'),('offer_prices'),('reservations'),('financing'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects'),('units');
    INSERT INTO models(name, schema) VALUES ('clients','{"sections":[{"id":"s","fields":[{"id":"stage","name":"client_stage","options":[]},{"id":"status","name":"client_status","options":[]}]}]}'),
      ('followups','{"sections":[{"id":"s","fields":[{"id":"result","name":"call_result","options":[]},{"id":"type","name":"followup_type","options":[]}]}]}')`);
  for (const sql of [waStructure, salesStages, mcMirror, mcLinks, mcReplies, mcInbox, mcAutoLinks, mcPreviews, mcCollector, migration, mcNotifications, salesAccess, retireLegacy,
    coverageMigration, responseMigration, nextActionMigration, journeyMigration]) await db.exec(sql);
  // Phase 5 widens the reservation entry checks; Projects & Inventory is not part of this preview.
  await db.exec(`CREATE FUNCTION app_private.reservation_document(p_request uuid,p_unit uuid,p_payload jsonb,p_template jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$ BEGIN IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales','reservations.manage')) THEN RETURN NULL; END IF; RETURN NULL; END $f$;
    CREATE FUNCTION app_private.inventory_attach_document(p_document uuid,p_file uuid) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales','reservations.manage')) THEN RETURN; END IF; END $f$;
    CREATE TABLE public.app_inventory_documents(id uuid PRIMARY KEY, snapshot jsonb, transaction_id uuid);
    CREATE TABLE public.app_inventory_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), unit_id uuid, transaction_id uuid, action text, before_status text, after_status text, actor_id uuid, details jsonb);`);
  await db.exec(monitoringMigration);
  // Price offers removed and the payment follow-up retired (the sales process canvases).
  await db.exec(cleanupMigration);
  // Working schedules and service rules (the owner's operating rules).
  await db.exec(rulesMigration);
  // The duty roster (duties on the schedule, routing inside a duty, the four standards).
  await db.exec(dutyMigration);
  // The legacy Sales settings moved into the workspace (new work, project teams, project signals).
  await db.exec(routingMigration);
  // This preview stops at 20261011090000. The later chain retired the
  // 'salesperson_requested' clock (20261101100000_remove_manychat.sql:384);
  // apply that same row normalization to this in-browser fixture only, so the
  // seeded rules match the current ServiceRule type the panel reads.
  await db.exec(`UPDATE public.app_service_rules SET clock_start = 'first_message' WHERE clock_start = 'salesperson_requested';`);
  await db.exec(`INSERT INTO records(model_id, data) SELECT id, '{"project_name":"Lavender Residences · sample"}' FROM models WHERE name='all_projects';
    INSERT INTO records(model_id, data) SELECT id, '{"project_name":"Sama · sample"}' FROM models WHERE name='all_projects';`);
  // A held automatic message (phase 4 "auto" mode): visible, never sent.
  await db.exec(`INSERT INTO app_customer_outbox(workspace_id, kind, channel, company_number, customer_phone, template, payload, dedupe_key, scheduled_for)
    SELECT id, 'sequence_step', 'whatsapp', 'official', '966500000001', 'weekly_check_in', '{"sequence":"unknown_interest","step":2,"day":7}', 'preview:held:1', now() + interval '7 days'
    FROM app_workspaces WHERE kind = 'sales'`);
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${id(1)}',false);`);
  const call = async (sql: string, args: unknown[]) => Object.values((await db.query<Record<string, unknown>>(sql, args)).rows[0] ?? {})[0];
  // Seed a few memberships through the real RPC so the audit trail is realistic.
  const mk = await call(`select id from app_workspaces where kind='marketing'`, []) as string;
  const role = async (key: string) => call(`select id from app_workspace_roles where workspace_id=$1 and key=$2`, [mk, key]);
  await call('select public.app_access_save($1,$2,$3)', [mk, 'member_save', JSON.stringify({ user_id: id(2), role_ids: [await role('manager')] })]);
  await call('select public.app_access_save($1,$2,$3)', [mk, 'member_save', JSON.stringify({ user_id: id(3), role_ids: [await role('content_writer')] })]);
  await call('select public.app_access_save($1,$2,$3)', [mk, 'member_save', JSON.stringify({ user_id: id(4), role_ids: [await role('designer')] })]);
  // Sales: a customer-service person and two salespeople; the roles' default
  // blocks give them their duties. One salesperson covers customer service on
  // Thursdays, another also takes inbound calls on Sunday afternoons, the
  // manager works the agent evenings, and one person has a work number.
  const sl = await call(`select id from app_workspaces where kind='sales'`, []) as string;
  const sRole = async (key: string) => call(`select id from app_workspace_roles where workspace_id=$1 and key=$2`, [sl, key]);
  for (const [n, key] of [[5, 'customer_service'], [6, 'agent'], [3, 'agent'], [2, 'manager']] as const) {
    await call('select public.app_access_save($1,$2,$3)', [sl, 'member_save', JSON.stringify({ user_id: id(n), role_ids: [await sRole(key)] })]);
  }
  await call('select public.app_coverage_save($1,$2,$3)', [sl, 'member_schedule_save', JSON.stringify({ user_id: id(3), role_id: await sRole('customer_service'), days: [4], start_time: '08:00', end_time: '16:00', note: 'Sample' })]);
  await call('select public.app_coverage_save($1,$2,$3)', [sl, 'member_schedule_save', JSON.stringify({ user_id: id(2), role_id: await sRole('agent'), days: [0, 1, 2, 3, 4, 5, 6], start_time: '16:00', end_time: '22:00' })]);
  await call('select public.app_coverage_save($1,$2,$3)', [sl, 'member_schedule_save', JSON.stringify({ user_id: id(6), mode: 'add', duties: ['inbound_calls', 'missed_call_callbacks'], days: [0], start_time: '12:00', end_time: '16:00', note: 'Sample' })]);
  await call('select public.app_coverage_save($1,$2,$3)', [sl, 'member_profile_save', JSON.stringify({ user_id: id(6), work_whatsapp: '0551234567' })]);
  await call('select public.app_coverage_save($1,$2,$3)', [sl, 'absence_save', JSON.stringify({ user_id: id(5), starts_at: new Date(Date.now() + 86400_000).toISOString(), ends_at: new Date(Date.now() + 2 * 86400_000).toISOString(), cover_user_id: id(6), note: 'Leave (sample)' })]);
  const sales: Record<string, (a: Record<string, unknown>) => Promise<unknown>> = {
    app_sales_catalog: () => call('select public.app_sales_catalog()', []),
    app_sales_catalog_save: (a) => call('select public.app_sales_catalog_save($1,$2)', [JSON.stringify(a.p_catalog), a.p_note]),
    app_sales_catalog_versions: (a) => call('select public.app_sales_catalog_versions($1)', [a.p_limit ?? 30]),
    app_sales_catalog_restore: (a) => call('select public.app_sales_catalog_restore($1,$2)', [a.p_version, a.p_note]),
    app_sales_timing_save: (a) => call('select public.app_sales_timing_save($1)', [JSON.stringify(a.p_policy)]),
    app_sales_held_messages: (a) => call('select public.app_sales_held_messages($1)', [a.p_limit ?? 50]),
  };
  installNextActionPreviewRpc(async (name, args) => {
    const fn = sales[name];
    if (!fn) throw new Error('Synthetic preview: ' + name + ' is not available');
    return fn(args);
  });
  let refuseAccessAction = '';
  Object.assign(window, { previewRefuseAccess: (action: string) => { refuseAccessAction = action; } });
  installAccessPreviewRpc(async (name, args) => {
    if (name === 'app_access_save' && args.p_action === refuseAccessAction) { refuseAccessAction = ''; throw new Error('SIMULATED private 42501 access refusal'); }
    if (name === 'app_access_me') return call('select public.app_access_me()', []);
    if (name === 'app_access_workspace') return call('select public.app_access_workspace($1)', [args.p_workspace]);
    if (name === 'app_access_save') return call('select public.app_access_save($1,$2,$3)', [args.p_workspace, args.p_action, JSON.stringify(args.p_payload)]);
    if (name === 'app_coverage_workspace') return call('select public.app_coverage_workspace($1)', [args.p_workspace]);
    if (name === 'app_coverage_save') return call('select public.app_coverage_save($1,$2,$3)', [args.p_workspace, args.p_action, JSON.stringify(args.p_payload)]);
    if (name === 'app_sales_routing_workspace') return call('select public.app_sales_routing_workspace($1)', [args.p_workspace]);
    if (name === 'app_sales_routing_save') return call('select public.app_sales_routing_save($1,$2,$3)', [args.p_workspace, args.p_action, JSON.stringify(args.p_payload)]);
    throw new Error('Synthetic preview: ' + name + ' is not available');
  });
  // Synthetic-data helper for checks (e.g. a role that may open the workspace but not manage its settings).
  (window as unknown as { previewSql: (sql: string) => Promise<unknown> }).previewSql = async (sql: string) => {
    const who = await call(`select current_setting('test.auth_uid', true)`, []);
    await db.exec('RESET ROLE');
    try { return (await db.query(sql)).rows; } finally { await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${who}',false);`); }
  };
  (window as unknown as { previewAs: (n: number) => Promise<void> }).previewAs = async (n: number) => {
    await db.exec(`SELECT set_config('test.auth_uid','${id(n)}',false);`);
    useAppStore.setState({ authUid: id(n), currentUserId: id(n) });
    await useAccessStore.getState().load(true);
  };
}

function Preview() {
  const language = useAppStore((s) => s.language);
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = language; }, [language]);
  return (
    <>
      <div data-preview-chrome style={{ padding: '8px 16px', background: '#4c3c70', color: 'white', fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
        <span>LOCAL PREVIEW · SYNTHETIC DATA · IN-BROWSER DATABASE</span>
        <button onClick={() => useAppStore.setState((s) => ({ language: s.language === 'ar' ? 'en' : 'ar' }))}>العربية / English</button>
      </div>
      <div className="p-4 sm:p-8 bg-cream min-h-screen"><div className="max-w-6xl mx-auto"><MemoryRouter><WorkspacesSettings /></MemoryRouter></div></div>
    </>
  );
}

useAppStore.setState({ initialized: true, authUid: id(1), currentUserId: id(1), language: 'en' });
void boot().then(() => createRoot(document.getElementById('root')!).render(<Preview />))
  .catch((e) => { document.getElementById('root')!.textContent = 'Preview failed: ' + String(e); });
