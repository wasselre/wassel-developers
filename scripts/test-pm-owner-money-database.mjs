// Local PGlite checks for owner statement → owner payment and closing a month (migration *_pm_owner_money.sql,
// docs/pm-owner-money.md): the approver key goes only to the roles that already settled owner payments, a payment
// proposed from an issued statement links to it and is capped by its closing balance and by what can be paid now,
// a different person holding the approver key approves and records the bank transfer in one step (the table refuses
// anyone else on every path), cancelling frees the statement, and the month
// close read shows the due rent still out of the books, the reconciliation and the closed state. Synthetic data only.
// Run with: node scripts/test-pm-owner-money-database.mjs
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

// What the real chain has and this test database does not (as scripts/test-pm-daily-money-database.mjs).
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
for (const suffix of ['_pm_contract_requests.sql', '_pm_daily_money.sql', '_pm_repairs_contractors_bills.sql']) await load(suffix);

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
const refusal = async (user, fn, ...args) => { try { await call(user, fn, ...args); return null; } catch (e) { return String(e.message).split(':')[0]; } };
const n = (v) => Number(v);

// ---------------------------------------------------------------- people (before this migration)
const U = { boss: uuid(701), acct: uuid(702), proposer: uuid(703), approver: uuid(704), viewer: uuid(705) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const PM = await scalar(`select id from app_workspaces where kind = 'property'`);
const member = async (user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [PM, user]);
const roleId = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, key]);
const joinRole = async (role, user) => db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(user), role]);
const customRole = async (key, keys) => {
  const id = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort) values ($1, $2, $2, $2, 'test', 70) returning id`, [PM, key]);
  for (const k of keys) await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, 'all')`, [id, k]);
  return id;
};
await joinRole(await roleId('manager'), U.boss);
await joinRole(await roleId('accountant'), U.acct);
// An owner-payments clerk the office made before: sees finance and settles owner payments, nothing else.
const clerk = await customRole('test_owner_payments', ['pm.finance.view', 'pm.finance.settle']);
await joinRole(clerk, U.proposer);
await joinRole(await customRole('test_finance_viewer', ['pm.finance.view']), U.viewer);

const grants = async () => q(`select r.key role, rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  where r.workspace_id = $1 order by 1, 2`, [PM]);
const heldBefore = await grants();
await load('_pm_owner_money.sql');
const heldAfter = await grants();

const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const prevMonth = (() => { const d = new Date(Date.parse(today.slice(0, 7) + '-01T00:00:00Z') - 86400000); return d.toISOString().slice(0, 7); })();
const lastOf = (period) => new Date(Date.parse(period + '-01T00:00:00Z') + 32 * 86400000).toISOString().slice(0, 7) + '-01';

// ---------------------------------------------------------------- checks
await check('O01 the approver key goes to every role that settled owner payments, and nothing else changes', async () => {
  const roles = [...new Set(heldAfter.map((r) => r.role))];
  const holds = (rows, role, key) => rows.some((r) => r.role === role && r.k === key);
  for (const role of roles) assert.equal(holds(heldAfter, role, 'pm.finance.settle_approve'), holds(heldBefore, role, 'pm.finance.settle'), role);
  assert.ok(holds(heldAfter, 'test_owner_payments', 'pm.finance.settle_approve'), 'a custom role with the old key gets the new one');
  assert.ok(holds(heldAfter, 'accountant', 'pm.finance.settle_approve'));
  assert.deepEqual(heldAfter.filter((r) => r.k !== 'pm.finance.settle_approve'), heldBefore, 'every earlier grant is unchanged');
  const cat = await q(`select key, label_en, label_ar from app_permission_catalog where key in ('pm.finance.settle', 'pm.finance.settle_approve') order by key`);
  assert.equal(cat.length, 2);
  assert.match(cat[0].label_en, /^Propose owner payments/);
  assert.match(cat[1].label_en, /^Approve owner payments and record/);
  assert.ok(/[؀-ۿ]/.test(cat[1].label_ar));
  // The owner now splits the clerk's role: it proposes; a separate approver role approves and records.
  await db.query(`delete from app_workspace_role_permissions where role_id = $1 and permission_key = 'pm.finance.settle_approve'`, [clerk]);
  await joinRole(await customRole('test_owner_payment_approver', ['pm.finance.view', 'pm.finance.settle_approve']), U.approver);
});

const S = {};
await check('O02 fixture: an owner with an opening balance, a unit under an agreement and a monthly lease', async () => {
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved by the accountant (fixture)' });
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Statement Owner', phone: '0544200001' })).id;
  S.tenant = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Monthly Tenant', phone: '0544200002' })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Owner Court', manager_user_id: U.boss })).id;
  S.u = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'O-1', building_id: S.b })).id;
  await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.u, party_id: S.owner, share: '100', effective_from: '2026-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-910', owner_party_id: S.owner, starts_on: '2026-01-01', units: [S.u],
    terms: { fee_basis: 'percent_of_collected', fee_percent: '5', vat_percent: '0', can_collect_rent: true, can_sign_leases: true, repair_limit: '1000' } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  S.lease = (await call(U.boss, 'app_pm_leasing_action', 'lease_draft', { pm_unit_id: S.u, party_id: S.tenant, number: 'L-910', starts_on: day(-70),
    ends_on: day(294), annual_rent: '120000', payment_cycle: 'monthly' })).id;
  await call(U.boss, 'app_pm_leasing_action', 'version_submit', { lease_id: S.lease });
  await call(U.boss, 'app_pm_leasing_action', 'version_approve', { lease_id: S.lease });
  await call(U.boss, 'app_pm_leasing_action', 'ejar_record', { lease_id: S.lease, ejar_number: 'EJ-L-910' });
  await call(U.boss, 'app_pm_leasing_action', 'activate', { lease_id: S.lease });
  await call(U.acct, 'app_pm_rent_action', 'schedule', { lease_id: S.lease });
  // 50,000 owed to the owner from before the system, entered by the accountant and signed off by the manager.
  const opening = (await call(U.acct, 'app_pm_finance_action', 'opening_add', { kind: 'owner_balance', party_id: S.owner, amount: '50000', as_of: day(-60) })).id;
  await call(U.boss, 'app_pm_finance_action', 'opening_signoff', { id: opening });
  const position = (await call(U.acct, 'app_pm_finance', {})).owners.find((o) => o.id === S.owner).position;
  assert.equal(n(position.available), 50000);
});

await check('O03 a payment proposed from an issued statement links to it, at most its closing balance and what can be paid now', async () => {
  // A direct proposal from before (the old action) holds 20,000 of the 50,000 the owner can be paid.
  S.direct = (await call(U.acct, 'app_pm_finance_action', 'settlement_propose', { owner_party_id: S.owner, amount: '20000' })).id;
  S.st1 = (await call(U.acct, 'app_pm_finance_action', 'statement_issue', { owner_party_id: S.owner, from: day(-90), to: today })).id;
  const listed = (await call(U.viewer, 'app_pm_owner_statements', S.owner)).statements;
  assert.equal(listed.length, 1);
  assert.equal(n(listed[0].closing), 50000);
  assert.equal(listed[0].payment, null);
  assert.equal(listed[0].version_no, 1);
  assert.equal(listed[0].issuer.name, 'acct');
  const propose = (amount, user = U.proposer, statement = S.st1) => call(user, 'app_pm_owner_payment_action', 'propose', { statement_id: statement, amount });
  assert.equal(await refusal(U.proposer, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st1, amount: '50000.01' }), 'settlement_over_statement');
  assert.equal(await refusal(U.proposer, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st1, amount: '30000.01' }), 'settlement_over');
  assert.equal(await refusal(U.proposer, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st1, amount: '0' }), 'payment_amount');
  assert.equal(await refusal(U.approver, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st1, amount: '100' }), 'permission_required');
  assert.equal(await refusal(U.viewer, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st1, amount: '100' }), 'permission_required');
  assert.equal(await refusal(U.proposer, 'app_pm_owner_payment_action', 'propose', { statement_id: uuid(999), amount: '100' }), 'statement_not_found');
  S.pay1 = (await propose('30000')).id;
  assert.equal(await refusal(U.proposer, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st1, amount: '1' }), 'statement_paid');
  const flow = await call(U.viewer, 'app_pm_owner_payment', { statement_id: S.st1 });
  assert.equal(flow.statement.id, S.st1);
  assert.equal(n(flow.statement.values.closing), 50000);
  assert.equal(flow.statement.values.position, undefined, 'the issued values without the position at issue time');
  assert.equal(flow.settlement.id, S.pay1);
  assert.equal(flow.settlement.statement_id, S.st1);
  assert.equal(flow.settlement.status, 'proposed');
  assert.equal(flow.settlement.proposer.name, 'proposer');
  assert.equal(n(flow.position.available), 0, '50,000 less the two pending proposals');
  assert.deepEqual(flow.can, { settle: false, settle_approve: false, system_owner: false }, 'a viewer sees the flow but can act on nothing');
  const bySettlement = await call(U.viewer, 'app_pm_owner_payment', { settlement_id: S.pay1 });
  assert.equal(bySettlement.statement.id, S.st1, 'the payment opens its statement');
  const direct = await call(U.viewer, 'app_pm_owner_payment', { settlement_id: S.direct });
  assert.equal(direct.statement, null, 'a payment proposed without a statement has none');
  assert.equal(direct.owner.name, 'Statement Owner');
  assert.equal((await call(U.viewer, 'app_pm_owner_statements', S.owner)).statements[0].payment.id, S.pay1);
  const finance = await call(U.acct, 'app_pm_finance', {});
  assert.equal(finance.settlements.find((s) => s.id === S.pay1).statement_id, S.st1, 'the Owner payments list carries the link');
  const log = await q(`select action, details from app_pm_log where entity = 'statement' and entity_id = $1`, [S.st1]);
  assert.ok(log.some((l) => l.action === 'settlement_proposed' && l.details.settlement_id === S.pay1));
});

await check('O04 only someone else holding the approver key approves, and records the bank transfer in the same step', async () => {
  const act = (user, payload, action = 'approve_record') => refusal(user, 'app_pm_owner_payment_action', action, payload);
  assert.equal(await act(U.proposer, { id: S.pay1, reference: 'TRX-1' }), 'permission_required', 'the proposer has no approver key');
  // The old two-step actions are held to the same rule by the table.
  assert.equal(await refusal(U.proposer, 'app_pm_finance_action', 'settlement_approve', { id: S.direct }), 'permission_required');
  // Someone holding both keys still never approves what they proposed.
  assert.equal(await act(U.acct, { id: S.direct, reference: 'TRX-2' }), 'four_eyes');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'settlement_approve', { id: S.direct }), 'four_eyes');
  assert.equal(await act(U.approver, { id: S.pay1 }), 'payment_reference');
  assert.equal(await act(U.approver, { id: S.pay1, reference: 'TRX-3', paid_on: day(1) }), 'date_future');
  assert.equal(await act(U.approver, { id: uuid(998), reference: 'TRX-3' }), 'settlement_not_found');
  const journals = n(await scalar('select count(*) from app_pm_journals'));
  const done = await call(U.approver, 'app_pm_owner_payment_action', 'approve_record', { id: S.pay1, reference: 'TRX-3', paid_on: today });
  assert.equal(done.ok, true);
  assert.equal(n(await scalar('select count(*) from app_pm_journals')), journals + 1, 'one journal');
  const row = (await q(`select status, approved_by, recorded_by, reference, paid_on::text, journal_id from app_pm_settlements where id = $1`, [S.pay1]))[0];
  assert.deepEqual({ ...row, journal_id: !!row.journal_id }, { status: 'recorded', approved_by: U.approver, recorded_by: U.approver, reference: 'TRX-3', paid_on: today, journal_id: true });
  const lines = await q(`select account, debit::numeric d, credit::numeric c, party_id from app_pm_journal_lines where journal_id = $1 order by account`, [row.journal_id]);
  assert.deepEqual(lines.map((l) => [l.account, n(l.d), n(l.c)]), [['office_cash', 0, 30000], ['owner_payable', 30000, 0]]);
  const actions = (await q(`select action from app_pm_log where entity = 'settlement' and entity_id = $1 order by at, id`, [S.pay1])).map((l) => l.action);
  assert.deepEqual(actions, ['settlement_proposed', 'settlement_approved', 'settlement_recorded']);
  assert.equal(await act(U.approver, { id: S.pay1, reference: 'TRX-3' }), 'settlement_state', 'recorded once');
  const flow = await call(U.viewer, 'app_pm_owner_payment', { statement_id: S.st1 });
  assert.equal(flow.settlement.status, 'recorded');
  assert.equal(flow.settlement.approver.name, 'approver');
  assert.equal(n(flow.statement.values.closing), 50000, 'the issued statement keeps its values');
  assert.equal(n((await call(U.acct, 'app_pm_owner_statement', S.owner, day(-90), today)).closing), 20000, 'the live balance moved');
});

await check('O05 cancelling a proposal needs a reason and frees its statement for a new proposal', async () => {
  assert.equal(await refusal(U.approver, 'app_pm_owner_payment_action', 'cancel', { id: S.direct }), 'reason_required');
  assert.equal(await refusal(U.viewer, 'app_pm_owner_payment_action', 'cancel', { id: S.direct, reason: 'Wrong amount' }), 'permission_required');
  await call(U.approver, 'app_pm_owner_payment_action', 'cancel', { id: S.direct, reason: 'Paid with the statement instead' });
  assert.equal(await scalar(`select status from app_pm_settlements where id = $1`, [S.direct]), 'cancelled');
  S.st2 = (await call(U.acct, 'app_pm_finance_action', 'statement_issue', { owner_party_id: S.owner, from: day(-90), to: today })).id;
  const v2 = (await call(U.viewer, 'app_pm_owner_statements', S.owner)).statements.find((s) => s.id === S.st2);
  assert.equal(v2.version_no, 2);
  assert.equal(n(v2.closing), 20000);
  const wrong = (await call(U.proposer, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st2, amount: '15000' })).id;
  await call(U.proposer, 'app_pm_owner_payment_action', 'cancel', { id: wrong, reason: 'Typed the wrong amount' });
  S.pay2 = (await call(U.proposer, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st2, amount: '20000' })).id;
  const flow = await call(U.viewer, 'app_pm_owner_payment', { statement_id: S.st2 });
  assert.equal(flow.settlement.id, S.pay2);
  assert.deepEqual(flow.earlier.map((s) => [s.id, s.status, s.cancel_reason]), [[wrong, 'cancelled', 'Typed the wrong amount']]);
  assert.equal(await refusal(U.approver, 'app_pm_owner_payment_action', 'cancel', { id: S.pay1, reason: 'Too late' }), 'settlement_state', 'a recorded payment is not cancelled');
});

await check('O06 the month close read shows due rent out of the books, the reconciliation and the closed state; it writes nothing', async () => {
  const before = await q(`select (select count(*) from app_pm_log) a, (select count(*) from app_pm_journals) b`);
  const m = await call(U.viewer, 'app_pm_month_close', prevMonth);
  assert.deepEqual(await q(`select (select count(*) from app_pm_log) a, (select count(*) from app_pm_journals) b`), before, 'the read writes nothing');
  assert.equal(m.period, prevMonth);
  assert.equal(m.over, true);
  assert.equal(m.status, 'open');
  assert.ok(n(m.unbooked.count) > 0, 'the lease\'s rent up to the month\'s end is not in the books yet');
  assert.ok(n(m.unbooked.amount) > 0);
  assert.equal(m.reconcile.ok, true);
  assert.equal(m.can.manage, false, 'a viewer may read but not close');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'period_close', { period: prevMonth }), 'dues_not_accrued');
  const until = new Date(Date.parse(lastOf(prevMonth) + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  assert.equal(m.to, until);
  await call(U.acct, 'app_pm_finance_action', 'accrue_dues', { until });
  const booked = await call(U.acct, 'app_pm_month_close', prevMonth);
  assert.equal(n(booked.unbooked.count), 0);
  assert.ok(n(booked.booked.count) > 0, 'this month\'s dues now in the books');
  assert.equal(booked.reconcile.ok, true);
  assert.equal(booked.can.manage, true);
  await call(U.acct, 'app_pm_finance_action', 'period_close', { period: prevMonth });
  const closed = await call(U.viewer, 'app_pm_month_close', prevMonth);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.closer.name, 'acct');
  assert.ok(closed.closed_at);
  const current = await call(U.viewer, 'app_pm_month_close', today.slice(0, 7));
  assert.equal(current.over, false, 'the current month has not ended');
  assert.ok(!current.unbooked.last_due || current.unbooked.last_due <= today, 'a running month counts only what booking can reach today');
  assert.equal(await refusal(U.viewer, 'app_pm_month_close', '2026-13'), 'period_value');
  await call(U.acct, 'app_pm_finance_action', 'period_reopen', { period: prevMonth, reason: 'Late bank statement' });
  const reopened = await call(U.viewer, 'app_pm_month_close', prevMonth);
  assert.equal(reopened.status, 'reopened');
  assert.equal(reopened.reopen_reason, 'Late bank statement');
});

await check('O07 grants, reads stay read-only, and a job without a signed-in person is not stopped by the table', async () => {
  for (const fn of ['app_pm_owner_statements(uuid)', 'app_pm_owner_payment(jsonb)', 'app_pm_month_close(text)']) {
    assert.equal(await scalar(`select provolatile from pg_proc where oid = 'public.${fn}'::regprocedure`), 's', fn + ' is STABLE');
    assert.equal(await scalar(`select has_function_privilege('anon', 'public.${fn}', 'execute')`), false, fn);
    assert.equal(await scalar(`select has_function_privilege('authenticated', 'public.${fn}', 'execute')`), true, fn);
  }
  assert.equal(await scalar(`select has_function_privilege('anon', 'public.app_pm_owner_payment_action(text, jsonb)', 'execute')`), false);
  assert.equal(await scalar(`select has_function_privilege('authenticated', 'app_private.pm_settlement_duties()', 'execute')`), false);
  // A server job (no person) may still move a payment, as before the trigger.
  await db.query(`update app_pm_settlements set status = 'approved', approved_at = now() where id = $1`, [S.pay2]);
  assert.equal(await scalar(`select status from app_pm_settlements where id = $1`, [S.pay2]), 'approved');
  // An approved payment from before is recorded by the approver in the same one step.
  await call(U.approver, 'app_pm_owner_payment_action', 'approve_record', { id: S.pay2, reference: 'TRX-4' });
  assert.equal(await scalar(`select status from app_pm_settlements where id = $1`, [S.pay2]), 'recorded');
  assert.equal(await refusal(U.acct, 'app_pm_owner_payment_action', 'nothing', {}), 'unknown_action');
});

await check('O08 a saved bill names its units with their building for a finance reader without the portfolio permission', async () => {
  const bill = (await q(`insert into app_pm_bills (workspace_id, supplier_party_id, description, amount, bill_date, basis)
    values ($1, $2, 'Lift repair (fixture)', 100, $3, 'unit') returning id`, [PM, S.tenant, today]))[0].id;
  await db.query(`insert into app_pm_bill_parts (bill_id, pm_unit_id, amount, weight, denominator, owners) values ($1, $2, 100, 1, 1, '[]')`, [bill, S.u]);
  const read = await call(U.viewer, 'app_pm_bill_units', bill);
  assert.deepEqual(read.units.map((u) => [u.id, u.label, u.building_en]), [[S.u, 'O-1', 'Owner Court']]);
  assert.equal(await scalar(`select provolatile from pg_proc where oid = 'public.app_pm_bill_units(uuid)'::regprocedure`), 's');
  assert.equal(await scalar(`select has_function_privilege('anon', 'public.app_pm_bill_units(uuid)', 'execute')`), false);
  assert.equal(await refusal(U.viewer, 'app_pm_bill_units', uuid(998)), 'bill_not_found');
  const stranger = uuid(706);
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [stranger, 'stranger', 'stranger@example.test', uuid(100)]);
  await member(stranger);
  assert.equal(await refusal(stranger, 'app_pm_bill_units', bill), 'permission_required', 'a member without the finance key reads no names');
});

await check('O09 approving checks again what can be paid now: a charge posted after the proposal stops an approval above it', async () => {
  const opening = (await call(U.acct, 'app_pm_finance_action', 'opening_add', { kind: 'owner_balance', party_id: S.owner, amount: '3000', as_of: day(-1) })).id;
  await call(U.boss, 'app_pm_finance_action', 'opening_signoff', { id: opening });
  S.st3 = (await call(U.acct, 'app_pm_finance_action', 'statement_issue', { owner_party_id: S.owner, from: day(-90), to: today })).id;
  const flow = await call(U.viewer, 'app_pm_owner_payment', { statement_id: S.st3 });
  const amount = Math.min(n(flow.statement.values.closing), n(flow.position.available));
  assert.ok(amount >= 2500, 'the new balance can be paid');
  const pay = (await call(U.proposer, 'app_pm_owner_payment_action', 'propose', { statement_id: S.st3, amount: String(amount) })).id;
  // A supplier charge against the owner lands after the proposal and before the approval.
  await db.query(`select app_private.pm_post('bill', $1::uuid, $2::date, 'Charge after the proposal (fixture)', $3::jsonb)`, [uuid(997), today,
    JSON.stringify([{ account: 'owner_payable', party_id: S.owner, debit: 2000 }, { account: 'office_cash', credit: 2000 }])]);
  assert.equal(await refusal(U.approver, 'app_pm_owner_payment_action', 'approve_record', { id: pay, reference: 'TRX-5' }), 'settlement_over');
  assert.equal(await scalar(`select status from app_pm_settlements where id = $1`, [pay]), 'proposed', 'nothing recorded');
  await call(U.approver, 'app_pm_owner_payment_action', 'cancel', { id: pay, reason: 'Balance fell after a supplier charge' });
});

await check('O10 a reconciliation difference is named (lease number and unit), on month close and on the Reconcile read', async () => {
  // A tenant ledger entry with no due behind it: the ledger no longer equals the dues.
  await db.query(`select app_private.pm_post('adjustment', NULL, $1::date, 'Ledger entry without a due (fixture)', $2::jsonb)`, [today,
    JSON.stringify([{ account: 'tenant_receivable', lease_id: S.lease, debit: 12.34 }, { account: 'office_cash', credit: 12.34 }])]);
  for (const read of [(await call(U.viewer, 'app_pm_month_close', prevMonth)).reconcile, await call(U.viewer, 'app_pm_reconcile')]) {
    assert.equal(read.ok, false);
    const ledger = read.checks.find((c) => c.check === 'tenant_ledger');
    assert.equal(ledger.ok, false);
    assert.deepEqual(ledger.exceptions.map((e) => [e.kind, e.id, e.number, e.unit]), [['lease', S.lease, 'L-910', 'O-1']]);
    assert.ok('ledger' in ledger.exceptions[0] && 'dues' in ledger.exceptions[0]);
    assert.deepEqual(read.checks.map((c) => c.check), ['journals_balance', 'tenant_ledger', 'receipts_posted', 'supplier_bills', 'deposits'], 'the same checks, in order');
  }
  assert.equal(await scalar(`select has_function_privilege('authenticated', 'app_private.pm_reconcile_named()', 'execute')`), false);
});

await check('O11 the old record action follows the same duties: the approver key, and never the proposer, even after another approval', async () => {
  const oldPath = async (user) => (await call(user, 'app_pm_finance_action', 'settlement_propose', { owner_party_id: S.owner, amount: '100' })).id;
  // Proposed by the clerk (propose key only), approved by the manager on the old path.
  const a = await oldPath(U.proposer);
  await call(U.boss, 'app_pm_finance_action', 'settlement_approve', { id: a });
  assert.equal(await refusal(U.proposer, 'app_pm_finance_action', 'settlement_record', { id: a, reference: 'TRX-6' }), 'permission_required');
  // Proposed by the accountant (both keys), approved by the manager: the accountant still does not record it.
  const b = await oldPath(U.acct);
  await call(U.boss, 'app_pm_finance_action', 'settlement_approve', { id: b });
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'settlement_record', { id: b, reference: 'TRX-7' }), 'four_eyes');
  assert.equal(await refusal(U.acct, 'app_pm_owner_payment_action', 'approve_record', { id: b, reference: 'TRX-7' }), 'four_eyes');
  assert.equal(await scalar(`select status from app_pm_settlements where id = $1`, [b]), 'approved', 'nothing recorded');
  // Someone else holding the key records both.
  await call(U.approver, 'app_pm_owner_payment_action', 'approve_record', { id: a, reference: 'TRX-6' });
  await call(U.approver, 'app_pm_owner_payment_action', 'approve_record', { id: b, reference: 'TRX-7' });
  assert.deepEqual((await q(`select status from app_pm_settlements where id in ($1, $2)`, [a, b])).map((r) => r.status), ['recorded', 'recorded']);
});

console.log(`${passed} pm owner money checks passed`);
if (process.exitCode) process.exit(process.exitCode);
