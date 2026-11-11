// Synthetic PGlite checks for Get started. No environment files or remote calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const { readdirSync } = await import('node:fs');
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  await db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));
};
await load('_workspace_kinds.sql');
await load('_default_roles.sql');
await db.exec(`
  INSERT INTO public.app_workspace_kinds(kind, name_en, name_ar) VALUES
    ('website', 'Website', 'Website'), ('property', 'Property', 'Property'),
    ('procurement', 'Procurement', 'Procurement'), ('finance', 'Finance', 'Finance'),
    ('legal', 'Legal', 'Legal'), ('hr', 'HR', 'HR')
  ON CONFLICT (kind) DO NOTHING;
`);
await db.exec(`
  CREATE TABLE public.app_company_profile(id boolean PRIMARY KEY DEFAULT true CHECK (id),
    display_name_ar text NOT NULL DEFAULT '', display_name_en text NOT NULL DEFAULT '',
    legal_name_ar text NOT NULL DEFAULT '', legal_name_en text NOT NULL DEFAULT '',
    logo_path text, stamp_path text, website text, support_phone text NOT NULL DEFAULT '', support_email text NOT NULL DEFAULT '',
    address_ar text NOT NULL DEFAULT '', address_en text NOT NULL DEFAULT '', commercial_registration text NOT NULL DEFAULT '',
    primary_color text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 1, updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now());
  INSERT INTO public.app_company_profile(id) VALUES (true);
  CREATE FUNCTION public.app_company_profile_get() RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT to_jsonb(p) FROM public.app_company_profile p WHERE p.id
  $$;
  CREATE TABLE public.app_ai_billing_settings(id boolean PRIMARY KEY DEFAULT true CHECK (id), buyer jsonb NOT NULL DEFAULT '{}',
    issuer jsonb NOT NULL DEFAULT '{"name_en":"Synthetic issuer"}', plan_key text NOT NULL DEFAULT 'base', margin_pct numeric NOT NULL DEFAULT 30,
    version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid);
  INSERT INTO public.app_ai_billing_settings(id) VALUES (true);
  CREATE FUNCTION app_private.ai_party_problems(p_kind text, p jsonb) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN p IS NULL OR jsonb_typeof(p) <> 'object' THEN ARRAY[p_kind || ': not an object'] ELSE array_remove(ARRAY[
      (SELECT p_kind || ': unknown field ' || string_agg(k, ', ') FROM jsonb_object_keys(p) k
        WHERE k !~ '^(name|vat_number|cr_number|address|bank_name|iban|account_name|phone|email)(_ar|_en)?$'),
      (SELECT p_kind || ': not text: ' || string_agg(e.key, ', ') FROM jsonb_each(p) e WHERE jsonb_typeof(e.value) <> 'string'),
      CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_each_text(p) e WHERE e.key ~ '^name(_ar|_en)?$' AND btrim(e.value) <> '') THEN p_kind || ': a name is needed' END
    ], NULL) END
  $$;
`);
await load('_first_run_setup.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const call = async (user, fn, ...args) => {
  await as(user);
  try { return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map((v) => typeof v === 'string' ? v : JSON.stringify(v)))).rows[0]?.v; }
  finally { await reset(); }
};
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; }
};
const status = async (user) => call(user, 'app_setup_status');
const one = (rows, key) => rows.find((item) => item.key === key);
const member = async (kind, user, roleKey = 'manager') => {
  const role = (await q(`select r.id, r.workspace_id from app_workspace_roles r join app_workspaces w on w.id=r.workspace_id where w.kind=$1 and r.key=$2`, [kind, roleKey]))[0];
  const m = (await q(`insert into app_workspace_members(workspace_id,user_id,status) values($1,$2,'active') on conflict(workspace_id,user_id) do update set status='active' returning id`, [role.workspace_id, user]))[0];
  await db.query('insert into app_workspace_member_roles(member_id,role_id) values($1,$2) on conflict do nothing', [m.id, role.id]);
};
const salesManager = PEOPLE.manager;
const outsider = PEOPLE.other;
await db.exec('DELETE FROM app_workspace_member_roles; DELETE FROM app_workspace_members;');

let passed = 0;
const check = async (name, fn) => { await fn(); passed += 1; console.log('ok', name); };

await check('empty company is open for its owner', async () => {
  const rows = await status(PEOPLE.owner);
  assert.equal(one(rows, 'company_details').state, 'open');
  assert.equal(one(rows, 'team_invited').state, 'open');
});
await member('sales', salesManager);
await check('Sales manager sees no Technical items; person without setup.view is refused', async () => {
  const rows = await status(salesManager);
  assert.equal(one(rows, 'company_details'), undefined);
  assert.equal(one(rows, 'team_invited'), undefined);
  assert.equal(await refusal(outsider, 'app_setup_status'), 'permission_required');
});
await check('real company details and an active non-owner member complete the checks', async () => {
  await db.query(`update app_company_profile set legal_name_en='Synthetic Company', address_en='Synthetic address', vat_number='300000000000003'`);
  await member('sales', outsider, 'agent');
  const rows = await status(PEOPLE.owner);
  assert.equal(one(rows, 'company_details').state, 'done');
  assert.equal(one(rows, 'team_invited').state, 'done');
});
await check('Company profile saves VAT and an older tab cannot erase it', async () => {
  const profile = { display_name_en: 'Synthetic Company', legal_name_en: 'Synthetic Company', address_en: 'Synthetic address', vat_number: '300000000000003' };
  const saved = await call(PEOPLE.owner, 'app_company_profile_save', profile, 1);
  assert.equal(saved.vat_number, '300000000000003');
  const legacy = await call(PEOPLE.owner, 'app_company_profile_save', { ...profile, vat_number: undefined }, saved.version);
  assert.equal(legacy.vat_number, '300000000000003');
  assert.match(await refusal(PEOPLE.owner, 'app_company_profile_save', { ...profile, vat_number: '123' }, legacy.version), /15-digit VAT/);
  assert.equal((await q('select vat_number from app_company_profile'))[0].vat_number, '300000000000003');
});
await check('combined company save writes only the invoice buyer and validates both numbers', async () => {
  const before = (await q('select issuer, plan_key, margin_pct, version from app_ai_billing_settings'))[0];
  const profile = (await q('select * from app_company_profile'))[0];
  assert.match(await refusal(outsider, 'app_company_billing_save', { base_version: profile.version, display_name_en: 'Outsider' }), /permission_required|Permission required/);
  const saved = await call(PEOPLE.owner, 'app_company_billing_save', {
    base_version: profile.version, display_name_en: 'Synthetic Company', legal_name_en: 'Synthetic Buyer',
    address_en: 'Synthetic address', support_email: 'support@example.test', vat_number: '300000000000003', commercial_registration: '1234567890',
  });
  assert.equal(saved.vat_number, '300000000000003');
  const settings = (await q('select * from app_ai_billing_settings'))[0];
  assert.equal(settings.buyer.name_en, 'Synthetic Buyer');
  assert.equal(settings.buyer.cr_number, '1234567890');
  assert.equal(settings.buyer.email, 'support@example.test');
  assert.deepEqual(settings.issuer, before.issuer);
  assert.equal(settings.plan_key, before.plan_key);
  assert.equal(settings.margin_pct, before.margin_pct);
  assert.ok(settings.version > before.version);
  const unchanged = settings.buyer;
  for (const patch of [{ vat_number: '123' }, { commercial_registration: '123' }, { issuer: { name_en: 'Replacement' } }]) {
    assert.ok(await refusal(PEOPLE.owner, 'app_company_billing_save', { base_version: saved.version, ...patch }));
  }
  assert.deepEqual((await q('select buyer from app_ai_billing_settings'))[0].buyer, unchanged);
  assert.equal((await q('select version from app_company_profile'))[0].version, saved.version, 'a rejected buyer change rolls back the whole save');
});
await check('skip needs setup.skip and unskip restores the derived state', async () => {
  assert.equal(await refusal(outsider, 'app_setup_skip', 'company_details', 'not needed'), 'permission_required');
  await call(PEOPLE.owner, 'app_setup_skip', 'company_details', 'not needed');
  assert.equal(one(await status(PEOPLE.owner), 'company_details').state, 'done', 'a real done check wins over a skip');
  await db.exec(`update app_company_profile set legal_name_en='', display_name_en='', address_en='', vat_number=''; update app_ai_billing_settings set buyer='{}'`);
  assert.equal(one(await status(PEOPLE.owner), 'company_details').state, 'skipped');
  await call(PEOPLE.owner, 'app_setup_unskip', 'company_details');
  assert.equal(one(await status(PEOPLE.owner), 'company_details').state, 'open');
});
await check('progress is service-only and contains only keys, states and required', async () => {
  assert.match(await refusal(PEOPLE.owner, 'app_setup_progress'), /permission denied|permission_required/);
  await db.exec('SET ROLE service_role');
  const rows = (await db.query('select public.app_setup_progress() as v')).rows[0].v;
  await reset();
  assert.ok(rows.length >= 2);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['key', 'required', 'state']);
});
await check('items whose check function has not arrived are omitted', async () => {
  await db.query(`insert into app_private.setup_items(key,kind,sort_order,required,settings_key,check_fn) values('future_item','sales',99,true,'workspace.settings.view','app_private.setup_check_future_item')`);
  assert.equal(one(await status(PEOPLE.owner), 'future_item'), undefined);
});

await check('every workspace evidence check is false on its empty tables', async () => {
  await db.exec(`
    CREATE TABLE public.app_marketing_brand(logo_file_id uuid, colors jsonb NOT NULL DEFAULT '[]', house_rules jsonb NOT NULL DEFAULT '[]');
    CREATE TABLE public.app_pm_buildings(id uuid PRIMARY KEY, status text NOT NULL DEFAULT 'active', manager_user_id uuid);
    CREATE TABLE public.app_pm_units(id uuid PRIMARY KEY, building_id uuid, status text NOT NULL DEFAULT 'active', manager_user_id uuid);
    CREATE TABLE public.app_pm_imports(status text);
    CREATE TABLE public.app_parties(id uuid PRIMARY KEY, status text NOT NULL DEFAULT 'active', trade jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.app_fin_cost_codes(status text);
    CREATE TABLE public.app_party_bank(party_id uuid, status text);
    CREATE TABLE public.app_legal_standard_terms(status text);
    CREATE TABLE public.app_workspace_switches(kind text, enabled boolean);
    CREATE TABLE public.app_site_settings(primary_domain text NOT NULL DEFAULT '', published boolean NOT NULL DEFAULT false, tags jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.app_site_releases(publish_at timestamptz, cancelled_at timestamptz, snapshot jsonb);
    ALTER TABLE public.files ADD COLUMN document_type text, ADD COLUMN archived_at timestamptz;
    CREATE TABLE public.file_links(file_id uuid, record_id uuid);
    CREATE FUNCTION app_private.file_may_leave(f public.files, p_to text DEFAULT 'clients') RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT f.archived_at IS NULL $$;
  `);
  const checks = (await q(`select check_fn from app_private.setup_items where kind <> 'technical' and to_regprocedure(check_fn || '()') is not null order by sort_order`)).map((row) => row.check_fn);
  for (const fn of checks) {
    if (fn === 'app_private.setup_check_sales_team_ready' || fn === 'app_private.setup_check_sales_project_added') continue;
    const result = await q(`select ${fn}() as done`);
    assert.notEqual(result[0].done, true, `${fn} must not infer done from empty data`);
  }
});
await check('saved workspace facts complete every implemented evidence check', async () => {
  const project = uuid(201);
  const unit = uuid(202);
  const party = uuid(203);
  await db.query(`insert into records(id,model_id,data) select $1,id,'{}' from models where name='all_projects' limit 1`, [project]);
  await db.query(`insert into records(id,model_id,data) select $1,id,jsonb_build_object('project_id',$2::text,'payment_plans',jsonb_build_array(jsonb_build_object('plan','Synthetic plan'))) from models where name='units' limit 1`, [unit, project]);
  await db.query(`update app_workspaces set settings = CASE kind
    WHEN 'sales' THEN '{"capture":{"enabled":true}}'::jsonb
    WHEN 'procurement' THEN '{"procurement":{"legal_exemption_limit":null,"single_source_reason_required":false}}'::jsonb
    WHEN 'finance' THEN '{"finance":{"approval_limits":{"manager":1000},"budget_basis":"total","export_layout":{"file_type":"csv"}}}'::jsonb
    WHEN 'hr' THEN '{"hr":{"leave_year":"calendar","weekend":[5,6],"fixed_holidays":true,"holidays":[],"joining_tasks":[{"key":"contract"}]}}'::jsonb
    ELSE settings END`);
  await db.exec(`
    INSERT INTO app_marketing_brand VALUES ('00000000-0000-4000-8000-000000000301', '[{"hex":"#302820"}]', '[{"en":"Plain voice"}]');
    INSERT INTO app_pm_buildings(id) VALUES ('00000000-0000-4000-8000-000000000302');
    INSERT INTO app_pm_units(id,building_id) VALUES ('00000000-0000-4000-8000-000000000303','00000000-0000-4000-8000-000000000302');
    INSERT INTO app_pm_imports VALUES ('applied');
    INSERT INTO app_parties(id,trade) VALUES ('00000000-0000-4000-8000-000000000304','{"status":"approved"}');
    INSERT INTO app_fin_cost_codes VALUES ('active');
    INSERT INTO app_party_bank VALUES ('00000000-0000-4000-8000-000000000304','verified');
    INSERT INTO app_legal_standard_terms VALUES ('approved');
    INSERT INTO app_workspace_switches VALUES ('hr',true);
    INSERT INTO app_site_settings(primary_domain,published,tags) VALUES ('example.test',true,'{"analytics":"one"}');
    INSERT INTO app_site_releases VALUES (now(),null,'{"pages":[{"kind":"home"}]}');
    INSERT INTO public.files(id,document_type) VALUES ('00000000-0000-4000-8000-000000000305','price_list');
    INSERT INTO public.file_links VALUES ('00000000-0000-4000-8000-000000000305','00000000-0000-4000-8000-000000000201');
    INSERT INTO app_permission_catalog(key,workspace_kind,scoped,external,label_en,label_ar,sort) VALUES
      ('procurement.requests.approve','procurement',false,false,'Approve','Approve',1),
      ('legal.review','legal',false,false,'Review','Review',1);
  `);
  await member('procurement', outsider);
  await member('legal', PEOPLE.agent);
  await db.exec(`
    INSERT INTO app_workspace_role_permissions(role_id,permission_key,scope)
    SELECT r.id,k.key,'all' FROM app_workspace_roles r JOIN app_workspaces w ON w.id=r.workspace_id
    JOIN (VALUES ('procurement','procurement.requests.approve'),('legal','legal.review')) AS k(kind,key) ON k.kind=w.kind
    WHERE r.key='manager' ON CONFLICT DO NOTHING;
  `);
  const rows = await status(PEOPLE.owner);
  assert.equal(one(rows, 'property_unit_managed').state, 'done');
  assert.equal(one(rows, 'property_manager_assigned').state, 'open');
  await db.query(`update app_pm_buildings set manager_user_id=$1`, [PEOPLE.manager]);
  const done = await status(PEOPLE.owner);
  for (const row of done.filter((item) => item.kind !== 'technical')) assert.equal(row.state, 'done', row.key);
  await call(PEOPLE.owner, 'app_setup_skip', 'website_domain_chosen', 'Not needed for this synthetic company');
  assert.equal(one(await status(PEOPLE.owner), 'website_domain_chosen').state, 'done');
  await db.query(`update app_site_settings set primary_domain=''`);
  assert.equal(one(await status(PEOPLE.owner), 'website_domain_chosen').state, 'skipped');
});
await check('module filtering happens at call time and Sales managers see only Sales items', async () => {
  const rows = await status(salesManager);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((item) => item.kind === 'sales'));
  await db.exec(`CREATE FUNCTION app_private.module_on(p_module text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_module <> 'website' $$`);
  assert.equal(one(await status(PEOPLE.owner), 'website_domain_chosen'), undefined);
  assert.ok(one(await status(PEOPLE.owner), 'sales_capture_on'));
});

console.log(`setup database: ${passed} checks passed`);
await db.close();
