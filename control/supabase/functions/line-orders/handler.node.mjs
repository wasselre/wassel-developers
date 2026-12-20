// node --test control/supabase/functions/line-orders/handler.node.mjs
//
// The line service's HTTPS home against a local PGlite database with the real WhatsApp control migrations,
// the sign-up key door and the timers migration. A clearly marked TEST STUB stands in for fleet-ops' core
// (fleet_companies, the permission catalogue, control_private.can) and for Supabase Vault. Synthetic companies,
// keys, phones and provider answers only; no environment file, remote database, provider or company is reached.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { signedHeaders, verifyWasselSignature } from '../../../whatsapp/lib/security.mjs';
import {
  MIN_ACTION_MS, RESERVE_MS, WORKER_LIMIT_MS, claimAutomationStart, controlLookups, fetchUntil, handleLineOrders, lineServiceSwitches,
  postgresDb, routeOf, runDeadline, statusOf, withTimeBudget,
} from './handler.mjs';

const pg = new PGlite();
// The same adapter the Edge Function uses over postgres.js (`unsafe`, `begin`), here over PGlite.
const db = postgresDb({
  unsafe: async (text, params) => (await pg.query(text, params)).rows,
  begin: (run) => pg.transaction((tx) => run({ unsafe: async (text, params) => (await tx.query(text, params)).rows })),
});
const q = async (text, params = []) => (await pg.query(text, params)).rows;

const now = Date.parse('2026-11-29T08:00:00Z');
const ORDER = '11111111-1111-4111-8111-111111111111';
const ALPHA = 'https://alpha.app.example.test';
const BETA = 'https://beta.app.example.test';
const KEY = 'synthetic-alpha-line-key';
const BETA_KEY = 'synthetic-beta-line-key';
const CRON = 'synthetic-cron-secret-0123456789';
const PHONE = '+966500000001';
const create = { order_id: ORDER, kind: 'wassel', phone_e164: PHONE, requester_display_name: 'Synthetic requester' };

let calls;
let routes;
let tasks;
let logs;

async function fakeFetch(url, init = {}) {
  const target = new URL(url);
  calls.push({ url: `${target.origin}${target.pathname}`, init });
  const route = routes[`${target.origin}${target.pathname}`];
  return route ? route(target, init) : new Response('not found', { status: 404 });
}

function deps(env = {}, extra = {}) {
  return {
    env: (name) => env[name],
    now: () => now,
    bootAt: now - 1_000,
    db,
    ...controlLookups(db),
    fetch: fakeFetch,
    defer: (promise) => { tasks.push(promise); },
    log: (message, detail) => { logs.push({ message, detail }); },
    ...extra,
  };
}

const ON = { LINE_SERVICE_RECEIVER_ENABLED: 'true' };

function orderRequest(action, body, { key = KEY, origin = ALPHA, orderId = ORDER, path = `/line-orders/${orderId}/${action}`, method = 'POST' } = {}) {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body);
  const headers = { ...signedHeaders(key, rawBody, now), 'x-wassel-company': origin };
  return new Request(`https://control.example.test${path}`, { method, headers, ...(method === 'POST' ? { body: rawBody } : {}) });
}

function timerRequest(job, secret = CRON) {
  return new Request(`https://control.example.test/line-orders/timers/${job}`, {
    method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: '{}',
  });
}

const json = async (response) => ({ status: response.status, body: await response.json() });
/** What the company was told: its state messages (the robot's question "order_state" is not one). */
const callbacksTo = (origin) => calls.filter((call) => call.url === `${origin}/api/whatsapp/line-order-callback`)
  .map((call) => JSON.parse(call.init.body))
  .filter((body) => body.action !== 'order_state');

function acceptCallbacks(origin, key) {
  routes[`${origin}/api/whatsapp/line-order-callback`] = (_url, init) => {
    const valid = verifyWasselSignature({
      rawBody: init.body, timestamp: init.headers['x-wassel-timestamp'], signature: init.headers['x-wassel-signature'], secret: key, now,
    });
    return valid ? Response.json({ ok: true }) : new Response('bad signature', { status: 401 });
  };
}

before(async () => {
  // TEST STUB of fleet-ops' core and of Supabase Vault. It exists only in this test file.
  await pg.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA control_private;
    CREATE TABLE public.fleet_companies(slug text PRIMARY KEY, status text NOT NULL, origin text NOT NULL, name_en text, name_ar text);
    CREATE TABLE public.fleet_permission_catalog(key text PRIMARY KEY, label_en text, label_ar text);
    CREATE FUNCTION control_private.can(p_key text) RETURNS boolean LANGUAGE sql STABLE AS $stub$ SELECT false $stub$;
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text);
    CREATE FUNCTION control_private.secret_get(p_name text) RETURNS text LANGUAGE sql STABLE AS
      $stub$ SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = p_name LIMIT 1 $stub$;
    CREATE FUNCTION control_private.secret_set(p_name text, p_value text) RETURNS void LANGUAGE sql AS
      $stub$ INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES (p_name, p_value)
             ON CONFLICT (name) DO UPDATE SET decrypted_secret = excluded.decrypted_secret $stub$;
    CREATE TABLE public.control_settings(key text PRIMARY KEY, value text NOT NULL);
  `);
  for (const name of [
    '20261112000500_whatsapp_gateways.sql',
    '20261112000510_whatsapp_phones.sql',
    '20261112000520_whatsapp_line_service.sql',
    '20261112000530_whatsapp_ops.sql',
    '20261116300000_whatsapp_caps.sql',
    '20261128120000_cloud_signup_company_key.sql',
    '20261129120000_line_service_timers.sql',
    '20261207120000_line_service_live_keepalive.sql',
  ]) {
    await pg.exec(readFileSync(new URL(`../../migrations/${name}`, import.meta.url), 'utf8'));
  }
});

after(async () => { await pg.close(); });

beforeEach(async () => {
  calls = [];
  routes = {};
  tasks = [];
  logs = [];
  await pg.exec(`
    DELETE FROM public.wa_line_probe_state;
    DELETE FROM public.wa_keepalive_state;
    DELETE FROM public.wa_caps_outbox;
    DELETE FROM public.wa_ops_alerts;
    DELETE FROM public.wa_line_service_events;
    DELETE FROM public.wa_line_service_orders;
    DELETE FROM public.wa_usage_daily;
    DELETE FROM public.wa_provider_audit;
    DELETE FROM public.wa_gateway_tenants;
    DELETE FROM public.wa_phones;
    DELETE FROM public.wa_gateways;
    DELETE FROM public.control_settings;
    DELETE FROM vault.decrypted_secrets;
    DELETE FROM public.fleet_companies;
    INSERT INTO public.fleet_companies(slug, status, origin, name_en, name_ar) VALUES
      ('alpha', 'active', '${ALPHA}', 'Synthetic Alpha', 'شركة ألفا التجريبية'),
      ('beta', 'active', '${BETA}', 'Synthetic Beta', NULL),
      ('gone', 'suspended', 'https://gone.app.example.test', NULL, NULL);
    INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES
      ('line_service/alpha', '${KEY}'), ('line_service/beta', '${BETA_KEY}'),
      ('line_service_cron_secret', '${CRON}'), ('wa_tenant/alpha', 'synthetic-tenant-key'),
      ('monitor_cron_secret', 'not-for-this-function');
  `);
  acceptCallbacks(ALPHA, KEY);
});

test('routes: the company paths as Supabase serves them, the timers, and nothing else', () => {
  assert.deepEqual(routeOf(`/line-orders/${ORDER}/create`), { kind: 'order', orderId: ORDER, action: 'create' });
  assert.deepEqual(routeOf(`/functions/v1/line-orders/${ORDER.toUpperCase()}/PIN`), { kind: 'order', orderId: ORDER, action: 'pin' });
  assert.deepEqual(routeOf('/line-orders/timers/probe'), { kind: 'timer', job: 'probe' });
  for (const path of [
    '/line-orders', `/line-orders/${ORDER}`, `/line-orders/${ORDER}/delete`, `/line-orders/not-a-uuid/code`,
    `/line-orders/${ORDER}/code/extra`, '/line-orders/timers/purchase', '/line-orders/timers/', `/cloud-signup/${ORDER}/code`,
    `/xline-orders/${ORDER}/code`,
  ]) assert.equal(routeOf(path), null, path);
});

test('switches: everything is off unless spelled exactly, and the worker limit only ever shrinks', () => {
  const off = lineServiceSwitches(() => undefined);
  assert.equal(off.receiver, false);
  assert.equal(off.timers.size, 0);
  assert.equal(off.automationCompanies.size, 0);
  assert.equal(off.dataImpulse, null);
  assert.equal(off.dataImpulseReseller, false);
  // Changed expectation (12, 21 Dec, review 17 S1). Was: 900_000 with nothing set. Now the router says how long it gave
  // this worker (ROUTER_WORKER_LIMIT_MS); an older router says nothing, and then only the old 400 s are planned.
  assert.equal(off.workerLimitMs, 400_000);
  const env = {
    LINE_SERVICE_RECEIVER_ENABLED: 'TRUE', LINE_SERVICE_TIMERS: 'caps, probe,purchase,,Stock',
    LINE_SERVICE_AUTOMATION_COMPANIES: 'alpha, Beta,-x', DATAIMPULSE_LOGIN: 'login', LINE_SERVICE_WORKER_LIMIT_MS: '150000',
    DATAIMPULSE_RESELLER_ENABLED: 'yes',
  };
  const some = lineServiceSwitches((name) => env[name]);
  assert.equal(some.receiver, false);
  assert.deepEqual([...some.timers], ['caps', 'probe']);
  assert.deepEqual([...some.automationCompanies], ['alpha']);
  assert.equal(some.dataImpulse, null);
  assert.equal(some.dataImpulseReseller, false);
  assert.equal(lineServiceSwitches((name) => ({ DATAIMPULSE_RESELLER_ENABLED: 'true' })[name]).dataImpulseReseller, true);
  assert.equal(some.workerLimitMs, 150_000);
  // Was: 900000 capped to 400_000 (the old 400 s worker). The line-orders worker now lives 900 s
  // (scripts/fleet/stack-functions.mjs), so 900000 is the limit itself when the router says so; anything above is capped.
  const limit = (env) => lineServiceSwitches((name) => env[name]).workerLimitMs;
  const ROUTER = { ROUTER_WORKER_LIMIT_MS: '900000' };
  assert.equal(limit({ ...ROUTER }), 900_000);
  assert.equal(limit({ ...ROUTER, LINE_SERVICE_WORKER_LIMIT_MS: '900000' }), 900_000);
  assert.equal(limit({ ...ROUTER, LINE_SERVICE_WORKER_LIMIT_MS: '1200000' }), 900_000);
  assert.equal(limit({ ...ROUTER, LINE_SERVICE_WORKER_LIMIT_MS: '400000' }), 400_000);
  // Review 17 S1 and S5: the robot never plans past the life the router gave, and the override only lowers it.
  assert.equal(limit({ ROUTER_WORKER_LIMIT_MS: '400000' }), 400_000, 'an old router\'s 400 s');
  assert.equal(limit({ ROUTER_WORKER_LIMIT_MS: '1200000' }), 900_000, 'never past the robot\'s own limit');
  assert.equal(limit({ LINE_SERVICE_WORKER_LIMIT_MS: '900000' }), 400_000, 'no router value: the override cannot raise it');
  assert.equal(limit({ ROUTER_WORKER_LIMIT_MS: '400000', LINE_SERVICE_WORKER_LIMIT_MS: '900000' }), 400_000, 'the override cannot pass the router');
  for (const bad of ['', 'abc', '0', '-5', 'Infinity']) assert.equal(limit({ ROUTER_WORKER_LIMIT_MS: bad }), 400_000, `router value ${JSON.stringify(bad)}`);
});

test('off by default: the receiver answers 503 and changes nothing', async () => {
  const response = await json(await handleLineOrders(orderRequest('create', create), deps()));
  assert.deepEqual(response, { status: 503, body: { error: 'line service off' } });
  assert.equal((await q('SELECT count(*)::int AS n FROM public.wa_line_service_orders'))[0].n, 0);
  assert.equal(calls.length, 0);
});

test('a company\'s signed create is stored for a person, with its key reference and no phone number in the answer', async () => {
  const response = await handleLineOrders(orderRequest('create', create), deps(ON));
  const text = await response.text();
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(text), { ok: true });
  assert.equal(text.includes(PHONE), false);
  const [order] = await q('SELECT * FROM public.wa_line_service_orders');
  assert.equal(order.company, 'alpha');
  assert.equal(order.queue, 'assisted');
  assert.equal(order.callback_origin, ALPHA);
  assert.equal(order.callback_key_secret_name, 'line_service/alpha');
  assert.equal(order.requester_name, 'Synthetic requester');
  // Assisted: no robot, no provider call, no callback yet.
  assert.equal(tasks.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(JSON.stringify(logs).includes(PHONE), false);

  // The company's outbox may send it again: same order, still one row.
  assert.equal((await handleLineOrders(orderRequest('create', create), deps(ON))).status, 200);
  assert.equal((await q('SELECT count(*)::int AS n FROM public.wa_line_service_orders'))[0].n, 1);
  // The same id for another number is refused outright (the outbox stops on 409).
  const other = { ...create, phone_e164: '+966500000002' };
  assert.deepEqual(await json(await handleLineOrders(orderRequest('create', other), deps(ON))), { status: 409, body: { error: 'conflict' } });
});

test('who is asking: unknown, inactive, borrowed or unsigned requests get 401 with no detail; a failed lookup 503', async () => {
  const refusals = [
    orderRequest('create', create, { key: 'wrong-key' }),
    orderRequest('create', create, { key: BETA_KEY }), // beta's key does not speak for alpha
    orderRequest('create', create, { origin: BETA }), // nor alpha's for beta
    orderRequest('create', create, { origin: 'https://gone.app.example.test' }),
    orderRequest('create', create, { origin: 'https://unknown.app.example.test' }),
    orderRequest('create', create, { origin: `${ALPHA}/path` }),
  ];
  for (const request of refusals) assert.deepEqual(await json(await handleLineOrders(request, deps(ON))), { status: 401, body: { error: 'unauthorized' } });
  const unsigned = new Request(`https://control.example.test/line-orders/${ORDER}/create`, { method: 'POST', body: JSON.stringify(create), headers: { 'x-wassel-company': ALPHA } });
  assert.equal((await handleLineOrders(unsigned, deps(ON))).status, 401);
  const broken = deps(ON, { resolveCompany: async () => { throw new Error('registry down'); } });
  assert.deepEqual(await json(await handleLineOrders(orderRequest('create', create), broken)), { status: 503, body: { error: 'unavailable' } });
  assert.equal((await q('SELECT count(*)::int AS n FROM public.wa_line_service_orders'))[0].n, 0);
});

test('requests the company should not retry get 4xx; temporary trouble gets 503', async () => {
  assert.equal((await handleLineOrders(orderRequest('create', '{bad json'), deps(ON))).status, 400);
  assert.equal((await handleLineOrders(orderRequest('create', { ...create, phone_e164: 'nope' }), deps(ON))).status, 400);
  assert.equal((await handleLineOrders(orderRequest('create', { ...create, pad: 'x'.repeat(17_000) }), deps(ON))).status, 413);
  assert.equal((await handleLineOrders(orderRequest('create', create, { method: 'GET' }), deps(ON))).status, 405);
  // A code for an order that has not arrived yet: temporary (404), the create may still be on its way.
  assert.deepEqual(await json(await handleLineOrders(orderRequest('code', { code: '123456' }), deps(ON))), { status: 404, body: { error: 'order not found' } });
  await handleLineOrders(orderRequest('create', create), deps(ON));
  // An assisted order takes no code from the app (a Wassel person calls): refused outright.
  assert.equal((await handleLineOrders(orderRequest('code', { code: '123456' }), deps(ON))).status, 409);
  assert.equal((await handleLineOrders(orderRequest('code', { code: '12' }), deps(ON))).status, 400);
  const cancelled = await handleLineOrders(orderRequest('cancel', {}), deps(ON));
  assert.equal(cancelled.status, 200);
  assert.equal((await q('SELECT state, queue FROM public.wa_line_service_orders'))[0].state, 'cancelled');
  const failing = deps(ON, { db: { query: async () => { throw new Error('database down'); }, transaction: async () => { throw new Error('database down'); } } });
  assert.equal((await handleLineOrders(orderRequest('cancel', {}), failing)).status, 503);

  assert.equal(statusOf(Object.assign(new Error('x'), { status: 401 })), 401);
  assert.equal(statusOf(new Error('The order id is already used for another request')), 409);
  assert.equal(statusOf(new Error('This order is not waiting for a pin')), 409);
  assert.equal(statusOf(new Error('A six-digit pin is required')), 400);
  assert.equal(statusOf(new Error('The company refused the line-order callback')), 503);
});

function duoplusRoutes({ agentAnswer = { state: 'FAILED', success: false, result_json: '{"success":false}' }, proxyCountry = 'sa' } = {}) {
  routes['https://openapi.duoplus.net/api/v1/cloudPhone/list'] = () => Response.json({
    code: 200, data: { list: [{ id: 'D-1', status: 1, region: 'synthetic-region', ip: '203.0.113.7' }, { id: 'D-2', status: 1, region: 'synthetic-region', ip: '203.0.113.8' }] },
  });
  routes['https://agent-gateway.duoplus.net/agent-command'] = () => Response.json(agentAnswer);
  // The Saudi-internet step: DuoPlus's proxy check (it echoes the login back) and initProxy.
  routes['https://openapi.duoplus.net/api/v1/proxy/check'] = (_url, init) => Response.json({
    code: 200, message: 'Success',
    data: { success: true, ip: '203.0.113.60', country: proxyCountry, user: JSON.parse(init.body).user, password: JSON.parse(init.body).password },
  });
  routes['https://openapi.duoplus.net/api/v1/cloudPhone/initProxy'] = () => Response.json({ code: 200, data: { message: 'Success' }, message: 'Success' });
  // The phone's own brand and model, which initProxy is told to keep.
  routes['https://openapi.duoplus.net/api/v1/cloudPhone/info'] = (_url, init) => Response.json({
    code: 200, message: 'Success', data: { id: JSON.parse(init.body).image_id, device: { brand: 'samsung', model: 'SM-S9180' } },
  });
}

// A phone with a plan login on its row and the plan's password in Vault, as a person sets up the test line.
const PROXY_PASSWORD = 'synthetic-plan-password';
async function proxyPhones(...ids) {
  for (const id of ids) {
    await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status, proxy_login, proxy_password_secret_name)
             VALUES ($1, 'stock', 'on', 'synthetic-plan-login', 'wa_proxy/test-plan')`, [id]);
  }
  await q(`INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES ('wa_proxy/test-plan', $1)`, [PROXY_PASSWORD]);
}
const proxyCalls = () => calls.filter((call) => /\/api\/v1\/(proxy\/check|cloudPhone\/initProxy)$/.test(call.url)).map((call) => call.url.split('/api/v1/')[1]);

// ROUTER_WORKER_LIMIT_MS: what the stack's router (scripts/fleet/stack-functions.mjs) passes to a line-orders worker.
const AUTOMATIC = { ...ON, LINE_SERVICE_AUTOMATION_COMPANIES: 'alpha', DUOPLUS_API_KEY: 'synthetic-duoplus-key', ROUTER_WORKER_LIMIT_MS: '900000' };

test('automatic company: the create starts the robot once, in the background, and a phone failure goes to a person', async () => {
  await proxyPhones('D-1', 'D-2');
  duoplusRoutes();
  // The company sends its create twice at once (a retry crossing the first): one robot run only.
  const [first, second] = await Promise.all([
    handleLineOrders(orderRequest('create', create), deps(AUTOMATIC)),
    handleLineOrders(orderRequest('create', create), deps(AUTOMATIC)),
  ]);
  assert.deepEqual([first.status, second.status], [200, 200]);
  assert.equal(tasks.length, 1);
  await Promise.all(tasks);

  const [order] = await q('SELECT * FROM public.wa_line_service_orders');
  assert.equal(order.queue, 'assisted');
  assert.equal(order.state, 'needs_help');
  assert.equal(order.automation.help.step, 'enter_number');
  assert.equal(typeof order.automation.started_at, 'string');
  const reserved = await q("SELECT id, duoplus_id FROM public.wa_phones WHERE state = 'reserved'");
  assert.equal(reserved.length, 1);
  assert.equal(order.phone, reserved[0].id);
  const states = callbacksTo(ALPHA).map((body) => body.state);
  assert.deepEqual(states, ['phone_ready', 'needs_help']);
  assert.match(callbacksTo(ALPHA)[1].detail.reason, /^automation:enter_number:/);
  // The robot asked DuoPlus for the reserved phone's Region/CloudIP and used the agent gateway with them.
  const agent = calls.find((call) => call.url === 'https://agent-gateway.duoplus.net/agent-command');
  assert.equal(agent.init.headers.Region, 'synthetic-region');
  assert.equal(agent.init.headers.CloudIP, reserved[0].duoplus_id === 'D-1' ? '203.0.113.7' : '203.0.113.8');
  assert.equal(await claimAutomationStart(db, order.id, new Date(now).toISOString()), false);
  // Before phone_ready, the phone's internet was checked from Saudi Arabia and set, with the Vault password.
  assert.deepEqual(proxyCalls(), ['proxy/check', 'cloudPhone/initProxy']);
  const init = JSON.parse(calls.find((call) => call.url.endsWith('/cloudPhone/initProxy')).init.body);
  assert.deepEqual(init.images[0].proxy, { host: 'gw.dataimpulse.com', port: 11000, protocol: 'socks5', user: 'synthetic-plan-login__cr.sa;sessttl.120', password: PROXY_PASSWORD });
  assert.equal(init.images[0].image_id, reserved[0].duoplus_id);
  // The phone keeps its brand and model: read from cloudPhone/info before and after initProxy.
  assert.deepEqual([init.images[0].brand, init.images[0].model], ['samsung', 'SM-S9180']);
  // Two reads around initProxy, one for the phone's current proxy (none here, 16 Dec 2026), one for ADB's state, and
  // one for the proxy-exit log before the number step (7 Dec 2026).
  assert.equal(calls.filter((call) => call.url.endsWith('/cloudPhone/info')).length, 5);
  // ADB: opened for this phone only before the screen work and closed after it (16 Dec 2026), whatever DuoPlus answers.
  const adb = calls.filter((call) => /\/cloudPhone\/(open|close)Adb$/.test(call.url));
  assert.deepEqual(adb.map((call) => [call.url.split('/').pop(), JSON.parse(call.init.body)]), [
    ['openAdb', { image_ids: [reserved[0].duoplus_id] }], ['closeAdb', { image_ids: [reserved[0].duoplus_id] }],
  ]);
  const exits = await q("SELECT detail FROM public.wa_line_service_events WHERE kind = 'proxy_exit'");
  assert.deepEqual(exits.map((row) => row.detail.step), ['enter_number']);
  assert.equal(order.automation.proxy.port, 11000);
  assert.equal(JSON.stringify([order, await q('SELECT * FROM public.wa_line_service_events'), logs]).includes(PROXY_PASSWORD), false);
});

test('a run started late in the worker\'s life stops before the wall clock and hands over with time_budget', async () => {
  await proxyPhones('D-1');
  duoplusRoutes({ agentAnswer: { state: 'SUCCEEDED', success: true, result_json: '{"success":true}' } });
  // Changed expectation (10b, 20 Dec): "late" follows the worker's life (was now - 395_000, late only for a 400 s worker).
  const late = deps(AUTOMATIC, { bootAt: now - (WORKER_LIMIT_MS - 5_000) });
  assert.equal((await handleLineOrders(orderRequest('create', create), late)).status, 200);
  await Promise.all(tasks);
  const [order] = await q('SELECT * FROM public.wa_line_service_orders');
  assert.equal(order.queue, 'assisted');
  assert.equal(order.automation.help.reason, 'time_budget');
  // The first step that needs time is the phone's Saudi internet; nothing was asked of DuoPlus or the phone.
  assert.equal(callbacksTo(ALPHA).at(-1).detail.reason, 'automation:set_proxy:time_budget');
  assert.deepEqual(proxyCalls(), []);
  // No phone action was started once the run had no time left.
  assert.equal(calls.some((call) => call.url === 'https://agent-gateway.duoplus.net/agent-command'), false);
});

// The robot was built for 900 s, but the router was not swapped (or an old main was kept): 395 s into a 400 s worker
// the run must hand over with time_budget at once, not plan until 840 s and be killed at 400 s.
for (const [said, value] of [['gave 400 s', '400000'], ['said nothing (an older router)', null]]) {
  test(`review 17, S1: a worker whose router ${said} plans with 400 s, not the robot's 900 s`, async () => {
    await proxyPhones('D-1');
    duoplusRoutes({ agentAnswer: { state: 'SUCCEEDED', success: true, result_json: '{"success":true}' } });
    const env = { ...AUTOMATIC };
    if (value === null) delete env.ROUTER_WORKER_LIMIT_MS; else env.ROUTER_WORKER_LIMIT_MS = value;
    assert.equal((await handleLineOrders(orderRequest('create', create), deps(env, { bootAt: now - 395_000 }))).status, 200);
    await Promise.all(tasks);
    const [order] = await q('SELECT * FROM public.wa_line_service_orders');
    assert.equal(order.automation.help?.reason, 'time_budget');
    assert.equal(calls.some((call) => call.url === 'https://agent-gateway.duoplus.net/agent-command'), false);
  });
}

test('Saudi internet: a phone without a proxy login goes to a person; with the reseller switch on it gets its own sub-user', async () => {
  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('D-1', 'stock', 'on')`);
  duoplusRoutes();
  assert.equal((await handleLineOrders(orderRequest('create', create), deps(AUTOMATIC))).status, 200);
  await Promise.all(tasks);
  assert.deepEqual(callbacksTo(ALPHA).map((body) => [body.state, body.detail.reason ?? null]), [['needs_help', 'automation:set_proxy:proxy_details_missing']]);
  assert.deepEqual(proxyCalls(), []);

  // Reseller switch on but no sign-in: still a person, and DataImpulse is never called.
  const second = '22222222-2222-4222-8222-222222222222';
  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('D-2', 'stock', 'on')`);
  await handleLineOrders(orderRequest('create', { ...create, order_id: second }, { orderId: second }), deps({ ...AUTOMATIC, DATAIMPULSE_RESELLER_ENABLED: 'true' }));
  await Promise.all(tasks);
  assert.equal(callbacksTo(ALPHA).at(-1).detail.reason, 'automation:set_proxy:proxy_details_missing');
  assert.equal(calls.some((call) => call.url.startsWith('https://api.dataimpulse.com/')), false);

  // Switch and sign-in: one mobile Saudi sub-user, its password into Vault, its login and id onto the row.
  const third = '33333333-3333-4333-8333-333333333333';
  // D-1 (still without a login) goes back to stock for this order.
  await q(`UPDATE public.wa_phones SET state = 'stock', line_order_id = NULL WHERE duoplus_id = 'D-1'`);
  routes['https://api.dataimpulse.com/reseller/user/token/get'] = () => Response.json({ token: 'synthetic-jwt' });
  routes['https://api.dataimpulse.com/reseller/sub-user/create'] = () => Response.json({ id: 9, login: 'synthetic-sub-9', password: 'synthetic-sub-password' });
  const reseller = { ...AUTOMATIC, DATAIMPULSE_RESELLER_ENABLED: 'true', DATAIMPULSE_LOGIN: 'synthetic-api-login', DATAIMPULSE_PASSWORD: 'synthetic-api-password' };
  await handleLineOrders(orderRequest('create', { ...create, order_id: third }, { orderId: third }), deps(reseller));
  await Promise.all(tasks);
  const created = calls.find((call) => call.url === 'https://api.dataimpulse.com/reseller/sub-user/create');
  assert.deepEqual(JSON.parse(created.init.body).default_pool_parameters, { countries: ['sa'], rotation_interval: 120 });
  assert.equal(JSON.parse(created.init.body).pool_type, 'mobile');
  const [phone] = await q(`SELECT id, proxy_login, proxy_subuser_id, proxy_password_secret_name FROM public.wa_phones WHERE line_order_id = (SELECT id FROM public.wa_line_service_orders WHERE company_order_id = $1)`, [third]);
  assert.deepEqual([phone.proxy_login, phone.proxy_subuser_id, phone.proxy_password_secret_name], ['synthetic-sub-9', 9, `wa_proxy/${phone.id}`]);
  assert.equal((await controlLookups(db).readControlSecret(`wa_proxy/${phone.id}`)), 'synthetic-sub-password');
  assert.match(callbacksTo(ALPHA).at(-1).detail.reason, /^automation:enter_number:/);
  assert.equal(JSON.stringify([await q('SELECT * FROM public.wa_line_service_orders'), await q('SELECT * FROM public.wa_line_service_events'), logs]).includes('synthetic-sub-password'), false);
});

test('a company outside LINE_SERVICE_AUTOMATION_COMPANIES, or no DuoPlus key, stays with a person', async () => {
  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('D-1', 'stock', 'on')`);
  acceptCallbacks(BETA, BETA_KEY);
  await handleLineOrders(orderRequest('create', create, { key: BETA_KEY, origin: BETA }), deps(AUTOMATIC));
  await handleLineOrders(orderRequest('create', { ...create, order_id: '22222222-2222-4222-8222-222222222222' }, { orderId: '22222222-2222-4222-8222-222222222222' }),
    deps({ ...AUTOMATIC, DUOPLUS_API_KEY: '' }));
  const queues = (await q('SELECT company, queue FROM public.wa_line_service_orders ORDER BY company')).map((row) => `${row.company}:${row.queue}`);
  assert.deepEqual(queues, ['alpha:assisted', 'beta:assisted']);
  assert.equal(tasks.length, 0);
});

test('time budget helpers: refuse a phone action without enough time, cut DuoPlus requests at the deadline', async () => {
  let clock = 0;
  const used = [];
  const device = { id: 'D', readScreen: async () => { used.push('read'); return { nodes: [] }; }, tap: async () => used.push('tap'),
    type: async () => used.push('type'), key: async () => used.push('key'), openApp: async () => used.push('open'),
    back: async () => used.push('back'), wait: async () => used.push('wait') };
  const guarded = withTimeBudget(device, { deadline: 60_000, now: () => clock });
  await guarded.readScreen();
  await guarded.wait(3_000);
  clock = 60_000 - MIN_ACTION_MS + 1;
  await assert.rejects(guarded.tap({ text: 'x' }), (error) => error.reason === 'time_budget');
  await assert.rejects(guarded.wait(1), (error) => error.reason === 'time_budget');
  assert.deepEqual(used, ['read', 'wait']);
  // Tapping by position (the ⋮ menu) is offered only when the phone can, and is refused without time too.
  assert.equal('tapAt' in guarded, false);
  const positioned = withTimeBudget({ ...device, tapAt: async () => used.push('tapAt') }, { deadline: 60_000, now: () => clock });
  await assert.rejects(positioned.tapAt({ text: 'Linked devices' }), (error) => error.reason === 'time_budget');
  clock = 0;
  await positioned.tapAt({ text: 'Linked devices' });
  assert.deepEqual(used, ['read', 'wait', 'tapAt']);

  const seen = [];
  const cut = fetchUntil(async (url, init) => { seen.push(init.signal); return new Response('ok'); }, { deadline: 10_000, now: () => clock });
  clock = 0;
  await cut('https://example.test', {});
  assert.equal(seen[0] instanceof AbortSignal, true);
  clock = 9_500;
  await assert.rejects(cut('https://example.test', {}), (error) => error.name === 'TimeoutError');

  assert.equal(runDeadline({ startedAt: 5_000, bootAt: 0 }), 900_000 - RESERVE_MS);
  assert.equal(runDeadline({ startedAt: 5_000, bootAt: undefined }), 905_000 - RESERVE_MS);
  assert.equal(runDeadline({ startedAt: 5_000, bootAt: 0, workerLimitMs: 150_000 }), 150_000 - RESERVE_MS);
});

test('timers: Bearer from Vault first, then the function\'s own switch per job', async () => {
  assert.deepEqual(await json(await handleLineOrders(timerRequest('stock', 'wrong'), deps({ LINE_SERVICE_TIMERS: 'stock' }))), { status: 401, body: { error: 'unauthorized' } });
  assert.equal((await handleLineOrders(timerRequest('stock', 'not-for-this-function'), deps({ LINE_SERVICE_TIMERS: 'stock' }))).status, 401);
  assert.deepEqual(await json(await handleLineOrders(timerRequest('stock'), deps())), { status: 503, body: { error: 'timer off', job: 'stock' } });
  await q("DELETE FROM vault.decrypted_secrets WHERE name = 'line_service_cron_secret'");
  assert.equal((await handleLineOrders(timerRequest('stock'), deps({ LINE_SERVICE_TIMERS: 'stock' }))).status, 401);
  const get = new Request('https://control.example.test/line-orders/timers/stock', { method: 'GET', headers: { Authorization: `Bearer ${CRON}` } });
  assert.equal((await handleLineOrders(get, deps({ LINE_SERVICE_TIMERS: 'stock' }))).status, 405);
});

test('nocode timer (16 Dec 2026): resumes starting phones always; asks for voice calls only with the call fallback on', async () => {
  const env = { ...AUTOMATIC, LINE_SERVICE_TIMERS: 'nocode' };
  assert.deepEqual(await json(await handleLineOrders(timerRequest('nocode'), deps(env))), {
    status: 202, body: { ok: true, job: 'nocode', accepted: true, call_fallback: 'off' },
  });
  assert.deepEqual(await Promise.all(tasks), [[]]);
  tasks.length = 0;
  await q(`INSERT INTO public.control_settings(key, value) VALUES ('line_service_settings', $1)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [JSON.stringify({ verification: { call_fallback: true } })]);
  assert.deepEqual(await json(await handleLineOrders(timerRequest('nocode'), deps(env))), {
    status: 202, body: { ok: true, job: 'nocode', accepted: true },
  });
  assert.deepEqual(await Promise.all(tasks), [[]], 'no order is waiting for a code, so nothing is touched');
  assert.equal(calls.filter((call) => call.url.includes('duoplus')).length, 0);
});

test('stock and power timers plan without spending: no DuoPlus call, only phone-seen times recorded', async () => {
  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('D-1', 'stock', 'on'), ('D-2', 'in_use', 'off')`);
  const env = { LINE_SERVICE_TIMERS: 'stock,power', DUOPLUS_API_KEY: 'synthetic-duoplus-key' };
  assert.deepEqual(await json(await handleLineOrders(timerRequest('stock'), deps(env))), {
    status: 200, body: { ok: true, job: 'stock', stock: 1, purchase_quantity: 2, renewals: 0 },
  });
  assert.deepEqual(await json(await handleLineOrders(timerRequest('power'), deps(env))), {
    status: 200, body: { ok: true, job: 'power', seen: 1, planned: 0 },
  });
  assert.equal(calls.length, 0);
  const seen = await q("SELECT duoplus_id FROM public.wa_phones WHERE phone_seen_at IS NOT NULL");
  assert.deepEqual(seen.map((row) => row.duoplus_id), ['D-1']);
  assert.equal((await q('SELECT count(*)::int AS n FROM public.wa_provider_audit'))[0].n, 0);
});

test('caps timer delivers each company\'s newest limits through its signed callback and records the answer', async () => {
  await q("SELECT control_private.wa_caps_queue('alpha')");
  const response = await json(await handleLineOrders(timerRequest('caps'), deps({ LINE_SERVICE_TIMERS: 'caps' })));
  assert.deepEqual(response, { status: 200, body: { ok: true, job: 'caps', delivered: 1, failed: 0 } });
  const [body] = callbacksTo(ALPHA);
  assert.equal(body.action, 'line_caps');
  const [outbox] = await q("SELECT delivered_version, version FROM public.wa_caps_outbox WHERE company = 'alpha'");
  assert.equal(outbox.delivered_version, outbox.version);
});

test('probe timer remembers sessions between runs: WORKING is reported once, two failures make UNREACHABLE', async () => {
  await q(`INSERT INTO public.wa_gateways(id, gcp_project, region, machine_type, origin, status, capacity)
           VALUES ('gw-01', 'synthetic-project', 'me-central1', 'e2-small', 'https://gw.example.test', 'active', 10)`);
  await q(`INSERT INTO public.wa_gateway_tenants(gateway_id, company, tenant, key_secret_name) VALUES ('gw-01', 'alpha', 'alpha', 'wa_tenant/alpha')`);
  let healthy = true;
  routes['https://gw.example.test/healthz'] = () => Response.json({ gatewayReachable: healthy });
  routes['https://gw.example.test/waha/api/sessions'] = (_url, init) => (init.headers['x-app-proxy-secret'] === 'synthetic-tenant-key'
    ? Response.json([{ name: 'app_alpha_1', status: 'WORKING' }]) : new Response('no', { status: 401 }));
  const probes = [];
  routes[`${ALPHA}/api/whatsapp/line-probe`] = (_url, init) => { probes.push(JSON.parse(init.body)); return Response.json({ ok: true }); };
  const env = { LINE_SERVICE_TIMERS: 'probe' };

  assert.deepEqual((await json(await handleLineOrders(timerRequest('probe'), deps(env)))).body, { ok: true, job: 'probe', sessions: 1, changes: 1 });
  assert.deepEqual((await json(await handleLineOrders(timerRequest('probe'), deps(env)))).body.changes, 0);
  healthy = false;
  assert.equal((await json(await handleLineOrders(timerRequest('probe'), deps(env)))).body.changes, 0);
  assert.equal((await json(await handleLineOrders(timerRequest('probe'), deps(env)))).body.changes, 1);
  assert.deepEqual(probes.map((body) => body.status), ['WORKING', 'UNREACHABLE']);
  const [state] = await q('SELECT observation FROM public.wa_line_probe_state');
  assert.equal(state.observation.status, 'UNREACHABLE');
  assert.equal((await q('SELECT count(*)::int AS n FROM public.wa_ops_alerts'))[0].n, 2);
});

test('review 17, I3: the probe timer closes a left-open ADB even when the company refuses the probe', async () => {
  await q(`INSERT INTO public.wa_gateways(id, gcp_project, region, machine_type, origin, status, capacity)
           VALUES ('gw-01', 'synthetic-project', 'me-central1', 'e2-small', 'https://gw.example.test', 'active', 10)`);
  await q(`INSERT INTO public.wa_gateway_tenants(gateway_id, company, tenant, key_secret_name) VALUES ('gw-01', 'alpha', 'alpha', 'wa_tenant/alpha')`);
  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('D-1', 'stock', 'on')`);
  routes['https://gw.example.test/healthz'] = () => Response.json({ gatewayReachable: true });
  routes['https://gw.example.test/waha/api/sessions'] = () => Response.json([{ name: 'app_alpha_1', status: 'FAILED' }]);
  routes[`${ALPHA}/api/whatsapp/line-probe`] = () => new Response('down', { status: 502 });
  routes['https://openapi.duoplus.net/api/v1/cloudPhone/list'] = () => Response.json({ code: 200, data: { list: [{ id: 'D-1', status: 1, adb_status: 1 }] } });
  routes['https://openapi.duoplus.net/api/v1/cloudPhone/closeAdb'] = (_url, init) => Response.json({ code: 200, data: { success: JSON.parse(init.body).image_ids, fail: [] } });
  const env = { LINE_SERVICE_TIMERS: 'probe', DUOPLUS_API_KEY: 'synthetic-duoplus-key' };
  // Two minutes in a row: the refused probe still fails the timer, but each minute the sweep has run.
  for (let minute = 0; minute < 2; minute += 1) {
    const before = calls.filter((call) => call.url.endsWith('/cloudPhone/closeAdb')).length;
    const response = await json(await handleLineOrders(timerRequest('probe'), deps(env)));
    assert.equal(response.status, 503, 'a refused probe is still a failed timer');
    assert.ok(calls.some((call) => call.url === `${ALPHA}/api/whatsapp/line-probe`), 'the probe was tried');
    assert.equal(calls.filter((call) => call.url.endsWith('/cloudPhone/closeAdb')).length, before + 1, `minute ${minute + 1}: ADB closed`);
  }
});

test('retries need automation, usage needs DataImpulse credentials; both refuse plainly', async () => {
  const env = { LINE_SERVICE_TIMERS: 'retries,usage' };
  assert.deepEqual(await json(await handleLineOrders(timerRequest('retries'), deps(env))), { status: 503, body: { error: 'automation off', job: 'retries' } });
  assert.deepEqual(await json(await handleLineOrders(timerRequest('usage'), deps(env))), { status: 503, body: { error: 'not configured', job: 'usage' } });
  assert.equal(calls.length, 0);
});

test('live timer: an order the company already has live is closed here too, its phone in use (the 510f50f2 case)', async () => {
  const [linking] = await q(`INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, queue, checklist, callback_origin, callback_key_secret_name, state)
    VALUES ('alpha', $1, 'wassel', $2, 'assisted', '[]'::jsonb, $3, 'line_service/alpha', 'linking') RETURNING id`, [ORDER, PHONE, ALPHA]);
  const [phone] = await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status, line_order_id) VALUES ('D-9', 'reserved', 'on', $1) RETURNING id`, [linking.id]);
  await q('UPDATE public.wa_line_service_orders SET phone = $2 WHERE id = $1', [linking.id, phone.id]);
  const asked = [];
  routes[`${ALPHA}/api/whatsapp/line-order-callback`] = (_url, init) => {
    const valid = verifyWasselSignature({ rawBody: init.body, timestamp: init.headers['x-wassel-timestamp'], signature: init.headers['x-wassel-signature'], secret: KEY, now });
    if (!valid) return new Response('bad signature', { status: 401 });
    const body = JSON.parse(init.body);
    asked.push(body.action);
    return Response.json({ state: body.order_id === ORDER ? 'live' : 'linking' });
  };
  const env = { LINE_SERVICE_TIMERS: 'live' };
  assert.deepEqual(await json(await handleLineOrders(timerRequest('live'), deps(env))), { status: 200, body: { ok: true, job: 'live', checked: 1, live: 1 } });
  assert.deepEqual(asked, ['order_state']);
  const [order] = await q('SELECT state, queue FROM public.wa_line_service_orders WHERE id = $1', [linking.id]);
  assert.deepEqual([order.state, order.queue], ['live', 'closed']);
  assert.equal((await q('SELECT state FROM public.wa_phones WHERE id = $1', [phone.id]))[0].state, 'in_use');
  // A second run has nothing left to check.
  assert.deepEqual((await json(await handleLineOrders(timerRequest('live'), deps(env)))).body, { ok: true, job: 'live', checked: 0, live: 0 });
});

test('keepalive timer: off by default; when HQ enables it, a due phone is powered on within the price ceiling', async () => {
  const listed = [];
  routes['https://openapi.duoplus.net/api/v1/cloudPhone/list'] = (_url, init) => { listed.push(JSON.parse(init.body)); return Response.json({ code: 200, data: { list: [{ id: 'D-1', status: 2, adb_status: 0 }] } }); };
  routes['https://openapi.duoplus.net/api/v1/cloudPhone/powerOn'] = (_url, init) => Response.json({ code: 200, data: { success: JSON.parse(init.body).image_ids, fail: [] } });
  const env = { LINE_SERVICE_TIMERS: 'keepalive', DUOPLUS_API_KEY: 'synthetic-duoplus-key' };
  assert.deepEqual(await json(await handleLineOrders(timerRequest('keepalive'), deps({ LINE_SERVICE_TIMERS: 'keepalive' }))), { status: 503, body: { error: 'not configured', job: 'keepalive' } });
  assert.deepEqual((await json(await handleLineOrders(timerRequest('keepalive'), deps(env)))).body, { ok: true, job: 'keepalive', actions: [] });
  assert.equal(calls.length, 0);

  await q("INSERT INTO public.control_settings(key, value) VALUES ('line_service_settings', $1)", [JSON.stringify({
    priceCeilingUsd: 1.2, power_price_ceiling_usd: 1.2, power_unit_price_usd: 1.2, keepalive: { enabled: true, phones: ['D-1'], every_days: 7, window_minutes: 15 },
  })]);
  const body = (await json(await handleLineOrders(timerRequest('keepalive'), deps(env)))).body;
  assert.deepEqual(body.actions, [{ phone: '…-1', type: 'power_on', ok: true }]);
  assert.equal(calls.filter((call) => call.url.endsWith('/cloudPhone/powerOn')).length, 1);
  const [state] = await q("SELECT started_at FROM public.wa_keepalive_state WHERE duoplus_id = 'D-1'");
  assert.ok(state.started_at);
  assert.equal((await q('SELECT count(*)::int AS n FROM public.wa_provider_audit'))[0].n, 1);
});

test('lookups: company keys only through the sign-up door, the registry by its exact origin', async () => {
  const lookups = controlLookups(db);
  assert.equal(await lookups.resolveSecret('line_service/alpha'), KEY);
  assert.equal(await lookups.resolveSecret('monitor_cron_secret'), null);
  assert.equal(await lookups.resolveSecret('line_service_cron_secret'), null);
  assert.equal((await lookups.resolveCompany(ALPHA)).slug, 'alpha');
  assert.equal(await lookups.resolveCompany('https://unknown.app.example.test'), null);
  await q(`INSERT INTO public.fleet_companies(slug, status, origin) VALUES ('twin', 'active', '${ALPHA}')`);
  assert.equal(await lookups.resolveCompany(ALPHA), null);
});

test('the timers migration schedules nothing by default and only listed, known timers when asked', async () => {
  // PGlite has no pg_cron: applying returns at once and schedules nothing.
  assert.deepEqual((await q('SELECT control_private.line_service_schedule_apply() AS jobs'))[0].jobs, []);
  await pg.exec(`
    CREATE SCHEMA cron;
    CREATE TABLE cron.job(jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text);
    CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE sql AS
      $stub$ INSERT INTO cron.job(jobname, schedule, command) VALUES (p_name, p_schedule, p_command) RETURNING jobid $stub$;
    CREATE FUNCTION cron.unschedule(p_id bigint) RETURNS boolean LANGUAGE sql AS
      $stub$ DELETE FROM cron.job WHERE jobid = p_id RETURNING true $stub$;
    CREATE SCHEMA net;
    CREATE TABLE net.posts(id bigserial PRIMARY KEY, url text, headers jsonb, timeout integer);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
      RETURNS bigint LANGUAGE sql AS $stub$ INSERT INTO net.posts(url, headers, timeout) VALUES (url, headers, timeout_milliseconds) RETURNING id $stub$;
  `);
  try {
    assert.deepEqual((await q('SELECT control_private.line_service_schedule_apply() AS jobs'))[0].jobs, []);
    await q("INSERT INTO public.control_settings(key, value) VALUES ('line_service_timers', ' probe,caps ,probe')");
    // Configuration missing: no origin in Vault.
    await assert.rejects(q('SELECT control_private.line_service_schedule_apply()'), /configuration missing/);
    await q("INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES ('control_origin', 'https://control.example.test/')");
    assert.deepEqual((await q('SELECT control_private.line_service_schedule_apply() AS jobs'))[0].jobs, ['caps', 'probe']);
    const jobs = await q('SELECT jobname, schedule, command FROM cron.job ORDER BY jobname');
    assert.deepEqual(jobs.map((job) => [job.jobname, job.schedule]), [['line-service-caps', '*/5 * * * *'], ['line-service-probe', '* * * * *']]);
    // The scheduled command carries no secret.
    assert.equal(jobs.every((job) => !job.command.includes(CRON)), true);

    await q("SELECT control_private.line_service_dispatch('probe')");
    const [post] = await q('SELECT url, headers, timeout FROM net.posts');
    assert.equal(post.url, 'https://control.example.test/functions/v1/line-orders/timers/probe');
    assert.equal(post.headers.Authorization, `Bearer ${CRON}`);
    assert.equal(post.timeout, 120000);
    await assert.rejects(q("SELECT control_private.line_service_dispatch('purchase')"), /unknown_line_service_timer/);

    await q("UPDATE public.control_settings SET value = 'probe,purchase' WHERE key = 'line_service_timers'");
    await assert.rejects(q('SELECT control_private.line_service_schedule_apply()'), /unknown_line_service_timer: purchase/);
    // Turning it off again removes every line-service job and leaves other jobs alone.
    await q("INSERT INTO cron.job(jobname, schedule, command) VALUES ('fleet-monitor', '*/15 * * * *', 'SELECT 1')");
    await q("DELETE FROM public.control_settings WHERE key = 'line_service_timers'");
    assert.deepEqual((await q('SELECT control_private.line_service_schedule_apply() AS jobs'))[0].jobs, []);
    assert.deepEqual((await q('SELECT jobname FROM cron.job')).map((job) => job.jobname), ['fleet-monitor']);

    for (const name of ['line_service_dispatch(text)', 'line_service_schedule_apply()', 'line_service_timer_schedule(text)']) {
      const [{ acl }] = await q(`SELECT proacl::text AS acl FROM pg_proc WHERE oid = 'control_private.${name}'::regprocedure`);
      assert.equal(/(^|[{,])(anon|authenticated)=/.test(acl) || /(^|[{,])=X/.test(acl), false, `${name}: ${acl}`);
    }
    const [{ rls }] = await q("SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'public.wa_line_probe_state'::regclass");
    assert.equal(rls, true);
  } finally {
    await pg.exec('DROP SCHEMA cron CASCADE; DROP SCHEMA net CASCADE;');
  }
});

test('the postgres.js adapter rolls a failed transaction back', async () => {
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query(`INSERT INTO public.wa_phones(duoplus_id) VALUES ('D-rollback')`);
    throw new Error('stop');
  }), /stop/);
  assert.equal((await q("SELECT count(*)::int AS n FROM public.wa_phones WHERE duoplus_id = 'D-rollback'"))[0].n, 0);
});
