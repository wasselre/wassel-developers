// Local PGlite checks for move-out in one task (migration *_pm_move_out_one_task.sql, 8 Dec 2026): ending the lease, the
// keys, the move-out inspection with a repair per item sent to maintenance, and the deposit proposal run in one transaction,
// each step under its own permission; a failure leaves nothing half done; steps already done are skipped; the same key
// repeats nothing. Synthetic data only.
// Run with: node scripts/test-pm-move-out-database.mjs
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
await load('_pm_early_end_dues.sql');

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
  const results = Object.fromEntries(ITEMS.map((k) => [k, { condition: k === 'kitchen' ? 'damaged' : 'good', reading: k.endsWith('_meter') ? '12345' : undefined }]));
  return { results, photos, notes: 'SAMPLE', outcome: 'repair', repairs: [{ item_key: 'kitchen', title: 'Kitchen cabinet broken', category: 'carpentry' }], ...over.fields };
};
const leaseRow = (id) => q('select status, moved_out_at, keys_returned, ended_on::text from app_pm_leases where id = $1', [id]).then((r) => r[0]);
const counts = async (leaseId) => ({
  inspections: await scalar(`select count(*)::int from app_pm_inspections where lease_id = $1 and kind = 'move_out' and status <> 'cancelled'`, [leaseId]),
  repairs: await scalar(`select count(*)::int from app_pm_requests where lease_id = $1 and source = 'inspection'`, [leaseId]),
  deposits: await scalar(`select count(*)::int from app_pm_deposit_settlements where lease_id = $1`, [leaseId]),
});

await check('fixture: a running lease with a deposit held, money on', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Out', phone: '0544700001' })).id;
  for (const n of [1, 2, 3, 4, 5, 6]) S['t' + n] = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Out ' + n, phone: '054470001' + n })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Out Building', city: 'Jeddah', manager_user_id: U.mgr1 })).id;
  for (const n of [1, 2, 3, 4, 5, 6]) S['u' + n] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Out U' + n, building_id: S.b, manager_user_id: U.mgr1 })).id;
  const units = [S.u1, S.u2, S.u3, S.u4, S.u5, S.u6];
  for (const unit of units) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2024-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-OUT1', owner_party_id: S.owner, starts_on: '2024-01-01', units,
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [units]);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const res = await lease(S['u' + n], S['t' + n], 'L-OUT-0' + n, 60000, day(-200), day(165));
    assert.equal(res.status, 'approved');
    S['l' + n] = res.id;
    await db.query(`update app_pm_leases set status = 'active', moved_in_at = now() where id = $1`, [res.id]);
    await db.query(`update app_pm_units set occupancy = 'occupied', keys_with = 'tenant' where id = $1`, [S['u' + n]]);
    const ws_ = await ws('property');
    await db.query(`insert into app_pm_openings(workspace_id, kind, lease_id, party_id, amount, as_of, status, signed_by, signed_at) values ($1, 'deposit', $2, $3, 5000, $4, 'signed_off', $5, now())`,
      [ws_, res.id, S['t' + n], day(-200), U.boss]);
  }
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' });
});

await check('options: the checklist, the deposit held and what this person may do; money hidden from someone without rent', async () => {
  const o = await call(U.boss, 'app_pm_move_out_options', S.l1);
  assert.equal(o.lease.status, 'active'); assert.equal(o.inspection, null); assert.equal(o.items.length, 8);
  assert.equal(Number(o.deposit.held), 5000); assert.equal(o.deposit.money_on, true);
  assert.deepEqual(o.can, { end: true, keys: true, inspect: true, repair: true, deposit: true });
  assert.equal(await refusal(U.none, 'app_pm_move_out_options', S.l1), 'permission_required');
});

await check('a missing photo refuses the whole task and leaves the lease running', async () => {
  const before = await counts(S.l1);
  const r = await refusal(U.boss, 'app_pm_move_out', { lease_id: S.l1, request_key: 'mo-fail-1', end: { kind: 'terminate', ended_on: day(0), reason: 'Tenant leaving early' },
    keys: { returned: true, count: 2 }, inspection: await inspection({ skipPhoto: ['kitchen'] }) });
  assert.equal(r, 'inspection_incomplete');
  const l = await leaseRow(S.l1);
  assert.equal(l.status, 'active'); assert.equal(l.moved_out_at, null);
  assert.deepEqual(await counts(S.l1), before);
});

await check('without the key to end a lease, nothing is done', async () => {
  const r = await without('manager', 'pm.leases.approve', () => refusal(U.boss, 'app_pm_move_out', { lease_id: S.l1, request_key: 'mo-perm-1',
    end: { kind: 'terminate', ended_on: day(0), reason: 'x' }, keys: { returned: true }, inspection: { results: {} } }));
  assert.equal(r, 'permission_required');
  assert.equal((await leaseRow(S.l1)).status, 'active');
});

await check('the whole move-out in one save: terminated, keys back, inspection completed, a repair for the kitchen, a deposit proposal citing it', async () => {
  const res = await call(U.boss, 'app_pm_move_out', { lease_id: S.l1, request_key: 'mo-1', end: { kind: 'terminate', ended_on: day(0), reason: 'Tenant leaving early' },
    keys: { returned: true, count: 2 }, inspection: await inspection(),
    deposit: { deductions: [{ reason: 'Kitchen cabinet', amount: '1200', item_key: 'kitchen' }] } });
  assert.equal(res.repeated, false); assert.equal(res.status, 'terminated'); assert.ok(res.moved_out_at);
  assert.equal(Number(res.held), 5000); assert.equal(Number(res.refund), 3800);
  const l = await leaseRow(S.l1); assert.equal(l.keys_returned, true); assert.equal(l.ended_on, day(0));
  const i = (await q(`select status, outcome, keys_count from app_pm_inspections where id = $1`, [res.inspection_id]))[0];
  assert.deepEqual(i, { status: 'completed', outcome: 'repair', keys_count: 2 });
  const rep = (await q(`select id, blocks_letting, category, inspection_id from app_pm_requests where id = $1`, [res.repairs.kitchen]))[0];
  assert.equal(rep.blocks_letting, true); assert.equal(rep.category, 'carpentry'); assert.equal(rep.inspection_id, res.inspection_id);
  const d = (await q(`select status, deductions from app_pm_deposit_settlements where id = $1`, [res.deposit_id]))[0];
  assert.equal(d.status, 'proposed'); assert.equal(d.deductions[0].request_id, res.repairs.kitchen);
  const u = (await q(`select occupancy, keys_with from app_pm_units where id = $1`, [S.u1]))[0];
  assert.deepEqual(u, { occupancy: 'vacant', keys_with: 'office' });
  assert.equal(await history(S.l1, 'move_out_task'), 1);
  S.res1 = res;
});

await check('the same key repeats nothing', async () => {
  const before = await counts(S.l1);
  const res = await call(U.boss, 'app_pm_move_out', { lease_id: S.l1, request_key: 'mo-1', inspection: await inspection(), deposit: { deductions: [] } });
  assert.equal(res.repeated, true); assert.equal(res.deposit_id, S.res1.deposit_id);
  assert.deepEqual(await counts(S.l1), before);
});

await check('a lease ending on its end day is ended, not terminated; without a deposit step no proposal is made', async () => {
  const res = await call(U.boss, 'app_pm_move_out', { lease_id: S.l2, request_key: 'mo-2', end: { kind: 'end', ended_on: day(0), reason: 'Lease term over' },
    keys: { returned: true }, inspection: { ...(await inspection()), repairs: [], outcome: 'cleaning' } });
  assert.equal(res.status, 'ended'); assert.equal(res.deposit_id, null);
  assert.deepEqual(await counts(S.l2), { inspections: 1, repairs: 0, deposits: 0 });
});

await check('resume: a lease already ended and moved out runs the inspection and the deposit only', async () => {
  await call(U.boss, 'app_pm_leasing_action', 'terminate', { lease_id: S.l3, reason: 'Ended earlier' });
  await call(U.boss, 'app_pm_leasing_action', 'move_out', { lease_id: S.l3, keys_returned: true });
  const o = await call(U.boss, 'app_pm_move_out_options', S.l3);
  assert.equal(o.lease.status, 'terminated'); assert.ok(o.lease.moved_out_at);
  const res = await call(U.boss, 'app_pm_move_out', { lease_id: S.l3, request_key: 'mo-3', inspection: await inspection(),
    deposit: { deductions: [] } });
  assert.equal(res.status, 'terminated'); assert.equal(Number(res.refund), 5000);
  assert.equal(await history(S.l3, 'lease_terminated'), 1);
});

await check('an item sent to maintenance must be on the checklist and named; nothing is done otherwise', async () => {
  const r = await refusal(U.boss, 'app_pm_move_out', { lease_id: S.l4, request_key: 'mo-bad', end: { kind: 'terminate', ended_on: day(0), reason: 'x' },
    keys: { returned: true }, inspection: { ...(await inspection()), repairs: [{ item_key: 'garage', title: 'Garage door' }] } });
  assert.equal(r, 'request_fields');
  assert.equal((await leaseRow(S.l4)).status, 'active');
  assert.deepEqual(await counts(S.l4), { inspections: 0, repairs: 0, deposits: 0 });
});

await check('a lease the tenant never moved into is not handed back (BW-MO-1)', async () => {
  await db.query(`update app_pm_leases set moved_in_at = null where id = $1`, [S.l5]);
  const r = await refusal(U.boss, 'app_pm_move_out', { lease_id: S.l5, request_key: 'mo-5a', end: { kind: 'terminate', ended_on: day(0), reason: 'x' }, keys: { returned: true } });
  assert.equal(r, 'not_moved_in');
  assert.equal((await leaseRow(S.l5)).status, 'active');
  await db.query(`update app_pm_leases set moved_in_at = now() where id = $1`, [S.l5]);
});

await check('no path records a move-out for a lease nobody moved into, or while another lease on the unit is running (RV-MO-6)', async () => {
  const st = (await q(`select status, moved_in_at, moved_out_at, keys_returned from app_pm_leases where id = $1`, [S.l5]))[0];
  const unit = await scalar(`select pm_unit_id from app_pm_leases where id = $1`, [S.l5]);
  const occ = await scalar(`select occupancy from app_pm_units where id = $1`, [unit]);
  // The single «move out» step on a terminated lease nobody moved into.
  await db.query(`update app_pm_leases set status = 'terminated', moved_in_at = null where id = $1`, [S.l5]);
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'move_out', { lease_id: S.l5, keys_returned: true }), 'not_moved_in');
  assert.equal(await scalar(`select occupancy from app_pm_units where id = $1`, [unit]), occ, 'the unit is unchanged');
  // Moved in, but another lease on the same unit is running with its tenant in.
  await db.query(`update app_pm_leases set moved_in_at = now() where id = $1`, [S.l5]);
  const other = (await q(`select id, pm_unit_id from app_pm_leases where id <> $1 and status = 'active' and moved_in_at is not null and moved_out_at is null limit 1`, [S.l5]))[0];
  assert.ok(other, 'a running lease to borrow');
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update app_pm_leases set pm_unit_id = $2 where id = $1`, [other.id, unit]);
  await db.exec(`set session_replication_role = origin`);
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'move_out', { lease_id: S.l5, keys_returned: true }), 'other_lease_in');
  assert.equal(await scalar(`select occupancy from app_pm_units where id = $1`, [unit]), occ, 'the unit is unchanged');
  await db.exec(`set session_replication_role = replica`);
  await db.query(`update app_pm_leases set pm_unit_id = $2 where id = $1`, [other.id, other.pm_unit_id]);
  await db.query(`update app_pm_leases set status = $2, moved_in_at = $3, moved_out_at = $4, keys_returned = $5 where id = $1`, [S.l5, st.status, st.moved_in_at, st.moved_out_at, st.keys_returned]);
  await db.exec(`set session_replication_role = origin`);
});

await check('the end day is from the lease start to today (BW-MO-5)', async () => {
  for (const ended_on of [day(1), day(-400)]) {
    assert.equal(await refusal(U.boss, 'app_pm_move_out', { lease_id: S.l5, request_key: 'mo-5d' + ended_on, end: { kind: 'terminate', ended_on, reason: 'x' } }), 'end_day');
  }
});

await check('each person saves their own part; the save stops at the first step not given (BW-MO-3)', async () => {
  const a = await call(U.boss, 'app_pm_move_out', { lease_id: S.l5, request_key: 'mo-5b', end: { kind: 'terminate', ended_on: day(0), reason: 'Leaving' } });
  assert.equal(a.status, 'terminated'); assert.equal(a.next, 'keys'); assert.equal(a.moved_out_at, null);
  const b = await call(U.boss, 'app_pm_move_out', { lease_id: S.l5, request_key: 'mo-5c', keys: { returned: true, count: 1 } });
  assert.ok(b.moved_out_at); assert.equal(b.next, 'inspection');
  assert.deepEqual(await counts(S.l5), { inspections: 0, repairs: 0, deposits: 0 });
});

await check('sending an item to maintenance needs the maintenance key; the inspection alone does not (BW-MO-2)', async () => {
  const roles = (await q(`select r.key from app_workspace_member_roles mr join app_workspace_roles r on r.id = mr.role_id
    join app_workspace_members m on m.id = mr.member_id where m.user_id = $1`, [U.boss])).map((r) => r.key);
  assert.deepEqual(roles, ['manager']);
  const r = await without('manager', 'pm.maintenance.manage', async () => refusal(U.boss, 'app_pm_move_out', { lease_id: S.l6, request_key: 'mo-6a',
    end: { kind: 'terminate', ended_on: day(0), reason: 'x' }, keys: { returned: true }, inspection: await inspection() }));
  assert.equal(r, 'permission_required');
  assert.equal((await leaseRow(S.l6)).status, 'active');
  const ok = await without('manager', 'pm.maintenance.manage', async () => call(U.boss, 'app_pm_move_out', { lease_id: S.l6, request_key: 'mo-6b',
    end: { kind: 'terminate', ended_on: day(0), reason: 'x' }, keys: { returned: true }, inspection: { ...(await inspection()), repairs: [] } }));
  assert.equal(ok.next, null); assert.deepEqual(ok.repairs, {});
});

await check('money: hidden without the rent view, and no deposit step while rent is off (RV-MO-2)', async () => {
  const hidden = await without('manager', 'pm.rent.view', () => call(U.boss, 'app_pm_move_out_options', S.l4));
  assert.equal(hidden.deposit.held, null); assert.equal(hidden.can.deposit, false);
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: false });
  try {
    const off = await call(U.boss, 'app_pm_move_out_options', S.l4);
    assert.equal(off.deposit.money_on, false); assert.equal(off.deposit.held, null); assert.equal(off.can.deposit, false);
  } finally { await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' }); }
});

await check('a lease that does not exist or cannot be seen is not found', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_move_out', { lease_id: uuid(9999), request_key: 'mo-x' }), 'lease_not_found');
  assert.equal(await refusal(U.boss, 'app_pm_move_out_options', uuid(9999)), 'lease_not_found');
});

await check('no request key is refused', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_move_out', { lease_id: S.l1 }), 'request_key');
});

console.log(`${passed} checks passed`);
