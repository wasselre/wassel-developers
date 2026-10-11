// Local PGlite checks for ManyChat signals (owner decisions, 2026-10-11;
// migration 20261011093000, docs/manychat-signals.md): the seeded mapping by
// tag ID; project interest per client and project (levels, a model tag that
// takes the contact's latest project, campaigns, rebuild on link); sales
// requests (task for the duty holder, deadline from the official WhatsApp
// rule, repeats, first reply by ManyChat message, call tap or outbound call,
// out-of-order replies); rule 1's "any mapped sales request" clock;
// ManyChat users ↔ members by ManyChat email (credit and re-credit);
// maintenance moving a new number's first call to customer service; the
// registration form (name, other phone, possible duplicate); the settings,
// client and board RPCs with their permissions; the backfills; replying from
// the app switched off.
//
// Loads the real migrations in release order (as the duty-roster checks, plus
// the Sales-settings move and this migration). Synthetic data only; times are
// a synthetic week (Sun 2027-01-03 …, Riyadh) except the backfill windows,
// which are relative to the real clock.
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

// The projects the seeded mapping names (all_projects.project_name).
await db.exec(`INSERT INTO records(model_id, data) SELECT m.id, jsonb_build_object('project_name', n) FROM models m,
  unnest(ARRAY['سما الخيول العربية','الخيول 58','سكينة','ديار الخيول','الخيول 70','الخيول 25','ابتاون لايت']) n WHERE m.name = 'all_projects'`);
await db.exec(`INSERT INTO alkhoyool_manychat_reply_settings(account_id, requests_enabled, worker_enabled) VALUES ('1569714', true, true)
  ON CONFLICT (account_id) DO UPDATE SET requests_enabled = true, worker_enabled = true`);
for (const suffix of ['_alkhoyool_sales_settings_into_workspace.sql', '_alkhoyool_manychat_signals.sql', '_alkhoyool_go_live_task_scope.sql']) await load(suffix);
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


// ---------------------------------------------------------------- ManyChat signal fixtures
const sys = async (contact, local, type, modelJson, at = null) => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'system',$3,0,null,$4,$5,'',$6)`,
    [contact, 'key' + seq, 'event' + seq, seq, at ?? riyadh(local), JSON.stringify({ sourceEventType: type, model: modelJson })]);
  return 'event' + seq;
};
const tag = (contact, local, id, title = '') => sys(contact, local, 'tag_added', { tag_id: Number(id), title });
const field = (contact, local, id, value, caption = '') => sys(contact, local, 'user_cuf_set', { field_id: Number(id), value, field_caption: caption });
const project = async (name) => scalar(`select r.id from records r join models m on m.id=r.model_id where m.name='all_projects' and r.data->>'project_name'=$1`, [name]);
const P = { sama: await project('سما الخيول العربية'), p58: await project('الخيول 58'), sak: await project('سكينة'), diyar: await project('ديار الخيول') };
const interestOf = async (cid) => q(`select project_id, level, model, campaign, sales_requests, level_at from alk_client_project_interest where client_id=$1 order by level desc, project_id`, [cid]);
const requestsOf = async (phone) => q(`select * from alk_sales_requests where customer_phone=$1 order by requested_at`, [wa(phone)]);
const link = async (contact, cid) => q(`insert into alkhoyool_manychat_client_links(account_id, contact_id, client_id, matched_phone)
  values('1569714',$1,$2,(select public.ksa_phone_canon(phone) from alkhoyool_manychat_contacts where contact_id=$1)) on conflict (account_id, contact_id) do update set client_id = excluded.client_id`, [contact, cid]);
const msgAt = async (contact, at) => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'message',$3,0,'in',$4,$5,'Synthetic message','{"kind":"text"}')`, [contact, 'key' + seq, 'event' + seq, seq, at]);
};
const settings = async (user) => asUser(user, () => scalar('select public.alk_manychat_settings($1)', [SALES]));
const saveMc = async (user, action, payload) => asUser(user, () => scalar('select public.alk_manychat_settings_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]));
const clientOf = async (phone) => scalar(`select r.id from records r join models m on m.id=r.model_id where m.name='clients' and public.ksa_phone_canon(r.data->>'phone_number')=$1`, [wa(phone)]);
const clientManychat = async (user, cid) => asUser(user, () => scalar('select public.alk_client_manychat($1)', [cid]));
const AGENT = (id, name) => ({ kind: 'text', bot: false, senderSource: { user_id: id, user_name: name }, authorLabel: name });

// People and capture: as the duty-roster checks (roles only, capture on since well before the synthetic week).
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await reset();
for (const [i, u] of [U.manager, U.ahmed, U.yusuf, U.nora].entries()) {
  await q(`update alk_workspace_members set created_at = $2 where workspace_id=$1 and user_id=$3`, [SALES, new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), u]);
}
const captureOn = async () => {
  await q(`update alk_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-12-01T00:00:00Z'::text)) where id=$1`, [SALES]);
};
const captureOff = async () => q(`update alk_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', false, 'since', null)) where id=$1`, [SALES]);

await test('seed: the flow audit by tag ID (SAMA «مهتم» is the sales request, SAMA «…مبيعات» is ignored, shared model tags have no project), rule 1 counts any mapped sales request, replying from the app is off', async () => {
  const sig = async (id) => (await q(`select meaning, project_id, model, campaign from alk_manychat_signals where workspace_id=$1 and source_id=$2 and field_value=''`, [SALES, id]))[0];
  assert.ok(await scalar(`select count(*)::int from alk_manychat_signals where workspace_id=$1`, [SALES]) >= 140);
  assert.deepEqual(await sig('96578433'), { meaning: 'sales_request', project_id: P.sama, model: null, campaign: null });
  assert.equal((await sig('89349521')).meaning, 'ignore', 'added by back / no thanks despite its name');
  assert.deepEqual(await sig('98092221'), { meaning: 'register_interest', project_id: null, model: 'A', campaign: null });
  assert.deepEqual(await sig('48389296'), { meaning: 'project_view', project_id: P.p58, model: null, campaign: null });
  assert.equal((await sig('51347265')).meaning, 'maintenance');
  assert.deepEqual(await sig('98469997'), { meaning: 'campaign', project_id: P.sama, model: null, campaign: 'Samma-Priv-2' });
  assert.equal((await sig('15018444')).meaning, 'registration_name');
  const r1 = await rule('message_reply');
  assert.equal(r1.clock_start, 'salesperson_requested');
  assert.deepEqual(r1.clock_signal, { kind: 'mapped', value: '', event_type: '', field: '', human_session_hours: 24 });
  assert.equal(await scalar(`select alkhoyool_private.sr_signal_configured(alkhoyool_private.sr_rule($1,'message_reply'))`, [SALES]), true);
  assert.deepEqual((await q(`select requests_enabled, worker_enabled from alkhoyool_manychat_reply_settings`))[0], { requests_enabled: false, worker_enabled: false });
  // The rule editor saves the new kind.
  await saveRule(U.owner, { key: 'official_whatsapp_reply', clock_signal: { kind: 'mapped', value: '', event_type: '', field: '', human_session_hours: 12 } });
  assert.equal((await rule('message_reply')).clock_signal.human_session_hours, 12);
  await saveRule(U.owner, { key: 'official_whatsapp_reply', clock_signal: { kind: 'mapped', value: '', event_type: '', field: '', human_session_hours: 24 } });
  const current = await scalar(`select to_jsonb(r) from alk_service_rules r where key='official_whatsapp_reply'`);
  await rejects(asUser(U.owner, () => cover('service_rule_save', { ...current, clock_signal: { kind: 'magic' } })), /none, tag, event or mapped/);
});

await test('project interest (capture off — enrichment only): levels per project, a model tag takes the contact’s latest project, campaigns, timeline; no tasks', async () => {
  await captureOff();
  const cid = await client('0501000001');
  await mcContact('91001', '0501000001');
  await link('91001', cid);
  await tag('91001', '2027-01-03T10:00', '98469997', 'Samma-Priv-2');          // campaign SAMA (no level)
  await field('91001', '2027-01-03T10:01', '15043260', 'yes', 'ضغط بيانات المشروع'); // project shown: SAMA through the campaign
  await tag('91001', '2027-01-03T10:02', '98482493');                            // SAMA location
  await tag('91001', '2027-01-03T10:03', '98092257');                            // model AC → SAMA (latest project)
  await tag('91001', '2027-01-03T10:05', '53222218');                            // 58 location
  await tag('91001', '2027-01-03T10:06', '53223570');                            // ignored (58 back)
  await field('91001', '2027-01-03T10:07', '15043260', 'false');                  // a false value never counts
  const rows = await interestOf(cid);
  assert.deepEqual(rows.map((r) => [r.project_id, r.level, r.model, r.campaign, r.sales_requests]),
    [[P.sama, 3, 'AC', 'Samma-Priv-2', 0], [P.p58, 2, null, null, 0]]);
  assert.deepEqual(Object.keys(rows[0].level_at).sort(), ['1', '2', '3']);
  assert.equal(await scalar(`select count(*)::int from alk_manychat_signal_events where client_id=$1`, [cid]), 5);
  assert.equal(await scalar(`select count(*)::int from alk_sales_requests`), 0, 'no requests while capture is off');
  // The same event again is ignored (idempotent).
  await q(`select alkhoyool_private.mc_apply_event(i, true) from alkhoyool_manychat_items i where contact_id='91001' and item_kind='system'`);
  assert.equal(await scalar(`select count(*)::int from alk_manychat_signal_events where client_id=$1`, [cid]), 5);
  const view = await clientManychat(U.owner, cid);
  assert.equal(view.interest[0].project_name, 'سما الخيول العربية');
  assert.equal(view.timeline.length, 5);
  assert.equal(view.timeline[0].kind, 'location');
});

await test('a contact linked later (new client) brings its earlier signals; interest is rebuilt', async () => {
  await mcContact('91002', '0501000002');
  await tag('91002', '2027-01-03T09:00', '48389608');   // سكينة shown, no client yet
  await tag('91002', '2027-01-03T09:01', '53222270');   // سكينة visit request
  assert.equal(await scalar(`select count(*)::int from alk_manychat_signal_events where contact_id='91002' and client_id is null`), 2);
  const cid = await client('0501000002');
  await link('91002', cid);
  assert.deepEqual((await interestOf(cid)).map((r) => [r.project_id, r.level]), [[P.sak, 4]]);
});

await test('sales request (capture on): task for the WhatsApp-replies duty holder, due in 5 minutes, notification; the obligation clock starts at the request; a repeat attaches; the first person’s reply answers it', async () => {
  await captureOn();
  await mcContact('91003', '0501000003');
  await message('91003', '2027-01-03T10:00');                                   // new number → client (Level Zero capture)
  const cid = await clientOf('0501000003');
  assert.ok(cid, 'client created by capture');
  await link('91003', cid);
  const ob0 = await obligationOf('0501000003');
  assert.equal(ob0.clock_basis, 'first_message_fallback', 'before any request was ever seen, the first message starts the clock (Level Zero rule)');
  await tag('91003', '2027-01-03T10:01', '89349520');                           // SAMA shown
  await tag('91003', '2027-01-03T10:02', '96578433');                           // talk to sales (SAMA «مهتم»)
  let reqs = await requestsOf('0501000003');
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].project_id, P.sama);
  assert.equal(iso(reqs[0].due_at), riyadh('2027-01-03T10:07'));
  assert.equal(reqs[0].inside_hours, true);
  assert.equal(who(reqs[0].assigned_user_id), 'ahmed', 'Sunday 10:00: customer service holds WhatsApp replies');
  const task = await data(reqs[0].task_id);
  assert.equal(typeOf({ data: task }), 'sales_request');
  assert.equal(task.followup_status, 'open');
  assert.equal(task.sales_request_project_id, P.sama);
  assert.equal(iso(task.service_due_at), riyadh('2027-01-03T10:07'));
  assert.equal((await notes(U.ahmed, 'level_zero_sales_request')).length, 1);
  // A second request before any reply attaches to it.
  await field('91003', '2027-01-03T10:03', '15043268', 'yes');
  reqs = await requestsOf('0501000003');
  assert.equal(reqs.length, 1);
  assert.equal(reqs[0].repeats, 1);
  // Interest: SAMA level 5, two requests.
  assert.deepEqual((await interestOf(cid)).map((r) => [r.project_id, r.level, r.sales_requests]), [[P.sama, 5, 2]]);
  // A bot message is not a reply; a person's ManyChat message 3 minutes later is.
  await message('91003', '2027-01-03T10:04', 'out', { kind: 'text', bot: true });
  assert.equal((await requestsOf('0501000003'))[0].first_reply_at, null);
  await message('91003', '2027-01-03T10:05', 'out', AGENT('77', 'Ahmed (ManyChat)'));
  reqs = await requestsOf('0501000003');
  assert.equal(iso(reqs[0].first_reply_at), riyadh('2027-01-03T10:05'));
  assert.equal(reqs[0].reply_via, 'manychat');
  assert.equal(reqs[0].replier_label, 'Ahmed (ManyChat)');
  assert.equal(reqs[0].replied_by, null, 'no ManyChat email yet');
  // The agent is known from the message.
  assert.deepEqual((await q(`select manychat_user_id, name, email from alkhoyool_manychat_agents where manychat_user_id='77'`))[0], { manychat_user_id: '77', name: 'Ahmed (ManyChat)', email: null });
  // Rule 1: the request was seen; the obligation is answered by that reply.
  assert.ok(await scalar(`select signal_seen_at from alk_service_rules where key='official_whatsapp_reply'`));
  const ob = await obligationOf('0501000003');
  assert.ok(ob.events.some((e) => e.event === 'salesperson_requested'));
  assert.equal(ob.status, 'responded');
  assert.equal(ob.responded_by, null);
  // Now a bot conversation waits for the request: the clock starts at it.
  await mcContact('9100300', '0501000300');
  await message('9100300', '2027-01-03T10:20');
  assert.equal(await obligationOf('0501000300'), undefined, 'waiting for the customer to ask for a salesperson');
  await link('9100300', await clientOf('0501000300'));
  await tag('9100300', '2027-01-03T10:25', '53222191');
  const ob2 = await obligationOf('0501000300');
  assert.equal(ob2.clock_basis, 'salesperson_requested');
  assert.equal(iso(ob2.clock_started_at), riyadh('2027-01-03T10:25'));
  assert.equal(iso(ob2.due_at), riyadh('2027-01-03T10:30'));
  // After the reply a new request opens a new row (the open task is reused).
  await tag('91003', '2027-01-03T11:00', '96578433');
  reqs = await requestsOf('0501000003');
  assert.equal(reqs.length, 2);
  assert.equal(reqs[1].task_id, reqs[0].task_id, 'the open sales_request task is reused');
});

await test('ManyChat users ↔ members: the member’s ManyChat email matched to the team list credits past and future replies (requests, obligations, messages)', async () => {
  await rejects(saveMc(U.yusuf, 'member_email_save', { user_id: U.ahmed, manychat_email: 'ahmed@alkhoyool.test' }), /workspace.members.manage/);
  await rejects(saveMc(U.owner, 'member_email_save', { user_id: U.ahmed, manychat_email: 'not an email' }), /Enter the email/);
  await saveMc(U.owner, 'member_email_save', { user_id: U.ahmed, manychat_email: ' Ahmed@Alkhoyool.test ' });
  assert.equal(await scalar(`select manychat_email from alk_member_profiles where user_id=$1`, [U.ahmed]), 'ahmed@alkhoyool.test');
  await rejects(saveMc(U.owner, 'member_email_save', { user_id: U.yusuf, manychat_email: 'ahmed@alkhoyool.test' }), /Another member/);
  // Not yet credited: the ManyChat team list has no email for user 77.
  assert.equal((await requestsOf('0501000003'))[0].replied_by, null);
  // The team list arrives (service role).
  await rejects(asUser(U.owner, () => scalar(`select public.alk_manychat_agents_import($1)`, [JSON.stringify([{ manychat_user_id: '77', email: 'ahmed@alkhoyool.test' }])])), /permission denied/);
  await db.exec('SET ROLE service_role');
  assert.equal(await scalar(`select public.alk_manychat_agents_import($1)`, [JSON.stringify([{ manychat_user_id: '77', name: 'Ahmed', email: 'AHMED@alkhoyool.test' }, { manychat_user_id: 'x' }])]), 1);
  await reset();
  assert.equal(who((await requestsOf('0501000003'))[0].replied_by), 'ahmed');
  const ob = await obligationOf('0501000003');
  assert.equal(who(ob.responded_by), 'ahmed', 'the obligation is credited');
  assert.equal(who(await scalar(`select responded_by from alk_contacts where customer_phone=$1 and outcome='reply'`, [wa('0501000003')])), 'ahmed');
  // A new reply is credited at once.
  await tag('91003', '2027-01-03T12:00', '53222191');
  await message('91003', '2027-01-03T12:02', 'out', AGENT('77', 'Ahmed'));
  const last = (await requestsOf('0501000003')).at(-1);
  assert.equal(who(last.replied_by), 'ahmed');
  const s = await settings(U.owner);
  assert.equal(s.agents.find((a) => a.manychat_user_id === '77').user_id, U.ahmed);
  assert.equal(s.members.find((m) => m.user_id === U.ahmed).manychat_user_id, '77');
});

await test('reply collected before the request (out of order), a call tap on the task, and an outbound call each answer a request', async () => {
  await mcContact('91004', '0501000004');
  await message('91004', '2027-01-03T13:00');
  const cid = await clientOf('0501000004');
  await link('91004', cid);
  await message('91004', '2027-01-03T13:06', 'out', AGENT('77', 'Ahmed'));        // the reply arrives first in the mirror …
  await tag('91004', '2027-01-03T13:05', '53222196');                               // … the request (13:05) after it
  let r = (await requestsOf('0501000004'))[0];
  assert.equal(iso(r.first_reply_at), riyadh('2027-01-03T13:06'));
  assert.equal(who(r.replied_by), 'ahmed');
  // Call tap.
  await mcContact('91005', '0501000005');
  await message('91005', '2027-01-03T14:00');
  const cid5 = await clientOf('0501000005');
  await link('91005', cid5);
  await tag('91005', '2027-01-03T14:01', '53222196');
  r = (await requestsOf('0501000005'))[0];
  // The tap's server time (as alk_followup_call_tap stamps it) inside the synthetic week.
  await q(`update records set data = data || jsonb_build_object('call_started_at', $2::text, 'call_started_by', $3::text) where id=$1`, [r.task_id, riyadh('2027-01-03T14:03'), U.ahmed]);
  r = (await requestsOf('0501000005'))[0];
  assert.equal(r.reply_via, 'call_tap');
  assert.equal(who(r.replied_by), 'ahmed');
  // Outbound call.
  await mcContact('91006', '0501000006');
  await message('91006', '2027-01-03T14:10');
  await link('91006', await clientOf('0501000006'));
  await tag('91006', '2027-01-03T14:11', '53222191');
  await call({ direction: 'outbound', status: 'completed', phone: '0501000006', agent: U.ahmed, at: '2027-01-03T14:12', pickup: '2027-01-03T14:12' });
  r = (await requestsOf('0501000006'))[0];
  assert.equal(r.reply_via, 'call');
  assert.equal(iso(r.first_reply_at), riyadh('2027-01-03T14:12'));
});

await test('outside the hours: a Sunday-night request is due 15 minutes after Monday’s opening (the rule’s setting)', async () => {
  await mcContact('91007', '0501000007');
  await message('91007', '2027-01-03T23:00');
  await link('91007', await clientOf('0501000007'));
  await tag('91007', '2027-01-03T23:01', '53222191');
  const r = (await requestsOf('0501000007'))[0];
  assert.equal(r.inside_hours, false);
  assert.equal(iso(r.due_at), riyadh('2027-01-04T08:15'));
});

await test('maintenance: a new number’s unanswered first call moves to a customer-service maintenance task; an existing client keeps its sales work', async () => {
  await mcContact('91008', '0501000008');
  await message('91008', '2027-01-04T09:00');
  const cid = await clientOf('0501000008');
  await link('91008', cid);
  assert.ok(await openOfType(cid, 'appointment_booking_call'), 'the new lead’s first call');
  await tag('91008', '2027-01-04T09:01', '51347265');
  assert.equal(await openOfType(cid, 'appointment_booking_call'), undefined);
  const cancelled = (await tasksOf(cid)).find((t) => typeOf(t) === 'appointment_booking_call');
  assert.equal(cancelled.data.cancel_reason, 'maintenance');
  const m = await openOfType(cid, 'maintenance_request');
  assert.ok(m);
  assert.equal(rep(m), 'ahmed', 'customer service');
  // Existing client with an owner's follow-up: unchanged, plus maintenance.
  const old = await client('0501000009', { client_owner: U.yusuf });
  await mcContact('91009', '0501000009');
  await link('91009', old);
  await message('91009', '2027-01-04T09:30');
  const before = (await openOf(old)).map(typeOf).sort();
  await tag('91009', '2027-01-04T09:31', '53235351');
  const after = (await openOf(old)).map(typeOf).sort();
  assert.deepEqual(after, [...before, 'maintenance_request'].sort());
  assert.equal(await scalar(`select count(*)::int from alk_sales_requests where customer_phone=$1`, [wa('0501000009')]), 0);
});

await test('registration form: the name replaces an automatic name only; a different phone becomes Other phone, or a possible duplicate when it belongs to another client', async () => {
  await mcContact('910010', '0501000010');
  await message('910010', '2027-01-04T10:00');
  const cid = await clientOf('0501000010');
  await link('910010', cid);
  assert.equal((await data(cid)).client_name, 'Synthetic', 'created with the WhatsApp display name');
  await field('910010', '2027-01-04T10:01', '15018444', 'محمد العتيبي');
  assert.equal((await data(cid)).client_name, 'محمد العتيبي');
  await field('910010', '2027-01-04T10:02', '15018444', 'abc123');
  assert.equal((await data(cid)).client_name, 'محمد العتيبي', 'a name with digits is ignored');
  await field('910010', '2027-01-04T10:03', '15018445', '0551112233');
  assert.equal((await data(cid)).other_phone, '966551112233');
  const other = await client('0559998877');
  await field('910010', '2027-01-04T10:04', '15018445', '0559998877');
  const s = await settings(U.owner);
  assert.equal(s.duplicates.registration.length, 1);
  assert.equal(s.duplicates.registration[0].other_client_id, other);
  await saveMc(U.owner, 'duplicate_dismiss', { id: s.duplicates.registration[0].id, note: 'Same family' });
  assert.equal((await settings(U.owner)).duplicates.registration.length, 0);
  // A person's name is never replaced.
  const named = await client('0501000011', { client_name: 'Named by a person', creation_source: 'whatsapp' });
  await mcContact('910011', '0501000011');
  await link('910011', named);
  await field('910011', '2027-01-04T10:05', '15018444', 'Other name');
  assert.equal((await data(named)).client_name, 'Named by a person');
});

await test('settings: unmapped tags listed from contacts; a new mapping reads its past events; edit and delete rebuild interest; permissions', async () => {
  const cid = await client('0501000012');
  await mcContact('910012', '0501000012', { tags: [{ tag_id: 55866460, tag_name: 'INS Ad - (58 - C1 - S1 - V1)' }] });
  await link('910012', cid);
  await tag('910012', '2027-01-04T11:00', '55866460');
  let s = await settings(U.owner);
  assert.ok(s.unmapped_tags.some((t) => t.tag_id === '55866460' && t.contacts === 1));
  assert.ok(s.projects.length >= 7);
  await rejects(saveMc(U.yusuf, 'signal_save', { source_kind: 'tag', source_id: '55866460', meaning: 'project_view' }), /workspace.settings.manage/);
  await rejects(asUser(U.outsider, () => scalar('select public.alk_manychat_settings($1)', [SALES])), /cannot configure/);
  await rejects(saveMc(U.owner, 'signal_save', { source_kind: 'tag', source_id: 'abc', meaning: 'project_view' }), /tag or field ID/);
  await rejects(saveMc(U.owner, 'signal_save', { source_kind: 'tag', source_id: '1', meaning: 'registration_name' }), /are ManyChat fields/);
  s = await saveMc(U.owner, 'signal_save', { source_kind: 'tag', source_id: '55866460', label: 'INS Ad 58', meaning: 'project_view', project_id: P.p58, campaign: 'INS Ad 58' });
  assert.ok(!s.unmapped_tags.some((t) => t.tag_id === '55866460'));
  assert.deepEqual((await interestOf(cid)).map((r) => [r.project_id, r.level]), [[P.p58, 1]], 'the past event counts');
  const sid = s.signals.find((x) => x.source_id === '55866460').id;
  await saveMc(U.owner, 'signal_save', { id: sid, source_kind: 'tag', source_id: '55866460', label: 'INS Ad 58', meaning: 'visit_request', project_id: P.p58 });
  assert.deepEqual((await interestOf(cid)).map((r) => [r.project_id, r.level]), [[P.p58, 4]]);
  await saveMc(U.owner, 'signal_delete', { id: sid });
  assert.deepEqual(await interestOf(cid), []);
  assert.equal(await scalar(`select count(*)::int from alk_access_audit where action like 'manychat_%'`) >= 3, true);
});

await test('client view and board: visibility follows the client; the report counts requests on time, late and waiting', async () => {
  const cid = await clientOf('0501000003');
  await rejects(asUser(U.outsider, () => scalar('select public.alk_client_manychat($1)', [cid])), /cannot see/);
  const v = await clientManychat(U.manager, cid);
  assert.equal(v.requests.length, 2, 'the 12:00 request repeated the unanswered 11:00 one');
  assert.equal(v.requests[0].repeats, 1);
  assert.equal(v.requests.at(-1).first_reply_at !== null, true);
  const rep1 = await asUser(U.manager, () => scalar('select public.alk_sales_requests_report($1,$2)', [riyadh('2027-01-03T00:00'), riyadh('2027-01-05T00:00')]));
  assert.equal(rep1.count, await scalar(`select count(*)::int from alk_sales_requests where requested_at >= $1 and requested_at < $2`, [riyadh('2027-01-03T00:00'), riyadh('2027-01-05T00:00')]));
  assert.ok(rep1.on_time >= 4);
  assert.equal(rep1.target_pct, 95);
  await rejects(asUser(U.manager, () => scalar('select public.alk_sales_requests_report($1,$2)', [riyadh('2027-01-03T00:00'), riyadh('2027-06-05T00:00')])), /93 days/);
  // RLS: an agent reads only what they may see.
  const seen = await asUser(U.nora, () => scalar(`select count(*)::int from alk_sales_requests`));
  assert.ok(seen < rep1.count);
});

await test('backfills: past events and agents; contacts without a client become clients (first call only for those who first wrote during the outage)', async () => {
  await captureOff();
  // Past event of a tag mapped afterwards directly (as the release does after the seed).
  const cid = await client('0501000013');
  await mcContact('910013', '0501000013');
  await link('910013', cid);
  await q(`delete from alk_manychat_signals where source_id='55866445'`);
  await tag('910013', '2027-01-04T12:00', '55866445');
  await q(`insert into alk_manychat_signals(workspace_id, source_kind, source_id, meaning, project_id) values($1,'tag','55866445','location',$2)`, [SALES, P.sak]);
  await db.exec('SET ROLE service_role');
  const b = await scalar('select public.alk_manychat_backfill_signals(null)');
  assert.ok(b.tag_events >= 1);
  assert.equal(await scalar('select public.alk_manychat_backfill_agents()') >= 1, true);
  await reset();
  assert.deepEqual((await interestOf(cid)).map((r) => [r.project_id, r.level]), [[P.sak, 2]]);
  // Clients: two unlinked contacts with WhatsApp messages in the last days.
  const now = Date.now();
  await mcContact('910020', '0501000020');
  await mcContact('910021', '0501000021');
  await msgAt('910020', new Date(now - 30 * 86400e3).toISOString());   // before the outage
  await msgAt('910021', new Date(now - 1 * 86400e3).toISOString());    // during the outage
  await db.exec('SET ROLE service_role');
  const r = await scalar('select public.alk_manychat_backfill_clients(90, $1, 200)', [new Date(now - 3 * 86400e3).toISOString()]);
  await reset();
  assert.equal(r.created, 2);
  assert.equal(r.with_first_call, 1);
  const c20 = await clientOf('0501000020'); const c21 = await clientOf('0501000021');
  assert.equal((await data(c20)).manychat_catch_up, true);
  assert.equal((await openOf(c20)).length, 0, 'client only');
  const first = await openOfType(c21, 'appointment_booking_call');
  assert.equal(first.data.arrived_during_outage, true);
  // Again: nothing new.
  await db.exec('SET ROLE service_role');
  assert.equal((await scalar('select public.alk_manychat_backfill_clients(90, null, 200)')).created, 0);
  await reset();
  await rejects(asUser(U.owner, () => scalar('select public.alk_manychat_backfill_clients(90, null, 10)')), /permission denied/);
});

await test('member Maqsam account: saved per member (members managers only), unique, shown in settings, cleared', async () => {
  await rejects(saveMc(U.yusuf, 'member_maqsam_save', { user_id: U.ahmed, maqsam_email: 'a.agent@alkhoyool.test' }), /workspace.members.manage/);
  await rejects(saveMc(U.owner, 'member_maqsam_save', { user_id: U.ahmed, maqsam_email: 'bad' }), /Enter the email/);
  let s = await saveMc(U.owner, 'member_maqsam_save', { user_id: U.ahmed, maqsam_email: ' A.Agent@Alkhoyool.test ' });
  assert.deepEqual((await q(`select provider_email, enabled from alk_maqsam_voice_agents where user_id=$1`, [U.ahmed]))[0], { provider_email: 'a.agent@alkhoyool.test', enabled: true });
  assert.equal(s.members.find((m) => m.user_id === U.ahmed).maqsam_email, 'a.agent@alkhoyool.test');
  await rejects(saveMc(U.owner, 'member_maqsam_save', { user_id: U.yusuf, maqsam_email: 'a.agent@alkhoyool.test' }), /Another member/);
  await saveMc(U.owner, 'member_maqsam_save', { user_id: U.ahmed, maqsam_email: '' });
  assert.equal(await scalar(`select count(*)::int from alk_maqsam_voice_agents where user_id=$1`, [U.ahmed]), 0);
});

await test('calls are linked to the open call task (first call), with the agent; sales notifications are queued as phone pushes per registered device', async () => {
  await captureOn();
  await mcContact('9100040', '0501000040');
  await message('9100040', '2027-01-05T10:00');
  const cid = await clientOf('0501000040');
  const first = await openOfType(cid, 'appointment_booking_call');
  assert.ok(first, 'new lead first call');
  await call({ direction: 'outbound', status: 'completed', phone: '0501000040', agent: U.ahmed, at: '2027-01-05T10:03', pickup: '2027-01-05T10:03' });
  const linked = await data(first.id);
  assert.equal(iso(linked.first_call_at), riyadh('2027-01-05T10:03'));
  assert.equal(who(linked.first_call_by), 'ahmed');
  assert.equal(linked.call_log_ids.length, 1);
  await call({ direction: 'outbound', status: 'no-answer', phone: '0501000040', agent: U.ahmed, at: '2027-01-05T10:20' });
  assert.equal((await data(first.id)).call_log_ids.length, 2);
  assert.equal(iso((await data(first.id)).first_call_at), riyadh('2027-01-05T10:03'), 'the first call is kept');
  // Push: a registered device of Ahmed receives each Sales notification once.
  await q(`insert into push_subscriptions(user_id, auth_uid, endpoint, p256dh, auth) values($1,$1,'https://web.push.apple.com/synthetic-ahmed','k','a')`, [U.ahmed]);
  await q(`insert into notifications(user_id, workspace, kind, title_ar, title_en, body_ar, url, dedupe_key) values($1,'sales','level_zero_sales_request','العميل يطلب موظف مبيعات','Customer asked','رد','/sales-workspace/work-queue','push-test-1')`, [U.ahmed]);
  await q(`insert into notifications(user_id, workspace, kind, title_ar, url, dedupe_key) values($1,'marketing','x','تسويق','/','push-test-2')`, [U.ahmed]);
  const queued = await q(`select phase, payload, status from alkhoyool_private.maqsam_incoming_deliveries where user_id=$1 and phase='notification'`, [U.ahmed]);
  assert.equal(queued.length, 1, 'Sales only');
  assert.deepEqual([queued[0].payload.title, queued[0].payload.url, queued[0].payload.kind, queued[0].status], ['العميل يطلب موظف مبيعات', '/sales-workspace/work-queue', 'sales_notification', 'pending']);
  // (Supabase's service role bypasses RLS; the local role does not, so claim as the owner.)
  const claimed = await scalar('select public.alk_maqsam_incoming_claim()');
  assert.ok(claimed.some((j) => j.payload.kind === 'sales_notification' && j.endpoint === 'https://web.push.apple.com/synthetic-ahmed'), 'the Edge sender claims it');
});

await test('go-live scope: the sweep leaves appointments created before go-live alone and sweeps those created after', async () => {
  await q(`update alk_workspaces set settings = jsonb_set(settings, '{task_scope}', jsonb_build_object('automatic_since', '2026-11-01T00:00:00Z'::text)) where id=$1`, [SALES]);
  const cid = await client('0501000050');
  const old = await insert('appointments', { client_id: cid, appointment_date: '2026-10-01T10:00:00Z', appointment_status: 'scheduled' }, crypto.randomUUID(), '2026-09-20T10:00:00Z');
  const fresh = await insert('appointments', { client_id: cid, appointment_date: '2026-12-02T10:00:00Z', appointment_status: 'scheduled' }, crypto.randomUUID(), '2026-11-20T10:00:00Z');
  await q(`select alkhoyool_private.sales_sweep('2027-01-01T00:00:00Z')`);
  assert.equal((await data(old)).appointment_status, 'scheduled', 'before go-live: untouched');
  assert.equal((await data(fresh)).appointment_status, 'no_show', 'after go-live: swept');
});

await test('the trigger never breaks the collector: a failing signal becomes a system alert', async () => {
  await captureOn();
  await mcContact('910030', '0501000030');
  await q(`update alk_manychat_signals set project_id = null where source_id='53222191'`);
  await db.exec(`CREATE OR REPLACE FUNCTION alkhoyool_private.mc_interest_rebuild(p_clients uuid[]) RETURNS integer LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$`);
  const cid = await client('0501000030');
  await link('910030', cid).catch(() => {});
  await tag('910030', '2027-01-05T10:00', '48389296');
  assert.ok(await scalar(`select count(*)::int from system_alerts where kind='manychat_signal_failed'`) >= 1);
});

console.log(`\n${passed} ManyChat signal checks passed.`);
