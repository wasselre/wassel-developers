// Local PGlite checks for prototype 5 (migration *_pm_repairs_contractors_bills.sql): who bears a
// supplier bill (owner as before, or the office as a company expense), the bill's split before
// saving, repair notes with an audience, a contractor's work, and the new keys seeded to the roles
// that already had the access. A bill made before the migration keeps today's behaviour.
// Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-pm-repairs-database.mjs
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
for (const suffix of ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql']) await load(suffix);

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

// ---------------------------------------------------------------- people and places (before this migration)
const U = { boss: uuid(601), maint: uuid(602), acct: uuid(603), leasing: uuid(604), clerk: uuid(605) };
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const PM = await scalar(`select id from app_workspaces where kind = 'property'`);
const role = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [PM, key]);
const member = async (user, roleId) => {
  const m = await scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
    on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [PM, user]);
  await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [m, roleId]);
};
for (const [user, key] of [[U.boss, 'manager'], [U.maint, 'maintenance_coordinator'], [U.acct, 'accountant'], [U.leasing, 'leasing_agent']]) await member(user, await role(key));
// A finance clerk the office made before: saves bills, nothing else.
const clerkRole = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
  values ($1, 'test_bills', 'Bills clerk', 'Bills clerk', 'test', 60) returning id`, [PM]);
for (const k of ['pm.finance.view', 'pm.finance.manage']) await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, 'all')`, [clerkRole, k]);
await member(U.clerk, clerkRole);

const today = await scalar(`select app_private.pm_today()::text`);
await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' });
const S = {};
S.building = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Palm Compound', district: 'Al Nakheel', manager_user_id: U.boss })).id;
for (const [k, area] of [['n1', '140'], ['n2', '120'], ['n3', '200']]) {
  S[k] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'N-' + k, unit_number: k, building_id: S.building, area })).id;
}
S.khalid = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Khalid Owner', phone: '0501110001' })).id;
S.sara = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Sara Owner', phone: '0501110002' })).id;
await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.n1, party_id: S.khalid, share: '100', effective_from: '2026-01-01' });
await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.n2, party_id: S.khalid, share: '50', effective_from: '2026-01-01' });
await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.n2, party_id: S.sara, share: '50', effective_from: '2026-01-01' });
await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: S.n3, party_id: S.sara, share: '100', effective_from: '2026-01-01' });
S.supplier = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Clean Tanks Co', phone: '0503330001', is_contractor: true })).id;
const bill = (extra = {}) => ({ supplier_party_id: S.supplier, description: 'Water tank cleaning', amount: '2400', bill_date: today, basis: 'shares', units: [S.n1, S.n2, S.n3], ...extra });
// A bill saved and posted before this migration.
S.old = (await call(U.acct, 'app_pm_finance_action', 'bill_save', bill({ amount: '300', basis: 'equal' }))).id;
await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: S.old });
const statement = async (owner) => call(U.acct, 'app_pm_owner_statement', owner, '2026-01-01', today);
const before = { khalid: await statement(S.khalid), sara: await statement(S.sara) };

await load('_pm_repairs_contractors_bills.sql');
await load('_pm_repair_place_building.sql');
await load('_pm_repair_one_task.sql');

// ---------------------------------------------------------------- checks
await check('R01 new keys go to the roles that already had the access; no one else', async () => {
  const held = async (key) => (await q(`select r.key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id = $1 and rp.permission_key = $2 order by r.key`, [PM, key])).map((r) => r.key);
  const withKey = async (key) => (await q(`select r.key from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.workspace_id = $1 and rp.permission_key = $2 order by r.key`, [PM, key])).map((r) => r.key);
  assert.deepEqual(await held('pm.maintenance.notes'), await withKey('pm.maintenance.manage'));
  assert.deepEqual(await held('pm.finance.bill_preview'), await withKey('pm.finance.manage'));
  assert.deepEqual(await held('pm.finance.bill_office'), await withKey('pm.finance.manage'));
  assert.deepEqual(await held('pm.finance.statement_pdf'), await withKey('pm.finance.view'));
  const both = (await q(`select r.key from app_workspace_roles r where r.workspace_id = $1
    and exists (select 1 from app_workspace_role_permissions a where a.role_id = r.id and a.permission_key = 'pm.parties.view')
    and exists (select 1 from app_workspace_role_permissions b where b.role_id = r.id and b.permission_key = 'pm.maintenance.view') order by r.key`, [PM])).map((r) => r.key);
  assert.deepEqual(await held('pm.contractors.view'), both);
  assert.ok((await held('pm.finance.bill_office')).includes('test_bills'), 'a custom role with the old key gets the new one');
  assert.ok(!(await held('pm.maintenance.notes')).includes('leasing_agent'));
});

await check('R02 a bill from before is the owner\'s; statements are unchanged by the migration', async () => {
  assert.equal(await scalar(`select borne_by from app_pm_bills where id = $1`, [S.old]), 'owner');
  assert.deepEqual(await statement(S.khalid).then((s) => ({ ...s, as_of: null })), { ...before.khalid, as_of: null, position: (await statement(S.khalid)).position });
  assert.equal(Number((await statement(S.sara)).expenses), Number(before.sara.expenses));
  const finance = await call(U.acct, 'app_pm_finance', {});
  assert.equal(finance.bills.find((b) => b.id === S.old).borne_by, 'owner');
  assert.equal(finance.balances.find((b) => b.account === 'office_expense').kind, 'expense');
  assert.equal(finance.can.bill_office, true);
});

await check('R03 the preview shows the split and each owner\'s share the save then writes, and writes nothing', async () => {
  const count = Number(await scalar('select count(*) from app_pm_bills'));
  const preview = await call(U.acct, 'app_pm_bill_split_preview', bill());
  assert.equal(Number(await scalar('select count(*) from app_pm_bills')), count, 'nothing written');
  const parts = Object.fromEntries(preview.parts.map((p) => [p.pm_unit_id, p]));
  assert.equal(Number(parts[S.n1].amount) + Number(parts[S.n2].amount) + Number(parts[S.n3].amount), 2400);
  assert.equal(Number(parts[S.n2].amount), 626.09);
  // Which owner takes the odd halala follows their record order (random ids here); the save below must match it.
  assert.deepEqual(parts[S.n2].owners.map((o) => o.name).sort(), ['Khalid Owner', 'Sara Owner']);
  assert.deepEqual(parts[S.n2].owners.map((o) => Number(o.amount)).sort(), [313.04, 313.05]);
  assert.equal(parts[S.n2].label, 'N-n2');
  const saved = await call(U.acct, 'app_pm_finance_action', 'bill_save', bill());
  const rows = await q(`select pm_unit_id, amount::text, owners from app_pm_bill_parts where bill_id = $1`, [saved.id]);
  for (const r of rows) {
    assert.equal(Number(r.amount), Number(parts[r.pm_unit_id].amount));
    assert.deepEqual(r.owners.map((o) => Number(o.amount)).sort(), parts[r.pm_unit_id].owners.map((o) => Number(o.amount)).sort());
  }
  assert.equal(await scalar(`select borne_by from app_pm_bills where id = $1`, [saved.id]), 'owner', 'no choice means the owner, as before');
  assert.equal(await refusal(U.maint, 'app_pm_bill_split_preview', bill()), 'permission_required');
  assert.equal(await refusal(U.acct, 'app_pm_bill_split_preview', bill({ basis: 'unit' })), 'bill_parts');
});

await check('R04 an office bill is a company expense: never on an owner\'s statement, and the books still reconcile', async () => {
  const k = await statement(S.khalid), s = await statement(S.sara);
  const office = await call(U.acct, 'app_pm_finance_action', 'bill_save', bill({ borne_by: 'office', amount: '900' }));
  assert.deepEqual(await q(`select owners from app_pm_bill_parts where bill_id = $1 and owners <> '[]'::jsonb`, [office.id]), []);
  await call(U.acct, 'app_pm_finance_action', 'bill_post', { id: office.id });
  const lines = await q(`select account, sum(debit)::text d, sum(credit)::text c from app_pm_journal_lines jl join app_pm_bills b on b.journal_id = jl.journal_id
    where b.id = $1 group by account order by account`, [office.id]);
  assert.deepEqual(lines.map((l) => [l.account, Number(l.d), Number(l.c)]), [['office_expense', 900, 0], ['supplier_payable', 0, 900]]);
  assert.equal(Number((await statement(S.khalid)).closing), Number(k.closing));
  assert.equal(Number((await statement(S.sara)).closing), Number(s.closing));
  const cash = await scalar(`select coalesce(sum(debit - credit), 0)::text from app_pm_journal_lines where account = 'office_cash'`);
  await call(U.acct, 'app_pm_finance_action', 'bill_pay', { id: office.id, amount: '900' });
  const paid = await q(`select jl.account, sum(jl.debit)::text d, sum(jl.credit)::text c from app_pm_journal_lines jl join app_pm_bill_payments bp on bp.journal_id = jl.journal_id
    where bp.bill_id = $1 group by jl.account order by jl.account`, [office.id]);
  assert.deepEqual(paid.map((l) => [l.account, Number(l.d), Number(l.c)]), [['office_bank', 0, 900], ['supplier_payable', 900, 0]], 'paid from the office\'s own bank');
  assert.equal(await scalar(`select coalesce(sum(debit - credit), 0)::text from app_pm_journal_lines where account = 'office_cash'`), cash, 'client money untouched');
  assert.equal((await call(U.acct, 'app_pm_reconcile')).ok, true);
  const preview = await call(U.acct, 'app_pm_bill_split_preview', bill({ borne_by: 'office' }));
  assert.ok(preview.parts.every((p) => p.owners.length === 0));
});

await check('R05 charging the office needs its key, and a repair\'s bill keeps the repair\'s route', async () => {
  await db.query(`delete from app_workspace_role_permissions where role_id = $1 and permission_key = 'pm.finance.bill_office'`, [clerkRole]);
  assert.equal(await refusal(U.clerk, 'app_pm_finance_action', 'bill_save', bill({ borne_by: 'office' })), 'permission_required');
  assert.ok((await call(U.clerk, 'app_pm_finance_action', 'bill_save', bill())).id, 'the owner bill still saves');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_save', bill({ borne_by: 'nobody' })), 'bill_bearer');
  assert.equal(await refusal(U.acct, 'app_pm_finance_action', 'bill_save', bill({ borne_by: 'office', request_id: uuid(999) })), 'bill_bearer');
  await assert.rejects(db.query(`update app_pm_bills set borne_by = 'office', request_id = $2 where id = $1`, [S.old, uuid(998)]));
});

await check('R06 notes: one per key, an audience is required, the key is needed, and a note is kept as written', async () => {
  S.repair = (await call(U.maint, 'app_pm_maintenance_action', 'request_save', { pm_unit_id: S.n1, title: 'AC not cooling', category: 'ac' })).id;
  await call(U.maint, 'app_pm_maintenance_action', 'triage', { id: S.repair, contractor_party_id: S.supplier, cost_bearer: 'owner' });
  const first = await call(U.maint, 'app_pm_request_note_add', S.repair, 'owner', 'Called the owner; he replies this afternoon', 'pm-note-key-0001');
  const again = await call(U.maint, 'app_pm_request_note_add', S.repair, 'owner', 'Called the owner; he replies this afternoon', 'pm-note-key-0001');
  assert.deepEqual([again.id, again.repeated, first.repeated], [first.id, true, false]);
  assert.equal(await refusal(U.boss, 'app_pm_request_note_add', S.repair, 'owner', 'x', 'pm-note-key-0001'), 'request_key_used');
  assert.equal(await refusal(U.maint, 'app_pm_request_note_add', S.repair, 'everyone', 'Hello', 'pm-note-key-0002'), 'note_audience');
  assert.equal(await refusal(U.maint, 'app_pm_request_note_add', S.repair, 'internal', '   ', 'pm-note-key-0003'), 'note_body');
  assert.equal(await refusal(U.leasing, 'app_pm_request_note_add', S.repair, 'internal', 'Hi', 'pm-note-key-0004'), 'permission_required');
  await call(U.maint, 'app_pm_request_note_add', S.repair, 'tenant', 'The technician visits today 4 to 6 pm', 'pm-note-key-0005');
  const read = await call(U.boss, 'app_pm_request_notes', S.repair);
  assert.deepEqual(read.notes.map((n) => n.audience).sort(), ['owner', 'tenant']);
  assert.equal(read.notes[0].author.name, 'maint');
  assert.equal(read.can.note, true);
  await assert.rejects(db.query(`update app_pm_request_notes set body = 'changed' where id = $1`, [first.id]));
  await assert.rejects(db.query(`delete from app_pm_request_notes where id = $1`, [first.id]));
  assert.equal(await refusal(U.leasing, 'app_pm_request_notes', S.repair), 'permission_required');
});

await check('R07 a contractor\'s work: jobs in the reader\'s scope, money only for property finance', async () => {
  await call(U.maint, 'app_pm_maintenance_action', 'quote_add', { id: S.repair, amount: '1450', scope: 'Replace the compressor' });
  const boss = await call(U.boss, 'app_pm_contractor_work', S.supplier);
  assert.equal(boss.jobs.length, 1);
  assert.equal(Number(boss.jobs[0].amount), 1450);
  assert.equal(Number(boss.open), 1);
  assert.ok(Number(boss.bills.this_year) >= 2400);
  const maint = await call(U.maint, 'app_pm_contractor_work', S.supplier);
  assert.equal(maint.bills, null, 'the maintenance coordinator does not see bill amounts');
  assert.equal(maint.can.money, false);
  assert.equal(await refusal(U.leasing, 'app_pm_contractor_work', S.supplier), 'permission_required');
  assert.equal(await refusal(U.boss, 'app_pm_contractor_work', S.khalid), 'party_not_found');
});

await check('R08 the statement PDF\'s read needs its own key on the server, and is the same statement', async () => {
  const pdf = await call(U.acct, 'app_pm_owner_statement_pdf', S.khalid, '2026-01-01', today), screen = await statement(S.khalid);
  assert.deepEqual({ ...pdf, as_of: null }, { ...screen, as_of: null });
  await db.query(`delete from app_workspace_role_permissions where role_id = $1 and permission_key = 'pm.finance.statement_pdf'`, [clerkRole]);
  assert.ok(await call(U.clerk, 'app_pm_owner_statement', S.khalid, '2026-01-01', today), 'the screen read still works');
  assert.equal(await refusal(U.clerk, 'app_pm_owner_statement_pdf', S.khalid, '2026-01-01', today), 'permission_required');
});

await check('R09 a repair on a unit gives its building\'s id for the link; existing keys are unchanged', async () => {
  const one = await call(U.boss, 'app_pm_request', S.repair);
  assert.equal(one.building_id, null, 'the stored building_id stays as it was');
  assert.equal(one.place_building_id, S.building);
  assert.equal(one.pm_unit_id, S.n1);
  assert.equal(one.building, 'Palm Compound');
  const list = await call(U.boss, 'app_pm_maintenance', { closed: 'true' });
  assert.equal(list.requests.find((r) => r.id === S.repair).place_building_id, S.building);
});


// ---------------------------------------------------------------- repairs in one task each
let photoNo = 900;
const photo = async (by) => { const id = uuid(photoNo++); await db.query(`insert into files(id, uploaded_by_user_id, original_name, mime_type) values ($1, $2, 'photo.jpg', 'image/jpeg')`, [id, by]); return id; };
// Unit n3's management agreement lets the office approve repairs up to 1000.
{
  const ag = await scalar(`insert into app_pm_agreements(workspace_id, number, owner_party_id, starts_on, status) values ($1, 'MA-R10', $2, '2026-01-01', 'active') returning id`, [PM, S.sara]);
  await db.query(`insert into app_pm_agreement_units(agreement_id, pm_unit_id) values ($1, $2)`, [ag, S.n3]);
  await db.query(`insert into app_pm_agreement_terms(agreement_id, effective_from, fee_basis, status, repair_limit) values ($1, '2026-01-01', 'none', 'approved', 1000)`, [ag]);
}
const report = (extra = {}) => ({ pm_unit_id: S.n3, title: 'Leaking kitchen tap', category: 'plumbing', urgency: 'normal', request_key: 'r10-' + Math.random().toString(36).slice(2), ...extra });

await check('R10 one save reports, assigns, quotes and approves within the office limit; above it waits for the owner; a repeat changes nothing', async () => {
  const before = await photo(U.boss);
  const one = await call(U.boss, 'app_pm_repair_report', report({ request_key: 'r10-within', assigned_to: U.maint, contractor_party_id: S.supplier, cost_bearer: 'owner',
    photos: [before], quote: { amount: '800', scope: 'Replace the tap' }, approve: 'office' }));
  assert.equal(one.approval, 'office');
  const r = await call(U.boss, 'app_pm_request', one.id);
  assert.deepEqual([r.status, r.assigned_to, r.contractor_party_id, r.cost_bearer, r.quote.status, Number(r.quote.amount)], ['approved', U.maint, S.supplier, 'owner', 'approved', 800]);
  assert.equal(await scalar(`select count(*)::int from app_pm_files where entity = 'request' and entity_id = $1 and item_key = 'before'`, [one.id]), 1);
  const again = await call(U.boss, 'app_pm_repair_report', report({ request_key: 'r10-within', quote: { amount: '5', scope: 'x' } }));
  assert.deepEqual([again.id, again.repeated], [one.id, true]);
  assert.equal(await scalar(`select count(*)::int from app_pm_quotes where request_id = $1`, [one.id]), 1, 'a repeat adds no quote');
  const over = await call(U.boss, 'app_pm_repair_report', report({ request_key: 'r10-over', contractor_party_id: S.supplier, cost_bearer: 'owner', quote: { amount: '1500' }, approve: 'office' }));
  assert.equal(over.approval, 'owner_needed');
  assert.equal((await call(U.boss, 'app_pm_request', over.id)).status, 'awaiting_approval');
  S.oneTask = one.id;
});

await check('R11 each step keeps its own key: approval needs pm.maintenance.approve, and a refused step saves nothing', async () => {
  const count = async () => scalar(`select count(*)::int from app_pm_requests`);
  const n = await count();
  // The leasing agent cannot report repairs at all.
  assert.equal(await refusal(U.leasing, 'app_pm_repair_report', report()), 'permission_required');
  // A role that manages maintenance but cannot approve: the approval refuses and the whole save rolls back.
  const coordinatorApproves = await scalar(`select count(*)::int from app_workspace_role_permissions rp join app_workspace_roles ro on ro.id = rp.role_id
    where ro.workspace_id = $1 and ro.key = 'maintenance_coordinator' and rp.permission_key = 'pm.maintenance.approve'`, [PM]);
  if (!coordinatorApproves) {
    assert.equal(await refusal(U.maint, 'app_pm_repair_report', report({ contractor_party_id: S.supplier, cost_bearer: 'owner', quote: { amount: '100' }, approve: 'office' })), 'permission_required');
    assert.equal(await count(), n, 'nothing saved');
  }
  assert.equal(await refusal(U.boss, 'app_pm_repair_report', report({ approve: 'office' })), 'quote_state');
  assert.equal(await count(), n);
});

await check('R12 finish and bill in one save: after photo, complete, close, bill posted and paid; a retry pays nothing twice; without finance the bill refuses and nothing changes', async () => {
  const after = await photo(U.boss);
  // The maintenance coordinator cannot make the bill: the whole save rolls back, the repair stays approved.
  assert.equal(await refusal(U.maint, 'app_pm_repair_finish', { id: S.oneTask, request_key: 'r12-maint', photos: [after], note: 'Tap replaced', close: true, bill: { post: true } }), 'permission_required');
  assert.equal((await call(U.boss, 'app_pm_request', S.oneTask)).status, 'approved');
  const key = { id: S.oneTask, request_key: 'r12-boss', photos: [after], note: 'Tap replaced', close: true, bill: { post: true, pay: { amount: '800', reference: 'TRX-1' } } };
  const done = await call(U.boss, 'app_pm_repair_finish', key);
  assert.deepEqual([done.status, done.bill_status, done.repeated], ['closed', 'paid', false]);
  const again = await call(U.boss, 'app_pm_repair_finish', key);
  assert.deepEqual([again.bill_id, again.repeated], [done.bill_id, true]);
  assert.equal(await scalar(`select count(*)::int from app_pm_bill_payments where bill_id = $1`, [done.bill_id]), 1, 'paid once');
  assert.equal(Number(await scalar(`select paid from app_pm_bills where id = $1`, [done.bill_id])), 800);
  assert.equal(await refusal(U.boss, 'app_pm_repair_finish', { id: S.oneTask }), 'request_key');
  // The assignee alone may complete their own repair, without closing or billing it.
  const job = await call(U.boss, 'app_pm_repair_report', report({ request_key: 'r12-assignee', assigned_to: U.leasing }));
  const pic = await photo(U.leasing);
  const mine = await call(U.leasing, 'app_pm_repair_finish', { id: job.id, request_key: 'r12-own', photos: [pic], note: 'Done' });
  assert.equal(mine.status, 'completed');
});
await check('R13 a move-out inspection item becomes one repair: source inspection, blocks re-letting, carries the inspection; internal only', async () => {
  await reset();
  const template = await scalar(`insert into app_pm_inspection_templates(workspace_id, kind, version_no, name_ar, name_en, items, status)
    values ($1, 'move_out', 900, 'فحص', 'Check', '[{"key":"kitchen_sink","label_ar":"المغسلة","label_en":"Sink"}]', 'retired') returning id`, [PM]);
  const inspection = await scalar(`insert into app_pm_inspections(workspace_id, pm_unit_id, kind, template_id, template_version, items)
    values ($1, $2, 'move_out', $3, 900, '[]') returning id`, [PM, S.n3, template]);
  const make = async (user) => { await db.exec(`SELECT set_config('test.auth_uid','${user}',false);`);
    return scalar(`select app_private.pm_inspection_repair($1, null, $2, 'kitchen_sink', 'Sink cabinet damaged', 'Found at move-out', 'carpentry')`, [S.n3, inspection]); };
  const first = await make(U.leasing), again = await make(U.boss);
  assert.equal(again, first, 'one repair per inspection item, whoever records it');
  const row = (await q(`select source, blocks_letting, inspection_id, category from app_pm_requests where id = $1`, [first]))[0];
  assert.deepEqual([row.source, row.blocks_letting, row.inspection_id, row.category], ['inspection', true, inspection, 'carpentry']);
  await reset();
  await as(U.boss);
  let refused = false;
  try { await db.query(`select app_private.pm_inspection_repair($1, null, $2, 'other_item', 'X repair', '', 'other')`, [S.n3, inspection]); } catch { refused = true; }
  await reset();
  assert.ok(refused, 'not callable from the browser');
});
await check('R14 the office limit is read before saving, only by someone who may approve, only for a unit they may see', async () => {
  assert.equal(Number(await call(U.boss, 'app_pm_repair_limit', S.n3)), 1000);
  assert.equal(await refusal(U.leasing, 'app_pm_repair_limit', S.n3), 'permission_required');
  assert.equal(await refusal(U.boss, 'app_pm_repair_limit', uuid(999)), 'unit_not_found');
});
await check('R15 a bill someone else made meanwhile is used, never a second one, and neither posted nor paid on the older read; the result says so', async () => {
  const one = await call(U.boss, 'app_pm_repair_report', report({ request_key: 'r15-the-job', contractor_party_id: S.supplier, cost_bearer: 'owner', quote: { amount: '800', scope: 'Replace the tap' }, approve: 'office' }));
  const pic = await photo(U.boss);
  // A colleague completes the repair and leaves its supplier bill as a draft.
  const first = await call(U.boss, 'app_pm_repair_finish', { id: one.id, request_key: 'r15-colleague', photos: [pic], note: 'Tap replaced', bill: { post: false } });
  assert.deepEqual([first.bill_status, first.bill_repeated], ['draft', false]);
  // A save opened before that asks to make, post and pay the bill: the colleague's draft is used and left as it is.
  const late = await call(U.boss, 'app_pm_repair_finish', { id: one.id, request_key: 'r15-late', bill: { post: true, pay: { amount: '800' } } });
  assert.deepEqual([late.bill_id, late.bill_repeated, late.bill_status, Number(late.bill_amount)], [first.bill_id, true, 'draft', 800]);
  assert.equal(await scalar(`select count(*)::int from app_pm_bills where request_id = $1 and status <> 'cancelled'`, [one.id]), 1, 'one bill');
  assert.equal(await scalar(`select count(*)::int from app_pm_bill_payments where bill_id = $1`, [first.bill_id]), 0, 'not paid');
});
console.log(`${passed} pm repairs checks passed`);
