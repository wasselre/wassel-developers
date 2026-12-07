// Local PGlite checks for contract requests (migration *_pm_contract_requests.sql,
// docs/property-management.md, "Contract requests"): a request for an owner not yet in the
// system holds the owner, buildings and units until it is approved; each version goes to Legal;
// the signed copy counts only on the current, cleared version; approval creates the owner,
// buildings, units and an active agreement; a declined request moves nothing; and the responsible
// employee starts the management. It loads the property management chain, the shared groundwork
// and the Legal workspace, as the real chain does. Synthetic data only: no environment files,
// remote database or provider calls.
// Run with: node scripts/test-pm-contract-requests-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const migrations = readdirSync('supabase/migrations');
const loadName = async (name) => {
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', name, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};
const load = async (suffix) => {
  const name = migrations.find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  await loadName(name);
};

// What the real chain has and this test database does not (as scripts/test-pm-fixes-database.mjs).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'internal', ADD COLUMN document_type text,
    ADD COLUMN IF NOT EXISTS folder_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS title text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
for (const suffix of ['_property_management_foundations.sql', '_property_management_portfolio.sql', '_property_management_leasing.sql',
  '_property_management_money.sql', '_property_management_maintenance.sql', '_property_management_ejar_portals.sql']) await load(suffix);
for (const name of migrations.filter((n) => n.includes('_shared_groundwork')).sort()) await loadName(name);
// Keys the other workspaces' own migrations add; here only so Legal's migrations load (as the Legal checks do).
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
// Property management's fixes and every Legal migration, in the chain's order, then this one.
const later = migrations.filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
await load('_pm_contract_requests.sql');
// The reference geography the place functions read (docs/geography.md), in the columns they use; the chain's real
// tables need PostGIS, which this test database does not have, so the point lookup is a nearest-centre stand-in.
await db.exec(`
  CREATE TABLE IF NOT EXISTS public.records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid NOT NULL, data jsonb NOT NULL DEFAULT '{}');
  CREATE TABLE IF NOT EXISTS public.regions(id uuid PRIMARY KEY, name_ar text, name_en text, is_active boolean DEFAULT true, country_lookup uuid);
  CREATE TABLE IF NOT EXISTS public.cities(id uuid PRIMARY KEY, name_ar text, name_en text, is_active boolean DEFAULT true, region_lookup uuid, region_name_ar text, region_name_en text);
  CREATE TABLE IF NOT EXISTS public.districts(id uuid PRIMARY KEY, name_ar text, name_en text, display_name text, is_active boolean DEFAULT true, city_lookup uuid, region_lookup uuid,
    city_name_ar text, city_name_en text, region_name_ar text, region_name_en text, centroid_lat numeric, centroid_lng numeric, center_lat numeric, center_lng numeric);
  CREATE TABLE IF NOT EXISTS public.geo_elements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name_ar text, name_en text, display_name text, category text, city text,
    is_active boolean DEFAULT true, is_searchable boolean DEFAULT true, latitude double precision, longitude double precision);
  CREATE OR REPLACE FUNCTION public.district_for_point(p_lat double precision, p_lng double precision)
    RETURNS TABLE(district_record_id uuid, spl_district_id text, city_id text, region_id text) LANGUAGE sql STABLE AS
    $$ SELECT d.id, NULL::text, NULL::text, NULL::text FROM public.districts d WHERE abs(d.centroid_lat - p_lat) < 0.05 AND abs(d.centroid_lng - p_lng) < 0.05
         ORDER BY (d.centroid_lat - p_lat) ^ 2 + (d.centroid_lng - p_lng) ^ 2 LIMIT 1 $$;
  INSERT INTO public.models(id, name) VALUES ('d15a0001-0000-4000-8000-000000000003', 'countries') ON CONFLICT DO NOTHING;
  INSERT INTO public.records(id, model_id, data) VALUES ('d15a0003-0000-4000-8000-000000000001', 'd15a0001-0000-4000-8000-000000000003', '{"name_ar":"السعودية","name_en":"Saudi Arabia"}');
  INSERT INTO public.regions VALUES ('00000000-0000-4000-8000-0000000000a1', 'منطقة الرياض', 'Riyadh Region', true, 'd15a0003-0000-4000-8000-000000000001');
  INSERT INTO public.cities VALUES ('00000000-0000-4000-8000-0000000000c1', 'الرياض', 'Riyadh', true, '00000000-0000-4000-8000-0000000000a1', 'منطقة الرياض', 'Riyadh Region');
  INSERT INTO public.districts VALUES ('00000000-0000-4000-8000-0000000000d1', 'حي الملقا', 'Al Malqa', 'الملقا', true, '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1',
    'الرياض', 'Riyadh', 'منطقة الرياض', 'Riyadh Region', 24.8125, 46.6105, 24.8125, 46.6105);
  INSERT INTO public.geo_elements(name_ar, name_en, display_name, category, city, latitude, longitude) VALUES ('طريق الملك فهد', 'King Fahd Road', 'طريق الملك فهد', 'roads_major', 'Riyadh', 24.7116, 46.6744);
`);
await load('_pm_contract_request_places.sql');
// Projects & Inventory's buildings list and auto-number counters, as the real chain has them, then the change that
// makes approval save buildings and units in Projects & Inventory (*_pm_buildings_in_inventory.sql).
await db.exec(`
  CREATE TABLE public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60), phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
  CREATE UNIQUE INDEX app_project_buildings_name ON public.app_project_buildings (project_id, lower(btrim(name)));
  CREATE TABLE public.auto_id_counters (model_id uuid NOT NULL, field_id uuid NOT NULL, scope_key text NOT NULL, current_value bigint NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (model_id, field_id, scope_key));
`);
await load('_pm_buildings_in_inventory.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
const call = async (user, fn, ...args) => {
  await as(user);
  try {
    const res = await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value));
    return res.rows[0]?.v;
  } finally { await reset(); }
};
const code = (e) => String(e.message).split(':')[0];
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return code(e); }
};
const sqlAs = async (user, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};

// ---------------------------------------------------------------- people
const U = { boss: uuid(501), mgr1: uuid(502), mgr2: uuid(503), leasing: uuid(504), acct: uuid(505), lead: uuid(506), officer: uuid(507) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const PM = await ws('property');
const member = async (kind, user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [await ws(kind), user]);
const joinRole = async (kind, roleKey, users) => {
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws(kind), roleKey]);
  assert.ok(role, `${kind} role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(kind, u), role]);
};
await joinRole('property', 'manager', [U.boss]);
await joinRole('property', 'property_manager', [U.mgr1, U.mgr2]);
await joinRole('property', 'leasing_agent', [U.leasing]);
await joinRole('property', 'accountant', [U.acct]);
await joinRole('legal', 'legal_lead', [U.lead]);
// The prototype's contracts officer, a role the migration seeds.
await joinRole('property', 'contracts_officer', [U.officer]);

let fileNo = 0;
const upload = async (by, name) => {
  const id = uuid(9100 + (++fileNo));
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name, origin) values ($1, $2, 'active', $3, 'property_management')`, [id, by, name])
    .catch(async () => db.query(`insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', $3)`, [id, by, name]));
  return id;
};
const counts = async () => ({
  parties: Number(await scalar('select count(*) from app_pm_parties')), buildings: Number(await scalar('select count(*) from app_pm_buildings')),
  units: Number(await scalar('select count(*) from app_pm_units')), agreements: Number(await scalar('select count(*) from app_pm_agreements')),
});
const reviews = async (id) => q(`select id, status, source_version, payload from app_handoffs where type = 'pm_contract_request_review' and source_id = $1 order by source_version`, [id]);
/** Legal takes the latest send on and answers it, as the Legal workspace would. */
const legalAnswers = async (id, outcome, answer = {}) => {
  const h = (await reviews(id)).at(-1);
  await call(U.lead, 'app_legal_intake', h.id);
  await sqlAs(U.lead, 'select app_private.handoff_answer($1, $2, $3)', [h.id, outcome, answer]);
  return h;
};
const terms = { starts_on: '2027-01-01', ends_on: '2028-12-31', fee_basis: 'percent_of_collected', fee_percent: '5', vat_percent: '15',
  repair_limit: '1000', reserve_amount: '0', can_collect_rent: true, can_sign_leases: true, can_market: true };
const data = (extra = {}) => ({
  owner: { kind: 'person', name_ar: 'مالك تجريبي', phone: '0551234567', id_type: 'national_id', id_number: '1000000001' },
  buildings: [{ key: 'b1', name_ar: 'عمارة تجريبية', building_number: 'T-1', city: 'Riyadh', common_areas: [{ key: 'pool', label_ar: 'مسبح', label_en: 'Pool' }] }],
  units: [{ key: 'u1', building_key: 'b1', label: 'شقة 1', floor: '1', area: '120', bedrooms: '3', state: 'leased' },
    { key: 'u2', building_key: 'b1', label: 'شقة 2', floor: '2', area: '110', bedrooms: '2', state: 'vacant_ready' }],
  terms, note: 'SYNTHETIC assessment note', ...extra,
});

// ---------------------------------------------------------------- checks
await check('C01 the keys and roles: the Property manager opens requests, the Contracts officer negotiates, the Manager holds all', async () => {
  const held = async (role) => Object.fromEntries((await q(`select rp.permission_key k, rp.scope from app_workspace_role_permissions rp
    join app_workspace_roles r on r.id = rp.role_id where r.workspace_id = $1 and r.key = $2 and rp.permission_key like 'pm.requests.%'`, [PM, role])).map((r) => [r.k, r.scope]));
  assert.deepEqual(await held('manager'), { 'pm.requests.view': 'all', 'pm.requests.manage': 'all', 'pm.requests.negotiate': 'all' });
  assert.deepEqual(await held('property_manager'), { 'pm.requests.view': 'own', 'pm.requests.manage': 'all' });
  assert.deepEqual(await held('contracts_officer'), { 'pm.requests.view': 'all', 'pm.requests.manage': 'all', 'pm.requests.negotiate': 'all' });
  assert.equal(await scalar(`select name_ar from app_workspace_roles where workspace_id = $1 and key = 'contracts_officer'`, [PM]), 'مسؤول التعاقد');
  assert.equal(Number(await scalar(`select count(*) from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id = $1 and r.key = 'contracts_officer' and rp.permission_key = 'pm.agreements.approve'`, [PM])), 0, 'the officer does not approve');
  assert.deepEqual(await held('accountant'), {});
  assert.deepEqual(await held('leasing_agent'), {});
  const t = (await q(`select from_key, to_key, manual_key from app_handoff_types where key = 'pm_contract_request_review'`))[0];
  assert.deepEqual(t, { from_key: 'pm.requests.manage', to_key: 'legal.agreements.view', manual_key: 'pm.agreements.approve' });
});

const R = {};
await check('C02 a request holds the owner, buildings and units without touching People or Properties, and version 1 goes to Legal', async () => {
  const before = await counts();
  const file = await upload(U.mgr1, 'contract-v1.pdf');
  const photo = await upload(U.mgr1, 'inspection.jpg');
  const made = await call(U.mgr1, 'app_pm_contract_request_action', 'create', { request_key: 'test-create-0001', data: data(),
    responsible_user_id: U.leasing, contract_file_id: file, papers: [{ file_id: photo, kind: 'photo' }] });
  R.main = made.id;
  assert.match(made.number, /^CR-\d{4}$/);
  assert.deepEqual(await counts(), before, 'nothing in People or Properties yet');
  const again = await call(U.mgr1, 'app_pm_contract_request_action', 'create', { request_key: 'test-create-0001', data: data() });
  assert.equal(again.id, made.id, 'a retry returns the same request');
  const r = await call(U.mgr1, 'app_pm_contract_request', R.main);
  assert.equal(r.stage, 'under_legal_review');
  assert.equal(r.version, 1);
  assert.equal(r.legal, 'open');
  assert.equal(r.units, 2);
  assert.equal(r.versions.length, 1);
  assert.equal(r.versions[0].contract_file.name, 'contract-v1.pdf');
  assert.equal(r.papers.length, 2);
  const sent = await reviews(R.main);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.terms_file_id, file, 'Legal gets the version\'s contract file');
  assert.equal(sent[0].payload.version, 1);
  assert.equal(r.can.sign, false, 'no signed copy before Legal clears');
  assert.equal(r.can.approve, false);
});

await check('C03 refusals: no owner, a wrong unit state, an owner already on file, and someone without the key', async () => {
  assert.equal(await refusal(U.mgr1, 'app_pm_contract_request_action', 'create', { data: data({ owner: {} }) }), 'request_owner');
  assert.equal(await refusal(U.mgr1, 'app_pm_contract_request_action', 'create', { data: data({ units: [{ key: 'x', label: 'x', state: 'empty' }] }) }), 'request_unit_state');
  assert.equal(await refusal(U.mgr1, 'app_pm_contract_request_action', 'create', { data: data({ units: [{ key: 'x', label: 'x', building_key: 'nope', state: 'leased' }] }) }), 'request_shape');
  assert.equal(await refusal(U.mgr1, 'app_pm_contract_request_action', 'create', { data: data({ terms: { ...terms, starts_on: '' } }) }), 'agreement_dates');
  assert.equal(await refusal(U.leasing, 'app_pm_contract_request_action', 'create', { data: data() }), 'permission_required');
  assert.equal(await refusal(U.acct, 'app_pm_contract_requests', {}), 'permission_required');
  await sqlAs(U.boss, `select app_private.pm_party_save($1, 'app')`, [{ kind: 'person', name_ar: 'مالك موجود', phone: '0559990000' }]);
  assert.equal(await refusal(U.mgr1, 'app_pm_contract_request_action', 'create',
    { data: data({ owner: { name_ar: 'نفس المالك', phone: '0559990000', id_type: 'iqama', id_number: '2000000002' } }) }), 'request_owner_on_file');
  assert.equal(await refusal(U.mgr1, 'app_pm_contract_request_action', 'create', { data: data({ owner: { name_ar: 'بلا هوية', phone: '0551110000' } }) }),
    'party_identity', 'a new owner without an identity is refused');
});

await check('C04 own scope: another property manager does not see it; the Manager, the officer and the responsible employee do', async () => {
  assert.equal(await refusal(U.mgr2, 'app_pm_contract_request', R.main), 'contract_request_not_found');
  assert.equal((await call(U.mgr2, 'app_pm_contract_requests', {})).requests.length, 0);
  assert.equal((await call(U.boss, 'app_pm_contract_requests', {})).requests.length, 1);
  assert.equal((await call(U.officer, 'app_pm_contract_request', R.main)).number.startsWith('CR-'), true);
  assert.equal((await call(U.leasing, 'app_pm_contract_request', R.main)).id, R.main, 'the responsible employee reads it');
});

await check('C05 Legal takes it on as a management agreement; every edit is a new version that goes back to Legal by itself', async () => {
  assert.equal(await refusal(U.mgr1, 'app_pm_contract_request_action', 'edit', { id: R.main, expected_version: 1, data: data(), change_note: 'x' }), 'permission_required',
    'the Property manager opens requests; the Contracts officer changes them');
  assert.equal((await call(U.mgr1, 'app_pm_contract_request', R.main)).can.edit, false);
  const h1 = (await reviews(R.main))[0];
  const taken = await call(U.lead, 'app_legal_intake', h1.id);
  assert.equal(await scalar('select kind from app_legal_agreements where id = $1', [taken.agreement_id]), 'management_agreement');
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'edit', { id: R.main, expected_version: 1, data: data() }), 'request_change_note');
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'edit', { id: R.main, expected_version: 9, data: data(), change_note: 'x' }), 'stale');
  const file2 = await upload(U.officer, 'contract-v2.pdf');
  const v2 = await call(U.officer, 'app_pm_contract_request_action', 'edit', { id: R.main, expected_version: 1,
    data: data({ terms: { ...terms, fee_percent: '4' } }), responsible_user_id: U.leasing, change_note: 'Owner asked for 4%', contract_file_id: file2 });
  assert.equal(v2.version, 2);
  const sent = await reviews(R.main);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].payload.version, 2);
  const r = await call(U.officer, 'app_pm_contract_request', R.main);
  assert.equal(r.legal, 'open');
  assert.equal(r.versions[0].change_note, 'Owner asked for 4%');
  assert.equal(r.data.terms.fee_percent, 4);
});

await check('C06 Legal asks for changes, then clears: the request waits for the owner, and only then takes the signed copy', async () => {
  await legalAnswers(R.main, 'changes_required', { notes: 'SYNTHETIC change' });
  let r = await call(U.officer, 'app_pm_contract_request', R.main);
  assert.equal(r.legal, 'changes_required');
  assert.equal(r.stage, 'under_legal_review');
  const signed = await upload(U.officer, 'signed.pdf');
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'sign', { id: R.main, expected_version: 2, file_id: signed, responsibility_starts_on: '2027-01-01' }), 'request_not_cleared');
  await call(U.officer, 'app_pm_contract_request_action', 'edit', { id: R.main, expected_version: 2, data: data({ terms: { ...terms, fee_percent: '4' } }),
    responsible_user_id: U.leasing, change_note: 'Legal\'s wording' });
  await legalAnswers(R.main, 'cleared');
  r = await call(U.officer, 'app_pm_contract_request', R.main);
  assert.equal(r.version, 3);
  assert.equal(r.stage, 'awaiting_owner');
  assert.equal(r.can.sign, true);
  assert.equal(r.can.approve, false, 'not before the signed copy');
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'sign', { id: R.main, expected_version: 3, file_id: signed }), 'request_responsibility_date');
  await call(U.officer, 'app_pm_contract_request_action', 'sign', { id: R.main, expected_version: 3, file_id: signed, responsibility_starts_on: '2027-01-01' });
  R.signed = signed;
  r = await call(U.boss, 'app_pm_contract_request', R.main);
  assert.equal(r.signed, true);
  assert.equal(r.can.approve, true);
});

await check('C07 a change after signing makes a new version: the old signed copy no longer counts', async () => {
  await call(U.officer, 'app_pm_contract_request_action', 'edit', { id: R.main, expected_version: 3, data: data({ terms: { ...terms, fee_percent: '4' } }),
    responsible_user_id: U.leasing, change_note: 'Unit 2 area corrected' });
  let r = await call(U.boss, 'app_pm_contract_request', R.main);
  assert.equal(r.version, 4);
  assert.equal(r.signed, false);
  assert.equal(r.stage, 'under_legal_review');
  assert.equal(await refusal(U.boss, 'app_pm_contract_request_action', 'approve', { id: R.main, expected_version: 4 }), 'request_not_cleared');
  await legalAnswers(R.main, 'cleared');
  assert.equal(await refusal(U.boss, 'app_pm_contract_request_action', 'approve', { id: R.main, expected_version: 4 }), 'request_not_signed');
  const signed4 = await upload(U.officer, 'signed-v4.pdf');
  await call(U.officer, 'app_pm_contract_request_action', 'sign', { id: R.main, expected_version: 4, file_id: signed4, responsibility_starts_on: '2026-12-20' });
  r = await call(U.boss, 'app_pm_contract_request', R.main);
  assert.equal(r.can.approve, true);
});

await check('C08 only the approver approves; approval creates the owner, building, units and an active agreement, and moves the contracts', async () => {
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'approve', { id: R.main, expected_version: 4 }), 'permission_required');
  const before = await counts();
  const done = await call(U.boss, 'app_pm_contract_request_action', 'approve', { id: R.main, expected_version: 4 });
  const after = await counts();
  assert.deepEqual(after, { parties: before.parties + 1, buildings: before.buildings + 1, units: before.units + 2, agreements: before.agreements + 1 });
  const a = (await q('select * from app_pm_agreements where id = $1', [done.agreement_id]))[0];
  assert.equal(a.status, 'active');
  assert.equal(a.starts_on.toISOString?.().slice(0, 10) ?? String(a.starts_on).slice(0, 10), '2027-01-01');
  const t = (await q('select * from app_pm_agreement_terms where agreement_id = $1', [a.id]))[0];
  assert.equal(t.status, 'approved');
  assert.equal(Number(t.fee_percent), 4);
  const units = await q(`select u.id, u.label, u.occupancy, u.readiness, u.manager_user_id, b.common_areas from app_pm_units u
    join app_pm_agreement_units au on au.pm_unit_id = u.id left join app_pm_buildings b on b.id = u.building_id where au.agreement_id = $1 order by u.label`, [a.id]);
  assert.equal(units.length, 2);
  assert.equal(units[0].occupancy, 'occupied');
  assert.equal(units[1].occupancy, 'vacant');
  assert.equal(units[0].manager_user_id, U.leasing, 'the responsible employee is in charge');
  assert.equal(units[0].common_areas[0].key, 'pool', 'shared facilities carried to the building');
  // Projects & Inventory holds them: the building is its own project, its units are managed and not for sale.
  const inv = await q(`select u.id, b.project_id, r.data as unit, p.data as project from app_pm_units u join app_pm_buildings b on b.id = u.building_id
    join records r on r.id = u.inventory_unit_id join records p on p.id = b.project_id
    join app_pm_agreement_units au on au.pm_unit_id = u.id where au.agreement_id = $1`, [a.id]);
  assert.equal(inv.length, 2, "both units link a P&I unit, in their building's P&I project");
  for (const x of inv) {
    assert.equal(x.unit.unit_status, 'managed', 'Managed, not for sale');
    assert.equal(x.unit.project_id, x.project_id);
    assert.ok(x.project.pm_building_id, 'the project PM made for the building');
  }
  assert.equal(Number(await scalar('select count(*) from app_project_buildings where project_id = $1', [inv[0].project_id])), 1, "the building is in its project's list");
  for (const u of units) {
    const owners = await scalar(`select app_private.pm_unit_owners($1, '2027-01-01'::date)`, [u.id]);
    assert.equal(owners.length, 1);
    assert.equal(Number(owners[0].share), 100);
  }
  const moved = await q(`select file_id, item_key from app_pm_files where entity = 'agreement' and entity_id = $1 and kind = 'contract' order by item_key`, [a.id]);
  assert.ok(moved.some((m) => m.item_key === 'signed_v4'), 'the signed copy is on the agreement');
  assert.ok(moved.some((m) => m.item_key === 'v1'), 'the contracts are on the agreement');
  assert.equal(Number(await scalar(`select count(*) from app_pm_files where entity = 'contract_request' and entity_id = $1 and kind = 'photo'`, [R.main])), 1,
    'inspection papers stay on the request');
  const r = await call(U.boss, 'app_pm_contract_request', R.main);
  assert.equal(r.status, 'approved');
  assert.equal(r.agreement.id, a.id);
  assert.ok(r.result.missing.some((m) => m.item === 'unit_lease'), 'the leased unit\'s lease is entered later');
  assert.ok(r.result.missing.some((m) => m.item === 'unit_ready'), 'the vacant unit waits for its keys before it is ready');
  assert.equal(await refusal(U.boss, 'app_pm_contract_request_action', 'approve', { id: R.main }), 'contract_request_state');
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'edit', { id: R.main, data: data(), change_note: 'late' }), 'contract_request_state');
});

await check('C09 the responsible employee sees "ready to start management" until they mark it started', async () => {
  let ready = await call(U.leasing, 'app_pm_contract_requests', { ready: 'me' });
  assert.equal(ready.requests.length, 1, 'without pm.requests.view');
  assert.equal(await refusal(U.leasing, 'app_pm_contract_request_action', 'start_step', { id: R.main, step: 'boat', done: true }), 'request_start_step');
  const step = await call(U.leasing, 'app_pm_contract_request_action', 'start_step', { id: R.main, step: 'keys', done: true });
  assert.deepEqual(step.start_steps, { keys: true });
  assert.deepEqual((await call(U.leasing, 'app_pm_contract_request', R.main)).start_steps, { keys: true });
  assert.equal((await call(U.mgr2, 'app_pm_contract_requests', { ready: 'me' })).requests.length, 0);
  assert.equal(await refusal(U.mgr2, 'app_pm_contract_request_action', 'start', { id: R.main }), 'contract_request_not_found');
  await call(U.leasing, 'app_pm_contract_request_action', 'start', { id: R.main });
  ready = await call(U.leasing, 'app_pm_contract_requests', { ready: 'me' });
  assert.equal(ready.requests.length, 0);
});

await check('C10 the owner declines: the reason is required, Legal\'s open review is withdrawn and nothing moves', async () => {
  const before = await counts();
  const made = await call(U.officer, 'app_pm_contract_request_action', 'create', { data: data({ owner: { name_ar: 'مالك يرفض', phone: '0557770000', id_type: 'national_id', id_number: '1000000077' } }) });
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'decline', { id: made.id, reason: '' }), 'reason_required');
  await call(U.officer, 'app_pm_contract_request_action', 'decline', { id: made.id, reason: 'The owner chose another office' });
  const r = await call(U.officer, 'app_pm_contract_request', made.id);
  assert.equal(r.status, 'owner_declined');
  assert.equal(r.decline_reason, 'The owner chose another office');
  assert.equal((await reviews(made.id))[0].status, 'withdrawn');
  assert.deepEqual(await counts(), before);
});

await check('C11 an owner already in People is chosen, not typed again, and the approval links them', async () => {
  const owner = await scalar(`select owner_party_id from app_pm_contract_requests where id = $1`, [R.main]);
  const made = await call(U.officer, 'app_pm_contract_request_action', 'create', { owner_party_id: owner,
    data: data({ owner: {}, buildings: [], units: [{ key: 'v', label: 'فيلا', state: 'needs_preparation' }] }) });
  await legalAnswers(made.id, 'cleared');
  const signed = await upload(U.officer, 'signed-villa.pdf');
  await call(U.officer, 'app_pm_contract_request_action', 'sign', { id: made.id, expected_version: 1, file_id: signed, responsibility_starts_on: '2027-02-01' });
  const before = await counts();
  const done = await call(U.boss, 'app_pm_contract_request_action', 'approve', { id: made.id, expected_version: 1 });
  const after = await counts();
  assert.equal(after.parties, before.parties, 'no second owner');
  assert.equal(await scalar('select owner_party_id from app_pm_agreements where id = $1', [done.agreement_id]), owner);
  assert.equal(await scalar(`select readiness from app_pm_units u join app_pm_agreement_units au on au.pm_unit_id = u.id where au.agreement_id = $1`, [done.agreement_id]), 'inspection_required');
});

await check('C12 the files hang on the request: its people open them, someone who cannot see it does not', async () => {
  const f = (await q(`select file_id from app_pm_files where entity = 'contract_request' and entity_id = $1 limit 1`, [R.main]))[0].file_id;
  assert.equal(await scalar(`select app_private.pm_entity_visible('contract_request', $1)`, [R.main]), false, 'nobody signed in');
  assert.equal((await sqlAs(U.boss, `select app_private.pm_entity_visible('contract_request', $1) v`, [R.main]))[0].v, true);
  assert.equal((await sqlAs(U.mgr2, `select app_private.pm_entity_visible('contract_request', $1) v`, [R.main]))[0].v, false);
  assert.ok(f);
});

await check('C13 the office’s standard clauses are one Property setting the contract prints', async () => {
  const saved = await call(U.boss, 'app_pm_settings_save', { contract_clauses: 'البند الأول: SYNTHETIC clause.' });
  assert.equal(saved.contract_clauses, 'البند الأول: SYNTHETIC clause.');
  assert.equal(await refusal(U.boss, 'app_pm_settings_save', { contract_clauses: 5 }), 'rules_contract_clauses');
  assert.equal(await refusal(U.officer, 'app_pm_settings_save', { contract_clauses: 'x' }), 'permission_required');
  const r = await call(U.boss, 'app_pm_contract_request', R.main);
  assert.ok(r.versions.every((v) => v.data && v.data.terms), 'each version carries the data its contract prints from');
});

await check('C14 a request may add its units to a building already registered; approval adds them there and makes no building', async () => {
  const known = (await sqlAs(U.boss, `select (app_private.pm_building_save($1, 'app')).id`, [{ name_ar: 'عمارة مسجلة', building_number: 'K-9', city: 'Riyadh' }]))[0].id;
  const made = await call(U.officer, 'app_pm_contract_request_action', 'create', { data: data({
    owner: { kind: 'person', name_ar: 'مالك العمارة المسجلة', phone: '0556660000', id_type: 'national_id', id_number: '1000000066' },
    buildings: [{ key: 'k', building_id: known }], units: [{ key: 'k1', building_key: 'k', label: 'محل 1', state: 'needs_preparation' }] }) });
  const r = await call(U.officer, 'app_pm_contract_request', made.id);
  assert.equal(r.data.buildings[0].building_id, known);
  assert.equal(r.data.buildings[0].name_ar, 'عمارة مسجلة', 'the request keeps the registered building’s name');
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'create', { data: data({ owner: { name_ar: 'مالك آخر', phone: '0554440099', id_type: 'national_id', id_number: '1000000099' }, buildings: [{ key: 'z', building_id: '00000000-0000-0000-0000-000000000999' }], units: [] }) }), 'building_not_found');
  await legalAnswers(made.id, 'cleared');
  const signed = await upload(U.officer, 'signed-known.pdf');
  await call(U.officer, 'app_pm_contract_request_action', 'sign', { id: made.id, expected_version: 1, file_id: signed, responsibility_starts_on: '2027-03-01' });
  const before = await counts();
  const done = await call(U.boss, 'app_pm_contract_request_action', 'approve', { id: made.id, expected_version: 1 });
  const after = await counts();
  assert.equal(after.buildings, before.buildings, 'no second building');
  assert.equal(after.units, before.units + 1);
  assert.equal(await scalar(`select u.building_id from app_pm_units u join app_pm_agreement_units au on au.pm_unit_id = u.id where au.agreement_id = $1`, [done.agreement_id]), known);
});

await check('C15 the place lists: a level under its parent and a search, for whoever manages requests or properties only', async () => {
  const countries = await call(U.officer, 'app_pm_places', {});
  assert.deepEqual(countries.rows.map((r) => r.name_en), ['Saudi Arabia']);
  const regions = await call(U.officer, 'app_pm_places', { level: 'region', parent: countries.rows[0].id });
  assert.equal(regions.rows[0].name_ar, 'منطقة الرياض');
  const districts = await call(U.officer, 'app_pm_places', { level: 'district', parent: '00000000-0000-4000-8000-0000000000c1' });
  assert.equal(districts.rows[0].name_en, 'Al Malqa');
  assert.equal(Number(districts.rows[0].lat), 24.8125, 'a district in the list carries its centre, so the map opens on it (7 Dec 2026)');
  const cities = await call(U.officer, 'app_pm_places', { level: 'city', parent: regions.rows[0].id });
  assert.ok(cities.rows.some((c) => c.lat != null && c.lng != null), 'a city in the list carries the centre of its districts');
  const found = await call(U.boss, 'app_pm_places', { search: 'الملقا' });
  assert.equal(found.rows[0].kind, 'district');
  assert.equal(Number(found.rows[0].lat), 24.8125, 'a search result carries its point for the map');
  const road = (await call(U.boss, 'app_pm_places', { search: 'فهد' })).rows[0];
  assert.equal(road.kind, 'road');
  assert.deepEqual([road.note_ar, road.note_en], ['الرياض', 'Riyadh'], 'a landmark names its city in both languages, not the English text it keeps (7 Dec 2026)');
  for (const spelling of ['Malqa', 'malqaa', 'Al-Malqa'])
    assert.equal((await call(U.boss, 'app_pm_places', { search: spelling })).rows[0]?.name_en, 'Al Malqa', spelling + ' finds Al Malqa: Latin spellings match loosely');
  assert.equal(await refusal(U.officer, 'app_pm_places', { level: 'planet' }), 'place_level');
  assert.equal(await refusal(U.acct, 'app_pm_places', {}), 'permission_required');
});

await check('C16 the place under a pin: district, city, region and country from the outlines; outside them, nothing is guessed', async () => {
  const at = await call(U.officer, 'app_pm_place_at', 24.8126, 46.6106);
  assert.deepEqual([at.district.name_en, at.city.name_en, at.region.name_en, at.country.name_en], ['Al Malqa', 'Riyadh', 'Riyadh Region', 'Saudi Arabia']);
  const sea = await call(U.officer, 'app_pm_place_at', 20, 40);
  assert.equal(sea.district, null);
  assert.equal(await refusal(U.officer, 'app_pm_place_at', 120, 46), 'building_location');
  assert.equal(await refusal(U.acct, 'app_pm_place_at', 24.8, 46.6), 'permission_required');
});

await check('C17 a new building keeps its pin and picked place; approval puts the pin on the building', async () => {
  const place = { country_id: 'd15a0003-0000-4000-8000-000000000001', city_id: '00000000-0000-4000-8000-0000000000c1', district_id: 'not-a-uuid', city_ar: 'الرياض', district_en: 'Al Malqa' };
  const building = { key: 'p', name_ar: 'عمارة الدبوس', city: 'الرياض', district: 'حي الملقا', latitude: '24.81251234', longitude: '46.6105', place };
  const owner = { kind: 'person', name_en: 'Pin Owner', phone: '0557770000', id_type: 'national_id', id_number: '1000000077' };
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'create', { data: data({ owner, buildings: [{ ...building, longitude: null }], units: [] }) }), 'building_location');
  const made = await call(U.officer, 'app_pm_contract_request_action', 'create', { data: data({ owner, buildings: [building], units: [{ key: 'p1', building_key: 'p', label: 'شقة 1', state: 'needs_preparation' }] }) });
  const r = await call(U.officer, 'app_pm_contract_request', made.id);
  assert.equal(Number(r.data.buildings[0].latitude), 24.812512, 'kept to 6 decimals');
  assert.equal(r.data.buildings[0].place.city_id, '00000000-0000-4000-8000-0000000000c1');
  assert.equal(r.data.buildings[0].place.district_id, undefined, 'a wrong id is dropped');
  assert.equal(r.data.buildings[0].place.district_en, 'Al Malqa');
  await legalAnswers(made.id, 'cleared');
  const signed = await upload(U.officer, 'signed-pin.pdf');
  await call(U.officer, 'app_pm_contract_request_action', 'sign', { id: made.id, expected_version: 1, file_id: signed, responsibility_starts_on: '2027-04-01' });
  const done = await call(U.boss, 'app_pm_contract_request_action', 'approve', { id: made.id, expected_version: 1 });
  const pin = (await q(`select b.latitude, b.longitude, b.city, b.district from app_pm_buildings b where b.id = ($1::jsonb->>'p')::uuid`, [JSON.stringify(done.result.buildings)]))[0];
  assert.deepEqual([Number(pin.latitude), Number(pin.longitude), pin.city, pin.district], [24.812512, 46.6105, 'الرياض', 'حي الملقا']);
});

await check('C18 unit counts: rows of type and number pass Legal; approval makes that many units, needing preparation, to complete later', async () => {
  const owner = { kind: 'person', name_ar: 'مالك الأعداد', phone: '0558880000', id_type: 'national_id', id_number: '1000000088' };
  const counted = (unit_counts) => data({ owner, buildings: [{ key: 'n', name_ar: 'عمارة الأعداد', common_areas: [] }], units: [], unit_counts });
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'create', { data: counted([{ key: 'x', unit_type: 'شقة', count: 0 }]) }), 'request_unit_counts');
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'create', { data: counted([{ key: 'x', unit_type: 'شقة', count: 2, area_from: '120', area_to: '90' }]) }), 'request_unit_counts');
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'create', { data: counted([{ key: 'x', unit_type: 'شقة', count: 150 }, { key: 'y', unit_type: 'محل', count: 60 }]) }), 'request_size');
  const made = await call(U.officer, 'app_pm_contract_request_action', 'create', { data: counted([
    { key: 'a', building_key: 'n', unit_type: 'شقة', count: 3, area_from: '100', area_to: '100' },
    { key: 'b', building_key: 'n', unit_type: 'شقة', count: 2, area_from: '90', area_to: '120', notes: 'SYNTHETIC upper floors' }]) });
  const listed = (await call(U.officer, 'app_pm_contract_requests', {})).requests.find((x) => x.id === made.id);
  assert.equal(listed.units, 5, 'the list counts the units the rows stand for');
  await legalAnswers(made.id, 'cleared');
  const signed = await upload(U.officer, 'signed-counts.pdf');
  await call(U.officer, 'app_pm_contract_request_action', 'sign', { id: made.id, expected_version: 1, file_id: signed, responsibility_starts_on: '2027-05-01' });
  const before = await counts();
  const done = await call(U.boss, 'app_pm_contract_request_action', 'approve', { id: made.id, expected_version: 1 });
  assert.equal((await counts()).units, before.units + 5);
  const made5 = await q(`select u.label, app_private.pm_unit_facts(u)->>'area' as area, u.unit_type, u.readiness, r.data->>'unit_status' as sales, r.data->>'project_id' as project
    from app_pm_units u join app_pm_agreement_units au on au.pm_unit_id = u.id left join records r on r.id = u.inventory_unit_id where au.agreement_id = $1 order by u.label`, [done.agreement_id]);
  assert.deepEqual(made5.map((u) => u.label), ['شقة 1', 'شقة 2', 'شقة 3', 'شقة 4', 'شقة 5'], 'numbered on across rows of one type');
  assert.deepEqual(made5.map((u) => u.area === null ? null : Number(u.area)), [100, 100, 100, null, null], 'an area only where the row gave one size');
  assert.ok(made5.every((u) => u.readiness !== 'ready'), 'none is ready before someone prepares it');
  assert.ok(made5.every((u) => u.sales === 'managed'), 'every counted unit is a P&I unit, managed and not for sale');
  assert.equal(new Set(made5.map((u) => u.project)).size, 1, "all in their building's one project");
  assert.deepEqual(done.result.missing.filter((m) => m.item === 'unit_details').map((m) => m.label), ['شقة × 3', 'شقة × 2']);
});

await check('C19 a renewal: units already on file of the owner on file are linked on approval, not made again; a managed unit is refused', async () => {
  const done14 = (await q(`select agreement_id from app_pm_contract_requests where agreement_id is not null order by approved_at desc limit 1`))[0].agreement_id;
  const unitId = (await q(`select pm_unit_id from app_pm_agreement_units where agreement_id = $1 limit 1`, [done14]))[0].pm_unit_id;
  const owner = await scalar(`select owner_party_id from app_pm_agreements where id = $1`, [done14]);
  const renewal = (extra = {}) => data({ owner: {}, buildings: [], units: [], existing_units: [{ pm_unit_id: unitId }], ...extra });
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'create', { owner_party_id: owner, data: renewal() }), 'request_unit_managed');
  await q(`update app_pm_agreements set status = 'ended' where id = $1`, [done14]);
  assert.equal(await refusal(U.officer, 'app_pm_contract_request_action', 'create', { data: renewal({ owner: { kind: 'person', name_ar: 'مالك آخر', phone: '0551112299', id_type: 'national_id', id_number: '1000001299' } }) }), 'request_units_owner');
  const made = await call(U.officer, 'app_pm_contract_request_action', 'create', { owner_party_id: owner, data: renewal() });
  await legalAnswers(made.id, 'cleared');
  const signed = await upload(U.officer, 'signed-renewal.pdf');
  await call(U.officer, 'app_pm_contract_request_action', 'sign', { id: made.id, expected_version: 1, file_id: signed, responsibility_starts_on: '2027-06-01' });
  const before = await counts();
  const done = await call(U.boss, 'app_pm_contract_request_action', 'approve', { id: made.id, expected_version: 1 });
  assert.equal((await counts()).units, before.units, 'no unit is made again');
  assert.equal(await scalar(`select pm_unit_id from app_pm_agreement_units where agreement_id = $1`, [done.agreement_id]), unitId);
});

console.log(`${passed} pm contract request checks passed`);
