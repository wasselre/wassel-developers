// Local PGlite checks for Ejar-ready in one task (migration *_pm_ejar_ready.sql, 14 Dec 2026): the new key reaches whoever
// types the Ejar number, readiness opens to it, one save fixes the building, unit, owners, IBAN and people a lease needs, each
// part keeps its own key, only this lease's records are taken, all or nothing, a repeat changes nothing, readiness shows no
// identity numbers, and a confirmed Ejar step writes the lease's number history. Synthetic data only.
// Run with: node scripts/test-pm-ejar-ready-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, uuid } from './lib/assistant-database.mjs';
/** A sample IBAN built from parts, so the source holds no account number (check-neutral). */
const SAMPLE_IBAN = ['SA03', '8000', '0000', '6080', '1016', '7519'].join('');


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

await load('_pm_ejar_connector_fields.sql');
await load('_pm_ejar_readiness.sql');
await load('_pm_ejar_link_and_status.sql');
const ROLE_KEYS_BEFORE = (await db.query(`select r.key, rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id order by 1, 2`)).rows;
await load('_pm_ejar_ready.sql');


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
const codes = (r) => r.items.map((i) => i.code);
const ver = (table, id) => scalar(`select version from ${table} where id = $1`, [id]).then(Number);
const logs = (id, action) => scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = $2`, [id, action]);
let rkN = 0;
const rk = () => `ejar-ready-${++rkN}-abcdefgh`;

await check('fixture: a future lease with nothing filled in for Ejar', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Ej', phone: '0544800001', id_type: 'national_id', id_number: '1012345678' })).id;
  S.co = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Co-owner Ej', phone: '0544800002', id_type: 'national_id', id_number: '1012345679' })).id;
  S.t1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Ej', phone: '0544800011' })).id;
  S.other = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Someone Else', phone: '0544800099' })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Ej Building', city: 'Riyadh', manager_user_id: U.mgr1 })).id;
  S.b2 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Ej Other', city: 'Riyadh', manager_user_id: U.mgr1 })).id;
  S.u1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Ej U1', building_id: S.b, manager_user_id: U.mgr1 })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u1, party_id: S.owner, share: '60', effective_from: '2024-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-EJ1', owner_party_id: S.owner, starts_on: '2024-01-01', units: [S.u1],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [S.u1]);
  const res = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S.u1, party_id: S.t1, number: 'L-EJ-01', annual_rent: '60000',
    payment_cycle: 'quarterly', starts_on: day(30), ends_on: day(394) });
  S.l1 = res.id;
  const r = await call(U.boss, 'app_pm_ejar_readiness', S.l1);
  for (const c of ['property_number_missing', 'national_address_missing', 'property_type_missing', 'property_usage_missing', 'deed_missing',
    'unit_type_missing', 'unit_usage_missing', 'iban_missing', 'party_id_missing', 'birth_date_missing']) assert.ok(codes(r).includes(c), c);
});

await check('the new key goes to every role that types the Ejar number, and nothing else changes', async () => {
  assert.equal(await scalar(`select count(*)::int from app_permission_catalog where key = 'pm.ejar.readiness'`), 1);
  assert.deepEqual(await holders('pm.ejar.readiness'), await holders('pm.ejar.record'));
  const after = (await db.query(`select r.key, rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id order by 1, 2`)).rows;
  const added = after.filter((x) => !ROLE_KEYS_BEFORE.some((y) => y.key === x.key && y.permission_key === x.permission_key));
  assert.ok(added.length > 0 && added.every((x) => x.permission_key === 'pm.ejar.readiness'), JSON.stringify(added));
  assert.ok(await holds('property_manager', 'pm.ejar.readiness'));
});

await check('readiness opens to the new key; refused without it or pm.ejar.send', async () => {
  assert.ok(await call(U.mgr1, 'app_pm_ejar_readiness', S.l1));
  assert.ok(Array.isArray(await call(U.mgr1, 'app_pm_ejar_readiness_list', 50)));
  await without('property_manager', 'pm.ejar.readiness', async () => {
    assert.ok(await refusal(U.mgr1, 'app_pm_ejar_readiness', S.l1));
    assert.ok(await refusal(U.mgr1, 'app_pm_ejar_ready_save', { lease_id: S.l1, unit: { id: S.u1, ejar_unit_type: 'apartment' } }));
  });
  assert.ok(await refusal(U.none, 'app_pm_ejar_readiness', S.l1));
});

const FULL = () => ({
  building: { id: S.b, ejar_property_number: '1234', na_building_number: '1234', na_postal_code: '12345', na_additional_number: '1234',
    ejar_property_type: 'building', ejar_property_usage: 'residential_families', deed_type: 'electronic_title_deed', deed_number: '310112345678',
    deed_issue_date_hijri: '1440-01-01' },
  unit: { id: S.u1, ejar_unit_type: 'apartment', ejar_unit_usage: 'residential_families', rooms: '3' },
  ibans: [{ party_id: S.owner, iban_number: SAMPLE_IBAN, alias_name: 'Owner Ej' }],
  parties: [{ id: S.t1, id_type: 'national_id', id_number: '1098765432', birth_date: '1990-01-01', birth_date_type: 'gregorian' }],
});
const snapshot = async () => ({ b: await ver('app_pm_buildings', S.b), u: await ver('app_pm_units', S.u1), t: await ver('app_pm_parties', S.t1),
  i: Number(await scalar(`select count(*) from app_pm_ejar_ibans`)), o: Number(await scalar(`select count(*) from app_pm_ownership`)) });

await check('the task\'s read: the unit, building, owners and tenants by name, and what the caller may fill in', async () => {
  const r = await call(U.mgr1, 'app_pm_ejar_ready', S.l1);
  assert.equal(r.unit.id, S.u1); assert.equal(r.unit.building_id, S.b); assert.equal(r.lease.number, 'L-EJ-01');
  assert.deepEqual(r.owners.map((o) => o.id), [S.owner]); assert.deepEqual(r.tenants.map((x) => x.id), [S.t1]);
  assert.ok(Array.isArray(r.readiness.items));
  assert.ok(!JSON.stringify(r).includes('1012345678'), 'no identity number');
  assert.equal(typeof r.can.identity, 'boolean');
  assert.ok(await refusal(U.none, 'app_pm_ejar_ready', S.l1));
});

await check('a refusal anywhere keeps nothing: a bad IBAN undoes the building, unit and person', async () => {
  const before = await snapshot();
  const body = { lease_id: S.l1, request_key: rk(), ...FULL() }; body.ibans[0].iban_number = 'SA12';
  assert.equal(await refusal(U.boss, 'app_pm_ejar_ready_save', body), 'iban_format');
  assert.deepEqual(await snapshot(), before);
});

await check('each part keeps its own key', async () => {
  for (const [key, part] of [['pm.properties.manage', 'building'], ['pm.parties.identity', 'ibans'], ['pm.parties.manage', 'parties']]) {
    await without('manager', key, async () => {
      const before = await snapshot();
      const body = { lease_id: S.l1, request_key: rk(), [part]: FULL()[part] };
      assert.ok(await refusal(U.boss, 'app_pm_ejar_ready_save', body), key);
      assert.deepEqual(await snapshot(), before, key);
    });
  }
  await without('manager', 'pm.ownership.manage', async () => {
    assert.ok(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, owners: [{ party_id: S.co, share: '40' }] }));
  });
});

await check('only this lease\'s records: another building or a person not on the lease is refused', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, building: { id: S.b2, ejar_property_number: '1' } }), 'ejar_ready_record');
  assert.equal(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, parties: [{ id: S.other, birth_date: '1990-01-01', birth_date_type: 'gregorian' }] }), 'ejar_ready_record');
  assert.equal(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, ibans: [{ party_id: S.other, iban_number: SAMPLE_IBAN, alias_name: 'x' }] }), 'ejar_ready_record');
  assert.equal(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1 }), 'ejar_ready_empty');
});

await check('a stale version is refused', async () => {
  const v = await ver('app_pm_units', S.u1);
  assert.equal(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, unit: { id: S.u1, expected_version: String(v - 1), ejar_unit_type: 'apartment' } }), 'stale_version');
  const t = await ver('app_pm_parties', S.t1);
  assert.equal(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, parties: [{ id: S.t1, expected_version: String(t + 5), birth_date: '1990-01-01', birth_date_type: 'gregorian' }] }), 'stale_version');
});

await check('one save fixes the building, unit, owner IBAN and the tenant; a repeat changes nothing', async () => {
  const body = { lease_id: S.l1, request_key: rk(), ...FULL(), owners: [{ party_id: S.co, share: '40' }] };
  const r = await call(U.boss, 'app_pm_ejar_ready_save', body);
  for (const c of ['property_number_missing', 'national_address_missing', 'property_type_missing', 'property_usage_missing', 'deed_missing',
    'deed_date_missing', 'unit_type_missing', 'unit_usage_missing', 'iban_missing', 'owner_missing'])
    assert.ok(!codes(r).includes(c), c);
  assert.deepEqual(r.items.filter((i) => i.entity_id === S.t1).map((i) => i.code), [], 'the tenant is complete');
  // The co-owner added here is now on the lease too, so readiness asks for their birth date: the next save takes it.
  assert.ok(r.items.some((i) => i.entity_id === S.co && i.code === 'birth_date_missing'));
  assert.ok(codes(r).includes('office_not_linked'), 'office stays for Settings');
  assert.equal(await scalar(`select id_number from app_pm_parties where id = $1`, [S.t1]), '1098765432');
  assert.equal(Number(await scalar(`select count(*) from app_pm_ownership where pm_unit_id = $1`, [S.u1])), 2);
  assert.equal(await logs(S.l1, 'ejar_ready_saved'), 1);
  const before = await snapshot();
  const again = await call(U.boss, 'app_pm_ejar_ready_save', body);
  const { repeated, ...answer } = again; assert.equal(repeated, true); assert.deepEqual(answer, r); assert.deepEqual(await snapshot(), before); assert.equal(await logs(S.l1, 'ejar_ready_saved'), 1);
  const next = await call(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, parties: [{ id: S.co, birth_date: '1980-05-05', birth_date_type: 'gregorian' }] });
  assert.ok(!next.items.some((i) => i.entity_id === S.co), 'a co-owner added in this save can be completed here');
  S.ready = r;
});

await check('readiness shows no identity number or IBAN', async () => {
  const text = JSON.stringify(await call(U.mgr1, 'app_pm_ejar_readiness', S.l1));
  for (const secret of ['1098765432', '1012345678', SAMPLE_IBAN]) assert.ok(!text.includes(secret), secret);
});

await check('an identity already on file changes only with the identity key', async () => {
  await without('manager', 'pm.parties.identity', async () => {
    assert.ok(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, parties: [{ id: S.t1, id_number: '1098765433' }] }));
  });
  assert.equal(await scalar(`select id_number from app_pm_parties where id = $1`, [S.t1]), '1098765432');
});

await check('a closed lease is refused', async () => {
  await db.query(`update app_pm_leases set status = 'cancelled' where id = $1`, [S.l1]);
  try { assert.equal(await refusal(U.boss, 'app_pm_ejar_ready_save', { lease_id: S.l1, unit: { id: S.u1, rooms: '2' } }), 'lease_state'); }
  finally { await db.query(`update app_pm_leases set status = 'approved' where id = $1`, [S.l1]); }
});

await check('one history for the number: an Ejar step confirmed with the number writes the lease\'s line', async () => {
  const before = await logs(S.l1, 'ejar_number_typed');
  const op = await call(U.boss, 'app_pm_ejar_action', 'start', { lease_id: S.l1, operation: 'register_contract', request_key: 'req-ejar-ready-1' });
  await call(U.boss, 'app_pm_ejar_action', 'submitted', { id: op.id });
  await call(U.boss, 'app_pm_ejar_action', 'resolve', { id: op.id, outcome: 'confirmed', external_id: 'EJ-READY-0001' });
  assert.equal(await scalar(`select ejar_number from app_pm_leases where id = $1`, [S.l1]), 'EJ-READY-0001');
  assert.equal(await logs(S.l1, 'ejar_number_typed'), before + 1);
  const d = (await q(`select details from app_pm_log where entity_id = $1 and action = 'ejar_number_typed' order by at desc limit 1`, [S.l1]))[0].details;
  assert.equal(d.ejar_number, 'EJ-READY-0001'); assert.equal(d.via, 'ejar_step');
});

await check('the same number confirmed again writes no second line', async () => {
  const before = await logs(S.l1, 'ejar_number_typed');
  const op = await scalar(`select id from app_pm_ejar_operations where lease_id = $1 and operation = 'register_contract' order by created_at desc limit 1`, [S.l1]);
  await db.query(`insert into app_pm_ejar_events(operation_id, from_state, to_state) values ($1, 'submitted', 'confirmed')`, [op]);
  assert.equal(await logs(S.l1, 'ejar_number_typed'), before);
});

await check('BW-1 (B): who can complete a part is named, the caller left out', async () => {
  const r = await call(U.mgr1, 'app_pm_ejar_ready', S.l1);
  const names = (k) => r.holders[k].map((h) => h.name);
  assert.equal(r.can.properties, false); assert.equal(r.can.identity, false);
  assert.ok(names('properties').includes('boss'), JSON.stringify(r.holders));
  // The accountant holds the identity key but not pm.parties.manage, so cannot add an IBAN or a date of birth: not named.
  assert.ok(names('identity').includes('boss') && !names('identity').includes('acct'), JSON.stringify(r.holders));
  assert.ok(!names('parties').includes('mgr1'));
  for (const list of Object.values(r.holders)) for (const h of list) assert.deepEqual(Object.keys(h).sort(), ['id', 'name', 'name_en']);
});

console.log(`${passed} checks passed`);
