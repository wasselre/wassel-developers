// The relay refuses a call without a known tenant key before reading its body (server.mjs), so an
// unauthenticated request can't make it buffer up to 25 MB on a server it shares with a database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';

const KEY = 'synthetic-tenant-key-'.repeat(3);
const PORT = 18000 + Math.floor(Math.random() * 1000);

function startRelay() {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: {
      ...process.env,
      RELAY_PORT: String(PORT),
      APP_WAHA_API_KEY: 'synthetic-gateway-key-'.repeat(3),
      GATEWAY_TENANTS: JSON.stringify([{ tenant: 'alpha', keySha256: createHash('sha256').update(KEY).digest('hex'), prefix: 'app_alpha_', maxSessions: 1, ratePerMinute: 60 }]),
    },
    stdio: 'ignore',
  });
  return child;
}

function call({ path = '/waha/api/sendText', method = 'POST', key, declaredLength, sent = 1024 }) {
  return new Promise((resolve, reject) => {
    const headers = { 'content-type': 'application/json', ...(declaredLength ? { 'content-length': String(declaredLength) } : {}), ...(key ? { 'x-app-proxy-secret': key } : {}) };
    const req = request({ host: '127.0.0.1', port: PORT, path, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('no answer within 5 s')));
    if (method !== 'GET') req.write('x'.repeat(sent)); // only part of what was declared: the rest never comes
    if (method === 'GET') req.end();
  });
}

async function waitUp() {
  for (let i = 0; i < 50; i += 1) {
    try { await call({ method: 'GET', path: '/waha/api/sessions' }); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('relay did not start');
}

test('a missing or wrong key is refused before the body is read; a known key is passed on', async (t) => {
  const relay = startRelay();
  t.after(() => relay.kill());
  await waitUp();

  // 20 MB declared, 1 KB sent: the answer comes at once, without waiting for (or buffering) the body.
  const started = Date.now();
  const missing = await call({ declaredLength: 20 * 1024 * 1024 });
  assert.equal(missing.status, 401);
  assert.deepEqual(JSON.parse(missing.body), { error: 'Unauthorized' });
  assert.ok(Date.now() - started < 2000, 'refused without waiting for the body');

  const wrong = await call({ key: 'not-the-key-'.repeat(4), declaredLength: 20 * 1024 * 1024 });
  assert.equal(wrong.status, 401);

  // Even with a known key, a body over 1 MB is cut off (files go as URLs, never in the body).
  const big = await call({ key: KEY, declaredLength: 2 * 1024 * 1024, sent: 1024 * 1024 + 4096 });
  assert.equal(big.status, 413);

  // A known key gets past the early check (the gateway isn't running here, so the relay then answers 5xx).
  const known = await call({ method: 'GET', path: '/waha/api/sessions', key: KEY });
  assert.notEqual(known.status, 401);
  assert.ok(known.status >= 500, `expected the gateway to be unreachable, got ${known.status}`);
});
