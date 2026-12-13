// Local PGlite checks for Level Zero phase 4: the sales journey configured in
// the catalog (qualification outcomes, evening introduction, no-answer
// sequences, Unresponsive, appointment reminders and no-shows, walk-in
// visits, after-visit outcomes, reservation gates, discounts, refunds,
// financing checkpoints, cash buyers and explicit sale completion). Loads the
// real migrations in their release order (Sales, Inventory, reservation
// documents, workspaces, Level Zero phases 0–4); synthetic data only. Nothing
// is sent: "auto" steps only write held outbox rows.
import { PGlite } from '@electric-sql/pglite';
import { byType, catalogAfterLaterMigrations, laterTypes } from './lib/sales-catalog-chain.mjs';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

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
-- Inventory foundation pieces (shapes as in production; scripts/inventory-qa).
CREATE TABLE public.files(id uuid PRIMARY KEY, mime_type text, record_id uuid, uploaded_by_user_id uuid, storage_path text, storage_bucket text DEFAULT 'wassel-files');
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text, metadata jsonb);
CREATE TABLE public.wassel_documents(file_id uuid, content_json jsonb);
CREATE TABLE public.document_templates(id uuid, file_id uuid, model_id uuid, is_active boolean, template_key text);
-- record_save without the administrator check (the inventory action checks
-- who may call; production keeps its own record_save).
CREATE FUNCTION app_private.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL, p_expected_version integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO records(id, model_id, data, created_by_user_id) VALUES (p_id, p_model_id, p_data, p_created_by)
  ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now();
  RETURN p_id;
END $$;
`);

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), ahmed: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6), salma: uuid(7) };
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
  '_level_zero_journey.sql']) await load(suffix);
// --monitoring: the same journey on top of Phase 5 (which installs the real
// foundation record_save body); escalations live so behaviour is unchanged.
if (process.argv.includes('--monitoring')) {
  await db.exec(`CREATE TABLE public.record_save_blocks(record_id uuid PRIMARY KEY, model_id uuid, blocked_until timestamptz, reason text, created_by uuid, mode text);
    CREATE TABLE public.session_save_blocks(session_id text PRIMARY KEY, mode text, blocked_until timestamptz);`);
  await load('_level_zero_monitoring.sql');
  await db.exec(`UPDATE app_workspaces SET settings = jsonb_set(settings, '{escalation,mode}', '"live"') WHERE kind = 'sales'`);
}
// The catalog cleanup (20261010200000): price offers removed, the reservation
// payment follow-up retired. Its "before" catalog is kept to check the edit.
const BEFORE_CLEANUP = await (async () => (await db.query('select catalog from app_sales_policy')).rows[0].catalog)();
await load('_sales_remove_offers_and_payment_followup.sql');
// Working schedules and service rules (20261010200100) ship with the journey.
await load('_sales_schedules_service_rules.sql');
// The duty roster (20261010200200) ships with them.
await load('_sales_duty_roster.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const SALES = await scalar(`select id from app_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.app_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const cover = async (action, payload) => scalar('select public.app_coverage_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
// Riyadh is UTC+3 all year. Synthetic week: Sun 2027-01-03 … Sat 2027-01-09.
const riyadh = (local) => new Date(local + '+03:00').toISOString();
const iso = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());
const riyadhDate = (d) => new Date(new Date(d).getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const at = (ymd, hhmm) => riyadh(`${ymd}T${hhmm}`);
const HOUR = 3600_000, DAY = 24 * HOUR;
const model = async (name) => scalar('select id from models where name=$1', [name]);
const data = async (id) => scalar('select data from records where id=$1', [id]);
const insert = async (name, d, id = crypto.randomUUID()) => { await q('insert into records(id,model_id,data) values($1,$2,$3)', [id, await model(name), JSON.stringify(d)]); return id; };
let phoneSeq = 0;
const phone = () => '05030' + String(++phoneSeq).padStart(5, '0');
const client = async (extra = {}) => insert('clients', { client_name: 'Synthetic client', phone_number: phone(), initial_action: 'none', ...extra });
const tasksOf = async (cid) => q(`select r.id, r.data, r.version, r.model_id from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1 order by r.created_at, r.id`, [cid]);
const openOf = async (cid) => (await tasksOf(cid)).filter((t) => ['open', 'in_progress'].includes(t.data.followup_status));
const typeOf = (t) => t.data.followup_type[0];
const task = async (cid, type, due, key, extra = {}) => scalar('select app_private.sales_task($1,$2,$3,$4,$5)', [cid, type, due, key, JSON.stringify(extra)]);
const complete = async (id, outcome, fields = {}) => q('update records set data=data||$2::jsonb where id=$1',
  [id, JSON.stringify({ actual_datetime: new Date().toISOString(), ...fields, call_result: outcome, followup_status: 'completed' })]);
const nextAction = async (taskId, outcome, fields, nowIso) => scalar('select app_private.sales_next_action($1,$2,$3)',
  [JSON.stringify({ ...(await data(taskId)), ...fields, call_result: outcome }), (await data(taskId)).client_id, nowIso]);
const catalogRpc = async () => { await as(U.owner); const c = await scalar('select public.app_sales_catalog()'); await reset(); return c; };
const saveCatalog = async (catalog, note) => { await as(U.owner); try { return await scalar('select public.app_sales_catalog_save($1,$2)', [JSON.stringify(catalog), note ?? null]); } finally { await reset(); } };
const outcomeOf = (catalog, type, value) => catalog.followup_types.find((t) => t.type === type).allowed_outcomes.find((o) => o.value === value);
const runOf = async (cid) => (await q(`select * from app_sales_sequence_runs where client_id=$1 order by created_at desc limit 1`, [cid]))[0];
const seqTick = async (when) => scalar('select app_private.sales_sequence_tick($1)', [new Date(when).toISOString()]);
const stepDue = async (run, index) => iso(await scalar('select app_private.sales_sequence_step_due($1,$2,$3,$4)', [SALES, JSON.stringify(run.definition.steps[index]), run.anchor_at, run.owner_user_id]));
// The commercial panel sends the starter template when an action issues a document.
const TEMPLATE = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Synthetic reservation {{unit_number}}' }] }] };
const inv = async (user, action, unit, tx, payload = {}) => { await as(user); try { return await scalar('select public.app_inventory_action($1,$2,$3,$4)', [action, unit, tx ?? null, JSON.stringify({ template_json: TEMPLATE, ...payload })]); } finally { await reset(); } };

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? '', e.stack?.split('\n').slice(1, 4).join(' | ') ?? ''); process.exit(1); }
}

// ---------------------------------------------------------------- setup: people, roles and shifts
await as(U.owner);
await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
await access('member_save', { user_id: U.salma, role_ids: [await role('agent')] });
{
  // Working schedules (20261010200100) replace the shifts. The role defaults
  // already give customer service Sun–Thu 08–16 (Ahmed) and the agents every
  // evening 16–22 (Yusuf); Nora and Salma are not on duty (as before, when
  // they had no shift) and the manager is the backup in both.
  const always = { days: [0, 1, 2, 3, 4, 5, 6], start_time: '00:00', end_time: '24:00' };
  await cover('member_schedule_save', { user_id: U.nora, mode: 'off', ...always });
  await cover('member_schedule_save', { user_id: U.salma, mode: 'off', ...always });
  await cover('member_schedule_save', { user_id: U.manager, role_id: await role('customer_service'), level: 'backup', days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00' });
  await cover('member_schedule_save', { user_id: U.manager, role_id: await role('agent'), level: 'backup', ...always, start_time: '16:00', end_time: '22:00' });
  // Salma is off duty: her planned work falls in the sales coverage (her
  // role's coverage), i.e. the evening period; dates below are exact.
}
await reset();
// Nora prepares reservations (reservations.manage) but cannot confirm them.
await q(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values($1,'reservations.manage','all')`, [await role('agent')]);
// config/sales-catalog.json is the catalog after every migration. This chain stops before
// 20261011093000_manychat_signals. Nothing is left out of the comparison: the later
// migrations' own catalog statements run on this chain's catalog, and must end at the file.
const CONFIG = JSON.parse(readFileSync('config/sales-catalog.json', 'utf8'));
/** This chain's catalog, as its migrations leave it: the tests put it back after an edit. */
const SEED = (await db.query('select catalog from app_sales_policy')).rows[0].catalog;
const project = async (name) => insert('all_projects', { project_name: name });
const P1 = await project('Synthetic Project One');
const P2 = await project('Synthetic Project Two');
const unit = async (price = 1000000, projectId = P1) => insert('units', { project_id: projectId, unit_number: String(++phoneSeq), total_price: price, unit_status: 'available' });
const fileRow = async () => { const id = crypto.randomUUID(); await q(`insert into files(id,mime_type,storage_path) values($1,'application/pdf',$2)`, [id, 'synthetic/' + id]); return id; };
const future = (days) => new Date(Date.now() + days * DAY).toISOString();

await test('migration: the catalog leads to the generated one and validates; new task type, permission, options and timings are seeded', async () => {
  assert.deepEqual(byType(await catalogAfterLaterMigrations(db, await scalar('select catalog from app_sales_policy'))), byType(CONFIG));
  assert.deepEqual(await scalar('select app_private.sales_catalog_validate(catalog) from app_sales_policy'), []);
  // The phase 4 seed, then the cleanup of 20261010200000 (price offers removed,
  // the reservation payment follow-up retired) on top of it.
  assert.deepEqual((await q(`select note from app_sales_policy_versions order by id desc limit 3`)).map((r) => r.note), [
    'Cancelled or expired reservation: stays in the reservation stage, cancelled-reservation follow-up the next day (migration 20261010200100)',
    'Price offers removed and the reservation payment follow-up retired (migration 20261010200000)',
    'Level Zero phase 4 sales journey (migration 20261010023419)']);
  const roles = await q(`select r.key from app_task_types tt join app_task_type_roles ttr on ttr.task_type_id=tt.id join app_workspace_roles r on r.id=ttr.role_id
    where tt.workspace_id=$1 and tt.key='appointment_reminder' order by r.key`, [SALES]);
  assert.deepEqual(roles.map((r) => r.key), ['agent', 'customer_service']);
  assert.equal(await scalar(`select count(*)::int from app_permission_catalog where key='reservations.confirm' and workspace_kind='sales'`), 1);
  assert.equal(await scalar(`select count(*)::int from app_workspace_role_permissions where permission_key='reservations.confirm' and role_id=$1`, [await role('manager')]), 1);
  assert.equal(await scalar(`select count(*)::int from app_workspace_role_permissions where permission_key='reservations.confirm' and role_id=$1`, [await role('agent')]), 0);
  const options = async (m, f) => (await scalar(`select schema from models where name=$1`, [m])).sections.flatMap((s) => s.fields).find((x) => x.name === f).options.map((o) => o.value);
  assert.ok((await options('clients', 'client_status')).includes('غير متجاوب'));
  assert.ok((await options('followups', 'call_result')).includes('reservation_requested'));
  assert.ok((await options('followups', 'followup_type')).includes('appointment_reminder'));
  assert.deepEqual((await options('financing', 'financing_status')).slice(-2), ['rejected', 'valuation_below_price']);
  const config = await scalar('select app_private.sales_config()');
  assert.equal(config.no_show_grace_minutes, 120);
  assert.ok(config.live_response_types.includes('evening_intro_call'));
  // Qualification: the five main outcomes, then the closing secondary ones.
  const booking = SEED.followup_types.find((t) => t.type === 'appointment_booking_call').allowed_outcomes;
  assert.deepEqual(booking.filter((o) => !o.secondary).map((o) => o.value), ['interested', 'appointment_booked', 'recontact_later', 'no_answer', 'not_interested']);
  assert.deepEqual(booking.filter((o) => o.secondary).map((o) => o.value), ['wants_rent', 'invalid_number', 'duplicate']);
  assert.ok(booking.find((o) => o.value === 'not_interested').requires.lost_reason);
});

await test('catalog cleanup 20261010200000: offers and the payment follow-up are gone from the live catalog, task types and validator; an offer record creates no task', async () => {
  const before = JSON.stringify(BEFORE_CLEANUP);
  assert.match(before, /"offer_follow_up"/);
  assert.match(before, /"reservation_payment_follow_up"/);
  const live = JSON.stringify(await scalar('select catalog from app_sales_policy'));
  for (const word of ['offer_follow_up', 'reservation_payment_follow_up', 'create_offer', 'offer_issued', 'request_offer', 'offer_details', 'offer_readiness'])
    assert.ok(!live.includes(`"${word}"`), word);
  assert.deepEqual(await q(`select key, active from app_task_types where workspace_id=$1 and key in ('offer_follow_up','reservation_payment_follow_up') order by key`, [SALES]),
    [{ key: 'offer_follow_up', active: false }, { key: 'reservation_payment_follow_up', active: false }]);
  const cat = await scalar('select catalog from app_sales_policy');
  assert.deepEqual(cat.stages.find((x) => x.value === 'حجز').followup_types, ['reservation_document_follow_up', 'cancelled_reservation_follow_up']);
  // 20261010200100: a closed reservation creates the cancelled-reservation follow-up (no after-visit call).
  assert.deepEqual(cat.milestones.reservation_closed.creates, [{ type: 'cancelled_reservation_follow_up', key: 'closed', delay: { value: 1, unit: 'days' } }]);
  // The validator no longer accepts the offer vocabulary.
  const withOffer = structuredClone(cat);
  withOffer.milestones.offer_issued = { label_en: 'Offer', label_ar: 'عرض', supersedes: [] };
  outcomeOf(withOffer, 'whatsapp_follow_up', 'interested').next_action_preview = { kind: 'create_offer' };
  const errs = await scalar('select app_private.sales_catalog_validate($1)', [JSON.stringify(withOffer)]);
  assert.ok(errs.some((e) => /Unknown milestone "offer_issued"/.test(e)), errs.join('; '));
  assert.ok(errs.some((e) => /unknown kind "create_offer"/.test(e)), errs.join('; '));
  // An offer record saved anyway: the engine tolerates the missing milestone (status only, no task).
  const c = await client({ client_owner: U.yusuf, client_stage: 'زيارة' });
  await db.exec("select set_config('app.inventory_action','on',false)"); // as the inventory workflow writes it
  await insert('offer_prices', { client_id: c, offer_status: 'sent', offer_amount: 900000 });
  assert.equal((await openOf(c)).length, 0, 'no offer follow-up');
  assert.equal((await data(c)).client_status, 'تم إرسال عرض السعر');
  // Issuing a legacy offer through the inventory action no longer files a follow-up.
  assert.match(await scalar(`select pg_get_functiondef('app_private.inventory_action(text,uuid,uuid,jsonb)'::regprocedure)`), /kind='offer' AND false THEN/);
  // A closed reservation keeps the client in the reservation stage and gives
  // the owner the cancelled-reservation follow-up (20261010200100), never the after-visit call.
  const c2 = await client({ client_owner: U.yusuf, client_stage: 'طلب حجز' });
  await insert('reservations', { client_id: c2, reservation_status: 'cancelled', expires_at: future(5) });
  await db.exec("select set_config('app.inventory_action','off',false)");
  const open = await openOf(c2);
  assert.deepEqual(open.map(typeOf), ['cancelled_reservation_follow_up']);
  assert.equal(open[0].data.next_action_rule, 'milestone:reservation_closed:closed');
  assert.equal((await data(c2)).client_stage, 'طلب حجز');
  assert.equal((await data(c2)).client_status, 'حجز ملغي');
});

await test('catalog cleanup 20261010200000 preserves other live edits (its cleanup step re-run on an edited pre-cleanup catalog)', async () => {
  const edited = structuredClone(BEFORE_CLEANUP);
  outcomeOf(edited, 'whatsapp_follow_up', 'interested').next_action_preview.delay_days = 4;
  edited.milestones.reservation_closed.creates = [{ type: 'appointment_booking_call', delay_days: 2 }];
  edited.milestones.visit_recorded.label_en = 'Visit recorded (edited)';
  edited.financing.checkpoint_days = 4;
  await q(`update app_task_types set active=true where workspace_id=$1 and key in ('offer_follow_up','reservation_payment_follow_up')`, [SALES]);
  await q('update app_sales_policy set catalog=$1', [JSON.stringify(edited)]);
  const versions = await scalar('select count(*)::int from app_sales_policy_versions');
  const step = file('_sales_remove_offers_and_payment_followup.sql').match(/DO \$cleanup\$[\s\S]*?END \$cleanup\$;/)[0];
  await db.exec(step);
  const cat = await scalar('select catalog from app_sales_policy');
  assert.ok(!/"(offer_follow_up|reservation_payment_follow_up|create_offer|offer_issued|request_offer)"/.test(JSON.stringify(cat)));
  assert.equal(outcomeOf(cat, 'whatsapp_follow_up', 'interested').next_action_preview.delay_days, 4, 'an unrelated live edit is kept');
  assert.deepEqual(cat.milestones.reservation_closed.creates, [{ type: 'appointment_booking_call', delay_days: 2 }], 'a live reservation_closed task is kept');
  assert.equal(cat.milestones.visit_recorded.label_en, 'Visit recorded (edited)');
  assert.equal(cat.financing.checkpoint_days, 4);
  assert.equal(outcomeOf(cat, 'financing_follow_up', 'financing_rejected').next_action_preview.variants[1].create_followup_type, 'reservation_document_follow_up');
  assert.deepEqual(cat.stages.find((x) => x.value === 'مهتم').followup_types, ['appointment_booking_call', 'whatsapp_follow_up']);
  assert.deepEqual(await scalar('select app_private.sales_catalog_validate(catalog) from app_sales_policy'), []);
  assert.equal(await scalar('select count(*)::int from app_sales_policy_versions'), versions + 1, 'a version with the note');
  assert.equal(await scalar(`select count(*)::int from app_task_types where workspace_id=$1 and key in ('offer_follow_up','reservation_payment_follow_up') and active`, [SALES]), 0);
  // The generated seed is already clean: the edit returns it unchanged.
  assert.deepEqual(await scalar('select app_private.sales_catalog_without_offers($1)', [JSON.stringify(SEED)]), SEED);
  await q('update app_sales_policy set catalog=$1', [JSON.stringify(SEED)]);
});

await test('scenario 9: customer service records Interested Tuesday 11:00 → the owner’s evening introduction call Tuesday 16:00 (catalog condition on who recorded it)', async () => {
  const c = await client({ client_owner: U.yusuf, client_stage: 'جديد' });
  const t = await task(c, 'appointment_booking_call', riyadh('2027-01-05T11:00'), 'j:s9');
  const tue = riyadh('2027-01-05T11:00');
  const cs = await nextAction(t, 'interested', { completed_by_user: U.ahmed }, tue);
  assert.equal(cs.type, 'evening_intro_call');
  assert.equal(iso(cs.due_at), riyadh('2027-01-05T16:00'), 'the first sales period, the same day');
  assert.equal(cs.assignee_user_id, U.yusuf);
  assert.match(cs.rule, /interested\.variant1$/);
  // Recorded by the salesperson → WhatsApp after two days, inside his shift.
  const sp = await nextAction(t, 'interested', { completed_by_user: U.yusuf }, tue);
  assert.equal(sp.type, 'whatsapp_follow_up');
  assert.equal(iso(sp.due_at), riyadh('2027-01-07T16:00'), 'Thursday 10:00 → his shift opens at 16:00');
  // Customer service who owns the client is not "customer service, not the owner".
  const own = await client({ client_owner: U.ahmed, client_stage: 'جديد' });
  const t2 = await task(own, 'appointment_booking_call', tue, 'j:s9:own');
  assert.equal((await nextAction(t2, 'interested', { completed_by_user: U.ahmed }, tue)).type, 'whatsapp_follow_up');
  // The completion screen shows the same thing to Ahmed (he is the recorder).
  await as(U.ahmed);
  const preview = await scalar('select public.app_sales_next_action_preview($1,$2,$3)', [t, 'interested', '{}']);
  assert.equal(preview.type, 'evening_intro_call');
  assert.equal(preview.person_user_id, U.yusuf);
  await reset();
  // The real completion: the intro call is created for the owner, owner unchanged.
  await complete(t, 'interested', { completed_by_user: U.ahmed });
  const open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['evening_intro_call']);
  assert.equal(open[0].data.sales_rep, U.yusuf, 'the owner, on shift in the evening');
  assert.match(open[0].data.next_action_rule, /variant1/);
  assert.equal((await data(c)).client_owner, U.yusuf);
  assert.equal((await data(c)).client_stage, 'مهتم');
  // Then WhatsApp the next day if still relevant.
  await complete(open[0].id, 'interested');
  assert.deepEqual((await openOf(c)).map(typeOf), ['whatsapp_follow_up']);
  assert.ok(Date.parse((await openOf(c))[0].data.scheduled_datetime) > Date.now() + 6 * HOUR, 'the next day');
});

await test('no answer: the first retry is the same call in the next shift period (any coverage); not interested needs a lost reason', async () => {
  const c = await client({ client_owner: U.yusuf, client_stage: 'جديد' });
  const t = await task(c, 'appointment_booking_call', riyadh('2027-01-05T11:00'), 'j:na1');
  const na = await nextAction(t, 'no_answer', {}, riyadh('2027-01-05T11:00'));
  assert.equal(na.type, 'appointment_booking_call');
  assert.equal(iso(na.due_at), riyadh('2027-01-05T16:00'), 'customer service morning → the evening sales period');
  assert.equal(na.extra.followup_number, 2);
  await assert.rejects(complete(t, 'not_interested', { outcome_notes: 'x' }), /Required outcome field missing: lost_reason/);
});

await test('no answer ×2 → introduction and the unknown-interest sequence (days 7, 14, 21, 28) → Unresponsive; outreach stops', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'جديد' });
  const first = await task(c, 'appointment_booking_call', new Date().toISOString(), 'j:unk');
  await complete(first, 'no_answer');
  let open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['appointment_booking_call']);
  assert.equal(open[0].data.followup_number, 2);
  await complete(open[0].id, 'no_answer');
  assert.equal((await data(c)).client_status, 'لا يوجد رد');
  let run = await runOf(c);
  assert.equal(run.sequence_key, 'unknown_interest');
  assert.equal(run.status, 'active');
  assert.deepEqual(run.definition.steps.map((s) => s.day), [0, 7, 14, 21, 28]);
  open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['whatsapp_follow_up']);
  assert.equal(open[0].data.sequence_step, 1);
  assert.equal(open[0].data.suggested_template, 'salesperson_introduction');
  assert.ok(open[0].data.suggested_message_ar.length > 10);
  assert.equal(open[0].data.sales_rep, U.salma, 'the introduction comes from the assigned salesperson');
  const anchorDay = riyadhDate(run.anchor_at);
  // Step 1 sent and unanswered → step 2 is the WhatsApp on day 7 at the contact time.
  await scalar('select public.app_sales_wait($1,$2,$3,null)', [c, 'j:unk:send1', new Date(Date.now() - 25 * HOUR).toISOString()]);
  await scalar('select public.app_sales_sweep(now())');
  assert.equal((await data(open[0].id)).call_result, 'no_response');
  assert.match((await data(open[0].id)).default_next_action.rule, /sequence_step$/);
  open = await openOf(c);
  assert.deepEqual(open.map((t) => t.data.sequence_step), [2]);
  assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(anchorDay, 7));
  assert.equal(new Date(open[0].data.scheduled_datetime).toISOString().slice(11, 16), '13:00', '10:00 → her evening coverage opens at 16:00 Riyadh');
  // Nobody does steps 2–4: each is missed when the next one is due.
  run = await runOf(c);
  for (const [step, day] of [[3, 14], [4, 21], [5, 28]]) {
    await seqTick(Date.parse(run.next_at) + 60_000);
    run = await runOf(c);
    open = await openOf(c);
    assert.deepEqual(open.map((t) => t.data.sequence_step), [step], 'step ' + step);
    assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(anchorDay, day));
  }
  const missed = (await tasksOf(c)).filter((t) => t.data.cancel_reason === 'sequence_step_missed').map((t) => t.data.sequence_step);
  assert.deepEqual(missed, [2, 3, 4]);
  // After the last step (+ end_after_days) the client is Unresponsive and nothing follows.
  assert.equal(iso(run.next_at), iso(Date.parse(open[0].data.scheduled_datetime) + 2 * DAY));
  await seqTick(Date.parse(run.next_at) + 60_000);
  run = await runOf(c);
  assert.equal(run.status, 'completed');
  assert.equal((await data(c)).client_status, 'غير متجاوب');
  assert.equal((await data(c)).dormant_previous_status, 'لا يوجد رد');
  assert.equal((await openOf(c)).length, 0);
  assert.equal((await data(c)).client_owner, U.salma, 'the owner stays');
  // The invariant backstop does not chase an Unresponsive client.
  const stranded = await q(`select client_id from app_private.sales_stranded($1, interval '0')`, [future(40)]);
  assert.ok(!stranded.some((s) => s.client_id === c));
  assert.equal(await scalar(`select count(*)::int from app_next_action_events where client_id=$1 and kind='sequence' and detail->>'event'='ended'`, [c]), 1);
  globalThis.unresponsiveClient = c;
});

await test('scenario 11 (end): an Unresponsive client messages on day 40 → normal handling resumes with the same owner (and a response obligation)', async () => {
  const c = globalThis.unresponsiveClient;
  const ph = (await data(c)).phone_number;
  // Phase 1/2 capture on: an inbound WhatsApp on the official line.
  await q(`update app_workspaces set settings=jsonb_set(settings,'{capture}',jsonb_build_object('enabled',true,'since',now()-interval '1 day')) where id=$1`, [SALES]);
  await q(`insert into app_manychat_contacts(account_id,contact_id,display_name,phone,whatsapp_id) values('1569714','940040','Synthetic',$1,$2) on conflict do nothing`,
    [ph, ph.replace(/^0/, '966')]);
  await q(`insert into app_manychat_items(account_id,contact_id,channel,source_key,item_kind,source_event_id,part_index,direction,sort_id,occurred_at,text_content,payload)
    values('1569714','940040','whatsapp','k940040','message','e940040',0,'in',1,now(),'Hello again','{"kind":"text"}')`);
  const cd = await data(c);
  assert.notEqual(cd.client_status, 'غير متجاوب');
  assert.equal(cd.client_status, 'لا يوجد رد', 'the status before the sequence');
  assert.equal(cd.client_owner, U.salma);
  assert.ok(cd.reactivated_at);
  const open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['whatsapp_follow_up']);
  assert.equal(open[0].data.whatsapp_state, 'replied');
  assert.equal(open[0].data.sales_rep, U.salma);
  assert.ok(!open[0].data.sequence_run_id, 'a normal reply task, not a sequence step');
  assert.equal(await scalar(`select count(*)::int from app_response_obligations where client_id=$1 and status in ('open','late_open')`, [c]), 1);
  assert.equal(await scalar(`select count(*)::int from app_next_action_events where client_id=$1 and kind='reactivated'`, [c]), 1);
  await q(`update app_workspaces set settings=jsonb_set(settings,'{capture}','{"enabled":false}') where id=$1`, [SALES]);
});

await test('scenario 10: an interested client stops answering → WhatsApp days 0/3/7…; a reply on day 8 cancels the remaining steps and creates the reply task', async () => {
  const ph = phone();
  const c = await insert('clients', { client_name: 'Synthetic silent', phone_number: ph, initial_action: 'none', client_owner: U.salma, client_stage: 'مهتم' });
  const t = await task(c, 'appointment_booking_call', new Date().toISOString(), 'j:silent');
  await complete(t, 'no_answer');
  let run = await runOf(c);
  assert.equal(run.sequence_key, 'interested_silent');
  assert.deepEqual(run.definition.steps.map((s) => s.day), [0, 3, 7, 14, 21, 28]);
  assert.match((await data(t)).default_next_action.rule, /variant3:sequence:interested_silent$/);
  const anchorDay = riyadhDate(run.anchor_at);
  let open = await openOf(c);
  assert.deepEqual(open.map((x) => x.data.sequence_step), [1]);
  assert.equal(iso(open[0].data.scheduled_datetime), await stepDue(run, 0), 'day 0: now, or her next opening');
  assert.ok(Date.parse(open[0].data.scheduled_datetime) >= Date.parse(run.anchor_at) - 1000);
  // Day 0 sent, no reply → day 3; nobody does day 3 → missed when day 7 is due.
  await scalar('select public.app_sales_wait($1,$2,$3,null)', [c, 'j:silent:send', new Date(Date.now() - 25 * HOUR).toISOString()]);
  await scalar('select public.app_sales_sweep(now())');
  open = await openOf(c);
  assert.deepEqual(open.map((x) => x.data.sequence_step), [2]);
  assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(anchorDay, 3));
  run = await runOf(c);
  await seqTick(Date.parse(run.next_at) + 60_000);
  open = await openOf(c);
  assert.deepEqual(open.map((x) => x.data.sequence_step), [3]);
  assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(anchorDay, 7));
  // The customer replies on day 8.
  await scalar('select public.app_sales_intake($1,$2,$3)', ['j:silent:reply', 'whatsapp', JSON.stringify({ phone: ph, at: new Date(Date.parse(run.anchor_at) + 8 * DAY).toISOString() })]);
  run = await runOf(c);
  assert.equal(run.status, 'cancelled');
  assert.equal(run.end_reason, 'customer_reply');
  open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['whatsapp_follow_up']);
  assert.equal(open[0].data.whatsapp_state, 'replied');
  assert.ok(!open[0].data.sequence_run_id);
  assert.equal((await tasksOf(c)).find((x) => x.data.sequence_step === 3).data.cancel_reason, 'customer_reply');
  // No later step ever appears.
  await seqTick(Date.parse(run.anchor_at) + 40 * DAY);
  assert.equal((await tasksOf(c)).filter((x) => x.data.sequence_step > 3).length, 0);
  assert.notEqual((await data(c)).client_status, 'غير متجاوب', 'never Unresponsive');
  assert.equal((await data(c)).client_stage, 'مهتم');
});

await test('an answered call (captured contact) also ends a running sequence', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'مهتم' });
  await scalar(`select app_private.sales_sequence_start($1,'interested_silent',now(),'test',null)`, [c]);
  assert.equal((await runOf(c)).status, 'active');
  await q(`insert into app_contacts(workspace_id,channel,direction,company_number,customer_phone,arrived_at,source_table,source_id,client_id,outcome,human)
    values($1,'call','outbound','0110000000',$2,now(),'call_logs',$3,$4,'outbound_answered',true)`, [SALES, '966500000000', crypto.randomUUID(), c]);
  const run = await runOf(c);
  assert.equal(run.status, 'cancelled');
  assert.equal(run.end_reason, 'customer_reply');
  assert.equal((await openOf(c)).length, 0);
});

await test('scenario 12: an appointment gets the day-before call and a WhatsApp reminder at 09:00 on the day; reschedule replaces them; cancel removes them', async () => {
  const c = await client({ client_owner: U.yusuf, client_stage: 'مهتم' });
  const day = addDays(riyadhDate(Date.now()), 3);
  const appt = await insert('appointments', { client_id: c, appointment_date: at(day, '18:00'), appointment_status: 'scheduled', project_id: P1, sales_rep: U.yusuf });
  let open = await openOf(c);
  assert.deepEqual(open.map(typeOf).sort(), ['appointment_confirmation_call', 'appointment_reminder'], 'the same-day call is off by default');
  const call = open.find((t) => typeOf(t) === 'appointment_confirmation_call').data;
  assert.equal(iso(call.scheduled_datetime), at(addDays(day, -1), '16:00'), 'day before at the contact time, inside his evening shift');
  const reminder = open.find((t) => typeOf(t) === 'appointment_reminder');
  const wa = reminder.data;
  assert.equal(iso(wa.scheduled_datetime), at(day, '09:00'), 'the configured time in the workspace timezone');
  assert.equal(wa.appointment_id, appt);
  assert.equal(wa.appointment_reminder_key, 'day_whatsapp');
  assert.equal(wa.suggested_template, 'appointment_reminder');
  assert.equal(wa.sales_rep, U.yusuf);
  // Reschedule two days later: the old reminders go, new ones come.
  const later = addDays(day, 2);
  await q(`update records set data=data||jsonb_build_object('appointment_date',$2::text,'appointment_status','rescheduled') where id=$1`, [appt, at(later, '18:00')]);
  assert.equal((await data(reminder.id)).cancel_reason, 'appointment_booked:moved');
  open = await openOf(c);
  assert.deepEqual(open.map((t) => [typeOf(t), iso(t.data.scheduled_datetime)]).sort(),
    [['appointment_confirmation_call', at(addDays(later, -1), '16:00')], ['appointment_reminder', at(later, '09:00')]].sort());
  // Cancel: the reminders are removed; a booking call replaces the appointment.
  await q(`update records set data=data||'{"appointment_status":"cancelled"}'::jsonb where id=$1`, [appt]);
  open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['appointment_booking_call']);
  assert.ok((await tasksOf(c)).filter((t) => typeOf(t) === 'appointment_reminder').every((t) => t.data.followup_status === 'cancelled'));
  // Configured, not coded: the same-day call back on, the WhatsApp reminder in "auto" mode → a held message.
  const catalog = (await catalogRpc()).catalog;
  catalog.appointment.reminders.find((r) => r.key === 'same_day_call').enabled = true;
  catalog.appointment.reminders.find((r) => r.key === 'day_whatsapp').mode = 'auto';
  await saveCatalog(catalog, 'Reminders: same-day call on, WhatsApp automatic (held)');
  const c2 = await client({ client_owner: U.yusuf, client_stage: 'مهتم' });
  const appt2 = await insert('appointments', { client_id: c2, appointment_date: at(day, '18:00'), appointment_status: 'scheduled', project_id: P1, sales_rep: U.yusuf });
  assert.deepEqual((await openOf(c2)).map(typeOf).sort(), ['appointment_confirmation_call', 'same_day_appointment_confirmation']);
  const held = await q(`select * from app_customer_outbox where client_id=$1`, [c2]);
  assert.equal(held.length, 1);
  assert.equal(held[0].kind, 'appointment_reminder');
  assert.equal(held[0].status, 'held_capability_off');
  assert.equal(iso(held[0].scheduled_for), at(day, '09:00'));
  await q(`update records set data=data||'{"appointment_status":"cancelled"}'::jsonb where id=$1`, [appt2]);
  assert.equal(await scalar(`select status from app_customer_outbox where client_id=$1`, [c2]), 'cancelled');
  await saveCatalog(SEED, 'Back to the seed');
});

await test('scenario 12 (no-show): no visit within config.no_show_grace_minutes → recovery call for the owner in his next period', async () => {
  const c = await client({ client_owner: U.yusuf, client_stage: 'موعد زيارة' });
  const missed = await insert('appointments', { client_id: c, appointment_date: new Date(Date.now() - 3 * HOUR).toISOString(), appointment_status: 'scheduled' });
  const c2 = await client({ client_owner: U.yusuf, client_stage: 'موعد زيارة' });
  const recent = await insert('appointments', { client_id: c2, appointment_date: new Date(Date.now() - 1 * HOUR).toISOString(), appointment_status: 'scheduled' });
  await scalar('select public.app_sales_sweep(now())');
  assert.equal((await data(missed)).appointment_status, 'no_show');
  assert.equal((await data(recent)).appointment_status, 'scheduled', 'still inside the 120-minute grace');
  const rec = (await openOf(c)).find((t) => typeOf(t) === 'no_show_recovery_call');
  assert.ok(rec);
  assert.equal(rec.data.sales_rep, U.yusuf);
  const expected = iso(await scalar(`select app_private.sales_period_after($1,$2,null,now())`, [SALES, U.yusuf]));
  assert.ok(Math.abs(Date.parse(rec.data.scheduled_datetime) - Date.parse(expected)) < 5 * 60_000, 'his next period');
  assert.equal((await data(c)).client_status, 'لم يحضر الموعد');
});

await test('people’s appointments need a client, a project, a time and a salesperson (default: the owner)', async () => {
  const c = await client({ client_owner: U.yusuf, client_stage: 'مهتم' });
  const m = await model('appointments');
  await as(U.yusuf);
  await assert.rejects(q('select public.app_sales_record_save($1,$2,$3,null,null)', [m, crypto.randomUUID(), JSON.stringify({ client_id: c, appointment_date: future(2) })]), /Choose the appointment project/);
  await as(U.yusuf);
  await assert.rejects(q('select public.app_sales_record_save($1,$2,$3,null,null)', [m, crypto.randomUUID(), JSON.stringify({ client_id: c, project_id: P1 })]), /date and time/);
  await as(U.yusuf);
  const id = crypto.randomUUID();
  await q('select public.app_sales_record_save($1,$2,$3,null,null)', [m, id, JSON.stringify({ client_id: c, project_id: P1, appointment_date: future(2) })]);
  await reset();
  assert.equal((await data(id)).sales_rep, U.yusuf);
});

await test('walk-in visits are allowed; a second visit to the same project on the same day is refused', async () => {
  const c = await client({ client_owner: U.yusuf, client_stage: 'مهتم' });
  await insert('visits', { client_id: c, project_id: P1, scheduled_datetime: new Date().toISOString() });
  assert.equal((await data(c)).client_stage, 'زيارة');
  assert.ok((await openOf(c)).some((t) => typeOf(t) === 'follow_up_call_after_visit'));
  await assert.rejects(insert('visits', { client_id: c, project_id: P1, scheduled_datetime: new Date().toISOString() }), /already recorded for that day/);
  await insert('visits', { client_id: c, project_id: P2, scheduled_datetime: new Date().toISOString() });
  await insert('visits', { client_id: c, project_id: P1, scheduled_datetime: future(1) });
  assert.equal(await scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='visits' and r.data->>'client_id'=$1`, [c]), 3);
});

await test('after a visit: Interested (a reason picks the next action), Requested reservation (the reservation tool records it), Not interested', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'زيارة' });
  const today = riyadhDate(Date.now());
  const t1 = await task(c, 'follow_up_call_after_visit', new Date().toISOString(), 'j:av1');
  await complete(t1, 'interested', { interest_reason: 'family_discussion' });
  let open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['follow_up_call_after_visit']);
  assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(today, 3));
  assert.equal((await data(c)).client_status, 'نقاش عائلي');
  await complete(open[0].id, 'interested');
  open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['whatsapp_follow_up'], 'default: WhatsApp after two days');
  assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(today, 2));
  assert.equal((await data(c)).client_status, 'مهتم');
  const t2 = await task(c, 'follow_up_call_after_visit', new Date().toISOString(), 'j:av2');
  await assert.rejects(complete(t2, 'interested', { interest_reason: 'made_up' }), /Not an allowed choice/);
  await assert.rejects(complete(t2, 'still_interested'), /Outcome is not allowed/, 'old outcome values are history only');
  await assert.rejects(complete(t2, 'reservation_requested'), /Required outcome field missing: reservation_id/);
  await assert.rejects(complete(t2, 'not_interested', { outcome_notes: 'x' }), /lost_reason/);
  // The reservation tool opened on the task: the draft is the request and completes it.
  const u = await unit();
  const tx = (await inv(U.owner, 'draft_reservation', u, null, { client_id: c, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2),
    sales_rep: U.salma, source_followup_id: t2 })).transaction_id;
  const done = await data(t2);
  assert.equal(done.followup_status, 'completed');
  assert.equal(done.call_result, 'reservation_requested');
  assert.equal(done.reservation_id, tx);
  assert.equal((await data(c)).client_stage, 'طلب حجز');
  open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['reservation_document_follow_up']);
  assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(today, 1), 'reservation.followup_days');
  assert.equal(open[0].data.reservation_id, tx);
});

await test('scenario 13: confirmation needs sent + signed form + payment evidence + reservations.confirm; cash skips financing', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'زيارة' });
  const u = await unit();
  const tx = (await inv(U.nora, 'draft_reservation', u, null, { client_id: c, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma })).transaction_id;
  await assert.rejects(inv(U.nora, 'confirm_reservation', u, tx), /not marked as sent; the signed reservation form is not attached; the payment evidence is not attached/);
  await assert.rejects(inv(U.manager, 'confirm_reservation', u, tx), /cannot be confirmed yet/, 'even a manager');
  await inv(U.nora, 'mark_reservation_sent', u, tx, { channel: 'whatsapp' });
  assert.ok((await data(tx)).sent_at);
  assert.equal((await data(c)).client_status, 'تم إرسال نموذج الحجز');
  let open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['reservation_document_follow_up'], 'the checkpoint is renewed while waiting');
  assert.match(open[0].data.next_action_rule, /reservation_sent/);
  await assert.rejects(inv(U.nora, 'attach_reservation_file', u, tx, { kind: 'signed_document', file_id: crypto.randomUUID() }), /Upload the file/);
  await inv(U.nora, 'attach_reservation_file', u, tx, { kind: 'signed_document', file_id: await fileRow() });
  assert.equal((await data(c)).client_status, 'تم توقيع نموذج الحجز');
  await assert.rejects(inv(U.nora, 'confirm_reservation', u, tx), /the payment evidence is not attached/);
  await inv(U.nora, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: await fileRow() });
  assert.equal((await data(c)).client_status, 'تم استلام دفعة الحجز');
  assert.equal((await data(tx)).reservation_status, 'draft', 'payment alone confirms nothing');
  await assert.rejects(inv(U.nora, 'confirm_reservation', u, tx), /needs the reservations.confirm permission/);
  await inv(U.nora, 'set_payment_method', u, tx, { payment_method: 'cash' });
  await inv(U.manager, 'confirm_reservation', u, tx);
  assert.equal((await data(tx)).reservation_status, 'confirmed');
  assert.equal((await data(tx)).confirmed_by, U.manager);
  assert.equal((await data(c)).client_stage, 'حجز');
  open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['ownership_transfer_follow_up'], 'cash: straight to the ownership transfer, no financing');
  assert.equal((await tasksOf(c)).filter((t) => typeOf(t) === 'financing_follow_up').length, 0);
  // Financing buyers get the first financing checkpoint instead.
  const c2 = await client({ client_owner: U.salma, client_stage: 'زيارة' });
  const u2 = await unit();
  const tx2 = (await inv(U.owner, 'draft_reservation', u2, null, { client_id: c2, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma, payment_method: 'financing' })).transaction_id;
  await inv(U.owner, 'mark_reservation_sent', u2, tx2);
  await inv(U.owner, 'attach_reservation_file', u2, tx2, { kind: 'signed_document', file_id: await fileRow() });
  await inv(U.owner, 'attach_reservation_file', u2, tx2, { kind: 'payment_evidence', file_id: await fileRow() });
  await inv(U.owner, 'confirm_reservation', u2, tx2);
  open = await openOf(c2);
  assert.deepEqual(open.map(typeOf), ['financing_follow_up'], 'system owners pass the permission');
  assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(riyadhDate(Date.now()), 3), 'financing.checkpoint_days');
});

await test('discount control: a price below the list price needs reservations.confirm', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'زيارة' });
  const u = await unit(1000000);
  await assert.rejects(inv(U.nora, 'draft_reservation', u, null, { client_id: c, agreed_price: 950000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma }),
    /below the list price needs approval/);
  const tx = (await inv(U.manager, 'draft_reservation', u, null, { client_id: c, agreed_price: 950000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma })).transaction_id;
  assert.equal(Number((await data(tx)).list_price_at_request), 1000000);
  assert.equal((await data(tx)).discount_approved_by, U.manager);
  await assert.rejects(inv(U.nora, 'draft_reservation', u, null, { client_id: c, agreed_price: 1000000, reservation_amount: 0, expires_at: future(2), sales_rep: U.salma, payment_method: 'crypto' }),
    /cash or financing/);
});

await test('refunds: only with payment evidence; requested → approved → paid; approval and payment need reservations.confirm', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'زيارة' });
  const u = await unit();
  const noEvidence = (await inv(U.nora, 'draft_reservation', u, null, { client_id: c, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma })).transaction_id;
  await inv(U.nora, 'cancel_reservation', u, noEvidence);
  await assert.rejects(inv(U.nora, 'request_refund', u, noEvidence, { refund_amount: 20000 }), /needs recorded payment evidence/);
  const tx = (await inv(U.nora, 'draft_reservation', u, null, { client_id: c, agreed_price: 1000000, reservation_amount: 20000, expires_at: future(2), sales_rep: U.salma })).transaction_id;
  await inv(U.nora, 'attach_reservation_file', u, tx, { kind: 'payment_evidence', file_id: await fileRow() });
  await assert.rejects(inv(U.nora, 'request_refund', u, tx, { refund_amount: 20000 }), /cancelled or expired/);
  await inv(U.nora, 'cancel_reservation', u, tx);
  assert.equal((await data(c)).client_status, 'حجز ملغي', 'cancelled reservation status (20261010200100)');
  await assert.rejects(inv(U.nora, 'request_refund', u, tx, { refund_amount: 25000 }), /at most 20000/);
  await inv(U.nora, 'request_refund', u, tx, { refund_amount: 20000, notes: 'Synthetic refund' });
  assert.equal((await data(tx)).refund_status, 'requested');
  await assert.rejects(inv(U.nora, 'request_refund', u, tx, { refund_amount: 1 }), /already requested/);
  await assert.rejects(inv(U.nora, 'approve_refund', u, tx), /reservations.confirm/);
  await assert.rejects(inv(U.manager, 'mark_refund_paid', u, tx), /Only an approved refund/);
  await inv(U.manager, 'approve_refund', u, tx);
  await assert.rejects(inv(U.nora, 'mark_refund_paid', u, tx), /reservations.confirm/);
  await inv(U.manager, 'mark_refund_paid', u, tx);
  const d = await data(tx);
  assert.equal(d.refund_status, 'paid');
  assert.equal(Number(d.refund_amount), 20000);
  assert.equal(d.refund_approved_by, U.manager);
  assert.deepEqual((await q(`select action from app_inventory_events where transaction_id=$1 order by created_at, id`, [tx])).map((e) => e.action).filter((a) => a.includes('refund')),
    ['request_refund', 'approve_refund', 'mark_refund_paid']);
});

await test('scenario 14 and financing: every status creates the next checkpoint (per-status days); a bank rejection needs a next-step choice', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'حجز' });
  const today = riyadhDate(Date.now());
  const f = await insert('financing', { client_id: c, financing_status: 'documents_required' });
  const expectStatus = { documents_required: 'تم بدء التمويل', bank_submitted: 'البنك', valuation: 'التقييم', approval: 'موافقة التمويل', checks: 'إصدار الشيكات', contract: 'توقيع العقد' };
  for (const [st, label] of Object.entries(expectStatus)) {
    if (st !== 'documents_required') await q(`update records set data=data||jsonb_build_object('financing_status',$2::text) where id=$1`, [f, st]);
    const open = (await openOf(c)).filter((t) => typeOf(t) === 'financing_follow_up');
    assert.equal(open.length, 1, st);
    assert.equal(open[0].data.financing_status, st);
    assert.equal(riyadhDate(open[0].data.scheduled_datetime), addDays(today, 3), st);
    assert.equal((await data(c)).client_status, label);
    assert.equal((await data(c)).client_stage, 'تمويل');
  }
  // The bank rejects: a checkpoint the next day, and the outcome needs a choice.
  await q(`update records set data=data||'{"financing_status":"rejected"}'::jsonb where id=$1`, [f]);
  assert.equal((await data(c)).client_status, 'رفض التمويل');
  let cp = (await openOf(c)).find((t) => typeOf(t) === 'financing_follow_up');
  assert.equal(riyadhDate(cp.data.scheduled_datetime), addDays(today, 1));
  await assert.rejects(complete(cp.id, 'financing_rejected'), /Choose the next step/);
  await complete(cp.id, 'financing_rejected', { financing_next_step: 'other_bank' });
  cp = (await openOf(c)).find((t) => typeOf(t) === 'financing_follow_up');
  assert.ok(cp, 'another bank: financing continues');
  assert.equal(riyadhDate(cp.data.scheduled_datetime), addDays(today, 1), 'the rejected status checkpoint (1 day)');
  await complete(cp.id, 'valuation_below_price', { financing_next_step: 'switch_to_cash' });
  assert.deepEqual((await openOf(c)).map(typeOf), ['ownership_transfer_follow_up'], 'switch to cash: the ownership transfer');
  // A per-status override is configuration.
  const catalog = (await catalogRpc()).catalog;
  catalog.financing.statuses.valuation.checkpoint_days = 5;
  await saveCatalog(catalog, 'Valuation checkpoint after five days');
  const c2 = await client({ client_owner: U.salma, client_stage: 'حجز' });
  await insert('financing', { client_id: c2, financing_status: 'valuation' });
  assert.equal(riyadhDate((await openOf(c2)).find((t) => typeOf(t) === 'financing_follow_up').data.scheduled_datetime), addDays(today, 5));
  await saveCatalog(SEED, 'Back to the seed');
});

await test('Sale completed is explicit: payment alone never closes; completion cancels every open task, sequence and held message', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'الإفراغ' });
  const t = await task(c, 'ownership_transfer_follow_up', new Date().toISOString(), 'j:close');
  await scalar(`select app_private.sales_sequence_start($1,'interested_silent',now(),'test',null)`, [c]);
  await q(`insert into app_customer_outbox(workspace_id,kind,channel,company_number,customer_phone,template,dedupe_key,client_id,source_id)
    values($1,'appointment_reminder','whatsapp','official','966500000001','appointment_reminder','j:close:held',$2,'x')`, [SALES, c]);
  await complete(t, 'payment_received');
  assert.equal((await data(c)).client_stage, 'الإفراغ');
  const next = (await openOf(c)).find((x) => typeOf(x) === 'ownership_transfer_follow_up');
  assert.ok(next, 'payment received → the next ownership checkpoint, not closure');
  await assert.rejects(complete(next.id, 'sale_completed'), /outcome_notes/);
  await complete(next.id, 'sale_completed', { outcome_notes: 'Synthetic: the sale is completed' });
  assert.equal((await data(c)).client_stage, 'مغلق ناجح');
  assert.equal((await openOf(c)).length, 0);
  assert.equal((await runOf(c)).status, 'cancelled');
  assert.equal(await scalar(`select status from app_customer_outbox where dedupe_key='j:close:held'`), 'cancelled');
});

await test('"auto" mode steps only write held outbox rows (never sent); the sequence still ends in Unresponsive; the backstop leaves it alone', async () => {
  const catalog = (await catalogRpc()).catalog;
  for (const s of catalog.sequences.interested_silent.steps) s.mode = 'auto';
  await saveCatalog(catalog, 'Interested-silent sequence automatic (held until messaging is activated)');
  const c = await client({ client_owner: U.salma, client_stage: 'مهتم' });
  const t = await task(c, 'appointment_booking_call', new Date().toISOString(), 'j:auto');
  await complete(t, 'no_answer');
  const run = await runOf(c);
  assert.equal(run.sequence_key, 'interested_silent');
  assert.equal((await openOf(c)).length, 0, 'no task for a person');
  const held = await q(`select * from app_customer_outbox where client_id=$1 order by scheduled_for`, [c]);
  assert.equal(held.length, 6);
  assert.ok(held.every((h) => h.kind === 'sequence_step' && h.status === 'held_capability_off'));
  assert.deepEqual(held.map((h) => h.payload.day), [0, 3, 7, 14, 21, 28]);
  assert.equal(held[0].customer_phone, '966' + (await data(c)).phone_number.slice(1));
  await assert.rejects(q(`update app_customer_outbox set status='sent' where id=$1`, [held[0].id]), /check constraint/);
  assert.ok(!(await q(`select client_id from app_private.sales_stranded($1, interval '0')`, [future(10)])).some((s) => s.client_id === c), 'a running sequence is a dated checkpoint');
  // Visible to managers (sending is off).
  await as(U.manager);
  const list = await scalar('select public.app_sales_held_messages(200)');
  assert.ok(list.items.some((i) => i.client_id === c && i.kind === 'sequence_step'));
  await as(U.yusuf);
  await assert.rejects(scalar('select public.app_sales_held_messages(10)'), /Sales manager required/);
  await reset();
  await seqTick(Date.parse(run.next_at) + 60_000);
  assert.equal((await runOf(c)).status, 'completed');
  assert.equal((await data(c)).client_status, 'غير متجاوب');
  assert.equal(await scalar(`select count(*)::int from app_customer_outbox where status not in ('held_capability_off','cancelled')`), 0);
  await saveCatalog(SEED, 'Back to the seed');
});

await test('phase 3 gap: a changed next action whose type already has an open task moves that task to the chosen time', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'مهتم' });
  // (An offer follow-up before price offers were retired; any other type works the same.)
  const offer = await task(c, 'evening_intro_call', future(10), 'j:gap:intro', { due_explicit: true });
  const wa = await task(c, 'whatsapp_follow_up', new Date().toISOString(), 'j:gap:wa');
  const chosen = future(2);
  await complete(wa, 'interested', { override_next_action: { type: 'evening_intro_call', due_at: chosen }, override_reason: 'customer_request' });
  const open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['evening_intro_call']);
  assert.equal(open[0].id, offer, 'the open task is reused…');
  assert.equal(iso(open[0].data.scheduled_datetime), iso(chosen), '…at the chosen time');
  assert.equal(open[0].data.due_explicit, true);
  assert.equal(open[0].data.override_applied_from, wa);
  assert.equal(await scalar(`select count(*)::int from app_next_action_events where task_id=$1 and kind='override' and rule='reused_open_task'`, [offer]), 1);
});

await test('"No message sent" needs a note and still leaves a next action (chosen date, else the next shift period); on a sequence step the sequence continues', async () => {
  const c = await client({ client_owner: U.salma, client_stage: 'مهتم' });
  const t = await task(c, 'whatsapp_follow_up', new Date().toISOString(), 'j:nms');
  await assert.rejects(complete(t, 'no_message_sent'), /outcome_notes/);
  const expected = iso(await scalar(`select app_private.sales_period_after($1,$2,null,now())`, [SALES, U.salma]));
  await complete(t, 'no_message_sent', { outcome_notes: 'Customer is travelling' });
  let open = await openOf(c);
  assert.deepEqual(open.map(typeOf), ['whatsapp_follow_up']);
  assert.ok(Math.abs(Date.parse(open[0].data.scheduled_datetime) - Date.parse(expected)) < 5 * 60_000);
  const chosen = future(4);
  await complete(open[0].id, 'no_message_sent', { outcome_notes: 'Agreed date', reschedule_contact_date: chosen });
  open = await openOf(c);
  assert.equal(iso(open[0].data.scheduled_datetime), iso(chosen));
  // On a sequence step: the next step follows.
  const c2 = await client({ client_owner: U.salma, client_stage: 'مهتم' });
  await scalar(`select app_private.sales_sequence_start($1,'interested_silent',now(),'test',null)`, [c2]);
  const step1 = (await openOf(c2))[0];
  await complete(step1.id, 'no_message_sent', { outcome_notes: 'Not today' });
  assert.deepEqual((await openOf(c2)).map((x) => x.data.sequence_step), [2]);
  assert.equal((await runOf(c2)).status, 'active');
  // A customer outcome recorded on a step ends the sequence; its own next action applies.
  const step2 = (await openOf(c2))[0];
  await complete(step2.id, 'interested');
  assert.equal((await runOf(c2)).status, 'cancelled');
  assert.equal((await runOf(c2)).end_reason, 'outcome:interested');
  assert.deepEqual((await openOf(c2)).map((x) => [typeOf(x), x.data.sequence_step ?? null]), [['whatsapp_follow_up', null]]);
});

await test('the catalog validator covers sequences, reminders, financing, choices and conditions; the editor saves only valid catalogs', async () => {
  const base = (await catalogRpc()).catalog;
  const reject = async (mutate, pattern) => { const c = structuredClone(base); mutate(c); await assert.rejects(saveCatalog(c), pattern); };
  await reject((c) => { c.sequences.unknown_interest.steps[2].day = 3; }, /Sequence unknown_interest step 3: days must increase/);
  await reject((c) => { c.sequences.unknown_interest.steps[0].mode = 'sms'; }, /mode must be task or auto/);
  await reject((c) => { delete c.sequences.interested_silent; }, /unknown sequence "interested_silent"/);
  await reject((c) => { c.sequences.unknown_interest.end_status = ''; }, /client status at the end/);
  await reject((c) => { c.appointment.reminders[0].delay = { value: 2, unit: 'hours' }; }, /unknown delay unit "hours"/);
  await reject((c) => { c.appointment.reminders[2].template_key = 'bad key'; }, /template_key/);
  await reject((c) => { c.appointment.reminders.push({ ...c.appointment.reminders[0] }); }, /appears twice/);
  await reject((c) => { c.financing.statuses.unknown = { checkpoint_days: 2 }; }, /not a financing status/);
  await reject((c) => { c.financing.checkpoint_days = 0; }, /checkpoint_days/);
  await reject((c) => { c.reservation.followup_days = 0; }, /reservation.followup_days/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'interested').next_action_preview.variants[0].when.recorded_by_role = 'astronaut'; }, /unknown Sales role "astronaut"/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'interested').next_action_preview.variants[0].when = { mood: 'happy' }; }, /unknown condition "mood"/);
  await reject((c) => { outcomeOf(c, 'financing_follow_up', 'financing_rejected').choice.options = []; }, /choice needs/);
  await reject((c) => { outcomeOf(c, 'appointment_booking_call', 'no_answer').on_max_attempts.next_action = { kind: 'start_sequence' }; }, /choose the sequence to start/);
  await reject((c) => { c.milestones.reservation_confirmed.creates[0].when = { client_stage: 'مهتم' }; }, /unknown condition "client_stage"/);
  await reject((c) => { c.milestones.customer_reply.ends_sequences = 'yes'; }, /ends_sequences must be true or false/);
  // A valid edit saves, versions and audits.
  const ok = structuredClone(base);
  ok.sequences.unknown_interest.steps.push({ day: 35, channel: 'whatsapp', mode: 'task', template_key: 'last_check_in' });
  const saved = await saveCatalog(ok, 'One more week');
  assert.ok(saved.saved_version > 1);
  await saveCatalog(SEED, 'Back to the seed');
});

await test('the ops tick runs the sequence step and stays service-only', async () => {
  await as(U.owner);
  await assert.rejects(scalar('select public.app_ops_tick()'), /permission denied/);
  await db.exec('RESET ROLE; SET ROLE service_role');
  const out = await scalar('select public.app_ops_tick(now())');
  await reset();
  for (const k of ['sales_sweep', 'responses', 'health', 'sequences', 'next_action', 'overdue']) assert.ok(k in out, k);
  for (const k of ['responses_error', 'health_error', 'sequences_error', 'next_action_error', 'overdue_error']) assert.equal(out[k], undefined, k);
});

await test('the later migrations end exactly at config/sales-catalog.json, and no follow-up type is missing', async () => {
  const added = laterTypes().map((t) => t.type);
  assert.deepEqual(added, ['sales_request', 'maintenance_request', 'register_call_result', 'instalment_collection_follow_up']);
  const after = await catalogAfterLaterMigrations(db, SEED);
  assert.deepEqual([...SEED.followup_types.map((t) => t.type), ...added], after.followup_types.map((t) => t.type), 'each type comes from one migration');
  assert.deepEqual(byType(after), byType(CONFIG));
});

// ---------------------------------------------------------------- 20261213200000: not interested is Lost, by reason
// The whole migration, and its separate step for clients recorded under the old rule, with the change history and the triggers
// that cancel a closed client's tasks and copy the loss reason to the client, all taken from their migrations.
const fn = (suffix, name) => file(suffix).match(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\([\\s\\S]*?AS (\\$\\w*\\$)[\\s\\S]*?\\1;?`))[0].replace(/;?$/, ';');
await db.exec('SET check_function_bodies = off');
for (const name of ['reconcile_superseded_followups', '_sales_followups_model_id', '_sales_clients_model_id', '_followup_client_id_of', '_followup_next_action_type',
  '_link_client_id_of', 'try_timestamptz', 'tg_records_fill_client_next_action']) await db.exec(fn('_security_boundaries.sql', name));
await db.exec(fn('_owner_stays.sql', 'recalc_client_derived_data'));
// The project-interest job, over small stand-ins for the two score views it reads.
await db.exec(`CREATE TABLE v_client_project_interest(client_id uuid, project_id uuid, score int, message_level text);
  CREATE TABLE v_project_interest(client_id uuid, project_id uuid, chat_wid text, last_activity_at timestamptz);
  CREATE TABLE client_project_interest(client_id uuid, project_id uuid, source text, score int, chat_wid text, UNIQUE(client_id, project_id, source));`);
await db.exec(fn('_security_boundaries.sql', 'client_interest_detect_links'));
await db.exec(`SET check_function_bodies = on;
  CREATE TRIGGER records_supersede_followups AFTER INSERT OR UPDATE ON records FOR EACH ROW EXECUTE FUNCTION tg_records_supersede_followups();
  CREATE TRIGGER records_fill_client_next_action BEFORE INSERT OR UPDATE ON records FOR EACH ROW EXECUTE FUNCTION tg_records_fill_client_next_action();`);
// The part that writes the history; its reading functions need the later access rules.
await db.exec(file('_record_history.sql').split('-- Whether the caller may see this client')[0] + 'COMMIT;');
const REASONS = { price: 'خاسر', location: 'خاسر', unit_not_suitable: 'خاسر', timing_issue: 'خاسر', financing_issue: 'خاسر', bought_elsewhere: 'خاسر', other: 'خاسر',
  a_company_reason: 'خاسر', not_serious: 'غير مؤهل', invalid_number: 'غير مؤهل', duplicate: 'غير مؤهل' };
const WANTS = ['price', 'location', 'unit_not_suitable', 'timing_issue', 'financing_issue'];
const refused = async (reason, type = 'appointment_booking_call', outcome = 'not_interested') => {
  const c = await client({ client_owner: U.yusuf });
  await complete(await task(c, type, new Date().toISOString(), crypto.randomUUID()), outcome, { lost_reason: reason, outcome_notes: 'Synthetic words' });
  return c;
};

const fix = async (apply) => scalar(`select app_private.not_interested_lost_fix(${apply === undefined ? '' : apply})`);
const supersede = () => scalar(`select tgenabled from pg_trigger where tgname='records_supersede_followups'`);
const everything = async () => q('select id, data from records order by id');

await test('20261213200000 moves no client by itself; the separate step counts, then moves exactly the right ones, once', async () => {
  const old = {};
  for (const reason of Object.keys(REASONS)) old[reason] = await refused(reason);
  for (const c of Object.values(old)) assert.equal((await data(c)).client_stage, 'غير مؤهل');
  // A wrong number recorded with another reason is still a wrong number.
  const wrong = await refused('other', 'appointment_booking_call', 'invalid_number');
  // Refused, then called again: the later task and its result stay as they are.
  const again = await refused('price');
  const open = await task(again, 'appointment_booking_call', future(3), crypto.randomUUID());
  // As in production, where each task change refreshes its client's next action (records_followups_after_write).
  await q('update records set data=data where model_id=$1', [await model('clients')]);
  const before = await everything();

  await load('_not_interested_lost.sql');
  assert.deepEqual(await everything(), before, 'the migration alone changes no record');

  const right = [...Object.keys(REASONS).filter((r) => REASONS[r] === 'خاسر').map((r) => old[r]), again].sort();
  assert.deepEqual(await fix(), { count: right.length, moved: 0, clients: right });
  assert.deepEqual(await fix(false), { count: right.length, moved: 0, clients: right });
  assert.deepEqual(await everything(), before, 'counting changes nothing');

  // A failure in the middle (here: the history cannot be written) undoes everything, the paused trigger included.
  await db.exec('ALTER TABLE records DISABLE TRIGGER zz_alk_record_history');
  await assert.rejects(fix(true), new RegExp(`${right.length} clients to move, ${right.length} moved, 0 in the change history`));
  await db.exec('ALTER TABLE records ENABLE TRIGGER zz_alk_record_history');
  assert.deepEqual(await everything(), before, 'nothing moved');
  assert.equal(await supersede(), 'O', 'the trigger is on again');

  assert.deepEqual(await fix(true), { count: right.length, moved: right.length, clients: right });
  const after = new Map((await everything()).map((r) => [r.id, r.data]));
  for (const { id, data: was } of before) {
    assert.deepEqual(after.get(id), right.includes(id) ? { ...was, client_stage: 'خاسر' } : was, 'only the stage of the moved clients changed');
  }
  assert.equal((await data(wrong)).client_stage, 'غير مؤهل');
  assert.equal((await data(open)).followup_status, 'open', 'an open task is not cancelled');
  const log = await q(`select record_id, actor_user_id, before->>'client_stage' b from app_record_history where 'client_stage' = any(changed) and op='update' and after->>'client_stage'='خاسر'`);
  assert.deepEqual(log.map((r) => r.record_id).sort(), right);
  assert.ok(log.every((r) => r.b === 'غير مؤهل' && r.actor_user_id === null), 'logged as the system, with the stage before');
  assert.deepEqual(await fix(true), { count: 0, moved: 0, clients: [] }, 'a second run moves nobody');

  // The trigger that cancels tasks works again: a client closed today loses the open task.
  assert.equal(await supersede(), 'O');
  const closing = await client({ client_owner: U.yusuf });
  const t = await task(closing, 'whatsapp_follow_up', future(2), crypto.randomUUID());
  await q(`update records set data=data||'{"client_stage":"خاسر"}'::jsonb where id=$1`, [closing]);
  assert.equal((await data(t)).followup_status, 'cancelled');
  // Where that trigger is already off (wd-test), it stays off.
  const late = await refused('not_serious');
  await q(`update records set data=data||'{"lost_reason":"price"}'::jsonb where data->>'client_id'=$1 and data->>'call_result'='not_interested'`, [late]);
  await db.exec('ALTER TABLE records DISABLE TRIGGER records_supersede_followups');
  assert.deepEqual(await fix(true), { count: 1, moved: 1, clients: [late] });
  assert.equal(await supersede(), 'D');
  await db.exec('ALTER TABLE records ENABLE TRIGGER records_supersede_followups');
});

await test('only a maintainer runs the step: no signed-in person, not even the owner, and not the service role', async () => {
  for (const who of [U.owner, U.manager, U.yusuf]) {
    await as(who);
    await assert.rejects(fix(), /permission denied/);
    await assert.rejects(fix(true), /permission denied/);
  }
  await db.exec('RESET ROLE; SET ROLE service_role');
  await assert.rejects(fix(true), /permission denied/);
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(fix(true), /permission denied/);
  await reset();
  assert.match(await scalar(`select proconfig::text from pg_proc where proname='not_interested_lost_fix'`), /lock_timeout=5s/);
});

await test('the project-interest job keeps reading lost clients who still want to buy, and no other lost client', async () => {
  const people = { price: await refused('price'), bought_elsewhere: await refused('bought_elsewhere'), not_serious: await refused('not_serious'), open: await client({ client_stage: 'مهتم' }), won: await client({ client_stage: 'مغلق ناجح' }) };
  for (const c of Object.values(people)) await q('insert into v_client_project_interest values($1,$2,80,null)', [c, P1]);
  const tasks = await scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='followups'`);
  assert.equal(await scalar('select public.client_interest_detect_links(40)'), 3);
  assert.deepEqual(new Set((await q('select client_id from client_project_interest')).map((r) => r.client_id)), new Set([people.price, people.not_serious, people.open]));
  assert.equal(await scalar(`select count(*)::int from records r join models m on m.id=r.model_id where m.name='followups'`), tasks, 'it creates no task');
});

await test('from now on the loss reason decides, in the preview and in the saved client (five types here; register_call_result is added later, and lostReasons.test.ts checks its rule)', async () => {
  for (const type of ['appointment_booking_call', 'whatsapp_follow_up', 'appointment_confirmation_call', 'no_show_recovery_call', 'evening_intro_call']) {
    for (const [reason, stage] of Object.entries(REASONS)) {
      const c = await refused(reason, type);
      assert.deepEqual([(await data(c)).client_stage, (await data(c)).client_status, (await data(c)).lost_reason], [stage, 'غير مهتم', reason], `${type} ${reason}`);
      assert.equal((await openOf(c)).length, 0);
    }
  }
  const c = await client({ client_owner: U.yusuf });
  const t = await task(c, 'appointment_booking_call', new Date().toISOString(), crypto.randomUUID());
  const stageOf = async (fields) => (await nextAction(t, 'not_interested', fields, new Date().toISOString())).stage;
  assert.equal(await stageOf({ lost_reason: 'price' }), 'خاسر');
  assert.equal(await stageOf({ lost_reason: 'duplicate' }), 'غير مؤهل');
  assert.equal(await stageOf({}), 'خاسر');
  // After a visit it was already Lost for every reason.
  assert.equal((await data(await refused('not_serious', 'follow_up_call_after_visit'))).client_stage, 'خاسر');
});

await test('client_wants_to_buy: only a lost, active client with one of the five reasons; never null; not callable by people', async () => {
  const wants = async (d) => scalar('select app_private.client_wants_to_buy($1)', [d === null ? null : JSON.stringify(d)]);
  for (const reason of Object.keys(REASONS)) assert.equal(await wants(await data(await refused(reason))), WANTS.includes(reason), reason);
  assert.equal(await wants({ client_stage: 'خاسر', lost_reason: 'price', is_retired: true }), false);
  assert.equal(await wants({ client_stage: 'مهتم', lost_reason: 'price' }), false);
  for (const d of [null, {}, { client_stage: 'خاسر' }, { lost_reason: 'price' }, { client_stage: 'خاسر', lost_reason: null }]) assert.equal(await wants(d), false);
  await as(U.owner);
  await assert.rejects(scalar(`select app_private.client_wants_to_buy('{}')`), /permission denied/);
});

await test('the catalog validator checks the stage by loss reason; a company\'s own rule is left alone', async () => {
  const live = await scalar('select catalog from app_sales_policy');
  const problems = async (edit) => { const c = structuredClone(live); edit(outcomeOf(c, 'appointment_booking_call', 'not_interested')); return scalar('select app_private.sales_catalog_validate($1)', [JSON.stringify(c)]); };
  assert.deepEqual(await problems(() => {}), []);
  assert.deepEqual(await problems((o) => { o.client_update_preview.stage_by_lost_reason.our_own_reason = 'غير مؤهل'; }), []);
  assert.match(String(await problems((o) => { o.client_update_preview.stage_by_lost_reason.price = 'Gone'; })), /stage_by_lost_reason has an unknown stage/);
  assert.match(String(await problems((o) => { o.client_update_preview.stage_by_lost_reason = []; })), /must list a stage for each loss reason/);
  assert.match(String(await problems((o) => { delete o.requires.lost_reason; })), /needs a required loss reason/);
  assert.match(String(await problems((o) => { o.client_update_preview.mood = 'x'; })), /stage, stage_by_lost_reason, status and notes only/);
  // Run again on a catalog where the company set its own stage for one type: that one stays.
  const own = structuredClone(SEED);
  outcomeOf(own, 'whatsapp_follow_up', 'not_interested').client_update_preview.stage = 'يريد إيجار';
  const result = await catalogAfterLaterMigrations(db, own);
  assert.deepEqual(outcomeOf(result, 'whatsapp_follow_up', 'not_interested').client_update_preview, { stage: 'يريد إيجار', status: 'غير مهتم' });
  assert.equal(outcomeOf(result, 'appointment_booking_call', 'not_interested').client_update_preview.stage, 'خاسر');
});

// ---------------------------------------------------------------- 20261214110000: a client who is with a colleague
// sales_save as it stands live before it: the two later migrations that change it, taken from their own files. Who may
// edit a client is stood in for (its own migration needs the whole permission chain): clients.edit, as there.
await db.exec(`CREATE FUNCTION app_private.sales_edit_allowed(p_action text, p_model text, p_id uuid, p_data jsonb, p_creator uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT p_model <> 'clients' OR app_private.has('sales', 'clients.edit') $$;`);
for (const suffix of ['_model_grants.sql', '_feature_permissions.sql']) {
  const sql = file(suffix);
  const patch = sql.match(/SELECT pg_temp\.fn_patch\('app_private\.sales_save\([\s\S]*?\);\r?\n(?=\r?\n|SELECT)/)[0];
  await db.exec(sql.match(/CREATE OR REPLACE FUNCTION pg_temp\.fn_patch[\s\S]*?END \$\$;/)[0] + patch);
}
const SALES_SAVE = () => scalar("select pg_get_functiondef('app_private.sales_save(uuid,uuid,jsonb,uuid,integer)'::regprocedure)");
const saveBefore = await SALES_SAVE();
if (process.env.SALES_SAVE_OUT) writeFileSync(process.env.SALES_SAVE_OUT, saveBefore);
await q(`update models set schema='{"sections":[{"id":"s","fields":[{"id":"r","name":"visit_result","type":"dropdown","options":[{"id":"1","value":"interested"},{"id":"2","value":"considering"}]}]}]}' where name='visits'`);
await load('_client_with_colleague.sql');
const look = async (user, number) => { await as(user); try { return await scalar('select public.app_sales_client_with_colleague($1)', [number]); } finally { await reset(); } };
const logVisit = async (user, visitId, number, d = {}) => { await as(user); try { return await scalar('select public.app_sales_colleague_visit($1,$2,$3)', [visitId, number, JSON.stringify({ scheduled_datetime: new Date().toISOString(), project_id: P1, ...d })]); } finally { await reset(); } };
const noticesFor = async (user) => q(`select title_en, title_ar, body_en, url from notifications where user_id=$1 and kind='colleague_visit' order by created_at`, [user]);
const numberOf = async (c) => (await data(c)).phone_number;

await test('a colleague\'s client: only the owner\'s name, only for a full number, and every new number is logged', async () => {
  const c = await client({ client_owner: U.nora, client_name: 'Synthetic secret name', client_stage: 'زيارة', preference_notes: 'private', budget: { max: 5 } });
  const number = await numberOf(c);
  const answer = await look(U.yusuf, number);
  assert.deepEqual(answer, { state: 'colleague', owner_name_ar: 'nora', owner_name_en: 'nora' }, 'nothing else about the client leaves');
  assert.deepEqual(await look(U.yusuf, '+966' + number.slice(1)), answer, 'the same number written another way');
  for (const part of ['', null, '05', number.slice(0, 9), number + '1', '+44 20', 'abc']) assert.deepEqual(await look(U.yusuf, part), { state: 'incomplete' }, String(part));
  assert.equal((await look(U.yusuf, '0599999999')).state, 'free');
  assert.equal((await look(U.nora, number)).state, 'yours');
  assert.equal((await look(U.manager, number)).state, 'yours', 'a manager opens the client');
  const none = await client({ client_name: 'No owner' });
  await q(`update records set data=data-'client_owner' where id=$1`, [none]);
  assert.deepEqual(await look(U.yusuf, await numberOf(none)), { state: 'no_owner' });
  const gone = await client({ client_owner: U.nora, is_retired: true });
  assert.deepEqual(await look(U.yusuf, await numberOf(gone)), { state: 'retired' });
  // Two clients with one number: the one in use answers, not the older retired one.
  const twice = phone();
  const older = await client({ client_owner: U.salma, is_retired: true, phone_number: twice });
  await q(`update records set created_at = created_at - interval '1 year' where id=$1`, [older]);
  const newer = await client({ client_owner: U.nora, phone_number: '+966' + twice.slice(1) });
  assert.deepEqual(await look(U.yusuf, twice), answer, 'not "retired"');
  assert.equal(await scalar('select client_id from app_sales_phone_lookups where user_id=$1 order by id desc limit 1', [U.yusuf]), newer);
  await q(`update records set data=data||'{"is_retired":true}' where id=$1`, [newer]);
  assert.deepEqual(await look(U.yusuf, twice), { state: 'retired' }, 'both retired');
  await q('delete from app_sales_phone_lookups where client_id in ($1,$2)', [older, newer]);
  const log = await q('select last_digits, state, client_id from app_sales_phone_lookups where user_id=$1 order by id', [U.yusuf]);
  assert.deepEqual(log.map((l) => l.state), ['colleague', 'free', 'no_owner', 'retired'], 'one line per number, however it is written');
  assert.equal(log[0].client_id, c); assert.equal(log[0].last_digits, number.slice(-4));
  assert.ok(!JSON.stringify(await q('select * from app_sales_phone_lookups')).includes(number.slice(1)), 'the whole number is not kept');
});

await test('lookups have a limit per person, and only Sales people who may add clients look up', async () => {
  for (let i = 0; i < 30; i++) await look(U.ahmed, '05100000' + String(i).padStart(2, '0'));
  assert.equal(await scalar('select count(*)::int from app_sales_phone_lookups where user_id=$1', [U.ahmed]), 20);
  assert.deepEqual(await look(U.ahmed, '0510000029'), { state: 'limit' });
  assert.equal((await look(U.ahmed, '0510000001')).state, 'free', 'a number already asked still answers');
  assert.equal((await look(U.yusuf, '0510000029')).state, 'free', 'each person has their own limit');
  await q(`update app_sales_phone_lookups set at = at - interval '11 minutes' where user_id=$1`, [U.ahmed]);
  assert.equal((await look(U.ahmed, '0510000029')).state, 'free', 'after ten minutes');
  await q(`insert into app_sales_phone_lookups(user_id, number_key, last_digits, state, at) select $1, 'k' || i, '0000', 'free', now() - interval '5 hours' from generate_series(1, 79) i`, [U.ahmed]);
  assert.deepEqual(await look(U.ahmed, '0510000028'), { state: 'limit' }, '100 in a day');
  await assert.rejects(look(U.outsider, '0510000001'), /Permission required/);
  await db.exec('SET ROLE anon'); await assert.rejects(scalar(`select public.app_sales_client_with_colleague('0510000001')`), /permission denied/); await reset();
  await as(U.owner); await assert.rejects(q('select * from app_sales_phone_lookups'), /permission denied/); await reset();
});

await test('the visit is logged on the colleague\'s client: the owner keeps the client and the after-visit call, and is told once', async () => {
  const c = await client({ client_owner: U.nora, client_name: 'Synthetic walk-in', client_stage: 'مهتم' });
  const number = await numberOf(c); const visitId = crypto.randomUUID();
  await assert.rejects(logVisit(U.yusuf, visitId, number), /Look the number up again/, 'never without a lookup');
  await look(U.yusuf, number);
  await assert.rejects(logVisit(U.yusuf, visitId, number, { project_id: null }), /Choose the project/);
  await assert.rejects(logVisit(U.yusuf, visitId, number, { scheduled_datetime: 'soon' }), /time of the visit/);
  await assert.rejects(logVisit(U.yusuf, visitId, number, { units: [crypto.randomUUID()] }), /Choose the units/);
  for (const result of ['Any other text', 'reserved', ['interested']]) await assert.rejects(logVisit(U.yusuf, visitId, number, { visit_result: result }), /Choose the result/, 'only what the form offers');
  const before = (await noticesFor(U.nora)).length;
  assert.deepEqual(await logVisit(U.yusuf, visitId, number, { visit_result: 'interested', client_owner: U.yusuf, client_id: 'x', rating: 5 }), { status: 'saved', visit_id: visitId, told: 'owner' });
  assert.deepEqual(await logVisit(U.yusuf, visitId, number), { status: 'saved', visit_id: visitId, again: true }, 'pressed twice');
  const visit = await data(visitId);
  assert.deepEqual([visit.client_id, visit.sales_representative, visit.received_for_colleague, visit.project_id, visit.client_owner, visit.rating], [c, U.yusuf, true, P1, undefined, undefined]);
  assert.equal((await data(c)).client_owner, U.nora, 'the client stays');
  const call = (await openOf(c)).find((t) => typeOf(t) === 'follow_up_call_after_visit');
  assert.ok(call, 'the after-visit call exists');
  assert.notEqual(call.data.sales_rep, U.yusuf, 'and is not the receiver\'s');
  const told = (await noticesFor(U.nora)).slice(before);
  assert.deepEqual(told.map((n) => [n.title_en, n.url]), [['yusuf received your client Synthetic walk-in', '/model/clients/' + c]]);
  assert.equal((await look(U.yusuf, number)).state, 'colleague', 'the receiver still cannot open the client');
  await assert.rejects(logVisit(U.yusuf, crypto.randomUUID(), number), /already recorded for that day/);
});

await test('the owner is away: their cover is told; no owner: the manager; another person\'s lookup is not enough', async () => {
  const c = await client({ client_owner: U.nora });
  await q(`insert into app_member_absences(workspace_id,user_id,starts_at,ends_at,cover_user_id) values($1,$2,now()-interval '1 day',now()+interval '1 day',$3)`, [SALES, U.nora, U.salma]);
  await look(U.yusuf, await numberOf(c));
  await assert.rejects(logVisit(U.ahmed, crypto.randomUUID(), await numberOf(c)), /Look the number up again/);
  assert.equal((await logVisit(U.yusuf, crypto.randomUUID(), await numberOf(c))).told, 'cover');
  assert.match((await noticesFor(U.salma)).at(-1).title_en, /of the colleague you cover/);
  await q('delete from app_member_absences where user_id=$1', [U.nora]);
  const none = await client({}); await q(`update records set data=data-'client_owner' where id=$1`, [none]);
  await look(U.yusuf, await numberOf(none));
  assert.equal((await logVisit(U.yusuf, crypto.randomUUID(), await numberOf(none))).told, 'manager');
});

await test('a manager chooses the owner of a new client from the active sales employees; nobody else chooses', async () => {
  const choices = async (user) => { await as(user); try { return await scalar('select public.app_sales_owner_choices()'); } finally { await reset(); } };
  const names = (await choices(U.manager)).map((c) => c.name_en);
  assert.ok(names.includes('nora') && names.includes('yusuf') && !names.includes('outsider'), names.join());
  assert.deepEqual(await choices(U.yusuf), []);
  const clients = await model('clients');
  const add = async (user, owner, action = 'none') => { const id = crypto.randomUUID(); await as(user); try { await scalar('select app_private.sales_save($1,$2,$3,$4,$5)', [clients, id, JSON.stringify({ client_name: 'New', phone_number: phone(), creation_source: 'manual', initial_action: action, client_owner: owner }), user, null]); } finally { await reset(); } return id; };
  await db.exec('GRANT USAGE ON SCHEMA app_private TO authenticated; GRANT EXECUTE ON FUNCTION app_private.sales_save(uuid,uuid,jsonb,uuid,integer) TO authenticated');
  assert.equal((await data(await add(U.manager, U.nora))).client_owner, U.nora);
  assert.equal((await data(await add(U.manager, U.nora, 'call'))).client_owner, U.nora, 'routing keeps the chosen owner');
  await assert.rejects(add(U.manager, U.outsider), /Choose an active sales employee/);
  await assert.rejects(add(U.yusuf, U.nora), /assigned automatically/);

  // The key alone decides: two roles that differ only by clients.reassign, neither of them a manager.
  const person = async (n, name, permissions) => {
    await q('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [uuid(n), name, `${name}@example.test`, uuid(100)]);
    await as(U.owner);
    await access('role_save', { name_en: name, name_ar: name, permissions });
    await access('member_save', { user_id: uuid(n), role_ids: [await scalar('select id from app_workspace_roles where workspace_id=$1 and name_en=$2', [SALES, name])] });
    await reset();
    return uuid(n);
  };
  const basic = [{ key: 'clients.view', scope: 'own' }, { key: 'clients.edit', scope: 'own' }];
  const chooser = await person(41, 'chooser', [...basic, { key: 'clients.reassign' }]);
  const plain = await person(42, 'plain', basic);
  const isManager = async (user) => { await as(user); try { return await scalar('select app_private.sales_manager()'); } finally { await reset(); } };
  assert.deepEqual([await isManager(chooser), await isManager(plain)], [false, false]);
  assert.ok((await choices(chooser)).length > 0); assert.deepEqual(await choices(plain), []);
  assert.equal((await data(await add(chooser, U.nora))).client_owner, U.nora);
  assert.equal((await data(await add(chooser, U.nora, 'call'))).client_owner, U.nora);
  await assert.rejects(add(chooser, U.outsider), /Choose an active sales employee/);
  await assert.rejects(add(plain, U.nora), /assigned automatically/);
  assert.equal((await data(await add(plain, undefined))).client_owner, plain, 'without the key the client stays theirs');
});

await test('an old client whose owner has left or can no longer take clients is still edited and saved; a new client with such an owner is refused', async () => {
  const clients = await model('clients');
  const save = async (user, id, d, version) => { await as(user); try { return await scalar('select app_private.sales_save($1,$2,$3,$4,$5)', [clients, id, JSON.stringify(d), user, version]); } finally { await reset(); } };
  const row = async (id) => (await q('select data, version from records where id=$1', [id]))[0];
  const gone = {
    'left the company': [() => q('update users set is_active=false where id=$1', [U.nora]), () => q('update users set is_active=true where id=$1', [U.nora])],
    'left Sales': [() => q(`update app_workspace_members set status='removed' where workspace_id=$1 and user_id=$2`, [SALES, U.nora]), () => q(`update app_workspace_members set status='active' where workspace_id=$1 and user_id=$2`, [SALES, U.nora])],
  };
  for (const [how, [go, back]] of Object.entries(gone)) {
    const old = await client({ client_owner: U.nora, client_name: 'Synthetic old client' });
    await go();
    const before = await row(old);
    assert.equal(before.data.client_owner, U.nora);
    // The form sends the whole record back, its owner untouched.
    await save(U.manager, old, { ...before.data, client_name: 'Synthetic, corrected' }, before.version);
    const after = await row(old);
    assert.equal(after.data.client_name, 'Synthetic, corrected', how);
    assert.equal(after.data.client_owner, U.nora, 'the owner is as it was');
    await assert.rejects(save(U.manager, crypto.randomUUID(), { client_name: 'New', phone_number: phone(), creation_source: 'manual', initial_action: 'none', client_owner: U.nora }, null), /Choose an active sales employee/, how);
    await back();
  }
});

await test('this migration adds only the owner check to sales_save', async () => {
  const added = (await SALES_SAVE()).split('\n').filter((line) => !saveBefore.split('\n').includes(line));
  assert.equal(added.length, 1); assert.match(added[0], /sales_routable.*Choose an active sales employee as the owner/);
});

console.log(`\n${passed} sales journey database checks passed. Embedded PostgreSQL, synthetic data only; nothing is sent.`);
await db.close();
