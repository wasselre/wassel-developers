// The phone's Saudi internet (step `set_proxy`) on the real WhatsApp control migrations in disposable PGlite.
// A clearly marked TEST STUB stands in for fleet-ops' core and Supabase Vault. Every company, phone, proxy login,
// password and provider answer is synthetic; no DuoPlus, DataImpulse, company or wd-control is reached.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { runResumes, runRetries, startLineAutomation, sweepAdb } from '../lineService/index.mjs';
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

// The phone's current identity as DuoPlus's cloudPhone/info reports it (`device.brand`, `device.model`).
const IDENTITY = { brand: 'samsung', model: 'SM-S9180' };

/** Fake OpenAPI client. Provider changes and checks go to `calls`; identity reads go to `infos`. */
function fakeDuoPlus({ check = SAUDI_CHECK, checkError = null, initError = null, identity = IDENTITY, identityAfter, infoError = null, added = { success: [{ index: 0, id: 'PX-SYN-1' }], fail: [] }, addError = null, updateError = null } = {}) {
  const calls = [];
  const infos = [];
  return {
    calls,
    infos,
    async info(imageId) {
      infos.push(imageId);
      if (infoError) throw infoError;
      const initialised = calls.some((call) => call.call === 'init');
      const device = initialised && identityAfter !== undefined ? identityAfter : identity;
      return { id: imageId, device };
    },
    async checkProxy(body) { calls.push({ call: 'check', body }); if (checkError) throw checkError; return check; },
    async initProxy(body, control) { calls.push({ call: 'init', body, control }); if (initError) throw initError; return { message: 'Success' }; },
    async addProxies(body, control) { calls.push({ call: 'addProxy', body, control }); if (addError) throw addError; return added; },
    async updatePhones(body, control) { calls.push({ call: 'update', body, control }); if (updateError) throw updateError; return { success: [body.images[0].image_id], fail: [], fail_reason: {} }; },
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
  // initProxy names the phone's current brand and model, so DuoPlus never assigns new ones; read before and after.
  assert.deepEqual(duoplus.calls[1].body, { images: [{ image_id: 'SYN-PLAN', ip_scan_channel: 'ip2location', proxy: expected, locale: { ...PHONE_LOCALE }, ...IDENTITY }] });
  assert.equal(duoplus.calls[1].control.apply, true);
  assert.deepEqual(duoplus.infos, ['SYN-PLAN', 'SYN-PLAN', 'SYN-PLAN'], 'identity, then the current proxy (none), then identity again');
  assert.deepEqual(PHONE_LOCALE, { country: 'SA', timezone: 'Asia/Riyadh', language: 'en-GB' });

  const saved = await orderRow(order.id);
  assert.deepEqual({ ...saved.automation.proxy, checked_at: typeof saved.automation.proxy.checked_at }, {
    port: 11000, mode: 'plan', country: 'sa', set_by: 'init', exit_ip: '203.0.113.50', checked_at: 'string',
  });
  // The password lives only in the call: never on the order, its events or the phone row.
  assert.equal((await everything()).includes(PLAN_PASSWORD), false);
});

test('a phone DuoPlus already set up (initProxy 405) gets the checked proxy through proxy/add and cloudPhone/update', async () => {
  await stockPhone('SYN-REUSED');
  const order = await newOrder();
  const initialized = Object.assign(new Error('DuoPlus request failed (405) for /api/v1/cloudPhone/initProxy'), { code: 405 });
  const run = harness({ duoplus: fakeDuoPlus({ initError: initialized }) });
  assert.deepEqual(await startLineAutomation({ db, order, ...run }), { status: 'waiting_for_code' });
  assert.deepEqual(run.duoplus.calls.map((call) => call.call), ['check', 'init', 'addProxy', 'update']);
  const expected = { host: PROXY_HOST, port: 11000, protocol: 'socks5', user: `${PLAN_LOGIN}__cr.sa;sessttl.120`, password: PLAN_PASSWORD };
  // The same checked endpoint is added, under a name that leads back to the order and its port.
  assert.deepEqual(run.duoplus.calls[2].body, { proxy_list: [{ ...expected, name: `wassel-line-${order.id.slice(0, 8)}-11000` }], ip_scan_channel: 'ip2location' });
  // The phone is pointed at the new proxy id only: no brand, model or locale is sent, so its identity stays.
  assert.deepEqual(run.duoplus.calls[3].body, { images: [{ image_id: 'SYN-REUSED', proxy: { id: 'PX-SYN-1', dns: 1 } }] });
  assert.equal(run.duoplus.calls[2].control.apply, true);
  assert.equal(run.duoplus.calls[3].control.apply, true);
  assert.deepEqual(run.duoplus.infos, ['SYN-REUSED', 'SYN-REUSED', 'SYN-REUSED'], 'identity, current proxy (none), identity after');
  const saved = await orderRow(order.id);
  assert.equal(saved.automation.proxy.set_by, 'update');
  assert.equal(saved.automation.proxy.proxy_id, 'PX-SYN-1');
  assert.equal((await everything()).includes(PLAN_PASSWORD), false);

  // The message form alone (an older client) is recognised too.
  const byMessage = harness({ duoplus: fakeDuoPlus({ initError: new Error('DuoPlus request failed (405) for /api/v1/cloudPhone/initProxy') }) });
  await stockPhone('SYN-REUSED-2');
  assert.deepEqual(await startLineAutomation({ db, order: await newOrder(), ...byMessage }), { status: 'waiting_for_code' });
});

test('a power-on DuoPlus refuses once (right after the proxy change) is tried again and the order goes on', async () => {
  await stockPhone('SYN-PWR-RETRY');
  await q(`UPDATE public.wa_phones SET power_status = 'off' WHERE duoplus_id = 'SYN-PWR-RETRY'`);
  const duoplus = fakeDuoPlus();
  let refusals = 1;
  const powerOn = duoplus.powerOn;
  duoplus.powerOn = async (ids, control) => {
    if (refusals > 0) { refusals -= 1; duoplus.calls.push({ call: 'powerOnRefused', ids, control }); throw new Error('DuoPlus reported 1 failed item(s) for /api/v1/cloudPhone/powerOn'); }
    return powerOn(ids, control);
  };
  const run = harness({ duoplus });
  const result = await startLineAutomation({ db, order: await newOrder(), ...run, power: { sleep: async () => {}, retryDelayMs: 0 } });
  assert.deepEqual(result, { status: 'waiting_for_code' });
  assert.deepEqual(duoplus.calls.map((call) => call.call), ['check', 'init', 'powerOnRefused', 'powerOn']);
  assert.deepEqual(run.callbacks.map((call) => call.state), ['phone_ready', 'number_sent', 'waiting_for_code']);
});

test('the 405 path stops with a person when adding or assigning the proxy fails, and nothing else falls back', async () => {
  const initialized = () => Object.assign(new Error('DuoPlus request failed (405) for /api/v1/cloudPhone/initProxy'), { code: 405 });
  const cases = [
    [{ initError: initialized(), addError: new Error('DuoPlus reported 1 failed item(s) for /api/v1/proxy/add') }, ['check', 'init', 'addProxy']],
    [{ initError: initialized(), added: { success: [], fail: [] } }, ['check', 'init', 'addProxy']],
    [{ initError: initialized(), updateError: new Error('DuoPlus reported 1 failed item(s) for /api/v1/cloudPhone/update') }, ['check', 'init', 'addProxy', 'update']],
    [{ initError: Object.assign(new Error('DuoPlus request failed (500) for /api/v1/cloudPhone/initProxy'), { code: 500 }) }, ['check', 'init']],
  ];
  for (const [index, [answers, calls]] of cases.entries()) {
    await stockPhone(`SYN-405-${index}`);
    const run = harness({ duoplus: fakeDuoPlus(answers) });
    const result = await startLineAutomation({ db, order: await newOrder(), ...run });
    assert.equal(result.status, 'needs_help', `case ${index}`);
    assert.deepEqual(run.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_setup_failed' }], `case ${index}`);
    assert.deepEqual(run.duoplus.calls.map((call) => call.call), calls, `case ${index}: no power-on`);
  }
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

  // The same phone, freed and reserved for a later order, keeps its sub-user: nothing new is created.
  const later = await newOrder();
  const again = await setPhoneProxy({ db, order: later, phone: { ...phone, line_order_id: later.id }, duoplus: fakeDuoPlus(), proxy: wiring({ reseller }) });
  assert.equal(again.ok, true);
  assert.equal(created.length, 1);
});

test('the phone keeps its brand and model: unreadable before, or changed after, goes to a person before WhatsApp is opened', async () => {
  const created = [];
  const reseller = { async createSubUser(body) { created.push(body); return { id: 50, login: 'synthetic-sub-50', password: SUB_PASSWORD }; } };
  const unreadable = [
    [{ infoError: new Error('DuoPlus request failed (500) for /api/v1/cloudPhone/info') }, 'error'],
    [{ identity: { brand: 'samsung' } }, 'no model'],
    [{ identity: { brand: '', model: 'SM-S9180' } }, 'no brand'],
    [{ identity: null }, 'no device'],
  ];
  for (const [index, [answers, label]] of unreadable.entries()) {
    await q(`INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ($1, 'stock', 'on')`, [`SYN-ID-${index}`]);
    const run = harness({ duoplus: fakeDuoPlus(answers), proxy: wiring({ reseller }) });
    await startLineAutomation({ db, order: await newOrder(), ...run });
    assert.deepEqual(run.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:phone_identity_unknown' }], label);
    assert.equal(run.duoplus.calls.length, 0, `${label}: no check and no initProxy`);
  }
  assert.equal(created.length, 0, 'no sub-user is made for a phone whose identity cannot be kept');

  // An answer about another phone is not this phone's identity.
  await stockPhone('SYN-ID-OTHER');
  const other = fakeDuoPlus();
  other.info = async () => ({ id: 'SOMEONE-ELSE', device: IDENTITY });
  const wrongPhone = harness({ duoplus: other });
  await startLineAutomation({ db, order: await newOrder(), ...wrongPhone });
  assert.deepEqual(wrongPhone.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:phone_identity_unknown' }]);

  // DuoPlus changed the identity anyway: stop before power-on and the number.
  await stockPhone('SYN-ID-CHANGED');
  const changed = harness({ duoplus: fakeDuoPlus({ identityAfter: { brand: 'xiaomi', model: '2201117TG' } }) });
  await startLineAutomation({ db, order: await newOrder(), ...changed });
  assert.deepEqual(changed.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:phone_identity_changed' }]);
  assert.deepEqual(changed.duoplus.calls.map((call) => call.call), ['check', 'init']);
});

test('only a fresh phone: never one whose number this order sent to WhatsApp, one in use, banned, or reserved for another order', async () => {
  // An order whose number already reached WhatsApp (number_sent) is retried from set_proxy: nothing is touched.
  await stockPhone('SYN-USED');
  const order = await newOrder();
  const first = harness();
  await startLineAutomation({ db, order, ...first });
  await q(`UPDATE public.wa_line_service_orders SET state = 'needs_help',
             automation = automation || jsonb_build_object('retry', jsonb_build_object('step', 'set_proxy')) WHERE id = $1`, [order.id]);
  await q(`INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state) VALUES ($1, 'synthetic-sent', 'outbound', 'advance', 'number_sent')`, [order.id]);
  const retry = harness();
  const retried = await runRetries({ db, automation: { ...retry.automation, duoplus: retry.duoplus }, advanceOrder: retry.advanceOrder });
  assert.deepEqual(retried.map((entry) => entry.help?.reason), ['phone_not_fresh']);
  assert.deepEqual([retry.duoplus.calls.length, retry.duoplus.infos.length], [0, 0], 'no DuoPlus call at all');

  // Called directly with a phone that is not reserved for this order.
  const [phone] = await q(`SELECT * FROM public.wa_phones WHERE duoplus_id = 'SYN-USED'`);
  const another = await newOrder();
  for (const [row, label] of [
    [{ ...phone, line_order_id: another.id, state: 'in_use' }, 'in use'],
    [{ ...phone, line_order_id: another.id, banned_at: new Date().toISOString() }, 'banned'],
    [phone, 'reserved for another order'],
  ]) {
    const duoplus = fakeDuoPlus();
    const result = await setPhoneProxy({ db, order: another, phone: row, duoplus, proxy: wiring() });
    assert.deepEqual(result, { ok: false, reason: 'phone_not_fresh' }, label);
    assert.deepEqual([duoplus.calls.length, duoplus.infos.length], [0, 0], label);
  }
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
      const body = JSON.parse(init.body);
      sent.push({ path: url.slice(DUOPLUS_BASE_URL.length), body });
      if (url.endsWith('/api/v1/cloudPhone/list')) return Response.json({ code: 200, data: { list: [{ id: body.image_id[0], status: 1, ip: '198.51.100.7', region: 'r1' }] }, message: 'Success' });
      if (url.endsWith('/api/v1/cloudPhone/info')) return Response.json({ code: 200, data: { id: body.image_id, device: IDENTITY }, message: 'Success' });
      if (url.endsWith('/api/v1/proxy/check')) return Response.json({ code: 200, data: SAUDI_CHECK, message: 'Success' });
      return Response.json({ code: 200, data: { message: 'Success' }, message: 'Success' });
    },
  });
  const run = harness({ duoplus });
  assert.deepEqual(await startLineAutomation({ db, order: await newOrder(), ...run }), { status: 'waiting_for_code' });
  // Identity, the current proxy (none), the check, initProxy, identity again, the real power status, then the wait for the cloud IP (list).
  assert.deepEqual(sent.map((call) => call.path), ['/api/v1/cloudPhone/info', '/api/v1/cloudPhone/info', '/api/v1/proxy/check', '/api/v1/cloudPhone/initProxy', '/api/v1/cloudPhone/info', '/api/v1/cloudPhone/status', '/api/v1/cloudPhone/list']);
  const init = sent[3].body.images[0];
  assert.deepEqual(init.locale, { country: 'SA', timezone: 'Asia/Riyadh', language: 'en-GB' });
  assert.deepEqual([init.brand, init.model], [IDENTITY.brand, IDENTITY.model], 'the client passes brand and model through');
  assert.equal(init.proxy.port, 11000);
  assert.equal(init.image_id, 'SYN-REAL');

  // A failed check arrives inside a successful envelope and still stops the step.
  await stockPhone('SYN-REAL-2');
  const failing = createDuoPlusClient({
    apiKey: 'synthetic-duoplus-key', sleep: async () => {},
    fetchImpl: async (url, init) => (url.endsWith('/api/v1/cloudPhone/info')
      ? Response.json({ code: 200, data: { id: JSON.parse(init.body).image_id, device: IDENTITY }, message: 'Success' })
      : Response.json({ code: 200, data: { success: false, tips: 'Connection test failed!', user: 'x', password: 'y' }, message: 'Success' })),
  });
  const failed = harness({ duoplus: failing });
  await startLineAutomation({ db, order: await newOrder(), ...failed });
  assert.deepEqual(failed.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_check_failed' }]);

  // DuoPlus answers initProxy with 405 for a phone it already set up (seen live 6 Dec 2026): the real client keeps the
  // code on its error, and the step adds the proxy and points the phone at it.
  await stockPhone('SYN-REAL-405');
  const reused = [];
  const reusedClient = createDuoPlusClient({
    apiKey: 'synthetic-duoplus-key', sleep: async () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      const path = url.slice(DUOPLUS_BASE_URL.length);
      reused.push({ path, body });
      if (path === '/api/v1/cloudPhone/info') return Response.json({ code: 200, data: { id: body.image_id, device: IDENTITY }, message: 'Success' });
      if (path === '/api/v1/cloudPhone/list') return Response.json({ code: 200, data: { list: [{ id: body.image_id[0], status: 1, ip: '198.51.100.7', region: 'r1' }] }, message: 'Success' });
      if (path === '/api/v1/proxy/check') return Response.json({ code: 200, data: SAUDI_CHECK, message: 'Success' });
      if (path === '/api/v1/cloudPhone/initProxy') return Response.json({ code: 405, message: 'The cloud phone is initialized' });
      if (path === '/api/v1/proxy/add') return Response.json({ code: 200, data: { success: [{ index: 0, id: 'foW91' }], fail: [] }, message: 'Success' });
      if (path === '/api/v1/cloudPhone/update') return Response.json({ code: 200, data: { success: [body.images[0].image_id], fail: [], fail_reason: {} }, message: 'Success' });
      return Response.json({ code: 200, data: { message: 'Success' }, message: 'Success' });
    },
  });
  const reusedRun = harness({ duoplus: reusedClient });
  assert.deepEqual(await startLineAutomation({ db, order: await newOrder(), ...reusedRun }), { status: 'waiting_for_code' });
  assert.deepEqual(reused.map((call) => call.path), ['/api/v1/cloudPhone/info', '/api/v1/cloudPhone/info', '/api/v1/proxy/check', '/api/v1/cloudPhone/initProxy', '/api/v1/proxy/add', '/api/v1/cloudPhone/update', '/api/v1/cloudPhone/info', '/api/v1/cloudPhone/status', '/api/v1/cloudPhone/list']);
  assert.deepEqual(reused[5].body, { images: [{ image_id: 'SYN-REAL-405', proxy: { id: 'foW91', dns: 1 } }] });

  // No fetch: the client stays dry-run, so nothing is confirmed and the phone is not touched.
  await stockPhone('SYN-DRY');
  const dry = harness({ duoplus: createDuoPlusClient({ apiKey: 'synthetic-duoplus-key' }) });
  await startLineAutomation({ db, order: await newOrder(), ...dry });
  assert.deepEqual(dry.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:phone_identity_unknown' }]);
});

test('fix 2 (16 Dec): a phone that already has a proxy keeps it; only its exit is checked, never re-set', async () => {
  const withProxy = (check) => {
    const fake = fakeDuoPlus({ check });
    const info = fake.info.bind(fake);
    return Object.assign(fake, { async info(id) { return { ...(await info(id)), proxy: { id: 'foW91', ip: '203.0.113.50', country: 'sa' } }; } });
  };
  await stockPhone('SYN-KEEP');
  const order = await newOrder();
  const run = harness({ duoplus: withProxy(SAUDI_CHECK) });
  assert.deepEqual(await startLineAutomation({ db, order, ...run }), { status: 'waiting_for_code' });
  // One check by the phone's own proxy id; no login read, no initProxy, no proxy/add, no update.
  assert.deepEqual(run.duoplus.calls.map((call) => call.call), ['check']);
  assert.deepEqual(run.duoplus.calls[0].body, { proxy_id: 'foW91', ip_scan_channel: 'ip2location' });
  const saved = await orderRow(order.id);
  assert.deepEqual({ ...saved.automation.proxy, checked_at: typeof saved.automation.proxy.checked_at }, {
    mode: 'kept', country: 'sa', set_by: 'kept', proxy_id: 'foW91', exit_ip: '203.0.113.50', checked_at: 'string',
  });
  assert.equal((await everything()).includes(PLAN_PASSWORD), false);

  // Not Saudi: the order stops, and the proxy is still not touched.
  await stockPhone('SYN-KEEP-ABROAD');
  const abroad = harness({ duoplus: withProxy({ ...SAUDI_CHECK, country: 'jo' }) });
  await startLineAutomation({ db, order: await newOrder(), ...abroad });
  assert.deepEqual(abroad.callbacks, [{ state: 'needs_help', reason: 'automation:set_proxy:proxy_not_saudi' }]);
  assert.deepEqual(abroad.duoplus.calls.map((call) => call.call), ['check']);
});

test('fix 3 (16 Dec): the robot opens ADB on the order\'s phone before the screen work and closes it after, also on a hand-over', async () => {
  const adbCalls = [];
  const adbClient = {
    async info() { return { adb_status: adbCalls.some(([c]) => c === 'openAdb') && !adbCalls.some(([c]) => c === 'closeAdb') ? 1 : 0 }; },
    async openAdb(ids) { adbCalls.push(['openAdb', ids]); return { success: ids, fail: [] }; },
    async closeAdb(ids) { adbCalls.push(['closeAdb', ids]); return { success: ids, fail: [] }; },
  };
  await stockPhone('SYN-ADB');
  const order = await newOrder();
  const run = harness();
  run.automation.duoplus = adbClient;
  run.automation.adbSleep = async () => {};
  assert.deepEqual(await startLineAutomation({ db, order, ...run }), { status: 'waiting_for_code' });
  // Only the device's own phone, one id per call.
  const phoneId = (await run.automation.deviceFor()).id;
  assert.deepEqual(adbCalls, [['openAdb', [phoneId]], ['closeAdb', [phoneId]]]);
  const steps = await q(`SELECT detail FROM public.wa_line_service_events WHERE order_id = $1 AND kind = 'adb'`, [order.id]);
  assert.deepEqual(steps.map((row) => `${row.detail.action}:${row.detail.result}`).sort(), ['close:closed', 'open:opened']);

  // A phone whose screen cannot be read: the order goes to a person, and ADB is still closed.
  adbCalls.length = 0;
  await stockPhone('SYN-ADB-FAIL');
  const failing = harness({ device: createFakeDevice({ screens: {} }, { start: 'nowhere' }) });
  failing.automation.duoplus = adbClient;
  failing.automation.adbSleep = async () => {};
  const result = await startLineAutomation({ db, order: await newOrder(), ...failing });
  assert.equal(result.status, 'needs_help');
  assert.deepEqual(adbCalls.map(([c]) => c), ['openAdb', 'closeAdb']);
});

test('ADB sweep (16 Dec): an ADB left open by a killed run is closed on our own phones only; a run that just opened it is left alone', async () => {
  await stockPhone('SYN-SWEEP-LEFT');
  await stockPhone('SYN-SWEEP-BUSY');
  const busy = await newOrder();
  await q("UPDATE public.wa_phones SET line_order_id = $1 WHERE duoplus_id = 'SYN-SWEEP-BUSY'", [busy.id]);
  // 20 Dec: what counts is the run's own hold on the order (said again every 20 s while it lives), not when ADB was opened.
  const holds = (id, seconds) => q(`UPDATE public.wa_line_service_orders SET automation = automation || jsonb_build_object('run', jsonb_build_object('id', 'r1', 'until', (now() + make_interval(secs => $2))::text)) WHERE id = $1`, [id, seconds]);
  await holds(busy.id, 30);
  await stockPhone('SYN-SWEEP-DEAD');
  await stockPhone('SYN-SWEEP-OVER');
  for (const [name, seconds] of [['SYN-SWEEP-DEAD', -1], ['SYN-SWEEP-OVER', null]]) {
    const order = await newOrder();
    await q('UPDATE public.wa_phones SET line_order_id = $1 WHERE duoplus_id = $2', [order.id, name]);
    if (seconds !== null) await holds(order.id, seconds);
    await q(`INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, detail) VALUES ($1, $2, 'internal', 'adb', '{"action":"open"}')`, [order.id, `adb:open:${name}`]);
  }
  const closed = [];
  const duoplus = {
    async list(body) { return { list: [...body.image_id.map((id) => ({ id, adb_status: id.startsWith('SYN-SWEEP') ? 1 : 0 })), { id: 'NOT-OURS', adb_status: 1 }] }; },
    async closeAdb(ids) { closed.push(...ids); return { success: ids, fail: [] }; },
  };
  const left = ['SYN-SWEEP-DEAD', 'SYN-SWEEP-LEFT', 'SYN-SWEEP-OVER'];
  assert.deepEqual((await sweepAdb({ db, duoplus })).sort(), left);
  assert.deepEqual(closed.sort(), left);
});

test('review 17, M2: the ADB sweep reaches every phone: past the first 100, and past one whose hold cannot be read (that one is left alone)', async () => {
  const phones = Array.from({ length: 130 }, (_, i) => ({ id: i, duoplus_id: `P-${i}`, line_order_id: i === 5 ? 'o-unreadable' : i === 6 ? 'o-free' : null }));
  const stub = { query: async (text, params) => {
    if (/FROM public\.wa_phones/.test(text)) return { rows: phones };
    if (params?.[0] === 'o-unreadable') throw new Error('database down');
    return { rows: [{ held: false }] };
  } };
  const closed = []; const pages = [];
  const duoplus = {
    async list(body) { pages.push(body.image_id.length); return { list: body.image_id.map((id) => ({ id, adb_status: 1 })) }; },
    async closeAdb(ids) { closed.push(...ids); return { success: ids, fail: [] }; },
  };
  const swept = await sweepAdb({ db: stub, duoplus, log: async () => {} });
  assert.ok(pages.every((size) => size <= 100), `pages ${pages}`);
  assert.equal(swept.length, 129);
  assert.equal(closed.includes('P-5'), false, 'a hold that cannot be read: its ADB is left alone');
  assert.ok(closed.includes('P-6') && closed.includes('P-129'));
});

test('fix 1 (review): a phone still starting when the run ends is not handed to a person; the nocode timer starts it again', async () => {
  let up = false;
  const starting = () => Object.assign(fakeDuoPlus(), {
    async status(ids) { return { list: [{ id: ids[0], status: up ? 1 : 10 }] }; },
    async list(body) { return { list: [{ id: body.image_id[0], status: up ? 1 : 10, ...(up ? { ip: '198.51.100.7' } : {}) }] }; },
  });
  await stockPhone('SYN-SLOW');
  const order = await newOrder();
  const run = harness({ duoplus: starting() });
  const slow = { cloudIpTimeoutMs: 0, sleep: async () => {} };
  const first = await startLineAutomation({ db, order, ...run, power: slow });
  assert.deepEqual(first, { status: 'starting', resumes: 1 });
  assert.deepEqual(run.callbacks, [], 'no hand-over and no phone_ready yet');
  const marked = await orderRow(order.id);
  assert.equal(typeof marked.automation.resume_start_at, 'string');
  assert.equal(marked.automation.start_resumes, 1);

  // Not before 30 s; then taken once, and the phone that is up now goes on to the number step.
  assert.deepEqual(await runResumes({ db, automation: { ...run.automation, duoplus: starting(), power: slow }, advanceOrder: run.advanceOrder }), []);
  await q(`UPDATE public.wa_line_service_orders SET automation = automation || '{"resume_start_at":"2000-01-01T00:00:00Z"}'::jsonb WHERE id = $1`, [order.id]);
  up = true;
  const resumed = await runResumes({ db, automation: { ...run.automation, duoplus: starting(), power: slow }, advanceOrder: run.advanceOrder, companies: ['alpha'] });
  assert.deepEqual(resumed, [{ order: order.id, status: 'waiting_for_code' }]);
  assert.deepEqual(run.callbacks.map((call) => call.state), ['phone_ready', 'number_sent', 'waiting_for_code']);
  assert.equal('resume_start_at' in (await orderRow(order.id)).automation, false);
  // Another company's order is never taken.
  assert.deepEqual(await runResumes({ db, automation: run.automation, advanceOrder: run.advanceOrder, companies: [] }), []);
});
