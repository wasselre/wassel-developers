// Local PGlite checks for the HR workspace (migrations *_hr_workspace.sql and *_hr_functions.sql,
// docs/hr.md): employee records, sensitive details, jobs, joining and leaving checklists, terms
// sent to Legal, access requests to Team & Access, assignments and cover, leave and its balance,
// time and corrections, and pay-input packs. Synthetic data only: no environment files, remote
// database or provider calls.
// Run with: node scripts/test-hr-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  const raw = readFileSync('supabase/migrations/' + name, 'utf8');
  // HR's own files load with their function bodies checked, so a syntax slip fails here, not at the first call.
  const sql = suffix.startsWith('_hr_') ? raw.replace('SET LOCAL check_function_bodies = off;', 'SET LOCAL check_function_bodies = on;') : raw;
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};

// What the real chain has and this test database does not: the file field types file_links
// reads, hand-made document links, a confidentiality label on files and the uploader's read rule.
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'restricted', ADD COLUMN document_type text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated
    USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
await load('_property_management_foundations.sql');
// Every groundwork migration, in order, as the parent asks; then HR's own.
for (const name of readdirSync('supabase/migrations').filter((n) => /_shared_groundwork/.test(n)).sort()) await load(name.slice(14));
for (const suffix of ['_hr_workspace.sql', '_hr_functions.sql', '_hr_fixes_r19.sql', '_hr_fixes_r23.sql']) await load(suffix);
// Since 20261102100300 (not in this test chain) the invitation key belongs to Technical, Team & Access's workspace.
await db.exec(`UPDATE app_permission_catalog SET workspace_kind = 'technical' WHERE key = 'users.invite'`);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0; let failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { failed += 1; console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
};
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (Array.isArray(a) && a.every((x) => typeof x === 'string') ? `{${a.join(',')}}`
  : a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
/** Calls public.<fn>(...args) as a person; returns its value or throws the database's refusal. */
const call = async (user, fn, ...args) => {
  await as(user);
  try {
    const res = await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value));
    return res.rows[0]?.v;
  } finally { await reset(); }
};
/** Runs SQL the way another workspace's checked function does: as the owner, with the person signed in. */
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
const sqlRefusal = async (user, sql, args = []) => {
  try { await sqlAs(user, sql, args); return null; } catch (e) { return code(e); }
};
const browserRefusal = async (user, sql, args = []) => {
  try { await browserSql(user, sql, args); return null; } catch (e) { return String(e.message); }
};
const sees = async (user, file) => (await browserSql(user, 'select count(*)::int n from files where id = $1', [file]))[0].n === 1;
const day = (base, n) => { const d = new Date(`${base}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// ---------------------------------------------------------------- people and roles
const U = {
  owner: PEOPLE.owner, custodian: uuid(401), custodian2: uuid(402), lineManager: uuid(403), staff: uuid(404), payroll: uuid(405),
  teamAccess: uuid(406), legal: uuid(407), outsider: uuid(408), sensitiveOnly: uuid(409), linked: uuid(410), leaver: uuid(411), legal2: uuid(412), casesOwn: uuid(413),
  techOnly: uuid(414), healthOnly: uuid(415),
};
for (const [name, id] of Object.entries(U)) {
  if (id === PEOPLE.owner) continue;
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)', [id, name, `${name}@example.test`, uuid(100)]);
}
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const member = async (kind, user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [await ws(kind), user]);
const joinRole = async (kind, roleKey, users) => {
  const role = await scalar(`select r.id from app_workspace_roles r join app_workspaces w on w.id = r.workspace_id where w.kind = $1 and r.key = $2`, [kind, roleKey]);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member(kind, u), role]);
};
const giveRole = async (kind, roleKey, keys, users) => {
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
    values ($1, $2, $2, $2, 'test', 90) returning id`, [await ws(kind), roleKey]);
  for (const k of keys) await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3)', [role, k, 'all']);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [await member(kind, u), role]);
};
await joinRole('hr', 'hr_custodian', [U.custodian, U.custodian2]);
await joinRole('hr', 'line_manager', [U.lineManager]);
await joinRole('hr', 'employee', [U.staff, U.lineManager]);
await joinRole('hr', 'payroll_reviewer', [U.payroll]);
await giveRole('hr', 'test_sensitive_only', ['hr.people.sensitive'], [U.sensitiveOnly]);
await giveRole('technical', 'test_team_access', ['users.invite'], [U.teamAccess]);

const today = await scalar(`select app_private.gw_today()::text`);
// The first day from `ahead` days on that counts as a day of this leave by the app's own rule (holidays, the weekly rest
// days), and on which this employee has no other leave. A fixed "70 days ahead" met Founding Day on 14 Dec 2026, and a
// leave that counts no day is refused.
const counts = async (type, date) => (await scalar('select app_private.hr_count_days($1, $2::date, $2::date)', [type, date])) > 0;
const leaveDay = async (type, employee, ahead) => {
  for (let n = ahead; n < ahead + 60; n++) {
    const date = day(today, n);
    if (await counts(type, date) && !(await scalar(`select exists(select 1 from app_hr_leave_requests where employee_id = $1 and $2::date between starts_on and ends_on)`, [employee, date]))) return date;
  }
  throw new Error(`no day of ${type} leave within 60 days`);
};
const month = today.slice(0, 7);
const monthStart = `${month}-01`;
const project = await scalar(`insert into records(model_id, data) select id, '{"project_name": "Synthetic Tower"}' from models where name = 'our_projects' returning id`);
let fileNo = 9000;
const file = async (by, confidentiality = 'restricted', name = 'paper.pdf') => {
  fileNo += 1;
  const id = uuid(fileNo);
  await db.query(`insert into files(id, uploaded_by_user_id, status, original_name, confidentiality) values ($1, $2, 'active', $3, $4)`, [id, by, name, confidentiality]);
  return id;
};
const E = {};

// ---------------------------------------------------------------- the workspace
await check('H01 HR keys, roles and seeds: the Manager holds every key, the Member none, each role what the plan gives it', async () => {
  const keys = await q(`select key, scoped, label_en, label_ar from app_permission_catalog where workspace_kind = 'hr' order by sort`);
  assert.equal(keys.length, 21);
  assert.ok(keys.every((k) => k.label_en.length > 5 && /[؀-ۿ]/.test(k.label_ar)), 'Arabic and English labels');
  assert.deepEqual(keys.filter((k) => k.scoped).map((k) => k.key),
    ['hr.today.view', 'hr.people.view', 'hr.availability.view', 'hr.leave.approve', 'hr.time.approve', 'hr.cover.plan']);
  const held = async (role) => (await q(`select rp.permission_key k from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    join app_workspaces w on w.id = r.workspace_id where w.kind = 'hr' and r.key = $1 and rp.permission_key like 'hr.%' order by 1`, [role])).map((r) => r.k);
  assert.equal((await held('manager')).length, 21);
  assert.deepEqual(await held('member'), []);
  const custodian = await held('hr_custodian');
  for (const k of ['hr.people.sensitive', 'hr.jobs.approve', 'hr.cases.manage', 'hr.leave.validate', 'hr.paypacks.prepare', 'hr.cover.plan']) assert.ok(custodian.includes(k), k);
  assert.ok(!custodian.includes('hr.paypacks.receive'), 'the custodian does not release pay');
  const manager = await held('line_manager');
  for (const k of ['hr.people.sensitive', 'hr.people.health', 'hr.leave.validate', 'hr.assignments.manage']) assert.ok(!manager.includes(k), k);
  // R19-B-5: line managers plan cover for the people they manage.
  assert.equal(await scalar(`select rp.scope from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
    where r.key = 'line_manager' and rp.permission_key = 'hr.cover.plan'`), 'team');
  assert.deepEqual(await held('payroll_reviewer'), ['hr.paypacks.receive', 'hr.today.view']);
  assert.deepEqual(await held('employee'), ['hr.leave.request', 'hr.people.view', 'hr.time.record', 'hr.today.view']);
  const types = await q(`select key, article from app_hr_leave_types order by sort`);
  assert.equal(types.length, 12);
  assert.ok(types.every((t) => t.article), 'each policy row keeps its article');
});

// ---------------------------------------------------------------- scenario 1
await check('H02 scenario 1: E-001 saved twice without a sign-in is one employee and no invitation', async () => {
  const users = await scalar(`select count(*)::int from users`);
  const fields = { employee_number: 'E-001', name_ar: 'سارة الاختبار', name_en: 'Sara Test', job_title: 'Site engineer', status: 'active', starts_on: '2024-01-01' };
  const first = await call(U.custodian, 'app_hr_person_save', null, null, fields, 'req-emp-0001');
  const again = await call(U.custodian, 'app_hr_person_save', null, null, fields, 'req-emp-0001');
  const third = await call(U.custodian, 'app_hr_person_save', null, null, fields, 'req-emp-0002');
  assert.equal(first.id, again.id); assert.equal(first.id, third.id);
  assert.equal(first.repeated, false); assert.equal(again.repeated, true); assert.equal(third.repeated, true);
  assert.equal(await scalar(`select count(*)::int from app_hr_employees where employee_number = 'E-001'`), 1);
  assert.equal(await scalar(`select count(*)::int from users`), users, 'no sign-in was made');
  assert.equal(await scalar(`select count(*)::int from app_handoffs where type = 'hr_access'`), 0, 'no access request either');
  assert.equal(first.has_sign_in, false);
  assert.equal(await refusal(U.custodian, 'app_hr_person_save', null, null, { ...fields, name_en: 'Someone else' }, null), 'employee_number_taken');
  assert.equal(await refusal(U.lineManager, 'app_hr_person_save', null, null, { employee_number: 'E-099', name_en: 'X' }, null), 'permission_required');
  E.e1 = first.id;
});

await check('H03 a linked sign-in grants nothing; line managers and employees see by scope', async () => {
  const mgr = await call(U.custodian, 'app_hr_person_save', null, null,
    { employee_number: 'E-010', name_en: 'Line Manager', status: 'active', starts_on: '2020-01-01', user_id: U.lineManager }, null);
  E.mgr = mgr.id;
  const e1 = await call(U.custodian, 'app_hr_person', E.e1);
  await call(U.custodian, 'app_hr_person_save', E.e1, e1.version, { manager_id: E.mgr }, null);
  const staff = await call(U.custodian, 'app_hr_person_save', null, null,
    { employee_number: 'E-002', name_en: 'Staff Member', status: 'active', starts_on: '2023-03-01', user_id: U.staff, manager_id: E.mgr }, null);
  E.e2 = staff.id;
  const linked = await call(U.custodian, 'app_hr_person_save', null, null,
    { employee_number: 'E-003', name_en: 'Linked Only', status: 'active', starts_on: '2023-03-01', user_id: U.linked }, null);
  E.e3 = linked.id;
  assert.equal(await refusal(U.linked, 'app_hr_people', {}), 'permission_required', 'the link opened nothing');
  assert.equal(await refusal(U.custodian, 'app_hr_person_save', null, null, { employee_number: 'E-004', name_en: 'Dup', user_id: U.linked }, null), 'login_taken');
  const mine = await call(U.staff, 'app_hr_people', {});
  assert.deepEqual(mine.people.map((p) => p.employee_number), ['E-002'], 'an employee sees only themself');
  const team = await call(U.lineManager, 'app_hr_people', {});
  assert.deepEqual(team.people.map((p) => p.employee_number).sort(), ['E-001', 'E-002', 'E-010'], 'a line manager sees the people they manage');
  assert.equal(await refusal(U.lineManager, 'app_hr_person', E.e3), 'not_found', 'and nobody else');
  assert.equal(await refusal(U.outsider, 'app_hr_person', E.e1), 'not_found');
  const loop = await call(U.custodian, 'app_hr_person', E.mgr);
  assert.equal(await refusal(U.custodian, 'app_hr_person_save', E.mgr, loop.version, { manager_id: E.e1 }, null), 'manager_invalid', 'no loop of managers');
});

// ---------------------------------------------------------------- scenario 2
await check('H04 scenario 2: a line manager opens E-001 and sees no salary, bank, ID, health papers or leave reasons', async () => {
  await call(U.custodian, 'app_hr_sensitive_save', E.e1, 0, { basic_salary: '12500.00', allowances: [{ name_en: 'Housing', name_ar: 'سكن', amount: '3125' }],
    bank_name: 'Synthetic Bank', id_type: 'iqama', id_number: '2000000001', id_expiry: day(today, 30) });
  assert.equal(await refusal(U.custodian, 'app_hr_sensitive_save', E.e1, 0, { basic_salary: '1' }), 'version_conflict');
  assert.equal(await refusal(U.custodian, 'app_hr_sensitive_save', E.e1, 1, { iban: 'SA00 1234' }), 'iban_invalid');
  assert.equal(await refusal(U.lineManager, 'app_hr_sensitive_save', E.e1, 1, { basic_salary: '1' }), 'permission_required');
  const idFile = await file(U.custodian, 'restricted', 'iqama.pdf');
  const healthFile = await file(U.custodian, 'restricted', 'medical.pdf');
  await call(U.custodian, 'app_hr_file_add', E.e1, 'identity', idFile);
  await call(U.custodian, 'app_hr_file_add', E.e1, 'health', healthFile);
  await call(U.custodian, 'app_hr_leave_action', 'request', { employee_id: E.e1, type: 'marriage', event_date: day(today, 40), reason: 'Wedding in Abha' });
  const seen = await call(U.lineManager, 'app_hr_person', E.e1);
  assert.equal(seen.sensitive, undefined, 'no salary, bank or ID');
  assert.deepEqual(seen.files, [], 'no ID copy or health paper listed');
  assert.equal(seen.can.sensitive, false); assert.equal(seen.can.health, false);
  const leave = seen.leave[0];
  assert.equal(leave.category, 'other');
  for (const hidden of ['reason', 'type_key', 'event_date', 'pay_split', 'warnings', 'files']) assert.equal(leave[hidden], undefined, hidden);
  assert.ok(!JSON.stringify(seen).includes('Wedding'), 'the reason is nowhere in what the manager gets');
  assert.ok(!JSON.stringify(seen).includes('12500'), 'nor the salary');
  assert.equal(await sees(U.lineManager, idFile), false); assert.equal(await sees(U.lineManager, healthFile), false);
  const hr = await call(U.custodian, 'app_hr_person', E.e1);
  assert.equal(hr.sensitive.basic_salary, '12500.00');
  assert.equal(hr.leave[0].reason, 'Wedding in Abha');
  assert.equal(await sees(U.custodian2, idFile), true, 'a second custodian opens the ID copy');
  assert.equal(await sees(U.sensitiveOnly, idFile), true);
  assert.equal(await sees(U.sensitiveOnly, healthFile), false, 'health papers need their own key');
  assert.equal(await sees(U.owner, healthFile), true, 'system owners open HR files');
  const noHealth = await call(U.sensitiveOnly, 'app_hr_person', E.e1);
  assert.deepEqual(noHealth.files.map((f) => f.kind), ['identity']);
});

// ---------------------------------------------------------------- scenario 3
await check('H05 scenario 3: one day of annual leave from 21 days, approved then cancelled: 21, 20, 21, reversed once', async () => {
  // A working day about 20 days ahead, in this year: from 12 Dec 2026, day 20 fell in January, so the leave came
  // off next year's balance while the check reads this year's, and it failed every late December. Fridays and
  // Saturdays are skipped too.
  let ahead = 20;
  const sameYear = (n) => day(today, n).slice(0, 4) === String(today).slice(0, 4);
  const working = (n) => ![5, 6].includes(new Date(`${day(today, n)}T12:00:00Z`).getUTCDay());
  while (ahead > 0 && !(sameYear(ahead) && working(ahead) && await counts('annual', day(today, ahead)))) ahead--;
  const start = day(today, ahead);
  const bal0 = (await call(U.custodian, 'app_hr_person', E.e1)).balance;
  assert.equal(Number(bal0.balance), 21);
  const r = await call(U.custodian, 'app_hr_leave_action', 'request', { employee_id: E.e1, type: 'annual', starts_on: start, ends_on: start, request_key: 'req-leave-0001' });
  const retry = await call(U.custodian, 'app_hr_leave_action', 'request', { employee_id: E.e1, type: 'annual', starts_on: start, ends_on: start, request_key: 'req-leave-0001' });
  assert.equal(retry.id, r.id); assert.equal(retry.repeated, true);
  assert.equal(r.days, 1);
  const approved = await call(U.lineManager, 'app_hr_leave_action', 'approve', { id: r.id, version: r.version });
  assert.equal(approved.status, 'approved');
  assert.equal(Number((await call(U.custodian, 'app_hr_person', E.e1)).balance.balance), 20);
  const cancelled = await call(U.custodian, 'app_hr_leave_action', 'cancel', { id: r.id, version: approved.version, reason: 'Plans changed' });
  await call(U.custodian, 'app_hr_leave_action', 'cancel', { id: r.id, version: cancelled.version, reason: 'Plans changed' });
  assert.equal(Number((await call(U.custodian, 'app_hr_person', E.e1)).balance.balance), 21);
  const moves = await q(`select kind, days::float d, balance_before::float b, balance_after::float a from app_hr_leave_movements where request_id = $1 order by id`, [r.id]);
  assert.deepEqual(moves, [{ kind: 'debit', d: -1, b: 21, a: 20 }, { kind: 'reversal', d: 1, b: 20, a: 21 }]);
  await assert.rejects(db.query(`update app_hr_leave_movements set days = -2`), /append_only/);
});

await check('H06 nobody approves their own leave; approved leave of a signed-in employee goes to Sales absences and leaves them on cancel', async () => {
  const start = await leaveDay('annual', E.mgr, 30);
  const own = await call(U.lineManager, 'app_hr_leave_action', 'request', { type: 'annual', starts_on: start, ends_on: day(start, 1) });
  assert.equal(await refusal(U.lineManager, 'app_hr_leave_action', 'approve', { id: own.id, version: own.version }), 'own_request');
  const s = await call(U.staff, 'app_hr_leave_action', 'request', { type: 'annual', starts_on: start, ends_on: day(start, 2), reason: 'Family visit' });
  assert.equal(await refusal(U.staff, 'app_hr_leave_action', 'approve', { id: s.id, version: s.version }), 'permission_required');
  const ok = await call(U.lineManager, 'app_hr_leave_action', 'approve', { id: s.id, version: s.version });
  const absence = await q(`select a.user_id, a.starts_at, a.ends_at, a.note from app_member_absences a join app_hr_leave_requests r on r.sales_absence_id = a.id where r.id = $1`, [s.id]);
  assert.equal(absence.length, 1); assert.equal(absence[0].user_id, U.staff);
  assert.ok(!absence[0].note.includes('Family'), 'Sales gets the dates, not the reason');
  await call(U.staff, 'app_hr_leave_action', 'cancel', { id: s.id, version: ok.version, reason: 'Not travelling' });
  assert.equal(await scalar(`select count(*)::int from app_member_absences where user_id = $1`, [U.staff]), 0);
  assert.equal(await refusal(U.staff, 'app_hr_leave_action', 'request', { employee_id: E.e1, type: 'annual', starts_on: start }), 'permission_required',
    'an employee asks only for their own leave');
});

// ---------------------------------------------------------------- scenario 4 and the leave rules
await check('H07 scenario 4: a widow\'s iddah for a Muslim employee defaults to 4 months and 10 days at full pay', async () => {
  const event = '2026-11-01';
  const preview = await call(U.custodian, 'app_hr_leave_preview', E.e2, 'iddah_muslim', null, null, event);
  assert.equal(preview.starts_on, '2026-11-01');
  assert.equal(preview.ends_on, '2027-03-10');
  assert.equal(preview.days, 130);
  assert.deepEqual(preview.pay_split, { full: 130 });
  const other = await call(U.custodian, 'app_hr_leave_preview', E.e2, 'iddah_non_muslim', null, null, event);
  assert.equal(other.ends_on, '2026-11-15'); assert.equal(other.days, 15);
  assert.equal(await refusal(U.custodian, 'app_hr_leave_preview', E.e2, 'iddah_muslim', '2026-11-01', null, null), 'event_date_required');
});

const countedWithin = async (type, from, n) => { for (let k = n; ; k++) if (await counts(type, day(from, k))) return day(from, k); };
await check('H08 sick pay follows the tiers within a year from the first sick day; hard rules refuse', async () => {
  const s1 = day(today, 60);
  const first = await call(U.custodian, 'app_hr_leave_action', 'request', { employee_id: E.e3, type: 'sick', starts_on: s1, ends_on: day(s1, 19) });
  assert.ok(first.warnings.includes('proof_needed'));
  // E-003 has no line manager: the HR Manager (a system owner here) approves.
  await call(U.owner, 'app_hr_leave_action', 'approve', { id: first.id, version: first.version });
  const preview = await call(U.custodian, 'app_hr_leave_preview', E.e3, 'sick', day(s1, 30), day(s1, 49), null);
  assert.equal(preview.pay_split.full, 10); assert.equal(preview.pay_split.three_quarters, 10); assert.equal(preview.pay_split.none, 0);
  assert.equal(await refusal(U.custodian, 'app_hr_leave_action', 'request', { employee_id: E.e3, type: 'annual', starts_on: await countedWithin('annual', s1, 5) }), 'leave_overlaps');
  const recent = await call(U.custodian, 'app_hr_person_save', null, null, { employee_number: 'E-008', name_en: 'Recent Hire', status: 'active', starts_on: day(today, -100) }, null);
  assert.equal(await refusal(U.custodian, 'app_hr_leave_preview', recent.id, 'hajj', day(s1, 90), day(s1, 99), null), 'leave_not_eligible', 'hajj after two years');
  assert.equal(await refusal(U.custodian, 'app_hr_leave_preview', E.mgr, 'hajj', day(s1, 90), day(s1, 110), null), 'leave_too_long');
  const big = await call(U.custodian, 'app_hr_leave_action', 'request', { employee_id: E.e3, type: 'annual', starts_on: day(s1, 100), ends_on: day(s1, 124) });
  assert.ok(big.warnings.includes('balance_short'), 'asking beyond the balance warns');
  assert.equal(await refusal(U.owner, 'app_hr_leave_action', 'approve', { id: big.id, version: big.version }), 'balance_short', 'approving beyond it refuses');
  const adj = await call(U.custodian, 'app_hr_leave_action', 'adjust', { employee_id: E.e3, days: 5, reason: 'Carry-over agreed by the employer' });
  assert.equal(Number(adj.balance), 26);
  assert.equal(await refusal(U.custodian, 'app_hr_leave_action', 'adjust', { employee_id: E.e3, days: 5 }), 'reason_required');
});

// ---------------------------------------------------------------- scenario 5
await check('H09 scenario 5: a file the editor cannot see is refused; HR files go up named', async () => {
  const othersFile = await file(U.outsider, 'restricted', 'not-yours.pdf');
  assert.equal(await refusal(U.custodian, 'app_hr_file_add', E.e1, 'contract', othersFile), 'file_not_yours');
  const open = await file(U.custodian, 'internal', 'open.pdf');
  assert.equal(await refusal(U.custodian, 'app_hr_file_add', E.e1, 'contract', open), 'file_not_restricted');
  const mine = await file(U.custodian, 'restricted', 'contract.pdf');
  const added = await call(U.custodian, 'app_hr_file_add', E.e1, 'contract', mine);
  assert.equal((await call(U.custodian, 'app_hr_file_add', E.e1, 'contract', mine)).repeated, true);
  assert.equal(await refusal(U.lineManager, 'app_hr_file_add', E.e1, 'contract', mine), 'permission_required');
  await call(U.custodian2, 'app_hr_file_remove', added.id, 'Replaced by the signed copy');
  assert.equal(await sees(U.custodian2, mine), false, 'a removed paper opens to nobody but its uploader');
  assert.equal(await sees(U.custodian, mine), true);
});

// ---------------------------------------------------------------- jobs (ruling 11)
await check('H10 HR approves a new job and its budget, a second person; nobody is hired into an unapproved or full job', async () => {
  const job = await call(U.lineManager, 'app_hr_job_action', 'save', { title_en: 'Site supervisor', title_ar: 'مشرف موقع', start_date: day(today, 14),
    budget: '180000', headcount: 1, project_id: project, request_key: 'req-job-0001' });
  assert.equal(job.number, 'J-0001'); assert.equal(job.budget, '180000.00');
  assert.equal(job.project.name, 'Synthetic Tower');
  const submitted = await call(U.lineManager, 'app_hr_job_action', 'submit', { id: job.id, version: job.version });
  assert.equal(await refusal(U.lineManager, 'app_hr_job_action', 'approve', { id: job.id, version: submitted.version }), 'permission_required');
  const approved = await call(U.custodian, 'app_hr_job_action', 'approve', { id: job.id, version: submitted.version, note: 'Within the year\'s plan' });
  assert.equal(approved.status, 'approved');
  E.job = job.id;
  const own = await call(U.custodian, 'app_hr_job_action', 'save', { title_en: 'HR assistant', start_date: day(today, 30), budget: '90000' });
  const ownSent = await call(U.custodian, 'app_hr_job_action', 'submit', { id: own.id, version: own.version });
  assert.equal(await refusal(U.custodian, 'app_hr_job_action', 'approve', { id: own.id, version: ownSent.version }), 'own_job');
  E.draftJob = own.id;
  assert.deepEqual((await call(U.lineManager, 'app_hr_jobs', {})).jobs.map((j) => j.number), ['J-0001'], 'a proposer sees their own jobs');
  const joiner = await call(U.custodian, 'app_hr_person_save', null, null, { employee_number: 'E-005', name_en: 'New Joiner', manager_id: E.mgr }, null);
  E.e5 = joiner.id;
  assert.equal(joiner.status, 'joining');
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'open', { kind: 'joining', employee_id: E.e5, job_id: E.draftJob, target_date: day(today, 14) }), 'job_not_approved');
});

// ---------------------------------------------------------------- joining and Team & Access
const tasksOf = (c) => Object.fromEntries(c.tasks.map((t) => [t.key, t]));
await check('H11 joining: ready only when every required item is done; the sign-in request goes to Team & Access, who answer', async () => {
  let c = await call(U.custodian, 'app_hr_case_action', 'open', { kind: 'joining', employee_id: E.e5, job_id: E.job, target_date: day(today, 14), request_key: 'req-case-0001' });
  assert.equal((await call(U.custodian, 'app_hr_case_action', 'open', { kind: 'joining', employee_id: E.e5, job_id: E.job, target_date: day(today, 14), request_key: 'req-case-0001' })).id, c.id);
  E.join = c.id;
  const other = await call(U.custodian, 'app_hr_person_save', null, null, { employee_number: 'E-006', name_en: 'Second Joiner' }, null);
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'open', { kind: 'joining', employee_id: other.id, job_id: E.job, target_date: day(today, 14) }), 'job_full');
  assert.equal(c.ready, false);
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'complete', { case_id: c.id, version: c.version }), 'tasks_open');
  let t = tasksOf(c);
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'task_done', { task_id: t.contract.id }), 'evidence_required');
  const contract = await file(U.custodian, 'restricted', 'signed-contract.pdf');
  await call(U.custodian, 'app_hr_case_action', 'task_done', { task_id: t.contract.id, file_id: contract });
  assert.equal(await sees(U.custodian2, contract), true, 'checklist evidence opens to whoever runs checklists');
  assert.equal(await sees(U.lineManager, contract), false);
  // R19-B-2: an item goes only to someone who will see it (runs checklists or opens My HR), and the picker says who.
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'task_assign', { task_id: t.bank.id, owner_user_id: U.outsider, due_on: day(today, 7) }), 'owner_cannot_see');
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'task_add', { case_id: c.id, title_ar: 'بند', title_en: 'Item', owner_user_id: U.teamAccess }), 'owner_cannot_see');
  const picker = await call(U.custodian, 'app_hr_staff');
  for (const u of picker) {
    const sees = (await sqlAs(U.custodian, `select exists (select 1 from unnest(array['hr.cases.manage','hr.leave.request','hr.time.record']) k
      where app_private.user_scope(app_private.workspace_of_kind('hr'), $1, k) <> 'none') v`, [u.id]))[0].v;
    assert.equal(u.sees_items, sees, `the picker and the guard agree for ${u.id}`);
  }
  assert.equal(picker.find((u) => u.id === U.outsider).sees_items, false);
  assert.equal(picker.find((u) => u.id === U.staff).sees_items, true);
  await call(U.custodian, 'app_hr_case_action', 'task_assign', { task_id: t.bank.id, owner_user_id: U.staff, due_on: day(today, 7) });
  const myTasks = (await call(U.staff, 'app_hr_my')).tasks;
  assert.deepEqual(myTasks.map((x) => x.key), ['bank']);
  // The item's owner reads the checklist's kind, date and person and their own item: no job, budget, terms or answers.
  const seen = await call(U.staff, 'app_hr_case', c.id);
  assert.equal(seen.limited, true); assert.deepEqual(seen.tasks.map((x) => x.key), ['bank']);
  assert.equal(seen.job, undefined); assert.deepEqual(seen.terms, []); assert.equal(seen.note, undefined); assert.equal(seen.can.manage, false);
  assert.equal(seen.tasks[0].handoff, undefined);
  const after = await call(U.staff, 'app_hr_case_action', 'task_done', { task_id: t.bank.id });
  assert.equal(after.limited, true, 'what the action returns is the same narrow view');
  assert.equal(await refusal(U.staff, 'app_hr_case_action', 'task_done', { task_id: t.identity.id }), 'not_found', 'only their own item');
  assert.equal(await refusal(U.outsider, 'app_hr_case', c.id), 'not_found');
  await call(U.custodian, 'app_hr_case_action', 'task_done', { task_id: t.identity.id, file_id: await file(U.custodian) });
  c = await call(U.custodian, 'app_hr_case_action', 'request_access', { case_id: c.id, workspace_kind: 'sales', date: day(today, 14) });
  t = tasksOf(c);
  const h = await scalar(`select to_jsonb(h) from app_handoffs h where h.id = $1`, [t.access.handoff.id]);
  assert.deepEqual(Object.keys(h.payload).sort(), ['action', 'date', 'employee_id', 'employee_number', 'workspace_kind']);
  assert.equal(h.payload.action, 'grant'); assert.equal(h.payload.employee_number, 'E-005');
  assert.equal(c.ready, false, 'the access item waits for its answer');
  const list = await call(U.teamAccess, 'app_hr_access_requests', null);
  assert.equal(list.length, 1); assert.equal(list[0].can.answer, true); assert.equal(list[0].employee.employee_number, 'E-005');
  assert.equal(await refusal(U.teamAccess, 'app_hr_people', {}), 'permission_required', 'Team & Access sees the request, not HR records');
  assert.equal(await refusal(U.custodian, 'app_hr_access_answer', h.id, 'done', null), 'permission_required', 'HR does not answer its own request');
  assert.equal(await refusal(U.teamAccess, 'app_hr_access_answer', h.id, 'refused', null), 'reason_required');
  await call(U.teamAccess, 'app_hr_access_answer', h.id, 'done', 'Invited to Sales');
  c = await call(U.custodian, 'app_hr_case', c.id);
  assert.equal(tasksOf(c).access.done, true);
  assert.equal(c.ready, true);
  c = await call(U.custodian, 'app_hr_case_action', 'complete', { case_id: c.id, version: c.version });
  assert.equal(c.status, 'done');
  const e5 = await call(U.custodian, 'app_hr_person', E.e5);
  assert.equal(e5.status, 'active');
  assert.equal(e5.periods.length, 1); assert.equal(e5.periods[0].job.number, 'J-0001');
});

await check('H12 a refused access request is sent again as the next round', async () => {
  const p = await call(U.custodian, 'app_hr_person_save', null, null, { employee_number: 'E-007', name_en: 'Change Case', status: 'active', starts_on: '2022-05-01' }, null);
  let c = await call(U.custodian, 'app_hr_case_action', 'open', { kind: 'change', employee_id: p.id, target_date: day(today, 3), reason: 'terms_change' });
  c = await call(U.custodian, 'app_hr_case_action', 'request_access', { case_id: c.id, workspace_kind: 'inventory' });
  const first = tasksOf(c).access.handoff;
  await call(U.teamAccess, 'app_hr_access_answer', first.id, 'refused', 'Inventory is not used by this role');
  c = await call(U.custodian, 'app_hr_case', c.id);
  assert.equal(tasksOf(c).access.done, false); assert.equal(tasksOf(c).access.handoff.status, 'refused');
  c = await call(U.custodian, 'app_hr_case_action', 'request_access', { case_id: c.id, workspace_kind: 'sales' });
  const second = tasksOf(c).access.handoff;
  assert.notEqual(second.id, first.id); assert.equal(second.source_version, 2);
  E.change = c.id; E.e7 = p.id;
});

// ---------------------------------------------------------------- terms to Legal
await check('H13 terms go to Legal as ids only; while Legal is not set up a second person records evidence, and its recorder does not complete', async () => {
  const terms = await file(U.custodian, 'restricted', 'terms-v1.pdf');
  let c = await call(U.custodian, 'app_hr_case_action', 'add_terms', { case_id: E.change, file_id: terms, effective_from: day(today, 3), summary_en: 'New allowance' });
  const tm = c.terms[0];
  c = await call(U.custodian, 'app_hr_case_action', 'send_terms_review', { case_id: E.change, terms_id: tm.id });
  const h = await scalar(`select to_jsonb(h) from app_handoffs h where h.type = 'hr_terms_review' and h.source_id = $1`, [E.change]);
  assert.deepEqual(h.payload, { case_id: E.change, terms_id: tm.id, terms_version: 1 }, 'no terms text, no salary');
  assert.equal(h.source_version, 1);
  assert.equal(await refusal(U.custodian, 'app_handoff_record_evidence', h.id, today, 'Legal cleared by email', null), 'evidence_by_sender');
  const email = await file(U.custodian2, 'restricted', 'legal-email.pdf');
  await call(U.custodian2, 'app_handoff_record_evidence', h.id, today, 'Legal cleared the terms by email', email);
  // HR sent it, so HR's rule decides (owner D-4): the paper opens to HR's checklist people, not to others who see the handoff.
  assert.equal(await sees(U.custodian, email), true, 'a colleague who runs checklists opens the evidence');
  assert.equal(await sees(U.lineManager, email), false);
  assert.equal(await sees(U.payroll, email), false);
  c = await call(U.custodian, 'app_hr_case', E.change);
  assert.equal(tasksOf(c).legal.done, true);
  assert.equal(tasksOf(c).legal.handoff.evidence_file_id, email, 'the checklist shows the evidence paper');
  for (const t of c.tasks.filter((x) => x.link === 'none' && !x.done)) await call(U.custodian, 'app_hr_case_action', 'task_done', { task_id: t.id, file_id: await file(U.custodian) });
  await call(U.teamAccess, 'app_hr_access_answer', tasksOf(c).access.handoff.id, 'done', null);
  c = await call(U.custodian, 'app_hr_case', E.change);
  assert.equal(await refusal(U.custodian2, 'app_hr_case_action', 'complete', { case_id: E.change, version: c.version }), 'evidence_by_self');
  c = await call(U.custodian, 'app_hr_case_action', 'complete', { case_id: E.change, version: c.version });
  assert.equal(c.status, 'done');
});

await check('H14 once Legal is set up, its reviewer reads that case\'s terms and their file, answers in the app, and evidence is refused', async () => {
  // Legal's own release adds its receiving key; here only so a reviewer can hold it.
  await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
    VALUES ('legal.agreements.view', 'legal', false, false, 'See agreements', 'عرض الاتفاقيات', 1)`);
  await giveRole('legal', 'test_reviewer', ['legal.agreements.view'], [U.legal, U.legal2]);
  let c = await call(U.custodian, 'app_hr_case_action', 'open', { kind: 'leaving', employee_id: E.e7, target_date: day(monthStart, 27), reason: 'termination', contested: true });
  const terms = await file(U.custodian, 'restricted', 'exit-terms.pdf');
  c = await call(U.custodian, 'app_hr_case_action', 'add_terms', { case_id: c.id, file_id: terms });
  c = await call(U.custodian, 'app_hr_case_action', 'send_terms_review', { case_id: c.id, terms_id: c.terms[0].id });
  const h = c.terms[0].review;
  assert.equal(h.receiver_on, true);
  assert.equal(await refusal(U.custodian2, 'app_handoff_record_evidence', h.id, today, 'Cleared by email', null), 'receiver_on');
  assert.equal(await sees(U.legal, terms), true, 'Legal opens the terms under review');
  const other = await file(U.custodian, 'restricted', 'other-terms.pdf');
  await call(U.custodian, 'app_hr_case_action', 'add_terms', { case_id: E.join, file_id: other }).catch(() => null);
  assert.equal(await sees(U.legal, other), false, 'but not terms of another case');
  assert.equal(await sees(U.lineManager, terms), false);
  const read = await call(U.legal, 'app_hr_terms_for_review', h.id);
  assert.equal(read.terms.file_id, terms); assert.equal(read.case.contested, true);
  assert.equal(read.employee.employee_number, 'E-007');
  assert.equal(await refusal(U.outsider, 'app_hr_terms_for_review', h.id), 'not_found');
  // Legal's own rule, once Legal is released: only the assigned reviewer of the request made from it.
  await db.exec(`CREATE FUNCTION app_private.legal_reviews_handoff(p uuid) RETURNS boolean LANGUAGE sql STABLE AS
    $$ SELECT app_private.app_user_id() = '${U.legal}'::uuid $$`);
  assert.equal(await sees(U.legal2, terms), false, 'another Legal colleague who is not the reviewer does not');
  assert.equal(await refusal(U.legal2, 'app_hr_terms_for_review', h.id), 'not_found');
  assert.equal(await sees(U.legal, terms), true);
  await db.exec(`DROP FUNCTION app_private.legal_reviews_handoff(uuid)`);
  await sqlAs(U.legal, `select app_private.handoff_answer($1, 'changes_required', '{"notes": "Notice period"}')`, [h.id]);
  assert.equal(await sees(U.legal, terms), false, 'once Legal has answered, the terms close to Legal again');
  c = await call(U.custodian, 'app_hr_case', c.id);
  assert.equal(tasksOf(c).legal.done, false, 'changes required keeps the item open');
  const v2 = await file(U.custodian, 'restricted', 'exit-terms-v2.pdf');
  c = await call(U.custodian, 'app_hr_case_action', 'add_terms', { case_id: c.id, file_id: v2 });
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'send_terms_review', { case_id: c.id, terms_id: c.terms[1].id }), 'terms_outdated');
  c = await call(U.custodian, 'app_hr_case_action', 'send_terms_review', { case_id: c.id, terms_id: c.terms[0].id });
  const h2 = c.terms[0].review;
  await sqlAs(U.legal, `select app_private.handoff_answer($1, 'cleared', '{"clearance_id": "00000000-0000-4000-8000-000000000777", "version": 2}')`, [h2.id]);
  c = await call(U.custodian, 'app_hr_case', c.id);
  assert.equal(tasksOf(c).legal.done, true);
  E.leave7 = c.id;
});

// ---------------------------------------------------------------- scenario 7 and the pay packs
await check('H15 scenario 7: E-001 marked as left stays open until the access removal and the pack receipt are recorded', async () => {
  const e1 = await call(U.custodian, 'app_hr_person', E.e1);
  await call(U.custodian, 'app_hr_person_save', E.e1, e1.version, { user_id: U.leaver }, null);
  let c = await call(U.custodian, 'app_hr_case_action', 'open', { kind: 'leaving', employee_id: E.e1, target_date: day(monthStart, 25), reason: 'resignation' });
  E.leave1 = c.id;
  assert.equal((await call(U.custodian, 'app_hr_person', E.e1)).status, 'leaving');
  const t = tasksOf(c);
  assert.ok(t.access && t.final_pay, 'access removal and the last pack are on the list');
  for (const x of c.tasks.filter((y) => y.link === 'none' && y.required)) await call(U.custodian, 'app_hr_case_action', 'task_done', { task_id: x.id, file_id: await file(U.custodian) });
  c = await call(U.custodian, 'app_hr_case', c.id);
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'complete', { case_id: c.id, version: c.version }), 'tasks_open');
  c = await call(U.custodian, 'app_hr_case_action', 'request_access', { case_id: c.id });
  const h = tasksOf(c).access.handoff;
  assert.equal((await scalar(`select payload->>'action' from app_handoffs where id = $1`, [h.id])), 'remove');
  await call(U.teamAccess, 'app_hr_access_answer', h.id, 'done', 'Sign-in disabled');
  c = await call(U.custodian, 'app_hr_case', c.id);
  assert.equal(tasksOf(c).access.done, true);
  assert.equal(await refusal(U.custodian, 'app_hr_case_action', 'complete', { case_id: c.id, version: c.version }), 'tasks_open', 'still waiting for the pack receipt');
});

const pack = {};
await check('H16 scenario 6: freezing this month twice is one revision; a received pack changes only through a linked adjustment', async () => {
  assert.equal(await refusal(U.custodian, 'app_hr_pack_freeze', day(monthStart, 40).slice(0, 7), null), 'period_future');
  const first = await call(U.custodian, 'app_hr_pack_freeze', month, 'req-pack-0001');
  const second = await call(U.custodian, 'app_hr_pack_freeze', month, null);
  assert.equal(second.id, first.id); assert.equal(second.repeated, true); assert.equal(first.revision, 1);
  const rows = (await call(U.payroll, 'app_hr_pack', first.id)).rows;
  const e1row = rows.find((r) => r.employee_number === 'E-001');
  assert.equal(e1row.final, true, 'the leaver\'s last month');
  assert.equal(e1row.basic_salary, '12500.00'); assert.equal(e1row.allowances_total, '3125.00');
  assert.ok(!('iban' in e1row) && !('id_number' in e1row), 'no bank or ID in the pack');
  assert.equal(await refusal(U.payroll, 'app_hr_pack_receive', first.id, 'accepted', 'PR-2026-11', null), 'export_missing');
  const csv = await file(U.custodian, 'restricted', `pay-inputs-${month}-r1.csv`);
  await call(U.custodian, 'app_hr_pack_export', first.id, csv);
  assert.equal(await sees(U.payroll, csv), true, 'the payroll reviewer opens the export');
  assert.equal(await sees(U.lineManager, csv), false);
  assert.equal(await refusal(U.custodian, 'app_hr_pack_receive', first.id, 'accepted', 'X', null), 'permission_required');
  assert.equal(await refusal(U.payroll, 'app_hr_pack_receive', first.id, 'accepted', '  ', null), 'reference_required');
  const got = await call(U.payroll, 'app_hr_pack_receive', first.id, 'accepted', 'PR-2026-11', null);
  assert.equal(got.status, 'accepted');
  pack.first = first.id;
  // Something in the month changes after the receipt: a time entry is recorded and approved.
  const entry = await call(U.staff, 'app_hr_time_action', 'record', { work_date: monthStart <= today ? monthStart : today, minutes: 480, kind: 'overtime' });
  await call(U.lineManager, 'app_hr_time_action', 'approve', { id: entry.id, version: entry.version });
  const adj = await call(U.custodian, 'app_hr_pack_freeze', month, null);
  assert.equal(adj.kind, 'adjustment'); assert.equal(adj.revision, 2); assert.equal(adj.adjusts.id, first.id);
  assert.equal((await call(U.custodian, 'app_hr_pack_freeze', month, null)).id, adj.id, 'freezing again repeats the adjustment');
  const adjRows = (await call(U.custodian, 'app_hr_pack', adj.id)).rows;
  assert.deepEqual(adjRows.map((r) => r.employee_number), ['E-002'], 'only what moved');
  assert.equal(adjRows[0].overtime_minutes, 480); assert.equal(adjRows[0].previous.overtime_minutes, 0);
  assert.equal(await scalar(`select status from app_hr_pay_packs where id = $1`, [first.id]), 'accepted', 'the received pack is unchanged');
  pack.adj = adj.id;
});

await check('H17 the leaver\'s checklist completes after the receipt; whoever froze a pack does not receive it', async () => {
  let c = await call(U.custodian, 'app_hr_case', E.leave1);
  assert.equal(tasksOf(c).final_pay.done, true);
  c = await call(U.custodian, 'app_hr_case_action', 'complete', { case_id: E.leave1, version: c.version });
  assert.equal(c.status, 'done');
  const e1 = await call(U.custodian, 'app_hr_person', E.e1);
  assert.equal(e1.status, 'left'); assert.equal(e1.periods.at(-1).ends_on, day(monthStart, 25));
  // Her last day is now on record, so the month moved again: a new adjustment replaces the one still waiting.
  const rev3 = await call(U.owner, 'app_hr_pack_freeze', month, null);
  assert.equal(rev3.revision, 3); assert.equal(rev3.kind, 'adjustment'); assert.equal(rev3.adjusts.id, pack.first);
  assert.equal(await scalar(`select status from app_hr_pay_packs where id = $1`, [pack.adj]), 'superseded');
  const left = (await call(U.owner, 'app_hr_pack', rev3.id)).rows.find((r) => r.employee_number === 'E-001');
  assert.equal(left.left_on, day(monthStart, 25)); assert.equal(left.previous.left_on, null);
  pack.adj = rev3.id;
  await call(U.owner, 'app_hr_pack_export', pack.adj, await file(U.owner, 'restricted', 'adj.csv'));
  assert.equal(await refusal(U.owner, 'app_hr_pack_receive', pack.adj, 'accepted', 'PR-ADJ', null), 'four_eyes_required');
  assert.equal(await refusal(U.payroll, 'app_hr_pack_receive', pack.adj, 'rejected', 'PR-ADJ', null), 'reason_required');
  assert.equal((await call(U.payroll, 'app_hr_pack_receive', pack.adj, 'rejected', 'PR-ADJ', 'Overtime needs a second look')).status, 'rejected');
});

// ---------------------------------------------------------------- time
await check('H18 time: a recorded day keeps its original beside an approved correction; nobody approves their own', async () => {
  const d = day(today, -2);
  const x = await call(U.staff, 'app_hr_time_action', 'record', { work_date: d, minutes: 480 });
  assert.equal((await call(U.staff, 'app_hr_time_action', 'record', { work_date: d, minutes: 480 })).repeated, true);
  assert.equal(await refusal(U.staff, 'app_hr_time_action', 'record', { work_date: d, minutes: 450 }), 'time_exists');
  assert.equal(await refusal(U.staff, 'app_hr_time_action', 'record', { work_date: day(today, 1), minutes: 60 }), 'time_future');
  assert.equal(await refusal(U.staff, 'app_hr_time_action', 'approve', { id: x.id, version: x.version }), 'permission_required');
  await call(U.staff, 'app_hr_time_action', 'correct', { id: x.id, to_minutes: 420, reason: 'Left early for a clinic visit' });
  assert.equal(await refusal(U.staff, 'app_hr_time_action', 'correct', { id: x.id, to_minutes: 400, reason: 'Again' }), 'correction_open');
  const waiting = await call(U.lineManager, 'app_hr_time', {});
  assert.equal(waiting.corrections.length, 1);
  await call(U.lineManager, 'app_hr_time_action', 'correction_approve', { id: waiting.corrections[0].id });
  const row = await q(`select original_minutes, minutes from app_hr_time_entries where id = $1`, [x.id]);
  assert.deepEqual(row[0], { original_minutes: 480, minutes: 420 });
  const own = await call(U.lineManager, 'app_hr_time_action', 'record', { work_date: d, minutes: 500 });
  assert.equal(await refusal(U.lineManager, 'app_hr_time_action', 'approve', { id: own.id, version: own.version }), 'own_request');
});

// ---------------------------------------------------------------- assignments, availability and cover
await check('H19 assignments grant nothing; approved leave asks the project team for cover; availability shows dates, never why', async () => {
  const a = await call(U.custodian, 'app_hr_assignment_action', 'save', { employee_id: E.e2, project_id: project, role: 'Site engineer', from_date: today });
  assert.equal(a.project.name, 'Synthetic Tower');
  assert.equal(await refusal(U.staff, 'app_hr_assignments', {}), 'permission_required', 'being assigned opens nothing');
  const start = day(today, 50);
  const r = await call(U.staff, 'app_hr_leave_action', 'request', { type: 'sick', starts_on: start, ends_on: day(start, 2), reason: 'Surgery' });
  await call(U.lineManager, 'app_hr_leave_action', 'approve', { id: r.id, version: r.version });
  const av = await call(U.lineManager, 'app_hr_availability', start, day(start, 10));
  const p = av.people.find((x) => x.employee.employee_number === 'E-002');
  assert.deepEqual(p.away, [{ from: start, to: day(start, 2) }]);
  assert.ok(!JSON.stringify(av).includes('Surgery') && !JSON.stringify(av).includes('sick'), 'no reason and no type');
  assert.ok(!av.people.some((x) => x.employee.employee_number === 'E-003'), 'only the people they manage');
  assert.equal(av.cover.length, 1); assert.equal(av.cover[0].status, 'needed');
  // R19-B-5: line managers plan cover for the people they manage, from among them; HR for everyone.
  assert.equal(av.can.cover, true); assert.equal(av.cover[0].can_decide, true);
  assert.equal(await refusal(U.lineManager, 'app_hr_cover_decide', av.cover[0].id, av.cover[0].version, 'accepted', E.e3, null), 'cover_not_reached',
    'the cover comes from the people they manage, with its own words (R23-U-2)');
  assert.ok(av.people.every((x) => x.can_cover === true), 'everyone the line manager sees is someone they may name');
  assert.equal(await refusal(U.staff, 'app_hr_cover_decide', av.cover[0].id, av.cover[0].version, 'accepted', null, null), 'permission_required');
  const lmCover = await call(U.lineManager, 'app_hr_cover_decide', av.cover[0].id, av.cover[0].version, 'replacement_needed', null, 'Needs someone on site');
  assert.equal(lmCover.status, 'replacement_needed');
  const cv = await call(U.custodian, 'app_hr_cover_decide', lmCover.id, lmCover.version, 'accepted', E.e3, 'E-003 covers the site');
  assert.equal(cv.status, 'accepted');
  assert.equal((await call(U.lineManager, 'app_hr_today')).cover_needed, 0);
  const ended = await call(U.custodian, 'app_hr_assignment_action', 'end', { id: a.id, version: a.version, to_date: day(today, 90), reason: 'Phase handed over' });
  assert.equal(ended.status, 'ended');
  assert.ok((await q(`select 1 from app_hr_log where entity = 'assignment' and entity_id = $1 and action = 'ended'`, [a.id])).length === 1, 'the dated history is kept');
});

// ---------------------------------------------------------------- settings, policies, history
await check('H20 settings: only hr.settings; switching HR off needs a reason and stops changes until it is back on', async () => {
  assert.equal(await refusal(U.custodian, 'app_hr_settings_save', { leave_year: 'calendar' }, null, null), 'permission_required');
  assert.equal(await refusal(U.owner, 'app_hr_settings_save', { leave_year: 'monthly' }, null, null), 'invalid_field');
  assert.equal(await refusal(U.owner, 'app_hr_settings_save', { holidays: [{ from: '2027-03-20', to: '2027-03-23' }] }, null, null), 'invalid_field');
  const s = await call(U.owner, 'app_hr_settings_save', { holidays: [{ from: '2027-03-20', to: '2027-03-23', name_ar: 'عيد الفطر', name_en: 'Eid al-Fitr' }] }, null, null);
  assert.equal(s.holidays.length, 1);
  const lm = await call(U.lineManager, 'app_hr_settings');
  assert.equal(lm.joining_tasks, undefined, 'checklist templates are for whoever runs them');
  assert.equal(await refusal(U.owner, 'app_hr_settings_save', {}, false, ' '), 'reason_required');
  await call(U.owner, 'app_hr_settings_save', {}, false, 'Year-end audit');
  assert.equal(await refusal(U.custodian, 'app_hr_person_save', null, null, { employee_number: 'E-020', name_en: 'Paused' }, null), 'hr_off');
  assert.ok(await call(U.custodian, 'app_hr_people', {}), 'reading still works');
  await call(U.owner, 'app_hr_settings_save', {}, true, null);
  // Annual leave counts the holiday as an extension (not a leave day). For somebody without leave of their own in this
  // file, so no other check's leave can fall on these days.
  const pre = await call(U.custodian, 'app_hr_leave_preview', E.e5, 'annual', '2027-03-19', '2027-03-24', null);
  assert.equal(pre.days, 2, 'six calendar days, four of them Eid');
});

await check('H21 the policy table: HR edits every row with hr.leave.policies, and the history keeps what it was', async () => {
  const types = await call(U.custodian, 'app_hr_leave_types');
  const annual = types.find((t) => t.key === 'annual');
  assert.equal(await refusal(U.custodian, 'app_hr_leave_type_save', 'annual', annual.version, { counting: 'working' }), 'permission_required');
  const saved = await call(U.owner, 'app_hr_leave_type_save', 'annual', annual.version, { counting: 'working' });
  assert.equal(saved.counting, 'working'); assert.equal(saved.version, annual.version + 1);
  assert.equal(await refusal(U.owner, 'app_hr_leave_type_save', 'annual', annual.version, { counting: 'calendar' }), 'version_conflict');
  const wk = await call(U.custodian, 'app_hr_leave_preview', E.e5, 'annual', '2027-04-01', '2027-04-07', null);
  assert.equal(wk.days, 5, 'Friday and Saturday are rest days');
  await call(U.owner, 'app_hr_leave_type_save', 'annual', saved.version, { counting: 'calendar' });
});

await check('H22 history: who changed what, never the values of salary, bank or ID', async () => {
  assert.equal(await refusal(U.lineManager, 'app_hr_history', 'employee', E.e1, 50), 'permission_required');
  const h = await call(U.custodian, 'app_hr_history', 'employee', E.e1, 200);
  const sens = h.find((x) => x.action === 'sensitive_changed');
  assert.deepEqual(sens.details.fields.sort(), ['allowances', 'bank_name', 'basic_salary', 'id_expiry', 'id_number', 'id_type']);
  assert.ok(!JSON.stringify(h).includes('12500') && !JSON.stringify(h).includes('2000000001'), 'no values');
  await assert.rejects(db.query(`update app_hr_log set action = 'x'`), /append_only/);
});

await check('H23 Today counts what waits for each person', async () => {
  const start = await leaveDay('annual', E.e2, 70);
  await call(U.custodian, 'app_hr_sensitive_save', E.e2, 0, { id_type: 'national_id', id_number: '1000000002', id_expiry: day(today, 20) });
  await call(U.staff, 'app_hr_leave_action', 'request', { type: 'annual', starts_on: start, ends_on: start });
  const lm = await call(U.lineManager, 'app_hr_today');
  assert.equal(lm.leave_to_approve, 1);
  assert.equal(lm.leave_to_validate, undefined, 'a line manager does not validate');
  const hr = await call(U.custodian, 'app_hr_today');
  assert.ok(hr.leave_to_validate >= 1); assert.ok(hr.ids_expiring >= 1);
  assert.equal((await call(U.payroll, 'app_hr_today')).packs_to_receive, 0);
  assert.equal(await refusal(U.outsider, 'app_hr_today'), 'permission_required');
});

await check('H25 the HR read rule is what file_visible_now and file_attachable see, person by person and file by file', async () => {
  const files = (await q(`select distinct file_id from app_hr_files union select file_id from app_hr_terms
    union select export_file_id from app_hr_pay_packs where export_file_id is not null`)).map((r) => r.file_id);
  assert.ok(files.length >= 10);
  for (const user of [U.custodian, U.custodian2, U.lineManager, U.staff, U.payroll, U.legal, U.legal2, U.sensitiveOnly, U.outsider, U.owner]) {
    for (const f of files) {
      const own = await sees(user, f);
      const fn = (await sqlAs(user, 'select app_private.file_visible_now($1) v', [f]))[0].v;
      const attach = (await sqlAs(user, 'select app_private.file_attachable($1) v', [f]))[0].v;
      assert.equal(fn, own, `file_visible_now matches the person's own query (${user} / ${f})`);
      assert.equal(attach, own || (await scalar('select uploaded_by_user_id = $2 from files where id = $1', [f, user])) || user === U.owner, `file_attachable (${user} / ${f})`);
    }
  }
  // HR keeps every paper it attaches (owner, D-6 release): no other workspace's handoff or bank check opens it.
  const kept = await q(`select f.file_id, k.kept_by from (select file_id from app_hr_files union select file_id from app_hr_terms
    union select export_file_id from app_hr_pay_packs where export_file_id is not null) f left join app_file_kept k on k.file_id = f.file_id`);
  assert.ok(kept.length >= 10 && kept.every((r) => r.kept_by === 'hr'), 'every HR paper is listed as kept by HR');
  const open = await file(U.custodian, 'internal', 'not-hr.pdf');
  // Past the attach guard (which refuses it), to show the read rule would not open it either.
  await db.exec(`ALTER TABLE app_hr_files DISABLE TRIGGER app_hr_files_attach_guard`);
  await db.query(`insert into app_hr_files(employee_id, entity, entity_id, file_id, kind, added_by) values ($1, 'employee', $1, $2, 'document', null)`, [E.e2, open]);
  await db.exec(`ALTER TABLE app_hr_files ENABLE TRIGGER app_hr_files_attach_guard`);
  assert.equal(await sees(U.custodian2, open), false, 'the rule opens named files only');
});

await check('H24 browsers cannot read HR tables or call the internal functions', async () => {
  for (const t of ['app_hr_employees', 'app_hr_sensitive', 'app_hr_leave_requests', 'app_hr_pay_pack_rows', 'app_hr_log']) {
    assert.match(String(await browserRefusal(U.custodian, `select * from ${t}`)), /permission denied/, t);
  }
  assert.match(String(await browserRefusal(U.custodian, `select app_private.hr_pack_lines(current_date)`)), /permission denied/);
  assert.match(String(await browserRefusal(U.custodian, `select app_private.hr_sales_absence(null::app_hr_leave_requests, true)`)), /permission denied/);
});

await check('H26 acting follows the acting side\'s key, and a key without scopes held at \'own\' counts as \'all\'', async () => {
  // A role row that stores the unscoped hr.cases.manage at 'own' still reaches every HR handoff (groundwork, review round 9).
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
    values ($1, 'test_cases_own', 'test_cases_own', 'test_cases_own', 'test', 91) returning id`, [await ws('hr')]);
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'hr.cases.manage', 'own'), ($1, 'hr.people.view', 'own')`, [role]);
  await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [await member('hr', U.casesOwn), role]);
  assert.equal((await sqlAs(U.casesOwn, `select app_private.hr_scope('hr.cases.manage') s`))[0].s, 'all');
  assert.equal((await sqlAs(U.casesOwn, `select app_private.hr_scope('hr.people.view') s`))[0].s, 'own', 'a scoped key keeps its scope');
  const p = await call(U.custodian, 'app_hr_person_save', null, null, { employee_number: 'E-009', name_en: 'Scope Case', status: 'active', starts_on: '2023-02-01' }, null);
  let c = await call(U.custodian, 'app_hr_case_action', 'open', { kind: 'change', employee_id: p.id, target_date: day(today, 5), reason: 'terms_change' });
  c = await call(U.custodian, 'app_hr_case_action', 'request_access', { case_id: c.id, workspace_kind: 'sales' });
  const h = tasksOf(c).access.handoff;
  assert.equal(h.can_withdraw, true, 'the sender may withdraw');
  // Sent by someone else and never worked on by this person, yet the 'own' row of an unscoped key reaches it.
  c = await call(U.casesOwn, 'app_hr_case', c.id);
  assert.equal(tasksOf(c).access.handoff.can_withdraw, true);
  const list = await call(U.teamAccess, 'app_hr_access_requests', ['open']);
  assert.equal(list.find((r) => r.id === h.id).can.answer, true, 'Team & Access answers with its receiving key');
  assert.equal((await call(U.custodian, 'app_hr_access_requests', ['open'])).find((r) => r.id === h.id).can.answer, false,
    'the sending side sees it but does not answer');
  // HR's list and checklist work out scopes once per call; what they say each reader may do is what the
  // groundwork's own reader (handoff_json, one handoff at a time) says.
  for (const who of [U.teamAccess, U.custodian, U.casesOwn]) {
    const one = await call(who, 'app_handoff_get', h.id);
    const row = (await call(who, 'app_hr_access_requests', null)).find((r) => r.id === h.id);
    assert.deepEqual({ can: row.can, receiver_on: row.receiver_on }, { can: one.can, receiver_on: one.receiver_on }, `list flags for ${who}`);
    if (who !== U.teamAccess) {
      const item = tasksOf((await call(who, 'app_hr_cases', { status: 'open' })).cases.find((x) => x.id === c.id)).access.handoff;
      assert.equal(item.can_record_evidence, one.can.record_evidence, `evidence flag for ${who}`);
      assert.equal(item.receiver_on, one.receiver_on);
    }
  }
  // Today counts what the receiving key reaches; the sending side has no such count.
  await joinRole('hr', 'employee', [U.teamAccess]);
  const open = (await call(U.teamAccess, 'app_hr_access_requests', ['open', 'accepted'])).length;
  assert.equal((await call(U.teamAccess, 'app_hr_today')).access_requests, open, 'the count follows the receiving key');
  assert.equal((await call(U.custodian, 'app_hr_today')).access_requests, undefined);
  assert.equal(await refusal(U.casesOwn, 'app_hr_access_answer', h.id, 'done', null), 'permission_required', 'seeing through the sending key is not answering');
  assert.equal(await refusal(U.teamAccess, 'app_hr_case_action', 'withdraw_request', { case_id: c.id, handoff_id: h.id, note: 'not needed' }), 'not_found',
    'the receiving side does not reach HR\'s checklist, so it does not withdraw');
  c = await call(U.casesOwn, 'app_hr_case_action', 'withdraw_request', { case_id: c.id, handoff_id: h.id, note: 'Asked for the wrong workspace' });
  assert.equal(tasksOf(c).access.handoff.status, 'withdrawn');
  assert.equal(tasksOf(c).access.handoff.can_withdraw, false, 'a closed request is not withdrawn again');
  await call(U.custodian, 'app_hr_case_action', 'cancel', { case_id: c.id, note: 'Synthetic check done' });
});

// ---------------------------------------------------------------- round R19 corrections
await check('H28 a kept HR paper named as evidence on an HR handoff opens only by its own rule (R19-B-3)', async () => {
  const health = await file(U.custodian, 'restricted', 'health-note.pdf');
  await call(U.custodian, 'app_hr_file_add', E.e2, 'health', health);
  assert.equal(await scalar(`select kept_by from app_file_kept where file_id = $1`, [health]), 'hr');
  const fresh = await file(U.custodian2, 'restricted', 'emailed-clearance.pdf');
  const h = await scalar(`select id from app_handoffs where type = 'hr_access' order by opened_at limit 1`);
  // Named as evidence on HR's own handoff, as recording evidence names a paper.
  await db.query(`insert into app_handoff_files(handoff_id, file_id, named_as) values ($1, $2, 'evidence'), ($1, $3, 'evidence')`, [h, health, fresh]);
  assert.equal(await sees(U.casesOwn, health), false, 'running checklists does not open a kept health paper');
  assert.equal((await sqlAs(U.casesOwn, 'select app_private.hr_file_visible($1) v', [health]))[0].v, false);
  assert.equal(await sees(U.custodian2, health), true, 'it opens by its own rule: hr.people.health');
  assert.equal(await sees(U.casesOwn, fresh), true, 'evidence nobody keeps still opens to whoever runs checklists');
  assert.equal(await sees(U.lineManager, fresh), false);
});

await check('H29 Today counts a review back with changes only while it is the newest version\'s; Legal reads no HR note; summaries follow the terms file (R19-B-4, B-7, B-2)', async () => {
  const back = async () => (await call(U.custodian, 'app_hr_today')).reviews_back;
  const base = await back();
  const p = await call(U.custodian, 'app_hr_person_save', null, null, { employee_number: 'E-011', name_en: 'Terms Change', status: 'active', starts_on: '2022-01-01' }, null);
  let c = await call(U.custodian, 'app_hr_case_action', 'open', { kind: 'change', employee_id: p.id, target_date: day(today, 9), reason: 'terms_change', note: 'Private HR note' });
  c = await call(U.custodian, 'app_hr_case_action', 'add_terms', { case_id: c.id, file_id: await file(U.custodian, 'restricted', 'change-v1.pdf'), summary_en: 'Basic 9999' });
  c = await call(U.custodian, 'app_hr_case_action', 'send_terms_review', { case_id: c.id, terms_id: c.terms[0].id });
  const h1 = c.terms[0].review.id;
  const forLegal = await call(U.custodian, 'app_hr_terms_for_review', h1);
  assert.equal(forLegal.case.note, null, 'HR\'s free-text note stays in HR');
  assert.equal(forLegal.case.id, c.id); assert.equal(forLegal.terms.version, c.terms[0].version);
  // A role that runs checklists without hr.people.sensitive sees neither the summary nor the file.
  const narrow = await call(U.casesOwn, 'app_hr_case', c.id);
  assert.equal(narrow.terms[0].summary_en, null); assert.equal(narrow.terms[0].file_id, null);
  assert.equal((await call(U.custodian, 'app_hr_case', c.id)).terms[0].summary_en, 'Basic 9999');
  await sqlAs(U.legal, `select app_private.handoff_answer($1, 'changes_required', '{"notes": "Notice period"}')`, [h1]);
  assert.equal(await back(), base + 1, 'changes required on the newest version');
  c = await call(U.custodian, 'app_hr_case_action', 'add_terms', { case_id: c.id, file_id: await file(U.custodian, 'restricted', 'change-v2.pdf') });
  assert.equal(await back(), base, 'a newer version is in: nothing is back any more');
  c = await call(U.custodian, 'app_hr_case_action', 'send_terms_review', { case_id: c.id, terms_id: c.terms[0].id });
  await sqlAs(U.legal, `select app_private.handoff_refuse($1, 'not_ours', 'Send it to the lawyer')`, [c.terms[0].review.id]);
  assert.equal(await back(), base + 1, 'refused counts');
  // One review per terms version (the groundwork's rule): sending again means a new version.
  const again = await call(U.custodian, 'app_hr_case_action', 'send_terms_review', { case_id: c.id, terms_id: c.terms[0].id });
  assert.equal(again.terms[0].review.status, 'refused', 'the same version is not reviewed twice');
  c = await call(U.custodian, 'app_hr_case_action', 'add_terms', { case_id: c.id, file_id: await file(U.custodian, 'restricted', 'change-v3.pdf') });
  c = await call(U.custodian, 'app_hr_case_action', 'send_terms_review', { case_id: c.id, terms_id: c.terms[0].id });
  await sqlAs(U.legal, `select app_private.handoff_answer($1, 'cleared_with_conditions',
    '{"clearance_id": "00000000-0000-4000-8000-000000000778", "version": 3, "conditions": "Sign the annex"}')`, [c.terms[0].review.id]);
  assert.equal(await back(), base, 'a clearance with conditions is a clearance');
  await call(U.custodian, 'app_hr_case_action', 'cancel', { case_id: c.id, note: 'Synthetic check done' });
});

await check('H30 Team & Access open Today for their requests; health papers open the People list (R19-B-6, U-3)', async () => {
  await joinRole('technical', 'test_team_access', [U.techOnly]);
  const today2 = await call(U.techOnly, 'app_hr_today');
  assert.equal(typeof today2.access_requests, 'number');
  assert.equal(today2.leave_to_approve, undefined, 'nothing else');
  assert.equal(await refusal(U.techOnly, 'app_hr_people', {}), 'permission_required');
  assert.equal(await refusal(U.outsider, 'app_hr_today'), 'permission_required');
  await giveRole('hr', 'test_health_only', ['hr.people.health'], [U.healthOnly]);
  const list = await call(U.healthOnly, 'app_hr_people', {});
  const all = await call(U.custodian, 'app_hr_people', {});
  assert.deepEqual(list.people.map((x) => x.id).sort(), all.people.map((x) => x.id).sort(), 'the list opens as the page does');
  const e2 = await call(U.healthOnly, 'app_hr_person', E.e2);
  assert.ok(e2.files.length >= 1 && e2.files.every((f) => f.kind === 'health'), 'health papers only');
  assert.equal(e2.sensitive, undefined);
});

await check('H31 nobody decides cover for their own absence; the picker offers only people the reader may name (R23-B-1, U-2)', async () => {
  await call(U.custodian, 'app_hr_assignment_action', 'save', { employee_id: E.mgr, project_id: project, role: 'Project manager', from_date: today });
  const start = await leaveDay('annual', E.mgr, 84);
  const r = await call(U.lineManager, 'app_hr_leave_action', 'request', { type: 'annual', starts_on: start, ends_on: day(start, 2) });
  await call(U.owner, 'app_hr_leave_action', 'approve', { id: r.id, version: r.version });
  const av = await call(U.lineManager, 'app_hr_availability', start, day(start, 3));
  const own = av.cover.find((x) => x.employee.id === E.mgr);
  assert.ok(own, 'the line manager\'s own absence asks for cover');
  assert.equal(own.can_decide, false, 'but not of them');
  assert.equal(await refusal(U.lineManager, 'app_hr_cover_decide', own.id, own.version, 'accepted', null, null), 'own_request');
  assert.equal((await call(U.lineManager, 'app_hr_today')).cover_needed, 0, 'nor does it wait on their Today');
  assert.ok((await call(U.custodian, 'app_hr_today')).cover_needed >= 1);
  // A role a company builds: availability for everyone, cover for the team only. The picker's flag follows cover's reach.
  const role = await scalar(`insert into app_workspace_roles(workspace_id, key, name_en, name_ar, description, sort)
    values ($1, 'test_cover_team', 'test_cover_team', 'test_cover_team', 'test', 92) returning id`, [await ws('hr')]);
  await db.query(`insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, 'hr.availability.view', 'all'), ($1, 'hr.cover.plan', 'team')`, [role]);
  await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2)', [await member('hr', U.healthOnly), role]);
  const wide = await call(U.healthOnly, 'app_hr_availability', start, day(start, 3));
  assert.ok(wide.people.length >= 3 && wide.people.every((x) => x.can_cover === false), 'they see everyone and may name no one');
  assert.ok(wide.cover.every((x) => x.can_decide === false));
  const cv = await call(U.custodian, 'app_hr_cover_decide', own.id, own.version, 'accepted', E.e2, 'E-002 covers');
  assert.equal(cv.status, 'accepted', 'HR decides it');
});

await check('H27 lists and counts work out the reach once per call, and it is the one-row checks\' reach (R19-B-1)', async () => {
  // The reach agrees with hr_scope, hr_sees and hr_is_me, key by key and person by person.
  for (const user of [U.owner, U.custodian, U.lineManager, U.staff, U.payroll, U.teamAccess, U.legal, U.outsider, U.sensitiveOnly, U.linked, U.casesOwn, U.healthOnly]) {
    const diff = await sqlAs(user, `with c as materialized (select app_private.hr_ctx() cx)
      select k.key, e.id from app_permission_catalog k cross join app_hr_employees e cross join c
       where k.key like 'hr.%' and (
         (c.cx->'keys'->>k.key) is distinct from app_private.hr_scope(k.key)
         or app_private.hr_c_sees(c.cx, k.key, e.id) is distinct from app_private.hr_sees(k.key, e.id)
         or (app_private.hr_c_ids(c.cx, k.key) is null or e.id = any (app_private.hr_c_ids(c.cx, k.key))) is distinct from app_private.hr_sees(k.key, e.id)
         or app_private.hr_c_is_me(c.cx, e.id) is distinct from app_private.hr_is_me(e.id))`);
    assert.deepEqual(diff, [], `the reach of ${user}`);
  }
  // Permission lookups per call do not grow with the rows: the same number before and after 300 more people,
  // each with a leave waiting, a day recorded and an open joining checklist (all rolled back).
  await db.exec(`SET track_functions = 'all'`);
  const counted = `select coalesce(sum(pg_stat_get_xact_function_calls(p.oid)), 0)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'app_private' and p.proname in ('hr_scope', 'hr_holds', 'hr_sees', 'hr_is_me', 'hr_team_ids', 'hr_my_employee_ids',
      'can_in', 'user_scope', 'user_role_ids', 'team_user_ids', 'handoff_key_scope', 'handoff_side_reaches', 'handoff_row_visible')`;
  const lookups = async (user, fn, ...args) => {
    const before = await scalar(counted);
    await call(user, fn, ...args);
    return (await scalar(counted)) - before;
  };
  const calls = [[U.lineManager, 'app_hr_today'], [U.lineManager, 'app_hr_leave', {}], [U.lineManager, 'app_hr_people', {}],
    [U.lineManager, 'app_hr_time', {}], [U.lineManager, 'app_hr_availability', today, day(today, 27)], [U.custodian, 'app_hr_today'],
    [U.custodian, 'app_hr_people', {}], [U.custodian, 'app_hr_cases', { status: 'open' }], [U.custodian, 'app_hr_jobs', {}],
    [U.custodian, 'app_hr_assignments', {}], [U.custodian, 'app_hr_leave', {}], [U.staff, 'app_hr_my']];
  await db.exec('BEGIN');
  try {
    const small = [];
    for (const [u, fn, ...a] of calls) small.push(await lookups(u, fn, ...a));
    await db.query(`with e as (insert into app_hr_employees(employee_number, name_en, status, manager_id)
        select 'S-' || g, 'Synthetic ' || g, 'active', $1 from generate_series(1, 300) g returning id),
      l as (insert into app_hr_leave_requests(employee_id, type_key, starts_on, ends_on, days) select id, 'annual', $2::date, $2::date, 1 from e returning 1),
      t as (insert into app_hr_time_entries(employee_id, work_date, original_minutes, minutes) select id, $3::date, 480, 480 from e returning 1)
      insert into app_hr_cases(kind, employee_id, job_id, target_date) select 'joining', id, $4, $2::date from e`, [E.mgr, day(today, 40), today, E.job]);
    const large = [];
    for (const [u, fn, ...a] of calls) large.push(await lookups(u, fn, ...a));
    // Each count is the nested calls of a few checks (hr_holds → hr_scope → can_in → user_scope → user_role_ids), once per call.
    assert.deepEqual(large, small, `permission lookups per call at 300 more people (${calls.map((x) => x[1]).join(', ')}: ${small.join(', ')})`);
    const lm = await call(U.lineManager, 'app_hr_today');
    assert.ok(lm.leave_to_approve >= 300 && lm.time_to_approve >= 300, 'the counts did grow');
    assert.ok((await call(U.custodian, 'app_hr_cases', { status: 'open' })).cases.length >= 300);
  } finally { await db.exec('ROLLBACK'); }
});

console.log(`\n${passed} HR checks passed, ${failed} failed`);
