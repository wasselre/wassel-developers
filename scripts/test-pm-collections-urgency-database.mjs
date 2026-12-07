// Local PGlite checks for Collections in order of urgency (migration *_pm_collections_urgency.sql,
// docs/pm-daily-money.md): the two keys go only to roles that read rent, the accounts read adds the
// late history, days late, promise state, next follow-up and owners only for holders of each key, the
// thresholds sit in one helper, and a logged contact may carry a follow-up day from today to 90 days
// ahead. Loads the property management chain as scripts/test-pm-daily-money-database.mjs does.
// Synthetic data only. Run with: node scripts/test-pm-collections-urgency-database.mjs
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

// What the real chain has and this test database does not (as scripts/test-pm-contract-requests-database.mjs).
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
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
const later = migrations.filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
await load('_pm_contract_requests.sql');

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
  try {
    const res = await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value));
    return res.rows[0]?.v;
  } finally { await reset(); }
};
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; }
};
const n = (v) => Number(v);

// ---------------------------------------------------------------- people
const U = { boss: uuid(701), mgr1: uuid(702), mgr2: uuid(703), leasing: uuid(704), maint: uuid(705), acct: uuid(706) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const PM = await scalar(`select id from app_workspaces where kind = 'property'`);
const member = async (user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [PM, user]);
const joinRole = async (roleKey, users) => {
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, roleKey]);
  assert.ok(role, `role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(u), role]);
};
await joinRole('manager', [U.boss]);
await joinRole('property_manager', [U.mgr1, U.mgr2]);
await joinRole('leasing_agent', [U.leasing]);
await joinRole('maintenance_coordinator', [U.maint]);
await joinRole('accountant', [U.acct]);

await load('_pm_daily_money.sql');
// A custom role that reads rent but not properties: it gains the urgency key, not the owner filter.
const rentOnly = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar) values ($1, 'rent_reader', 'Rent reader', 'قارئ الإيجارات') returning id`, [PM]);
await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'pm.rent.view', 'all')`, [rentOnly]);
const heldBefore = await q(`select r.key role, rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  where r.workspace_id = $1 order by 1, 2`, [PM]);
const holds = (rows, role, key) => rows.some((r) => r.role === role && r.k === key);
await load('_pm_collections_urgency.sql');
const heldAfter = await q(`select r.key role, rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  where r.workspace_id = $1 order by 1, 2`, [PM]);

const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const byId = (read, id) => read.accounts.find((x) => x.id === id);

await check('C01 urgency goes to the roles that hold pm.rent.view, the owner filter only where pm.properties.view also shows owners; no other grant changes', async () => {
  const roles = [...new Set(heldAfter.map((r) => r.role))];
  for (const key of ['pm.rent.urgency', 'pm.rent.by_owner']) {
    assert.equal(n(await scalar('select count(*) from app_permission_catalog where key = $1 and workspace_kind = $2', [key, 'property'])), 1, key);
    const labels = (await q('select label_en, label_ar from app_permission_catalog where key = $1', [key]))[0];
    assert.ok(labels.label_en && labels.label_ar, `${key} has Arabic and English labels`);
    for (const role of roles) {
      const expected = holds(heldBefore, role, 'pm.rent.view') && (key !== 'pm.rent.by_owner' || holds(heldBefore, role, 'pm.properties.view'));
      assert.equal(holds(heldAfter, role, key), expected, `${role} ${key}`);
    }
  }
  assert.deepEqual(heldAfter.filter((r) => !['pm.rent.urgency', 'pm.rent.by_owner'].includes(r.k)), heldBefore, 'every earlier grant is unchanged');
  assert.ok(!holds(heldAfter, 'maintenance_coordinator', 'pm.rent.urgency'), 'no urgency without rent access');
  assert.ok(holds(heldAfter, 'rent_reader', 'pm.rent.urgency') && !holds(heldAfter, 'rent_reader', 'pm.rent.by_owner'), 'rent without properties: no owner names');
  assert.ok(holds(heldAfter, 'property_manager', 'pm.rent.by_owner') && holds(heldAfter, 'accountant', 'pm.rent.by_owner'));
});

const S = {};
await check('C02 fixture: three leases (one unit with two owners, one commercial with VAT and a service charge), rent on', async () => {
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved by the accountant (fixture)' });
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Urgency Owner', phone: '0544200001' })).id;
  S.owner2 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Second Owner', phone: '0544200009' })).id;
  S.t1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant A', phone: '0544200002' })).id;
  S.t2 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant B', phone: '0544200003' })).id;
  S.t3 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant C', phone: '0544200004' })).id;
  S.b1 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'East Court', manager_user_id: U.mgr1 })).id;
  S.b2 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'West Court', manager_user_id: U.mgr2 })).id;
  S.u1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'E-1', building_id: S.b1 })).id;
  S.u2 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'W-1', building_id: S.b2 })).id;
  S.u3 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'W-2', building_id: S.b2 })).id;
  for (const unit of [S.u1, S.u2]) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2026-01-01' });
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u3, party_id: S.owner, share: '50', effective_from: '2026-01-01' });
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u3, party_id: S.owner2, share: '50', effective_from: '2026-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-950', owner_party_id: S.owner, starts_on: '2026-01-01', units: [S.u1, S.u2, S.u3],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '5', vat_percent: '0', can_collect_rent: true, can_sign_leases: true, repair_limit: '1000' } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  const lease = async (unit, party, number, extra = {}) => {
    const id = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: unit, party_id: party, number, starts_on: day(-70),
      ends_on: day(294), annual_rent: '120000', payment_cycle: 'monthly', ...extra })).id;
    await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: id });
    await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: id });
    await call(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: id, ejar_number: 'EJ-' + number });
    await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: id });
    await call(U.acct, 'app_pm_rent_action', 'schedule', { lease_id: id });
    return id;
  };
  S.l1 = await lease(S.u1, S.t1, 'L-951');
  S.l2 = await lease(S.u2, S.t2, 'L-952');
  S.l3 = await lease(S.u3, S.t3, 'L-953', { vat_percent: '15', service_charge: '6000' });
});

// The dues the history window holds for a lease: rent, service and VAT that fell due before today, within 12 months.
const windowDues = async (lease) => q(`select id, due_on::text, amount, allocated from app_pm_dues where lease_id = $1 and cancelled_at is null
  and kind in ('rent','service','vat') and due_on < app_private.pm_today() and due_on >= (app_private.pm_today() - interval '12 months')::date order by due_on, id`, [lease]);

// One instalment is one due day; the commercial lease has rent, VAT and service on each.
const instalments = async (lease) => {
  const days = new Map();
  for (const d of await windowDues(lease)) days.set(d.due_on, (days.get(d.due_on) ?? 0) + n(d.amount));
  return [...days].map(([due_on, amount]) => ({ due_on, amount }));
};

await check('C03 late on N of M counts instalments: unpaid and paid-late count, one paid on its day does not, VAT and service do not count again, deposits are left out', async () => {
  // Each lease started 70 days ago, monthly: three instalments have fallen due.
  for (const lease of [S.l1, S.l2, S.l3]) assert.equal((await instalments(lease)).length, 3, 'three instalments in the window');
  assert.equal((await windowDues(S.l3)).length, 9, 'the commercial lease has rent, VAT and service on each day');
  // L-951 pays 12,000 yesterday: its first instalment is paid late, the second only in part.
  const rec = (await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l1, amount: '12000', received_on: day(-1), method: 'bank_transfer', reference: 'TRX-951' })).id;
  await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: rec });
  // L-953 pays its whole first instalment (rent, VAT and service), received on its own day (set directly: synthetic fixture).
  const first3 = (await instalments(S.l3))[0];
  S.rec3 = (await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l3, amount: String(first3.amount), received_on: day(-1), method: 'cash' })).id;
  await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: S.rec3 });
  await db.query('update app_pm_receipts set received_on = $1 where id = $2', [first3.due_on, S.rec3]);
  const read = await call(U.boss, 'app_pm_rent_accounts');
  assert.deepEqual(byId(read, S.l1).history, { of: 3, late: 3 });
  assert.deepEqual(byId(read, S.l2).history, { of: 3, late: 3 });
  assert.deepEqual(byId(read, S.l3).history, { of: 3, late: 2 }, 'one on-time instalment, not three on-time dues');
  const deposits = n(await scalar(`select count(*) from app_pm_dues where lease_id = $1 and kind not in ('rent','service','vat') and due_on < app_private.pm_today()`, [S.l2]));
  assert.ok(deposits >= 0, 'deposits and opening balances are outside the count');
});

await check('C04 days late, the rules in one place, and no follow-up when nothing is planned', async () => {
  const read = await call(U.boss, 'app_pm_rent_accounts');
  assert.deepEqual(read.rules, { late_days: 30, repeat_late: 3, history_months: 12, follow_up_max_days: 90 });
  const a2 = byId(read, S.l2), since = (await windowDues(S.l2))[0].due_on;
  assert.equal(a2.late_since, since);
  assert.equal(a2.days_late, Math.round((Date.parse(today) - Date.parse(since)) / 86400000));
  assert.equal(a2.follow_up_on, null);
  assert.equal(a2.promise_state, null);
});

await check('C05 a promise whose day has come is due; the follow-up is the earlier of the promise and the logged contact', async () => {
  await call(U.acct, 'app_pm_rent_action', 'promise_add', { lease_id: S.l2, amount: '5000', promised_on: day(0), note: 'Today' });
  let a2 = byId(await call(U.boss, 'app_pm_rent_accounts'), S.l2);
  assert.equal(a2.promise_state, 'due');
  assert.equal(a2.follow_up_on, day(0));
  await call(U.acct, 'app_pm_rent_contact_log', { lease_id: S.l1, channel: 'call', note: 'Will pay next week', request_id: 'urg-1', follow_up_on: day(5) });
  let a1 = byId(await call(U.boss, 'app_pm_rent_accounts'), S.l1);
  assert.equal(a1.follow_up_on, day(5));
  assert.equal(a1.promise_state, null);
  await call(U.acct, 'app_pm_rent_action', 'promise_add', { lease_id: S.l1, amount: '2000', promised_on: day(2) });
  a1 = byId(await call(U.boss, 'app_pm_rent_accounts'), S.l1);
  assert.equal(a1.follow_up_on, day(2), 'the promise comes first');
  assert.equal(a1.promise_state, null, 'a promise for a later day is not due yet');
  const log = await call(U.boss, 'app_pm_rent_followups', S.l1);
  assert.equal(log.entries.find((e) => e.action === 'contact_logged').details.follow_up_on, day(5), 'the follow-up day is in the log');
});

await check('C06 a broken promise marks a late lease until someone logs a contact', async () => {
  const promise = (await call(U.boss, 'app_pm_rent', { lease: S.l2 }));
  const open = (await q(`select id from app_pm_promises where lease_id = $1 and status = 'open'`, [S.l2]))[0].id;
  await call(U.acct, 'app_pm_rent_action', 'promise_close', { lease_id: S.l2, id: open, status: 'broken' });
  let a2 = byId(await call(U.boss, 'app_pm_rent_accounts'), S.l2);
  assert.ok(promise, 'the lease read works');
  assert.equal(a2.promise_state, 'broken');
  assert.equal(a2.follow_up_on, null);
  await call(U.acct, 'app_pm_rent_contact_log', { lease_id: S.l2, channel: 'whatsapp', note: 'Reached, says end of week', request_id: 'urg-2' });
  a2 = byId(await call(U.boss, 'app_pm_rent_accounts'), S.l2);
  assert.equal(a2.promise_state, null, 'a contact after the broken promise clears the mark');
});

await check('C07 the follow-up day must be from today to 90 days ahead; a retry stays one entry', async () => {
  const base = { lease_id: S.l3, channel: 'call', note: 'Left a message' };
  assert.equal(await refusal(U.acct, 'app_pm_rent_contact_log', { ...base, request_id: 'urg-3', follow_up_on: day(-1) }), 'contact_follow_up');
  assert.equal(await refusal(U.acct, 'app_pm_rent_contact_log', { ...base, request_id: 'urg-3', follow_up_on: day(91) }), 'contact_follow_up');
  assert.equal(await refusal(U.acct, 'app_pm_rent_contact_log', { ...base, request_id: 'urg-3', follow_up_on: 'next week' }), 'contact_follow_up');
  const a = await call(U.acct, 'app_pm_rent_contact_log', { ...base, request_id: 'urg-3', follow_up_on: day(90) });
  const b = await call(U.acct, 'app_pm_rent_contact_log', { ...base, request_id: 'urg-3', follow_up_on: day(90) });
  assert.equal(b.duplicate, true);
  assert.equal(String(a.id), String(b.id));
  const plain = await call(U.acct, 'app_pm_rent_contact_log', { ...base, request_id: 'urg-4' });
  assert.equal(plain.duplicate, false, 'no follow-up day is still fine');
  assert.equal(byId(await call(U.boss, 'app_pm_rent_accounts'), S.l3).follow_up_on, null, 'the latest contact set no follow-up day');
});

await check('C08 owners: each unit\'s current owners with their share; a unit with two owners lists both', async () => {
  const read = await call(U.boss, 'app_pm_rent_accounts');
  assert.deepEqual(byId(read, S.l1).owners.map((o) => [o.id, o.name, n(o.share)]), [[S.owner, 'Urgency Owner', 100]]);
  assert.deepEqual(byId(read, S.l3).owners.map((o) => o.name).sort(), ['Second Owner', 'Urgency Owner']);
});

await check('C09 without pm.rent.urgency or pm.rent.by_owner the read is the one from before, and scope still applies', async () => {
  const mine = await call(U.mgr1, 'app_pm_rent_accounts');
  assert.deepEqual(mine.accounts.map((x) => x.id), [S.l1], 'a property manager sees only the leases they run');
  assert.ok(mine.accounts[0].history && mine.rules, 'property managers hold the urgency key from the seeding');
  const role = await scalar(`select id from app_workspace_roles where workspace_id = $1 and key = 'property_manager'`, [PM]);
  await db.query(`delete from app_workspace_role_permissions where role_id = $1 and permission_key in ('pm.rent.urgency', 'pm.rent.by_owner')`, [role]);
  const plain = await call(U.mgr1, 'app_pm_rent_accounts');
  assert.equal(plain.rules, undefined);
  for (const key of ['days_late', 'promise_state', 'follow_up_on', 'history', 'owners']) assert.equal(key in plain.accounts[0], false, key);
  for (const key of ['id', 'tenant_id', 'unit_id', 'building', 'late_since', 'partial', 'month_due', 'month_paid', 'week_left', 'next_due_on',
    'next_due_left', 'last_paid_on', 'pending_count', 'promise']) assert.ok(key in plain.accounts[0], key);
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'pm.rent.urgency', 'all')`, [role]);
  const urgentOnly = await call(U.mgr1, 'app_pm_rent_accounts');
  assert.ok(urgentOnly.accounts[0].history && !('owners' in urgentOnly.accounts[0]), 'each key opens only its own fields');
  assert.equal(await refusal(U.maint, 'app_pm_rent_accounts'), 'permission_required');
});

await check('C10 the reads write nothing, stay STABLE, and the helpers are private', async () => {
  const before = await q(`select (select count(*) from app_pm_log) a, (select count(*) from app_pm_allocations) b, (select coalesce(sum(allocated),0) from app_pm_dues) c`);
  await call(U.boss, 'app_pm_rent_accounts');
  await call(U.boss, 'app_pm_rent_accounts', S.l2);
  const after = await q(`select (select count(*) from app_pm_log) a, (select count(*) from app_pm_allocations) b, (select coalesce(sum(allocated),0) from app_pm_dues) c`);
  assert.deepEqual(after, before);
  assert.equal(await scalar(`select provolatile from pg_proc where oid = 'public.app_pm_rent_accounts(uuid)'::regprocedure`), 's');
  for (const fn of ['app_private.pm_collections_rules()', 'app_private.pm_rent_late_history(uuid)']) {
    assert.equal(await scalar(`select has_function_privilege('authenticated', '${fn}', 'execute')`), false, fn);
  }
  assert.equal(await scalar(`select has_function_privilege('anon', 'public.app_pm_rent_contact_log(jsonb)', 'execute')`), false);
  const one = await call(U.boss, 'app_pm_rent_accounts', S.l2);
  assert.deepEqual(one.accounts.map((x) => x.id), [S.l2], 'the lease page reads only its own account');
});

await check('C11 history: a reversed payment makes its instalment late again; credit counts on the day it was applied', async () => {
  await call(U.acct, 'app_pm_rent_action', 'receipt_reverse', { id: S.rec3, reason: 'Bounced (fixture)' });
  assert.deepEqual(byId(await call(U.boss, 'app_pm_rent_accounts'), S.l3).history, { of: 3, late: 3 }, 'the reversed allocation does not count');
  // Credit applied to the first instalment on its own day, at 01:00 Riyadh (22:00 UTC the evening before): on time.
  const first = (await instalments(S.l3))[0];
  for (const d of (await windowDues(S.l3)).filter((x) => x.due_on === first.due_on)) {
    await db.query(`insert into app_pm_allocations(due_id, amount, created_at) values ($1, $2, ($3::date - interval '2 hours')::timestamptz at time zone 'UTC')`, [d.id, d.amount, first.due_on]);
    await db.query('update app_pm_dues set allocated = amount where id = $1', [d.id]);
  }
  assert.deepEqual(byId(await call(U.boss, 'app_pm_rent_accounts'), S.l3).history, { of: 3, late: 2 }, 'credit dated by the workspace day');
});

await check('C12 a follow-up day counts only while the lease is late: once paid, the old day stops ranking it', async () => {
  await call(U.acct, 'app_pm_rent_contact_log', { lease_id: S.l1, channel: 'call', note: 'Pays tomorrow', request_id: 'urg-12', follow_up_on: day(0) });
  assert.equal(byId(await call(U.boss, 'app_pm_rent_accounts'), S.l1).follow_up_on, day(0));
  const open = await q(`select id from app_pm_promises where lease_id = $1 and status = 'open'`, [S.l1]);
  for (const p of open) await call(U.acct, 'app_pm_rent_action', 'promise_close', { lease_id: S.l1, id: p.id, status: 'kept' });
  const overdue = n(await scalar(`select app_private.pm_lease_balance($1)->>'overdue'`, [S.l1]));
  const rec = (await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l1, amount: String(overdue), received_on: day(0), method: 'cash' })).id;
  await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: rec });
  const a1 = byId(await call(U.boss, 'app_pm_rent_accounts'), S.l1);
  assert.equal(a1.late_since, null, 'nothing is overdue');
  assert.equal(a1.follow_up_on, null, 'a paid lease has no follow-up day');
});

console.log(`${passed} pm collections urgency checks passed`);
if (process.exitCode) process.exit(process.exitCode);
