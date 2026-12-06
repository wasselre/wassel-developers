// Local PGlite checks for the places migration (*_pm_places_building.sql, docs/property-management.md «Places»): the
// building page lists the draft and active agreements on its units only for a holder of pm.agreements.view and only
// those the person sees, keeping every key it returned before; a paper attaches to a building with the key that edits
// a building's units, only for a building the person sees and only a file they uploaded, and lists on that building.
// Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-pm-places-database.mjs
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

// What the real chain has and this test database does not (as scripts/test-pm-buildings-database.mjs).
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
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
const later = migrations.filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql', '_pm_record_papers.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
await load('_pm_contract_requests.sql');
await load('_pm_buildings_first.sql');
// The real chain's attach guard on app_pm_files (file_access_scopes), unchanged by this migration; this test database
// does not load that migration's file tables, so only the guard and its trigger are taken from it.
{
  const sql = readFileSync('supabase/migrations/' + migrations.find((n) => n.endsWith('_file_access_scopes.sql')), 'utf8');
  const from = sql.indexOf('CREATE FUNCTION app_private.pm_file_attach_guard()');
  const to = sql.indexOf("EXECUTE FUNCTION app_private.pm_file_attach_guard('file_id');", from) + "EXECUTE FUNCTION app_private.pm_file_attach_guard('file_id');".length;
  assert.ok(from > 0 && to > from, 'the attach guard is in file_access_scopes');
  await db.exec(sql.slice(from, to));
}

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
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; }
};

// ---------------------------------------------------------------- people
const U = { boss: uuid(601), mgr1: uuid(602), mgr2: uuid(603), leasing: uuid(604) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const PM = await scalar(`select id from app_workspaces where kind = 'property'`);
const member = async (user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [PM, user]);
const joinRole = async (roleKey, users) => {
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, roleKey]);
  assert.ok(role, `role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(u), role]);
};
await joinRole('manager', [U.boss]);
await joinRole('property_manager', [U.mgr1, U.mgr2]);
await joinRole('leasing_agent', [U.leasing]);
// The managers list a building's papers (pm.properties.files_view with pm.papers.view, as the release copied them onto
// the roles that held pm.papers.view). pm.papers.view comes from library_reach, which this test database does not load.
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('pm.papers.view', 'property', false, false, 'Property papers', 'أوراق الأملاك', 90) ON CONFLICT (key) DO NOTHING`);
await db.query(`insert into app_workspace_role_permissions(role_id, permission_key) select r.id, k from app_workspace_roles r,
  unnest(array['pm.properties.files_view','pm.papers.view']) k where r.workspace_id = $1 and r.key in ('manager','property_manager')
  on conflict do nothing`, [PM]);
// The leasing agent is the person without pm.agreements.view here, whatever the seed gave the role.
await db.query(`delete from app_workspace_role_permissions rp using app_workspace_roles r where r.id = rp.role_id and r.workspace_id = $1
  and r.key = 'leasing_agent' and rp.permission_key = 'pm.agreements.view'`, [PM]);

let fileNo = 900;
const upload = async (uploader, name = `paper-${fileNo}.pdf`) => {
  const id = uuid(fileNo++);
  await db.query(`insert into files(id, uploaded_by_user_id, storage_path, mime_type, original_name) values ($1, $2, $3, 'application/pdf', $4)`,
    [id, uploader, `${uploader}/${id}.pdf`, name]);
  return id;
};
const key = (n) => `pl-test-key-${String(n).padStart(4, '0')}`;
const S = {};

await check('P01 seed: a building with a unit for each manager, an owner and four agreements in each status', async () => {
  S.cedar = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Cedar Court', building_number: 'C-1', city: 'Riyadh', manager_user_id: U.mgr1, request_key: key(1) })).id;
  S.c1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Cedar 1', unit_number: '1', building_id: S.cedar, manager_user_id: U.mgr1, request_key: key(2) })).id;
  S.c2 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Cedar 2', unit_number: '2', building_id: S.cedar, manager_user_id: U.mgr2, request_key: key(3) })).id;
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner A', phone: '0505550012' })).id;
  const agreement = async (number, status, units) => {
    const id = await scalar(`insert into app_pm_agreements(workspace_id, number, owner_party_id, status, starts_on, ends_on, created_by)
      values ($1, $2, $3, $4, '2026-01-01', '2027-12-31', $5) returning id`, [PM, number, S.owner, status, U.boss]);
    for (const unit of units) await db.query(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values ($1, $2)`, [id, unit]);
    return id;
  };
  S.active = await agreement('A-1', 'active', [S.c1]);
  S.draft = await agreement('A-2', 'draft', [S.c2]);
  S.ended = await agreement('A-3', 'ended', [S.c1]);
  S.cancelled = await agreement('A-4', 'cancelled', [S.c1, S.c2]);
  await db.query(`insert into app_pm_agreement_terms(agreement_id, effective_from, fee_basis, fee_percent, status) values ($1, '2026-01-01', 'percent_of_collected', 7.5, 'approved'),
    ($1, '2027-01-01', 'percent_of_collected', 8, 'draft')`, [S.active]);
  // Before this migration: what the building page returned, to prove nothing it returned changes.
  S.before = await call(U.boss, 'app_pm_building', S.cedar);
  await loadName(migrations.find((n) => n.endsWith('_pm_places_building.sql')));
});

await check('P02 the building page keeps every key it returned and adds the agreements', async () => {
  const after = await call(U.boss, 'app_pm_building', S.cedar);
  for (const k of Object.keys(S.before)) assert.ok(k in after, `key ${k} kept`);
  for (const k of Object.keys(S.before.can)) assert.deepEqual(after.can[k], S.before.can[k], `can.${k} unchanged`);
  for (const k of ['units', 'owners', 'files', 'ejar', 'collection', 'repairs']) assert.deepEqual(after[k], S.before[k], `${k} unchanged`);
  assert.deepEqual([after.can.agreements, after.can.agreements_manage, after.can.attach], [true, true, true]);
});

await check('P03 a holder of pm.agreements.view sees the draft and active agreements on the units, with owner, fee and waiting terms', async () => {
  const b = await call(U.boss, 'app_pm_building', S.cedar);
  assert.deepEqual(b.agreements.map((a) => a.number), ['A-1', 'A-2'], 'active first; ended and cancelled are left out');
  const a1 = b.agreements[0];
  assert.deepEqual([a1.id, a1.status, a1.owner.id, a1.owner.name, Number(a1.units)], [S.active, 'active', S.owner, 'Owner A', 1]);
  assert.deepEqual([a1.fee.basis, Number(a1.fee.percent), Number(a1.pending_terms)], ['percent_of_collected', 7.5, 1]);
  assert.equal(b.agreements[1].fee, null, 'no approved terms yet');
});

await check('P04 without pm.agreements.view the building page has no agreements; a manager sees only those on units he sees', async () => {
  const agent = await call(U.leasing, 'app_pm_building', S.cedar);
  assert.equal(agent.agreements, null);
  assert.equal(agent.can.agreements, false);
  const mine = await call(U.mgr1, 'app_pm_building', S.cedar);
  assert.deepEqual(mine.units.map((u) => u.id), [S.c1]);
  assert.deepEqual((mine.agreements ?? []).map((a) => a.id), [S.active], 'the agreement on his colleague\'s unit stays hidden');
  const none = await call(U.boss, 'app_pm_building', null);
  assert.deepEqual(none.agreements, [], 'the no-building page lists none here');
  assert.equal(none.can.attach, false, 'nothing attaches to the no-building page');
});

await check('P05 a paper attaches to a building with the key that edits its units, and lists on that building', async () => {
  S.plan = await upload(U.boss, 'site-plan.pdf');
  const res = await call(U.boss, 'app_pm_record_paper_link', { entity: 'building', entity_id: S.cedar, file_id: S.plan });
  assert.equal(res.ok, true);
  const row = (await q(`select entity, entity_id, kind, item_key, added_by from app_pm_files where file_id = $1`, [S.plan]))[0];
  assert.deepEqual([row.entity, row.entity_id, row.kind, row.item_key, row.added_by], ['building', S.cedar, 'document', null, U.boss]);
  assert.equal(Number(await scalar(`select count(*) from app_pm_log where entity = 'building' and entity_id = $1 and action = 'file_linked'`, [S.cedar])), 1);
  assert.deepEqual((await call(U.boss, 'app_pm_record_paper_link', { entity: 'building', entity_id: S.cedar, file_id: S.plan })).repeated, true);
  const papers = await call(U.boss, 'app_pm_record_papers', 'building', S.cedar);
  assert.deepEqual(papers.papers.map((p) => [p.file_id, p.name]), [[S.plan, 'site-plan.pdf']]);
  assert.equal(papers.can.attach, true);
});

await check('P06 attaching to a building is refused without the key, for a building the person does not see, with a role or someone else\'s file', async () => {
  const mine = await upload(U.leasing, 'agent.pdf');
  assert.equal(await refusal(U.leasing, 'app_pm_record_paper_link', { entity: 'building', entity_id: S.cedar, file_id: mine }), 'permission_required');
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'building', entity_id: uuid(77777), file_id: await upload(U.boss) }), 'building_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'building', entity_id: S.cedar, file_id: await upload(U.boss), role: 'title_deed' }), 'ejar_field');
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'building', entity_id: S.cedar, file_id: mine }), 'file_not_yours');
  assert.equal(await refusal(U.boss, 'app_pm_record_papers', 'building', uuid(77777)), 'building_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_record_paper_link', { entity: 'agreement', entity_id: S.active, file_id: await upload(U.boss) }), 'ejar_entity');
});

await check('P07 a building\'s papers list only to holders of the keys that list them on its page (files_view and papers.view)', async () => {
  const before = await call(U.mgr1, 'app_pm_building', S.cedar);
  assert.notEqual(before.files, null, 'the property manager lists the building\'s papers today');
  assert.deepEqual((await call(U.mgr1, 'app_pm_record_papers', 'building', S.cedar)).papers.map((p) => p.file_id), [S.plan]);
  await db.query(`delete from app_workspace_role_permissions rp using app_workspace_roles r where r.id = rp.role_id and r.workspace_id = $1
    and r.key = 'property_manager' and rp.permission_key = 'pm.papers.view'`, [PM]);
  const after = await call(U.mgr1, 'app_pm_building', S.cedar);
  assert.equal(after.files, null, 'without pm.papers.view the building page lists no papers');
  assert.equal(after.can.attach, false, 'nor offers to attach one');
  assert.equal(await refusal(U.mgr1, 'app_pm_record_papers', 'building', S.cedar), 'permission_required');
});

console.log(`${passed} pm places checks passed`);
