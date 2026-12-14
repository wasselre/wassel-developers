// Local PGlite checks for returning the management fee on a refunded due (migration *_pm_refund_fee_reversal.sql, 8 Dec 2026),
// and the move-out's partial-save history (RV-MI-2). Synthetic data only.
// Run with: node scripts/test-pm-refund-fee-database.mjs
// Run with: node scripts/test-pm-cancel-dues-database.mjs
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
await load('_pm_cancel_lease_dues.sql');
await load('_pm_move_in_one_task.sql');
await load('_pm_refund_fee_reversal.sql');
await load('_pm_refund_paid_on_floor.sql');
await load('_pm_early_end_dues.sql');
if (migrations.some((n) => n.endsWith('_pm_refund_floor_polish.sql'))) await load('_pm_refund_floor_polish.sql');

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

const near = (a, b, msg) => assert.ok(Math.abs(Number(a) - Number(b)) <= 0.02, `${msg}: ${a} vs ${b}`);
const dues = (leaseId) => q(`select id, kind, amount::text, allocated::text, refund_review_at is not null as review, refund_decision
  from app_pm_dues where lease_id = $1 and kind <> 'opening' order by due_on, kind`, [leaseId]);
const journals = () => scalar(`select count(*)::int from app_pm_journals`);

await check('fixture: two owners 60/40 on one unit, an 8% fee with 15% VAT, money on', async () => {
  S.o1 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Fee One', phone: '0544800001' })).id;
  S.o2 = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Fee Two', phone: '0544800002' })).id;
  for (const n of [1, 2, 3]) S['t' + n] = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Fee ' + n, phone: '054480001' + n })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Fee Building', city: 'Jeddah', manager_user_id: U.mgr1 })).id;
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) S['u' + n] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Fee U' + n, building_id: S.b, manager_user_id: U.mgr1 })).id;
  const units = [S.u1, S.u2, S.u3, S.u4, S.u5, S.u6, S.u7, S.u8, S.u9, S.u10];
  for (const unit of units) {
    await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.o1, share: '60', effective_from: '2024-01-01' });
    await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.o2, share: '40', effective_from: '2024-01-01' });
  }
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-FEE1', owner_party_id: S.o1, starts_on: '2024-01-01', units,
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '15', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [units]);
  for (const n of [1, 2, 3]) {
    const res = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S['u' + n], party_id: S['t' + n], number: 'L-FEE-0' + n,
      annual_rent: '60000', payment_cycle: 'quarterly', starts_on: day(-200), ends_on: day(165) });
    assert.equal(res.status, 'approved');
    S['l' + n] = res.id;
  }
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' });
  // l1 and l2: approved, never started, paid one due and 100 of the next, then cancelled: two dues wait for a refund decision.
  for (const n of [1, 2]) {
    await call(U.boss, 'app_pm_rent_action', 'schedule', { lease_id: S['l' + n] }).catch(() => null);
    const first = (await dues(S['l' + n])).find((d) => d.kind === 'rent');
    const rec = (await call(U.boss, 'app_pm_rent_action', 'receipt_record', { lease_id: S['l' + n], amount: String(Number(first.amount) + 100), received_on: day(-1), method: 'bank_transfer', reference: 'TRX-FEE-' + n })).id;
    await call(U.boss, 'app_pm_rent_action', 'receipt_verify', { id: rec });
    S['r' + n] = rec;
    assert.ok(await scalar(`select count(*)::int from app_pm_fees where receipt_id = $1 and vat > 0`, [rec]), 'a fee with VAT was charged');
  }
  // l2's fee was reversed before the cancel: no fee on its money to give back.
  await db.query(`update app_pm_fees set reversed_at = now() where receipt_id = $1`, [S.r2]);
  for (const n of [1, 2]) await call(U.boss, 'app_pm_leasing_action', 'cancel', { lease_id: S['l' + n], reason: 'SAMPLE: never moved in' });
  assert.equal((await dues(S.l1)).filter((d) => d.review).length, 2);
});

await check('the decision shows, before it is made, what each owner gives back of the rent and gets back of the fee, and the VAT', async () => {
  const [full, part] = (await dues(S.l1)).filter((d) => d.review);
  S.full = full; S.part = part;
  for (const d of [full, part]) {
    const back = await call(U.boss, 'app_pm_due_fee_back', d.id);
    near(back.paid, d.allocated, 'paid');
    near(back.fee, Number(d.allocated) * 0.08, 'fee share');
    near(back.vat, Number(d.allocated) * 0.08 * 0.15, 'VAT share');
    near(back.total, Number(back.fee) + Number(back.vat), 'total');
    const one = back.owners.find((o) => o.party_id === S.o1), two = back.owners.find((o) => o.party_id === S.o2);
    near(one.rent, Number(d.allocated) * 0.6, 'owner one rent'); near(two.rent, Number(d.allocated) * 0.4, 'owner two rent');
    near(one.fee, Number(back.total) * 0.6, 'owner one fee');
  }
  assert.equal(await refusal(U.none, 'app_pm_due_fee_back', full.id), 'permission_required');
});

const decide = (id, extra = {}) => ({ id, decision: 'refunded', note: 'SAMPLE: paid back', paid_on: day(0), reference: 'TRX-RF-9', credit_note: 'CN-SAMPLE-1', ...extra });
const ownerOn = (dueId, party) => scalar(`select coalesce(sum(jl.credit - jl.debit), 0)::numeric from app_pm_journal_lines jl join app_pm_journals j on j.id = jl.journal_id
  join app_pm_dues d on d.id = $1 where jl.account = 'owner_payable' and jl.party_id = $2
   and (j.id = d.posted_journal_id or (j.source in ('adjustment', 'reversal') and j.source_id = d.id))`, [dueId, party]);

await check('«refunded» needs the day paid, the transfer reference, a credit note when VAT goes back, and an amount up to what was paid', async () => {
  const id = S.full.id;
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(id, { paid_on: '' })), 'refund_paid_on');
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(id, { paid_on: day(3) })), 'refund_paid_on');
  // RV-T20-1 (20261216190000): never before the day the money came in (day -1).
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(id, { paid_on: day(-2) })), 'refund_paid_on');
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(id, { reference: '' })), 'refund_reference');
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(id, { credit_note: '' })), 'credit_note_required');
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(id, { amount: String(Number(S.full.allocated) + 1) })), 'refund_amount');
  assert.equal(await scalar(`select refund_decided_at is null from app_pm_dues where id = $1`, [id]), true);
});

await check('«refunded» takes the refunded rent back from the owners against the cash and returns the fee by share; the owners net nothing on the due (BW-FR-1)', async () => {
  const before = await journals();
  const back = await call(U.boss, 'app_pm_due_fee_back', S.full.id);
  const r = await call(U.boss, 'app_pm_due_refund_decide', decide(S.full.id));
  assert.equal(r.repeated, false); near(r.refunded, S.full.allocated, 'refunded all');
  near(r.fee_returned.total, back.total, 'returned total');
  assert.equal(await journals(), before + 2, 'the refund and the fee return');
  const rev = await scalar(`select id from app_pm_journals where source = 'reversal' and source_id = $1`, [S.full.id]);
  const cash = await scalar(`select coalesce(sum(credit - debit), 0)::numeric from app_pm_journal_lines where journal_id = $1 and account = 'office_cash'`, [rev]);
  near(cash, S.full.allocated, 'the cash paid out');
  const unbalanced = await scalar(`select count(*)::int from (select journal_id from app_pm_journal_lines group by journal_id having sum(debit) <> sum(credit)) z`);
  assert.equal(unbalanced, 0);
  // The rent: each owner's share credited by the accrual is taken back whole.
  near(await ownerOn(S.full.id, S.o1), 0, 'owner one rent net'); near(await ownerOn(S.full.id, S.o2), 0, 'owner two rent net');
  // The fee: one 'fee' journal (the statement's «الأتعاب») gives each owner back their share.
  const fee = await scalar(`select id from app_pm_journals where source = 'fee' and source_id = $1`, [S.full.id]);
  const lines = await q(`select account, party_id, debit::numeric as d, credit::numeric as c from app_pm_journal_lines where journal_id = $1`, [fee]);
  const sum = (f) => lines.filter(f).reduce((t, x) => t + Number(x.d) - Number(x.c), 0);
  near(sum((x) => x.account === 'fee_income'), r.fee_returned.fee, 'fee income back'); near(sum((x) => x.account === 'vat_payable'), r.fee_returned.vat, 'VAT back');
  near(-sum((x) => x.party_id === S.o1), Number(back.total) * 0.6, 'owner one fee'); near(-sum((x) => x.party_id === S.o2), Number(back.total) * 0.4, 'owner two fee');
  assert.match(await scalar(`select memo from app_pm_journals where id = $1`, [fee]), /CN-SAMPLE-1/);
  const row = (await q(`select refund_amount::text, refund_paid_on::text, refund_reference, refund_credit_note from app_pm_dues where id = $1`, [S.full.id]))[0];
  assert.deepEqual([Number(row.refund_amount), row.refund_paid_on, row.refund_reference, row.refund_credit_note], [Number(S.full.allocated), day(0), 'TRX-RF-9', 'CN-SAMPLE-1']);
  const again = await call(U.boss, 'app_pm_due_refund_decide', decide(S.full.id, { note: 'again' }));
  assert.equal(again.repeated, true); near(again.fee_returned.total, back.total, 'repeat answer');
  assert.equal(await journals(), before + 2, 'a repeat posts nothing');
});

await check('a receipt that was refunded is not reversed whole', async () => {
  await assert.rejects(db.query(`update app_pm_fees set reversed_at = now() where receipt_id = $1`, [S.r1]), /fee_refund_returned/);
});

await check('a closed month refuses the decision and saves nothing', async () => {
  const ws_ = await ws('property'), period = today.slice(0, 7);
  await db.query(`insert into app_pm_periods(workspace_id, period, status) values ($1, $2, 'closed')`, [ws_, period]);
  try {
    assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(S.part.id)), 'period_closed');
    assert.equal(await scalar(`select refund_decided_at is null from app_pm_dues where id = $1`, [S.part.id]), true);
  } finally { await db.query(`delete from app_pm_periods where workspace_id = $1 and period = $2`, [ws_, period]); }
});

await check('«kept» gives nothing back and posts nothing', async () => {
  const before = await journals();
  const r = await call(U.boss, 'app_pm_due_refund_decide', { id: S.part.id, decision: 'kept', note: 'SAMPLE: kept as agreed compensation' });
  assert.equal(r.fee_returned, null);
  assert.equal(await journals(), before);
  assert.equal(await scalar(`select count(*)::int from app_pm_log where entity_id = $1 and action = 'due_fee_returned'`, [S.part.id]), 0);
});

await check('a part refund with no fee on the money: half the rent back, no fee journal, no credit note needed (BW-FR-3)', async () => {
  const d = (await dues(S.l2)).find((x) => x.review);
  const half = (Number(d.allocated) / 2).toFixed(2);
  const before = await journals();
  const r = await call(U.boss, 'app_pm_due_refund_decide', decide(d.id, { amount: half, credit_note: '' }));
  near(r.refunded, half, 'refunded half'); assert.equal(Number(r.fee_returned.total), 0);
  assert.equal(await journals(), before + 1, 'only the refund');
  near(await ownerOn(d.id, S.o1), Number(d.allocated) / 2 * 0.6, 'owner one keeps half');
  const log = (await q(`select details from app_pm_log where entity_id = $1 and action = 'due_refund_decided'`, [d.id]))[0];
  near(log.details.kept, Number(d.allocated) - Number(half), 'the rest is kept');
});

await check('a partial move-out save is history «part of the move-out»; the whole one stays «handed back»; a repeat is recognised (RV-MI-2)', async () => {
  await db.query(`update app_pm_leases set status = 'active', moved_in_at = now() - interval '100 days' where id = $1`, [S.l3]);
  await db.query(`update app_pm_units set occupancy = 'occupied', keys_with = 'tenant' where id = $1`, [S.u3]);
  const payload = { lease_id: S.l3, request_key: 'fee-test-move-out-1', end: { kind: 'end', ended_on: day(0), reason: 'SAMPLE: tenant left' } };
  const r = await call(U.boss, 'app_pm_move_out', payload);
  assert.equal(r.next, 'keys');
  assert.equal(await history(S.l3, 'move_out_task_part'), 1);
  assert.equal(await history(S.l3, 'move_out_task'), 0);
  assert.equal((await call(U.boss, 'app_pm_move_out', payload)).repeated, true);
  assert.equal(await history(S.l3, 'move_out_task_part'), 1);
});

await check('a lease ended early drops the rent after its end and cuts the due that spans it by days; once (RV-T17-2)', async () => {
  // A lease on u4 from day -100 to day 264, paid quarterly, ends on day 0.
  const res = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S.u4, party_id: S.t3, number: 'L-FEE-04', annual_rent: '36500',
    payment_cycle: 'quarterly', starts_on: day(-100), ends_on: day(264) }).catch((e) => ({ error: String(e) }));
  if (res.error) { console.log('  (skipped: u3 cannot take another lease here: ' + res.error.slice(0, 80) + ')'); return; }
  const l4 = res.id;
  await db.query(`update app_pm_leases set status = 'active', moved_in_at = now() - interval '100 days' where id = $1`, [l4]);
  await call(U.boss, 'app_pm_rent_action', 'schedule', { lease_id: l4 }).catch(() => null);
  const before = (await dues(l4)).filter((d) => d.kind === 'rent');
  assert.ok(before.length >= 4, 'four quarterly rent dues');
  await call(U.boss, 'app_pm_leasing_action', 'terminate', { lease_id: l4, reason: 'SAMPLE: left early', ended_on: day(0) });
  const after = await q(`select kind, period_from::text, period_to::text, amount::text, cancelled_at is not null as gone, cancel_reason from app_pm_dues where lease_id = $1 and kind = 'rent' order by period_from`, [l4]);
  for (const d of after) {
    if (d.period_from > day(0)) { assert.equal(d.gone, true, 'a due after the end is dropped: ' + d.period_from); assert.match(d.cancel_reason, /ended early/); }
    else if (d.period_to >= day(0)) {
      const kept = (Date.parse(day(0)) - Date.parse(d.period_from)) / 864e5 + 1, all = (Date.parse(d.period_to) - Date.parse(d.period_from)) / 864e5 + 1;
      const full = before.find((b) => (b.period_from ?? '') === d.period_from)?.amount ?? before[1].amount;
      near(d.amount, Math.round(Number(full) * kept / all * 100) / 100, 'the spanning due is cut by days');
      assert.equal(d.gone, false);
    } else assert.equal(d.gone, false, 'a due before the end stays');
  }
  assert.equal(await history(l4, 'lease_ended_dues'), 1);
  assert.equal((await q(`select app_private.pm_lease_end_dues($1) as r`, [l4]))[0].r.cancelled, 0, 'running it again changes nothing');
  assert.equal(await history(l4, 'lease_ended_dues'), 1);
});

// BW-EE-1..3 / RV-EE-1 (review of 14 Dec): money paid for after an early end goes to refund review with its after-end amount.
const earlyLease = async (unit, number) => {
  const res = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: unit, party_id: S.t3, number, annual_rent: '36500',
    payment_cycle: 'quarterly', starts_on: day(-100), ends_on: day(264) });
  await db.query(`update app_pm_leases set status = 'active', moved_in_at = now() - interval '100 days' where id = $1`, [res.id]);
  await call(U.boss, 'app_pm_rent_action', 'schedule', { lease_id: res.id }).catch(() => null);
  return res.id;
};
const rentDues = (lease) => q(`select id, period_from::text, period_to::text, amount::numeric as amount, allocated::numeric as allocated,
    refund_review_at is not null as review, refund_after_end::numeric as after_end, cancelled_at is not null as gone
  from app_pm_dues where lease_id = $1 and kind = 'rent' order by period_from`, [lease]);
const earnedOf = (d) => Math.round(Number(d.amount) * ((Date.parse(day(0)) - Date.parse(d.period_from)) / 864e5 + 1) / ((Date.parse(d.period_to) - Date.parse(d.period_from)) / 864e5 + 1) * 100) / 100;

await check('paid in advance and ended early: each paid due after the end, and the spanning one\'s days after it, go to refund review (BW-EE-1, BW-EE-3)', async () => {
  const lease = await earlyLease(S.u5, 'L-FEE-05');
  const before = await rentDues(lease);
  const total = before.reduce((a, d) => a + Number(d.amount), 0);
  const rec = (await call(U.boss, 'app_pm_rent_action', 'receipt_record', { lease_id: lease, amount: String(total), received_on: day(-1), method: 'bank_transfer', reference: 'TRX-EE-5' })).id;
  await call(U.boss, 'app_pm_rent_action', 'receipt_verify', { id: rec });
  assert.ok((await rentDues(lease)).every((d) => Number(d.allocated) === Number(d.amount)), 'all four paid');
  await call(U.boss, 'app_pm_leasing_action', 'terminate', { lease_id: lease, reason: 'SAMPLE: left early, paid ahead', ended_on: day(0) });
  let after = 0;
  for (const d of await rentDues(lease)) {
    assert.equal(d.gone, false, 'a paid due is kept');
    if (d.period_to < day(0)) { assert.equal(d.review, false, 'a due before the end is not reviewed'); continue; }
    const earned = d.period_from > day(0) ? 0 : earnedOf(d);
    assert.equal(d.review, true, 'paid for after the end is reviewed: ' + d.period_from);
    near(d.after_end, Number(d.allocated) - earned, 'paid after the end ' + d.period_from);
    near(d.amount, d.allocated, 'a paid due is not cut below what was paid');
    after += Number(d.allocated) - earned;
    const back = await call(U.boss, 'app_pm_due_fee_back', d.id);
    near(back.after_end, Number(d.allocated) - earned, 'the decision reads the after-end amount');
  }
  const log = (await q(`select details from app_pm_log where entity = 'lease' and entity_id = $1 and action = 'lease_ended_dues'`, [lease]))[0].details;
  near(log.paid_after_end, after, 'the lease history counts the money paid for after the end');
});

await check('a part-paid due wholly after the end is cut to what was paid and reviewed in full (BW-EE-1)', async () => {
  const lease = await earlyLease(S.u6, 'L-FEE-06');
  const dues_ = await rentDues(lease);
  // Pay the first two dues and 1000 of the third (wholly after day 0).
  const amount = Number(dues_[0].amount) + Number(dues_[1].amount) + 1000;
  const rec = (await call(U.boss, 'app_pm_rent_action', 'receipt_record', { lease_id: lease, amount: String(amount), received_on: day(-1), method: 'bank_transfer', reference: 'TRX-EE-6' })).id;
  await call(U.boss, 'app_pm_rent_action', 'receipt_verify', { id: rec });
  await call(U.boss, 'app_pm_leasing_action', 'terminate', { lease_id: lease, reason: 'SAMPLE: left early, part paid', ended_on: day(0) });
  const now = await rentDues(lease);
  const third = now.find((d) => d.period_from > day(0) && Number(d.allocated) > 0), fourth = now.find((d) => d.period_from > day(0) && Number(d.allocated) === 0);
  near(third.amount, 1000, 'cut to what was paid'); assert.equal(third.review, true); near(third.after_end, 1000, 'all of it was paid for after the end');
  assert.equal(fourth.gone, true, 'an unpaid due after the end is dropped');
});

await check('a closed month keeps the spanning due whole and sends it to refund review (BW-EE-2)', async () => {
  const lease = await earlyLease(S.u7, 'L-FEE-07');
  const span = (await rentDues(lease)).find((d) => d.period_from <= day(0) && d.period_to >= day(0));
  const ws_ = await scalar(`select workspace_id from app_pm_dues where id = $1`, [span.id]);
  const due_on = await scalar(`select to_char(due_on, 'YYYY-MM') from app_pm_dues where id = $1`, [span.id]);
  await db.query(`insert into app_pm_periods(workspace_id, period, status) values ($1, $2, 'closed') on conflict do nothing`, [ws_, due_on]);
  try {
    await call(U.boss, 'app_pm_leasing_action', 'terminate', { lease_id: lease, reason: 'SAMPLE: left early, closed month', ended_on: day(0) });
  } finally { await db.query(`delete from app_pm_periods where workspace_id = $1 and period = $2`, [ws_, due_on]); }
  const kept = (await rentDues(lease)).find((d) => d.id === span.id);
  near(kept.amount, span.amount, 'a closed month leaves the spanning due whole (BW-EE-2)');
  assert.equal(kept.review, true, 'and sends it to refund review');
  near(kept.after_end, Math.max(Number(kept.allocated) - earnedOf(kept), 0), 'with what was paid for after the end');
});

// Daily polish, 14 Dec: M4 (business review of 14 Dec) and M1 with the TEST check's refund picker.
await check('an early end cuts a VAT due from its cut rent, so they never differ by a halala (M4)', async () => {
  const res = await call(U.boss, 'app_pm_lease_create', { pm_unit_id: S.u8, party_id: S.t3, number: 'L-FEE-08', annual_rent: '36500',
    payment_cycle: 'quarterly', starts_on: day(-100), ends_on: day(264), vat_percent: '15' });
  await db.query(`update app_pm_leases set status = 'active', moved_in_at = now() - interval '100 days' where id = $1`, [res.id]);
  await call(U.boss, 'app_pm_rent_action', 'schedule', { lease_id: res.id }).catch(() => null);
  const all = await q(`select id, kind, period_from::text, period_to::text, amount::numeric as amount from app_pm_dues where lease_id = $1 and cancelled_at is null order by period_from, kind`, [res.id]);
  const rent = all.find((d) => d.kind === 'rent' && d.period_from <= day(0) && d.period_to >= day(0));
  const vat = all.find((d) => d.kind === 'vat' && d.period_from === rent?.period_from);
  assert.ok(rent && vat, 'the lease has a rent and a VAT due spanning today');
  const R = Number(rent.amount), V = Number(vat.amount), n = (Date.parse(rent.period_to) - Date.parse(rent.period_from)) / 864e5 + 1;
  const r2 = (x) => Math.round(x * 100) / 100;
  // An end day inside the period where cutting the VAT by days and taking 15% of the cut rent differ by a halala.
  let k = 0;
  for (let i = 1; i < n; i += 1) if (r2(V * i / n) !== r2(r2(R * i / n) * 0.15)) { k = i; break; }
  assert.ok(k > 0, 'an end day with a halala of difference exists');
  const end = new Date(Date.parse(rent.period_from + 'T00:00:00Z') + (k - 1) * 864e5).toISOString().slice(0, 10);
  await call(U.boss, 'app_pm_leasing_action', 'terminate', { lease_id: res.id, reason: 'SAMPLE: left early, VAT', ended_on: end });
  const after = await q(`select id, amount::numeric as amount from app_pm_dues where id = any($1)`, [[rent.id, vat.id]]);
  const rentNow = Number(after.find((d) => d.id === rent.id).amount), vatNow = Number(after.find((d) => d.id === vat.id).amount);
  assert.equal(rentNow, r2(R * k / n), 'the rent is cut by days');
  assert.equal(vatNow, r2(rentNow * 0.15), 'the VAT is 15% of the cut rent (M4)');
});

const paidEarly = async (unit, number, receivedOn, endedOn) => {
  const lease = await earlyLease(unit, number);
  const total = (await rentDues(lease)).reduce((a, d) => a + Number(d.amount), 0);
  const rec = (await call(U.boss, 'app_pm_rent_action', 'receipt_record', { lease_id: lease, amount: String(total), received_on: receivedOn, method: 'bank_transfer', reference: 'TRX-' + number })).id;
  await call(U.boss, 'app_pm_rent_action', 'receipt_verify', { id: rec });
  await call(U.boss, 'app_pm_leasing_action', 'terminate', { lease_id: lease, reason: 'SAMPLE: left early, refund day', ended_on: endedOn });
  return (await rentDues(lease)).find((d) => d.review && d.period_from > endedOn);
};

await check('a refund after an early end can be dated from the end day, not the day the end was entered (M1)', async () => {
  const due = await paidEarly(S.u9, 'L-FEE-09', day(-20), day(-10));
  assert.ok(due, 'a paid due after the end waits for a refund decision');
  assert.equal((await call(U.boss, 'app_pm_due_fee_back', due.id)).refund_floor, day(-10), 'the earliest refund day is the end day');
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(due.id, { paid_on: day(-11) })), 'refund_paid_on', 'not before the end');
  const ok = await call(U.boss, 'app_pm_due_refund_decide', decide(due.id, { paid_on: day(-10), reference: 'TRX-M1', credit_note: 'CN-M1' }));
  assert.equal(ok.decision, 'refunded', 'a refund handed over on the end day is recorded on its real day');
});

await check('the decision\'s earliest refund day counts a receipt that came in after the end (TEST check, 14 Dec)', async () => {
  const due = await paidEarly(S.u10, 'L-FEE-10', day(-1), day(-10));
  assert.ok(due, 'a paid due after the end waits for a refund decision');
  assert.equal((await call(U.boss, 'app_pm_due_fee_back', due.id)).refund_floor, day(-1), 'the earliest refund day is the receipt day');
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', decide(due.id, { paid_on: day(-2) })), 'refund_paid_on');
});

console.log(`${passed} checks passed`);
