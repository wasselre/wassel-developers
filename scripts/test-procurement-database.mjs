// Local PGlite checks for Procurement (migrations *_procurement_*.sql, docs/procurement.md): its
// permissions and roles, requests, packages and quotes, awards, the four gates on issuing an
// order, priced variations, receiving with held excess, the handoffs to Finance and Legal, the
// repairs Property management hands over, files and settings. The scenario ids P01-P07 are the
// acceptance scenarios of the build plan (tab "Procurement"). Synthetic data only: no environment
// files, remote database or provider calls. Finance's and Legal's answers are given here through
// the shared internal functions, as their own checked functions will.
// Run with: node scripts/test-procurement-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const MIGRATIONS = readdirSync('supabase/migrations').sort();
const loadFile = async (name) => {
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', name, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};
const load = async (suffix) => {
  const name = MIGRATIONS.find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  await loadFile(name);
};

// What the real chain has and this test database does not (as in the groundwork's checks): the file
// field types file_links reads, hand-made document links, read rules on files, and the files'
// confidentiality label. Property management's repair table is a stand-in with its cost bearer.
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN IF NOT EXISTS confidentiality text;
  ALTER TABLE public.files ADD COLUMN IF NOT EXISTS document_type text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated
    USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  CREATE POLICY test_live_only ON public.files AS RESTRICTIVE FOR SELECT TO authenticated USING (status = 'active');
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
await load('_property_management_foundations.sql');
await db.exec(`CREATE TABLE public.app_pm_requests(id uuid PRIMARY KEY, cost_bearer text);`);
// Every groundwork migration, in order, then Procurement's.
for (const name of MIGRATIONS.filter((n) => /_shared_groundwork.*\.sql$/.test(n))) await loadFile(name);
const PROC = MIGRATIONS.filter((n) => /_procurement_.*\.sql$/.test(n));
assert.ok(PROC.length >= 3, 'the Procurement migrations are here');
for (const name of PROC) await loadFile(name);

// Keys Finance, Legal and Property management add in their own releases; here so people can hold
// them and those workspaces count as set up. Legal's standard purchase terms are a stand-in.
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('finance.reservations.decide', 'finance', false, false, 'Answer funding', 'الرد على التمويل', 1),
  ('finance.bills.view', 'finance', true, false, 'See bills', 'عرض الفواتير', 2),
  ('legal.agreements.view', 'legal', true, false, 'See agreements', 'عرض الاتفاقيات', 1),
  ('pm.repairs.route', 'property', false, false, 'Route repairs', 'توجيه الصيانة', 90);
  CREATE TABLE public.test_legal_terms(id uuid, version text, sha256 text, approved_at timestamptz, is_current boolean);
  CREATE FUNCTION app_private.legal_standard_terms_current() RETURNS jsonb LANGUAGE sql STABLE AS
    $$ SELECT to_jsonb(t) - 'is_current' FROM public.test_legal_terms t WHERE t.is_current LIMIT 1 $$;`);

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
const sqlRefusal = async (user, sql, args = []) => {
  try { await sqlAs(user, sql, args); return null; } catch (e) { return code(e); }
};
const browserSql = async (user, sql, args = []) => {
  await as(user);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};
const browserRefusal = async (user, sql, args = []) => {
  try { await browserSql(user, sql, args); return null; } catch (e) { return String(e.message); }
};

// ---------------------------------------------------------------- people in their roles
const U = {
  requester: uuid(401), requester2: uuid(402), buyer: uuid(403), buyer2: uuid(404), approver: uuid(405), inspector: uuid(406),
  manager: uuid(407), approverRequester: uuid(408), controller: uuid(409), ap: uuid(410), lawyer: uuid(411), pmUser: uuid(412),
  outsider: uuid(413), uploader: uuid(414), buyerOwn: uuid(415), ordersOwn: uuid(416), approverOwn: uuid(417),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `proc-${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const join = async (kind, roleKey, users) => {
  const w = await ws(kind);
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [w, roleKey]);
  assert.ok(role, `role ${kind}/${roleKey}`);
  for (const u of users) {
    const m = await scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
      on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [w, u]);
    await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [m, role]);
  }
};
const testRole = async (kind, roleKey, keys, users) => {
  const w = await ws(kind);
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
    values ($1, $2, $2, $2, 'test', 90) returning id`, [w, roleKey]);
  for (const k of keys) await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [role, k, 'all']);
  await join(kind, roleKey, users);
};
await join('procurement', 'site_requester', [U.requester, U.requester2, U.approverRequester]);
await join('procurement', 'buyer', [U.buyer, U.buyer2]);
await join('procurement', 'project_approver', [U.approver, U.approverRequester]);
await join('procurement', 'receiving_inspector', [U.inspector]);
await join('procurement', 'manager', [U.manager]);
await testRole('finance', 'test_controller', ['finance.reservations.decide'], [U.controller]);
await testRole('finance', 'test_ap', ['finance.bills.view'], [U.ap]);
await testRole('legal', 'test_lawyer', ['legal.agreements.view'], [U.lawyer]);
await testRole('property', 'test_router', ['pm.repairs.route'], [U.pmUser]);
// A buyer who sees only their own requests (D-6: handoffs follow the role's scope).
{
  const w = await ws('procurement');
  const r = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort) values ($1, 'test_buyer_own', 'x', 'x', 'test', 91) returning id`, [w]);
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'procurement.requests.view', 'own'), ($1, 'procurement.packages.manage', 'all')`, [r]);
  await join('procurement', 'test_buyer_own', [U.buyerOwn]);
  // A buyer who issues orders but sees only their own (acting on a handoff follows the acting side's key).
  const o = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort) values ($1, 'test_orders_own', 'x', 'x', 'test', 92) returning id`, [w]);
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'procurement.orders.view', 'own'), ($1, 'procurement.orders.issue', 'all')`, [o]);
  await join('procurement', 'test_orders_own', [U.ordersOwn]);
  // An approver whose own lists are set to 'own' (R17-B-7: approving does not widen them).
  const a = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort) values ($1, 'test_approver_own', 'x', 'x', 'test', 93) returning id`, [w]);
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'procurement.requests.view', 'own'),
    ($1, 'procurement.orders.view', 'own'), ($1, 'procurement.requests.approve', 'all'), ($1, 'procurement.awards.approve', 'all')`, [a]);
  await join('procurement', 'test_approver_own', [U.approverOwn]);
}

// Projects, suppliers and files.
// Projects are All Projects records (as Finance funds them, and every lookup since 20261011120000).
const ALL = await scalar(`select id from models where name = 'all_projects'`);
const OUR = await scalar(`select id from models where name = 'our_projects'`);
const PROJECT = await scalar(`insert into records(model_id, data) values ($1, '{"project_name":"Synthetic Tower"}') returning id`, [ALL]);
const PROJECT2 = await scalar(`insert into records(model_id, data) values ($1, '{"project_name":"Synthetic Villas"}') returning id`, [ALL]);
const BROKERED = await scalar(`insert into records(model_id, data) values ($1, '{"project_name":"Marketed for others"}') returning id`, [OUR]);
let fileNo = 0;
const upload = async (user, name = 'doc.pdf') => {
  fileNo += 1;
  const id = uuid(9000 + fileNo);
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', $3)`, [id, user, name]);
  return id;
};
const party = async (name, cr) => (await call(U.buyer, 'app_party_save', null, null, { kind: 'company', name_en: name, cr_number: cr }, `party-${cr}`)).id;
const S = {};

// ---------------------------------------------------------------- shortcuts for the steps
const req = (user, action, payload) => call(user, 'app_proc_request_action', action, payload);
const pkg = (user, action, payload) => call(user, 'app_proc_package_action', action, payload);
const ord = (user, action, payload) => call(user, 'app_proc_order_action', action, payload);
const rcv = (user, action, payload) => call(user, 'app_proc_receipt_action', action, payload);
const order = (user, id) => call(user, 'app_proc_order', id);
const pkgRefusal = (user, action, payload) => refusal(user, 'app_proc_package_action', action, payload);
const ordRefusal = (user, action, payload) => refusal(user, 'app_proc_order_action', action, payload);
const handoff = async (type, source, version) => (await q('select * from app_handoffs where type = $1 and source_id = $2 and source_version = $3', [type, source, version]))[0];
const answer = (user, id, outcome, ans) => sqlAs(user, 'select (app_private.handoff_answer($1, $2, $3)).status v', [id, outcome, ans]);

/** An approved request with lines [description, qty, unit]. */
const approvedRequest = async (user, title, lines, extra = {}) => {
  let r = await req(user, 'save', { title, project_id: PROJECT, cost_code: 'CC-100', lines: lines.map(([description, qty, unit]) => ({ description, qty, unit })), ...extra });
  r = await req(user, 'submit', { id: r.id, version: r.version });
  return req(U.approver, 'approve', { id: r.id, version: r.version });
};
/** A package with one quote per supplier at the given unit prices (excluding VAT, 15%). */
const quotedPackage = async (requests, quotes) => {
  let k = await pkg(U.buyer, 'save', { title: 'Package ' + requests.map((r) => r.number).join(' '), request_ids: requests.map((r) => r.id) });
  const lines = k.comparison.lines;
  for (const [supplier, prices] of quotes) {
    k = await pkg(U.buyer, 'quote_save', { package_id: k.id, supplier_party_id: supplier, vat_basis: 'exclusive', vat_rate: '15', received_on: '2026-11-01',
      lines: lines.map((l, i) => ({ request_line_id: l.request_line_id, unit_price: prices[i] })) });
  }
  return k;
};
const currentQuote = (k, supplier) => k.comparison.quotes.find((x) => x.supplier.id === supplier);
const award = async (k, supplier, reason = 'Lowest complete price') => {
  let p = await pkg(U.buyer, 'recommend', { package_id: k.id, quote_id: currentQuote(k, supplier).quote_id, reason, single_source_reason: 'Only one maker of this item' });
  p = await pkg(U.approver, 'award_decide', { award_id: p.award.id, approve: true });
  return p;
};
const terms = async (o) => ord(U.buyer, 'update', { order_id: o.id, version: o.version, terms_mode: 'custom', terms_file_id: await upload(U.buyer, 'terms.pdf') });

// ---------------------------------------------------------------- the workspace
await check('P08 Procurement\'s keys are in the catalogue in both languages, the Manager holds them all and the Member none, and the inspector sends the receipt handoff', async () => {
  const keys = await q(`select key, scoped, label_en, label_ar from app_permission_catalog where workspace_kind = 'procurement' order by sort`);
  const names = keys.map((k) => k.key);
  for (const k of ['procurement.today.view', 'procurement.requests.view', 'procurement.requests.create', 'procurement.requests.approve',
    'procurement.packages.manage', 'procurement.awards.approve', 'procurement.orders.view', 'procurement.orders.issue',
    'procurement.receiving.inspect', 'procurement.receiving.correct', 'procurement.history.view', 'procurement.settings',
    'procurement.suppliers.view', 'procurement.suppliers.manage']) assert.ok(names.includes(k), k);
  assert.ok(keys.every((k) => k.label_en.length > 5 && /[؀-ۿ]/.test(k.label_ar)), 'every label in English and Arabic');
  assert.deepEqual(keys.filter((k) => k.scoped).map((k) => k.key).sort(), ['procurement.orders.view', 'procurement.requests.view', 'procurement.today.view']);
  const manager = await q(`select rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    join app_workspaces w on w.id = r.workspace_id where w.kind = 'procurement' and r.key = 'manager' and rp.permission_key like 'procurement.%'`);
  assert.equal(manager.length, keys.length, 'the Manager holds every Procurement key');
  const member = await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    join app_workspaces w on w.id = r.workspace_id where w.kind = 'procurement' and r.key = 'member'`);
  assert.equal(member, 0, 'the default role holds nothing');
  const inspector = (await q(`select rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    join app_workspaces w on w.id = r.workspace_id where w.kind = 'procurement' and r.key = 'receiving_inspector' order by 1`)).map((r) => r.permission_key);
  assert.deepEqual(inspector, ['procurement.receiving.inspect', 'procurement.today.view'], 'inspectors hold no key that shows prices');
  assert.equal(await scalar(`select from_key from app_handoff_types where key = 'proc_receipt'`), 'procurement.receiving.inspect');
  assert.equal(await refusal(U.outsider, 'app_proc_requests', {}), 'permission_required');
  assert.equal(await refusal(U.outsider, 'app_proc_today'), 'permission_required');
  S.supplierA = await party('Synthetic Steel Co', '1010000001');
  S.supplierB = await party('Synthetic Metals Est', '1010000002');
  S.supplierC = await party('Synthetic Cement Co', '1010000003');
});

await check('P01 a request submitted twice with one request key is one request; its requester does not approve it', async () => {
  const fields = { title: 'Rebar for level 3', project_id: PROJECT, cost_code: 'CC-100', need_by: '2026-12-01',
    lines: [{ description: 'Steel rebar 12 mm', qty: '12', unit: 'ton' }], request_key: 'req-key-0001' };
  const first = await req(U.requester, 'save', fields);
  const again = await req(U.requester, 'save', fields);
  assert.equal(first.id, again.id);
  assert.equal(await scalar(`select count(*)::int from app_proc_requests where title = 'Rebar for level 3'`), 1);
  assert.match(first.number, /^PR-\d{4}-0001$/);
  assert.equal(first.lines[0].qty, '12');
  const submitted = await req(U.requester, 'submit', { id: first.id, version: first.version });
  const twice = await req(U.requester, 'submit', { id: first.id, version: first.version });
  assert.equal(twice.status, 'submitted');
  assert.equal(twice.version, submitted.version, 'a repeated submit changes nothing');
  assert.equal(await refusal(U.requester, 'app_proc_request_action', 'approve', { id: first.id, version: submitted.version }), 'permission_required');
  // A manager holds every key, and still does not approve their own request.
  const own = await req(U.manager, 'save', { title: 'Site office chairs', project_id: PROJECT, cost_code: 'CC-100', lines: [{ description: 'Chair', qty: '4', unit: 'pc' }] });
  const ownSub = await req(U.manager, 'submit', { id: own.id, version: own.version });
  assert.equal(await refusal(U.manager, 'app_proc_request_action', 'approve', { id: own.id, version: ownSub.version }), 'own_request');
  assert.equal(await refusal(U.approver, 'app_proc_request_action', 'reject', { id: own.id, version: ownSub.version }), 'reason_required');
  const approved = await req(U.approver, 'approve', { id: first.id, version: submitted.version });
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approved_by.id, U.approver);
  assert.equal(await refusal(U.requester, 'app_proc_request_action', 'save', { id: first.id, version: approved.version, title: 'Changed' }), 'permission_required');
  S.rebar = approved;
  // Another requester sees only their own (scope own).
  const other = await call(U.requester2, 'app_proc_requests', {});
  assert.equal(other.requests.length, 0);
  assert.equal(await refusal(U.requester2, 'app_proc_request', first.id), 'not_found');
});

await check('P02 an award approved on quote v1 no longer issues once the price changes: issue waits for an award on the new version', async () => {
  let k = await quotedPackage([S.rebar], [[S.supplierA, ['100']], [S.supplierB, ['110']]]);
  assert.equal(k.scope_version, 1);
  const a = currentQuote(k, S.supplierA);
  assert.equal(a.amount.before_vat, '1200.00');
  assert.equal(a.amount.vat, '180.00');
  assert.equal(a.amount.total, '1380.00');
  assert.ok(a.lowest, 'the lowest complete quote is marked');
  // The comparison is adjusted beside the original, which stays as received.
  k = await pkg(U.buyer, 'adjust', { quote_id: currentQuote(k, S.supplierB).quote_id, amount: '-50', reason: 'Free delivery offered by email' });
  assert.equal(currentQuote(k, S.supplierB).compared_before_vat, '1270.00');
  assert.equal(currentQuote(k, S.supplierB).amount.before_vat, '1320.00');
  await assert.rejects(db.query(`update app_proc_quote_lines set unit_price = 1`), /quote_frozen/);
  // The buyer recommends; the buyer does not approve their own recommendation.
  const rec = await pkg(U.buyer, 'recommend', { package_id: k.id, quote_id: a.quote_id, reason: 'Lowest complete price' });
  assert.equal(rec.award.status, 'recommended');
  assert.equal(await pkgRefusal(U.manager, 'award_decide', { award_id: rec.award.id, approve: false }), 'reason_required');
  k = await pkg(U.approver, 'award_decide', { award_id: rec.award.id, approve: true });
  assert.equal(k.award.status, 'approved');
  let o = await ord(U.buyer, 'draft', { package_id: k.id });
  assert.equal(o.status, 'draft');
  assert.match(o.number, /^PO-\d{4}-0001$/);
  assert.equal(o.amount.total, '1380.00');
  o = await terms(o);
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  const fund1 = await handoff('proc_funding', o.id, o.version);
  assert.ok(fund1, 'funding asked for this version');
  assert.equal(fund1.payload.amount.total, '1380.00');
  assert.equal(fund1.payload.lines[0].unit_price, '100.00');
  // The supplier changes the price: quote v2. The award on v1 is void and issue waits.
  k = await pkg(U.buyer, 'quote_save', { package_id: k.id, supplier_party_id: S.supplierA, vat_basis: 'exclusive', vat_rate: '15', received_on: '2026-11-02',
    replaces_quote_id: a.quote_id, lines: [{ request_line_id: k.comparison.lines[0].request_line_id, unit_price: '95' }] });
  assert.equal(currentQuote(k, S.supplierA).version_no, 2);
  assert.equal(k.award, null, 'the award on version 1 is void');
  assert.equal((await q(`select void_reason from app_proc_awards where id = $1`, [rec.award.id]))[0].void_reason, 'quote_revised');
  o = await order(U.buyer, o.id);
  assert.ok(o.gates.blockers.includes('award_not_current'));
  assert.equal(await ordRefusal(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: await upload(U.buyer, 'po.pdf') }), 'order_blocked');
  // A new award on version 2: the draft follows it as a new order version and asks again.
  k = await award(k, S.supplierA);
  o = await ord(U.buyer, 'draft', { package_id: k.id });
  assert.equal(o.version, 3);
  assert.equal(o.amount.before_vat, '1140.00');
  assert.equal((await q(`select status from app_handoffs where id = $1`, [fund1.id]))[0].status, 'withdrawn', 'the old version\'s funding request is withdrawn');
  S.rebarPackage = k; S.rebarOrder = o;
});

await check('P03 an order waits for Finance; with Finance switched off a colleague records dated evidence, and whoever recorded it does not issue', async () => {
  let o = await ord(U.buyer, 'send', { order_id: S.rebarOrder.id, version: S.rebarOrder.version });
  o = await order(U.buyer, o.id);
  assert.deepEqual(o.gates.blockers, ['awaiting_finance', 'awaiting_legal']);
  assert.equal(await ordRefusal(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: await upload(U.buyer) }), 'order_blocked');
  const hf = await handoff('proc_funding', o.id, o.version);
  assert.equal(await refusal(U.buyer, 'app_handoff_record_evidence', hf.id, '2026-11-05', 'Funding approved by email', null), 'receiver_on');
  // Finance is switched off: the evidence path, by someone other than the sender.
  await sqlAs(PEOPLE.owner, `select app_private.workspace_enabled_set('finance', false, 'Finance works outside the app this week')`);
  assert.equal(await refusal(U.buyer, 'app_handoff_record_evidence', hf.id, '2026-11-05', 'Funding approved by email', null), 'evidence_by_sender');
  const ev = await call(U.buyer2, 'app_handoff_record_evidence', hf.id, '2026-11-05', 'Controller approved SAR 1,311 by email on 5 Nov', null);
  assert.equal(ev.answered_mode, 'manual');
  // Legal clears this exact version.
  const hl = await handoff('proc_legal', o.id, o.version);
  assert.equal(hl.payload.version, o.version);
  assert.ok(hl.payload.terms_file_id, 'the terms file travels under a _file_id key');
  await answer(U.lawyer, hl.id, 'cleared', { clearance_id: uuid(8801), version: o.version });
  o = await order(U.buyer, o.id);
  assert.deepEqual(o.gates.blockers, ['awaiting_file']);
  assert.equal(o.gates.funding, 'manual');
  assert.equal(await ordRefusal(U.buyer2, 'issue', { order_id: o.id, version: o.version, file_id: await upload(U.buyer2) }), 'evidence_recorder_issues');
  assert.equal(await ordRefusal(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: null }), 'issued_file_required');
  assert.equal(await ordRefusal(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: await upload(U.uploader) }), 'file_not_yours');
  const file = await upload(U.buyer, 'PO-issued.pdf');
  o = await ord(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: file, request_key: 'issue-key-0001' });
  assert.equal(o.status, 'issued');
  assert.equal(o.funding_mode, 'manual');
  assert.equal(o.legal_mode, 'cleared');
  assert.equal(o.issued_file_id, file);
  const again = await ord(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: file });
  assert.equal(again.issued_version, o.issued_version, 'a repeated issue changes nothing');
  const hi = await handoff('proc_order_issued', o.id, o.version);
  assert.equal(hi.payload.issued_file_id, file);
  assert.equal(hi.payload.funding_handoff_id, hf.id);
  assert.equal(hi.payload.lines[0].unit_price, '95.00');
  assert.deepEqual(hi.payload.lines.map((l) => l.line_no), o.lines.filter((l) => Number(l.qty) > 0).map((l) => l.line_no), 'each issued line carries its line number (R22-U-6)');
  await sqlAs(PEOPLE.owner, `select app_private.workspace_enabled_set('finance', true, null)`);
  S.rebarOrder = o;
});

await check('P04 on Legal\'s current standard terms an order within the limit is exempt; one above it waits for Legal, and requested changes block it', async () => {
  await db.query(`insert into test_legal_terms values ($1, '3', $2, now(), true)`, [uuid(8701), 'a'.repeat(64)]);
  const settings = await call(U.manager, 'app_proc_settings');
  assert.equal(settings.legal_exemption_limit, null, 'the limit starts empty (ruling 12)');
  assert.equal(await refusal(U.buyer, 'app_proc_settings_save', { legal_exemption_limit: '5000' }), 'permission_required');
  await call(U.manager, 'app_proc_settings_save', { legal_exemption_limit: '5000' });
  const small = await approvedRequest(U.requester, 'Cement bags', [['Cement 50 kg', '40', 'bag']]);
  const big = await approvedRequest(U.requester, 'Cement silo fill', [['Bulk cement', '100', 'ton']]);
  let k1 = await quotedPackage([small], [[S.supplierC, ['20']]]);
  assert.equal(await pkgRefusal(U.buyer, 'recommend', { package_id: k1.id, quote_id: currentQuote(k1, S.supplierC).quote_id, reason: 'Only supplier' }), 'single_source_reason_required');
  k1 = await award(k1, S.supplierC);
  let o1 = await ord(U.buyer, 'draft', { package_id: k1.id });
  assert.equal(o1.terms_mode, 'standard', 'a new order starts on the standard terms when Legal has them');
  assert.equal(o1.amount.total, '920.00');
  o1 = await ord(U.buyer, 'send', { order_id: o1.id, version: o1.version });
  assert.equal(o1.gates.legal, 'exempt');
  assert.equal(o1.gates.exemption.why, 'standard_terms_within_limit');
  assert.equal(await handoff('proc_legal', o1.id, o1.version), undefined, 'nothing goes to Legal');
  await answer(U.controller, (await handoff('proc_funding', o1.id, o1.version)).id, 'reserved', { reservation_id: uuid(8601), amount: '920.00', basis: 'total' });
  o1 = await ord(U.buyer, 'issue', { order_id: o1.id, version: o1.version, file_id: await upload(U.buyer) });
  assert.equal(o1.legal_mode, 'exempt');
  assert.equal(o1.funding_mode, 'reserved');
  let k2 = await quotedPackage([big], [[S.supplierC, ['300']], [S.supplierB, ['320']]]);
  k2 = await award(k2, S.supplierC);
  let o2 = await ord(U.buyer, 'draft', { package_id: k2.id });
  o2 = await ord(U.buyer, 'send', { order_id: o2.id, version: o2.version });
  assert.equal(o2.gates.exemption.why, 'over_limit');
  const hl = await handoff('proc_legal', o2.id, o2.version);
  assert.ok(hl, 'above the limit it goes to Legal');
  assert.equal(hl.payload.standard_terms_version, '3');
  await answer(U.lawyer, hl.id, 'changes_required', { notes: 'Add a delay penalty clause' });
  o2 = await order(U.buyer, o2.id);
  assert.ok(o2.gates.blockers.includes('legal_changes_required'));
  // New standard terms: the order is no longer on the current version and is not exempt.
  await db.query(`update test_legal_terms set is_current = false`);
  await db.query(`insert into test_legal_terms values ($1, '4', $2, now(), true)`, [uuid(8702), 'b'.repeat(64)]);
  const o1b = await order(U.buyer, o1.id);
  assert.equal(o1b.gates.exemption.why, 'standard_terms_outdated');
  S.bigOrder = o2;
});

await check('P05 delivering 13 against 12 ordered accepts 12 and holds 1; Finance receives 12, without prices', async () => {
  const o = await order(U.buyer, S.rebarOrder.id);
  const line = o.lines[0];
  assert.equal(line.issued_qty, '12');
  const deliveries = await call(U.inspector, 'app_proc_deliveries', {});
  const mine = deliveries.orders.find((x) => x.id === o.id);
  assert.ok(mine, 'the inspector sees the issued order');
  assert.equal(mine.lines[0].unit_price, null, 'no prices for the inspector');
  assert.equal(mine.lines[0].amount, null);
  let r = await rcv(U.inspector, 'save', { order_id: o.id, delivered_on: '2026-11-08', delivery_ref: 'DN-77',
    lines: [{ order_line_id: line.id, delivered: '13', accepted: '13' }], request_key: 'rcv-key-0001' });
  assert.equal(r.status, 'draft');
  const draftView = await order(U.buyer, o.id);
  assert.equal(draftView.lines[0].accepted, '0', 'a draft moves nothing');
  assert.equal(await refusal(U.inspector, 'app_proc_receipt_action', 'finalise', { id: r.id, version: r.version }), 'receipt_evidence_required');
  await call(U.inspector, 'app_proc_file_action', 'attach', { entity: 'receipt', entity_id: r.id, file_id: await upload(U.inspector, 'delivery-note.jpg'), kind: 'delivery' });
  r = await rcv(U.inspector, 'finalise', { id: r.id, version: r.version });
  assert.equal(r.status, 'final');
  assert.equal(r.lines[0].accepted, '12');
  assert.equal(r.lines[0].held, '1');
  assert.match(r.lines[0].reason, /over_ordered/);
  const h = await handoff('proc_receipt', r.id, r.version);
  assert.deepEqual(h.payload.lines, [{ order_line_id: line.id, accepted_qty: '12' }]);
  assert.equal(h.payload.order_version, o.issued_version);
  assert.equal(h.payload.evidence_file_ids.length, 1);
  assert.ok(!JSON.stringify(h.payload).includes('price') && !JSON.stringify(h.payload).includes('amount'), 'no prices in the receipt handoff');
  assert.ok(await handoff('proc_order_issued', o.id, h.payload.order_version), 'Finance prices it from the issued order of the same version');
  const after = await order(U.buyer, o.id);
  assert.equal(after.lines[0].accepted, '12');
  assert.equal(after.lines[0].held, '1');
  assert.equal(after.receiving, 'received');
  // A correction is a new receipt version with a reason, sent again.
  assert.equal(await refusal(U.inspector, 'app_proc_receipt_action', 'correct', { id: r.id, version: r.version, reason: 'x', lines: [] }), 'permission_required');
  const corrected = await rcv(U.manager, 'correct', { id: r.id, version: r.version, reason: 'Two bars bent on inspection',
    lines: [{ order_line_id: line.id, accepted: '10', held: '1', rejected: '2', reason: 'bent' }] });
  assert.equal(corrected.version, 2);
  const h2 = await handoff('proc_receipt', r.id, 2);
  assert.equal(h2.payload.lines[0].accepted_qty, '10');
  assert.equal((await q('select status from app_handoffs where id = $1', [h.id]))[0].status, 'superseded');
  assert.equal(await refusal(U.manager, 'app_proc_receipt_action', 'correct', { id: r.id, version: 2, reason: 'More than ordered',
    lines: [{ order_line_id: line.id, accepted: '13', held: '0', rejected: '0' }] }), 'over_ordered');
  S.rebarReceipt = corrected;
});

await check('P06 the requester does not approve the award on their own request, and the inspector does not raise an order', async () => {
  const mine = await approvedRequest(U.approverRequester, 'Formwork plywood', [['Plywood 18 mm', '50', 'sheet']]);
  let k = await quotedPackage([mine], [[S.supplierB, ['80']], [S.supplierC, ['85']]]);
  k = await pkg(U.buyer, 'recommend', { package_id: k.id, quote_id: currentQuote(k, S.supplierB).quote_id, reason: 'Cheapest' });
  assert.equal(await pkgRefusal(U.approverRequester, 'award_decide', { award_id: k.award.id, approve: true }), 'own_request');
  assert.equal(await pkgRefusal(U.buyer, 'award_decide', { award_id: k.award.id, approve: true }), 'permission_required');
  assert.equal(await pkgRefusal(U.manager, 'award_decide', { award_id: k.award.id, approve: true }), null, 'someone else approves it');
  assert.equal(await ordRefusal(U.inspector, 'draft', { package_id: k.id }), 'permission_required');
  assert.equal(await refusal(U.inspector, 'app_proc_order', S.rebarOrder.id), 'not_found', 'the inspector does not read orders and their prices');
  assert.equal(await refusal(U.inspector, 'app_proc_packages', {}), 'permission_required');
  const seen = await call(U.inspector, 'app_handoffs_list', null, null, null, 200);
  assert.ok(seen.every((h) => h.type === 'proc_receipt'), 'the inspector sees only receipt handoffs');
  assert.equal(await refusal(U.requester, 'app_proc_package_action', 'save', { title: 'x', request_ids: [mine.id] }), 'permission_required');
});

await check('P07 a company-paid repair from Property management makes one request; an owner-paid one is refused', async () => {
  const companyRepair = uuid(7701); const ownerRepair = uuid(7702);
  await db.query(`insert into app_pm_requests values ($1, 'office'), ($2, 'owner')`, [companyRepair, ownerRepair]);
  const open = async (repair) => (await sqlAs(U.pmUser, `select (app_private.handoff_open('pm_repair_buying', 'app_pm_requests', $1, 1, $2)).id v`,
    [repair, { repair_id: repair, unit_id: null, project_id: PROJECT2, building_id: null, scope: 'Replace the lobby AC unit', need_by: '2026-11-30', approved_cost: '4200.00' }]))[0].v;
  const hc = await open(companyRepair); const ho = await open(ownerRepair);
  const list = await call(U.buyer, 'app_proc_requests', {});
  assert.equal(list.incoming.length, 2);
  for (const id of [hc, ho]) {
    const shown = (await sqlAs(U.buyer, 'select app_private.handoff_json(h) v from app_handoffs h where h.id = $1', [id]))[0].v;
    assert.deepEqual(list.incoming.find((x) => x.id === id), shown, 'the list shows the handoff as the groundwork does');
  }
  assert.equal(await refusal(U.inspector, 'app_proc_request_action', 'take_repair', { handoff_id: hc }), 'permission_required');
  assert.equal(await refusal(U.buyerOwn, 'app_proc_request_action', 'take_repair', { handoff_id: hc }), 'permission_required', 'taking repairs needs every request in view');
  assert.equal((await call(U.buyerOwn, 'app_proc_requests', {})).can.take_repairs, false);
  assert.equal(await refusal(U.requester, 'app_proc_request_action', 'take_repair', { handoff_id: hc }), 'permission_required', 'a buyer takes repairs on');
  assert.equal((await call(U.requester, 'app_proc_requests', {})).incoming.length, 0);
  const taken = await req(U.buyer, 'take_repair', { handoff_id: hc });
  const twice = await req(U.buyer, 'take_repair', { handoff_id: hc });
  assert.equal(taken.request.id, twice.request.id);
  assert.equal(twice.repeated, true);
  assert.equal(await scalar(`select count(*)::int from app_proc_requests where pm_repair_id = $1`, [companyRepair]), 1);
  assert.equal(taken.request.origin, 'repair');
  assert.equal(taken.request.status, 'approved', 'Property management approved the need');
  const h = (await q('select * from app_handoffs where id = $1', [hc]))[0];
  assert.equal(h.outcome, 'request_created');
  assert.equal(h.answer.request_number, taken.request.number);
  const refused = await req(U.buyer, 'take_repair', { handoff_id: ho });
  assert.equal(refused.refused, true);
  assert.equal(refused.code, 'not_company_paid');
  assert.equal((await q('select status, refusal_code from app_handoffs where id = $1', [ho]))[0].refusal_code, 'not_company_paid');
  // Buying it: ordered, then received, each told back to Property management.
  let r = await req(U.buyer, 'save', { id: taken.request.id, version: taken.request.version, cost_code: 'CC-PM-1' });
  let k = await quotedPackage([r], [[S.supplierB, ['3900']]]);
  k = await award(k, S.supplierB);
  let o = await ord(U.buyer, 'draft', { package_id: k.id });
  o = await terms(o);
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  await answer(U.controller, (await handoff('proc_funding', o.id, o.version)).id, 'reserved', { reservation_id: uuid(8602), amount: o.amount.total, basis: 'total' });
  await answer(U.lawyer, (await handoff('proc_legal', o.id, o.version)).id, 'cleared_with_conditions', { clearance_id: uuid(8802), version: o.version, conditions: 'Warranty 1 year' });
  o = await ord(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: await upload(U.buyer) });
  assert.equal((await q('select outcome, answer from app_handoffs where id = $1', [hc]))[0].outcome, 'ordered');
  let rc = await rcv(U.inspector, 'save', { order_id: o.id, delivered_on: '2026-11-09', lines: [{ order_line_id: o.lines[0].id, delivered: '1' }] });
  await call(U.inspector, 'app_proc_file_action', 'attach', { entity: 'receipt', entity_id: rc.id, file_id: await upload(U.inspector, 'photo.jpg'), kind: 'evidence' });
  rc = await rcv(U.inspector, 'finalise', { id: rc.id, version: rc.version });
  // The inspector cannot answer Property management: the update waits, and a buyer sends it.
  r = await call(U.buyer, 'app_proc_request', taken.request.id);
  assert.equal(r.repair.pending_update, true);
  assert.equal(r.repair.wanted, 'received');
  r = await req(U.buyer, 'sync_repair', { id: r.id });
  const done = (await q('select outcome, answer from app_handoffs where id = $1', [hc]))[0];
  assert.equal(done.outcome, 'received');
  assert.deepEqual(done.answer, { order_number: o.number, accepted: true });
  assert.equal(r.repair.pending_update, false);
  assert.equal(r.stage, 'received');
});

// ---------------------------------------------------------------- the rest of the rules
await check('P09 a new scope version voids the awards made on the earlier one', async () => {
  const one = await approvedRequest(U.requester, 'Paint', [['Paint white', '30', 'bucket']]);
  const two = await approvedRequest(U.requester, 'Paint rollers', [['Roller', '20', 'pc']]);
  let k = await quotedPackage([one], [[S.supplierA, ['50']]]);
  k = await award(k, S.supplierA);
  assert.equal(k.award.status, 'approved');
  k = await pkg(U.buyer, 'save', { id: k.id, version: k.version, request_ids: [one.id, two.id], reason: 'Rollers added' });
  assert.equal(k.scope_version, 2);
  assert.equal(k.award, null, 'the award on scope 1 is void');
  assert.equal(currentQuote(k, S.supplierA).on_current_scope, false);
  assert.equal(await pkgRefusal(U.buyer, 'recommend', { package_id: k.id, quote_id: currentQuote(k, S.supplierA).quote_id, reason: 'x y z' }), 'quote_not_current');
  // A package holds one project and cost code.
  const other = await approvedRequest(U.requester, 'Tiles', [['Tile', '10', 'm2']], { project_id: PROJECT2 });
  assert.equal(await pkgRefusal(U.buyer, 'save', { id: k.id, version: k.version, request_ids: [one.id, two.id, other.id] }), 'package_mixed');
  assert.equal(await pkgRefusal(U.buyer, 'save', { title: 'Twice', request_ids: [one.id] }), 'request_packaged');
});

await check('P10 a priced change after issue is approved by someone else, goes to Finance and Legal again, is issued again, and lets the held quantity be accepted', async () => {
  let o = await order(U.buyer, S.rebarOrder.id);
  const line = o.lines[0];
  assert.equal(await ordRefusal(U.buyer, 'variation_propose', { order_id: o.id, version: o.version, reason: 'Short', changes: [{ order_line_id: line.id, qty: '9' }] }), 'below_accepted');
  o = await ord(U.buyer, 'variation_propose', { order_id: o.id, version: o.version, reason: 'One more ton was needed and delivered',
    changes: [{ order_line_id: line.id, qty: '13' }], request_key: 'var-key-0001' });
  const v = o.variations[0];
  assert.equal(v.delta_before_vat, '95.00');
  assert.equal(await ordRefusal(U.buyer, 'variation_decide', { variation_id: v.id, decision: 'approve' }), 'permission_required');
  assert.equal(await ordRefusal(U.manager, 'variation_decide', { variation_id: v.id, decision: 'approve' }), null);
  o = await order(U.buyer, o.id);
  assert.equal(o.reissue_needed, true);
  assert.equal(o.amount.before_vat, '1235.00');
  assert.deepEqual(o.gates.blockers, ['funding_not_sent', 'legal_not_sent']);
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  await answer(U.controller, (await handoff('proc_funding', o.id, o.version)).id, 'reserved', { reservation_id: uuid(8603), amount: o.amount.total, basis: 'total' });
  await answer(U.lawyer, (await handoff('proc_legal', o.id, o.version)).id, 'cleared', { clearance_id: uuid(8803), version: o.version });
  o = await ord(U.buyer, 'issue', { order_id: o.id, version: o.version, file_id: await upload(U.buyer, 'variation-order.pdf') });
  assert.equal(o.issued_version, o.version);
  assert.equal(o.lines[0].issued_qty, '13');
  assert.ok(await handoff('proc_order_issued', o.id, o.version));
  const r = await rcv(U.manager, 'correct', { id: S.rebarReceipt.id, version: S.rebarReceipt.version, reason: 'Held ton accepted after the variation',
    lines: [{ order_line_id: line.id, accepted: '11', held: '0', rejected: '2' }] });
  assert.equal(r.order_version, o.version, 'the corrected receipt is against the order as issued now');
  assert.equal((await handoff('proc_receipt', r.id, r.version)).payload.order_version, o.version);
});

await check('P11 files on Procurement rows open to the people who see those rows, exactly as their own query finds them', async () => {
  const k = await call(U.buyer, 'app_proc_package', S.rebarPackage.id);
  const quoteFile = await upload(U.buyer, 'supplier-quote.pdf');
  await pkg(U.buyer, 'quote_save', { package_id: k.id, supplier_party_id: S.supplierC, vat_basis: 'inclusive', vat_rate: '15', received_on: '2026-11-03',
    original_file_id: quoteFile, lines: [{ request_line_id: k.comparison.lines[0].request_line_id, unit_price: '115' }] }).catch((e) => assert.match(e.message, /package_closed|package_ordered/));
  // The issued order file: buyers and approvers open it; the inspector and outsiders do not; Finance's receiver does.
  const issued = (await order(U.buyer, S.rebarOrder.id)).issued_file_id;
  for (const [user, expected] of [[U.buyer2, true], [U.approver, true], [U.inspector, false], [U.outsider, false], [U.controller, true]]) {
    const selected = (await browserSql(user, 'select count(*)::int n from files where id = $1', [issued]))[0].n === 1;
    const fn = (await sqlAs(user, 'select app_private.file_visible_now($1) v', [issued]))[0].v;
    assert.equal(selected, expected, `select for ${user}`);
    assert.equal(fn, selected, `file_visible_now matches the person's own query (${user})`);
    assert.equal((await sqlAs(user, 'select app_private.file_attachable($1) v', [issued]))[0].v, selected);
  }
  // The delivery note opens to the inspector and to Finance's bills reader.
  const dn = (await call(U.inspector, 'app_proc_receipt', S.rebarReceipt.id)).files[0].file_id;
  assert.equal((await browserSql(U.inspector, 'select count(*)::int n from files where id = $1', [dn]))[0].n, 1);
  assert.equal((await browserSql(U.ap, 'select count(*)::int n from files where id = $1', [dn]))[0].n, 1);
  assert.equal((await browserSql(U.requester2, 'select count(*)::int n from files where id = $1', [dn]))[0].n, 0);
  // A row takes only a file its attacher may open; a restricted file never opens through Procurement.
  const r = await approvedRequest(U.requester, 'Safety boots', [['Boots', '10', 'pair']]);
  assert.equal(await refusal(U.requester, 'app_proc_file_action', 'attach', { entity: 'request', entity_id: r.id, file_id: await upload(U.uploader), kind: 'specification' }), 'file_not_yours');
  const secret = await upload(U.requester, 'restricted.pdf');
  await db.query(`update files set confidentiality = 'restricted' where id = $1`, [secret]);
  await call(U.requester, 'app_proc_file_action', 'attach', { entity: 'request', entity_id: r.id, file_id: secret, kind: 'specification' });
  // Procurement's own rule never opens a restricted file. This one is named in no handoff, so the
  // groundwork's handoff rule (which may open named papers, owner decision D-4) does not apply to it.
  assert.equal(await scalar(`select count(*)::int from app_handoff_files where file_id = $1`, [secret]), 0);
  assert.equal((await browserSql(U.buyer, 'select count(*)::int n from files where id = $1', [secret]))[0].n, 0);
});

await check('P12 switching Procurement off stops its changes until it is switched on; settings are checked and logged', async () => {
  assert.equal(await refusal(U.manager, 'app_proc_settings_save', { enabled: false }), 'reason_required');
  await call(U.manager, 'app_proc_settings_save', { enabled: false, switch_reason: 'Year-end stock count' });
  assert.equal(await refusal(U.requester, 'app_proc_request_action', 'save', { title: 'Gloves', lines: [{ description: 'Gloves', qty: '5', unit: 'pair' }] }), 'procurement_off');
  const today = await call(U.buyer, 'app_proc_today');
  assert.equal(today.workspaces.procurement, false);
  await call(U.manager, 'app_proc_settings_save', { enabled: true });
  assert.equal(await refusal(U.manager, 'app_proc_settings_save', { order_prefix: 'po' }), 'prefix_invalid');
  assert.equal(await refusal(U.manager, 'app_proc_settings_save', { legal_exemption_limit: '-1' }), 'amount_invalid');
  assert.equal(await refusal(U.manager, 'app_proc_settings_save', { colour: 'red' }), 'unknown_field');
  const s = await call(U.manager, 'app_proc_settings_save', { legal_exemption_limit: '' });
  assert.equal(s.legal_exemption_limit, null);
  assert.ok(s.history.length >= 3, 'every settings change is kept');
});

await check('P13 supplier trade details keep Procurement\'s shape; a suspended supplier is not awarded', async () => {
  const p = await call(U.buyer, 'app_party_get', S.supplierA);
  assert.equal(await refusal(U.buyer, 'app_proc_supplier_trade_save', S.supplierA, p.version, { status: 'suspended' }), 'reason_required');
  assert.equal(await refusal(U.buyer, 'app_proc_supplier_trade_save', S.supplierA, p.version, { colour: 'x' }), 'unknown_field');
  assert.equal(await refusal(U.approver, 'app_proc_supplier_trade_save', S.supplierA, p.version, { status: 'approved' }), 'permission_required');
  const saved = await call(U.buyer, 'app_proc_supplier_trade_save', S.supplierA, p.version,
    { status: 'suspended', status_reason: 'Late deliveries', categories: ['Steel', ' Steel ', 'Rebar'], lead_time_days: '14', contact_phone: '٠٥٥١٢٣٤٥٦٧' });
  assert.deepEqual(saved.trade.categories.sort(), ['Rebar', 'Steel']);
  assert.equal(saved.trade.lead_time_days, 14);
  assert.equal(saved.trade.contact_phone, '0551234567');
  const r = await approvedRequest(U.requester, 'Rebar 16', [['Rebar 16 mm', '5', 'ton']]);
  const k = await pkg(U.buyer, 'save', { title: 'Rebar 16', request_ids: [r.id] });
  assert.equal(await pkgRefusal(U.buyer, 'quote_save', { package_id: k.id, supplier_party_id: S.supplierA, vat_basis: 'exclusive', received_on: '2026-11-01',
    lines: [{ request_line_id: k.comparison.lines[0].request_line_id, unit_price: '90' }] }), 'supplier_suspended');
  // An inclusive quote keeps the supplier's own total.
  const k2 = await pkg(U.buyer, 'quote_save', { package_id: k.id, supplier_party_id: S.supplierC, vat_basis: 'inclusive', vat_rate: '15', received_on: '2026-11-01',
    lines: [{ request_line_id: k.comparison.lines[0].request_line_id, unit_price: '115' }] });
  assert.deepEqual(currentQuote(k2, S.supplierC).amount, { before_vat: '500.00', vat_rate: '15.00', vat: '75.00', total: '575.00' });
});

await check('P14 Today and Approvals show each person what waits for them; history needs its own key', async () => {
  const t = await call(U.approver, 'app_proc_today');
  assert.equal(typeof t.to_approve.requests, 'number');
  const ap = await call(U.approver, 'app_proc_approvals');
  assert.ok(Array.isArray(ap.awards) && Array.isArray(ap.requests));
  assert.equal(await refusal(U.inspector, 'app_proc_approvals'), 'permission_required');
  const mineOnly = await call(U.requester, 'app_proc_today');
  assert.equal(mineOnly.scope, 'own');
  assert.ok(mineOnly.my_requests.approved >= 1 || mineOnly.my_requests.packaged >= 1 || mineOnly.my_requests.ordered >= 1);
  assert.equal(await refusal(U.requester, 'app_proc_history', 'order', S.rebarOrder.id), 'permission_required');
  const hist = await call(U.buyer, 'app_proc_history', 'order', S.rebarOrder.id);
  assert.ok(hist.some((h) => h.action === 'issued') && hist.some((h) => h.action === 'reissued'));
  await assert.rejects(db.query(`update app_proc_log set reason = 'x'`), /append_only/);
});

await check('P16 projects are All Projects records; a draft order cancelled untouched no longer opens its terms to Legal, and Finance never opened them', async () => {
  const listed = await call(U.requester, 'app_proc_projects', '');
  assert.deepEqual(listed.map((p) => p.id).sort(), [PROJECT, PROJECT2].sort(), 'only All Projects are offered');
  assert.equal(await refusal(U.requester, 'app_proc_request_action', 'save', { title: 'Wrong project', project_id: BROKERED,
    lines: [{ description: 'x', qty: '1', unit: 'pc' }] }), 'project_unknown');
  const r = await approvedRequest(U.requester, 'Door handles', [['Handle', '20', 'pc']]);
  let k = await quotedPackage([r], [[S.supplierB, ['15']], [S.supplierC, ['16']]]);
  k = await award(k, S.supplierB);
  let o = await ord(U.buyer, 'draft', { package_id: k.id });
  o = await ord(U.buyer, 'update', { order_id: o.id, version: o.version, terms_mode: 'custom', terms_file_id: await upload(U.buyer, 'handles-terms.pdf') });
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  const termsFile = (await order(U.buyer, o.id)).terms_file_id;
  const opens = async (user) => (await browserSql(user, 'select count(*)::int n from files where id = $1', [termsFile]))[0].n === 1;
  const sameAsQuery = async (user) => assert.equal((await sqlAs(user, 'select app_private.file_visible_now($1) v', [termsFile]))[0].v, await opens(user));
  assert.equal(await opens(U.lawyer), true, 'Legal opens the terms it is asked to clear');
  assert.equal(await opens(U.controller), false, 'Finance is not asked about terms');
  await sameAsQuery(U.lawyer); await sameAsQuery(U.controller); await sameAsQuery(U.buyer2);
  await ord(U.buyer, 'cancel', { order_id: o.id, version: o.version, reason: 'Bought from stock instead' });
  assert.equal(await opens(U.lawyer), false, 'withdrawn before anyone answered: the terms close again');
  assert.equal(await opens(U.controller), false);
  assert.equal(await opens(U.buyer2), true, 'buyers still see the cancelled order\'s files');
  await sameAsQuery(U.lawyer); await sameAsQuery(U.controller);
});

await check('P17 acting follows the acting side\'s own key: an order sent by someone outside your reach is changed or cancelled by someone who reaches it; orders outside your scope are not acted on', async () => {
  const r = await approvedRequest(U.requester, 'Paint', [['Paint', '10', 'tin']]);
  let k = await quotedPackage([r], [[S.supplierB, ['20']], [S.supplierC, ['21']]]);
  k = await award(k, S.supplierB);
  let o = await ord(U.ordersOwn, 'draft', { package_id: k.id });
  o = await terms(o); // a colleague who sees every order sets the terms and sends it
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  let mine = await order(U.ordersOwn, o.id);
  assert.equal(mine.sent_reached, false);
  assert.equal(mine.can.revise, false);
  assert.equal(mine.can.cancel, false);
  assert.equal(await ordRefusal(U.ordersOwn, 'revise', { order_id: o.id, version: o.version, reason: 'Ask again' }), 'sent_out_of_reach');
  assert.equal(await ordRefusal(U.ordersOwn, 'cancel', { order_id: o.id, version: o.version, reason: 'Not needed' }), 'sent_out_of_reach');
  assert.equal(await ordRefusal(U.ordersOwn, 'update', { order_id: o.id, version: o.version, terms_mode: 'custom', terms_file_id: await upload(U.ordersOwn, 'other.pdf') }),
    'sent_out_of_reach', 'new terms are a new version, which withdraws what the colleague sent');
  const noted = await ord(U.ordersOwn, 'update', { order_id: o.id, version: o.version, delivery_note: 'Gate 2' });
  assert.equal(noted.version, o.version, 'a delivery note changes no version and withdraws nothing');
  assert.equal((await handoff('proc_funding', o.id, o.version)).status, 'open');
  assert.equal((await order(U.buyer, o.id)).can.revise, true);
  o = await ord(U.buyer, 'revise', { order_id: o.id, version: o.version, reason: 'Ask again' });
  assert.equal((await handoff('proc_funding', o.id, o.version - 1)).status, 'withdrawn');
  // Sent by them, it is theirs to cancel.
  o = await ord(U.ordersOwn, 'send', { order_id: o.id, version: o.version });
  mine = await order(U.ordersOwn, o.id);
  assert.equal(mine.sent_reached, true);
  assert.equal(mine.can.cancel, true);
  o = await ord(U.ordersOwn, 'cancel', { order_id: o.id, version: o.version, reason: 'Bought elsewhere' });
  assert.equal(o.status, 'cancelled');
  assert.equal((await handoff('proc_funding', o.id, o.version)).status, 'withdrawn');
  // An order they do not see is not acted on either.
  const r2 = await approvedRequest(U.requester2, 'Sealant', [['Sealant', '4', 'tube']]);
  let k2 = await quotedPackage([r2], [[S.supplierB, ['9']], [S.supplierC, ['10']]]);
  k2 = await award(k2, S.supplierB);
  const other = await ord(U.buyer, 'draft', { package_id: k2.id });
  assert.equal(await refusal(U.ordersOwn, 'app_proc_order', other.id), 'not_found');
  assert.equal(await ordRefusal(U.ordersOwn, 'update', { order_id: other.id, version: other.version, delivery_note: 'x' }), 'not_found');
  assert.equal(await ordRefusal(U.ordersOwn, 'cancel', { order_id: other.id, version: other.version, reason: 'x' }), 'not_found');
  assert.equal(await ordRefusal(U.ordersOwn, 'draft', { package_id: k2.id }), 'not_found');
  const listed = (await call(U.ordersOwn, 'app_proc_orders', { closed: true })).orders.map((x) => x.id);
  assert.ok(listed.includes(o.id) && !listed.includes(other.id));
});

await check('P18 lists work out each person\'s scopes once and show exactly the rows their own key\'s scope covers, each as its own read shows it', async () => {
  const people = ['requester', 'requester2', 'approverRequester', 'buyer', 'buyerOwn', 'ordersOwn', 'approverOwn', 'approver', 'manager', 'inspector', 'outsider'];
  const opens = async (user, fn, id) => (await refusal(user, fn, id)) === null;
  const listOr = async (user, fn) => { try { return await call(user, fn, { closed: true }); } catch { return null; } };
  const strip = (x, keys) => Object.fromEntries(Object.entries(x).filter(([key]) => !keys.includes(key)));
  const requestIds = (await q('select id from app_proc_requests')).map((x) => x.id);
  const orderIds = (await q('select id from app_proc_orders')).map((x) => x.id);
  const packageIds = (await q('select id from app_proc_packages')).map((x) => x.id);
  for (const name of people) {
    const user = U[name];
    // The scope each list's own key gives, asked one row at a time (without the once-per-call context).
    const covers = async (sql, id) => (await sqlAs(user, `select ${sql} v`, [id]))[0].v;
    const requests = await listOr(user, 'app_proc_requests');
    const shown = new Set((requests?.requests ?? []).map((x) => x.id));
    for (const id of requestIds) {
      assert.equal(shown.has(id), await covers(`app_private.proc_sees('procurement.requests.view', app_private.proc_request_people($1))`, id), `${name} request ${id}`);
      if (shown.has(id)) assert.ok(await opens(user, 'app_proc_request', id), `${name} opens request ${id}`);
    }
    const orders = await listOr(user, 'app_proc_orders');
    const listedOrders = new Set((orders?.orders ?? []).map((x) => x.id));
    for (const id of orderIds) {
      assert.equal(listedOrders.has(id), await covers(`app_private.proc_sees('procurement.orders.view', app_private.proc_order_people($1))`, id), `${name} order ${id}`);
      if (listedOrders.has(id)) assert.ok(await opens(user, 'app_proc_order', id), `${name} opens order ${id}`);
    }
    const packages = await listOr(user, 'app_proc_packages');
    const listedPackages = new Set((packages?.packages ?? []).map((x) => x.id));
    for (const id of packageIds) assert.equal(listedPackages.has(id), await opens(user, 'app_proc_package', id), `${name} package ${id}`);
  }
  // Each row as the list builds it equals the same row's own read, gates and repair state included.
  for (const name of ['buyer', 'ordersOwn', 'approver']) {
    for (const x of (await call(U[name], 'app_proc_orders', { closed: true })).orders) {
      const one = await order(U[name], x.id);
      assert.deepEqual(x.gates, one.gates, `${name} order ${x.number}`);
      assert.deepEqual(x, strip(one, Object.keys(one).filter((key) => !(key in x))));
    }
  }
  for (const x of (await call(U.buyer, 'app_proc_requests', { closed: true })).requests) {
    assert.deepEqual(x, strip(await call(U.buyer, 'app_proc_request', x.id), ['notes', 'files', 'can']));
  }
  for (const x of (await call(U.buyer, 'app_proc_packages', { closed: true })).packages) {
    assert.deepEqual(x, strip(await call(U.buyer, 'app_proc_package', x.id), ['scopes', 'comparison', 'quote_history', 'awards', 'files', 'can']));
  }
});

await check('P19 cancelling an order has Finance release what it holds for it; without Finance it cancels as before; a refusal from Finance rolls the cancel back (R17-B-1)', async () => {
  const sentOrder = async (title, [item, qty, unit], price) => {
    const r = await approvedRequest(U.requester, title, [[item, qty, unit]]);
    let k = await quotedPackage([r], [[S.supplierB, [price]], [S.supplierC, [String(Number(price) + 1)]]]);
    k = await award(k, S.supplierB);
    const o = await terms(await ord(U.buyer, 'draft', { package_id: k.id }));
    return ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  };
  // Without Finance's function (this database has none): the cancel withdraws what is open, as before.
  let o = await sentOrder('Conduit', ['Conduit', '30', 'm'], '3');
  o = await ord(U.buyer, 'cancel', { order_id: o.id, version: o.version, reason: 'Duplicate' });
  assert.equal(o.status, 'cancelled');
  assert.equal((await handoff('proc_funding', o.id, o.version)).status, 'withdrawn');
  // With it: a stand-in for Finance's app_private.fin_order_cancelled (20261111162000) records each call.
  await db.exec(`create table public.test_fin_cancelled(order_id uuid, reason text);
    create function app_private.fin_order_cancelled(p_order uuid, p_reason text) returns integer
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $f$
    begin
      if p_reason = 'Committed already' then raise exception 'order_committed: Finance holds a commitment for this order' using errcode = 'WS409'; end if;
      insert into public.test_fin_cancelled(order_id, reason) values (p_order, p_reason);
      return 1;
    end $f$;`);
  try {
    let o2 = await sentOrder('Cable', ['Cable', '100', 'm'], '7');
    const v = o2.version;
    await answer(U.controller, (await handoff('proc_funding', o2.id, v)).id, 'reserved', { reservation_id: uuid(8701), amount: o2.amount.total, basis: 'total' });
    o2 = await ord(U.buyer, 'cancel', { order_id: o2.id, version: o2.version, reason: 'Project paused' });
    assert.equal(o2.status, 'cancelled');
    assert.equal(o2.version, v, 'a cancel makes no new version');
    assert.deepEqual(await q('select order_id, reason from test_fin_cancelled'), [{ order_id: o2.id, reason: 'Project paused' }], 'Finance is asked once, with the order and the reason');
    assert.equal((await handoff('proc_funding', o2.id, v)).status, 'answered', 'Finance\'s answer stays as given');
    assert.equal((await handoff('proc_legal', o2.id, v)).status, 'withdrawn', 'what was still open is withdrawn');
    assert.equal(await scalar(`select (details->>'finance_released')::int from app_proc_log where entity = 'order' and entity_id = $1 and action = 'cancelled'`, [o2.id]), 1,
      'the history says how many reservations Finance released');
    // Finance refuses (it holds a commitment): nothing is cancelled or withdrawn.
    const o3 = await sentOrder('Glands', ['Gland', '40', 'pc'], '2');
    assert.equal(await ordRefusal(U.buyer, 'cancel', { order_id: o3.id, version: o3.version, reason: 'Committed already' }), 'order_committed');
    assert.equal((await order(U.buyer, o3.id)).status, 'draft');
    assert.equal((await handoff('proc_funding', o3.id, o3.version)).status, 'open');
  } finally {
    await db.exec('drop function app_private.fin_order_cancelled(uuid, text); drop table public.test_fin_cancelled;');
  }
});

await check('P20 an own editor does not change or cancel a colleague\'s order once Finance or Legal answered it (R17-B-2)', async () => {
  const r = await approvedRequest(U.requester, 'Tiles', [['Tile', '200', 'm2']]);
  let k = await quotedPackage([r], [[S.supplierB, ['11']], [S.supplierC, ['12']]]);
  k = await award(k, S.supplierB);
  let o = await ord(U.ordersOwn, 'draft', { package_id: k.id });
  o = await terms(o);
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  await answer(U.controller, (await handoff('proc_funding', o.id, o.version)).id, 'reserved', { reservation_id: uuid(8702), amount: o.amount.total, basis: 'total' });
  await answer(U.lawyer, (await handoff('proc_legal', o.id, o.version)).id, 'cleared', { clearance_id: uuid(8803), version: o.version });
  const mine = await order(U.ordersOwn, o.id);
  assert.equal(mine.sent_reached, false, 'answered by Finance and Legal, still the colleague\'s');
  assert.equal(mine.can.cancel, false);
  assert.equal(mine.can.revise, false);
  assert.equal(await ordRefusal(U.ordersOwn, 'cancel', { order_id: o.id, version: o.version, reason: 'Not needed' }), 'sent_out_of_reach');
  assert.equal(await ordRefusal(U.ordersOwn, 'revise', { order_id: o.id, version: o.version, reason: 'Ask again' }), 'sent_out_of_reach');
  assert.equal((await order(U.buyer, o.id)).can.cancel, true);
  o = await ord(U.buyer, 'cancel', { order_id: o.id, version: o.version, reason: 'Not needed' });
  assert.equal(o.status, 'cancelled', 'a colleague who sees every order cancels it');
});

await check('P21 the requests and orders lists follow only their own key and scope; approving or buying does not widen them (R17-B-7)', async () => {
  assert.deepEqual((await call(U.approverOwn, 'app_proc_orders', { closed: true })).orders, [], 'awards.approve does not open every order with prices');
  assert.deepEqual((await call(U.approverOwn, 'app_proc_requests', { closed: true })).requests, [], 'requests.approve does not widen requests');
  let sub = await req(U.requester2, 'save', { title: 'Gloves', project_id: PROJECT, cost_code: 'CC-100', lines: [{ description: 'Glove', qty: '10', unit: 'pair' }] });
  sub = await req(U.requester2, 'submit', { id: sub.id, version: sub.version });
  assert.ok((await call(U.approverOwn, 'app_proc_approvals')).requests.some((x) => x.id === sub.id), 'what waits for their approval is in their approvals list');
  assert.ok(!(await call(U.approverOwn, 'app_proc_requests', { closed: true })).requests.some((x) => x.id === sub.id));
  assert.deepEqual((await call(U.buyerOwn, 'app_proc_requests', { closed: true })).requests, [], 'packages.manage does not widen requests');
  assert.equal(await refusal(U.inspector, 'app_proc_orders', {}), 'permission_required', 'the inspector opens Deliveries, not orders');
  assert.equal(await refusal(U.inspector, 'app_proc_requests', {}), 'permission_required');
});

await check('P22 a repair\'s approved cost reads as an Arabic line and an English line with grouped figures, and follows a newer version of the repair, which keeps the need-by date when it carries none (R22-R-1, R22-U-3, R24-B-2)', async () => {
  const repair = uuid(7703);
  await db.query(`insert into app_pm_requests values ($1, 'office')`, [repair]);
  const send = async (version, amount) => (await sqlAs(U.pmUser, `select (app_private.handoff_open('pm_repair_buying', 'app_pm_requests', $1, $2, $3)).id v`,
    [repair, version, { repair_id: repair, unit_id: null, project_id: PROJECT2, building_id: null, scope: 'Repaint the stairwell', need_by: '2026-12-10', approved_cost: amount }]))[0].v;
  const taken = await req(U.buyer, 'take_repair', { handoff_id: await send(1, { before_vat: '4200.00', vat_rate: '15.00', vat: '630.00', total: '4830.00' }) });
  const notes = async () => (await call(U.buyer, 'app_proc_request', taken.request.id)).notes;
  // Each figure and its currency are held together by a no-break space (R25-U-3).
  assert.equal(await notes(), 'التكلفة المعتمدة في إدارة الأملاك: 4,830.00\u00a0ر.س شامل الضريبة (4,200.00\u00a0ر.س قبل الضريبة، والضريبة 630.00\u00a0ر.س بنسبة 15%)\n'
    + 'Approved cost in Property management: SAR\u00a04,830.00 with VAT (SAR\u00a04,200.00 before VAT, VAT SAR\u00a0630.00 at 15%)');
  // A newer version of the repair, with a new approved cost, refreshes the note.
  await req(U.buyer, 'take_repair', { handoff_id: await send(2, { before_vat: '10000.00', vat_rate: '15.00', vat: '1500.00', total: '11500.00' }) });
  assert.match(await notes(), /^التكلفة المعتمدة في إدارة الأملاك: 11,500\.00\u00a0ر\.س/);
  assert.match(await notes(), /\nApproved cost in Property management: SAR\u00a011,500\.00 with VAT \(SAR\u00a010,000\.00 before VAT/);
  // A note that is not the generated one is left alone.
  await db.query(`update app_proc_requests set notes = 'Gate code at the guard house' where id = $1`, [taken.request.id]);
  await req(U.buyer, 'take_repair', { handoff_id: await send(3, { before_vat: '1.00', vat_rate: '15.00', vat: '0.15', total: '1.15' }) });
  assert.equal(await notes(), 'Gate code at the guard house');
  // A newer version that carries no need-by date keeps the date the request has (R24-B-2).
  const undated = (await sqlAs(U.pmUser, `select (app_private.handoff_open('pm_repair_buying', 'app_pm_requests', $1, 4, $2)).id v`,
    [repair, { repair_id: repair, unit_id: null, project_id: PROJECT2, building_id: null, scope: 'Repaint the stairwell',
      approved_cost: { before_vat: '2.00', vat_rate: '15.00', vat: '0.30', total: '2.30' } }]))[0].v;
  await req(U.buyer, 'take_repair', { handoff_id: undated });
  assert.equal((await call(U.buyer, 'app_proc_request', taken.request.id)).need_by, '2026-12-10');
  assert.equal((await sqlAs(U.buyer, `select app_private.proc_cost_note('"4200"'::jsonb) v`))[0].v,
    'التكلفة المعتمدة في إدارة الأملاك: 4,200.00\u00a0ر.س\nApproved cost in Property management: SAR\u00a04,200.00');
  assert.equal((await sqlAs(U.buyer, `select app_private.proc_cost_note(null) v`))[0].v, null);
});

await check('P23 funded and issued lines carry their line number; sending a version again returns the requests it was sent with, even ones sent before lines had it (R22-U-6)', async () => {
  const r = await approvedRequest(U.requester, 'Paint and primer', [['Paint', '10', 'tin'], ['Primer', '5', 'tin']]);
  let k = await quotedPackage([r], [[S.supplierB, ['20', '15']], [S.supplierC, ['21', '16']]]);
  k = await award(k, S.supplierB);
  let o = await terms(await ord(U.buyer, 'draft', { package_id: k.id }));
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  const hf = await handoff('proc_funding', o.id, o.version);
  assert.deepEqual(hf.payload.lines.map((l) => l.line_no), [1, 2]);
  // As if sent before this migration: the stored request has no line numbers.
  await db.query(`update app_handoffs set payload = jsonb_set(payload, '{lines}', (select jsonb_agg(l - 'line_no') from jsonb_array_elements(payload->'lines') l)) where id = $1`, [hf.id]);
  const again = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  assert.equal(again.version, o.version);
  assert.equal(await scalar(`select count(*)::int from app_handoffs where type = 'proc_funding' and source_id = $1`, [o.id]), 1, 'the same request, not a second one');
  assert.equal((await handoff('proc_funding', o.id, o.version)).payload.lines[0].line_no, undefined, 'kept as it was sent');
});

await check('P24 sending a version again is refused when what was sent no longer matches it, apart from line numbers (R25-R-2)', async () => {
  const r = await approvedRequest(U.requester, 'Wall plugs', [['Plug', '500', 'pc']]);
  let k = await quotedPackage([r], [[S.supplierB, ['0.5']], [S.supplierC, ['0.6']]]);
  k = await award(k, S.supplierB);
  let o = await terms(await ord(U.buyer, 'draft', { package_id: k.id }));
  o = await ord(U.buyer, 'send', { order_id: o.id, version: o.version });
  const again = async () => ordRefusal(U.buyer, 'send', { order_id: o.id, version: o.version });
  assert.equal(await again(), null, 'the same content: the same requests come back');
  const hf = await handoff('proc_funding', o.id, o.version);
  const hl = await handoff('proc_legal', o.id, o.version);
  // What Finance holds says another amount than the version does now.
  await db.query(`update app_handoffs set payload = jsonb_set(payload, '{amount,total}', '"1.00"') where id = $1`, [hf.id]);
  assert.equal(await again(), 'sent_content_changed');
  await db.query(`update app_handoffs set payload = $2 where id = $1`, [hf.id, JSON.stringify(hf.payload)]);
  // Other lines (a description), however they are numbered.
  await db.query(`update app_handoffs set payload = jsonb_set(payload, '{lines,0,description}', '"Something else"') where id = $1`, [hf.id]);
  assert.equal(await again(), 'sent_content_changed');
  await db.query(`update app_handoffs set payload = $2 where id = $1`, [hf.id, JSON.stringify(hf.payload)]);
  // Legal holds other terms.
  await db.query(`update app_handoffs set payload = jsonb_set(payload, '{terms_mode}', '"standard"') where id = $1`, [hl.id]);
  assert.equal(await again(), 'sent_content_changed');
  await db.query(`update app_handoffs set payload = $2 where id = $1`, [hl.id, JSON.stringify(hl.payload)]);
  assert.equal(await again(), null);
});

await check('P15 browsers cannot read Procurement\'s tables or call its internal functions', async () => {
  const denied = /permission denied/;
  for (const t of ['app_proc_requests', 'app_proc_quotes', 'app_proc_orders', 'app_proc_order_lines', 'app_proc_receipts', 'app_proc_log', 'app_proc_files']) {
    assert.match(String(await browserRefusal(U.manager, `select * from ${t}`)), denied, t);
  }
  assert.match(String(await browserRefusal(U.manager, `select app_private.proc_order_issue('{}')`)), denied);
  assert.match(String(await browserRefusal(U.manager, `select app_private.proc_repair_sync($1)`, [uuid(1)])), denied);
  const exposed = await q(`select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app_private' and p.proname like 'proc\\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE')`);
  assert.deepEqual(exposed.map((x) => x.f), [], 'every internal Procurement function is closed to browsers');
});

console.log(`${passed} procurement checks passed, ${failed} failed`);
