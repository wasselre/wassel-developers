// Local PGlite checks for "Papers and the portfolio without the slowness" (migration *_pm_papers_paging.sql):
// 1. app_pm_papers_page answers exactly app_pm_papers' rows, a page at a time: the same papers for the same
//    people (same refusals), the same fields, newest first; its total, kinds, kind/record/file/search
//    filters, oldest-first order and page bounds agree with filtering app_pm_papers' full answer.
// 2. The unit-row helpers it rewrites as PL/pgSQL (pm_settings, pm_today, pm_user_name, pm_unit_owners,
//    pm_unit_agreement, pm_open_move_out, pm_unit_row) answer as the old SQL ones for every unit, day and
//    person, and app_pm_portfolio answers the same with them.
// The old functions are copied into the schema paging_old before the migration loads, with every
// function they reach, so the old answers come from the old code all the way down.
// Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-pm-papers-paging-database.mjs
import assert from 'node:assert/strict';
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
// The same chain as scripts/test-access-speed-database.mjs, then the latest papers and settings functions.
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'internal', ADD COLUMN document_type text,
    ADD COLUMN IF NOT EXISTS folder_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS title text,
    ADD COLUMN IF NOT EXISTS kind text, ADD COLUMN IF NOT EXISTS reach text DEFAULT 'internal';
`);
await load('_workspace_kinds.sql');
for (const suffix of ['_property_management_foundations.sql', '_property_management_portfolio.sql', '_property_management_leasing.sql',
  '_property_management_money.sql', '_property_management_maintenance.sql', '_property_management_ejar_portals.sql']) await load(suffix);
for (const name of migrations.filter((n) => n.includes('_shared_groundwork')).sort()) await loadName(name);
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
const later = migrations.filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
await load('_pm_contract_requests.sql');
await load('_pm_buildings_first.sql');
await run('model grants', `CREATE TABLE IF NOT EXISTS public.models(name text PRIMARY KEY);
  ${statement('_model_grants.sql', 'CREATE TABLE public.app_model_grants (')}
  ${statement('_model_grants.sql', 'CREATE OR REPLACE FUNCTION public.app_access_me()')}`);
await run('feature permissions', statement('_feature_permissions.sql', 'CREATE OR REPLACE FUNCTION app_private.can_configure('));
await run('brokers', `${statement('_brokers_workspace.sql', 'CREATE TABLE IF NOT EXISTS app_private.permission_moves (')}
  ${statement('_brokers_workspace.sql', 'CREATE OR REPLACE FUNCTION app_private.can(p_kind text, p_key text)')}
  ${statement('_brokers_workspace.sql', 'CREATE OR REPLACE FUNCTION public.app_user_holds(')}`);
await run('daily money', statement('_pm_daily_money.sql', 'CREATE FUNCTION app_private.pm_rent_visible()'));
await load('_access_speed.sql');
// The latest app_pm_papers (Library reach) and pm_settings (next tenant and contractors).
await run('papers', statement('_library_reach.sql', 'CREATE FUNCTION public.app_pm_papers()'));
await run('settings', statement('_pm_next_tenant_contractors.sql', 'CREATE OR REPLACE FUNCTION app_private.pm_settings()'));
// The papers key, seeded as Library reach seeded it: to property roles holding any key that shows papers.
await run('papers key', `INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
  VALUES ('pm.papers.view', 'property', false, false, 'Property papers', 'أوراق الأملاك', 90) ON CONFLICT (key) DO NOTHING;
  INSERT INTO app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT rp.role_id, 'pm.papers.view', 'all' FROM app_workspace_role_permissions rp JOIN app_workspace_roles r ON r.id = rp.role_id
    JOIN app_workspaces w ON w.id = r.workspace_id
   WHERE w.kind = 'property' AND rp.permission_key IN ('pm.properties.view', 'pm.leasing.view', 'pm.maintenance.view', 'pm.rent.view', 'pm.finance.view', 'pm.agreements.view')
  ON CONFLICT DO NOTHING;`);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};

// The functions this release replaces or adds, and the ones whose answers they feed.
const REPLACED = ['pm_settings', 'pm_today', 'pm_user_name', 'pm_unit_owners', 'pm_unit_agreement', 'pm_open_move_out', 'pm_unit_row'];
const COMPARED = [...REPLACED, 'pm_unit_alerts', 'pm_unit_facts', 'pm_entity_visible'];
const PUBLIC_COMPARED = ['app_pm_papers', 'app_pm_portfolio'];

// Optional evidence for the release: the old functions' source, to compare with the live database's.
if (process.env.PAGING_MD5_OUT) {
  const rows = await q(`select p.oid::regprocedure::text sig, md5(p.prosrc) md5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'app_private' and p.proname = any($1)) or (n.nspname = 'public' and p.proname = any($2)) order by 1`, [COMPARED, PUBLIC_COMPARED]);
  writeFileSync(process.env.PAGING_MD5_OUT, JSON.stringify(Object.fromEntries(rows.map((r) => [r.sig, r.md5])), null, 1));
}

// ---------------------------------------------------------------- the old functions, kept aside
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
await db.exec(`CREATE SCHEMA paging_old; GRANT USAGE ON SCHEMA paging_old TO authenticated; SET check_function_bodies = off;`);
const oldSource = {};
for (const p of procs.filter((x) => closure.has(x.name))) {
  let def = await scalar('select pg_get_functiondef($1)', [p.oid]);
  if (closure.has(p.name)) oldSource[p.name] = p.src;
  def = def.replace(/^CREATE OR REPLACE FUNCTION (app_private|public)\./, 'CREATE OR REPLACE FUNCTION paging_old.');
  def = def.replace(/\bapp_private\.([a-z_][a-z0-9_]*)\s*\(/g, (m, name) => (closure.has(name) ? `paging_old.${name}(` : m));
  def = def.replace(/SET search_path TO (.*)$/m, (m, path) => `SET search_path TO ${path.includes("'app_private'")
    ? path.replace("'app_private'", "'paging_old', 'app_private'") : path.replace("'pg_temp'", "'paging_old', 'pg_temp'")}`);
  await run(`copy ${p.name}`, def);
}
await db.exec('RESET check_function_bodies');

// ---------------------------------------------------------------- this release
await load('_pm_papers_paging.sql');

// ---------------------------------------------------------------- people
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1 order by created_at limit 1', [kind]);
const PM = await ws('property');
const role = async (kind, key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws(kind), key]);
const U = {
  owner: PEOPLE.owner, boss: uuid(701), mgr1: uuid(702), mgr2: uuid(703), leasing: uuid(704), maint: uuid(705), acct: uuid(706),
  teamlead: uuid(707), tm1: uuid(708), tm2: uuid(709), defaultonly: uuid(710), removed: uuid(711), invited: uuid(712), inactive: uuid(713),
  portal: uuid(714), outsider: uuid(715),
};
for (const [name, id] of Object.entries(U)) {
  if (name === 'owner') continue;
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$3,$4,$1,$5,$6)',
    [id, name === 'mgr1' ? '' : `ع ${name}`, name, `${name}@example.test`, name !== 'inactive', uuid(100)]);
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
// Everyone on property's default role sees their own properties, and no papers.
await db.query(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, sort) values ($1, 'everyone', 'Everyone', 'الجميع', 95)`, [PM]);
await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope)
  select r.id, k.key, k.scope from app_workspace_roles r, (values ('pm.properties.view', 'own'), ('pm.today.view', 'own')) k(key, scope)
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

// ---------------------------------------------------------------- property rows
await db.query(`update app_workspaces set settings = jsonb_set(coalesce(settings, '{}'), '{property}', coalesce(settings->'property', '{}') || '{"rent_enabled": true, "lease_notice_days": 45}') where id = $1`, [PM]);
const ins = async (table, row) => {
  const cols = Object.keys(row);
  return scalar(`insert into ${table}(${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(row));
};
const W = { workspace_id: PM };
const B1 = await ins('app_pm_buildings', { ...W, name_en: 'Cedar', name_ar: 'الأرز', manager_user_id: U.mgr1 });
const B2 = await ins('app_pm_buildings', { ...W, name_en: 'Palm', manager_user_id: U.tm1 });
const B3 = await ins('app_pm_buildings', { ...W, name_en: 'Empty' });
const unit = (label, building, manager, extra = {}) => ins('app_pm_units', { ...W, label, building_id: building, manager_user_id: manager, ...extra });
const U1 = await unit('Cedar 1', B1, null);
const U2 = await unit('Cedar 2', B1, U.mgr2, { occupancy: 'occupied' });
const U3 = await unit('Palm 1', B2, null);
const U4 = await unit('Villa 4', null, U.tm2);
const U5 = await unit('Villa 5', null, U.defaultonly);
const U6 = await unit('Palm 2', B2, U.leasing);
const U7 = await unit('Seven', null, null, { unit_number: '7A' });
const U8 = await unit('Old 8', B1, U.mgr1, { status: 'archived' });
const UNITS = [U1, U2, U3, U4, U5, U6, U7, U8];
const party = (name, by, ar = null) => ins('app_pm_parties', { ...W, name_en: name, name_ar: ar, created_by: by });
const P1 = await party('Party one', U.mgr1, 'الطرف الأول');
const P2 = await party('Party two', U.boss);
const P3 = await party('Party three', U.boss);
const P4 = await party('Party four', U.acct);
await ins('app_pm_ownership', { ...W, pm_unit_id: U2, party_id: P2, share: 60, effective_from: '2026-01-01' });
await ins('app_pm_ownership', { ...W, pm_unit_id: U2, party_id: P1, share: 40, effective_from: '2026-01-01' });
await ins('app_pm_ownership', { ...W, pm_unit_id: U4, party_id: P3, share: 50, effective_from: '2026-01-01', effective_to: '2026-06-30' });
await ins('app_pm_ownership', { ...W, pm_unit_id: U4, party_id: P4, share: 50, effective_from: '2099-01-01' });
const lease = (n, u, by, status, extra = {}) => ins('app_pm_leases', { ...W, number: `L-${n}`, pm_unit_id: u, created_by: by, status, starts_on: '2026-01-01', ends_on: '2026-12-31', ...extra });
const L1 = await lease(1, U1, U.boss, 'active');
const L2 = await lease(2, U2, U.leasing, 'draft');
const L3 = await lease(3, U3, U.tm1, 'approved');
const L4 = await lease(4, U4, U.mgr1, 'active', { ends_on: '2025-12-31', starts_on: '2025-01-01' });
// Two ended leases moved into and not out of: the open move-out is the later one.
const L5 = await lease(5, U5, U.tm2, 'ended', { moved_in_at: '2025-01-02T10:00:00Z', ended_on: '2025-12-31' });
await lease(6, U5, U.tm2, 'terminated', { moved_in_at: '2024-01-02T10:00:00Z', ended_on: '2024-06-30' });
await lease(7, U6, U.leasing, 'ended', { moved_in_at: '2025-01-02T10:00:00Z', moved_out_at: '2025-12-30T10:00:00Z', ended_on: '2025-12-31' });
const request = (title, row) => ins('app_pm_requests', { ...W, source: 'staff', title, ...row });
const R1 = await request('Leak', { pm_unit_id: U1, assigned_to: U.mgr2, created_by: U.boss });
const R2 = await request('Lift', { building_id: B1, created_by: U.acct });
const R3 = await request('Pump', { pm_unit_id: U4, assigned_to: U.maint, created_by: U.tm2 });
const agreement = (n, by, owner, extra = {}) => ins('app_pm_agreements', { ...W, number: `A-${n}`, owner_party_id: owner, starts_on: '2026-01-01', created_by: by, ...extra });
const A1 = await agreement(1, U.mgr1, P2, { status: 'active' });
const A2 = await agreement(2, U.boss, P2, { status: 'active', starts_on: '2025-01-01', ends_on: '2026-03-31' });
const A3 = await agreement(3, U.tm1, P1, { status: 'active', starts_on: '2025-06-01' });
await db.query(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values ($1, $2), ($3, $4), ($3, $5), ($6, $5)`, [A1, U2, A2, U3, U4, A3]);
const term = (agreementId, from, status, percent) => ins('app_pm_agreement_terms', { agreement_id: agreementId, effective_from: from, status, fee_basis: 'percent_of_collected', fee_percent: percent });
for (const t of [[A1, '2026-01-01', 'approved', 5], [A1, '2026-02-01', 'approved', 6], [A1, '2099-01-01', 'approved', 7], [A3, '2025-06-01', 'draft', 8]]) {
  try { await term(...t); } catch (e) { if (!/column|violates/.test(e.message)) throw e; }
}
let receipt = null;
try { receipt = await ins('app_pm_receipts', { ...W, lease_id: L1, amount: 100, received_on: '2026-02-01', method: 'cash' }); } catch { receipt = null; }
let inspection = null;
const template = await scalar('select id from app_pm_inspection_templates order by id limit 1').catch(() => null);
if (template) {
  try {
    inspection = await ins('app_pm_inspections', { ...W, pm_unit_id: U5, lease_id: L5, kind: 'move_out', template_id: template, template_version: 1, items: '[]', status: 'draft', started_by: U.tm2 });
  } catch { inspection = null; }
}

// Papers: on every kind of record, several on one record, one record nobody sees, removed papers,
// inactive files, the same file on two records, and equal times.
let fileNo = 900;
const file = async (name, extra = {}) => {
  const id = uuid(++fileNo);
  await db.query(`insert into files(id, original_name, title, mime_type, kind, document_type, reach, status, storage_path)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [id, name, extra.title ?? null, extra.mime ?? 'application/pdf', extra.kind ?? 'document',
    extra.document_type ?? null, extra.reach ?? 'internal', extra.status ?? 'active', `pm/${id}`]);
  return id;
};
const paper = async (entity, entityId, fileId, at, extra = {}) => ins('app_pm_files', { ...W, entity, entity_id: entityId, file_id: fileId,
  kind: extra.kind ?? 'document', added_at: at, added_by: extra.by ?? U.boss, removed_at: extra.removed ?? null });
const day = (n, h = 10) => `2026-11-${String(n).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00Z`;
const shared = await file('Shared deed.pdf', { title: 'Title deed', reach: 'clients' });
const PAPERS = [
  ['unit', U1, await file('Cedar one plan.pdf', { kind: 'image', mime: 'image/png' }), day(1)],
  ['unit', U2, shared, day(2)],
  ['unit', U2, await file('Cedar two keys.jpg', { title: '' }), day(2)],
  ['unit', U4, await file('Villa four survey.pdf', { document_type: 'survey' }), day(3)],
  ['unit', U5, await file('Villa five photo.jpg'), day(3)],
  ['unit', U7, await file('Seven A.pdf'), day(4)],
  ['building', B1, shared, day(5)],
  ['building', B2, await file('Palm rules.pdf'), day(5, 11)],
  ['building', B3, await file('Empty lot.pdf'), day(6)],
  ['lease', L1, await file('Lease one signed.pdf', { reach: 'clients' }), day(7)],
  ['lease', L3, await file('Lease three draft.pdf'), day(7)],
  ['lease', L5, await file('Lease five end.pdf'), day(8)],
  ['party', P1, await file('ID copy.pdf'), day(9)],
  ['party', P4, await file('Party four bank.pdf'), day(9)],
  ['request', R1, await file('Leak before.jpg'), day(10)],
  ['request', R2, await file('Lift quote.pdf'), day(10)],
  ['request', R3, await file('Pump invoice.pdf'), day(11)],
  ['agreement', A1, await file('Agreement one.pdf'), day(12)],
  ['agreement', A3, await file('Agreement three.pdf'), day(12)],
  ['inspection', inspection ?? uuid(990), await file('Move out photos.zip'), day(13)],
  ['inspection', uuid(991), await file('Ghost inspection.pdf'), day(13)],
  ['receipt', receipt ?? uuid(992), await file('Receipt scan.pdf'), day(14)],
  ['bill', uuid(993), await file('Water bill.pdf'), day(15)],
  ['statement', uuid(994), await file('Owner statement.pdf'), day(15)],
];
for (let i = 0; i < 9; i++) PAPERS.push(['unit', U2, await file(`Cedar two page ${i + 1}.pdf`), day(16 + (i % 3), 9)]);
const ROLES = ['document', 'photo', 'evidence', 'contract', 'receipt', 'statement'];
for (const [i, [entity, id, fileId, at]] of PAPERS.entries()) await paper(entity, id, fileId, at, { kind: ROLES[i % ROLES.length] });
await paper('unit', U1, await file('Removed paper.pdf'), day(20), { removed: day(21) });
await paper('unit', U1, await file('Inactive file.pdf', { status: 'deleted' }), day(20));

// ---------------------------------------------------------------- asking as a person
const as = async (user) => db.exec(`SELECT set_config('test.auth_uid', '${user ?? ''}', false)`);
const PEOPLE_ASKED = { ...U, anonymous: null };
const answer = async (sql, args = []) => {
  try { return { value: (await db.query(sql, args)).rows[0]?.v }; }
  catch (e) { return { error: String(e.message).split(':')[0] }; }
};
const oldPapers = () => answer('select paging_old.app_pm_papers() v');
const page = (filters = {}, limit = 500, offset = 0) => answer('select public.app_pm_papers_page($1::jsonb, $2, $3) v', [JSON.stringify(filters), limit, offset]);
const key = (p) => `${p.entity}:${p.entity_id}:${p.file_id}`;
const newestFirst = (a, b) => (a.added_at < b.added_at ? 1 : a.added_at > b.added_at ? -1 : 0)
  || a.entity.localeCompare(b.entity) || a.entity_id.localeCompare(b.entity_id) || a.file_id.localeCompare(b.file_id);
const oldestFirst = (a, b) => (a.added_at < b.added_at ? -1 : a.added_at > b.added_at ? 1 : 0)
  || a.entity.localeCompare(b.entity) || a.entity_id.localeCompare(b.entity_id) || a.file_id.localeCompare(b.file_id);
const kindsOf = (rows) => Object.fromEntries(Object.entries(rows.reduce((acc, p) => ({ ...acc, [p.entity]: (acc[p.entity] ?? 0) + 1 }), {})).sort());
const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
const matches = (needle) => (p) => [p.name, p.label ?? ''].join(' ').toLowerCase().includes(needle.trim().toLowerCase());

// ---------------------------------------------------------------- 1. papers, a page at a time
await check('P01 the new read is PL/pgSQL, SECURITY DEFINER, STABLE, for signed-in people only, and app_pm_papers is unchanged', async () => {
  const r = (await q(`select l.lanname, p.prosecdef, p.provolatile, p.proconfig::text cfg,
      has_function_privilege('authenticated', p.oid, 'execute') auth, has_function_privilege('anon', p.oid, 'execute') anon
    from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = 'public.app_pm_papers_page(jsonb, integer, integer)'::regprocedure`))[0];
  assert.deepEqual([r.lanname, r.prosecdef, r.provolatile, r.auth, r.anon], ['plpgsql', true, 's', true, false]);
  assert.equal(r.cfg, '{"search_path=pg_catalog, public, app_private, pg_temp"}');
  assert.equal(await scalar(`select prosrc from pg_proc where oid = 'public.app_pm_papers()'::regprocedure`), oldSource.app_pm_papers);
});

for (const [who, id] of Object.entries(PEOPLE_ASKED)) {
  await check(`P02 ${who}: the same papers as app_pm_papers, or the same refusal`, async () => {
    await as(id);
    const old = await oldPapers();
    const all = await page();
    if (old.error) { assert.equal(all.error, old.error, 'refused alike'); assert.equal((await page({ entity: 'unit' }, 1)).error, old.error); assert.equal((await page({ entity: 'unit', entity_id: 'not-a-uuid', file_id: 'nope' }, 1)).error, old.error, 'refused before a malformed id is read (RV-PP-4)'); return; }
    assert.ok(!all.error, all.error);
    const expected = [...old.value].sort(newestFirst);
    assert.deepEqual(all.value.rows, expected, 'rows and fields, newest first');
    for (let i = 1; i < old.value.length; i++) assert.ok(old.value[i - 1].added_at >= old.value[i].added_at, 'app_pm_papers is newest first too');
    assert.equal(all.value.total, expected.length);
    assert.deepEqual(sorted(all.value.kinds), kindsOf(expected));
    // Pages of three, and of one, make the whole list in order.
    for (const size of [3, 1]) {
      const pages = [];
      for (let offset = 0; offset < expected.length + size; offset += size) {
        const one = (await page({}, size, offset)).value;
        assert.equal(one.total, expected.length);
        assert.ok(one.rows.length <= size);
        pages.push(...one.rows);
      }
      assert.deepEqual(pages.map(key), expected.map(key), `pages of ${size}`);
    }
    // One kind of record, one record, one paper.
    for (const entity of ['unit', 'building', 'lease', 'party', 'request', 'agreement', 'inspection', 'receipt', 'bill', 'statement', 'nothing']) {
      const got = (await page({ entity }, 4, 1)).value;
      const want = expected.filter((p) => p.entity === entity);
      assert.equal(got.total, want.length, entity);
      assert.deepEqual(got.rows.map(key), want.slice(1, 5).map(key), entity);
      assert.deepEqual(sorted(got.kinds), kindsOf(expected), `${entity}: kinds stay the whole count`);
    }
    for (const [entity, record] of [['unit', U2], ['unit', U1], ['building', B1], ['lease', L5], ['request', R2], ['party', P4], ['unit', uuid(999)]]) {
      const got = (await page({ entity, entity_id: record })).value;
      const want = expected.filter((p) => p.entity === entity && p.entity_id === record);
      assert.deepEqual(got.rows, want, `${entity} ${record}`);
      assert.equal(got.total, want.length);
      const sameId = expected.filter((p) => p.entity_id === record);
      assert.deepEqual(sorted(got.kinds), kindsOf(sameId), 'a record\'s kinds');
      for (const p of want.slice(0, 2)) {
        const one = (await page({ entity, entity_id: record, file_id: p.file_id }, 1)).value;
        assert.deepEqual(one.rows, [p], 'one paper');
      }
    }
    assert.deepEqual((await page({ entity: 'unit', entity_id: U2, file_id: uuid(998) }, 1)).value.rows, []);
    // A search in the name or in what it is attached to, any case; oldest first.
    for (const needle of ['cedar', 'CEDAR two', 'deed', 'L-1', 'الأرز', 'ع', 'party', '  palm  ', 'nothing like this']) {
      const got = (await page({ q: needle }, 5)).value;
      const want = expected.filter(matches(needle));
      assert.equal(got.total, want.length, needle);
      assert.deepEqual(got.rows.map(key), want.slice(0, 5).map(key), needle);
    }
    const old2 = (await page({ order: 'oldest', entity: 'unit' }, 6, 2)).value;
    assert.deepEqual(old2.rows.map(key), expected.filter((p) => p.entity === 'unit').sort(oldestFirst).slice(2, 8).map(key), 'oldest first');
    // The bounds: at least one row, at most 500, never a negative offset; empty filters are no filters.
    assert.equal((await page({}, 0)).value.rows.length, Math.min(1, expected.length));
    assert.equal((await page({}, -5)).value.rows.length, Math.min(1, expected.length));
    assert.equal((await page({}, 100000)).value.rows.length, expected.length);
    assert.deepEqual((await page({}, 3, -4)).value.rows.map(key), expected.slice(0, 3).map(key));
    assert.deepEqual((await page({ entity: '', entity_id: '', file_id: '', q: '', order: '' }, 500)).value.rows, expected);
    assert.deepEqual((await answer('select public.app_pm_papers_page(null, null, null) v')).value.rows, expected.slice(0, 50));
  });
}
await as(null);

await check('P03 the people cover every way to see papers: everything, some, only their own, none and refused', async () => {
  const count = async (who) => { await as(who); const r = await page(); return r.error ?? r.value.total; };
  const all = await count(U.owner);
  assert.ok(all >= 30, `owner sees ${all}`);
  assert.ok(await count(U.boss) > 0, 'an all-scope manager sees papers');
  const some = await count(U.mgr1);
  assert.ok(typeof some === 'number' && some > 0 && some < all, `mgr1 sees ${some} of ${all}`);
  assert.equal(await count(U.outsider), 'not_allowed');
  assert.equal(await count(null), 'sign_in_required');
  await as(null);
});

await check('P04 the new read names a refused or broken record the same way app_pm_papers would (no rows from records nobody sees)', async () => {
  await as(U.owner);
  const rows = (await page()).value.rows;
  assert.ok(!rows.some((p) => p.entity_id === uuid(991)), 'an inspection that is not there');
  assert.ok(!rows.some((p) => p.name === 'Removed paper.pdf' || p.name === 'Inactive file.pdf'), 'removed papers and inactive files');
  assert.ok(rows.some((p) => p.file_id === shared && p.entity === 'unit') && rows.some((p) => p.file_id === shared && p.entity === 'building'), 'one file on two records');
  const named = rows.find((p) => p.file_id === shared && p.entity === 'unit');
  assert.equal(named.name, 'Title deed');
  assert.equal(named.label, 'Cedar 2');
  assert.equal(rows.find((p) => p.name === 'Cedar two keys.jpg')?.label, 'Cedar 2', 'an empty title falls back to the file name');
  assert.equal(rows.find((p) => p.name === 'Seven A.pdf')?.label, 'Seven');
  assert.match((await page({ entity_id: 'not-a-uuid' }, 1)).error ?? '', /uuid/, 'a malformed id from someone allowed is an error, not an empty page');
  await as(null);
});

// ---------------------------------------------------------------- 2. the unit row helpers
const same = (label, a, b) => assert.equal(JSON.stringify(b), JSON.stringify(a), label);
const both = async (sql, args = []) => {
  const run1 = async (schema) => {
    try { return (await db.query(sql.replaceAll('{S}', schema), args)).rows; } catch (e) { return [{ error: String(e.message).split('\n')[0] }]; }
  };
  return [await run1('paging_old'), await run1('app_private')];
};
const DAYS = [null, '2025-01-01', '2025-12-31', '2026-01-01', '2026-01-31', '2026-02-01', '2026-03-31', '2026-04-01', '2026-06-30', '2026-07-01', '2099-01-01'];

await check('H01 the replaced helpers are PL/pgSQL with the same signature, result, defaults, settings and grants', async () => {
  const rows = await q(`select p.proname, l.lanname, p.prosecdef, p.provolatile, p.proconfig::text cfg, pg_get_function_result(p.oid) result,
      pg_get_function_arguments(p.oid) args, p.proacl::text acl, o.prosecdef old_secdef, o.provolatile old_volatile, o.proconfig::text old_cfg,
      pg_get_function_result(o.oid) old_result, pg_get_function_arguments(o.oid) old_args, ol.lanname old_lang
    from pg_proc p join pg_language l on l.oid = p.prolang
    join pg_proc o on o.proname = p.proname and o.pronamespace = 'paging_old'::regnamespace join pg_language ol on ol.oid = o.prolang
   where p.pronamespace = 'app_private'::regnamespace and p.proname = any($1)`, [REPLACED]);
  assert.equal(rows.length, REPLACED.length);
  for (const r of rows) {
    assert.equal(r.old_lang, 'sql', `${r.proname} was SQL`);
    assert.equal(r.lanname, 'plpgsql', r.proname);
    assert.equal(r.prosecdef, r.old_secdef, r.proname);
    assert.equal(r.provolatile, r.old_volatile, r.proname);
    assert.equal(r.result, r.old_result.replace('paging_old.', ''), r.proname);
    assert.equal(r.args, r.old_args, r.proname);
    assert.equal(r.cfg, r.old_cfg.replace('paging_old, ', ''), r.proname);
  }
});

for (const [who, id] of Object.entries(PEOPLE_ASKED)) {
  await check(`H02 ${who}: every unit row, owner list, agreement, open move-out, name, day and setting is the same`, async () => {
    await as(id);
    const units = `(select * from app_pm_units order by label, id)`;
    const [a, b] = await both(`select u.id, {S}.pm_unit_row(u) row_, {S}.pm_unit_alerts(u) alerts from ${units} u`);
    same('pm_unit_row', a, b);
    for (const d of DAYS) {
      const [c, e] = await both(`select u.id, {S}.pm_unit_owners(u.id, $1::date) o, {S}.pm_unit_agreement(u.id, $1::date) a,
          {S}.pm_unit_owners(u.id) o2, {S}.pm_unit_agreement(u.id) a2 from ${units} u`, [d]);
      same(`owners/agreement ${d}`, c, e);
    }
    const [m1, m2] = await both(`select x.id, {S}.pm_open_move_out(x.id) is null none, to_jsonb({S}.pm_open_move_out(x.id)) lease,
        ({S}.pm_open_move_out(x.id)).number num from (select id from app_pm_units union all select null union all select '00000000-0000-0000-0000-000000000009'::uuid) x order by 1`);
    same('pm_open_move_out', m1, m2);
    assert.ok(m2.some((r) => r.num === 'L-5') && m2.some((r) => r.none === true), 'an open move-out and none');
    const [n1, n2] = await both(`select x.id, {S}.pm_user_name(x.id) n from (select id from users union all select null union all select '00000000-0000-0000-0000-000000000009'::uuid) x order by 1`);
    same('pm_user_name', n1, n2);
    const [s1, s2] = await both(`select {S}.pm_settings() s, {S}.pm_today() t`);
    same('pm_settings/pm_today', s1, s2);
    for (const f of [{}, { q: 'cedar' }, { q: '7a' }, { building: B1 }, { archived: 'true' }, { occupancy: 'occupied' }, { manager: U.mgr2 }]) {
      for (const [limit, offset] of [[200, 0], [2, 1], [1, 6]]) {
        const ask = async (fn) => { try { return (await db.query(`select ${fn}($1::jsonb, $2, $3) v`, [JSON.stringify(f), limit, offset])).rows; } catch (e) { return [{ error: String(e.message).split('\n')[0] }]; } };
        same(`portfolio ${JSON.stringify(f)} ${limit}/${offset}`, await ask('paging_old.app_pm_portfolio'), await ask('public.app_pm_portfolio'));
      }
    }
  });
}
await as(null);

await check('H03 settings: no property settings, other settings and a missing workspace answer alike', async () => {
  await as(U.boss);
  const before = await scalar(`select settings from app_workspaces where id = $1`, [PM]);
  for (const settings of [{}, { property: {} }, { property: { rent_enabled: false, portals: { owner: true } } }, { sales: { x: 1 } }]) {
    await db.query('update app_workspaces set settings = $2 where id = $1', [PM, JSON.stringify(settings)]);
    const [a, b] = await both('select {S}.pm_settings() s, {S}.pm_today() t');
    same(`settings ${JSON.stringify(settings)}`, a, b);
  }
  await db.query('update app_workspaces set settings = $2 where id = $1', [PM, JSON.stringify(before)]);
  await as(null);
  const [a, b] = await both('select {S}.pm_settings() s');
  same('nobody signed in', a, b);
});

await check('H04 the data covers the cases: owners now, ended and future; agreements now and ended; an open move-out; units with no label', async () => {
  await as(U.owner);
  const row = async (u) => scalar('select app_private.pm_unit_row(u) from app_pm_units u where u.id = $1', [u]);
  const r2 = await row(U2);
  assert.equal(r2.owners.length, 2);
  assert.equal(r2.agreement?.number, 'A-1');
  const r4 = await row(U4);
  assert.equal(r4.agreement?.number, 'A-3');
  assert.ok((await row(U5)).alerts.includes('move_out_open'));
  assert.equal((await row(U7)).unit_number, '7A');
  assert.ok(Number(await scalar(`select count(*) from app_pm_agreement_terms where status = 'approved'`)) >= 2, 'approved terms');
  assert.ok(r2.agreement?.terms, 'the agreement carries its terms today');
  await as(null);
});

console.log(`${passed} papers paging checks passed`);
