// The robot's rules that live in Control's database (20 Dec 2026), on the real WhatsApp control migrations in disposable
// PGlite: what may be cleared, WhatsApp's waits, what was asked for, resumes, one run per order, cancels. Every company,
// number and phone is synthetic; no provider, company or network is contacted.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { clearLeftOverIn, numberWait, runNoCode, runRetries, startLineAutomation } from '../lineService/index.mjs';
import { automateNumber } from '../lineService/automate.mjs';
import { markIn } from '../lineService/index.mjs';
import { CLEAR_COMMAND, createDuoPlusDevice, uiNodes } from '../lineService/device.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';

const pg = new PGlite();
const db = {
  query: (text, params) => pg.query(text, params),
  transaction: (run) => pg.transaction((inner) => run({ query: (text, params) => inner.query(text, params) })),
};
const q = async (text, params = []) => (await pg.query(text, params)).rows;
const W = 'com.whatsapp.w4b:id/';
const nodesOf = (name) => uiNodes(JSON.parse(readFileSync(new URL(`../lineService/fixtures/recorded/${name}.json`, import.meta.url), 'utf8')).answer);
const fast = { settleMs: 0, pollMs: 0, pollLimit: 4 };
const NUMBER = '+966551234567';
const inHours = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

before(async () => {
  // TEST STUB of fleet-ops' core (see line-proxy.node.mjs). It exists only in this file.
  await pg.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA control_private;
    CREATE TABLE public.fleet_companies(slug text PRIMARY KEY, status text NOT NULL, origin text NOT NULL, name_en text, name_ar text);
    CREATE TABLE public.fleet_permission_catalog(key text PRIMARY KEY, label_en text, label_ar text);
    CREATE FUNCTION control_private.can(p_key text) RETURNS boolean LANGUAGE sql STABLE AS $stub$ SELECT false $stub$;
    CREATE TABLE public.control_settings(key text PRIMARY KEY, value text NOT NULL);
  `);
  for (const name of ['20261112000500_whatsapp_gateways', '20261112000510_whatsapp_phones', '20261112000520_whatsapp_line_service', '20261112000530_whatsapp_ops', '20261116300000_whatsapp_caps']) {
    await pg.exec(readFileSync(new URL(`../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'));
  }
});
after(async () => { await pg.close(); });
beforeEach(async () => {
  await pg.exec(`DELETE FROM public.wa_line_service_events; UPDATE public.wa_phones SET line_order_id = NULL;
    UPDATE public.wa_line_service_orders SET phone = NULL; DELETE FROM public.wa_line_service_orders; DELETE FROM public.wa_phones;
    DELETE FROM public.fleet_companies; INSERT INTO public.fleet_companies(slug, status, origin) VALUES ('alpha', 'active', 'https://alpha.example.test')`);
});

let count = 0;
/** One order, on its own reserved phone unless `phone` is false. */
async function newOrder({ phone = true, number = NUMBER, state = 'phone_ready', queue = 'automation', automation = {} } = {}) {
  count += 1;
  const [order] = await q(
    `INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, state, queue, automation, callback_origin, callback_key_secret_name)
     VALUES ('alpha', $1, 'wassel', $2, $3, $4, $5::text::jsonb, 'https://alpha.example.test', 'line_service/alpha') RETURNING *`,
    [`00000000-0000-4000-9000-${String(count).padStart(12, '0')}`, number, state, queue, JSON.stringify(automation)],
  );
  if (!phone) return order;
  const [row] = await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status, line_order_id) VALUES ($1, 'reserved', 'on', $2) RETURNING id`, [`SYN-${count}`, order.id]);
  return (await q('UPDATE public.wa_line_service_orders SET phone = $2 WHERE id = $1 RETURNING *', [order.id, row.id]))[0];
}
const rowOf = async (id) => (await q('SELECT * FROM public.wa_line_service_orders WHERE id = $1', [id]))[0];
/** The company's callbacks: kept, and the order's state moved as Control does. */
function company() {
  const callbacks = [];
  return {
    callbacks,
    advanceOrder: async (order, state, detail = {}) => {
      callbacks.push(detail.reason ? `${state}:${detail.reason}` : state);
      await q('UPDATE public.wa_line_service_orders SET state = $2 WHERE id = $1', [order.id, state]);
      return { ok: true };
    },
  };
}

test('R1: WhatsApp is cleared only on this order\'s fresh phone, before anything was asked, and never near a running wait or limit', async () => {
  const cleared = [];
  const device = { clearApp: async () => { cleared.push(1); return true; } };
  const clear = clearLeftOverIn(db);
  const allowed = await newOrder();
  assert.equal(await clear(allowed, device), true);
  const [event] = await q(`SELECT kind, detail FROM public.wa_line_service_events WHERE order_id = $1`, [allowed.id]);
  assert.deepEqual([event.kind, event.detail.cleared], ['whatsapp_cleared', true]);
  cleared.length = 0;

  const refused = {
    'this order asked for the SMS': await newOrder({ number: '+966551110001', automation: { sms_requested_at: inHours(0) } }),
    'this order asked for the voice call': await newOrder({ number: '+966551110002', automation: { voice_requested_at: inHours(0) } }),
    'WhatsApp named a wait that still runs': await newOrder({ number: '+966551110003', automation: { wait_until: inHours(3) } }),
    'a limit without a time, 2 hours ago': await newOrder({ number: '+966551110004', automation: { limited_at: inHours(-2) } }),
    'the number already went to WhatsApp': await newOrder({ number: '+966551110005' }),
    'no phone': await newOrder({ number: '+966551110006', phone: false }),
    'the code was already awaited': await newOrder({ number: '+966551110007', state: 'waiting_for_code' }),
  };
  await q(`INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail) VALUES ($1, 'e1', 'outbound', 'advance', 'number_sent', '{}')`,
    [refused['the number already went to WhatsApp'].id]);
  // An earlier order of the same number was told to wait.
  await newOrder({ phone: false, number: '+966551110008', state: 'cancelled', queue: 'closed', automation: { wait_until: inHours(5) } });
  refused['an earlier order of this number waits'] = await newOrder({ number: '+966551110008' });
  for (const [why, order] of Object.entries(refused)) assert.equal(await clear(order, device), false, why);
  assert.deepEqual(cleared, []);
  // A wait that is over, and a limit older than 24 hours, no longer stop it.
  assert.equal(await clear(await newOrder({ number: '+966551110009', automation: { wait_until: inHours(-1), limited_at: inHours(-25) } }), device), true);
});

test('R1: the clear command is the one fixed command, and only Android\'s "Success" counts', async () => {
  const sent = [];
  const deviceWith = (content) => createDuoPlusDevice({ agent: { uiState: async () => ({}), act: async () => ({}) }, phoneId: 'SYN', duoplus: { command: async (body) => { sent.push(body); if (content instanceof Error) throw content; return { content }; } } });
  assert.equal(await deviceWith('Success\n').clearApp(), true);
  for (const answer of ['Failed', '', undefined, 'Success?', new Error('refused')]) assert.equal(await deviceWith(answer).clearApp(), false, String(answer));
  assert.deepEqual(sent[0], { image_id: 'SYN', command: CLEAR_COMMAND });
  assert.equal(CLEAR_COMMAND, 'pm clear com.whatsapp.w4b');
});

test('R1: WhatsApp\'s wait is kept on the order; a new order or a retry of that number stops before any phone action', async () => {
  const order = await newOrder();
  const device = createFakeDevice({ screens: {
    sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'wait' } }, wait: { nodes: nodesOf('wait-limit'), on: {} },
  } }, { start: 'sheet' });
  const side = company();
  const stopped = await automateNumber({ order, device, advanceOrder: side.advanceOrder, mark: markIn(db), runOptions: fast, saveHelp: async () => {} });
  assert.equal(stopped.help.reason, 'sms_limited_wait_22h_42m');
  const saved = (await rowOf(order.id)).automation;
  assert.equal(saved.sms_requested, 'sheet');
  assert.ok(Math.abs(Date.parse(saved.wait_until) - Date.now() - (22 * 60 + 42) * 60_000) < 60_000, saved.wait_until);
  assert.equal(typeof saved.limited_at, 'string');
  assert.match(await numberWait(db, order), /^sms_limited_wait_22h_4[12]m$/);
  assert.equal(await numberWait(db, { phone_e164: '+966559999999' }), null);

  const touched = [];
  const automation = { deviceFor: async () => { touched.push('device'); throw new Error('must not'); }, runOptions: fast };
  const next = await newOrder({ phone: false, state: 'ordered' });
  const again = company();
  const result = await startLineAutomation({ db, order: next, automation, advanceOrder: again.advanceOrder, duoplus: {} });
  assert.match(result.help.reason, /^sms_limited_wait_22h_4[12]m$/);
  assert.equal((await rowOf(next.id)).phone, null, 'no phone is taken');

  const retried = await newOrder({ state: 'needs_help', queue: 'assisted', automation: { help: { step: 'enter_number' }, retry: { step: 'enter_number', reason: 'stuck' } } });
  const results = await runRetries({ db, automation, advanceOrder: again.advanceOrder });
  assert.deepEqual(results.map((row) => row.order), [retried.id]);
  assert.match(results[0].help.reason, /^sms_limited_wait_22h_4[12]m$/);
  assert.deepEqual(touched, []);
});

test('R1: the no-code timer never asks for a second voice call', async () => {
  const old = "UPDATE public.wa_line_service_orders SET updated_at = now() - interval '30 minutes'";
  await newOrder({ state: 'waiting_for_code', automation: { voice_requested_at: inHours(-1) } });
  await q(old);
  const run = () => runNoCode({ db, automation: { callFallback: true, deviceFor: async () => { throw new Error('off'); } }, advanceOrder: company().advanceOrder });
  assert.deepEqual(await run(), []);
  const silent = await newOrder({ state: 'waiting_for_code', number: '+966551110010' });
  await q(old);
  assert.deepEqual((await run()).map((row) => row.order), [silent.id]);
});
