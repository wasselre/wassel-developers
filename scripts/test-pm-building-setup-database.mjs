// Local PGlite checks for «مبنى جديد» in one save (migration *_pm_building_setup.sql, pm-buildings, 8 Dec 2026):
// app_pm_building_setup adds the owner (with an IBAN), the building, its units with shares and asking rents and the
// management agreement in one transaction, through the same public actions and keys as each part on its own; an
// approver activates it in the same save; any refusal undoes all of it; a repeat answers once. Synthetic data only.
// Run with: node scripts/test-pm-building-setup-database.mjs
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
await load('_pm_unit_page_asking_rent.sql');
await load('_pm_unit_page_asking_approval.sql');
await load('_pm_ejar_connector_fields.sql');
await load('_pm_building_setup.sql');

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
const S = {};



const count = async (table) => Number(await scalar(`select count(*) from ${table}`));
const counts = async () => ({ parties: await count('app_pm_parties'), buildings: await count('app_pm_buildings'), units: await count('app_pm_units'),
  owners: await count('app_pm_ownership'), agreements: await count('app_pm_agreements'), ibans: await count('app_pm_ejar_ibans') });
const TERMS = { fee_basis: 'percent_of_collected', fee_percent: '7', vat_percent: '15', can_collect_rent: true, can_sign_leases: true };
let n = 0;
const payload = (over = {}) => {
  n += 1;
  return {
    request_key: `setup-key-${n}-abcdef`,
    owner: { name_en: `Setup Owner ${n}`, phone: `05445${String(10000 + n).slice(-5)}`, id_type: 'national_id', id_number: `10${String(1000000 + n)}`,
      iban: { iban_number: `SA${String(n).padStart(22, '0')}`, alias_name: `Setup Owner ${n}` } },
    building: { name_en: `Setup Tower ${n}`, city: 'Riyadh', district: `District ${n}`, manager_user_id: U.mgr1 },
    units: [{ label: `S${n}-101`, unit_number: '101', share: '' }, { label: `S${n}-102`, unit_number: '102', share: '50', asking_rent: '60000' }],
    agreement: { number: `MA-SET-${n}`, starts_on: today, terms: TERMS, approve: true },
    ...over,
  };
};

await check('an approver adds owner, IBAN, building, units with shares and an asking rent, and an active agreement in one save', async () => {
  const before = await counts();
  const res = await call(U.boss, 'app_pm_building_setup', payload());
  assert.equal(res.ok, true); assert.equal(res.agreement_status, 'active'); assert.equal(res.units.length, 2);
  const after = await counts();
  assert.deepEqual({ p: after.parties - before.parties, b: after.buildings - before.buildings, u: after.units - before.units,
    o: after.owners - before.owners, a: after.agreements - before.agreements, i: after.ibans - before.ibans }, { p: 1, b: 1, u: 2, o: 2, a: 1, i: 1 });
  const shares = (await q('select share from app_pm_ownership where party_id = $1 order by share', [res.owner_party_id])).map((r) => Number(r.share));
  assert.deepEqual(shares, [50, 100], 'empty share is 100%');
  const units = await q('select building_id, asking_rent from app_pm_units where id = any($1) order by label', [res.units.map((u) => u.id)]);
  assert.ok(units.every((u) => u.building_id === res.building_id));
  assert.deepEqual(units.map((u) => u.asking_rent === null ? null : Number(u.asking_rent)), [null, 60000]);
  const a = (await q('select status, approved_by, owner_party_id from app_pm_agreements where id = $1', [res.agreement_id]))[0];
  assert.equal(a.status, 'active'); assert.equal(a.approved_by, U.boss); assert.equal(a.owner_party_id, res.owner_party_id);
  assert.equal(Number(await scalar(`select count(*) from app_pm_agreement_terms where agreement_id = $1 and status = 'approved'`, [res.agreement_id])), 1);
  S.first = { payload: null, res };
});

await check('a repeat with the same request key answers the first save and adds nothing', async () => {
  const body = payload();
  const first = await call(U.boss, 'app_pm_building_setup', body);
  const before = await counts();
  const again = await call(U.boss, 'app_pm_building_setup', body);
  assert.equal(again.repeated, true); assert.equal(again.building_id, first.building_id);
  assert.deepEqual(await counts(), before);
});

await check('without approve the agreement stays a draft with draft terms', async () => {
  const body = payload(); body.agreement.approve = false;
  const res = await call(U.boss, 'app_pm_building_setup', body);
  assert.equal(res.agreement_status, 'draft');
  assert.equal(await scalar('select status from app_pm_agreements where id = $1', [res.agreement_id]), 'draft');
});

/** A refused save leaves nothing behind. */
const refusedWhole = async (user, body, expected) => {
  const before = await counts();
  const why = await refusal(user, 'app_pm_building_setup', body);
  assert.ok(why, 'refused');
  if (expected) assert.equal(why, expected);
  assert.deepEqual(await counts(), before, 'nothing kept');
  return why;
};

await check('approving needs pm.agreements.approve: refused whole without it, and saved as a draft when not asked', async () => {
  await without('manager', 'pm.agreements.approve', async () => {
    await refusedWhole(U.boss, payload());
    const body = payload(); body.agreement.approve = false;
    assert.equal((await call(U.boss, 'app_pm_building_setup', body)).agreement_status, 'draft');
  });
});

await check('each part keeps its own key: asking rent, IBAN (identity), shares, agreement, new owner, building', async () => {
  for (const key of ['pm.properties.asking_rent_manage', 'pm.parties.identity', 'pm.ownership.manage', 'pm.agreements.manage', 'pm.parties.manage', 'pm.properties.manage']) {
    await without('manager', key, async () => { await refusedWhole(U.boss, payload()); });
  }
  // Without the asking rent the same person still saves when no row asks for one.
  await without('manager', 'pm.properties.asking_rent_manage', async () => {
    const body = payload(); body.units = body.units.map(({ asking_rent, ...u }) => u);
    assert.equal((await call(U.boss, 'app_pm_building_setup', body)).ok, true);
  });
});

await check('someone outside property management is refused', async () => {
  await refusedWhole(U.none, payload());
});

await check('a share above 100 or below 0 is refused whole', async () => {
  for (const share of ['101', '-1']) {
    const body = payload(); body.units[0].share = share;
    await refusedWhole(U.boss, body, 'ownership_share');
  }
});

await check('an agreement or shares need the owner', async () => {
  const body = payload(); delete body.owner; body.units = body.units.map(({ share, ...u }) => u);
  await refusedWhole(U.boss, body, 'setup_owner');
  const shares = payload(); delete shares.owner; delete shares.agreement;
  await refusedWhole(U.boss, shares, 'setup_owner');
});

await check('a building alone, as the old form saved it, still works', async () => {
  const res = await call(U.boss, 'app_pm_building_setup', { request_key: 'setup-building-only', building: { name_en: 'Alone Tower', manager_user_id: U.mgr1 }, units: [] });
  assert.equal(res.ok, true); assert.equal(res.units.length, 0); assert.equal(res.agreement_id, undefined);
});

await check('a likely duplicate building asks for the reason, and saves with one', async () => {
  const body = payload(); body.building = { name_en: 'Alone Tower', manager_user_id: U.mgr1 };
  await refusedWhole(U.boss, body, 'possible_duplicate');
  body.building.duplicate_reason = 'A second tower with the same name';
  assert.equal((await call(U.boss, 'app_pm_building_setup', body)).ok, true);
});

await check('an existing owner is picked by id; a bad IBAN or asking rent is refused whole', async () => {
  const owner = S.first.res.owner_party_id;
  const body = payload(); body.owner = { party_id: owner };
  assert.equal((await call(U.boss, 'app_pm_building_setup', body)).owner_party_id, owner);
  const bad = payload(); bad.owner.iban.iban_number = 'SA12';
  await refusedWhole(U.boss, bad, 'iban_format');
  const units = payload(); units.units[0].asking_rent = '-5';
  await refusedWhole(U.boss, units, 'asking_rent_invalid');
});

await check('two rows with the same name or number are refused before anything is saved, naming both rows', async () => {
  const body = payload(); body.units[1].label = body.units[0].label.toLowerCase() + ' ';
  const why = await refusedWhole(U.boss, body, 'setup_unit_repeat');
  assert.equal(why, 'setup_unit_repeat');
  const num = payload(); num.units[1].unit_number = ' 101';
  await refusedWhole(U.boss, num, 'setup_unit_repeat');
  const msg = await (async () => { try { await call(U.boss, 'app_pm_building_setup', num); } catch (e) { return e.message; } })();
  assert.match(msg, /Units 1 and 2/);
});

await check('a request key longer than 70 characters is refused, so no two saves share a part\'s key', async () => {
  const body = payload(); body.request_key = 'k'.repeat(71);
  await refusedWhole(U.boss, body, 'request_key');
});

await check('a developer\'s unit joins the grid; a share of 0 records no ownership and keeps it out of the agreement', async () => {
  const INV = uuid(931);
  await db.exec(`SET session_replication_role = replica`);
  await db.query(`INSERT INTO records(id, model_id, data) SELECT $1, id, $2 FROM models WHERE name = 'units'`, [INV, JSON.stringify({ unit_code: 'INV-1', unit_number: '1', unit_status: 'sold' })]);
  await db.exec(`SET session_replication_role = origin`);
  const body = payload(); body.units = [{ inventory_unit_id: INV, share: '0' }, { label: `Own-${n}`, unit_number: '9' }];
  const res = await call(U.boss, 'app_pm_building_setup', body);
  assert.equal(res.agreement_status, 'active');
  const inv = await scalar('select id from app_pm_units where inventory_unit_id = $1', [INV]);
  assert.equal(await scalar('select building_id from app_pm_units where id = $1', [inv]), res.building_id);
  assert.equal(Number(await scalar('select count(*) from app_pm_ownership where pm_unit_id = $1', [inv])), 0, 'share 0: no ownership');
  const covered = (await q('select pm_unit_id from app_pm_agreement_units where agreement_id = $1', [res.agreement_id])).map((r) => r.pm_unit_id);
  assert.equal(covered.includes(inv), false, 'share 0: not in the agreement'); assert.equal(covered.length, 1);
  const twice = payload(); twice.units = [{ inventory_unit_id: uuid(932) }, { inventory_unit_id: uuid(932) }];
  await refusedWhole(U.boss, twice, 'setup_unit_repeat');
  const none = payload(); none.units = [{ label: `Zero-${n}`, share: '0' }];
  await refusedWhole(U.boss, none, 'setup_agreement_units');
});

await check('the building\'s Ejar details are saved with it, and a bad one is refused whole', async () => {
  const body = payload(); body.ejar = { deed_type: 'electronic_title_deed', deed_number: '310112233445', na_building_number: '1234', na_postal_code: '12345', na_additional_number: '5678', ejar_property_type: 'building' };
  const res = await call(U.boss, 'app_pm_building_setup', body);
  const b = (await q('select deed_number, na_postal_code, ejar_property_type from app_pm_buildings where id = $1', [res.building_id]))[0];
  assert.deepEqual(b, { deed_number: '310112233445', na_postal_code: '12345', ejar_property_type: 'building' });
  const bad = payload(); bad.ejar = { manager_user_id: U.boss };
  await refusedWhole(U.boss, bad, 'ejar_field');
});

console.log(`${passed} checks passed`);
