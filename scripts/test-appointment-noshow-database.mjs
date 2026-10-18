// Local PGlite checks for 20261018120000 (owner, 2026-10-18): no WhatsApp
// appointment reminder; a no-show is decided the next day; a visit recorded
// later clears the no-show and its recovery call; old pre-go-live appointments
// are closed quietly. Same chain as the same-day confirmation checks, then
// this migration. Synthetic data only; nothing sent.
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

// ---------------------------------------------------------------- before the migration
const legacyClient = await client('0500000201', { client_owner: U.yusuf, client_stage: 'موعد زيارة', client_status: 'تم حجز موعد' });
const legacy = {
  scheduled: await insert('appointments', { client_id: legacyClient, appointment_date: '2025-12-05T19:00:00+03:00', appointment_status: 'scheduled' }, crypto.randomUUID(), OLD),
  confirmed: await insert('appointments', { client_id: legacyClient, appointment_date: '2026-01-21T20:00', appointment_status: 'confirmed' }, crypto.randomUUID(), OLD),
  rescheduled: await insert('appointments', { client_id: legacyClient, appointment_date: '2025-12-20T18:30:00+03:00', appointment_status: 'rescheduled' }, crypto.randomUUID(), OLD),
  cancelled: await insert('appointments', { client_id: legacyClient, appointment_date: '2025-12-06T19:00:00+03:00', appointment_status: 'cancelled' }, crypto.randomUUID(), OLD),
};
const reminderClient = await client('0500000202', { client_owner: U.yusuf, client_stage: 'مهتم' });
await book(reminderClient, daysAhead(3));
const reminderTask = (await openOf(reminderClient)).find((t) => typeOf(t) === 'appointment_reminder');
assert.ok(reminderTask, 'before the migration a booking makes the WhatsApp reminder task');
const tasksBefore = (await tasksOf(legacyClient)).length;
const clientBefore = await data(legacyClient);
const versionsBefore = await scalar('select count(*)::int from alk_sales_policy_versions');

await load('_alkhoyool_appointment_noshow_next_day.sql');

await test('the WhatsApp reminder is switched off in the catalog, with a version row', async () => {
  const rem = await scalar(`select r from alk_sales_policy p, jsonb_array_elements(p.catalog->'appointment'->'reminders') r where r->>'key'='day_whatsapp'`);
  assert.equal(rem.enabled, false);
  const call = await scalar(`select r from alk_sales_policy p, jsonb_array_elements(p.catalog->'appointment'->'reminders') r where r->>'key'='day_before_call'`);
  assert.equal(call.enabled, true, 'the day-before call is unchanged');
  assert.equal(await scalar('select count(*)::int from alk_sales_policy_versions'), versionsBefore + 1);
  assert.deepEqual(await scalar('select alkhoyool_private.sales_catalog_validate(catalog) from alk_sales_policy'), []);
});

await test('the open reminder task is cancelled; a new booking makes no reminder but keeps the confirmation call', async () => {
  const t = await data(reminderTask.id);
  assert.equal(t.followup_status, 'cancelled');
  assert.equal(t.cancel_reason, 'owner_request');
  const c = await client('0500000203', { client_owner: U.yusuf, client_stage: 'مهتم' });
  await book(c, daysAhead(2));
  assert.deepEqual((await openOf(c)).map(typeOf), ['appointment_confirmation_call']);
});

await test('old appointments are closed as completed, quietly', async () => {
  for (const key of ['scheduled', 'confirmed', 'rescheduled']) {
    const a = await appt(legacy[key]);
    assert.equal(a.appointment_status, 'completed', key);
    assert.equal(a.closed_reason, 'legacy_unresolved');
    assert.equal(a.status_before_close, key);
  }
  const cancelled = await appt(legacy.cancelled);
  assert.equal(cancelled.appointment_status, 'cancelled');
  assert.equal(cancelled.closed_reason, undefined);
  assert.equal((await tasksOf(legacyClient)).length, tasksBefore, 'no task created');
  const after = await data(legacyClient);
  assert.equal(after.client_status, clientBefore.client_status, 'client status unchanged');
  assert.equal(after.client_stage, clientBefore.client_stage, 'client stage unchanged');
});

await test('appointment_at: an offset as written, no offset as workspace time', async () => {
  const at = async (v) => iso(await scalar(`select alkhoyool_private.appointment_at($1,'Asia/Riyadh')`, [v]));
  assert.equal(await at('2027-03-10T19:00'), '2027-03-10T16:00:00.000Z');
  assert.equal(await at('2027-03-10T19:00:00+03:00'), '2027-03-10T16:00:00.000Z');
  assert.equal(await at('2027-03-10T16:00:00.000Z'), '2027-03-10T16:00:00.000Z');
  assert.equal(await at('2027-03-10 16:00:00+00'), '2027-03-10T16:00:00.000Z');
  assert.equal(await at('2027-03-10'), '2027-03-09T21:00:00.000Z');
  assert.equal(await at(''), null);
});

let noShowClient, noShowAppt;
await test('a no-show is decided the next day, then the recovery call follows', async () => {
  noShowClient = await client('0500000204', { client_owner: U.yusuf, client_stage: 'مهتم' });
  noShowAppt = await book(noShowClient, '2027-03-10T19:00');
  await sweep('2027-03-10T23:30');
  assert.equal((await appt(noShowAppt)).appointment_status, 'scheduled', 'still the same day: not yet a no-show');
  assert.equal(await openOfType(noShowClient, 'no_show_recovery_call'), undefined);
  await sweep('2027-03-11T00:05');
  const a = await appt(noShowAppt);
  assert.equal(a.appointment_status, 'no_show');
  assert.equal(a.no_show_rule, 'next_day');
  const rec = await openOfType(noShowClient, 'no_show_recovery_call');
  assert.ok(rec, 'recovery call created');
  assert.equal(rec.data.appointment_id, noShowAppt);
  assert.equal((await data(noShowClient)).client_status, 'لم يحضر الموعد');
});

await test('a late appointment waits for the grace after midnight', async () => {
  const c = await client('0500000205', { client_owner: U.yusuf, client_stage: 'مهتم' });
  const a = await book(c, '2027-03-12T23:00');
  await sweep('2027-03-13T00:30');
  assert.equal((await appt(a)).appointment_status, 'scheduled', 'grace (120 min) not passed');
  await sweep('2027-03-13T01:01');
  assert.equal((await appt(a)).appointment_status, 'no_show');
});

await test('a visit recorded later completes the no-show appointment and cancels its recovery call', async () => {
  const rec = await openOfType(noShowClient, 'no_show_recovery_call');
  const visit = await insert('visits', { client_id: noShowClient, project_id: SAMA, scheduled_datetime: riyadh('2027-03-11T17:00') });
  const a = await appt(noShowAppt);
  assert.equal(a.appointment_status, 'completed');
  assert.equal(a.completed_by_visit_id, visit);
  assert.ok(a.no_show_cleared_at);
  assert.equal((await data(rec.id)).followup_status, 'cancelled');
  assert.equal(await openOfType(noShowClient, 'no_show_recovery_call'), undefined);
  assert.equal((await data(noShowClient)).client_status, 'زار المشروع');
});

await test('a visit that completed an open appointment leaves an older no-show alone', async () => {
  const c = await client('0500000206', { client_owner: U.yusuf, client_stage: 'مهتم' });
  const missed = await book(c, '2027-04-01T19:00');
  await sweep('2027-04-02T00:05');
  assert.equal((await appt(missed)).appointment_status, 'no_show');
  const next = await book(c, '2027-04-05T19:00');
  const visit = await insert('visits', { client_id: c, project_id: SAMA, scheduled_datetime: riyadh('2027-04-05T19:10') });
  assert.equal((await appt(next)).completed_by_visit_id, visit);
  assert.equal((await appt(missed)).appointment_status, 'no_show');
});

await test('a visit with no no-show and no appointment changes nothing else', async () => {
  const c = await client('0500000207', { client_owner: U.yusuf, client_stage: 'مهتم' });
  await insert('visits', { client_id: c, project_id: SAMA, scheduled_datetime: riyadh('2027-05-01T17:00') });
  assert.equal((await data(c)).client_status, 'زار المشروع');
});

console.log(`${passed} checks passed`);
