// Local PGlite checks for the shared groundwork of the workspace build (migration
// *_shared_groundwork.sql, docs/shared-groundwork.md): the four new workspaces, workspace
// switches, the shared list of outside parties and their bank details, handoffs between
// workspaces, and the file guard on records. Synthetic data only: no environment files,
// remote database or provider calls.
// Run with: node scripts/test-shared-groundwork-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};

// What the real chain has and this test database does not: the file field types file_links
// reads, hand-made document links, and read rules on files (two permissive, one restrictive).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  CREATE TABLE public.test_file_grants(file_id uuid, user_id uuid);
  ALTER TABLE public.files ADD COLUMN confidentiality text, ADD COLUMN document_type text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated
    USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  CREATE POLICY test_granted ON public.files FOR SELECT TO authenticated
    USING (id IN (SELECT g.file_id FROM public.test_file_grants g WHERE g.user_id = (SELECT app_private.app_user_id())));
  CREATE POLICY test_live_only ON public.files AS RESTRICTIVE FOR SELECT TO authenticated USING (status = 'active');
  GRANT SELECT ON public.files, public.test_file_grants TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
for (const suffix of ['_property_management_foundations.sql', '_shared_groundwork.sql', '_shared_groundwork_fixes.sql', '_shared_groundwork_fixes_2.sql', '_shared_groundwork_fixes_3.sql', '_shared_groundwork_fixes_4.sql', '_shared_groundwork_handoff_files.sql', '_shared_groundwork_handoff_files_2.sql', '_shared_groundwork_handoff_scope.sql', '_shared_groundwork_handoff_scope_2.sql', '_shared_groundwork_handoff_scope_3.sql', '_shared_groundwork_handoff_files_3.sql']) await load(suffix);

// Keys the workspaces' own migrations will add; here only so people can hold them.
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('finance.reservations.decide', 'finance', false, false, 'Answer funding', 'الرد على التمويل', 1)`);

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
/** Runs SQL for a person the way a workspace's checked function does: as the function's owner,
 * with the person signed in (auth.uid()), so the internal functions see who is acting. */
const sqlAs = async (user, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};
/** Runs SQL as a signed-in browser would (role authenticated). */
const browserSql = async (user, sql, args = []) => {
  await as(user);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};
const code = (e) => String(e.message).split(':')[0];
const browserRefusal = async (user, sql, args = []) => {
  try { await browserSql(user, sql, args); return null; } catch (e) { return code(e); }
};
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return code(e); }
};
const sqlRefusal = async (user, sql, args = []) => {
  try { await sqlAs(user, sql, args); return null; } catch (e) { return code(e); }
};

// Synthetic Saudi IBANs, worked out here so no account number is written in the source.
const mod97 = (text) => [...(text.slice(4) + text.slice(0, 4))].map((c) => (/[0-9]/.test(c) ? c : String(c.charCodeAt(0) - 55))).join('')
  .split('').reduce((r, d) => (r * 10 + Number(d)) % 97, 0);
const iban = (bban) => { for (let k = 2; k < 99; k += 1) { const t = 'S' + 'A' + String(k).padStart(2, '0') + bban; if (mod97(t) === 1) return t; } throw new Error(bban); };
const IBAN_A = iban('8' + '0'.repeat(9) + '6080101675');
const IBAN_A_WRONG = IBAN_A.slice(0, 2) + String((Number(IBAN_A.slice(2, 4)) + 1) % 100).padStart(2, '0') + IBAN_A.slice(4);
const IBAN_A_SPACED = IBAN_A.replace(/(.{4})/g, '$1 ').trim();
const IBAN_B = iban('1' + '0'.repeat(18) + '1');

// ---------------------------------------------------------------- people
const U = {
  buyer: uuid(301), supplierViewer: uuid(302), ap: uuid(303), ap2: uuid(304), payeeViewer: uuid(305),
  controller: uuid(306), outsider: uuid(307), uploader: uuid(308), issuer: uuid(309),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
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
await giveRole('procurement', 'test_buyer', ['procurement.suppliers.view', 'procurement.suppliers.manage', 'procurement.orders.view', 'procurement.orders.issue'], [U.buyer]);
await giveRole('procurement', 'test_viewer', ['procurement.suppliers.view'], [U.supplierViewer]);
await giveRole('procurement', 'test_issuer', ['procurement.orders.view', 'procurement.orders.issue'], [U.issuer]);
await giveRole('finance', 'test_ap', ['finance.payees.view', 'finance.payees.bank'], [U.ap, U.ap2]);
await giveRole('finance', 'test_payee_viewer', ['finance.payees.view'], [U.payeeViewer]);
await giveRole('finance', 'test_controller', ['finance.reservations.decide', 'finance.payees.view'], [U.controller]);

// ---------------------------------------------------------------- workspaces
await check('G01 the four workspaces exist after Property management (Legal and HR after Website at 35), each with a Manager holding the party keys and an empty Member', async () => {
  const kinds = await q(`select kind, sort from app_workspace_kinds where kind in ('property','procurement','finance','legal','hr') order by sort`);
  assert.deepEqual(kinds.map((k) => `${k.kind}:${k.sort}`), ['property:32', 'procurement:33', 'finance:34', 'legal:36', 'hr:37']);
  for (const kind of ['procurement', 'finance', 'legal', 'hr']) {
    const roles = (await q(`select r.key from app_workspace_roles r join app_workspaces w on w.id = r.workspace_id where w.kind = $1 and r.key in ('manager','member') order by r.sort`, [kind])).map((r) => r.key);
    assert.deepEqual(roles, ['manager', 'member'], kind);
    const member = await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
      join app_workspaces w on w.id = r.workspace_id where w.kind = $1 and r.key = 'member'`, [kind]);
    assert.equal(member, 0, `${kind}: the default role holds nothing`);
  }
  const held = (await q(`select rp.permission_key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    join app_workspaces w on w.id = r.workspace_id where r.key = 'manager' and rp.permission_key in
    ('procurement.suppliers.view','procurement.suppliers.manage','finance.payees.view','finance.payees.bank') order by 1`)).map((r) => r.permission_key);
  assert.deepEqual(held, ['finance.payees.bank', 'finance.payees.view', 'procurement.suppliers.manage', 'procurement.suppliers.view']);
  const labels = await q(`select key, label_en, label_ar from app_permission_catalog
    where key in ('finance.payees.bank', 'procurement.suppliers.manage') order by key`);
  assert.match(labels[0].label_en, /full bank details/);
  assert.match(labels[1].label_en, /names, numbers, contact and trade details/);
  assert.ok(labels.every((l) => /الأطراف الخارجية/.test(l.label_ar)), 'one name for the list in Arabic');
});

await check('G02 a workspace is on until switched off with a reason; the switch history cannot be edited', async () => {
  assert.equal(await scalar(`select app_private.workspace_on('procurement')`), true);
  assert.equal(await scalar(`select app_private.workspace_on('nonexistent')`), false);
  assert.equal(await sqlRefusal(U.buyer, `select app_private.workspace_enabled_set('procurement', false, '  ')`), 'reason_required');
  const off = (await sqlAs(U.buyer, `select app_private.workspace_enabled_set('procurement', false, 'Buying is done outside the app this month') v`))[0].v;
  assert.equal(off.changed, true);
  const list = await call(U.outsider, 'app_workspace_switches');
  assert.equal(list.find((s) => s.kind === 'procurement').enabled, false);
  assert.equal(list.find((s) => s.kind === 'finance').enabled, true);
  const again = (await sqlAs(U.buyer, `select app_private.workspace_enabled_set('procurement', true, null) v`))[0].v;
  assert.equal(again.changed, true);
  assert.equal(await scalar(`select count(*)::int from app_workspace_switch_log where kind = 'procurement'`), 2);
  await assert.rejects(db.query(`update app_workspace_switch_log set reason = 'x'`), /append_only/);
  assert.equal(await refusal(null, 'app_workspace_switches'), 'sign_in_required');
});

// ---------------------------------------------------------------- parties
const P = {};
await check('G03 only holders of a supplier or payee key read the party list', async () => {
  assert.equal(await refusal(U.outsider, 'app_parties_list', null, false, 50), 'permission_required');
  assert.equal(await refusal(U.outsider, 'app_party_save', null, null, { name_en: 'X' }, null), 'permission_required');
  const list = await call(U.supplierViewer, 'app_parties_list', null, false, 50);
  assert.deepEqual(list.parties, []);
  assert.equal(list.can.create, false);
});

await check('G04 adding a party twice with one request key makes one party', async () => {
  const first = await call(U.buyer, 'app_party_save', null, null,
    { kind: 'company', name_ar: 'شركة البناء الحديث', name_en: 'Modern Building Co.', cr_number: '1010 123 456', vat_number: '300000000000003', phone: '0551234567' }, 'req-party-0001');
  const second = await call(U.buyer, 'app_party_save', null, null,
    { kind: 'company', name_ar: 'شركة البناء الحديث', name_en: 'Modern Building Co.', cr_number: '1010123456' }, 'req-party-0001');
  assert.equal(first.id, second.id);
  assert.equal(first.repeated, false);
  assert.equal(second.repeated, true);
  assert.equal(first.cr_number, '1010123456', 'numbers are kept as digits');
  assert.equal(await scalar(`select count(*)::int from app_parties`), 1);
  P.modern = first.id;
});

await check('G05 one record per commercial registration and VAT number; wrong numbers are refused', async () => {
  assert.equal(await refusal(U.buyer, 'app_party_save', null, null, { name_en: 'Copy', cr_number: '1010123456' }, null), 'party_duplicate_cr');
  assert.equal(await refusal(U.buyer, 'app_party_save', null, null, { name_en: 'Copy', vat_number: '300000000000003' }, null), 'party_duplicate_vat');
  assert.equal(await refusal(U.buyer, 'app_party_save', null, null, { name_en: 'Short', cr_number: '12345' }, null), 'cr_invalid');
  assert.equal(await refusal(U.buyer, 'app_party_save', null, null, { name_en: 'Bad VAT', vat_number: '123456789012345' }, null), 'vat_invalid');
  assert.equal(await refusal(U.buyer, 'app_party_save', null, null, { name_en: '  ' }, null), 'name_required');
  assert.equal(await refusal(U.buyer, 'app_party_save', null, null, { name_en: 'X', iban: 'SA00' }, null), 'unknown_field');
  try { await call(U.buyer, 'app_party_save', null, null, { name_en: 'Copy', cr_number: '1010123456' }, null); }
  catch (e) { assert.match(e.message, new RegExp(P.modern), 'the refusal names the existing party'); }
});

await check('G06 a name that reads the same warns but never merges', async () => {
  const similar = await call(U.buyer, 'app_party_similar', 'البناء الحديث', null, null, null, null);
  assert.deepEqual(similar.map((m) => m.id), [P.modern]);
  assert.equal(similar[0].reason, 'name');
  const byCr = await call(U.buyer, 'app_party_similar', null, null, '1010123456', null, null);
  assert.equal(byCr[0].reason, 'cr');
  const twin = await call(U.buyer, 'app_party_save', null, null, { name_ar: 'مؤسسة البناء الحديث' }, 'req-party-0002');
  assert.notEqual(twin.id, P.modern);
  assert.deepEqual(twin.similar.map((m) => m.id), [P.modern], 'the new party is told about the similar one');
  P.twin = twin.id;
  const search = await call(U.supplierViewer, 'app_parties_list', 'البناء', false, 50);
  assert.equal(search.parties.length, 2);
});

await check('G07 trade details are Procurement\'s; Finance adds a party only while Procurement is off', async () => {
  const p = await call(U.buyer, 'app_party_get', P.modern);
  const traded = await call(U.buyer, 'app_party_save', P.modern, p.version, { trade: { categories: ['concrete'], lead_time_days: 14 } }, null);
  assert.deepEqual(traded.trade, { categories: ['concrete'], lead_time_days: 14 });
  assert.equal(await refusal(U.ap, 'app_party_save', P.modern, traded.version, { trade: { categories: [] } }, null), 'permission_required');
  assert.equal(await refusal(U.ap, 'app_party_save', null, null, { name_en: 'Payee Only' }, null), 'permission_required');
  await sqlAs(U.buyer, `select app_private.workspace_enabled_set('procurement', false, 'Not used yet')`);
  const payee = await call(U.ap, 'app_party_save', null, null, { kind: 'person', name_en: 'Payee Only', phone: '0500000000' }, 'req-party-0003');
  assert.ok(payee.id);
  assert.equal(await refusal(U.ap, 'app_party_save', payee.id, payee.version, { trade: { categories: ['x'] } }, null), 'permission_required');
  await sqlAs(U.buyer, `select app_private.workspace_enabled_set('procurement', true, null)`);
  assert.equal(await refusal(U.ap, 'app_party_save', payee.id, payee.version, { city: 'Riyadh' }, null), 'permission_required',
    'with Procurement back on, identity is Procurement\'s again');
  P.payee = payee.id;
});

await check('G08 a change names the version it read; every change is in the history, which cannot be edited', async () => {
  const p = await call(U.buyer, 'app_party_get', P.modern);
  assert.equal(await refusal(U.buyer, 'app_party_save', P.modern, p.version - 1, { city: 'Jeddah' }, null), 'stale_version');
  const saved = await call(U.buyer, 'app_party_save', P.modern, p.version, { city: 'Jeddah' }, null);
  assert.equal(saved.version, p.version + 1);
  const after = await call(U.buyer, 'app_party_get', P.modern);
  assert.deepEqual(after.history[0].details.city, { from: null, to: 'Jeddah' });
  assert.equal(after.history.at(-1).action, 'created');
  await assert.rejects(db.query(`delete from app_party_log`), /append_only/);
});

await check('G09 bank details: only Finance\'s bank key, a valid IBAN, entered once, verified by someone else, masked for others', async () => {
  assert.equal(await refusal(U.buyer, 'app_party_bank_save', P.modern, { bank_name: 'Bank', iban: IBAN_A, account_name: 'Modern' }), 'permission_required');
  assert.equal(await refusal(U.ap, 'app_party_bank_save', P.modern, { bank_name: 'Bank', iban: IBAN_A_WRONG, account_name: 'Modern' }), 'iban_invalid');
  const b = await call(U.ap, 'app_party_bank_save', P.modern, { bank_name: 'Al Rajhi', iban: IBAN_A_SPACED, account_name: 'Modern Building Co' });
  const again = await call(U.ap, 'app_party_bank_save', P.modern, { bank_name: 'Al Rajhi', iban: IBAN_A, account_name: 'Modern Building Co' });
  assert.equal(b.id, again.id);
  assert.equal(again.repeated, true);
  assert.equal(b.status, 'pending');
  assert.equal(await refusal(U.ap, 'app_party_bank_verify', b.id, null), 'four_eyes_required');
  const v = await call(U.ap2, 'app_party_bank_verify', b.id, null);
  assert.equal(v.status, 'verified');
  const forViewer = await call(U.payeeViewer, 'app_party_get', P.modern);
  assert.equal(forViewer.bank[0].iban_masked, true);
  assert.ok(!forViewer.bank[0].iban.includes('60801016'), 'the IBAN is masked');
  assert.equal(forViewer.has_verified_bank, true);
  const forAp = await call(U.ap, 'app_party_get', P.modern);
  assert.equal(forAp.bank[0].iban, IBAN_A);
  assert.equal(await refusal(U.ap, 'app_party_bank_retire', b.id, ' '), 'reason_required');
  const r = await call(U.ap, 'app_party_bank_retire', b.id, 'The supplier changed banks');
  assert.equal(r.status, 'retired');
  assert.equal(await scalar(`select app_private.party_verified_bank($1)`, [P.modern]), null, 'a retired account is never paid');
});

// ---------------------------------------------------------------- handoffs
const H = {};
const open = (user, version, payload) => sqlAs(user, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, $2, $3)).* `,
  [uuid(7001), version, payload]).then((rows) => rows[0]);

await check('G10 one handoff per source, version and type: a retry returns it, changed content needs a new version, which supersedes', async () => {
  const a = await open(U.buyer, 1, { order: 'PO-1', total: 11500, before_vat: 10000, vat: 1500 });
  const b = await open(U.buyer, 1, { total: 11500, before_vat: 10000, vat: 1500, order: 'PO-1' });
  assert.equal(a.id, b.id, 'the same content in another key order is the same handoff');
  assert.equal(await sqlRefusal(U.buyer, `select app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, $2)`, [uuid(7001), { order: 'PO-1', total: 12000 }]), 'handoff_payload_changed');
  const c = await open(U.buyer, 2, { order: 'PO-1', total: 12000 });
  assert.notEqual(c.id, a.id);
  assert.equal(await scalar(`select status from app_handoffs where id = $1`, [a.id]), 'superseded');
  assert.equal(await sqlRefusal(U.outsider, `select app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 3, '{}')`, [uuid(7001)]), 'permission_required');
  assert.equal(await sqlRefusal(U.buyer, `select app_private.handoff_open('nope', 'app_proc_orders', $1, 1, '{}')`, [uuid(7001)]), 'handoff_type_unknown');
  H.v1 = a.id; H.v2 = c.id;
});

await check('G11 only the sending and receiving sides see a handoff; to anyone else it does not exist', async () => {
  const outgoing = await call(U.buyer, 'app_handoffs_list', 'procurement', 'out', null, 50);
  assert.deepEqual(outgoing.map((h) => h.id).sort(), [H.v1, H.v2].sort());
  const incoming = await call(U.controller, 'app_handoffs_list', 'finance', 'in', ['open'], 50);
  assert.deepEqual(incoming.map((h) => h.id), [H.v2]);
  assert.deepEqual(await call(U.outsider, 'app_handoffs_list', null, null, null, 50), []);
  assert.equal(await refusal(U.outsider, 'app_handoff_get', H.v2), 'not_found');
  assert.equal(await refusal(U.ap, 'app_handoff_get', H.v2), 'not_found', 'another Finance key is not the receiving key');
  const got = await call(U.controller, 'app_handoff_get', H.v2);
  assert.equal(got.payload.total, 12000);
  assert.deepEqual(got.events.map((e) => e.action), ['opened']);
});

await check('G12 the receiver accepts and answers; the sender cannot answer; answers move on; a closed handoff stays closed', async () => {
  assert.equal(await sqlRefusal(U.buyer, `select app_private.handoff_answer($1, 'reserved', '{}')`, [H.v2]), 'permission_required');
  await sqlAs(U.controller, `select app_private.handoff_accept($1, 'app_fin_reservations', $2)`, [H.v2, uuid(8001)]);
  await sqlAs(U.controller, `select app_private.handoff_accept($1, 'app_fin_reservations', $2)`, [H.v2, uuid(8001)]);
  await sqlAs(U.controller, `select app_private.handoff_answer($1, 'reserved', $2)`, [H.v2, { reservation: 'R-1', amount: 12000 }]);
  await sqlAs(U.controller, `select app_private.handoff_answer($1, 'reserved', $2)`, [H.v2, { reservation: 'R-1', amount: 12000 }]);
  await sqlAs(U.controller, `select app_private.handoff_answer($1, 'committed', $2)`, [H.v2, { reservation: 'R-1', commitment: 'C-1' }]);
  const got = await call(U.buyer, 'app_handoff_get', H.v2);
  assert.equal(got.status, 'answered');
  assert.equal(got.outcome, 'committed');
  assert.equal(got.target_id, uuid(8001));
  assert.deepEqual(got.events.map((e) => e.action), ['opened', 'accepted', 'answered', 'answer_updated'], 'repeats add nothing');
  assert.equal(await sqlRefusal(U.controller, `select app_private.handoff_refuse($1, 'no_budget', 'x')`, [H.v2]), 'handoff_closed');
  assert.equal(await sqlRefusal(U.buyer, `select app_private.handoff_withdraw($1, 'x')`, [H.v2]), 'handoff_closed');
  const w = (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, '{"order":"PO-2"}')).id`, [uuid(7002)]))[0].id;
  assert.equal(await sqlRefusal(U.buyer, `select app_private.handoff_withdraw($1, ' ')`, [w]), 'reason_required');
  await sqlAs(U.buyer, `select app_private.handoff_withdraw($1, 'The order was cancelled')`, [w]);
  assert.equal(await scalar(`select status from app_handoffs where id = $1`, [w]), 'withdrawn');
  await assert.rejects(db.query(`update app_handoff_events set action = 'x'`), /append_only/);
});

await check('G13 with the receiving workspace off, a named holder of the manual key other than the sender records dated evidence', async () => {
  const id = (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, '{"order":"PO-3"}')).id`, [uuid(7003)]))[0].id;
  const today = await scalar(`select app_private.gw_today()::text`);
  assert.equal(await refusal(U.buyer, 'app_handoff_record_evidence', id, today, 'Approved by email', null), 'receiver_on');
  await sqlAs(U.controller, `select app_private.workspace_enabled_set('finance', false, 'Finance runs outside the app for now')`);
  const listed = await call(U.issuer, 'app_handoff_get', id);
  assert.equal(listed.receiver_on, false);
  assert.equal(listed.can.record_evidence, true);
  assert.equal((await call(U.buyer, 'app_handoff_get', id)).can.record_evidence, false, 'not for the person who sent it');
  assert.equal(await refusal(U.buyer, 'app_handoff_record_evidence', id, today, 'Approved by email', null), 'evidence_by_sender',
    'a second person attests it (owner, 2026-11-10)');
  assert.equal(await refusal(U.controller, 'app_handoff_record_evidence', id, today, 'Approved by email', null), 'permission_required',
    'the manual key belongs to the sending side');
  assert.equal(await refusal(U.issuer, 'app_handoff_record_evidence', id, '2999-01-01', 'Approved by email', null), 'evidence_date_invalid');
  assert.equal(await refusal(U.issuer, 'app_handoff_record_evidence', id, today, ' ', null), 'evidence_note_required');
  const done = await call(U.issuer, 'app_handoff_record_evidence', id, today, 'Funding approved by the CFO by email', null);
  assert.equal(done.status, 'answered');
  assert.equal(done.answered_mode, 'manual');
  assert.equal(done.evidence.by.id, U.issuer);
  const again = await call(U.issuer, 'app_handoff_record_evidence', id, today, 'Funding approved by the CFO by email', null);
  assert.equal(again.repeated, true);
  assert.equal(await sqlRefusal(U.controller, `select app_private.handoff_answer($1, 'reserved', '{}')`, [id]), 'receiver_off',
    'while the receiver is off, evidence is the only path');
  await sqlAs(U.controller, `select app_private.workspace_enabled_set('finance', true, null)`);
  assert.equal(await sqlRefusal(U.controller, `select app_private.handoff_answer($1, 'reserved', '{}')`, [id]), 'handoff_closed',
    'evidence settles it; a late answer cannot overwrite it');
});

// ---------------------------------------------------------------- files
const MODEL = uuid(9100);
const F = { mine: uuid(9201), theirs: uuid(9202), granted: uuid(9203), deleted: uuid(9204), extra: uuid(9205) };
await db.query(`insert into models(id, name, schema) values ($1, 'test_contracts', $2)`, [MODEL, JSON.stringify({ sections: [{ id: 's', fields: [
  { id: 'a', name: 'contract_file', type: 'file' }, { id: 'b', name: 'photos', type: 'multi_image' }, { id: 'c', name: 'title', type: 'text' }] }] })]);
for (const [id, by, status] of [[F.mine, U.ap, 'active'], [F.theirs, U.uploader, 'active'], [F.granted, U.uploader, 'active'],
  [F.deleted, U.uploader, 'deleted'], [F.extra, U.uploader, 'active']]) {
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, $3, 'x.pdf')`, [id, by, status]);
}
await db.query(`insert into test_file_grants(file_id, user_id) values ($1, $2), ($3, $2)`, [F.granted, U.ap, F.deleted]);
const saveRecord = (user, data, id = null) => browserSql(user, id
  ? `update records set data = $2 where id = $1 returning id`
  : `insert into records(model_id, data) values ('${MODEL}', $1) returning id`, id ? [id, data] : [data]);
const recordRefusal = async (user, data, id = null) => { try { await saveRecord(user, data, id); return null; } catch (e) { return code(e); } };
await db.exec(`GRANT INSERT, UPDATE ON records TO authenticated; CREATE POLICY test_records ON records FOR ALL TO authenticated USING (true) WITH CHECK (true);`);

await check('G14 a record takes a file its saver uploaded or can already open, never one they cannot', async () => {
  assert.ok((await saveRecord(U.ap, { contract_file: F.mine }))[0].id, 'their own upload');
  assert.ok((await saveRecord(U.ap, { photos: [{ id: F.granted, type: 'file' }] }))[0].id, 'a file they can already open');
  assert.equal(await recordRefusal(U.ap, { contract_file: F.theirs }), 'file_not_yours');
  assert.equal(await recordRefusal(U.ap, { photos: [F.mine, { id: F.theirs }] }), 'file_not_yours', 'one unseen file in a list is enough');
  assert.equal(await recordRefusal(U.ap, { contract_file: F.deleted }), 'file_not_yours', 'a restrictive rule hides it, so it is refused');
  assert.ok((await saveRecord(U.ap, { title: 'no files', contract_file: uuid(9999) }))[0].id, 'an id that is no file is not a file link');
  assert.ok((await saveRecord(PEOPLE.owner, { contract_file: F.theirs }))[0].id, 'a system owner attaches any file');
  await db.query(`insert into records(model_id, data) values ($1, $2)`, [MODEL, JSON.stringify({ contract_file: F.theirs })]);
});

await check('G15 a file already on the record stays; adding another unseen one is refused; hand-made links follow the same rule', async () => {
  await reset();
  const id = await scalar(`insert into records(model_id, data) values ($1, $2) returning id`, [MODEL, JSON.stringify({ contract_file: F.theirs, title: 'v1' })]);
  assert.ok((await saveRecord(U.ap, { contract_file: F.theirs, title: 'v2' }, id))[0].id, 'editing around a file already there');
  assert.equal(await recordRefusal(U.ap, { contract_file: F.theirs, photos: [F.extra], title: 'v3' }, id), 'file_not_yours');
  await db.exec(`GRANT INSERT ON document_links TO authenticated`);
  assert.equal(await browserRefusal(U.ap, `insert into document_links(file_id, model_id, record_id) values ($1, $2, $3)`, [F.extra, MODEL, id]), 'file_not_yours');
  await browserSql(U.ap, `insert into document_links(file_id, model_id, record_id) values ($1, $2, $3)`, [F.granted, MODEL, id]);
  assert.equal(await scalar(`select app_private.file_attachable(null)`), true);
  assert.equal(await scalar(`select app_private.file_attachable($1)`, [F.theirs]), true, 'nobody signed in: imports and workers');
});

await check('G16 bank evidence must be a file the verifier may attach', async () => {
  const b = await call(U.ap, 'app_party_bank_save', P.twin, { bank_name: 'SNB', iban: IBAN_B, account_name: 'Twin' });
  assert.equal(await refusal(U.ap2, 'app_party_bank_verify', b.id, F.theirs), 'file_not_yours');
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', 'letter.pdf')`, [uuid(9301), U.ap2]);
  const v = await call(U.ap2, 'app_party_bank_verify', b.id, uuid(9301));
  assert.equal(v.status, 'verified');
});

await check('G19 a change of name or registration sends verified bank details back for a second check', async () => {
  const before = await call(U.ap, 'app_party_get', P.twin);
  assert.equal(before.has_verified_bank, true, 'verified in G16');
  await call(U.buyer, 'app_party_save', P.twin, before.version, { name_en: 'Another Company Ltd', cr_number: '2050123456' }, null);
  const after = await call(U.ap, 'app_party_get', P.twin);
  assert.equal(after.has_verified_bank, false);
  assert.equal(after.bank[0].status, 'pending');
  assert.equal(after.bank[0].verified_by, null);
  assert.ok(after.history.some((h) => h.action === 'bank_unverified' && h.details.because.includes('cr_number')));
  assert.equal(await scalar(`select app_private.party_verified_bank($1)`, [P.twin]), null, 'no payment uses it until checked again');
  const same = await call(U.ap, 'app_party_get', P.twin);
  await call(U.buyer, 'app_party_save', P.twin, same.version, { city: 'Dammam' }, null);
  assert.equal((await call(U.ap, 'app_party_get', P.twin)).bank[0].status, 'pending', 'a contact change alone does not matter');
  assert.equal((await call(U.ap2, 'app_party_bank_verify', after.bank[0].id, null)).status, 'verified', 'a second person checks it again');
  const verified = await call(U.ap, 'app_party_get', P.twin);
  await call(U.buyer, 'app_party_save', P.twin, verified.version, { phone: '0512345678', trade: { categories: ['steel'] } }, null);
  assert.equal((await call(U.ap, 'app_party_get', P.twin)).bank[0].status, 'verified', 'contact and trade changes keep a verified account verified');
});

await check('G20 one account number on two parties is shown on both', async () => {
  const b = await call(U.ap, 'app_party_bank_save', P.modern, { bank_name: 'SNB', iban: IBAN_B, account_name: 'Shared' });
  assert.deepEqual(b.also_on_parties.map((p) => p.id), [P.twin]);
  const twin = await call(U.payeeViewer, 'app_party_get', P.twin);
  assert.deepEqual(twin.bank[0].also_on_parties.map((p) => p.id), [P.modern], 'masked readers see it too');
});

await check('G21 whoever sent a handoff does not answer or refuse it, even holding both keys; HR access goes to Technical', async () => {
  const both = uuid(320);
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [both, 'both', 'both@example.test', uuid(100)]);
  await giveRole('procurement', 'test_both_p', ['procurement.orders.view'], [both]);
  await giveRole('finance', 'test_both_f', ['finance.reservations.decide'], [both]);
  const id = (await sqlAs(both, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, '{"order":"PO-9"}')).id`, [uuid(7009)]))[0].id;
  assert.equal(await sqlRefusal(both, `select app_private.handoff_answer($1, 'reserved', '{}')`, [id]), 'own_handoff');
  assert.equal(await sqlRefusal(both, `select app_private.handoff_refuse($1, 'no_budget', 'x')`, [id]), 'own_handoff');
  await sqlAs(U.controller, `select app_private.handoff_answer($1, 'reserved', '{}')`, [id]);
  assert.equal(await scalar(`select status from app_handoffs where id = $1`, [id]), 'answered', 'a colleague answers it');
  const own = (await sqlAs(PEOPLE.owner, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, '{"order":"PO-10"}')).id`, [uuid(7010)]))[0].id;
  await sqlAs(PEOPLE.owner, `select app_private.handoff_answer($1, 'reserved', '{}')`, [own]);
  assert.equal(await scalar(`select to_kind from app_handoff_types where key = 'hr_access'`), 'technical');
});

await check('G22 the person who changed a party does not re-verify its account; the sender does not take on their handoff; can.answer; evidence within a year', async () => {
  const changer = uuid(321);
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [changer, 'changer', 'changer@example.test', uuid(100)]);
  await giveRole('procurement', 'test_changer_p', ['procurement.suppliers.manage'], [changer]);
  await giveRole('finance', 'test_changer_f', ['finance.payees.bank'], [changer]);
  const p = await call(U.ap, 'app_party_get', P.twin);
  await call(changer, 'app_party_save', P.twin, p.version, { name_en: 'Twin Renamed Again' }, null);
  const acct = (await call(U.ap, 'app_party_get', P.twin)).bank[0];
  assert.equal(acct.status, 'pending');
  assert.equal(await refusal(changer, 'app_party_bank_verify', acct.id, null), 'four_eyes_required', 'the person whose change reset it');
  assert.equal((await call(U.ap2, 'app_party_bank_verify', acct.id, null)).status, 'verified', 'a different person');
  const id = (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, '{"order":"PO-11"}')).id`, [uuid(7011)]))[0].id;
  const both = uuid(320);
  const ownId = (await sqlAs(both, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, '{"order":"PO-12"}')).id`, [uuid(7012)]))[0].id;
  assert.equal(await sqlRefusal(both, `select app_private.handoff_accept($1, null, null)`, [ownId]), 'own_handoff');
  assert.equal((await call(both, 'app_handoff_get', ownId)).can.answer, false, 'the sender sees no Answer button');
  assert.equal((await call(U.controller, 'app_handoff_get', id)).can.answer, true, 'the receiver does');
  assert.equal((await call(U.buyer, 'app_handoff_get', id)).can.answer, false, 'the sender side without the receiving key does not');
  await sqlAs(U.controller, `select app_private.workspace_enabled_set('finance', false, 'Closed for the audit')`);
  assert.equal((await call(U.controller, 'app_handoff_get', id)).can.answer, false, 'not while Finance is off');
  assert.equal(await sqlRefusal(U.controller, `select app_private.handoff_accept($1, null, null)`, [id]), 'receiver_off');
  const opened = await scalar(`select (opened_at at time zone 'Asia/Riyadh')::date::text from app_handoffs where id = $1`, [id]);
  const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  assert.equal(await refusal(U.issuer, 'app_handoff_record_evidence', id, shift(opened, -400), 'Approved long ago', null), 'evidence_date_invalid', 'a mistyped year');
  assert.equal((await call(U.issuer, 'app_handoff_record_evidence', id, shift(opened, -30), 'Approved by email last month', null)).answered_mode, 'manual',
    'evidence from before the handoff, within a year (D-1)');
  await sqlAs(U.controller, `select app_private.workspace_enabled_set('finance', true, null)`);
});

await check('G23 whoever changed a party while its account still waited does not verify it, nor does anyone who changed it since the last check', async () => {
  const changer = uuid(321);
  const p = await call(U.ap, 'app_party_get', P.modern);
  const acct = p.bank.find((b) => b.status === 'pending');
  assert.ok(acct, 'the account added in G20 still waits for its first check');
  await call(changer, 'app_party_save', P.modern, p.version, { name_en: 'Modern Renamed' }, null);
  const after = await call(U.ap, 'app_party_get', P.modern);
  assert.ok(after.history.some((h) => h.action === 'bank_party_changed'), 'the change is logged against the account');
  assert.equal(await refusal(changer, 'app_party_bank_verify', acct.id, null), 'four_eyes_required', 'changed it before the first check');
  assert.equal((await call(U.ap2, 'app_party_bank_verify', acct.id, null)).status, 'verified', 'someone who changed nothing');
  const v = await call(U.ap, 'app_party_get', P.modern);
  await call(changer, 'app_party_save', P.modern, v.version, { cr_number: '2050999999' }, null);
  const w = await call(U.ap, 'app_party_get', P.modern);
  await call(U.buyer, 'app_party_save', P.modern, w.version, { name_en: 'Modern Renamed Twice' }, null);
  assert.equal(await refusal(changer, 'app_party_bank_verify', acct.id, null), 'four_eyes_required', 'not only the latest changer');
  assert.equal((await call(U.ap2, 'app_party_bank_verify', acct.id, null)).status, 'verified');
});

await check('G24 a receiving workspace that is not set up yet takes dated evidence from a colleague of the sender; holders of the evidence key see the handoff', async () => {
  const agent = uuid(323), approver = uuid(324);
  for (const [id, name] of [[agent, 'g24-pm-agent'], [approver, 'g24-pm-approver']]) {
    await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, name + '@example.test', uuid(100)]);
  }
  await giveRole('property', 'test_pm_agent', ['pm.agreements.manage', 'pm.agreements.approve'], [agent]);
  await giveRole('property', 'test_pm_approver', ['pm.agreements.approve'], [approver]);
  const id = (await sqlAs(agent, "select (app_private.handoff_open('pm_agreement_review', 'app_pm_agreements', $1, 1, '{\"agreement\":\"A-1\"}')).id", [uuid(7020)]))[0].id;
  assert.equal(await scalar("select count(*)::int from app_permission_catalog where key = 'legal.agreements.view'"), 0, 'Legal has not shipped its keys');
  const seen = await call(approver, 'app_handoff_get', id);
  assert.equal(seen.receiver_on, false, 'not set up counts as off');
  assert.equal(seen.can.answer, false);
  assert.equal(seen.can.record_evidence, true, 'the evidence key alone shows the handoff');
  assert.deepEqual((await call(approver, 'app_handoffs_list', 'property', 'out', ['open'], 50)).map((h) => h.id), [id]);
  assert.equal((await call(PEOPLE.owner, 'app_handoff_get', id)).can.answer, false, 'nobody answers in the app, system owners neither');
  assert.equal(await sqlRefusal(PEOPLE.owner, 'select app_private.handoff_accept($1, null, null)', [id]), 'receiver_off');
  const today = await scalar('select app_private.gw_today()::text');
  assert.equal(await refusal(agent, 'app_handoff_record_evidence', id, today, 'Legal approved by email', null), 'evidence_by_sender');
  assert.equal(await refusal(U.outsider, 'app_handoff_record_evidence', id, today, 'Legal approved by email', null), 'not_found');
  const done = await call(approver, 'app_handoff_record_evidence', id, today, 'Legal approved the agreement by email', null);
  assert.equal(done.answered_mode, 'manual');
  assert.equal(done.evidence.by.id, approver);
});

await check('G25 whoever set or changed a party\'s identity does not verify its accounts until someone else has verified one since, whichever came first', async () => {
  const changer = uuid(321);
  const ibanFor = (d) => iban(d + '0'.repeat(18) + d);
  const party = await call(changer, 'app_party_save', null, null, { name_en: 'Order Check Co', cr_number: '4030111222' }, 'g25-party');
  const a1 = await call(U.ap, 'app_party_bank_save', party.id, { bank_name: 'SNB', iban: ibanFor('2'), account_name: 'Order Check' });
  assert.equal(await refusal(changer, 'app_party_bank_verify', a1.id, null), 'four_eyes_required', 'the person who added the party');
  assert.equal((await call(U.ap2, 'app_party_bank_verify', a1.id, null)).status, 'verified');
  const a2 = await call(U.ap, 'app_party_bank_save', party.id, { bank_name: 'SNB', iban: ibanFor('3'), account_name: 'Order Check' });
  assert.equal((await call(changer, 'app_party_bank_verify', a2.id, null)).status, 'verified',
    'someone else verified an account after the identity was set');
  const p2 = await call(U.ap, 'app_party_get', party.id);
  await call(changer, 'app_party_save', party.id, p2.version, { name_en: 'Order Check Renamed', cr_number: '4030111333' }, null);
  const a3 = await call(U.ap, 'app_party_bank_save', party.id, { bank_name: 'SNB', iban: ibanFor('4'), account_name: 'Order Check' });
  assert.equal(await refusal(changer, 'app_party_bank_verify', a3.id, null), 'four_eyes_required', 'changed just before the account was entered');
  assert.equal((await call(U.ap2, 'app_party_bank_verify', a3.id, null)).status, 'verified');
});

await check('G26 files a handoff names open to whoever sees the handoff; the sender names only files it can open; bank evidence opens to bank-detail holders', async () => {
  const sees = async (user, file) => (await browserSql(user, 'select count(*)::int n from files where id = $1', [file]))[0].n === 1;
  const order = uuid(9501), spec = uuid(9502), proof = uuid(9503);
  for (const [id, by] of [[order, U.buyer], [spec, U.buyer], [proof, U.issuer]]) {
    await db.query("insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', 'doc.pdf')", [id, by]);
  }
  assert.equal(await sees(U.controller, order), false, 'before the handoff Finance cannot open it');
  assert.equal(await sqlRefusal(U.buyer, "select app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)",
    [uuid(7030), { order: 'PO-30', issued_file_id: F.theirs }]), 'file_not_yours', 'the sender names only a file it can open');
  assert.equal(await sqlRefusal(U.buyer, "select app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)",
    [uuid(7030), { order: 'PO-30', issued_file_id: 'not-a-file' }]), 'handoff_invalid');
  const id = (await sqlAs(U.buyer, "select (app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)).id",
    [uuid(7030), { order: 'PO-30', issued_file_id: order, lines: [{ line_id: 'L1', spec_file_ids: [spec] }] }]))[0].id;
  assert.equal(await sees(U.controller, order), true, 'the receiver opens the issued order');
  assert.equal(await sees(U.controller, spec), true, 'and a file named on a line');
  assert.equal((await sqlAs(U.controller, 'select app_private.file_visible_now($1) v', [order]))[0].v, true, 'the attach guard agrees');
  assert.equal(await sees(U.outsider, order), false);
  assert.equal(await sees(U.ap, order), false, 'another Finance key does not see the handoff, so not its files');
  await sqlAs(U.controller, "select app_private.workspace_enabled_set('finance', false, 'Closed for the audit')");
  const today = await scalar('select app_private.gw_today()::text');
  await call(U.issuer, 'app_handoff_record_evidence', id, today, 'Commitment confirmed by email', proof);
  assert.equal(await sees(U.buyer, proof), true, 'the evidence file opens to the sending side');
  await sqlAs(U.controller, "select app_private.workspace_enabled_set('finance', true, null)");
  const letter = uuid(9504);
  await db.query("insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', 'letter.pdf')", [letter, U.ap2]);
  const payee = await call(U.buyer, 'app_party_save', null, null, { name_en: 'Evidence Payee Co', cr_number: '4030222333' }, 'g26-party');
  const acct = await call(U.ap, 'app_party_bank_save', payee.id, { bank_name: 'SNB', iban: iban('5' + '0'.repeat(18) + '5'), account_name: 'Evidence Payee' });
  assert.equal(await sees(U.ap, letter), false, 'before it is the evidence of a verification');
  await call(U.ap2, 'app_party_bank_verify', acct.id, letter);
  assert.equal(await sees(U.ap, letter), true, 'the bank evidence file opens to a bank-detail holder');
  assert.equal(await sees(U.payeeViewer, letter), false, 'not to someone who sees masked accounts only');
  await db.query("update files set confidentiality = 'restricted' where id = $1", [spec]);
  assert.equal(await sees(U.controller, spec), true, 'a named paper from Procurement travels with the handoff (D-4)');
  await db.query("update files set confidentiality = 'restricted', document_type = 'bank_letter' where id = $1", [letter]);
  assert.equal(await sees(U.ap, letter), true, 'a restricted bank letter opens to bank-detail holders (D-4)');
  assert.equal(await sees(U.payeeViewer, letter), false);
});

await check('G27 named papers never travel from HR or Legal; a handoff withdrawn before anyone took it on closes its files; files are found at any depth', async () => {
  const sees = async (user, file) => (await browserSql(user, 'select count(*)::int n from files where id = $1', [file]))[0].n === 1;
  const techie = uuid(325);
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [techie, 'g27-techie', 'g27-techie@example.test', uuid(100)]);
  await db.query("insert into app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) values ('users.invite', 'technical', false, false, 'Invite users', 'دعوة المستخدمين', 1) on conflict (key) do nothing");
  await giveRole('technical', 'test_g27_access', ['users.invite'], [techie]);
  const hrPaper = uuid(9601), hrNote = uuid(9602), early = uuid(9603), worked = uuid(9604), deep = uuid(9605), bare = uuid(9606);
  for (const [id, conf] of [[hrPaper, 'restricted'], [hrNote, null], [early, null], [worked, null], [deep, null], [bare, null]]) {
    await db.query("insert into files(id, uploaded_by_user_id, status, original_name, confidentiality) values ($1, $2, 'active', 'doc.pdf', $3)", [id, U.buyer, conf]);
  }
  // HR (sent here by a worker, as HR's own function would) never passes on a named paper.
  await sqlAs(null, "select app_private.handoff_open('hr_access', 'app_hr_cases', $1, 1, $2)", [uuid(7040), { person: 'E-1', letter_file_id: hrPaper, note_file_id: hrNote }]);
  assert.equal(await sees(techie, hrNote), true, 'an ordinary file from HR opens to the receiver');
  assert.equal(await sees(techie, hrPaper), false, 'a named paper from HR does not (D-4)');
  // Withdrawn before anyone took it on: closed. Withdrawn after it was taken on: stays.
  const first = (await sqlAs(U.buyer, "select (app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)).id", [uuid(7041), { order: 'PO-41', issued_file_id: early }]))[0].id;
  assert.equal(await sees(U.controller, early), true);
  await sqlAs(U.buyer, "select app_private.handoff_withdraw($1, 'Sent by mistake')", [first]);
  assert.equal(await sees(U.controller, early), false, 'withdrawn before anyone took it on (D-5)');
  const second = (await sqlAs(U.buyer, "select (app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)).id", [uuid(7042), { order: 'PO-42', issued_file_id: worked }]))[0].id;
  await sqlAs(U.controller, "select app_private.handoff_accept($1, null, null)", [second]);
  await sqlAs(U.buyer, "select app_private.handoff_withdraw($1, 'The order was cancelled')", [second]);
  assert.equal(await sees(U.controller, worked), true, 'once taken on, its files stay as part of the record');
  // Any depth, any letter case, a bare file_id key.
  const third = (await sqlAs(U.buyer, "select (app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)).id",
    [uuid(7043), { order: 'PO-43', file_id: bare, items: [{ parts: [{ Photo_FILE_ID: deep }] }] }]))[0].id;
  assert.deepEqual((await q('select file_id from app_handoff_files where handoff_id = $1 order by file_id', [third])).map((r) => r.file_id).sort(), [bare, deep].sort());
  assert.equal(await sees(U.controller, deep), true);
  assert.equal(await sqlRefusal(U.buyer, "select app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)",
    [uuid(7044), { order: 'PO-44', items: [{ spec_FILE_IDS: ['x'] }] }]), 'handoff_invalid', 'a nested value that is not a file id');
});

await check('G28 handoffs follow the role scope (own, team, all); a replaced untouched version closes its files; only a bank letter opens as bank evidence; Legal and HR papers never travel', async () => {
  const sees = async (user, file) => (await browserSql(user, 'select count(*)::int n from files where id = $1', [file]))[0].n === 1;
  const ownBuyer = uuid(326), ownCtl = uuid(327);
  for (const [id, name] of [[ownBuyer, 'g28-own-buyer'], [ownCtl, 'g28-own-controller']]) {
    await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, name + '@example.test', uuid(100)]);
  }
  const scopedRole = async (kind, key, scope, user) => {
    const w = await ws(kind);
    const role = await scalar("insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort) values ($1, $2, $2, $2, 'test', 51) returning id", [w, 'g28-' + key + '-' + scope]);
    await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [role, key, scope]);
    const m = await scalar("insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active') on conflict (workspace_id, user_id) do update set status = 'active' returning id", [w, user]);
    await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [m, role]);
  };
  await scopedRole('procurement', 'procurement.orders.view', 'own', ownBuyer);
  await scopedRole('finance', 'finance.reservations.decide', 'own', ownCtl);
  const fA = uuid(9701), fB = uuid(9702), mine = uuid(9703), kept = uuid(9704), idCard = uuid(9705), bankLetter = uuid(9706);
  for (const [id, by] of [[fA, U.buyer], [fB, U.buyer], [mine, ownBuyer], [kept, U.buyer], [idCard, U.ap2], [bankLetter, U.ap2]]) {
    await db.query("insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', 'doc.pdf')", [id, by]);
  }
  // Own scope: a buyer sees the handoffs of what they sent, not a colleague's.
  const theirs = (await sqlAs(U.buyer, "select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, $2)).id", [uuid(7050), { order: 'PO-50', quote_file_id: fA }]))[0].id;
  const own = (await sqlAs(ownBuyer, "select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, $2)).id", [uuid(7051), { order: 'PO-51', quote_file_id: mine }]))[0].id;
  assert.deepEqual((await call(ownBuyer, 'app_handoffs_list', 'procurement', 'out', null, 50)).map((h) => h.id), [own], 'only their own');
  assert.equal(await refusal(ownBuyer, 'app_handoff_get', theirs), 'not_found');
  assert.equal(await sees(ownBuyer, fA), false, "a colleague's handoff file stays closed to own scope");
  // A key without scopes counts as 'all' whatever its role row stores (R11-U-4): finance.reservations.decide
  // stored at 'own' still sees the new incoming handoff. The receiving side at 'own' is G29's, on a scoped key.
  assert.equal((await call(ownCtl, 'app_handoff_get', theirs)).id, theirs);
  await sqlAs(U.controller, 'select app_private.handoff_accept($1, null, null)', [theirs]);
  assert.equal(await sees(U.controller, fA), true, "'all' picks it up and opens its file");
  // A version replaced before anyone took it on closes its files; the newer version opens its own.
  await sqlAs(U.buyer, "select app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)", [uuid(7052), { order: 'PO-52', issued_file_id: fA }]);
  await sqlAs(U.buyer, "select app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 2, $2)", [uuid(7052), { order: 'PO-52', issued_file_id: fB }]);
  assert.equal(await scalar("select status from app_handoffs where type = 'proc_order_issued' and source_id = $1 and source_version = 1", [uuid(7052)]), 'superseded');
  assert.equal(await sees(U.controller, fB), true, 'the newer version opens its file');
  // fA is also on the funding handoff the controller accepted above, so check the replaced version alone:
  assert.equal(await scalar("select app_private.handoff_files_open(h) from app_handoffs h where type = 'proc_order_issued' and source_id = $1 and source_version = 1", [uuid(7052)]), false,
    'the replaced, untouched version no longer opens its files (D-5)');
  // Legal and HR keep their papers: never through another workspace's handoff.
  await db.query("select app_private.file_keep($1, 'hr')", [kept]);
  await sqlAs(U.buyer, "select app_private.handoff_open('proc_order_issued', 'app_proc_orders', $1, 1, $2)", [uuid(7053), { order: 'PO-53', issued_file_id: kept }]);
  assert.equal(await sees(U.controller, kept), false, 'a paper HR keeps does not travel, whoever names it');
  await db.query("update files set confidentiality = 'restricted' where id = $1", [kept]);
  assert.equal(await sees(U.controller, kept), false, 'nor as a named paper');
  // Bank evidence: a named paper opens to bank-detail holders only as a bank letter (D-7).
  const payee = await call(U.buyer, 'app_party_save', null, null, { name_en: 'Scope Payee Co', cr_number: '4030444555' }, 'g28-party');
  const a1 = await call(U.ap, 'app_party_bank_save', payee.id, { bank_name: 'SNB', iban: iban('6' + '0'.repeat(18) + '6'), account_name: 'Scope Payee' });
  await db.query("update files set confidentiality = 'restricted', document_type = 'national_id' where id = $1", [idCard]);
  await call(U.ap2, 'app_party_bank_verify', a1.id, idCard);
  assert.equal(await sees(U.ap, idCard), false, 'an ID card used as evidence stays closed');
  const a2 = await call(U.ap, 'app_party_bank_save', payee.id, { bank_name: 'SNB', iban: iban('7' + '0'.repeat(18) + '7'), account_name: 'Scope Payee' });
  await db.query("update files set confidentiality = 'restricted', document_type = 'bank_letter' where id = $1", [bankLetter]);
  await call(U.ap2, 'app_party_bank_verify', a2.id, bankLetter);
  assert.equal(await sees(U.ap, bankLetter), true, 'a bank letter opens to bank-detail holders');
  assert.equal(await sees(U.payeeViewer, bankLetter), false);
});

await check('G29 acting follows the acting side\'s own key; team scope; the fast list returns exactly what the rule allows', async () => {
  await db.query("insert into app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) values ('finance.bills.view', 'finance', true, false, 'See bills', 'عرض الفواتير', 5) on conflict (key) do nothing");
  await db.query("insert into app_handoff_types(key, from_kind, to_kind, from_key, to_key, manual_key, label_en, label_ar, sort) values ('g29_bill', 'procurement', 'finance', 'procurement.orders.view', 'finance.bills.view', 'procurement.orders.issue', 'Test bill', 'فاتورة اختبار', 990)");
  const P = { dual: uuid(341), recvAll: uuid(342), sendOwn: uuid(343), recvOwn: uuid(344), recvTeam: uuid(345), mate: uuid(346), outsider: uuid(347) };
  for (const [name, id] of Object.entries(P)) {
    await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, 'g29-' + name, 'g29-' + name + '@example.test', uuid(100)]);
  }
  const grant = async (kind, key, scope, user, teamId = null) => {
    const w = await ws(kind);
    const role = await scalar("insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort) values ($1, $2, $2, $2, 'test', 52) returning id", [w, 'g29-' + key + '-' + scope + '-' + user.slice(-4)]);
    await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [role, key, scope]);
    const m = await scalar("insert into app_workspace_members(workspace_id, user_id, status, team_id) values ($1, $2, 'active', $3) on conflict (workspace_id, user_id) do update set status = 'active', team_id = coalesce(excluded.team_id, app_workspace_members.team_id) returning id", [w, user, teamId]);
    await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [m, role]);
  };
  const team = await scalar("insert into app_workspace_teams(workspace_id, name_en, name_ar) values ($1, 'G29 team', 'فريق') returning id", [await ws('finance')]);
  await grant('procurement', 'procurement.orders.view', 'all', P.dual); await grant('finance', 'finance.bills.view', 'own', P.dual);
  await grant('finance', 'finance.bills.view', 'all', P.recvAll);
  await grant('procurement', 'procurement.orders.view', 'own', P.sendOwn); await grant('finance', 'finance.bills.view', 'all', P.sendOwn);
  await grant('finance', 'finance.bills.view', 'own', P.recvOwn);
  await grant('finance', 'finance.bills.view', 'team', P.recvTeam, team); await grant('finance', 'finance.bills.view', 'all', P.mate, team);
  const open = async (user, n) => (await sqlAs(user, "select (app_private.handoff_open('g29_bill', 'app_proc_orders', $1, 1, $2)).id", [uuid(7100 + n), { order: 'G29-' + n }]))[0].id;
  const h1 = await open(U.buyer, 1), h2 = await open(P.sendOwn, 2), h3 = await open(U.buyer, 3);
  const listed = async (user) => Object.fromEntries((await call(user, 'app_handoffs_list', null, null, null, 500)).filter((h) => h.type === 'g29_bill').map((h) => [h.id, h]));
  const accept = (user, id) => sqlRefusal(user, 'select app_private.handoff_accept($1, null, null)', [id]);
  const withdraw = (user, id) => sqlRefusal(user, "select app_private.handoff_withdraw($1, 'g29')", [id]);
  // Sending key at 'all', receiving key at 'own': sees a colleague's new handoff, cannot take it on (R11-B-2).
  assert.ok((await listed(P.dual))[h1], 'seen through the sending key');
  assert.equal((await listed(P.dual))[h1].can.answer, false, 'no Answer button through the sending key');
  assert.equal((await call(P.dual, 'app_handoff_get', h1)).can.answer, false);
  assert.equal(await accept(P.dual, h1), 'permission_required');
  // Receiving at 'own' sees nothing new; at 'all' takes it on.
  assert.equal((await listed(P.recvOwn))[h1], undefined);
  assert.equal(await accept(P.recvOwn, h1), 'not_found');
  assert.equal((await listed(P.recvAll))[h1].can.answer, true);
  // Sending at 'own', receiving at 'all': may take on a colleague's handoff, may not withdraw it; withdraws its own.
  assert.equal(await withdraw(P.sendOwn, h1), 'permission_required');
  assert.equal(await withdraw(P.sendOwn, h2), null);
  assert.equal(await accept(P.sendOwn, h3), null);
  // Team: nothing new for the team member until a teammate takes it on; then it sees it, may answer it.
  assert.equal((await listed(P.recvTeam))[h1], undefined);
  assert.equal(await accept(P.recvTeam, h1), 'not_found');
  assert.equal(await accept(P.mate, h1), null);
  assert.equal((await listed(P.recvTeam))[h1].can.answer, true, "a teammate's handoff is the team's");
  assert.equal(await sqlRefusal(P.recvTeam, "select app_private.handoff_refuse($1, 'g29_no', 'not ours')", [h1]), null);
  // The fast list returns exactly what the per-row rule allows, with the same Answer flag, for everyone.
  for (const user of [...Object.values(P), U.buyer, U.controller, U.ap]) {
    const rule = (await sqlAs(user, "select h.id, app_private.handoff_json(h)->'can'->>'answer' answer from app_handoffs h where app_private.handoff_row_visible(h)")).map((r) => [r.id, r.answer === 'true']);
    const list = (await call(user, 'app_handoffs_list', null, null, null, 500)).map((h) => [h.id, h.can.answer]);
    const sort = (a) => a.sort((x, y) => x[0].localeCompare(y[0]));
    assert.deepEqual(sort(list), sort(rule), 'list and rule agree for ' + user);
  }
});

await check('G30 the handoff list works out the scopes once per call: both its scope CTEs are materialized (R11-B-1; inlined, they ran per row and the list took seconds)', async () => {
  const src = await scalar("select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'app_handoffs_list'");
  assert.match(src, /WITH tr AS MATERIALIZED \(/);
  assert.match(src, /tk AS MATERIALIZED \(/);
});

await check('G31 the handoff file rules give the per-row rule\'s answer for every person and file, with each type\'s scopes worked out once (R15-B-1)', async () => {
  for (const fn of ['file_groundwork_visible', 'file_groundwork_named_visible']) {
    const src = await scalar("select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app_private' and p.proname = $1", [fn]);
    assert.match(src, /tr AS MATERIALIZED \(/, fn + ' works out the scopes once');
  }
  const files = (await q('select distinct file_id from app_handoff_files')).map((r) => r.file_id);
  assert.ok(files.length >= 5, 'the earlier checks named files in handoffs');
  const people = (await q('select id from users where is_active order by id limit 40')).map((r) => r.id);
  // The rule as released before: kept papers never; a file named in an open handoff the person sees (any key, D-6);
  // bank evidence for bank-detail holders. Named papers: not from Legal or HR, bank evidence only as a bank letter.
  const ruleSql = (named) => "select app_private.file_kept_by($1) is null and (exists (select 1 from app_handoff_files hf join app_handoffs h on h.id = hf.handoff_id"
    + (named ? " join app_handoff_types t on t.key = h.type" : '')
    + " where hf.file_id = $1" + (named ? " and t.from_kind not in ('legal','hr')" : '')
    + " and app_private.handoff_files_open(h) and app_private.handoff_row_visible(h))"
    + " or (" + (named ? "$2 = 'bank_letter' and " : '') + "exists (select 1 from app_party_bank b where b.evidence_file_id = $1) and app_private.has('finance','finance.payees.bank'))) v";
  let compared = 0;
  for (const user of people) {
    for (const file of files) {
      for (const docType of ['bank_letter', 'national_id']) {
        const fast = (await sqlAs(user, 'select app_private.file_groundwork_named_visible($1, $2) v', [file, docType]))[0].v;
        const rule = (await sqlAs(user, ruleSql(true), [file, docType]))[0].v;
        assert.equal(fast, rule, 'named ' + docType + ' ' + user + ' ' + file);
      }
      const fast = (await sqlAs(user, 'select app_private.file_groundwork_visible($1) v', [file]))[0].v;
      const rule = (await sqlAs(user, ruleSql(false), [file]))[0].v;
      assert.equal(fast, rule, user + ' ' + file);
      compared += 1;
    }
  }
  assert.ok(compared >= 50, 'compared ' + compared);
});

await check('G18 a file that follows a record is attachable only by someone who can see that record, exactly as their own query would find it', async () => {
  // A file rule that looks up records, and records only their owner (or nobody named) can read.
  await db.exec(`
    CREATE POLICY test_follow_records ON public.files FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.records r WHERE r.id = files.record_id));
    CREATE POLICY test_records_owner ON public.records AS RESTRICTIVE FOR SELECT TO authenticated
      USING (coalesce(data->>'owner', '') IN ('', (SELECT app_private.app_user_id())::text));`);
  const mineRec = await scalar(`insert into records(model_id, data) values ($1, $2) returning id`, [MODEL, JSON.stringify({ owner: U.ap, title: 'mine' })]);
  const otherRec = await scalar(`insert into records(model_id, data) values ($1, $2) returning id`, [MODEL, JSON.stringify({ owner: U.ap2, title: 'theirs' })]);
  const onMine = uuid(9401), onOther = uuid(9402);
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name, record_id) values ($1, $3, 'active', 'a.pdf', $2)`, [onMine, mineRec, U.uploader]);
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name, record_id) values ($1, $3, 'active', 'b.pdf', $2)`, [onOther, otherRec, U.uploader]);
  for (const [user, file, expected] of [[U.ap, onMine, true], [U.ap, onOther, false], [U.ap2, onOther, true], [U.ap2, onMine, false]]) {
    const selected = (await browserSql(user, 'select count(*)::int n from files where id = $1', [file]))[0].n === 1;
    const fn = (await sqlAs(user, 'select app_private.file_visible_now($1) v', [file]))[0].v;
    assert.equal(selected, expected, 'the test rules work as intended');
    assert.equal(fn, selected, `file_visible_now matches the person's own query (${user} / ${file})`);
  }
  assert.equal(await recordRefusal(U.ap, { contract_file: onOther, owner: U.ap }), 'file_not_yours', 'a file of a record they cannot see');
  assert.ok((await saveRecord(U.ap, { contract_file: onMine, owner: U.ap }))[0].id, 'a file of a record they can see');
  await db.exec(`DROP POLICY test_follow_records ON public.files; DROP POLICY test_records_owner ON public.records;`);
});

await check('G17 browsers cannot call the internal functions or read the new tables directly', async () => {
  const denied = /permission denied/;
  assert.match(String(await browserRefusal(U.buyer, `select app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 9, '{}')`, [uuid(7009)])), denied);
  assert.match(String(await browserRefusal(U.buyer, `select app_private.workspace_enabled_set('finance', false, 'x')`)), denied);
  assert.match(String(await browserRefusal(U.ap, 'select * from app_parties')), denied);
  assert.match(String(await browserRefusal(U.ap, 'select * from app_party_bank')), denied);
  assert.match(String(await browserRefusal(U.controller, 'select * from app_handoffs')), denied);
});

console.log(`\n${passed} shared groundwork checks passed, ${failed} failed`);
