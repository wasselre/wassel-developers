// Local PGlite checks for Level Zero coverage (shifts, closures, absences,
// operating settings and the time functions). Synthetic data only.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const ADMIN_PROFILE = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA alkhoyool_private;
GRANT USAGE ON SCHEMA public, auth, alkhoyool_private TO authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid',true),'')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
CREATE TABLE public.users(id uuid PRIMARY KEY, name_ar text NOT NULL, name_en text NOT NULL, email text NOT NULL UNIQUE,
  auth_uid uuid, is_active boolean DEFAULT true, profile_id uuid REFERENCES profiles);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION alkhoyool_private.is_authorized_actor() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active) $$;
CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
  $$ SELECT false $$;
CREATE FUNCTION public.alk_sales_sweep(p_now timestamptz DEFAULT now()) RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
`);

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const U = { owner: uuid(1), manager: uuid(2), ahmed: uuid(3), yusuf: uuid(4), nora: uuid(5), outsider: uuid(6), leader: uuid(7) };
await db.exec(`INSERT INTO profiles VALUES ('${ADMIN_PROFILE}', true), ('${uuid(100)}', false);`);
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$1,true,$4)',
    [id, name, `${name}@example.test`, name === 'owner' ? ADMIN_PROFILE : uuid(100)]);
}
const migration = (suffix) => readFileSync('supabase/migrations/' + readdirSync('supabase/migrations').find((n) => n.endsWith(suffix)), 'utf8');
await db.exec(migration('_alkhoyool_workspaces_access.sql'));
await db.exec(migration('_alkhoyool_level_zero_coverage.sql'));

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0])[0];
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
const reset = async () => db.exec('RESET ROLE');
const SALES = await scalar(`select id from alk_workspaces where kind='sales'`);
const role = async (key) => scalar('select id from alk_workspace_roles where workspace_id=$1 and key=$2', [SALES, key]);
const access = async (action, payload) => scalar('select public.alk_access_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
const cover = async (action, payload) => scalar('select public.alk_coverage_save($1,$2,$3)', [SALES, action, JSON.stringify(payload)]);
// Riyadh is UTC+3 all year.
const riyadh = (local) => new Date(local + '+03:00').toISOString();
const iso = (v) => (v === null ? null : new Date(v).toISOString());
const fn = async (name, coverage, local, extra) => iso(await scalar(
  `select alkhoyool_private.${name}($1,$2,$3::timestamptz${extra === undefined ? '' : ',$4'})`,
  extra === undefined ? [SALES, coverage, riyadh(local)] : [SALES, coverage, riyadh(local), extra]));
const covered = async (coverage, local) => scalar('select alkhoyool_private.ws_covered($1,$2,$3)', [SALES, coverage, riyadh(local)]);
const rejects = async (p, re) => { await assert.rejects(p, re); await reset(); };

let passed = 0;
async function test(label, body) {
  try { await body(); await reset(); console.log('PASS ' + label); passed++; }
  catch (e) { console.error('FAIL ' + label); console.error(e.message, e.where ?? ''); process.exit(1); }
}

await test('seed: customer-service role, Alkhoyool shifts and default operating settings', async () => {
  const perms = (await q(`select rp.permission_key from alk_workspace_role_permissions rp join alk_workspace_roles r on r.id=rp.role_id
    where r.workspace_id=$1 and r.key='customer_service' order by 1`, [SALES])).map((r) => r.permission_key);
  assert.deepEqual(perms, ['calls.recordings', 'clients.edit', 'clients.view', 'conversations.send', 'conversations.view', 'followups.view']);
  const shifts = await q(`select coverage, days, start_time::text s, end_time::text e from alk_shifts where workspace_id=$1 order by sort`, [SALES]);
  assert.deepEqual(shifts.map((s) => [s.coverage, s.days.join(''), s.s, s.e]),
    [['customer_service', '01234', '08:00:00', '16:00:00'], ['sales', '0123456', '16:00:00', '22:00:00']]);
  const settings = await scalar('select settings from alk_workspaces where id=$1', [SALES]);
  assert.equal(settings.timezone, 'Asia/Riyadh');
  assert.equal(settings.targets.message_response_minutes, 5);
  assert.equal(settings.targets.inbound_answer_rate_pct, 95);
  assert.equal(settings.outside_hours.ack_enabled, false);
  assert.equal(settings.escalation.supervisor_role, 'manager');
});

await test('coverage follows the configured shifts: weekdays, Friday and night', async () => {
  assert.equal(await covered('customer_service', '2026-10-11T10:00'), true); // Sunday
  assert.equal(await covered('customer_service', '2026-10-11T16:00'), false); // end is exclusive
  assert.equal(await covered('sales', '2026-10-11T16:00'), true);
  assert.equal(await covered(null, '2026-10-16T10:00'), false); // Friday morning: nobody
  assert.equal(await covered('sales', '2026-10-16T17:00'), true); // Friday evening: sales
  assert.equal(await covered(null, '2026-10-13T22:30'), false);
});

await test('next opening and next period', async () => {
  assert.equal(await fn('ws_next_open', null, '2026-10-13T10:00'), riyadh('2026-10-13T10:00')); // already open
  assert.equal(await fn('ws_next_open', null, '2026-10-16T09:00'), riyadh('2026-10-16T16:00')); // Friday → 16:00
  assert.equal(await fn('ws_next_open', 'customer_service', '2026-10-15T22:30'), riyadh('2026-10-18T08:00')); // Thursday night → Sunday
  assert.equal(await fn('ws_period_after', null, '2026-10-13T10:00'), riyadh('2026-10-13T16:00')); // morning → evening sales
  assert.equal(await fn('ws_period_after', 'customer_service', '2026-10-13T10:00'), riyadh('2026-10-14T08:00'));
  assert.equal(await fn('ws_period_after', null, '2026-10-13T23:00'), riyadh('2026-10-14T08:00'));
});

await test('covered-time deadlines pause outside coverage and keep the original clock', async () => {
  assert.equal(await fn('ws_add_covered', 'sales', '2026-10-15T21:58', 5), riyadh('2026-10-16T16:03'));
  assert.equal(await fn('ws_add_covered', null, '2026-10-13T15:58', 5), riyadh('2026-10-13T16:03')); // CS hands over to sales seamlessly
  assert.equal(await fn('ws_add_covered', 'customer_service', '2026-10-13T09:00', 0), riyadh('2026-10-13T09:00'));
});

await test('holidays and partial closures remove covered time', async () => {
  await as(U.owner);
  await cover('closure_save', { label: 'National day (synthetic)', kind: 'holiday', starts_on: '2026-10-11', ends_on: '2026-10-11' });
  await cover('closure_save', { label: 'Training hour', kind: 'closure', starts_on: '2026-10-12', coverage: 'customer_service', from_time: '12:00', to_time: '13:00' });
  await reset();
  assert.equal(await covered('customer_service', '2026-10-11T10:00'), false);
  assert.equal(await covered('sales', '2026-10-11T17:00'), false); // whole-day closure applies to every coverage
  assert.equal(await fn('ws_next_open', 'customer_service', '2026-10-11T07:00'), riyadh('2026-10-12T08:00'));
  assert.equal(await covered('customer_service', '2026-10-12T12:30'), false);
  assert.equal(await covered('sales', '2026-10-12T17:00'), true);
  assert.equal(await fn('ws_add_covered', 'customer_service', '2026-10-12T11:58', 5), riyadh('2026-10-12T13:03'));
});

await test('members, shift staffing, absences with cover', async () => {
  await as(U.owner);
  await access('member_save', { user_id: U.manager, role_ids: [await role('manager')] });
  await access('member_save', { user_id: U.ahmed, role_ids: [await role('customer_service')] });
  await access('member_save', { user_id: U.yusuf, role_ids: [await role('agent')] });
  await access('member_save', { user_id: U.nora, role_ids: [await role('agent')] });
  const shifts = (await scalar('select public.alk_coverage_workspace($1)', [SALES])).shifts;
  const cs = shifts.find((s) => s.coverage === 'customer_service');
  const sales = shifts.find((s) => s.coverage === 'sales');
  await cover('shift_save', { ...cs, members: [{ user_id: U.ahmed, level: 'primary' }, { user_id: U.manager, level: 'backup' }] });
  await cover('shift_save', { ...sales, members: [{ user_id: U.yusuf }, { user_id: U.nora }, { user_id: U.manager, level: 'backup' }] });
  await rejects(cover('shift_save', { ...sales, members: [{ user_id: U.outsider }] }), /active member of this workspace/);
  await reset();
  const onShift = async (coverage, local) => (await q('select * from alkhoyool_private.ws_on_shift($1,$2,$3)', [SALES, coverage, riyadh(local)]))
    .map((r) => [Object.keys(U).find((k) => U[k] === r.user_id), r.level, r.covering_for && Object.keys(U).find((k) => U[k] === r.covering_for)]);
  assert.deepEqual(await onShift('customer_service', '2026-10-13T10:00'), [['ahmed', 'primary', null], ['manager', 'backup', null]]);
  assert.deepEqual(await onShift(null, '2026-10-13T17:00'), [['yusuf', 'primary', null], ['nora', 'primary', null], ['manager', 'backup', null]]);
  assert.deepEqual(await onShift(null, '2026-10-16T10:00'), []);

  await as(U.owner);
  await cover('absence_save', { user_id: U.ahmed, starts_at: riyadh('2026-10-13T00:00'), ends_at: riyadh('2026-10-14T00:00'), cover_user_id: U.nora, note: 'Leave' });
  await cover('absence_save', { user_id: U.yusuf, starts_at: riyadh('2026-10-13T00:00'), ends_at: riyadh('2026-10-14T00:00') });
  await rejects(cover('absence_save', { user_id: U.ahmed, starts_at: riyadh('2026-10-20T00:00'), ends_at: riyadh('2026-10-21T00:00'), cover_user_id: U.outsider }), /cover must be an active member/);
  await reset();
  assert.deepEqual(await onShift('customer_service', '2026-10-13T10:00'), [['nora', 'primary', 'ahmed'], ['manager', 'backup', null]]);
  assert.deepEqual(await onShift('sales', '2026-10-13T17:00'), [['nora', 'primary', null], ['manager', 'backup', null]]);
  assert.deepEqual(await onShift('customer_service', '2026-10-14T10:00'), [['ahmed', 'primary', null], ['manager', 'backup', null]]);
});

await test('absences are visible to the person, their cover and configurators only', async () => {
  await as(U.yusuf);
  assert.equal(await scalar('select count(*)::int from alk_member_absences'), 1);
  await as(U.nora);
  assert.equal(await scalar('select count(*)::int from alk_member_absences'), 1); // covering Ahmed
  await as(U.manager);
  assert.equal(await scalar('select count(*)::int from alk_member_absences'), 2);
  await as(U.outsider);
  assert.equal(await scalar('select count(*)::int from alk_member_absences'), 0);
  assert.equal(await scalar('select count(*)::int from alk_shifts'), 0); // not a participant
});

await test('escalation supervisor: setting, then team leader, then supervisor role, then owner', async () => {
  const sup = async (user) => scalar('select alkhoyool_private.ws_supervisor($1,$2)', [SALES, user]);
  assert.equal(await sup(U.yusuf), U.manager);
  assert.equal(await sup(U.manager), U.owner); // nobody else holds the manager role
  await as(U.owner);
  await access('member_save', { user_id: U.leader, role_ids: [await role('agent')] });
  const cfg = await access('team_save', { name_en: 'Evening', leader_user_id: U.leader });
  const team = cfg.teams.find((t) => t.name_en === 'Evening').id;
  await access('member_save', { user_id: U.yusuf, team_id: team, role_ids: [await role('agent')] });
  await reset();
  assert.equal(await sup(U.yusuf), U.leader);
  await as(U.owner);
  await cover('ops_settings_save', { escalation: { supervisor_user_id: U.nora } });
  await reset();
  assert.equal(await sup(U.yusuf), U.nora);
});

await test('operating settings are validated and normalized', async () => {
  await as(U.owner);
  await rejects(cover('ops_settings_save', { colour: 'red' }), /Unknown operating setting/);
  await as(U.owner);
  await rejects(cover('ops_settings_save', { targets: { message_response_minutes: 0 } }), /between 1 and 240/);
  await as(U.owner);
  await rejects(cover('ops_settings_save', { timezone: 'Mars/Olympus' }), /Unknown timezone/);
  await as(U.owner);
  await rejects(cover('ops_settings_save', { escalation: { supervisor_role: 'nobody' } }), /Unknown supervisor role/);
  await as(U.owner);
  const out = await cover('ops_settings_save', { targets: { message_response_minutes: 7, call_answer_coverages: ['customer_service'] }, outside_hours: { ack_enabled: true } });
  assert.equal(out.settings.targets.message_response_minutes, 7);
  assert.equal(out.settings.targets.first_call_minutes, 5);
  assert.deepEqual(out.settings.targets.call_answer_coverages, ['customer_service']);
  assert.equal(out.settings.outside_hours.ack_enabled, true);
  assert.equal(out.settings.outside_hours.call_callback_after_opening_minutes, 15);
  assert.ok(out.week.length > 0);
});

await test('only workspace configurators write coverage; every write is audited', async () => {
  await as(U.yusuf);
  await rejects(cover('shift_save', { coverage: 'sales', name_en: 'X', days: [5], start_time: '09:00', end_time: '12:00' }), /Permission required: workspace.capacity.manage/);
  await as(U.yusuf);
  await rejects(scalar('select public.alk_coverage_workspace($1)', [SALES]), /settings access required/);
  await as(U.manager);
  const out = await cover('shift_save', { coverage: 'sales', name_en: 'Weekend mornings', days: [5, 6], start_time: '10:00', end_time: '13:00', members: [{ user_id: U.nora }] });
  assert.equal(out.shifts.length, 3);
  await reset();
  assert.equal(await covered('sales', '2026-10-16T11:00'), true);
  assert.equal(await scalar(`select count(*)::int from alk_access_audit where action like 'shift_%' or action like 'closure_%' or action like 'absence_%' or action = 'ops_settings_save'`), 9);
  await as(U.manager);
  await rejects(cover('shift_save', { coverage: 'sales', name_en: 'Bad', days: [1], start_time: '18:00', end_time: '09:00' }), /check constraint/);
});

await test('coverage windows for reports: participants only, bounded range', async () => {
  await as(U.yusuf);
  const res = await scalar('select public.alk_coverage_windows($1,$2,$3,$4)', ['sales', ['customer_service'], riyadh('2026-10-11T00:00'), riyadh('2026-10-18T00:00')]);
  assert.equal(res.configured, true);
  // Sunday is a holiday; Monday loses 12:00–13:00; Tuesday–Thursday full.
  assert.equal(res.windows.length, 5);
  assert.ok(res.windows.every((w) => w.coverage === 'customer_service'));
  await as(U.outsider);
  await rejects(scalar('select public.alk_coverage_windows($1,$2,$3,$4)', ['sales', null, riyadh('2026-10-11T00:00'), riyadh('2026-10-18T00:00')]), /Workspace access required/);
  await as(U.yusuf);
  await rejects(scalar('select public.alk_coverage_windows($1,$2,$3,$4)', ['sales', null, riyadh('2024-01-01T00:00'), riyadh('2026-10-18T00:00')]), /at most 800 days/);
});

await test('the ops tick is service-only and has no effect beyond the existing sweep', async () => {
  await as(U.owner);
  await rejects(scalar('select public.alk_ops_tick()'), /permission denied/);
  await db.exec('SET ROLE service_role');
  const out = await scalar('select public.alk_ops_tick()');
  assert.equal(out.sales_sweep, 0);
});

console.log(`${passed} coverage database checks passed`);
