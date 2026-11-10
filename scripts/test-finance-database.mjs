// Local PGlite checks for the Finance workspace (migrations *_finance_*.sql, docs/finance.md):
// cost codes, versioned budgets with the VAT basis, funding reservations and commitments from
// Procurement's handoffs, supplier bills matched to orders, receipts and repairs, holds, approval
// limits and four eyes, the accounting export, postings and payments. The acceptance scenarios of
// the build plan's Finance tab are checked one by one (F-S1 ... F-S7). Synthetic data only: no
// environment files, remote database or provider calls.
// Run with: node scripts/test-finance-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};

// What the real chain has and this test database does not (as in the shared groundwork's checks):
// the file field types file_links reads, hand-made document links, and read rules on files.
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text, ADD COLUMN document_type text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated
    USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
await load('_property_management_foundations.sql');
// Every shared groundwork migration, in order, whatever its number.
for (const name of readdirSync('supabase/migrations').filter((n) => /_shared_groundwork[a-z0-9_]*\.sql$/.test(n)).sort()) {
  await load(name.slice(name.indexOf('_')));
}
// The keys the sending workspaces' own migrations add; here only so their people can hold them.
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('procurement.receiving.inspect', 'procurement', false, false, 'Inspect deliveries', 'فحص التوريدات', 3),
  ('legal.agreements.view', 'legal', true, false, 'See agreements', 'عرض الاتفاقيات', 1),
  ('legal.clear', 'legal', false, false, 'Clear', 'إجازة', 2)
  ON CONFLICT (key) DO NOTHING;
  INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
  SELECT 'pm.repairs.route', 'property', false, false, 'Route repairs', 'توجيه الصيانة', 90
   WHERE NOT EXISTS (SELECT 1 FROM app_permission_catalog WHERE key = 'pm.repairs.route');`);
for (const suffix of ['_finance_foundations.sql', '_finance_bills.sql', '_finance_payments.sql']) {
  if (readdirSync('supabase/migrations').some((n) => n.endsWith(suffix))) await load(suffix);
}
// Finance's corrections after a release, in order.
for (const name of readdirSync('supabase/migrations').filter((n) => /_finance_fixes[a-z0-9_]*\.sql$/.test(n)).sort()) {
  await load(name.slice(name.indexOf('_')));
}

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0; let failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { failed += 1; console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (Array.isArray(a) && a.length && a.every((x) => typeof x === 'string') ? `{${a.join(',')}}`
  : a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
/** Calls public.<fn>(...args) as a person; returns its value or throws the database's refusal. */
const call = async (user, fn, ...args) => {
  await as(user);
  try {
    const res = await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value));
    return res.rows[0]?.v;
  } finally { await reset(); }
};
/** Runs SQL as a sending workspace's checked function would: as its owner, with the person signed in. */
const sqlAs = async (user, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};
const browserSql = async (user, sql, args = []) => {
  await as(user);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};
const code = (e) => String(e.message).split(':')[0];
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return code(e); }
};
const browserRefusal = async (user, sql, args = []) => {
  try { await browserSql(user, sql, args); return null; } catch (e) { return String(e.message); }
};

// ---------------------------------------------------------------- people and their roles
const U = {
  controller: uuid(401), controller2: uuid(402), ap: uuid(403), ap2: uuid(404), treasury: uuid(405), manager: uuid(406),
  buyer: uuid(407), issuer: uuid(408), inspector: uuid(409), pm: uuid(410), lawyer: uuid(411), outsider: uuid(412), member: uuid(413), issuer2: uuid(414),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `fin-${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
/** Puts people in a workspace role that already exists (Finance's seeded roles). */
const inRole = async (kind, roleKey, users) => {
  const w = await ws(kind);
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [w, roleKey]);
  assert.ok(role, `role ${kind}/${roleKey} exists`);
  for (const u of users) {
    const m = await scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
      on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [w, u]);
    await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [m, role]);
  }
};
/** A test role with exactly these keys, for the sending workspaces. */
const giveRole = async (kind, roleKey, keys, users) => {
  const w = await ws(kind);
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
    values ($1, $2, $2, $2, 'test', 50) returning id`, [w, roleKey]);
  for (const k of keys) await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [role, k, 'all']);
  for (const u of users) {
    const m = await scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
      on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [w, u]);
    await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [m, role]);
  }
};
await inRole('finance', 'finance_controller', [U.controller, U.controller2]);
await inRole('finance', 'ap_accountant', [U.ap, U.ap2]);
await inRole('finance', 'treasury_approver', [U.treasury]);
await inRole('finance', 'manager', [U.manager]);
await giveRole('procurement', 'test_buyer', ['procurement.orders.view', 'procurement.suppliers.view', 'procurement.suppliers.manage'], [U.buyer]);
await giveRole('procurement', 'test_issuer', ['procurement.orders.view', 'procurement.orders.issue'], [U.issuer, U.issuer2]);
await giveRole('procurement', 'test_inspector', ['procurement.orders.view', 'procurement.receiving.inspect'], [U.inspector]);
await giveRole('property', 'test_router', ['pm.repairs.route'], [U.pm]);
await giveRole('legal', 'test_lawyer', ['legal.agreements.view', 'legal.clear'], [U.lawyer]);

// ---------------------------------------------------------------- synthetic world
const PROJECT_MODEL = await scalar(`select id from models where name = 'all_projects'`);
const project = async (name) => scalar(`insert into records(model_id, data) values ($1, $2) returning id`, [PROJECT_MODEL, JSON.stringify({ project_name: name })]);
const P1 = await project('Narjis Gardens');
const P2 = await project('Yasmin Court');
let fileNo = 9000;
/** A file uploaded by this person. */
const upload = async (user, name = 'bill.pdf') => {
  fileNo += 1;
  const id = uuid(fileNo);
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', $3)`, [id, user, name]);
  return id;
};
const supplier = async (fields, key) => (await call(U.buyer, 'app_party_save', null, null, fields, key)).id;
const S1 = await supplier({ kind: 'company', name_en: 'Panels Trading Co.', name_ar: 'شركة الألواح التجارية', cr_number: '1010000001', vat_number: '300000000000013' }, 'party-req-000001');
const S2 = await supplier({ kind: 'company', name_en: 'Cool Air Contracting', name_ar: 'مؤسسة الهواء البارد', cr_number: '1010000002' }, 'party-req-000002');
const S3 = await supplier({ kind: 'company', name_en: 'Disputed Steel', name_ar: 'حديد متنازع عليه', cr_number: '1010000003' }, 'party-req-000003');

/** Procurement sends a handoff the way its checked function would. */
const send = async (user, type, table, source, version, payload) =>
  (await sqlAs(user, `select (app_private.handoff_open($1, $2, $3, $4, $5)).*`, [type, table, source, version, payload]))[0];
const amt = (before, rate, vat, total) => ({ before_vat: before, vat_rate: rate, vat, total });

// ---------------------------------------------------------------- checks
await check('F01 the Finance keys, roles and Manager: every key labelled in both languages, the Manager holds them all, the default role nothing', async () => {
  const keys = await q(`select key, label_en, label_ar from app_permission_catalog where workspace_kind = 'finance' order by sort`);
  assert.ok(keys.length >= 9, 'Finance keys exist');
  for (const k of keys) assert.ok(k.label_en && k.label_ar, `${k.key} has both labels`);
  const missing = await q(`select c.key from app_permission_catalog c where c.workspace_kind = 'finance' and not exists (
      select 1 from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id join app_workspaces w on w.id = r.workspace_id
       where w.kind = 'finance' and r.key = 'manager' and rp.permission_key = c.key)`);
  assert.deepEqual(missing, [], 'the Manager holds every Finance key');
  const member = await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    join app_workspaces w on w.id = r.workspace_id where w.kind = 'finance' and r.key = 'member'`);
  assert.equal(member, 0);
  const roles = (await q(`select r.key from app_workspace_roles r join app_workspaces w on w.id = r.workspace_id where w.kind = 'finance' order by r.sort`)).map((r) => r.key);
  for (const r of ['finance_controller', 'ap_accountant', 'treasury_approver']) assert.ok(roles.includes(r), r);
});

await check('F02 cost codes: one per code for good, retired with a reason, never deleted; only the key holder adds them', async () => {
  assert.equal(await refusal(U.ap, 'app_fin_cost_code_save', null, null, { code: 'CIV-01', name_en: 'Civil works' }, 'cc-0'), 'permission_required');
  const a = await call(U.controller, 'app_fin_cost_code_save', null, null, { code: 'civ-01', name_en: 'Civil works', name_ar: 'أعمال مدنية' }, 'cc-1');
  const again = await call(U.controller, 'app_fin_cost_code_save', null, null, { code: 'civ-01', name_en: 'Civil works' }, 'cc-1');
  assert.equal(a.code, 'CIV-01');
  assert.equal(again.id, a.id);
  assert.equal(again.repeated, true);
  assert.equal(await refusal(U.controller, 'app_fin_cost_code_save', null, null, { code: 'CIV-01', name_en: 'Copy' }, 'cc-2'), 'code_exists');
  await call(U.controller, 'app_fin_cost_code_save', null, null, { code: 'MEP-02', name_en: 'Mechanical and electrical', name_ar: 'أعمال كهروميكانيكية' }, 'cc-3');
  await call(U.controller, 'app_fin_cost_code_save', null, null, { code: 'MNT-03', name_en: 'Maintenance', name_ar: 'صيانة' }, 'cc-4');
  const old = await call(U.controller, 'app_fin_cost_code_save', null, null, { code: 'OLD-99', name_en: 'Old code' }, 'cc-5');
  assert.equal(await refusal(U.controller, 'app_fin_cost_code_save', old.id, old.version, { status: 'retired' }), 'reason_required');
  const retired = await call(U.controller, 'app_fin_cost_code_save', old.id, old.version, { status: 'retired', retire_reason: 'Merged into CIV-01' });
  assert.equal(retired.status, 'retired');
  assert.equal(await refusal(U.controller, 'app_fin_cost_code_save', old.id, old.version, { name_en: 'x' }), 'stale_version');
  const list = await call(U.ap, 'app_fin_cost_codes', false);
  assert.deepEqual(list.codes.map((c) => c.code), ['CIV-01', 'MEP-02', 'MNT-03'], 'the active codes');
  assert.equal(await refusal(U.buyer, 'app_fin_cost_codes', false), 'permission_required', 'Procurement reads them through its own checked functions');
  assert.deepEqual((await sqlAs(U.buyer, `select app_private.fin_cost_code_list() v`))[0].v.map((c) => c.code), ['CIV-01', 'MEP-02', 'MNT-03']);
  assert.equal(await refusal(U.outsider, 'app_fin_cost_codes', false), 'permission_required');
  assert.equal(await scalar(`select app_private.fin_cost_code_active('civ-01')`), true);
  assert.equal(await scalar(`select app_private.fin_cost_code_active('OLD-99')`), false);
});

const budgetFor = async (projectId, lines, preparer = U.controller, approver = U.controller2) => {
  const draft = await call(preparer, 'app_fin_budget_draft_save', projectId, null, null, lines, 'Initial budget', `bud-${projectId}-${Math.random()}`);
  return call(approver, 'app_fin_budget_approve', draft.id, draft.version);
};

await check('F03 a budget version is drafted by one person and approved by another; a change is a new version and the original stays', async () => {
  const draft = await call(U.controller, 'app_fin_budget_draft_save', P1, null, null,
    [{ cost_code: 'CIV-01', before_vat: '100000.00', vat_rate: '15' }, { cost_code: 'MEP-02', before_vat: '20000', vat_rate: '15.00' }], 'v1', 'bud-p1-1');
  assert.equal(draft.version_no, 1);
  assert.deepEqual(draft.lines.map((l) => [l.cost_code.code, l.before_vat, l.vat, l.total]),
    [['CIV-01', '100000.00', '15000.00', '115000.00'], ['MEP-02', '20000.00', '3000.00', '23000.00']]);
  assert.equal(await refusal(U.controller, 'app_fin_budget_approve', draft.id, draft.version), 'four_eyes_required');
  assert.equal(await refusal(U.ap, 'app_fin_budget_approve', draft.id, draft.version), 'permission_required');
  const v1 = await call(U.controller2, 'app_fin_budget_approve', draft.id, draft.version);
  assert.equal(v1.status, 'approved');
  const d2 = await call(U.controller2, 'app_fin_budget_draft_save', P1, null, null,
    [{ cost_code: 'CIV-01', before_vat: '120000.00', vat_rate: '15' }, { cost_code: 'MEP-02', before_vat: '20000', vat_rate: '15' }, { cost_code: 'MNT-03', before_vat: '10000', vat_rate: '15' }], 'v2', 'bud-p1-2');
  await call(U.controller, 'app_fin_budget_approve', d2.id, d2.version);
  const b = await call(U.controller, 'app_fin_budget', P1);
  assert.deepEqual(b.versions.map((v) => [v.version_no, v.status]), [[2, 'approved'], [1, 'replaced']]);
  assert.equal(b.versions[1].lines[0].before_vat, '100000.00', 'the original stays as it was');
  assert.equal(await refusal(U.controller, 'app_fin_budget_draft_save', P1, b.versions[1].id, b.versions[1].version, [{ cost_code: 'CIV-01', before_vat: '1' }], null, null), 'budget_not_draft');
});
await budgetFor(P2, [{ cost_code: 'CIV-01', before_vat: '50000.00', vat_rate: '15' }, { cost_code: 'MNT-03', before_vat: '20000.00', vat_rate: '15' }]);

const ORDER1 = uuid(7001);
const lines1 = [{ line_id: 'L1', description: 'Façade panels', qty: '100', unit: 'panel', unit_price: '100.00', amount: '10000.00' }];
let fund1; let res1;
await check('F-S1 reserve SAR 10,000 for an order and retry the request: one reservation, which becomes one commitment when the order is issued', async () => {
  fund1 = await send(U.buyer, 'proc_funding', 'app_proc_orders', ORDER1, 1, { order_id: ORDER1, order_number: 'PO-0001', order_version: 1, project_id: P1,
    cost_code: 'CIV-01', supplier_party_id: S1, amount: amt('10000.00', '0.00', '0.00', '10000.00'), lines: lines1 });
  const retry = await send(U.buyer, 'proc_funding', 'app_proc_orders', ORDER1, 1, { order_id: ORDER1, order_number: 'PO-0001', order_version: 1, project_id: P1,
    cost_code: 'CIV-01', supplier_party_id: S1, amount: amt('10000.00', '0.00', '0.00', '10000.00'), lines: lines1 });
  assert.equal(retry.id, fund1.id, 'the retried request is the same handoff');
  res1 = await call(U.controller, 'app_fin_funding_decide', fund1.id, 'reserve', null, null);
  const again = await call(U.controller, 'app_fin_funding_decide', fund1.id, 'reserve', null, null);
  assert.equal(again.id, res1.id);
  assert.equal(again.repeated, true);
  assert.equal(await scalar(`select count(*)::int from app_fin_reservations where order_id = $1`, [ORDER1]), 1, 'one reservation');
  const h = await call(U.buyer, 'app_handoff_get', fund1.id);
  assert.equal(h.status, 'answered');
  assert.equal(h.outcome, 'reserved');
  assert.equal(h.answer.reservation_id, res1.id);
  assert.equal(h.answer.amount.total, '10000.00');
  assert.equal(h.answer.basis, 'total');
  const costs = await call(U.controller, 'app_fin_costs', P1);
  const civ = costs.lines.find((l) => l.cost_code.code === 'CIV-01');
  assert.equal(civ.reserved.total, '10000.00');
  assert.equal(civ.available.total, '128000.00', '138,000 approved less 10,000 reserved');
  const issued = await send(U.issuer, 'proc_order_issued', 'app_proc_orders', ORDER1, 1, { order_id: ORDER1, order_number: 'PO-0001', order_version: 1,
    funding_handoff_id: fund1.id, issued_file_id: null, amount: amt('10000.00', '0.00', '0.00', '10000.00'), lines: lines1 });
  const c = await call(U.controller, 'app_fin_commit', issued.id);
  const c2 = await call(U.controller, 'app_fin_commit', issued.id);
  assert.equal(c2.id, c.id);
  assert.equal(await scalar(`select count(*)::int from app_fin_commitments where order_id = $1`, [ORDER1]), 1, 'one commitment');
  assert.equal(await scalar(`select status from app_fin_reservations where id = $1`, [res1.id]), 'committed');
  const after = (await call(U.controller, 'app_fin_costs', P1)).lines.find((l) => l.cost_code.code === 'CIV-01');
  assert.equal(after.reserved.total, '0.00');
  assert.equal(after.committed.total, '10000.00');
  assert.equal(after.available.total, '128000.00', 'committed once, not twice');
  const ih = await call(U.issuer, 'app_handoff_get', issued.id);
  assert.equal(ih.outcome, 'committed');
  assert.equal(ih.answer.commitment_id, c.id);
});

await check('F04 funding rules: the sender does not answer, a hold needs a reason, a request over the budget is refused, an unreadable request goes back', async () => {
  const order = uuid(7002);
  const h = await send(U.controller, 'proc_funding', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0002', order_version: 1, project_id: P1,
    cost_code: 'MEP-02', supplier_party_id: S1, amount: amt('30000.00', '15.00', '4500.00', '34500.00'), lines: [] }).catch(() => null);
  assert.equal(h, null, 'a Finance person who holds no Procurement key cannot send');
  const req = await send(U.buyer, 'proc_funding', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0002', order_version: 1, project_id: P1,
    cost_code: 'MEP-02', supplier_party_id: S1, amount: amt('30000.00', '15.00', '4500.00', '34500.00'), lines: [] });
  assert.equal(await refusal(U.controller, 'app_fin_funding_decide', req.id, 'reserve', null, null), 'budget_exceeded', '34,500 against 23,000');
  assert.equal(await refusal(U.controller, 'app_fin_funding_decide', req.id, 'hold', ' ', null), 'reason_required');
  assert.equal(await refusal(U.ap, 'app_fin_funding_decide', req.id, 'hold', 'no', null), 'permission_required');
  assert.equal(await refusal(U.lawyer, 'app_fin_funding_decide', req.id, 'reserve', null, null), 'permission_required', 'Legal cannot approve funds');
  const held = await call(U.controller, 'app_fin_funding_decide', req.id, 'hold', 'Above the approved MEP budget; a new budget version is coming', null);
  assert.equal(held.status, 'held');
  assert.equal((await call(U.buyer, 'app_handoff_get', req.id)).outcome, 'held');
  const bad = uuid(7003);
  const junk = await send(U.buyer, 'proc_funding', 'app_proc_orders', bad, 1, { order_id: bad, order_version: 1, project_id: P1, cost_code: 'CIV-01', amount: amt('10', '0', '1', '99') });
  const out = await call(U.controller, 'app_fin_funding_decide', junk.id, 'reserve', null, null);
  assert.equal(out.code, 'funding_invalid');
  assert.equal((await call(U.buyer, 'app_handoff_get', junk.id)).status, 'refused');
  const unknown = uuid(7004);
  const uk = await send(U.buyer, 'proc_funding', 'app_proc_orders', unknown, 1, { order_id: unknown, order_version: 1, project_id: P1, cost_code: 'XYZ-77',
    supplier_party_id: S1, amount: amt('100.00', '15.00', '15.00', '115.00'), lines: [] });
  assert.equal(await refusal(U.controller, 'app_fin_funding_decide', uk.id, 'reserve', null, null), 'cost_code_unknown');
  const chosen = await call(U.controller, 'app_fin_funding_decide', uk.id, 'reserve', null, 'MNT-03');
  assert.equal(chosen.cost_code.code, 'MNT-03', 'the controller may choose the code');
});

await check('F05 a new order version releases what the earlier version reserved', async () => {
  const order = uuid(7005);
  const pay = (v, total) => ({ order_id: order, order_number: 'PO-0005', order_version: v, project_id: P2, cost_code: 'CIV-01', supplier_party_id: S1,
    amount: amt(total, '0.00', '0.00', total), lines: [] });
  const v1 = await send(U.buyer, 'proc_funding', 'app_proc_orders', order, 1, pay(1, '5000.00'));
  const r1 = await call(U.controller, 'app_fin_funding_decide', v1.id, 'reserve', null, null);
  const v2 = await send(U.buyer, 'proc_funding', 'app_proc_orders', order, 2, pay(2, '6000.00'));
  assert.equal((await call(U.buyer, 'app_handoff_get', v1.id)).status, 'answered', 'an answered request stays answered');
  const r2 = await call(U.controller, 'app_fin_funding_decide', v2.id, 'reserve', null, null);
  assert.equal(await scalar(`select status from app_fin_reservations where id = $1`, [r1.id]), 'released');
  assert.equal(r2.status, 'reserved');
  const civ = (await call(U.controller, 'app_fin_costs', P2)).lines.find((l) => l.cost_code.code === 'CIV-01');
  assert.equal(civ.reserved.total, '6000.00', 'only the current version counts');
});

// ---------------------------------------------------------------- bills
const R1 = uuid(7101);
let receipt1; let bill1;
const billFields = (extra) => ({ source: 'order', party_id: S1, bill_number: 'INV-0100', bill_date: '2026-11-01', vat_rate: '0', ...extra });
await check('F-S2 receipt of 40 panels, bill for 100 at SAR 100: the bill holds the 60-panel difference and cannot be approved', async () => {
  const evidence = await upload(U.inspector, 'delivery-note.pdf');
  receipt1 = await send(U.inspector, 'proc_receipt', 'app_proc_receipts', R1, 1, { receipt_id: R1, order_id: ORDER1, order_number: 'PO-0001', order_version: 1,
    lines: [{ order_line_id: 'L1', accepted_qty: '40' }], evidence_file_ids: [evidence] });
  const inbox = await call(U.ap, 'app_fin_bill_inbox');
  const seen = inbox.receipts.find((r) => r.id === receipt1.id);
  assert.equal(seen.order_known, true);
  assert.deepEqual(seen.files.map((f) => [f.name, f.can_open]), [['delivery-note.pdf', true]], 'the file the sender named opens to the receiving side (shared rule)');
  const taken = await call(U.ap, 'app_fin_receipt_take', receipt1.id);
  assert.equal(taken.status, 'accepted');
  const file = await upload(U.ap, 'inv-0100.pdf');
  bill1 = await call(U.ap, 'app_fin_bill_register', billFields({ order_id: ORDER1, file_id: file,
    lines: [{ order_line_id: 'L1', qty: '100', unit_price: '100.00' }] }), 'bill-req-0001');
  const again = await call(U.ap, 'app_fin_bill_register', billFields({ order_id: ORDER1, file_id: file,
    lines: [{ order_line_id: 'L1', qty: '100', unit_price: '100.00' }] }), 'bill-req-0001');
  assert.equal(again.id, bill1.id, 'a retried submit is one bill');
  assert.equal(bill1.status, 'on_hold');
  assert.equal(bill1.amount.total, '10000.00');
  const hold = bill1.holds.find((h) => h.kind === 'quantity');
  assert.equal(Number(hold.details.difference), 60);
  assert.equal(hold.resolvable, false);
  const line = bill1.order_lines[0];
  assert.deepEqual([Number(line.ordered_qty), Number(line.accepted_qty), Number(line.billed_qty)], [100, 40, 100], 'ordered, accepted and billed side by side');
  assert.equal(await refusal(U.controller, 'app_fin_bill_approve', bill1.id, bill1.version), 'holds_open');
  assert.equal(await refusal(U.ap, 'app_fin_hold_resolve', hold.id, 'Accepting the rest'), 'hold_needs_correction');
  assert.equal((await call(U.inspector, 'app_handoff_get', receipt1.id)).outcome, 'matching');
});

await check('F-S3a a corrected bill for 40 is a new version: matched and approved, the receipt answered as matched', async () => {
  const file = await upload(U.ap, 'inv-0100-corrected.pdf');
  const v2 = await call(U.ap, 'app_fin_bill_correct', bill1.id, bill1.version, { file_id: file, vat_rate: '0', lines: [{ order_line_id: 'L1', qty: '40', unit_price: '100.00' }],
    note: 'Supplier reissued for the delivered quantity' });
  assert.equal(v2.version_no, 2);
  assert.equal(v2.status, 'ready');
  assert.equal(v2.amount.total, '4000.00');
  assert.equal(v2.versions.length, 2, 'the first version stays in the history');
  assert.equal(await refusal(U.ap, 'app_fin_bill_approve', v2.id, v2.version), 'permission_required');
  const ok = await call(U.controller, 'app_fin_bill_approve', v2.id, v2.version);
  assert.equal(ok.status, 'approved');
  assert.equal(ok.approvals.length, 1);
  assert.equal((await call(U.inspector, 'app_handoff_get', receipt1.id)).outcome, 'matched');
  bill1 = ok;
});

await check('F-S5 whoever registered or corrected a bill does not approve it; Legal does not approve funds or bills', async () => {
  const file = await upload(U.manager, 'inv-0200.pdf');
  const b = await call(U.manager, 'app_fin_bill_register', { source: 'other', party_id: S2, bill_number: 'CA-200', bill_date: '2026-11-02', cost_code: 'MNT-03',
    project_id: P2, before_vat: '500.00', vat_rate: '15', file_id: file }, 'bill-req-0002');
  assert.equal(b.amount.vat, '75.00');
  assert.deepEqual(b.holds.map((h) => h.kind), ['no_order']);
  assert.equal(b.can.approve_blocked_by, 'four_eyes_required');
  assert.equal(await refusal(U.manager, 'app_fin_bill_approve', b.id, b.version), 'four_eyes_required');
  assert.equal(await refusal(U.lawyer, 'app_fin_bill_approve', b.id, b.version), 'permission_required');
  assert.equal(await refusal(U.ap, 'app_fin_hold_resolve', b.holds[0].id, ''), 'reason_required');
  const resolved = await call(U.ap, 'app_fin_hold_resolve', b.holds[0].id, 'Monthly service, no purchase order by policy');
  assert.equal(resolved.status, 'ready');
  const approved = await call(U.controller, 'app_fin_bill_approve', b.id, resolved.version);
  assert.equal(approved.status, 'approved');
  const mnt = (await call(U.controller, 'app_fin_costs', P2)).lines.find((l) => l.cost_code.code === 'MNT-03');
  assert.equal(mnt.billed_outside_orders.total, '575.00', 'a bill outside any order takes from the budget once approved');
  assert.equal(mnt.approved_not_posted.total, '575.00');
});

await check('F-S6 a bill whose number repeats for the same supplier is refused as a duplicate (spaces, case and leading zeros ignored)', async () => {
  const file = await upload(U.ap, 'copy.pdf');
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', billFields({ order_id: ORDER1, file_id: file, bill_number: 'inv 100',
    lines: [{ order_line_id: 'L1', qty: '1', unit_price: '100.00' }] }), 'bill-req-0003'), 'bill_duplicate');
  assert.equal(await scalar(`select app_private.fin_bill_number_norm('INV-0012')`), await scalar(`select app_private.fin_bill_number_norm('inv 12')`));
  assert.notEqual(await scalar(`select app_private.fin_bill_number_norm('INV-120')`), await scalar(`select app_private.fin_bill_number_norm('INV-12')`));
});

await check('F06 a higher unit price than ordered holds as price, resolved with a reason; a bill against an unknown order line is refused', async () => {
  const order = uuid(7006);
  const ls = [{ line_id: 'A', description: 'Cable', qty: '10', unit: 'roll', unit_price: '50.00', amount: '500.00' }];
  const f = await send(U.buyer, 'proc_funding', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0006', order_version: 1, project_id: P1,
    cost_code: 'MEP-02', supplier_party_id: S1, amount: amt('500.00', '15.00', '75.00', '575.00'), lines: ls });
  await call(U.controller, 'app_fin_funding_decide', f.id, 'reserve', null, null);
  const iss = await send(U.issuer, 'proc_order_issued', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0006', order_version: 1,
    funding_handoff_id: f.id, amount: amt('500.00', '15.00', '75.00', '575.00'), lines: ls });
  await call(U.controller2, 'app_fin_commit', iss.id);
  await send(U.inspector, 'proc_receipt', 'app_proc_receipts', uuid(7106), 1, { receipt_id: uuid(7106), order_id: order, order_version: 1, lines: [{ order_line_id: 'A', accepted_qty: '10' }] });
  const file = await upload(U.ap, 'cable.pdf');
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { source: 'order', party_id: S1, bill_number: 'C-1', bill_date: '2026-11-03', order_id: order, file_id: file,
    vat_rate: '15', lines: [{ order_line_id: 'Z', qty: '1', unit_price: '1' }] }, 'bill-req-0004'), 'order_line_unknown');
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { source: 'order', party_id: S2, bill_number: 'C-1', bill_date: '2026-11-03', order_id: order, file_id: file,
    vat_rate: '15', lines: [{ order_line_id: 'A', qty: '1', unit_price: '1' }] }, 'bill-req-0005'), 'supplier_mismatch');
  const b = await call(U.ap, 'app_fin_bill_register', { source: 'order', party_id: S1, bill_number: 'C-1', bill_date: '2026-11-03', order_id: order, file_id: file,
    vat_rate: '15', lines: [{ order_line_id: 'A', qty: '10', unit_price: '55.00' }] }, 'bill-req-0006');
  assert.deepEqual(b.holds.filter((h) => h.status === 'open').map((h) => h.kind), ['price']);
  assert.equal(b.amount.total, '632.50');
  const ok = await call(U.ap2, 'app_fin_hold_resolve', b.holds[0].id, 'Copper surcharge agreed by email with the buyer');
  assert.equal(ok.status, 'ready');
  const rematched = await call(U.ap, 'app_fin_bill_rematch', b.id);
  assert.equal(rematched.status, 'ready', 'a hold a person resolved stays resolved for this version');
});

await check('F07 a company-paid repair: its approved cost is the matching basis; the repair is told registered and approved', async () => {
  const repair = uuid(7201);
  const h = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 1, { repair_id: repair, unit_id: uuid(7202), project_id: P2, contractor_party_id: S2,
    amount: amt('2000.00', '15.00', '300.00', '2300.00'), evidence_file_ids: [] });
  assert.equal((await call(U.ap, 'app_fin_repair_take', h.id)).status, 'accepted');
  const file = await upload(U.ap, 'repair.pdf');
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { source: 'repair', repair_handoff_id: h.id, party_id: S1, bill_number: 'R-1', bill_date: '2026-11-04',
    cost_code: 'MNT-03', before_vat: '2000.00', vat_rate: '15', file_id: file }, 'bill-req-0007'), 'supplier_mismatch');
  const b = await call(U.ap, 'app_fin_bill_register', { source: 'repair', repair_handoff_id: h.id, party_id: S2, bill_number: 'R-1', bill_date: '2026-11-04',
    cost_code: 'MNT-03', before_vat: '2500.00', vat_rate: '15', file_id: file }, 'bill-req-0008');
  assert.deepEqual(b.holds.map((x) => [x.kind, x.owner_kind]), [['price', 'property']], 'more than the approved cost');
  assert.equal((await call(U.pm, 'app_handoff_get', h.id)).outcome, 'bill_registered');
  const fixed = await call(U.ap, 'app_fin_bill_correct', b.id, b.version, { file_id: file, before_vat: '2000.00', vat_rate: '15' });
  assert.equal(fixed.status, 'ready');
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { source: 'repair', repair_handoff_id: h.id, party_id: S2, bill_number: 'R-2', bill_date: '2026-11-04',
    cost_code: 'MNT-03', before_vat: '1.00', vat_rate: '15', file_id: file }, 'bill-req-0009'), 'repair_billed');
  await call(U.controller, 'app_fin_bill_approve', b.id, fixed.version);
  const told = await call(U.pm, 'app_handoff_get', h.id);
  assert.equal(told.outcome, 'approved');
  assert.equal(told.answer.bill_id, b.id);
});

await check('F08 a legal hold on a supplier blocks approval until Legal lifts it, even before Finance applies it', async () => {
  const matter = uuid(7301);
  const on = await send(U.lawyer, 'legal_hold', 'app_legal_matters', matter, 1, { party_id: S3, reason: 'Dispute over a delivery', state: 'on' });
  const file = await upload(U.ap, 'steel.pdf');
  const b = await call(U.ap, 'app_fin_bill_register', { source: 'other', party_id: S3, bill_number: 'ST-9', bill_date: '2026-11-05', cost_code: 'CIV-01',
    project_id: P1, before_vat: '1000.00', vat_rate: '15', file_id: file }, 'bill-req-0010');
  assert.deepEqual(b.holds.map((h) => h.kind).sort(), ['legal', 'no_order']);
  const legal = b.holds.find((h) => h.kind === 'legal');
  assert.equal(await refusal(U.ap, 'app_fin_hold_resolve', legal.id, 'We checked'), 'hold_legal');
  await call(U.ap, 'app_fin_hold_resolve', b.holds.find((h) => h.kind === 'no_order').id, 'Steel for site repairs bought before the order system');
  assert.equal(await refusal(U.controller, 'app_fin_bill_approve', b.id, (await call(U.ap, 'app_fin_bill', b.id)).version), 'holds_open');
  const applied = await call(U.ap, 'app_fin_legal_hold_take', on.id);
  assert.equal(applied.outcome, 'hold_applied');
  const lifted = await send(U.lawyer, 'legal_hold', 'app_legal_matters', matter, 2, { party_id: S3, reason: 'Settled', state: 'lifted' });
  const taken = await call(U.ap, 'app_fin_legal_hold_take', lifted.id);
  assert.equal(taken.outcome, 'hold_lifted');
  const now = await call(U.ap, 'app_fin_bill', b.id);
  assert.equal(now.status, 'ready');
  assert.equal(now.holds.find((h) => h.kind === 'legal').resolution, 'Lifted by Legal');
  await call(U.controller, 'app_fin_bill_approve', b.id, now.version);
  const vague = await send(U.lawyer, 'legal_hold', 'app_legal_matters', uuid(7302), 1, { agreement_id: uuid(7303), reason: 'Agreement dispute', state: 'on' });
  assert.equal((await call(U.ap, 'app_fin_legal_hold_take', vague.id)).refusal_code, 'hold_party_required');
});

await check('F09 approval limits per role: above the limit is refused, the limit in force is shown', async () => {
  assert.equal(await refusal(U.ap, 'app_fin_settings_save', { approval_limits: { finance_controller: '1000.00' } }), 'permission_required');
  await call(U.controller, 'app_fin_settings_save', { approval_limits: { finance_controller: '1000' } });
  const file = await upload(U.ap, 'big.pdf');
  const b = await call(U.ap, 'app_fin_bill_register', { source: 'other', party_id: S2, bill_number: 'CA-300', bill_date: '2026-11-06', cost_code: 'MNT-03',
    project_id: P2, before_vat: '2000.00', vat_rate: '15', file_id: file }, 'bill-req-0011');
  const r = await call(U.ap, 'app_fin_hold_resolve', b.holds[0].id, 'Service contract, no order');
  assert.equal((await call(U.controller, 'app_fin_bill', b.id)).can.approve_blocked_by, 'over_limit');
  assert.equal(await refusal(U.controller, 'app_fin_bill_approve', b.id, r.version), 'over_limit');
  const byManager = await call(U.manager, 'app_fin_bill_approve', b.id, r.version);
  assert.equal(byManager.approvals[0].limit, null, 'the Manager has no limit set');
  await call(U.controller, 'app_fin_settings_save', { approval_limits: {} });
});

await check('F-S7 with Procurement switched off, a bill is registered against uploaded order and receipt files and marked manual', async () => {
  const file = await upload(U.ap, 'manual-bill.pdf'); const orderFile = await upload(U.ap, 'order.pdf'); const receiptFile = await upload(U.ap, 'receipt.pdf');
  const fields = { source: 'manual', party_id: S2, bill_number: 'M-1', bill_date: '2026-11-06', cost_code: 'CIV-01', project_id: P1, before_vat: '300.00', vat_rate: '15',
    file_id: file, order_file_id: orderFile, receipt_file_id: receiptFile };
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', fields, 'bill-req-0012'), 'procurement_on');
  await sqlAs(U.buyer, `select app_private.workspace_enabled_set('procurement', false, 'Buying on paper this month')`);
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { ...fields, receipt_file_id: null }, 'bill-req-0013'), 'manual_files_required');
  const b = await call(U.ap, 'app_fin_bill_register', fields, 'bill-req-0014');
  assert.equal(b.manual, true);
  assert.equal(b.status, 'ready');
  assert.deepEqual(b.files.map((f) => f.kind).sort(), ['bill', 'order', 'receipt']);
  await sqlAs(U.buyer, `select app_private.workspace_enabled_set('procurement', true, null)`);
});

await check('F10 a delivery whose order Finance does not know goes back; bills follow the own scope of finance.bills.view', async () => {
  const stray = await send(U.inspector, 'proc_receipt', 'app_proc_receipts', uuid(7107), 1, { receipt_id: uuid(7107), order_id: uuid(7999), order_version: 1, lines: [] });
  const out = await call(U.ap, 'app_fin_receipt_take', stray.id);
  assert.equal(out.status, 'refused');
  assert.equal(out.refusal_code, 'receipt_order_unknown');
  await giveRole('finance', 'test_own_bills', ['finance.bills.view'], [U.member]);
  await db.query(`update app_workspace_role_permissions set scope = 'own' where permission_key = 'finance.bills.view'
    and role_id = (select id from app_workspace_roles where key = 'test_own_bills')`);
  assert.deepEqual((await call(U.member, 'app_fin_bills', {})).bills, [], 'own: only bills they registered');
  assert.equal(await refusal(U.member, 'app_fin_bill', bill1.id), 'not_found');
  assert.ok((await call(U.treasury, 'app_fin_bills', {})).bills.length >= 5);
});

await check('F11 a Finance file opens to whoever sees its bill, the same in the files rule, file_visible_now and file_attachable', async () => {
  const fileId = (await call(U.ap, 'app_fin_bill', bill1.id)).versions[0].file_id;
  for (const [user, expected] of [[U.ap, true], [U.controller, true], [U.treasury, true], [U.member, false], [U.outsider, false], [U.buyer, false]]) {
    const selected = (await browserSql(user, 'select count(*)::int n from files where id = $1', [fileId]))[0].n === 1;
    const visible = (await sqlAs(user, 'select app_private.file_visible_now($1) v', [fileId]))[0].v;
    const attachable = (await sqlAs(user, 'select app_private.file_attachable($1) v', [fileId]))[0].v;
    assert.equal(selected, expected, `the files rule for ${user}`);
    assert.equal(visible, selected, `file_visible_now matches the person's own query (${user})`);
    assert.equal(attachable, selected, `file_attachable matches (${user})`);
  }
  const notMine = await upload(U.outsider, 'someone-else.pdf');
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { source: 'other', party_id: S2, bill_number: 'X-1', bill_date: '2026-11-06', cost_code: 'CIV-01',
    before_vat: '1.00', vat_rate: '15', file_id: notMine }, 'bill-req-0015'), 'file_not_yours');
});

// ---------------------------------------------------------------- exports, postings and payments
await check('F-S3b the approved bill is exported twice (one batch) and given its bill number twice (one posting); pay SAR 2,000: SAR 2,000 is outstanding', async () => {
  const prep = await call(U.ap, 'app_fin_export_prepare', [bill1.id]);
  assert.equal(prep.existing, null);
  assert.equal(prep.rows.length, 1);
  const row = prep.rows[0];
  assert.equal(row.reference, bill1.ref);
  assert.equal(row.supplier_vat, '300000000000013');
  assert.deepEqual([row.before_vat, row.vat, row.total], ['4000.00', '0.00', '4000.00']);
  const file = await upload(U.ap, 'export-1.csv');
  const batch = await call(U.ap, 'app_fin_export_record', [bill1.id], prep.layout.version, file, 'export-1.csv');
  const again = await call(U.ap, 'app_fin_export_record', [bill1.id], prep.layout.version, await upload(U.ap, 'export-1b.csv'), 'export-1b.csv');
  assert.equal(again.id, batch.id, 'one batch');
  assert.equal(again.repeated, true);
  assert.equal((await call(U.ap, 'app_fin_export_prepare', [bill1.id])).existing.id, batch.id, 'preparing again finds the batch');
  assert.equal(await scalar(`select count(*)::int from app_fin_exports`), 1);
  assert.equal(await refusal(U.ap, 'app_fin_payment_request', bill1.id, '100.00', null, null), 'bill_not_posted', 'only posted bills are paid');
  const posted = await call(U.ap, 'app_fin_posting_record', bill1.id, 'AP-2026-0001', '2026-11-08');
  const twice = await call(U.ap, 'app_fin_posting_record', bill1.id, 'ap-2026-0001', '2026-11-08');
  assert.equal(posted.status, 'posted');
  assert.equal(twice.repeated, true);
  assert.equal(await scalar(`select count(*)::int from app_fin_postings where bill_id = $1`, [bill1.id]), 1, 'one posting');
  assert.equal(await refusal(U.ap, 'app_fin_posting_record', bill1.id, 'AP-2026-0099', '2026-11-08'), 'posting_exists');
  assert.equal((await call(U.inspector, 'app_handoff_get', receipt1.id)).outcome, 'payable');
  assert.equal(await refusal(U.ap, 'app_fin_payment_request', bill1.id, '2000.00', null, null), 'bank_unverified');
  const ibanFor = (bban) => { const mod = (t) => [...(t.slice(4) + t.slice(0, 4))].map((c) => (/[0-9]/.test(c) ? c : String(c.charCodeAt(0) - 55))).join('')
    .split('').reduce((r, d) => (r * 10 + Number(d)) % 97, 0); for (let k = 2; k < 99; k += 1) { const t = 'S' + 'A' + String(k).padStart(2, '0') + bban; if (mod(t) === 1) return t; } throw new Error(bban); };
  const acct = await call(U.ap, 'app_party_bank_save', S1, { bank_name: 'Test Bank', iban: ibanFor('2' + '0'.repeat(15) + '4321'), account_name: 'Panels Trading Co.' });
  await call(U.controller, 'app_party_bank_verify', acct.id, null);
  const req = await call(U.ap, 'app_fin_payment_request', bill1.id, '2000.00', 'First half', 'pay-req-000001');
  assert.equal(req.bank.iban_masked, false, 'the AP accountant holds the bank key');
  assert.equal(await refusal(U.ap, 'app_fin_payment_request', bill1.id, '2500.00', null, 'pay-req-000002'), 'amount_over_outstanding', 'open requests count as asked');
  assert.equal(await refusal(U.ap, 'app_fin_payment_decide', req.id, 'approve', null, null), 'permission_required');
  const treasuryView = (await call(U.treasury, 'app_fin_payments', {})).requests.find((r) => r.id === req.id);
  assert.equal(treasuryView.bank.iban_masked, true, 'treasury sees the account masked');
  const approved = await call(U.treasury, 'app_fin_payment_decide', req.id, 'approve', null, null);
  assert.equal(approved.status, 'approved');
  assert.equal(await refusal(U.treasury, 'app_fin_payment_record', req.id, '2026-11-09', 'x', null), 'reference_required');
  const evidence = await upload(U.treasury, 'bank-advice.pdf');
  const paid = await call(U.treasury, 'app_fin_payment_record', req.id, '2026-11-09', 'TRF-889201', evidence);
  assert.equal(paid.status, 'paid');
  const bill = await call(U.ap, 'app_fin_bill', bill1.id);
  assert.equal(bill.status, 'part_paid');
  assert.equal(bill.paid, '2000.00');
  const payable = (await call(U.ap, 'app_fin_payments', {})).payable.find((b) => b.id === bill1.id);
  assert.equal(payable.outstanding, '2000.00', 'SAR 2,000 is outstanding');
  assert.equal((await call(U.inspector, 'app_handoff_get', receipt1.id)).outcome, 'payable', 'the delivery is paid when its bill is paid in full');
  const civ = (await call(U.controller, 'app_fin_costs', P1)).lines.find((l) => l.cost_code.code === 'CIV-01');
  assert.equal(civ.posted.total, '4000.00');
  assert.equal(civ.paid.total, '2000.00');
});

await check('F12 payments: the requester does not approve; a rejection needs a reason; a payment never exceeds what is outstanding; legal holds stop payment requests', async () => {
  const req = await call(U.manager, 'app_fin_payment_request', bill1.id, '2000.00', null, 'pay-req-000003');
  assert.equal(await refusal(U.manager, 'app_fin_payment_decide', req.id, 'approve', null, null), 'four_eyes_required');
  assert.equal(await refusal(U.treasury, 'app_fin_payment_decide', req.id, 'reject', '', null), 'reason_required');
  await call(U.treasury, 'app_fin_payment_decide', req.id, 'reject', 'Waiting for the supplier statement', null);
  assert.equal(await refusal(U.treasury, 'app_fin_payment_record', req.id, '2026-11-09', 'TRF-1', null), 'request_not_approved');
  await call(U.lawyer, 'app_handoffs_list', 'finance', 'in', null, 10);
  const matter = uuid(7310);
  await send(U.lawyer, 'legal_hold', 'app_legal_matters', matter, 1, { party_id: S1, reason: 'Claim on a delivery', state: 'on' });
  assert.equal(await refusal(U.ap, 'app_fin_payment_request', bill1.id, '100.00', null, 'pay-req-000004'), 'legal_hold_active');
  await send(U.lawyer, 'legal_hold', 'app_legal_matters', matter, 2, { party_id: S1, reason: 'Withdrawn claim', state: 'lifted' });
  const last = await call(U.ap, 'app_fin_payment_request', bill1.id, '2000.00', null, 'pay-req-000005');
  await call(U.treasury, 'app_fin_payment_decide', last.id, 'approve', null, null);
  await call(U.treasury, 'app_fin_payment_record', last.id, '2026-11-10', 'TRF-889202', null);
  assert.equal((await call(U.ap, 'app_fin_bill', bill1.id)).status, 'paid');
  assert.equal(await refusal(U.ap, 'app_fin_payment_request', bill1.id, '0.01', null, 'pay-req-000006'), 'bill_not_posted');
  assert.equal((await call(U.inspector, 'app_handoff_get', receipt1.id)).outcome, 'paid');
  const rec = await call(U.ap, 'app_fin_reconcile');
  assert.ok(rec.payments_without_evidence.some((p) => p.reference === 'TRF-889202'), 'a payment without its file is listed');
});

await check('F-S4 switching the budget basis between total and before VAT: both columns always show, and the totals follow the basis', async () => {
  const before = (await call(U.controller, 'app_fin_costs', P2)).lines.find((l) => l.cost_code.code === 'MNT-03');
  assert.equal(before.budget.before_vat, '20000.00');
  assert.equal(before.budget.total, '23000.00');
  assert.equal(await refusal(U.controller, 'app_fin_settings_save', { budget_basis: 'before_vat' }), 'permission_required', 'the basis is the Manager\'s setting');
  await call(U.manager, 'app_fin_settings_save', { budget_basis: 'before_vat' });
  const after = await call(U.controller, 'app_fin_costs', P2);
  const mnt = after.lines.find((l) => l.cost_code.code === 'MNT-03');
  assert.equal(after.basis, 'before_vat');
  assert.equal(after.basis_source, 'company');
  assert.equal(mnt.available_on_basis, mnt.available.before_vat, 'the totals follow the basis');
  assert.ok(mnt.available.total && mnt.available.before_vat, 'both columns show');
  await call(U.manager, 'app_fin_project_basis_set', P2, 'total');
  const override = await call(U.controller, 'app_fin_costs', P2);
  assert.equal(override.basis, 'total');
  assert.equal(override.basis_source, 'project');
  assert.equal(override.lines.find((l) => l.cost_code.code === 'MNT-03').available_on_basis, mnt.available.total);
  await call(U.manager, 'app_fin_project_basis_set', P2, null);
  await call(U.manager, 'app_fin_settings_save', { budget_basis: 'total' });
});

await check('F13 postings: imported back by reference, a closed-period date is flagged and never moved, numbers are one per bill', async () => {
  const file = await upload(U.ap, 'mnt.pdf');
  const b = await call(U.ap, 'app_fin_bill_register', { source: 'other', party_id: S2, bill_number: 'CA-400', bill_date: '2026-11-01', cost_code: 'MNT-03',
    project_id: P2, before_vat: '100.00', vat_rate: '15', file_id: file }, 'bill-req-0016');
  await call(U.ap, 'app_fin_hold_resolve', b.holds[0].id, 'Cleaning service, no order');
  const ready = await call(U.ap, 'app_fin_bill', b.id);
  await call(U.controller, 'app_fin_bill_approve', b.id, ready.version);
  await call(U.manager, 'app_fin_settings_save', { closed_until: '2026-10-31' });
  const importFile = await upload(U.ap, 'postings.csv');
  const out = await call(U.ap, 'app_fin_postings_import', [
    { reference: b.ref, accounting_number: 'AP-2026-0002', posting_date: '2026-10-30' },
    { reference: 'FB-999999', accounting_number: 'AP-2026-0003', posting_date: '2026-11-01' },
    { reference: bill1.ref, accounting_number: 'AP-2026-0002', posting_date: '2026-11-01' }], importFile);
  assert.deepEqual(out.rows.map((r) => r.result), ['posted', 'refused', 'refused']);
  assert.equal(out.rows[0].in_closed_period, true);
  assert.equal(out.rows[1].code, 'not_found');
  assert.equal(out.rows[2].code, 'posting_exists');
  const p = await q(`select posting_date::text d, in_closed_period from app_fin_postings where bill_id = $1`, [b.id]);
  assert.deepEqual(p, [{ d: '2026-10-30', in_closed_period: true }], 'the date stays as the accounting system gave it');
  assert.equal((await call(U.ap, 'app_fin_reconcile')).closed_period_postings.length, 1);
  await call(U.manager, 'app_fin_settings_save', { closed_until: null });
});

await check('F14 the export layout is a company setting: a change is a new version, unknown columns are refused, a bill goes in one batch only', async () => {
  assert.equal(await refusal(U.manager, 'app_fin_settings_save', { export_layout: { file_type: 'csv', date_format: 'YYYY-MM-DD', columns: [{ key: 'iban', header: 'IBAN' }] } }), 'layout_invalid');
  const s = await call(U.manager, 'app_fin_settings_save', { export_layout: { file_type: 'xlsx', date_format: 'DD/MM/YYYY', delimiter: ';',
    columns: [{ key: 'reference', header: 'Ref' }, { key: 'supplier_vat', header: 'VAT No' }, { key: 'total', header: 'Amount' }] } });
  assert.equal(s.export_layout.version, 2);
  assert.equal(s.export_layout.file_type, 'xlsx');
  const cands = await call(U.ap, 'app_fin_export_candidates');
  assert.equal(cands.layout.version, 2);
  const ids = cands.bills.map((b) => b.id);
  assert.ok(ids.length >= 2);
  const prep = await call(U.ap, 'app_fin_export_prepare', ids);
  assert.equal(await refusal(U.ap, 'app_fin_export_record', ids, 1, await upload(U.ap, 'old.xlsx'), 'old.xlsx'), 'layout_changed');
  const batch = await call(U.ap, 'app_fin_export_record', ids, prep.layout.version, await upload(U.ap, 'new.xlsx'), 'new.xlsx');
  assert.equal(batch.row_count, ids.length);
  assert.equal(await refusal(U.ap, 'app_fin_export_prepare', [ids[0]]), 'bill_already_exported');
  assert.equal(await refusal(U.treasury, 'app_fin_export_prepare', ids), 'permission_required');
});

await check('F15 Today shows each person what their keys act on; browsers cannot reach the tables or internal functions', async () => {
  const ap = await call(U.ap, 'app_fin_today');
  assert.equal(ap.scope, 'own');
  assert.ok('bills_on_hold' in ap && 'exported_not_posted' in ap && !('payments_to_approve' in ap));
  const treasury = await call(U.treasury, 'app_fin_today');
  assert.ok('payments_to_approve' in treasury && !('funding_waiting' in treasury));
  const controller = await call(U.controller, 'app_fin_today');
  assert.ok('funding_waiting' in controller && 'bills_to_approve' in controller && 'budgets_to_approve' in controller);
  assert.equal(await refusal(U.member, 'app_fin_today'), 'permission_required');
  assert.equal(await refusal(U.outsider, 'app_fin_costs', P1), 'permission_required');
  const denied = /permission denied/;
  for (const t of ['app_fin_bills', 'app_fin_reservations', 'app_fin_payments', 'app_fin_log', 'app_fin_postings']) {
    assert.match(String(await browserRefusal(U.manager, `select * from ${t}`)), denied, t);
  }
  assert.match(String(await browserRefusal(U.manager, `select app_private.fin_match($1)`, [bill1.id])), denied);
  await assert.rejects(db.query(`update app_fin_log set reason = 'x'`), /append_only/);
  const hist = await call(U.controller, 'app_fin_history', 'bill', bill1.id, 50);
  assert.ok(hist.some((h) => h.action === 'approved') && hist.some((h) => h.action === 'posted'));
  assert.equal(await refusal(U.treasury, 'app_fin_history', null, null, 10), 'permission_required');
});

await check('F16 with Finance switched off, handoffs to it go the evidence path and Finance does not act in the app', async () => {
  assert.equal(await refusal(U.controller, 'app_fin_switch', false, 'Year-end close outside the app'), 'permission_required');
  await call(U.manager, 'app_fin_switch', false, 'Year-end close outside the app');
  const order = uuid(7401);
  const f = await send(U.buyer, 'proc_funding', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0401', order_version: 1, project_id: P1,
    cost_code: 'CIV-01', supplier_party_id: S1, amount: amt('100.00', '15.00', '15.00', '115.00'), lines: [] });
  assert.equal(await refusal(U.controller, 'app_fin_funding_decide', f.id, 'reserve', null, null), 'finance_off');
  const viaIssuer = await call(U.issuer, 'app_handoff_get', f.id);
  assert.equal(viaIssuer.can.record_evidence, true);
  await call(U.issuer, 'app_handoff_record_evidence', f.id, '2026-11-09', 'Funding approved by the CFO by email', null);
  await call(U.manager, 'app_fin_switch', true, null);
  const iss = await send(U.issuer, 'proc_order_issued', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0401', order_version: 1,
    funding_handoff_id: f.id, amount: amt('100.00', '15.00', '15.00', '115.00'), lines: [] });
  const c = await call(U.controller, 'app_fin_commit', iss.id);
  assert.equal(c.funding_by_evidence, true, 'committed without a reservation, marked as funded by evidence');
});

await check('F17 an order issued by evidence while Finance was off: its bill matches the issued order\'s lines (receipts carry no prices), and the controller commits it once Finance is back', async () => {
  const order = uuid(7501);
  const ls = [{ line_id: 'B', description: 'Pumps', qty: '2', unit: 'each', unit_price: '1500.00', amount: '3000.00' }];
  const f = await send(U.buyer, 'proc_funding', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0501', order_version: 1, project_id: P1,
    cost_code: 'MEP-02', supplier_party_id: S1, amount: amt('3000.00', '15.00', '450.00', '3450.00'), lines: ls });
  const r = await call(U.controller, 'app_fin_funding_decide', f.id, 'reserve', null, null);
  const open = uuid(7503);
  const f2 = await send(U.buyer, 'proc_funding', 'app_proc_orders', open, 1, { order_id: open, order_number: 'PO-0503', order_version: 1, project_id: P1,
    cost_code: 'MEP-02', supplier_party_id: S1, amount: amt('100.00', '15.00', '15.00', '115.00'), lines: ls });
  await call(U.controller, 'app_fin_funding_decide', f2.id, 'reserve', null, null);
  await send(U.issuer, 'proc_order_issued', 'app_proc_orders', open, 1, { order_id: open, order_number: 'PO-0503', order_version: 1, funding_handoff_id: f2.id,
    amount: amt('100.00', '15.00', '15.00', '115.00'), lines: ls });
  const anyFile = await upload(U.ap, 'early.pdf');
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { source: 'order', party_id: S1, bill_number: 'P-76', bill_date: '2026-11-08', order_id: open, file_id: anyFile,
    vat_rate: '15', lines: [{ order_line_id: 'B', qty: '1', unit_price: '100.00' }] }, 'bill-req-0018'), 'order_not_committed', 'an issued order waits for its commitment');
  await call(U.manager, 'app_fin_switch', false, 'Month-end close');
  const iss = await send(U.issuer, 'proc_order_issued', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0501', order_version: 1,
    funding_handoff_id: f.id, amount: amt('3000.00', '15.00', '450.00', '3450.00'), lines: ls });
  await call(U.issuer2, 'app_handoff_record_evidence', iss.id, '2026-11-09', 'Issued by email while Finance was closed', null);
  await call(U.manager, 'app_fin_switch', true, null);
  await send(U.inspector, 'proc_receipt', 'app_proc_receipts', uuid(7502), 1, { receipt_id: uuid(7502), order_id: order, order_number: 'PO-0501', order_version: 1,
    lines: [{ order_line_id: 'B', accepted_qty: '2' }] });
  const file = await upload(U.ap, 'pumps.pdf');
  const b = await call(U.ap, 'app_fin_bill_register', { source: 'order', party_id: S1, bill_number: 'P-77', bill_date: '2026-11-08', order_id: order, file_id: file,
    vat_rate: '15', lines: [{ order_line_id: 'B', qty: '2', unit_price: '1500.00' }] }, 'bill-req-0019');
  assert.equal(b.status, 'ready', 'matched against the issued order\'s lines');
  assert.equal(b.order_lines[0].order_unit_price, '1500.00');
  assert.equal(b.cost_code.code, 'MEP-02', 'the project and cost code come from its funding request');
  const o = (await call(U.controller, 'app_fin_funding', true)).orders.find((x) => x.id === iss.id);
  assert.equal(o.can_commit, true);
  const before = (await call(U.controller, 'app_fin_costs', P1)).lines.find((l) => l.cost_code.code === 'MEP-02');
  const c = await call(U.controller, 'app_fin_commit', iss.id);
  assert.equal(c.reservation_id, r.id);
  assert.equal((await call(U.issuer, 'app_handoff_get', iss.id)).answered_mode, 'manual', 'the evidence stays as it settled the handoff');
  assert.equal(await scalar('select commitment_id from app_fin_bills where id = $1', [b.id]), c.id, 'the bill now sits inside the commitment');
  await call(U.controller, 'app_fin_bill_approve', b.id, (await call(U.ap, 'app_fin_bill', b.id)).version);
  const after = (await call(U.controller, 'app_fin_costs', P1)).lines.find((l) => l.cost_code.code === 'MEP-02');
  assert.equal(after.billed_outside_orders.total, before.billed_outside_orders.total, 'counted once, inside the commitment');
  assert.equal(Number(after.committed.total) - Number(before.committed.total), 3450);
  assert.equal(Number(after.reserved.total) - Number(before.reserved.total), -3450);
});

await check('F18 a restricted delivery note named deep in a receipt reaches Finance through the groundwork rule (D-4), and nobody outside the handoff', async () => {
  const note = await upload(U.inspector, 'restricted-delivery-note.pdf');
  await db.query(`update files set confidentiality = 'restricted' where id = $1`, [note]);
  const r = await send(U.inspector, 'proc_receipt', 'app_proc_receipts', uuid(7601), 1, { receipt_id: uuid(7601), order_id: ORDER1, order_number: 'PO-0001', order_version: 1,
    lines: [{ order_line_id: 'L1', accepted_qty: '0', checks: { Photo_File_IDs: [note] } }] });
  const seen = (await call(U.ap, 'app_fin_bill_inbox')).receipts.find((x) => x.id === r.id);
  assert.deepEqual(seen.files.map((f) => [f.name, f.can_open]), [['restricted-delivery-note.pdf', true]], 'listed at any depth and opened by the receiving side');
  assert.equal((await browserSql(U.ap, 'select count(*)::int n from files where id = $1', [note]))[0].n, 1);
  for (const u of [U.outsider, U.lawyer, U.pm]) {
    assert.equal((await browserSql(u, 'select count(*)::int n from files where id = $1', [note]))[0].n, 0, 'nobody outside the handoff opens it');
  }
});

await check('F19 two deliveries on one order: each is answered only from the bill that covers it (joint test PP08)', async () => {
  const order = uuid(7701);
  const ls = [{ line_id: 'K', description: 'Kerbstones', qty: '10', unit: 'each', unit_price: '100.00', amount: '1000.00' }];
  const f = await send(U.buyer, 'proc_funding', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0701', order_version: 1, project_id: P2,
    cost_code: 'MNT-03', supplier_party_id: S1, amount: amt('1000.00', '0.00', '0.00', '1000.00'), lines: ls });
  await call(U.controller, 'app_fin_funding_decide', f.id, 'reserve', null, null);
  const iss = await send(U.issuer, 'proc_order_issued', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0701', order_version: 1,
    funding_handoff_id: f.id, amount: amt('1000.00', '0.00', '0.00', '1000.00'), lines: ls });
  await call(U.controller, 'app_fin_commit', iss.id);
  const ra = await send(U.inspector, 'proc_receipt', 'app_proc_receipts', uuid(7702), 1, { receipt_id: uuid(7702), order_id: order, order_number: 'PO-0701', order_version: 1,
    lines: [{ order_line_id: 'K', accepted_qty: '5' }] });
  const rb = await send(U.inspector, 'proc_receipt', 'app_proc_receipts', uuid(7703), 1, { receipt_id: uuid(7703), order_id: order, order_number: 'PO-0701', order_version: 1,
    lines: [{ order_line_id: 'K', accepted_qty: '5' }] });
  const reg = async (number, key) => call(U.ap, 'app_fin_bill_register', { source: 'order', party_id: S1, bill_number: number, bill_date: '2026-11-08', order_id: order,
    file_id: await upload(U.ap, `${number}.pdf`), vat_rate: '0', lines: [{ order_line_id: 'K', qty: '5', unit_price: '100.00' }] }, key);
  const x = await reg('K-1', 'bill-req-0020');
  assert.equal(x.status, 'ready');
  const outcome = async (h) => { const g = await call(U.inspector, 'app_handoff_get', h.id); return [g.status, g.outcome, g.answer.bill_id ?? null]; };
  assert.deepEqual(await outcome(ra), ['answered', 'matching', x.id]);
  assert.deepEqual(await outcome(rb), ['open', null, null], 'the second delivery has no bill yet');
  await call(U.controller, 'app_fin_bill_approve', x.id, x.version);
  await call(U.ap, 'app_fin_posting_record', x.id, 'AP-2026-0701', '2026-11-09');
  const req = await call(U.ap, 'app_fin_payment_request', x.id, '500.00', null, 'pay-req-000701');
  await call(U.treasury, 'app_fin_payment_decide', req.id, 'approve', null, null);
  await call(U.treasury, 'app_fin_payment_record', req.id, '2026-11-10', 'TRF-0701', null);
  assert.deepEqual(await outcome(ra), ['answered', 'paid', x.id]);
  assert.deepEqual(await outcome(rb), ['open', null, null], 'a delivery nobody billed is not answered paid');
  const y = await reg('K-2', 'bill-req-0021');
  assert.deepEqual(await outcome(rb), ['answered', 'matching', y.id], 'the second bill covers the second delivery');
  assert.deepEqual(await outcome(ra), ['answered', 'paid', x.id], 'the first stays paid');
  await call(U.ap, 'app_fin_bill_cancel', y.id, y.version, 'Registered twice by mistake');
  assert.deepEqual(await outcome(rb), ['answered', 'matching', null], 'its bill cancelled, the delivery waits for a bill again');
});

await check('F20 D-6: incoming handoffs follow the scope of finance.bills.view; an own-scope clerk sees only those they worked on', async () => {
  const fresh = await send(U.inspector, 'proc_receipt', 'app_proc_receipts', uuid(7801), 1, { receipt_id: uuid(7801), order_id: ORDER1, order_number: 'PO-0001', order_version: 1,
    lines: [{ order_line_id: 'L1', accepted_qty: '0' }] });
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope)
    select id, 'finance.bills.register', 'all' from app_workspace_roles where key = 'test_own_bills'`);
  const own = await call(U.member, 'app_fin_bill_inbox');
  assert.equal(own.receipts.some((r) => r.id === fresh.id), false, 'a new delivery is not shown at own scope');
  assert.equal(await refusal(U.member, 'app_fin_receipt_take', fresh.id), 'not_found');
  assert.ok((await call(U.ap, 'app_fin_bill_inbox')).receipts.some((r) => r.id === fresh.id), 'at all scope it is');
  const today = await call(U.ap, 'app_fin_today');
  assert.ok(Number(today.deliveries_waiting) >= 1);
});

await check('F21 Finance lists and acts through its receiving key, scopes worked out once per call: a repair seen through the sending key is neither listed nor taken on; the funding list follows D-6', async () => {
  // U.member holds finance.bills.view at own and finance.bills.register (F20); now also Property's sending key at all.
  await giveRole('property', 'test_router_member', ['pm.repairs.route'], [U.member]);
  const repair = uuid(7901);
  const h = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 1, { repair_id: repair, unit_id: uuid(7902), project_id: P2, contractor_party_id: S2,
    amount: amt('500.00', '15.00', '75.00', '575.00'), evidence_file_ids: [] });
  assert.equal((await call(U.member, 'app_fin_bill_inbox')).repairs.some((r) => r.id === h.id), false,
    "Finance's list follows its receiving key, not Property's sending key (R15-B-3)");
  const seen = (await call(U.member, 'app_handoffs_list', 'property', 'out', null, 100)).find((r) => r.id === h.id);
  assert.ok(seen, "the groundwork's list shows it through the sending key");
  assert.equal(seen.can.answer, false, 'but not to answer');
  assert.equal(await refusal(U.member, 'app_fin_repair_take', h.id), 'permission_required');
  const file = await upload(U.member, 'repair-2.pdf');
  assert.equal(await refusal(U.member, 'app_fin_bill_register', { source: 'repair', repair_handoff_id: h.id, party_id: S2, bill_number: 'R-9', bill_date: '2026-11-04',
    cost_code: 'MNT-03', before_vat: '500.00', vat_rate: '15', file_id: file }, 'bill-req-0091'), 'permission_required');
  const ap = (await call(U.ap, 'app_fin_bill_inbox')).repairs.find((r) => r.id === h.id);
  assert.equal(ap.can.answer, true, 'the receiving key at all answers it');
  assert.equal((await call(U.ap, 'app_fin_repair_take', h.id)).status, 'accepted');

  const ctl = await call(U.controller, 'app_fin_funding', false);
  assert.ok(ctl.requests.length > 0 && ctl.orders.length > 0, 'the controller sees funding requests and issued orders');
  const apFunding = await call(U.ap, 'app_fin_funding', false);
  assert.deepEqual([apFunding.requests.length, apFunding.orders.length], [0, 0], 'finance.costs.view is none of their keys (D-6)');
  assert.ok(apFunding.commitments.length > 0, "Finance's own commitments still show");

  // Once per call: the groundwork's scope lookups do not grow with the rows.
  await db.exec(`ALTER FUNCTION app_private.handoff_key_scope(text, text) RENAME TO handoff_key_scope_counted;
    CREATE FUNCTION app_private.handoff_key_scope(p_kind text, p_key text) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $f$
    BEGIN
      PERFORM set_config('test.scope_calls', (coalesce(nullif(current_setting('test.scope_calls', true), ''), '0')::int + 1)::text, false);
      RETURN app_private.handoff_key_scope_counted(p_kind, p_key);
    END $f$;`);
  const lookups = async (user, fn, ...args) => {
    await db.exec(`SELECT set_config('test.scope_calls', '0', false)`);
    await call(user, fn, ...args);
    return Number(await scalar(`select current_setting('test.scope_calls', true)`));
  };
  const measure = async () => [await lookups(U.member, 'app_fin_bill_inbox'), await lookups(U.ap, 'app_fin_today'),
    await lookups(U.ap, 'app_fin_reconcile'), await lookups(U.controller, 'app_fin_funding', false)];
  try {
    const before = await measure();
    for (let i = 0; i < 15; i += 1) {
      await send(U.inspector, 'proc_receipt', 'app_proc_receipts', uuid(7910 + i), 1, { receipt_id: uuid(7910 + i), order_id: ORDER1, order_number: 'PO-0001',
        order_version: 1, lines: [{ order_line_id: 'L1', accepted_qty: '0' }] });
      await send(U.pm, 'pm_repair_cost', 'app_pm_requests', uuid(7930 + i), 1, { repair_id: uuid(7930 + i), unit_id: uuid(7202), project_id: P2,
        contractor_party_id: S2, amount: amt('100.00', '15.00', '15.00', '115.00'), evidence_file_ids: [] });
    }
    const after = await measure();
    assert.deepEqual(after, before, 'as many scope lookups with 30 more handoffs');
    assert.ok(before.every((n) => n > 0 && n <= 6), `at most two lookups per handoff type per call (${before})`);
  } finally {
    await db.exec(`DROP FUNCTION app_private.handoff_key_scope(text, text);
      ALTER FUNCTION app_private.handoff_key_scope_counted(text, text) RENAME TO handoff_key_scope;`);
  }
});

const civOf = async (project) => (await call(U.controller, 'app_fin_costs', project)).lines.find((l) => l.cost_code.code === 'CIV-01');

await check('F22 funding follows the scope of finance.reservations.decide (R17-B-5); cancelling a draft order releases what Finance reserved (R17-B-1)', async () => {
  assert.equal(await scalar(`select scoped from app_permission_catalog where key = 'finance.reservations.decide'`), true);
  await giveRole('finance', 'test_own_funding', ['finance.reservations.decide'], [U.member]);
  await db.query(`update app_workspace_role_permissions set scope = 'own' where permission_key = 'finance.reservations.decide'
    and role_id = (select id from app_workspace_roles where key = 'test_own_funding')`);
  const order = uuid(7950);
  const fr = await send(U.buyer, 'proc_funding', 'app_proc_orders', order, 1, { order_id: order, order_number: 'PO-0950', order_version: 1, project_id: P2,
    cost_code: 'CIV-01', supplier_party_id: S1, amount: amt('1000.00', '0.00', '0.00', '1000.00'), lines: [] });
  assert.equal((await call(U.member, 'app_fin_funding', true)).requests.some((r) => r.id === fr.id), false, 'at own, a new request is not listed');
  assert.equal(await refusal(U.member, 'app_fin_funding_decide', fr.id, 'reserve', null, null), 'not_found', 'nor answered');
  assert.ok((await call(U.controller, 'app_fin_funding', true)).requests.some((r) => r.id === fr.id), 'at all it is');

  const before = await civOf(P2);
  const res = await call(U.controller, 'app_fin_funding_decide', fr.id, 'reserve', null, null);
  assert.equal(Number((await civOf(P2)).reserved.total), Number(before.reserved.total) + 1000, 'reserved');
  const cancel = async () => (await sqlAs(U.buyer, 'select app_private.fin_order_cancelled($1, $2) as n', [order, 'The supplier withdrew']))[0].n;
  assert.equal(await cancel(), 1, 'Procurement cancels the draft order');
  assert.equal(await scalar('select status from app_fin_reservations where id = $1', [res.id]), 'released');
  const after = await civOf(P2);
  assert.deepEqual([after.reserved.total, after.available.total], [before.reserved.total, before.available.total], 'the budget gets the money back');
  assert.equal(await cancel(), 0, 'a second cancel releases nothing');
  const log = await q(`select action, details->>'cause' cause, reason from app_fin_log where entity = 'reservation' and entity_id = $1`, [res.id]);
  assert.ok(log.some((l) => l.action === 'released' && l.cause === 'order_cancelled' && /The supplier withdrew/.test(l.reason)), 'the history says why');
  await assert.rejects(() => sqlAs(U.buyer, 'select app_private.fin_order_cancelled($1, $2)', [ORDER1, 'x']), /order_committed/,
    'a committed order is not cancelled as a draft');
  await assert.rejects(() => browserSql(U.buyer, 'select app_private.fin_order_cancelled($1, $2)', [order, 'x']), /permission denied/,
    'browsers cannot call it');
});

await check('F23 lists work out the bill scope once per call and the available amount once per project and code (R17-B-3); lines carry their number and description (R17-U-1)', async () => {
  const d = (await call(U.ap, 'app_fin_bill_inbox')).receipts.find((r) => r.id === receipt1.id);
  assert.equal(d.order_known, true);
  assert.deepEqual(d.lines.map((l) => [l.line_no, l.description, l.unit]), [[1, 'Façade panels', 'panel']]);
  assert.deepEqual((await call(U.ap, 'app_fin_bill', bill1.id)).order_lines.map((l) => [l.line_no, l.description]), [[1, 'Façade panels']]);

  const counter = (fn, sig, args, ret, setting) => `ALTER FUNCTION app_private.${fn}(${sig}) RENAME TO ${fn}_counted;
    CREATE FUNCTION app_private.${fn}(${args}) RETURNS ${ret}
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $f$
    BEGIN
      PERFORM set_config('${setting}', (coalesce(nullif(current_setting('${setting}', true), ''), '0')::int + 1)::text, false);
      RETURN app_private.${fn}_counted(${args.split(',').map((a) => a.trim().split(' ')[0]).join(', ')});
    END $f$;`;
  await db.exec(counter('sees', 'text, text, uuid', 'p_kind text, p_key text, p_owner uuid', 'boolean', 'test.sees_calls')
    + counter('fin_available', 'uuid, uuid', 'p_project uuid, p_code uuid', 'numeric[]', 'test.avail_calls'));
  const calls = async (setting, user, fn, ...args) => {
    await db.exec(`SELECT set_config('${setting}', '0', false)`);
    const out = await call(user, fn, ...args);
    return [Number(await scalar(`select current_setting('${setting}', true)`)), out];
  };
  try {
    assert.ok((await calls('test.sees_calls', U.ap, 'app_fin_bill', bill1.id))[0] > 0, 'the counter counts: one bill is still checked on its own');
    for (const [user, fn, args] of [[U.ap, 'app_fin_bills', [{}]], [U.member, 'app_fin_bills', [{}]], [U.ap, 'app_fin_payments', [{}]],
      [U.ap, 'app_fin_reconcile', []], [U.ap, 'app_fin_export_candidates', []], [U.ap, 'app_fin_today', []], [U.treasury, 'app_fin_payments', [{}]]]) {
      const [n] = await calls('test.sees_calls', user, fn, ...args);
      assert.equal(n, 0, `${fn} asks no permission per bill`);
    }
    const [n, fund] = await calls('test.avail_calls', U.controller, 'app_fin_funding', false);
    const pairs = new Set(fund.requests.filter((r) => r.available).map((r) => `${r.project?.id}|${String(r.payload.cost_code).toUpperCase()}`));
    assert.ok(pairs.size > 0 && fund.requests.length > pairs.size, 'several requests share a project and cost code');
    assert.equal(n, pairs.size, 'one available amount per project and cost code');
  } finally {
    await db.exec(`DROP FUNCTION app_private.sees(text, text, uuid); ALTER FUNCTION app_private.sees_counted(text, text, uuid) RENAME TO sees;
      DROP FUNCTION app_private.fin_available(uuid, uuid); ALTER FUNCTION app_private.fin_available_counted(uuid, uuid) RENAME TO fin_available;`);
  }
});

await check('F24 recording a payment checks the Legal hold and the account again (R17-B-4)', async () => {
  const bill = await scalar(`select id from app_fin_bills where bill_number = 'CA-400'`);
  assert.equal((await call(U.ap, 'app_fin_bill', bill)).status, 'posted');
  const ibanFor = (bban) => { const mod = (t) => [...(t.slice(4) + t.slice(0, 4))].map((c) => (/[0-9]/.test(c) ? c : String(c.charCodeAt(0) - 55))).join('')
    .split('').reduce((r, x) => (r * 10 + Number(x)) % 97, 0); for (let k = 2; k < 99; k += 1) { const t = 'S' + 'A' + String(k).padStart(2, '0') + bban; if (mod(t) === 1) return t; } throw new Error(bban); };
  const acct = await call(U.ap, 'app_party_bank_save', S2, { bank_name: 'Test Bank', iban: ibanFor('3' + '0'.repeat(15) + '5511'), account_name: 'Cool Air Contracting' });
  await call(U.controller, 'app_party_bank_verify', acct.id, null);
  const req = await call(U.ap, 'app_fin_payment_request', bill, '115.00', null, 'pay-req-000024');
  await call(U.treasury, 'app_fin_payment_decide', req.id, 'approve', null, null);
  const matter = uuid(7960);
  await send(U.lawyer, 'legal_hold', 'app_legal_matters', matter, 1, { party_id: S2, reason: 'A claim after approval', state: 'on' });
  assert.equal(await refusal(U.treasury, 'app_fin_payment_record', req.id, '2026-11-10', 'TRF-24001', null), 'legal_hold_active');
  await send(U.lawyer, 'legal_hold', 'app_legal_matters', matter, 2, { party_id: S2, reason: 'Claim settled', state: 'lifted' });
  await call(U.ap, 'app_party_bank_retire', acct.id, 'The supplier closed this account');
  assert.equal(await refusal(U.treasury, 'app_fin_payment_record', req.id, '2026-11-10', 'TRF-24001', null), 'bank_changed');
  assert.equal(await refusal(U.treasury, 'app_fin_payment_record', req.id, '2026-10-01', 'TRF-24001', null), 'bank_changed', 'checked before the date');
  assert.equal((await call(U.ap, 'app_fin_bill', bill)).status, 'posted', 'nothing was recorded');
  await call(U.ap, 'app_fin_payment_cancel', req.id, 'Ask again to the new account');
});

await check('F25 one repair has one live bill, whichever handoff version or sender names it (R17-B-6)', async () => {
  const repair = uuid(7201);
  const fields = (handoff, n) => ({ source: 'repair', repair_handoff_id: handoff, party_id: S2, bill_number: `R-2${n}`, bill_date: '2026-11-04',
    cost_code: 'MNT-03', before_vat: '2000.00', vat_rate: '15' });
  const v2 = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 2, { repair_id: repair, unit_id: uuid(7202), project_id: P2, contractor_party_id: S2,
    amount: amt('2000.00', '15.00', '300.00', '2300.00'), evidence_file_ids: [] });
  await call(U.ap, 'app_fin_repair_take', v2.id);
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { ...fields(v2.id, 1), file_id: await upload(U.ap, 'r21.pdf') }, 'bill-req-0251'), 'repair_billed',
    'a new version of a billed repair');
  const other = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', uuid(7299), 1, { repair_id: repair, unit_id: uuid(7202), project_id: P2,
    contractor_party_id: S2, amount: amt('2000.00', '15.00', '300.00', '2300.00'), evidence_file_ids: [] });
  await call(U.ap, 'app_fin_repair_take', other.id);
  assert.equal(await refusal(U.ap, 'app_fin_bill_register', { ...fields(other.id, 2), file_id: await upload(U.ap, 'r22.pdf') }, 'bill-req-0252'), 'repair_billed',
    'another sender naming the same repair');
  assert.equal(await scalar(`select count(*)::int from app_fin_bills where repair_id = $1 and status <> 'cancelled'`, [repair]), 1);
  const shown = (await call(U.ap, 'app_fin_bill_inbox')).repairs.find((r) => r.id === v2.id);
  assert.equal(shown.bill.this_version, false, 'the bill shows next to the new cost');
  assert.ok(!['registered', 'on_hold', 'ready'].includes(shown.bill.status), `approved before the new cost (${shown.bill.status}), so it stays as it is`);
  assert.notEqual(await scalar('select repair_handoff_id from app_fin_bills where repair_id = $1 and status <> \'cancelled\'', [repair]), v2.id, 'not moved');
});

await check('F26 a new approved cost for a repair billed but not yet approved moves the bill to it, matched again and answered (PM part 2)', async () => {
  const repair = uuid(7970);
  const pay = (cost, quote) => ({ repair_id: repair, unit_id: uuid(7202), project_id: P2, contractor_party_id: S2, quote_version: quote,
    amount: amt(cost, '15.00', (Number(cost) * 0.15).toFixed(2), (Number(cost) * 1.15).toFixed(2)), evidence_file_ids: [] });
  const v1 = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 1, pay('1000.00', 1));
  await call(U.ap, 'app_fin_repair_take', v1.id);
  const b = await call(U.ap, 'app_fin_bill_register', { source: 'repair', repair_handoff_id: v1.id, party_id: S2, bill_number: 'R-70',
    bill_date: '2026-11-04', cost_code: 'MNT-03', before_vat: '1200.00', vat_rate: '15', file_id: await upload(U.ap, 'r70.pdf') }, 'bill-req-0261');
  assert.deepEqual(b.holds.map((h) => h.kind), ['price'], 'more than the first approved cost');
  const waitingBefore = Number((await call(U.ap, 'app_fin_today')).repairs_waiting);
  const v2 = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 2, pay('1200.00', 2));
  const shown = (await call(U.ap, 'app_fin_bill_inbox')).repairs.find((r) => r.id === v2.id);
  assert.deepEqual([shown.bill.id, shown.bill.this_version], [b.id, false], 'the inbox shows the bill next to the new cost');
  assert.equal(Number((await call(U.ap, 'app_fin_today')).repairs_waiting), waitingBefore + 1, 'the new cost waits to be taken on');
  const taken = await call(U.ap, 'app_fin_repair_take', v2.id);
  assert.equal(taken.moved_bill, b.id);
  assert.equal((await call(U.ap, 'app_fin_bill', b.id)).status, 'ready', 'matched again against the new cost, the price hold clears');
  const told = await call(U.pm, 'app_handoff_get', v2.id);
  assert.deepEqual([told.outcome, told.answer.bill_id], ['bill_registered', b.id], 'the new version is answered');
  assert.equal(Number((await call(U.ap, 'app_fin_today')).repairs_waiting), waitingBefore, 'nothing waits once it is taken on');
  assert.equal((await call(U.ap, 'app_fin_bill_inbox')).repairs.find((r) => r.id === v2.id).bill.this_version, true);
  const log = await q(`select action from app_fin_log where entity = 'bill' and entity_id = $1`, [b.id]);
  assert.ok(log.some((l) => l.action === 'repair_version_moved'));
});

await check('F27 a new approved cost after the repair\'s bill was approved is answered billed_earlier, and a lower one flags the bill (R22-B-1)', async () => {
  const repair = uuid(7980);
  const pay = (cost, quote) => ({ repair_id: repair, unit_id: uuid(7202), project_id: P2, contractor_party_id: S2, quote_version: quote,
    amount: amt(cost, '15.00', (Number(cost) * 0.15).toFixed(2), (Number(cost) * 1.15).toFixed(2)), evidence_file_ids: [] });
  const v1 = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 1, pay('1000.00', 1));
  await call(U.ap, 'app_fin_repair_take', v1.id);
  const b = await call(U.ap, 'app_fin_bill_register', { source: 'repair', repair_handoff_id: v1.id, party_id: S2, bill_number: 'R-80',
    bill_date: '2026-11-05', cost_code: 'MNT-03', before_vat: '1000.00', vat_rate: '15', file_id: await upload(U.ap, 'r80.pdf') }, 'bill-req-0271');
  await call(U.controller, 'app_fin_bill_approve', b.id, (await call(U.ap, 'app_fin_bill', b.id)).version);
  const row = async () => (await call(U.ap, 'app_fin_bills', { search: 'R-80' })).bills.find((x) => x.id === b.id);

  const v2 = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 2, pay('900.00', 2));
  const taken = await call(U.ap, 'app_fin_repair_take', v2.id);
  assert.equal(taken.moved_bill, null, 'an approved bill does not move');
  const told = await call(U.pm, 'app_handoff_get', v2.id);
  assert.equal(told.status, 'answered', 'Property management hears back');
  assert.equal(told.outcome, 'billed_earlier');
  assert.deepEqual([told.answer.bill_id, told.answer.bill_total, told.answer.approved_total, told.answer.below_bill], [b.id, '1150.00', '1035.00', true]);
  assert.deepEqual([(await row()).repair_cost_now, (await row()).repair_cost_below], ['1035.00', true], 'the bill is flagged');
  assert.equal((await call(U.ap, 'app_fin_bill', b.id)).status, 'approved', 'the approved bill does not change');

  const v3 = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 3, pay('1000.00', 3));
  await call(U.ap, 'app_fin_repair_take', v3.id);
  assert.equal((await call(U.pm, 'app_handoff_get', v3.id)).answer.below_bill, false);
  assert.deepEqual([(await row()).repair_cost_now, (await row()).repair_cost_below], ['1150.00', false], 'back to the billed cost, no flag');

  // A version taken on before this release and left unanswered is answered when it is taken on again.
  const v4 = await send(U.pm, 'pm_repair_cost', 'app_pm_requests', repair, 4, pay('1100.00', 4));
  await sqlAs(U.ap, 'select app_private.handoff_accept($1, null, null)', [v4.id]);
  assert.equal((await call(U.pm, 'app_handoff_get', v4.id)).status, 'accepted');
  const again = await call(U.ap, 'app_fin_repair_take', v4.id);
  assert.equal(again.repeated, true);
  assert.equal((await call(U.pm, 'app_handoff_get', v4.id)).outcome, 'billed_earlier');
  const actions = (await q(`select action from app_fin_log where entity = 'bill' and entity_id = $1`, [b.id])).map((l) => l.action);
  assert.ok(actions.includes('repair_cost_below_bill') && actions.includes('repair_cost_after_approval'), 'the history says what happened');
});

console.log(`\n${passed} finance checks passed, ${failed} failed`);
