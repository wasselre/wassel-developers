// Role scopes on the real migrations (acceptance test X01): own, team and all; a person who leaves;
// a member removed from Sales; files; exports and the device cache's rows. None of them may cross
// the scope the person's roles give. Foundation stubs and the Sales chain as in
// scripts/test-brokers-collections-database.mjs, up to the current scope rules; then the device
// cache. Files run on the marketing chain (scripts/lib/marketing-pglite.mjs). Synthetic data only.
// Run with: node scripts/test-role-scopes-database.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { marketingDatabase } from './lib/marketing-pglite.mjs';
import { readOnly } from './fleet/lib/apply.mjs';
import { checkRoles } from './fleet/lib/roles.mjs';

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
// Who may call sales_id, which the row policies use (20261010155000), then the current scope rules.
await load('_sales_id_execute.sql');
for (const suffix of ['_sales_read_all_fast.sql', '_sales_read_scoped_fallback.sql', '_sales_read_scope_once.sql', '_callback_own_call.sql', '_sales_scope_latest_result.sql']) await load(suffix);

// ---------------------------------------------------------------- what every company has besides
// The device cache's read path (records_boot, record_cache_delta/digest) on the same rows, and the
// restrictive boundary and administrator policies the foundation files put on records.
await db.exec(`CREATE TABLE IF NOT EXISTS public.feature_flags(key text PRIMARY KEY, enabled boolean NOT NULL DEFAULT true, description text, updated_at timestamptz NOT NULL DEFAULT now());
  ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.feature_flags TO authenticated;`);
await load('_boot_records_slim.sql');
await load('_boot_records_notes.sql');
await db.exec(`CREATE OR REPLACE VIEW public.unified_records WITH (security_invoker = true) AS
    SELECT r.id, r.model_id, r.data, r.created_by_user_id, r.created_at, r.updated_at, r.version FROM public.records r;
  GRANT SELECT ON public.unified_records TO authenticated;`);
await load('_record_cache.sql');
await db.exec(`CREATE POLICY app_account_boundary ON public.records AS RESTRICTIVE FOR ALL TO anon, authenticated
    USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()));
  CREATE POLICY app_foundation_administrator ON public.records FOR ALL TO authenticated
    USING ((SELECT app_private.is_foundation_administrator())) WITH CHECK ((SELECT app_private.is_foundation_administrator()));`);

// ---------------------------------------------------------------- people
// Two agents and their lead in one team, a third agent in another, a person who leaves, one
// removed from Sales, and one never in it.
const P = { ...U, leader: uuid(20), carl: uuid(21), revoked: uuid(22), removed: uuid(23) };
for (const name of ['leader', 'carl', 'revoked', 'removed']) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [P[name], name, `${name}@example.test`, uuid(100)]);
}
const scalarOf = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const SALES_WS = await scalarOf(`select id from app_workspaces where kind='sales'`);
const roleId = async (key) => scalarOf('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES_WS, key]);
const save = (action, payload) => scalarOf('select public.app_access_save($1,$2,$3)', [SALES_WS, action, JSON.stringify(payload)]);
await as(P.owner);
await save('role_save', { name_en: 'Team lead', name_ar: 'قائد الفريق', permissions: [
  { key: 'clients.view', scope: 'team' }, { key: 'followups.view', scope: 'team' }, { key: 'conversations.view', scope: 'team' }] });
const TEAM_LEAD = await scalarOf('select id from app_workspace_roles where workspace_id=$1 and name_en=$2', [SALES_WS, 'Team lead']);
await save('member_save', { user_id: P.leader, role_ids: [TEAM_LEAD] });
for (const name of ['carl', 'revoked', 'removed']) await save('member_save', { user_id: P[name], role_ids: [await roleId('agent')] });
await reset();
const T1 = await scalarOf(`insert into app_workspace_teams(workspace_id,name_en,name_ar,leader_user_id) values($1,'North','الشمال',$2) returning id`, [SALES_WS, P.leader]);
const T2 = await scalarOf(`insert into app_workspace_teams(workspace_id,name_en,name_ar) values($1,'South','الجنوب') returning id`, [SALES_WS]);
await q('update app_workspace_members set team_id=$2 where workspace_id=$1 and user_id = any($3)', [SALES_WS, T1, [P.leader, P.yusuf, P.nora]]);
await q('update app_workspace_members set team_id=$2 where workspace_id=$1 and user_id = any($3)', [SALES_WS, T2, [P.carl, P.revoked, P.removed]]);

// ---------------------------------------------------------------- rows
// Written directly, with the sales triggers off, so no automatic task changes who sees what.
await db.exec('ALTER TABLE public.records DISABLE TRIGGER USER');
const M = {};
for (const name of ['clients', 'followups', 'chats', 'phone_calls']) M[name] = await scalarOf('select id from models where name=$1', [name]);
const row = async (model, data, id = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, M[model], JSON.stringify(data)]); return id; };
const C = {
  yusuf: await row('clients', { client_name: 'Synthetic client of Yusuf', client_owner: P.yusuf }),
  nora: await row('clients', { client_name: 'Synthetic client of Nora', client_owner: P.nora }),
  carl: await row('clients', { client_name: 'Synthetic client of Carl', client_owner: P.carl }),
  task: await row('clients', { client_name: 'Synthetic client reached through a task only' }),
  nobody: await row('clients', { client_name: 'Synthetic unassigned client' }),
};
const F = {
  yusuf: await row('followups', { client_id: C.yusuf, sales_rep: P.yusuf, followup_status: 'open' }),
  task: await row('followups', { client_id: C.task, sales_rep: P.yusuf, followup_status: 'open' }),
  nora: await row('followups', { client_id: C.nora, sales_rep: P.nora, followup_status: 'open' }),
  carl: await row('followups', { client_id: C.carl, sales_rep: P.carl, followup_status: 'open' }),
  unassigned: await row('followups', { client_id: C.nobody, followup_status: 'open' }),
};
const W = {
  yusuf: await row('chats', { client_link: C.yusuf, chat_wid: 'synthetic-1' }),
  carl: await row('chats', { client_link: C.carl, chat_wid: 'synthetic-2' }),
  noraCall: await row('phone_calls', { client_link: C.nora }),
};
await q(`update app_workspace_members set status='removed' where workspace_id=$1 and user_id=$2`, [SALES_WS, P.removed]);

// ---------------------------------------------------------------- checks
let passed = 0;
let failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`ok   ${name}`); }
  catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.message.split('\n').join('\n     ')}`); }
};
const ids = (rows) => rows.map((r) => r.id).sort();
const names = (set) => Object.fromEntries(Object.entries(set).map(([k, v]) => [v, k]));
const label = (list, set) => list.map((id) => names(set)[id] ?? id).sort();
const visible = (user, model, source = 'records') => asUser(user, async () => ids(await q(`select id from public.${source} where model_id = $1`, [M[model]])));
const expectSeen = async (user, model, set, expected, source) => assert.deepEqual(label(await visible(user, model, source), set), [...expected].sort());

const CLIENTS_SEEN = {
  yusuf: ['yusuf', 'task'], nora: ['nora'], carl: ['carl'], leader: ['yusuf', 'task', 'nora'],
  manager: ['yusuf', 'nora', 'carl', 'task', 'nobody'], owner: ['yusuf', 'nora', 'carl', 'task', 'nobody'],
  outsider: [], removed: [],
};
for (const [person, expected] of Object.entries(CLIENTS_SEEN)) {
  await check(`clients: ${person} sees ${expected.join(', ') || 'none'}`, () => expectSeen(P[person], 'clients', C, expected));
}
const TASKS_SEEN = {
  yusuf: ['yusuf', 'task'], nora: ['nora'], carl: ['carl'], leader: ['yusuf', 'task', 'nora'],
  manager: ['yusuf', 'task', 'nora', 'carl', 'unassigned'], outsider: [], removed: [],
};
for (const [person, expected] of Object.entries(TASKS_SEEN)) {
  await check(`follow-up tasks: ${person} sees ${expected.join(', ') || 'none'}`, () => expectSeen(P[person], 'followups', F, expected));
}
await check('conversations follow the client: each agent sees only their own chats and calls', async () => {
  await expectSeen(P.yusuf, 'chats', W, ['yusuf']);
  await expectSeen(P.carl, 'chats', W, ['carl']);
  await expectSeen(P.nora, 'chats', W, []);
  await expectSeen(P.nora, 'phone_calls', W, ['noraCall']);
  await expectSeen(P.yusuf, 'phone_calls', W, []);
  await expectSeen(P.leader, 'chats', W, ['yusuf']);
  await expectSeen(P.leader, 'phone_calls', W, ['noraCall']);
  await expectSeen(P.manager, 'chats', W, ['yusuf', 'carl']);
});

// Exports have no server path: the list page exports the rows the person's own reads returned
// (records_boot and unified_records under their row security). So an export holds only their scope.
for (const person of ['yusuf', 'leader', 'carl', 'outsider']) {
  await check(`exports: what ${person} can export is exactly what ${person} sees`, async () => {
    await expectSeen(P[person], 'clients', C, CLIENTS_SEEN[person], 'records_boot');
    await expectSeen(P[person], 'clients', C, CLIENTS_SEEN[person], 'unified_records');
    await expectSeen(P[person], 'followups', F, TASKS_SEEN[person], 'records_boot');
  });
}

// The device cache pages and counts under the person's own row security, so a cached copy can
// neither receive nor keep a row outside the person's scope.
const START = ['-infinity', '00000000-0000-0000-0000-000000000000'];
const delta = (user, models, after = START) => asUser(user, async () => ids(await q('select id from public.record_cache_delta($1,$2,$3,1000)', [models.map((m) => M[m]), ...after])));
const digest = (user, model) => asUser(user, async () => Number((await q('select n from public.record_cache_digest($1)', [[M[model]]]))[0]?.n ?? 0));
await check('cached rows: the cache sends each person only their own scope', async () => {
  assert.deepEqual(label(await delta(P.yusuf, ['clients', 'followups']), { ...C, ...Object.fromEntries(Object.entries(F).map(([k, v]) => [`task:${k}`, v])) }),
    ['task', 'task:task', 'task:yusuf', 'yusuf'].sort());
  assert.deepEqual(await delta(P.outsider, ['clients', 'followups']), []);
  assert.equal(await digest(P.yusuf, 'clients'), 2);
  assert.equal(await digest(P.carl, 'clients'), 1);
  assert.equal(await digest(P.leader, 'clients'), 3);
});
await check('cached rows: a client handed to another agent leaves the first agent\'s count and reaches the new one', async () => {
  // The device's watermark: the last row it received, by time and id.
  const mark = await asUser(P.carl, async () => (await q('select updated_at, id from public.records_boot where model_id = $1 order by updated_at desc, id desc limit 1', [M.clients]))[0]);
  await q(`update records set data = data || jsonb_build_object('client_owner', $2::text), version = version + 1, updated_at = clock_timestamp() where id = $1`, [C.yusuf, P.carl]);
  await q(`update records set data = data || jsonb_build_object('sales_rep', $2::text), version = version + 1, updated_at = clock_timestamp() where id = $1`, [F.yusuf, P.carl]);
  assert.equal(await digest(P.yusuf, 'clients'), 1, 'the first agent\'s device sees its count drop and drops the row');
  assert.deepEqual(label(await delta(P.carl, ['clients'], [mark.updated_at, mark.id]), C), ['yusuf']);
  assert.deepEqual(label(await visible(P.yusuf, 'clients'), C), ['task']);
});
await check('a person who leaves sees nothing at once, in every read path, though their role is unchanged', async () => {
  await expectSeen(P.revoked, 'clients', C, []);
  await q(`update records set data = data || jsonb_build_object('client_owner', $2::text) where id = $1`, [C.nobody, P.revoked]);
  await expectSeen(P.revoked, 'clients', C, ['nobody']);
  await q('update users set is_active = false where id = $1', [P.revoked]);
  await expectSeen(P.revoked, 'clients', C, []);
  await expectSeen(P.revoked, 'clients', C, [], 'records_boot');
  assert.deepEqual(await delta(P.revoked, ['clients', 'followups', 'chats']), []);
  assert.equal(await digest(P.revoked, 'clients'), 0);
  assert.equal(await asUser(P.revoked, () => scalarOf(`select app_private.can('sales', 'clients.view')`)), 'none');
});
await check('a member removed from Sales sees nothing, and keeps no default role there', async () => {
  await expectSeen(P.removed, 'clients', C, []);
  assert.equal(await asUser(P.removed, () => scalarOf(`select app_private.can('sales', 'clients.view')`)), 'none');
});
await check('nobody signed in sees nothing: the read is refused or empty', async () => {
  await db.exec(`SET ROLE anon; SELECT set_config('test.auth_uid','',false);`);
  try {
    const rows = await q('select id from public.records').catch((error) => {
      assert.match(error.message, /permission denied/);
      return [];
    });
    assert.deepEqual(rows, []);
  } finally { await reset(); }
});

// ---------------------------------------------------------------- the live read-only checks
// scripts/fleet/lib/roles.mjs is what the rollout runs on each real company. Here it runs on these
// people and rows, with Supabase's own reading of the signed-in person, and must catch planted leaks.
await db.exec(`CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('test.auth_uid', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$`);
// The company chain's ensure_rls: the function from foundation_06 and the trigger from 20261205130000 (PGlite runs
// event triggers), so the live checks find it present and enabled.
const foundation = file('_foundation_06.sql');
const fnStart = foundation.indexOf('CREATE OR REPLACE FUNCTION public.rls_auto_enable()');
await db.exec(foundation.slice(fnStart, foundation.indexOf('$function$;', fnStart) + '$function$;'.length));
await db.exec(file('_ensure_rls_event_trigger.sql'));
const live = readOnly(async (sql) => (await db.exec(sql)).at(-1)?.rows ?? []);
await check('live checks: pass on a database that keeps every scope', async () => {
  const result = await checkRoles(live);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.notes, ['1 people who left checked', '3 own-scope sales members checked']);
});
await check('live checks: catch a policy that lets agents see every client, and a table open without row security', async () => {
  // ensure_rls (set up above) turns row security on for the new public table, so the planted table has it switched off
  // by hand, and is open for a read and for a write.
  await db.exec('CREATE POLICY zz_planted_leak ON public.records FOR SELECT TO authenticated USING (true); CREATE TABLE public.zz_open(x int);');
  assert.equal((await db.query("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.zz_open'::regclass")).rows[0].relrowsecurity, true,
    'ensure_rls turned row security on for the new public table');
  await db.exec('ALTER TABLE public.zz_open DISABLE ROW LEVEL SECURITY; GRANT SELECT ON public.zz_open TO authenticated; GRANT INSERT ON public.zz_open TO anon;');
  try {
    const failures = (await checkRoles(live)).failed.join('\n');
    assert.match(failures, /^open without row security: public\.zz_open \(anon:INSERT authenticated:SELECT\)/);
    for (const agent of ['yusuf', 'nora', 'carl']) assert.match(failures, new RegExp(`${P[agent]} \\(own scope\\) sees \\d+ clients with no link to them`));
  } finally { await db.exec('DROP POLICY zz_planted_leak ON public.records; DROP TABLE public.zz_open;'); }
});

// ---------------------------------------------------------------- files, on the marketing chain
// Files belong to the marketing access layer (20261008130000): the uploader, files on content the
// person can see, and, with the file library permission, files that are marketing assets. A second
// throwaway database with that chain.
const mk = await marketingDatabase();
await mk.as(mk.U.owner);
await mk.access('member_save', { user_id: mk.U.designer, role_ids: [await mk.role('designer')] });
for (const writer of [mk.U.w1, mk.U.w2]) await mk.access('member_save', { user_id: writer, role_ids: [await mk.role('content_writer')] });
await mk.reset();
const FILE = mk.uuid(700);
const ASSET_FILE = mk.uuid(701);
const addFile = (id, uploader, name) => mk.db.query(`insert into files(id,uploaded_by_user_id,owner_user_id,original_name,mime_type,size_bytes,storage_path,kind,title,document_type)
  values($1,$2,$2,$3,'application/pdf',10,$3,'document','Synthetic file','other')`, [id, uploader, name]);
await addFile(FILE, mk.U.w1, 'synthetic/upload.pdf');
await addFile(ASSET_FILE, mk.U.w2, 'synthetic/asset.pdf');
await mk.db.query(`insert into mos_assets(title, kind, source, file_id, created_by_user_id) values ('Synthetic asset', 'document', 'design', $1, $2)`, [ASSET_FILE, mk.U.w2]);
const seesFile = async (user, id) => { await mk.as(user); try { return (await mk.q('select id from files where id = $1', [id])).length === 1; } finally { await mk.reset(); } };
await check('files: a plain upload is the uploader\'s alone; the file library does not reach it', async () => {
  assert.equal(await seesFile(mk.U.w1, FILE), true, 'uploader');
  assert.equal(await seesFile(mk.U.w2, FILE), false, 'another writer');
  assert.equal(await seesFile(mk.U.designer, FILE), false, 'file library, not an asset');
  assert.equal(await seesFile(mk.U.outsider, FILE), false, 'outsider');
});
await check('files: a marketing asset reaches the file library, not other people', async () => {
  assert.equal(await seesFile(mk.U.designer, ASSET_FILE), true, 'file library');
  assert.equal(await seesFile(mk.U.w2, ASSET_FILE), true, 'uploader');
  assert.equal(await seesFile(mk.U.w1, ASSET_FILE), false, 'another writer');
  assert.equal(await seesFile(mk.U.outsider, ASSET_FILE), false, 'outsider');
});
await check('files: an uploader who leaves no longer sees their own file', async () => {
  await mk.q('update users set is_active = false where id = $1', [mk.U.w1]);
  assert.equal(await seesFile(mk.U.w1, FILE), false);
});
await mk.db.close();

console.log(`\n${passed} role scope checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
