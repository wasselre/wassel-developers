// Local PGlite checks for the workspaces & access migration. Synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const ADMIN_PROFILE = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA app_private;
GRANT USAGE ON SCHEMA public, auth, app_private TO authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL, name_en text NOT NULL, email text NOT NULL UNIQUE,
  auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT false $$;
`);

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), lead: uuid(2), writer: uuid(3), designer: uuid(4), agentA: uuid(5), agentB: uuid(6), leader: uuid(7), outsider: uuid(8), gone: uuid(9) };
await db.exec(`INSERT INTO profiles VALUES ('${ADMIN_PROFILE}', true), ('${uuid(100)}', false);`);
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,$4,$5)',
    [id, name, `${name}@example.test`, name !== 'gone', name === 'owner' ? ADMIN_PROFILE : uuid(100)]);
}

const migration = readdirSync('supabase/migrations').find((n) => n.endsWith('_workspaces_access.sql'));
await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0])[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec('RESET ROLE');
const ws = async (kind) => scalar('select id from app_workspaces where kind=$1', [kind]);
const role = async (kind, key) => scalar('select r.id from app_workspace_roles r join app_workspaces w on w.id=r.workspace_id where w.kind=$1 and r.key=$2', [kind, key]);
const save = async (kind, action, payload) => scalar('select public.app_access_save($1,$2,$3)', [await ws(kind), action, JSON.stringify(payload)]);
const can = async (kind, key) => scalar('select public.app_can($1,$2)', [kind, key]);

let passed = 0;
async function test(label, fn) {
  try { await fn(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

await test('four workspaces from templates; administrator profile becomes the first owner', async () => {
  assert.deepEqual((await q('select kind from app_workspaces order by kind')).map((r) => r.kind), ['inventory', 'marketing', 'sales', 'technical']);
  assert.equal(await scalar('select count(*)::int from app_system_owners where user_id=$1', [U.owner]), 1);
  const steps = await q(`select t.key, s.enabled from app_workflow_steps s join app_task_types t on t.id=s.task_type_id order by s.position`);
  assert.deepEqual(steps.map((s) => s.key), ['writing', 'writing_approval', 'design', 'design_approval', 'final_approval']);
  assert.equal(steps[1].enabled, false);
});

await test('owners pass every check and keep foundation administrator access', async () => {
  await as(U.owner);
  assert.equal(await can('marketing', 'content.plan'), 'all');
  assert.equal(await can('technical', 'connections.manage'), 'all');
  assert.equal(await scalar('select app_private.is_foundation_administrator()'), true);
  await as(U.writer);
  assert.equal(await scalar('select app_private.is_foundation_administrator()'), false);
});

await test('default role: every active person can view projects, nothing more', async () => {
  await as(U.outsider);
  assert.equal(await can('inventory', 'projects.view'), 'all');
  assert.equal(await can('inventory', 'projects.edit'), 'none');
  assert.equal(await can('marketing', 'content.view'), 'none');
  const me = await scalar('select public.app_access_me()');
  assert.equal(me.workspaces.find((w) => w.kind === 'inventory').member, true);
  assert.equal(me.workspaces.find((w) => w.kind === 'marketing').member, false);
});

await test('owner assigns roles; permissions follow the role', async () => {
  await as(U.owner);
  await save('marketing', 'member_save', { user_id: U.writer, role_ids: [await role('marketing', 'content_writer')] });
  await save('marketing', 'member_save', { user_id: U.designer, role_ids: [await role('marketing', 'designer')] });
  await as(U.writer);
  assert.equal(await can('marketing', 'content.view'), 'all');
  assert.equal(await can('marketing', 'content.plan'), 'none');
  await as(U.designer);
  assert.equal(await can('marketing', 'assets.library'), 'all');
});

await test('grant only what you hold: limited admin cannot escalate', async () => {
  await as(U.owner);
  const lead = await save('marketing', 'role_save', { name_en: 'Lead', permissions: [
    { key: 'workspace.roles.manage' }, { key: 'workspace.members.manage' }, { key: 'content.view', scope: 'team' }] });
  const leadRole = lead.roles.find((r) => r.name_en === 'Lead').id;
  await save('marketing', 'member_save', { user_id: U.lead, role_ids: [leadRole] });
  await as(U.lead);
  await assert.rejects(save('marketing', 'role_save', { name_en: 'Planner', permissions: [{ key: 'content.plan' }] }), /cannot grant content.plan/);
  await assert.rejects(save('marketing', 'role_save', { name_en: 'Wider', permissions: [{ key: 'content.view', scope: 'all' }] }), /cannot grant content.view/);
  const ok = await save('marketing', 'role_save', { name_en: 'Viewer', permissions: [{ key: 'content.view', scope: 'own' }] });
  assert.ok(ok.roles.some((r) => r.name_en === 'Viewer'));
  await assert.rejects(save('marketing', 'member_save', { user_id: U.lead, role_ids: [leadRole, await role('marketing', 'manager')] }), /within your own permissions/);
  await assert.rejects(save('marketing', 'role_save', { id: await role('marketing', 'manager'), name_en: 'Manager', permissions: [] }), /within your own permissions/);
  await assert.rejects(save('marketing', 'member_remove', { user_id: U.writer }), /within your own permissions/);
  await assert.rejects(save('marketing', 'settings_save', { default_role_id: null }), /Permission required: workspace.settings.manage/);
});

await test('permissions outside the workspace kind are rejected; unscoped permissions store all', async () => {
  await as(U.owner);
  await assert.rejects(save('marketing', 'role_save', { name_en: 'Bad', permissions: [{ key: 'clients.view', scope: 'all' }] }), /not available in this workspace/);
  const r = await save('marketing', 'role_save', { name_en: 'Scheduler', permissions: [{ key: 'publishing.schedule', scope: 'own' }] });
  assert.equal(r.roles.find((x) => x.name_en === 'Scheduler').permissions[0].scope, 'all');
});

await test('visibility: own, team and all resolve through sees()', async () => {
  await as(U.owner);
  const agent = await role('sales', 'agent');
  const leaderRole = (await save('sales', 'role_save', { name_en: 'Team leader', permissions: [{ key: 'clients.view', scope: 'team' }] })).roles.find((r) => r.name_en === 'Team leader').id;
  const team = (await save('sales', 'team_save', { name_en: 'Team A', leader_user_id: U.leader })).teams[0].id;
  await save('sales', 'member_save', { user_id: U.agentA, role_ids: [agent], team_id: team });
  await save('sales', 'member_save', { user_id: U.agentB, role_ids: [agent] });
  await save('sales', 'member_save', { user_id: U.leader, role_ids: [leaderRole] });
  await as(U.agentA);
  assert.equal(await can('sales', 'clients.view'), 'own');
  assert.equal(await scalar(`select app_private.sees('sales','clients.view',$1)`, [U.agentA]), true);
  assert.equal(await scalar(`select app_private.sees('sales','clients.view',$1)`, [U.agentB]), false);
  await as(U.leader);
  assert.equal(await scalar(`select app_private.sees('sales','clients.view',$1)`, [U.agentA]), true);
  assert.equal(await scalar(`select app_private.sees('sales','clients.view',$1)`, [U.agentB]), false);
  await as(U.owner);
  assert.equal(await scalar(`select app_private.sees('sales','clients.view',$1)`, [U.agentB]), true);
});

await test('removing someone also removes the default role; inactive people hold nothing', async () => {
  await as(U.owner);
  await save('inventory', 'member_remove', { user_id: U.outsider });
  await as(U.outsider);
  assert.equal(await can('inventory', 'projects.view'), 'none');
  await reset();
  assert.equal(await scalar(`select app_private.user_scope((select id from app_workspaces where kind='inventory'), $1, 'projects.view')`, [U.gone]), 'none');
});

await test('workflow, task type and capacity validation', async () => {
  await as(U.owner);
  const cfg = await scalar('select public.app_access_workspace($1)', [await ws('marketing')]);
  const write = cfg.task_types.find((t) => t.key === 'writing').id;
  await assert.rejects(save('marketing', 'workflow_save', { key: 'loop', name_en: 'Loop', steps: [{ task_type_id: write, return_to_position: 1 }] }), /earlier step/);
  await assert.rejects(save('marketing', 'workflow_save', { key: 'spec', name_en: 'Spec', steps: [{ task_type_id: write, assignment: 'specific' }] }), /Choose the person/);
  await assert.rejects(save('marketing', 'task_type_delete', { id: write }), /every workflow/);
  const salesRole = await role('sales', 'agent');
  await assert.rejects(save('marketing', 'capacity_save', { rows: [{ role_id: salesRole, per_day: 3 }] }), /reference this workspace/);
  const saved = await save('marketing', 'capacity_save', { rows: [{ user_id: U.designer, task_type_id: cfg.task_types.find((t) => t.key === 'design').id, per_day: 5 }] });
  assert.equal(saved.capacity.length, 1);
});

await test('settings screens and direct writes are closed to non-administrators', async () => {
  await as(U.writer);
  await assert.rejects(q('select public.app_access_workspace($1)', [await ws('marketing')]), /settings access required/);
  await assert.rejects(q(`insert into app_workspace_roles(workspace_id,name_en,name_ar) values($1,'x','x')`, [await ws('marketing')]), /permission denied/);
  await assert.rejects(q(`update app_workspace_role_permissions set scope='all'`), /permission denied/);
  await assert.rejects(save('marketing', 'owner_add', { user_id: U.writer }), /System owner required/);
});

await test('the last system owner cannot be removed; changes are audited', async () => {
  await as(U.owner);
  await assert.rejects(save('marketing', 'owner_remove', { user_id: U.owner }), /last system owner/);
  await reset();
  assert.ok(await scalar('select count(*)::int from app_access_audit') >= 10);
});

await test('phase 5: owners stay administrators, the bare profile no longer is, and no-owner is refused', async () => {
  await reset();
  const extra = uuid(50);
  await db.query(`insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,'x','x','late-admin@example.test',$1,true,$2)`, [extra, ADMIN_PROFILE]);
  const retire = readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith('_retire_legacy_access.sql')), 'utf8');
  await db.exec(retire);
  await as(extra);
  assert.equal(await scalar('select app_private.is_foundation_administrator()'), true, 'profile holders are recorded as owners before the switch');
  await reset();
  await db.query('delete from app_system_owners where user_id=$1', [extra]);
  await as(extra);
  assert.equal(await scalar('select app_private.is_foundation_administrator()'), false, 'the profile alone no longer grants access');
  await as(U.owner);
  assert.equal(await scalar('select app_private.is_foundation_administrator()'), true);
  await reset();
  const empty = new PGlite();
  await empty.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA app_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY); CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text, name_en text, email text, auth_uid uuid, is_active boolean, profile_id uuid);
    CREATE FUNCTION app_private.is_authorized_actor() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION app_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;`);
  await empty.exec(readFileSync('supabase/migrations/' + migration, 'utf8'));
  // People, and no owner among them: refused, or nobody could administer the company.
  await empty.query(`insert into users(id,name_ar,name_en,email,auth_uid,is_active) values($1,'x','x','member@example.test',$1,true)`, [uuid(60)]);
  await assert.rejects(empty.exec(retire), /No active system owner/);
  await empty.exec('ROLLBACK');
  // A new company's database has nobody in it yet: the chain builds it, and nobody is an administrator by that.
  await empty.exec('DELETE FROM users');
  await empty.exec(retire);
  assert.equal((await empty.query('select count(*)::int as n from app_system_owners')).rows[0].n, 0);
  assert.equal((await empty.query('select app_private.is_foundation_administrator() as yes')).rows[0].yes, false);
});

console.log(`${passed} workspace access checks passed`);
