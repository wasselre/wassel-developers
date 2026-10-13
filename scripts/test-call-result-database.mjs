// Local PGlite checks for 20261013120000 (owner, 2026-10-13): every incoming
// call leaves a «تسجيل نتيجة المكالمة» task (or lands on the client's open
// task); the person says who called; a number that is not a client gets no
// client profile until it is classified as one. Same chain as the sales
// request checks. Synthetic data only; nothing sent.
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

// The chain up to main (as the sales request checks), then this migration.
for (const suffix of ['_alkhoyool_whatsapp_button_taps.sql', '_alkhoyool_call_duty_credit.sql', '_alkhoyool_capture_queue.sql', '_alkhoyool_call_capture_queue.sql',
  '_alkhoyool_flow_replies.sql', '_alkhoyool_manychat_no_whatsapp_followups.sql', '_alkhoyool_sales_request_close_on_reply.sql']) await load(suffix);
await captureOn();
const drain = async () => db.exec('CALL alkhoyool_private.capture_drain()');
const unit = await insert('units', { project_id: P.sama, unit_number: 'A-12' });
const otherUnit = await insert('units', { project_id: P.p58, unit_number: 'B-3' });
const clientCount = async () => scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='clients'`);

// As production: files carry the model and creation time (the call recordings live there).
await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS model_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()`);
await load('_alkhoyool_call_result_task.sql');

const resultTasks = async (phone) => q(`select r.id, r.data, r.version from records r join models m on m.id=r.model_id where m.name='followups'
  and r.data->'followup_type'->>0='register_call_result' and r.data->>'caller_phone'=$1 order by r.created_at, r.id`, [wa(phone)]);
const save = async (user, task, action, payload = {}) => asUser(user, () => scalar('select public.alk_call_result_save($1,$2,$3)', [task, action, JSON.stringify(payload)]));
const recordSave = async (user, id, patch) => {
  const [r] = await q('select model_id, data, version from records where id=$1', [id]);
  return asUser(user, () => scalar('select public.alk_sales_record_save($1,$2,$3,null,$4)', [r.model_id, id, JSON.stringify({ ...r.data, ...patch }), r.version]));
};
const directory = async (phone) => (await q('select * from alk_phone_directory where phone=$1', [wa(phone)]))[0];
const repId = (t) => (Array.isArray(t.data.sales_rep) ? t.data.sales_rep[0] : t.data.sales_rep);

await test('an answered call from a number that is not a client: a call result task for whoever answered, and no client profile', async () => {
  const before = await clientCount();
  const id = await call({ phone: '0550009001', status: 'completed', pickup: '2027-01-10T10:00', at: '2027-01-10T10:00', agent: U.ahmed });
  await drain();
  assert.equal(await clientCount(), before, 'no client is created on arrival any more');
  const [t] = await resultTasks('0550009001');
  assert.ok(t, 'a call result task');
  assert.equal(t.data.client_id, undefined);
  assert.equal(t.data.followup_status, 'open');
  assert.equal(t.data.call_missed, false);
  assert.equal(t.data.call_log_id, id);
  assert.equal(rep(t), 'ahmed', 'whoever answered');
  assert.equal(t.data.routing_reason, 'answered_inbound');
  const c = await contactOf(id);
  assert.equal(c.outcome, 'answered');
  assert.equal(c.client_id, null);
  assert.equal(c.exception, null);
  assert.equal(c.detail.result_task_id, t.id);
});

await test('a supplier: the number is kept, the task closes, the next call from it comes pre-classified', async () => {
  const [t] = await resultTasks('0550009001');
  const r = await save(U.ahmed, t.id, 'not_client', { caller_kind: 'supplier', caller_name: 'مؤسسة التوريد', note: 'مورد بلاط' });
  assert.equal(r.status, 'completed');
  const done = await data(t.id);
  assert.equal(done.followup_status, 'completed');
  assert.equal(done.call_result, 'caller_supplier');
  assert.equal(done.caller_kind, 'supplier');
  assert.equal(who(done.completed_by_user), 'ahmed');
  const d = await directory('0550009001');
  assert.equal(d.kind, 'supplier');
  assert.equal(d.name, 'مؤسسة التوريد');
  assert.equal(await clientOf('0550009001'), null);
  await call({ phone: '0550009001', status: 'completed', pickup: '2027-01-11T10:00', at: '2027-01-11T10:00', agent: U.ahmed });
  await drain();
  const [, next] = await resultTasks('0550009001');
  assert.equal(next.data.caller_kind, 'supplier');
  assert.equal(next.data.caller_known_name, 'مؤسسة التوريد');
  assert.equal(next.data.client_name, 'مؤسسة التوريد');
});

await test('a missed call from a number that is not a client: a callback, timed by the missed-call rule; a second call joins it', async () => {
  const id = await call({ phone: '0550009002', status: 'no_answer', at: '2027-01-10T11:00' });
  await drain();
  const [t] = await resultTasks('0550009002');
  assert.ok(t);
  assert.equal(t.data.call_missed, true);
  assert.equal(t.data.missed_call_id, id);
  assert.equal(t.data.priority, 'high');
  assert.equal(t.data.service_rule, 'missed_call_callback');
  assert.ok(t.data.callback_due_at);
  assert.ok(repId(t), 'assigned');
  assert.equal((await contactOf(id)).task_id, t.id);
  assert.equal(await clientOf('0550009002'), null);
  await call({ phone: '0550009002', status: 'no_answer', at: '2027-01-10T11:05' });
  await drain();
  const all = await resultTasks('0550009002');
  assert.equal(all.length, 1, 'one open call result per caller');
  assert.equal(all[0].data.call_count, 2);
  assert.equal(all[0].data.call_log_ids.length, 2);
});

await test('called back with no answer: try again later, then close as not reached', async () => {
  const [t] = await resultTasks('0550009002');
  const later = new Date(Date.now() + 3600e3).toISOString();
  const r = await save(repId(t), t.id, 'unreached', { retry_at: later });
  assert.equal(r.status, 'rescheduled');
  const d = await data(t.id);
  assert.equal(d.followup_status, 'open');
  assert.equal(iso(d.scheduled_datetime), iso(later));
  assert.equal(d.callback_attempts, 1);
  await save(repId(t), t.id, 'unreached');
  const done = await data(t.id);
  assert.equal(done.followup_status, 'completed');
  assert.equal(done.call_result, 'caller_unreached');
});

await test('an interested buyer: the client is created, the task stays open with it, and its result is recorded like a first call', async () => {
  const id = await call({ phone: '0550009003', status: 'completed', pickup: '2027-01-10T12:00', at: '2027-01-10T12:00', agent: U.ahmed });
  await drain();
  const [t] = await resultTasks('0550009003');
  await rejects(recordSave(U.ahmed, t.id, { call_result: 'interested', followup_status: 'completed', actual_datetime: new Date().toISOString() }), /Say who called/);
  const r = await save(U.ahmed, t.id, 'interested', { caller_name: 'خالد', project_id: P.sama });
  assert.equal(r.status, 'open');
  assert.equal(r.client_created, true);
  const cid = await clientOf('0550009003');
  assert.equal(r.client_id, cid);
  const c = await data(cid);
  assert.equal(c.client_name, 'خالد');
  assert.equal(c.creation_source, 'inbound_call');
  assert.equal(c.client_stage, 'جديد');
  assert.equal(c.main_project_id, P.sama);
  const d = await data(t.id);
  assert.equal(d.client_id, cid);
  assert.equal(d.followup_status, 'open');
  assert.equal(d.call_kind, 'interested');
  assert.equal((await contactOf(id)).client_id, cid);
  assert.equal((await openOf(cid)).length, 1, 'no initial booking call besides it');
  await recordSave(U.ahmed, t.id, { call_result: 'interested', followup_status: 'completed', actual_datetime: new Date().toISOString() });
  assert.equal((await data(cid)).client_stage, 'مهتم');
  const next = await openOf(cid);
  assert.equal(next.length, 1);
  assert.ok(['whatsapp_follow_up', 'evening_intro_call'].includes(typeOf(next[0])), typeOf(next[0]));
});

await test('maintenance: project and unit required; the client is created and closed as an owner, with no follow-up', async () => {
  await call({ phone: '0550009004', status: 'completed', pickup: '2027-01-10T13:00', at: '2027-01-10T13:00', agent: U.ahmed });
  await drain();
  const [t] = await resultTasks('0550009004');
  await rejects(save(U.ahmed, t.id, 'maintenance', { project_id: P.sama }), /project and the unit/);
  await rejects(save(U.ahmed, t.id, 'maintenance', { project_id: P.sama, unit_id: otherUnit }), /not in the chosen project/);
  const r = await save(U.ahmed, t.id, 'maintenance', { project_id: P.sama, unit_id: unit, caller_name: 'أم محمد' });
  assert.equal(r.status, 'completed');
  const cid = await clientOf('0550009004');
  const c = await data(cid);
  assert.equal(c.client_stage, 'مغلق ناجح');
  assert.equal(c.client_status, 'تم الإفراغ');
  assert.equal(c.owned_unit_id, unit);
  assert.equal(c.owned_project_id, P.sama);
  const d = await data(t.id);
  assert.equal(d.call_result, 'maintenance_owner');
  assert.equal(d.maintenance_unit_id, unit);
  assert.equal((await openOf(cid)).length, 0, 'no follow-up');
});

await test('a known client with an open task: the call lands on that task, no new task', async () => {
  const cid = await client('0550009005');
  await q(`select alkhoyool_private.sales_task($1::uuid,'whatsapp_follow_up',now()+interval '1 day','synthetic:'||$2)`, [cid, cid]);
  const open = await openOf(cid);
  assert.equal(open.length, 1);
  const id = await call({ phone: '0550009005', status: 'completed', pickup: '2027-01-10T14:00', at: '2027-01-10T14:00', agent: U.ahmed });
  await drain();
  assert.equal((await resultTasks('0550009005')).length, 0);
  const after = await openOf(cid);
  assert.equal(after.length, 1);
  assert.equal(after[0].id, open[0].id);
  assert.equal(after[0].data.client_called_call_id, id);
  assert.equal(iso(after[0].data.client_called_at), riyadh('2027-01-10T14:00'));
  assert.equal(who(after[0].data.client_called_by), 'ahmed');
});

await test('a known client with no open task: a call result task on the client; who called is already known', async () => {
  const cid = await client('0550009006');
  assert.equal((await openOf(cid)).length, 0);
  await call({ phone: '0550009006', status: 'completed', pickup: '2027-01-10T15:00', at: '2027-01-10T15:00', agent: U.ahmed });
  await drain();
  const [t] = await resultTasks('0550009006');
  assert.equal(t.data.client_id, cid);
  assert.equal(t.data.caller_kind, 'client');
  await rejects(save(U.ahmed, t.id, 'not_client', { caller_kind: 'other' }), /belongs to a client/);
  const r = await save(U.ahmed, t.id, 'interested');
  assert.equal(r.client_created, false);
  assert.equal(r.client_id, cid);
});

await test('a known client\'s missed call keeps its «معاودة اتصال فائت» task', async () => {
  const cid = await client('0550009007');
  await call({ phone: '0550009007', status: 'no_answer', at: '2027-01-10T16:00' });
  await drain();
  assert.equal((await resultTasks('0550009007')).length, 0);
  assert.ok(await openOfType(cid, 'missed_call_callback'));
});

await test('only someone who can see the task records it; a recorded call result is final', async () => {
  await call({ phone: '0550009008', status: 'completed', pickup: '2027-01-10T17:00', at: '2027-01-10T17:00', agent: U.ahmed });
  await drain();
  const [t] = await resultTasks('0550009008');
  await rejects(save(U.outsider, t.id, 'not_client', { caller_kind: 'other' }), /membership|denied/i);
  await save(U.ahmed, t.id, 'not_client', { caller_kind: 'contractor' });
  assert.equal((await directory('0550009008')).kind, 'contractor');
  await rejects(save(U.ahmed, t.id, 'not_client', { caller_kind: 'other' }), /already recorded/);
});

await test('the task page reads its calls (time, summary, transcript, recording); only people who see the task may play the recording', async () => {
  const id = await call({ phone: '0550009010', status: 'completed', pickup: '2027-01-12T10:00', at: '2027-01-12T10:00', agent: U.ahmed });
  await q(`update call_logs set duration_seconds = 95, summary = 'يسأل عن سما', transcription = '{"text":"agent: مرحبا"}' where id = $1`, [id]);
  await drain();
  const [t] = await resultTasks('0550009010');
  const file = crypto.randomUUID();
  await q(`insert into files(id, mime_type, record_id, storage_path, storage_bucket, model_id) values ($1,'audio/mpeg',$2,$3,'call-recordings',$4)`,
    [file, id, `maqsam/auto/${id}.mp3`, await model('phone_calls')]);
  const calls = await asUser(U.ahmed, () => scalar('select public.alk_task_calls($1)', [t.id]));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, id);
  assert.equal(calls[0].duration_seconds, 95);
  assert.equal(calls[0].summary, 'يسأل عن سما');
  assert.equal(calls[0].transcript, 'agent: مرحبا');
  assert.equal(calls[0].recording_file_id, file);
  await rejects(asUser(U.outsider, () => scalar('select public.alk_task_calls($1)', [t.id])), /membership|denied/i);
  assert.equal(await asUser(U.ahmed, () => scalar('select alkhoyool_private.call_recording_visible($1)', [id])), true);
  assert.equal(await asUser(U.yusuf, () => scalar('select alkhoyool_private.call_recording_visible($1)', [id])), false, 'another agent who cannot see the task');
  // A client who called about an open task: that task shows the call too.
  const cid = await client('0550009011');
  await q(`select alkhoyool_private.sales_task($1::uuid,'whatsapp_follow_up',now()+interval '1 day','synthetic:'||$2)`, [cid, cid]);
  const id2 = await call({ phone: '0550009011', status: 'completed', pickup: '2027-01-12T11:00', at: '2027-01-12T11:00', agent: U.ahmed });
  await drain();
  const [open] = await openOf(cid);
  const rep2 = repId(open);
  assert.equal((await asUser(rep2, () => scalar('select public.alk_task_calls($1)', [open.id])))[0].id, id2);
  assert.equal(await asUser(rep2, () => scalar('select alkhoyool_private.call_recording_visible($1)', [id2])), true);
});

// ---------------------------------------------------------------- 20261013180000: retire a profile a call made
await load('_alkhoyool_call_result_retire.sql');
// A call captured under the old rules made a client; its call result task (backfill) has no client.
const backfilled = async (phone, local, source = 'inbound_call') => {
  const cid = await insert('clients', { client_name: wa(phone), phone_number: wa(phone), initial_action: 'none', creation_source: source });
  const id = await call({ phone, status: 'completed', pickup: local, at: local, agent: U.ahmed });
  await q('delete from alk_capture_queue where call_log_id = $1', [id]);
  const task = await scalar(`select alkhoyool_private.call_result_task(c, $2, c.creation_time, null, false, '{}') from call_logs c where c.id = $1`, [id, wa(phone)]);
  return { cid, task, id };
};

await test('a supplier whose profile only a call made: the profile is retired and its open work cancelled; later calls come pre-classified', async () => {
  const { cid, task } = await backfilled('0550009020', '2027-01-13T10:00');
  await q(`select alkhoyool_private.sales_task($1::uuid,'whatsapp_follow_up',now()+interval '1 day','synthetic:'||$2)`, [cid, cid]);
  assert.equal((await openOf(cid)).length, 1);
  const r = await save(U.ahmed, task, 'not_client', { caller_kind: 'supplier', caller_name: 'مورد الخرسانة' });
  assert.deepEqual(r.retired_client_ids, [cid]);
  const c = await data(cid);
  assert.equal(c.is_retired, true);
  assert.equal(c.retired_reason, 'caller_supplier');
  assert.equal((await openOf(cid)).length, 0, 'its open follow-up is cancelled');
  assert.equal((await directory('0550009020')).kind, 'supplier');
  await call({ phone: '0550009020', status: 'completed', pickup: '2027-01-14T10:00', at: '2027-01-14T10:00', agent: U.ahmed });
  await drain();
  const next = (await resultTasks('0550009020')).find((t) => t.data.followup_status === 'open');
  assert.equal(next.data.client_id, undefined, 'the retired profile does not make it a client call');
  assert.equal(next.data.caller_kind, 'supplier');
  // Later found to be a client after all: the retired profile is reused and comes back.
  const back = await save(U.ahmed, next.id, 'interested');
  assert.equal(back.client_id, cid);
  assert.equal(back.client_created, false);
  assert.equal((await data(cid)).is_retired, false);
});

await test('a profile a person created is never retired: the classification is refused', async () => {
  const { cid, task } = await backfilled('0550009021', '2027-01-13T11:00', 'manual');
  await rejects(save(U.ahmed, task, 'not_client', { caller_kind: 'other' }), /belongs to a client/);
  assert.notEqual((await data(cid)).is_retired, true);
  assert.equal((await data(task)).followup_status, 'open');
});

console.log(`\n${passed} call result database checks passed (synthetic data; nothing sent).`);
