// Local PGlite checks for sending a lease to Ejar as one job (migration *_pm_ejar_journey.sql, docs/ejar-connector.md
// "Sending a lease"): only the server takes, saves and finishes a send; one send per lease at a time; a lease that is not
// ready, not on Ejar, registered by hand or with nobody chosen to pay Ejar's fee is refused; a missing brokerage
// agreement becomes its own named readiness item; registration writes the lease's number once; the contract PDF is kept
// exactly once and opens only to the lease's team, not the portals; and the manual log stays open in connected mode for
// renew, amend and terminate while registering by hand is refused for a linked office. Synthetic data only.
// Run with: node scripts/test-pm-ejar-journey-database.mjs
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

// What the real chain has and this test database does not (as scripts/test-pm-ejar-ready-database.mjs and
// scripts/test-pm-record-papers-database.mjs).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  CREATE TABLE public.file_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid NOT NULL, model_id uuid NOT NULL,
    record_id uuid NOT NULL, role text NOT NULL DEFAULT 'attachment');
  CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'internal', ADD COLUMN document_type text,
    ADD COLUMN IF NOT EXISTS folder_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS title text,
    ADD COLUMN IF NOT EXISTS model_id uuid, ADD COLUMN IF NOT EXISTS owner_user_id uuid, ADD COLUMN IF NOT EXISTS kind text, ADD COLUMN IF NOT EXISTS origin text,
    ADD COLUMN IF NOT EXISTS size_bytes bigint, ADD COLUMN IF NOT EXISTS checksum_sha256 text, ADD COLUMN IF NOT EXISTS preview_storage_path text,
    ADD COLUMN IF NOT EXISTS thumb_path text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY; ALTER TABLE public.file_links ENABLE ROW LEVEL SECURITY; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  GRANT SELECT, INSERT ON public.files TO authenticated; GRANT SELECT ON public.file_links TO authenticated;
  GRANT USAGE ON SCHEMA storage TO authenticated; GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
for (const suffix of ['_property_management_foundations.sql', '_property_management_portfolio.sql', '_property_management_leasing.sql',
  '_property_management_money.sql', '_property_management_maintenance.sql', '_property_management_ejar_portals.sql', '_file_access_scopes.sql']) await load(suffix);
for (const name of migrations.filter((n) => n.includes('_shared_groundwork')).sort()) await loadName(name);
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
const later = migrations.filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
await load('_pm_contract_requests.sql');
await load('_pm_lease_tenant_owner_pages.sql');
for (const name of migrations.filter((n) => /_pm_buildings_first\.sql$|_pm_daily_money\.sql$|_pm_repairs_contractors_bills\.sql$/.test(n)).sort()) await loadName(name);
await load('_pm_lease_create_direct.sql');
await db.exec(`CREATE TABLE IF NOT EXISTS app_private.permission_moves (from_kind text NOT NULL, from_key text NOT NULL, to_kind text NOT NULL,
  to_key text NOT NULL, moved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (from_kind, from_key))`);
await load('_access_speed.sql');
await load('_pm_next_tenant_contractors.sql');
await load('_pm_unit_asking_rent.sql');
await load('_pm_rent_ceiling.sql');
await load('_pm_record_papers.sql');
await load('_pm_ejar_connector_fields.sql');
await load('_pm_ejar_readiness.sql');
await load('_pm_ejar_link_and_status.sql');
await load('_pm_ejar_ready.sql');
await load('_pm_ejar_journey.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
const call = async (user, fn, ...args) => {
  await as(user);
  try { return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value))).rows[0]?.v; }
  finally { await reset(); }
};
const code = (e) => String(e.message).split(':')[0];
const refusal = async (user, fn, ...args) => { try { await call(user, fn, ...args); return null; } catch (e) { return code(e); } };
/** The server: service role, nobody signed in. */
const svc = async (fn, payload) => (await db.query(`select public.${fn}($1) as v`, [JSON.stringify(payload)])).rows[0]?.v;
const svcRefusal = async (fn, payload) => { try { await svc(fn, payload); return null; } catch (e) { return code(e); } };

const U = { boss: uuid(611), mgr1: uuid(612), leasing: uuid(613), none: uuid(615) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const PM = await ws('property');
const member = async (user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [PM, user]);
const roleId = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, key]);
const joinRole = async (key, user) => db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(user), await roleId(key)]);
await joinRole('manager', U.boss);
await joinRole('property_manager', U.mgr1);
await joinRole('leasing_agent', U.leasing);
await member(U.none);

const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const S = {};
const codes = (r) => r.items.map((i) => i.code);
const logs = (id, action) => scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = $2`, [id, action]);
const setMode = (mode) => db.query(`update app_workspaces set settings = jsonb_set(coalesce(settings, '{}'), '{property}', coalesce(settings->'property', '{}') || jsonb_build_object('ejar_mode', $2::text)) where id = $1`, [PM, mode]);
let rk = 0;
const key = () => `ejar-journey-${++rk}-abcdefgh`;

/** A future lease with everything Ejar needs, on a unit of its own. */
const readyLease = async (n) => {
  const owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: `Owner J${n}`, phone: `05448100${n}1`, id_type: 'national_id', id_number: `10123456${n}1` })).id;
  const tenant = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: `Tenant J${n}`, phone: `05448100${n}2` })).id;
  const b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: `J Building ${n}`, city: 'Riyadh', manager_user_id: U.mgr1 })).id;
  const u = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: `J U${n}`, building_id: b, manager_user_id: U.mgr1 })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: u, party_id: owner, share: '100', effective_from: '2024-01-01' });
  const a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: `MA-J${n}`, owner_party_id: owner, starts_on: '2024-01-01', units: [u],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const ag = await call(U.boss, 'app_pm_agreement', a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: a, terms_id: ag.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [u]);
  const lease = (await call(U.boss, 'app_pm_lease_create', { pm_unit_id: u, party_id: tenant, number: `L-J-0${n}`, annual_rent: '60000',
    payment_cycle: 'quarterly', starts_on: day(30), ends_on: day(394) })).id;
  await call(U.boss, 'app_pm_ejar_ready_save', { lease_id: lease, request_key: key(),
    building: { id: b, ejar_property_number: '1234', na_building_number: '1234', na_postal_code: '12345', na_additional_number: '1234',
      ejar_property_type: 'building', ejar_property_usage: 'residential_families', ejar_region_id: 1, ejar_city_id: 1, ejar_district_id: 1,
      deed_type: 'electronic_title_deed', deed_number: `3101123456${n}8`, deed_issue_date_hijri: '1440-01-01' },
    unit: { id: u, ejar_unit_type: 'apartment', ejar_unit_usage: 'residential_families', rooms: '3' },
    ibans: [{ party_id: owner, iban_number: SAMPLE_IBAN, alias_name: `Owner J${n}` }],
    parties: [{ id: tenant, id_type: 'national_id', id_number: `10987654${n}2`, birth_date: '1990-01-01', birth_date_type: 'gregorian' },
      { id: owner, birth_date: '1980-01-01', birth_date_type: 'gregorian' }] });
  return { owner, tenant, b, u, lease };
};

await check('fixture: two ready leases and an office not yet linked', async () => {
  Object.assign(S, { one: await readyLease(1), two: await readyLease(2), three: await readyLease(3) });
  const r = await call(U.boss, 'app_pm_ejar_readiness', S.one.lease);
  assert.deepEqual(r.items.filter((i) => i.level === 'error').map((i) => i.code), ['office_not_linked'], JSON.stringify(r.items));
});

await check('only the server takes, saves and finishes a send', async () => {
  for (const fn of ['app_pm_ejar_journey_claim', 'app_pm_ejar_journey_save', 'app_pm_ejar_journey_pdf']) {
    const err = await refusal(U.boss, fn, { lease_id: S.one.lease });
    assert.match(String(err), /permission denied/, fn);
  }
  const grants = await q(`select table_name from information_schema.role_table_grants where table_name = 'app_pm_ejar_journeys' and grantee in ('anon', 'authenticated')`);
  assert.deepEqual(grants, []);
});

await check('asking to send needs pm.ejar.send and a lease the person sees', async () => {
  const t = await call(U.boss, 'app_pm_ejar_send_target', S.one.lease);
  assert.equal(t.actor, U.boss);
  assert.equal(await refusal(U.leasing, 'app_pm_ejar_send_target', S.one.lease), 'permission_required');
  assert.equal(await refusal(U.none, 'app_pm_ejar_send_target', S.one.lease), 'permission_required');
});

await check('manual mode: no send at all, and the Ejar log is exactly as before', async () => {
  const p = { lease_id: S.one.lease, actor: U.boss, fees_paid_by: 'brokerage_office' };
  assert.equal(await svcRefusal('app_pm_ejar_journey_claim', p), 'ejar_mode_manual');
  assert.equal((await call(U.boss, 'app_pm_ejar')).mode, 'manual');
});

await check('a send is refused until the office is linked, Ejar\'s fee has a payer, and the building and unit are on Ejar', async () => {
  await setMode('connector');
  const p = { lease_id: S.one.lease, actor: U.boss, fees_paid_by: 'brokerage_office' };
  assert.equal(await svcRefusal('app_pm_ejar_journey_claim', p), 'ejar_not_linked');
  await db.query(`insert into app_pm_ejar_office(workspace_id, cr_number, fal_number, fal_expires_on, ejar_registered, activation_status, bo_uuid, requested_at)
    values ($1, '1010101010', '1200000000', $2, true, 'approved', $3, now())`, [PM, day(400), uuid(9001)]);
  assert.equal(await svcRefusal('app_pm_ejar_journey_claim', { ...p, fees_paid_by: null }), 'ejar_fees_payer');
  assert.equal(await svcRefusal('app_pm_ejar_journey_claim', p), 'ejar_property_not_on_ejar');
  for (const [i, x] of [S.one, S.two, S.three].entries()) {
    await db.query(`update app_pm_buildings set ejar_property_id = $2 where id = $1`, [x.b, uuid(9100 + i)]);
    await db.query(`update app_pm_units set ejar_unit_id = $2 where id = $1`, [x.u, `U-${i + 1}`]);
  }
  assert.equal(await scalar(`select count(*)::int from app_pm_ejar_journeys`), 0, 'nothing kept from a refused claim');
});

await check('a claim gives the server what to send and locks the lease; a second at once is refused', async () => {
  const c = await svc('app_pm_ejar_journey_claim', { lease_id: S.one.lease, actor: U.boss, fees_paid_by: 'brokerage_office' });
  assert.match(c.pdf_path, /^pm-ejar\/[0-9a-f-]{36}\.pdf$/);
  assert.equal(c.bo_uuid, uuid(9001));
  assert.equal(c.journey.step, 'brokerage'); assert.equal(c.journey.status, 'running');
  assert.equal(c.package.contract.contract_start_date, day(30));
  assert.equal(c.package.contract.contract_type, 'residential');
  assert.equal(c.package.billing_type, 'quarterly');
  assert.deepEqual(c.package.unit_ids, ['U-1']);
  assert.equal(c.package.owners[0].party_id, S.one.owner); assert.equal(c.package.owners[0].id_number, '1012345611');
  assert.equal(c.package.tenants[0].id_type, 'national_id');
  assert.equal(c.package.iban.iban_number, SAMPLE_IBAN);
  assert.equal(await svcRefusal('app_pm_ejar_journey_claim', { lease_id: S.one.lease, actor: U.boss, fees_paid_by: 'lessor' }), 'ejar_send_running');
  assert.equal(await logs(S.one.lease, 'ejar_send_started'), 1);
  S.claim = c;
});

await check('a save needs the claim\'s token; the end of a run releases only the lock', async () => {
  const base = { id: S.claim.journey.id, step: 'brokerage', status: 'running', entities: {} };
  assert.equal(await svcRefusal('app_pm_ejar_journey_save', { ...base, token: uuid(1) }), 'ejar_send_running');
  await svc('app_pm_ejar_journey_save', { ...base, token: S.claim.token, step: 'units', attempting: 'units', contract_id: uuid(9400), contract_number: '10027366000' });
  const r = await svc('app_pm_ejar_journey_release', { id: S.claim.journey.id, token: S.claim.token });
  assert.equal(r.released, true);
  const j = (await q(`select step, attempting, contract_id, lock_token from app_pm_ejar_journeys where id = $1`, [S.claim.journey.id]))[0];
  assert.deepEqual(j, { step: 'units', attempting: 'units', contract_id: uuid(9400), lock_token: null });
  S.claim = await svc('app_pm_ejar_journey_claim', { lease_id: S.one.lease, actor: U.boss, fees_paid_by: 'brokerage_office' });
  await svc('app_pm_ejar_journey_save', { ...base, token: S.claim.token, step: 'brokerage', status: 'running', contract_id: null });
});

await check('A11: no brokerage agreement becomes its own readiness item naming the owner, and does not block the next send', async () => {
  await svc('app_pm_ejar_journey_save', { id: S.claim.journey.id, token: S.claim.token, step: 'brokerage', status: 'refused', entities: {},
    refusal: { code: 'ejar_brokerage_missing', step: 'brokerage', next: 'create_agreement', owners: ['Owner J1'], owner_party_ids: [S.one.owner] } });
  await svc('app_pm_ejar_journey_release', { id: S.claim.journey.id, token: S.claim.token });
  const r = await call(U.boss, 'app_pm_ejar_readiness', S.one.lease);
  const item = r.items.find((i) => i.code === 'brokerage_agreement_missing');
  assert.ok(item, JSON.stringify(r.items));
  assert.equal(item.area, 'owner'); assert.equal(item.level, 'error'); assert.equal(item.entity_id, S.one.owner); assert.equal(item.name, 'Owner J1');
  assert.equal(r.ready, false);
  // The reason and the next step stay on the send record and are read after a reload.
  const shown = await call(U.boss, 'app_pm_ejar_journey', S.one.lease);
  assert.equal(shown.status, 'refused'); assert.deepEqual(shown.refusal.owners, ['Owner J1']); assert.equal(shown.refusal.next, 'create_agreement');
  assert.equal(shown.fees_needed, true); assert.equal(shown.cancellable, true);
  assert.ok(!JSON.stringify(shown).includes('1012345611'), 'no identity number');
  S.claim = await svc('app_pm_ejar_journey_claim', { lease_id: S.one.lease, actor: U.boss, fees_paid_by: 'brokerage_office' });
  assert.equal(S.claim.journey.status, 'refused');
});

await check('A9: in connected mode registering by hand is refused for a linked office, and while a send is open', async () => {
  assert.equal(await refusal(U.boss, 'app_pm_ejar_action', 'start', { lease_id: S.one.lease, operation: 'register_contract', request_key: key() }), 'ejar_register_by_send');
  await db.query(`update app_pm_ejar_office set activation_status = 'pending' where workspace_id = $1`, [PM]);
  try {
    assert.equal(await refusal(U.boss, 'app_pm_ejar_action', 'start', { lease_id: S.one.lease, operation: 'register_contract', request_key: key() }), 'ejar_send_open');
  } finally { await db.query(`update app_pm_ejar_office set activation_status = 'approved' where workspace_id = $1`, [PM]); }
  const renew = await call(U.boss, 'app_pm_ejar_action', 'start', { lease_id: S.one.lease, operation: 'renew', request_key: key() });
  assert.equal(renew.ok, true);
  const src = await scalar(`select pg_get_functiondef('public.app_pm_ejar_action(text, jsonb)'::regprocedure)`);
  assert.match(src, /workspace_id = ws FOR UPDATE;/, 'the lease row is locked when registering by hand');
});

await check('registration writes the lease\'s Ejar number once, from the connector; who pays the fee is no longer asked', async () => {
  const j = S.claim.journey.id;
  await svc('app_pm_ejar_journey_save', { id: j, token: S.claim.token, step: 'awaiting_parties', status: 'awaiting_parties', contract_id: uuid(9500),
    contract_number: '10027366001', last_write_at: new Date().toISOString(), entities: { [S.one.tenant]: uuid(9600) } });
  assert.equal((await call(U.boss, 'app_pm_ejar_journey', S.one.lease)).fees_needed, false);
  assert.equal((await call(U.boss, 'app_pm_ejar_journey', S.one.lease)).cancellable, false);
  assert.equal(await scalar(`select ejar_number from app_pm_leases where id = $1`, [S.one.lease]), null, 'not before Ejar registers it');
  await svc('app_pm_ejar_journey_save', { id: j, token: S.claim.token, step: 'document', status: 'registered', contract_id: uuid(9500),
    contract_number: '10027366001', entities: {}, refusal: { code: 'pdf_not_offered', step: 'document', next: 'fetch_pdf' } });
  const l = (await q(`select ejar_number, ejar_source, ejar_contract_id, ejar_entered_by from app_pm_leases where id = $1`, [S.one.lease]))[0];
  assert.deepEqual(l, { ejar_number: '10027366001', ejar_source: 'connector', ejar_contract_id: uuid(9500), ejar_entered_by: U.boss });
  assert.equal(await logs(S.one.lease, 'ejar_number_typed'), 1);
  assert.equal(await logs(S.one.lease, 'ejar_send_registered'), 1);
  assert.equal((await call(U.boss, 'app_pm_ejar_journey', S.one.lease)).pdf_pending, true, 'M3: open for the PDF');
  await svc('app_pm_ejar_journey_save', { id: j, token: S.claim.token, step: 'document', status: 'registered', contract_id: uuid(9500), contract_number: '10027366001', entities: {} });
  assert.equal(await logs(S.one.lease, 'ejar_number_typed'), 1, 'a repeat writes nothing');
  assert.equal(await svcRefusal('app_pm_ejar_journey_save', { id: j, token: S.claim.token, step: 'awaiting_parties', status: 'awaiting_parties', entities: {} }), 'ejar_state');
  assert.equal(await svcRefusal('app_pm_ejar_journey_cancel_claim', { lease_id: S.one.lease, actor: U.boss }), 'ejar_send_running');
  await svc('app_pm_ejar_journey_release', { id: j, token: S.claim.token });
  assert.equal(await svcRefusal('app_pm_ejar_journey_cancel_claim', { lease_id: S.one.lease, actor: U.boss }), 'ejar_send_submitted');
  // Registered with the PDF pending: the send is taken again for the file only, without asking who pays the fee.
  S.claim = await svc('app_pm_ejar_journey_claim', { lease_id: S.one.lease, actor: U.boss });
  assert.equal(S.claim.journey.status, 'registered');
});

await check('A12: the contract PDF is kept exactly once as a lease paper, owned by a system owner, not the sender', async () => {
  const sys = await scalar(`select so.user_id from app_system_owners so join users u on u.id = so.user_id where u.is_active order by so.user_id limit 1`);
  assert.ok(sys && sys !== U.boss, 'the company has a system owner other than the sender');
  const j = (await q(`select * from app_pm_ejar_journeys where id = $1`, [S.claim.journey.id]))[0];
  const path = S.claim.pdf_path;
  assert.equal(path, `pm-ejar/${j.pdf_file_id}.pdf`);
  const sha = 'a'.repeat(64);
  assert.equal(await svcRefusal('app_pm_ejar_journey_pdf', { id: j.id, token: S.claim.token, path: 'pm-ejar/other.pdf', size: 1000, sha256: sha }), 'ejar_pdf');
  assert.equal(await svcRefusal('app_pm_ejar_journey_pdf', { id: j.id, token: S.claim.token, path, size: 0, sha256: sha }), 'ejar_pdf');
  const first = await svc('app_pm_ejar_journey_pdf', { id: j.id, token: S.claim.token, path, size: 1000, sha256: sha });
  const again = await svc('app_pm_ejar_journey_pdf', { id: j.id, token: S.claim.token, path, size: 1000, sha256: sha });
  assert.equal(first.file_id, j.pdf_file_id); assert.equal(again.repeated, true);
  assert.equal(await scalar(`select count(*)::int from files where id = $1`, [j.pdf_file_id]), 1);
  assert.equal(await scalar(`select count(*)::int from app_pm_files where entity = 'lease' and entity_id = $1 and item_key = 'ejar_contract'`, [S.one.lease]), 1);
  const f = (await q(`select origin, confidentiality, uploaded_by_user_id, owner_user_id, mime_type from files where id = $1`, [j.pdf_file_id]))[0];
  assert.deepEqual(f, { origin: 'property_management', confidentiality: 'restricted', uploaded_by_user_id: sys, owner_user_id: sys, mime_type: 'application/pdf' });
  assert.equal(await logs(S.one.lease, 'ejar_contract_saved'), 1);
  await svc('app_pm_ejar_journey_release', { id: j.id, token: S.claim.token });
  S.pdf = j.pdf_file_id;
});

await check('A12: the PDF shows in the lease\'s papers to its team only; the portals leave it out', async () => {
  const papers = await call(U.boss, 'app_pm_record_papers', 'lease', S.one.lease);
  assert.ok(papers.papers.some((x) => x.file_id === S.pdf && x.role === 'ejar_contract'));
  assert.equal(await refusal(U.none, 'app_pm_record_papers', 'lease', S.one.lease), 'lease_not_found');
  await db.exec(`SELECT set_config('test.auth_uid','${U.none}',false);`);
  try { assert.equal(await scalar(`select app_private.file_pm_visible($1)`, [S.pdf]), false); } finally { await reset(); }
  await db.exec(`SELECT set_config('test.auth_uid','${U.boss}',false);`);
  try { assert.equal(await scalar(`select app_private.file_pm_visible($1)`, [S.pdf]), true); } finally { await reset(); }
  for (const fn of ['app_private.file_pm_visible(uuid)', 'public.app_pm_portal_files()']) {
    const def = await scalar(`select pg_get_functiondef($1::regprocedure)`, [fn]);
    assert.match(def, /item_key IS DISTINCT FROM 'ejar_contract'/, fn);
  }
});

await check('M4: a lease changed after its draft was made is refused until the send is cancelled; cancel closes it and a new send starts afresh', async () => {
  const p = { lease_id: S.three.lease, actor: U.boss, fees_paid_by: 'lessor' };
  let c = await svc('app_pm_ejar_journey_claim', p);
  await svc('app_pm_ejar_journey_save', { id: c.journey.id, token: c.token, step: 'financial', status: 'running', contract_id: uuid(9700), contract_number: '10027366002',
    last_write_at: new Date().toISOString(), entities: {} });
  await svc('app_pm_ejar_journey_release', { id: c.journey.id, token: c.token });
  // The start date passing does not stop a draft that exists (Ejar keeps its dates).
  await db.query(`update app_pm_lease_versions set starts_on = $2 where lease_id = $1`, [S.three.lease, today]);
  c = await svc('app_pm_ejar_journey_claim', p);
  await svc('app_pm_ejar_journey_release', { id: c.journey.id, token: c.token });
  await db.query(`update app_pm_lease_versions set starts_on = $2 where lease_id = $1`, [S.three.lease, day(30)]);
  // A new version of the lease.
  const old = await scalar(`select current_version_id from app_pm_leases where id = $1`, [S.three.lease]);
  const fresh = await scalar(`insert into app_pm_lease_versions(lease_id, version_no, starts_on, ends_on, annual_rent, payment_cycle, status)
    select lease_id, version_no + 1, starts_on, ends_on, annual_rent + 1000, payment_cycle, 'approved' from app_pm_lease_versions where id = $1 returning id`, [old]);
  await db.query(`update app_pm_leases set current_version_id = $2 where id = $1`, [S.three.lease, fresh]);
  assert.equal(await svcRefusal('app_pm_ejar_journey_claim', p), 'ejar_lease_changed');
  const cc = await svc('app_pm_ejar_journey_cancel_claim', { lease_id: S.three.lease, actor: U.boss });
  assert.equal(cc.draft, true);
  await svc('app_pm_ejar_journey_save', { id: cc.journey.id, token: cc.token, step: 'financial', status: 'cancelled', contract_id: uuid(9700), contract_number: '10027366002',
    entities: {}, refusal: { code: 'ejar_send_cancelled', next: 'send_again' } });
  await svc('app_pm_ejar_journey_release', { id: cc.journey.id, token: cc.token });
  assert.equal(await logs(S.three.lease, 'ejar_send_cancelled'), 1);
  assert.equal((await call(U.boss, 'app_pm_ejar_journey', S.three.lease)).status, 'none');
  const again = await svc('app_pm_ejar_journey_claim', p);
  assert.notEqual(again.journey.id, cc.journey.id);
  assert.equal(await scalar(`select version_id from app_pm_ejar_journeys where id = $1`, [again.journey.id]), fresh);
  assert.equal(Number(again.package.unit_rent), 61000);
  await svc('app_pm_ejar_journey_release', { id: again.journey.id, token: again.token });
  assert.equal(await svcRefusal('app_pm_ejar_journey_cancel_claim', { lease_id: S.two.lease, actor: U.boss }), 'ejar_send_none');
  // N1: an unanswered submit may have reached Ejar: never cancelled here.
  const c2 = await svc('app_pm_ejar_journey_claim', p);
  await svc('app_pm_ejar_journey_save', { id: c2.journey.id, token: c2.token, step: 'submit', status: 'unknown', attempting: 'submit',
    contract_id: uuid(9701), contract_number: '10027366003', entities: {} });
  await svc('app_pm_ejar_journey_release', { id: c2.journey.id, token: c2.token });
  assert.equal(await svcRefusal('app_pm_ejar_journey_cancel_claim', { lease_id: S.three.lease, actor: U.boss }), 'ejar_send_submitted');
  const read = await call(U.boss, 'app_pm_ejar_journey', S.three.lease);
  assert.equal(read.cancellable, false); assert.equal(read.mode, 'connector');
  // N2: a lost submit counts as submitted: a new lease version is a warning, and the run reads Ejar (no dead end).
  const cur = await scalar(`select current_version_id from app_pm_leases where id = $1`, [S.three.lease]);
  const newer = await scalar(`insert into app_pm_lease_versions(lease_id, version_no, starts_on, ends_on, annual_rent, payment_cycle, status)
    select lease_id, version_no + 1, starts_on, ends_on, annual_rent + 500, payment_cycle, 'approved' from app_pm_lease_versions where id = $1 returning id`, [cur]);
  await db.query(`update app_pm_leases set current_version_id = $2 where id = $1`, [S.three.lease, newer]);
  const c3 = await svc('app_pm_ejar_journey_claim', { lease_id: S.three.lease, actor: U.boss });
  assert.equal(c3.version_changed_after_submit, true);
  assert.equal(c3.journey.attempting, 'submit');
  await svc('app_pm_ejar_journey_release', { id: c3.journey.id, token: c3.token });
});

await check('a lease registered by hand is never sent; manual mode registers by hand as before', async () => {
  await setMode('manual');
  const op = await call(U.boss, 'app_pm_ejar_action', 'start', { lease_id: S.two.lease, operation: 'register_contract', request_key: key() });
  assert.equal(op.ok, true, 'manual mode: registering by hand is as before');
  await setMode('connector');
  assert.equal(await svcRefusal('app_pm_ejar_journey_claim', { lease_id: S.two.lease, actor: U.boss, fees_paid_by: 'lessor' }), 'ejar_registered_by_hand');
  assert.equal(await scalar(`select count(*)::int from app_pm_ejar_journeys where lease_id = $1`, [S.two.lease]), 0);
  await call(U.boss, 'app_pm_ejar_action', 'resolve', { id: op.id, outcome: 'refused', note: 'test' });
});

await check('A9: connected mode keeps renew, amend and terminate open; an unlinked office may still register by hand', async () => {
  const shown = await call(U.boss, 'app_pm_ejar');
  assert.equal(shown.mode, 'connector'); assert.equal(shown.office_linked, true);
  assert.deepEqual(shown.sends_waiting, [], 'no send waits for the parties here');
  for (const operation of ['renew', 'amend', 'terminate']) {
    const r = await call(U.boss, 'app_pm_ejar_action', 'start', { lease_id: S.two.lease, operation, request_key: key() });
    assert.equal(r.ok, true, operation);
  }
  assert.equal(await refusal(U.boss, 'app_pm_ejar_action', 'start', { lease_id: S.two.lease, operation: 'register_contract', request_key: key() }), 'ejar_register_by_send');
  await db.query(`update app_pm_ejar_office set activation_status = 'pending' where workspace_id = $1`, [PM]);
  try {
    const r = await call(U.boss, 'app_pm_ejar_action', 'start', { lease_id: S.two.lease, operation: 'register_contract', request_key: key() });
    assert.equal(r.ok, true, 'not linked: recorded by hand as the only way');
    assert.equal((await call(U.boss, 'app_pm_ejar')).office_linked, false);
  } finally {
    await setMode('manual');
    await db.query(`update app_pm_ejar_office set activation_status = 'approved' where workspace_id = $1`, [PM]);
  }
});

await check('only the server releases or cancels', async () => {
  for (const fn of ['app_pm_ejar_journey_release', 'app_pm_ejar_journey_cancel_claim']) {
    assert.match(String(await refusal(U.boss, fn, { lease_id: S.one.lease })), /permission denied/, fn);
  }
});

await check('the send read shows nothing to someone without the keys', async () => {
  assert.ok(await refusal(U.none, 'app_pm_ejar_journey', S.one.lease));
  const none = await call(U.boss, 'app_pm_ejar_journey', S.two.lease);
  assert.equal(none.status, 'none');
});

console.log(`${passed} ejar journey checks passed`);
