// The robot's rules that live in Control's database (20 Dec 2026), on the real WhatsApp control migrations in disposable
// PGlite: what may be cleared, WhatsApp's waits, what was asked for, resumes, one run per order, cancels. Every company,
// number and phone is synthetic; no provider, company or network is contacted.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { BUSY, MAX_RESTARTS, MAX_STEP_RESUMES, RUN_LEASE_SECONDS, STALLED_MINUTES, advance, clearLeftOverIn, runAlone, numberWait, runNoCode, runResumes, runRetries, runSecretAutomation, runStopped, startLineAutomation } from '../lineService/index.mjs';
import { automateNumber, handOver } from '../lineService/automate.mjs';
import { runStep } from '../lineService/runner.mjs';
import { markIn, saveResumeIn, stillWantedIn } from '../lineService/index.mjs';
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

test('re-check of review 17, I4: a wait WhatsApp gave without a length ("try again tomorrow", "at 10:42 PM") still stops a new order or a retry of that number for 24 hours', async () => {
  // Before: only wait_until counted, and such a page keeps only limited_at, so a new order of the number asked again at once.
  const number = '+966551110077';
  await newOrder({ number, state: 'needs_help', queue: 'assisted', automation: { limited_at: inHours(-2) } });
  assert.match(await numberWait(db, { phone_e164: number }) ?? 'none', /^sms_limited_wait_2[12]h_\d+m$/);
  // A wait with its own length wins, also when shorter; a limit older than 24 hours is over.
  const other = '+966551110078';
  await newOrder({ number: other, state: 'needs_help', queue: 'assisted', automation: { limited_at: inHours(-2), wait_until: inHours(1) } });
  assert.match(await numberWait(db, { phone_e164: other }) ?? 'none', /^sms_limited_wait_(0h_[56]\dm|1h_0m)$/);
  const old = '+966551110079';
  await newOrder({ number: old, state: 'needs_help', queue: 'assisted', automation: { limited_at: inHours(-25) } });
  assert.equal(await numberWait(db, { phone_e164: old }), null);
});

test('R1: WhatsApp\'s wait is kept on the order; a new order or a retry of that number stops before any phone action', async () => {
  const order = await newOrder();
  order.automation = { number_confirmed: { number: order.phone_e164, phone: order.phone } };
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

// ---------------------------------------------------------------- R2: a run whose time is up is picked up again

const outOfTime = () => Object.assign(new Error('used its time'), { reason: 'time_budget' });
/** The phone, until this run's time is up after \`operations\` phone operations. */
function timed(device, operations) {
  let left = operations;
  const limited = { ...device };
  for (const name of ['readScreen', 'tap', 'tapAt', 'type', 'openApp', 'back', 'wait']) {
    limited[name] = async (...args) => { if (left <= 0) throw outOfTime(); left -= 1; return device[name](...args); };
  }
  return limited;
}
const afterCode = () => createFakeDevice({ screens: {
  code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'access' } },
  access: { nodes: nodesOf('allow-access'), on: { [`tap:${W}secondary_button`]: 'profile' } },
  profile: { nodes: nodesOf('profile'), on: { 'tap:next_button': 'tools' } },
  tools: { nodes: nodesOf('tools-tab'), on: { 'tap:Chats': 'home' } },
  home: { nodes: nodesOf('home.run6'), on: { [`tap:${W}menuitem_overflow`]: 'menu' } },
  menu: { nodes: nodesOf('menu'), on: { 'tapAt:Linked devices': 'linked' } },
  linked: { nodes: nodesOf('linked-devices.run6'), on: { [`tap:${W}link_device_button`]: 'scanner' } },
  scanner: { nodes: nodesOf('link-scanner.run6'), on: { [`tap:${W}bottom_banner`]: 'pairing' } },
  pairing: { nodes: nodesOf('pairing-entry.run6'), on: { 'type=ABCD1234': 'done' } },
  done: { nodes: nodesOf('linked-devices.run6'), on: {} },
} }, { start: 'code' });
const soon = () => q(`UPDATE public.wa_line_service_orders SET automation = jsonb_set(automation, '{resume,at}', '"2000-01-01T00:00:00Z"') WHERE automation #>> '{resume,at}' IS NOT NULL`);
const robot = (deviceFor, extra = {}) => ({ deviceFor, runOptions: fast, profile: { businessName: 'Test' }, getPairingCode: async () => 'ABCD-1234', liveCheckMs: 0, ...extra });

test('R2: however early each run stops, the next ones finish the line; nothing is typed or told twice', async () => {
  let resumedRuns = 0;
  for (let operations = 6; operations <= 46; operations += 1) {
    await q('UPDATE public.wa_line_service_orders SET phone = NULL'); await q('DELETE FROM public.wa_line_service_events');
    await q('UPDATE public.wa_phones SET line_order_id = NULL'); await q('DELETE FROM public.wa_line_service_orders');
    const order = await newOrder({ state: 'code_checking' });
    const phone = afterCode();
    const side = company();
    const automation = robot(async () => timed(phone, operations));
    let result = await runSecretAutomation({ db, order, action: 'code', secret: '123456', automation, advanceOrder: side.advanceOrder });
    for (let run = 0; run < 12 && result.status === 'resuming'; run += 1) {
      resumedRuns += 1;
      assert.deepEqual(await runResumes({ db, automation, advanceOrder: side.advanceOrder }), [], 'not at once: the stopped run must end first');
      await soon();
      [result] = await runResumes({ db, automation, advanceOrder: side.advanceOrder });
    }
    assert.equal(result.status, 'checking_number', `${operations} operations a run: ${JSON.stringify(result)}`);
    assert.deepEqual(side.callbacks, ['registered', 'linking', 'checking_number'], `${operations} operations a run`);
    assert.deepEqual(await runResumes({ db, automation, advanceOrder: side.advanceOrder }), [], 'each mark is taken once');
    for (const secret of ['123456', 'ABCD1234']) assert.equal(phone.typed.filter((text) => text === secret).length, 1, `${operations}: ${secret}`);
  }
  assert.ok(resumedRuns > 30, `${resumedRuns} resumed runs`);
});

test('R5: the number step stopped at any moment: later runs finish it with one SMS request, and a tap never sent is not called sent', async () => {
  const number = '+966' + nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '').slice(-9);
  for (let operations = 9; operations <= 24; operations += 1) {
    await q('UPDATE public.wa_line_service_orders SET phone = NULL'); await q('DELETE FROM public.wa_line_service_events');
    await q('UPDATE public.wa_phones SET line_order_id = NULL'); await q('DELETE FROM public.wa_line_service_orders');
    const order = await newOrder({ number, automation: { resume: { step: 'enter_number', count: 0, at: inHours(-1) } } });
    const phone = createFakeDevice({ screens: {
      welcome: { nodes: nodesOf('welcome.fresh'), on: { [`tap:${W}eula_accept`]: 'entry' } },
      entry: { nodes: nodesOf('phone-entry.fresh'), on: { [`tap:${W}registration_submit`]: 'check' } },
      check: { nodes: nodesOf('confirm-number'), on: { 'tap:android:id/button1': 'sheet' } }, // it shows what was typed
      sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'offer' } },
      offer: { nodes: nodesOf('sms-send-offer'), on: { [`tap:${W}primary_button`]: 'code' } },
      code: { nodes: nodesOf('code-entry.other-phone'), on: {} },
    } }, { start: 'welcome' });
    const automation = robot(async () => timed(phone, operations), { clearLeftOver: async () => false });
    const side = company();
    let result = null;
    for (let run = 0; run < 12 && (!result || result.status === 'resuming'); run += 1) { [result] = await runResumes({ db, automation, advanceOrder: side.advanceOrder }); await soon(); }
    assert.equal(result.status, 'waiting_for_code', `${operations} operations a run: ${JSON.stringify(result)}`);
    assert.equal(phone.actions.filter((action) => action === `tap:${W}primary_button`).length, 1, `${operations} operations a run`);
    assert.equal((await rowOf(order.id)).automation.sms_requested, 'send');
  }
});

test('R2: a step gets its resumes, then a person; HQ\'s retry gives them again', async () => {
  const order = await newOrder({ state: 'linking' });
  const side = company();
  const never = robot(async () => timed(afterCode(), 0));
  await q(`UPDATE public.wa_line_service_orders SET automation = automation || $2::text::jsonb WHERE id = $1`, [order.id, JSON.stringify({ resume: { step: 'link_device', count: 0, at: inHours(-1) } })]);
  const results = [];
  for (let run = 0; run < MAX_STEP_RESUMES + 1; run += 1) { results.push(...await runResumes({ db, automation: never, advanceOrder: side.advanceOrder })); await soon(); }
  assert.deepEqual(results.map((row) => row.status), [...Array(MAX_STEP_RESUMES).fill('resuming'), 'needs_help']);
  assert.deepEqual(side.callbacks, ['needs_help:automation:link_device:time_budget']);
  assert.deepEqual(await runResumes({ db, automation: never, advanceOrder: side.advanceOrder }), []);
  await q(`UPDATE public.wa_line_service_orders SET automation = automation || $2::text::jsonb WHERE id = $1`, [order.id, JSON.stringify({ retry: { step: 'link_device' }, resume: { step: 'set_profile', count: MAX_STEP_RESUMES, first: inHours(-1) } })]);
  const [retried] = await runRetries({ db, automation: never, advanceOrder: side.advanceOrder });
  assert.deepEqual([retried.status, retried.count], ['resuming', 1]);
  // Changed expectation (13, 21 Dec, review 17 S4). Was: 15 minutes after the first stop a person takes over (16 minutes
  // tested). With 900 s workers one run alone may take 14 minutes, so 15 minutes left about one resume of the four. Now
  // the window is 60 minutes: four runs of up to 14 minutes and their pick-ups fit; after it a person, whatever the count.
  await q(`UPDATE public.wa_line_service_orders SET automation = jsonb_set(automation, '{resume,first}', to_jsonb((now() - interval '61 minutes')::text)) WHERE id = $1`, [order.id]);
  await soon();
  assert.equal((await runResumes({ db, automation: never, advanceOrder: side.advanceOrder }))[0].status, 'needs_help');
});

test('review 17, S4: a step whose first stop for time was 45 minutes ago still gets its next resume (900 s runs)', async () => {
  const order = await newOrder({ state: 'linking' });
  const side = company();
  const never = robot(async () => timed(afterCode(), 0));
  // Two resumes used, the first stop 45 minutes ago: two runs of 14 minutes and their waits.
  await q(`UPDATE public.wa_line_service_orders SET automation = automation || $2::text::jsonb WHERE id = $1`, [order.id, JSON.stringify({ resume: { step: 'link_device', count: 2, first: new Date(Date.now() - 45 * 60_000).toISOString(), at: inHours(-1) } })]);
  const [result] = await runResumes({ db, automation: never, advanceOrder: side.advanceOrder });
  assert.deepEqual([result.status, result.count], ['resuming', 3]);
  assert.deepEqual(side.callbacks, []);
});

test('fix 3: HQ\'s retry does not trust a number that was confirmed before a person took over', async () => {
  const order = await newOrder({ state: 'needs_help', queue: 'assisted' });
  const note = { number: order.phone_e164, phone: order.phone, at: inHours(0) };
  await q('UPDATE public.wa_line_service_orders SET automation = $2::text::jsonb WHERE id = $1', [order.id, JSON.stringify({ number_confirmed: note, help: { step: 'enter_number' }, retry: { step: 'enter_number', reason: 'stuck' } })]);
  const seen = [];
  await runRetries({ db, automation: robot(async () => { seen.push((await rowOf(order.id)).automation.number_confirmed); throw new Error('far enough'); }), advanceOrder: company().advanceOrder });
  assert.deepEqual(seen, [null]);
});

test('R2: a code that was never typed is not called typed; one that was is only looked at', async () => {
  const order = await newOrder({ state: 'code_checking' });
  const side = company();
  // Time is up before the code reaches the phone: the secret is gone with the run, so a person asks for it again.
  const phone = afterCode();
  const result = await runSecretAutomation({ db, order, action: 'code', secret: '123456', automation: robot(async () => timed(phone, 2)), advanceOrder: side.advanceOrder });
  assert.equal(result.help.reason, 'time_budget');
  assert.deepEqual(phone.typed, []);
  assert.equal((await rowOf(order.id)).automation.typed, null);
  // Typed, then out of time: the next run never types, and gives up when WhatsApp does not answer.
  const second = await newOrder({ state: 'code_checking', number: '+966551110011' });
  const silent = createFakeDevice({ screens: { code: { nodes: nodesOf('code-entry.other-phone'), on: {} } } }, { start: 'code' });
  const first = await runSecretAutomation({ db, order: second, action: 'code', secret: '123456', automation: robot(async () => timed(silent, 4)), advanceOrder: side.advanceOrder });
  assert.equal(first.status, 'resuming');
  assert.equal((await rowOf(second.id)).automation.typed.kind, 'code');
  assert.equal(JSON.stringify(await rowOf(second.id)).includes('123456'), false, 'the code itself is never kept');
  await soon();
  const [looked] = await runResumes({ db, automation: robot(async () => silent), advanceOrder: side.advanceOrder });
  assert.equal(looked.help.reason, 'no_answer_from_whatsapp');
  assert.equal(silent.typed.length, 1);
});

test('R2: the gateway is still starting: a later run asks for the pairing code again instead of a person', async () => {
  const order = await newOrder({ state: 'code_checking' });
  const side = company();
  const phone = afterCode();
  let ready = false;
  const automation = robot(async () => phone, { getPairingCode: async () => { if (!ready) throw new Error('409'); return 'ABCD-1234'; } });
  const first = await runSecretAutomation({ db, order, action: 'code', secret: '123456', automation, advanceOrder: side.advanceOrder });
  assert.deepEqual([first.status, first.why], ['resuming', 'pairing_code_unavailable']);
  ready = true;
  await soon();
  assert.equal((await runResumes({ db, automation, advanceOrder: side.advanceOrder }))[0].status, 'checking_number');
  assert.equal(phone.typed.filter((text) => text === 'ABCD1234').length, 1);
});

// ---------------------------------------------------------------- R9: one robot run per order

const holdOf = async (id) => (await rowOf(id)).automation.run ?? null;
const hold = (id, seconds, run = 'other-run') => q(`UPDATE public.wa_line_service_orders SET automation = automation || jsonb_build_object('run', jsonb_build_object('id', $2::text, 'until', (now() + make_interval(secs => $3))::text)) WHERE id = $1`, [id, run, seconds]);
const longAgo = () => q("UPDATE public.wa_line_service_orders SET updated_at = now() - interval '30 minutes'");

test('R9: a second run waits for the first, or is told it is busy; a killed run\'s hold ends by itself', async () => {
  const order = await newOrder({ automation: { keep: 1 } });
  await longAgo();
  const before = (await rowOf(order.id)).updated_at;
  const steps = [];
  let end;
  let began;
  const started = new Promise((resolve) => { began = resolve; });
  const first = runAlone({ db, order: { ...order } }, async () => { steps.push('first starts'); began(); await new Promise((resolve) => { end = resolve; }); await markIn(db)(order, { left: 'by the first' }); steps.push('first ends'); return 1; });
  await started;
  assert.equal(await runAlone({ db, order: { ...order } }, async () => steps.push('must not run')), BUSY);
  const late = { ...order };
  const second = runAlone({ db, order: late, waitMs: 60_000, sleep: async () => { if (end) { end(); end = null; } await new Promise((resolve) => { setImmediate(resolve); }); } }, async () => { steps.push('second runs'); return 2; });
  assert.deepEqual(await Promise.all([first, second]), [1, 2]);
  assert.deepEqual(steps, ['first starts', 'first ends', 'second runs']);
  assert.equal(late.automation.left, 'by the first', 'the second run knows what the first left on the order');
  // Given back after the run, also when it failed; the order's own time is left alone.
  assert.equal(await holdOf(order.id), null);
  await assert.rejects(runAlone({ db, order: { ...order } }, async () => { throw new Error('failed'); }), /failed/);
  assert.equal(await holdOf(order.id), null);
  assert.equal((await rowOf(order.id)).automation.keep, 1);
  assert.deepEqual((await rowOf(order.id)).updated_at, before);
  // Killed: nobody gives it back, but it runs out.
  await hold(order.id, -1);
  assert.equal(await runAlone({ db, order: { ...order } }, async () => 3), 3);
  // A timer's own hold counts for it, and not once another run took the order.
  await hold(order.id, 30, 'mine');
  assert.equal(await runAlone({ db, order: { ...order }, id: 'mine' }, async () => 4), 4);
  await hold(order.id, 30);
  assert.equal(await runAlone({ db, order: { ...order }, id: 'mine' }, async () => 5), BUSY);
  assert.equal((await holdOf(order.id)).id, 'other-run', 'another run\'s hold is never given back');
});

test('review 17, M1: a run whose predecessor ends between its two looks still takes the hold before it works', async () => {
  const order = await newOrder({});
  await hold(order.id, 30);
  // The run before ends just after this run's UPDATE found the order held, before its SELECT looks again.
  let freed = false;
  const racing = { ...db, query: async (text, params) => {
    const answer = await db.query(text, params);
    if (!freed && /^\s*UPDATE/.test(text) && answer.rows.length === 0) {
      freed = true;
      await q("UPDATE public.wa_line_service_orders SET automation = automation - 'run' WHERE id = $1", [order.id]);
    }
    return answer;
  } };
  let inside = null;
  const result = await runAlone({ db: racing, order: { ...order }, waitMs: 60_000, sleep: async () => {} }, async () => { inside = await holdOf(order.id); return 'ran'; });
  assert.deepEqual([result, freed], ['ran', true]);
  assert.ok(inside?.id, 'the run held the order while it worked');
  assert.equal(await holdOf(order.id), null);
});

test('R9: a living run says again every 20 s that it holds the order, and stops saying so at its end', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const renewals = [];
  const fake = { query: async (text) => { if (/WHERE id = \$1 AND automation #>> '\{run,id\}' = \$2/.test(text) && /make_interval/.test(text)) renewals.push(1); return { rows: [{ automation: {} }] }; } };
  let end;
  const run = runAlone({ db: fake, order: { id: 'x' } }, () => new Promise((resolve) => { end = resolve; }));
  const turn = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
  await turn();
  for (let seconds = 20; seconds <= 100; seconds += 20) { t.mock.timers.tick(20_000); await turn(); assert.equal(renewals.length, seconds / 20); }
  assert.ok(RUN_LEASE_SECONDS >= 60, 'two renewals may fail');
  end('done');
  assert.equal(await run, 'done');
  t.mock.timers.tick(200_000); await turn();
  assert.equal(renewals.length, 5);
});

test('R9: the timers leave an order alone while a run holds it, and hold it themselves from the first moment', async () => {
  const silent = await newOrder({ state: 'waiting_for_code', number: '+966551110021' });
  const stopped = await newOrder({ state: 'linking', number: '+966551110022', automation: { resume: { step: 'link_device', count: 1, at: inHours(-1) } } });
  for (const order of [silent, stopped]) await hold(order.id, 30);
  await longAgo();
  const holds = [];
  const automation = { callFallback: true, deviceFor: async (order) => { holds.push((await holdOf(order.id))?.id); throw new Error('off'); } };
  const timers = async () => [...await runNoCode({ db, automation, advanceOrder: company().advanceOrder }), ...await runResumes({ db, automation, advanceOrder: company().advanceOrder })].map((row) => row.order);
  assert.deepEqual(await timers(), []);
  for (const order of [silent, stopped]) await hold(order.id, -1);
  assert.deepEqual(await timers(), [silent.id, stopped.id]);
  assert.deepEqual(holds.map((id) => typeof id === 'string' && id !== 'other-run'), [true, true]);
});

/** The code screen, the method sheet behind "Didn't receive code?", and back. */
const codeAndSheet = () => createFakeDevice({ screens: {
  code: { nodes: nodesOf('code-entry.other-phone'), on: { [`tap:${W}fallback_methods_entry_button`]: 'sheet', 'type=123456': 'pin' } },
  sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'called', back: 'code' } },
  called: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'pin' } },
  pin: { nodes: [{ text: 'Two-step verification' }, { text: 'Enter your 6-digit PIN' }, { resourceId: `${W}verify_pin_input` }], on: {} },
} }, { start: 'code' });

test('R9: the customer types the code while the voice-call run works: that run stops at once, the code is typed once, nobody is called', async () => {
  let beforeCall = 0;
  // Every operation of the voice run, the last one too (take-out pass 20 Dec: up to the 6th only, the gap between the
  // run's last check and its end was never met, and the check after the voice step survived its removal).
  let runs = 0;
  for (let at = 1; ; at += 1) {
    await q('UPDATE public.wa_line_service_orders SET phone = NULL'); await q('UPDATE public.wa_phones SET line_order_id = NULL');
    await q('DELETE FROM public.wa_line_service_events'); await q('DELETE FROM public.wa_line_service_orders');
    const order = await newOrder({ state: 'waiting_for_code' });
    await longAgo();
    const phone = codeAndSheet();
    const side = company();
    let operation = 0;
    let codeRun = null;
    let after = 0;
    // Each phone operation of the voice run; before number `at` happens, the customer's code arrives.
    const watched = { ...phone };
    for (const name of ['readScreen', 'tap', 'wait', 'back', 'type']) {
      watched[name] = async (...args) => {
        operation += 1;
        if (codeRun && ['tap', 'back', 'type'].includes(name)) after += 1;
        if (operation === at) {
          await q("UPDATE public.wa_line_service_orders SET state = 'code_checking' WHERE id = $1", [order.id]);
          codeRun = runSecretAutomation({ db, order: await rowOf(order.id), action: 'code', secret: '123456', automation: robot(async () => phone, { sleep: async () => new Promise((resolve) => { setImmediate(resolve); }) }), advanceOrder: side.advanceOrder });
        }
        assert.equal(phone.typed.length, 0, 'the code waits until the voice run is over');
        return phone[name](...args);
      };
    }
    const [voice] = await runNoCode({ db, automation: robot(async () => watched, { callFallback: true }), advanceOrder: side.advanceOrder });
    if (!codeRun) { assert.ok(at > 6, `operation ${at} happened`); break; }
    runs += 1;
    const typed = await codeRun;
    assert.equal(voice.status, 'superseded', `operation ${at}: ${JSON.stringify(voice)}`);
    assert.equal(typed.status, 'pin_needed', `operation ${at}: ${JSON.stringify(typed)}`);
    assert.equal(after, 0, `operation ${at}: the voice run does nothing more on the phone`);
    assert.deepEqual(phone.typed, ['123456']);
    assert.deepEqual(side.callbacks, ['pin_needed'], `operation ${at}`);
    if (!phone.actions.includes(`tap:${W}continue_button`)) beforeCall += 1;
  }
  assert.ok(beforeCall >= 4, `${beforeCall} runs stopped before the call was asked for`);
  assert.ok(runs > 6, `${runs} operations`);
});

test('R9: the voice-call run fails just when the code came: no person is called for it', async () => {
  const order = await newOrder({ state: 'waiting_for_code' });
  await longAgo();
  const side = company();
  const phone = { ...codeAndSheet(), readScreen: async () => { await q("UPDATE public.wa_line_service_orders SET state = 'code_checking' WHERE id = $1", [order.id]); throw Object.assign(new Error('x'), { reason: 'unauthorized' }); } };
  const [voice] = await runNoCode({ db, automation: robot(async () => phone, { callFallback: true }), advanceOrder: side.advanceOrder });
  assert.equal(voice.status, 'superseded');
  assert.deepEqual(side.callbacks, []);
  // The company refuses the voice call's callback because the order moved on.
  const other = await newOrder({ state: 'waiting_for_code', number: '+966551110023' });
  await longAgo();
  const refused = async () => { await q("UPDATE public.wa_line_service_orders SET state = 'code_checking' WHERE id = $1", [other.id]); throw Object.assign(new Error('409'), { status: 409 }); };
  const [late] = await runNoCode({ db, automation: robot(async () => codeAndSheet(), { callFallback: true }), advanceOrder: refused });
  assert.deepEqual([late.order, late.status], [other.id, 'superseded']);
  // The same, but the company's answer is lost (it counts as unreachable): the order moved on, so no later run is
  // planned for it (take-out pass 20 Dec: removing that check survived; the hand-over's own check came too late).
  const lost = await newOrder({ state: 'waiting_for_code', number: '+966551110027' });
  await longAgo();
  const unreachable = async () => { await q("UPDATE public.wa_line_service_orders SET state = 'code_checking' WHERE id = $1", [lost.id]); throw Object.assign(new Error('503'), { status: 503, companyDown: true }); };
  const [gone] = await runNoCode({ db, automation: robot(async () => codeAndSheet(), { callFallback: true }), advanceOrder: unreachable });
  assert.deepEqual([gone.order, gone.status, (await rowOf(lost.id)).automation.resume], [lost.id, 'superseded', undefined]);
  // Out of time just when the code came: nothing is left for a later run to pick up beside the code's own run.
  const third = await newOrder({ state: 'waiting_for_code', number: '+966551110025' });
  await longAgo();
  const spent = { ...codeAndSheet(), readScreen: async () => { await q("UPDATE public.wa_line_service_orders SET state = 'code_checking' WHERE id = $1", [third.id]); throw outOfTime(); } };
  const [over] = await runNoCode({ db, automation: robot(async () => spent, { callFallback: true }), advanceOrder: side.advanceOrder });
  assert.deepEqual([over.order, over.status, (await rowOf(third.id)).automation.resume], [third.id, 'superseded', undefined]);
});

test('R9: a voice-call run out of time goes on with the voice call, never an SMS, and not at all once the code came', async () => {
  for (const [name, state, want] of [['still waiting', 'waiting_for_code', 'waiting_for_code'], ['the code came', 'code_checking', null], ['already linking', 'linking', null]]) {
    await q('UPDATE public.wa_line_service_orders SET phone = NULL'); await q('UPDATE public.wa_phones SET line_order_id = NULL'); await q('DELETE FROM public.wa_line_service_orders WHERE true');
    const order = await newOrder({ state: 'waiting_for_code' });
    await longAgo();
    const phone = codeAndSheet();
    const automation = robot(async () => timed(phone, 2), { callFallback: true });
    const side = company();
    const [first] = await runNoCode({ db, automation, advanceOrder: side.advanceOrder });
    assert.deepEqual([first.status, first.step], ['resuming', 'resend_code'], name);
    await soon();
    await q('UPDATE public.wa_line_service_orders SET state = $2 WHERE id = $1', [order.id, state]);
    const [next] = await runResumes({ db, automation: robot(async () => phone, { callFallback: true }), advanceOrder: side.advanceOrder });
    assert.equal(next?.status ?? null, want, name);
    assert.equal(phone.actions.includes('tap:Voice call'), want !== null, name);
    assert.equal(phone.actions.includes('tap:Receive SMS'), false, name);
  }
});

test('R9: a typed code takes the old mark of a stopped run away', async () => {
  const order = await newOrder({ state: 'code_checking', automation: { resume: { step: 'resend_code', count: 1, at: inHours(-1) } } });
  await runSecretAutomation({ db, order, action: 'code', secret: '123456', automation: robot(async () => codeAndSheet()), advanceOrder: company().advanceOrder });
  assert.equal((await rowOf(order.id)).automation.resume, null);
});

test('R9: a run that lost its hold to another one stops before its next action', async () => {
  const order = await newOrder({ state: 'code_checking' });
  const phone = afterCode();
  const side = company();
  let reads = 0;
  const losing = { ...phone, readScreen: async () => { reads += 1; if (reads === 3) await hold(order.id, 30); return phone.readScreen(); } };
  const result = await runSecretAutomation({ db, order, action: 'code', secret: '123456', automation: robot(async () => losing), advanceOrder: side.advanceOrder });
  assert.equal(result.status, 'superseded');
  assert.equal(reads, 3);
  assert.equal((await holdOf(order.id)).id, 'other-run');
});

test('R9: another run never ends: the code and the retry go to a person, the phone is not touched', async () => {
  const order = await newOrder({ state: 'code_checking' });
  await hold(order.id, 600);
  const side = company();
  const automation = { deviceFor: async () => { throw new Error('must not'); }, runOptions: fast, deadline: Date.now() };
  const result = await runSecretAutomation({ db, order, action: 'code', secret: '123456', automation, advanceOrder: side.advanceOrder });
  assert.deepEqual([result.status, result.help.reason], ['needs_help', 'robot_busy']);
  assert.deepEqual(side.callbacks, ['needs_help:automation:type_code:robot_busy']);
  const fresh = await newOrder({ state: 'ordered', number: '+966551110024' });
  await hold(fresh.id, 600);
  assert.deepEqual(await startLineAutomation({ db, order: fresh, automation, advanceOrder: side.advanceOrder, duoplus: {} }), { status: 'busy' });
});

test('R9: the method sheet left open by the voice-call run is closed with Back, once', async () => {
  const stuck = createFakeDevice({ screens: { sheet: { nodes: nodesOf('verify-method'), on: {} } } }, { start: 'sheet' });
  const result = await runStep(stuck, 'type_code', { code: '123456' }, fast);
  assert.deepEqual([result.reason, stuck.actions.filter((entry) => entry === 'back').length, stuck.typed.length], ['not_on_code_screen', 1, 0]);
});

// ---------------------------------------------------------------- R8: a cancelled order

const SENDS = (entry) => entry === `tap:${W}primary_button` || entry === `tap:${W}continue_button`;
/** From the first start to the profile, with the customer's code typed as soon as it is waited for. */
const wholeOrder = () => createFakeDevice({ screens: {
  welcome: { nodes: nodesOf('welcome.fresh'), on: { [`tap:${W}eula_accept`]: 'entry' } },
  entry: { nodes: nodesOf('phone-entry.fresh'), on: { [`tap:${W}registration_submit`]: 'check' } },
  check: { nodes: nodesOf('confirm-number'), on: { 'tap:android:id/button1': 'sheet' } }, // it shows what was typed
  sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'offer' } },
  offer: { nodes: nodesOf('sms-send-offer'), on: { [`tap:${W}primary_button`]: 'code' } },
  code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'tools' } },
  tools: { nodes: nodesOf('tools-tab'), on: { 'tap:Chats': 'home' } },
  home: { nodes: nodesOf('home.run6'), on: { [`tap:${W}menuitem_overflow`]: 'menu' } },
  menu: { nodes: nodesOf('menu'), on: { 'tapAt:Linked devices': 'linked' } },
  linked: { nodes: nodesOf('linked-devices.run6'), on: { [`tap:${W}link_device_button`]: 'scanner' } },
  scanner: { nodes: nodesOf('link-scanner.run6'), on: { [`tap:${W}bottom_banner`]: 'pairing' } },
  pairing: { nodes: nodesOf('pairing-entry.run6'), on: { 'type=ABCD1234': 'done' } },
  done: { nodes: nodesOf('linked-devices.run6'), on: {} },
} }, { start: 'welcome' });

test('R8: an order cancelled at any moment: nothing more on the phone, nobody is called, the order stays cancelled', async () => {
  const number = '+966' + nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '').slice(-9);
  const seen = new Set();
  // `known`: Control has the cancel at once. Otherwise only the company knows: then nothing is sent or typed any more.
  for (const known of [true, false]) {
    for (let at = 1; ; at += 1) {
      await q('UPDATE public.wa_line_service_orders SET phone = NULL'); await q('UPDATE public.wa_phones SET line_order_id = NULL');
      await q('DELETE FROM public.wa_line_service_events'); await q('DELETE FROM public.wa_line_service_orders');
      const order = await newOrder({ number });
      const phone = wholeOrder();
      let operation = 0; let cancelled = false; const late = [];
      const watched = { ...phone };
      for (const name of ['readScreen', 'tap', 'tapAt', 'type', 'openApp', 'wait']) {
        watched[name] = async (...args) => {
          operation += 1;
          if (cancelled && name !== 'readScreen' && name !== 'wait') late.push(name === 'tap' || name === 'tapAt' ? `tap:${args[0].resourceId ?? args[0].text}` : `${name}:${args[0]}`);
          const answer = await phone[name](...args);
          if (operation === at) { cancelled = true; seen.add(phone.screen); if (known) await q("UPDATE public.wa_line_service_orders SET state = 'cancelled', queue = 'closed' WHERE id = $1", [order.id]); }
          return answer;
        };
      }
      const side = company();
      const advanceOrder = async (o, state, detail) => {
        if (cancelled) { side.callbacks.push(`refused ${state}`); throw Object.assign(new Error('409'), { status: 409 }); }
        return side.advanceOrder(o, state, detail);
      };
      const automation = robot(async () => watched, { clearLeftOver: async () => false, companyState: async () => (cancelled ? 'cancelled' : 'open') });
      await q(`UPDATE public.wa_line_service_orders SET automation = automation || $2::text::jsonb WHERE id = $1`, [order.id, JSON.stringify({ resume: { step: 'enter_number', count: 0, at: inHours(-1) } })]);
      let [result] = await runResumes({ db, automation, advanceOrder });
      if (result.status === 'waiting_for_code' && !cancelled) result = await runSecretAutomation({ db, order: await rowOf(order.id), action: 'code', secret: '123456', automation, advanceOrder });
      if (!cancelled) { assert.ok(at > 30, `${at} moments`); break; }
      const label = `${known ? 'known' : 'not known yet'}, after operation ${at} (${phone.screen})`;
      assert.equal(result.status, 'cancelled', `${label}: ${JSON.stringify(result)}`);
      assert.equal((await rowOf(order.id)).state, 'cancelled', label);
      assert.equal((await rowOf(order.id)).queue, 'closed', label);
      assert.equal(side.callbacks.some((entry) => entry.includes('needs_help')), false, `${label}: nobody is called`);
      // Only a run that had just reached its goal may still say so (and is refused): one that stopped says nothing.
      if (!['code', 'tools', 'done'].includes(phone.screen)) assert.deepEqual(side.callbacks.filter((entry) => entry.startsWith('refused')), [], label);
      if (known) assert.deepEqual(late, [], label);
      else assert.deepEqual(late.filter((entry) => SENDS(entry) || /^type:(123456|ABCD1234)/.test(entry)), [], label);
    }
  }
  assert.ok(seen.size >= 10, [...seen].join());
});

test('R8: a late callback does not open a closed order again; the company\'s cancel closes Control\'s row', async () => {
  const send = (order, state) => advance(order, state, {}, { db, resolveSecret: async () => 'synthetic-key', fetchImpl: async () => Response.json({ ok: true }) });
  for (const closed of ['cancelled', 'number_banned', 'live']) {
    const order = await newOrder({ number: '+966551110031', state: closed, queue: 'closed' });
    await send(order, 'linking');
    assert.deepEqual([(await rowOf(order.id)).state, (await rowOf(order.id)).queue], [closed, 'closed']);
  }
  const open = await newOrder({ number: '+966551110032', state: 'registered' });
  await send(open, 'linking');
  assert.equal((await rowOf(open.id)).state, 'linking');
  await send(open, 'number_banned');
  assert.deepEqual([(await rowOf(open.id)).state, (await rowOf(open.id)).queue], ['number_banned', 'closed']);
});

test('R8: cancelled before the robot begins: no phone is taken; a company that does not answer stops nothing', async () => {
  for (const [state, there, want] of [['cancelled', 'cancelled', 'cancelled'], ['ordered', 'cancelled', 'cancelled'], ['ordered', null, 'needs_help'], ['ordered', 'ordered', 'needs_help']]) {
    const order = await newOrder({ phone: false, state, number: '+966551110033' });
    const automation = { deviceFor: async () => { throw new Error('must not'); }, runOptions: fast, companyState: async () => { if (there === null) throw new Error('no answer'); return there; } };
    const result = await startLineAutomation({ db, order, automation, advanceOrder: company().advanceOrder, duoplus: {} });
    assert.equal(result.status, want, `${state}, company ${there}`);
    assert.equal((await rowOf(order.id)).state, want);
  }
  const [event] = await q("SELECT count(*)::integer AS n FROM public.wa_line_service_events WHERE kind = 'company_closed' AND state = 'cancelled'");
  assert.equal(event.n, 1);
  // With a phone in stock: it stays there.
  const [stock] = await q("INSERT INTO public.wa_phones(duoplus_id, state, power_status) VALUES ('SYN-STOCK', 'stock', 'on') RETURNING id");
  const last = await newOrder({ phone: false, state: 'ordered', number: '+966551110034' });
  const gone = { deviceFor: async () => { throw new Error('must not'); }, runOptions: fast, companyState: async () => 'cancelled' };
  assert.deepEqual(await startLineAutomation({ db, order: last, automation: gone, advanceOrder: company().advanceOrder, duoplus: {} }), { status: 'cancelled' });
  assert.deepEqual([(await q('SELECT state, line_order_id FROM public.wa_phones WHERE id = $1', [stock.id]))[0], (await rowOf(last.id)).phone], [{ state: 'stock', line_order_id: null }, null]);
  // Every hand-over asks first, wherever it comes from.
  const told = [];
  assert.deepEqual(await handOver({ order: { id: 'x' }, step: 'power_on', result: {}, saveHelp: async () => told.push(1), advanceOrder: async () => told.push(2), stillWanted: async () => 'cancelled' }), { status: 'cancelled' });
  assert.deepEqual(told, []);
});

// ---------------------------------------------------------------- R3: a run that was killed

const freshTables = async () => {
  await q('UPDATE public.wa_line_service_orders SET phone = NULL'); await q('UPDATE public.wa_phones SET line_order_id = NULL');
  await q('DELETE FROM public.wa_line_service_events'); await q('DELETE FROM public.wa_line_service_orders');
};
const holdRanOut = () => q(`UPDATE public.wa_line_service_orders SET automation = jsonb_set(automation, '{run,until}', '"2000-01-01T00:00:00Z"') WHERE automation ? 'run'`);
const adbClient = (log) => ({ openAdb: async () => { log.on = true; }, closeAdb: async () => { log.on = false; } });

test('R3: the server is killed at any phone action: the next run finishes the line, one SMS, each secret typed once, ADB closed', async () => {
  const number = '+966' + nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '').slice(-9);
  let people = 0; let kills = 0;
  for (const happened of [true, false]) {
    for (let at = 1; ; at += 1) {
      await freshTables();
      const order = await newOrder({ number, automation: { resume: { step: 'enter_number', count: 0, at: inHours(-1) } } });
      const phone = wholeOrder();
      const adb = { on: false };
      let operation = 0; let died = null;
      const death = new Promise((resolve) => { died = resolve; });
      const mortal = { ...phone };
      for (const name of ['readScreen', 'tap', 'tapAt', 'type', 'openApp', 'wait']) {
        mortal[name] = async (...args) => {
          operation += 1;
          if (operation === at) { if (happened) await phone[name](...args); died('killed'); return new Promise(() => {}); }
          return phone[name](...args);
        };
      }
      const side = company();
      const automation = robot(async () => mortal, { clearLeftOver: async () => false, duoplus: adbClient(adb), adbSleep: async () => {} });
      const label = `operation ${at}, ${happened ? 'it happened' : 'it did not happen'}`;
      const run = (work) => Promise.race([work(), death]);
      let result = await run(() => runResumes({ db, automation, advanceOrder: side.advanceOrder }));
      const code = async () => runSecretAutomation({ db, order: await rowOf(order.id), action: 'code', secret: '123456', automation, advanceOrder: side.advanceOrder });
      const typeCode = async () => { await q("UPDATE public.wa_line_service_orders SET state = 'code_checking' WHERE id = $1", [order.id]); return run(code); };
      if (result !== 'killed') result = await typeCode();
      if (result !== 'killed') { assert.equal(result.status, 'checking_number'); break; }
      kills += 1;
      assert.deepEqual(await runStopped({ db, automation, advanceOrder: side.advanceOrder }), [], `${label}: not while the hold still runs`);
      await holdRanOut();
      const [next] = await runStopped({ db, automation, advanceOrder: side.advanceOrder });
      assert.equal(next.stopped, true, label);
      assert.equal(adb.on, false, `${label}: ADB closed`);
      let last = next;
      if (next.status === 'waiting_for_code') last = await code(await q("UPDATE public.wa_line_service_orders SET state = 'code_checking' WHERE id = $1", [order.id]));
      const typed = (text) => phone.typed.filter((entry) => entry === text).length;
      if (last.status === 'needs_help') {
        // A person only where the robot cannot know: the request or the secret may or may not have gone out.
        people += 1;
        assert.equal(happened && phone.screen !== 'code', false, `${label}: ${JSON.stringify(last)}`);
        assert.ok(typed('123456') <= 1 && typed('ABCD1234') <= 1, label);
      } else {
        assert.equal(last.status, 'checking_number', `${label}: ${JSON.stringify(last)}`);
        assert.deepEqual([typed('123456'), typed('ABCD1234')], [1, 1], label);
      }
      assert.ok(phone.actions.filter((entry) => entry === `tap:${W}primary_button`).length <= 1, `${label}: one SMS`);
      assert.deepEqual(await runStopped({ db, automation, advanceOrder: side.advanceOrder }), [], `${label}: taken once`);
    }
  }
  assert.ok(kills > 60 && people < 12, `${kills} kills, ${people} went to a person`);
});

const expiring = (sheet = 'verify-method') => createFakeDevice({ screens: {
  code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=111111': 'expired' } },
  expired: { nodes: [{ text: 'This code has expired' }, { resourceId: `${W}fallback_methods_entry_button`, text: "Didn't receive code?" }], on: { [`tap:${W}fallback_methods_entry_button`]: 'sheet' } },
  sheet: { nodes: nodesOf(sheet), on: { [`tap:${W}continue_button`]: 'offer' } },
  offer: { nodes: nodesOf('sms-send-offer'), on: { [`tap:${W}primary_button`]: 'new' } },
  new: { nodes: nodesOf('code-entry.other-phone'), on: {} },
} }, { start: 'code' });
const sent = (phone) => phone.actions.filter((entry) => entry === `tap:${W}primary_button`).length;

test('R15: the resend out of time or its server killed at any moment: later runs finish it with one new SMS', async () => {
  // An earlier resend of this order (a person asked for a retry since) does not count for this one.
  const before = { sms_requested: 'send', sms_requested_at: inHours(-1), resend_requested: 'send' };
  let resumed = 0;
  for (let operations = 5; operations <= 14; operations += 1) {
    await freshTables();
    const order = await newOrder({ state: 'code_checking', automation: before });
    const phone = expiring(); const side = company();
    const automation = robot(async () => timed(phone, operations));
    let result = await runSecretAutomation({ db, order, action: 'code', secret: '111111', automation, advanceOrder: side.advanceOrder });
    for (let run = 0; run < 12 && result.status === 'resuming'; run += 1) { resumed += 1; await soon(); [result] = await runResumes({ db, automation, advanceOrder: side.advanceOrder }); }
    assert.deepEqual([result.status, sent(phone), side.callbacks.join()], ['waiting_for_code', 1, 'code_expired:code_expired,waiting_for_code'], `${operations} operations a run: ${JSON.stringify(result)}`);
    const note = (await rowOf(order.id)).automation;
    assert.deepEqual([note.resend_requested, note.sms_requested_at], ['send', before.sms_requested_at], 'the first SMS keeps its own note');
  }
  assert.ok(resumed >= 8, `${resumed} resumed runs`);

  let people = 0; let kills = 0;
  for (const happened of [true, false]) {
    for (let at = 1; ; at += 1) {
      await freshTables();
      const order = await newOrder({ state: 'code_checking', automation: before });
      const phone = expiring(); const side = company();
      let operation = 0; let died = null;
      const death = new Promise((resolve) => { died = resolve; });
      const mortal = { ...phone };
      for (const name of ['readScreen', 'tap', 'type', 'wait']) {
        mortal[name] = async (...args) => {
          operation += 1;
          if (operation === at) { if (happened) await phone[name](...args); died('killed'); return new Promise(() => {}); }
          return phone[name](...args);
        };
      }
      const automation = robot(async () => mortal, { duoplus: adbClient({}), adbSleep: async () => {} });
      const first = await Promise.race([runSecretAutomation({ db, order, action: 'code', secret: '111111', automation, advanceOrder: side.advanceOrder }), death]);
      if (first !== 'killed') { assert.equal(first.status, 'waiting_for_code'); break; }
      kills += 1;
      const label = `operation ${at}, ${happened ? 'it happened' : 'it did not happen'}, phone on ${phone.screen}`;
      await holdRanOut();
      const [next] = await runStopped({ db, automation, advanceOrder: side.advanceOrder });
      assert.ok(sent(phone) <= 1, `${label}: one new SMS`);
      assert.ok(phone.typed.length <= 1, label);
      if (next.status === 'needs_help') people += 1; else assert.deepEqual([next.status, sent(phone)], ['waiting_for_code', 1], `${label}: ${JSON.stringify(next)}`);
    }
  }
  // A person only where nobody knows: the code not typed yet, or the request or the code noted and the phone unchanged.
  assert.ok(kills >= 24 && people <= 10, `${kills} kills, ${people} went to a person`);
  // SMS has to wait, so the new code comes by the voice call: a later run of this resend knows that too.
  await freshTables();
  const order = await newOrder({ state: 'code_checking', automation: before });
  const called = await runSecretAutomation({ db, order, action: 'code', secret: '111111', automation: robot(async () => expiring('verify-method.sms-used'), { callFallback: true }), advanceOrder: company().advanceOrder });
  const { resend_requested: kind, voice_requested_at: at } = (await rowOf(order.id)).automation;
  assert.deepEqual([called.status, kind, typeof at], ['waiting_for_code', 'voice', 'string']);
});

test('R3: an order that stands still is found after 8 minutes, one that waits for the customer or for a later run is not', async () => {
  const found = async (extra, minutes = STALLED_MINUTES + 1) => {
    await freshTables();
    const order = await newOrder(extra);
    await q('UPDATE public.wa_line_service_orders SET updated_at = now() - make_interval(mins => $2) WHERE id = $1', [order.id, minutes]);
    const told = company();
    const automation = { deviceFor: async () => { throw new Error('off'); }, runOptions: fast, duoplus: adbClient({}), adbSleep: async () => {} };
    const [result] = await runStopped({ db, automation, advanceOrder: told.advanceOrder, companies: extra.companies });
    return result ? told.callbacks.join() || result.status : null;
  };
  for (const state of ['phone_ready', 'number_sent', 'registered', 'linking', 'code_expired']) assert.match(await found({ state }), /^needs_help:automation:.*:phone_unreachable$/, state);
  assert.equal(await found({ state: 'registered' }, STALLED_MINUTES - 1), null);
  assert.equal(await found({ state: 'code_checking' }), 'needs_help:automation:type_code:robot_stopped');
  assert.equal(await found({ state: 'checking_number' }), 'needs_help:automation:link_device:gateway_not_live');
  assert.equal(await found({ state: 'wrong_code' }), 'waiting_for_code');
  for (const state of ['waiting_for_code', 'pin_needed', 'needs_help', 'live', 'cancelled']) assert.equal(await found({ state }), null, state);
  assert.equal(await found({ state: 'linking', queue: 'assisted' }), null, 'a person works on it');
  assert.equal(await found({ state: 'linking', companies: ['other'] }), null);
  assert.equal(await found({ state: 'linking', companies: [] }), null);
  assert.equal(await found({ state: 'linking', automation: { resume: { step: 'link_device', at: inHours(0) } } }), null, 'runResumes takes it');
  assert.notEqual(await found({ state: 'linking', automation: { resume: { step: 'resend_code', at: inHours(-1) } } }), null, 'an old mark nobody takes does not hide it');
  // Five times, then a person.
  assert.equal(await found({ state: 'linking', automation: { restarts: MAX_RESTARTS } }), 'needs_help:automation:link_device:robot_stopped');
});

test('fix 8: a run that holds the order no more stops, also when nobody holds it now; a database that cannot be read does not answer for the company', async () => {
  await freshTables();
  const order = await newOrder({ state: 'phone_ready' });
  const wanted = stillWantedIn(db, { companyState: async () => 'phone_ready' });
  await hold(order.id, 30);
  assert.equal(await wanted({ ...order, robot_run: 'other-run' }), null, 'its own hold');
  assert.equal(await wanted({ ...order, robot_run: 'mine' }), 'superseded', 'another run holds it');
  await q("UPDATE public.wa_line_service_orders SET automation = automation - 'run' WHERE id = $1", [order.id]);
  for (const how of [{}, { ask: true }]) assert.equal(await wanted({ ...order, robot_run: 'mine' }, how), 'superseded', 'the hold was taken away');
  assert.equal(await wanted(order), null, 'work outside a run (a person\'s step) holds nothing');

  const broken = { query: async () => { throw new Error('connection lost'); } };
  const asked = []; const told = []; let silent = 0;
  const how = { ask: true, silent: () => { silent += 1; }, states: (found) => { told.push(found); } };
  const ask = (state) => stillWantedIn(broken, { companyState: async () => { asked.push(1); if (state instanceof Error) throw state; return state; } })(order, how);
  assert.equal(await ask('cancelled'), 'cancelled', 'the company\'s cancel counts without our own row');
  assert.equal(await ask('phone_ready'), null);
  assert.deepEqual([asked.length, silent, told], [2, 0, [{ control: null, company: 'cancelled' }, { control: null, company: 'phone_ready' }]]);
  assert.equal(await ask(new TypeError('fetch failed')), null);
  assert.equal(silent, 1, 'nobody answered');
  assert.equal(await stillWantedIn(broken)(order, how), null);
  assert.equal(silent, 2, 'nobody could be asked');
  assert.equal(await stillWantedIn(broken)({ ...order, robot_run: 'mine' }), null, 'a database that cannot be read does not say that the hold is gone');
  assert.equal(await stillWantedIn(broken, { companyState: async () => { throw new Error('not asked'); } })(order), null);
});

test('20 Dec: a company that does not answer "still wanted?" is told apart from one that says go on', async () => {
  await freshTables();
  const order = await newOrder({ state: 'phone_ready' });
  for (const [companyState, want] of [[async () => { throw new TypeError('fetch failed'); }, 1], [async () => 'phone_ready', 0]]) {
    let silent = 0;
    assert.equal(await stillWantedIn(db, { companyState })(order, { ask: true, silent: () => { silent += 1; } }), null);
    assert.equal(silent, want);
  }
});

test('20 Dec: the connection is still down when a later run starts: a run after that goes on, five runs at most, then a person', async () => {
  const down = new TypeError('fetch failed');
  for (const [error, extra, want] of [
    [down, { state: 'linking' }, 5], [Object.assign(new Error('busy'), { code: 503 }), { state: 'registered' }, 5], [new Error('DuoPlus is temporarily unavailable'), { state: 'phone_ready' }, 5],
    [new Error('DuoPlus HTTP request failed (502)'), { state: 'linking' }, 5], [down, { state: 'code_checking', automation: { typed: { kind: 'code' } } }, 5],
    [new Error('phone not listed'), { state: 'linking' }, 1], [Object.assign(new Error('no'), { code: 403 }), { state: 'linking' }, 1], [down, { state: 'code_checking' }, 1],
  ]) {
    await freshTables();
    const step = { linking: 'link_device', registered: 'set_profile', phone_ready: 'enter_number', code_checking: 'type_code' }[extra.state];
    const order = await newOrder({ ...extra, automation: { ...extra.automation, resume: { step, at: inHours(-1), first: new Date().toISOString(), count: 0, state: extra.state } } });
    const side = company();
    const automation = robot(async () => { throw error; }, { companyState: async () => extra.state, duoplus: adbClient({}), adbSleep: async () => {} });
    let runs = 0; let result;
    do {
      await q(`UPDATE public.wa_line_service_orders SET automation = jsonb_set(automation, '{resume,at}', to_jsonb((now() - interval '1 minute')::text)) WHERE automation ? 'resume'`);
      [result] = await runResumes({ db, automation, advanceOrder: side.advanceOrder }); runs += 1;
    } while (result?.status === 'resuming' && runs < 20);
    assert.deepEqual([result?.status, runs], ['needs_help', want], `${error.message} at ${extra.state}`);
    assert.equal(side.callbacks.length, 1);
    assert.equal((await rowOf(order.id)).queue, 'assisted');
  }
});

test('20 Dec: a step and the restart that replaces it share one count while the order stands still; progress starts a new one', async () => {
  for (const [moves, want] of [[false, 4], [true, 8]]) {
    await freshTables();
    const { id } = await newOrder({ state: 'phone_ready' });
    let kept = 0;
    for (let turn = 0; turn < 8; turn += 1) {
      const order = await rowOf(id);
      // With `moves` the order gets a step further after every second turn.
      if (moves) order.state = ['phone_ready', 'registered', 'linking', 'checking_number'][turn >> 1];
      if (await saveResumeIn(db)(order, turn % 2 ? 'restart' : 'enter_number', 'network')) kept += 1;
    }
    assert.equal(kept, want);
  }
});

test('20 Dec: the company cannot be reached for a minute: the order waits for a later run, which asks it where the order stands; a refusal goes to a person', async () => {
  for (const [marks, want, queue] of [[{ companyDown: true }, 'resuming', 'automation'], [{ status: 409 }, 'needs_help', 'assisted']]) {
    await freshTables();
    const order = await newOrder({ state: 'code_checking' });
    const side = company();
    let away = true;
    const told = async (target, state, detail) => { if (away && state !== 'needs_help') throw Object.assign(new Error('callback'), marks); return side.advanceOrder(target, state, detail); };
    const automation = robot(async () => afterCode(), { companyState: async () => { if (away) throw new Error('no answer'); return 'code_checking'; }, duoplus: adbClient({}), adbSleep: async () => {} });
    const result = await runSecretAutomation({ db, order, action: 'code', secret: '123456', automation, advanceOrder: told });
    assert.deepEqual([result.status, (await rowOf(order.id)).queue], [want, queue]);
    if (want !== 'resuming') continue;
    assert.equal((await rowOf(order.id)).automation.resume.step, 'restart');
    away = false;
    await q(`UPDATE public.wa_line_service_orders SET automation = jsonb_set(automation, '{resume,at}', to_jsonb((now() - interval '1 minute')::text))`);
    const [later] = await runResumes({ db, automation: { ...automation, deviceFor: async () => { throw new Error('off'); } }, advanceOrder: told });
    // The code was typed (kept on the order): the later run goes on from that step and is not a hand-over for a lost run.
    assert.equal(later.status, 'needs_help');
    assert.deepEqual(side.callbacks, ['needs_help:automation:type_code:phone_unreachable']);
  }
});

test('20 Dec: an error nobody expected is never just "automation_error": the reason, the order\'s note and the log say what it was, masked', async () => {
  await freshTables();
  const order = await newOrder({ state: 'code_checking' });
  const side = company();
  const told = async (target, state, detail) => { if (state === 'registered') throw Object.assign(new Error('The company refused the line-order callback 0551234567'), { code: '23505' }); return side.advanceOrder(target, state, detail); };
  const lines = [];
  const automation = robot(async () => afterCode(), { companyState: async () => 'code_checking', duoplus: adbClient({}), adbSleep: async () => {}, log: (message, detail) => lines.push([message, detail]) });
  assert.equal((await runSecretAutomation({ db, order, action: 'code', secret: '123456', automation, advanceOrder: told })).status, 'needs_help');
  assert.deepEqual(side.callbacks, ['needs_help:automation:type_code:automation_error_database']);
  const { help } = (await rowOf(order.id)).automation;
  assert.deepEqual([help.error, help.error_text], ['database', 'The company refused the line-order callback #']);
  assert.deepEqual(lines, [['line robot error', { order: order.id, step: 'type_code', reason: 'automation_error', error: 'database', error_text: 'The company refused the line-order callback #' }]]);
  // A phone that cannot be opened: the same.
  await freshTables(); const other = await newOrder({ state: 'code_checking' }); lines.length = 0;
  await runSecretAutomation({ db, order: other, action: 'code', secret: '123456', automation: { ...automation, deviceFor: async () => { throw new Error('phone not listed'); } }, advanceOrder: side.advanceOrder });
  assert.equal((await rowOf(other.id)).automation.help.error_text, 'phone not listed');
  assert.equal(lines.length, 1);
});

test('R3: the company decides where a stopped order stands, and hears of a hand-over it missed', async () => {
  const marked = (extra) => newOrder({ ...extra, automation: { ...extra.automation, run: { id: 'dead', until: inHours(-1) } } });
  const go = async (there, extra = {}) => {
    const side = company();
    const automation = robot(async () => { throw new Error('off'); }, { companyState: async () => { if (!there) throw new Error('no answer'); return there; }, duoplus: adbClient({}), adbSleep: async () => {}, ...extra });
    const [result] = await runStopped({ db, automation, advanceOrder: side.advanceOrder });
    return [result?.status, side.callbacks];
  };
  let order = await marked({ state: 'linking' });
  assert.deepEqual(await go('live'), ['live', []]);
  assert.deepEqual([(await rowOf(order.id)).state, (await rowOf(order.id)).queue], ['live', 'closed']);
  await freshTables(); order = await marked({ state: 'linking' });
  assert.deepEqual(await go('cancelled'), ['cancelled', []]);
  assert.equal((await rowOf(order.id)).state, 'cancelled');
  // The company has `registered`, the dead run's save never came: the code is not looked for again.
  await freshTables(); order = await marked({ state: 'code_checking' });
  assert.deepEqual(await go('registered'), ['needs_help', ['needs_help:automation:set_profile:phone_unreachable']]);
  await freshTables(); order = await marked({ state: 'linking' });
  assert.deepEqual(await go('needs_help'), ['needs_help', []]);
  assert.deepEqual([(await rowOf(order.id)).state, (await rowOf(order.id)).queue], ['needs_help', 'assisted']);
  // Handed to a person here, and the message to the company was lost: told again, once, with the same reason.
  await freshTables(); order = await newOrder({ state: 'linking', queue: 'assisted', automation: { help: { step: 'link_device', reason: 'stuck', at: new Date().toISOString() } } });
  await q("UPDATE public.wa_line_service_orders SET updated_at = now() - interval '2 minutes'");
  assert.deepEqual(await go('linking'), ['needs_help', ['needs_help:automation:link_device:stuck']]);
  // The company knows already: an operator's order is left alone.
  await freshTables(); order = await newOrder({ state: 'linking', queue: 'assisted', automation: { help: { step: 'link_device', reason: 'stuck', at: inHours(-1) } } });
  await q("INSERT INTO public.wa_line_service_events(order_id, event_id, direction, kind, state, detail) VALUES ($1, 'h', 'outbound', 'advance', 'needs_help', '{}')", [order.id]);
  await q("UPDATE public.wa_line_service_orders SET updated_at = now() - interval '2 minutes'");
  assert.deepEqual(await go('linking'), [undefined, []]);
  // The voice-call run died before it asked for the call: the timer may try again. After it asked: never.
  for (const asked of [false, true]) {
    await freshTables(); order = await marked({ state: 'waiting_for_code', automation: { no_code_at: inHours(0), ...(asked ? { voice_requested_at: inHours(0) } : {}) } });
    assert.deepEqual(await go('waiting_for_code'), ['waiting_for_code', []]);
    assert.equal('no_code_at' in (await rowOf(order.id)).automation, asked);
  }
});
