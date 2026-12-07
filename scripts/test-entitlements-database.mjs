// Local PGlite checks for module entitlements and the jobs that wait for them.
// Loads the real Sales, access, workspace, HR and entitlement migrations with synthetic
// data only. No environment files, remote database, scheduler or provider calls.
// Run with: APP_TEST_EDITION=developers node scripts/test-entitlements-database.mjs
//           APP_TEST_EDITION=marketers node scripts/test-entitlements-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE } from './lib/assistant-database.mjs';

const edition = process.env.APP_TEST_EDITION;
if (edition !== undefined && !['developers', 'marketers'].includes(edition)) {
  throw new Error('APP_TEST_EDITION must be developers or marketers');
}

const db = await bootAssistantDatabase();
const load = async (suffix) => {
  const name = readdirSync('supabase/migrations').find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) {
    console.error('MIGRATION FAILED:', suffix, e.message, e.where ?? '',
      e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : '');
    throw e;
  }
};

// The real HR chain's file preflight, as in test-hr-database.mjs.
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
await load('_company_website.sql');
await load('_property_management_foundations.sql');
for (const name of readdirSync('supabase/migrations').filter((n) => n.includes('_shared_groundwork')).sort()) {
  await load(name.slice(14));
}
for (const suffix of ['_hr_workspace.sql', '_hr_functions.sql', '_hr_fixes_r19.sql', '_hr_fixes_r23.sql']) await load(suffix);
await load('_deals.sql');
await load('_deals_permission.sql');

// The board's later read helpers, copied from the existing board test's preflight.
await db.exec(`
  CREATE TABLE IF NOT EXISTS public.app_ignored_test(id uuid PRIMARY KEY);
  CREATE FUNCTION app_private.ts_or(v text, fallback timestamptz) RETURNS timestamptz
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
  AS $$ SELECT CASE WHEN v ~ '^\\d{4}-\\d{2}-\\d{2}' THEN v::timestamptz ELSE fallback END $$;
  CREATE FUNCTION app_private.dashboard_ignored_clients() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.app_ignored_test $$;
  CREATE FUNCTION app_private.dashboard_ignored(p_client uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.app_ignored_test WHERE id = p_client) $$;
  CREATE FUNCTION app_private.chat_target(p_obligation uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
`);
for (const suffix of ['_sales_board_access.sql', '_sales_board_alarms.sql']) await load(suffix);

// These predicates need only their scheduling columns, not their provider schemas. The WhatsApp flow runs and
// broadcasts are the real tables: bootAssistantDatabase loads _whatsapp_broadcasts_flows.sql (since 7 Dec 2026).
// The synthetic capture helper drains one row per call without contacting a provider.
await db.exec(`
  CREATE TABLE public.app_capture_queue(id bigserial PRIMARY KEY, enqueued_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0);
  CREATE FUNCTION app_private.capture_drain_one() RETURNS text LANGUAGE plpgsql AS
    $$ BEGIN
      DELETE FROM public.app_capture_queue WHERE id = (SELECT id FROM public.app_capture_queue ORDER BY id LIMIT 1);
      RETURN CASE WHEN FOUND THEN 'done' ELSE 'empty' END;
    END $$;
  CREATE TABLE public.app_whatsapp_templates(status text, synced_at timestamptz);
  CREATE TABLE public.app_client_summary_queue(next_at timestamptz, claimed_at timestamptz);
`);
await load('_module_entitlements.sql');
await load('_module_jobs.sql');

// Resolve every operations-tick branch in the curated schema. Sales sentinels prove
// the functions are not invoked while off; health needs no channel/provider tables.
await db.exec(`
  CREATE OR REPLACE FUNCTION app_private.response_tick(p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'response_tick_must_not_run'; END $$;
  CREATE OR REPLACE FUNCTION app_private.sales_sequence_tick(p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'sales_sequence_tick_must_not_run'; END $$;
  CREATE OR REPLACE FUNCTION app_private.sales_backstop_tick(p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'sales_backstop_tick_must_not_run'; END $$;
  CREATE OR REPLACE FUNCTION app_private.sales_overdue_tick(p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'sales_overdue_tick_must_not_run'; END $$;
  CREATE OR REPLACE FUNCTION app_private.quality_tick(p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'quality_tick_must_not_run'; END $$;
  CREATE OR REPLACE FUNCTION app_private.lz_digest_tick(p_now timestamptz) RETURNS jsonb LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'lz_digest_tick_must_not_run'; END $$;
  CREATE OR REPLACE FUNCTION app_private.health_tick(p_now timestamptz) RETURNS jsonb LANGUAGE sql AS
    $$ SELECT '{"synthetic_health":true}'::jsonb $$;
`);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
const as = async (user = PEOPLE.owner, role = 'authenticated') => {
  await db.exec(`SET ROLE ${role}; SELECT set_config('test.auth_uid','${user ?? ''}',false);`);
};
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const asUser = async (user, fn, role = 'authenticated') => {
  await as(user, role);
  try { return await fn(); } finally { await reset(); }
};
const call = async (user, fn, ...args) => asUser(user, async () => scalar(
  `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`,
  args.map((v) => v !== null && typeof v === 'object' ? JSON.stringify(v) : v),
));
const setEntitlement = async (module, entitled, source = 'custom', paidUntil = null, note = 'Synthetic test') => {
  await as(null, 'service_role');
  try {
    return await scalar('select to_jsonb(app_private.entitlement_set($1,$2,$3,$4,$5))', [module, entitled, source, paidUntil, note]);
  } finally { await reset(); }
};
const denied = async (promise, code) => assert.rejects(promise, (e) => {
  if (code) assert.equal(e.code, code, e.message);
  return true;
});
let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed += 1; console.log('PASS', name); }
  finally { await reset(); }
};

await test('26 grandfathered modules, with every default-on workspace available', async () => {
  const modules = await q(`select m.*, e.entitled, e.source, e.note, app_private.module_on(m.key) as enabled
    from app_modules m join app_entitlements e on e.module = m.key order by m.sort, m.key`);
  assert.equal(modules.length, 26);
  assert.equal(await scalar('select count(*)::int from app_entitlement_log'), 26);
  assert.ok(modules.every((m) => m.entitled && m.source === 'grandfathered' && m.note === 'grandfathered at introduction'));
  assert.ok(modules.every((m) => /[؀-ۿ]/.test(m.name_ar) && m.name_en.length > 0));
  assert.deepEqual(modules.filter((m) => m.always_on).map((m) => m.key), ['core', 'technical']);
  for (const m of modules) {
    assert.equal(m.enabled, m.kind !== 'workspace' || await scalar('select app_private.workspace_switch_on($1)', [m.workspace_kind]), m.key);
  }
  assert.equal(await scalar(`select app_private.module_on('not_a_module')`), false);
  assert.equal(await scalar(`select app_private.workspace_on('hr')`), true);
});

await test('replaying both migrations adds no entitlement or history duplicates', async () => {
  await load('_module_entitlements.sql');
  await load('_module_jobs.sql');
  assert.equal(await scalar('select count(*)::int from app_modules'), 26);
  assert.equal(await scalar('select count(*)::int from app_entitlements'), 26);
  assert.equal(await scalar('select count(*)::int from app_entitlement_log'), 26);
  assert.equal(await scalar(`select count(*)::int from app_entitlements where source <> 'grandfathered' or not entitled`), 0);
});

await test('the cron repair only alters an existing command and never creates or reschedules a job', async () => {
  await db.exec(`
    CREATE SCHEMA cron;
    CREATE TABLE cron.job(jobid bigint PRIMARY KEY, jobname text UNIQUE, schedule text NOT NULL, command text NOT NULL, active boolean NOT NULL);
    CREATE FUNCTION cron.alter_job(job_id bigint, command text) RETURNS void LANGUAGE sql AS
      $$ UPDATE cron.job AS j SET command = $2 WHERE j.jobid = $1 $$;
    INSERT INTO pg_catalog.pg_extension(oid, extname, extowner, extnamespace, extrelocatable, extversion)
      SELECT 999991, 'pg_cron', 10, oid, false, 'synthetic' FROM pg_catalog.pg_namespace WHERE nspname = 'cron';
  `);
  await load('_module_jobs.sql');
  assert.equal(await scalar('select count(*)::int from cron.job'), 0, 'no job is created when none exists');
  await db.query(`insert into cron.job values (41, 'app-client-summary-worker', '37 3 * * *', 'synthetic old command', false)`);
  await load('_module_jobs.sql');
  const job = (await q('select * from cron.job'))[0];
  assert.equal(job.schedule, '37 3 * * *');
  assert.equal(job.active, false);
  assert.match(job.command, /public\.app_client_summary_due\(\)/);
  await load('_module_jobs.sql');
  assert.equal(await scalar('select count(*)::int from cron.job'), 1);
  assert.equal((await q('select schedule, active from cron.job'))[0].active, false);
});

await test('permission modules are backfilled without changing any permission keys', async () => {
  assert.equal(await scalar('select count(*)::int from app_permission_catalog where module is null'), 0);
  assert.ok(await scalar(`select count(*)::int from app_permission_catalog where key like 'deals.%'`) > 0);
  assert.equal(await scalar(`select count(*)::int from app_permission_catalog where key like any(array['deals.%','brokers.%','commissions.%','collections.%','reservations.%','delivery.%'])
    and workspace_kind = 'sales' and module <> 'sales_developer'`), 0);
  assert.equal(await scalar(`select module from app_permission_catalog where key = 'conversations.view'`), 'sales');
  assert.equal(await scalar(`select module from app_permission_catalog where key = 'connections.manage'`), 'technical');
  assert.ok(await scalar(`select count(*)::int from app_permission_catalog where workspace_kind = 'hr' and module = 'hr'`) > 0);
});

await test('an uncatalogued permission on the technical workspace is not refused by entitlements', async () => {
  const key = 'synthetic.uncatalogued';
  assert.equal(await scalar('select count(*)::int from app_permission_catalog where key = $1', [key]), 0);
  const technical = await scalar(`select id from app_workspaces where kind = 'technical'`);
  await asUser(PEOPLE.owner, () => scalar('select app_private.require($1, $2)', [technical, key]));
});

const employeeFields = { employee_number: 'ED-001', name_en: 'Synthetic Employee', name_ar: 'موظف الاختبار', status: 'active', starts_on: '2024-01-01' };
const employee = await call(PEOPLE.owner, 'app_hr_person_save', null, null, employeeFields, 'entitlement-test-employee');
assert.ok(employee.id, 'the grandfathered HR workspace accepts a write');

await test('disabling HR closes its guarded reads and writes and blocks switching it back on', async () => {
  await setEntitlement('hr', false);
  assert.equal(await scalar(`select app_private.module_on('hr')`), false);
  assert.equal(await scalar(`select app_private.workspace_on('hr')`), false);
  assert.equal(await scalar(`select app_private.workspace_switch_on('hr')`), true, 'the company switch itself is unchanged');
  await denied(call(PEOPLE.owner, 'app_hr_people', {}), 'WS403');
  await denied(call(PEOPLE.owner, 'app_hr_person_save', null, null, { ...employeeFields, employee_number: 'ED-002' }, null), 'WS403');
  await denied(call(PEOPLE.owner, 'app_hr_settings_save', {}, true, 'Try to re-enable'), 'WS403');
  await db.exec(`SELECT set_config('test.auth_uid','${PEOPLE.owner}',false)`);
  await denied(scalar(`select app_private.workspace_enabled_set('hr', true, 'Try to re-enable')`), 'WS403');
  await reset();
  assert.equal(await scalar(`select count(*)::int from app_hr_employees where employee_number = 'ED-002'`), 0);
});

await test('expiry disables HR and re-enabling preserves its existing rows', async () => {
  await setEntitlement('hr', true, 'trial', '2020-01-01T00:00:00Z', 'Expired synthetic trial');
  assert.equal(await scalar(`select app_private.module_entitled('hr')`), false);
  assert.equal(await scalar(`select app_private.module_on('hr')`), false);
  await setEntitlement('hr', true, 'custom', null, 'Restore synthetic entitlement');
  assert.equal(await scalar(`select app_private.module_on('hr')`), true);
  const restored = await call(PEOPLE.owner, 'app_hr_person', employee.id);
  assert.equal(restored.employee_number, 'ED-001');
  assert.equal(restored.name_en, 'Synthetic Employee');
});

await test('an entitled but switched-off HR workspace keeps its original read and write behavior', async () => {
  await call(PEOPLE.owner, 'app_hr_settings_save', {}, false, 'Synthetic switch check');
  assert.equal(await scalar(`select app_private.module_entitled('hr')`), true);
  assert.equal(await scalar(`select app_private.module_on('hr')`), false, 'module_on still includes the raw switch');
  const people = await call(PEOPLE.owner, 'app_hr_people', {});
  assert.ok(people.people.some((person) => person.id === employee.id), 'HR reads still work while switched off');
  assert.equal((await call(PEOPLE.owner, 'app_hr_person', employee.id)).employee_number, 'ED-001');
  await denied(call(PEOPLE.owner, 'app_hr_person_save', null, null, { ...employeeFields, employee_number: 'ED-003' }, null), 'WS423');
  assert.equal(await scalar(`select count(*)::int from app_hr_employees where employee_number = 'ED-003'`), 0);
  await call(PEOPLE.owner, 'app_hr_settings');
  await call(PEOPLE.owner, 'app_hr_settings_save', {}, true, null);
  assert.equal(await scalar(`select app_private.module_on('hr')`), true);
});

await test('entitlement history is append-only and records each change', async () => {
  const rows = await q(`select module, entitled, source, note from app_entitlement_log where module = 'hr' order by id`);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].source, 'grandfathered');
  assert.equal(rows[1].entitled, false);
  assert.equal(rows[2].source, 'trial');
  assert.equal(rows[3].source, 'custom');
  await denied(db.query(`update app_entitlement_log set note = 'rewrite' where module = 'hr'`), 'WS409');
  await denied(db.query(`delete from app_entitlement_log where module = 'hr'`), 'WS409');
  assert.equal(await scalar(`select count(*)::int from app_entitlement_log where module = 'hr'`), 4);
});

await test('only the service role changes entitlements; browser table writes are refused', async () => {
  await denied(asUser(PEOPLE.owner, () => scalar(`select app_private.entitlement_set('hr',false,'custom',null,'Forbidden')`)), '42501');
  for (const table of ['app_modules', 'app_entitlements', 'app_entitlement_log']) {
    await denied(asUser(PEOPLE.owner, () => q(`delete from ${table}`)), '42501');
  }
  const row = await setEntitlement('hr', true, 'custom', null, 'Service role remains allowed');
  assert.equal(row.module, 'hr');
  assert.equal(row.entitled, true);
  await denied(setEntitlement('technical', false, 'custom', null, 'Must remain on'), 'WS409');
  await denied(setEntitlement('no_such_module', true), 'WS404');
  await denied(setEntitlement('hr', true, 'custom', null, '  '), 'WS422');
});

await test('the signed-in module list has 26 rows and anonymous callers are refused', async () => {
  const rows = await asUser(PEOPLE.owner, () => q('select * from public.app_modules_me()'));
  assert.equal(rows.length, 26);
  assert.ok(rows.every((r) => typeof r.on === 'boolean' && typeof r.entitled === 'boolean'));
  await denied(asUser(null, () => q('select public.app_modules_me()'), 'anon'));
  await denied(asUser(null, () => q('select public.app_modules_me()')), 'WS403');
});

await test('workspace plan state separates entitlement and switch without changing the switches payload', async () => {
  const readState = () => asUser(PEOPLE.owner, () => q('select * from public.app_workspace_plan_state()'));
  let rows = await readState();
  assert.equal(rows.length, await scalar('select count(*)::int from app_workspace_kinds'));
  assert.deepEqual(rows.find((row) => row.kind === 'hr'), { kind: 'hr', in_plan: true, switch_on: true });
  await call(PEOPLE.owner, 'app_hr_settings_save', {}, false, 'Synthetic plan-state switch');
  rows = await readState();
  assert.deepEqual(rows.find((row) => row.kind === 'hr'), { kind: 'hr', in_plan: true, switch_on: false });
  const legacy = (await call(PEOPLE.owner, 'app_workspace_switches')).find((row) => row.kind === 'hr');
  assert.deepEqual(Object.keys(legacy).sort(), ['changed_at', 'enabled', 'kind', 'reason']);
  assert.equal(legacy.enabled, false);
  await setEntitlement('hr', false);
  rows = await readState();
  assert.deepEqual(rows.find((row) => row.kind === 'hr'), { kind: 'hr', in_plan: false, switch_on: false });
  await denied(asUser(null, () => q('select public.app_workspace_plan_state()'), 'anon'));
  await denied(asUser(null, () => q('select public.app_workspace_plan_state()')), 'WS403');
  await setEntitlement('hr', true, 'custom', null, 'Restore synthetic HR plan');
  await call(PEOPLE.owner, 'app_hr_settings_save', {}, true, null);
});

await test('company edition starts unknown and only the service function sets and logs it', async () => {
  assert.equal(await scalar('select count(*)::int from app_company_edition'), 0);
  assert.deepEqual(await asUser(PEOPLE.owner, () => q('select * from public.app_company_edition_me()')), []);
  await denied(asUser(PEOPLE.owner, () => scalar(`select app_private.edition_set('developers','Forbidden')`)), '42501');
  await denied(asUser(PEOPLE.owner, () => q(`insert into public.app_company_edition(edition) values ('developers')`)), '42501');
  await denied(asUser(null, () => q('select public.app_company_edition_me()'), 'anon'));
  await denied(asUser(null, () => q('select public.app_company_edition_me()')), 'WS403');
  await as(null, 'service_role');
  await denied(db.query(`insert into public.app_company_edition(edition) values ('developers')`), '42501');
  await reset();
  const chosen = edition ?? 'developers';
  const setEdition = async (note) => {
    await as(PEOPLE.owner, 'service_role');
    try { return await scalar('select to_jsonb(app_private.edition_set($1,$2))', [chosen, note]); }
    finally { await reset(); }
  };
  const first = await setEdition('First synthetic edition');
  assert.equal(first.edition, chosen);
  assert.equal(first.note, 'First synthetic edition');
  assert.equal(first.set_by, PEOPLE.owner);
  assert.ok(first.set_at);
  const second = await setEdition('  Replacement synthetic edition  ');
  assert.equal(second.note, 'Replacement synthetic edition');
  assert.equal(await scalar('select count(*)::int from app_company_edition'), 1);
  const rows = await asUser(PEOPLE.owner, () => q('select * from public.app_company_edition_me()'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].edition, chosen);
  assert.equal(rows[0].set_by, PEOPLE.owner);
  const logs = await q(`select module, entitled, source, note, changed_by from app_entitlement_log
    where module = 'core' and source = 'edition' order by id`);
  assert.equal(logs.length, 2);
  assert.ok(logs.every((log) => log.entitled && log.note === `edition: ${chosen}` && log.changed_by === PEOPLE.owner));
  await as(null, 'service_role');
  await denied(scalar(`select app_private.edition_set('enterprise','Invalid synthetic edition')`), 'WS422');
});

await test('Sales jobs skip only Sales steps and core capture still drains with Sales off', async () => {
  await setEntitlement('sales', false);
  assert.deepEqual(await scalar('select app_private.board_sweep_job()'), { skipped: 'module_off' });
  const tick = await scalar(`select public.app_ops_tick('2026-11-11T09:00:00Z'::timestamptz)`);
  assert.equal(tick.sales_sweep_skipped, 'module_off');
  assert.equal(Object.hasOwn(tick, 'sales_sweep'), false);
  for (const step of ['responses', 'sequences', 'next_action', 'overdue', 'quality', 'digest']) {
    assert.equal(tick[`${step}_skipped`], 'module_off', step);
    assert.equal(Object.hasOwn(tick, step), false, step);
    assert.equal(Object.hasOwn(tick, `${step}_error`), false, step);
  }
  assert.ok(Object.hasOwn(tick, 'health') || Object.hasOwn(tick, 'health_error'), 'the health step still runs');
  assert.equal(Object.hasOwn(tick, 'health_skipped'), false);
  await db.query(`insert into app_capture_queue(enqueued_at, attempts) values (now(), 0), (now(), 0)`);
  await db.query('call app_private.capture_drain()');
  assert.equal(await scalar('select count(*)::int from app_capture_queue'), 0, 'core capture drains every queued row');
  await setEntitlement('sales', true, 'custom', null, 'Restore synthetic Sales');
});

await test('Official WhatsApp and AI-summary cron predicates follow their modules', async () => {
  await db.exec(`
    with flow as (insert into app_whatsapp_flows(name_en) values ('Synthetic flow') returning id)
    insert into app_whatsapp_flow_runs(flow_id, flow_version, session_name, chat_wid, trigger, status, state, wake_at)
      select id, 1, 'synthetic_line', '966500000000@c.us', 'synthetic', 'waiting_timer', '{}'::jsonb, now() - interval '1 minute' from flow;
    insert into app_client_summary_queue values (now() - interval '1 minute', null);
  `);
  assert.equal(await scalar('select public.app_whatsapp_cloud_due()'), true);
  assert.equal(await scalar('select public.app_client_summary_due()'), true);
  await setEntitlement('whatsapp_official', false);
  await setEntitlement('ai_summary', false);
  assert.equal(await scalar('select public.app_whatsapp_cloud_due()'), false);
  assert.equal(await scalar('select public.app_client_summary_due()'), false);
  await setEntitlement('whatsapp_official', true, 'custom', null, 'Restore synthetic WhatsApp');
  await setEntitlement('ai_summary', true, 'custom', null, 'Restore synthetic summaries');
  assert.equal(await scalar('select public.app_whatsapp_cloud_due()'), true);
  assert.equal(await scalar('select public.app_client_summary_due()'), true);
});

if (edition) {
  const included = edition === 'developers'
    ? ['core', 'technical', 'sales', 'sales_developer', 'marketing', 'inventory', 'ai_agent', 'ai_summary', 'ai_file', 'ai_transcription', 'social_publishing', 'paid_ads']
    : ['core', 'technical', 'sales', 'sales_marketer', 'marketing', 'inventory', 'ai_agent', 'ai_summary', 'ai_file', 'ai_transcription', 'ai_writer', 'ai_designer', 'ai_brochures', 'social_publishing', 'paid_ads'];
  await test(`${edition}: only the edition's modules are entitled and core still works`, async () => {
    for (const { key } of await q('select key from app_modules order by sort, key')) {
      await setEntitlement(key, included.includes(key), 'edition', null, `Apply ${edition} synthetic edition`);
    }
    const rows = await asUser(PEOPLE.owner, () => q('select * from public.app_modules_me()'));
    assert.equal(rows.length, 26);
    for (const row of rows) {
      assert.equal(row.entitled, included.includes(row.key), row.key);
      assert.equal(row.source, 'edition', row.key);
      const switchedOn = row.kind !== 'workspace' || await scalar('select app_private.workspace_switch_on($1)', [row.workspace_kind]);
      assert.equal(row.on, included.includes(row.key) && switchedOn, row.key);
    }
    const access = await call(PEOPLE.owner, 'app_access_me');
    assert.equal(access.user_id, PEOPLE.owner);
    assert.ok(access.workspaces.length > 0);
    assert.ok((await call(PEOPLE.owner, 'app_workspace_switches')).length > 0);
    const technical = await scalar(`select id from app_workspaces where kind = 'technical'`);
    await asUser(PEOPLE.owner, () => scalar(`select app_private.require($1, 'connections.manage')`, [technical]));
    assert.equal(await scalar(`select app_private.workspace_on('hr')`), false);
    assert.equal(await scalar(`select app_private.workspace_on('sales')`), true, 'the base Sales workspace stays available');
    if (edition === 'developers') {
      assert.equal(await scalar(`select app_private.module_on('sales_developer')`), true);
      assert.equal(await scalar(`select app_private.module_on('sales_marketer')`), false);
    } else {
      assert.equal(await scalar(`select app_private.module_on('sales_developer')`), false);
      assert.equal(await scalar(`select app_private.module_on('sales_marketer')`), true);
      const sales = await scalar(`select id from app_workspaces where kind = 'sales'`);
      await denied(asUser(PEOPLE.owner, () => scalar(`select app_private.require($1, 'deals.view')`, [sales])), 'WS403');
    }
  });
}

await db.close();
console.log(`\n${passed} entitlement database checks passed${edition ? ` (${edition})` : ''}`);
