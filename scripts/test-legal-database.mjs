// Local PGlite checks for the Legal workspace (migrations *_legal_foundations.sql and
// *_legal_functions.sql, docs/legal.md), on top of the shared groundwork. The scenario ids
// L01-L16 cover the acceptance scenarios of the build plan's Legal tab: versions and
// clearance, signed copies, what a requester sees, restricted matters, standard terms, intake
// from Procurement, Property Management and HR, holds to Finance, duties and the switch.
// Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-legal-database.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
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

// What the real chain has and this test database does not (as the groundwork checks do): the
// file field types file_links reads, hand-made document links, read rules on files, the
// files' confidentiality label, and Property Management's per-row file rule (a stand-in that
// says who sees which management agreement).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'internal', ADD COLUMN document_type text,
    ADD COLUMN IF NOT EXISTS folder_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated
    USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  CREATE POLICY test_live_only ON public.files AS RESTRICTIVE FOR SELECT TO authenticated USING (status = 'active');
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
await load('_property_management_foundations.sql');
// Every groundwork migration, in order, whatever later ones are added.
for (const name of readdirSync('supabase/migrations').filter((n) => /_shared_groundwork[a-z0-9_]*\.sql$/.test(n)).sort()) {
  await load(name.slice(name.indexOf('_')));
}
await db.exec(`
  CREATE TABLE public.test_pm_visible(user_id uuid, agreement_id uuid);
  CREATE FUNCTION app_private.pm_entity_visible(p_entity text, p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, public, app_private AS
    $$ SELECT p_entity = 'agreement' AND EXISTS (SELECT 1 FROM public.test_pm_visible v WHERE v.user_id = app_private.app_user_id() AND v.agreement_id = p_id) $$;
`);
// Keys the other workspaces' own migrations will add; here only so their people can hold them.
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
// Every Legal migration, in order (foundations, functions, then the corrections).
for (const name of readdirSync('supabase/migrations').filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)).sort()) {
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
const code = (e) => String(e.message).split(':')[0];
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return code(e); }
};
/** As the function owner with the person signed in, the way a workspace's checked function runs. */
const sqlAs = async (user, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};
const sqlRefusal = async (user, sql, args = []) => {
  try { await sqlAs(user, sql, args); return null; } catch (e) { return code(e); }
};
const browserRefusal = async (user, sql, args = []) => {
  await as(user);
  try { await db.query(sql, args.map(value)); return null; } catch (e) { return String(e.message); } finally { await reset(); }
};
/** Would this person's own SELECT on files find the file? */
const opens = async (user, file) => (await sqlAs(user, 'select app_private.file_visible_now($1) v', [file]))[0].v;
const sha = () => randomBytes(32).toString('hex');
const today = await scalar(`select app_private.gw_today()::text`);
const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
let keyNo = 0;
const key = (label) => `test-${label}-${String(++keyNo).padStart(4, '0')}`;

// ---------------------------------------------------------------- people
const U = {
  member: uuid(401), member2: uuid(402), reviewer: uuid(403), reviewer2: uuid(404), lead: uuid(405), lead2: uuid(406),
  signatory: uuid(407), signatory2: uuid(408), leadSigner: uuid(409), outsider: uuid(410), pmAgent: uuid(411), pmViewer: uuid(412),
  pmOther: uuid(413), buyer: uuid(414), hrCase: uuid(415),
};
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const member = async (kind, user, status = 'active') => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, $3)
  on conflict (workspace_id, user_id) do update set status = excluded.status returning id`, [await ws(kind), user, status]);
/** Gives people a role the migrations seeded. */
const joinRole = async (kind, roleKey, users) => {
  const role = await scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws(kind), roleKey]);
  assert.ok(role, `${kind} role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [await member(kind, u), role]);
};
/** A role made here for another workspace's people. */
const giveRole = async (kind, roleKey, keys, users) => {
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
    values ($1, $2, $2, $2, 'test', 50) returning id`, [await ws(kind), roleKey]);
  for (const k of keys) await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [role, k, 'all']);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [await member(kind, u), role]);
};
await joinRole('legal', 'legal_reviewer', [U.reviewer, U.reviewer2]);
await joinRole('legal', 'legal_lead', [U.lead, U.lead2, U.leadSigner]);
await joinRole('legal', 'signatory', [U.signatory, U.signatory2, U.leadSigner]);
await member('legal', U.outsider, 'removed');
await giveRole('property', 'test_pm_agent', ['pm.agreements.manage', 'pm.agreements.view'], [U.pmAgent]);
await giveRole('property', 'test_pm_viewer', ['pm.agreements.view'], [U.pmViewer, U.pmOther]);
await giveRole('procurement', 'test_buyer', ['procurement.orders.view', 'procurement.orders.issue'], [U.buyer]);
await giveRole('hr', 'test_hr', ['hr.cases.manage'], [U.hrCase]);

// Files: each person's own uploads, plus one they cannot open.
const files = {};
const LEGAL_PEOPLE = new Set([U.member, U.member2, U.reviewer, U.reviewer2, U.lead, U.lead2, U.signatory, U.signatory2, U.leadSigner]);
/** A file as uploadFile leaves it; Legal's upload form then marks it as uploaded for Legal (R16-B-3). */
const upload = async (by, name, forLegal = LEGAL_PEOPLE.has(by)) => {
  const id = uuid(9000 + Object.keys(files).length + 1);
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name) values ($1, $2, 'active', $3)`, [id, by, name]);
  files[name] = id;
  if (forLegal) assert.equal(await call(by, 'app_legal_upload_mark', id), true, `${name} is marked as uploaded for Legal`);
  return id;
};
const party = uuid(6001);
await db.query(`insert into app_parties(id, kind, name_ar, name_en, cr_number, status) values ($1, 'company', 'شركة التوريد الأولى', 'First Supply Co', '1010999888', 'active')`, [party]);

// ---------------------------------------------------------------- the workspace
await check('L01 Legal has its keys, three working roles, a Manager holding every key and a Member who may ask', async () => {
  const keys = (await q(`select key from app_permission_catalog where workspace_kind = 'legal' order by sort`)).map((r) => r.key);
  assert.equal(keys.length, 18);
  for (const k of ['legal.requests.create', 'legal.requests.view', 'legal.triage', 'legal.agreements.view', 'legal.review', 'legal.clear',
    'legal.standard_terms.approve', 'legal.execution.decide', 'legal.evidence.verify', 'legal.obligations.view', 'legal.obligations.manage',
    'legal.matters.manage', 'legal.history.view', 'legal.settings']) assert.ok(keys.includes(k), k);
  const labels = await q(`select label_en, label_ar from app_permission_catalog where workspace_kind = 'legal'`);
  assert.ok(labels.every((l) => l.label_en && /[؀-ۿ]/.test(l.label_ar)), 'Arabic and English labels');
  const held = async (role) => (await q(`select rp.permission_key k, rp.scope from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    join app_workspaces w on w.id = r.workspace_id where w.kind = 'legal' and r.key = $1 and rp.permission_key like 'legal.%' order by 1`, [role]));
  assert.equal((await held('manager')).length, 18, 'the Manager holds every Legal key');
  assert.deepEqual((await held('member')).map((r) => `${r.k}:${r.scope}`), ['legal.requests.create:all', 'legal.requests.view:own', 'legal.today.view:all']);
  assert.ok(!(await held('legal_reviewer')).some((r) => ['legal.clear', 'legal.execution.decide'].includes(r.k)), 'a reviewer neither clears nor signs');
  assert.ok(!(await held('legal_lead')).some((r) => r.k === 'legal.execution.decide'), 'a lead does not sign unless also a signatory');
  assert.ok(!(await held('signatory')).some((r) => r.k === 'legal.clear'), 'a signatory does not clear');
  assert.equal(await scalar(`select app_private.handoff_receiver_live('proc_legal')`), true, 'Legal is set up: handoffs to it are answered in the app');
});

// ---------------------------------------------------------------- requests
const R = {};
await check('L02 anyone asks Legal; a retry returns the same request; nobody else sees it; someone outside Legal cannot ask', async () => {
  const k = key('ask');
  const first = await call(U.member, 'app_legal_request_submit', { subject: 'Lease clause', question: 'Can we end the lease early?' }, k);
  const again = await call(U.member, 'app_legal_request_submit', { subject: 'Lease clause', question: 'Can we end the lease early?' }, k);
  assert.equal(first.id, again.id);
  assert.equal(again.repeated, true);
  assert.match(first.number, /^LR-\d{4}$/);
  assert.equal(await refusal(U.outsider, 'app_legal_request_submit', { subject: 'X y z', question: 'Anything?' }, key('out')), 'permission_required');
  assert.equal(await refusal(U.member2, 'app_legal_request_get', first.id), 'not_found', 'another member does not see it');
  const mine = await call(U.member, 'app_legal_requests_list', null, null, null, 50);
  assert.deepEqual(mine.requests.map((r) => r.id), [first.id]);
  assert.equal((await call(U.member2, 'app_legal_requests_list', null, null, null, 50)).requests.length, 0);
  assert.equal(await refusal(U.member, 'app_legal_request_submit', { subject: 'Hi', question: 'Short' }, key('short')), 'subject_required');
  R.ask = first.id;
});

await check('L03 a requester sees only what Legal released: no private notes, no other people\'s files (scenario 3)', async () => {
  let r = await call(U.lead, 'app_legal_request_get', R.ask);
  assert.equal(r.staff, true);
  r = await call(U.lead, 'app_legal_request_act', R.ask, r.version, 'assign', { reviewer_id: U.reviewer });
  assert.equal(r.status, 'in_review');
  assert.equal(await refusal(U.lead, 'app_legal_request_act', R.ask, r.version, 'assign', { reviewer_id: U.member2 }), 'reviewer_invalid');
  r = await call(U.reviewer, 'app_legal_request_act', R.ask, r.version, 'ask_info', { question: 'Which lease and which unit?' });
  assert.equal(r.status, 'needs_info');
  assert.equal(await refusal(U.reviewer, 'app_legal_request_act', R.ask, r.version, 'reply', { reply: 'x' }), 'permission_required');
  r = await call(U.member, 'app_legal_request_act', R.ask, r.version, 'reply', { reply: 'Lease L-7, unit 12' });
  assert.equal(r.status, 'in_review');
  await call(U.reviewer, 'app_legal_note_add', 'request', R.ask, 'Private: the early-exit clause favours the tenant.');
  const mine = await upload(U.member, 'member-lease.pdf');
  const theirs = await upload(U.reviewer, 'reviewer-memo.pdf');
  await call(U.member, 'app_legal_file_attach', 'request', R.ask, mine, null, null);
  await call(U.reviewer, 'app_legal_file_attach', 'request', R.ask, theirs, null, null);
  r = await call(U.reviewer, 'app_legal_request_get', R.ask);
  r = await call(U.reviewer, 'app_legal_request_act', R.ask, r.version, 'release', { summary: 'You may end it with 60 days notice.' });
  const seen = await call(U.member, 'app_legal_request_get', R.ask);
  assert.equal(seen.staff, false);
  assert.equal(seen.summary, 'You may end it with 60 days notice.');
  assert.equal(seen.notes ?? null, null, 'no private notes');
  assert.equal(seen.history ?? null, null, 'no Legal history');
  assert.deepEqual(seen.files.map((f) => f.file_id), [mine], 'only the file they added');
  assert.equal(await opens(U.member, theirs), false, 'the reviewer\'s file does not open for the requester');
  assert.equal(await opens(U.lead, mine), true, 'Legal staff open the requester\'s file');
  assert.equal(await scalar(`select confidentiality from files where id = $1`, [theirs]), 'restricted', 'Legal uploads are named');
  assert.equal(await scalar(`select app_private.file_kept_by($1)`, [theirs]), 'legal', 'and kept: they never travel through another workspace\'s handoff');
  const staff = await call(U.lead, 'app_legal_request_get', R.ask);
  assert.equal(staff.notes.length, 1);
});

// ---------------------------------------------------------------- agreements
const A = {};
const detail = (user, id) => call(user, 'app_legal_agreement_get', id);
const addVersion = async (user, id, fields) => {
  const d = await detail(user, id);
  return call(user, 'app_legal_version_add', id, d.version, fields);
};
const clear = async (user, id, decision, extra = {}) => {
  const d = await detail(user, id);
  return call(user, 'app_legal_clear', id, d.version, d.pack_sha256, decision, extra.conditions ?? null, extra.notes ?? null);
};
const link = async (user, id, fields) => {
  const d = await detail(user, id);
  return call(user, 'app_legal_decision_link_add', id, d.version, fields);
};
const decide = async (user, id, decision, reason = null) => {
  const d = await detail(user, id);
  return call(user, 'app_legal_execution_decide', id, d.version, d.pack_sha256, decision, reason);
};
const decideRefusal = async (user, id, decision = 'accepted') => {
  try { await decide(user, id, decision); return null; } catch (e) { return code(e); }
};
const manual = (kind, who = 'CFO') => ({ kind, source: 'manual', decided_by_name: who, decided_on: today, note: `${kind} approved by email` });

await check('L04 clear v2, upload v3 with a new price: signing waits until v3 is cleared and Finance decides again; v2\'s history stays (scenario 1)', async () => {
  const created = await call(U.reviewer, 'app_legal_agreement_save', null, null,
    { title: 'Facility services agreement', kind: 'service', party_id: party, request_id: R.ask }, key('agr'));
  A.main = created.id;
  assert.equal(created.status, 'draft');
  assert.equal(created.reviewer.id, U.reviewer);
  const v1 = await upload(U.reviewer, 'services-v1.pdf');
  await addVersion(U.reviewer, A.main, { file_id: v1, sha256: sha(), amounts: { before_vat: '1000.00', vat_rate: '15.00', vat: '150.00', total: '1150.00' } });
  const v2 = await upload(U.reviewer, 'services-v2.pdf');
  const red = await upload(U.reviewer, 'services-v2-redline.pdf');
  let d = await addVersion(U.reviewer, A.main, { file_id: v2, sha256: sha(), redline_file_id: red, amounts: { before_vat: '1000.00', vat_rate: '15.00', vat: '150.00', total: '1150.00' } });
  assert.equal(d.versions[0].version_no, 2);
  assert.equal(d.versions[0].base_version_no, 1, 'the redline is against v1');
  assert.equal(await refusal(U.reviewer, 'app_legal_version_add', A.main, d.version, { file_id: v2, sha256: sha(), amounts: { before_vat: '10', vat_rate: '15', vat: '1', total: '12' } }), 'amounts_invalid');
  d = await call(U.reviewer, 'app_legal_issue_save', A.main, d.version, null, { clause: '7.2', issue: 'Uncapped liability', severity: 'high' });
  assert.equal(await refusal(U.reviewer, 'app_legal_clear', A.main, d.version, d.pack_sha256, 'cleared', null, null), 'permission_required', 'a reviewer does not clear');
  try { await clear(U.lead, A.main, 'cleared'); assert.fail('should refuse'); } catch (e) { assert.equal(code(e), 'issues_open'); }
  const issue = d.issues[0];
  d = await call(U.reviewer, 'app_legal_issue_save', A.main, d.version, issue.id, { status: 'resolved', resolution: 'Capped at the fee', severity: 'high' });
  assert.equal(await refusal(U.lead, 'app_legal_clear', A.main, d.version, sha(), 'cleared', null, null), 'pack_changed', 'the clearer must name the pack they saw');
  d = await clear(U.lead, A.main, 'cleared');
  assert.equal(d.status, 'cleared');
  assert.equal(d.badges.legal.version_no, 2);
  assert.equal(await decideRefusal(U.signatory, A.main), 'decisions_missing');
  await link(U.reviewer, A.main, manual('business', 'Projects director'));
  d = await link(U.reviewer, A.main, manual('finance'));
  assert.equal(d.badges.finance.version_no, 2);
  assert.equal(d.can.decide, false, 'not for a reviewer');
  assert.equal((await detail(U.signatory, A.main)).can.decide, true, 'the signatory may decide on v2');
  assert.ok((await call(U.signatory, 'app_legal_today')).to_sign.some((x) => x.id === A.main), 'and finds it on Today');

  const v3 = await upload(U.reviewer, 'services-v3.pdf');
  d = await addVersion(U.reviewer, A.main, { file_id: v3, sha256: sha(), amounts: { before_vat: '1200.00', vat_rate: '15.00', vat: '180.00', total: '1380.00' } });
  assert.equal(d.status, 'in_review', 'a new version voids the clearance for signing');
  assert.equal(await decideRefusal(U.signatory, A.main), 'not_cleared');
  d = await clear(U.lead, A.main, 'cleared');
  assert.equal(d.badges.finance, null, 'Finance has not decided on v3');
  assert.equal(await decideRefusal(U.signatory, A.main), 'decisions_missing');
  await link(U.reviewer, A.main, manual('business', 'Projects director'));
  d = await link(U.reviewer, A.main, manual('finance'));
  d = await decide(U.signatory, A.main, 'accepted');
  assert.equal(d.status, 'executed');
  const history = await detail(U.lead, A.main);
  assert.deepEqual(history.clearances.map((c) => c.version_no), [3, 2], 'v2\'s clearance is kept, superseded');
  assert.ok(history.clearances[1].superseded_at);
  assert.equal(history.links.filter((l) => l.version_no === 2).length, 2, 'v2\'s decisions are kept');
  assert.equal(history.versions.length, 3);
  assert.ok(history.history.some((h) => h.action === 'version_added'), 'the change history');
  assert.equal(await sqlRefusal(null, `update app_legal_clearances set notes = 'x' where agreement_id = $1`, [A.main]), 'legal_record_locked');
  await assert.rejects(db.query(`update app_legal_versions set note = 'x' where agreement_id = $1`, [A.main]), /append_only/);
});

await check('L05 nobody signs what they cleared or a decision they recorded by hand; a refusal needs a reason', async () => {
  const created = await call(U.leadSigner, 'app_legal_agreement_save', null, null, { title: 'Consultancy letter', kind: 'service', counterparty: 'A consultant' }, key('agr'));
  A.self = created.id;
  await addVersion(U.leadSigner, A.self, { file_id: await upload(U.leadSigner, 'consult-v1.pdf'), sha256: sha() });
  await clear(U.leadSigner, A.self, 'cleared_with_conditions', { conditions: 'Only for the current project' });
  await link(U.lead2, A.self, manual('business'));
  await link(U.lead2, A.self, manual('finance'));
  assert.equal((await detail(U.leadSigner, A.self)).can.decide_blocked, 'own_clearance');
  assert.equal(await decideRefusal(U.leadSigner, A.self), 'own_clearance', 'whoever cleared it does not sign it');
  assert.equal(await refusal(U.signatory, 'app_legal_decision_link_add', A.self, (await detail(U.signatory, A.self)).version, manual('business')),
    'permission_required', 'a signatory does not record the decisions it signs on');
  await clear(U.lead, A.self, 'cleared_with_conditions', { conditions: 'Only for the current project' });
  await link(U.leadSigner, A.self, manual('business', 'Board'));
  assert.equal((await detail(U.leadSigner, A.self)).can.decide_blocked, 'evidence_by_self');
  assert.equal(await decideRefusal(U.leadSigner, A.self), 'evidence_by_self', 'nor whoever recorded one of its decisions by hand');
  assert.equal(await decideRefusal(U.signatory2, A.self, 'refused'), 'reason_required');
  const d = await decide(U.signatory2, A.self, 'refused', 'The fee is outside the budget');
  assert.equal(d.status, 'refused');
});

await check('L06 a partial signed copy waits; the full copy is verified by a second person and locked; a correction adds a copy (scenario 2)', async () => {
  const partial = await upload(U.reviewer, 'signed-partial.pdf');
  let d = await detail(U.reviewer, A.main);
  d = await call(U.reviewer, 'app_legal_signed_copy_add', A.main, d.version, { file_id: partial, sha256: sha(), note: 'Scan from the site office' });
  const waiting = d.signed_copies[0];
  assert.equal(waiting.status, 'reconciliation');
  assert.equal(d.status, 'executed', 'still waiting for a verified copy');
  assert.equal(await refusal(U.reviewer, 'app_legal_signed_copy_check', waiting.id, waiting.version, 'verify', { complete: true, signatures: true, matches_version: true }, null), 'permission_required');
  assert.equal(await refusal(U.lead, 'app_legal_signed_copy_check', waiting.id, waiting.version, 'verify', { complete: false, signatures: true, matches_version: true }, null), 'signed_copy_incomplete');
  d = await call(U.lead, 'app_legal_signed_copy_check', waiting.id, waiting.version, 'incomplete', { complete: false, signatures: true, matches_version: true }, 'Page 4 is missing');
  assert.equal(d.signed_copies[0].status, 'reconciliation', 'it waits in reconciliation');
  const full = await upload(U.lead2, 'signed-full.pdf');
  d = await call(U.lead2, 'app_legal_signed_copy_add', A.main, d.version, { file_id: full, sha256: sha() });
  const fullCopy = d.signed_copies.find((s) => s.file_id === full);
  assert.equal(await refusal(U.lead2, 'app_legal_signed_copy_check', fullCopy.id, fullCopy.version, 'verify', { complete: true, signatures: true, matches_version: true }, null), 'copy_by_uploader');
  d = await call(U.lead, 'app_legal_signed_copy_check', fullCopy.id, fullCopy.version, 'verify', { complete: true, signatures: true, matches_version: true }, 'All 12 pages, both signatures');
  assert.equal(d.status, 'signed');
  assert.equal(d.signed_copies.find((s) => s.id === waiting.id).status, 'rejected', 'the partial copy is settled');
  const replacement = await upload(U.reviewer, 'signed-replacement.pdf');
  assert.equal(await refusal(U.reviewer, 'app_legal_signed_copy_add', A.main, d.version, { file_id: replacement, sha256: sha() }), 'signed_copy_locked', 'no replace');
  assert.equal(await sqlRefusal(null, `update app_legal_signed_copies set file_id = $2 where id = $1`, [fullCopy.id, replacement]), 'signed_copy_locked');
  assert.equal(await sqlRefusal(null, `delete from app_legal_signed_copies where id = $1`, [fullCopy.id]), 'signed_copy_locked');
  await assert.rejects(db.query(`delete from files where id = $1`, [full]), /foreign key/, 'its file cannot be deleted either');
  assert.equal(await refusal(U.reviewer, 'app_legal_signed_copy_add', A.main, d.version, { file_id: replacement, sha256: sha(), corrects_id: fullCopy.id }), 'reason_required');
  d = await call(U.reviewer, 'app_legal_signed_copy_add', A.main, d.version, { file_id: replacement, sha256: sha(), corrects_id: fullCopy.id, correction_reason: 'The scan was cropped' });
  const correction = d.signed_copies.find((s) => s.file_id === replacement);
  assert.equal(correction.status, 'reconciliation');
  assert.equal(correction.corrects_id, fullCopy.id);
  assert.equal(d.status, 'signed', 'the verified copy still stands');
  assert.equal(await opens(U.signatory, full), true, 'who sees the agreement opens its signed copy');
  assert.equal(await opens(U.member, full), false);
});

await check('L07 a change of party or annex after signing returns the agreement to review', async () => {
  const created = await call(U.lead, 'app_legal_agreement_save', null, null, { title: 'Supply framework', kind: 'supplier_agreement', party_id: party }, key('agr'));
  A.annex = created.id;
  await addVersion(U.lead, A.annex, { file_id: await upload(U.lead, 'frame-v1.pdf'), sha256: sha() });
  await clear(U.lead, A.annex, 'cleared');
  await link(U.lead2, A.annex, manual('business'));
  await link(U.lead2, A.annex, manual('finance'));
  let d = await decide(U.signatory, A.annex, 'accepted');
  assert.equal(d.status, 'executed');
  d = await call(U.lead, 'app_legal_annex_set', A.annex, d.version, await upload(U.lead, 'frame-annex.pdf'), sha(), false);
  assert.equal(d.status, 'in_review');
  assert.ok(d.executions[0].voided_at, 'the signatory\'s decision on the old pack is voided');
  await clear(U.lead, A.annex, 'cleared');
  d = await decide(U.signatory, A.annex, 'accepted');
  d = await call(U.lead, 'app_legal_agreement_save', A.annex, d.version, { counterparty: 'A different trading name' }, null);
  assert.equal(d.status, 'in_review', 'a change of the other side, too');
});

await check('L08 an own-scope reviewer sees only the agreements they review or own', async () => {
  const list = await call(U.reviewer2, 'app_legal_agreements_list', null, null, 50);
  assert.equal(list.agreements.length, 0);
  assert.equal(await refusal(U.reviewer2, 'app_legal_agreement_get', A.main), 'not_found');
  assert.ok((await call(U.reviewer, 'app_legal_agreements_list', null, null, 50)).agreements.some((a) => a.id === A.main));
  assert.equal(await refusal(U.member, 'app_legal_agreements_list', null, null, 50), 'permission_required', 'a member sees no agreements');
});

// ---------------------------------------------------------------- restricted matters
await check('L09 a restricted matter opens only to its named people; guessing its id or its file\'s id opens nothing (scenario 3)', async () => {
  const project = await scalar(`insert into records(model_id, data) values ((select id from models limit 1), '{"name":"Tower"}') returning id`).catch(() => null);
  const m = await call(U.lead, 'app_legal_matter_save', null, null, { title: 'Contractor dispute', kind: 'dispute', summary: 'Delay claim', party_id: party, project_id: project }, key('mat'));
  assert.equal(m.my_role, 'lead');
  let d = await call(U.lead, 'app_legal_matter_person_set', m.id, m.version, U.reviewer, 'member', false);
  const f = await upload(U.lead, 'dispute-evidence.pdf');
  await call(U.lead, 'app_legal_file_attach', 'matter', m.id, f, null, null);
  await call(U.lead, 'app_legal_note_add', 'matter', m.id, 'Privileged: strategy');
  assert.equal(await refusal(U.lead2, 'app_legal_matter_get', m.id), 'not_found', 'a lead who is not named, holding matters.manage');
  assert.equal(await refusal(U.member, 'app_legal_matter_get', m.id), 'not_found');
  assert.equal((await call(U.lead2, 'app_legal_matters_list')).matters.length, 0);
  assert.equal(await opens(U.lead2, f), false, 'its file does not open for someone not named');
  assert.equal(await opens(U.reviewer, f), true, 'a named person opens it');
  assert.equal((await call(U.reviewer, 'app_legal_matter_get', m.id)).notes.length, 1);
  assert.equal((await call(PEOPLE.owner, 'app_legal_matter_get', m.id)).owners_can_open, true, 'system owners open everything, and the screen says so');
  assert.equal(await refusal(U.reviewer, 'app_legal_matter_person_set', m.id, d.version, U.member2, 'member', false), 'permission_required', 'a member of the matter does not choose its people');
  assert.equal(await refusal(U.lead, 'app_legal_matter_person_set', m.id, d.version, U.lead, null, true), 'last_lead');
  assert.equal(await refusal(U.lead, 'app_legal_obligation_save', null, null, { title: 'Answer the claim', owner_id: U.lead2, due_on: today, matter_id: m.id }, key('mduty')),
    'owner_not_on_matter', 'the duty of a matter stays with its named people');
  const duty = await call(U.lead, 'app_legal_obligation_save', null, null, { title: 'Answer the claim', owner_id: U.reviewer, due_on: today, matter_id: m.id }, key('mduty'));
  assert.equal(duty.matter.id, m.id);
  d = await call(U.lead, 'app_legal_matter_person_set', m.id, d.version, U.reviewer, null, true);
  assert.equal(await refusal(U.reviewer, 'app_legal_matter_get', m.id), 'not_found', 'taken off, they lose it');
  assert.equal(await opens(U.reviewer, f), false);
});

// ---------------------------------------------------------------- standard terms
await check('L10 standard purchase terms: four eyes, one current version for Procurement\'s exemption, retiring leaves none (scenario 4)', async () => {
  assert.equal(await scalar(`select app_private.legal_standard_terms_current()`), null, 'none until approved');
  const fingerprint = sha();
  const t1 = await call(U.lead, 'app_legal_standard_terms_add', { title: 'Purchase terms 2026', file_id: await upload(U.lead, 'terms-v1.pdf'), sha256: fingerprint }, key('terms'));
  assert.equal(await refusal(U.lead, 'app_legal_standard_terms_decide', t1.id, 'approve', null), 'own_draft');
  assert.equal(await refusal(U.reviewer, 'app_legal_standard_terms_decide', t1.id, 'approve', null), 'permission_required');
  await call(U.lead2, 'app_legal_standard_terms_decide', t1.id, 'approve', null);
  let current = await scalar(`select app_private.legal_standard_terms_current()`);
  assert.deepEqual([current.id, current.version, current.sha256], [t1.id, 1, fingerprint]);
  assert.ok(current.approved_at);
  const t2 = await call(U.lead2, 'app_legal_standard_terms_add', { title: 'Purchase terms 2026 rev', file_id: await upload(U.lead2, 'terms-v2.pdf'), sha256: sha() }, key('terms'));
  await call(U.lead, 'app_legal_standard_terms_decide', t2.id, 'approve', null);
  current = await scalar(`select app_private.legal_standard_terms_current()`);
  assert.equal(current.version, 2);
  const list = await call(U.reviewer, 'app_legal_standard_terms_list');
  assert.deepEqual(list.terms.map((t) => t.status), ['approved', 'retired']);
  assert.equal(await sqlRefusal(null, `update app_legal_standard_terms set sha256 = $2 where id = $1`, [t2.id, sha()]), 'legal_record_locked');
  await call(U.lead, 'app_legal_standard_terms_decide', t2.id, 'retire', 'Under revision');
  assert.equal(await scalar(`select app_private.legal_standard_terms_current()`), null, 'retired: every order goes to Legal');
  assert.equal(await opens(U.reviewer, list.terms[0].file_id), true, 'holders of the terms key open them');
  assert.equal(await opens(U.member, list.terms[0].file_id), false);
});

// ---------------------------------------------------------------- intake
const ORDER = uuid(7101);
await check('L11 Procurement sends an order for review: one request per handoff, the clearance answers it for that order version', async () => {
  const terms = await upload(U.buyer, 'po-terms.pdf');
  const open = async (version, total) => (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_legal', 'app_proc_orders', $1, $2, $3)).id`,
    [ORDER, version, { order_id: ORDER, version, supplier_party_id: party, total, terms_file_id: terms, order_number: 'PO-0007' }]))[0].id;
  const h3 = await open(3, '11500.00');
  assert.equal(await refusal(U.reviewer, 'app_handoff_get', h3), 'not_found', 'D-6: a reviewer at own scope does not see a new incoming handoff');
  const seen = await call(U.lead, 'app_handoff_get', h3);
  assert.equal(seen.receiver_on, true);
  assert.equal(seen.can.answer, true);
  assert.equal(await refusal(U.buyer, 'app_handoff_record_evidence', h3, today, 'Approved by email', null), 'receiver_on', 'Legal answers it in the app');
  assert.equal(await refusal(U.reviewer, 'app_legal_intake', h3), 'permission_required', 'taking on is triage\'s');
  const r = await call(U.lead, 'app_legal_intake', h3);
  assert.equal((await call(U.lead, 'app_legal_intake', h3)).id, r.id, 'a retry returns the same request');
  assert.equal(r.requester.id, U.buyer);
  assert.equal(r.origin.version, 3);
  const a = await detail(U.lead, r.agreement_id);
  assert.equal(a.kind, 'order_terms');
  assert.equal(a.execution_required, false, 'order terms are cleared, not signed here');
  assert.equal(a.party.id, party);
  assert.equal((await call(U.lead, 'app_handoff_get', h3)).status, 'accepted');
  assert.equal(await opens(U.lead, terms), true, 'Legal opens the terms the sender put in the handoff');
  assert.equal(await opens(U.member, terms), false);
  assert.equal(await scalar(`select app_private.file_kept_by($1)`, [terms]), null, 'a file Procurement sent stays Procurement\'s');
  let req = await call(U.lead, 'app_legal_request_get', r.id);
  req = await call(U.lead, 'app_legal_request_act', r.id, req.version, 'assign', { reviewer_id: U.reviewer });
  await addVersion(U.reviewer, a.id, { file_id: terms, sha256: sha(), note: 'As sent by Procurement' });
  let d = await clear(U.lead, a.id, 'cleared_with_conditions', { conditions: 'Delivery penalties apply' });
  const answered = await call(U.buyer, 'app_handoff_get', h3);
  assert.equal(answered.status, 'answered');
  assert.equal(answered.outcome, 'cleared_with_conditions');
  assert.equal(answered.answer.version, 3, 'the clearance is for order version 3');
  assert.equal(answered.answer.clearance_id, d.badges.legal.id);
  assert.equal(answered.answer.conditions, 'Delivery penalties apply');
  const buyerView = await call(U.buyer, 'app_legal_request_get', r.id);
  assert.equal(buyerView.status, 'answered');
  assert.equal(buyerView.decision.decision, 'cleared_with_conditions', 'the sender reads the released decision');
  assert.equal(buyerView.notes ?? null, null);

  const h4 = await open(4, '12000.00');
  const joined = await call(U.lead, 'app_legal_intake', h4);
  assert.equal(joined.id, r.id, 'a newer order version joins the same request');
  assert.equal(joined.joined, true);
  d = await detail(U.lead, a.id);
  assert.equal(d.status, 'in_review', 'the clearance was for version 3');
  assert.equal((await call(U.buyer, 'app_handoff_get', h3)).status, 'answered', 'version 3\'s answer stays');
  d = await clear(U.lead, a.id, 'changes_required', { notes: 'Remove the exclusivity clause' });
  const h4done = await call(U.buyer, 'app_handoff_get', h4);
  assert.equal(h4done.outcome, 'changes_required');
  assert.equal(h4done.answer.notes, 'Remove the exclusivity clause');
  assert.equal(h4done.answer.version, 4);
});

const PMA = uuid(7201);
const PM = {};
await check('L12 a Property Management agreement is signed: one signed copy, opened from Property Management as a link (scenario 5)', async () => {
  const h = (await sqlAs(U.pmAgent, `select (app_private.handoff_open('pm_agreement_review', 'app_pm_agreements', $1, 1, $2)).id`,
    [PMA, { agreement_id: PMA, number: 'MA-0012', version: 1 }]))[0].id;
  const r = await call(U.lead, 'app_legal_intake', h);
  const a = await detail(U.lead, r.agreement_id);
  PM.agreement = a.id; PM.handoff = h;
  assert.equal(a.kind, 'management_agreement');
  assert.equal(a.execution_required, true);
  const versionFile = await upload(U.lead, 'ma-0012.pdf');
  await addVersion(U.lead, a.id, { file_id: versionFile, sha256: sha() });
  await clear(U.lead, a.id, 'cleared');
  assert.equal((await call(U.pmAgent, 'app_handoff_get', h)).outcome, 'cleared');
  await link(U.lead, a.id, manual('business', 'Owner'));
  await link(U.lead, a.id, manual('finance'));
  await decide(U.signatory, a.id, 'accepted');
  const signedFile = await upload(U.lead2, 'ma-0012-signed.pdf');
  let d = await detail(U.lead2, a.id);
  d = await call(U.lead2, 'app_legal_signed_copy_add', a.id, d.version, { file_id: signedFile, sha256: sha() });
  await db.query(`insert into test_pm_visible(user_id, agreement_id) values ($1, $2)`, [U.pmViewer, PMA]);
  assert.equal(await opens(U.pmViewer, signedFile), false, 'not before it is verified');
  const copy = d.signed_copies[0];
  d = await call(U.lead, 'app_legal_signed_copy_check', copy.id, copy.version, 'verify', { complete: true, signatures: true, matches_version: true }, null);
  assert.equal(d.status, 'signed');
  const answer = (await call(U.pmAgent, 'app_handoff_get', h)).answer;
  assert.equal(answer.signed_copy.file_id, signedFile, 'Property Management gets the signed copy\'s link');
  assert.equal(await scalar(`select count(*)::int from app_legal_signed_copies where agreement_id = $1 and status = 'verified'`, [a.id]), 1);
  assert.equal(await opens(U.pmViewer, signedFile), true, 'who sees that agreement in Property Management opens it');
  assert.equal(await opens(U.pmViewer, versionFile), false, 'but not Legal\'s working versions');
  assert.equal(await opens(U.pmOther, signedFile), false, 'nor someone who does not see that agreement');
});

await check('L13 an HR terms review: the reviewer may open the terms during the review and not after (scenario 6)', async () => {
  const h = (await sqlAs(U.hrCase, `select (app_private.handoff_open('hr_terms_review', 'app_hr_terms', $1, 2, $2)).id`,
    [uuid(7301), { case_id: uuid(7302), terms_id: uuid(7301), terms_version: 2 }]))[0].id;
  const r = await call(U.lead, 'app_legal_intake', h);
  const reviews = async (user) => (await sqlAs(user, 'select app_private.legal_reviews_handoff($1) v', [h]))[0].v;
  assert.equal(await reviews(U.reviewer), false, 'not before it is assigned to them');
  let req = await call(U.lead, 'app_legal_request_get', r.id);
  await call(U.lead, 'app_legal_request_act', r.id, req.version, 'assign', { reviewer_id: U.reviewer });
  assert.equal(await reviews(U.reviewer), true, 'the assigned reviewer, while it is open');
  assert.equal(await reviews(U.reviewer2), false);
  assert.equal(await reviews(U.member), false);
  const a = await detail(U.lead, r.agreement_id);
  assert.equal(a.kind, 'employment_terms');
  await addVersion(U.reviewer, a.id, { file_id: await upload(U.reviewer, 'terms-copy.pdf'), sha256: sha() });
  await clear(U.lead, a.id, 'cleared');
  assert.equal((await call(U.hrCase, 'app_handoff_get', h)).outcome, 'cleared');
  assert.equal(await reviews(U.reviewer), false, 'once answered, the review is over');
  assert.deepEqual(Object.keys((await call(U.hrCase, 'app_handoff_get', h)).payload).sort(), ['case_id', 'terms_id', 'terms_version'], 'no terms text travels');
});

// ---------------------------------------------------------------- holds
await check('L14 a legal hold goes to Finance; lifting it is a new version; with Finance not set up a colleague records evidence', async () => {
  assert.equal(await refusal(U.reviewer, 'app_legal_hold_place', { party_id: party, reason: 'Delivery dispute' }, key('hold')), 'permission_required');
  const k = key('hold');
  const hold = await call(U.lead, 'app_legal_hold_place', { party_id: party, reason: 'Delivery dispute under review' }, k);
  assert.equal((await call(U.lead, 'app_legal_hold_place', { party_id: party, reason: 'Delivery dispute under review' }, k)).id, hold.id);
  assert.equal(await refusal(U.lead, 'app_legal_hold_place', { party_id: party, reason: 'Again' }, key('hold')), 'hold_exists');
  assert.deepEqual(hold.handoff.payload, { party_id: party, reason: 'Delivery dispute under review', state: 'on' });
  assert.equal(hold.handoff.receiver_on, false, 'Finance has not shipped its keys yet');
  assert.equal(await refusal(U.lead, 'app_handoff_record_evidence', hold.handoff.id, today, 'Finance paused payments', null), 'evidence_by_sender');
  const ev = await call(U.lead2, 'app_handoff_record_evidence', hold.handoff.id, today, 'Finance confirmed the payment block by email', null);
  assert.equal(ev.answered_mode, 'manual');
  assert.ok((await call(U.lead, 'app_legal_agreements_list', null, null, 50)).agreements.find((a) => a.id === A.annex).on_hold, 'agreements with that party show the hold');
  const lifted = await call(U.lead, 'app_legal_hold_lift', hold.id, hold.version, 'Settled');
  assert.equal(lifted.state, 'lifted');
  assert.equal(lifted.handoff.source_version, 2);
  assert.deepEqual(lifted.handoff.payload, { party_id: party, reason: 'Settled', state: 'lifted' });
  assert.equal((await call(U.lead, 'app_handoff_get', hold.handoff.id)).status, 'answered', 'the first version keeps its answer');
  const onAgreement = await call(U.lead, 'app_legal_hold_place', { agreement_id: A.annex, reason: 'Disputed variation' }, key('hold'));
  assert.deepEqual(onAgreement.handoff.payload, { party_id: party, agreement_id: A.annex, reason: 'Disputed variation', state: 'on' },
    'the hold of an agreement names its other side: Finance holds payments per supplier');
  assert.equal(await refusal(U.lead, 'app_legal_hold_place', { agreement_id: A.self, reason: 'No party on the list' }, key('hold')), 'hold_party_required');
});

await check('L17 a Legal file opens exactly as the person\'s own query on files finds it', async () => {
  const sample = (await q(`select distinct file_id from app_legal_files order by file_id`)).map((r) => r.file_id);
  assert.ok(sample.length > 10);
  for (const user of [U.member, U.reviewer, U.reviewer2, U.lead, U.lead2, U.signatory, U.pmViewer, U.outsider]) {
    for (const file of sample) {
      await as(user);
      let own;
      try { own = (await db.query('select count(*)::int n from files where id = $1', [file])).rows[0].n === 1; } finally { await reset(); }
      assert.equal(await opens(user, file), own, `file_visible_now matches the person's own query (${user} / ${file})`);
    }
  }
});

// ---------------------------------------------------------------- duties
await check('L15 a duty has an owner and a Riyadh deadline; its owner sees it on Today and closes it; only a manager waives', async () => {
  const k = key('duty');
  const o = await call(U.lead, 'app_legal_obligation_save', null, null, { title: 'Renew the performance bond', owner_id: U.member, due_on: shift(today, 3), agreement_id: A.main }, k);
  assert.equal((await call(U.lead, 'app_legal_obligation_save', null, null, { title: 'Renew the performance bond', owner_id: U.member, due_on: shift(today, 3) }, k)).id, o.id);
  assert.equal(o.due_soon, true);
  const t = await call(U.member, 'app_legal_today');
  assert.deepEqual(t.obligations.map((x) => x.id), [o.id], 'the owner is reminded in the app');
  assert.equal(t.obligations[0].agreement, null, 'without seeing the agreement it hangs on');
  assert.equal((await call(U.member2, 'app_legal_today')).obligations.length, 0);
  assert.equal(await refusal(U.member, 'app_legal_obligation_close', o.id, o.version, 'waived', 'Not needed', null), 'permission_required');
  const proof = await upload(U.member, 'bond.pdf');
  const done = await call(U.member, 'app_legal_obligation_close', o.id, o.version, 'done', 'Bond renewed', proof);
  assert.equal(done.status, 'done');
  assert.equal(await opens(U.lead, proof), true, 'who sees the duty opens its evidence');
  const late = await call(U.lead, 'app_legal_obligation_save', null, null, { title: 'File the claim response', owner_id: U.reviewer, due_on: shift(today, -1) }, key('duty'));
  assert.equal(late.overdue, true);
});

// ---------------------------------------------------------------- guards
await check('L16 browsers reach nothing directly; a file one cannot open is refused; with Legal off, nothing changes and handoffs take evidence', async () => {
  const denied = /permission denied/;
  for (const t of ['app_legal_requests', 'app_legal_agreements', 'app_legal_matters', 'app_legal_notes', 'app_legal_files', 'app_legal_log']) {
    assert.match(String(await browserRefusal(U.lead, `select * from ${t}`)), denied, t);
  }
  assert.match(String(await browserRefusal(U.lead, `select app_private.legal_attach('request', $1, $2, 'attachment')`, [R.ask, files['member-lease.pdf']])), denied);
  const foreign = await upload(U.buyer, 'buyer-private.pdf');
  assert.equal(await refusal(U.member, 'app_legal_file_attach', 'request', R.ask, foreign, null, null), 'file_not_yours');
  await assert.rejects(db.query(`delete from app_legal_log`), /append_only/);
  const s = await call(U.lead, 'app_legal_settings_get').catch((e) => e);
  assert.equal(code(s), 'permission_required', 'settings are the Manager\'s');
  assert.equal(await refusal(PEOPLE.owner, 'app_legal_settings_save', {}, false, ' '), 'reason_required');
  await call(PEOPLE.owner, 'app_legal_settings_save', { obligation_notice_days: 7 }, false, 'Legal works outside the app this week');
  assert.equal(await refusal(U.member, 'app_legal_request_submit', { subject: 'Off now', question: 'Anything?' }, key('off')), 'workspace_off');
  const h = (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_legal', 'app_proc_orders', $1, 1, '{"order_id":"x"}')).id`, [uuid(7401)]))[0].id;
  const seen = await call(U.lead, 'app_handoff_get', h);
  assert.equal(seen.receiver_on, false);
  assert.equal(seen.can.answer, false);
  assert.equal(await refusal(U.lead, 'app_legal_intake', h), 'workspace_off');
  const back = await call(PEOPLE.owner, 'app_legal_settings_save', {}, true, null);
  assert.equal(back.enabled, true);
  assert.equal(back.settings.obligation_notice_days, 7);
});

// ---------------------------------------------------------------- corrections from the release reviews (R12)
await check('L18 a signed agreement does not change; a change is an amendment that names it; the sender keeps its signed copy (R12-B-1)', async () => {
  let d = await detail(U.reviewer, A.main);
  assert.equal(d.signed, true);
  assert.equal(d.can.add_version, false);
  assert.equal(d.can.amend, true);
  assert.equal(await refusal(U.reviewer, 'app_legal_version_add', A.main, d.version, { file_id: await upload(U.reviewer, 'after-signing.pdf'), sha256: sha() }), 'agreement_signed');
  assert.equal(await refusal(U.reviewer, 'app_legal_annex_set', A.main, d.version, await upload(U.reviewer, 'late-annex.pdf'), sha(), false), 'agreement_signed');
  assert.equal(await refusal(U.reviewer, 'app_legal_agreement_save', A.main, d.version, { counterparty: 'Someone else' }, null), 'agreement_signed');
  assert.equal(await refusal(U.lead, 'app_legal_agreement_save', A.main, d.version, { cancel_reason: 'No longer needed' }, null), 'agreement_signed');
  assert.equal(await refusal(U.lead, 'app_legal_clear', A.main, d.version, d.pack_sha256, 'changes_required', null, 'Reopen it'), 'agreement_signed');
  assert.equal(await refusal(U.reviewer, 'app_legal_decision_link_add', A.main, d.version, manual('finance')), 'agreement_signed');
  d = await call(U.reviewer, 'app_legal_agreement_save', A.main, d.version, { title: 'Facility services agreement (signed)' }, null);
  assert.equal(d.status, 'signed', 'a new title is not a new pack');
  const amendment = await call(U.reviewer, 'app_legal_agreement_save', null, null, { title: 'Facility services: amendment 1', amends_id: A.main }, key('amend'));
  assert.equal(amendment.amends.id, A.main);
  assert.equal(amendment.party.id, party, 'it starts from the other side of the original');
  assert.ok((await detail(U.reviewer, A.main)).amendments.some((x) => x.id === amendment.id));
  assert.equal(await refusal(U.reviewer, 'app_legal_agreement_save', null, null, { title: 'Amending an unsigned one', amends_id: amendment.id }, key('amend')), 'amends_invalid');
  const h2 = (await sqlAs(U.pmAgent, `select (app_private.handoff_open('pm_agreement_review', 'app_pm_agreements', $1, 2, $2)).id`,
    [PMA, { agreement_id: PMA, number: 'MA-0012', version: 2 }]))[0].id;
  const r2 = await call(U.lead, 'app_legal_intake', h2);
  assert.equal(r2.joined, false, 'a newer version of a signed agreement does not reopen it');
  assert.equal((await detail(U.lead, r2.agreement_id)).amends.id, PM.agreement);
  assert.equal((await detail(U.lead, PM.agreement)).status, 'signed');
  assert.ok((await call(U.pmAgent, 'app_handoff_get', PM.handoff)).answer.signed_copy, 'the first answer keeps its signed copy');
});

const Y = {};
await check('L19 a decision linked from a handoff is about this agreement and never Legal\'s own hold; whoever recorded its evidence does not sign (R12-B-2)', async () => {
  const created = await call(U.lead, 'app_legal_agreement_save', null, null, { title: 'Spare parts supply', kind: 'supplier_agreement', party_id: party }, key('agr'));
  Y.id = created.id;
  await addVersion(U.lead, Y.id, { file_id: await upload(U.lead, 'spares-v1.pdf'), sha256: sha() });
  await clear(U.lead, Y.id, 'cleared');
  const legalHold = await scalar(`select id from app_handoffs where type = 'legal_hold' and status = 'answered' order by opened_at limit 1`);
  let d = await detail(U.lead, Y.id);
  assert.equal(await refusal(U.lead, 'app_legal_decision_link_add', Y.id, d.version, { kind: 'finance', source: 'handoff', handoff_id: legalHold }),
    'decision_invalid', 'Legal\'s own hold is no Finance decision');
  await giveRole('procurement', 'test_issuer_ls', ['procurement.orders.issue'], [U.leadSigner]);
  const funding = async (order, partyId) => {
    const id = (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, $2)).id`,
      [order, { order_id: order, supplier_party_id: partyId, total: '500.00' }]))[0].id;
    await call(U.leadSigner, 'app_handoff_record_evidence', id, today, 'The CFO approved the funding by email', null);
    return id;
  };
  const unrelated = await funding(uuid(7502), uuid(6099));
  assert.equal(await refusal(U.leadSigner, 'app_legal_decision_link_add', Y.id, d.version, { kind: 'finance', source: 'handoff', handoff_id: unrelated }),
    'decision_invalid', 'a decision about another supplier and order');
  const about = await funding(uuid(7501), party);
  d = await call(U.leadSigner, 'app_legal_decision_link_add', Y.id, d.version, { kind: 'finance', source: 'handoff', handoff_id: about });
  assert.equal(d.badges.finance.source, 'handoff');
  await link(U.lead2, Y.id, manual('business'));
  assert.equal((await detail(U.leadSigner, Y.id)).can.decide_blocked, 'evidence_by_self');
  assert.equal(await decideRefusal(U.leadSigner, Y.id), 'evidence_by_self', 'the signatory recorded the outside evidence behind its Finance decision');
  assert.equal((await decide(U.signatory, Y.id, 'accepted')).status, 'executed', 'another signatory signs');
});

await check('L20 each signed copy, hold and set of terms says what the reader may do (R12-U-1, U-2, U-9)', async () => {
  let d = await detail(U.lead, Y.id);
  d = await call(U.lead, 'app_legal_signed_copy_add', Y.id, d.version, { file_id: await upload(U.lead, 'spares-signed.pdf'), sha256: sha() });
  const copy = d.signed_copies[0];
  assert.equal(copy.can_check, false, 'not for the person who uploaded it');
  assert.equal((await detail(U.lead2, Y.id)).signed_copies[0].can_check, true);
  assert.equal((await detail(U.signatory, Y.id)).signed_copies[0].can_check, false, 'nor for someone who does not check copies');
  assert.equal(await refusal(U.lead, 'app_legal_signed_copy_check', copy.id, copy.version, 'verify', { complete: true, signatures: true, matches_version: true }, null), 'copy_by_uploader');
  const onAnnex = (await detail(U.signatory, A.annex)).holds.filter((h) => h.state === 'on');
  assert.ok(onAnnex.length > 0 && onAnnex.every((h) => h.can.lift === false), 'a signatory sees the hold but does not lift it');
  assert.ok((await call(U.lead, 'app_legal_holds_list', 'on')).every((h) => h.can.lift === true));
  const t3 = await call(U.lead, 'app_legal_standard_terms_add', { title: 'Purchase terms 2027', file_id: await upload(U.lead, 'terms-v3.pdf'), sha256: sha() }, key('terms'));
  assert.equal(t3.can_approve, false, 'not on their own draft');
  assert.equal((await call(U.lead2, 'app_legal_standard_terms_list')).terms.find((t) => t.id === t3.id).can_approve, true);
});

await check('L21 closing or cancelling work from a handoff tells its sender; the answer time sets a due date; whoever may ask follows their own requests (R12-B-3, B-5, U-10)', async () => {
  const send = async (order) => (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_legal', 'app_proc_orders', $1, 1, $2)).id`,
    [order, { order_id: order, version: 1, supplier_party_id: party, total: '900.00' }]))[0].id;
  const hA = await send(uuid(7601));
  const rA = await call(U.lead, 'app_legal_intake', hA);
  const req = await call(U.lead, 'app_legal_request_get', rA.id);
  await call(U.lead, 'app_legal_request_act', rA.id, req.version, 'close', { reason: 'Settled with the supplier by phone' });
  const closed = await call(U.buyer, 'app_handoff_get', hA);
  assert.equal(closed.status, 'refused');
  assert.equal(closed.refusal_code, 'closed_by_legal');
  assert.equal(closed.reason, 'Settled with the supplier by phone');
  const hB = await send(uuid(7602));
  const rB = await call(U.lead, 'app_legal_intake', hB);
  const aB = await detail(U.lead, rB.agreement_id);
  await call(U.lead, 'app_legal_agreement_save', aB.id, aB.version, { cancel_reason: 'The order was dropped' }, null);
  assert.equal((await call(U.buyer, 'app_handoff_get', hB)).refusal_code, 'cancelled_by_legal');
  const dated = await call(U.member2, 'app_legal_request_submit', { subject: 'Lease renewal', question: 'Can we renew on the same terms?' }, key('due'));
  assert.equal(dated.due_on, shift(today, 5), 'the usual answer time (5 days) gives the due date');
  const memberRole = `select r.id from app_workspace_roles r join app_workspaces w on w.id = r.workspace_id where w.kind = 'legal' and r.key = 'member'`;
  await db.query(`delete from app_workspace_role_permissions where permission_key = 'legal.requests.view' and role_id = (${memberRole})`);
  try {
    const own = await call(U.member2, 'app_legal_request_submit', { subject: 'Ask only', question: 'May I follow this?' }, key('own'));
    assert.equal((await call(U.member2, 'app_legal_request_get', own.id)).id, own.id, 'asking is enough to follow your own request');
    assert.equal(await refusal(U.member, 'app_legal_request_get', own.id), 'not_found');
  } finally {
    await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) select (${memberRole}), 'legal.requests.view', 'own'`);
  }
});

await check('L22 Legal keeps only papers uploaded for it; an earlier file attached to Legal keeps its own label (R12-B-4)', async () => {
  const earlier = await upload(U.member2, 'earlier-contract.pdf', false);
  await db.query(`insert into document_links(file_id) values ($1)`, [earlier]);
  const fresh = await upload(U.member2, 'fresh-for-legal.pdf');
  const r = await call(U.member2, 'app_legal_request_submit', { subject: 'Contract question', question: 'Is clause 4 enforceable?' }, key('b4'));
  await call(U.member2, 'app_legal_file_attach', 'request', r.id, earlier, null, null);
  await call(U.member2, 'app_legal_file_attach', 'request', r.id, fresh, null, null);
  assert.equal(await scalar(`select confidentiality from files where id = $1`, [earlier]), 'internal');
  assert.equal(await scalar(`select app_private.file_kept_by($1)`, [earlier]), null);
  assert.equal(await scalar(`select confidentiality from files where id = $1`, [fresh]), 'restricted');
  assert.equal(await scalar(`select app_private.file_kept_by($1)`, [fresh]), 'legal');
});

await check('L23 Today counts the incoming handoffs the receiving key reaches, not those seen through the sending key (R15-B-2)', async () => {
  const open = await scalar(`select count(*)::int from app_handoffs h join app_handoff_types t on t.key = h.type where t.to_kind = 'legal' and h.status = 'open'`);
  assert.ok(open > 0, 'open handoffs to Legal exist');
  assert.equal((await call(U.lead, 'app_legal_today')).to_triage.handoffs, open, 'the lead, at All');
  const narrow = uuid(420);
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [narrow, 'narrow', 'narrow@example.test', uuid(100)]);
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort) values ($1, 'test_triage_own', 'x', 'x', 'test', 60) returning id`, [await ws('legal')]);
  for (const [k, scope] of [['legal.today.view', 'all'], ['legal.triage', 'all'], ['legal.agreements.view', 'own']]) {
    await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [role, k, scope]);
  }
  await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [await member('legal', narrow), role]);
  await giveRole('procurement', 'test_narrow_sender', ['procurement.orders.view'], [narrow]);
  assert.ok((await call(narrow, 'app_handoffs_list', 'legal', 'in', ['open'], 50)).length > 0, 'they see open handoffs through the sending key');
  assert.equal((await call(narrow, 'app_legal_today')).to_triage.handoffs, 0, 'but cannot take them on, so none is counted');
});

const addUser = async (id, name) => db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)',
  [id, name, `${name}@example.test`, uuid(100)]);
/** A Legal role made here, each key at its own scope. */
const legalRole = async (roleKey, grants, users) => {
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort) values ($1, $2, $2, $2, 'test', 70) returning id`,
    [await ws('legal'), roleKey]);
  for (const [k, scope] of grants) await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [role, k, scope]);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [await member('legal', u), role]);
};
const linkRefusal = async (user, id, fields) => refusal(user, 'app_legal_decision_link_add', id, (await detail(user, id)).version, fields);

await check('L24 one amendment at a time, and a retry returns the same one; no new clause issue on a signed agreement (R16-U-1, B-5)', async () => {
  let d = await detail(U.reviewer, A.main);
  const open = d.amendments.find((x) => x.status !== 'cancelled');
  assert.ok(open, 'L18 left an amendment open');
  assert.equal(d.can.amend, false, 'its amendment is still open');
  assert.equal(await refusal(U.reviewer, 'app_legal_agreement_save', null, null, { title: 'Facility services: amendment 2', amends_id: A.main }, key('amend')), 'amendment_open');
  assert.equal(d.can.raise_issue, false);
  assert.equal(await refusal(U.reviewer, 'app_legal_issue_save', A.main, d.version, null, { clause: '4.1', issue: 'Late payment interest' }), 'agreement_signed');
  const od = await detail(U.lead, open.id);
  await call(U.lead, 'app_legal_agreement_save', open.id, od.version, { cancel_reason: 'Started by mistake' }, null);
  d = await detail(U.reviewer, A.main);
  assert.equal(d.can.amend, true, 'once the open one is cancelled');
  const k = key('amend');
  const first = await call(U.reviewer, 'app_legal_agreement_save', null, null, { title: 'Facility services: amendment 2', amends_id: A.main }, k);
  const again = await call(U.reviewer, 'app_legal_agreement_save', null, null, { title: 'Facility services: amendment 2', amends_id: A.main }, k);
  assert.equal(again.id, first.id, 'the same form submitted twice makes one amendment');
  assert.equal(again.repeated, true);
  await addVersion(U.reviewer, first.id, { file_id: await upload(U.reviewer, 'amendment-2-v1.pdf'), sha256: sha() });
  assert.equal((await detail(U.reviewer, first.id)).can.raise_issue, true, 'the amendment takes issues');
});

await check('L25 Today counts the requests with no reviewer by the rule of the requests list, its reach worked out once (R16-B-1)', async () => {
  const listed = async (user) => (await sqlAs(user, `select count(*)::int n from app_legal_requests r where r.assigned_to is null
    and r.status not in ('closed', 'withdrawn') and app_private.legal_request_visible(r.id)`))[0].n;
  const teamer = uuid(421); const asker = uuid(422); const mate = uuid(423);
  await addUser(teamer, 'teamer'); await addUser(asker, 'asker'); await addUser(mate, 'mate');
  await legalRole('test_triage_team', [['legal.today.view', 'all'], ['legal.triage', 'all'], ['legal.requests.view', 'team']], [teamer]);
  await legalRole('test_triage_ask', [['legal.today.view', 'all'], ['legal.triage', 'all'], ['legal.requests.create', 'all']], [asker]);
  await legalRole('test_ask_only', [['legal.requests.create', 'all']], [mate]);
  const team = await scalar(`insert into app_workspace_teams(workspace_id, name_en, name_ar, leader_user_id) values ($1, 'Desk', 'المكتب', $2) returning id`, [await ws('legal'), teamer]);
  await db.query(`update app_workspace_members set team_id = $1 where workspace_id = $2 and user_id = $3`, [team, await ws('legal'), mate]);
  await call(mate, 'app_legal_request_submit', { subject: 'Desk question', question: 'Who signs the courier contract?' }, key('ask'));
  await call(asker, 'app_legal_request_submit', { subject: 'Supplier letter', question: 'Do we have to answer this letter?' }, key('ask'));
  const counts = {};
  for (const [name, u] of [['lead', U.lead], ['teamer', teamer], ['asker', asker], ['narrow', uuid(420)]]) {
    counts[name] = (await call(u, 'app_legal_today')).to_triage.requests;
    assert.equal(counts[name], await listed(u), `${name}: Today counts what the list shows`);
  }
  assert.ok(counts.lead > counts.teamer && counts.teamer > 0, 'the team sees its own members\' requests, not all');
  assert.equal(counts.asker, 1, 'who may only ask counts their own');
  assert.equal(counts.narrow, 0);
});

await check('L26 a Finance decision counts only when Finance approved it, and only about the record the agreement came from (R16-B-2)', async () => {
  const answer = (id, outcome) => db.query(`update app_handoffs set status = 'answered', outcome = $2, answered_mode = 'workspace', closed_at = now() where id = $1`, [id, outcome]);
  const funding = async (order) => (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_funding', 'app_proc_orders', $1, 1, $2)).id`,
    [order, { order_id: order, supplier_party_id: party, total: '700.00' }]))[0].id;
  const fin = (id) => ({ kind: 'finance', source: 'handoff', handoff_id: id });
  await giveRole('procurement', 'test_sender_l2', ['procurement.orders.view'], [U.lead2]);
  const w = (await call(U.lead, 'app_legal_agreement_save', null, null, { title: 'Cleaning supply', kind: 'supplier_agreement', party_id: party }, key('agr'))).id;
  await addVersion(U.lead, w, { file_id: await upload(U.lead, 'cleaning-v1.pdf'), sha256: sha() });
  await clear(U.lead, w, 'cleared');
  const declined = await funding(uuid(7611)); await answer(declined, 'declined');
  assert.equal(await linkRefusal(U.lead2, w, fin(declined)), 'decision_invalid', 'Finance did not approve it');
  const registered = await funding(uuid(7612)); await answer(registered, 'bill_registered');
  assert.equal(await linkRefusal(U.lead2, w, fin(registered)), 'decision_invalid', 'an outcome that is no approval');
  const reserved = await funding(uuid(7613)); await answer(reserved, 'reserved');
  assert.equal((await link(U.lead2, w, fin(reserved))).badges.finance.source, 'handoff', 'Finance reserved the money');
  const order = uuid(7614);
  const hl = (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_legal', 'app_proc_orders', $1, 1, $2)).id`,
    [order, { order_id: order, version: 1, supplier_party_id: party, total: '700.00' }]))[0].id;
  const z = (await call(U.lead, 'app_legal_intake', hl)).agreement_id;
  await addVersion(U.lead, z, { file_id: await upload(U.lead, 'order-terms-v1.pdf'), sha256: sha() });
  await clear(U.lead, z, 'cleared');
  const other = await funding(uuid(7615)); await answer(other, 'reserved');
  assert.equal(await linkRefusal(U.lead2, z, fin(other)), 'decision_invalid', 'about another order of the same supplier');
  const same = await funding(order); await answer(same, 'reserved');
  assert.equal((await link(U.lead2, z, fin(same))).badges.finance.source, 'handoff', 'about the order it came from');
});

await check('L27 a waiting signed copy of a cancelled agreement is not checked (R16-U-2)', async () => {
  const id = (await call(U.lead, 'app_legal_agreement_save', null, null, { title: 'Security guards', kind: 'service', party_id: party }, key('agr'))).id;
  await addVersion(U.lead, id, { file_id: await upload(U.lead, 'guards-v1.pdf'), sha256: sha() });
  await clear(U.lead, id, 'cleared');
  await link(U.lead2, id, manual('business'));
  await link(U.lead2, id, manual('finance'));
  assert.equal((await decide(U.signatory, id, 'accepted')).status, 'executed');
  let d = await detail(U.lead, id);
  d = await call(U.lead, 'app_legal_signed_copy_add', id, d.version, { file_id: await upload(U.lead, 'guards-signed.pdf'), sha256: sha() });
  assert.equal((await detail(U.lead2, id)).signed_copies[0].can_check, true, 'while the agreement stands');
  await call(U.lead, 'app_legal_agreement_save', id, d.version, { cancel_reason: 'The tender was withdrawn' }, null);
  const copy = (await detail(U.lead2, id)).signed_copies[0];
  assert.equal(copy.can_check, false, 'not once it is cancelled');
  assert.equal(await refusal(U.lead2, 'app_legal_signed_copy_check', copy.id, copy.version, 'verify', { complete: true, signatures: true, matches_version: true }, null), 'agreement_cancelled');
});

await check('L28 only a paper marked at upload by Legal\'s form becomes Legal\'s; closing work whose sender Legal may not answer says so (R16-B-3, B-4)', async () => {
  const r = await call(U.reviewer, 'app_legal_request_submit', { subject: 'Warranty terms', question: 'Is the warranty transferable?' }, key('b3'));
  const keptByHr = await upload(U.reviewer, 'hr-kept.pdf');
  await db.query(`select app_private.file_keep($1, 'hr')`, [keptByHr]);
  await call(U.reviewer, 'app_legal_file_attach', 'request', r.id, keptByHr, null, null);
  assert.equal(await scalar(`select confidentiality from files where id = $1`, [keptByHr]), 'internal', 'a file another workspace keeps keeps its label');
  assert.equal(await scalar(`select app_private.file_kept_by($1)`, [keptByHr]), 'hr');
  const hrFirst = await upload(U.reviewer, 'hr-first.pdf', false);
  await db.query(`select app_private.file_keep($1, 'hr')`, [hrFirst]);
  assert.equal(await call(U.reviewer, 'app_legal_upload_mark', hrFirst), false, 'a file another workspace keeps is not marked');
  const old = await upload(U.reviewer, 'old-scan.pdf', false);
  await db.query(`update files set created_at = now() - interval '1 hour' where id = $1`, [old]);
  assert.equal(await call(U.reviewer, 'app_legal_upload_mark', old), false, 'nor an earlier upload');
  assert.equal(await refusal(U.reviewer, 'app_legal_upload_mark', files['member-lease.pdf']), 'file_not_yours', 'nor someone else\'s file');
  assert.equal(await refusal(U.outsider, 'app_legal_upload_mark', old), 'permission_required', 'someone removed from Legal');
  const ownersPaper = await upload(U.buyer, 'owner-evidence.pdf', false);
  assert.equal(await call(U.buyer, 'app_legal_upload_mark', ownersPaper), true, 'the owner of an agreement, with no Legal key, attaches its business evidence');
  const order = uuid(7616);
  const hl = (await sqlAs(U.lead2, `select (app_private.handoff_open('proc_legal', 'app_proc_orders', $1, 1, $2)).id`,
    [order, { order_id: order, version: 1, supplier_party_id: party, total: '90.00' }]))[0].id;
  const req = await call(U.lead, 'app_legal_intake', hl);
  const rv = (await call(U.lead2, 'app_legal_request_get', req.id)).version;
  assert.equal(await refusal(U.lead2, 'app_legal_request_act', req.id, rv, 'close', { reason: 'Not a Legal matter' }), 'handoff_colleague', 'its sender does not close it');
  await call(U.lead, 'app_legal_request_act', req.id, rv, 'close', { reason: 'Not a Legal matter' });
  assert.equal(await scalar(`select refusal_code from app_handoffs where id = $1`, [hl]), 'closed_by_legal', 'a colleague closes it and the sender is told');
});

await check('L29 an agreement whose sender already has Legal\'s clearance is not cancelled; after changes required it is (R18-B-2)', async () => {
  const fromOrder = async (order) => {
    const h = (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_legal', 'app_proc_orders', $1, 1, $2)).id`,
      [order, { order_id: order, version: 1, supplier_party_id: party, total: '300.00' }]))[0].id;
    const id = (await call(U.lead, 'app_legal_intake', h)).agreement_id;
    await addVersion(U.lead, id, { file_id: await upload(U.lead, `order-${order.slice(-4)}.pdf`), sha256: sha() });
    return { h, id };
  };
  const cleared = await fromOrder(uuid(7617));
  await clear(U.lead, cleared.id, 'cleared');
  assert.equal(await scalar(`select outcome from app_handoffs where id = $1 and status = 'answered'`, [cleared.h]), 'cleared', 'Procurement has the clearance');
  let d = await detail(U.lead, cleared.id);
  assert.equal(d.can.cancel, false);
  assert.equal(d.can.cancel_blocked, 'answered_to_sender');
  assert.equal(await refusal(U.lead, 'app_legal_agreement_save', cleared.id, d.version, { cancel_reason: 'Deal dropped' }, null), 'answered_to_sender');
  const changes = await fromOrder(uuid(7618));
  await clear(U.lead, changes.id, 'changes_required', { notes: 'Fix the warranty clause' });
  d = await detail(U.lead, changes.id);
  assert.equal(d.can.cancel, true, 'changes required leaves the sender waiting on a new version');
  assert.equal((await call(U.lead, 'app_legal_agreement_save', changes.id, d.version, { cancel_reason: 'Deal dropped' }, null)).status, 'cancelled');
});

await check('L30 on a signed agreement an issue is only settled, never reopened or rewritten (R18-B-1)', async () => {
  const id = (await call(U.lead, 'app_legal_agreement_save', null, null, { title: 'Lift maintenance', kind: 'service', party_id: party }, key('agr'))).id;
  await addVersion(U.lead, id, { file_id: await upload(U.lead, 'lifts-v1.pdf'), sha256: sha() });
  let d = await detail(U.lead, id);
  d = await call(U.lead, 'app_legal_issue_save', id, d.version, null, { clause: '5', issue: 'Response time missing', severity: 'medium' });
  const issue = d.issues[0];
  d = await call(U.lead, 'app_legal_issue_save', id, d.version, issue.id, { status: 'resolved', resolution: 'Four hours added', severity: 'medium' });
  await clear(U.lead, id, 'cleared');
  await link(U.lead2, id, manual('business'));
  await link(U.lead2, id, manual('finance'));
  await decide(U.signatory, id, 'accepted');
  d = await detail(U.lead, id);
  d = await call(U.lead, 'app_legal_signed_copy_add', id, d.version, { file_id: await upload(U.lead, 'lifts-signed.pdf'), sha256: sha() });
  const copy = (await detail(U.lead2, id)).signed_copies[0];
  await call(U.lead2, 'app_legal_signed_copy_check', copy.id, copy.version, 'verify', { complete: true, signatures: true, matches_version: true }, null);
  d = await detail(U.lead, id);
  assert.equal(d.signed, true);
  assert.equal(await refusal(U.lead, 'app_legal_issue_save', id, d.version, issue.id, { status: 'open', clause: '9', issue: 'Late fee missing' }), 'agreement_signed');
  assert.equal(await refusal(U.lead, 'app_legal_issue_save', id, d.version, issue.id, { status: 'resolved', resolution: 'Again', clause: '9.9' }), 'agreement_signed');
  assert.equal((await detail(U.lead, id)).issues.find((i) => i.id === issue.id).status, 'resolved', 'it stays settled');
});

await check('L31 a newer send that joins the open request replaces its text with the newer terms; a send with no words keeps it (R26-B-1)', async () => {
  const order = uuid(7619);
  const send = async (version, words) => (await sqlAs(U.buyer, `select (app_private.handoff_open('proc_legal', 'app_proc_orders', $1, $2, $3)).id`,
    [order, version, { order_id: order, version, supplier_party_id: party, total: '450.00', ...words }]))[0].id;
  const first = await call(U.lead, 'app_legal_intake', await send(1, { note: 'Terms: fee 5%; repair limit 1,000.00 SAR' }));
  assert.equal(first.question, 'Terms: fee 5%; repair limit 1,000.00 SAR');
  const second = await call(U.lead, 'app_legal_intake', await send(2, { note: 'Terms: fixed monthly fee 300.00 SAR' }));
  assert.equal(second.joined, true, 'it joins the open request');
  assert.equal(second.id, first.id);
  assert.equal(second.question, 'Terms: fixed monthly fee 300.00 SAR', 'Legal reads the newer terms');
  const third = await call(U.lead, 'app_legal_intake', await send(3, {}));
  assert.equal(third.question, 'Terms: fixed monthly fee 300.00 SAR', 'a send with no words keeps the text');
  const fourth = await call(U.lead, 'app_legal_intake', await send(4, { question: 'Is the new fee lawful?', note: 'Terms: fee 6%' }));
  assert.equal(fourth.question, 'Is the new fee lawful?', 'a question of its own comes first');
});

console.log(`\n${passed} legal checks passed, ${failed} failed`);
