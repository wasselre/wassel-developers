// Local PGlite checks for moving the legacy Sales settings into the Sales
// workspace (owner request, 2026-10-11; migration 20261011090000): the legacy
// agent sync trigger is gone (it rewrote workspace roles and per-person
// capacity, and removing someone removed them from the workspace), the legacy
// save refuses, and the workspace RPCs read and save per-person routing
// (takes new leads, project teams), project interest signals and the two
// routing rules — permission-checked, validated and audited — without touching
// roles, membership or capacity. Loads the same release-order migrations as the
// duty-roster checks, then this migration. Synthetic data only; nothing sent.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private; CREATE SCHEMA storage;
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
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT false $$;
CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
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
CREATE FUNCTION alkhoyool_private.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL, p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END $$;
CREATE FUNCTION public.record_save(p_model_id uuid,p_id uuid,p_data jsonb,p_created_by uuid DEFAULT NULL,p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path TO pg_catalog,alkhoyool_private,pg_temp
AS $fn$ SELECT alkhoyool_private.record_save(p_model_id,p_id,p_data,p_created_by,p_expected_version); $fn$;
GRANT USAGE ON SCHEMA alkhoyool_private TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_save(uuid,uuid,jsonb,uuid,integer), alkhoyool_private.record_save(uuid,uuid,jsonb,uuid,integer) TO authenticated;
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
await load('_alkhoyool_sales_operating_model.sql');
await db.exec(`INSERT INTO models(name) VALUES('appointments'),('visits'),('offer_prices'),('reservations'),('ownership_transfer'),('phone_calls'),('chats'),('all_projects'),('our_projects')`);
await db.exec(`INSERT INTO models(name, schema) VALUES
  ('clients','{"sections":[{"id":"s","fields":[{"id":"stage","name":"client_stage","options":[]},{"id":"status","name":"client_status","options":[]}]}]}'),
  ('followups','{"sections":[{"id":"s","fields":[{"id":"result","name":"call_result","options":[{"id":"o1","value":"no_answer"}]},{"id":"type","name":"followup_type","options":[]}]}]}'),
  ('financing','{"sections":[{"id":"s","fields":[{"id":"fs","name":"financing_status","options":[{"id":"f1","value":"documents_required"},{"id":"f2","value":"completed"}]}]}]}'),
  ('units','{"sections":[{"id":"main","fields":[{"id":"status","name":"unit_status","type":"dropdown","options":[]}]}]}')`);
await load('_alkhoyool_inventory_commercial.sql');
for (const suffix of ['_alkhoyool_whatsapp_connection_structure.sql', '_alkhoyool_sales_process_stages.sql', '_alkhoyool_reservation_documents.sql',
  '_alkhoyool_reservation_entry_controls.sql', '_alkhoyool_manychat_read_mirror.sql', '_alkhoyool_manychat_client_links.sql', '_alkhoyool_manychat_replies.sql',
  '_alkhoyool_manychat_inbox.sql', '_alkhoyool_manychat_automatic_links.sql', '_alkhoyool_manychat_inbox_previews.sql', '_alkhoyool_manychat_cloud_collector.sql',
  '_alkhoyool_workspaces_access.sql']) await load(suffix);
await db.exec(`INSERT INTO alk_system_owners(user_id) VALUES('${U.owner}')`);
for (const suffix of ['_alkhoyool_manychat_notifications.sql', '_alkhoyool_sales_inventory_access.sql', '_alkhoyool_retire_legacy_access.sql',
  '_alkhoyool_level_zero_coverage.sql', '_alkhoyool_level_zero_response.sql', '_alkhoyool_level_zero_next_action.sql',
  '_alkhoyool_level_zero_journey.sql', '_alkhoyool_level_zero_monitoring.sql']) await load(suffix);
// Main's Maqsam importer runs its staging with alkhoyool.maqsam_import =
// client_link_only so the Level Zero call trigger skips imported calls
// (20261010145241 recreates the trigger with this condition; the rest of that
// migration needs the production file and storage tables, not loaded here).
await db.exec(`CREATE OR REPLACE TRIGGER zz_alk_capture_call AFTER INSERT OR UPDATE OF status ON public.call_logs FOR EACH ROW
  WHEN (pg_catalog.current_setting('alkhoyool.maqsam_import', true) IS DISTINCT FROM 'client_link_only') EXECUTE FUNCTION alkhoyool_private.capture_call_log()`);
for (const suffix of ['_alkhoyool_maqsam_incoming_alerts.sql', '_alkhoyool_maqsam_voice_receiving.sql', '_alkhoyool_sales_remove_offers_and_payment_followup.sql',
  '_alkhoyool_sales_schedules_service_rules.sql', '_alkhoyool_sales_duty_roster.sql']) await load(suffix);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn) => { await as(user); try { return await fn(); } finally { await reset(); } };
const SALES = await scalar(`select id from alk_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from alk_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.alk_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const cover = async (action, payload) => scalar('select public.alk_coverage_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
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
const openOfType = async (cid, type) => (await openOf(cid)).find((t) => typeOf(t) === type);
const rep = (t) => who(Array.isArray(t.data.sales_rep) ? t.data.sales_rep[0] : t.data.sales_rep);
const tick = async (local) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.alk_ops_tick($1)', [riyadh(local)]); } finally { await reset(); } };
const reportAt = async (fromLocal, toLocal, nowLocal) => scalar('select alkhoyool_private.lz_report($1,$2,$3,null,true,$4)', [SALES, riyadh(fromLocal), riyadh(toLocal), riyadh(nowLocal)]);
const holders = async (duty, local) => (await q('select * from alkhoyool_private.duty_holders($1,$2,$3)', [SALES, duty, riyadh(local)]))
  .map((r) => (r.covering_for ? `${who(r.user_id)}(for ${who(r.covering_for)})` : who(r.user_id)));
const route = async (duty, cid, local) => {
  const r = (await q('select * from alkhoyool_private.duty_route_at($1,$2,$3,$4,null)', [SALES, duty, cid, riyadh(local)]))[0];
  return { user: r.user_id ? who(r.user_id) : null, rule: r.rule, at: iso(r.routed_at) };
};
const due = async (what, local) => {
  const r = (await q('select * from alkhoyool_private.sr_due($1, alkhoyool_private.sr_rule($1,$2), $3)', [SALES, what, riyadh(local)]))[0];
  return { scheduled: iso(r.scheduled_at), due: iso(r.due_at), inside: r.inside };
};
const rule = async (what) => scalar('select alkhoyool_private.sr_rule($1,$2)', [SALES, what]);
const saveRule = async (user, patch) => {
  const current = (await scalar('select to_jsonb(r) from alk_service_rules r where workspace_id=$1 and key=$2', [SALES, patch.key])) ?? {};
  return asUser(user, () => cover('service_rule_save', { ...current, ...patch }));
};
const rejects = async (promise, pattern) => { await assert.rejects(promise, pattern); await reset(); };
const notes = async (user, kind) => q(`select * from notifications where user_id=$1 and kind=$2 order by created_at, id`, [user, kind]);
const logged = async (user, kind) => q(`select * from alk_escalation_log where user_id=$1 and kind=$2 order by at, id`, [user, kind]);

// ManyChat mirror and call fixtures.
let seq = 0;
const HUMAN = { kind: 'text', bot: false, senderSource: { user_id: '77' }, authorLabel: 'Synthetic agent' };
const wa = (phone) => phone.replace(/^0/, '966');
const mcContact = async (contact, phone, profile = {}) => q(`insert into alkhoyool_manychat_contacts(account_id,contact_id,display_name,phone,whatsapp_id,profile)
  values('1569714',$1,'Synthetic',$2,$3,$4) on conflict do nothing`, [contact, phone, wa(phone), JSON.stringify(profile)]);
const message = async (contact, local, direction = 'in', payload = null) => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'message',$3,0,$4,$5,$6,'Synthetic message',$7)`,
    [contact, 'key' + seq, 'event' + seq, direction, seq, riyadh(local), JSON.stringify(payload ?? (direction === 'out' ? HUMAN : { kind: 'text' }))]);
};
const tagAdded = async (contact, local, tag) => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'system',$3,0,null,$4,$5,'',$6)`,
    [contact, 'key' + seq, 'event' + seq, seq, riyadh(local), JSON.stringify({ sourceEventType: 'tag_added', model: { tag_name: tag } })]);
};
const call = async (fields) => {
  const id = fields.id ?? crypto.randomUUID();
  await q(`insert into call_logs(id,channel_id,direction,status,caller_number,callee_number,contact_phone,agent_user_id,agent_name,pickup_time,creation_time,provider)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'maqsam')`, [id, uuid(900), fields.direction ?? 'inbound', fields.status, fields.direction === 'outbound' ? '0110000000' : fields.phone,
    fields.direction === 'outbound' ? fields.phone : '0110000000', fields.phone, fields.agent ?? null, fields.agent ? who(fields.agent) : null,
    fields.pickup ? riyadh(fields.pickup) : null, riyadh(fields.at)]);
  return id;
};
const contactOf = async (callId) => (await q(`select * from alk_contacts where source_table='call_logs' and source_id=$1`, [callId]))[0];
const obligationOf = async (phone) => (await q(`select * from alk_response_obligations where customer_phone=$1 order by created_at desc limit 1`, [wa(phone)]))[0];

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) {
    console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ') ?? '');
    await reset(); console.error('system alerts:', JSON.stringify(await q(`select kind, detail from system_alerts order by id desc limit 5`)));
    process.exit(1);
  }
}

// ---------------------------------------------------------------- people: roles only (no shifts)
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.salma, role_ids: [await role('agent')] });
await reset();

await load('_alkhoyool_sales_settings_into_workspace.sql');
const routing = async (action, payload) => scalar('select public.alk_sales_routing_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const routingGet = async () => scalar('select public.alk_sales_routing_workspace($1)', [SALES]);
const P1 = await insert('all_projects', { project_name: 'Synthetic Lavender' });
const P2 = await insert('all_projects', { project_name: 'Synthetic Sama' });
const rolesOf = async (u) => (await q(`select r.key from alk_workspace_members m join alk_workspace_member_roles mr on mr.member_id=m.id join alk_workspace_roles r on r.id=mr.role_id
  where m.workspace_id=$1 and m.user_id=$2 order by r.key`, [SALES, u])).map((r) => r.key);
const audits = async (action) => (await q(`select payload from alk_access_audit where workspace_id=$1 and action=$2 order by at, ctid`, [SALES, action])).map((r) => r.payload);

await test('the legacy agent sync trigger is gone and the legacy save refuses (it used to rewrite roles and capacity)', async () => {
  assert.equal(await scalar(`select count(*)::int from pg_trigger where tgname='alk_sales_agent_sync'`), 0);
  assert.equal(await scalar(`select count(*)::int from pg_proc where proname='sales_agent_sync'`), 0);
  await rejects(asUser(U.owner, () => q('select public.alk_sales_settings_save($1)', [JSON.stringify({ policy: {}, agents: [], mappings: [] })])), /moved to Settings/);
});

await test('reading: every active member with routing defaults (takes new leads, no project team), the signals and the two rules; settings access required', async () => {
  const r = await asUser(U.owner, routingGet);
  assert.deepEqual(r.members.map((m) => who(m.user_id)).sort(), ['ahmed', 'manager', 'nora', 'salma', 'yusuf']);
  assert.ok(r.members.every((m) => m.available === true && m.project_ids.length === 0));
  assert.deepEqual(r.mappings, []);
  assert.deepEqual(r.policy, { unknown_project: 'any_available', cancelled_tasks_count: true });
  assert.deepEqual(r.projects.map((p) => p.name), ['Synthetic Lavender', 'Synthetic Sama'], 'the portfolio projects to pick from');
  await rejects(asUser(U.outsider, routingGet), /Workspace settings access required/);
  await rejects(asUser(U.yusuf, routingGet), /Workspace settings access required/);
});

await test('per person: takes new leads and project teams save without touching roles, membership or capacity; validated and audited', async () => {
  await q('insert into alk_capacity(workspace_id,user_id,task_type_id,per_day) values($1,$2,null,7)', [SALES, U.nora]);
  const capacity = () => scalar('select per_day from alk_capacity where workspace_id=$1 and user_id=$2 and task_type_id is null', [SALES, U.nora]);
  const before = { roles: await rolesOf(U.nora), capacity: await capacity() };
  const r = await asUser(U.owner, () => routing('member_routing_save', { user_id: U.nora, available: false, project_ids: [P1, P2, P1] }));
  const nora = r.members.find((m) => m.user_id === U.nora);
  assert.equal(nora.available, false);
  assert.deepEqual([...nora.project_ids].sort(), [P1, P2].sort());
  assert.deepEqual(await rolesOf(U.nora), before.roles, 'roles untouched');
  assert.equal(await capacity(), before.capacity, 'capacity untouched');
  assert.equal(await scalar('select status from alk_workspace_members where workspace_id=$1 and user_id=$2', [SALES, U.nora]), 'active');
  await asUser(U.owner, () => routing('member_routing_save', { user_id: U.nora, available: true, project_ids: [] }));
  const log = await audits('member_routing_save');
  assert.equal(log.length, 2);
  assert.equal(log[1].previous.available, false, 'the audit keeps the previous value');
  await rejects(asUser(U.owner, () => routing('member_routing_save', { user_id: U.outsider, available: true, project_ids: [] })), /Not an active member/);
  await rejects(asUser(U.owner, () => routing('member_routing_save', { user_id: U.nora, available: true, project_ids: [crypto.randomUUID()] })), /Unknown project/);
  await rejects(asUser(U.owner, () => routing('member_routing_save', { user_id: U.nora, available: 'yes', project_ids: [] })), /available must be true or false/);
  await rejects(asUser(U.yusuf, () => routing('member_routing_save', { user_id: U.yusuf, available: false, project_ids: [] })), /Permission required: workspace.members.manage/);
});

await test('project interest signals and the two rules: replaced as a set, validated, other Sales timings kept, the resolver uses them, audited', async () => {
  await q(`update alk_sales_policy set config = config || '{"hot_lead_minutes":7}'::jsonb`);
  const r = await asUser(U.owner, () => routing('interest_save', {
    mappings: [{ signal: 'form', value: ' F-1 ', project_id: P1 }, { signal: 'campaign', value: 'C-9', project_id: P2 }, { signal: 'form', value: 'F-1', project_id: P1 }],
    unknown_project: 'manager_queue', cancelled_tasks_count: false,
  }));
  assert.deepEqual(r.mappings.map((m) => [m.signal, m.value, m.project_id]), [['campaign', 'C-9', P2], ['form', 'F-1', P1]]);
  assert.deepEqual(r.policy, { unknown_project: 'manager_queue', cancelled_tasks_count: false });
  assert.equal(await scalar(`select (config->>'hot_lead_minutes')::int from alk_sales_policy`), 7, 'other timings kept');
  assert.equal((await scalar(`select alkhoyool_private.sales_resolve_project('{"form_id":"F-1"}'::jsonb)`)).main_project_id, P1);
  assert.equal((await scalar(`select alkhoyool_private.sales_resolve_project('{"form_id":"F-1","campaign_id":"C-9"}'::jsonb)`)).project_interest_state, 'ambiguous');
  const again = await asUser(U.owner, () => routing('interest_save', { mappings: [{ signal: 'ad', value: 'A-1', project_id: P2 }] }));
  assert.deepEqual(again.mappings.map((m) => m.value), ['A-1'], 'replaced as a set');
  assert.deepEqual(again.policy, { unknown_project: 'manager_queue', cancelled_tasks_count: false }, 'rules left out are unchanged');
  await rejects(asUser(U.owner, () => routing('interest_save', { mappings: [{ signal: 'tv', value: 'x', project_id: P1 }] })), /form, campaign or ad/);
  await rejects(asUser(U.owner, () => routing('interest_save', { mappings: [{ signal: 'ad', value: '  ', project_id: P1 }] })), /needs its form, campaign or ad ID/);
  await rejects(asUser(U.owner, () => routing('interest_save', { mappings: [{ signal: 'ad', value: 'A', project_id: crypto.randomUUID() }] })), /needs a project/);
  await rejects(asUser(U.owner, () => routing('interest_save', { mappings: [], unknown_project: 'anyone' })), /unknown_project/);
  await rejects(asUser(U.yusuf, () => routing('interest_save', { mappings: [] })), /Permission required: workspace.settings.manage/);
  await rejects(asUser(U.owner, () => routing('anything', {})), /Unknown action/);
  const log = await audits('interest_save');
  assert.equal(log.length, 2);
  assert.equal(log[1].previous.mappings.length, 2, 'the audit keeps the previous signals');
});

await test('only the Sales workspace; anon cannot call either function', async () => {
  const other = await scalar(`select id from alk_workspaces where kind<>'sales' limit 1`);
  if (other) await rejects(asUser(U.owner, () => q('select public.alk_sales_routing_workspace($1)', [other])), /Unknown Sales workspace/);
  assert.equal(await scalar(`select has_function_privilege('anon','public.alk_sales_routing_save(uuid,text,jsonb)','EXECUTE')`), false);
  assert.equal(await scalar(`select has_function_privilege('anon','public.alk_sales_routing_workspace(uuid)','EXECUTE')`), false);
  assert.equal(await scalar(`select has_function_privilege('authenticated','public.alk_sales_routing_save(uuid,text,jsonb)','EXECUTE')`), true);
});

console.log(`\n${passed} sales routing settings database checks passed (synthetic data; nothing sent).`);
await db.close();
