// Wassel-line limits and automatic hand-overs on the real control chain in disposable PGlite. Every company,
// operator, phone and key is synthetic; nothing reaches a provider, a company or wd-control.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { deliverCaps, capsCallbackBody } from '../lineService/caps.mjs';
import { receive, runRetries, startLineAutomation } from '../lineService/index.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { setupScript, unexpectedScript } from '../lineService/fixtures/scripts.mjs';
import { signedHeaders, verifyWasselSignature } from '../lib/security.mjs';

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url));
const db = new PGlite();
const OWNER = '00000000-0000-4000-8000-000000000201';
const VIEWER = '00000000-0000-4000-8000-000000000202';
const OUTSIDER = '00000000-0000-4000-8000-000000000203';
const key = 'synthetic-line-key';
const now = Date.parse('2026-11-16T09:00:00Z');
const company = { slug: 'alpha', key_secret_name: 'vault://test/alpha', callback_origin: 'https://alpha.example.test', automation_enabled: true };
// The phone's Saudi internet (lineService/proxy.mjs, its own tests in line-proxy.node.mjs) with synthetic answers:
// a plan login on the phone row, its password from a stubbed Vault reader, DuoPlus's check answering from Saudi Arabia,
// and the phone's own brand and model, which initProxy keeps.
const proxyWiring = { readSecret: async (name) => (name === 'wa_proxy/synthetic-plan' ? 'synthetic-proxy-password' : null) };
const proxyDuoPlus = {
  info: async (id) => ({ id, device: { brand: 'samsung', model: 'SM-S9180' } }),
  checkProxy: async () => ({ success: true, country: 'sa', ip: '203.0.113.9' }),
  initProxy: async () => ({ message: 'Success' }),
};
const stockPhone = (duoplusId, power) => db.query(
  `INSERT INTO public.wa_phones(duoplus_id, state, power_status, proxy_login, proxy_password_secret_name)
   VALUES ($1, 'stock', $2, 'synthetic-plan-login', 'wa_proxy/synthetic-plan')`, [duoplusId, power]);

const tx = {
  query: (sql, params) => db.query(sql, params),
  transaction: (run) => db.transaction((inner) => run({ query: (sql, params) => inner.query(sql, params) })),
};

async function as(userId, aal, sql, params = []) {
  await db.exec('RESET ROLE');
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.aal', $2, false)`, [userId ?? '', aal ?? '']);
  await db.exec('SET ROLE authenticated');
  try { return (await db.query(sql, params)).rows; } finally {
    await db.exec('RESET ROLE');
    await db.query(`SELECT set_config('test.auth_uid', '', false), set_config('test.aal', '', false)`);
  }
}
async function refusal(promise) {
  try { await promise; return null; } catch (error) { return error.message; }
}
const caps = (userId = OWNER) => as(userId, 'aal2', 'SELECT public.hq_wa_caps() AS v').then((rows) => rows[0].v);
const set = (scope, slug, phone, values, reason = 'Owner decision', userId = OWNER, aal = 'aal2') =>
  as(userId, aal, 'SELECT public.hq_wa_caps_set($1, $2, $3, $4::jsonb, $5) AS v', [scope, slug, phone, JSON.stringify(values), reason]).then((rows) => rows[0].v);

before(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    -- TEST-ONLY stub of Supabase Storage, not a migration: PGlite has no storage schema, and the HQ files the
    -- chain replays (20261117161338_hq_jobs, 20261127120000_hq_dev_space) add buckets and object policies.
    -- The same two tables as control/test/control-database.test.mjs; the limits tests never read them.
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated, anon, service_role;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('aal', coalesce(nullif(current_setting('test.aal', true), ''), 'aal1')) $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.exec(`
    INSERT INTO auth.users(id) VALUES ('${OWNER}'), ('${VIEWER}'), ('${OUTSIDER}');
    INSERT INTO public.fleet_companies(slug, ref, origin, name_en, name_ar) VALUES
      ('alpha', 'fakealphaaaaaaaaaaaa1', 'https://alpha.example.test', 'Alpha', 'شركة ألفا التجريبية'),
      ('beta', 'fakebetabbbbbbbbbbbb2', 'https://beta.example.test', 'Beta', 'شركة بيتا التجريبية');
    INSERT INTO public.fleet_operators(user_id, email) VALUES ('${OWNER}', 'owner@example.test'), ('${VIEWER}', 'viewer@example.test');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES
      ('${OWNER}', 'whatsapp.caps.view'), ('${OWNER}', 'whatsapp.caps.manage'), ('${OWNER}', 'whatsapp.ops.view'), ('${OWNER}', 'whatsapp.ops.lines'),
      ('${VIEWER}', 'whatsapp.caps.view');
  `);
});

after(async () => { await db.close(); });

test('the global limits start at the owner-approved defaults and every client inherits them', async () => {
  const view = await caps();
  assert.deepEqual(view.global.values, {
    new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5,
    project_sends_per_hour: 30, included_proxy_gb: 5, grace_days: 7,
  });
  const alpha = view.clients.find((client) => client.slug === 'alpha');
  assert.deepEqual(alpha.overrides, {});
  assert.deepEqual(alpha.effective.new_contact_daily_cap, { value: 20, source: 'global' });
});

test('only operators with the key read or change limits, with a second factor whenever HQ requires one', async () => {
  assert.match(await refusal(as(OUTSIDER, 'aal2', 'SELECT public.hq_wa_caps()')), /permission_required/);
  assert.ok(await caps(VIEWER));
  assert.match(await refusal(set('global', null, null, { grace_days: 5 }, 'Viewer try', VIEWER)), /permission_required/);
  // Owner decision 2026-11-28 (20261128140000_hq_users.sql): hq_require_aal2 is off, so a password-only (AAL1)
  // session is let in, as for every other HQ screen.
  assert.equal((await db.query("SELECT value FROM public.control_settings WHERE key = 'hq_require_aal2'")).rows[0].value, 'off');
  assert.ok((await as(VIEWER, 'aal1', 'SELECT public.hq_wa_caps() AS v'))[0].v);
  // Switching the setting back on still refuses AAL1, for reading and for changing.
  await db.exec("UPDATE public.control_settings SET value = 'on' WHERE key = 'hq_require_aal2'");
  try {
    assert.match(await refusal(as(VIEWER, 'aal1', 'SELECT public.hq_wa_caps()')), /second_factor_required/);
    assert.match(await refusal(set('global', null, null, { grace_days: 5 }, 'No factor', OWNER, 'aal1')), /second_factor_required/);
  } finally {
    await db.exec("UPDATE public.control_settings SET value = 'off' WHERE key = 'hq_require_aal2'");
  }
  assert.match(await refusal(as(OWNER, 'aal2', 'SELECT * FROM public.wa_caps_global')), /permission denied/);
  assert.match(await refusal(as(OWNER, 'aal2', 'SELECT control_private.wa_caps_for_company($1)', ['alpha'])), /permission denied/);
});

test('number beats client beats global; clearing an override inherits again', async () => {
  await set('client', 'alpha', null, { new_contact_daily_cap: 30, project_sends_per_hour: 10 });
  await set('number', 'alpha', '+966551234567', { new_contact_daily_cap: 12 });
  const view = await caps();
  const alpha = view.clients.find((client) => client.slug === 'alpha');
  assert.deepEqual(alpha.overrides, { new_contact_daily_cap: 30, project_sends_per_hour: 10 });
  assert.deepEqual(alpha.effective.project_sends_per_hour, { value: 10, source: 'client' });
  const number = view.numbers.find((row) => row.phone === '+966551234567');
  assert.deepEqual(number.effective.new_contact_daily_cap, { value: 12, source: 'number' });
  assert.deepEqual(number.effective.project_sends_per_hour, { value: 10, source: 'client' });
  assert.deepEqual(number.effective.grace_days, { value: 7, source: 'global' });
  assert.deepEqual(view.clients.find((client) => client.slug === 'beta').effective.new_contact_daily_cap, { value: 20, source: 'global' });

  await set('number', 'alpha', '+966551234567', { new_contact_daily_cap: null }, 'Back to the client value');
  const cleared = await caps();
  assert.equal(cleared.numbers.some((row) => row.phone === '+966551234567'), false);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.wa_caps_number")).rows[0].n, 0);
});

test('bad values, unknown limits, a missing reason and a gentle cap above the daily cap are refused', async () => {
  assert.match(await refusal(set('global', null, null, { new_contact_daily_cap: -1 })), /invalid_value/);
  assert.match(await refusal(set('global', null, null, { new_contact_daily_cap: 2.5 })), /invalid_value/);
  assert.match(await refusal(set('global', null, null, { included_proxy_gb: 1.234 })), /invalid_value/);
  assert.match(await refusal(set('global', null, null, { grace_days: 61 })), /invalid_value/);
  assert.match(await refusal(set('global', null, null, { grace_days: '5' })), /invalid_value/);
  assert.match(await refusal(set('global', null, null, { colour: 1 })), /unknown_limit/);
  assert.match(await refusal(set('global', null, null, { grace_days: null })), /global_value_required/);
  assert.match(await refusal(set('global', null, null, { grace_days: 5 }, ' ')), /reason_required/);
  assert.match(await refusal(set('client', 'nobody', null, { grace_days: 5 })), /client_not_found/);
  assert.match(await refusal(set('number', 'alpha', '0551234567', { grace_days: 5 })), /invalid_phone/);
  assert.match(await refusal(set('client', 'beta', null, { gentle_new_contact_daily_cap: 40 })), /gentle_above_daily/);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.wa_caps_company WHERE company = 'beta'")).rows[0].n, 0);
  const proxy = await set('global', null, null, { included_proxy_gb: 7.5 });
  assert.equal(proxy.effective.included_proxy_gb.value, 7.5);
});

test('every change is audited with before and after, and queued for the client', async () => {
  const audit = (await db.query("SELECT slug, detail FROM public.fleet_audit WHERE action = 'wa_caps_set' ORDER BY id")).rows;
  const clientChange = audit.find((row) => row.slug === 'alpha' && row.detail.scope === 'client');
  assert.deepEqual(clientChange.detail.after, { new_contact_daily_cap: 30, project_sends_per_hour: 10 });
  assert.equal(clientChange.detail.reason, 'Owner decision');
  const outbox = (await db.query('SELECT company, version, delivered_version FROM public.wa_caps_outbox ORDER BY company')).rows;
  assert.deepEqual(outbox.map((row) => row.company), ['alpha', 'beta']);
  assert.equal(outbox.every((row) => row.delivered_version === null), true);
});

test('the line service pushes signed limits to each client and records the acknowledgement', async () => {
  const sent = [];
  const companies = { alpha: company, beta: { slug: 'beta', key_secret_name: 'vault://test/beta', callback_origin: 'https://beta.example.test' } };
  const results = await deliverCaps({
    db, now, companyFor: async (slug) => companies[slug], resolveSecret: async () => key,
    fetchImpl: async (url, init) => { sent.push({ url, init }); return url.includes('beta') ? new Response('', { status: 503 }) : Response.json({ ok: true }); },
  });
  assert.deepEqual(results.map((row) => [row.company, row.delivered]), [['alpha', true], ['beta', false]]);
  const alpha = sent.find((call) => call.url.includes('alpha'));
  assert.equal(alpha.url, 'https://alpha.example.test/api/whatsapp/line-order-callback');
  assert.equal(verifyWasselSignature({ rawBody: alpha.init.body, timestamp: alpha.init.headers['x-wassel-timestamp'], signature: alpha.init.headers['x-wassel-signature'], secret: key, now }), true);
  const body = JSON.parse(alpha.init.body);
  assert.equal(body.action, 'line_caps');
  assert.equal(body.caps.client.new_contact_daily_cap, 30);
  assert.equal(body.caps.client.included_proxy_gb, 7.5);
  const outbox = (await db.query("SELECT company, version, delivered_version, last_error FROM public.wa_caps_outbox ORDER BY company")).rows;
  assert.equal(outbox[0].delivered_version, outbox[0].version);
  assert.equal(outbox[1].last_error, 'company_refused_503');
  // Delivered versions are not sent again; the failed one waits for its back-off.
  assert.deepEqual(await deliverCaps({ db, now, companyFor: async (slug) => companies[slug], resolveSecret: async () => key, fetchImpl: async () => Response.json({}) }), []);
  assert.throws(() => capsCallbackBody({ company: 'alpha', version: 0 }), /version/);
});

test('an automatic order: the code is typed by the line service, and a failure lands in HQ as needs help', async () => {
  const orderId = '22222222-2222-4222-8222-222222222222';
  await stockPhone('SYN1', 'on');
  const createBody = JSON.stringify({ order_id: orderId, kind: 'wassel', phone_e164: '+966559876543' });
  const created = await receive({ action: 'create', orderId, rawBody: createBody, headers: signedHeaders(key, createBody, now), company, resolveSecret: async () => key, db, now });
  assert.equal(created.order.queue, 'automation');

  const callbacks = [];
  const advanceOrder = async (order, state, detail) => {
    callbacks.push({ state, detail, codeEntry: order.queue === 'automation' ? 'app' : 'person' });
    await db.query('UPDATE public.wa_line_service_orders SET state = $2 WHERE id = $1', [order.id, state]);
    return { ok: true };
  };
  const device = createFakeDevice(setupScript());
  const automation = { deviceFor: async () => device, getPairingCode: async () => 'ABCD1234', profile: { businessName: 'Alpha' }, runOptions: { settleMs: 0, pollMs: 0 }, proxy: proxyWiring };
  const control = (await db.query('SELECT * FROM public.wa_line_service_orders WHERE company_order_id = $1', [orderId])).rows[0];
  const started = await startLineAutomation({ db: tx, order: control, automation, advanceOrder, duoplus: proxyDuoPlus });
  assert.deepEqual(started, { status: 'waiting_for_code' });
  assert.deepEqual(callbacks.map((call) => call.state), ['phone_ready', 'number_sent', 'waiting_for_code']);
  assert.equal((await db.query("SELECT state FROM public.wa_phones WHERE duoplus_id = 'SYN1'")).rows[0].state, 'reserved');

  const codeBody = JSON.stringify({ code: '123456' });
  const answer = await receive({ action: 'code', orderId, rawBody: codeBody, headers: signedHeaders(key, codeBody, now), company, resolveSecret: async () => key, db, advanceOrder, automation, now });
  await answer.background;
  assert.deepEqual(callbacks.slice(3).map((call) => call.state), ['code_checking', 'registered', 'linking', 'checking_number']);
  const events = (await db.query("SELECT detail FROM public.wa_line_service_events e JOIN public.wa_line_service_orders o ON o.id = e.order_id WHERE o.company_order_id = $1", [orderId])).rows;
  assert.equal(JSON.stringify(events).includes('123456'), false);

  // A second order meets a screen the table does not know: it goes to a person and shows in HQ.
  const second = '33333333-3333-4333-8333-333333333333';
  await stockPhone('SYN2', 'on');
  const body2 = JSON.stringify({ order_id: second, kind: 'wassel', phone_e164: '+966550000001' });
  await receive({ action: 'create', orderId: second, rawBody: body2, headers: signedHeaders(key, body2, now), company, resolveSecret: async () => key, db, now });
  const control2 = (await db.query('SELECT * FROM public.wa_line_service_orders WHERE company_order_id = $1', [second])).rows[0];
  callbacks.length = 0;
  const helped = await startLineAutomation({ db: tx, order: control2, automation: { ...automation, deviceFor: async () => createFakeDevice(unexpectedScript()) }, advanceOrder, duoplus: proxyDuoPlus });
  assert.equal(helped.status, 'needs_help');
  assert.deepEqual(callbacks.at(-1), { state: 'needs_help', detail: { reason: 'automation:enter_number:unexpected_screen', help_step: 'enter_number', help_screen: 'unknown' }, codeEntry: 'person' });
  const list = (await as(OWNER, 'aal2', 'SELECT public.hq_wa_lines_needing_help() AS v'))[0].v;
  assert.deepEqual(list.map((row) => [row.phone, row.state, row.queue, row.helpStep, row.helpReason, row.helpScreen]),
    [['+966550000001', 'needs_help', 'assisted', 'enter_number', 'unexpected_screen', 'unknown']]);
  assert.match(await refusal(as(VIEWER, 'aal2', 'SELECT public.hq_wa_lines_needing_help()')), /permission_required/);

  // The client's numbers are part of the pushed limits.
  const pushed = (await db.query("SELECT control_private.wa_caps_for_company('alpha') AS v")).rows[0].v;
  assert.deepEqual(pushed.numbers.map((row) => row.phone_e164), ['+966550000001', '+966559876543']);
});

test('no stock phone, or no phone power allowed, hands the order over instead of waiting forever', async () => {
  const orderId = '44444444-4444-4444-8444-444444444444';
  const body = JSON.stringify({ order_id: orderId, kind: 'wassel', phone_e164: '+966550000002' });
  await receive({ action: 'create', orderId, rawBody: body, headers: signedHeaders(key, body, now), company, resolveSecret: async () => key, db, now });
  const control = (await db.query('SELECT * FROM public.wa_line_service_orders WHERE company_order_id = $1', [orderId])).rows[0];
  const states = [];
  const advanceOrder = async (_order, state, detail) => { states.push([state, detail.reason]); return { ok: true }; };
  const automation = { deviceFor: async () => createFakeDevice(setupScript()), proxy: proxyWiring };
  assert.equal((await startLineAutomation({ db: tx, order: control, automation, advanceOrder })).help.reason, 'no_stock_phone');
  await stockPhone('SYN3', 'off');
  const result = await startLineAutomation({ db: tx, order: control, automation, advanceOrder, duoplus: { ...proxyDuoPlus, powerOn: async () => { throw new Error('A positive ceiling must be configured'); } } });
  assert.equal(result.help.step, 'power_on');
  assert.deepEqual(states, [['needs_help', 'automation:reserve_phone:no_stock_phone'], ['needs_help', 'automation:power_on:power_on_not_allowed']]);
});

test('HQ takes a stopped order, retries it from its step, or marks it done; the client can hand over a forgotten PIN', async () => {
  const orderId = '55555555-5555-4555-8555-555555555555';
  const body = JSON.stringify({ order_id: orderId, kind: 'wassel', phone_e164: '+966550000005', requester_display_name: 'مستخدم تجريبي' });
  await receive({ action: 'create', orderId, rawBody: body, headers: signedHeaders(key, body, now), company, resolveSecret: async () => key, db, now });
  await db.query(`UPDATE public.wa_line_service_orders SET state = 'pin_needed' WHERE company_order_id = $1`, [orderId]);
  const states = [];
  const advanceOrder = async (order, state, detail) => { states.push([state, detail.reason, order.queue]); await db.query('UPDATE public.wa_line_service_orders SET state = $2 WHERE id = $1', [order.id, state]); return { ok: true }; };
  const forgot = JSON.stringify({ forgotten: true });
  const answer = await receive({ action: 'pin', orderId, rawBody: forgot, headers: signedHeaders(key, forgot, now), company, resolveSecret: async () => key, db, advanceOrder, now });
  assert.equal(answer.handedOver, true);
  assert.deepEqual(states, [['needs_help', 'automation:type_pin:pin_forgotten', 'assisted']]);

  let list = (await as(OWNER, 'aal2', 'SELECT public.hq_wa_lines_needing_help() AS v'))[0].v;
  const row = list.find((entry) => entry.phone === '+966550000005');
  assert.equal(row.requesterName, 'مستخدم تجريبي');
  assert.equal(row.helpStep, 'type_pin');
  assert.equal(Array.isArray(row.checklist), true);
  assert.deepEqual(list.map((entry) => entry.helpAt), [...list.map((entry) => entry.helpAt)].sort());

  assert.match(await refusal(as(VIEWER, 'aal2', 'SELECT public.hq_wa_line_take($1)', [row.id])), /permission_required/);
  await as(OWNER, 'aal2', 'SELECT public.hq_wa_line_take($1)', [row.id]);
  list = (await as(OWNER, 'aal2', 'SELECT public.hq_wa_lines_needing_help() AS v'))[0].v;
  assert.equal(list.find((entry) => entry.id === row.id).assignedEmail, 'owner@example.test');

  await as(OWNER, 'aal2', 'SELECT public.hq_wa_line_retry($1)', [row.id]);
  states.length = 0;
  const retried = await runRetries({ db: tx, automation: { deviceFor: async () => createFakeDevice(setupScript(), { start: 'pin_screen_after_code' }) }, advanceOrder });
  assert.deepEqual(retried.map((entry) => entry.status), ['pin_needed']);
  assert.deepEqual(states, [['pin_needed', undefined, 'automation']]);
  assert.deepEqual(await runRetries({ db: tx, automation: { deviceFor: async () => null }, advanceOrder }), []);

  assert.match(await refusal(as(OWNER, 'aal2', 'SELECT public.hq_wa_line_done($1, $2)', [row.id, ' '])), /reason_required/);
  await db.query(`UPDATE public.wa_line_service_orders SET state = 'needs_help', queue = 'assisted' WHERE id = $1`, [row.id]);
  assert.match(await refusal(as(OWNER, 'aal2', 'SELECT public.hq_wa_line_done($1, $2)', [row.id, 'Too early'])), /still_needs_help/);
  await db.query(`UPDATE public.wa_line_service_orders SET state = 'registered' WHERE id = $1`, [row.id]);
  await as(OWNER, 'aal2', 'SELECT public.hq_wa_line_done($1, $2)', [row.id, 'Called the client and finished it']);
  list = (await as(OWNER, 'aal2', 'SELECT public.hq_wa_lines_needing_help() AS v'))[0].v;
  assert.equal(list.some((entry) => entry.id === row.id), false);
  const audit = (await db.query(`SELECT action FROM public.fleet_audit WHERE action LIKE 'wa_line_%' ORDER BY id`)).rows.map((r) => r.action);
  assert.deepEqual(audit, ['wa_line_take', 'wa_line_retry', 'wa_line_done']);
});

test('a retry after two wrong PINs starts both counts again', async () => {
  const orderId = '66666666-6666-4666-8666-666666666666';
  const body = JSON.stringify({ order_id: orderId, kind: 'wassel', phone_e164: '+966550000006' });
  await receive({ action: 'create', orderId, rawBody: body, headers: signedHeaders(key, body, now), company, resolveSecret: async () => key, db, now });
  await db.query(`UPDATE public.wa_line_service_orders SET state = 'needs_help', queue = 'assisted',
    automation = jsonb_build_object('wrong_pins', 2, 'help', jsonb_build_object('step', 'type_pin', 'reason', 'wrong_pins', 'screen', 'pin_entry', 'at', now()))
    WHERE company_order_id = $1`, [orderId]);
  const id = (await db.query('SELECT id FROM public.wa_line_service_orders WHERE company_order_id = $1', [orderId])).rows[0].id;
  await as(OWNER, 'aal2', 'SELECT public.hq_wa_line_retry($1)', [id]);
  assert.equal((await db.query('SELECT automation ? $2 AS has FROM public.wa_line_service_orders WHERE id = $1', [id, 'wrong_pins'])).rows[0].has, false);
  const calls = [];
  await runRetries({ db: tx, automation: { deviceFor: async () => createFakeDevice(setupScript(), { start: 'pin_screen_after_code' }) },
    advanceOrder: async (_o, state, detail) => { calls.push([state, detail]); return { ok: true }; } });
  assert.deepEqual(calls, [['pin_needed', { reset_attempts: true }]]);
});
