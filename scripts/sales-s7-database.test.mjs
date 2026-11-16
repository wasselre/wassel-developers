// Local PGlite checks for migration 20261116990000 (Sales V1 S7 final-review fixes). Synthetic data.
//  1. mos_client_acquisition asks the clients record type's grant (record_allowed), not the legacy profile helper.
//  2. creator_keeps_client: a client entered by hand (creation_source 'manual') stays its creator's; off, it routes
//     as before; imports, intake and nested inserts are untouched; the setting saves with the routing rules.
//  3. Routing never picks someone who cannot see clients (overflow, answered, engine-named, absence cover).
//  4. An appointment's tasks go to its rep, else the client's owner.
//  5. app_sales_new_client_owner says who will own a client being added.
// The workspace helpers (record_allowed, user_scope, shifts, capacity …) are stubs; their real definitions are
// covered by their own tests and by the live check.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { it } from 'vitest';

const MIGRATION = readFileSync('supabase/migrations/20261116990000_sales_s7_fixes.sql', 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { agent: uuid(1), other: uuid(2), blind: uuid(3), rep: uuid(4), cover: uuid(5), admin: uuid(6) };
const WS = uuid(90); const FOLLOWUP_TT = uuid(91); const CALL_TT = uuid(92);

it('Sales S7: acquisition access, creator keeps a hand-entered client, routing sees the client, appointment tasks', async () => {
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

  // ---------------------------------------------------------------- 1. acquisition, before: the legacy helper refuses
  const c0 = (await q(`INSERT INTO records(model_id, data) VALUES ($1, '{"client_name":"x"}') RETURNING id`, [CLIENTS]))[0].id;
  await db.exec(`INSERT INTO test_visible VALUES ('${U.agent}', '${c0}')`);

  await db.exec(MIGRATION);
  await db.exec(MIGRATION);

  // ---------------------------------------------------------------- 1. acquisition, after
  await q(`INSERT INTO client_attributions_effective(id, occurred_at, touch_type, channel, source, client_record_id) VALUES (gen_random_uuid(), now(), 'first', 'whatsapp', 'ad', $1)`, [c0]);
  const rows = await asUser(U.agent, () => q('SELECT public.mos_client_acquisition($1) AS t', [c0]));
  assert.equal(rows[0].t.length, 1, 'a role that may see the client gets its acquisition timeline');
  await refused(() => asUser(U.other, () => q('SELECT public.mos_client_acquisition($1)', [c0])), '42501');
  assert.deepEqual((await asUser(U.agent, () => q('SELECT public.mos_client_acquisition(gen_random_uuid()) AS t')))[0].t, []);

  // ---------------------------------------------------------------- 2. the setting
  assert.equal((await q(`SELECT app_private.sales_config()->>'creator_keeps_client' AS v`))[0].v, 'true', 'on by default');
  await assert.rejects(q(`SELECT app_private.sales_policy_normalize('{"creator_keeps_client":"yes"}'::jsonb, false)`), /true or false/);
  const ownerOf = async (id) => (await q('SELECT data->>$2 AS v FROM records WHERE id = $1', [id, 'client_owner']))[0].v;
  const addClient = (user, data) => asUser(user, () => q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [CLIENTS, data]));

  const mine = (await addClient(U.agent, { client_name: 'a', creation_source: 'manual' }))[0].id;
  assert.equal(await ownerOf(mine), U.agent, 'a client entered by hand stays its creator\'s');
  const chosen = (await addClient(U.agent, { client_name: 'b', creation_source: 'manual', client_owner: U.other }))[0].id;
  assert.equal(await ownerOf(chosen), U.other, 'an owner the form sends is kept');
  const imported = (await addClient(U.agent, { client_name: 'c', creation_source: 'import' }))[0].id;
  assert.equal(await ownerOf(imported), null, 'imports route as before');
  const nobody = (await q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [CLIENTS, { client_name: 'd', creation_source: 'manual' }]))[0].id;
  assert.equal(await ownerOf(nobody), null, 'no signed-in person, no owner from the creator');
  const adminMade = (await addClient(U.admin, { client_name: 'e', creation_source: 'manual' }))[0].id;
  assert.equal(await ownerOf(adminMade), null, 'someone who may not hold follow-ups does not become the owner');

  // Saved with the routing rules, then off.
  const saved = await asUser(U.agent, () => q(`SELECT public.app_sales_routing_save($1, 'interest_save', '{"mappings":[],"unknown_project":"any_available","cancelled_tasks_count":true,"creator_keeps_client":false}') AS r`, [WS]));
  assert.equal(saved[0].r.policy.creator_keeps_client, false);
  const off = (await addClient(U.agent, { client_name: 'f', creation_source: 'manual' }))[0].id;
  assert.equal(await ownerOf(off), null, 'with the setting off the client is routed');

  // ---------------------------------------------------------------- 5. preview
  const preview = async (user) => (await asUser(user, () => q(`SELECT public.app_sales_new_client_owner(NULL, 'call') AS p`)))[0].p;
  let p = await preview(U.agent);
  assert.equal(p.rule, 'routing'); assert.equal(p.creator_keeps, false); assert.equal(p.me_can_own, true);
  assert.notEqual(p.user_id, U.blind, 'the preview never names someone who cannot see clients');
  await q(`UPDATE app_sales_policy SET config = config || '{"creator_keeps_client":true}'`);
  p = await preview(U.agent);
  assert.deepEqual([p.rule, p.user_id, p.is_me], ['creator', U.agent, true]);
  await refused(() => asUser(U.admin, () => q(`SELECT public.app_sales_new_client_owner(NULL, 'call')`)), '42501');

  // ---------------------------------------------------------------- 3. routing sees the client
  const allocate = async (client, task) => (await q('SELECT app_private.sales_allocate($1, $2, now()) AS r', [task, client]))[0].r;
  const newTask = async (client, extra = {}) => (await q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [FOLLOWUPS, { client_id: client, followup_type: 'appointment_booking_call', ...extra }]))[0].id;
  // Everyone but «blind» is at capacity: overflow must not reach «blind».
  await q('INSERT INTO app_sales_agents(user_id, available) SELECT unnest($1::uuid[]), false', [[U.agent, U.other, U.rep, U.cover]]);
  const lone = (await q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [CLIENTS, { client_name: 'g' }]))[0].id;
  let r = await allocate(lone, await newTask(lone));
  assert.equal(r.sales_rep, null, 'nobody who may see clients is free: nobody, not the person without access');
  // Answered by someone without access: routing does not hand it to them.
  r = await allocate(lone, await newTask(lone, { initial_contact_satisfied: 'true', handled_by: U.blind }));
  assert.notEqual(r.sales_rep, U.blind);
  await db.exec(`SELECT set_config('alk.sales_assign_to', '${U.blind}', false)`);
  r = await allocate(lone, await newTask(lone));
  assert.notEqual(r.sales_rep, U.blind, 'an engine-named person without access is skipped');
  await db.exec(`SELECT set_config('alk.sales_assign_to', '', false)`);
  await q('UPDATE app_sales_agents SET available = true');
  r = await allocate(lone, await newTask(lone));
  assert.ok([U.agent, U.other, U.rep, U.cover].includes(r.sales_rep), 'overflow picks someone who may see clients');
  // An absence cover without access does not take the task.
  await q(`DELETE FROM test_scope WHERE user_id = $1`, [U.cover]);
  const owned = (await q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [CLIENTS, { client_name: 'h', client_owner: U.agent }]))[0].id;
  await q(`INSERT INTO app_member_absences VALUES ($1, $2, $3, now() - interval '1 day', now() + interval '1 day')`, [WS, U.agent, U.cover]);
  r = await allocate(owned, await newTask(owned));
  assert.equal(r.sales_rep, U.agent, 'the owner keeps it when the cover cannot see clients');
  await q('DELETE FROM app_member_absences');

  // ---------------------------------------------------------------- 4. appointment tasks
  const appt = (await q('INSERT INTO records(model_id, data) VALUES ($1, $2) RETURNING id', [APPTS, { client_id: owned, sales_rep: U.rep, appointment_date: new Date().toISOString() }]))[0].id;
  r = await allocate(owned, await newTask(owned, { followup_type: 'appointment_confirmation_call', appointment_id: appt }));
  assert.deepEqual([r.sales_rep, r.routing_reason], [U.rep, 'appointment_rep']);
  r = await allocate(owned, await newTask(owned, { followup_type: 'after_visit_call', next_action_rule: 'milestone:appointment_booked:1' }));
  assert.deepEqual([r.sales_rep, r.routing_reason], [U.rep, 'appointment_rep'], 'a milestone task finds the client\'s appointment');
  await q(`DELETE FROM test_scope WHERE user_id = $1`, [U.rep]);
  r = await allocate(owned, await newTask(owned, { followup_type: 'appointment_confirmation_call', appointment_id: appt }));
  assert.deepEqual([r.sales_rep, r.routing_reason], [U.agent, 'appointment_owner'], 'a rep who cannot see the client: the owner');

  // ---------------------------------------------------------------- 6. label only
  assert.match((await q(`SELECT label_ar FROM app_permission_catalog WHERE key = 'files.ai_review'`))[0].label_ar, /مكتبة الملفات/);
});
