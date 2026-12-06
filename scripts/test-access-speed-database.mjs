// Local PGlite checks for "Access checks without the slowness" (migration *_access_speed.sql): every
// access helper the migration rewrites answers exactly as before. The old functions are copied into
// the schema access_old before the migration loads, then both are asked the same questions, as the
// same people, over the same rows: can, has, can_in, user_scope, user_role_ids, team_user_ids, sees,
// pm_scope, pm_holds, pm_sees, every pm_*_visible helper, pm_rent_visible, pm_entity_visible,
// can_configure, can_grant, app_user_holds and app_access_me. The people cover a system owner, an
// all-scope role, a team-scope role with a team, own-scope roles, someone on the default role only,
// someone removed, someone invited, an inactive account and nobody signed in; the keys cover every
// key of every workspace, keys that moved workspace and keys that do not exist.
// It also proves can()'s memo never answers from before a write in the same transaction, never for
// another person and never under another snapshot. Synthetic data only: no environment files, remote
// database or provider calls.
// Run with: node scripts/test-access-speed-database.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const migrations = readdirSync('supabase/migrations');
const fileOf = (suffix) => {
  const name = migrations.find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  return name;
};
const run = async (label, sql) => {
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', label, e.message, e.where ?? ''); process.exit(1); }
};
const loadName = async (name) => run(name, readFileSync('supabase/migrations/' + name, 'utf8'));
const load = async (suffix) => loadName(fileOf(suffix));
// One statement of a migration this test cannot load whole: from its first line to the end of its
// $$-quoted body (functions) or its closing ");" (tables).
const statement = (suffix, head) => {
  const text = readFileSync('supabase/migrations/' + fileOf(suffix), 'utf8');
  const start = text.indexOf(head);
  if (start < 0) throw new Error(`${head} not in ${suffix}`);
  if (head.startsWith('CREATE TABLE')) return text.slice(start, text.indexOf('\n);', start) + 3);
  const open = text.indexOf('$$', start);
  const close = text.indexOf('$$', open + 2);
  return text.slice(start, text.indexOf(';', close) + 1);
};

// ---------------------------------------------------------------- the chain as it stands on TEST
// What the real chain has and this test database does not (as scripts/test-pm-buildings-database.mjs).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'internal', ADD COLUMN document_type text,
    ADD COLUMN IF NOT EXISTS folder_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS title text;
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
await load('_pm_contract_requests.sql');
await load('_pm_buildings_first.sql');
// The latest versions of the rest, from the migrations that last defined them (their other parts need
// tables this test database does not have): app_access_me and its grants table (model grants),
// can_configure (feature permissions), permission_moves, can() and app_user_holds (Brokers workspace).
await run('model grants', `CREATE TABLE IF NOT EXISTS public.models(name text PRIMARY KEY);
  ${statement('_model_grants.sql', 'CREATE TABLE public.app_model_grants (')}
  ${statement('_model_grants.sql', 'CREATE OR REPLACE FUNCTION public.app_access_me()')}`);
await run('feature permissions', statement('_feature_permissions.sql', 'CREATE OR REPLACE FUNCTION app_private.can_configure('));
await run('brokers', `${statement('_brokers_workspace.sql', 'CREATE TABLE IF NOT EXISTS app_private.permission_moves (')}
  ${statement('_brokers_workspace.sql', 'CREATE OR REPLACE FUNCTION app_private.can(p_kind text, p_key text)')}
  ${statement('_brokers_workspace.sql', 'CREATE OR REPLACE FUNCTION public.app_user_holds(')}`);
await run('daily money', statement('_pm_daily_money.sql', 'CREATE FUNCTION app_private.pm_rent_visible()'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};

// Optional evidence for the release: the old functions' source, to compare with the live database's.
if (process.env.ACCESS_SPEED_MD5_OUT) {
  const rows = await q(`select p.oid::regprocedure::text sig, md5(p.prosrc) md5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app_private', 'public') order by 1`);
  writeFileSync(process.env.ACCESS_SPEED_MD5_OUT, JSON.stringify(Object.fromEntries(rows.map((r) => [r.sig, r.md5])), null, 1));
}

// ---------------------------------------------------------------- the old functions, kept aside
// Every function the compared ones reach (by name, qualified or not), copied into access_old with its
// calls pointed at the copies, so the old answers come from the old code all the way down.
const COMPARED = ['app_user_id', 'is_system_owner', 'is_foundation_administrator', 'workspace_of_kind', 'user_role_ids', 'user_scope',
  'can_in', 'can', 'has', 'team_user_ids', 'sees', 'can_configure', 'can_grant', 'can_grant_role', 'is_workspace_participant', 'require',
  'pm_ws', 'pm_actor', 'pm_scope', 'pm_holds', 'pm_require', 'pm_unit_manager', 'pm_sees', 'pm_is_staff', 'pm_lease_visible',
  'pm_request_visible', 'pm_agreement_visible', 'pm_contract_request_visible', 'pm_party_visible', 'pm_entity_visible', 'pm_rent_visible'];
const PUBLIC_COMPARED = ['app_access_me', 'app_user_holds'];
const procs = await q(`select p.oid, n.nspname schema, p.proname name, p.prosrc src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'app_private' or (n.nspname = 'public' and p.proname = any($1))`, [PUBLIC_COMPARED]);
const privateNames = new Set(procs.filter((p) => p.schema === 'app_private').map((p) => p.name));
const closure = new Set([...COMPARED, ...PUBLIC_COMPARED]);
for (let grew = true; grew;) {
  grew = false;
  for (const p of procs.filter((x) => closure.has(x.name))) {
    for (const [, name] of p.src.matchAll(/(?:app_private\.)?\b([a-z_][a-z0-9_]*)\s*\(/g)) {
      if (privateNames.has(name) && !closure.has(name)) { closure.add(name); grew = true; }
    }
  }
}
await db.exec(`CREATE SCHEMA access_old; GRANT USAGE ON SCHEMA access_old TO authenticated; SET check_function_bodies = off;`);
for (const p of procs.filter((x) => closure.has(x.name))) {
  let def = await scalar('select pg_get_functiondef($1)', [p.oid]);
  def = def.replace(/^CREATE OR REPLACE FUNCTION (app_private|public)\./, 'CREATE OR REPLACE FUNCTION access_old.');
  def = def.replace(/\bapp_private\.([a-z_][a-z0-9_]*)\s*\(/g, (m, name) => (closure.has(name) ? `access_old.${name}(` : m));
  def = def.replace(/\bpublic\.(app_access_me|app_user_holds)\s*\(/g, 'access_old.$1(');
  def = def.replace(/SET search_path TO (.*)$/m, (m, path) => `SET search_path TO ${path.includes("'app_private'")
    ? path.replace("'app_private'", "'access_old', 'app_private'") : path.replace("'pg_temp'", "'access_old', 'pg_temp'")}`);
  await run(`copy ${p.name}`, def);
}
await db.exec('RESET check_function_bodies');
const copied = Number(await scalar(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'access_old'`));

// ---------------------------------------------------------------- this release
await load('_access_speed.sql');

// ---------------------------------------------------------------- people
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1 order by created_at limit 1', [kind]);
const PM = await ws('property');
const role = async (kind, key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws(kind), key]);
const U = {
  owner: PEOPLE.owner, boss: uuid(701), mgr1: uuid(702), mgr2: uuid(703), leasing: uuid(704), maint: uuid(705), acct: uuid(706),
  teamlead: uuid(707), tm1: uuid(708), tm2: uuid(709), defaultonly: uuid(710), removed: uuid(711), invited: uuid(712), inactive: uuid(713),
  portal: uuid(714), lawyer: uuid(715), seller: uuid(716),
};
for (const [name, id] of Object.entries(U)) {
  if (name === 'owner') continue;
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,$4,$5)',
    [id, name, `${name}@example.test`, name !== 'inactive', uuid(100)]);
}
const member = async (kind, user, status = 'active', team = null) => scalar(`insert into app_workspace_members(workspace_id, user_id, status, team_id)
  values ($1, $2, $3, $4) on conflict (workspace_id, user_id) do update set status = excluded.status, team_id = coalesce(excluded.team_id, app_workspace_members.team_id)
  returning id`, [await ws(kind), user, status, team]);
const joinRole = async (kind, roleKey, users, status = 'active') => {
  const r = await role(kind, roleKey);
  assert.ok(r, `${kind} role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(kind, u, status), r]);
};
// A role that holds every property key at team scope (and the unscoped ones), and a team for it.
await db.query(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, sort) values ($1, 'team_tester', 'Team tester', 'فريق', 90)`, [PM]);
await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope)
  select r.id, c.key, case when c.scoped then 'team' else 'all' end from app_workspace_roles r, app_permission_catalog c
   where r.workspace_id = $1 and r.key = 'team_tester' and c.workspace_kind in ('property', 'any')`, [PM]);
// Everyone on property's default role holds two keys, one of them only for their own.
await db.query(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, sort) values ($1, 'everyone', 'Everyone', 'الجميع', 95)`, [PM]);
await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope)
  select r.id, k.key, k.scope from app_workspace_roles r, (values ('pm.today.view', 'own'), ('pm.properties.view', 'own')) k(key, scope)
   where r.workspace_id = $1 and r.key = 'everyone'`, [PM]);
await db.query(`update app_workspaces set default_role_id = (select id from app_workspace_roles where workspace_id = $1 and key = 'everyone') where id = $1`, [PM]);
const T1 = await scalar(`insert into app_workspace_teams(workspace_id, name_en, name_ar, leader_user_id) values ($1, 'North', 'الشمال', $2) returning id`, [PM, U.teamlead]);
const T2 = await scalar(`insert into app_workspace_teams(workspace_id, name_en, name_ar) values ($1, 'South', 'الجنوب') returning id`, [PM]);
await joinRole('property', 'manager', [U.boss]);
await joinRole('property', 'property_manager', [U.mgr1, U.mgr2, U.inactive]);
await joinRole('property', 'leasing_agent', [U.leasing]);
await joinRole('property', 'maintenance_coordinator', [U.maint]);
await joinRole('property', 'accountant', [U.acct]);
await joinRole('property', 'owner_portal', [U.portal]);
await joinRole('property', 'team_tester', [U.teamlead, U.tm1, U.tm2]);
await member('property', U.tm1, 'active', T1);
await member('property', U.tm2, 'active', T2);
await member('property', U.mgr2, 'active', T1);
await joinRole('property', 'manager', [U.removed], 'removed');
await joinRole('property', 'manager', [U.invited], 'invited');
await joinRole('legal', 'legal_lead', [U.lawyer, U.boss]);
const salesRoles = await q(`select key from app_workspace_roles where workspace_id = $1 order by sort, key`, [await ws('sales')]);
if (salesRoles.length) await joinRole('sales', salesRoles[salesRoles.length - 1].key, [U.seller, U.tm1]);
// Keys that moved: to property, to another workspace, and to a kind with no workspace.
const noWorkspaceKind = await scalar(`select k.kind from app_workspace_kinds k where not exists (select 1 from app_workspaces w where w.kind = k.kind) order by k.kind limit 1`);
const salesKey = await scalar(`select key from app_permission_catalog where workspace_kind = 'sales' and scoped order by key limit 1`);
const strandedKey = noWorkspaceKind ? await scalar(`select key from app_permission_catalog where workspace_kind in ('any', $1) order by key limit 1`, [noWorkspaceKind]) : null;
await db.query(`insert into app_private.permission_moves(from_kind, from_key, to_kind, to_key) values
  ('sales', 'test.moved_to_property', 'property', 'pm.properties.view'), ('legal', 'test.moved_to_sales', 'sales', $1)`, [salesKey]);
if (strandedKey) await db.query(`insert into app_private.permission_moves(from_kind, from_key, to_kind, to_key) values ('property', 'test.moved_nowhere', $1, $2)`, [noWorkspaceKind, strandedKey]);

// ---------------------------------------------------------------- property rows
await db.query(`update app_workspaces set settings = jsonb_set(coalesce(settings, '{}'), '{property}', coalesce(settings->'property', '{}') || '{"rent_enabled": true}') where id = $1`, [PM]);
const ins = async (table, row) => {
  const cols = Object.keys(row);
  return scalar(`insert into ${table}(${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(row));
};
const W = { workspace_id: PM };
const B1 = await ins('app_pm_buildings', { ...W, name_en: 'Cedar', manager_user_id: U.mgr1 });
const B2 = await ins('app_pm_buildings', { ...W, name_en: 'Palm', manager_user_id: U.tm1 });
const B3 = await ins('app_pm_buildings', { ...W, name_en: 'Empty' });
const unit = (label, building, manager) => ins('app_pm_units', { ...W, label, building_id: building, manager_user_id: manager });
const U1 = await unit('Cedar 1', B1, null);
const U2 = await unit('Cedar 2', B1, U.mgr2);
const U3 = await unit('Palm 1', B2, null);
const U4 = await unit('Villa 4', null, U.tm2);
const U5 = await unit('Villa 5', null, U.defaultonly);
const U7 = await unit('Villa 7', null, null);
const U6 = await unit('Palm 2', B2, U.leasing);
const party = (name, by) => ins('app_pm_parties', { ...W, name_en: name, created_by: by });
const P1 = await party('Party one', U.mgr1);
const P2 = await party('Party two', U.boss);
const P3 = await party('Party three', U.boss);
const P4 = await party('Party four', U.acct);
const P5 = await party('Party five', U.tm2);
const P6 = await party('Party six', null);
await ins('app_pm_ownership', { ...W, pm_unit_id: U2, party_id: P2, share: 100, effective_from: '2026-01-01' });
await ins('app_pm_ownership', { ...W, pm_unit_id: U4, party_id: P6, share: 50, effective_from: '2026-01-01' });
const lease = (n, u, by, status) => ins('app_pm_leases', { ...W, number: `L-${n}`, pm_unit_id: u, created_by: by, status, starts_on: '2026-01-01', ends_on: '2026-12-31' });
const L1 = await lease(1, U1, U.boss, 'active');
const L2 = await lease(2, U2, U.leasing, 'draft');
const L3 = await lease(3, U3, U.tm1, 'approved');
const L4 = await lease(4, U4, U.mgr1, 'active');
const L5 = await lease(5, U5, U.tm2, 'ended');
await db.query(`insert into app_pm_lease_parties(lease_id, party_id, role) values ($1, $2, 'tenant'), ($3, $4, 'guarantor')`, [L3, P3, L5, P5]);
await ins('app_pm_enquiries', { ...W, pm_unit_id: U5, party_id: P4, name: 'Enquiry', source: 'website', assigned_to: U.tm1 });
const request = (title, row) => ins('app_pm_requests', { ...W, source: 'staff', title, ...row });
await request('Leak', { pm_unit_id: U1, assigned_to: U.mgr2, created_by: U.boss });
await request('Lift', { building_id: B1, created_by: U.acct });
await request('Gate', { building_id: B2, assigned_to: U.tm1 });
await request('Pump', { pm_unit_id: U4, assigned_to: U.maint, created_by: U.tm2 });
await request('Door', { pm_unit_id: U5, assigned_to: U.removed, created_by: U.mgr1 });
await request('Roof', { building_id: B3, created_by: U.tm2 });
await request('Paint', { pm_unit_id: U6, assigned_to: U.portal });
const agreement = (n, by, owner) => ins('app_pm_agreements', { ...W, number: `A-${n}`, owner_party_id: owner, starts_on: '2026-01-01', created_by: by });
const A1 = await agreement(1, U.mgr1, P2);
const A2 = await agreement(2, U.boss, P2);
await agreement(3, U.tm1, P1);
await db.query(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values ($1, $2), ($3, $4), ($3, $5)`, [A1, U2, A2, U3, U4]);
const contract = (n, by, responsible, workspace = PM) => ins('app_pm_contract_requests', { workspace_id: workspace, number: `CR-${n}`, created_by: by, responsible_user_id: responsible });
await contract(1, U.mgr1, U.tm1);
await contract(2, U.tm2, null);
await contract(3, U.boss, U.mgr2);
await contract(4, U.acct, U.teamlead);
await contract(5, U.mgr1, null, await ws('legal'));

// ---------------------------------------------------------------- the questions
// {S} is the schema of the helpers (app_private or access_old), {P} the schema of app_access_me.
const PEOPLE_ASKED = { ...U, anonymous: null };
// The sweeps over every key run for one person of each kind; the others answer the rest.
const SWEEPS = new Set(['can_has', 'can_in', 'pm_scope', 'sees']);
const SWEPT = new Set(['owner', 'boss', 'teamlead', 'tm1', 'mgr1', 'defaultonly', 'removed', 'invited', 'inactive', 'anonymous', 'seller', 'lawyer', 'portal']);
const keyChecks = (who) => Object.entries(KEY_CHECKS).filter(([name]) => SWEPT.has(who) || !SWEEPS.has(name));
const KEY_CHECKS = {
  can_has: `select k.kind, k.key, {S}.can(k.kind, k.key) can, {S}.has(k.kind, k.key) has
    from (select case when c.workspace_kind = 'any' then w.kind else c.workspace_kind end kind, c.key
            from app_permission_catalog c left join app_workspaces w on c.workspace_kind = 'any'
          union select x.kind, c.key from (select key from app_permission_catalog order by md5(key) limit 25) c
                 cross join (values ('property'), ('sales'), ('legal')) x(kind)
          union select m.from_kind, m.from_key from app_private.permission_moves m
          union values ('nosuchkind', 'pm.properties.view'), ('property', 'no.such.key'), (null, 'pm.properties.view'), ('property', null)) k
   order by 1, 2`,
  identity: `select {S}.app_user_id() app_user_id, {S}.is_system_owner() owner, {S}.is_foundation_administrator() fadmin,
      {S}.pm_actor() pm_actor, {S}.pm_ws() pm_ws,
      (select json_agg(json_build_array(k, {S}.workspace_of_kind(k)) order by k) from (select kind k from app_workspace_kinds union values ('nosuchkind')) x) ws_of_kind`,
  per_workspace: `select w.kind, w.id, (select json_agg(r order by r) from {S}.user_role_ids(w.id, {S}.app_user_id()) r) roles,
      (select json_agg(t order by t) from {S}.team_user_ids(w.id) t) team, {S}.can_configure(w.id) can_configure,
      {S}.is_workspace_participant(w.id) participant,
      (select json_agg(json_build_array(r.key, {S}.can_grant_role(w.id, r.id)) order by r.key) from app_workspace_roles r where r.workspace_id = w.id) grant_roles
    from app_workspaces w order by w.kind, w.id`,
  can_in: `select w.kind, c.key, {S}.can_in(w.id, c.key) can_in,
      case when w.kind = 'property' or c.key like 'workspace.%' then json_build_array({S}.can_grant(w.id, c.key, 'own'), {S}.can_grant(w.id, c.key, 'all')) end grants
    from app_workspaces w join app_permission_catalog c on c.workspace_kind in ('any', w.kind)
   where w.kind in ('property', 'sales') or c.key like 'workspace.%' or c.key in (select key from app_permission_catalog order by md5(key) limit 25)
   order by 1, 2`,
  pm_scope: `select c.key, {S}.pm_scope(c.key) scope, {S}.pm_holds(c.key) holds
    from (select key from app_permission_catalog where workspace_kind in ('property', 'any') union values ('no.such.key'), ('test.moved_nowhere')) c order by 1`,
  sees: `select c.workspace_kind kind, c.key, o.who, {S}.sees(c.workspace_kind, c.key, o.id) sees
    from app_permission_catalog c
    cross join lateral (select 'null' who, null::uuid id union all select 'self', {S}.app_user_id()
      union all select name_en, id from users where id = any($1)) o
   where c.scoped and c.workspace_kind <> 'any' order by 1, 2, 3`,
  require: `select c.key, (select {S}.pm_require(c.key)) is null ok from app_permission_catalog c where c.key = 'pm.today.view'`,
  access_me: `select {P}.app_access_me() v`,
};
const ROW_CHECKS = {
  units: `select u.label, {S}.pm_sees('pm.properties.view', null, u.id) a, {S}.pm_sees('pm.parties.view', null, u.id) b,
      {S}.pm_sees('pm.leasing.view', u.manager_user_id, u.id) c, {S}.pm_sees('pm.maintenance.view', $1::uuid, u.id) d,
      {S}.pm_sees('pm.rent.view', $2::uuid, null) e, {S}.pm_unit_manager(u.id) mgr
    from app_pm_units u order by u.label`,
  requests: `select r.title, {S}.pm_request_visible(r) v from app_pm_requests r order by r.title`,
  leases: `select l.number, {S}.pm_lease_visible(l) v from app_pm_leases l order by l.number`,
  parties: `select p.name_en, {S}.pm_party_visible(p) v from app_pm_parties p order by p.name_en`,
  agreements: `select a.number, {S}.pm_agreement_visible(a.id) v from app_pm_agreements a order by a.number`,
  contract_requests: `select r.number, {S}.pm_contract_request_visible(r) v from app_pm_contract_requests r order by r.number`,
  rent_visible: `select number from {S}.pm_rent_visible() order by number`,
  staff: `select u.name_en, {S}.pm_is_staff(u.id) v from users u order by u.name_en`,
  entity: `select e.entity, e.id, {S}.pm_entity_visible(e.entity, e.id) v from (
      select 'unit' entity, id from app_pm_units union all select 'building', id from app_pm_buildings
      union all select 'party', id from app_pm_parties union all select 'agreement', id from app_pm_agreements
      union all select 'lease', id from app_pm_leases union all select 'request', id from app_pm_requests
      union all select 'contract_request', id from app_pm_contract_requests
      union all select x, '00000000-0000-0000-0000-000000000009'::uuid from unnest(array['application', 'inspection', 'quote', 'receipt', 'deposit', 'bill', 'statement', 'settlement', 'nothing']) x
      union all select 'unit', null) e
    order by 1, 2`,
};
const ALWAYS = { holds: `select u.name_en, w.kind, c.key, {P}.app_user_holds(u.id, w.kind, c.key) v, {S}.user_scope(w.id, u.id, c.key) s,
    (select json_agg(r order by r) from {S}.user_role_ids(w.id, u.id) r) roles
    from users u cross join app_workspaces w join app_permission_catalog c on c.workspace_kind in ('any', w.kind)
   where c.key in ('pm.today.view', 'pm.properties.view', 'pm.rent.view', 'workspace.settings.view', $1) order by 1, 2, 3` };

const ARGS = { sees: [[U.boss, U.tm1, U.tm2]], units: [U.tm2, U.mgr1], holds: [salesKey] };
const as = async (user) => db.exec(`SELECT set_config('test.auth_uid', '${user ?? ''}', false)`);
// Inside a transaction each question runs in a savepoint, so a refusal does not end the transaction.
let inTransaction = false;
const ask = async (sql, args, schema) => {
  const text = sql.replaceAll('{S}', schema === 'old' ? 'access_old' : 'app_private').replaceAll('{P}', schema === 'old' ? 'access_old' : 'public');
  if (inTransaction) await db.exec('SAVEPOINT question');
  try {
    const rows = (await db.query(text, args)).rows;
    if (inTransaction) await db.exec('RELEASE SAVEPOINT question');
    return rows;
  } catch (e) {
    if (inTransaction) await db.exec('ROLLBACK TO SAVEPOINT question');
    return [{ error: String(e.message).split('\n')[0] }];
  }
};
// Only these questions may be refused, and then both versions must refuse alike: app_access_me
// without an active account, and pm_require without the key.
const MAY_REFUSE = /^(tx )?\S+ (access_me|require)$/;
const same = (label, oldRows, newRows) => {
  if (!MAY_REFUSE.test(label)) assert.ok(!oldRows[0]?.error && !newRows[0]?.error, `${label} failed: ${oldRows[0]?.error ?? newRows[0]?.error}`);
  const a = JSON.stringify(oldRows); const b = JSON.stringify(newRows);
  if (a === b) return;
  const first = oldRows.findIndex((r, i) => JSON.stringify(r) !== JSON.stringify(newRows[i]));
  assert.fail(`${label}: ${oldRows.length} old rows, ${newRows.length} new; first difference at ${first}: old ${JSON.stringify(oldRows[first])} new ${JSON.stringify(newRows[first])}`);
};
const timing = { old: 0, new: 0 };
const byCheck = {};
// The old functions remember nothing, so their answer to a question outside a transaction is their
// answer inside one too (no write happens in between): it is asked once and kept.
const oldAnswers = new Map();
const askBoth = async (label, sql, args = []) => {
  let t = performance.now();
  const known = oldAnswers.get(label.replace(/^tx /, ''));
  const oldRows = known ?? await ask(sql, args, 'old');
  if (!known) oldAnswers.set(label, oldRows);
  const oldMs = performance.now() - t;
  t = performance.now();
  const newRows = await ask(sql, args, 'new');
  const newMs = performance.now() - t;
  timing.old += oldMs; timing.new += newMs;
  const name = label.split(' ').at(-1);
  byCheck[name] = [(byCheck[name]?.[0] ?? 0) + oldMs, (byCheck[name]?.[1] ?? 0) + newMs];
  same(label, oldRows, newRows);
  return oldRows;
};

// ---------------------------------------------------------------- 1. identical answers
await check('A01 the old functions are kept aside, and the new ones are PL/pgSQL with the same signature, owner and settings', async () => {
  assert.ok(copied >= COMPARED.length + PUBLIC_COMPARED.length, `copied ${copied}`);
  const rows = await q(`select p.proname, l.lanname, p.prosecdef, p.provolatile, p.proconfig::text cfg, pg_get_function_result(p.oid) result,
      pg_get_function_identity_arguments(p.oid) args, o.proconfig::text old_cfg, pg_get_function_result(o.oid) old_result,
      pg_get_function_identity_arguments(o.oid) old_args, o.prosecdef old_secdef, o.provolatile old_volatile
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname in ('app_private', 'public')
    join pg_language l on l.oid = p.prolang
    join pg_proc o on o.proname = p.proname and o.pronamespace = 'access_old'::regnamespace
   where p.proname = any($1) and (n.nspname = 'app_private' or p.proname = 'app_access_me')`,
  [['app_user_id', 'is_system_owner', 'is_foundation_administrator', 'workspace_of_kind', 'user_role_ids', 'user_scope', 'can_in', 'can', 'has',
    'team_user_ids', 'app_access_me', 'pm_ws', 'pm_actor', 'pm_scope', 'pm_holds', 'pm_unit_manager', 'pm_lease_visible', 'pm_request_visible',
    'pm_agreement_visible', 'pm_contract_request_visible']]);
  assert.equal(rows.length, 20);
  for (const r of rows) {
    assert.equal(r.lanname, 'plpgsql', r.proname);
    assert.equal(r.prosecdef, true, r.proname);
    assert.equal(r.provolatile, 's', r.proname);
    assert.equal(r.result, r.old_result, r.proname);
    assert.equal(r.args, r.old_args, r.proname);
    assert.equal(r.prosecdef, r.old_secdef, r.proname);
    assert.equal(r.cfg, r.old_cfg.replace('access_old, ', ''), r.proname);
  }
});

await check('A07 can()\'s memo stays correct: nothing it calls reads a setting, the clock or the session user', async () => {
  // can() remembers an answer per (auth.uid(), snapshot). That is the same answer only while every function
  // it reaches reads nothing but table rows and auth.uid(). A helper that starts reading something else
  // (a setting, the time, the session user) must add it to can()'s stamp first; this check names it.
  const rows = await q(`select p.proname, p.prosrc from pg_proc p where p.pronamespace = 'app_private'::regnamespace`);
  const byName = new Map(rows.map((r) => [r.proname, r.prosrc]));
  const reach = new Set(); const todo = ['can'];
  while (todo.length) {
    const name = todo.pop();
    for (const [, callee] of (byName.get(name) ?? '').matchAll(/(?:app_private\.)?\b([a-z_][a-z0-9_]*)\s*\(/g)) {
      if (byName.has(callee) && !reach.has(callee) && callee !== 'can') { reach.add(callee); todo.push(callee); }
    }
  }
  assert.ok(reach.has('user_scope') && reach.has('app_user_id'), [...reach].join(','));
  const outside = /\b(current_setting|set_config|clock_timestamp|statement_timestamp|transaction_timestamp|now|current_date|current_timestamp|localtimestamp|random|current_user|session_user|current_role|pg_backend_pid|inet_client_addr)\b/i;
  for (const name of reach) assert.ok(!outside.test(byName.get(name)), `app_private.${name} reads something besides rows and auth.uid()`);
  const own = byName.get('can').replace(/current_setting\('app\.access_memo', true\)|set_config\('app\.access_memo',/g, '');
  assert.ok(!outside.test(own), 'can() itself reads only its memo');
});

for (const [who, id] of Object.entries(PEOPLE_ASKED)) {
  await check(`A02 ${who}: every key, workspace, scope and app_access_me answer is the same`, async () => {
    await as(id);
    for (const [name, sql] of keyChecks(who)) await askBoth(`${who} ${name}`, sql, ARGS[name] ?? []);
  });
  await check(`A03 ${who}: every property row helper answers the same for every row`, async () => {
    await as(id);
    for (const [name, sql] of Object.entries(ROW_CHECKS)) await askBoth(`${who} ${name}`, sql, ARGS[name] ?? []);
  });
}
await as(null);

await check('A04 app_user_holds, user_scope and user_role_ids for every person in every workspace', async () => {
  await askBoth('holds', ALWAYS.holds, ARGS.holds);
});

await check('A05 the people cover every scope: system owner, all, team, own, default role only, removed, invited, inactive, nobody', async () => {
  const scope = async (who) => { await as(who); return scalar(`select app_private.can('property', 'pm.properties.view')`); };
  assert.equal(await scope(U.owner), 'all');
  assert.equal(await scope(U.boss), 'all');
  assert.equal(await scope(U.teamlead), 'team');
  assert.equal(await scope(U.mgr1), 'own');
  assert.equal(await scope(U.defaultonly), 'own', 'the default role');
  assert.equal(await scope(U.removed), 'none', 'removed: no role, not even the default');
  assert.equal(await scope(U.invited), 'none');
  assert.equal(await scope(U.inactive), 'none');
  assert.equal(await scope(null), 'none');
  await as(U.seller);
  assert.notEqual(await scalar(`select app_private.can('sales', $1)`, [salesKey]), 'none', 'a key outside property management');
  assert.equal(await scalar(`select app_private.can('legal', 'test.moved_to_sales')`), await scalar(`select app_private.can('sales', $1)`, [salesKey]));
  await as(U.tm1);
  assert.equal(await scalar(`select app_private.can('sales', 'test.moved_to_property')`), 'team', 'a moved key answers from its new place');
  // The rows make the scopes matter: each of these people sees some of them and not others.
  for (const who of [U.mgr1, U.teamlead, U.tm2, U.defaultonly]) {
    await as(who);
    const seen = (await q(`select app_private.pm_sees('pm.properties.view', null, u.id) v from app_pm_units u`)).map((r) => r.v);
    assert.ok(seen.includes(true) && seen.includes(false), `${who} sees some units and not others`);
  }
  await as(null);
});

await check('A06 all of it again inside one transaction, switching person between questions', async () => {
  await db.exec('BEGIN');
  inTransaction = true;
  try {
    for (const [who, id] of Object.entries(PEOPLE_ASKED)) {
      await as(id);
      for (const [name, sql] of [...keyChecks(who), ...Object.entries(ROW_CHECKS)]) await askBoth(`tx ${who} ${name}`, sql, ARGS[name] ?? []);
    }
  } finally { inTransaction = false; await db.exec('ROLLBACK'); await as(null); }
});

// ---------------------------------------------------------------- 2. the memo
const memo = async () => scalar(`select current_setting('app.access_memo', true)`);
const stamp = async () => scalar(`select coalesce(auth.uid()::text, '-') || ' ' || pg_current_snapshot()::text`);
const canNow = async (key = 'pm.properties.view') => scalar(`select app_private.can('property', $1)`, [key]);
const setScope = async (roleKey, key, scope) => db.query(`update app_workspace_role_permissions set scope = $3
  where role_id = (select id from app_workspace_roles where workspace_id = $1 and key = $2) and permission_key = $4`, [PM, roleKey, scope, key]);

await check('M01 a remembered answer is used for the same person and snapshot, and only then', async () => {
  await db.exec('BEGIN');
  try {
    await as(U.mgr1);
    assert.equal(await canNow(), 'own');
    const kept = JSON.parse(await memo());
    assert.equal(kept.stamp, await stamp());
    assert.equal(kept.can['["property", "pm.properties.view"]'], 'own');
    // Proof that the memo is read: an entry under the current stamp is answered as stored.
    await db.query(`select set_config('app.access_memo', $1, true)`, [JSON.stringify({ stamp: kept.stamp, can: { '["property", "pm.properties.view"]': 'team' } })]);
    assert.equal(await canNow(), 'team');
    // Under any other stamp it is ignored and replaced.
    for (const other of [`${kept.stamp} `, kept.stamp.replace(/^[^ ]+/, U.boss), '- 1:1:', '']) {
      await db.query(`select set_config('app.access_memo', $1, true)`, [JSON.stringify({ stamp: other, can: { '["property", "pm.properties.view"]': 'all' } })]);
      assert.equal(await canNow(), 'own', `stamp ${other}`);
      assert.equal(JSON.parse(await memo()).stamp, kept.stamp);
    }
    await db.query(`select set_config('app.access_memo', 'not json at all', true)`).catch(() => {});
  } finally { await db.exec('ROLLBACK'); await as(null); }
  assert.ok(!(await memo()), 'gone with the transaction');
});

await check('M02 another person in the same transaction never gets the first person\'s answers', async () => {
  await db.exec('BEGIN');
  try {
    await as(U.boss);
    assert.equal(await canNow(), 'all');
    await as(U.mgr1);
    assert.equal(await canNow(), 'own');
    await as(null);
    assert.equal(await canNow(), 'none');
    await as(U.teamlead);
    assert.equal(await canNow(), 'team');
  } finally { await db.exec('ROLLBACK'); await as(null); }
});

await check('M03 after a role or grant changes in the same transaction, the next check answers afresh', async () => {
  await db.exec('BEGIN');
  try {
    await as(U.mgr1);
    assert.equal(await canNow(), 'own');
    assert.equal(await canNow('pm.rent.view'), 'own');
    const before = await memo();
    await setScope('property_manager', 'pm.properties.view', 'all');
    assert.equal(await canNow(), 'all', 'a scope change');
    assert.equal(await memo(), before, 'nothing is remembered after a write');
    await db.query(`delete from app_workspace_member_roles where member_id = (select id from app_workspace_members where workspace_id = $1 and user_id = $2)`, [PM, U.mgr1]);
    assert.equal(await canNow(), 'own', 'a role taken away leaves the default role');
    await db.query(`update app_workspace_members set status = 'removed' where workspace_id = $1 and user_id = $2`, [PM, U.mgr1]);
    assert.equal(await canNow(), 'none', 'removed from the workspace');
    assert.equal(await scalar(`select access_old.can('property', 'pm.properties.view')`), 'none');
  } finally { await db.exec('ROLLBACK'); await as(null); }
  await as(U.mgr1);
  assert.equal(await canNow(), 'own', 'rolled back');
  await as(null);
});

await check('M04 a function that checks, changes a grant and checks again sees its own change', async () => {
  await db.exec(`CREATE FUNCTION pg_temp.check_change_check(p_role uuid) RETURNS text LANGUAGE plpgsql AS $$
    DECLARE a text; b text; c text;
    BEGIN
      a := app_private.can('property', 'pm.rent.view');
      UPDATE public.app_workspace_role_permissions SET scope = 'all' WHERE role_id = p_role AND permission_key = 'pm.rent.view';
      b := app_private.can('property', 'pm.rent.view');
      INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope) VALUES (p_role, 'pm.finance.view', 'all');
      c := app_private.can('property', 'pm.finance.view');
      RETURN a || ' ' || b || ' ' || c;
    END $$`);
  await db.exec('BEGIN');
  try {
    await as(U.mgr1);
    assert.equal(await canNow('pm.finance.view'), 'none');
    assert.equal(await scalar(`select pg_temp.check_change_check($1)`, [await role('property', 'property_manager')]), 'own all all');
  } finally { await db.exec('ROLLBACK'); await as(null); }
});

await check('M05 a write rolled back to a savepoint still turns the memo off for the rest of the transaction', async () => {
  await db.exec('BEGIN');
  try {
    await as(U.mgr1);
    assert.equal(await canNow(), 'own');
    await db.exec('SAVEPOINT s');
    await setScope('property_manager', 'pm.properties.view', 'all');
    assert.equal(await canNow(), 'all');
    await db.exec('ROLLBACK TO SAVEPOINT s');
    assert.equal(await canNow(), 'own');
    assert.notEqual(await scalar('select pg_current_xact_id_if_assigned()'), null);
  } finally { await db.exec('ROLLBACK'); await as(null); }
});

await check('M06 nothing is remembered across transactions or for a write-only statement', async () => {
  await as(U.mgr1);
  assert.equal(await canNow(), 'own');
  assert.ok(!(await memo()));
  await setScope('property_manager', 'pm.properties.view', 'team');
  assert.equal(await canNow(), 'team', 'the next transaction sees the committed change');
  await setScope('property_manager', 'pm.properties.view', 'own');
  assert.equal(await canNow(), 'own');
  await as(null);
});

// ---------------------------------------------------------------- 3. how long it takes (information)
await check('T01 timings, old and new (information only)', async () => {
  const perRow = async (schema) => {
    const t = performance.now();
    for (const who of [U.mgr1, U.teamlead, U.boss]) {
      await as(who);
      for (const [name, sql] of Object.entries(ROW_CHECKS)) await ask(sql, ARGS[name] ?? [], schema);
    }
    return performance.now() - t;
  };
  const keys = async (schema) => {
    const t = performance.now();
    await as(U.mgr1);
    await ask(KEY_CHECKS.can_has, [], schema);
    await ask(KEY_CHECKS.access_me, [], schema);
    return performance.now() - t;
  };
  const r = { rowsOld: await perRow('old'), rowsNew: await perRow('new'), keysOld: await keys('old'), keysNew: await keys('new') };
  await as(null);
  console.log(`info timings: row helpers ${r.rowsOld.toFixed(0)} ms old, ${r.rowsNew.toFixed(0)} ms new; keys and app_access_me ${r.keysOld.toFixed(0)} ms old, ${r.keysNew.toFixed(0)} ms new; all comparisons ${timing.old.toFixed(0)} ms old, ${timing.new.toFixed(0)} ms new`);
});

console.log('info per question (old ms / new ms):', Object.entries(byCheck).map(([k, [o, n]]) => `${k} ${o.toFixed(0)}/${n.toFixed(0)}`).join(', '));
console.log(`info ${copied} old functions compared; fingerprint ${createHash('md5').update(JSON.stringify(Object.keys(PEOPLE_ASKED))).digest('hex').slice(0, 8)}`);
console.log(`${passed} access speed checks passed`);
