// Local PGlite checks for daily money (migration *_pm_daily_money.sql, docs/pm-daily-money.md):
// the new keys go only to the roles that already had that access, Today's money figures and cards
// follow the reader's rent scope, Collections reads each lease as an account, the follow-up log holds
// promises and logged contacts, logging a contact is idempotent and sends nothing, and the tenant's
// receipt exists only after verification and shows the allocations verification made. It loads the
// property management chain as scripts/test-pm-contract-requests-database.mjs does. Synthetic data only.
// Run with: node scripts/test-pm-daily-money-database.mjs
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
const U = { boss: uuid(601), mgr1: uuid(602), mgr2: uuid(603), leasing: uuid(604), maint: uuid(605), acct: uuid(606) };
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

const heldBefore = await q(`select r.key role, rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  where r.workspace_id = $1 order by 1, 2`, [PM]);
const holds = (rows, role, key) => rows.some((r) => r.role === role && r.k === key);
await load('_pm_daily_money.sql');
const heldAfter = await q(`select r.key role, rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  where r.workspace_id = $1 order by 1, 2`, [PM]);

const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);

await check('M01 every new key is seeded only to roles that already held what it depends on; no other key changed', async () => {
  const NEW = {
    'pm.today.money': ['pm.today.view', 'pm.rent.view'], 'pm.today.late_rent': ['pm.today.view', 'pm.rent.view'],
    'pm.today.receipts': ['pm.today.view', 'pm.rent.view'], 'pm.today.payouts': ['pm.today.view', 'pm.finance.view'],
    'pm.rent.views': ['pm.rent.view'], 'pm.rent.by_building': ['pm.rent.view'], 'pm.rent.follow_up_log': ['pm.rent.view'],
    'pm.rent.reminder_text': ['pm.rent.view'], 'pm.rent.tenant_receipt': ['pm.rent.view'], 'pm.rent.contact_log': ['pm.rent.record'],
    'pm.finance.bill_views': ['pm.finance.view'], 'pm.leasing.request_views': ['pm.leasing.view'],
  };
  const roles = [...new Set(heldAfter.map((r) => r.role))];
  for (const [key, needs] of Object.entries(NEW)) {
    assert.equal(n(await scalar('select count(*) from app_permission_catalog where key = $1 and workspace_kind = $2', [key, 'property'])), 1, key);
    for (const role of roles) assert.equal(holds(heldAfter, role, key), needs.every((k) => holds(heldBefore, role, k)), `${role} ${key}`);
  }
  for (const role of roles) assert.equal(holds(heldAfter, role, 'pm.rent.payment_preview'),
    holds(heldBefore, role, 'pm.rent.record') || holds(heldBefore, role, 'pm.rent.verify'), `${role} preview`);
  const keys = new Set([...Object.keys(NEW), 'pm.rent.payment_preview']);
  assert.deepEqual(heldAfter.filter((r) => !keys.has(r.k)), heldBefore, 'every earlier grant is unchanged');
  assert.ok(holds(heldAfter, 'manager', 'pm.today.money'), 'the Manager sees the money figures');
  assert.ok(!holds(heldAfter, 'maintenance_coordinator', 'pm.rent.views'), 'no rent view without rent access');
  assert.ok(holds(heldAfter, 'accountant', 'pm.rent.payment_preview'), 'the accountant sees the split before verifying');
});

await check('M02 with rent off, Today has no money and Collections reads are refused as before', async () => {
  const t = await call(U.boss, 'app_pm_today_money');
  assert.equal(t.rent_enabled, false);
  assert.equal(t.money, null);
  assert.equal(await refusal(U.boss, 'app_pm_rent_accounts'), 'rent_off');
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved by the accountant (fixture)' });
});

const S = {};
await check('M03 fixture: two buildings, two monthly leases run by two managers, one owner payout proposed', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Money Owner', phone: '0544100001' })).id;
  S.t1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant One', phone: '0544100002' })).id;
  S.t2 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Two', phone: '0544100003' })).id;
  S.b1 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'North Court', manager_user_id: U.mgr1 })).id;
  S.b2 = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'South Court', manager_user_id: U.mgr2 })).id;
  S.u1 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'N-1', building_id: S.b1 })).id;
  S.u2 = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'S-1', building_id: S.b2 })).id;
  for (const unit of [S.u1, S.u2]) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2026-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-900', owner_party_id: S.owner, starts_on: '2026-01-01', units: [S.u1, S.u2],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '5', vat_percent: '0', can_collect_rent: true, can_sign_leases: true, repair_limit: '1000' } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  const lease = async (unit, party, number) => {
    const id = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: unit, party_id: party, number, starts_on: day(-70),
      ends_on: day(294), annual_rent: '120000', payment_cycle: 'monthly' })).id;
    await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: id });
    await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: id });
    await call(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: id, ejar_number: 'EJ-' + number });
    await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: id });
    await call(U.acct, 'app_pm_rent_action', 'schedule', { lease_id: id });
    return id;
  };
  S.l1 = await lease(S.u1, S.t1, 'L-901');
  S.l2 = await lease(S.u2, S.t2, 'L-902');
  // L-901 pays 12,000 (the first month and 2,000 of the second); L-902 pays nothing.
  S.rec = (await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l1, amount: '12000', received_on: day(-1), method: 'bank_transfer', reference: 'TRX-901' })).id;
  S.pending = (await call(U.acct, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l2, amount: '500', received_on: day(0), method: 'cash' })).id;
});

await check('M04 the tenant receipt is refused before verification and shows verification\'s own split after it', async () => {
  assert.equal(await refusal(U.acct, 'app_pm_rent_receipt_document', S.rec), 'receipt_not_verified');
  const dues = (await call(U.acct, 'app_pm_rent', { lease: S.l1 })).dues;
  await call(U.acct, 'app_pm_rent_action', 'receipt_verify', { id: S.rec });
  const doc = await call(U.acct, 'app_pm_rent_receipt_document', S.rec);
  assert.equal(n(doc.receipt.amount), 12000);
  assert.equal(doc.lease.number, 'L-901');
  assert.equal(doc.tenant.name, 'Tenant One');
  assert.equal(doc.unit.label, 'N-1');
  assert.deepEqual(doc.allocations.map((x) => [x.due_id, n(x.amount)]), [[dues[0].id, 10000], [dues[1].id, 2000]], 'oldest due first, as verification allocates');
  assert.equal(n(doc.credit_added), 0);
  assert.equal(await refusal(U.maint, 'app_pm_rent_receipt_document', S.rec), 'permission_required', 'no rent access, no receipt');
  assert.equal(await refusal(U.acct, 'app_pm_rent_receipt_document', uuid(7777)), 'receipt_not_found');
});

await check('M05 Collections as an account: late since, this month, next due, last payment, open promise, building', async () => {
  await call(U.acct, 'app_pm_rent_action', 'promise_add', { lease_id: S.l2, amount: '10000', promised_on: day(2), note: 'Transfer on Monday' });
  const read = await call(U.boss, 'app_pm_rent_accounts');
  const a1 = read.accounts.find((x) => x.id === S.l1), a2 = read.accounts.find((x) => x.id === S.l2);
  const rent1 = (await call(U.boss, 'app_pm_rent', { lease: S.l1 })), dues1 = rent1.dues;
  const firstOpen = dues1.find((d) => n(d.left) > 0);
  assert.equal(a1.building.id, S.b1);
  assert.equal(a1.tenant_id, S.t1);
  assert.equal(a1.unit_id, S.u1);
  assert.equal(a1.last_paid_on, day(-1));
  assert.equal(a1.late_since, firstOpen.due_on < today ? firstOpen.due_on : null);
  assert.equal(a1.partial, n(firstOpen.allocated) > 0 && firstOpen.due_on <= today);
  const next = dues1.filter((d) => n(d.left) > 0 && d.due_on >= today).map((d) => d.due_on).sort()[0] ?? null;
  assert.equal(a1.next_due_on, next);
  const month = today.slice(0, 7);
  const inMonth = dues1.filter((d) => String(d.due_on).slice(0, 7) === month);
  assert.equal(n(a1.month_due), inMonth.reduce((s, d) => s + n(d.amount), 0));
  assert.equal(n(a1.month_paid), inMonth.reduce((s, d) => s + n(d.allocated), 0));
  assert.equal(n(a2.pending_count), 1);
  assert.equal(n(a2.promise.amount), 10000);
  assert.equal(a2.promise.promised_on, day(2));
  const mine = await call(U.mgr1, 'app_pm_rent_accounts');
  assert.deepEqual(mine.accounts.map((x) => x.id), [S.l1], 'a property manager sees only the leases they run');
});

await check('M06 Today: figures and cards follow the reader\'s rent scope; payouts need finance', async () => {
  const avail = n((await call(U.acct, 'app_pm_finance', {})).owners.find((o) => o.id === S.owner).position.available);
  assert.ok(avail > 0, 'the owner has money available after the verified receipt');
  S.settlement = (await call(U.acct, 'app_pm_finance_action', 'settlement_propose', { owner_party_id: S.owner, amount: String(Math.min(1000, avail)) })).id;
  const boss = await call(U.boss, 'app_pm_today_money');
  const balances = await Promise.all([S.l1, S.l2].map(async (l) => (await call(U.boss, 'app_pm_rent', { lease: l })).leases[0].balance));
  const lateTotal = balances.reduce((s, b) => s + n(b.overdue), 0);
  assert.equal(n(boss.money.late_total), lateTotal);
  assert.equal(n(boss.money.late_leases), balances.filter((b) => n(b.overdue) > 0).length);
  assert.equal(n(boss.late_rent.count), n(boss.money.late_leases));
  assert.ok(n(boss.money.due_month) >= n(boss.money.collected_month));
  assert.ok(boss.money.payable_owners !== null, 'the Manager sees finance');
  // BW-R1-01: what can be paid now, as Finance shows it (after uncollected rent, reserve and the proposed payout), never the book balance.
  const owners = (await call(U.acct, 'app_pm_finance', {})).owners;
  const canPay = owners.reduce((s, o) => s + n(o.position?.available), 0);
  const books = owners.reduce((s, o) => s + n(o.position?.payable), 0);
  assert.equal(n(boss.money.payable_owners), canPay, 'Today shows the owners\' available position');
  assert.ok(n(boss.money.payable_owners) < books, 'the proposed payout and uncollected rent are not counted as payable');
  assert.equal(n(boss.receipts.count), 1);
  assert.equal(n(boss.receipts.total), 500);
  for (const row of boss.late_rent.rows) assert.ok(row.tenant?.name && row.since, 'each late line names the tenant and since when');
  // RV-R1-02: the card links the unit, so each line carries the unit's id and label (the shape the screen reads).
  for (const row of boss.late_rent.rows) assert.ok(row.unit?.id && row.unit?.label, 'each late line carries the unit id and label');
  const mgr1 = await call(U.mgr1, 'app_pm_today_money');
  assert.equal(n(mgr1.receipts.count), 0, 'the pending receipt is on a lease mgr1 does not run');
  assert.equal(mgr1.payouts, null, 'no finance access, no payouts card');
  assert.equal(mgr1.money.payable_owners, null, 'no finance access, no owner figure');
  assert.ok(mgr1.late_rent.rows.every((r) => r.lease_id === S.l1));
  const maint = await call(U.maint, 'app_pm_today_money');
  assert.equal(maint.money, null, 'no rent access, no money figures');
  assert.equal(maint.late_rent, null);
  assert.equal(n(boss.payouts.count), 1);
  assert.equal(boss.payouts.rows[0].id, S.settlement);
  assert.equal(boss.payouts.rows[0].owner.name, 'Money Owner');
  assert.equal(boss.payouts.rows[0].status, 'proposed');
});

await check('M07 a contact is logged once per request, sends nothing, and shows in the follow-up log with promises', async () => {
  const before = n(await scalar('select count(*) from app_pm_log'));
  const payload = { lease_id: S.l2, channel: 'call', note: 'Answered, asked until month end', request_id: 'contact-req-1' };
  assert.equal(await refusal(U.maint, 'app_pm_rent_contact_log', payload), 'permission_required');
  assert.equal(await refusal(U.acct, 'app_pm_rent_contact_log', { ...payload, channel: 'pigeon' }), 'contact_channel');
  assert.equal(await refusal(U.acct, 'app_pm_rent_contact_log', { ...payload, note: ' ' }), 'contact_note');
  assert.equal(await refusal(U.mgr1, 'app_pm_rent_contact_log', payload), 'lease_not_found', 'not a lease mgr1 runs');
  const a = await call(U.acct, 'app_pm_rent_contact_log', payload);
  const b = await call(U.acct, 'app_pm_rent_contact_log', payload);
  assert.equal(a.duplicate, false);
  assert.equal(b.duplicate, true);
  assert.equal(String(a.id), String(b.id));
  const logged = n(await scalar(`select count(*) from app_pm_log where action = 'contact_logged'`));
  assert.equal(logged, 1);
  assert.ok(n(await scalar('select count(*) from app_pm_log')) > before);
  const log = await call(U.boss, 'app_pm_rent_followups', S.l2);
  assert.deepEqual(log.entries.map((e) => e.action), ['contact_logged', 'promise_added']);
  assert.equal(log.entries[0].reason, 'Answered, asked until month end');
  assert.equal(log.entries[0].details.channel, 'call');
  assert.equal(log.entries[0].actor.id, U.acct);
  assert.equal(await refusal(U.mgr1, 'app_pm_rent_followups', S.l2), 'lease_not_found');
  assert.equal(await refusal(U.maint, 'app_pm_rent_followups', S.l2), 'permission_required');
});

await check('M08 the reads write nothing', async () => {
  const before = await q(`select (select count(*) from app_pm_log) a, (select count(*) from app_pm_allocations) b, (select count(*) from app_pm_journals) c,
    (select coalesce(sum(allocated),0) from app_pm_dues) d`);
  await call(U.boss, 'app_pm_today_money');
  await call(U.boss, 'app_pm_rent_accounts');
  await call(U.boss, 'app_pm_rent_followups', S.l2);
  await call(U.boss, 'app_pm_rent_receipt_document', S.rec);
  const after = await q(`select (select count(*) from app_pm_log) a, (select count(*) from app_pm_allocations) b, (select count(*) from app_pm_journals) c,
    (select coalesce(sum(allocated),0) from app_pm_dues) d`);
  assert.deepEqual(after, before);
  for (const fn of ['app_pm_today_money()', 'app_pm_rent_accounts(uuid)', 'app_pm_rent_followups(uuid)', 'app_pm_rent_receipt_document(uuid)']) {
    assert.equal(await scalar(`select provolatile from pg_proc where oid = 'public.${fn}'::regprocedure`), 's', fn + ' is STABLE');
  }
  assert.equal(await scalar(`select has_function_privilege('anon', 'public.app_pm_rent_contact_log(jsonb)', 'execute')`), false);
});

console.log(`${passed} pm daily money checks passed`);
if (process.exitCode) process.exit(process.exitCode);
