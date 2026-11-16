// node --test control/supabase/functions/cloud-signup/exchange.node.mjs
// Contract tests for the sign-up exchange, against fakes built from Meta's documented exchange
// (docs/whatsapp/providers/meta-whatsapp.md section 2). Nothing reaches Meta or a database.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { EXCHANGE_PATH, GRAPH_TOKEN_URL, HEALTH_PATH, handleCloudSignup, routeOf } from './exchange.mjs';

const NOW = Date.parse('2026-11-16T09:00:00.000Z');
const ORIGIN = 'https://wd-fake1.example.test';
const KEY = 'fake-company-signing-key';
const BASE = 'https://fakecontrol1.example.test/functions/v1/cloud-signup';
const INPUT = { code: 'AQD-fake_one.time~code', waba_id: '1444133197851144', phone_number_id: '1417581324770534' };

function sign(body, { key = KEY, at = NOW } = {}) {
  const timestamp = Math.floor(at / 1000).toString();
  return { 'x-wassel-timestamp': timestamp, 'x-wassel-signature': createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex') };
}

function harness({ env = {}, company = { slug: 'fake-co', status: 'active' }, secret = KEY, meta } = {}) {
  const calls = { meta: [], secrets: [], logs: [] };
  const values = { CLOUD_SIGNUP_EXCHANGE_ENABLED: 'true', META_APP_ID: '1763285098117044', META_APP_SECRET: 'fake-app-secret', ...env };
  const deps = {
    env: (name) => values[name],
    now: () => NOW,
    resolveCompany: async (origin) => (origin === ORIGIN ? company : null),
    resolveSecret: async (name) => { calls.secrets.push(name); return secret; },
    fetch: async (url, init) => {
      calls.meta.push({ url, init });
      return meta ? meta(url, init) : new Response(JSON.stringify({ access_token: 'EAAfake-business-token', token_type: 'bearer' }), { status: 200 });
    },
    log: (message, detail) => calls.logs.push([message, detail]),
  };
  return { deps, calls };
}

function exchangeRequest(body = JSON.stringify(INPUT), headers = sign(body), origin = ORIGIN) {
  return new Request(`${BASE}/exchange`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-wassel-company': origin, ...headers } });
}

test('routes the documented paths under any Supabase function prefix', () => {
  assert.equal(routeOf(`/cloud-signup${EXCHANGE_PATH.replace('/v1/cloud-signup', '')}`), 'exchange');
  assert.equal(routeOf(`/functions${EXCHANGE_PATH}`), 'exchange');
  assert.equal(routeOf(`/functions${HEALTH_PATH}`), 'health');
  assert.equal(routeOf('/functions/v1/cloud-signup/other'), null);
});

test('exchanges a signed code with Meta and returns the token once, logging ids only', async () => {
  const { deps, calls } = harness();
  const response = await handleCloudSignup(exchangeRequest(), deps);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { access_token: 'EAAfake-business-token', token_type: 'bearer', waba_id: INPUT.waba_id, phone_number_id: INPUT.phone_number_id });
  assert.equal(calls.meta.length, 1);
  const url = new URL(calls.meta[0].url);
  assert.equal(`${url.origin}${url.pathname}`, GRAPH_TOKEN_URL);
  assert.deepEqual([...url.searchParams.keys()].sort(), ['client_id', 'client_secret', 'code']);
  assert.equal(url.searchParams.get('client_id'), '1763285098117044');
  assert.equal(url.searchParams.get('code'), INPUT.code);
  assert.equal(calls.meta[0].init.method, 'GET');
  assert.equal(calls.meta[0].init.redirect, 'manual');
  assert.deepEqual(calls.secrets, ['line_service/fake-co']);
  const logged = JSON.stringify(calls.logs);
  for (const secret of ['EAAfake-business-token', 'fake-app-secret', INPUT.code, KEY]) assert.ok(!logged.includes(secret), `log leaks ${secret}`);
  assert.ok(logged.includes(INPUT.waba_id));
});

test('refuses while the exchange switch is off, before reading a key or calling Meta', async () => {
  const { deps, calls } = harness({ env: { CLOUD_SIGNUP_EXCHANGE_ENABLED: 'false' } });
  const response = await handleCloudSignup(exchangeRequest(), deps);
  assert.equal(response.status, 503);
  assert.equal(calls.meta.length, 0);
  assert.equal(calls.secrets.length, 0);
});

test('a bad, stale, foreign or missing signature is 401 and never reaches Meta', async () => {
  const body = JSON.stringify(INPUT);
  const cases = [
    exchangeRequest(body, sign(body, { key: 'another-company-key' })),
    exchangeRequest(body, sign(body, { at: NOW - 301_000 })),
    exchangeRequest(body, sign(`${body} `)),
    exchangeRequest(body, {}),
    exchangeRequest(body, sign(body), 'https://unknown.example.test'),
    exchangeRequest(body, sign(body), 'http://wd-fake1.example.test'),
  ];
  for (const request of cases) {
    const { deps, calls } = harness();
    const response = await handleCloudSignup(request, deps);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'unauthorized' });
    assert.equal(calls.meta.length, 0);
  }
});

test('an inactive company or a company without a Vault key is refused', async () => {
  for (const setup of [{ company: { slug: 'fake-co', status: 'suspended' } }, { secret: null }]) {
    const { deps, calls } = harness(setup);
    assert.equal((await handleCloudSignup(exchangeRequest(), deps)).status, 401);
    assert.equal(calls.meta.length, 0);
  }
});

test('the body is exactly code, waba_id and phone_number_id', async () => {
  for (const input of [{ ...INPUT, extra: 1 }, { ...INPUT, waba_id: 'abc' }, { ...INPUT, code: 'short' }, { code: INPUT.code, waba_id: INPUT.waba_id }]) {
    const { deps, calls } = harness();
    const body = JSON.stringify(input);
    assert.equal((await handleCloudSignup(exchangeRequest(body, sign(body)), deps)).status, 400);
    assert.equal(calls.meta.length, 0);
  }
  const { deps } = harness();
  const big = JSON.stringify({ ...INPUT, code: 'x'.repeat(5000) });
  assert.equal((await handleCloudSignup(exchangeRequest(big, sign(big)), deps)).status, 413);
});

test("Meta's refusal keeps its error code and returns no token", async () => {
  const { deps } = harness({ meta: () => new Response(JSON.stringify({ error: { code: 100, message: 'Invalid code' } }), { status: 400 }) });
  const response = await handleCloudSignup(exchangeRequest(), deps);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'exchange failed', meta_code: 100 });
  const { deps: empty } = harness({ meta: () => new Response(JSON.stringify({}), { status: 200 }) });
  assert.equal((await handleCloudSignup(exchangeRequest(), empty)).status, 502);
  const { deps: down } = harness({ meta: () => { throw new Error('network'); } });
  assert.equal((await handleCloudSignup(exchangeRequest(), down)).status, 504);
});

test('missing Meta app values answer 503 not configured', async () => {
  const { deps, calls } = harness({ env: { META_APP_SECRET: '' } });
  assert.equal((await handleCloudSignup(exchangeRequest(), deps)).status, 503);
  assert.equal(calls.meta.length, 0);
});

test('health answers a signed company with switch and configuration flags only', async () => {
  const { deps, calls } = harness({ env: { CLOUD_SIGNUP_EXCHANGE_ENABLED: 'false', META_APP_SECRET: '' } });
  const request = new Request(`${BASE}/health`, { method: 'GET', headers: { 'x-wassel-company': ORIGIN, ...sign('') } });
  const response = await handleCloudSignup(request, deps);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { ok: true, service: 'cloud-signup', graph_version: 'v27.0', exchange_enabled: false, meta_app_id: true, meta_app_secret: false, company_key: 'verified' });
  assert.ok(!JSON.stringify(body).includes('1763285098117044'));
  assert.equal(calls.meta.length, 0);
  const unsigned = new Request(`${BASE}/health`, { method: 'GET', headers: { 'x-wassel-company': ORIGIN } });
  assert.equal((await handleCloudSignup(unsigned, harness().deps)).status, 401);
});

test('other methods and paths are refused', async () => {
  const { deps } = harness();
  assert.equal((await handleCloudSignup(new Request(`${BASE}/exchange`, { method: 'GET' }), deps)).status, 405);
  assert.equal((await handleCloudSignup(new Request(`${BASE}/health`, { method: 'POST', body: '{}' }), deps)).status, 405);
  assert.equal((await handleCloudSignup(new Request(`${BASE}/tokens`, { method: 'POST', body: '{}' }), deps)).status, 404);
});
