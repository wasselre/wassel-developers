// Local PGlite checks for 20261013140000 (owner, 2026-10-13;
// docs/bot-call-tasks.md): call tasks from the WhatsApp bot — opened the
// location, registered interest, booked a visit, a salesperson's «طلب اتصال»
// tag — from ManyChat's request (checked against the contact as ManyChat's API
// returns it) and from the sync as a backup; one call task per client with the
// strongest reason; no task when recently called or with an appointment; the
// switches; the broadcast follow-up. Same chain as the sales-request close
// checks plus the broadcast and call-result migrations. Synthetic data only; nothing sent.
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


// ---------------------------------------------------------------- this migration
await load('_alkhoyool_whatsapp_button_taps.sql');
await captureOn();
// The "asks for a salesperson" signal is mapped (seeded) and has been seen, as in production since 2026-10-11 12:23 UTC.
await q(`update alk_service_rules set signal_seen_at = $2 where workspace_id=$1 and key='official_whatsapp_reply'`, [SALES, riyadh('2027-01-01T09:00')]);

let mid = 0;
const BOT = { bot: null, authorLabel: null };
// Our side: a bot message with quick-reply buttons (keyboard) or a list (sections), as the ManyChat mirror stores them.
const botOut = async (contact, local, text, extra = {}) => {
  mid += 1; seq += 1;
  const m = 'wamid.out' + mid;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'message',$3,0,'out',$4,$5,$6,$7)`,
    [contact, 'key' + seq, 'event' + seq, seq, riyadh(local), text, JSON.stringify({ ...BOT, kind: extra.sections ? 'wa_list_message' : 'text', text, sourceId: m,
      model: { _mid: m, type: extra.sections ? 'wa_list_message' : 'text', ...extra } })]);
  return m;
};
const keyboard = (...captions) => ({ keyboard: captions.map((c) => ({ type: 'content', caption: c + ' ' })) });
const list = (...captions) => ({ sections: [{ title: 'Section title', options: captions.map((c) => ({ type: 'wa_list_message_button', caption: c + ' ' })) }] });
// The customer: typed, or replying to one of our messages (reply = {type, _mid}).
const inbound = async (contact, local, text, reply = null, kind = 'text') => {
  seq += 1;
  await q(`insert into alkhoyool_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714',$1,'whatsapp',$2,'message',$3,0,'in',$4,$5,$6,$7)`,
    [contact, 'key' + seq, 'event' + seq, seq, riyadh(local), text, JSON.stringify({ bot: null, kind, text, model: { type: kind, text, reply } })]);
  return 'event' + seq;
};
const itemOf = async (eventId) => (await q(`select * from alkhoyool_manychat_items where source_event_id=$1`, [eventId]))[0];
const isTap = async (eventId) => scalar(`select alkhoyool_private.mc_is_button_tap(i) from alkhoyool_manychat_items i where i.source_event_id=$1`, [eventId]);
const contactFor = async (eventId) => (await q(`select * from alk_contacts where source_table='alkhoyool_manychat_items' and source_id like '%:'||$1`, [eventId]))[0];
const openFor = async (phone) => (await q(`select * from alk_response_obligations where customer_phone=$1 and status in ('open','late_open')`, [wa(phone)]))[0];
const count = async (phone) => scalar(`select count(*)::int from alk_response_obligations where customer_phone=$1`, [wa(phone)]);


// ---------------------------------------------------------------- this migration
await load('_alkhoyool_call_duty_credit.sql');
await load('_alkhoyool_capture_queue.sql');
await load('_alkhoyool_call_capture_queue.sql');
const queued = async () => scalar('select count(*)::int from alk_capture_queue');
const drain = async () => db.exec('CALL alkhoyool_private.capture_drain()');
const contacts = async (phone) => scalar(`select count(*)::int from alk_contacts where customer_phone=$1`, [wa(phone)]);
await load('_alkhoyool_flow_replies.sql');
await load('_alkhoyool_manychat_no_whatsapp_followups.sql');
const flowFromLiveChat = async (contact, local, who, flow = 'بيانات المشروع | الحملة الاعلانية (سما)') => {
  await sys(contact, local, 'seq_resume', { flow_ns: null, assigned_by: who });
  return sys(contact, local, 'flow_send_from_lc', { flow_ns: 'content1', flow_name: flow });
};
const SAMA_SALES = ['96578433', 'سما الخيول - مهتم («التحدث مع المبيعات»)'];
// The customer taps «التحدث مع المبيعات»: a sales request (task + obligation timed from the tap).
const asksForSales = async (contact, local) => {
  const menu = await botOut(contact, local, 'هل ترغب بمساعدة أخرى؟', list('التحدث مع المبيعات'));
  await inbound(contact, local, 'التحدث مع المبيعات', { type: 'wa_list_message', _mid: menu });
  await tag(contact, local, ...SAMA_SALES);
};
const obligations = async (phone) => q(`select * from alk_response_obligations where customer_phone=$1 order by created_at`, [wa(phone)]);
const requestTask = async (phone) => {
  const [r] = await requestsOf(phone);
  return r?.task_id ? { id: r.task_id, ...(await data(r.task_id)) } : null;
};


// ---------------------------------------------------------------- the chain up to this migration
// The production helper the broadcast results read call links with (as in scripts/broadcast-tags/database-checks.mjs).
await db.exec(`CREATE OR REPLACE FUNCTION public._link_client_id_of(d jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(d->'client_link') = 'array' THEN nullif(d->'client_link'->>0, '') ELSE nullif(d->>'client_link', '') END $$`);
for (const suffix of ['_alkhoyool_sales_request_close_on_reply.sql', '_alkhoyool_broadcast_tags.sql', '_alkhoyool_broadcast_groups.sql',
  '_alkhoyool_broadcast_contacts.sql', '_alkhoyool_broadcast_missing_list.sql', '_alkhoyool_broadcast_button_options.sql',
  '_alkhoyool_manychat_watch.sql', '_alkhoyool_broadcast_cap.sql', '_alkhoyool_broadcast_once.sql']) await load(suffix);
// As production: files carry the model and creation time (the call-result migration reads them).
await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS model_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()`);
await load('_alkhoyool_call_result_task.sql');
// ManyChat's request runs at the real clock, so capture is on from early 2026.
const captureSince2026 = async () => q(`update alk_workspaces set settings = jsonb_set(settings, '{capture}', jsonb_build_object('enabled', true, 'since', '2026-01-01T00:00:00Z'::text)) where id=$1`, [SALES]);
await captureSince2026();

// ---------------------------------------------------------------- this migration
await load('_alkhoyool_bot_call_tasks.sql');

const LOCATION = '98482493';         // «ضغط موقع المشروع - سما الخيول» (Sama)
const MODEL_A = '98092221';          // «سما الخيول - مهتم - النموذج A» (register interest, no project)
const REG_NAME = '15018444', REG_PHONE = '15018445', VISIT = '15043267';
const STAFF_TAG = '99000001';        // the «طلب اتصال» tag created in ManyChat
const botSettings = async (user) => asUser(user, () => scalar('select public.alk_bot_calls($1)', [SALES]));
const saveBot = async (user, payload) => asUser(user, () => scalar('select public.alk_bot_calls_save($1,$2)', [SALES, JSON.stringify(payload)]));
const asService = async (fn) => { await db.exec('SET ROLE service_role'); try { return await fn(); } finally { await reset(); } };
const hook = async (event, contact, contactJson, projectId = null) =>
  asService(() => scalar('select public.alk_bot_call_request($1)', [JSON.stringify({ event, contact_id: contact, project_id: projectId, contact: contactJson })]));
const gate = async (event) => asService(() => scalar('select public.alk_bot_call_gate($1)', [event]));
const requests = async (contact) => q(`select * from alk_bot_call_requests where contact_id=$1 order by received_at, event_at`, [contact]);
const calls = async (cid) => (await openOf(cid)).filter((t) => typeOf(t) === 'appointment_booking_call');
const linked = async (contact, phone) => { await mcContact(contact, phone); return clientOf(phone); };

await test('off by default: the sync records what it saw, no task', async () => {
  const s = await botSettings(U.manager);
  assert.equal(s.settings.enabled, false);
  assert.equal(await gate('location'), 'disabled');
  await client('0551110001');
  const cid = await linked('9001', '0551110001');
  assert.ok(cid, 'the contact is linked to the client');
  await tag('9001', '2027-01-05T10:00', LOCATION);
  await drain();
  const [r] = await requests('9001');
  assert.equal(r.outcome, 'disabled');
  assert.equal(r.event, 'location');
  assert.equal(r.project_id, P.sama);
  assert.equal((await calls(cid)).length, 0);
});

await test('only a Sales manager changes the switches; bad values are refused', async () => {
  await rejects(saveBot(U.yusuf, { enabled: true }), /Permission required/);
  await rejects(saveBot(U.manager, { handled_hours: 500 }), /handled_hours/);
  await rejects(saveBot(U.manager, { events: { project_view: true } }), /Unknown event/);
  await rejects(saveBot(U.manager, { call_request_tag_id: 'abc' }), /number/);
  const s = await saveBot(U.manager, { enabled: true });
  assert.equal(s.settings.enabled, true);
  assert.equal(s.settings.events.location, true);
  assert.equal(s.settings.handled_hours, 24);
  assert.equal(await gate('location'), 'ok');
  assert.equal(await scalar(`select count(*)::int from alk_access_audit where action='bot_calls_save'`), 1);
});

await test('opened the location (sync): one call task, Sama badge and project, measured as a new-lead call, routed, «call now» sent', async () => {
  await client('0551110002');
  const cid = await linked('9002', '0551110002');
  await tag('9002', '2027-01-05T10:00', LOCATION);
  await drain();
  const [r] = await requests('9002');
  assert.equal(r.outcome, 'task_created');
  const [t] = await calls(cid);
  assert.equal(t.id, r.task_id);
  assert.equal(t.data.call_list_badge, 'فتح موقع المشروع · سما الخيول العربية');
  assert.equal(t.data.call_list_project_id, P.sama);
  assert.equal(t.data.bot_call_event, 'location');
  assert.equal(t.data.service_what, 'new_lead_first_call');
  assert.equal(t.data.service_lead_kind, 'bot');
  assert.equal(t.data.priority, 'high');
  assert.ok(t.data.sales_rep, 'routed to the duty holder');
  const n = (await notes(t.data.sales_rep, 'level_zero_duty_call')).filter((x) => x.dedupe_key.startsWith('bot_call:' + t.id));
  assert.equal(n.length, 1);
  assert.match(n[0].title_ar, /فتح موقع المشروع — اتصل الآن/);
});

await test('then registered interest: the same task, reason upgraded, the registered number to call; field + model tag count once', async () => {
  const cid = await clientOf('0551110002');
  await field('9002', '2027-01-05T10:04', REG_NAME, 'Synthetic Registrant');
  await field('9002', '2027-01-05T10:04', REG_PHONE, '0559998877');
  await tag('9002', '2027-01-05T10:05', MODEL_A);
  await drain();
  const rs = await requests('9002');
  assert.deepEqual(rs.map((x) => [x.event, x.outcome]), [['location', 'task_created'], ['register_interest', 'task_updated']]);
  const open = await calls(cid);
  assert.equal(open.length, 1, 'one call task');
  const t = open[0];
  assert.equal(t.data.bot_call_event, 'register_interest');
  assert.equal(t.data.call_list_badge, 'سجّل اهتمامه · سما الخيول العربية');
  assert.equal(t.data.call_phone, '966559998877');
  assert.deepEqual(t.data.bot_call_events.map((e) => e.event), ['location', 'register_interest']);
  // A later, weaker reason never downgrades it.
  await tag('9002', '2027-01-05T11:00', LOCATION);
  await drain();
  const [after] = await calls(cid);
  assert.equal(after.data.bot_call_event, 'register_interest');
  assert.equal(after.data.bot_call_events.length, 3);
});

await test('ManyChat request: acted on only when the contact shows it; a new number becomes a client with one call task', async () => {
  assert.equal((await hook('location', '9003', { name: 'Wa Name', whatsapp_phone: '+966551110003', tags: [], fields: [] })).outcome, 'no_evidence');
  const res = await hook('location', '9003', { name: 'Wa Name', whatsapp_phone: '+966551110003', tags: [LOCATION], fields: [] });
  assert.equal(res.outcome, 'task_updated', "the new client's first call is the call task");
  const cid = await clientOf('0551110003');
  assert.equal(res.client_id, cid);
  assert.equal((await data(cid)).client_name, 'Wa Name');
  const open = await calls(cid);
  assert.equal(open.length, 1);
  assert.equal(open[0].data.call_list_badge, 'فتح موقع المشروع · سما الخيول العربية');
  assert.equal(open[0].data.service_what, 'new_lead_first_call');
  // The same tap again (or the sync later) within 30 minutes counts once.
  assert.equal((await hook('location', '9003', { whatsapp_phone: '+966551110003', tags: [LOCATION] })).outcome, 'duplicate');
});

await test("ManyChat request: register interest takes the name and phone from the contact's fields and the project sent with it", async () => {
  const res = await hook('register_interest', '9004', { name: 'Display', whatsapp_phone: '+966551110004', tags: [MODEL_A],
    fields: [{ id: REG_NAME, value: 'Registered Name' }, { id: REG_PHONE, value: '0551110004' }] }, P.sama);
  assert.ok(['task_created', 'task_updated'].includes(res.outcome), res.outcome);
  const cid = await clientOf('0551110004');
  assert.equal((await data(cid)).client_name, 'Registered Name');
  const [t] = await calls(cid);
  assert.equal(t.data.call_list_badge, 'سجّل اهتمامه · سما الخيول العربية');
  assert.equal(t.data.call_phone, undefined, 'same number as WhatsApp');
});

await test("an answered call in the last 24 hours, or an upcoming appointment: no task; a salesperson's request still makes one", async () => {
  await client('0551110005');
  const cid = await linked('9005', '0551110005');
  await call({ phone: '0551110005', direction: 'outbound', status: 'completed', pickup: '2027-01-05T08:00', at: '2027-01-05T08:00', agent: U.ahmed });
  await drain();
  await field('9005', '2027-01-05T10:00', VISIT, 'true');
  await drain();
  assert.equal((await requests('9005'))[0].outcome, 'recently_called');
  assert.equal((await calls(cid)).filter((t) => t.data.bot_call_event).length, 0);

  await client('0551110006');
  const cid6 = await linked('9006', '0551110006');
  await insert('appointments', { client_id: cid6, appointment_date: new Date(Date.now() + 3 * 86400000).toISOString(), appointment_status: 'scheduled' });
  await tag('9006', '2027-01-05T10:00', LOCATION);
  await drain();
  assert.equal((await requests('9006'))[0].outcome, 'has_appointment');

  assert.equal((await hook('call_request', '9005', { whatsapp_phone: '+966551110005', tags: [STAFF_TAG] })).outcome, 'no_evidence', 'tag not configured yet');
  await saveBot(U.manager, { call_request_tag_id: STAFF_TAG });
  const res = await hook('call_request', '9005', { whatsapp_phone: '+966551110005', tags: [STAFF_TAG] });
  assert.ok(['task_created', 'task_updated'].includes(res.outcome), res.outcome);
  const t = (await calls(cid)).find((x) => x.data.bot_call_event === 'call_request');
  assert.ok(t);
  assert.match(t.data.call_list_badge, /^طلب اتصال من الموظف/);
});

await test('switches: an event switched off, and capture off, make no task', async () => {
  await saveBot(U.manager, { events: { location: false } });
  assert.equal(await gate('location'), 'disabled');
  await client('0551110007');
  const cid = await linked('9007', '0551110007');
  await tag('9007', '2027-01-05T10:00', LOCATION);
  await drain();
  assert.equal((await requests('9007'))[0].outcome, 'disabled');
  await saveBot(U.manager, { events: { location: true } });
  await captureOff();
  assert.equal((await hook('visit_request', '9007', { whatsapp_phone: '+966551110007', fields: [{ id: VISIT, value: 'true' }] })).outcome, 'capture_off');
  await captureSince2026();
  assert.equal((await calls(cid)).length, 0);
});

await test('past events from the sync (backfills, a mapping saved later) never make tasks', async () => {
  await client('0551110008');
  await linked('9008', '0551110008');
  await sys('9008', null, 'tag_added', { tag_id: Number(LOCATION) }, new Date(Date.now() - 86400000).toISOString());
  await drain();
  assert.equal((await requests('9008')).length, 0);
});

await test('broadcast: the task carries the broadcast, and the follow-up lists what each recipient did and their tasks', async () => {
  await client('0551110009');
  const cid = await linked('9009', '0551110009');
  const bid = crypto.randomUUID();
  await q(`insert into alk_broadcasts(id, workspace_id, tag_name, label, project_id, filter, status, tagged_at, created_by)
    values ($1,$2,'BC-2027-01-05-Test','Test',$3,'{}','tagged',$4,$5)`, [bid, SALES, P.sama, riyadh('2027-01-05T09:00'), U.manager]);
  await q(`insert into alk_broadcast_recipients(broadcast_id, contact_id, client_id, status, tagged_at) values ($1,'9009',$2,'tagged',$3)`, [bid, cid, riyadh('2027-01-05T09:00')]);
  await tag('9009', '2027-01-05T10:00', LOCATION);
  await drain();
  const [r] = await requests('9009');
  assert.equal(r.broadcast_id, bid);
  const [t] = await calls(cid);
  assert.equal(t.data.broadcast_id, bid);
  const f = await asUser(U.manager, () => scalar('select public.alk_broadcast_followup($1)', [bid]));
  assert.equal(f.rows.length, 1);
  assert.equal(f.rows[0].location, true);
  assert.equal(f.rows[0].tasks.length, 1);
  assert.equal(f.rows[0].tasks[0].type, 'appointment_booking_call');
  assert.equal(f.rows[0].tasks[0].status, 'open');
  await rejects(asUser(U.yusuf, () => scalar('select public.alk_broadcast_followup($1)', [bid])), /Permission required/);
});

await test('the settings list shows recent requests with the client, project and task; the request function is service-only', async () => {
  const s = await botSettings(U.manager);
  const row = s.recent.find((x) => x.contact_id === '9002' && x.event === 'location');
  assert.equal(row.project_name, 'سما الخيول العربية');
  assert.equal(row.task_status, 'open');
  assert.ok(row.task_rep);
  assert.ok(s.last_7_days.task_created >= 2);
  await rejects(asUser(U.yusuf, () => scalar('select public.alk_bot_calls($1)', [SALES])), /Permission required/);
  await rejects(asUser(U.manager, () => scalar('select public.alk_bot_call_request($1)', ['{}'])), /permission denied/);
});

// ---------------------------------------------------------------- 20261013230000: test numbers never get tasks
await load('_alkhoyool_task_exclusions.sql');
const exclude = async (user, action, phone, label = null) => asUser(user, () => scalar('select public.alk_task_exclusions_save($1,$2,$3,$4)', [SALES, action, phone, label]));
const openTasks = async (cid) => (await openOf(cid)).length;

await test('listing a number cancels its open tasks; only a Sales manager can', async () => {
  await rejects(exclude(U.yusuf, 'add', '0551110002'), /Permission required/);
  const cid = await clientOf('0551110002');
  assert.ok(await openTasks(cid) >= 1);
  const res = await exclude(U.manager, 'add', '0551110002', 'Staff test');
  assert.ok(res.cancelled >= 1);
  assert.ok(res.test_numbers.some((x) => x.phone === '966551110002'));
  assert.equal(await openTasks(cid), 0);
  const cancelled = (await tasksOf(cid)).filter((t) => t.data.cancel_reason === 'test_number');
  assert.ok(cancelled.length >= 1 && cancelled.every((t) => !t.data.sales_rep));
  await rejects(exclude(U.manager, 'add', 'abc'), /invalid_phone/);
});

await test('a listed number: the bot says test_number; a WhatsApp first message and a sales request are born cancelled, no one notified; reopening stays cancelled', async () => {
  await exclude(U.manager, 'add', '0551110020');
  assert.equal((await hook('location', '9020', { whatsapp_phone: '+966551110020', tags: [LOCATION] })).outcome, 'test_number');
  await mcContact('9021', '0551110021');
  await exclude(U.manager, 'add', '0551110021');
  await message('9021', '2027-01-07T10:00', 'in');
  await tag('9021', '2027-01-07T10:01', ...SAMA_SALES);
  await drain();
  const cid = await clientOf('0551110021');
  assert.ok(cid, 'the client is still recorded');
  assert.equal(await openTasks(cid), 0);
  const all = await tasksOf(cid);
  assert.ok(all.length >= 1 && all.every((t) => t.data.followup_status === 'cancelled' && t.data.cancel_reason === 'test_number' && !t.data.sales_rep), JSON.stringify(all.map((t) => [typeOf(t), t.data.followup_status, t.data.cancel_reason])));
  const [req] = await requestsOf('0551110021');
  assert.ok(req, 'the sales request itself is recorded');
  assert.equal(req.assigned_user_id, null);
  const pinged = await scalar(`select count(*)::int from notifications where dedupe_key like $1 or dedupe_key like $2`, ['sales_request:' + req.id + '%', '%' + all[0].id + '%']);
  assert.equal(pinged, 0);
  await q(`update records set data = data || '{"followup_status":"open"}' where id=$1`, [all[0].id]);
  assert.equal((await data(all[0].id)).followup_status, 'cancelled');
});

await test('removing a number lets tasks be created again', async () => {
  await exclude(U.manager, 'remove', '0551110020');
  const res = await hook('location', '9020', { whatsapp_phone: '+966551110020', tags: [LOCATION] });
  assert.ok(['task_created', 'task_updated', 'duplicate'].includes(res.outcome), res.outcome);
});

console.log(`\n${passed} bot call task database checks passed (synthetic data; nothing sent).`);
