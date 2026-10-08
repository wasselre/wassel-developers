// Checks that inventory entry points accept workspace permissions (phase 4)
// while the administrator path is unchanged. Synthetic PGlite fixtures only.
// Usage: node scripts/test-inventory-workspace-access.mjs <path to @electric-sql/pglite/dist/index.js>
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createInventoryDatabase, ids } from './inventory-qa/database.mjs';

const packagePath = process.argv[2];
if (!packagePath) throw new Error('Supply the absolute path to an installed @electric-sql/pglite dist/index.js.');
const db = await createInventoryDatabase(packagePath);
await db.exec(`
  CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid=auth.uid() AND is_active) $$;
  CREATE FUNCTION alkhoyool_private.sales_actor() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT id FROM public.users WHERE auth_uid=auth.uid() AND is_active LIMIT 1 $$;
  CREATE FUNCTION alkhoyool_private.sales_id(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT p#>>'{}' $$;
  CREATE TABLE public.alk_sales_agents(user_id uuid PRIMARY KEY, role text, available boolean DEFAULT true, daily_limit int DEFAULT 40, project_ids uuid[] DEFAULT '{}');
  CREATE TABLE public.alk_sales_allocations(task_id uuid PRIMARY KEY, agent_id uuid, working_day date, reason text, project_id uuid);
  CREATE TABLE public.alk_sales_policy(id boolean PRIMARY KEY DEFAULT true, config jsonb, catalog jsonb);
  CREATE ROLE service_role;
`);
await db.query("SELECT set_config('request.jwt.sub','',false)");
for (const suffix of ['_alkhoyool_workspaces_access.sql', '_alkhoyool_sales_inventory_access.sql']) {
  await db.exec(readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith(suffix)), 'utf8'));
}
const uuid = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const editor = uuid(1), seller = uuid(2), nobody = uuid(3);
for (const id of [editor, seller, nobody]) await db.query('insert into users(id,auth_uid,is_active,name_ar,name_en) values($1,$1,true,$2,$2)', [id, 'Synthetic']);
const member = async (kind, user, key) => {
  const ws = (await db.query('select id from alk_workspaces where kind=$1', [kind])).rows[0].id;
  const m = (await db.query('insert into alk_workspace_members(workspace_id,user_id) values($1,$2) returning id', [ws, user])).rows[0].id;
  await db.query('insert into alk_workspace_member_roles select $1, id from alk_workspace_roles where workspace_id=$2 and key=$3', [m, ws, key]);
};
await member('inventory', editor, 'editor');
await db.query("insert into alk_sales_agents(user_id, role) values($1,'manager')", [seller]);

const as = (sub) => db.query("SELECT set_config('request.jwt.sub',$1,false)", [sub]);
const action = (kind, payload = {}, unit = ids.unit2) => db.query('SELECT public.alkhoyool_inventory_action($1,$2,NULL,$3)', [kind, unit, JSON.stringify(payload)]);
let passed = 0;
async function test(label, fn) {
  try { await fn(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

await test('the administrator path is unchanged', async () => {
  await as(ids.auth);
  await action('block', { notes: 'Administrator fixture' });
  await action('unblock', { notes: 'Administrator fixture' });
});
await test('an Inventory Editor can block and unblock units but not change price settings', async () => {
  await as(editor);
  await action('block', { notes: 'Editor fixture' });
  await action('unblock', { notes: 'Editor fixture' });
  await assert.rejects(action('settings', { discount_limit: 5 }), /Approved administrator access required/);
});
await test('a Sales manager (reservations.manage) may use commercial actions but not block units', async () => {
  await as(seller);
  await assert.rejects(action('block', { notes: 'Seller fixture' }), /Approved administrator access required/);
  const snapshot = await db.query('SELECT public.alkhoyool_inventory_snapshot() s');
  assert.ok(snapshot.rows[0].s.records);
});
await test('everyone else may read the snapshot (default External viewer) but not act', async () => {
  await as(nobody);
  await assert.rejects(action('block', { notes: 'Nobody fixture' }), /Approved administrator access required/);
  await assert.rejects(action('draft_offer', {}), /Approved administrator access required/);
  // Read-only, and still filtered by each table's own row security.
  assert.ok((await db.query('SELECT public.alkhoyool_inventory_snapshot() s')).rows[0].s);
  await db.query('DELETE FROM alk_workspace_members'); // explicit removal from Inventory drops the default role
  const ws = (await db.query("select id from alk_workspaces where kind='inventory'")).rows[0].id;
  await db.query("insert into alk_workspace_members(workspace_id,user_id,status) values($1,$2,'removed')", [ws, nobody]);
  await assert.rejects(db.query('SELECT public.alkhoyool_inventory_snapshot()'), /Approved administrator access required/);
});
console.log(`${passed} inventory workspace checks passed`);
