import test from 'node:test';
import assert from 'node:assert/strict';
import { createDuoPlusClient } from '../lib/duoplus.mjs';
import { createDataImpulseClient } from '../lib/dataimpulse.mjs';
import { runTenant } from '../tenant.mjs';
import { completeOperatorStep } from '../lineService/index.mjs';
import { postProbeChange } from '../probe.mjs';

test('concurrent DuoPlus calls on one interface start one second apart', async () => {
  let now = 0;
  const starts = [];
  const waits = [];
  const client = createDuoPlusClient({
    apiKey: 'synthetic-key', now: () => now,
    sleep: async milliseconds => { waits.push(milliseconds); now += milliseconds; },
    fetchImpl: async () => {
      starts.push(now);
      return Response.json({ code: 200, data: { balance: {} }, message: 'Success' });
    },
  });
  await Promise.all([client.teamBalance(), client.teamBalance()]);
  assert.deepEqual(starts, [0, 1000]);
  assert.deepEqual(waits, [1000]);
});

test('tenant removal without a registry client is an honest empty-inventory dry-run', async () => {
  const result = await runTenant({ action: 'remove', company: 'alpha', gateway: 'gw-01', output: () => {} });
  assert.equal(result.dryRun, true);
  assert.equal(result.inventoryAvailable, false);
  assert.deepEqual(result.sessionsToDelete, []);
  assert.match(result.warning, /empty dry-run placeholders/);
});

test('tenant application writes the key only to Vault and never prints it', async () => {
  const key = Buffer.alloc(32, 7).toString('hex');
  const lines = [];
  let stored = false;
  const result = await runTenant({
    action: 'add', company: 'alpha', gateway: 'gw-01', apply: true,
    randomImpl: () => Buffer.alloc(32, 7),
    storeSecret: async (_reference, value) => { stored = value === key; },
    db: { query: async () => ({ rows: [] }) },
    output: line => lines.push(line),
  });
  assert.equal(stored, true);
  assert.equal(lines.some(line => line.includes(key)), false);
  assert.equal(JSON.stringify(result).includes(key), false);
});

test('operator completion requires and invokes company callback wiring', async () => {
  const order = { id: 'order', company_order_id: 'company-order', checklist: [] };
  const db = { query: async () => ({ rows: [{ value: order }] }) };
  await assert.rejects(completeOperatorStep({ db, orderId: 'order', step: 'reserve_phone', actor: 'tester' }), /callback wiring/);
  let advanced;
  const result = await completeOperatorStep({
    db, orderId: 'order', step: 'reserve_phone', actor: 'tester',
    advanceOrder: async (_order, state) => { advanced = state; return { ok: true }; },
  });
  assert.equal(advanced, 'phone_ready');
  assert.equal(result.nextState, 'phone_ready');
});

test('probe signing prefers the company webhook Vault reference over a relay reference', async () => {
  let reference;
  await postProbeChange({
    change: { session: 'app_alpha_line', status: 'WORKING', at: '2026-11-12T00:00:00.000Z' },
    company: {
      callback_origin: 'https://alpha.example.test',
      key_secret_name: 'vault://relay', webhook_key_secret_name: 'vault://webhook',
    },
    resolveSecret: async name => { reference = name; return 'synthetic-key'; },
    fetchImpl: async () => Response.json({ ok: true }),
    eventId: 'probe-event', now: Date.parse('2026-11-12T00:00:00Z'),
  });
  assert.equal(reference, 'vault://webhook');
});

test('DataImpulse never logs dashboard credentials or tokens', async () => {
  const login = 'synthetic-login';
  const password = 'synthetic-password';
  const token = 'synthetic-token';
  const logs = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (...args) => logs.push(args.join(' '));
  try {
    const client = createDataImpulseClient({
      login, password,
      fetchImpl: async url => Response.json(url.endsWith('user/token/get') ? { token } : { balance: 105 }),
    });
    await client.balance();
  } finally { Object.assign(console, original); }
  assert.equal(logs.some(line => line.includes(login) || line.includes(password) || line.includes(token)), false);
});
