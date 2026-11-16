// Local PGlite checks for Projects & Inventory V1 (20261113700000_projects_inventory_v1.sql):
// permissions and their seeding, the company's reader switch, per-project rules, buildings and
// their backfill, drafts kept per person, confirm runs, and the new unit fields. Synthetic data
// only; no environment files, remote database or provider calls.
// Run with: node scripts/test-projects-inventory-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInventoryDatabase, ids } from './inventory-qa/database.mjs';

const pglite = fileURLToPath(import.meta.resolve('@electric-sql/pglite'));
const db = await createInventoryDatabase(pglite);
const migration = (name) => readFileSync(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
const select = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => Object.values((await select(sql, params))[0] ?? {})[0];
const as = async (user, work) => {
  await select("select set_config('request.jwt.sub',$1,false)", [user]);
  await db.exec('set role authenticated');
  try {
    return await work();
  } finally {
    await db.exec('reset role');
  }
};
let passed = 0;
const check = (label) => { passed += 1; console.log(`ok ${passed} ${label}`); };

try {
  await db.exec(`
    CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid=auth.uid() AND is_active) $$;
    CREATE ROLE service_role;
    -- The real models table has updated_at; the inventory fixture leaves it out.
    ALTER TABLE public.models ADD COLUMN IF NOT EXISTS updated_at timestamptz;
  `);
  await db.exec(migration('20261008120000_workspaces_access.sql'));

  // Roles exist before the release, as on a live company: the release must seed them.
  const [workspace] = await select("select id from public.app_workspaces where kind = 'inventory'");
  const people = {
    editor: ['00000000-0000-4000-9000-000000000011', ['projects.view', 'projects.edit']],
    admin: ['00000000-0000-4000-9000-000000000012', ['projects.view', 'inventory.import']],
    viewer: ['00000000-0000-4000-9000-000000000013', ['projects.view']],
  };
  for (const [name, [user, grants]] of Object.entries(people)) {
    await select("insert into public.users(id,auth_uid,is_active,name_ar,name_en) values ($1,$1,true,'تجريبي','Fixture')", [user]);
    const [role] = await select('insert into public.app_workspace_roles(workspace_id,name_en,name_ar) values ($1,$2,$2) returning id', [workspace.id, `Fixture ${name}`]);
    const [member] = await select('insert into public.app_workspace_members(workspace_id,user_id) values ($1,$2) returning id', [workspace.id, user]);
    await select('insert into public.app_workspace_member_roles values ($1,$2)', [member.id, role.id]);
    for (const grant of grants) await select('insert into public.app_workspace_role_permissions(role_id,permission_key) values ($1,$2)', [role.id, grant]);
  }
  const [editor, admin, viewer] = [people.editor[0], people.admin[0], people.viewer[0]];

  await db.exec(migration('20261113700000_projects_inventory_v1.sql'));

  // Permissions: in the catalogue, and given to the roles that had the access before.
  assert.equal(Number(await one("select count(*) from public.app_permission_catalog where key in ('inventory.reader','inventory.reader_settings')")), 2);
  assert.equal(await as(editor, () => one("select app_private.has('inventory','inventory.reader')")), true);
  assert.equal(await as(admin, () => one("select app_private.has('inventory','inventory.reader_settings')")), true);
  assert.equal(await as(viewer, () => one("select app_private.has('inventory','inventory.reader')")), false);
  check('the two keys are seeded to whoever edits projects and whoever runs bulk updates');

  assert.equal(await one("select app_private.ai_feature_module('document_reader')"), 'ai_file');
  assert.equal(await one("select app_private.ai_feature_module('file_tagging')"), 'ai_file');
  check('document reading belongs to the AI file reading module');

  // The company switch: off by default, changed only with the settings permission.
  assert.equal(await as(editor, () => one('select public.app_reader_enabled()')), false);
  await assert.rejects(as(editor, () => select('select public.app_reader_settings_save(true)')), { code: 'WS403' });
  assert.equal(await as(admin, () => one('select public.app_reader_settings_save(true)')), true);
  assert.equal(await as(editor, () => one('select public.app_reader_enabled()')), true);
  assert.equal(await as(viewer, () => one('select public.app_reader_enabled()')), false);
  assert.equal(await as(viewer, () => one('select public.app_reader_settings_get()')), null);
  assert.equal((await as(editor, () => one('select public.app_reader_settings_get()'))).can_manage, false);
  await assert.rejects(as(editor, () => select('select * from public.app_reader_settings')), { code: '42501' });
  check('the reader is off until an admin turns it on, and only for people who may use it');

  // Rules per project: checked, unknown keys dropped.
  await assert.rejects(as(editor, () => select("select public.app_project_reader_rules_save($1, '{}'::jsonb)", [ids.project])), { code: 'WS403' });
  await assert.rejects(as(admin, () => select(`select public.app_project_reader_rules_save($1, '{"codeMatch":"guess"}'::jsonb)`, [ids.project])), { code: '22023' });
  await assert.rejects(as(admin, () => select(`select public.app_project_reader_rules_save($1, '{"taxRate":80}'::jsonb)`, [ids.project])), { code: '22023' });
  await assert.rejects(as(admin, () => select(`select public.app_project_reader_rules_save($1, '{"bathroomKinds":["full","spa"]}'::jsonb)`, [ids.project])), { code: '22023' });
  const saved = await as(admin, () => one(`select public.app_project_reader_rules_save($1, '{"codeMatch":"last_number","bathroomKinds":["full","guest","maid"],"taxRate":5,"other":1}'::jsonb)`, [ids.project]));
  assert.deepEqual(saved, { codeMatch: 'last_number', bathroomKinds: ['full', 'guest', 'maid'], taxRate: 5 });
  assert.deepEqual(await as(viewer, () => one('select public.app_project_reader_rules_get($1)', [ids.project])), saved);
  check('project rules are checked, kept and readable by anyone who sees projects');

  // Buildings: the existing text "A" became the first list; editing needs projects.edit.
  const list = await as(viewer, () => one('select public.app_project_buildings_list($1)', [ids.project]));
  assert.deepEqual(list.map((b) => b.name), ['A']);
  await assert.rejects(as(viewer, () => select("select public.app_project_building_save($1,null,'B',null,4,null)", [ids.project])), { code: 'WS403' });
  const b = await as(editor, () => one("select public.app_project_building_save($1,null,'B','Phase 1',4,'2027-06-01')", [ids.project]));
  await assert.rejects(as(editor, () => select("select public.app_project_building_save($1,null,' b ',null,null,null)", [ids.project])), { code: '23505' });
  await as(editor, () => select("select public.app_project_building_save($1,$2,'B2','Phase 2',5,null)", [ids.project, b]));
  const after = await as(viewer, () => one('select public.app_project_buildings_list($1)', [ids.project]));
  assert.deepEqual(after.map((x) => [x.name, x.phase, x.floors]), [['A', null, null], ['B2', 'Phase 2', 5]]);
  assert.equal(await as(editor, () => one('select public.app_project_building_delete($1)', [b])), true);
  assert.equal((await select("select data->>'building_number' as b from public.records where id = $1", [ids.unit]))[0].b, 'A');
  check('buildings start from the units\' own texts, are unique per project and never change a unit');

  // Drafts belong to their person.
  await as(editor, () => select(`select public.app_reader_draft_save($1, '[{"name":"list.xlsx"}]'::jsonb, '[{"key":"r1"}]'::jsonb)`, [ids.project]));
  assert.deepEqual((await as(editor, () => one('select public.app_reader_draft_get($1)', [ids.project]))).rows, [{ key: 'r1' }]);
  assert.equal(await as(admin, () => one('select public.app_reader_draft_get($1)', [ids.project])), null);
  await assert.rejects(as(viewer, () => select("select public.app_reader_draft_save($1,'[]','[]')", [ids.project])), { code: 'WS403' });
  assert.equal(await as(editor, () => one('select public.app_reader_draft_discard($1)', [ids.project])), true);
  check('a reading in progress is kept for its own person only');

  // Runs record what a confirm changed, and can be marked undone once.
  const changes = JSON.stringify([{ unit_id: ids.unit, action: 'update', before: { total_price: 1000000 } }]);
  const run = await as(editor, () => one(`select public.app_reader_run_record($1, '[{"name":"list.xlsx"}]'::jsonb, $2::jsonb)`, [ids.project, changes]));
  await assert.rejects(as(viewer, () => select("select public.app_reader_run_record($1,'[]','[]')", [ids.project])), { code: 'WS403' });
  const runs = await as(editor, () => one('select public.app_reader_runs_list($1)', [ids.project]));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].undone_at, null);
  assert.equal(await as(editor, () => one('select public.app_reader_run_mark_undone($1)', [run])), true);
  assert.equal(await as(editor, () => one('select public.app_reader_run_mark_undone($1)', [run])), false);
  check('a confirmed reading is recorded and undone once');

  // Payment plans set once on the project: shares must add up to 100, editing needs projects.edit.
  const plans = JSON.stringify([{ plan: ' Flexi ', down: 10, before_handover: 70, on_handover: 20, after_handover: 0, schedule: 'كل 6 أشهر', extra: 1 }]);
  await assert.rejects(as(viewer, () => select('select public.app_project_payment_plans_save($1,$2::jsonb)', [ids.project, plans])), { code: 'WS403' });
  await assert.rejects(as(editor, () => select(`select public.app_project_payment_plans_save($1,'[{"down":10,"on_handover":20}]'::jsonb)`, [ids.project])), { code: '22023' });
  const savedPlans = await as(editor, () => one('select public.app_project_payment_plans_save($1,$2::jsonb)', [ids.project, plans]));
  assert.deepEqual(savedPlans, [{ plan: 'Flexi', down: 10, before_handover: 70, on_handover: 20, after_handover: 0, schedule: 'كل 6 أشهر' }]);
  assert.deepEqual(await as(viewer, () => one('select public.app_project_payment_plans_get($1)', [ids.project])), savedPlans);
  check('payment plans are set once on the project, checked to add up to 100');

  // Unit fields: added once each, in their sections.
  const fields = (await select("select f->>'name' as name from public.models m, jsonb_array_elements(m.schema->'sections') s, jsonb_array_elements(s->'fields') f where m.name = 'units'")).map((r) => r.name);
  for (const name of ['price_with_tax', 'full_bathrooms', 'guest_toilets', 'maid_bathrooms']) assert.equal(fields.filter((f) => f === name).length, 1, name);
  check('the units model gains the price including tax and bathrooms by kind');

  console.log(`${passed} Projects & Inventory checks passed, 0 failed`);
} finally {
  await db.close();
}
