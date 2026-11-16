// Local PGlite checks for migration 20261116991000 (Sales V1 S7 recheck 1). Synthetic data.
// BW-S7-3a: a client its creator keeps is theirs through the whole chain: created by hand → first call (even when
// the new-lead first call belongs to a duty) → visit booked from that call → the confirmation call. With the
// setting off the duty still takes the first call. BW-S7-11: the summary answer carries when it was queued.
// Workspace helpers are stubs, as in scripts/sales-s7-database.test.mjs.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { it } from 'vitest';

const S7 = readFileSync('supabase/migrations/20261116990000_sales_s7_fixes.sql', 'utf8');
const RECHECK = readFileSync('supabase/migrations/20261116991000_sales_s7_recheck1.sql', 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { agent: uuid(1), other: uuid(2), blind: uuid(3), rep: uuid(4), cover: uuid(5), admin: uuid(6), cs: uuid(7) };
const WS = uuid(90); const FOLLOWUP_TT = uuid(91); const CALL_TT = uuid(92);

it('Sales S7 recheck 1: the creator keeps the whole chain; the duty only without the setting', async () => {
  const db = new PGlite();
  await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA app_private;
  GRANT USAGE ON SCHEMA public, auth, app_private TO anon, authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
  CREATE TABLE public.users(id uuid PRIMARY KEY, auth_uid uuid, is_active boolean DEFAULT true, name_ar text, name_en text);
  CREATE TABLE public.models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, schema jsonb NOT NULL DEFAULT '{}');
  CREATE TABLE public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL REFERENCES models, data jsonb NOT NULL,
    created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), created_by_user_id uuid, version int NOT NULL DEFAULT 1);
  GRANT SELECT, INSERT, UPDATE ON records, models TO authenticated;
  CREATE TABLE public.app_workspaces(id uuid PRIMARY KEY, kind text);
  CREATE TABLE public.app_workspace_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid, user_id uuid, status text DEFAULT 'active');
  CREATE TABLE public.app_sales_agents(user_id uuid PRIMARY KEY, role text, available boolean DEFAULT true, project_ids uuid[] DEFAULT '{}', daily_limit int);
  CREATE TABLE public.app_sales_allocations(task_id uuid PRIMARY KEY, agent_id uuid, working_day date, reason text, project_id uuid);
  CREATE TABLE public.app_sales_policy(id boolean PRIMARY KEY DEFAULT true, config jsonb NOT NULL DEFAULT '{}', catalog jsonb NOT NULL DEFAULT '{"followup_types":[]}');
  CREATE TABLE public.app_member_absences(workspace_id uuid, user_id uuid, cover_user_id uuid, starts_at timestamptz, ends_at timestamptz);
  CREATE TABLE public.app_model_grants(model_name text PRIMARY KEY, workspace_kind text, view_key text, edit_key text, delete_key text, client_field text, person_field text);
  CREATE TABLE public.app_permission_catalog(key text PRIMARY KEY, workspace_kind text, scoped boolean, external boolean, label_en text, label_ar text, sort int);
  CREATE TABLE public.app_sales_project_mappings(signal text, value text, project_id uuid, PRIMARY KEY (signal, value));
  CREATE TABLE public.app_access_audit(actor_user_id uuid, workspace_id uuid, action text, payload jsonb);
  -- The acquisition timeline's sources (shapes only).
  CREATE TABLE public.client_attributions_effective(id uuid, occurred_at timestamptz, touch_type text, channel text, source text, note text,
    ad_id uuid, execution_id uuid, campaign_id uuid, client_record_id uuid);
  CREATE TABLE public.mos_execution_ads(id uuid, label text, ad_set_id uuid, execution_id uuid, content_id uuid);
  CREATE TABLE public.mos_ad_sets(id uuid, name text);
  CREATE TABLE public.mos_campaign_executions(id uuid, platform text, label text, campaign_id uuid, content_id uuid);
  CREATE TABLE public.mos_campaigns(id uuid, name text, offer text, project_id uuid, project_ids jsonb);
  CREATE TABLE public.mos_content(id uuid, title text);
  CREATE TABLE public.unified_records(id uuid, data jsonb);
  CREATE FUNCTION public.wassell_can_view_record(u uuid, r public.records) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

  -- Test fixtures for the workspace helpers.
  CREATE TABLE public.test_visible(user_id uuid, record_id uuid);
  CREATE TABLE public.test_scope(user_id uuid, key text, scope text);
  CREATE TABLE public.test_routable(user_id uuid, task_type uuid);
  CREATE FUNCTION app_private.app_user_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT id FROM public.users WHERE auth_uid = auth.uid() AND is_active $$;
  CREATE FUNCTION app_private.record_allowed(p_action text, p_model text, p_id uuid, p_data jsonb, p_creator uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT p_model = 'clients' AND EXISTS (SELECT 1 FROM public.test_visible WHERE user_id = app_private.app_user_id() AND record_id = p_id) $$;
  CREATE FUNCTION app_private.workspace_of_kind(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '${WS}'::uuid $$;
  CREATE FUNCTION app_private.ws_tz(ws uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'Asia/Riyadh' $$;
  CREATE FUNCTION app_private.sales_task_type_id(ws uuid, k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT CASE WHEN k = 'followup' THEN '${FOLLOWUP_TT}'::uuid ELSE '${CALL_TT}'::uuid END $$;
  CREATE FUNCTION app_private.sales_routable(u uuid, tt uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_routable WHERE user_id = u AND task_type = tt) $$;
  CREATE FUNCTION app_private.user_scope(ws uuid, u uuid, k text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT scope FROM public.test_scope WHERE user_id = u AND key = k), 'none') $$;
  CREATE FUNCTION app_private.ws_capacity(ws uuid, u uuid, tt uuid) RETURNS int LANGUAGE sql STABLE AS $$ SELECT NULL::int $$;
  CREATE FUNCTION app_private.ws_covered(ws uuid, k text, at timestamptz) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
  CREATE FUNCTION app_private.ws_next_open(ws uuid, u uuid, at timestamptz) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT at $$;
  CREATE FUNCTION app_private.ws_on_shift(ws uuid, k text, at timestamptz) RETURNS TABLE(user_id uuid, level text, covering_for uuid) LANGUAGE sql STABLE AS $$ SELECT NULL::uuid, NULL::text, NULL::uuid WHERE false $$;
  CREATE FUNCTION app_private.sales_first_stage(cat jsonb) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'جديد' $$;
  CREATE FUNCTION app_private.sales_id(v jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN jsonb_typeof(v) = 'array' THEN v->>0 ELSE v #>> '{}' END $$;
  CREATE FUNCTION app_private.lz_uuid(p text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE AS $$ BEGIN RETURN nullif(p, '')::uuid; EXCEPTION WHEN others THEN RETURN NULL; END $$;
  CREATE FUNCTION app_private.sales_type_config(cat jsonb, t text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
  CREATE FUNCTION app_private.sales_next_open(ws uuid, u uuid, x uuid, at timestamptz) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT at $$;
  CREATE FUNCTION app_private.user_role_ids(ws uuid, u uuid) RETURNS SETOF uuid LANGUAGE sql STABLE AS $$ SELECT gen_random_uuid() FROM public.app_workspace_members WHERE user_id = u $$;
  CREATE FUNCTION app_private.sales_member() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.app_workspace_members WHERE user_id = app_private.app_user_id()) $$;
  -- The live normalizer before this release (no creator_keeps_client), so the migration's replacement is what is tested.
  CREATE FUNCTION app_private.sales_policy_normalize(p jsonb, p_check_types boolean DEFAULT true) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT p $$;
  CREATE FUNCTION app_private.sales_config() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT app_private.sales_policy_normalize(coalesce((SELECT config FROM public.app_sales_policy WHERE id), '{}'), false) $$;
  CREATE FUNCTION app_private.can_configure(ws uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
  CREATE FUNCTION app_private.require(ws uuid, k text) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
  CREATE FUNCTION app_private.sales_project_id(v text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT v $$;
  -- The new-lead duty: customer service holds it; duty_route_at names them.
  CREATE FUNCTION app_private.duty_route_at(p_ws uuid, p_duty text, p_client uuid, p_at timestamptz, p_except uuid,
    OUT user_id uuid, OUT covering_for uuid, OUT rule text, OUT routed_at timestamptz) LANGUAGE sql STABLE AS
    $$ SELECT '${U.cs}'::uuid, NULL::uuid, 'duty_least_busy:' || p_duty, p_at $$;
  CREATE FUNCTION app_private.sr_rule(p_ws uuid, p_what text) RETURNS jsonb LANGUAGE sql STABLE AS
    $$ SELECT CASE WHEN p_what = 'new_lead_first_call' THEN '{"responsible":"duty:new_lead_calls"}'::jsonb END $$;
  CREATE TABLE public.test_notified(user_id uuid);
  CREATE FUNCTION app_private.lz_notify(u uuid, k text, a text, b text, c text, d text, e text, f text, g timestamptz) RETURNS void LANGUAGE sql AS
    $$ INSERT INTO public.test_notified VALUES (u) $$;
  -- The summary feature, as much as app_client_summary reads.
  CREATE TABLE public.app_client_summaries(client_id uuid PRIMARY KEY, summary text, covered_until timestamptz, generated_at timestamptz, mode text);
  CREATE TABLE public.app_client_summary_queue(client_id uuid PRIMARY KEY, reason text, force_full boolean, requested_at timestamptz DEFAULT now(),
    next_at timestamptz, attempts int DEFAULT 0, claimed_at timestamptz, last_error text, waiting_for text);
  CREATE TABLE public.app_ai_billing_settings(id boolean PRIMARY KEY DEFAULT true, support_contact jsonb);
  CREATE FUNCTION app_private.can(k text, key text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'all' $$;
  CREATE FUNCTION app_private.has(k text, key text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
  CREATE FUNCTION app_private.client_summary_allowed(c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
  CREATE FUNCTION app_private.ai_feature_in_plan(f text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
  CREATE FUNCTION app_private.ai_budget_closed(f text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
  CREATE FUNCTION app_private.client_summary_latest(c uuid) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT NULL::timestamptz $$;
  CREATE FUNCTION app_private.client_summary_enqueue(c uuid, r text) RETURNS void LANGUAGE sql AS
    $$ INSERT INTO public.app_client_summary_queue(client_id, reason) VALUES (c, r) ON CONFLICT DO NOTHING $$;
  CREATE FUNCTION app_private.ai_billing_mode() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'ai_postpaid' $$;
  `);

  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
  const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
  const refused = async (fn, code) => { try { await fn(); } catch (e) { assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`); return e; } assert.fail(`expected SQLSTATE ${code}`); };

  for (const [name, id] of Object.entries(U)) await q('INSERT INTO users(id, auth_uid, name_ar, name_en) VALUES ($1, $1, $2, $2)', [id, name]);
  await db.exec(`INSERT INTO models(name) VALUES ('clients'), ('followups'), ('appointments')`);
  await db.exec(`INSERT INTO app_workspaces VALUES ('${WS}', 'sales'); INSERT INTO app_sales_policy(id) VALUES (true);
    INSERT INTO app_model_grants VALUES ('clients','sales','clients.view','clients.edit','clients.delete','id',NULL);
    INSERT INTO app_permission_catalog VALUES ('files.ai_review','technical',false,false,'Review file AI suggestions','مراجعة اقتراحات الذكاء الاصطناعي للملفات',1);`);
  for (const u of [U.agent, U.other, U.blind, U.rep, U.cover]) await q('INSERT INTO app_workspace_members(workspace_id, user_id) VALUES ($1, $2)', [WS, u]);
  for (const u of [U.agent, U.other, U.blind, U.rep, U.cover]) await q('INSERT INTO test_routable VALUES ($1, $2), ($1, $3)', [u, FOLLOWUP_TT, CALL_TT]);
  // «blind» may take calls but holds no clients.view: routing must never give them a client's task.
  for (const u of [U.agent, U.other, U.rep, U.cover]) await q(`INSERT INTO test_scope VALUES ($1, 'clients.view', 'own')`, [u]);
  const model = async (name) => (await q('SELECT id FROM models WHERE name = $1', [name]))[0].id;
  const CLIENTS = await model('clients'); const FOLLOWUPS = await model('followups'); const APPTS = await model('appointments');
  for (const u of [U.cs]) {
    await q('INSERT INTO app_workspace_members(workspace_id, user_id) VALUES ($1, $2)', [WS, u]);
    await q('INSERT INTO test_routable VALUES ($1, $2)', [u, CALL_TT]);
    await q(`INSERT INTO test_scope VALUES ($1, 'clients.view', 'own')`, [u]);
  }
  await db.exec(S7);
  await db.exec(RECHECK);
  await db.exec(RECHECK);

  const repOf = async (id) => (await q(`SELECT data->>'sales_rep' AS v FROM records WHERE id = $1`, [id]))[0].v;
  const firstCall = async (client) => {
    const task = (await q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [FOLLOWUPS,
      { client_id: client, followup_type: 'appointment_booking_call', service_responsible: 'duty:new_lead_calls', service_what: 'new_lead_first_call' }]))[0].id;
    const routing = (await q('SELECT app_private.sales_allocate($1, $2, now()) AS r', [task, client]))[0].r;
    await q(`UPDATE records SET data = data || $2::jsonb WHERE id = $1`, [task, { sales_rep: routing.sales_rep, routing_reason: routing.routing_reason }]);
    await q('SELECT app_private.duty_assign_task($1, $2, NULL)', [task, 'created']);
    return task;
  };
  const addClient = (user, data) => asUser(user, () => q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [CLIENTS, data]));

  // ---------------------------------------------------------------- the whole chain with the setting on
  const kept = (await addClient(U.agent, { client_name: 'BW chain', creation_source: 'manual' }))[0].id;
  const call = await firstCall(kept);
  assert.equal(await repOf(call), U.agent, 'the first call is the creator\'s, not the duty\'s');
  assert.equal((await q('SELECT count(*)::int AS n FROM test_notified'))[0].n, 0, 'nobody else is told to call');
  // The visit is booked from that call by someone else's form value (the call's rep or a stale pick): the owner wins.
  const appt = (await q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [APPTS,
    { client_id: kept, sales_rep: U.cs, source_followup_id: call, appointment_date: new Date(Date.now() + 2 * 864e5).toISOString() }]))[0].id;
  assert.equal(await repOf(appt), U.agent, 'the appointment\'s rep is the creator');
  const confirm = (await q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [FOLLOWUPS,
    { client_id: kept, followup_type: 'appointment_confirmation_call', appointment_id: appt }]))[0].id;
  const r = (await q('SELECT app_private.sales_allocate($1, $2, now()) AS r', [confirm, kept]))[0].r;
  assert.equal(r.sales_rep, U.agent, 'the confirmation call is the creator\'s');
  assert.equal(app(r), 'appointment_rep');

  // The preview: with the setting on, the creator owns it and makes the first call.
  let p = (await asUser(U.agent, () => q(`SELECT public.app_sales_new_client_owner(NULL, 'call') AS p`)))[0].p;
  assert.deepEqual([p.rule, p.first_call_user_id, p.first_call_is_me], ['creator', U.agent, true]);

  // ---------------------------------------------------------------- with the setting off the duty takes the first call
  await q(`UPDATE app_sales_policy SET config = config || '{"creator_keeps_client":false}'`);
  const routed = (await addClient(U.agent, { client_name: 'BW off', creation_source: 'manual' }))[0].id;
  const call2 = await firstCall(routed);
  assert.equal(await repOf(call2), U.cs, 'the new-lead duty makes the first call');
  p = (await asUser(U.agent, () => q(`SELECT public.app_sales_new_client_owner(NULL, 'call') AS p`)))[0].p;
  assert.equal(p.first_call_user_id, U.cs, 'the form says the duty holder makes the first call');
  assert.equal(p.first_call_name_en, 'cs');
  // A client created by hand earlier is no longer «kept» once the setting is off.
  assert.equal((await q('SELECT app_private.client_kept_by($1) AS k', [kept]))[0].k, null);

  // ---------------------------------------------------------------- BW-S7-11
  const s = (await asUser(U.agent, () => q('SELECT public.app_client_summary($1, true) AS s', [kept])))[0].s;
  assert.equal(s.pending, true);
  assert.ok(s.queued_at && s.server_now, 'the answer says when it was queued, by the server\'s clock');
});

const app = (routing) => routing.routing_reason;
