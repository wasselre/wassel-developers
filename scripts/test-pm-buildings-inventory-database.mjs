// Local PGlite checks for "buildings and units live in Projects & Inventory" (migration
// *_pm_buildings_in_inventory.sql, docs/property-management.md): a building or a unit in no inventory added from
// Property management (Properties' add forms, the CSV import) is made in Projects & Inventory and linked, its units
// are «مُدارة، ليست للبيع» / "Managed, not for sale", Sales never offers them, and PM rows made before stay as they
// were. Contract request approval is checked in scripts/test-pm-contract-requests-database.mjs. It loads the
// property management chain and the shared groundwork as the real chain does. Synthetic data only: no environment
// files, remote database or provider calls.
// Run with: node scripts/test-pm-buildings-inventory-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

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

// What the real chain has and this test database does not (as scripts/test-pm-contract-requests-database.mjs).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'internal', ADD COLUMN document_type text,
    ADD COLUMN IF NOT EXISTS folder_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS title text;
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
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
// Projects & Inventory as the real chain has it, in the parts this file uses: the buildings list
// (20261116700000_projects_inventory_v1.sql), the auto-number counters, and the models' numbered fields.
await db.exec(`
  CREATE TABLE public.app_project_buildings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60), phase text, floors integer, handover_date date, sort integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
  CREATE UNIQUE INDEX app_project_buildings_name ON public.app_project_buildings (project_id, lower(btrim(name)));
  CREATE TABLE public.auto_id_counters (model_id uuid NOT NULL, field_id uuid NOT NULL, scope_key text NOT NULL, current_value bigint NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (model_id, field_id, scope_key));
  UPDATE public.models SET schema = jsonb_set(schema, '{sections,0,fields}', (schema #> '{sections,0,fields}') || '[{"id":"497c4ae2-b858-4bc0-a61a-7b9c21993efb","name":"unit_code","type":"auto_id","auto_id_prefix":"U-","auto_id_padding":4,"auto_id_start_value":1}]')
   WHERE name = 'units';
  UPDATE public.models SET schema = '{"sections":[{"id":"s","fields":[{"id":"c6206608-7b22-4b8b-b19e-87ed2097234d","name":"project_id","type":"auto_id","auto_id_prefix":"م ش","auto_id_padding":3}]}]}'
   WHERE name = 'all_projects';
`);
await load('_pm_contract_requests.sql');
await load('_pm_contract_request_places.sql');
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
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; }
};
/** The error a statement ends with, as someone, or null. */
const fails = async (user, sql, args = []) => {
  await as(user);
  try { await db.query(sql, args.map(value)); return null; } catch (e) { return String(e.message); } finally { await reset(); }
};

// ---------------------------------------------------------------- people
const U = { boss: uuid(601), mgr1: uuid(602), outsider: uuid(603) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const member = async (kind, user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [await ws(kind), user]);
const joinRole = async (kind, roleKey, users) => {
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws(kind), roleKey]);
  assert.ok(role, `${kind} role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(kind, u), role]);
};
await joinRole('property', 'manager', [U.boss]);
await joinRole('property', 'property_manager', [U.mgr1]);

// A developer's project with one available unit, made the way P&I makes them.
const DEV = uuid(990), DEV_UNIT = uuid(991);
await db.exec(`SET session_replication_role = replica`);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'all_projects'`, [DEV, JSON.stringify({ project_name: 'Developer Towers' })]);
await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'units'`,
  [DEV_UNIT, JSON.stringify({ project_id: DEV, unit_code: 'U-0041', unit_number: 41, unit_status: 'available', unit_area: 150 })]);
await db.exec(`SET session_replication_role = origin`);

const rec = async (id) => (await q('select r.id, m.name as model, r.data from records r join models m on m.id = r.model_id where r.id = $1', [id]))[0] ?? null;
const pmBuilding = async (id) => (await q('select * from app_pm_buildings where id = $1', [id]))[0];
const pmUnit = async (id) => (await q('select * from app_pm_units where id = $1', [id]))[0];
const facts = async (id) => scalar('select app_private.pm_unit_facts(u) from app_pm_units u where u.id = $1', [id]);
const S = {};

// ---------------------------------------------------------------- Properties: add a building, add a unit
await check('B01 a private owner\'s building added in Properties becomes its own P&I project, with the building in its list', async () => {
  const saved = await call(U.boss, 'app_pm_property_action', 'building_save', { name_ar: 'عمارة الياسمين', name_en: 'Yasmin Building', building_number: 'Y1',
    city: 'الرياض', manager_user_id: U.mgr1, request_key: 'bld-yasmin-1' });
  S.b1 = saved.id;
  const b = await pmBuilding(S.b1);
  assert.ok(b.project_id, 'the PM building links its project');
  const p = await rec(b.project_id);
  assert.equal(p.model, 'all_projects');
  assert.equal(p.data.project_name, 'عمارة الياسمين', 'named after the building');
  assert.equal(p.data.pm_building_id, S.b1);
  assert.equal(p.data.is_public, false, 'never public');
  assert.match(p.data.project_id, /^م ش\d{3}$/, 'numbered like any project');
  assert.deepEqual((await q('select name from app_project_buildings where project_id = $1', [b.project_id])).map((x) => x.name), ['Y1'],
    'the building is in the project\'s buildings list, by its number');
  const log = await q(`select details from app_pm_log where entity_id = $1 and action = 'building_created'`, [S.b1]);
  assert.equal(log[0].details.in_inventory, true);
});

await check('B02 a unit in no inventory added to it is a P&I unit, managed and not for sale, linked; PM reads its facts from it', async () => {
  const saved = await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'شقة 3', unit_number: '3', building_id: S.b1, floor: '1', area: '140',
    bedrooms: '3', unit_type: 'شقة', request_key: 'unit-yasmin-3' });
  S.u1 = saved.id;
  const u = await pmUnit(S.u1);
  assert.ok(u.inventory_unit_id, 'the PM unit links its P&I unit');
  const r = await rec(u.inventory_unit_id);
  assert.equal(r.model, 'units');
  assert.equal(r.data.unit_status, 'managed', 'Managed, not for sale');
  assert.equal(r.data.project_id, (await pmBuilding(S.b1)).project_id, 'in the building\'s project');
  assert.equal(r.data.building_number, 'Y1', 'joined to the buildings list by its name');
  assert.deepEqual([r.data.unit_number, r.data.floor, r.data.unit_area, r.data.bedrooms, r.data.unit_type, r.data.unit_name], [3, '1', 140, 3, 'شقة', 'شقة 3']);
  assert.equal(r.data.unit_code, 'U-0042', 'the next unit code after the highest one used');
  assert.deepEqual([u.floor, u.area, u.bedrooms, u.unit_type], [null, null, null, null], 'PM keeps no copy of the facts');
  assert.deepEqual([u.label, u.unit_number], ['شقة 3', '3'], 'only its name and number, which its duplicate search reads');
  const f = await facts(S.u1);
  assert.deepEqual([f.label, f.floor, Number(f.area), f.bedrooms, f.unit_type, f.project.name, f.inventory.sales_status],
    ['شقة 3', '1', 140, 3, 'شقة', 'عمارة الياسمين', 'managed']);
  const shown = await call(U.mgr1, 'app_pm_unit', S.u1);
  assert.equal(Number(shown.area), 140, 'the unit screen shows the P&I facts');
});

await check('B03 the duplicate search still runs for a new unit made in P&I, and a refused save leaves nothing in P&I', async () => {
  const before = Number(await scalar(`select count(*) from records r join models m on m.id = r.model_id where m.name = 'units'`));
  assert.equal(await refusal(U.boss, 'app_pm_property_action', 'unit_save', { label: 'شقة ثالثة', unit_number: '3', building_id: S.b1, request_key: 'unit-yasmin-3b' }),
    'possible_duplicate');
  assert.equal(Number(await scalar(`select count(*) from records r join models m on m.id = r.model_id where m.name = 'units'`)), before);
  const again = await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'شقة 3', unit_number: '3', building_id: S.b1, request_key: 'unit-yasmin-3' });
  assert.equal(again.repeated, true, 'a repeat returns the first save');
  assert.equal(Number(await scalar(`select count(*) from records r join models m on m.id = r.model_id where m.name = 'units'`)), before, 'and makes nothing twice');
});

await check('B04 a unit with no building is its own P&I project (a villa is its own building)', async () => {
  const saved = await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'فيلا النخيل', area: '400', manager_user_id: U.mgr1, request_key: 'unit-villa-1' });
  S.villa = saved.id;
  const r = await rec((await pmUnit(S.villa)).inventory_unit_id);
  assert.equal(r.data.unit_status, 'managed');
  const p = await rec(r.data.project_id);
  assert.equal(p.data.project_name, 'فيلا النخيل');
  assert.equal(p.data.pm_unit_id, S.villa);
  assert.equal(r.data.building_number, undefined);
});

await check('B05 a developer\'s unit is linked as before: nothing is made in P&I and its status is untouched', async () => {
  const before = Number(await scalar('select count(*) from records'));
  const saved = await call(U.boss, 'app_pm_property_action', 'unit_save', { inventory_unit_id: DEV_UNIT, manager_user_id: U.mgr1, request_key: 'unit-dev-41' });
  assert.equal((await pmUnit(saved.id)).inventory_unit_id, DEV_UNIT);
  assert.equal(Number(await scalar('select count(*) from records')), before);
  assert.equal((await rec(DEV_UNIT)).data.unit_status, 'available');
});

await check('B06 rows made before this change stay as they were: a unit added to an old building with no project stays PM\'s own', async () => {
  S.old = await scalar(`insert into app_pm_buildings(workspace_id, name_ar, manager_user_id) values (app_private.pm_ws(), 'عمارة قديمة', $1) returning id`, [U.mgr1]);
  const saved = await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'مكتب 1', building_id: S.old, area: '60', request_key: 'unit-old-1' });
  const u = await pmUnit(saved.id);
  assert.equal(u.inventory_unit_id, null, 'no P&I unit for a building that has no P&I project');
  assert.equal(Number(u.area), 60, 'its facts stay on the PM unit');
  assert.equal((await pmBuilding(S.old)).project_id, null, 'the old building is not moved');
});

await check('B07 a rename in PM carries to P&I: the project, its buildings list and its units', async () => {
  const b = await pmBuilding(S.b1);
  await call(U.boss, 'app_pm_property_action', 'building_save', { id: S.b1, name_ar: 'برج الياسمين', name_en: 'Yasmin Tower', building_number: 'Y2', city: 'الرياض',
    manager_user_id: U.mgr1, request_key: 'bld-yasmin-2', duplicate_reason: 'renumbered by the owner' });
  const after = await pmBuilding(S.b1);
  assert.equal(after.project_id, b.project_id, 'an edit that sends no project keeps the one PM made');
  assert.equal((await rec(b.project_id)).data.project_name, 'برج الياسمين');
  assert.deepEqual((await q('select name from app_project_buildings where project_id = $1', [b.project_id])).map((x) => x.name), ['Y2']);
  assert.equal((await rec((await pmUnit(S.u1)).inventory_unit_id)).data.building_number, 'Y2');
});

await check('B08 an edit of a unit made in P&I writes its facts there, and moving it to another of PM\'s buildings moves it in P&I', async () => {
  const u = await pmUnit(S.u1);
  await call(U.boss, 'app_pm_property_action', 'unit_save', { id: S.u1, label: 'شقة 3', unit_number: '3', building_id: S.b1, floor: '2', area: '150',
    bedrooms: '3', unit_type: 'شقة', expected_version: u.version, request_key: 'unit-yasmin-3-edit' });
  const r = await rec(u.inventory_unit_id);
  assert.deepEqual([r.data.floor, r.data.unit_area, r.data.unit_status], ['2', 150, 'managed']);
  assert.equal((await pmUnit(S.u1)).inventory_unit_id, u.inventory_unit_id, 'the link stays');
  const other = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_ar: 'عمارة الورد', building_number: 'W1', manager_user_id: U.mgr1, request_key: 'bld-ward-1' })).id;
  await call(U.boss, 'app_pm_property_action', 'unit_assign', { id: S.u1, building_id: other, manager_user_id: U.mgr1, duplicate_reason: 'moved by the owner' });
  const moved = await rec(u.inventory_unit_id);
  assert.equal(moved.data.project_id, (await pmBuilding(other)).project_id);
  assert.equal(moved.data.building_number, 'W1');
});

// ---------------------------------------------------------------- Sales never offers a managed unit
await check('S01 Sales never offers a managed unit: the inventory keeps it managed, its actions refuse it, the website hides it', async () => {
  const unit = (await pmUnit(S.villa)).inventory_unit_id;
  assert.equal(await scalar('select app_private.inventory_reconcile($1)', [unit]), 'managed', 'the bookkeeping keeps it managed');
  assert.equal((await rec(unit)).data.unit_status, 'managed');
  for (const action of ['draft_offer', 'draft_reservation', 'block']) {
    const why = await fails(PEOPLE.owner, `select app_private.inventory_action($1, $2, null, '{}'::jsonb)`, [action, unit]);
    assert.match(why ?? '', action === 'block' ? /Invalid management hold transition/ : /Unit is not open for sale/, `${action} is refused`);
  }
  assert.equal((await rec(unit)).data.unit_status, 'managed', 'and nothing changed it');
  assert.equal(await scalar(`select app_private.site_unit_state('managed')`), null, 'the website shows no state, so never lists it');
  assert.equal(await scalar(`select app_private.site_unit_state('available')`), 'available');
  assert.ok(await scalar(`select schema::text like '%"value": "managed"%' from models where name = 'units'`), 'the status has its option on the unit model');
});

await check('S02 only property management makes a managed unit: anyone else\'s new unit starts available, and the status cannot be edited', async () => {
  const id = uuid(995);
  // As P&I's own save would write it (the trigger runs for the table's owner too).
  await assert.rejects(q(`insert into records(id, model_id, data) select $1, id, '{"project_id":"${DEV}","unit_status":"managed"}' from models where name = 'units'`, [id]),
    /New units must be available/, 'a new unit made outside property management cannot start managed');
  assert.equal(await rec(id), null);
  const unit = (await pmUnit(S.villa)).inventory_unit_id;
  await assert.rejects(q(`update records set data = data || '{"unit_status":"available"}' where id = $1`, [unit]), /Use the inventory commercial actions/,
    'the status changes only through the inventory actions');
  assert.equal((await rec(unit)).data.unit_status, 'managed');
});

// ---------------------------------------------------------------- the CSV import
await check('I01 an import row that matches nothing makes its building and unit in P&I; undoing the import removes them', async () => {
  const rows = [
    { key: 'i1', building: 'عمارة الاستيراد', building_number: 'IM1', unit_label: 'استيراد 1', area: '110' },
    { key: 'i2', building: 'عمارة الاستيراد', unit_label: 'استيراد 2' },
    { key: 'i3', unit_ref: 'U-0041', unit_label: 'already linked above' },
  ];
  const preview = await call(U.boss, 'app_pm_import_preview', 'pi.csv', rows);
  assert.equal(preview.errors, 0, JSON.stringify(preview.rows.map((r) => r.errors)));
  const recordsBefore = Number(await scalar('select count(*) from records'));
  await call(U.boss, 'app_pm_import_apply', preview.id);
  const b = (await q(`select * from app_pm_buildings where name_ar = 'عمارة الاستيراد'`))[0];
  assert.ok(b.project_id, 'the imported building has its P&I project');
  const units = await q(`select * from app_pm_units where label like 'استيراد %' order by label`);
  assert.equal(units.length, 2);
  for (const u of units) {
    const r = await rec(u.inventory_unit_id);
    assert.equal(r.data.unit_status, 'managed');
    assert.equal(r.data.project_id, b.project_id);
    assert.equal(r.data.building_number, 'IM1');
  }
  assert.equal(Number((await rec(units[0].inventory_unit_id)).data.unit_area), 110);
  assert.ok(Number(await scalar('select count(*) from records')) >= recordsBefore + 3, 'a project and two units in P&I');
  await call(U.boss, 'app_pm_import_revert', preview.id);
  assert.equal(await rec(units[0].inventory_unit_id), null, 'the undo removes the P&I unit');
  assert.equal(await rec(b.project_id), null, 'and the project PM made for the building');
  assert.equal(Number(await scalar('select count(*) from app_project_buildings where project_id = $1', [b.project_id])), 0);
});

await check('I02 the removal never takes a record that is not PM\'s own', async () => {
  const devUnitPm = await scalar(`select id from app_pm_units where inventory_unit_id = $1`, [DEV_UNIT]);
  await q('select app_private.pm_inv_unit_drop($1, $2)', [DEV_UNIT, devUnitPm]);
  assert.ok(await rec(DEV_UNIT), 'a developer\'s unit stays');
  await q('select app_private.pm_inv_project_drop($1, $2)', [DEV, S.b1]);
  assert.ok(await rec(DEV), 'and so does a developer\'s project');
});

await check('P01 the P&I writes are PM\'s own: no one calls them directly', async () => {
  for (const fn of ['pm_inv_unit_make(uuid,uuid,text,text,text,numeric,numeric,text)', 'pm_inv_project_make(text,jsonb,text)', 'pm_inv_unit_drop(uuid,uuid)']) {
    assert.equal(await scalar(`select has_function_privilege('authenticated', 'app_private.${fn}', 'execute')`), false, fn);
  }
  assert.equal(await refusal(U.outsider, 'app_pm_property_action', 'building_save', { name_ar: 'X', request_key: 'bld-outsider' }), 'permission_required');
});

console.log(`${passed} pm buildings-in-inventory checks passed`);
