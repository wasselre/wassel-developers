// Synthetic PGlite checks for Get started. No environment files or remote calls.
// Real-migration attempts: 20261101110000_company_profile.sql first collides with
// bootAssistantDatabase's app_company_profile_public() read stub; after dropping
// that stub it stops at storage.buckets (relation absent in PGlite). The AI core
// 20261103800000_ai_billing_core.sql stops at missing public.ai_price_book because
// its ledger predecessor is not in the synthetic boot; the following operator
// migration then lacks app_ai_billing_settings. Therefore this harness explicitly
// stands in for app_company_profile/_get, app_ai_billing_settings, auth.users
// sign-in timestamps, workspace evidence tables, files.document_type/archived_at,
// file_links and file_may_leave.
// It uses the real 20261104800000_ai_billing_contact.sql party validator below,
// which checks unknown/non-text fields and required names, not VAT/CR formats.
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
  CREATE TABLE auth.users(id uuid PRIMARY KEY, last_sign_in_at timestamptz);
  INSERT INTO auth.users(id) SELECT auth_uid FROM public.users WHERE auth_uid IS NOT NULL;
`);
await load('_ai_billing_contact.sql');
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

await check('every seeded Manager and Technical admin role re-saves unchanged and Roles offers setup keys', async () => {
  const roles = await q(`SELECT r.id, r.workspace_id, r.name_en, r.name_ar, r.description, w.kind,
    coalesce((SELECT jsonb_agg(jsonb_build_object('key',rp.permission_key,'scope',rp.scope)) FROM app_workspace_role_permissions rp WHERE rp.role_id=r.id),'[]') AS permissions
    FROM app_workspace_roles r JOIN app_workspaces w ON w.id=r.workspace_id WHERE r.key='manager' OR (w.kind='technical' AND r.key='admin')`);
  assert.ok(roles.length >= 3);
  for (const role of roles) {
    await call(PEOPLE.owner, 'app_access_save', role.workspace_id, 'role_save', { id: role.id, name_en: role.name_en, name_ar: role.name_ar, description: role.description, permissions: role.permissions });
    const config = await call(PEOPLE.owner, 'app_access_workspace', role.workspace_id);
    for (const key of ['setup.view', 'setup.skip']) {
      assert.ok(config.catalog.some((entry) => entry.key === key && entry.workspace_kind === 'any'), `${role.kind} Roles offers ${key}`);
      assert.ok(config.roles.find((entry) => entry.id === role.id).permissions.some((entry) => entry.key === key));
    }
  }
  await db.query(`INSERT INTO public.app_workspace_kinds(kind,name_en,name_ar) VALUES ('future','Future','Future')`);
  const inherited = await q(`SELECT c.key FROM app_workspace_role_permissions rp JOIN app_workspace_roles r ON r.id=rp.role_id
    JOIN app_workspaces w ON w.id=r.workspace_id JOIN app_permission_catalog c ON c.key=rp.permission_key WHERE w.kind='future' AND r.key='manager' AND c.key LIKE 'setup.%'`);
  assert.deepEqual(inherited.map((row) => row.key).sort(), ['setup.skip', 'setup.view']);
});

await check('empty company is open for its owner and reports buyer-only missing fields', async () => {
  const rows = await status(PEOPLE.owner);
  assert.equal(one(rows, 'company_details').state, 'open');
  assert.equal(one(rows, 'team_invited').state, 'open');
  assert.deepEqual(one(rows, 'company_details').missing?.sort(), ['address', 'name', 'vat_number'], JSON.stringify(one(rows, 'company_details')));
});
await member('sales', salesManager);
await check('Sales manager sees no Technical items; person without setup.view is refused', async () => {
  const rows = await status(salesManager);
  assert.equal(one(rows, 'company_details'), undefined);
  assert.equal(one(rows, 'team_invited'), undefined);
  assert.equal(await refusal(outsider, 'app_setup_status'), 'permission_required');
});
await check('profile-only evidence cannot complete Company details; Team requires invitation or sign-in evidence', async () => {
  await db.query(`update app_company_profile set legal_name_en='Synthetic Company', address_en='Synthetic address', vat_number='300000000000003'`);
  await member('sales', outsider, 'agent');
  let rows = await status(PEOPLE.owner);
  assert.equal(one(rows, 'company_details').state, 'open');
  assert.deepEqual(one(rows, 'company_details').missing?.sort(), ['address', 'name', 'vat_number'], JSON.stringify(one(rows, 'company_details')));
  assert.equal(one(rows, 'team_invited').state, 'open', 'membership alone is not invitation evidence');
  await db.query('update public.users set invited_at=now() where id=$1', [outsider]);
  rows = await status(PEOPLE.owner);
  assert.equal(one(rows, 'team_invited').state, 'done', 'persisted invitation evidence completes Team');
  await db.query('update public.users set invited_at=null where id=$1', [outsider]);
  assert.equal(one(await status(PEOPLE.owner), 'team_invited').state, 'open');
  await db.query('update auth.users set last_sign_in_at=now() where id=(select auth_uid from public.users where id=$1)', [outsider]);
  assert.equal(one(await status(PEOPLE.owner), 'team_invited').state, 'done', 'an existing signed-in member completes Team');
});
await check('a company-action key opens only its item, without setup.view', async () => {
  const workspace = (await q(`select id from app_workspaces where kind='technical'`))[0].id;
  await db.exec(`INSERT INTO app_permission_catalog(key,workspace_kind,scoped,external,label_en,label_ar,sort) VALUES ('company.profile.manage','technical',false,false,'Manage company profile','Manage company profile',1) ON CONFLICT (key) DO NOTHING`);
  const role = (await db.query(`insert into app_workspace_roles(workspace_id,key,name_en,name_ar) values($1,'company_editor','Company editor','Company editor') returning id`, [workspace])).rows[0].id;
  await db.query(`insert into app_workspace_role_permissions(role_id,permission_key,scope) values($1,'company.profile.manage','all')`, [role]);
  await member('technical', outsider, 'company_editor');
  const rows = await status(outsider);
  assert.deepEqual(rows.map((item) => item.key), ['company_details']);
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
await check('combined save preserves an existing buyer name and accepts unchanged legacy CR', async () => {
  const before = (await q('select issuer, plan_key, margin_pct, version from app_ai_billing_settings'))[0];
  await db.exec(`UPDATE app_ai_billing_settings SET buyer='{"name_en":"Previous buyer","vat_number":"300000000000003","address_en":"Previous address","cr_number":"legacy","bank_name":"Synthetic Bank","email":"old@example.test"}';
    UPDATE app_company_profile SET commercial_registration='legacy'`);
  const profile = (await q('select * from app_company_profile'))[0];
  assert.match(await refusal(salesManager, 'app_company_billing_save', { base_version: profile.version, display_name_en: 'Outsider' }), /permission_required|Permission required/);
  const saved = await call(PEOPLE.owner, 'app_company_billing_save', {
    base_version: profile.version, display_name_en: 'Synthetic Company', legal_name_en: '',
    address_en: 'Synthetic address', support_email: 'support@example.test', vat_number: '300000000000003', commercial_registration: 'legacy',
  });
  assert.equal(saved.vat_number, '300000000000003');
  const settings = (await q('select * from app_ai_billing_settings'))[0];
  assert.equal(settings.buyer.name_en, 'Previous buyer');
  assert.equal(settings.buyer.cr_number, 'legacy');
  assert.equal(settings.buyer.bank_name, 'Synthetic Bank');
  assert.equal(settings.buyer.email, 'support@example.test');
  assert.deepEqual(settings.issuer, before.issuer);
  assert.equal(settings.plan_key, before.plan_key);
  assert.equal(settings.margin_pct, before.margin_pct);
  assert.ok(settings.version > before.version);
  const company = one(await status(PEOPLE.owner), 'company_details');
  assert.equal(company.state, 'done');
  assert.deepEqual(company.missing, []);
  const unchanged = settings.buyer;
  for (const patch of [{ vat_number: '123' }, { commercial_registration: '123' }, { issuer: { name_en: 'Replacement' } }]) {
    assert.ok(await refusal(PEOPLE.owner, 'app_company_billing_save', { base_version: saved.version, ...patch }));
  }
  assert.deepEqual((await q('select buyer from app_ai_billing_settings'))[0].buyer, unchanged);
  assert.equal((await q('select version from app_company_profile'))[0].version, saved.version, 'a rejected buyer change rolls back the whole save');
});
await check('explicit legal names override, display names fill only unnamed buyers, and legacy CR survives a colour-only save', async () => {
  const profile = (await q('select * from app_company_profile'))[0];
  let saved = await call(PEOPLE.owner, 'app_company_billing_save', {
    base_version: profile.version, display_name_en: 'Replacement display', legal_name_en: 'Explicit legal buyer',
  });
  assert.equal((await q('select buyer from app_ai_billing_settings'))[0].buyer.name_en, 'Explicit legal buyer');
  saved = await call(PEOPLE.owner, 'app_company_billing_save', {
    base_version: saved.version, display_name_en: 'Another display', legal_name_en: '',
  });
  assert.equal((await q('select buyer from app_ai_billing_settings'))[0].buyer.name_en, 'Explicit legal buyer');
  await db.query(`update app_ai_billing_settings set buyer=buyer-'name'-'name_ar'-'name_en'`);
  saved = await call(PEOPLE.owner, 'app_company_billing_save', {
    base_version: saved.version, display_name_en: 'Fallback buyer', legal_name_en: '',
  });
  assert.equal((await q('select buyer from app_ai_billing_settings'))[0].buyer.name_en, 'Fallback buyer');
  await db.exec(`update app_company_profile set commercial_registration='legacy-profile'; update app_ai_billing_settings set buyer=buyer-'cr_number'`);
  const colour = await call(PEOPLE.owner, 'app_company_billing_save', {
    base_version: saved.version, display_name_en: 'Fallback buyer', legal_name_en: '',
    address_en: 'Synthetic address', support_email: 'support@example.test', vat_number: '300000000000003', primary_color: '#302820',
  });
  const buyer = (await q('select buyer from app_ai_billing_settings'))[0].buyer;
  assert.equal(colour.primary_color, '#302820');
  assert.equal(colour.commercial_registration, 'legacy-profile');
  assert.equal(buyer.cr_number, undefined, 'unchanged legacy profile CR is not sent to a buyer without CR');
  assert.equal(buyer.name_en, 'Fallback buyer');
});
await check('workspace setup.skip is local to that item and the reason round-trips', async () => {
  const before = one(await status(salesManager), 'sales_project_added');
  assert.equal(before.can_skip, true);
  assert.equal(await refusal(salesManager, 'app_setup_skip', 'company_details', 'not mine'), 'permission_required');
  await call(salesManager, 'app_setup_skip', 'sales_project_added', 'Handled by the inventory lead');
  const skipped = one(await status(salesManager), 'sales_project_added');
  assert.equal(skipped.state, 'skipped');
  assert.equal(skipped.reason, 'Handled by the inventory lead');
  assert.equal((await q(`select reason from app_setup_state where item_key='sales_project_added'`))[0].reason, 'Handled by the inventory lead');
  assert.equal((await q(`select payload->>'reason' as reason from app_access_audit where action='setup.skip' and payload->>'item_key'='sales_project_added' limit 1`))[0].reason, 'Handled by the inventory lead');
  await call(salesManager, 'app_setup_unskip', 'sales_project_added');
  assert.equal(one(await status(salesManager), 'sales_project_added').state, 'open');
  assert.ok(await refusal(salesManager, 'app_setup_skip', 'sales_project_added', 'x'.repeat(501)));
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

await check('HR defaults on without its switch table', async () => {
  assert.equal((await q('select app_private.setup_check_hr_enabled() as done'))[0].done, true);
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
  assert.equal((await q('select app_private.setup_check_hr_enabled() as done'))[0].done, true);
  await db.exec(`INSERT INTO app_workspace_switches VALUES ('hr',false)`);
  assert.equal((await q('select app_private.setup_check_hr_enabled() as done'))[0].done, false);
  assert.equal(one(await status(PEOPLE.owner), 'hr_enabled').state, 'open');
  await db.exec(`DELETE FROM app_workspace_switches WHERE kind='hr'`);
  const checks = (await q(`select check_fn from app_private.setup_items where kind <> 'technical' and to_regprocedure(check_fn || '()') is not null order by sort_order`)).map((row) => row.check_fn);
  for (const fn of checks) {
    if (fn === 'app_private.setup_check_sales_team_ready' || fn === 'app_private.setup_check_sales_project_added' || fn === 'app_private.setup_check_hr_enabled') continue;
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
  assert.equal(rows.length, 2);
  assert.ok(rows.every((item) => item.kind === 'sales'));
  await db.exec(`CREATE FUNCTION app_private.module_on(p_module text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p_module <> 'website' $$`);
  assert.equal(one(await status(PEOPLE.owner), 'website_domain_chosen'), undefined);
  assert.equal(one(await status(PEOPLE.owner), 'sales_capture_on'), undefined);
});

console.log(`setup database: ${passed} checks passed`);
await db.close();
