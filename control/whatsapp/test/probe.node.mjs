import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProbe, runProbe } from '../probe.mjs';
import { verifyWasselSignature } from '../lib/security.mjs';

const at = '2026-11-12T00:00:00.000Z';

test('two consecutive failures become UNREACHABLE and recovery emits a change', () => {
  const working = { alpha: { session: 'app_alpha_line', company: 'alpha', gateway: 'gw-01', tenant: 'alpha', status: 'WORKING', failures: 0, at } };
  const failed = { alpha: { company: 'alpha', gateway: 'gw-01', tenant: 'alpha', status: null, reachable: false, at } };
  const first = diffProbe(working, failed);
  assert.equal(first.state.alpha.status, 'WORKING');
  assert.equal(first.state.alpha.failures, 1);
  assert.equal(first.changes.length, 0);
  const second = diffProbe(first.state, failed);
  assert.equal(second.state.alpha.status, 'UNREACHABLE');
  assert.equal(second.changes[0].source, 'probe');
  const recovered = diffProbe(second.state, { alpha: { company: 'alpha', gateway: 'gw-01', tenant: 'alpha', status: 'WORKING', reachable: true, at } });
  assert.equal(recovered.changes[0].status, 'WORKING');
});

test('probe checks health and tenant sessions, signs callbacks, and writes ops alerts with fakes', async () => {
  const calls = [];
  const audit = [];
  const now = new Date(at);
  const relayKey = 'synthetic-relay-key';
  const callbackKey = 'synthetic-callback-key';
  const result = await runProbe({
    gateways: [{ id: 'gw-01', origin: 'https://gateway.example.test', status: 'active', tenants: [{ company: 'alpha', tenant: 'alpha', key_secret_name: 'vault://relay' }] }],
    now,
    resolveTenantKey: async () => relayKey,
    resolveSecret: async () => callbackKey,
    companies: { alpha: { callback_origin: 'https://alpha.example.test', key_secret_name: 'vault://callback' } },
    db: { query: async (sql, params) => { audit.push({ sql, params }); return { rows: [] }; } },
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/healthz')) return Response.json({ gatewayReachable: true });
      if (url.endsWith('/waha/api/sessions')) return Response.json([{ name: 'app_alpha_line', status: 'WORKING' }]);
      return Response.json({ ok: true });
    },
  });
  assert.equal(result.changes.length, 1);
  assert.equal(result.alerts[0].kind, 'whatsapp_line_recovered');
  assert.equal(audit.length, 1);
  assert.equal(calls[1].init.headers['x-app-proxy-secret'], relayKey);
  const callback = calls.at(-1);
  assert.equal(callback.url, 'https://alpha.example.test/api/whatsapp/line-probe');
  const body = JSON.parse(callback.init.body);
  assert.deepEqual({ session: body.session, status: body.status, at: body.at, source: body.source }, { session: 'app_alpha_line', status: 'WORKING', at, source: 'probe' });
  assert.ok(body.event_id);
  assert.equal(verifyWasselSignature({ rawBody: callback.init.body, timestamp: callback.init.headers['x-wassel-timestamp'], signature: callback.init.headers['x-wassel-signature'], secret: callbackKey, now: now.getTime() }), true);
});
