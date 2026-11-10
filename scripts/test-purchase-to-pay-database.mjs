// Local PGlite checks for the joint purchase-to-pay path between Procurement and Finance
// (migrations *_procurement_*.sql and *_finance_*.sql on the shared groundwork; docs/procurement.md,
// docs/finance.md, docs/shared-groundwork.md): one purchase from request to payment, as people in
// their seeded roles calling each workspace's own checked functions, with the handoffs between
// them, the second-person rules, who sees prices, the files named in handoffs, and retries. The
// only direct writes are set-up: people, projects, uploaded files and Legal's stand-in terms.
// Legal is not in this stack: its current standard purchase terms are a stand-in, so an order on
// them within Procurement's exemption limit goes to Finance only. Synthetic data only: no
// environment files, remote database or provider calls.
// Run with: node scripts/test-purchase-to-pay-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const MIGRATIONS = readdirSync('supabase/migrations').sort();
const loadFile = async (name) => {
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', name, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};

// What the real chain has and this test database does not (as in the groundwork's, Procurement's
// and Finance's checks): the file field types file_links reads, hand-made document links, read
// rules on files (own uploads, live files only) and the files' confidentiality label.
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated
    USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  CREATE POLICY test_live_only ON public.files AS RESTRICTIVE FOR SELECT TO authenticated USING (status = 'active');
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
// In name order: the workspace kinds, Property management's foundations, every groundwork
// migration, then Procurement's and Finance's (found by pattern, so a later fix is included).
const CHAIN = MIGRATIONS.filter((n) => /_workspace_kinds\.sql$|_property_management_foundations\.sql$|_shared_groundwork.*\.sql$|_procurement_.*\.sql$|_finance_.*\.sql$/.test(n));
assert.ok(CHAIN.filter((n) => /_procurement_/.test(n)).length >= 3, 'the Procurement migrations are here');
assert.ok(CHAIN.filter((n) => /_finance_/.test(n)).length >= 3, 'the Finance migrations are here');
for (const name of CHAIN) await loadFile(name);

// Legal's current standard purchase terms, a stand-in for Legal's own function.
await db.exec(`
  CREATE TABLE public.test_legal_terms(id uuid, version text, sha256 text, approved_at timestamptz, is_current boolean);
  CREATE FUNCTION app_private.legal_standard_terms_current() RETURNS jsonb LANGUAGE sql STABLE AS
    $$ SELECT to_jsonb(t) - 'is_current' FROM public.test_legal_terms t WHERE t.is_current LIMIT 1 $$;`);
await db.query(`insert into test_legal_terms values ($1, '1', $2, now(), true)`, [uuid(8701), 'c'.repeat(64)]);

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
const code = (e) => String(e.message).split(':')[0];
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return code(e); }
};
/** Runs SQL as a workspace's checked function does: as its owner, with the person signed in. */
const sqlAs = async (user, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};
/** Runs SQL as a signed-in browser would (role authenticated). */
const browserSql = async (user, sql, args = []) => {
  await as(user);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};

// ---------------------------------------------------------------- money in SAR, to the halala
/** "1234.5" -> 123450 halalas (positive amounts with at most two decimals). */
const cents = (s) => { const [i, f = ''] = String(s).split('.'); return Number(i) * 100 + Number((f + '00').slice(0, 2)); };
const sar = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
/** VAT on an amount before VAT, rounded half up to the halala: round(before_vat x rate / 100, 2). */
const vatOn = (before, rate = 15) => Math.floor((before * rate + 50) / 100);
const amountOf = (before, rate = 15) => ({ before_vat: sar(before), vat_rate: `${rate}.00`, vat: sar(vatOn(before, rate)), total: sar(before + vatOn(before, rate)) });
const linesBefore = (lines) => lines.reduce((s, l) => s + Number(l.qty) * cents(l.unit_price), 0);
/** An amount object as every handoff carries it: four parts, VAT worked out on the total before VAT. */
const assertAmount = (a, want, what) => {
  assert.deepEqual(a, want, what);
  assert.equal(cents(a.vat), vatOn(cents(a.before_vat), Number(a.vat_rate)), `${what}: VAT = round(before VAT x rate, 2)`);
  assert.equal(cents(a.total), cents(a.before_vat) + cents(a.vat), `${what}: total = before VAT + VAT`);
};
/** Every key of a JSON value that holds something (not null), at any depth. */
const keysDeep = (v) => (Array.isArray(v) ? v.flatMap(keysDeep)
  : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [...(x === null ? [] : [k]), ...keysDeep(x)]) : []);
const PRICE_KEYS = ['unit_price', 'amount', 'before_vat', 'vat', 'vat_rate', 'total', 'price', 'order_unit_price'];
/** No price, amount or VAT in it (a screen may carry the key empty, as the deliveries list does). */
const assertNoPrices = (v, what) => {
  const found = keysDeep(v).filter((k) => PRICE_KEYS.includes(k) || /price/i.test(k));
  assert.deepEqual(found, [], `${what} carries no prices`);
};

// ---------------------------------------------------------------- people in their roles
const U = {
  requester: uuid(501), approver: uuid(502), buyer: uuid(503), inspector: uuid(504), procManager: uuid(505),
  controller: uuid(506), controller2: uuid(507), ap: uuid(508), treasury: uuid(509),
  dual: uuid(510), outsider: uuid(511),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `p2p-${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
/** Puts people in a role the workspace's own migration seeded. */
const join = async (kind, roleKey, users) => {
  const w = await ws(kind);
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [w, roleKey]);
  assert.ok(role, `role ${kind}/${roleKey} is seeded`);
  for (const u of users) {
    const m = await scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
      on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [w, u]);
    await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [m, role]);
  }
};
await join('procurement', 'site_requester', [U.requester]);
await join('procurement', 'project_approver', [U.approver]);
await join('procurement', 'buyer', [U.buyer]);
await join('procurement', 'receiving_inspector', [U.inspector]);
await join('procurement', 'manager', [U.procManager, U.dual]);
await join('finance', 'finance_controller', [U.controller, U.controller2]);
await join('finance', 'ap_accountant', [U.ap]);
await join('finance', 'treasury_approver', [U.treasury]);
await join('finance', 'manager', [U.dual]);
const keysOf = async (kind, roleKey) => (await q(`select rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  join app_workspaces w on w.id = r.workspace_id where w.kind = $1 and r.key = $2 order by 1`, [kind, roleKey])).map((r) => r.k);

// ---------------------------------------------------------------- projects, files and dates
const TODAY = await scalar(`select app_private.gw_today()::text`);
const ALL = await scalar(`select id from models where name = 'all_projects'`);
const OUR = await scalar(`select id from models where name = 'our_projects'`);
// The company's project (All Projects, the master list) and, as in the product's data, a
// portfolio pointer to it in Our Projects.
const PROJECT = await scalar(`insert into records(model_id, data) values ($1, '{"project_name":"Synthetic Tower"}') returning id`, [ALL]);
const POINTER = await scalar(`insert into records(model_id, data) values ($1, $2) returning id`, [OUR, JSON.stringify({ project_name: 'Synthetic Tower', project: PROJECT })]);
let fileNo = 0;
/** A file this person uploaded (restricted: a named paper such as an invoice or signed contract). */
const upload = async (user, name = 'doc.pdf', restricted = false) => {
  fileNo += 1;
  const id = uuid(9000 + fileNo);
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name, confidentiality) values ($1, $2, 'active', $3, $4)`,
    [id, user, name, restricted ? 'restricted' : null]);
  return id;
};
/** Whether this person opens the file with their own query, which file_visible_now agrees with. */
const opens = async (user, file) => {
  const selected = (await browserSql(user, 'select count(*)::int n from files where id = $1', [file]))[0].n === 1;
  const visible = (await sqlAs(user, 'select app_private.file_visible_now($1) v', [file]))[0].v;
  assert.equal(visible, selected, `file_visible_now matches the person's own query (${user})`);
  return selected;
};
const handoff = async (type, source, version) => (await q('select * from app_handoffs where type = $1 and source_id = $2 and source_version = $3', [type, source, version]))[0];
const handoffById = async (id) => (await q('select * from app_handoffs where id = $1', [id]))[0];

// ---------------------------------------------------------------- the workspaces' own steps
const req = (user, action, payload) => call(user, 'app_proc_request_action', action, payload);
const pkg = (user, action, payload) => call(user, 'app_proc_package_action', action, payload);
const ord = (user, action, payload) => call(user, 'app_proc_order_action', action, payload);
const rcv = (user, action, payload) => call(user, 'app_proc_receipt_action', action, payload);
const costLine = async (code = 'CIV-01') => (await call(U.controller, 'app_fin_costs', PROJECT)).lines.find((l) => l.cost_code.code === code);

/** A request (lines [{description, qty, unit, unit_price}]) raised and approved, packaged and quoted by
 * `buyer` at 15% VAT exclusive from one supplier, recommended, awarded by the approver and drafted. */
const draftOrder = async ({ title, lines, supplier, buyer = U.buyer, project = PROJECT, costCode = 'CIV-01' }) => {
  let r = await req(U.requester, 'save', { title, project_id: project, cost_code: costCode, need_by: TODAY,
    lines: lines.map(({ description, qty, unit }) => ({ description, qty, unit })), request_key: `req-${title}` });
  r = await req(U.requester, 'submit', { id: r.id, version: r.version });
  r = await req(U.approver, 'approve', { id: r.id, version: r.version });
  let k = await pkg(buyer, 'save', { title, request_ids: [r.id] });
  const price = Object.fromEntries(lines.map((l) => [l.description, l.unit_price]));
  k = await pkg(buyer, 'quote_save', { package_id: k.id, supplier_party_id: supplier, vat_basis: 'exclusive', vat_rate: '15', received_on: TODAY,
    lines: k.comparison.lines.map((l) => ({ request_line_id: l.request_line_id, unit_price: price[l.description] })) });
  const quote = k.comparison.quotes.find((x) => x.supplier.id === supplier);
  k = await pkg(buyer, 'recommend', { package_id: k.id, quote_id: quote.quote_id, reason: 'The only complete quote in time',
    single_source_reason: 'The only stockist able to deliver this month' });
  k = await pkg(U.approver, 'award_decide', { award_id: k.award.id, approve: true });
  const order = await ord(buyer, 'draft', { package_id: k.id });
  return { request: r, package: k, quote, order };
};
/** Sent to Finance, reserved by the controller, issued with this file and (unless told not to) committed. */
const issuedOrder = async ({ buyer = U.buyer, issuedFile, commit = true, ...spec }) => {
  const d = await draftOrder({ buyer, ...spec });
  let o = await ord(buyer, 'send', { order_id: d.order.id, version: d.order.version });
  const funding = await handoff('proc_funding', o.id, o.version);
  await call(U.controller, 'app_fin_funding_decide', funding.id, 'reserve', null, null);
  o = await ord(buyer, 'issue', { order_id: o.id, version: o.version, file_id: issuedFile ?? await upload(buyer, 'PO-signed.pdf') });
  const issued = await handoff('proc_order_issued', o.id, o.version);
  if (commit) await call(U.controller, 'app_fin_commit', issued.id);
  return { ...d, order: o, funding, issued };
};
/** The inspector records a delivery ({description: delivered}) with its note and finalises it. */
const receive = async (o, delivered, { by = U.inspector, note } = {}) => {
  const view = (await call(by, 'app_proc_deliveries', {})).orders.find((x) => x.id === o.id);
  assert.ok(view, 'the issued order waits for its delivery');
  let r = await rcv(by, 'save', { order_id: o.id, delivered_on: TODAY,
    lines: view.lines.filter((l) => delivered[l.description] != null).map((l) => ({ order_line_id: l.id, delivered: delivered[l.description] })) });
  const noteFile = note ?? await upload(by, 'delivery-note.jpg');
  await call(by, 'app_proc_file_action', 'attach', { entity: 'receipt', entity_id: r.id, file_id: noteFile, kind: 'delivery' });
  r = await rcv(by, 'finalise', { id: r.id, version: r.version });
  return { receipt: r, handoff: await handoff('proc_receipt', r.id, r.version), view, noteFile };
};
const lineId = (o, description) => o.lines.find((l) => l.description === description).id;
/** A supplier bill against an order, lines [{description, qty, unit_price}], with its file. */
const billFor = async (user, o, supplier, number, lines) => call(user, 'app_fin_bill_register', {
  source: 'order', party_id: supplier, bill_number: number, bill_date: TODAY, order_id: o.id, file_id: await upload(user, `${number}.pdf`), vat_rate: '15',
  lines: lines.map((l) => ({ order_line_id: lineId(o, l.description), qty: l.qty, unit_price: l.unit_price })) }, `bill-${number}`);
const S = {};

// ---------------------------------------------------------------- set-up through the workspaces
// Procurement's exemption limit (the Manager's setting), Finance's cost code and approved budget
// (prepared by one controller, approved by another), suppliers on the shared list, and a verified
// bank account for the supplier that is paid.
await call(U.procManager, 'app_proc_settings_save', { legal_exemption_limit: '100000' });
await call(U.controller, 'app_fin_cost_code_save', null, null, { code: 'CIV-01', name_en: 'Civil works', name_ar: 'أعمال مدنية' }, 'p2p-cc-1');
const BUDGET_BEFORE = 100000000; // SAR 1,000,000.00 before VAT
{
  const draft = await call(U.controller, 'app_fin_budget_draft_save', PROJECT, null, null,
    [{ cost_code: 'CIV-01', before_vat: sar(BUDGET_BEFORE), vat_rate: '15' }], 'Approved budget', 'p2p-budget-1');
  await call(U.controller2, 'app_fin_budget_approve', draft.id, draft.version);
}
const party = async (name, cr) => (await call(U.buyer, 'app_party_save', null, null, { kind: 'company', name_en: name, cr_number: cr }, `p2p-party-${cr}`)).id;
const SUP = {
  steel: await party('Synthetic Steel Trading', '1010100001'), cement: await party('Synthetic Cement Supply', '1010100002'),
  wood: await party('Synthetic Timber Est', '1010100003'), glass: await party('Synthetic Glass Works', '1010100004'),
  paint: await party('Synthetic Paints Co', '1010100005'), stone: await party('Synthetic Stone Est', '1010100006'),
};
{
  const ibanFor = (bban) => { const mod = (t) => [...(t.slice(4) + t.slice(0, 4))].map((c) => (/[0-9]/.test(c) ? c : String(c.charCodeAt(0) - 55))).join('')
    .split('').reduce((r, d) => (r * 10 + Number(d)) % 97, 0); for (let k = 2; k < 99; k += 1) { const t = 'S' + 'A' + String(k).padStart(2, '0') + bban; if (mod(t) === 1) return t; } throw new Error(bban); };
  const acct = await call(U.ap, 'app_party_bank_save', SUP.steel, { bank_name: 'Test Bank', iban: ibanFor('3' + '0'.repeat(15) + '1234'), account_name: 'Synthetic Steel Trading' });
  await call(U.controller, 'app_party_bank_verify', acct.id, null);
}
const BUDGET = amountOf(BUDGET_BEFORE);

// ---------------------------------------------------------------- checks
await check('PP01 one purchase end to end: request, quote at 15% VAT, award, funding reserved, order issued and committed, part received without prices, billed for what was received, approved by someone else, exported, posted and paid in full', async () => {
  const LINES = [{ description: 'Steel rebar 12 mm', qty: '20', unit: 'ton', unit_price: '2450.00' },
    { description: 'Binding wire', qty: '50', unit: 'roll', unit_price: '37.55' }];
  const ORDER = amountOf(linesBefore(LINES));
  assert.deepEqual(ORDER, { before_vat: '50877.50', vat_rate: '15.00', vat: '7631.63', total: '58509.13' }, 'the expected order amount');

  // Request -> approve.
  let r = await req(U.requester, 'save', { title: 'Rebar and wire for level 4', project_id: PROJECT, cost_code: 'civ-01', need_by: TODAY,
    lines: LINES.map(({ description, qty, unit }) => ({ description, qty, unit })), request_key: 'pp01-request' });
  assert.equal(r.status, 'draft');
  r = await req(U.requester, 'submit', { id: r.id, version: r.version });
  assert.equal(await refusal(U.requester, 'app_proc_request_action', 'approve', { id: r.id, version: r.version }), 'permission_required', 'the requester does not approve the need');
  r = await req(U.approver, 'approve', { id: r.id, version: r.version });
  assert.equal(r.status, 'approved');
  assert.equal(r.approved_by.id, U.approver);

  // Package and quote at 15% VAT exclusive -> recommend -> award.
  let k = await pkg(U.buyer, 'save', { title: 'Rebar and wire', request_ids: [r.id] });
  const price = Object.fromEntries(LINES.map((l) => [l.description, l.unit_price]));
  k = await pkg(U.buyer, 'quote_save', { package_id: k.id, supplier_party_id: SUP.steel, vat_basis: 'exclusive', vat_rate: '15', received_on: TODAY,
    lines: k.comparison.lines.map((l) => ({ request_line_id: l.request_line_id, unit_price: price[l.description] })) });
  const quote = k.comparison.quotes.find((x) => x.supplier.id === SUP.steel);
  assertAmount(quote.amount, ORDER, 'the quote');
  assert.equal(quote.vat_basis, 'exclusive');
  k = await pkg(U.buyer, 'recommend', { package_id: k.id, quote_id: quote.quote_id, reason: 'The only complete quote in time',
    single_source_reason: 'The only stockist able to deliver this month' });
  assert.equal(k.award.status, 'recommended');
  k = await pkg(U.approver, 'award_decide', { award_id: k.award.id, approve: true });
  assert.equal(k.award.status, 'approved');

  // Order draft -> send opens proc_funding.
  let o = await ord(U.buyer, 'draft', { package_id: k.id });
  assert.equal(o.status, 'draft');
  assert.equal(o.terms_mode, 'standard', 'on Legal\'s current standard terms');
  assertAmount(o.amount, ORDER, 'the draft order');
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  assert.equal(o.gates.legal, 'exempt', 'within the limit on the standard terms: nothing goes to Legal');
  assert.deepEqual(o.gates.blockers, ['awaiting_finance']);
  assert.equal(await handoff('proc_legal', o.id, o.version), undefined);
  const hf = await handoff('proc_funding', o.id, o.version);
  assert.ok(hf, 'proc_funding is open for this order version');
  assert.equal(hf.status, 'open');
  assert.equal(hf.opened_by, U.buyer);
  assert.deepEqual(Object.keys(hf.payload).sort(), ['amount', 'cost_code', 'lines', 'order_id', 'order_number', 'order_version', 'project_id', 'supplier_party_id']);
  assert.equal(hf.payload.order_id, o.id);
  assert.equal(hf.payload.order_number, o.number);
  assert.equal(hf.payload.order_version, o.version);
  assert.equal(hf.payload.project_id, PROJECT);
  assert.equal(hf.payload.cost_code.toUpperCase(), 'CIV-01');
  assert.equal(hf.payload.supplier_party_id, SUP.steel);
  assertAmount(hf.payload.amount, ORDER, 'proc_funding');
  assert.equal(hf.payload.lines.length, 2);
  for (const l of hf.payload.lines) {
    assert.deepEqual(Object.keys(l).sort(), ['amount', 'description', 'line_id', 'qty', 'unit', 'unit_price']);
    const want = LINES.find((x) => x.description === l.description);
    assert.deepEqual([l.qty, l.unit, l.unit_price], [want.qty, want.unit, want.unit_price]);
    assert.equal(l.amount, sar(Number(want.qty) * cents(want.unit_price)), 'a line\'s amount is qty x unit price');
    assert.equal(l.line_id, lineId(o, l.description), 'line_id is the order line');
  }

  // Finance reserves it -> the funding handoff is answered reserved.
  const res = await call(U.controller, 'app_fin_funding_decide', hf.id, 'reserve', null, null);
  assert.equal(res.status, 'reserved');
  assert.equal(res.cost_code.code, 'CIV-01', 'the order\'s cost code matched Finance\'s by its letters');
  assertAmount(res.amount, ORDER, 'the reservation');
  const hfa = await call(U.buyer, 'app_handoff_get', hf.id);
  assert.equal(hfa.status, 'answered');
  assert.equal(hfa.answered_mode, 'workspace');
  assert.equal(hfa.outcome, 'reserved');
  assert.deepEqual(hfa.answer, { reservation_id: res.id, amount: ORDER, basis: 'total' });
  let line = await costLine();
  assert.deepEqual(line.budget, { before_vat: BUDGET.before_vat, total: BUDGET.total });
  assert.deepEqual(line.reserved, { before_vat: ORDER.before_vat, total: ORDER.total });
  assert.deepEqual(line.available, { before_vat: sar(BUDGET_BEFORE - cents(ORDER.before_vat)), total: sar(cents(BUDGET.total) - cents(ORDER.total)) });
  o = await call(U.buyer, 'app_proc_order', o.id);
  assert.equal(o.gates.funding, 'reserved');
  assert.deepEqual(o.gates.blockers, ['awaiting_file']);

  // Order issue opens proc_order_issued with funding_handoff_id and priced lines.
  const poFile = await upload(U.buyer, 'PO-signed.pdf');
  o = await ord(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: poFile });
  assert.equal(o.status, 'issued');
  assert.equal(o.funding_mode, 'reserved');
  assert.equal(o.legal_mode, 'exempt');
  assertAmount(o.amount, ORDER, 'the issued order');
  const hi = await handoff('proc_order_issued', o.id, o.version);
  assert.ok(hi, 'proc_order_issued is open for the issued version');
  assert.deepEqual(Object.keys(hi.payload).sort(), ['amount', 'funding_handoff_id', 'issued_file_id', 'lines', 'order_id', 'order_number', 'order_version']);
  assert.equal(hi.payload.funding_handoff_id, hf.id, 'the proc_funding handoff of the same version');
  assert.equal(hi.payload.order_version, hf.payload.order_version);
  assert.equal(hi.payload.issued_file_id, poFile);
  assertAmount(hi.payload.amount, ORDER, 'proc_order_issued');
  assert.deepEqual(hi.payload.lines, hf.payload.lines, 'the same priced lines as were funded');

  // Finance commits it -> committed.
  const c = await call(U.controller, 'app_fin_commit', hi.id);
  assert.equal(c.reservation_id, res.id);
  assertAmount(c.amount, ORDER, 'the commitment');
  assert.deepEqual(c.released_remainder, { before_vat: '0.00', total: '0.00' });
  const hia = await call(U.buyer, 'app_handoff_get', hi.id);
  assert.equal(hia.outcome, 'committed');
  assert.deepEqual(hia.answer, { commitment_id: c.id, reservation_id: res.id, released_remainder: { before_vat: '0.00', total: '0.00' } });
  assert.equal(await scalar('select status from app_fin_reservations where id = $1', [res.id]), 'committed');
  line = await costLine();
  assert.deepEqual(line.reserved, { before_vat: '0.00', total: '0.00' });
  assert.deepEqual(line.committed, { before_vat: ORDER.before_vat, total: ORDER.total });
  assert.equal(line.available.total, sar(cents(BUDGET.total) - cents(ORDER.total)), 'committed once, not reserved as well');

  // The inspector receives part of the order and finalises -> proc_receipt without prices.
  const got = await receive(o, { 'Steel rebar 12 mm': '12', 'Binding wire': '50' });
  assertNoPrices(got.view, 'the inspector\'s delivery list');
  assert.equal(got.receipt.status, 'final');
  assert.deepEqual(got.receipt.lines.map((l) => [l.description, l.accepted, l.held]), [['Steel rebar 12 mm', '12', '0'], ['Binding wire', '50', '0']]);
  const hr = got.handoff;
  assert.ok(hr, 'proc_receipt is open for receipt version 1');
  assert.equal(hr.opened_by, U.inspector, 'the inspector sends it');
  assert.deepEqual(Object.keys(hr.payload).sort(), ['evidence_file_ids', 'lines', 'order_id', 'order_number', 'order_version', 'receipt_id']);
  assert.deepEqual(hr.payload.lines, [{ order_line_id: lineId(o, 'Steel rebar 12 mm'), accepted_qty: '12' }, { order_line_id: lineId(o, 'Binding wire'), accepted_qty: '50' }]);
  assert.equal(hr.payload.order_version, hi.payload.order_version, 'Finance prices it from the issued order of the same version');
  assert.deepEqual(hr.payload.evidence_file_ids, [got.noteFile]);
  assertNoPrices(hr.payload, 'the proc_receipt payload');
  assert.ok(!/unit_price|amount/.test(JSON.stringify(hr.payload)), 'no unit_price or amount anywhere in it');
  assert.equal((await call(U.buyer, 'app_proc_order', o.id)).receiving, 'partly_received');

  // Finance takes it on.
  const taken = await call(U.ap, 'app_fin_receipt_take', hr.id);
  assert.equal(taken.status, 'accepted', 'taken on (no bill yet, so no outcome)');

  // A bill for exactly what was received, at the ordered price.
  const BILL = amountOf(12 * cents('2450.00') + 50 * cents('37.55'));
  assert.deepEqual(BILL, { before_vat: '31277.50', vat_rate: '15.00', vat: '4691.63', total: '35969.13' }, 'the expected bill amount');
  let b = await billFor(U.ap, o, SUP.steel, 'INV-7701', [{ description: 'Steel rebar 12 mm', qty: '12', unit_price: '2450.00' },
    { description: 'Binding wire', qty: '50', unit_price: '37.55' }]);
  assert.equal(b.status, 'ready', 'matched: nothing holds it');
  assert.deepEqual(b.holds.filter((h) => h.status === 'open'), []);
  assertAmount(b.amount, BILL, 'the bill');
  assert.equal(b.order_number, o.number);
  assert.deepEqual(b.order_lines.map((l) => [l.description, Number(l.ordered_qty), Number(l.accepted_qty), Number(l.billed_qty), l.order_unit_price]).sort(),
    [['Binding wire', 50, 50, 50, '37.55'], ['Steel rebar 12 mm', 20, 12, 12, '2450.00']], 'ordered, accepted and billed side by side, priced from the issued order');
  const outcome = async () => (await call(U.inspector, 'app_handoff_get', hr.id)).outcome;
  assert.equal(await outcome(), 'matching');
  assert.equal((await handoffById(hr.id)).answer.bill_id, b.id);

  // Approved by someone else.
  assert.equal(await refusal(U.ap, 'app_fin_bill_approve', b.id, b.version), 'permission_required', 'the AP accountant who registered it does not approve');
  b = await call(U.controller, 'app_fin_bill_approve', b.id, b.version);
  assert.equal(b.status, 'approved');
  assert.equal(b.approvals[0].by.id, U.controller);
  assert.equal(b.approvals[0].total, BILL.total);
  assert.equal(await outcome(), 'matched');
  line = await costLine();
  assert.deepEqual(line.approved_not_posted, { before_vat: BILL.before_vat, total: BILL.total });
  assert.deepEqual(line.billed_outside_orders, { before_vat: '0.00', total: '0.00' }, 'the bill sits inside the order\'s commitment');
  assert.equal(line.available.total, sar(cents(BUDGET.total) - cents(ORDER.total)), 'the budget counts the order once');

  // Exported, then posted.
  const prep = await call(U.ap, 'app_fin_export_prepare', [b.id]);
  assert.equal(prep.rows.length, 1);
  assert.deepEqual([prep.rows[0].before_vat, prep.rows[0].vat_rate, prep.rows[0].vat, prep.rows[0].total, prep.rows[0].currency, prep.rows[0].order_number],
    [BILL.before_vat, BILL.vat_rate, BILL.vat, BILL.total, 'SAR', o.number]);
  const batch = await call(U.ap, 'app_fin_export_record', [b.id], prep.layout.version, await upload(U.ap, 'export.csv'), 'export.csv');
  assert.deepEqual(batch.totals, { before_vat: BILL.before_vat, vat: BILL.vat, total: BILL.total });
  assert.equal((await call(U.ap, 'app_fin_bill', b.id)).status, 'exported');
  b = await call(U.ap, 'app_fin_posting_record', b.id, 'AP-2026-0101', TODAY);
  assert.equal(b.status, 'posted');
  assert.equal(await outcome(), 'payable');
  assert.deepEqual((await costLine()).posted, { before_vat: BILL.before_vat, total: BILL.total });

  // Paid in full: requested by the AP accountant, approved and recorded by treasury.
  const pay = await call(U.ap, 'app_fin_payment_request', b.id, BILL.total, 'In full', 'pp01-pay-1');
  assert.equal(pay.amount, BILL.total);
  assert.equal(await refusal(U.ap, 'app_fin_payment_decide', pay.id, 'approve', null, null), 'permission_required');
  await call(U.treasury, 'app_fin_payment_decide', pay.id, 'approve', null, null);
  const paid = await call(U.treasury, 'app_fin_payment_record', pay.id, TODAY, 'TRF-PP01-0001', await upload(U.treasury, 'bank-advice.pdf'));
  assert.equal(paid.status, 'paid');
  b = await call(U.ap, 'app_fin_bill', b.id);
  assert.equal(b.status, 'paid');
  assert.equal(b.paid, BILL.total);
  assert.equal(await outcome(), 'paid');
  assert.deepEqual((await costLine()).paid, { before_vat: BILL.before_vat, total: BILL.total });

  // The receipt handoff moved matching -> matched -> payable -> paid, each answer an event.
  const events = (await call(U.inspector, 'app_handoff_get', hr.id)).events;
  assert.deepEqual(events.map((e) => e.action), ['opened', 'accepted', 'answered', 'answer_updated', 'answer_updated', 'answer_updated']);
  assert.deepEqual(events.filter((e) => e.details?.outcome).map((e) => e.details.outcome), ['matching', 'matched', 'payable', 'paid']);
  S.pp01 = { order: o, funding: hf, issued: hi, receipt: hr, bill: b, poFile, noteFile: got.noteFile };
});

await check('PP02 a bill for more than was received, or at a higher unit price than ordered, holds and cannot be approved', async () => {
  const LINES = [{ description: 'Cement bags 50 kg', qty: '10', unit: 'bag', unit_price: '50.00' }, { description: 'Washed sand', qty: '5', unit: 'm3', unit_price: '30.00' }];
  const { order: o } = await issuedOrder({ title: 'Cement and sand', lines: LINES, supplier: SUP.cement });
  assertAmount(o.amount, amountOf(linesBefore(LINES)), 'the issued order');
  const { handoff: hr } = await receive(o, { 'Cement bags 50 kg': '10', 'Washed sand': '2' });
  await call(U.ap, 'app_fin_receipt_take', hr.id);

  // At a higher price: all ten bags received, billed at SAR 55 against SAR 50 ordered.
  const pricey = await billFor(U.ap, o, SUP.cement, 'CEM-1', [{ description: 'Cement bags 50 kg', qty: '10', unit_price: '55.00' }]);
  assertAmount(pricey.amount, amountOf(10 * cents('55.00')), 'the dearer bill');
  assert.equal(pricey.status, 'on_hold');
  const priceHolds = pricey.holds.filter((h) => h.status === 'open');
  assert.deepEqual(priceHolds.map((h) => h.kind), ['price']);
  assert.deepEqual([priceHolds[0].details.order_unit_price, priceHolds[0].details.billed_unit_price], ['50.00', '55.00']);
  assert.equal((await call(U.controller, 'app_fin_bill', pricey.id)).can.approve_blocked_by, 'holds_open');
  assert.equal(await refusal(U.controller, 'app_fin_bill_approve', pricey.id, pricey.version), 'holds_open');

  // For more than was received: five cubic metres of sand billed, two accepted.
  const more = await billFor(U.ap, o, SUP.cement, 'CEM-2', [{ description: 'Washed sand', qty: '5', unit_price: '30.00' }]);
  assertAmount(more.amount, amountOf(5 * cents('30.00')), 'the bill for more');
  assert.equal(more.status, 'on_hold');
  const qtyHolds = more.holds.filter((h) => h.status === 'open');
  assert.deepEqual(qtyHolds.map((h) => h.kind), ['quantity']);
  assert.equal(Number(qtyHolds[0].details.accepted), 2);
  assert.equal(Number(qtyHolds[0].details.difference), 3);
  assert.equal(qtyHolds[0].resolvable, false);
  assert.equal(await refusal(U.ap, 'app_fin_hold_resolve', qtyHolds[0].id, 'The rest is on its way'), 'hold_needs_correction');
  assert.equal(await refusal(U.controller, 'app_fin_bill_approve', more.id, more.version), 'holds_open');
  for (const b of [pricey, more]) assert.equal((await call(U.ap, 'app_fin_bill', b.id)).status, 'on_hold', 'still held');
  assert.equal((await handoffById(hr.id)).outcome, 'matching', 'the delivery is still being matched');
});

await check('PP03 the sender of a handoff never answers it (own_handoff), and whoever registered a bill does not approve it', async () => {
  // Someone who is the Manager in both workspaces sends the order, issues it and receives it.
  const LINES = [{ description: 'Plywood 18 mm', qty: '40', unit: 'sheet', unit_price: '95.00' }];
  const d = await draftOrder({ title: 'Formwork plywood', lines: LINES, supplier: SUP.wood, buyer: U.dual });
  let o = await ord(U.dual, 'send', { order_id: d.order.id, version: d.order.version });
  const hf = await handoff('proc_funding', o.id, o.version);
  assert.equal(hf.opened_by, U.dual);
  assert.equal(await refusal(U.dual, 'app_fin_funding_decide', hf.id, 'reserve', null, null), 'own_handoff');
  assert.equal((await call(U.dual, 'app_handoff_get', hf.id)).can.answer, false, 'the screen offers no Answer to the sender');
  await call(U.controller, 'app_fin_funding_decide', hf.id, 'reserve', null, null);
  o = await ord(U.dual, 'issue', { order_id: o.id, version: o.version, file_id: await upload(U.dual, 'PO-plywood.pdf') });
  const hi = await handoff('proc_order_issued', o.id, o.version);
  assert.equal(await refusal(U.dual, 'app_fin_commit', hi.id), 'own_handoff');
  await call(U.controller, 'app_fin_commit', hi.id);
  const { handoff: hr } = await receive(o, { 'Plywood 18 mm': '40' }, { by: U.dual });
  assert.equal(hr.opened_by, U.dual);
  assert.equal(await refusal(U.dual, 'app_fin_receipt_take', hr.id), 'own_handoff');
  await call(U.ap, 'app_fin_receipt_take', hr.id);

  // The same person registers the bill: the bill is registered, but its answer to their own
  // receipt is skipped and logged, and they do not approve it.
  const b = await billFor(U.dual, o, SUP.wood, 'PLY-40', [{ description: 'Plywood 18 mm', qty: '40', unit_price: '95.00' }]);
  assert.equal(b.status, 'ready');
  assert.equal((await handoffById(hr.id)).status, 'accepted', 'the sender\'s step does not answer their own receipt');
  assert.equal(await scalar(`select details->>'why' from app_fin_log where entity_id = $1 and action = 'answer_skipped'`, [hr.id]), 'own_handoff');
  assert.equal((await call(U.dual, 'app_fin_bill', b.id)).can.approve_blocked_by, 'four_eyes_required');
  assert.equal(await refusal(U.dual, 'app_fin_bill_approve', b.id, b.version), 'four_eyes_required');
  // A colleague approves, and that step brings the receipt up to date.
  const ok = await call(U.controller, 'app_fin_bill_approve', b.id, b.version);
  assert.equal(ok.status, 'approved');
  assert.equal((await handoffById(hr.id)).outcome, 'matched');
});

await check('PP04 the inspector sees the receipt handoff but not proc_order_issued or any price; a bills-only holder still matches prices through Finance\'s own function', async () => {
  const p = S.pp01;
  assert.ok(p, 'needs PP01');
  assert.deepEqual(await keysOf('procurement', 'receiving_inspector'), ['procurement.receiving.inspect', 'procurement.today.view'], 'inspectors hold no key that shows prices');
  const seen = await call(U.inspector, 'app_handoffs_list', null, null, null, 500);
  assert.ok(seen.some((h) => h.id === p.receipt.id), 'the inspector sees the receipt handoff');
  assert.deepEqual([...new Set(seen.map((h) => h.type))], ['proc_receipt'], 'and only receipt handoffs');
  assertNoPrices(seen.map((h) => ({ payload: h.payload, answer: h.answer })), 'what the inspector sees of the handoffs');
  assert.equal(await refusal(U.inspector, 'app_handoff_get', p.issued.id), 'not_found', 'proc_order_issued is not theirs to see');
  assert.equal(await refusal(U.inspector, 'app_handoff_get', p.funding.id), 'not_found');
  assert.equal(await refusal(U.inspector, 'app_proc_order', p.order.id), 'not_found', 'nor the order with its prices');
  assertNoPrices(await call(U.inspector, 'app_proc_receipt', p.receipt.source_id), 'the receipt as the inspector reads it');
  assertNoPrices(await call(U.inspector, 'app_proc_deliveries', { complete: true }), 'the deliveries list');
  assert.equal(await opens(U.inspector, p.poFile), false, 'nor the issued order file');

  // The AP accountant holds the bills keys but not finance.reservations.decide: no issued order
  // handoff, yet the bill is priced from it.
  assert.ok(!(await keysOf('finance', 'ap_accountant')).includes('finance.reservations.decide'));
  assert.equal(await refusal(U.ap, 'app_handoff_get', p.issued.id), 'not_found');
  assert.ok((await call(U.ap, 'app_handoffs_list', null, null, null, 500)).every((h) => h.type !== 'proc_order_issued' && h.type !== 'proc_funding'));
  const priced = (await call(U.ap, 'app_fin_bill', p.bill.id)).order_lines.map((l) => [l.description, l.order_unit_price]).sort();
  assert.deepEqual(priced, [['Binding wire', '37.55'], ['Steel rebar 12 mm', '2450.00']]);
  // Treasury holds only finance.bills.view among the bill keys, and reads the same prices.
  const treasury = await keysOf('finance', 'treasury_approver');
  assert.ok(treasury.includes('finance.bills.view') && !treasury.includes('finance.reservations.decide') && !treasury.includes('finance.bills.register'));
  assert.equal(await refusal(U.treasury, 'app_handoff_get', p.issued.id), 'not_found');
  assert.deepEqual((await call(U.treasury, 'app_fin_bill', p.bill.id)).order_lines.map((l) => [l.description, l.order_unit_price]).sort(), priced);
  // A new bill matched by the AP accountant against a price it cannot see in any handoff.
  const LINES = [{ description: 'Glass panel 6 mm', qty: '8', unit: 'panel', unit_price: '410.00' }];
  const { order: o } = await issuedOrder({ title: 'Glass panels', lines: LINES, supplier: SUP.glass });
  await call(U.ap, 'app_fin_receipt_take', (await receive(o, { 'Glass panel 6 mm': '8' })).handoff.id);
  const b = await billFor(U.ap, o, SUP.glass, 'GL-8', [{ description: 'Glass panel 6 mm', qty: '8', unit_price: '415.00' }]);
  const hold = b.holds.find((h) => h.kind === 'price' && h.status === 'open');
  assert.ok(hold, 'a dearer price is caught');
  assert.equal(hold.details.order_unit_price, '410.00');
});

await check('PP05a a restricted delivery note or signed order named in a payload opens to Finance\'s receiving side (D-4) and to nobody outside the handoff', async () => {
  const signed = await upload(U.buyer, 'PO-signed-and-stamped.pdf', true);
  const LINES = [{ description: 'Granite tiles 60x60', qty: '120', unit: 'm2', unit_price: '88.00' }];
  const { order: o, issued: hi } = await issuedOrder({ title: 'Granite tiles', lines: LINES, supplier: SUP.stone, issuedFile: signed, commit: false });
  assert.equal(hi.payload.issued_file_id, signed);
  const note = await upload(U.inspector, 'delivery-note-signed.pdf', true);
  const { handoff: hr } = await receive(o, { 'Granite tiles 60x60': '120' }, { note });
  assert.deepEqual(hr.payload.evidence_file_ids, [note]);
  // The signed order: the receiver of proc_order_issued (the controller) and its sending side
  // (orders.view: buyer, approver) open it; Procurement's own rule never opens a restricted file.
  for (const [who, user, expected] of [['controller', U.controller, true], ['buyer', U.buyer, true], ['approver', U.approver, true],
    ['AP (bills only)', U.ap, false], ['treasury', U.treasury, false], ['inspector', U.inspector, false], ['requester', U.requester, false], ['outsider', U.outsider, false]]) {
    assert.equal(await opens(user, signed), expected, `the signed order for the ${who}`);
  }
  const fundingView = (await call(U.controller, 'app_fin_funding', false)).orders.find((x) => x.id === hi.id);
  assert.deepEqual(fundingView.files.map((f) => [f.file_id, f.can_open]), [[signed, true]], 'Finance lists it and the controller opens it');
  // The delivery note: the receiver of proc_receipt (finance.bills.view) and the inspectors open it.
  for (const [who, user, expected] of [['AP', U.ap, true], ['controller', U.controller, true], ['treasury', U.treasury, true], ['inspector', U.inspector, true],
    ['buyer', U.buyer, false], ['approver', U.approver, false], ['requester', U.requester, false], ['outsider', U.outsider, false]]) {
    assert.equal(await opens(user, note), expected, `the delivery note for the ${who}`);
  }
  const inbox = (await call(U.ap, 'app_fin_bill_inbox')).receipts.find((x) => x.id === hr.id);
  assert.deepEqual(inbox.files.map((f) => [f.name, f.can_open]), [['delivery-note-signed.pdf', true]]);
  S.pp05 = { order: o, issued: hi, signed };
});

await check('PP05b an issued order version replaced before Finance took it on stops opening its restricted file (D-5)', async () => {
  const p = S.pp05;
  assert.ok(p, 'needs PP05a');
  assert.equal(await opens(U.controller, p.signed), true, 'open while version 1 waits for Finance');
  let o = await call(U.buyer, 'app_proc_order', p.order.id);
  o = await ord(U.buyer, 'variation_propose', { order_id: o.id, version: o.version, reason: 'Ten more square metres for the lobby',
    changes: [{ order_line_id: o.lines[0].id, qty: '130' }], request_key: 'pp05b-variation' });
  await ord(U.approver, 'variation_decide', { variation_id: o.variations[0].id, decision: 'approve' });
  o = await call(U.buyer, 'app_proc_order', o.id);
  assert.equal(o.version, o.issued_version + 1);
  assertAmount(o.amount, amountOf(130 * cents('88.00')), 'the changed order');
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  await call(U.controller, 'app_fin_funding_decide', (await handoff('proc_funding', o.id, o.version)).id, 'reserve', null, null);
  const signed2 = await upload(U.buyer, 'PO-signed-v2.pdf', true);
  o = await ord(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: signed2 });
  assert.equal((await handoffById(p.issued.id)).status, 'superseded', 'version 1\'s issued order is replaced');
  assert.equal(await opens(U.controller, p.signed), false, 'replaced before anyone took it on: its file no longer opens');
  assert.equal(await opens(U.controller, signed2), true, 'the new version\'s file opens');
  assert.equal(await opens(U.buyer, p.signed), true, 'its uploader still opens it');
});

await check('PP05c an order withdrawn before Finance took it on stops opening its files to Finance (D-5)', async () => {
  const LINES = [{ description: 'Door handles', qty: '60', unit: 'pc', unit_price: '45.00' }];
  const { order: d } = await draftOrder({ title: 'Door handles', lines: LINES, supplier: SUP.stone });
  const terms = await upload(U.buyer, 'supplier-terms.pdf');
  let o = await ord(U.buyer, 'update', { order_id: d.id, version: d.version, terms_mode: 'custom', terms_file_id: terms });
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  const hf = await handoff('proc_funding', o.id, o.version);
  assert.equal(hf.status, 'open');
  assert.equal(await opens(U.controller, terms), true, 'while Finance is asked, its receiver opens the order\'s files');
  await ord(U.buyer, 'cancel', { order_id: o.id, version: o.version, reason: 'Sent to the wrong supplier' });
  assert.equal((await handoffById(hf.id)).status, 'withdrawn', 'cancelling withdraws the funding request');
  assert.equal(await scalar(`select count(*)::int from app_handoff_events where handoff_id = $1 and action in ('accepted', 'answered', 'refused', 'evidence_recorded')`, [hf.id]), 0,
    'nobody in Finance took it on');
  const rule = async (fn) => (await browserSql(U.controller, `select app_private.${fn}($1) v`, [terms]))[0].v;
  const through = { groundwork: await rule('file_groundwork_visible'), procurement: await rule('file_proc_visible') };
  assert.equal(through.groundwork, false, 'the groundwork\'s handoff rule does not open it to Finance');
  assert.equal(await opens(U.controller, terms), false,
    'DEFECT (Procurement): withdrawn before Finance took it on, yet the order\'s file still opens to Finance through app_files_follow_procurement: '
    + 'proc_entity_visible (supabase/migrations/20261110120000_procurement_foundations.sql:712-716) opens an order\'s files to the receiving side of any '
    + 'proc_funding/proc_order_issued/proc_legal handoff on it, whatever its status, and does not apply app_private.handoff_files_open (D-5); '
    + `the same holds for receipts (:721-722). Opened through ${JSON.stringify(through)}`);
});

await check('PP06 retries: one order version sent twice is one handoff and reserved twice is one reservation; a new order version replaces the old funding and releases what it reserved', async () => {
  const LINES = [{ description: 'Paint white 18 L', qty: '30', unit: 'bucket', unit_price: '120.00' }];
  const ORDER = amountOf(linesBefore(LINES));
  const { order: d } = await draftOrder({ title: 'Paint', lines: LINES, supplier: SUP.paint });
  const send = (o) => ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  const fundings = async (id) => q(`select id, source_version, status from app_handoffs where type = 'proc_funding' and source_id = $1 order by source_version, opened_at`, [id]);
  const reservations = async (id) => q(`select id, order_version, status, release_reason from app_fin_reservations where order_id = $1 order by order_version`, [id]);
  let o = await send(d);
  o = await send(o);
  assert.equal(o.version, 1);
  assert.deepEqual((await fundings(o.id)).map((h) => [h.source_version, h.status]), [[1, 'open']], 'sent twice: one funding handoff');
  const h1 = await handoff('proc_funding', o.id, 1);
  const r1 = await call(U.controller, 'app_fin_funding_decide', h1.id, 'reserve', null, null);
  const again = await call(U.controller, 'app_fin_funding_decide', h1.id, 'reserve', null, null);
  assert.equal(again.id, r1.id);
  assert.equal(again.repeated, true);
  assertAmount(r1.amount, ORDER, 'the reservation');
  assert.equal((await reservations(o.id)).length, 1, 'reserved twice: one reservation');
  assert.equal(await scalar(`select count(*)::int from app_handoff_events where handoff_id = $1 and action in ('answered', 'answer_updated')`, [h1.id]), 1, 'answered once');
  const reservedBefore = cents((await costLine()).reserved.total);

  // A new version: the reserved funding of version 1 no longer lets it issue.
  o = await ord(U.buyer, 'revise', { order_id: o.id, version: o.version, reason: 'The supplier asked for a new delivery date' });
  assert.equal(o.version, 2);
  assert.equal(o.gates.funding, 'not_sent', 'version 1\'s funding does not count for version 2');
  assert.equal(await refusal(U.buyer, 'app_proc_order_action', 'issue', { order_id: o.id, version: o.version, file_id: await upload(U.buyer) }), 'order_blocked');
  o = await send(o);
  assert.equal(o.gates.funding, 'waiting');
  // Another version before Finance answers: version 2's request is withdrawn and cannot be reserved.
  o = await ord(U.buyer, 'revise', { order_id: o.id, version: o.version, reason: 'The delivery date changed again' });
  assert.deepEqual((await fundings(o.id)).map((h) => [h.source_version, h.status]), [[1, 'answered'], [2, 'withdrawn']]);
  assert.equal(await refusal(U.controller, 'app_fin_funding_decide', (await handoff('proc_funding', o.id, 2)).id, 'reserve', null, null), 'handoff_closed');
  o = await send(o);
  const h3 = await handoff('proc_funding', o.id, 3);
  const r3 = await call(U.controller, 'app_fin_funding_decide', h3.id, 'reserve', null, null);
  assert.deepEqual((await reservations(o.id)).map((r) => [r.order_version, r.status]), [[1, 'released'], [3, 'reserved']], 'version 1\'s reservation is released');
  assert.match((await reservations(o.id))[0].release_reason, /version 3/);
  assert.equal(cents((await costLine()).reserved.total), reservedBefore, 'only the current version is reserved: counted once, not twice');

  // Issued twice is one issued order; committed twice is one commitment.
  const file = await upload(U.buyer, 'PO-paint.pdf');
  o = await ord(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: file });
  const twice = await ord(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: file });
  assert.equal(twice.issued_version, o.issued_version);
  assert.equal(await scalar(`select count(*)::int from app_handoffs where type = 'proc_order_issued' and source_id = $1`, [o.id]), 1);
  const hi = await handoff('proc_order_issued', o.id, 3);
  assert.equal(hi.payload.funding_handoff_id, h3.id, 'issued on the funding of its own version');
  const c = await call(U.controller, 'app_fin_commit', hi.id);
  const c2 = await call(U.controller, 'app_fin_commit', hi.id);
  assert.equal(c2.id, c.id);
  assert.equal(c2.repeated, true);
  assert.equal(c.reservation_id, r3.id);
  assert.equal(await scalar(`select count(*)::int from app_fin_commitments where order_id = $1`, [o.id]), 1);
});

await check('PP07 a project picked from Procurement\'s own project list is one Finance can budget and fund', async () => {
  const listed = await call(U.requester, 'app_proc_projects', null);
  const picked = listed.find((p) => p.name === 'Synthetic Tower');
  assert.ok(picked, 'Procurement lists the project');
  const LINES = [{ description: 'Kerb stones', qty: '200', unit: 'pc', unit_price: '12.50' }];
  const { order: d } = await draftOrder({ title: 'Kerb stones', lines: LINES, supplier: SUP.stone, project: picked.id });
  const o = await ord(U.buyer, 'send', { order_id: d.id, version: d.version });
  const hf = await handoff('proc_funding', o.id, o.version);
  const observed = {
    project_listed: picked.id === PROJECT ? 'all_projects' : await scalar(`select m.name from records r join models m on m.id = r.model_id where r.id = $1`, [picked.id]),
    budget: await refusal(U.controller, 'app_fin_budget_draft_save', picked.id, null, null, [{ cost_code: 'CIV-01', before_vat: '1000.00', vat_rate: '15' }], 'Kerbs', 'pp07-budget'),
    funding: await call(U.controller, 'app_fin_funding_decide', hf.id, 'reserve', null, null).then((x) => x.code ?? x.status, (e) => code(e)),
  };
  assert.deepEqual(observed, { project_listed: 'all_projects', budget: null, funding: 'reserved' },
    `DEFECT (Procurement): app_proc_projects (supabase/migrations/20261110120200_procurement_receiving.sql:272) lists records of our_projects, `
    + `while Finance budgets and funds only all_projects (app_private.fin_is_project, 20261110130000_finance_foundations.sql:382-385; `
    + `the funding refusal at :882-886). Observed ${JSON.stringify(observed)}`);
});

await check('PP08 with two deliveries on one order, each receipt handoff follows the bill for its own delivery', async () => {
  const LINES = [{ description: 'Steel beams HEB 200', qty: '20', unit: 'pc', unit_price: '500.00' }];
  const { order: o } = await issuedOrder({ title: 'Steel beams', lines: LINES, supplier: SUP.steel });
  const first = (await receive(o, { 'Steel beams HEB 200': '12' })).handoff;
  await call(U.ap, 'app_fin_receipt_take', first.id);
  const second = (await receive(o, { 'Steel beams HEB 200': '8' })).handoff;
  // The first delivery is billed, approved, exported, posted and paid in full.
  let b = await billFor(U.ap, o, SUP.steel, 'HEB-12', [{ description: 'Steel beams HEB 200', qty: '12', unit_price: '500.00' }]);
  b = await call(U.controller, 'app_fin_bill_approve', b.id, b.version);
  const prep = await call(U.ap, 'app_fin_export_prepare', [b.id]);
  await call(U.ap, 'app_fin_export_record', [b.id], prep.layout.version, await upload(U.ap, 'export-heb.csv'), 'export-heb.csv');
  await call(U.ap, 'app_fin_posting_record', b.id, 'AP-2026-0108', TODAY);
  const pay = await call(U.ap, 'app_fin_payment_request', b.id, b.amount.total, 'In full', 'pp08-pay-1');
  await call(U.treasury, 'app_fin_payment_decide', pay.id, 'approve', null, null);
  await call(U.treasury, 'app_fin_payment_record', pay.id, TODAY, 'TRF-PP08-0001', null);
  const state = async (h) => { const x = await handoffById(h.id); return `${x.status}/${x.outcome ?? '-'}`; };
  const observed = { first_after_its_bill_paid: await state(first), second_not_billed_yet: await state(second) };
  // Then the second delivery is billed.
  await call(U.ap, 'app_fin_receipt_take', second.id);
  await billFor(U.ap, o, SUP.steel, 'HEB-8', [{ description: 'Steel beams HEB 200', qty: '8', unit_price: '500.00' }]);
  observed.first_after_second_bill = await state(first);
  observed.second_after_its_bill = await state(second);
  const ok = observed.first_after_its_bill_paid === 'answered/paid' && !/paid|payable|matched/.test(observed.second_not_billed_yet)
    && observed.first_after_second_bill === 'answered/paid' && observed.second_after_its_bill === 'answered/matching';
  assert.ok(ok, 'DEFECT (Finance): app_private.fin_bill_tell (supabase/migrations/20261110130100_finance_bills.sql:350-352) answers every live '
    + 'receipt of the order (fin_order_receipts, :180-184) with the step of whichever bill moved, not the receipts that bill covers: a delivery '
    + 'nobody billed is answered paid (without Finance taking it on), and a paid delivery goes back to matching when the next bill is '
    + `registered. Observed ${JSON.stringify(observed)}`);
});

console.log(`\n${passed} purchase-to-pay checks passed, ${failed} failed`);
