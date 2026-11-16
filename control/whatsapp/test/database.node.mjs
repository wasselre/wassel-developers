import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { reservePhone } from '../stock.mjs';
import { collectUsage } from '../usage.mjs';
import { movePhoneForWipe } from '../wipe.mjs';
import { completeOperatorStep, receive } from '../lineService/index.mjs';
import { assistedChecklist } from '../lineService/checklist.mjs';
import { runOps } from '../ops.mjs';
import { recordPhoneSeen } from '../power.mjs';
import { signedHeaders } from '../lib/security.mjs';

const db = new PGlite();
const now = Date.parse('2026-11-12T00:00:00Z');
const key = 'synthetic-company-key';
const company = { slug: 'alpha', key_secret_name: 'vault://test/company', callback_origin: 'https://alpha.example.test' };
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const as = async (permissions, run) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.control_permissions', '${permissions}', false);`);
  try { return await run(); } finally { await db.exec('RESET ROLE; SELECT set_config(\'test.control_permissions\', \'\', false);'); }
};

before(async () => {
  // TEST STUB of fleet-ops' 20261112000000_control_core.sql: exactly fleet_companies,
  // fleet_permission_catalog and control_private.can. It exists only in this test file.
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA control_private;
    CREATE TABLE public.fleet_companies(slug text PRIMARY KEY);
    CREATE TABLE public.fleet_permission_catalog(key text PRIMARY KEY, label_en text, label_ar text);
    CREATE FUNCTION control_private.can(p_key text) RETURNS boolean
    LANGUAGE sql STABLE SET search_path = pg_catalog AS $stub$
      SELECT p_key = ANY(string_to_array(coalesce(nullif(current_setting('test.control_permissions', true), ''), ''), ','))
    $stub$;
    INSERT INTO public.fleet_companies(slug) VALUES ('alpha'), ('beta');
  `);
  for (const name of [
    '20261112000500_whatsapp_gateways.sql',
    '20261112000510_whatsapp_phones.sql',
    '20261112000520_whatsapp_line_service.sql',
    '20261112000530_whatsapp_ops.sql',
    '20261116300000_whatsapp_caps.sql',
  ]) {
    await db.exec(readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8'));
  }
});

after(async () => { await db.close(); });

beforeEach(async () => {
  await db.exec(`
    DELETE FROM public.wa_ops_alerts;
    DELETE FROM public.wa_line_service_events;
    DELETE FROM public.wa_line_service_orders;
    DELETE FROM public.wa_usage_daily;
    DELETE FROM public.wa_provider_audit;
    DELETE FROM public.wa_gateway_tenants;
    DELETE FROM public.wa_phones;
    DELETE FROM public.wa_gateways;
  `);
});

test('the WhatsApp migrations keep tables RLS-only with no anon/authenticated policies', async () => {
  const tables = await q(`SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'wa_%' ORDER BY tablename`);
  assert.equal(tables.length >= 7, true);
  assert.equal(tables.every(table => table.rowsecurity), true);
  const policies = await q(`SELECT * FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'wa_%'`);
  assert.equal(policies.length, 0);
  await as('', () => assert.rejects(q('SELECT * FROM public.wa_phones'), /permission denied/));
  const permissions = await q('SELECT key, label_ar FROM public.fleet_permission_catalog ORDER BY key');
  assert.deepEqual(permissions.map(row => row.key), ['whatsapp.caps.manage', 'whatsapp.caps.view', 'whatsapp.ops.lines', 'whatsapp.ops.stock', 'whatsapp.ops.view']);
});

test('two concurrent PGlite reservations never hand one phone to two orders', async () => {
  await q(`INSERT INTO public.wa_phones(duoplus_id) VALUES ('D-one')`);
  const firstOrder = '11111111-1111-4111-8111-111111111111';
  const secondOrder = '22222222-2222-4222-8222-222222222222';
  const results = await Promise.all([
    reservePhone(db, firstOrder, 'alpha'),
    reservePhone(db, secondOrder, 'beta'),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  const phones = await q('SELECT state, line_order_id, company FROM public.wa_phones');
  assert.equal(phones.length, 1);
  assert.equal(phones[0].state, 'reserved');
  assert.equal([firstOrder, secondOrder].includes(phones[0].line_order_id), true);
});

test('phone transition function enforces wipe paths and retirement after a ban', async () => {
  const [phone] = await q(`INSERT INTO public.wa_phones(duoplus_id, state, company) VALUES ('D-wipe', 'in_use', 'alpha') RETURNING *`);
  await assert.rejects(q('SELECT control_private.wa_phone_move($1, $2, $3)', [phone.id, 'in_use', 'stock']), /Invalid phone transition/);
  await movePhoneForWipe(db, phone, 'wiping');
  const reusable = await movePhoneForWipe(db, { ...phone, state: 'wiping' }, 'stock');
  assert.equal(reusable.state, 'stock');
  assert.equal(reusable.company, null);

  const [banned] = await q(`INSERT INTO public.wa_phones(duoplus_id, state, banned_at) VALUES ('D-banned', 'in_use', now()) RETURNING *`);
  await movePhoneForWipe(db, banned, 'wiping');
  const retired = await movePhoneForWipe(db, { ...banned, state: 'wiping', banned_at: new Date() }, 'retired');
  assert.equal(retired.state, 'retired');
});

test('unknown-unit usage upserts are idempotent and do not become bytes', async () => {
  const [phone] = await q(`INSERT INTO public.wa_phones(duoplus_id, state, company, proxy_subuser_id) VALUES ('D-usage', 'in_use', 'alpha', 7) RETURNING *`);
  const client = { usage: async () => ({ usage: [{ traffic: 0.02782154083251953, request: 4, d_usage: '2026-11-12' }] }) };
  await collectUsage({ db, client, phones: [phone] });
  await collectUsage({ db, client, phones: [phone] });
  const rows = await q('SELECT * FROM public.wa_usage_daily');
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].proxy_raw), 0.02782154083251953);
  assert.equal(rows[0].proxy_unit, 'unknown');
  assert.equal(rows[0].proxy_bytes, null);
});

test('operator functions check permissions and return gateway, line and checklist reads', async () => {
  await q(`INSERT INTO public.wa_gateways(id, gcp_project, region, machine_type, origin, status, capacity) VALUES ('gw-01', 'synthetic-project', 'me-central1', 'e2-small', 'https://gateway.example.test', 'active', 10)`);
  await q(`INSERT INTO public.wa_gateway_tenants(gateway_id, company, tenant, key_secret_name, dedicated) VALUES ('gw-01', 'alpha', 'alpha', 'vault://relay', false)`);
  const [{ id: phoneId }] = await q(`INSERT INTO public.wa_phones(duoplus_id, state, company, power_mode, power_status) VALUES ('D-ops', 'in_use', 'alpha', 'sleep', 'on') RETURNING id`);
  const [{ id: controlOrderId }] = await q(
    `INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, phone, checklist)
     VALUES ('alpha', '11111111-1111-4111-8111-111111111111', 'wassel', '+966551234567', $1, $2::jsonb) RETURNING id`,
    [phoneId, JSON.stringify(assistedChecklist())],
  );
  await q(
    `INSERT INTO public.wa_usage_daily(phone, company, day, proxy_bytes, proxy_raw, proxy_unit)
     VALUES ($1, 'alpha', current_date, 1073741824, 1073741824, 'bytes')`,
    [phoneId],
  );
  await recordPhoneSeen(db, phoneId, new Date(now));
  await as('', () => assert.rejects(q('SELECT * FROM public.wa_ops_open_orders()'), /Permission required/));
  const orders = await as('whatsapp.ops.view', () => q('SELECT * FROM public.wa_ops_open_orders()'));
  assert.equal(orders.length, 1);
  const lines = await as('whatsapp.ops.view', () => q('SELECT * FROM public.wa_ops_lines()'));
  assert.equal(lines[0].gateway_id, 'gw-01');
  assert.equal(lines[0].power_mode, 'sleep');
  assert.equal(lines[0].power_status, 'on');
  assert.equal(Number(lines[0].proxy_gb_this_month), 1);
  assert.ok(lines[0].phone_seen_at);
  const gateways = await as('whatsapp.ops.view', () => q('SELECT * FROM public.wa_ops_gateways()'));
  assert.equal(gateways[0].tenant_count, 1);
  await as('whatsapp.ops.view', () => assert.rejects(q('SELECT public.wa_ops_order_step_done($1, $2, $3)', [controlOrderId, 'reserve_phone', 'tester']), /Permission required/));
  const completed = await as('whatsapp.ops.lines', () => completeOperatorStep({
    db, orderId: controlOrderId, step: 'reserve_phone', actor: 'tester',
    advanceOrder: async (_order, state) => ({ ok: true, state }),
  }));
  assert.equal(completed.order.checklist[0].status, 'done');
  assert.equal(completed.callback.state, 'phone_ready');
});

test('code handoff stores only arrival metadata and never stores or logs the code', async () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const createBody = JSON.stringify({ order_id: orderId, kind: 'wassel', phone_e164: '+966551234567' });
  await receive({ action: 'create', orderId, rawBody: createBody, headers: signedHeaders(key, createBody, now), company, resolveSecret: async () => key, now, db });
  await q('UPDATE public.wa_line_service_orders SET state = $1', ['waiting_for_code']);
  const code = '918273';
  const codeBody = JSON.stringify({ code });
  const logs = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (...args) => logs.push(args.join(' '));
  let handedOff = false;
  let handoffShape;
  try {
    const result = await receive({
      action: 'code', orderId, rawBody: codeBody, headers: signedHeaders(key, codeBody, now), company,
      resolveSecret: async () => key, now, db,
      phoneStep: async ({ secret }) => {
        handoffShape = { type: typeof secret, length: secret?.length, matches: secret === code };
        handedOff = secret === code;
      },
      advanceOrder: async () => ({ ok: true }),
    });
    assert.deepEqual(handoffShape, { type: 'string', length: 6, matches: true });
    assert.equal(handedOff, true);
    assert.equal(result.codeReceivedAt, new Date(now).toISOString());
    assert.equal(JSON.stringify(result).includes(code), false);
  } finally { Object.assign(console, original); }
  const rows = await q(`SELECT o.checklist, e.detail, e.kind FROM public.wa_line_service_orders o, public.wa_line_service_events e WHERE e.order_id = o.id`);
  assert.equal(JSON.stringify(rows).includes(code), false);
  assert.equal(logs.some(line => line.includes(code)), false);
  assert.equal(rows.some(row => row.kind === 'code_received'), true);
});

test('PIN handoff stores only arrival metadata and advances to code checking', async () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const createBody = JSON.stringify({ order_id: orderId, kind: 'wassel', phone_e164: '+966551234567' });
  await receive({ action: 'create', orderId, rawBody: createBody, headers: signedHeaders(key, createBody, now), company, resolveSecret: async () => key, now, db });
  await q('UPDATE public.wa_line_service_orders SET state = $1', ['pin_needed']);
  const pin = '731946';
  const pinBody = JSON.stringify({ pin });
  let handedOff = false;
  let advancedTo;
  const result = await receive({
    action: 'pin', orderId, rawBody: pinBody, headers: signedHeaders(key, pinBody, now), company,
    resolveSecret: async () => key, now, db,
    phoneStep: async ({ secret }) => { handedOff = secret === pin; },
    advanceOrder: async (_order, state) => { advancedTo = state; return { ok: true }; },
  });
  assert.equal(handedOff, true);
  assert.equal(advancedTo, 'code_checking');
  assert.equal(result.pinReceivedAt, new Date(now).toISOString());
  assert.equal(JSON.stringify(result).includes(pin), false);
  const rows = await q(`SELECT o.checklist, e.detail, e.kind FROM public.wa_line_service_orders o, public.wa_line_service_events e WHERE e.order_id = o.id`);
  assert.equal(JSON.stringify(rows).includes(pin), false);
  assert.equal(rows.some(row => row.kind === 'pin_received'), true);
});

test('checklist rejects out-of-sequence and closed work before sending a callback', async () => {
  const [{ id: controlOrderId }] = await q(
    `INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, checklist)
     VALUES ('alpha', '11111111-1111-4111-8111-111111111111', 'wassel', '+966551234567', $1::jsonb) RETURNING id`,
    [JSON.stringify(assistedChecklist())],
  );
  let callbacks = 0;
  const advanceOrder = async () => { callbacks += 1; return { ok: true }; };
  await as('whatsapp.ops.lines', () => assert.rejects(
    completeOperatorStep({ db, orderId: controlOrderId, step: 'power_on', actor: 'tester', advanceOrder }),
    /out of sequence/,
  ));
  assert.equal(callbacks, 0);
  await q('UPDATE public.wa_line_service_orders SET state=$2 WHERE id=$1', [controlOrderId, 'cancelled']);
  await as('whatsapp.ops.lines', () => assert.rejects(
    completeOperatorStep({ db, orderId: controlOrderId, step: 'reserve_phone', actor: 'tester', advanceOrder }),
    /closed line order/,
  ));
  assert.equal(callbacks, 0);
});

test('operator outcomes report PIN, code, ban and help states', async () => {
  const [{ id: controlOrderId }] = await q(
    `INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, checklist)
     VALUES ('alpha', '11111111-1111-4111-8111-111111111111', 'wassel', '+966551234567', $1::jsonb) RETURNING id`,
    [JSON.stringify(assistedChecklist())],
  );
  for (const [current, step, expected] of [
    ['code_checking', 'report_pin_needed', 'pin_needed'],
    ['code_checking', 'report_wrong_code', 'wrong_code'],
    ['code_checking', 'report_code_expired', 'code_expired'],
    ['ordered', 'report_number_banned', 'number_banned'],
    ['ordered', 'report_needs_help', 'needs_help'],
  ]) {
    await q('UPDATE public.wa_line_service_orders SET state=$2, checklist=$3::jsonb WHERE id=$1', [controlOrderId, current, JSON.stringify(assistedChecklist())]);
    let callbackState;
    const result = await as('whatsapp.ops.lines', () => completeOperatorStep({
      db, orderId: controlOrderId, step, actor: 'tester',
      advanceOrder: async (_order, state) => { callbackState = state; return { ok: true, state }; },
    }));
    assert.equal(result.nextState, expected);
    assert.equal(callbackState, expected);
  }
});

test('a wrong or expired code loops back to a new code, and outcomes can repeat', async () => {
  const [{ id: controlOrderId }] = await q(
    `INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, state, checklist)
     VALUES ('alpha', '33333333-3333-4333-8333-333333333333', 'wassel', '+966551234567', 'waiting_for_code', $1::jsonb) RETURNING id`,
    [JSON.stringify(assistedChecklist())],
  );
  const states = [];
  const step = async name => {
    const result = await as('whatsapp.ops.lines', () => completeOperatorStep({
      db, orderId: controlOrderId, step: name, actor: 'tester',
      advanceOrder: async (_order, state) => { states.push(state); return { ok: true, state }; },
    }));
    // The real advance() records the new state; the stub leaves that to the test.
    await q('UPDATE public.wa_line_service_orders SET state=$2 WHERE id=$1', [controlOrderId, result.nextState]);
  };
  await step('report_wrong_code');
  await step('retry_code');
  await step('report_wrong_code');
  await step('retry_code');
  assert.deepEqual(states, ['wrong_code', 'waiting_for_code', 'wrong_code', 'waiting_for_code']);
  await q('UPDATE public.wa_line_service_orders SET state=$2 WHERE id=$1', [controlOrderId, 'number_sent']);
  await as('whatsapp.ops.lines', () => assert.rejects(
    completeOperatorStep({ db, orderId: controlOrderId, step: 'retry_code', actor: 'tester', advanceOrder: async () => ({ ok: true }) }),
    /out of sequence/,
  ));
});

test('pending-order import enters the assisted queue idempotently and imports cancellation', async () => {
  const companyOrderId = '11111111-1111-4111-8111-111111111111';
  const pending = [{
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', order_id: companyOrderId, action: 'create',
    payload: { order_id: companyOrderId, kind: 'wassel', phone_e164: '+966551234567', company_slug: 'alpha', requester_display_name: 'Requester' },
  }];
  const sqlCalls = [];
  const companySql = async (sql, params) => { sqlCalls.push([sql, params]); return { rows: sql.includes('outbox_attempt') ? [{ marked: true }] : pending }; };
  const result = await runOps({ argv: ['pending-orders', '--slug', 'alpha', '--import'], db, companySql, company, output: () => {} });
  assert.equal(result.imported[0].queue, 'assisted');
  // The company row is marked delivered once imported, so it stops showing as pending.
  assert.deepEqual(sqlCalls.at(-1), ['SELECT public.app_whatsapp_line_order_outbox_attempt($1, true, NULL) AS marked', [pending[0].id]]);
  const all = await runOps({ argv: ['pending-orders', '--all'], companies: [{ slug: 'alpha', companySql }], output: () => {} });
  assert.deepEqual(all.map(entry => entry.slug), ['alpha']);
  const dryAll = await runOps({ argv: ['pending-orders', '--all'], output: () => {} });
  assert.equal(dryAll.dryRun, true);
  const orders = await q('SELECT state,queue,checklist FROM public.wa_line_service_orders WHERE company_order_id=$1', [companyOrderId]);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].state, 'ordered');
  assert.equal(orders[0].queue, 'assisted');
  assert.equal(orders[0].checklist.some(step => step.name === 'report_needs_help'), true);
  await runOps({ argv: ['pending-orders', '--slug', 'alpha', '--import'], db, companySql, company, output: () => {} });
  assert.equal((await q('SELECT id FROM public.wa_line_service_orders WHERE company_order_id=$1', [companyOrderId])).length, 1);
  pending[0].action = 'cancel';
  await runOps({ argv: ['pending-orders', '--slug', 'alpha', '--import'], db, companySql, company, output: () => {} });
  const [cancelled] = await q('SELECT state,queue FROM public.wa_line_service_orders WHERE company_order_id=$1', [companyOrderId]);
  assert.deepEqual(cancelled, { state: 'cancelled', queue: 'closed' });
});

test('line service defaults to assisted and uses automation only when explicitly enabled', async () => {
  for (const [automation, expectedQueue] of [[false, 'assisted'], [true, 'automation']]) {
    const companyOrderId = automation ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111';
    const body = JSON.stringify({ order_id: companyOrderId, kind: 'wassel', phone_e164: '+966551234567' });
    const result = await receive({
      action: 'create', orderId: companyOrderId, rawBody: body, headers: signedHeaders(key, body, now),
      company: { ...company, automation_enabled: automation }, resolveSecret: async () => key, now, db,
    });
    assert.equal(result.assisted, !automation);
    assert.equal(result.order.queue, expectedQueue);
  }
});
