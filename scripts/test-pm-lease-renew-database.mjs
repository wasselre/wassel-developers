// Local PGlite checks for renewing a lease in one task (migration *_pm_lease_renew.sql, 8 Dec 2026): the options and their
// blockers, the renewal for the same tenant and unit starting the day after, the deposit not collected again and settled only
// when the tenant finally leaves, the rent rule, approval in the same save, the permission, and a repeat with the same key.
// Synthetic data only. Run with: node scripts/test-pm-lease-renew-database.mjs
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
await load('_pm_lease_renew.sql');
await load('_pm_early_end_dues.sql');
// Roles as they were before the owner's 14 Dec decision, to show what the seed changes.
const ROLE_KEYS_BEFORE = (await db.query(`select r.key, rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id order by 1, 2`)).rows;
await load('_pm_asking_rent_property_manager.sql');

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
const unitLeases = (unit) => scalar(`select count(*)::int from app_pm_leases where pm_unit_id = $1 and status <> 'cancelled'`, [unit]);
const leaseOf = (id) => q('select * from app_pm_leases where id = $1', [id]).then((r) => r[0]);
const termsOf = (id) => q('select v.* from app_pm_lease_versions v join app_pm_leases l on l.current_version_id = v.id where l.id = $1', [id]).then((r) => r[0]);

await check('fixture: approved running leases with a deposit, rent on', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Rn', phone: '0544900001' })).id;
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) S['t' + n] = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Rn ' + n, phone: '054490001' + n })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Rn Building', city: 'Jeddah', manager_user_id: U.mgr1 })).id;
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) S['u' + n] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Rn U' + n, building_id: S.b, manager_user_id: U.mgr1 })).id;
  const units = [S.u1, S.u2, S.u3, S.u4, S.u5, S.u6, S.u7, S.u8];
  for (const unit of units) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2024-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-RN1', owner_party_id: S.owner, starts_on: '2024-01-01', units,
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [units]);
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' });
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const res = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S['u' + n], party_id: S['t' + n], number: 'L-RN-0' + n,
      annual_rent: '60000', payment_cycle: 'quarterly', deposit: '5000', starts_on: day(-300), ends_on: day(64) });
    assert.equal(res.status, 'approved');
    S['l' + n] = res.id;
  }
});

await check('the permission goes to every role that could create a lease, and to nobody else', async () => {
  assert.deepEqual(await holders('pm.leases.renew'), await holders('pm.leasing.create_lease'));
  assert.equal(await scalar(`select count(*)::int from app_permission_catalog where key = 'pm.leases.renew'`), 1);
});

await check('options: what the form starts from; no access without the lease view', async () => {
  const o = await call(U.boss, 'app_pm_lease_renew_options', S.l1);
  assert.equal(o.blocker, null); assert.equal(o.starts_on, day(65)); assert.equal(o.lease.term_months, 12);
  assert.equal(Number(o.lease.annual_rent), 60000); assert.equal(o.lease.payment_cycle, 'quarterly'); assert.equal(o.tenant.id, S.t1);
  assert.equal(o.unit.name, 'Rn U1'); assert.ok('applies' in o.unit.rent_ceiling);
  assert.deepEqual(o.can, { renew: true, approve: true, ejar: true });
  assert.equal(await refusal(U.none, 'app_pm_lease_renew_options', S.l1), 'permission_required');
});

await check('renewing: the same tenant and unit, from the day after, approved in the same save, no deposit collected again', async () => {
  const r = await call(U.boss, 'app_pm_lease_renew', { lease_id: S.l1, request_key: 'rn-1', ends_on: day(429), annual_rent: '60000', payment_cycle: 'monthly' });
  assert.equal(r.status, 'approved'); assert.equal(r.repeated, false); assert.equal(r.renewal_of, 'L-RN-01'); assert.equal(r.starts_on, day(65));
  S.r1 = r.id;
  const n = await leaseOf(S.r1), v = await termsOf(S.r1);
  assert.equal(n.renewal_of, S.l1); assert.equal(n.pm_unit_id, S.u1); assert.equal(n.status, 'approved');
  assert.equal(await scalar('select app_private.pm_tenant_of($1)', [S.r1]), S.t1);
  assert.equal(Number(v.deposit), 0); assert.equal(v.payment_cycle, 'monthly'); assert.equal(Number(v.annual_rent), 60000);
  assert.equal(await scalar(`select count(*)::int from app_pm_dues where lease_id = $1 and kind = 'deposit'`, [S.r1]), 0);
  assert.ok(await scalar(`select count(*)::int from app_pm_dues where lease_id = $1 and kind = 'rent'`, [S.r1]) > 0);
  assert.equal(await history(S.l1, 'renewal_created'), 1); assert.equal(await history(S.r1, 'renewal_of'), 1);
});

await check('a repeat with the same key creates nothing; another renewal is refused and the options say why', async () => {
  const before = await unitLeases(S.u1);
  const again = await call(U.boss, 'app_pm_lease_renew', { lease_id: S.l1, request_key: 'rn-1', ends_on: day(429), annual_rent: '60000' });
  assert.equal(again.repeated, true); assert.equal(again.id, S.r1);
  assert.equal(await refusal(U.boss, 'app_pm_lease_renew', { lease_id: S.l1, request_key: 'rn-1b', ends_on: day(429), annual_rent: '60000' }), 'lease_renewed');
  assert.equal(await unitLeases(S.u1), before);
  const o = await call(U.boss, 'app_pm_lease_renew_options', S.l1);
  assert.equal(o.blocker.code, 'lease_renewed'); assert.equal(o.blocker.lease_id, S.r1);
});

await check('without pm.leases.renew the renewal is refused; without approval it waits for approval', async () => {
  await without('manager', 'pm.leases.renew', async () => {
    assert.equal(await refusal(U.boss, 'app_pm_lease_renew', { lease_id: S.l2, request_key: 'rn-2x', ends_on: day(429), annual_rent: '60000' }), 'permission_required');
    assert.equal((await call(U.boss, 'app_pm_lease_renew_options', S.l2)).can.renew, false);
  });
  await without('manager', 'pm.leases.approve', async () => {
    const r = await call(U.boss, 'app_pm_lease_renew', { lease_id: S.l2, request_key: 'rn-2', ends_on: day(429), annual_rent: '60000' });
    assert.equal(r.status, 'submitted'); S.r2 = r.id;
    assert.equal((await leaseOf(S.r2)).status, 'draft');
  });
  // A lease being prepared on the unit already is the renewal: renewing again is refused.
  assert.equal(await refusal(U.boss, 'app_pm_lease_renew', { lease_id: S.l2, request_key: 'rn-2b', ends_on: day(429), annual_rent: '60000' }), 'lease_renewed');
});

await check('the rent rule: refuse mode leaves a higher rent waiting for approval, and says why', async () => {
  await call(U.boss, 'app_pm_rent_ceiling_save', { mode: 'refuse', scope: 'all', expected: { mode: 'warn', scope: 'riyadh' } });
  try {
    const r = await call(U.boss, 'app_pm_lease_renew', { lease_id: S.l3, request_key: 'rn-3', ends_on: day(429), annual_rent: '66000' });
    assert.equal(r.status, 'submitted'); assert.equal(r.not_approved, 'rent_above_ceiling');
    const same = await call(U.boss, 'app_pm_lease_renew', { lease_id: S.l4, request_key: 'rn-4', ends_on: day(429), annual_rent: '60000' });
    assert.equal(same.status, 'approved');
  } finally {
    await call(U.boss, 'app_pm_rent_ceiling_save', { mode: 'warn', scope: 'riyadh', expected: { mode: 'refuse', scope: 'all' } });
  }
});

await check('the fields: the end after the start, a valid rent, a valid Ejar number', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_lease_renew', { lease_id: S.l6, request_key: 'rn-6a', ends_on: day(60), annual_rent: '60000' }), 'date_order');
  assert.equal(await refusal(U.boss, 'app_pm_lease_renew', { lease_id: S.l6, request_key: 'rn-6b', ends_on: day(429), annual_rent: '0' }), 'lease_rent');
  assert.equal(await refusal(U.boss, 'app_pm_lease_renew', { lease_id: S.l6, request_key: 'rn-6c', ends_on: day(429), annual_rent: '60000', ejar_number: 'x' }), 'ejar_number');
  assert.equal(await refusal(U.boss, 'app_pm_lease_renew', { lease_id: S.l6, request_key: '' , ends_on: day(429), annual_rent: '60000' }), 'request_key');
  assert.equal(await unitLeases(S.u6), 1);
});

await check('the renewal starts on or after its first day, with its own Ejar number, and is then moved in: no scheduler', async () => {
  // l5's term ended yesterday; the tenant is still in and has a deposit of 5000 held (an opening carried over).
  await db.query(`update app_pm_leases set status = 'active', ends_on = $2, moved_in_at = now() - interval '300 days' where id = $1`, [S.l5, day(-1)]);
  await db.query(`update app_pm_lease_versions set ends_on = $2 where id = (select current_version_id from app_pm_leases where id = $1)`, [S.l5, day(-1)]);
  await db.query(`insert into app_pm_openings(workspace_id, kind, lease_id, amount, as_of, status) values ((select workspace_id from app_pm_leases where id = $1), 'deposit', $1, 5000, $2, 'signed_off')`, [S.l5, day(-300)]);
  await ejar(S.l5, 5);
  const r = await call(U.boss, 'app_pm_lease_renew', { lease_id: S.l5, request_key: 'rn-5', ends_on: day(364), annual_rent: '60000' });
  assert.equal(r.status, 'approved'); assert.equal(r.starts_on, day(0));
  S.r5 = r.id;
  // A renewal is its own Ejar contract: it never takes the earlier number, and it does not start without its own.
  assert.equal((await leaseOf(S.r5)).ejar_number, null);
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.r5 }), 'ejar_number_required');
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: S.r5, ejar_number: 'EJ-IN-50000' }), 'ejar_duplicate');
  await ejar(S.r5, 55);
  // A renewal starting later is not started before its first day, even inside the 30 days a lease may start early.
  await db.query(`update app_pm_leases set starts_on = $2 where id = $1`, [S.r1, day(10)]);
  await ejar(S.r1, 11);
  assert.equal(await refusal(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.r1 }), 'renewal_not_started');
  // Started on its first day: moved in at once, the earlier lease continued by it and ended on its last day; no inspection.
  await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.r5 });
  const renewal = await leaseOf(S.r5), earlier = await leaseOf(S.l5);
  assert.equal(renewal.status, 'active'); assert.ok(renewal.moved_in_at);
  assert.equal(earlier.continued_by, S.r5); assert.equal(earlier.status, 'ended'); assert.ok(earlier.moved_out_at);
  assert.equal(await inspections(S.r5), 0);
  assert.equal(await history(S.r5, 'moved_in_by_renewal'), 1);
  // No move-out inspection on the earlier lease: the tenant is still in under the renewal (BW-RN-1).
  assert.equal(await refusal(U.boss, 'app_pm_inspection_action', 'start', { pm_unit_id: earlier.pm_unit_id, kind: 'move_out', lease_id: S.l5 }), 'lease_continued');
  // The lease page links the two.
  assert.equal((await call(U.boss, 'app_pm_lease', S.l5)).renewal.number, renewal.number);
  assert.equal((await call(U.boss, 'app_pm_lease', S.r5)).renewal_of.number, earlier.number);
});

await check('the deposit stays with the stay: settled from the last lease when the tenant finally leaves, on the lease that holds it', async () => {
  // While the tenant is in under the renewal, the earlier lease's deposit is not settled.
  assert.equal(await refusal(U.boss, 'app_pm_deposit_action', 'propose', { lease_id: S.l5 }), 'deposit_with_renewal');
  // The renewal's options read the deposit held for the stay.
  assert.equal(Number((await call(U.boss, 'app_pm_lease_renew_options', S.r5)).deposit_held), 5000);
  // The tenant leaves at the end of the renewal: the move-out on it shows the whole deposit and proposes it.
  await db.query(`update app_pm_leases set status = 'ended', moved_out_at = now() where id = $1`, [S.r5]);
  assert.equal(Number((await call(U.boss, 'app_pm_move_out_options', S.r5)).deposit.held), 5000);
  const d = await call(U.boss, 'app_pm_deposit_action', 'propose', { lease_id: S.r5 });
  assert.equal(Number(d.held), 5000);
  assert.equal(await scalar('select lease_id from app_pm_deposit_settlements where id = $1', [d.id]), S.l5);
  assert.equal(await refusal(U.boss, 'app_pm_deposit_action', 'propose', { lease_id: S.r5 }), 'deposit_open');
  // The renewal's move-out sees that proposal, made on the earlier lease (BW-RN-10).
  assert.equal((await call(U.boss, 'app_pm_move_out_options', S.r5)).deposit.settlement.id, d.id);
});

await check('too late, or a later lease on the unit: not renewed', async () => {
  await db.query(`update app_pm_leases set status = 'ended', ends_on = $2, moved_in_at = now() - interval '400 days', moved_out_at = now() where id = $1`, [S.l6, day(-61)]);
  assert.equal((await call(U.boss, 'app_pm_lease_renew_options', S.l6)).blocker.code, 'renew_too_late');
  assert.equal(await refusal(U.boss, 'app_pm_lease_renew', { lease_id: S.l6, request_key: 'rn-6', ends_on: day(429), annual_rent: '60000' }), 'renew_too_late');
  // A lease whose term ran out more than 60 days ago is too late whatever its status: nothing ends it by itself (BW-RN-3).
  await db.query(`update app_pm_leases set status = 'active', moved_in_at = now() - interval '400 days', ends_on = $2 where id = $1`, [S.l7, day(-61)]);
  assert.equal((await call(U.boss, 'app_pm_lease_renew_options', S.l7)).blocker.code, 'renew_too_late');
  // The same tenant's later lease made through «إنشاء عقد» is a renewal already (BW-RN-6).
  const again = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S.u8, party_id: S.t8, number: 'L-RN-88', annual_rent: '60000',
    payment_cycle: 'quarterly', starts_on: day(65), ends_on: day(429) });
  const b2 = (await call(U.boss, 'app_pm_lease_renew_options', S.l8)).blocker;
  assert.equal(b2.code, 'lease_renewed'); assert.equal(b2.lease_id, again.id);
  // The renewal itself is the later lease of the unit for an earlier lease that is not the one it renews.
  assert.equal((await call(U.boss, 'app_pm_lease_renew_options', S.r1)).blocker, null);
});

await check('the property manager role may set the asking rent; no other role changes (owner, 14 Dec)', async () => {
  const after = await q(`select r.key, rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id order by 1, 2`);
  const was = new Set(ROLE_KEYS_BEFORE.map((x) => x.key + ' ' + x.permission_key));
  const added = after.filter((x) => !was.has(x.key + ' ' + x.permission_key)).map((x) => x.key + ' ' + x.permission_key);
  const pm = await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id where r.key = 'property_manager' and rp.permission_key = 'pm.properties.asking_rent_manage'`);
  assert.ok(pm >= 1, 'property_manager holds the key');
  assert.ok(added.every((x) => x === 'property_manager pm.properties.asking_rent_manage'), 'only the property manager gains it: ' + added.join(', '));
  const roles = await scalar(`select count(*)::int from app_workspace_roles where key = 'property_manager'`);
  assert.equal(added.length, roles > 0 && !was.has('property_manager pm.properties.asking_rent_manage') ? 1 : 0);
});

console.log(passed + ' checks passed');
if (process.exitCode) process.exit(1);
