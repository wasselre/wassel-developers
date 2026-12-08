// Local PGlite checks for move-in in one task (migration *_pm_move_in_one_task.sql, 8 Dec 2026): starting the lease, the
// move-in inspection and the keys run in one transaction, each step under its own permission; a failure leaves nothing half
// done; steps already done are skipped; the save stops at the first step not given; the same key repeats nothing; no path
// records a move-in while another tenant is in. Synthetic data only.
// Run with: node scripts/test-pm-move-in-database.mjs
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
await load('_pm_lease_tenant_owner_pages.sql');
for (const name of migrations.filter((n) => /_pm_buildings_first\.sql$|_pm_daily_money\.sql$|_pm_repairs_contractors_bills\.sql$/.test(n)).sort()) await loadName(name);
await load('_pm_lease_create_direct.sql');
// pm-access-speed's helpers (can, pm_scope, team_user_ids, pm_unit_manager), which these functions call.
// The Brokers workspace's permission_moves table, which access speed's can() reads (as its own test sets it up).
await db.exec(`CREATE TABLE IF NOT EXISTS app_private.permission_moves (from_kind text NOT NULL, from_key text NOT NULL, to_kind text NOT NULL,
  to_key text NOT NULL, moved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (from_kind, from_key))`);
await load('_access_speed.sql');
await load('_pm_next_tenant_contractors.sql');
await load('_pm_unit_asking_rent.sql');
await load('_pm_rent_ceiling.sql');
for (const name of migrations.filter((n) => /_pm_repairs_contractors_bills\.sql$|_pm_repair_one_task\.sql$/.test(n)).sort()) await loadName(name);
await load('_pm_asking_rent_vs_approval.sql');
await load('_pm_move_out_one_task.sql');
await load('_pm_move_in_one_task.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
/** A user's sign-in id. The leasing agent's differs from its users.id, as in the real app, so a check that mixes the two fails here. */
const AUTH = {};
const authOf = (user) => AUTH[user] ?? user ?? '';
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${authOf(user)}',false);`);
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
  await db.exec(`SELECT set_config('test.auth_uid','${authOf(user)}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};


const U = { boss: uuid(601), mgr1: uuid(602), leasing: uuid(603), acct: uuid(604), none: uuid(605) };
AUTH[U.leasing] = uuid(703);
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$4,true,$5)', [id, name, `${name}@example.test`, authOf(id), uuid(100)]);
}
/** Runs fn with a key taken from a role, then puts back exactly what was there (its own scope), so later checks see the seeded roles. */
const without = async (roleKey, key, fn) => {
  const role = await roleId(roleKey);
  const had = (await db.query('select scope from app_workspace_role_permissions where role_id = $1 and permission_key = $2', [role, key])).rows;
  await db.query('delete from app_workspace_role_permissions where role_id = $1 and permission_key = $2', [role, key]);
  try { return await fn(); }
  finally { for (const r of had) await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3) on conflict do nothing', [role, key, r.scope]); }
};
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const member = async (kind, user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [await ws(kind), user]);
const roleId = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws('property'), key]);
const joinRole = async (roleKey, users) => {
  const role = await roleId(roleKey);
  assert.ok(role, `property role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member('property', u), role]);
};
await joinRole('manager', [U.boss]);
await joinRole('property_manager', [U.mgr1]);
await joinRole('leasing_agent', [U.leasing]);
await joinRole('accountant', [U.acct]);
await member('property', U.none);

const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const S = {};
const holders = async (key) => (await q(`select rp.role_id from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  join app_workspaces w on w.id = r.workspace_id and w.kind = 'property' where rp.permission_key = $1 order by 1`, [key])).map((r) => r.role_id);
const holds = async (roleKey, key) => (await holders(key)).includes(await roleId(roleKey));



const lease = (unit, party, number, rent, startsOn, endsOn) => call(U.boss, 'app_pm_lease_create', { pm_unit_id: unit, party_id: party, number,
  annual_rent: String(rent), payment_cycle: 'quarterly', starts_on: startsOn, ends_on: endsOn });
const end = async (id, unit) => {
  await db.query(`update app_pm_leases set status = 'ended' where id = $1`, [id]);
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [unit]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [unit]);
};
const history = (leaseId, action) => scalar(`select count(*)::int from app_pm_log where entity = 'lease' and entity_id = $1 and action = $2`, [leaseId, action]);


const fileOf = async (n) => {
  const id = uuid(9000 + n);
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name, origin) values ($1, $2, 'active', $3, 'property_management')`, [id, U.boss, 'photo' + n + '.jpg'])
    .catch(async () => db.query(`insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', $3)`, [id, U.boss, 'photo' + n + '.jpg']));
  return id;
};
const ITEMS = ['entrance', 'living', 'kitchen', 'bathrooms', 'bedrooms', 'ac', 'electricity_meter', 'water_meter'];
const PHOTO = ['entrance', 'living', 'kitchen', 'bathrooms', 'bedrooms', 'electricity_meter', 'water_meter'];
let fileN = 0;
const inspection = async (over = {}) => {
  const photos = [];
  for (const k of PHOTO) if (!(over.skipPhoto ?? []).includes(k)) photos.push({ item_key: k, file_id: await fileOf(++fileN) });
  const results = Object.fromEntries(ITEMS.map((k) => [k, { condition: 'good', reading: k.endsWith('_meter') ? '12345' : undefined }]));
  return { results, photos, notes: 'SAMPLE' };
};
const leaseRow = (id) => q('select status, moved_in_at from app_pm_leases where id = $1', [id]).then((r) => r[0]);
const unitRow = (id) => q('select occupancy, keys_with from app_pm_units where id = $1', [id]).then((r) => r[0]);
const inspections = (leaseId) => scalar(`select count(*)::int from app_pm_inspections where lease_id = $1 and kind = 'move_in' and status <> 'cancelled'`, [leaseId]);
const ejar = (id, n) => call(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: id, ejar_number: 'EJ-IN-' + n + '0000' });

await check('fixture: approved leases on vacant units, money on', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner In', phone: '0544800001' })).id;
  for (const n of [1, 2, 3, 4, 5, 6]) S['t' + n] = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant In ' + n, phone: '054480001' + n })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'In Building', city: 'Jeddah', manager_user_id: U.mgr1 })).id;
  for (const n of [1, 2, 3, 4, 5, 6]) S['u' + n] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'In U' + n, building_id: S.b, manager_user_id: U.mgr1 })).id;
  const units = [S.u1, S.u2, S.u3, S.u4, S.u5, S.u6];
  for (const unit of units) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2024-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-IN1', owner_party_id: S.owner, starts_on: '2024-01-01', units,
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [units]);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const res = await lease(S['u' + n], S['t' + n], 'L-IN-0' + n, 60000, day(0), day(364));
    assert.equal(res.status, 'approved');
    S['l' + n] = res.id;
  }
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' });
});

await check('options: the checklist, the Ejar number, what is unpaid and what this person may do', async () => {
  const o = await call(U.boss, 'app_pm_move_in_options', S.l1);
  assert.equal(o.lease.status, 'approved'); assert.equal(o.lease.ejar_number, null); assert.equal(o.inspection, null); assert.equal(o.items.length, 8);
  assert.equal(o.lease.unit_occupied, false); assert.equal(o.money.money_on, true); assert.ok('due_now' in o.money);
  assert.deepEqual(o.can, { start: true, inspect: true, keys: true, collect: true });
  assert.equal(await refusal(U.none, 'app_pm_move_in_options', S.l1), 'permission_required');
});

await check('without the Ejar number the lease does not start, and nothing is done', async () => {
  const r = await refusal(U.boss, 'app_pm_move_in', { lease_id: S.l1, request_key: 'mi-noejar', start: {}, inspection: await inspection(), keys: { handed: true, count: 2 } });
  assert.equal(r, 'ejar_number_required');
  assert.equal((await leaseRow(S.l1)).status, 'approved'); assert.equal(await inspections(S.l1), 0);
});

await check('a missing photo refuses the whole task and leaves the lease as it was', async () => {
  await ejar(S.l1, 1);
  const r = await refusal(U.boss, 'app_pm_move_in', { lease_id: S.l1, request_key: 'mi-photo', start: {}, inspection: await inspection({ skipPhoto: ['kitchen'] }), keys: { handed: true } });
  assert.equal(r, 'inspection_incomplete');
  assert.equal((await leaseRow(S.l1)).status, 'approved'); assert.equal(await inspections(S.l1), 0);
});

await check('the whole move-in in one save: started, inspection completed with keys counted, keys with the tenant', async () => {
  const res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l1, request_key: 'mi-1', start: {}, inspection: await inspection(), keys: { handed: true, count: 3 } });
  assert.equal(res.repeated, false); assert.equal(res.next, null); assert.equal(res.status, 'active'); assert.ok(res.moved_in_at);
  const i = (await q(`select status, keys_count from app_pm_inspections where id = $1`, [res.inspection_id]))[0];
  assert.deepEqual(i, { status: 'completed', keys_count: 3 });
  assert.deepEqual(await unitRow(S.u1), { occupancy: 'occupied', keys_with: 'tenant' });
  assert.equal(await history(S.l1, 'move_in_task'), 1);
  S.res1 = res;
});

await check('the same key repeats nothing; a move-in already recorded is refused', async () => {
  const res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l1, request_key: 'mi-1', keys: { handed: true } });
  assert.equal(res.repeated, true); assert.equal(res.inspection_id, S.res1.inspection_id);
  assert.equal(await refusal(U.boss, 'app_pm_move_in', { lease_id: S.l1, request_key: 'mi-again', keys: { handed: true } }), 'move_in_done');
  assert.equal(await inspections(S.l1), 1);
});

await check('each person saves their own part; the save stops at the first step not given', async () => {
  await ejar(S.l2, 2);
  // The approver starts the lease only.
  let res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l2, request_key: 'mi-2a', start: {} });
  assert.equal(res.status, 'active'); assert.equal(res.next, 'inspection'); assert.equal(res.moved_in_at, null);
  // The inspector records the inspection; the keys wait.
  res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l2, request_key: 'mi-2b', inspection: await inspection() });
  assert.equal(res.next, 'keys'); assert.equal((await leaseRow(S.l2)).moved_in_at, null);
  // Leasing hands the keys.
  res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l2, request_key: 'mi-2c', keys: { handed: true } });
  assert.equal(res.next, null); assert.ok(res.moved_in_at);
  assert.deepEqual(await unitRow(S.u2), { occupancy: 'occupied', keys_with: 'tenant' });
});

await check('without the key to start a lease, nothing is done', async () => {
  await ejar(S.l3, 3);
  const r = await without('manager', 'pm.leases.approve', () => refusal(U.boss, 'app_pm_move_in', { lease_id: S.l3, request_key: 'mi-perm', start: {} }));
  assert.equal(r, 'permission_required');
  assert.equal((await leaseRow(S.l3)).status, 'approved');
});

await check('keys not ticked as handed stop before the move-in', async () => {
  const res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l3, request_key: 'mi-3', start: {}, inspection: await inspection(), keys: { handed: false } });
  assert.equal(res.next, 'keys'); assert.equal((await leaseRow(S.l3)).moved_in_at, null);
});

await check('no path records a move-in while another tenant is still in the unit', async () => {
  await ejar(S.l4, 4);
  await call(U.boss, 'app_pm_move_in', { lease_id: S.l4, request_key: 'mi-4', start: {}, inspection: await inspection() });
  // Another lease on the same unit with its tenant in (moved onto it, triggers off for the set-up only).
  await db.exec(`set session_replication_role = replica`);
  const was = await scalar(`select pm_unit_id from app_pm_leases where id = $1`, [S.l1]);
  await db.query(`update app_pm_leases set pm_unit_id = $2 where id = $1`, [S.l1, S.u4]);
  await db.exec(`set session_replication_role = origin`);
  assert.equal((await call(U.boss, 'app_pm_move_in_options', S.l4)).lease.unit_occupied, true);
  assert.equal(await refusal(U.boss, 'app_pm_move_in', { lease_id: S.l4, request_key: 'mi-4b', keys: { handed: true } }), 'unit_occupied');
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'move_in', { lease_id: S.l4 }), 'unit_occupied');
  assert.equal((await leaseRow(S.l4)).moved_in_at, null);
  // The import's apply step marks a running lease moved in with an update: refused too, naming the lease still in.
  const msg = await db.query(`update app_pm_leases set moved_in_at = now() where id = $1`, [S.l4]).then(() => '', (e) => e.message);
  assert.match(msg, /^unit_occupied: The tenant of lease L-IN-01 is still in this unit/);
  // An imported past lease on the same unit (moved in and out before the current tenant) is not blocked, by either guard.
  await db.query(`update app_pm_leases set moved_in_at = now() - interval '400 days', moved_out_at = now() - interval '300 days', keys_returned = true where id = $1`, [S.l4]);
  await db.query(`update app_pm_leases set moved_in_at = null, moved_out_at = null, keys_returned = false where id = $1`, [S.l4]);
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update app_pm_leases set pm_unit_id = $2 where id = $1`, [S.l1, was]);
  await db.exec(`set session_replication_role = origin`);
});

await check('while another tenant is in: options name the lease; the inspection and keys are refused, starting is not (BW-MI-3/4)', async () => {
  await ejar(S.l5, 5);
  await db.exec(`set session_replication_role = replica`);
  const was = await scalar(`select pm_unit_id from app_pm_leases where id = $1`, [S.l1]);
  await db.query(`update app_pm_leases set pm_unit_id = $2 where id = $1`, [S.l1, S.u5]);
  await db.exec(`set session_replication_role = origin`);
  const o = await call(U.boss, 'app_pm_move_in_options', S.l5);
  assert.equal(o.lease.unit_occupied, true); assert.equal(o.lease.occupied_by.number, 'L-IN-01'); assert.equal(o.lease.occupied_by.tenant, 'Tenant In 1');
  assert.equal(o.lease.occupied_by.id, S.l1);
  assert.equal(await refusal(U.boss, 'app_pm_move_in', { lease_id: S.l5, request_key: 'mi-5a', start: {}, inspection: await inspection() }), 'unit_occupied');
  assert.equal(await inspections(S.l5), 0); assert.equal((await leaseRow(S.l5)).status, 'approved');
  const res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l5, request_key: 'mi-5b', start: {} });
  assert.equal(res.status, 'active'); assert.equal(res.next, 'inspection');
  // A save that stopped before the keys reads as part of the move-in in the history (RV-MI-2).
  assert.equal(await history(S.l5, 'move_in_task_part'), 1); assert.equal(await history(S.l5, 'move_in_task'), 0);
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update app_pm_leases set pm_unit_id = $2 where id = $1`, [S.l1, was]);
  await db.exec(`set session_replication_role = origin`);
});

await check('the inspector counts the keys; the keys step only confirms the handover (BW-MI-5)', async () => {
  let res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l5, request_key: 'mi-5c', inspection: { ...(await inspection()), keys_count: 4 } });
  assert.equal(res.next, 'keys');
  res = await call(U.boss, 'app_pm_move_in', { lease_id: S.l5, request_key: 'mi-5d', keys: { handed: true } });
  assert.equal(res.next, null);
  assert.equal(await scalar(`select keys_count from app_pm_inspections where id = $1`, [res.inspection_id]), 4);
});

await check('a renewal for the same tenant moves in without a move-out; the earlier lease\'s stay ends, said by the system (BW-MI-1, RV-MI-1)', async () => {
  // L-IN-02's tenant is in on unit 2; that lease ends and a new one for the same tenant follows.
  await db.query(`update app_pm_leases set status = 'ended', ended_on = $2 where id = $1`, [S.l2, day(0)]);
  const renew = await lease(S.u2, S.t2, 'L-IN-02R', 62000, day(1), day(365));
  assert.equal(renew.status, 'approved', JSON.stringify(renew));
  await ejar(renew.id, 7);
  const o = await call(U.boss, 'app_pm_move_in_options', renew.id);
  assert.equal(o.lease.unit_occupied, false); assert.equal(o.lease.occupied_by, null); assert.equal(o.lease.continues.number, 'L-IN-02');
  const res = await call(U.boss, 'app_pm_move_in', { lease_id: renew.id, request_key: 'mi-r', start: {}, inspection: await inspection(), keys: { handed: true } });
  assert.equal(res.next, null); assert.ok(res.moved_in_at);
  const old = (await q(`select moved_out_at, keys_returned from app_pm_leases where id = $1`, [S.l2]))[0];
  assert.ok(old.moved_out_at, 'the earlier stay ended'); assert.equal(old.keys_returned, false);
  const log = (await q(`select source, details from app_pm_log where entity = 'lease' and entity_id = $1 and action = 'continued_by_renewal'`, [S.l2]))[0];
  assert.equal(log.source, 'system'); assert.equal(log.details.renewal_number, 'L-IN-02R');
  assert.deepEqual(await unitRow(S.u2), { occupancy: 'occupied', keys_with: 'tenant' });
  // The renewed stay owes no move-out inspection: no alert, no readiness block (BW-MI-7).
  assert.equal(await scalar(`select (app_private.pm_open_move_out($1)).id`, [S.u2]), null);
  assert.equal(await scalar(`select continued_by from app_pm_leases where id = $1`, [S.l2]), renew.id);
  // Another tenant's ended lease still in does block (RV recheck).
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update app_pm_leases set status = 'ended', moved_in_at = now() - interval '50 days', moved_out_at = null where id = $1`, [S.l6]);
  await db.exec(`set session_replication_role = origin`);
  assert.equal(await scalar(`select (app_private.pm_move_in_blocker($1, $2)).number`, [S.u6, S.l1]), 'L-IN-06');
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update app_pm_leases set status = 'approved', moved_in_at = null where id = $1`, [S.l6]);
  await db.exec(`set session_replication_role = origin`);
});

await check('a renewal while the earlier lease is still active: moves in, the earlier lease ends on its last day, no move-out owed (BW-MI-1)', async () => {
  // L-IN-03's tenant is in; the renewal for the same tenant is made while that lease runs (the next-tenant window), and by the
  // move-in the earlier term is over and nobody ended it.
  const setTerm = async (from, to) => {
    await db.exec(`set session_replication_role = replica`);
    await db.query(`update app_pm_leases set status = 'active', starts_on = $2, ends_on = $3, moved_in_at = now() - interval '300 days' where id = $1`, [S.l3, from, to]);
    await db.query(`update app_pm_lease_versions set starts_on = $2, ends_on = $3 where id = (select current_version_id from app_pm_leases where id = $1)`, [S.l3, from, to]);
    await db.query(`update app_pm_units set occupancy = 'occupied', keys_with = 'tenant' where id = $1`, [S.u3]);
    await db.exec(`set session_replication_role = origin`);
    await db.query('select app_private.pm_refresh_lease_state($1)', [S.u3]);
  };
  await setTerm(day(-360), day(5));
  const renew = await lease(S.u3, S.t3, 'L-IN-03R', 60000, day(6), day(370));
  assert.equal(renew.status, 'approved', JSON.stringify(renew));
  await setTerm(day(-365), day(-1));
  await ejar(renew.id, 8);
  const o = await call(U.boss, 'app_pm_move_in_options', renew.id);
  assert.equal(o.lease.unit_occupied, false, JSON.stringify(o.lease)); assert.equal(o.lease.continues.number, 'L-IN-03');
  const res = await call(U.boss, 'app_pm_move_in', { lease_id: renew.id, request_key: 'mi-r3', start: {}, inspection: await inspection(), keys: { handed: true } });
  assert.equal(res.next, null);
  const old = (await q(`select status, ended_on::text, end_reason, moved_out_at, keys_returned, continued_by from app_pm_leases where id = $1`, [S.l3]))[0];
  assert.equal(old.status, 'ended'); assert.equal(old.ended_on, day(-1)); assert.match(old.end_reason, /^Renewed by lease L-IN-03R$/);
  assert.ok(old.moved_out_at); assert.equal(old.keys_returned, false); assert.equal(old.continued_by, renew.id);
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = 'lease_ended' and source = 'system'`, [S.l3]), 1);
  assert.equal(await scalar(`select (app_private.pm_open_move_out($1)).id`, [S.u3]), null);
  assert.deepEqual(await unitRow(S.u3), { occupancy: 'occupied', keys_with: 'tenant' });
});

await check('the import preview shows a running lease onto an occupied unit as a row error naming the lease (BW-MI-2)', async () => {
  const ws_ = await ws('property');
  await db.query(`insert into app_pm_source_keys(workspace_id, source, key, entity, entity_id) values ($1, 'import', 'mi-row-1', 'unit', $2)`, [ws_, S.u1]);
  await db.query(`insert into app_pm_source_keys(workspace_id, source, key, entity, entity_id) values ($1, 'import', 'mi-row-2', 'unit', $2)`, [ws_, S.u6]);
  const row = (key, name, phone) => sqlAs(U.boss, `select app_private.pm_import_row($1::jsonb, 1, '{}'::jsonb) as v`, [{ key, unit_label: 'X', tenant_name: name, tenant_phone: phone,
    lease_start: day(-10), lease_end: day(300), annual_rent: '50000', payment_cycle: 'annual' }]).then((r) => r[0].v);
  const busy = await row('mi-row-1', 'Someone Else', '0544899999');
  assert.ok(busy.errors.includes('unit_occupied'), JSON.stringify(busy)); assert.equal(busy.unit.occupied_by, 'L-IN-01');
  const free = await row('mi-row-2', 'Someone Else', '0544899999');
  assert.ok(!free.errors.includes('unit_occupied'), JSON.stringify(free));
  // The tenant still in is the row's own tenant and their lease runs over the row's days: the lease already on file, which apply
  // refuses as an overlap, so the preview names it on that row (BW-MI-8).
  const same = await row('mi-row-1', 'Tenant In 1', '0544800011');
  assert.ok(!same.errors.includes('unit_occupied'), JSON.stringify(same));
  assert.ok(same.errors.includes('lease_on_file'), JSON.stringify(same)); assert.equal(same.unit.occupied_by, 'L-IN-01');
  // The same tenant's renewal, starting after their lease ends: no error.
  const rowAt = (key, name, phone, from, to) => sqlAs(U.boss, `select app_private.pm_import_row($1::jsonb, 1, '{}'::jsonb) as v`, [{ key, unit_label: 'X', tenant_name: name,
    tenant_phone: phone, lease_start: from, lease_end: to, annual_rent: '50000', payment_cycle: 'annual' }]).then((r) => r[0].v);
  const renewal = await rowAt('mi-row-1', 'Tenant In 1', '0544800011', day(365), day(700));
  assert.deepEqual(renewal.errors, [], JSON.stringify(renewal));
  // Leases on file that apply's overlap check refuses are named on the row too, whatever the row's days (BW-MI-8 recheck):
  // an approved lease not yet moved into (the same tenant: lease_on_file; another tenant: lease_overlap) ...
  await db.query(`insert into app_pm_source_keys(workspace_id, source, key, entity, entity_id) values ($1, 'import', 'mi-row-6', 'unit', $2)`, [ws_, S.u6]);
  const p6 = await rowAt('mi-row-6', 'Tenant In 6', '0544800016', day(-10), day(300));
  assert.ok(p6.errors.includes('lease_on_file'), JSON.stringify(p6)); assert.equal(p6.unit.occupied_by, 'L-IN-06');
  const p7 = await rowAt('mi-row-6', 'Someone Else', '0544899999', day(-10), day(300));
  assert.ok(p7.errors.includes('lease_overlap'), JSON.stringify(p7)); assert.equal(p7.unit.occupied_by, 'L-IN-06');
  // ... and a lease ended early whose tenant is still in, the old sheet still listing it with its own days.
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update app_pm_leases set status = 'terminated', ended_on = $2, moved_in_at = now() - interval '30 days', moved_out_at = null where id = $1`, [S.l6, day(-3)]);
  await db.query(`update app_pm_units set occupancy = 'occupied' where id = $1`, [S.u6]);
  await db.exec(`set session_replication_role = origin`);
  const p8 = await rowAt('mi-row-6', 'Tenant In 6', '0544800016', day(-10), day(300));
  assert.ok(p8.errors.includes('lease_on_file'), JSON.stringify(p8));
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update app_pm_leases set status = 'approved', ended_on = null, moved_in_at = null where id = $1`, [S.l6]);
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [S.u6]);
  await db.exec(`set session_replication_role = origin`);
  // The same file imported again: the row's lease was made by the earlier import and is skipped at apply, so not checked (BW-MI-6).
  await db.query(`insert into app_pm_source_keys(workspace_id, source, key, entity, entity_id) values ($1, 'import', 'mi-row-1:lease', 'lease', $2)`, [ws_, S.l1]);
  const again = await row('mi-row-1', 'Someone Else', '0544899999');
  assert.ok(!again.errors.includes('unit_occupied'), JSON.stringify(again));
});

await check('money is hidden without the rent view; the read works while rent is off', async () => {
  const o = await without('manager', 'pm.rent.view', () => call(U.boss, 'app_pm_move_in_options', S.l5));
  assert.equal(o.money.due_now, undefined); assert.equal(o.can.collect, false);
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: false, rent_rules_note: 'Off (fixture)' });
  const off = await call(U.boss, 'app_pm_move_in_options', S.l5);
  assert.equal(off.money.money_on, false); assert.equal(off.money.due_now, undefined);
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' });
});

await check('a lease that does not exist or cannot be seen is not found; no request key is refused', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_move_in', { lease_id: uuid(9999), request_key: 'mi-x' }), 'lease_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_move_in_options', uuid(9999)), 'lease_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_move_in', { lease_id: S.l5 }), 'request_key');
});

console.log(`${passed} checks passed`);
