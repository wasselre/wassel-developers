// Local PGlite checks for 20261019180000 (owner, 2026-10-19;
// docs/ad-attribution.md): customers who come from an ad. A ManyChat tag is
// linked to its Meta ad; a contact arriving with it — from ManyChat's request
// (checked against the contact as ManyChat's API returns it) or from the sync
// as a backup — is recorded as an ad lead, becomes a client or gets the ad in
// its sources, gets a source-history row, and gets an appointment booking call
// at once, labelled with the ad. The setup is the bot call task checks' chain
// (scripts/test-bot-call-tasks-database.mjs); the marketing tables are minimal
// stand-ins of production's. Synthetic data only; nothing sent.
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


await load('_alkhoyool_task_exclusions.sql');
const exclude = async (user, action, phone, label = null) => asUser(user, () => scalar('select public.alk_task_exclusions_save($1,$2,$3,$4)', [SALES, action, phone, label]));

// ---------------------------------------------------------------- production pieces outside this chain
// Minimal stand-ins (the columns this migration reads) for the marketing tables
// and the source history, the «تجاهل» list, then the dashboards' latest group.
await db.exec(`
CREATE TABLE IF NOT EXISTS public.alk_manychat_ignored (contact_id text PRIMARY KEY, tag_id bigint NOT NULL, tagged_at timestamptz NOT NULL,
  removed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.mos_campaigns (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, project_id uuid, project_ids jsonb DEFAULT '[]');
CREATE TABLE public.mos_campaign_executions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid NOT NULL REFERENCES mos_campaigns,
  platform text, platform_campaign_id text);
CREATE TABLE public.mos_ad_sets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid NOT NULL, name text NOT NULL);
CREATE TABLE public.mos_execution_ads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), execution_id uuid NOT NULL REFERENCES mos_campaign_executions,
  ad_set_id uuid, label text, platform_ad_id text, content_id uuid, archived_at timestamptz);
CREATE FUNCTION public.mos_resolve_ad(p_platform_ad_id text)
 RETURNS TABLE(ad_id uuid, ad_name text, ad_set_id uuid, ad_set_name text, execution_id uuid, platform text, platform_campaign_id text, campaign_id uuid,
   campaign_name text, project_id uuid, project_ids jsonb, content_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT a.id, a.label, a.ad_set_id, s.name, a.execution_id, e.platform, e.platform_campaign_id, c.id, c.name,
    COALESCE(c.project_id, NULLIF(c.project_ids->>0, '')::uuid), c.project_ids, a.content_id
  FROM public.mos_execution_ads a JOIN public.mos_campaign_executions e ON e.id = a.execution_id JOIN public.mos_campaigns c ON c.id = e.campaign_id
  LEFT JOIN public.mos_ad_sets s ON s.id = a.ad_set_id WHERE a.platform_ad_id = p_platform_ad_id AND a.archived_at IS NULL LIMIT 1 $f$;
CREATE TABLE public.client_attributions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_record_id uuid NOT NULL, campaign_id uuid REFERENCES mos_campaigns,
  execution_id uuid REFERENCES mos_campaign_executions, ad_id uuid REFERENCES mos_execution_ads, touch_type text NOT NULL DEFAULT 'first', occurred_at timestamptz NOT NULL,
  source text NOT NULL, note text, supersedes_id uuid, created_by_user_id uuid, created_at timestamptz NOT NULL DEFAULT now(), channel text NOT NULL DEFAULT 'paid_ad',
  CONSTRAINT client_attributions_channel_spend_check CHECK (channel <> 'paid_ad' OR campaign_id IS NOT NULL OR execution_id IS NOT NULL OR ad_id IS NOT NULL),
  CONSTRAINT client_attributions_source_check CHECK (source = ANY (ARRAY['lead_form', 'manual', 'import', 'inferred'])),
  CONSTRAINT client_attributions_touch_check CHECK (touch_type = ANY (ARRAY['first', 'last'])));
CREATE VIEW public.client_attributions_effective WITH (security_invoker=true) AS
  SELECT * FROM public.client_attributions a WHERE NOT EXISTS (SELECT 1 FROM public.client_attributions b WHERE b.supersedes_id = a.id);
`);
// The dashboards' helpers (20261016110000), as production.
await db.exec(`CREATE OR REPLACE FUNCTION alkhoyool_private.sales_reads_all() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION alkhoyool_private.as_uuid(v text) RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v::uuid END $$`);
await load('_alkhoyool_dashboards_show_all.sql');

// The SAMMA campaign as the app holds it: Ad3 is in the app, Ad7 and Ad9 are not yet.
const CAMPAIGN = await scalar(`insert into mos_campaigns(name, project_id) values('Samma - IG1', $1) returning id`, [P.sama]);
const EXEC = await scalar(`insert into mos_campaign_executions(campaign_id, platform, platform_campaign_id) values($1,'meta','120248871281800732') returning id`, [CAMPAIGN]);
const ADSET = await scalar(`insert into mos_ad_sets(execution_id, name) values($1,'Samma - IG1 - G1') returning id`, [EXEC]);
const AD3_ROW = await scalar(`insert into mos_execution_ads(execution_id, ad_set_id, label, platform_ad_id) values($1,$2,'Samma - IG1 - G1 - Ad3','120252392129360732') returning id`, [EXEC, ADSET]);

// ---------------------------------------------------------------- this migration
await load('_alkhoyool_ad_leads.sql');

const TAG3 = '70000003', TAG7 = '70000007', TAG9 = '70000009';
const saveLink = async (user, payload) => asUser(user, () => scalar('select public.alk_ad_tags_save($1)', [JSON.stringify(payload)]));
const links = async (user) => asUser(user, () => scalar('select public.alk_ad_tags_list()'));
const recent = async (user) => asUser(user, () => scalar('select public.alk_ad_leads_recent()'));
const adHook = async (contact, contactJson, tagId = null) =>
  asService(() => scalar('select public.alk_ad_lead_request($1)', [JSON.stringify({ contact_id: contact, tag_id: tagId, contact: contactJson })]));
const adGate = async () => asService(() => scalar('select public.alk_ad_lead_gate()'));
const leads = async (contact) => q(`select * from alk_ad_leads where contact_id=$1 order by received_at, event_at`, [contact]);
const attributions = async (cid) => q(`select * from client_attributions where client_record_id=$1 order by occurred_at, created_at`, [cid]);
const nowIso = (minutes = 0) => new Date(Date.now() + minutes * 60000).toISOString();
const bookingCalls = async (cid) => (await openOf(cid)).filter((t) => typeOf(t) === 'appointment_booking_call');

await test('linking: only a settings manager; a tag once; a tag with another meaning is refused; the link maps a «campaign» signal', async () => {
  assert.equal(await adGate(), 'disabled');
  await rejects(saveLink(U.yusuf, { tag_id: TAG3, meta_ad_id: '120252392129360732', label: 'Samma Ad3' }), /Permission required/);
  const a3 = await saveLink(U.manager, { tag_id: TAG3, tag_name: 'Samma-IG1-G1(3P)', meta_ad_id: '120252392129360732', label: 'Samma Ad3' });
  assert.equal(a3.tag_id, TAG3);
  await saveLink(U.manager, { tag_id: TAG7, tag_name: 'Samma-IG1-G1(7P)', meta_ad_id: '120252392132630732', label: 'Samma Ad7', campaign_id: CAMPAIGN, project_id: P.sama });
  await saveLink(U.manager, { tag_id: TAG9, meta_ad_id: '120252392137990732', label: 'Samma Ad9', campaign_id: CAMPAIGN });
  await rejects(saveLink(U.manager, { tag_id: TAG3, meta_ad_id: '120252392129360732', label: 'again' }), /already linked/);
  await rejects(saveLink(U.manager, { tag_id: LOCATION, meta_ad_id: '120252392129360732', label: 'x' }), /another meaning/);
  await rejects(saveLink(U.manager, { tag_id: 'abc', meta_ad_id: '1', label: 'x' }), /tag ID is a number/);
  const sigOf = async (tag) => (await q(`select * from alk_manychat_signals where source_kind='tag' and source_id=$1`, [tag]))[0];
  const sig = await sigOf(TAG3);
  assert.equal(sig.meaning, 'campaign');
  assert.equal(sig.campaign, 'Samma - IG1', 'the app campaign of the Meta ad');
  assert.equal((await sigOf(TAG9)).campaign, 'Samma - IG1');
  // A tag already mapped as a campaign in Settings → ManyChat keeps its campaign name and project.
  await q(`insert into alk_manychat_signals(workspace_id, source_kind, source_id, label, meaning, campaign, project_id) values($1,'tag','70000099','Samma-Old','campaign','Samma-Old',$2)`, [SALES, P.p58]);
  await saveLink(U.manager, { tag_id: '70000099', meta_ad_id: '99999999999', label: 'Old ad' });
  const kept = await sigOf('70000099');
  assert.deepEqual([kept.campaign, kept.project_id, kept.label], ['Samma-Old', P.p58, 'Samma-Old']);
  await saveLink(U.manager, { id: (await links(U.manager)).links.find((x) => x.tag_id === '70000099').id, tag_id: '70000099', meta_ad_id: '99999999999', label: 'Old ad', active: false });
  assert.equal((await sigOf('70000099')).active, true, 'switching the link off leaves the campaign signal on');
  assert.equal(await adGate(), 'ok');
  const list = await links(U.manager);
  assert.equal(list.can_manage, true);
  const l3 = list.links.find((x) => x.tag_id === TAG3);
  assert.equal(l3.in_app, true);
  assert.equal(l3.campaign_id, CAMPAIGN);
  assert.equal(l3.project_name, 'سما الخيول العربية');
  const l7 = list.links.find((x) => x.tag_id === TAG7);
  assert.equal(l7.in_app, false);
  assert.equal(l7.campaign_name, 'Samma - IG1');
  const readOnly = await links(U.yusuf);
  assert.equal(readOnly.can_manage, false);
  assert.equal(readOnly.links.length, 4);
});

await test('a new number from an ad (ManyChat request): a «whatsapp_ad» client with the campaign and ad, one high-priority booking call labelled with the ad, source history, "call now"', async () => {
  await mcContact('9101', '0551200001');
  const res = await adHook('9101', { name: 'Ad Customer', whatsapp_phone: '+966551200001', tags: [TAG3, '11111'] }, TAG3);
  assert.ok(['task_created', 'task_updated'].includes(res.outcome), JSON.stringify(res));
  assert.equal(res.new_client, true);
  const cid = await clientOf('0551200001');
  const c = await data(cid);
  assert.equal(c.creation_source, 'whatsapp_ad');
  assert.equal(c.original_campaign_id, CAMPAIGN);
  assert.equal(c.original_ad_id, AD3_ROW);
  assert.equal(c.main_project_id, P.sama);
  const open = await bookingCalls(cid);
  assert.equal(open.length, 1, 'one call task');
  const t = open[0].data;
  assert.equal(t.priority, 'high');
  assert.equal(t.call_list_badge, 'إعلان: Samma Ad3 · سما الخيول العربية');
  assert.equal(t.meta_ad_id, '120252392129360732');
  assert.equal(t.ad_campaign_id, CAMPAIGN);
  assert.equal(t.service_lead_kind, 'ad');
  assert.ok(t.sales_rep, 'routed to someone');
  const [a] = await attributions(cid);
  assert.equal(a.touch_type, 'first');
  assert.equal(a.source, 'manychat_ad');
  assert.equal(a.ad_id, AD3_ROW);
  assert.equal(a.execution_id, EXEC);
  const [l] = await leads('9101');
  assert.equal(l.outcome, res.outcome);
  assert.equal(l.campaign_id, CAMPAIGN);
  assert.equal(l.ad_row_id, AD3_ROW);
  assert.equal(l.project_id, P.sama);
  assert.equal(l.new_client, true);
  assert.equal(l.attribution_id, a.id);
  const rep = Array.isArray(t.sales_rep) ? t.sales_rep[0] : t.sales_rep;
  const pinged = await q(`select * from notifications where user_id=$1 and dedupe_key like 'ad_lead:%'`, [rep]);
  assert.equal(pinged.length, 1);
  assert.match(pinged[0].title_ar, /عميل من إعلان \(Samma Ad3\) — اتصل الآن/);
});

await test('the sync then sees the same tag: counted once (no second lead, no second task)', async () => {
  await sys('9101', null, 'tag_added', { tag_id: Number(TAG3), title: 'Samma-IG1-G1(3P)' }, nowIso(-1));
  await drain();
  const rows = await leads('9101');
  assert.equal(rows.length, 1, JSON.stringify(rows.map((r) => [r.source, r.outcome, r.detail])));
  const cid = await clientOf('0551200001');
  assert.equal((await bookingCalls(cid)).length, 1);
});

await test('the sync alone (the request missed): a lead and a call task; an old tag event makes nothing', async () => {
  await mcContact('9102', '0551200002');
  await sys('9102', null, 'tag_added', { tag_id: Number(TAG7), title: 'Samma-IG1-G1(7P)' }, nowIso(-3));
  await drain();
  const [l] = await leads('9102');
  assert.ok(l, 'a lead from the sync');
  assert.equal(l.source, 'mirror');
  assert.ok(['task_created', 'task_updated'].includes(l.outcome), l.outcome + ' ' + l.detail);
  // Ad7 is not in the app yet: the link's campaign is used.
  assert.equal(l.ad_row_id, null);
  assert.equal(l.campaign_id, CAMPAIGN);
  const cid = await clientOf('0551200002');
  assert.equal((await bookingCalls(cid))[0].data.call_list_badge, 'إعلان: Samma Ad7 · سما الخيول العربية');
  const [a] = await attributions(cid);
  assert.equal(a.campaign_id, CAMPAIGN);
  assert.equal(a.ad_id, null);
  await mcContact('9103', '0551200003');
  await sys('9103', null, 'tag_added', { tag_id: Number(TAG7) }, nowIso(-13 * 60));
  await drain();
  assert.equal((await leads('9103')).length, 0);
});

await test('an existing client with an open call task: brought forward and relabelled, not doubled; the ad joins the sources; a later ad is a «last» touch', async () => {
  const cid = await client('0551200004', { client_sources: ['lead_form'] });
  await mcContact('9104', '0551200004');
  const existing = await insert('followups', { client_id: cid, followup_type: ['appointment_booking_call'], followup_status: 'open',
    scheduled_datetime: nowIso(60 * 24 * 3), client_phone: '966551200004' });
  const res = await adHook('9104', { whatsapp_phone: '+966551200004', tags: [TAG3] });
  assert.equal(res.outcome, 'task_updated', JSON.stringify(res));
  assert.equal(res.task_id, existing);
  const t = await data(existing);
  assert.equal(t.call_list_badge, 'إعلان: Samma Ad3 · سما الخيول العربية');
  assert.ok(new Date(t.scheduled_datetime) < new Date(nowIso(60 * 24)), 'brought forward: ' + t.scheduled_datetime);
  assert.equal((await bookingCalls(cid)).length, 1);
  const c = await data(cid);
  assert.deepEqual(c.client_sources, ['lead_form', 'whatsapp_ad']);
  assert.equal(c.campaign_id, CAMPAIGN);
  assert.equal(c.original_campaign_id ?? null, null, 'the original acquisition is never rewritten');
  // Later, the same client from Ad9 (sent without tag_id: the only linked tag not seen yet).
  await q(`update alk_ad_leads set event_at = event_at - interval '2 hours' where contact_id='9104'`);
  const res9 = await adHook('9104', { whatsapp_phone: '+966551200004', tags: [TAG3, TAG9] });
  assert.ok(['task_updated', 'task_created'].includes(res9.outcome), JSON.stringify(res9));
  const touches = await attributions(cid);
  assert.deepEqual(touches.map((x) => x.touch_type), ['first', 'last']);
  assert.equal((await data(existing)).ad_leads.length, 2);
});

await test('not linked, several linked tags without tag_id, a test number, a «تجاهل» contact: logged, no task', async () => {
  assert.equal((await adHook('9105', { whatsapp_phone: '+966551200005', tags: ['12345'] })).outcome, 'no_evidence');
  await q(`insert into alk_ad_leads(workspace_id, contact_id, tag_id, source, event_at, outcome) values($1,'9106',$2,'manychat_request',now() - interval '1 day','task_created'),
    ($1,'9106',$3,'manychat_request',now() - interval '1 day','task_created')`, [SALES, TAG3, TAG9]);
  assert.equal((await adHook('9106', { whatsapp_phone: '+966551200006', tags: [TAG3, TAG9] })).outcome, 'no_evidence');
  await exclude(U.manager, 'add', '0551200007');
  await mcContact('9107', '0551200007');
  assert.equal((await adHook('9107', { whatsapp_phone: '+966551200007', tags: [TAG3] }, TAG3)).outcome, 'test_number');
  assert.equal(await clientOf('0551200007'), null, 'no client made for a test number');
  await q(`insert into alk_manychat_ignored(contact_id, tag_id, tagged_at) values('9108', 49031439, now())`);
  assert.equal((await adHook('9108', { whatsapp_phone: '+966551200008', tags: [TAG3] }, TAG3)).outcome, 'ignored');
  await rejects(asUser(U.manager, () => scalar('select public.alk_ad_lead_request($1)', ['{}'])), /permission denied/);
});

await test('capture off: the lead and source history are still recorded, no task', async () => {
  await captureOff();
  try {
    await mcContact('9109', '0551200009');
    const res = await adHook('9109', { whatsapp_phone: '+966551200009', tags: [TAG3] }, TAG3);
    assert.equal(res.outcome, 'capture_off');
    const cid = await clientOf('0551200009');
    assert.ok(cid);
    assert.equal((await attributions(cid)).length, 1);
  } finally { await captureSince2026(); }
});

await test('lists: counts per link and recent arrivals with client and task; the dashboards\' «ads» group', async () => {
  const list = await links(U.manager);
  const l3 = list.links.find((x) => x.tag_id === TAG3);
  assert.ok(l3.leads >= 3, JSON.stringify(l3));
  assert.ok(l3.new_clients >= 1);
  const rows = await recent(U.yusuf);
  const r1 = rows.find((x) => x.phone === '966551200001');
  assert.ok(r1 && r1.task_id && r1.task_status === 'open', JSON.stringify(r1));
  const a3 = l3.id;
  const grp = await q(`select * from alkhoyool_private.dashboard_group($1, now() - interval '1 day', now() + interval '1 hour')`,
    [JSON.stringify({ group: { kind: 'ads', ad_tag_ids: [a3] } })]);
  const ids = grp.map((g) => g.client_id);
  assert.ok(ids.includes(await clientOf('0551200001')));
  assert.ok(!ids.includes(await clientOf('0551200002')), 'Ad7 is another group');
  const byCampaign = await q(`select * from alkhoyool_private.dashboard_group($1, now() - interval '1 day', now() + interval '1 hour')`,
    [JSON.stringify({ group: { kind: 'ads', campaign_ids: [CAMPAIGN] } })]);
  assert.ok(byCampaign.map((g) => g.client_id).includes(await clientOf('0551200002')));
});

console.log(`\n${passed} ad lead database checks passed (synthetic data; nothing sent).`);
