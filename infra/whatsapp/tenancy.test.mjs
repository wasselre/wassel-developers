import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { proxyWaha } from './proxy.mjs';
import {
  createTenantLogger, createTokenBucket, decideRequest, decodeGatewayPath,
  legacyTenant, tenantForKey, validateTenantTable,
} from './tenancy.mjs';

const keyA = 'synthetic-alpha-key-'.repeat(3);
const keyB = 'synthetic-beta-key-'.repeat(3);
const hash = key => createHash('sha256').update(key).digest('hex');
const table = (ratePerMinute = 60) => validateTenantTable([
  { tenant: 'alpha', keySha256: hash(keyA), prefix: 'app_alpha_', maxSessions: 1, ratePerMinute },
  { tenant: 'beta', keySha256: hash(keyB), prefix: 'app_beta_', maxSessions: 1, ratePerMinute },
]);

function request(key, path, method = 'GET', body) {
  return new Request('https://relay.invalid' + path, {
    method,
    headers: { 'x-app-proxy-secret': key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function relay(fetchImpl, options = {}) {
  const tenants = options.tenants ?? table();
  return {
    gatewayOrigin: 'http://gateway:3000', internalGateway: true, apiKey: 'synthetic-gateway-key',
    tenants, rateLimiter: options.rateLimiter ?? createTokenBucket(), fetchImpl,
    ...(options.onEvent ? { onEvent: options.onEvent } : {}),
  };
}

test('tenant lookup uses SHA-256 hashes and rejects an unknown key before fetch', async () => {
  const tenants = table();
  assert.equal(tenantForKey(tenants, keyA).tenant, 'alpha');
  assert.equal(tenantForKey(tenants, keyB).tenant, 'beta');
  assert.equal(tenantForKey(tenants, 'wrong'), null);
  let calls = 0;
  const response = await proxyWaha(request('wrong', '/waha/api/sessions'), relay(async () => { calls++; }));
  assert.equal(response.status, 401);
  assert.equal(calls, 0);
});

test('tenant A cannot list, create, start, read files or send on tenant B sessions', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return Response.json([]); };
  const options = relay(fetchImpl);
  const attempts = [
    request(keyA, '/waha/api/sessions?session=app_beta_one'),
    request(keyA, '/waha/api/sessions', 'POST', { name: 'app_beta_new' }),
    request(keyA, '/waha/api/sessions/app_beta_one/start', 'POST', {}),
    request(keyA, '/waha/api/files/app_beta_one/private.jpg'),
    request(keyA, '/waha/api/sendText', 'POST', { session: 'app_beta_one', chatId: 'app_beta_chat', text: 'synthetic' }),
    request(keyA, '/waha/api/sendText', 'POST', { session: 'app_alpha_one', chatId: 'app_beta_chat', text: 'synthetic' }),
  ];
  for (const attempt of attempts) {
    const response = await proxyWaha(attempt, options);
    assert.equal(response.status, 403);
  }
  assert.equal(calls, 0);
});

test('session listing filters upstream rows and never forwards caller all=true', async () => {
  let upstreamUrl;
  const response = await proxyWaha(request(keyA, '/waha/api/sessions?all=true'), relay(async url => {
    upstreamUrl = url;
    return Response.json([{ name: 'app_alpha_one' }, { name: 'app_beta_one' }, { name: 'app_alpha_two' }]);
  }));
  assert.equal(response.status, 200);
  assert.equal(upstreamUrl, 'http://gateway:3000/api/sessions');
  assert.deepEqual(await response.json(), [{ name: 'app_alpha_one' }, { name: 'app_alpha_two' }]);
});

test('session create enforces maxSessions against own sessions only', async () => {
  const urls = [];
  const full = await proxyWaha(request(keyA, '/waha/api/sessions', 'POST', { name: 'app_alpha_new' }), relay(async url => {
    urls.push(url);
    return Response.json([{ name: 'app_alpha_one' }, { name: 'app_beta_one' }]);
  }));
  assert.equal(full.status, 403);
  assert.equal(urls.length, 1);

  urls.length = 0;
  const allowed = await proxyWaha(request(keyA, '/waha/api/sessions', 'POST', { name: 'app_alpha_new' }), relay(async url => {
    urls.push(url);
    if (urls.length === 1) return Response.json([{ name: 'app_beta_one' }]);
    return Response.json({ name: 'app_alpha_new' });
  }));
  assert.equal(allowed.status, 200);
  assert.equal(urls.length, 2);
});

test('own session routes and files remain usable', async () => {
  const start = await proxyWaha(request(keyA, '/waha/api/sessions/app_alpha_one/start', 'POST', {}), relay(async () => Response.json({ status: 'WORKING' })));
  assert.equal(start.status, 200);
  const file = await proxyWaha(request(keyA, '/waha/api/files/app_alpha_one/picture.jpg'), relay(async () => new Response('synthetic-file', { headers: { 'content-type': 'image/jpeg' } })));
  assert.equal(file.status, 200);
  assert.equal(await file.text(), 'synthetic-file');
});

test('encoded slashes, traversal and double encoding are refused before fetch', async () => {
  for (const path of ['/api/files/app_alpha_one%2fsecret', '/api/files/app_alpha_one%5csecret', '/api/files/app_alpha_one/%2e%2e/secret', '/api/files/app_alpha_one%252fsecret']) {
    assert.throws(() => decodeGatewayPath(path));
    let calls = 0;
    const response = await proxyWaha(request(keyA, '/waha' + path), relay(async () => { calls++; }));
    assert.ok([400, 403].includes(response.status));
    assert.equal(calls, 0);
  }
});

test('query and body session identifiers must remain inside the tenant prefix', () => {
  const tenant = table()[0];
  assert.equal(decideRequest({ tenant, method: 'GET', path: '/api/sessions', query: new URLSearchParams('session=app_beta_one') }).status, 403);
  assert.equal(decideRequest({ tenant, method: 'POST', path: '/api/sendText', body: { session: 'app_alpha_one', chatId: 'app_beta_chat' } }).status, 403);
  assert.equal(decideRequest({ tenant, method: 'POST', path: '/api/sendText', body: { session: 'app_alpha_one', chatId: '15550000000@c.us' } }).ok, true);
});

test('legacy app_ prefix works alone and is refused with a second tenant', async () => {
  const legacy = legacyTenant(keyA);
  assert.equal(legacy[0].prefix, 'app_');
  assert.throws(() => validateTenantTable([
    { tenant: 'legacy', keySha256: hash(keyA), prefix: 'app_', maxSessions: 1, ratePerMinute: 60, legacy: true },
    { tenant: 'beta', keySha256: hash(keyB), prefix: 'app_beta_', maxSessions: 1, ratePerMinute: 60 },
  ]), /legacy tenant/);
  const response = await proxyWaha(request(keyA, '/waha/api/app_sales/auth/qr'), relay(async () => Response.json({ qr: 'synthetic' }), { tenants: legacy }));
  assert.equal(response.status, 200);
});

test('token buckets are independent per tenant and refill over time', async () => {
  let now = 0;
  const options = relay(async () => Response.json([]), { tenants: table(2), rateLimiter: createTokenBucket(() => now) });
  assert.equal((await proxyWaha(request(keyA, '/waha/api/sessions'), options)).status, 200);
  assert.equal((await proxyWaha(request(keyA, '/waha/api/sessions'), options)).status, 200);
  assert.equal((await proxyWaha(request(keyA, '/waha/api/sessions'), options)).status, 429);
  assert.equal((await proxyWaha(request(keyB, '/waha/api/sessions'), options)).status, 200);
  now += 30_000;
  assert.equal((await proxyWaha(request(keyA, '/waha/api/sessions'), options)).status, 200);
});

test('relay logs contain only tenant counters and route names', async () => {
  const lines = [];
  const onEvent = createTenantLogger(line => lines.push(line));
  await proxyWaha(request(keyA, '/waha/api/sessions?all=true'), relay(async () => Response.json([{ name: 'app_alpha_one' }]), { onEvent }));
  const event = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(event).sort(), ['count', 'route', 'tenant']);
  assert.equal(event.tenant, 'alpha');
  assert.equal(event.route, 'sessions.list');
  assert.equal(lines[0].includes(keyA), false);
  assert.equal(lines[0].includes('app_alpha_one'), false);
  assert.equal(lines[0].includes('all=true'), false);
});


test('raw traversal is refused and concurrent creates cannot exceed maxSessions', async () => {
  let traversalCalls = 0;
  const traversal = await proxyWaha(request(keyA, '/waha/api/sessions'), {
    ...relay(async () => { traversalCalls++; }),
    rawUrl: '/waha/api/files/app_alpha_one/%2e%2e/secret',
  });
  assert.equal(traversal.status, 400);
  assert.equal(traversalCalls, 0);

  let ownSessions = 0;
  let creates = 0;
  const options = {
    ...relay(async (url, init) => {
      const target = new URL(url);
      if (target.pathname === '/api/sessions' && init.method === 'GET') {
        return Response.json(Array.from({ length: ownSessions }, (_, index) => ({ name: `app_alpha_${index}` })));
      }
      if (target.pathname === '/api/sessions' && init.method === 'POST') {
        creates++;
        ownSessions++;
        return Response.json({ status: 'created' });
      }
      throw new Error('Unexpected synthetic route');
    }),
    creationQueues: new Map(),
  };
  const responses = await Promise.all([
    proxyWaha(request(keyA, '/waha/api/sessions', 'POST', { name: 'app_alpha_one' }), options),
    proxyWaha(request(keyA, '/waha/api/sessions', 'POST', { name: 'app_alpha_two' }), options),
  ]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 403]);
  assert.equal(creates, 1);
});
