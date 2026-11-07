import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInventoryDatabase, ids } from './inventory-qa/database.mjs';

const pglite = fileURLToPath(import.meta.resolve('@electric-sql/pglite'));
const db = await createInventoryDatabase(pglite);
const migration = (name) => readFileSync(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
const select = async (sql, params = []) => (await db.query(sql, params)).rows;
const save = async (observation) => (await select(
  'select public.app_partner_inventory_save($1) as id', [JSON.stringify(observation)],
))[0].id;
const as = async (user, work) => {
  await select("select set_config('request.jwt.sub',$1,false)", [user]);
  await db.exec('set role authenticated');
  try {
    return await work();
  } finally {
    await db.exec('reset role');
  }
};

try {
  await db.exec(`
    CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid=auth.uid() AND is_active) $$;
    CREATE ROLE service_role;
  `);
  await db.exec(migration('20261008120000_workspaces_access.sql'));
  await db.exec(migration('20261107100000_partner_inventory.sql'));

  const [workspace] = await select("select id from public.app_workspaces where kind = 'inventory'");
  const manager = '00000000-0000-4000-9000-000000000001';
  const viewer = '00000000-0000-4000-9000-000000000002';
  const external = '00000000-0000-4000-9000-000000000003';
  for (const [user, manage] of [[manager, true], [viewer, false], [external, null]]) {
    await select("insert into public.users(id,auth_uid,is_active,name_ar,name_en) values ($1,$1,true,'تجريبي','Fixture')", [user]);
    if (manage === null) continue;
    const [role] = await select(
      'insert into public.app_workspace_roles(workspace_id,name_en,name_ar) values ($1,$2,$2) returning id',
      [workspace.id, manage ? 'Fixture catalog manager' : 'Fixture catalog reader'],
    );
    const [member] = await select(
      'insert into public.app_workspace_members(workspace_id,user_id) values ($1,$2) returning id', [workspace.id, user],
    );
    await select('insert into public.app_workspace_member_roles values ($1,$2)', [member.id, role.id]);
    const grants = ['projects.view', 'partner_inventory.view'];
    if (manage) grants.push('partner_inventory.manage');
    for (const grant of grants) {
      await select('insert into public.app_workspace_role_permissions(role_id,permission_key) values ($1,$2)', [role.id, grant]);
    }
  }

  const first = {
    supplier: 'Fixture Supplier A', supplier_key: 'supplier-a', project_code: 'P-01', unit_code: '101',
    source_note: 'Fixture catalog A', observed_at: '2026-10-01T09:00:00+03:00',
    availability: 'available', price_sar: 810000,
  };
  const second = { ...first, supplier: 'Fixture Supplier B', supplier_key: 'supplier-b', source_note: 'Fixture catalog B', price_sar: null, availability: 'unknown' };
  const firstRef = await as(manager, () => save(first));
  const secondRef = await as(manager, () => save(second));
  assert.notEqual(firstRef, secondRef, 'matching unit codes must be supplier-scoped');
  assert.equal(await as(manager, () => save({ ...first, supplier_key: '\tSUPPLIER-A ' })), firstRef);
  await assert.rejects(as(manager, () => save({ ...first, price_sar: 900000 })), { code: 'WS409' });
  await assert.rejects(as(manager, () => save({ ...first, observed_at: '2026-09-30T09:00:00+03:00' })), { code: 'WS409' });
  await assert.rejects(as(manager, () => save({ ...first, observed_at: '2026-10-02T09:00:00' })), { code: '22023' });
  assert.equal(await as(manager, () => save({ ...first, observed_at: '2026-10-02T09:00:00+03:00', availability: 'reserved' })), firstRef);

  await assert.rejects(as(manager, () => save({ ...second, supplier_key: 'supplier-a', unit_code: '102' })), { code: 'WS409' });
  await assert.rejects(as(manager, () => save({ ...first, unit_code: '102', source_note: '\t' })), { code: '23514' });

  const read = () => select('select supplier_key, supplier, availability, price_sar from public.app_partner_inventory order by supplier_key');
  const visible = await as(viewer, read);
  assert.deepEqual(visible.map((row) => [row.supplier_key, row.supplier, row.availability, row.price_sar]), [
    ['supplier-a', 'Fixture Supplier A', 'reserved', '810000.00'],
    ['supplier-b', 'Fixture Supplier B', 'unknown', null],
  ]);
  assert.deepEqual(await as(external, read), []);
  await assert.rejects(as(viewer, () => save(first)), { code: '42501' });
  await assert.rejects(as(manager, () => select('delete from public.app_partner_inventory')), { code: '42501' });
  assert.equal((await select('select count(*)::int as count from public.records where model_id = $1', [ids.units]))[0].count, 2);

  const commercial = (unit, action, payload = {}) => select(
    'select public.app_inventory_action($1,$2,null,$3)', [action, unit, JSON.stringify(payload)],
  );
  await assert.rejects(as(viewer, () => commercial(ids.unit2, 'block', { notes: 'Denied hold' })), { code: '42501' });
  await select("select set_config('request.jwt.sub',$1,false)", [ids.auth]);
  for (const unit of [firstRef, secondRef]) {
    for (const action of ['block', 'draft_offer', 'draft_reservation', 'sell']) {
      await assert.rejects(commercial(unit, action), { code: '22P02' });
    }
  }
  assert.equal((await commercial(ids.unit2, 'block', { notes: 'Fixture hold' }))[0].app_inventory_action.status, 'blocked');
  assert.equal((await commercial(ids.unit2, 'unblock', { notes: 'Fixture release' }))[0].app_inventory_action.status, 'available');
  console.log('PASS two suppliers, permission boundaries, replay and commercial authority');
} finally {
  await db.close();
}
