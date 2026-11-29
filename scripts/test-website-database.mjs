// Local PGlite checks for the company website migrations (20261102900000…900300, 20261103500000 and
// 20261103610000): the Website workspace and its thirteen permissions, drafts and releases (publish,
// schedule, roll back, restore), what the public site may read, prices and availability from the unit
// rows, visit slots, requests reaching Sales (or waiting for review, never lost), the hand-over to lead
// to keys' list of reservation requests, campaign credit, visitor counts, short links, media, and the
// owners' area. Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-website-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};

// What production has and this chain leaves out: the company profile, places, file details,
// instalments, signed reservation copies and the call task types (20261101100000_remove_manychat.sql).
// Each stand-in copies production's columns: a column production lacks hides a bug here.
await db.exec(`CREATE TABLE public.app_company_profile(id boolean PRIMARY KEY DEFAULT true, display_name_ar text NOT NULL DEFAULT '',
  display_name_en text NOT NULL DEFAULT '', legal_name_ar text NOT NULL DEFAULT '', legal_name_en text NOT NULL DEFAULT '', logo_path text,
  stamp_path text, website text, support_phone text NOT NULL DEFAULT '', support_email text NOT NULL DEFAULT '', address_ar text NOT NULL DEFAULT '',
  address_en text NOT NULL DEFAULT '', commercial_registration text NOT NULL DEFAULT '', primary_color text NOT NULL DEFAULT '',
  version int NOT NULL DEFAULT 1, updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now());
  INSERT INTO app_company_profile(id, display_name_ar, display_name_en, commercial_registration, primary_color, support_phone)
  VALUES (true, 'شركة الاختبار', 'Test Developer', '1010000000', '#1D4ED8', '0500000000');
  CREATE TABLE public.cities(id uuid PRIMARY KEY, name_ar text, name_en text);
  CREATE TABLE public.districts(id uuid PRIMARY KEY, name_ar text, name_en text);
  INSERT INTO cities VALUES ('${uuid(700)}', 'الرياض', 'Riyadh'); INSERT INTO districts VALUES ('${uuid(701)}', 'النرجس', 'Al Narjis');
  ALTER TABLE public.files ADD COLUMN IF NOT EXISTS size_bytes bigint, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
  CREATE TABLE public.app_instalment_schedules(id uuid PRIMARY KEY, reservation_id uuid UNIQUE, client_id uuid, deal_value numeric(14,2));
  CREATE TABLE public.app_instalments(id uuid PRIMARY KEY, schedule_id uuid, position int, kind text, label_ar text, label_en text, due_date date,
    amount numeric(14,2), waived_at timestamptz);
  CREATE TABLE public.app_instalment_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), instalment_id uuid, amount numeric(14,2), paid_on date,
    receipt_file_id uuid, voided_at timestamptz);
  CREATE TABLE public.app_reservation_signed_copies(transaction_id uuid PRIMARY KEY, file_id uuid NOT NULL, document_hash text NOT NULL DEFAULT '');
  INSERT INTO models(name) VALUES ('reservations'), ('appointments') ON CONFLICT (name) DO NOTHING;
  DO $f$ BEGIN IF to_regprocedure('app_private.call_task_types()') IS NULL THEN
    CREATE FUNCTION app_private.call_task_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS $b$ SELECT ARRAY['appointment_booking_call','follow_up_call_after_visit',
      'evening_intro_call','promised_answer','no_show_recovery_call','missed_call_callback','appointment_confirmation_call','same_day_appointment_confirmation'] $b$;
  END IF; END $f$;`);
await load('_workspace_kinds.sql');

// Someone who managed the old website settings through a Technical role keeps that access.
const TECH = (await db.query(`select id from app_workspaces where kind='technical'`)).rows[0]?.id;
assert.ok(TECH, 'the chain has a Technical workspace');
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
  VALUES ('website.manage', 'technical', false, false, 'Website content', 'محتوى الموقع', 85) ON CONFLICT DO NOTHING;
  INSERT INTO app_workspace_roles(id, workspace_id, key, name_en, name_ar) VALUES ('${uuid(800)}', '${TECH}', 'site_admin', 'Site admin', 'مدير الموقع');
  INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope) VALUES ('${uuid(800)}', 'website.manage', 'all');
  INSERT INTO app_workspace_members(id, workspace_id, user_id, status) VALUES ('${uuid(801)}', '${TECH}', '${PEOPLE.other}', 'active');
  INSERT INTO app_workspace_member_roles(member_id, role_id) VALUES ('${uuid(801)}', '${uuid(800)}');`);

// Inventory: projects, units with every status, and the options the labels come from.
await db.exec(`UPDATE models SET schema = '{"sections":[{"id":"main","fields":[
    {"id":"s","name":"unit_status","type":"dropdown","options":[{"value":"available","label_ar":"متاحة","label_en":"Available"},{"value":"sold","label_ar":"مباعة","label_en":"Sold"}]},
    {"id":"t","name":"unit_type","type":"dropdown","options":[{"value":"شقة","label_ar":"شقة","label_en":"Apartment"},{"value":"فيلا","label_ar":"فيلا","label_en":"Villa"}]},
    {"id":"f","name":"floor","type":"dropdown","options":[{"value":"ground","label_ar":"أرضي","label_en":"Ground"},{"value":"first","label_ar":"الأول","label_en":"First"}]},
    {"id":"c","name":"unit_components","type":"multiselect","options":[{"value":"مطبخ","label_ar":"مطبخ","label_en":"Kitchen"}]}]}]}' WHERE name = 'units';
  UPDATE models SET schema = '{"sections":[{"id":"main","fields":[
    {"id":"ps","name":"project_status","type":"dropdown","options":[{"value":"under_construction","label_ar":"تحت الإنشاء","label_en":"Under Construction"}]}]}]}' WHERE name = 'all_projects';`);
const P1 = uuid(900), P2 = uuid(901);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'all_projects'`, [P1, JSON.stringify({
  project_name: 'مينا 52 - النرجس', project_status: 'under_construction', location: { city: uuid(700), district: uuid(701) },
  latitude: 24.85, longitude: 46.65, internal_sales_notes: 'SECRET NOTE', objection_handling_notes: 'SECRET', construction_progress: 40,
  features: [{ _row_id: 'x', feature: 'نظام دخول ذكي', keywords: 'الأمن' }], nearby_landmarks: [{ landmark: 'مسجد', distance: '2 دقيقة' }],
  ad_license_number: '7200000000', payment_plan_schedule: [{ plan: 'خطة 30/70', down: 30, during_construction: 40, on_handover: 30 }],
})]);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'all_projects'`, [P2, JSON.stringify({ project_name: 'Sold Out Tower' })]);
// Fixtures only: the inventory guard rightly refuses a new unit that is not available.
await db.exec(`SET session_replication_role = replica`);
const unit = async (n, project, data) => db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'units'`,
  [uuid(n), JSON.stringify({ project_id: project, unit_type: 'شقة', bedrooms: 2, unit_area: 90 + n % 10, unit_components: ['مطبخ'], floor: 'first', notes: 'PRIVATE', ...data })]);
await unit(1001, P1, { unit_code: 'U-1001', unit_number: 1, unit_status: 'available', total_price: 1_200_000 });
await unit(1002, P1, { unit_code: 'U-1002', unit_number: 2, unit_status: 'available', total_price: 1_500_000, unit_type: 'فيلا', bedrooms: 4, floor: 'ground' });
await unit(1003, P1, { unit_code: 'U-1003', unit_number: 3, unit_status: 'reserved', total_price: 1_100_000 });
await unit(1004, P1, { unit_code: 'U-1004', unit_number: 4, unit_status: 'sold', total_price: 1_000_000 });
await unit(1005, P1, { unit_code: 'U-1005', unit_number: 5, unit_status: 'blocked', total_price: 900_000 });
await unit(1006, P1, { unit_code: 'U-1006', unit_number: 6, unit_status: 'under_offer', total_price: 1_300_000 });
await unit(1011, P2, { unit_code: 'U-1011', unit_status: 'sold', total_price: 2_000_000 });
await db.exec(`SET session_replication_role = origin`);

await load('_company_website.sql');
await load('_website_reads.sql');
await load('_website_admin.sql');
await load('_website_owners.sql');
await load('_website_reservation_requests.sql');

// What campaign credit reads (20261103610000), as production has it. client_attributions, its view and
// its append-only trigger, and the campaign tables, come from the foundation's own DDL, with production's
// later changes on top (the source list as 20261101100000_remove_manychat.sql left it, the foreign keys).
// app_ad_tags and mos_resolve_ad are production's current definitions, because their own migrations were
// reshaped later; app_meta_objects is 20261019230000_meta_insights.sql's.
const migration = (file) => readFileSync('supabase/migrations/' + file, 'utf8');
const statement = (file, pattern) => {
  const m = pattern.exec(migration(file));
  if (!m) throw new Error(`${file} has no ${pattern}`);
  return m[0];
};
for (const table of ['mos_campaigns', 'mos_campaign_executions', 'mos_ad_sets', 'mos_execution_ads', 'client_attributions']) {
  await db.exec(statement('20261005154822_foundation_02.sql', new RegExp(`CREATE TABLE IF NOT EXISTS public\\."${table}" \\([\\s\\S]*?\\n\\);`)));
}
await db.exec(statement('20261005155125_foundation_08.sql', /CREATE OR REPLACE VIEW public\."client_attributions_effective"[\s\S]*?;\n/));
await db.exec(statement('20261005155112_foundation_06.sql', /CREATE OR REPLACE FUNCTION public\.mos_tg_attribution_immutable\(\)[\s\S]*?\$function\$;/));
await db.exec(statement('20261005155146_foundation_09.sql', /CREATE OR REPLACE TRIGGER client_attributions_immutable_tg [^\n]*/));
await db.exec(`ALTER TABLE public.client_attributions DROP CONSTRAINT client_attributions_source_check;
  ALTER TABLE public.client_attributions ADD CONSTRAINT client_attributions_source_check
    CHECK (source = ANY (ARRAY['lead_form', 'manual', 'import', 'inferred', 'whatsapp_ad']));
  ALTER TABLE public.client_attributions ADD FOREIGN KEY (campaign_id) REFERENCES public.mos_campaigns(id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (execution_id) REFERENCES public.mos_campaign_executions(id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (ad_id) REFERENCES public.mos_execution_ads(id) ON DELETE RESTRICT;
  CREATE TABLE public.app_ad_tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id) ON DELETE CASCADE,
    meta_ad_id text NOT NULL CHECK (meta_ad_id ~ '^[0-9]{5,25}$'), label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
    campaign_id uuid REFERENCES public.mos_campaigns(id) ON DELETE SET NULL, project_id uuid, active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid, UNIQUE (workspace_id, meta_ad_id));
  CREATE FUNCTION public.mos_resolve_ad(p_platform_ad_id text)
   RETURNS TABLE(ad_id uuid, ad_name text, ad_set_id uuid, ad_set_name text, execution_id uuid, platform text, platform_campaign_id text,
     campaign_id uuid, campaign_name text, project_id uuid, project_ids jsonb, content_id uuid)
   LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
  AS $function$
    SELECT a.id, a.label, a.ad_set_id, s.name, a.execution_id, e.platform, e.platform_campaign_id, c.id, c.name,
      COALESCE(c.project_id, NULLIF(c.project_ids->>0, '')::uuid), c.project_ids, a.content_id
    FROM public.mos_execution_ads a
    JOIN public.mos_campaign_executions e ON e.id = a.execution_id
    JOIN public.mos_campaigns c            ON c.id = e.campaign_id
    LEFT JOIN public.mos_ad_sets s         ON s.id = a.ad_set_id
    WHERE a.platform_ad_id = p_platform_ad_id AND a.archived_at IS NULL
    LIMIT 1;
  $function$;`);
await db.exec(statement('20261019230000_meta_insights.sql', /CREATE TABLE public\.app_meta_objects \([\s\S]*?\n\);/));
await load('_website_lead_attribution.sql');
// Google campaign credit (20261129700100) reads the Google campaigns the app created.
await db.exec(statement('20261112300500_ad_platform_objects.sql', /CREATE TABLE public\.app_ad_platform_objects \([\s\S]*?\n\);/));
await load('_website_google_campaign_credit.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const admin = async (user, action, p = {}) => {
  await as(user);
  try { return (await db.query('select public.app_site_admin($1, $2) as r', [action, JSON.stringify(p)])).rows[0].r; }
  finally { await reset(); }
};
const refused = async (fn, pattern) => {
  try { await fn(); } catch (e) { assert.match(`${e.code ?? ''} ${e.message}`, pattern); return; } finally { await reset(); }
  assert.fail(`expected a refusal matching ${pattern}`);
};
const pub = async (action, p = {}) => (await db.query('select public.app_site_public($1, $2) as r', [action, JSON.stringify(p)])).rows[0].r;

let passed = 0, failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n  ${e.stack ?? e}`); await reset().catch(() => {}); }
};

const WEB = await scalar(`select id from app_workspaces where kind='website'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id=$1 and key=$2', [WEB, key]);
const KEYS = ['website.view', 'website.content.edit', 'website.design.edit', 'website.news.edit', 'website.campaigns.manage', 'website.publish',
  'website.settings.manage', 'website.booking.manage', 'website.leads.view', 'website.leads.manage', 'website.analytics.view',
  'website.owners.manage', 'website.owners.requests'];

// People: the owner (system owner), an editor (view + content), a designer (view + design),
// a writer (view + news), a marketer (view + campaigns), a publisher (view + publish).
let nextUser = 20;
const person = async (keys) => {
  const id = uuid(nextUser++);
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, `p${id.slice(-4)}`, `p${id.slice(-4)}@example.test`, uuid(100)]);
  const roleId = uuid(nextUser++), member = uuid(nextUser++);
  await db.query(`INSERT INTO app_workspace_roles(id, workspace_id, key, name_en, name_ar) VALUES ($1, $2, $3, $3, $3)`, [roleId, WEB, `r${roleId.slice(-4)}`]);
  for (const k of keys) await db.query(`INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope) VALUES ($1, $2, $3)`, [roleId, k.replace(/:.*/, ''), k.includes(':') ? k.split(':')[1] : 'all']);
  await db.query(`INSERT INTO app_workspace_members(id, workspace_id, user_id, status) VALUES ($1, $2, $3, 'active')`, [member, WEB, id]);
  await db.query(`INSERT INTO app_workspace_member_roles(member_id, role_id) VALUES ($1, $2)`, [member, roleId]);
  return id;
};
const OWNER = PEOPLE.owner;
const EDITOR = await person(['website.view', 'website.content.edit']);
const DESIGNER = await person(['website.view', 'website.design.edit']);
const WRITER = await person(['website.view', 'website.news.edit']);
const MARKETER = await person(['website.view', 'website.campaigns.manage']);
const PUBLISHER = await person(['website.view', 'website.publish']);

await check('one row makes the workspace; its manager holds all thirteen keys and its default role none', async () => {
  assert.ok(WEB);
  const keys = (await q('select permission_key from app_workspace_role_permissions where role_id=$1 order by 1', [await role('manager')])).map((r) => r.permission_key);
  for (const k of KEYS) assert.ok(keys.includes(k), k);
  assert.equal(await scalar(`select count(*)::int from app_workspace_role_permissions where role_id=$1 and permission_key like 'website.%'`, [await role('member')]), 0);
  assert.deepEqual((await q(`select key from app_permission_catalog where workspace_kind='website' and scoped order by 1`)).map((r) => r.key), ['website.leads.view', 'website.owners.requests']);
});

await check('whoever held the old website key manages the new workspace', async () => {
  const roles = await q(`select r.key from app_workspace_members m join app_workspace_member_roles mr on mr.member_id=m.id
    join app_workspace_roles r on r.id=mr.role_id where m.workspace_id=$1 and m.user_id=$2`, [WEB, PEOPLE.other]);
  assert.deepEqual(roles.map((r) => r.key), ['manager']);
  assert.equal((await admin(PEOPLE.other, 'get')).can.publish, true);
});

await check('the workspace stays closed to people without its permissions', async () => {
  await refused(() => admin(PEOPLE.agent, 'get'), /WS403|permission_required: website.view/);
  await refused(() => admin(PEOPLE.agent, 'page_save', { page: { kind: 'custom', slug: 'x-page' } }), /WS403/);
  await refused(async () => { await db.exec('set role anon'); await db.query(`select public.app_site_public('site', '{}')`); }, /permission denied/);
  await refused(async () => { await as(OWNER); await db.query(`select public.app_site_public('site', '{}')`); }, /permission denied/);
  await refused(async () => { await as(OWNER); await db.query(`select * from public.app_site_leads`); }, /permission denied/);
  await refused(async () => { await as(OWNER); await db.query(`select * from public.app_site_owner_sessions`); }, /permission denied/);
});

// ---------------------------------------------------------------- drafts
const THEME = { template: 'elegant', primary: '#123456' };
await check('the site draft: design needs the design key, words need the content key', async () => {
  const d0 = (await admin(OWNER, 'get')).draft;
  await refused(() => admin(EDITOR, 'site_save', { version: d0.version, draft: { theme: THEME } }), /permission_required: website.design.edit/);
  const d1 = (await admin(DESIGNER, 'site_save', { version: d0.version, draft: { theme: THEME, menus: { header: [] } } })).draft;
  assert.equal(d1.data.theme.template, 'elegant');
  await refused(() => admin(DESIGNER, 'site_save', { version: d1.version, draft: { ...d1.data, tagline: { ar: 'بيتك', en: 'Home' } } }), /permission_required: website.content.edit/);
  const d2 = (await admin(EDITOR, 'site_save', { version: d1.version, draft: { ...d1.data, tagline: { ar: 'بيتك القادم', en: 'Your next home' }, price_display: 'unit' } })).draft;
  assert.equal(d2.data.tagline.en, 'Your next home');
  await refused(() => admin(EDITOR, 'site_save', { version: d1.version, draft: d2.data }), /WS409|version_mismatch/);
});

let HOME_ID, ABOUT_ID, OWN_ID, LANDING_ID, POST_ID;
const blocks = (...types) => types.map((type, i) => ({ id: `blk${type.replace(/_/g, '')}${i}`.slice(0, 16).padEnd(6, '0'), type, props: {} }));
await check('pages: each kind needs its own key; addresses are checked', async () => {
  HOME_ID = (await admin(EDITOR, 'page_save', { page: { kind: 'home', title_ar: 'الرئيسية', blocks: [...blocks('hero'), { id: 'units00001', type: 'units', props: { limit: 1, sort: 'price_desc' } }] } })).page.id;
  ABOUT_ID = (await admin(EDITOR, 'page_save', { page: { kind: 'about', blocks: blocks('text') } })).page.id;
  await refused(() => admin(EDITOR, 'page_save', { page: { kind: 'home' } }), /slug_taken|WS409/);
  OWN_ID = (await admin(EDITOR, 'page_save', { page: { kind: 'custom', slug: 'investors', title_ar: 'المستثمرون', title_en: 'Investors', blocks: blocks('text') } })).page.id;
  await refused(() => admin(EDITOR, 'page_save', { page: { kind: 'custom', slug: 'projects' } }), /WS422|invalid_page/);
  await refused(() => admin(EDITOR, 'page_save', { page: { kind: 'custom', slug: 'Bad Slug' } }), /WS422/);
  await refused(() => admin(EDITOR, 'page_save', { page: { kind: 'landing', slug: 'offer' } }), /permission_required: website.campaigns.manage/);
  LANDING_ID = (await admin(MARKETER, 'page_save', { page: { kind: 'landing', slug: 'offer', title_ar: 'عرض', settings: { campaign: 'winter-2026', hide_nav: true }, blocks: blocks('form') } })).page.id;
  await refused(() => admin(MARKETER, 'page_save', { page: { kind: 'custom', slug: 'offer' } }), /permission_required: website.content.edit/);
  await refused(() => admin(EDITOR, 'page_save', { page: { kind: 'custom', slug: 'offer' } }), /slug_taken/);
  await refused(() => admin(EDITOR, 'page_save', { page: { kind: 'post', slug: 'launch' } }), /permission_required: website.news.edit/);
  POST_ID = (await admin(WRITER, 'page_save', { page: { kind: 'post', slug: 'launch', title_ar: 'إطلاق', settings: { date: '2026-11-01' }, blocks: blocks('text') } })).page.id;
  const home = (await admin(EDITOR, 'page_get', { id: HOME_ID })).page;
  await refused(() => admin(EDITOR, 'page_save', { version: home.version, page: { id: HOME_ID, enabled: false } }), /home_always_on/);
  await refused(() => admin(EDITOR, 'page_save', { version: home.version + 5, page: { id: HOME_ID, title_ar: 'x' } }), /version_mismatch/);
});

await check('project pages are content; an address is unique and a project must exist', async () => {
  await refused(() => admin(DESIGNER, 'project_save', { project_id: P1, site: { slug: 'mena-52' } }), /permission_required: website.content.edit/);
  const page = (await admin(EDITOR, 'project_save', { project_id: P1, site: { slug: 'mena-52', name_en: 'Mena 52', enabled: true, summary_ar: 'وصف',
    blocks: [{ id: 'phero00001', type: 'p_hero', props: {} }, { id: 'pprog00001', type: 'p_progress', props: { items: [{ date: '2026-10', title: { ar: 'الهيكل', en: 'Structure' } }] } }] } })).site;
  assert.equal(page.enabled, true);
  await refused(() => admin(EDITOR, 'project_save', { project_id: P2, site: { slug: 'mena-52' } }), /WS409|slug_taken/);
  await refused(() => admin(EDITOR, 'project_save', { project_id: uuid(1001), site: { slug: 'a-unit' } }), /not_a_project/);
  await admin(EDITOR, 'project_save', { project_id: P2, site: { slug: 'sold-out-tower', enabled: true } });
});

// ---------------------------------------------------------------- releases
let R1;
await check('nothing reaches the site before a release; publishing needs its key', async () => {
  const site = await pub('site');
  assert.equal(site.release, null);
  assert.equal(site.projects.length, 0, 'drafts are not on the site');
  assert.equal((await pub('site', { preview: true })).projects.length, 2, 'a preview shows the drafts');
  const changes = (await admin(OWNER, 'get')).changes;
  assert.ok(changes.some((c) => c.item === 'site'));
  assert.ok(changes.some((c) => c.item === 'page' && c.id === OWN_ID && c.change === 'added'));
  assert.ok(changes.some((c) => c.item === 'project' && c.id === P1));
  await refused(() => admin(EDITOR, 'publish', {}), /permission_required: website.publish/);
  await refused(async () => { const s = (await admin(OWNER, 'get')).settings; await admin(OWNER, 'set_online', { version: s.version, published: true }); }, /publish_first/);
  R1 = (await admin(PUBLISHER, 'publish', { note: 'First' })).release;
  assert.ok(R1.id);
  assert.ok(R1.changes.length >= 6);
  const live = await pub('site');
  assert.equal(live.release, R1.id);
  assert.equal(live.draft.theme.template, 'elegant');
  assert.deepEqual(live.projects.map((p) => p.slug), ['mena-52', 'sold-out-tower']);
  assert.deepEqual(live.pages.map((p) => p.kind).sort(), ['about', 'custom', 'home', 'landing']);
  assert.deepEqual(live.posts.map((p) => p.slug), ['launch']);
  assert.equal(live.stats.projects, 2);
  assert.equal(live.stats.available, 2);
  assert.equal((await admin(OWNER, 'get')).changes.length, 0, 'nothing waits after publishing');
});

await check('a draft edit stays off the site until the next release', async () => {
  const p = (await admin(OWNER, 'page_get', { id: OWN_ID })).page;
  await admin(EDITOR, 'page_save', { version: p.version, page: { id: OWN_ID, title_en: 'For investors' } });
  assert.equal((await pub('page', { kind: 'own', slug: 'investors' })).page.title.en, 'Investors');
  assert.equal((await pub('page', { kind: 'own', slug: 'investors', preview: true })).page.title.en, 'For investors');
  const changes = (await admin(OWNER, 'get')).changes;
  assert.deepEqual(changes.map((c) => [c.item, c.change]), [['page', 'changed']]);
});

await check('a scheduled release waits for its hour; cancelling it keeps the live one', async () => {
  const later = new Date(Date.now() + 3600_000).toISOString();
  const r = (await admin(OWNER, 'publish', { publish_at: later, note: 'Tonight' })).release;
  assert.equal((await pub('site')).release, R1.id, 'not due yet');
  assert.equal((await admin(OWNER, 'get')).scheduled.length, 1);
  await db.query(`UPDATE app_site_releases SET publish_at = now() WHERE id = $1`, [r.id]);
  assert.equal((await pub('site')).release, r.id, 'due now');
  assert.equal((await pub('page', { kind: 'own', slug: 'investors' })).page.title.en, 'For investors');
  await db.query(`UPDATE app_site_releases SET publish_at = now() + interval '1 hour' WHERE id = $1`, [r.id]);
  await admin(OWNER, 'cancel_release', { release_id: r.id });
  assert.equal((await pub('site')).release, R1.id);
  await refused(() => admin(OWNER, 'cancel_release', { release_id: R1.id }), /not_scheduled/);
  await refused(() => admin(OWNER, 'publish', { publish_at: new Date(Date.now() + 100 * 86400_000).toISOString() }), /too_far/);
});

await check('renaming an address keeps the old one working; rolling back republishes an old release', async () => {
  const page = (await admin(OWNER, 'project_get', { project_id: P1 })).site;
  await admin(EDITOR, 'project_save', { project_id: P1, version: page.version, site: { ...page, slug: 'mena-52-narjis' } });
  const own = (await admin(OWNER, 'page_get', { id: OWN_ID })).page;
  await admin(EDITOR, 'page_save', { version: own.version, page: { id: OWN_ID, slug: 'invest' } });
  const r2 = (await admin(OWNER, 'publish', {})).release;
  assert.equal((await pub('redirect', { path: '/ar/projects/mena-52' })).to, '/ar/projects/mena-52-narjis');
  assert.equal((await pub('redirect', { path: '/en/investors' })).to, '/en/invest');
  assert.ok((await pub('project', { slug: 'mena-52-narjis' })).project);
  assert.equal((await pub('project', { slug: 'mena-52' })).project, null);
  const back = (await admin(OWNER, 'rollback', { release_id: R1.id })).release;
  assert.equal(back.restored_from, R1.id);
  assert.ok((await pub('project', { slug: 'mena-52' })).project, 'the old release is live again');
  assert.equal((await pub('redirect', { path: '/ar/projects/mena-52-narjis' })).to, '/ar/projects/mena-52');
  const list = (await admin(EDITOR, 'releases')).releases;
  assert.deepEqual(list.slice(0, 3).map((r) => r.id), [back.id, r2.id, r2.id - 1]);
  // Forward again, so later checks read the renamed page.
  await admin(OWNER, 'rollback', { release_id: r2.id });
  assert.ok((await pub('project', { slug: 'mena-52-narjis' })).project);
});

await check('restore brings one item\'s draft back to what is live', async () => {
  const own = (await admin(OWNER, 'page_get', { id: OWN_ID })).page;
  await admin(EDITOR, 'page_save', { version: own.version, page: { id: OWN_ID, title_ar: 'مسودة لا تُنشر' } });
  assert.equal((await admin(OWNER, 'get')).changes.length, 1);
  await refused(() => admin(EDITOR, 'restore', { item: { item: 'page', id: OWN_ID } }), /permission_required: website.publish/);
  await admin(OWNER, 'restore', { item: { item: 'page', id: OWN_ID } });
  assert.equal((await admin(OWNER, 'page_get', { id: OWN_ID })).page.title_ar, 'المستثمرون');
  assert.equal((await admin(OWNER, 'get')).changes.length, 0);
});

// ---------------------------------------------------------------- what the site reads
await check('the public site reads published facts only, with live availability and prices', async () => {
  const site = await pub('site');
  assert.equal(site.company.name_en, 'Test Developer');
  assert.equal(site.company.registration, '1010000000');
  const card = site.projects.find((p) => p.slug === 'mena-52-narjis');
  assert.deepEqual(card.name, { ar: 'مينا 52 - النرجس', en: 'Mena 52' });
  assert.deepEqual(card.place, { city: { ar: 'الرياض', en: 'Riyadh' }, district: { ar: 'النرجس', en: 'Al Narjis' } });
  assert.deepEqual(card.counts, { total: 5, available: 2, reserved: 2, sold: 1 });
  assert.deepEqual(card.price, { min: 1200000, max: 1500000 });
  assert.equal(card.progress, 40);
  const soldOut = site.projects.find((p) => p.slug === 'sold-out-tower');
  assert.equal(soldOut.price, undefined, 'a project with nothing available shows no price');

  const { project } = await pub('project', { slug: 'mena-52-narjis' });
  const text = JSON.stringify(project);
  for (const secret of ['SECRET', 'PRIVATE']) assert.ok(!text.includes(secret), `no ${secret} on the site`);
  assert.equal(project.units.length, 5, 'blocked units never show');
  assert.deepEqual(project.units.map((u) => u.state), ['available', 'available', 'on_hold', 'reserved', 'sold']);
  assert.deepEqual(project.units.filter((u) => u.price).map((u) => u.ref), ['u-1001', 'u-1002']);
  assert.equal(project.units[0].type.en, 'Apartment');
  assert.equal(project.units[0].floor_no, 2, 'floors keep their order for the floor grid');
  assert.deepEqual(project.landmarks, [{ text: 'مسجد', detail: '2 دقيقة' }]);
  assert.deepEqual(project.payment.plans, [{ name: 'خطة 30/70', down: 30, during: 40, on_handover: 30 }]);
  assert.equal(project.blocks.length, 2, 'the page keeps its arrangement');
});

await check('an "available units" block gets live units in its order, the home page included', async () => {
  const { page } = await pub('page', { kind: 'home' });
  const units = page.units.units00001;
  assert.equal(units.length, 1);
  assert.equal(units[0].ref, 'u-1002', 'highest price first, at most one');
  assert.equal(units[0].project.slug, 'mena-52-narjis');
  assert.equal(units[0].price, 1500000);
  const villas = (await admin(OWNER, 'preview_data', { page: { id: HOME_ID, kind: 'home', slug: 'home', blocks: [{ id: 'units00002', type: 'units', props: { types: ['شقة'], limit: 5 } }] } })).page;
  assert.deepEqual(villas.units.units00002.map((u) => u.ref), ['u-1001']);
});

await check('the price choice: range hides unit prices, hidden hides both; a project can choose its own', async () => {
  const d = (await admin(OWNER, 'get')).draft;
  await admin(OWNER, 'site_save', { version: d.version, draft: { ...d.data, price_display: 'range', show_sold_units: false } });
  let { project } = await pub('project', { slug: 'mena-52-narjis', preview: true });
  assert.ok(project.price);
  assert.equal(project.units.some((u) => u.price), false);
  assert.equal(project.units.some((u) => u.state === 'sold'), false, 'sold units can be left out');
  const page = (await admin(OWNER, 'project_get', { project_id: P1 })).site;
  await admin(OWNER, 'project_save', { project_id: P1, version: page.version, site: { ...page, price_display: 'hidden' } });
  ({ project } = await pub('project', { slug: 'mena-52-narjis', preview: true }));
  assert.equal(project.price, undefined);
  assert.equal(project.price_display, 'hidden');
  const back = (await admin(OWNER, 'project_get', { project_id: P1 })).site;
  await admin(OWNER, 'project_save', { project_id: P1, version: back.version, site: { ...back, price_display: 'default' } });
  const d2 = (await admin(OWNER, 'get')).draft;
  await admin(OWNER, 'site_save', { version: d2.version, draft: { ...d2.data, price_display: 'unit', show_sold_units: true } });
  assert.ok((await pub('project', { slug: 'mena-52-narjis' })).project.units.some((u) => u.price), 'the live site kept its release');
});

// ---------------------------------------------------------------- requests
const lead = (extra = {}) => ({ kind: 'interest', name: 'عميل تجريبي', phone: '0551234567', consent_contact: true, project: 'mena-52-narjis',
  unit: 'u-1001', lang: 'ar', page_path: '/ar/projects/mena-52-narjis/u-1001', attribution: { utm_source: 'meta', campaign_id: '120200000000001', ad_id: 'not-digits', evil: 'x' },
  ip_hash: 'a'.repeat(64), user_agent: 'test', ...extra });

await check('requests wait while the site is offline; going online needs the publish key', async () => {
  assert.deepEqual(await pub('lead', lead()), { ok: false, error: 'offline' });
  const s = (await admin(OWNER, 'get')).settings;
  await refused(() => admin(EDITOR, 'set_online', { version: s.version, published: true }), /permission_required: website.publish/);
  await admin(PUBLISHER, 'set_online', { version: s.version, published: true });
  assert.equal((await pub('site')).published, true);
});

await check('a request is checked before it is kept', async () => {
  assert.equal((await pub('lead', lead({ name: 'x' }))).error, 'invalid_name');
  assert.equal((await pub('lead', lead({ phone: '12' }))).error, 'invalid_phone');
  assert.equal((await pub('lead', lead({ email: 'not-an-email' }))).error, 'invalid_email');
  assert.equal((await pub('lead', lead({ consent_contact: false }))).error, 'consent_required');
  assert.equal((await pub('lead', lead({ kind: 'buy_now' }))).error, 'invalid_kind');
  assert.equal((await pub('lead', lead({ kind: 'reservation', unit: '' }))).error, 'unit_required');
  assert.equal((await pub('lead', lead({ kind: 'visit', visit_at: '2026-11-03T10:00:00Z' }))).error, 'slot_taken', 'visits are off');
  assert.equal((await pub('lead', lead({ kind: 'brochure', document: 'site/doc/' + uuid(5000) + '.pdf' }))).error, 'invalid_document');
  assert.equal(await scalar('select count(*)::int from app_site_leads'), 0);
});

let firstClient;
await check('a new number becomes a client with one call task, labelled from the site', async () => {
  const r = await pub('lead', lead());
  assert.equal(r.ok, true);
  assert.equal(r.status, 'in_sales');
  const row = (await q('select * from app_site_leads where id=$1', [r.id]))[0];
  assert.equal(row.phone, '966551234567');
  assert.equal(row.unit_id, uuid(1001));
  assert.deepEqual(row.attribution, { utm_source: 'meta', campaign_id: '120200000000001' });
  firstClient = row.client_id;
  const client = (await q(`select r.data from records r where r.id=$1`, [firstClient]))[0].data;
  assert.equal(client.creation_source, 'website');
  assert.equal(client.original_campaign_id, '120200000000001');
  const tasks = await q(`select r.id, r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1`, [firstClient]);
  assert.equal(tasks.length, 1);
  assert.deepEqual(tasks[0].data.followup_type, ['appointment_booking_call']);
  assert.match(tasks[0].data.call_list_badge, /^الموقع: تسجيل اهتمام · مينا 52/);
  assert.equal(tasks[0].data.website_request_id, r.id);
  assert.equal(row.task_id, tasks[0].id);
});

await check('the same client writing again brings their call forward instead of a second task', async () => {
  const r = await pub('lead', lead({ kind: 'callback', unit: '' }));
  assert.equal(r.status, 'in_sales');
  const tasks = await q(`select r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1`, [firstClient]);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].data.priority, 'high');
  assert.match(tasks[0].data.call_list_badge, /طلب اتصال/);
  assert.equal((await pub('lead', lead({ kind: 'callback', unit: '' }))).duplicate, true, 'the same request twice in ten minutes counts once');
});

await check('a landing page names its campaign; a download request unlocks its file', async () => {
  await admin(EDITOR, 'media_add', { path: `site/doc/${uuid(5001)}.pdf`, kind: 'doc', name: 'Brochure.pdf', bytes: 100 });
  const r = await pub('lead', lead({ kind: 'brochure', phone: '0551110000', document: `site/doc/${uuid(5001)}.pdf`, page_id: LANDING_ID, attribution: {}, ip_hash: 'd'.repeat(64) }));
  assert.equal(r.document, `site/doc/${uuid(5001)}.pdf`);
  const row = (await q('select campaign, attribution from app_site_leads where id=$1', [r.id]))[0];
  assert.equal(row.campaign, 'winter-2026');
  assert.equal(row.attribution.utm_campaign, 'winter-2026');
});

await check('reservation requests follow their setting', async () => {
  const r = await pub('lead', lead({ kind: 'reservation', phone: '0551110001', ip_hash: 'e'.repeat(64) }));
  assert.equal(r.status, 'in_sales');
  const task = (await q(`select r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'website_request_id'=$1`, [r.id]))[0];
  assert.match(task.data.call_list_badge, /طلب حجز · مينا 52 - النرجس · U-1001/);
  assert.equal(task.data.priority, 'high');
  const s = (await admin(OWNER, 'get')).settings;
  await refused(() => admin(EDITOR, 'booking_save', { version: s.version, settings: { reservations: 'off' } }), /permission_required: website.booking.manage/);
  await admin(OWNER, 'booking_save', { version: s.version, settings: { reservations: 'off' } });
  assert.equal((await pub('lead', lead({ kind: 'reservation', phone: '0551110002', ip_hash: 'e'.repeat(64) }))).error, 'invalid_kind');
  const s2 = (await admin(OWNER, 'get')).settings;
  await admin(OWNER, 'booking_save', { version: s2.version, settings: { reservations: 'request' } });
});

await check('visit slots come from the visit hours, less what is booked', async () => {
  const s = (await admin(OWNER, 'get')).settings;
  const days = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), [['09:00', '11:00']]]));
  await refused(() => admin(OWNER, 'booking_save', { version: s.version, settings: { booking: { ...s.booking, slot_minutes: 7 } } }), /invalid_setting/);
  await admin(OWNER, 'booking_save', { version: s.version, settings: { booking: { ...s.booking, enabled: true, days, slot_minutes: 60, capacity: 1, notice_hours: 0, horizon_days: 3 } } });
  const { days: open } = await pub('slots');
  assert.ok(open.length >= 2);
  const slot = open[open.length - 1].slots[0];
  assert.match(slot.time, /^(09|10):00$/);
  const r = await pub('lead', lead({ kind: 'visit', visit_at: slot.at, phone: '0551110003', unit: '', ip_hash: 'f'.repeat(64) }));
  assert.equal(r.status, 'in_sales');
  const task = (await q(`select r.data from records r join models m on m.id=r.model_id where m.name='followups' and r.data->>'website_request_id'=$1`, [r.id]))[0];
  assert.match(task.data.call_list_badge, /^الموقع: طلب زيارة \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  assert.equal(task.data.website_visit_at.slice(0, 16), new Date(slot.at).toISOString().slice(0, 16));
  assert.equal((await pub('lead', lead({ kind: 'visit', visit_at: slot.at, phone: '0551110004', unit: '', ip_hash: '1'.repeat(64) }))).error, 'slot_taken', 'a full slot is gone');
  assert.ok(!(await pub('slots')).days.some((d) => d.slots.some((x) => x.at === slot.at)));
});

await check('an address is limited; the whole site is limited', async () => {
  for (let i = 0; i < 4; i++) assert.equal((await pub('lead', lead({ phone: `05500000${10 + i}`, ip_hash: '2'.repeat(64) }))).ok, true);
  assert.equal((await pub('lead', lead({ phone: '0550000020', ip_hash: '2'.repeat(64) }))).ok, true);
  assert.equal((await pub('lead', lead({ phone: '0550000099', ip_hash: '2'.repeat(64) }))).error, 'rate_limited');
});

await check('when Sales refuses a request it waits for review, then goes through', async () => {
  await db.exec(`INSERT INTO records(model_id, data) SELECT id, '{"client_name":"A","phone_number":"966559999999"}' FROM models WHERE name='clients';
    INSERT INTO records(model_id, data) SELECT id, '{"client_name":"B","phone_number":"966559999999"}' FROM models WHERE name='clients';`);
  const r = await pub('lead', lead({ phone: '0559999999', ip_hash: 'c'.repeat(64), unit: '' }));
  assert.equal(r.ok, true, 'the customer is told it was received');
  assert.equal(r.status, 'needs_review');
  const row = (await q('select status, error, client_id from app_site_leads where id=$1', [r.id]))[0];
  assert.match(row.error, /Multiple clients/);
  assert.equal((await admin(OWNER, 'get')).review, 1);
  await refused(() => admin(EDITOR, 'lead_retry', { id: r.id }), /permission_required: website.leads.manage/);
  await db.exec(`DELETE FROM records WHERE data->>'client_name' = 'B' AND data->>'phone_number' = '966559999999'`);
  assert.equal((await admin(OWNER, 'lead_retry', { id: r.id })).status, 'in_sales');
  await refused(() => admin(OWNER, 'lead_retry', { id: r.id }), /already_in_sales/);
  assert.equal((await admin(OWNER, 'lead_spam', { id: r.id, spam: true })).status, 'spam');
  assert.equal((await admin(OWNER, 'lead_spam', { id: r.id, spam: false })).status, 'in_sales');
});

// ---------------------------------------------------------------- lead to keys' list
// With lead to keys installed (20261103300500_reservation_requests.sql) a reservation request is also a
// row of its list. This chain lacks that migration, so a stand-in with its signature and its task rule
// (a task only when the client has none open or in progress) records the hand-over.
await check('lead to keys\' list: a reservation joins it once, and the client keeps one task', async () => {
  await db.exec(`CREATE TABLE public.test_reservation_requests(p jsonb NOT NULL);
    CREATE FUNCTION app_private.reservation_request_create(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
    BEGIN
      IF p->>'name' = 'Refused Here' THEN RAISE EXCEPTION 'request_ref: refused by the stand-in' USING ERRCODE = 'WS422'; END IF;
      INSERT INTO public.test_reservation_requests VALUES (p);
      IF NOT EXISTS (SELECT 1 FROM public.records t JOIN public.models m ON m.id = t.model_id AND m.name = 'followups'
          WHERE t.data->>'client_id' = p->>'client_id' AND coalesce(t.data->>'followup_status', 'open') IN ('open', 'in_progress')) THEN
        INSERT INTO public.records(model_id, data) SELECT id, jsonb_build_object('client_id', p->>'client_id', 'followup_type', 'sales_request',
          'followup_status', 'open') FROM public.models WHERE name = 'followups';
      END IF;
      RETURN jsonb_build_object('request_id', gen_random_uuid(), 'status', 'new');
    END $f$;`);
  const tasksOf = async (client) => q(`select r.data->>'followup_status' as status, r.data->'followup_type' as type from records r
    join models m on m.id=r.model_id where m.name='followups' and r.data->>'client_id'=$1`, [client]);
  try {
    const r = await pub('lead', lead({ kind: 'reservation', name: 'Hana Test', phone: '0551110011', message: 'Is it still free?', ip_hash: '3'.repeat(64) }));
    assert.equal(r.status, 'in_sales');
    const row = (await q('select client_id, error, created_at from app_site_leads where id=$1', [r.id]))[0];
    const calls = (await q('select p from test_reservation_requests')).map((x) => x.p);
    assert.equal(calls.length, 1);
    const { requested_at, ...sent } = calls[0];
    assert.deepEqual(sent, { client_id: row.client_id, unit_id: uuid(1001), source: 'website', source_ref: `website:${r.id}`,
      name: 'Hana Test', phone: '966551110011', message: 'Is it still free?', lang: 'ar' });
    assert.equal(new Date(requested_at).getTime(), new Date(row.created_at).getTime());
    assert.equal(row.error, null);
    assert.deepEqual((await tasksOf(row.client_id)).map((t) => [t.status, t.type]), [['open', ['appointment_booking_call']]], 'the call task is the one task');

    // Other requests stay out of the list.
    const call = await pub('lead', lead({ kind: 'callback', unit: '', phone: '0551110012', ip_hash: '4'.repeat(64) }));
    assert.equal((await q('select p from test_reservation_requests')).length, 1);

    // A call task a person set to scheduled is brought forward and opened, so no second task is added.
    const client = (await q('select client_id from app_site_leads where id=$1', [call.id]))[0].client_id;
    await db.query(`UPDATE records SET data = data || '{"followup_status":"scheduled"}' WHERE data->>'website_request_id' = $1`, [call.id]);
    assert.equal((await pub('lead', lead({ kind: 'reservation', phone: '0551110012', ip_hash: '4'.repeat(64) }))).status, 'in_sales');
    assert.equal((await q('select p from test_reservation_requests')).length, 2);
    assert.deepEqual((await tasksOf(client)).map((t) => t.status), ['open']);

    // A refusal there never loses the request: Sales has it, and the request keeps the reason.
    const refusedHere = await pub('lead', lead({ kind: 'reservation', name: 'Refused Here', phone: '0551110013', ip_hash: '5'.repeat(64) }));
    assert.equal(refusedHere.status, 'in_sales');
    const kept = (await q('select status, error, task_id from app_site_leads where id=$1', [refusedHere.id]))[0];
    assert.equal(kept.status, 'in_sales');
    assert.ok(kept.task_id);
    assert.match(kept.error, /^Not added to the reservation requests: request_ref: refused by the stand-in/);
  } finally {
    await db.exec(`DROP FUNCTION app_private.reservation_request_create(jsonb); DROP TABLE public.test_reservation_requests;`);
  }
});

// ---------------------------------------------------------------- campaign credit
// Each request records the touch wave 5's report credits (client_attributions), like the WhatsApp capture:
// paid_ad with the app's campaign, execution and ad when its Meta ids map to them; otherwise how the
// visitor came, and that only as the first touch of a client the request created.
const C = { winter: uuid(7101), spring: uuid(7111), twinA: uuid(7121), twinB: uuid(7122), tagged: uuid(7131) };
const E = { winter: uuid(7102), spring: uuid(7112) }, AD = uuid(7103);
// A visitor hash of its own for each request here, so the per-visitor limit never interferes.
const ipOf = (n) => (0x7a00 + n).toString(16).padStart(4, '0').repeat(16);
const touchesOf = async (client) => q(`select touch_type, channel, source, campaign_id, execution_id, ad_id, note, occurred_at from client_attributions
  where client_record_id = $1 order by created_at, id`, [client]);
const sent = async (extra) => {
  const r = await pub('lead', lead({ unit: '', ...extra }));
  assert.equal(r.status, 'in_sales', JSON.stringify(r));
  return { r, row: (await q('select client_id, attribution_id, created_at, error from app_site_leads where id=$1', [r.id]))[0] };
};
await check('campaign credit: an app ad is a paid touch with its campaign, execution and ad, first then last', async () => {
  await db.exec(`INSERT INTO mos_campaigns(id, name) VALUES ('${C.winter}', 'Winter'), ('${C.spring}', 'Spring'), ('${C.twinA}', 'Twin A'),
      ('${C.twinB}', 'Twin B'), ('${C.tagged}', 'Tagged');
    INSERT INTO mos_campaign_executions(id, campaign_id, platform, platform_campaign_id) VALUES ('${E.winter}', '${C.winter}', 'meta', '120000000000101'),
      ('${E.spring}', '${C.spring}', 'meta', '120000000000201'), (gen_random_uuid(), '${C.twinA}', 'meta', '120000000000301'),
      (gen_random_uuid(), '${C.twinB}', 'meta', '120000000000301');
    INSERT INTO mos_execution_ads(id, execution_id, label, platform_ad_id) VALUES ('${AD}', '${E.winter}', 'Ad one', '120000000000102');
    INSERT INTO app_ad_tags(workspace_id, meta_ad_id, label, campaign_id) VALUES (app_private.workspace_of_kind('sales'), '120000000000502', 'Tagged ad', '${C.tagged}');`);
  const first = await sent({ phone: '0551120001', ip_hash: '6'.repeat(64), attribution: { utm_source: 'meta', utm_medium: 'paid', ad_id: '120000000000102', campaign_id: '120000000000101' } });
  let t = await touchesOf(first.row.client_id);
  assert.equal(t.length, 1);
  assert.deepEqual([t[0].touch_type, t[0].channel, t[0].source, t[0].campaign_id, t[0].execution_id, t[0].ad_id], ['first', 'paid_ad', 'lead_form', C.winter, E.winter, AD]);
  assert.equal(new Date(t[0].occurred_at).getTime(), new Date(first.row.created_at).getTime());
  assert.match(t[0].note, /^Website: utm_source=meta utm_medium=paid ad 120000000000102/);
  assert.ok(first.row.attribution_id);

  // The same client from another campaign's ad, known by its Meta campaign id only: the last touch.
  await sent({ kind: 'callback', phone: '0551120001', ip_hash: '6'.repeat(64), attribution: { campaign_id: '120000000000201' } });
  t = await touchesOf(first.row.client_id);
  assert.deepEqual(t.map((x) => [x.touch_type, x.channel, x.campaign_id, x.execution_id, x.ad_id]),
    [['first', 'paid_ad', C.winter, E.winter, AD], ['last', 'paid_ad', C.spring, E.spring, null]]);

  // A later request without a campaign leaves the campaign's credit alone.
  await sent({ kind: 'contact', phone: '0551120001', ip_hash: '6'.repeat(64), attribution: {} });
  assert.equal((await touchesOf(first.row.client_id)).length, 2);

  // Sending a request to Sales again adds no second touch.
  assert.equal(await scalar('select app_private.site_lead_to_sales($1)', [first.r.id]), 'in_sales');
  assert.equal((await touchesOf(first.row.client_id)).length, 2);
});

await check('campaign credit: what cannot be traced to one app campaign is never paid_ad', async () => {
  const cases = [
    [{ campaign_id: '120000000000301' }, 'other', /paid click whose campaign is not in the app/, 'a Meta campaign two app campaigns hold'],
    [{ ad_id: '120000000000999', utm_source: 'meta' }, 'other', /paid click whose campaign is not in the app\. utm_source=meta ad 120000000000999/, 'a Meta ad the app does not hold'],
    [{ utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'winter' }, 'other', /paid click/, 'utm_medium cpc, campaign named only in text'],
    [{ gclid: 'abc123' }, 'other', /paid click/, 'a Google ads click'],
    [{ fbclid: 'IwAR0abc' }, 'other', /^Website: a Facebook or Instagram link$/, 'a Facebook or Instagram link, paid or not'],
    [{ utm_source: 'newsletter', utm_medium: 'email' }, 'other', /utm_medium=email/, 'an email link'],
    [{ utm_source: 'instagram', utm_medium: 'social' }, 'organic', /utm_source=instagram utm_medium=social/, 'an organic post with tags'],
  ];
  let n = 0;
  for (const [attribution, channel, note, why] of cases) {
    const { row } = await sent({ phone: `05511300${String(++n).padStart(2, '0')}`, ip_hash: ipOf(n), attribution });
    const t = await touchesOf(row.client_id);
    assert.equal(t.length, 1, why);
    assert.equal(t[0].channel, channel, why);
    assert.equal(t[0].touch_type, 'first', why);
    assert.equal(t[0].campaign_id, null, why);
    assert.match(t[0].note, note, why);
  }
  // A Meta ad the app knows only by its tag credits the tag's campaign.
  const { row } = await sent({ phone: '0551130020', ip_hash: '9'.repeat(64), attribution: { ad_id: '120000000000502' } });
  const t = await touchesOf(row.client_id);
  assert.deepEqual([t[0].channel, t[0].campaign_id, t[0].execution_id, t[0].ad_id], ['paid_ad', C.tagged, null, null]);
});

await check('campaign credit: a Google ad is a paid touch for the app campaign that made it', async () => {
  const G = uuid(7141), GONE = uuid(7149);
  await db.exec(`INSERT INTO mos_campaigns(id, name) VALUES ('${G}', 'Google winter');
    INSERT INTO app_ad_platform_objects(platform, kind, external_id, parent, campaign_ref, status, request_key) VALUES
      ('google_ads', 'campaign', '21234567890', '1234567890', '${G}', 'ENABLED', 'google:${G}:campaign'),
      ('google_ads', 'campaign', '21234567891', '1234567890', '${GONE}', 'ENABLED', 'google:${GONE}:campaign'),
      ('meta', 'campaign', '21234567892', 'act_1', '${C.winter}', 'PAUSED', 'meta:${C.winter}:campaign');`);
  // The campaign's URL suffix (or Google's gad_campaignid) puts its id in utm_id next to the click id.
  const first = await sent({ phone: '0551150001', ip_hash: ipOf(41), attribution: { gclid: 'EAIaIQ-fixture', utm_id: '21234567890' } });
  let t = await touchesOf(first.row.client_id);
  assert.deepEqual(t.map((x) => [x.touch_type, x.channel, x.source, x.campaign_id, x.execution_id, x.ad_id]), [['first', 'paid_ad', 'lead_form', G, null, null]]);
  assert.match(t[0].note, /^Website: Google campaign 21234567890$/);
  // The same client later from a Meta ad: Meta's campaign takes the last touch, Google keeps the first.
  await sent({ kind: 'callback', phone: '0551150001', ip_hash: ipOf(41), attribution: { campaign_id: '120000000000201' } });
  t = await touchesOf(first.row.client_id);
  assert.deepEqual(t.map((x) => [x.touch_type, x.campaign_id]), [['first', G], ['last', C.spring]]);
  // An iPhone click carries gbraid or wbraid instead of gclid.
  const ios = await sent({ phone: '0551150002', ip_hash: ipOf(42), attribution: { wbraid: 'fixture', utm_id: '21234567890', utm_source: 'google' } });
  assert.deepEqual((await touchesOf(ios.row.client_id)).map((x) => [x.channel, x.campaign_id]), [['paid_ad', G]]);
  // Never credited to a Google campaign: no Google click id, a campaign the app did not make, an app campaign
  // that no longer exists, another platform's campaign with the same id, or a utm_id that is not an id.
  const cases = [
    [{ utm_source: 'google', utm_id: '21234567890' }, 'other', 'no Google click id'],
    [{ gclid: 'x', utm_id: '29999999999' }, 'other', 'a Google campaign the app did not make'],
    [{ gclid: 'x', utm_id: '21234567891' }, 'other', 'an app campaign that no longer exists'],
    [{ gclid: 'x', utm_id: '21234567892' }, 'other', "a Meta campaign's registry row"],
    [{ gclid: 'x', utm_id: 'winter-2026' }, 'other', 'utm_id that is not an id'],
  ];
  let n = 0;
  for (const [attribution, channel, why] of cases) {
    const { row } = await sent({ phone: `05511510${String(++n).padStart(2, '0')}`, ip_hash: ipOf(50 + n), attribution });
    const touches = await touchesOf(row.client_id);
    assert.deepEqual(touches.map((x) => [x.channel, x.campaign_id]), [[channel, null]], why);
    assert.doesNotMatch(touches[0].note, /Google campaign/, why);
  }
  // A Meta id in the same request still comes first.
  const both = await sent({ phone: '0551150099', ip_hash: ipOf(60), attribution: { gclid: 'x', utm_id: '21234567890', campaign_id: '120000000000101' } });
  assert.deepEqual((await touchesOf(both.row.client_id)).map((x) => [x.channel, x.campaign_id]), [['paid_ad', C.winter]]);
});

await check('campaign credit: without tags, the referring site says direct, organic or referral, for new clients only', async () => {
  const own = (await q('select domains from app_site_settings where id'))[0].domains;
  await db.query(`UPDATE app_site_settings SET domains = ARRAY['example.sa', 'www.example.sa'] WHERE id`);
  try {
    const cases = [['', 'direct'], ['https://www.google.com.sa/', 'organic'], ['https://l.instagram.com/', 'organic'],
      ['https://blog.example.org/best-homes', 'referral'], ['https://www.example.sa/ar/projects', 'direct']];
    let n = 0;
    for (const [referrer, channel] of cases) {
      const { row } = await sent({ phone: `05511400${String(++n).padStart(2, '0')}`, ip_hash: ipOf(20 + n), attribution: {}, referrer });
      const t = await touchesOf(row.client_id);
      assert.deepEqual(t.map((x) => [x.touch_type, x.channel]), [['first', channel]], referrer || 'no referrer');
    }
    // A client who already existed before the request gets no touch without a campaign.
    await db.exec(`INSERT INTO records(model_id, data, created_at) SELECT id, '{"client_name":"Earlier","phone_number":"966551149999"}', now() - interval '1 day'
      FROM models WHERE name = 'clients'`);
    const { row } = await sent({ phone: '0551149999', ip_hash: 'b'.repeat(63) + '1', attribution: {}, referrer: 'https://www.google.com/' });
    assert.equal(row.attribution_id, null);
    assert.equal((await touchesOf(row.client_id)).length, 0);
  } finally {
    await db.query('UPDATE app_site_settings SET domains = $1 WHERE id', [own]);
  }
});

await check('requests follow the scope: own sees the clients they own', async () => {
  const REP = await person(['website.view', 'website.leads.view:own']);
  assert.equal((await admin(REP, 'leads')).leads.length, 0);
  await db.exec(`SET session_replication_role = replica`);
  await db.query(`UPDATE records SET data = data || jsonb_build_object('client_owner', $2::text) WHERE id = $1`, [firstClient, REP]);
  await db.exec(`SET session_replication_role = origin`);
  const mine = (await admin(REP, 'leads')).leads;
  assert.equal(mine.length, 2);
  assert.ok(mine.every((l) => l.client_id === firstClient));
  assert.equal(mine[0].source, 'meta');
  const visits = (await admin(OWNER, 'leads', { kind: 'visit' })).leads;
  assert.equal(visits.length, 1);
  const all = (await admin(OWNER, 'leads', { limit: 3 })).leads;
  const next = (await admin(OWNER, 'leads', { limit: 50, before_at: all[2].created_at, before_id: all[2].id })).leads;
  assert.ok(!next.some((l) => all.some((a) => a.id === l.id)), 'pages do not overlap');
  await refused(() => admin(EDITOR, 'leads'), /permission_required: website.leads.view/);
});

// ---------------------------------------------------------------- visitors, links, media, addresses
await check('visit counts: no cookies, robots limited, results for those allowed to see them', async () => {
  const ev = (extra = {}) => ({ kind: 'view', visitor: 'abcdef0123456789', entry: true, path: '/ar/projects/mena-52-narjis', page: 'project', project_id: P1,
    source: 'instagram', campaign: 'winter-2026', device: 'phone', country: 'SA', lang: 'ar', ...extra });
  assert.equal((await pub('event', ev())).ok, true);
  assert.equal((await pub('event', ev({ entry: false, kind: 'whatsapp' }))).ok, true);
  assert.equal((await pub('event', ev({ visitor: 'not-a-hash' }))).ok, false);
  assert.equal((await pub('event', ev({ kind: 'hack' }))).ok, false);
  await db.query(`INSERT INTO app_site_events(kind, visitor) SELECT 'view', '0000000000000001' FROM generate_series(1, 60)`);
  assert.equal((await pub('event', ev({ visitor: '0000000000000001' }))).ok, false, 'more than 60 a minute is a robot');
  await refused(() => admin(EDITOR, 'analytics', { days: 7 }), /permission_required: website.analytics.view/);
  const a = await admin(OWNER, 'analytics', { days: 7 });
  assert.ok(a.totals.views >= 2);
  assert.equal(a.totals.whatsapp, 1);
  assert.ok(a.requests.total >= 5);
  assert.equal(a.requests.visit, 1);
  assert.ok(a.sources.some((s) => s.source === 'instagram'));
  assert.ok(a.campaigns.some((c) => c.campaign === 'winter-2026' && c.requests >= 1));
  assert.equal(a.projects[0].project_id, P1);
  assert.equal(a.daily.length, 7);
});

await check('short links: campaigns make them, a code never changes, each opening counts', async () => {
  await refused(() => admin(EDITOR, 'link_save', { link: { code: 'board-1', label: 'Board', target: { type: 'project', id: P1 } } }), /permission_required: website.campaigns.manage/);
  const l = (await admin(MARKETER, 'link_save', { link: { code: 'Board-1', label: 'Site board', target: { type: 'project', id: P1 }, utm: { utm_source: 'board', utm_medium: 'qr' } } })).link;
  assert.equal(l.code, 'board-1');
  await refused(() => admin(MARKETER, 'link_save', { link: { code: 'board-1', label: 'Again', target: { type: 'system', page: 'home' } } }), /code_taken/);
  await refused(() => admin(MARKETER, 'link_save', { old_code: 'board-1', link: { code: 'board-2', label: 'x', target: {} } }), /code_fixed/);
  await refused(() => admin(MARKETER, 'link_save', { link: { code: 'bad', label: 'x', target: {}, utm: { utm_source: 'a b' } } }), /invalid_link/);
  const opened = (await pub('link', { code: 'BOARD-1' })).link;
  assert.deepEqual(opened.target, { type: 'project', id: P1 });
  assert.equal(opened.utm.utm_medium, 'qr');
  assert.equal((await admin(EDITOR, 'links')).links[0].hits, 1);
  const off = (await admin(MARKETER, 'link_save', { old_code: 'board-1', link: { ...l, active: false } })).link;
  assert.equal(off.active, false);
  assert.equal((await pub('link', { code: 'board-1' })).link, null);
});

await check('media: builders add and remove; everyone in the workspace lists', async () => {
  await refused(() => admin(PUBLISHER, 'media_add', { path: `site/${uuid(5002)}.webp`, kind: 'image' }), /permission_required/);
  await admin(DESIGNER, 'media_add', { path: `site/${uuid(5002)}.webp`, kind: 'image', name: 'Hero.webp', width: 2000, height: 1200, alt_ar: 'واجهة' });
  await refused(() => admin(DESIGNER, 'media_add', { path: `site/${uuid(5003)}.webp`, kind: 'doc' }), /invalid_file/);
  await refused(() => admin(DESIGNER, 'media_add', { path: `elsewhere/${uuid(5003)}.webp`, kind: 'image' }), /invalid_file/);
  const list = (await admin(PUBLISHER, 'media_list', { kind: 'image' })).media;
  assert.equal(list[0].alt_ar, 'واجهة');
  await admin(DESIGNER, 'media_delete', { path: `site/${uuid(5002)}.webp` });
  assert.equal((await admin(PUBLISHER, 'media_list', { kind: 'image' })).media.length, 0);
});

await check('old addresses: only the settings permission saves them, the format is checked', async () => {
  await refused(() => admin(EDITOR, 'redirects_save', { upsert: [{ from: '/listings/865393', to: '/ar/projects/mena-52-narjis' }] }), /permission_required: website.settings.manage/);
  assert.equal((await admin(OWNER, 'redirects_save', { upsert: [{ from: '/listings/865393', to: '/ar/projects/mena-52-narjis' }] })).saved, 1);
  await refused(() => admin(OWNER, 'redirects_save', { upsert: [{ from: 'no-slash', to: '/ar' }] }), /invalid_address/);
  assert.equal((await pub('redirect', { path: '/listings/865393' })).to, '/ar/projects/mena-52-narjis');
  assert.equal((await pub('redirect', { path: '/nothing' })).to, null);
});

await check('domains and tags need the settings key and are checked', async () => {
  const s = (await admin(OWNER, 'get')).settings;
  await refused(() => admin(EDITOR, 'settings_save', { version: s.version, settings: { tags: { meta_pixel: '1234567890' } } }), /permission_required: website.settings.manage/);
  await refused(() => admin(OWNER, 'settings_save', { version: s.version, settings: { tags: { meta_pixel: '123</script>' } } }), /invalid_setting/);
  await refused(() => admin(OWNER, 'settings_save', { version: s.version, settings: { domains: ['menaco.sa'], primary_domain: 'other.sa' } }), /WS422/);
  await refused(() => admin(OWNER, 'settings_save', { version: s.version, settings: { booking: {} } }), /unknown_setting/);
  const saved = (await admin(OWNER, 'settings_save', { version: s.version, settings: { domains: ['Example.SA', 'www.example.sa', 'example.sa'], primary_domain: 'example.sa', tags: { gtm: 'GTM-ABC123' } } })).settings;
  assert.deepEqual(saved.domains, ['example.sa', 'www.example.sa']);
  assert.deepEqual((await pub('site')).domains, ['example.sa', 'www.example.sa']);
});

await check('the sitemap lists the release: pages, articles and project units, not landing pages', async () => {
  const map = await pub('sitemap');
  assert.deepEqual(map.projects.map((p) => p.slug), ['mena-52-narjis', 'sold-out-tower']);
  assert.deepEqual(map.projects[0].units.map((u) => u.ref).sort(), ['u-1001', 'u-1002', 'u-1003', 'u-1004', 'u-1006']);
  assert.deepEqual(map.pages.map((p) => p.kind).sort(), ['about', 'custom', 'home', 'post']);
});

await check('Sales still refuses unknown sources; the bucket is the site\'s own', async () => {
  await refused(() => db.query(`select app_private.sales_intake('x:1', 'pigeon', '{"phone":"0551112222"}')`), /Invalid intake source/);
  const policies = (await q(`select policyname from pg_policies where tablename='objects' and policyname like 'app_site_files_%' order by 1`)).map((r) => r.policyname);
  assert.deepEqual(policies, ['app_site_files_delete', 'app_site_files_insert', 'app_site_files_read']);
});

// ---------------------------------------------------------------- the owners' area
const OWNER_CLIENT = uuid(6000), RES = uuid(6001), SCH = uuid(6002), FILE_SIGNED = uuid(6003), FILE_RECEIPT = uuid(6004), FILE_OTHER = uuid(6005);
// Fixtures only: reservations are made by the inventory workflow, which these checks do not run.
await db.exec(`SET session_replication_role = replica`);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, '{"client_name":"مالك تجريبي","phone_number":"966557770000"}' FROM models WHERE name='clients'`, [OWNER_CLIENT]);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name='reservations'`, [RES, JSON.stringify({
  client_id: OWNER_CLIENT, unit_id: uuid(1003), project_id: P1, reservation_status: 'confirmed', handover_planned_date: '2027-06-01' })]);
await db.exec(`INSERT INTO files(id, original_name, mime_type, storage_path) VALUES
  ('${FILE_SIGNED}', 'signed.pdf', 'application/pdf', 'u/${FILE_SIGNED}.pdf'), ('${FILE_RECEIPT}', 'receipt.pdf', 'application/pdf', 'u/${FILE_RECEIPT}.pdf'),
  ('${FILE_OTHER}', 'other.pdf', 'application/pdf', 'u/${FILE_OTHER}.pdf');
  INSERT INTO app_reservation_signed_copies(transaction_id, file_id) VALUES ('${RES}', '${FILE_SIGNED}');
  INSERT INTO app_instalment_schedules(id, reservation_id, client_id, deal_value) VALUES ('${SCH}', '${RES}', '${OWNER_CLIENT}', 1100000);
  INSERT INTO app_instalments(id, schedule_id, position, kind, label_ar, label_en, due_date, amount) VALUES
    ('${uuid(6010)}', '${SCH}', 1, 'down', 'الدفعة الأولى', 'Down payment', current_date - 30, 110000),
    ('${uuid(6011)}', '${SCH}', 2, 'during', 'الدفعة الثانية', 'Second payment', current_date - 1, 440000),
    ('${uuid(6012)}', '${SCH}', 3, 'handover', 'عند الاستلام', 'On handover', current_date + 200, 550000);
  INSERT INTO app_instalment_payments(instalment_id, amount, paid_on, receipt_file_id) VALUES ('${uuid(6010)}', 110000, current_date - 29, '${FILE_RECEIPT}');`);
await db.exec(`SET session_replication_role = origin`);
const hash = (c) => c.repeat(64).slice(0, 64);

await check('the owners\' area is off until switched on, by its own key', async () => {
  assert.equal((await pub('owner_code_issue', { phone: '0557770000', code_hash: hash('a') })).error, 'owners_off');
  const s = (await admin(OWNER, 'get')).settings;
  await refused(() => admin(EDITOR, 'owners_save', { version: s.version, settings: { owners: { enabled: true } } }), /permission_required: website.owners.manage/);
  await refused(() => admin(OWNER, 'owners_save', { version: s.version, settings: { owners: { enabled: 'yes' } } }), /invalid_setting/);
  await admin(OWNER, 'owners_save', { version: s.version, settings: { owners: { enabled: true, payments: true, documents: true, progress: true, requests: true } } });
});

let TOKEN = hash('9');
await check('a code goes only to an owner\'s number, without saying which numbers are owners', async () => {
  const stranger = await pub('owner_code_issue', { phone: '0551234567', code_hash: hash('b'), ip_hash: hash('3') });
  assert.deepEqual(stranger, { ok: true, send: false });
  const owner = await pub('owner_code_issue', { phone: '0557770000', code_hash: hash('c'), ip_hash: hash('3') });
  assert.deepEqual(owner, { ok: true, send: true, phone: '966557770000' });
  assert.equal((await pub('owner_code_verify', { phone: '0557770000', code_hash: hash('d'), token_hash: TOKEN })).error, 'code_wrong');
  assert.equal((await pub('owner_code_verify', { phone: '0557770000', code_hash: hash('c'), token_hash: TOKEN })).ok, true);
  assert.equal((await pub('owner_code_verify', { phone: '0557770000', code_hash: hash('c'), token_hash: hash('8') })).error, 'code_expired', 'a code works once');
  for (let i = 0; i < 2; i++) await pub('owner_code_issue', { phone: '0557770000', code_hash: hash('e'), ip_hash: hash('4') });
  assert.equal((await pub('owner_code_issue', { phone: '0557770000', code_hash: hash('e'), ip_hash: hash('4') })).error, 'rate_limited');
});

await check('a signed-in owner sees their home, payments, documents and updates', async () => {
  const { ok, owner } = await pub('owner_home', { token_hash: TOKEN });
  assert.equal(ok, true);
  assert.equal(owner.name, 'مالك تجريبي');
  assert.equal(owner.homes.length, 1);
  const home = owner.homes[0];
  assert.equal(home.status, 'reserved');
  assert.equal(home.unit.ref, 'u-1003');
  assert.equal(home.unit.price, undefined);
  assert.equal(home.project.slug, 'mena-52-narjis');
  assert.equal(home.handover.planned, '2027-06-01');
  assert.equal(Number(home.deal_value), 1100000);
  assert.deepEqual(home.payments.map((p) => p.state), ['paid', 'overdue', 'upcoming']);
  assert.deepEqual(owner.documents.map((d) => d.kind).sort(), ['receipt', 'reservation']);
  assert.equal(owner.updates[0].items[0].title.en, 'Structure');
  assert.equal((await pub('owner_home', { token_hash: hash('7') })).error, 'signed_out');
});

await check('files leave only when they are the owner\'s own', async () => {
  const f = await pub('owner_file', { token_hash: TOKEN, file_id: FILE_SIGNED });
  assert.deepEqual([f.ok, f.bucket, f.path], [true, 'wassel-files', `u/${FILE_SIGNED}.pdf`]);
  assert.equal((await pub('owner_file', { token_hash: TOKEN, file_id: FILE_OTHER })).error, 'not_found');
});

await check('an owner\'s request reaches Sales and comes back answered', async () => {
  assert.equal((await pub('owner_request', { token_hash: TOKEN, category: 'maintenance', message: 'x' })).error, 'message_short');
  const r = await pub('owner_request', { token_hash: TOKEN, category: 'maintenance', message: 'تسريب في المطبخ' });
  assert.equal(r.ok, true);
  const row = (await q('select * from app_site_owner_requests where id=$1', [r.id]))[0];
  assert.equal(row.unit_id, uuid(1003));
  const task = (await q('select data from records where id=$1', [row.task_id]))[0].data;
  assert.deepEqual(task.followup_type, ['maintenance_request']);
  assert.match(task.call_list_badge, /منطقة الملاك: صيانة/);
  await refused(() => admin(EDITOR, 'owner_requests'), /permission_required: website.owners.requests/);
  const list = (await admin(OWNER, 'owner_requests')).requests;
  assert.equal(list[0].client_name, 'مالك تجريبي');
  await admin(OWNER, 'owner_request_update', { id: r.id, status: 'in_progress', reply: 'سيزورك الفني غدًا' });
  const { owner } = await pub('owner_home', { token_hash: TOKEN });
  assert.equal(owner.requests[0].reply, 'سيزورك الفني غدًا');
  assert.equal((await admin(OWNER, 'owner_preview', {})).owners, 1);
});

await check('an owner whose reservation is cancelled is signed out', async () => {
  await db.exec(`SET session_replication_role = replica`);
  await db.query(`UPDATE records SET data = data || '{"reservation_status":"cancelled"}' WHERE id = $1`, [RES]);
  await db.exec(`SET session_replication_role = origin`);
  assert.equal((await pub('owner_home', { token_hash: TOKEN })).error, 'signed_out');
  assert.equal(await scalar('select count(*)::int from app_site_owner_sessions where ended_at is null'), 0);
});

console.log(`${passed} website checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
