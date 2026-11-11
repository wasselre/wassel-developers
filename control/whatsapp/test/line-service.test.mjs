import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { advance, lineServicePath, receive } from '../lineService/index.mjs';
import { planScreenTap, runScreenTap } from '../lineService/automation.mjs';
import { runOps } from '../ops.mjs';
import { signedHeaders, verifyWasselSignature } from '../lib/security.mjs';

const now = Date.parse('2026-11-12T00:00:00Z');
const orderId = '11111111-1111-4111-8111-111111111111';
const company = { slug: 'alpha', key_secret_name: 'vault://test/company', callback_origin: 'https://alpha.example.test' };
const key = 'synthetic-line-key';

test('line service paths are exact and inbound HMAC is checked before dry-run handling', async () => {
  assert.equal(lineServicePath(orderId, 'create'), `/v1/line-orders/${orderId}/create`);
  const rawBody = JSON.stringify({ order_id: orderId, kind: 'wassel', phone_e164: '+966551234567' });
  const headers = signedHeaders(key, rawBody, now);
  const result = await receive({ action: 'create', orderId, rawBody, headers, company, resolveSecret: async () => key, now });
  assert.equal(result.dryRun, true);
  await assert.rejects(receive({ action: 'create', orderId, rawBody: '{bad', headers, company, resolveSecret: async () => key, now }), error => error.status === 401);
});

test('advance posts the documented callback body and a fresh valid signature', async () => {
  const calls = [];
  const order = { id: '22222222-2222-4222-8222-222222222222', company_order_id: orderId, company: 'alpha', callback_origin: company.callback_origin, callback_key_secret_name: company.key_secret_name };
  const result = await advance(order, 'phone_ready', {}, {
    eventId: 'event-1', now, resolveSecret: async () => key,
    fetchImpl: async (url, init) => { calls.push({ url, init }); return Response.json({ ok: true }); },
  });
  assert.equal(result.ok, true);
  assert.equal(calls[0].url, 'https://alpha.example.test/api/whatsapp/line-order-callback');
  assert.deepEqual(JSON.parse(calls[0].init.body), { event_id: 'event-1', order_id: orderId, state: 'phone_ready', detail: {} });
  assert.equal(verifyWasselSignature({ rawBody: calls[0].init.body, timestamp: calls[0].init.headers['x-wassel-timestamp'], signature: calls[0].init.headers['x-wassel-signature'], secret: key, now }), true);
});

test('screen fixtures allow a checked tap and turn an unexpected screen into needs_help', async () => {
  const good = readFileSync(new URL('../lineService/fixtures/linked-devices.xml', import.meta.url), 'utf8');
  const bad = readFileSync(new URL('../lineService/fixtures/unexpected-screen.xml', import.meta.url), 'utf8');
  assert.match(good, /fixture, not recorded from a device/);
  assert.deepEqual(planScreenTap(good, { text: 'Link a device' }), { status: 'ready', command: 'input tap 360 745', tapped: false });
  assert.deepEqual(planScreenTap(bad, { text: 'Link a device' }), { status: 'needs_help', reason: 'unexpected_screen', tapped: false });
  const commands = [];
  const result = await runScreenTap({
    duoplus: { command: async body => { commands.push(body.command); return { success: true, content: bad }; } },
    phoneId: 'D1', expected: { text: 'Link a device' }, settings: { automation_enabled: true }, apply: true,
  });
  assert.equal(result.status, 'needs_help');
  assert.equal(commands.length, 1);
  assert.equal(commands[0].startsWith('uiautomator dump'), true);
  assert.equal(await runScreenTap({ settings: {}, apply: true }).then(answer => answer.status), 'disabled');
});

test('ops CLI has honest no-client dry-runs', async () => {
  const lines = [];
  const orders = await runOps({ argv: ['orders'], output: line => lines.push(line) });
  assert.equal(orders.dryRun, true);
  const step = await runOps({ argv: ['order', '33333333-3333-4333-8333-333333333333', 'step', 'reserve_phone', 'done'], output: line => lines.push(line) });
  assert.equal(step.nextState, 'phone_ready');
  assert.equal(lines.length, 2);
});
