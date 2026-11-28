import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { advance, companyForRequest, lineServiceKeyName, lineServicePath, receive, requestGatewayPairingCode } from '../lineService/index.mjs';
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

test('the company named in x-wassel-company is found by its origin, and its own key is checked', async () => {
  const companies = {
    'https://alpha.app.example.test': { slug: 'alpha', status: 'active', automation_enabled: true },
    'https://beta.app.example.test': { slug: 'beta', status: 'active' },
    'https://gone.app.example.test': { slug: 'gone', status: 'inactive' },
  };
  const keys = { [lineServiceKeyName('alpha')]: 'alpha-key', [lineServiceKeyName('beta')]: 'beta-key' };
  const resolveCompany = async origin => companies[origin] ?? null;
  const resolveSecret = async name => keys[name];
  const rawBody = JSON.stringify({ order_id: orderId, kind: 'wassel', phone_e164: '+966551234567' });

  const alpha = await companyForRequest({ headers: { 'x-wassel-company': 'https://alpha.app.example.test' }, resolveCompany });
  assert.deepEqual(alpha, { slug: 'alpha', key_secret_name: 'line_service/alpha', callback_origin: 'https://alpha.app.example.test', automation_enabled: true });
  const signed = { ...signedHeaders('alpha-key', rawBody, now), 'x-wassel-company': 'https://alpha.app.example.test' };
  assert.equal((await receive({ action: 'create', orderId, rawBody, headers: signed, company: alpha, resolveSecret, now })).dryRun, true);

  // Naming another company does not borrow its trust: beta's key does not verify alpha's signature.
  const beta = await companyForRequest({ headers: { 'x-wassel-company': 'https://beta.app.example.test' }, resolveCompany });
  assert.equal(beta.automation_enabled, false);
  await assert.rejects(receive({ action: 'create', orderId, rawBody, headers: signed, company: beta, resolveSecret, now }), error => error.status === 401);

  for (const named of [undefined, '', 'https://unknown.app.example.test', 'https://gone.app.example.test', 'http://alpha.app.example.test',
    'https://alpha.app.example.test/path', 'https://u:p@alpha.app.example.test', 'https://alpha.app.example.test/?a=1', 'x'.repeat(301)]) {
    const headers = named === undefined ? {} : { 'x-wassel-company': named };
    await assert.rejects(companyForRequest({ headers, resolveCompany }), error => error.status === 401, String(named).slice(0, 40));
  }
  await assert.rejects(companyForRequest({ headers: { 'x-wassel-company': 'https://alpha.app.example.test' }, resolveCompany: async () => { throw new Error('db down'); } }), error => error.status === 503);
  await assert.rejects(companyForRequest({ headers: { 'x-wassel-company': 'https://alpha.app.example.test' }, resolveCompany: async () => ({ slug: 'Bad_Slug', status: 'active' }) }), error => error.status === 401);
  await assert.rejects(companyForRequest({ headers: {} }), /resolver is required/);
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
  assert.deepEqual(JSON.parse(calls[0].init.body), { event_id: 'event-1', order_id: orderId, state: 'phone_ready', detail: { code_entry: 'person' } });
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

test('pending company orders have a read-only dry-run and injected SQL reads', async () => {
  const lines = [];
  const dry = await runOps({ argv: ['pending-orders', '--slug', 'alpha'], output: line => lines.push(line) });
  assert.equal(dry.dryRun, true);
  assert.match(dry.query, /app_whatsapp_line_order_outbox/);
  assert.match(dry.query, /^SELECT/);
  const pending = [{
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    order_id: orderId,
    action: 'create',
    payload: { order_id: orderId, kind: 'wassel', phone_e164: '+966551234567', company_slug: 'alpha', requester_display_name: 'Requester' },
  }];
  const reads = [];
  const rows = await runOps({
    argv: ['pending-orders', '--slug', 'alpha'],
    companySql: async (sql, params) => { reads.push({ sql, params }); return { rows: pending }; },
    output: line => lines.push(line),
  });
  assert.deepEqual(rows, pending);
  assert.equal(reads[0].params[0], 'alpha');
  assert.match(reads[0].sql, /delivered_at IS NULL/);
});

test('assisted checklist exposes all operator outcomes', async () => {
  for (const [step, state] of [
    ['report_pin_needed', 'pin_needed'],
    ['report_wrong_code', 'wrong_code'],
    ['report_code_expired', 'code_expired'],
    ['report_number_banned', 'number_banned'],
    ['report_needs_help', 'needs_help'],
  ]) {
    const result = await runOps({ argv: ['order', orderId, 'step', step, 'done'], output: () => {} });
    assert.equal(result.nextState, state);
  }
});

test('gateway pairing code uses the signed company callback without logging its material', async () => {
  const calls = [];
  const controlOrder = { company_order_id: orderId, company: 'alpha', callback_origin: company.callback_origin, callback_key_secret_name: company.key_secret_name };
  const result = await requestGatewayPairingCode(controlOrder, {
    eventId: 'pairing-event', now, resolveSecret: async () => key,
    fetchImpl: async (url, init) => { calls.push({ url, init }); return Response.json({ code: 'ABCD-EFGH' }); },
  });
  assert.equal(result.code, 'ABCD-EFGH');
  assert.equal(calls[0].url, 'https://alpha.example.test/api/whatsapp/line-order-callback');
  assert.deepEqual(JSON.parse(calls[0].init.body), { event_id: 'pairing-event', order_id: orderId, action: 'request_pairing_code' });
  assert.equal(verifyWasselSignature({
    rawBody: calls[0].init.body, timestamp: calls[0].init.headers['x-wassel-timestamp'],
    signature: calls[0].init.headers['x-wassel-signature'], secret: key, now,
  }), true);
});
