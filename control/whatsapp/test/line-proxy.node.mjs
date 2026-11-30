// The phone's Saudi internet (step `set_proxy`) on the real WhatsApp control migrations in disposable PGlite.
// A clearly marked TEST STUB stands in for fleet-ops' core and Supabase Vault. Every company, phone, proxy login,
// password and provider answer is synthetic; no DuoPlus, DataImpulse, company or wd-control is reached.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { runRetries, startLineAutomation } from '../lineService/index.mjs';
import {
  DEFAULT_PORTS, PHONE_LOCALE, PROXY_HOST, choosePort, proxySecretName, proxySettings, setPhoneProxy,
} from '../lineService/proxy.mjs';
import { createDuoPlusClient, DUOPLUS_BASE_URL } from '../lib/duoplus.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { setupScript } from '../lineService/fixtures/scripts.mjs';

const pg = new PGlite();
const db = {
  query: (text, params) => pg.query(text, params),
  transaction: (run) => pg.transaction((inner) => run({ query: (text, params) => inner.query(text, params) })),
};
const q = async (text, params = []) => (await pg.query(text, params)).rows;

const PLAN_LOGIN = 'synthetic-plan-login';
const PLAN_PASSWORD = 'synthetic-plan-password-0001';
const SUB_PASSWORD = 'synthetic-subuser-password-0002';
const SAUDI_CHECK = { success: true, ip: '203.0.113.50', country: 'sa', city: 'Riyadh', user: 'echoed', password: 'echoed' };

before(async () => {
  // TEST STUB of fleet-ops' core and of Supabase Vault (secret_get and secret_set). It exists only in this file.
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
  ]) {
    await pg.exec(readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8'));
  }
});

after(async () => { await pg.close(); });

beforeEach(async () => {
  await pg.exec(`
    DELETE FROM public.wa_line_service_events;
    DELETE FROM public.wa_line_service_orders;
    DELETE FROM public.wa_phones;
    DELETE FROM vault.decrypted_secrets;
    DELETE FROM public.fleet_companies;
    INSERT INTO public.fleet_companies(slug, status, origin) VALUES ('alpha', 'active', 'https://alpha.example.test');
    INSERT INTO vault.decrypted_secrets(name, decrypted_secret) VALUES
      ('wa_proxy/plan-one', '${PLAN_PASSWORD}'), ('line_service/alpha', 'synthetic-company-key');
  `);
});

let orderCount = 0;
async function newOrder() {
  orderCount += 1;
  const companyOrderId = `00000000-0000-4000-8000-${String(orderCount).padStart(12, '0')}`;
  const [order] = await q(
    `INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, queue, callback_origin, callback_key_secret_name)
     VALUES ('alpha', $1, 'wassel', $2, 'automation', 'https://alpha.example.test', 'line_service/alpha') RETURNING *`,
    [companyOrderId, `+9665500${String(orderCount).padStart(5, '0')}`],
  );
  return order;
}

async function stockPhone(duoplusId, { login = PLAN_LOGIN, secret = 'wa_proxy/plan-one', power = 'on' } = {}) {
  await q(
    `INSERT INTO public.wa_phones(duoplus_id, state, power_status, proxy_login, proxy_password_secret_name) VALUES ($1, 'stock', $2, $3, $4)`,
    [duoplusId, power, login, secret],
  );
}

function fakeDuoPlus({ check = SAUDI_CHECK, checkError = null, initError = null } = {}) {
  const calls = [];
  return {
    calls,
    async checkProxy(body) { calls.push({ call: 'check', body }); if (checkError) throw checkError; return check; },
    async initProxy(body, control) { calls.push({ call: 'init', body, control }); if (initError) throw initError; return { message: 'Success' }; },
    async powerOn(ids, control) { calls.push({ call: 'powerOn', ids, control }); return {}; },
  };
}

function wiring({ settings = {}, reseller = null, withinBudget, secretsRead = [] } = {}) {
  return {
    settings,
    reseller,
    withinBudget,
    readSecret: async (name) => { secretsRead.push(name); return (await q('SELECT control_private.secret_get($1) AS v', [name]))[0].v; },
  };
}

function harness({ proxy = wiring(), duoplus = fakeDuoPlus(), device = createFakeDevice(setupScript()) } = {}) {
  const callbacks = [];
  const advanceOrder = async (order, state, detail) => {
    callbacks.push({ state, reason: detail.reason ?? null });
    await q('UPDATE public.wa_line_service_orders SET state = $2 WHERE id = $1', [order.id, state]);
    return { ok: true };
  };
  const automation = { deviceFor: async () => device, proxy, runOptions: { settleMs: 0, pollMs: 0 } };
  return { callbacks, advanceOrder, automation, duoplus };
}

const orderRow = async (id) => (await q('SELECT * FROM public.wa_line_service_orders WHERE id = $1', [id]))[0];
const everything = async () => JSON.stringify([
  await q('SELECT * FROM public.wa_line_service_orders'),
  await q('SELECT * FROM public.wa_line_service_events'),
  await q('SELECT * FROM public.wa_phones'),
]);

test('settings: safe defaults, port 19999 is always refused, and anything malformed throws', () => {
  const defaults = proxySettings();
  assert.deepEqual([defaults.start, defaults.end, defaults.sessionMinutes, defaults.ipScanChannel], [DEFAULT_PORTS.start, DEFAULT_PORTS.end, 120, 'ip2location']);
  assert.equal(proxySettings({ ports: { start: 19990, end: 20000 } }).refused.has(19999), true);
  assert.equal(choosePort(proxySettings({ ports: { start: 19999, end: 19999 } }), []), null);
  assert.equal(choosePort(proxySettings({ ports: { start: 19998, end: 20000 } }), [19998]), 20000);
  assert.equal(choosePort(proxySettings({ reserved_ports: [11000] }), []), 11001);
  assert.equal(choosePort(proxySettings(), [11000, 11001], 11005), 11005, 'a retry keeps its own port');
  assert.equal(choosePort(proxySettings(), [11000], 11000), 11001, 'never a port another phone holds');
  for (const bad of [{ ports: { start: 9000, end: 11000 } }, { ports: { start: 12000, end: 11000 } }, { session_minutes: 0 },
    { session_minutes: 121 }, { ip_scan_channel: 'other' }, { reserved_ports: '11000' }, []]) {
    assert.throws(() => proxySettings(bad));
  }
});

test('a phone with a plan login: checked from Saudi Arabia, then set on the phone in English, before the number is entered', async () => {
  await stockPhone('SYN-PLAN');
  const order = await newOrder();
  const secretsRead = [];
  const { callbacks, advanceOrder, automation, duoplus } = harness({ proxy: wiring({ secretsRead }) });
  const result = await startLineAutomation({ db, order, automation, advanceOrder, duoplus });
  assert.deepEqual(result, { status: 'waiting_for_code' });
  assert.deepEqual(callbacks.map((call) => call.state), ['phone_ready', 'number_sent', 'waiting_for_code']);
  assert.deepEqual(secretsRead, ['wa_proxy/plan-one']);

  // The check comes first; the phone is only touched once the exit address is Saudi.
  assert.deepEqual(duoplus.calls.map((call) => call.call), ['check', 'init']);
  const expected = { host: PROXY_HOST, port: 11000, protocol: 'socks5', user: `${PLAN_LOGIN}__cr.sa;sessttl.120`, password: PLAN_PASSWORD };
  assert.deepEqual(duoplus.calls[0].body, { ...expected, ip_scan_channel: 'ip2location' });
  assert.deepEqual(duoplus.calls[1].body, { images: [{ image_id: 'SYN-PLAN', ip_scan_channel: 'ip2location', proxy: expected, locale: { ...PHONE_LOCALE } }] });
  assert.equal(duoplus.calls[1].control.apply, true);
  assert.deepEqual(PHONE_LOCALE, { country: 'SA', timezone: 'Asia/Riyadh', language: 'en-GB' });

  const saved = await orderRow(order.id);
  assert.deepEqual({ ...saved.automation.proxy, checked_at: typeof saved.automation.proxy.checked_at }, {
    port: 11000, mode: 'plan', country: 'sa', exit_ip: '203.0.113.50', checked_at: 'string',
  });
  // The password lives only in the call: never on the order, its events or the phone row.
  assert.equal((await everything()).includes(PLAN_PASSWORD), false);
});

test('two open phones never share a sticky port; a freed port is used again', async () => {
  await stockPhone('SYN-A');
  await stockPhone('SYN-B');
  const first = await newOrder();
  const second = await newOrder();
  const one = harness();
  const two = harness();
  await Promise.all([
    startLineAutomation({ db, order: first, ...one }),
    startLineAutomation({ db, order: second, ...two }),
  ]);
  const ports = [one.duoplus.calls[0].body.port, two.duoplus.calls[0].body.port].sort();
  assert.deepEqual(ports, [11000, 11001]);

  // The first phone is released (back to stock): its port is free for the next order.
  await q(`UPDATE public.wa_phones SET state = 'stock', line_order_id = NULL WHERE duoplus_id = 'SYN-A'`);
  await q(`UPDATE public.wa_phones SET state = 'retired' WHERE duoplus_id = 'SYN-B'`);
  const third = await newOrder();
  const three = harness();
  await startLineAutomation({ db, order: third, ...three });
  assert.equal(three.duoplus.calls[0].body.port, 11000);
});

test('HQ settings move the range and add reserved ports; the TikTok port is never given out', async () => {
  await stockPhone('SYN-R1');
  await stockPhone('SYN-R2');
  const settings = { ports: { start: 19998, end: 19999 }, session_minutes: 60, ip_scan_channel: 'ipapi' };
  const first = harness({ proxy: wiring({ settings }) });
  assert.deepEqual(await startLineAutomation({ db, order: await newOrder(), ...first }), { status: 'waiting_for_code' });
  assert.equal(first.duoplus.calls[0].body.port, 19998);
  assert.equal(first.duoplus.calls[0].body.user, `${PLAN_LOGIN}__cr.sa;sessttl.60`);
  assert.equal(first.duoplus.calls[1].body.images[0].ip_scan_channel, 'ipapi');

  const second = harness({ proxy: wiring({ settings }) });
  const result = await startLineAutomation({ db, order: await newOrder(), ...second });
  assert.equal(result.status, 'needs_help');
  assert.deepEqual(second.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:no_proxy_port' }]);
  assert.equal(second.duoplus.calls.length, 0);
});

test('missing proxy details hand the order to a person at "set_proxy"; a retry keeps the same phone and finishes', async () => {
  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('SYN-BARE', 'stock', 'on'), ('SYN-SPARE', 'stock', 'on')`);
  const order = await newOrder();
  const first = harness();
  const result = await startLineAutomation({ db, order, ...first });
  assert.equal(result.status, 'needs_help');
  assert.equal(result.help.step, 'set_proxy');
  assert.deepEqual(first.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_details_missing' }]);
  assert.equal(first.duoplus.calls.length, 0, 'no DuoPlus call without proxy details');
  const stopped = await orderRow(order.id);
  assert.equal(stopped.queue, 'assisted');
  assert.equal(stopped.automation.help.step, 'set_proxy');
  const phoneId = stopped.phone;

  // A Wassel person types the plan login on the row and the password into Vault, then asks HQ to retry.
  await q(`UPDATE public.wa_phones SET proxy_login = $2, proxy_password_secret_name = 'wa_proxy/plan-one' WHERE id = $1`, [phoneId, PLAN_LOGIN]);
  await q(`UPDATE public.wa_line_service_orders SET state = 'needs_help',
             automation = automation || jsonb_build_object('retry', jsonb_build_object('step', automation #>> '{help,step}')) WHERE id = $1`, [order.id]);
  const retry = harness();
  const retried = await runRetries({ db, automation: { ...retry.automation, duoplus: retry.duoplus }, advanceOrder: retry.advanceOrder });
  assert.deepEqual(retried.map((entry) => entry.status), ['waiting_for_code']);
  assert.equal((await orderRow(order.id)).phone, phoneId, 'the same phone, not a second reservation');
  const phones = await q('SELECT id, state FROM public.wa_phones');
  assert.deepEqual(phones.filter((row) => row.state === 'reserved').map((row) => row.id), [phoneId]);
  assert.equal(phones.filter((row) => row.state === 'stock').length, 1, 'the spare phone stays in stock');
  assert.deepEqual(retry.callbacks.map((call) => call.state), ['phone_ready', 'number_sent', 'waiting_for_code']);
});

test('a password is read from Vault only under wa_proxy/; a missing one goes to a person', async () => {
  await stockPhone('SYN-KEY', { secret: 'line_service/alpha' });
  const secretsRead = [];
  const borrowed = harness({ proxy: wiring({ secretsRead }) });
  await startLineAutomation({ db, order: await newOrder(), ...borrowed });
  assert.deepEqual(borrowed.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_password_missing' }]);
  assert.deepEqual(secretsRead, [], 'a company key is never read for a proxy');
  assert.equal(borrowed.duoplus.calls.length, 0);

  await stockPhone('SYN-NOSECRET', { secret: 'wa_proxy/not-in-vault' });
  const missing = harness();
  await startLineAutomation({ db, order: await newOrder(), ...missing });
  assert.deepEqual(missing.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_password_missing' }]);

  await stockPhone('SYN-HALF', { login: null });
  const half = harness();
  await startLineAutomation({ db, order: await newOrder(), ...half });
  assert.deepEqual(half.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_details_missing' }]);
});

test('a failed check or a non-Saudi exit never reaches the phone; a refused initProxy goes to a person', async () => {
  const cases = [
    [{ checkError: new Error('DuoPlus reported 1 failed item(s) for /api/v1/proxy/check') }, 'proxy_check_failed', ['check']],
    [{ check: { success: false, tips: 'Connection test failed!' } }, 'proxy_check_failed', ['check']],
    [{ check: { ...SAUDI_CHECK, country: 'jo' } }, 'proxy_not_saudi', ['check']],
    [{ check: { dryRun: true } }, 'proxy_check_failed', ['check']],
    [{ initError: new Error('DuoPlus request failed (500) for /api/v1/cloudPhone/initProxy') }, 'proxy_setup_failed', ['check', 'init']],
  ];
  for (const [index, [answers, reason, calls]] of cases.entries()) {
    await stockPhone(`SYN-FAIL-${index}`);
    const run = harness({ duoplus: fakeDuoPlus(answers) });
    const result = await startLineAutomation({ db, order: await newOrder(), ...run });
    assert.equal(result.status, 'needs_help', reason);
    assert.deepEqual(run.callbacks, [{ state: 'needs_help', reason: `automation:set_proxy:${reason}` }]);
    assert.deepEqual(run.duoplus.calls.map((call) => call.call), calls);
  }
  assert.equal((await everything()).includes(PLAN_PASSWORD), false);
});

test('not wired, out of time, or bad HQ settings: a person, before any provider call', async () => {
  for (const [proxy, reason] of [
    [undefined, 'proxy_not_configured'],
    [wiring({ withinBudget: () => false }), 'time_budget'],
    [wiring({ settings: { ports: { start: 1, end: 2 } } }), 'proxy_settings_invalid'],
  ]) {
    await q('DELETE FROM public.wa_phones WHERE state = $1', ['stock']);
    await stockPhone(`SYN-${reason}`);
    const run = harness({ proxy });
    if (proxy === undefined) run.automation.proxy = undefined;
    await startLineAutomation({ db, order: await newOrder(), ...run });
    assert.deepEqual(run.callbacks, [{ state: 'needs_help', reason: `automation:set_proxy:${reason}` }]);
    assert.equal(run.duoplus.calls.length, 0);
  }
});

test('reseller switch on: one mobile Saudi sub-user per phone, password only in Vault, login and id on the row', async () => {
  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('SYN-SUB', 'stock', 'on')`);
  const created = [];
  const reseller = {
    async createSubUser(body, control) { created.push({ body, control }); return { id: 42, label: body.label, login: 'synthetic-sub-42', password: SUB_PASSWORD }; },
  };
  const run = harness({ proxy: wiring({ reseller }) });
  assert.deepEqual(await startLineAutomation({ db, order: await newOrder(), ...run }), { status: 'waiting_for_code' });
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].control, { apply: true });
  assert.equal(created[0].body.pool_type, 'mobile');
  assert.deepEqual(created[0].body.default_pool_parameters, { countries: ['sa'], rotation_interval: 120 });
  assert.match(created[0].body.label, /^wassel-line-[0-9a-f]{8}$/);

  const [phone] = await q(`SELECT * FROM public.wa_phones WHERE duoplus_id = 'SYN-SUB'`);
  assert.deepEqual([phone.proxy_login, phone.proxy_subuser_id, phone.proxy_password_secret_name], ['synthetic-sub-42', 42, proxySecretName(phone.id)]);
  assert.equal((await q('SELECT control_private.secret_get($1) AS v', [proxySecretName(phone.id)]))[0].v, SUB_PASSWORD);
  assert.equal(run.duoplus.calls[0].body.user, 'synthetic-sub-42__cr.sa;sessttl.120');
  assert.equal(run.duoplus.calls[0].body.password, SUB_PASSWORD);
  const order = (await q('SELECT automation FROM public.wa_line_service_orders'))[0];
  assert.equal(order.automation.proxy.mode, 'subuser');
  assert.equal((await everything()).includes(SUB_PASSWORD), false);

  // The same phone in a later order keeps its sub-user: nothing new is created.
  const again = await setPhoneProxy({ db, order: await newOrder(), phone, duoplus: fakeDuoPlus(), proxy: wiring({ reseller }) });
  assert.equal(again.ok, true);
  assert.equal(created.length, 1);
});

test('reseller switch: off means a person; a failed create or an unrecordable sub-user goes to a person with its id kept', async () => {
  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('SYN-NORES', 'stock', 'on')`);
  const off = harness({ proxy: wiring({ reseller: null }) });
  await startLineAutomation({ db, order: await newOrder(), ...off });
  assert.deepEqual(off.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_details_missing' }]);

  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('SYN-RESFAIL', 'stock', 'on')`);
  const refused = harness({ proxy: wiring({ reseller: { createSubUser: async () => { throw new Error('DataImpulse refused the request'); } } }) });
  await startLineAutomation({ db, order: await newOrder(), ...refused });
  assert.deepEqual(refused.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:subuser_failed' }]);

  await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('SYN-UNREC', 'stock', 'on')`);
  const order = await newOrder();
  const unrecorded = harness({ proxy: wiring({ reseller: { createSubUser: async () => ({ id: 77, login: 'synthetic-sub-77', password: SUB_PASSWORD }) } }) });
  await pg.exec(`ALTER FUNCTION control_private.secret_set(text, text) RENAME TO secret_set_off`);
  try {
    await startLineAutomation({ db, order, ...unrecorded });
  } finally {
    await pg.exec(`ALTER FUNCTION control_private.secret_set_off(text, text) RENAME TO secret_set`);
  }
  assert.deepEqual(unrecorded.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:subuser_not_recorded' }]);
  const kept = await orderRow(order.id);
  assert.equal(kept.automation.proxy.unrecorded_subuser_id, 77);
  assert.equal((await q(`SELECT proxy_subuser_id FROM public.wa_phones WHERE duoplus_id = 'SYN-UNREC'`))[0].proxy_subuser_id, null);
  assert.equal((await everything()).includes(SUB_PASSWORD), false);
});

test('through the real DuoPlus client: the documented request shapes, and dry-run without fetch', async () => {
  await stockPhone('SYN-REAL');
  const sent = [];
  const duoplus = createDuoPlusClient({
    apiKey: 'synthetic-duoplus-key', sleep: async () => {},
    fetchImpl: async (url, init) => {
      sent.push({ path: url.slice(DUOPLUS_BASE_URL.length), body: JSON.parse(init.body) });
      if (url.endsWith('/api/v1/proxy/check')) return Response.json({ code: 200, data: SAUDI_CHECK, message: 'Success' });
      return Response.json({ code: 200, data: { message: 'Success' }, message: 'Success' });
    },
  });
  const run = harness({ duoplus });
  assert.deepEqual(await startLineAutomation({ db, order: await newOrder(), ...run }), { status: 'waiting_for_code' });
  assert.deepEqual(sent.map((call) => call.path), ['/api/v1/proxy/check', '/api/v1/cloudPhone/initProxy']);
  assert.deepEqual(sent[1].body.images[0].locale, { country: 'SA', timezone: 'Asia/Riyadh', language: 'en-GB' });
  assert.equal(sent[1].body.images[0].proxy.port, 11000);
  assert.equal(sent[1].body.images[0].image_id, 'SYN-REAL');

  // A failed check arrives inside a successful envelope and still stops the step.
  await stockPhone('SYN-REAL-2');
  const failing = createDuoPlusClient({
    apiKey: 'synthetic-duoplus-key', sleep: async () => {},
    fetchImpl: async () => Response.json({ code: 200, data: { success: false, tips: 'Connection test failed!', user: 'x', password: 'y' }, message: 'Success' }),
  });
  const failed = harness({ duoplus: failing });
  await startLineAutomation({ db, order: await newOrder(), ...failed });
  assert.deepEqual(failed.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_check_failed' }]);

  // No fetch: the client stays dry-run, so the check is not confirmed and the phone is not touched.
  await stockPhone('SYN-DRY');
  const dry = harness({ duoplus: createDuoPlusClient({ apiKey: 'synthetic-duoplus-key' }) });
  await startLineAutomation({ db, order: await newOrder(), ...dry });
  assert.deepEqual(dry.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_check_failed' }]);
});
