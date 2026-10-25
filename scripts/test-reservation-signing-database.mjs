// Local PGlite checks for 20261020090000 (owner, 2026-10-19): digital reservation
// signing — the reservation form in Sales settings, the customer link with a
// one-time code, the client's signature and receipt, confirmation by the agent
// with the company signature, the signed copy, the receipt hold and the manual
// route. Same chain as the appointment-time checks, then 20261018170000 and this
// migration. Synthetic data only; nothing is sent.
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

for (const suffix of ['_alkhoyool_sales_auto_ids.sql', '_alkhoyool_call_result_retire.sql', '_alkhoyool_callback_correction.sql',
  '_alkhoyool_booking_completes_task.sql']) await load(suffix);

// ---------------------------------------------------------------- this migration
await load('_alkhoyool_same_day_no_confirmation_call.sql');

const SAMA = P.sama;
const book = async (cid, when, extra = {}) => insert('appointments', { client_id: cid, appointment_date: when, appointment_status: 'scheduled', project_id: SAMA, sales_rep: U.yusuf, ...extra });
const sweep = async (local) => scalar('select alkhoyool_private.sales_sweep($1)', [riyadh(local)]);
const appt = async (id) => data(id);
const SINCE = '2026-06-01T00:00:00Z';
const daysAhead = (n) => riyadh(`${new Date(Date.now() + n * 86400_000 + 3 * 3600_000).toISOString().slice(0, 10)}T18:00`);
await q(`update alk_workspaces set settings = jsonb_set(settings, '{task_scope}', jsonb_build_object('automatic_since', $2::text)) where id=$1`, [SALES, SINCE]);


await load('_alkhoyool_appointment_noshow_next_day.sql');

// ---------------------------------------------------------------- this migration
await load('_alkhoyool_appointment_date_offset.sql');
await db.exec(`ALTER TABLE public.files ADD COLUMN IF NOT EXISTS original_name text, ADD COLUMN IF NOT EXISTS size_bytes bigint, ADD COLUMN IF NOT EXISTS kind text`);
await load('_alkhoyool_reservation_signing.sql');
await load('_alkhoyool_reservation_open_without_code.sql');
await load('_alkhoyool_deals.sql');

const sha = async (text) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex');
const pub = async (action, p) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.alk_reservation_public($1,$2)', [action, JSON.stringify(p)]); } finally { await reset(); } };
const staff = async (user, action, tx, payload = {}) => asUser(user, () => scalar('select public.alk_reservation_staff($1,$2,$3)', [action, tx, JSON.stringify(payload)]));
const formGet = async (user) => asUser(user, () => scalar('select public.alk_reservation_form_get()'));
const formSave = async (user, form, base) => asUser(user, () => scalar('select public.alk_reservation_form_save($1,$2)', [JSON.stringify(form), base]));
const inv = async (user, action, unit, tx, payload = {}) => asUser(user, () => scalar('select public.alkhoyool_inventory_action($1,$2,$3,$4)', [action, unit, tx ?? null, JSON.stringify(payload)]));
const generate = async (user, unitId, clientId, extra = {}) => asUser(user, () => scalar('select public.alkhoyool_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), unitId, JSON.stringify({
  client_id: clientId, sales_rep: user, agreed_price: 1000000, reservation_amount: 999, reservation_days: 30, payment_status: 'pending',
  document_fields: { client_id_number: '1000000001', client_phone: '0551234567', bank_iban: 'SA0000000000000000000000' }, ...extra }), JSON.stringify({ type: 'doc', content: [] })]));
const mkProject = async (name) => insert('all_projects', { project_name: name });
let unitSeq = 0;
const mkUnit = async (projectId) => insert('units', { project_id: projectId, unit_number: 'S' + (++unitSeq), total_price: 1000000, unit_status: 'available', unit_type: 'دور' });
const unitStatus = async (id) => (await data(id)).unit_status;
const setExpiry = async (tx, sql) => {
  await db.exec("select set_config('alkhoyool.inventory_action','on',false)");
  await q(`update records set data=data||jsonb_build_object('expires_at',${sql}) where id=$1`, [tx]);
  await db.exec("select set_config('alkhoyool.inventory_action','off',false)");
};
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A');
const PJ = await mkProject('Synthetic signing project');
const P2 = await mkProject('Synthetic project with its own fee');

await test("the seeded form is the owner's Word form; agents read it but cannot change it", async () => {
  const f = await formGet(U.yusuf);
  assert.equal(f.version, 1);
  assert.equal(f.form.title, 'نموذج حجز وحدة');
  assert.equal(f.form.terms.length, 13);
  assert.equal(f.form.bank.iban, 'SA9480000454608016990120');
  assert.equal(f.can_edit, false);
  await rejects(formSave(U.yusuf, f.form, 1), /administrator or a sales manager/);
  await rejects(formGet(U.outsider), /Sales workspace access required/);
});

await test('a sales manager saves a new version; stale saves and invalid values are refused', async () => {
  const f = await formGet(U.manager);
  assert.equal(f.can_edit, true);
  await rejects(formSave(U.manager, { ...f.form, bank: { ...f.form.bank, iban: 'SA12' } }, 1), /Saudi IBAN/);
  await rejects(formSave(U.manager, { ...f.form, terms: [] }, 1), /1 to 40 terms/);
  await rejects(formSave(U.manager, { ...f.form, signature_image: 'data:text/html;base64,AAAA' }, 1), /PNG or JPEG/);
  const saved = await formSave(U.manager, { ...f.form, projects: { [P2]: { fee: 15000, days: 5 } } }, 1);
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.form.projects, { [P2]: { fee: 15000, days: 5 } });
  await rejects(formSave(U.manager, saved.form, 1), /changed by someone else/);
  await rejects(q(`update alk_reservation_form_versions set form='{}' where version=1`), /immutable/);
});

let C1, U1, TX1, TOKEN, TH;
await test('the agent creates a request: fee, duration, form and bank come from settings, not the browser', async () => {
  C1 = await client('0551234567', { client_owner: U.yusuf, client_stage: 'مهتم' });
  U1 = await mkUnit(PJ);
  const gen = await generate(U.yusuf, U1, C1);
  TX1 = gen.transaction_id;
  const tx = await data(TX1);
  assert.equal(Number(tx.reservation_amount), 20000);
  const doc = (await q('select * from alkhoyool_inventory_documents where transaction_id=$1', [TX1]))[0];
  assert.equal(doc.template_json.attrs.reservationLayout, 'v3');
  assert.equal(doc.snapshot.reservation_days, 2);
  assert.equal(doc.snapshot.bank_iban, 'SA9480000454608016990120', "the browser's bank values are ignored");
  assert.equal(doc.snapshot.form.terms.length, 13);
  assert.equal(doc.snapshot.client_id_number, '1000000001');
  assert.equal(tx.document_hash, await scalar('select alkhoyool_private.reservation_doc_hash($1)', [TX1]));
  assert.equal(await unitStatus(U1), 'requested_reservation');
  // A project's own values.
  const other = await generate(U.yusuf, await mkUnit(P2), await client('0551234568', { client_owner: U.yusuf }));
  assert.equal(Number((await data(other.transaction_id)).reservation_amount), 15000);
  assert.equal((await q('select snapshot from alkhoyool_inventory_documents where transaction_id=$1', [other.transaction_id]))[0].snapshot.reservation_days, 5);
});

await test('only the requesting agent or a manager sends the link; it marks the request sent', async () => {
  await rejects(staff(U.nora, 'create_link', TX1), /Reservation not found/);
  const made = await staff(U.yusuf, 'create_link', TX1, { channel: 'link' });
  TOKEN = made.token; TH = await sha(TOKEN);
  assert.match(TOKEN, /^[0-9a-f]{64}$/);
  assert.equal(made.phone, '966551234567');
  assert.equal(made.phone_masked, '055•••••67');
  assert.equal((await data(TX1)).sent_channel, 'link');
  assert.equal((await data(C1)).client_status, 'تم إرسال نموذج الحجز');
  const again = await staff(U.yusuf, 'create_link', TX1);
  assert.equal((await pub('open', { token_hash: TH })).state, 'gone', 'a new link revokes the old one');
  TOKEN = again.token; TH = await sha(TOKEN);
  await rejects(asUser(U.yusuf, () => scalar('select public.alk_reservation_public($1,$2)', ['open', JSON.stringify({ token_hash: TH })])), /permission denied/);
});

let SESSION;
await test('the customer verifies with a one-time code: wait between codes, wrong codes count, codes are single use', async () => {
  assert.deepEqual(await pub('open', { token_hash: TH }), { state: 'active', phone_masked: '055•••••67', title: 'نموذج حجز وحدة' });
  assert.equal((await pub('view', { token_hash: TH, session_hash: await sha('nope') })).error, 'session');
  const codeHash = await sha(TH + ':123456');
  assert.deepEqual(await pub('issue_code', { token_hash: TH, code_hash: codeHash, ip: '203.0.113.5' }), { ok: true, phone: '966551234567' });
  assert.equal((await pub('issue_code', { token_hash: TH, code_hash: codeHash })).error, 'wait');
  assert.deepEqual(await pub('verify_code', { token_hash: TH, code_hash: await sha(TH + ':000000'), session_hash: await sha('s0') }), { error: 'wrong', remaining: 4 });
  SESSION = await sha('session-one');
  assert.deepEqual(await pub('verify_code', { token_hash: TH, code_hash: codeHash, session_hash: SESSION, ip: '203.0.113.5', user_agent: 'Synthetic phone' }), { ok: true });
  assert.ok((await data(TX1)).opened_at, 'opening is recorded on the reservation');
  assert.equal((await pub('verify_code', { token_hash: TH, code_hash: codeHash, session_hash: await sha('s2') })).error, 'expired_code');
});

await test('without a code the secret link opens a session; the record says so, never "phone verified"', async () => {
  const c = await client('0551234581', { client_owner: U.yusuf });
  const u = await mkUnit(PJ);
  const tx = (await generate(U.yusuf, u, c)).transaction_id;
  const th = await sha((await staff(U.yusuf, 'create_link', tx)).token);
  const open = async (p) => { await db.exec('SET ROLE service_role'); try { return await scalar('select public.alk_reservation_open_session($1)', [JSON.stringify(p)]); } finally { await reset(); } };
  const asAgent = JSON.stringify({ token_hash: th, session_hash: await sha('x') });
  await rejects(asUser(U.yusuf, () => scalar('select public.alk_reservation_open_session($1)', [asAgent])), /permission denied/);
  assert.equal((await open({ token_hash: await sha('unknown'), session_hash: await sha('x') })).error, 'gone');
  const s = await sha('no-code-session');
  assert.deepEqual(await open({ token_hash: th, session_hash: s, ip: '203.0.113.9', user_agent: 'Synthetic phone' }), { ok: true });
  assert.equal((await pub('view', { token_hash: th, session_hash: s })).document_hash, (await data(tx)).document_hash);
  assert.ok((await data(tx)).opened_at);
  const events = (await q('select event, details from alk_reservation_link_events where transaction_id=$1 order by id', [tx])).map((e) => e.event);
  assert.ok(events.includes('link_opened') && !events.includes('phone_verified'), events.join());
  await inv(U.manager, 'cancel_reservation', u, tx);
  assert.equal((await open({ token_hash: th, session_hash: await sha('after-cancel') })).error, 'cancelled');
});

await test('five wrong tries spend a code; codes are capped per day', async () => {
  const c = await client('0551234580', { client_owner: U.yusuf });
  const tx = (await generate(U.yusuf, await mkUnit(PJ), c)).transaction_id;
  const th = await sha((await staff(U.yusuf, 'create_link', tx)).token);
  await pub('issue_code', { token_hash: th, code_hash: await sha(th + ':111111') });
  for (let i = 0; i < 5; i++) await pub('verify_code', { token_hash: th, code_hash: await sha(th + ':22222' + i), session_hash: await sha('x' + i) });
  assert.equal((await pub('verify_code', { token_hash: th, code_hash: await sha(th + ':111111'), session_hash: await sha('late') })).error, 'expired_code');
  for (let i = 0; i < 7; i++) {
    await q(`update alk_reservation_codes set created_at=created_at-interval '61 seconds'`);
    assert.equal((await pub('issue_code', { token_hash: th, code_hash: await sha(th + ':' + i) })).ok, true);
  }
  await q(`update alk_reservation_codes set created_at=created_at-interval '61 seconds'`);
  assert.equal((await pub('issue_code', { token_hash: th, code_hash: await sha(th + ':x') })).error, 'limit');
});

let HASH;
await test('the customer reads the frozen document and signs it; the signature records the document fingerprint', async () => {
  const view = await pub('view', { token_hash: TH, session_hash: SESSION });
  HASH = view.document_hash;
  assert.equal(HASH, (await data(TX1)).document_hash);
  assert.equal(view.snapshot.client_name, 'Synthetic 0551234567');
  assert.equal((await pub('sign', { token_hash: TH, session_hash: SESSION, name: 'Synthetic Client', image: PNG, document_hash: '0'.repeat(64) })).error, 'document_changed');
  assert.equal((await pub('sign', { token_hash: TH, session_hash: SESSION, name: 'S', image: PNG, document_hash: HASH })).error, 'name');
  assert.equal((await pub('receipt_target', { token_hash: TH, session_hash: SESSION, mime: 'application/pdf', size: 1000 })).error, 'sign_first');
  assert.deepEqual(await pub('sign', { token_hash: TH, session_hash: SESSION, name: 'Synthetic Client', image: PNG, document_hash: HASH, ip: '203.0.113.5', user_agent: 'Synthetic phone' }), { ok: true });
  assert.equal((await pub('sign', { token_hash: TH, session_hash: SESSION, name: 'Synthetic Client', image: PNG, document_hash: HASH })).error, 'already_signed');
  const sig = (await q(`select * from alk_reservation_signatures where transaction_id=$1 and party='client'`, [TX1]))[0];
  assert.equal(sig.document_hash, HASH);
  assert.equal(sig.phone, '966551234567');
  assert.equal((await data(C1)).client_status, 'تم توقيع نموذج الحجز');
  await rejects(q(`delete from alk_reservation_signatures where transaction_id=$1`, [TX1]), /immutable/);
});

let RECEIPT;
await test("the customer uploads the receipt into the agent's files; only a stored, allowed file is accepted", async () => {
  assert.equal((await pub('receipt_target', { token_hash: TH, session_hash: SESSION, mime: 'text/html', size: 10 })).error, 'type');
  assert.equal((await pub('receipt_target', { token_hash: TH, session_hash: SESSION, mime: 'image/jpeg', size: 20_000_000 })).error, 'size');
  const target = await pub('receipt_target', { token_hash: TH, session_hash: SESSION, mime: 'image/jpeg', size: 50_000 });
  assert.match(target.path, new RegExp('^' + U.yusuf + '/' + target.file_id + '\\.jpg$'));
  assert.equal((await pub('receipt_attach', { token_hash: TH, session_hash: SESSION, file_id: target.file_id, path: target.path })).error, 'missing');
  assert.equal((await pub('receipt_attach', { token_hash: TH, session_hash: SESSION, file_id: target.file_id, path: 'elsewhere/' + target.file_id + '.jpg' })).error, 'path');
  await q(`insert into storage.objects(bucket_id,name,metadata) values('wassel-files',$1,$2)`, [target.path, JSON.stringify({ size: 50000, mimetype: 'image/jpeg' })]);
  assert.deepEqual(await pub('receipt_attach', { token_hash: TH, session_hash: SESSION, file_id: target.file_id, path: target.path }), { ok: true });
  RECEIPT = target.file_id;
  const f = (await q('select * from files where id=$1', [RECEIPT]))[0];
  assert.equal(f.uploaded_by_user_id, U.yusuf);
  assert.equal(f.record_id, TX1);
  assert.equal((await data(TX1)).payment_evidence_file_id, RECEIPT);
  assert.equal((await data(C1)).client_status, 'تم استلام دفعة الحجز');
});

await test('a receipt holds the request past its expiry until it is confirmed or cancelled', async () => {
  await setExpiry(TX1, "now()-interval '1 hour'");
  await inv(U.owner, 'refresh', null, null);
  assert.equal((await data(TX1)).reservation_status, 'draft');
  assert.equal(await unitStatus(U1), 'requested_reservation');
  assert.equal((await pub('open', { token_hash: TH })).state, 'active');
});

await test('confirming needs the company signature in settings; then the agent confirms and the company signs', async () => {
  await rejects(inv(U.nora, 'confirm_reservation', U1, TX1), /Approved administrator access required|reservations.confirm/);
  await rejects(inv(U.yusuf, 'confirm_reservation', U1, TX1), /company signatory and signature/);
  const f = await formGet(U.manager);
  await formSave(U.manager, { ...f.form, signatory: { name: 'Synthetic Signatory', title: 'المدير' }, signature_image: PNG, stamp_image: PNG }, f.version);
  assert.equal((await staff(U.yusuf, 'state', TX1)).company_signature_ready, true);
  await inv(U.yusuf, 'confirm_reservation', U1, TX1);
  const tx = await data(TX1);
  assert.equal(tx.reservation_status, 'confirmed');
  assert.equal(tx.payment_confirmed_by, U.yusuf);
  assert.ok(new Date(tx.expires_at) > new Date(), 'the held reservation restarts its duration on confirmation');
  assert.equal(await unitStatus(U1), 'reserved');
  assert.equal((await data(C1)).client_stage, 'حجز');
  const company = (await q(`select * from alk_reservation_signatures where transaction_id=$1 and party='company'`, [TX1]))[0];
  assert.equal(company.signer_name, 'Synthetic Signatory');
  assert.equal(company.document_hash, HASH);
  const state = await staff(U.yusuf, 'state', TX1);
  assert.deepEqual(state.signatures.map((s) => s.party), ['client', 'company']);
  assert.equal(state.data.reservation_status, 'confirmed');
  assert.equal(state.document.template_json.attrs.reservationLayout, 'v3');
  assert.ok(state.events.some((e) => e.event === 'client_signed'));
});

await test('the agent saves the signed PDF once; the customer downloads it through the link', async () => {
  assert.equal((await pub('copy', { token_hash: TH, session_hash: SESSION })).error, 'not_ready');
  const pdf = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'application/pdf',$2,$3,$4)`, [pdf, TX1, U.yusuf, U.yusuf + '/' + pdf + '.pdf']);
  const foreign = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'application/pdf',$2,$3,'x')`, [foreign, TX1, U.manager]);
  await rejects(staff(U.yusuf, 'attach_signed_copy', TX1, { file_id: foreign }), /uploaded to this reservation by you/);
  await rejects(staff(U.yusuf, 'mark_copy_sent', TX1, { channel: 'sms' }), /Save the signed copy first/);
  await staff(U.yusuf, 'attach_signed_copy', TX1, { file_id: pdf });
  assert.deepEqual(await staff(U.yusuf, 'attach_signed_copy', TX1, { file_id: pdf }), { ok: true }, 'retrying the same file is harmless');
  await rejects(staff(U.yusuf, 'attach_signed_copy', TX1, { file_id: foreign }), /already saved/);
  assert.equal((await pub('copy', { token_hash: TH, session_hash: SESSION })).path, U.yusuf + '/' + pdf + '.pdf');
  await staff(U.yusuf, 'mark_copy_sent', TX1, { channel: 'sms' });
  assert.equal((await data(TX1)).signed_copy_sent_channel, 'sms');
  // A fresh link for the signed copy; SMS sends are capped per day.
  const fresh = await staff(U.yusuf, 'create_link', TX1, { channel: 'sms' });
  assert.equal((await pub('open', { token_hash: TH })).state, 'gone');
  TH = await sha(fresh.token);
  assert.equal((await pub('open', { token_hash: TH })).state, 'active');
  for (let i = 0; i < 4; i++) await staff(U.yusuf, 'create_link', TX1, { channel: i % 2 ? 'sms' : 'whatsapp_api' });
  await rejects(staff(U.yusuf, 'create_link', TX1, { channel: 'whatsapp_api' }), /5 times today/);
  const latest = await staff(U.yusuf, 'create_link', TX1, { channel: 'whatsapp' });
  TH = await sha(latest.token);
  const s2 = await sha('session-two');
  await pub('issue_code', { token_hash: TH, code_hash: await sha(TH + ':654321') });
  await pub('verify_code', { token_hash: TH, code_hash: await sha(TH + ':654321'), session_hash: s2 });
  assert.equal((await pub('copy', { token_hash: TH, session_hash: s2 })).path, U.yusuf + '/' + pdf + '.pdf');
  assert.equal((await pub('sign', { token_hash: TH, session_hash: s2, name: 'Again', image: PNG, document_hash: HASH })).error, 'closed');
});

await test('manual route: paper-signed form and receipt attached by the agent, then confirmed with the company signature', async () => {
  const c = await client('0551234569', { client_owner: U.yusuf });
  const u = await mkUnit(PJ);
  const tx = (await generate(U.yusuf, u, c)).transaction_id;
  await rejects(inv(U.yusuf, 'confirm_reservation', u, tx), /not marked as sent.*client has not signed.*payment evidence/);
  const f1 = crypto.randomUUID(), f2 = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'application/pdf',$3,$4,'a'),($2,'image/jpeg',$3,$4,'b')`, [f1, f2, tx, U.yusuf]);
  await inv(U.yusuf, 'mark_reservation_sent', u, tx, { channel: 'other' });
  await inv(U.yusuf, 'attach_reservation_file', u, tx, { kind: 'signed_document', file_id: f1 });
  await inv(U.yusuf, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: f2 });
  await inv(U.yusuf, 'confirm_reservation', u, tx);
  assert.equal((await data(tx)).reservation_status, 'confirmed');
  assert.equal(await scalar(`select count(*)::int from alk_reservation_signatures where transaction_id=$1 and party='company'`, [tx]), 1);
});

await test('without a receipt the request still expires; cancelled and expired links stop working', async () => {
  const c = await client('0551234570', { client_owner: U.yusuf });
  const u = await mkUnit(PJ);
  const tx = (await generate(U.yusuf, u, c)).transaction_id;
  const th = await sha((await staff(U.yusuf, 'create_link', tx)).token);
  await setExpiry(tx, "now()-interval '1 hour'");
  assert.equal((await pub('open', { token_hash: th })).state, 'expired');
  assert.equal((await pub('issue_code', { token_hash: th, code_hash: await sha('x') })).error, 'expired');
  await inv(U.owner, 'refresh', null, null);
  assert.equal((await data(tx)).reservation_status, 'expired');
  assert.equal(await unitStatus(u), 'available');
  const c2 = await client('0551234571', { client_owner: U.yusuf });
  const u2 = await mkUnit(PJ);
  const tx2 = (await generate(U.yusuf, u2, c2)).transaction_id;
  const th2 = await sha((await staff(U.yusuf, 'create_link', tx2)).token);
  await inv(U.manager, 'cancel_reservation', u2, tx2);
  assert.equal((await pub('open', { token_hash: th2 })).state, 'cancelled');
  assert.equal((await pub('view', { token_hash: th2, session_hash: SESSION })).error, 'cancelled');
});

await test('a phone that is not a Saudi mobile number cannot get a link', async () => {
  const c = await client('0551234572', { client_owner: U.yusuf });
  const u = await mkUnit(PJ);
  const tx = (await asUser(U.yusuf, () => scalar('select public.alkhoyool_generate_reservation($1,$2,$3,$4)', [crypto.randomUUID(), u, JSON.stringify({
    client_id: c, sales_rep: U.yusuf, agreed_price: 1000000, document_fields: { client_id_number: '1', client_phone: '+44 7700 900000' } }), '{}']))).transaction_id;
  await rejects(staff(U.yusuf, 'create_link', tx), /not a Saudi mobile number/);
});

// ---------------------------------------------------------------- deals (20261025200000)
const deals = async (user) => asUser(user, () => scalar('select public.alk_deals()'));
const deal = async (user, action, tx, payload = {}) => asUser(user, () => scalar('select public.alk_deal_action($1,$2,$3)', [action, tx, JSON.stringify(payload)]));
const confirmedDeal = async (phone) => {
  const c = await client(phone, { client_owner: U.yusuf });
  const u = await mkUnit(PJ);
  const tx = (await generate(U.yusuf, u, c)).transaction_id;
  const f1 = crypto.randomUUID(), f2 = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'application/pdf',$3,$4,'a'),($2,'image/jpeg',$3,$4,'b')`, [f1, f2, tx, U.yusuf]);
  await inv(U.yusuf, 'mark_reservation_sent', u, tx, { channel: 'other' });
  await inv(U.yusuf, 'attach_reservation_file', u, tx, { kind: 'signed_document', file_id: f1 });
  await inv(U.yusuf, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: f2 });
  await inv(U.yusuf, 'confirm_reservation', u, tx);
  return { c, u, tx };
};
const stageOf = async (cid) => (await data(cid)).client_stage;

let FD;
await test("deals: the agent sees their own clients' deals, a manager sees all; only a manager may extend", async () => {
  FD = await confirmedDeal('0551234590');
  const mine = await deals(U.yusuf);
  const row = mine.deals.find((d) => d.id === FD.tx);
  assert.ok(row, 'the agent sees the deal');
  assert.equal(row.status, 'confirmed');
  assert.equal(row.client.name, 'Synthetic 0551234590');
  assert.equal(row.unit.status, 'reserved');
  assert.equal(mine.can_extend, false);
  assert.ok(!(await deals(U.nora)).deals.some((d) => d.id === FD.tx), 'another agent does not');
  const all = await deals(U.manager);
  assert.ok(all.deals.some((d) => d.id === FD.tx));
  assert.equal(all.can_manage, true);
  assert.equal(all.can_extend, true);
  await rejects(deal(U.nora, 'state', FD.tx), /Deal not found/);
});

await test("deals: financing steps keep the deal's financing record and move the client; the transfer records the sale", async () => {
  const { c, u, tx } = FD;
  await rejects(deal(U.yusuf, 'transfer_step', tx, { status: 'form_issued' }), /payment method first/);
  await rejects(deal(U.yusuf, 'financing_step', tx, { status: 'bank_submitted' }), /bank financing as the payment method/);
  await deal(U.yusuf, 'set_method', tx, { payment_method: 'financing' });
  await rejects(deal(U.nora, 'financing_step', tx, { status: 'bank_submitted' }), /Deal not found/);
  await rejects(deal(U.yusuf, 'financing_step', tx, { status: 'nope' }), /Choose a financing step/);
  await deal(U.yusuf, 'financing_step', tx, { status: 'bank_submitted', bank_name: 'Synthetic Bank', requested_amount: 800000, date: '2026-10-20', note: 'Sent the file' });
  const fin = await q(`select r.data from records r join models m on m.id=r.model_id where m.name='financing' and r.data->>'reservation_id'=$1`, [tx]);
  assert.equal(fin.length, 1);
  assert.equal(fin[0].data.financing_status, 'bank_submitted');
  assert.equal(fin[0].data.bank_name, 'Synthetic Bank');
  assert.equal(fin[0].data.submitted_date, '2026-10-20');
  assert.equal(fin[0].data.steps.length, 1);
  assert.equal(await stageOf(c), 'تمويل');
  await rejects(deal(U.yusuf, 'transfer_step', tx, { status: 'form_issued' }), /Finish the bank financing first/);
  await deal(U.yusuf, 'financing_step', tx, { status: 'approval' });
  await deal(U.yusuf, 'financing_step', tx, { status: 'completed' });
  assert.equal((await q(`select count(*)::int n from records r join models m on m.id=r.model_id where m.name='financing' and r.data->>'reservation_id'=$1`, [tx]))[0].n, 1, 'one record per deal');
  assert.equal(await stageOf(c), 'الإفراغ');
  await deal(U.yusuf, 'transfer_step', tx, { status: 'form_issued' });
  await rejects(deal(U.yusuf, 'handover', tx, { planned_date: '2026-12-01' }), /ownership transfer \(الإفراغ\) first/);
  await deal(U.yusuf, 'transfer_step', tx, { status: 'completed', deed_number: 'D-123', date: '2026-10-24' });
  assert.equal((await data(tx)).reservation_status, 'sold');
  assert.equal(await unitStatus(u), 'sold');
  assert.equal(await stageOf(c), 'مغلق ناجح');
  await rejects(deal(U.yusuf, 'set_method', tx, { payment_method: 'cash' }), /transfer is done/);
  await rejects(deal(U.yusuf, 'transfer_step', tx, { status: 'completed' }), /already done/);
});

await test('deals: the handover completes the deal; keys need a receiver; every step is on the timeline', async () => {
  const { tx } = FD;
  await deal(U.yusuf, 'handover', tx, { planned_date: '2026-12-01', inspection_notes: 'Paint touch-up in the kitchen' });
  await rejects(deal(U.yusuf, 'handover', tx, { keys_handed: true }), /who received the keys/);
  await rejects(deal(U.yusuf, 'handover', tx, { report_file_id: crypto.randomUUID() }), /handover report/);
  const rf = crypto.randomUUID();
  await q(`insert into files(id,mime_type,record_id,uploaded_by_user_id,storage_path) values($1,'application/pdf',$2,$3,'r')`, [rf, tx, U.yusuf]);
  await deal(U.yusuf, 'handover', tx, { keys_handed: true, received_by: 'Synthetic Client', report_file_id: rf, date: '2026-12-02' });
  const d = await data(tx);
  assert.equal(d.handover_planned_date, '2026-12-01');
  assert.equal(d.handover_date, '2026-12-02');
  assert.equal(d.handover_received_by, 'Synthetic Client');
  assert.ok(d.handover_completed_at);
  await rejects(deal(U.yusuf, 'handover', tx, { note: 'again' }), /already complete/);
  const state = await deal(U.yusuf, 'state', tx);
  assert.equal(state.transfer.deed_number, 'D-123');
  assert.equal(state.financing.financing_status, 'completed');
  const actions = state.events.map((e) => e.action);
  for (const a of ['deal_set_method', 'deal_financing_step', 'deal_transfer_step', 'deal_handover']) assert.ok(actions.includes(a), a);
  const row = (await deals(U.yusuf)).deals.find((x) => x.id === tx);
  assert.ok(row.handover.completed_at);
  assert.equal(row.transfer.status, 'completed');
  assert.equal(row.financing.status, 'completed');
});

await test('deals: cash goes straight to the transfer; an ended hold blocks steps until a manager extends it', async () => {
  const { c, tx } = await confirmedDeal('0551234591');
  await deal(U.yusuf, 'set_method', tx, { payment_method: 'cash' });
  await setExpiry(tx, "now()-interval '1 hour'");
  await rejects(deal(U.yusuf, 'transfer_step', tx, { status: 'form_issued' }), /hold has ended/);
  const tomorrow = new Date(Date.now() + 3 * 3600_000 + 86400_000).toISOString().slice(0, 10);
  await rejects(deal(U.yusuf, 'extend_hold', tx, { date: tomorrow, note: 'Bank needs a week' }), /sales manager extends/);
  await rejects(deal(U.manager, 'extend_hold', tx, { date: tomorrow }), /why the reservation is extended/);
  await rejects(deal(U.manager, 'extend_hold', tx, { date: '2020-01-01', note: 'x' }), /after today/);
  await deal(U.manager, 'extend_hold', tx, { date: tomorrow, note: 'Bank needs a week' });
  const d = await data(tx);
  assert.ok(new Date(d.expires_at) > new Date());
  assert.equal(d.hold_extension_reason, 'Bank needs a week');
  await deal(U.yusuf, 'transfer_step', tx, { status: 'form_issued' });
  assert.equal(await stageOf(c), 'الإفراغ');
});

await test('deals: a requested reservation takes notes but no steps', async () => {
  const c = await client('0551234592', { client_owner: U.yusuf });
  const tx = (await generate(U.yusuf, await mkUnit(PJ), c)).transaction_id;
  await rejects(deal(U.yusuf, 'set_method', tx, { payment_method: 'cash' }), /Confirm the reservation first/);
  await deal(U.yusuf, 'note', tx, { note: 'Client asked for the price list again' });
  await rejects(deal(U.yusuf, 'note', tx, {}), /Write the note/);
  const state = await deal(U.yusuf, 'state', tx);
  assert.equal(state.events.at(-1).details.note, 'Client asked for the price list again');
  assert.equal((await deals(U.yusuf)).deals.find((x) => x.id === tx).status, 'draft');
});

console.log(`\n${passed} reservation signing checks passed`);
