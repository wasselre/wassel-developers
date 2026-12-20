// 20 Dec 2026 (R4-R6): a slow phone, a blank screen, a refused tap or a lost answer must not stop the robot, and must
// never make it ask WhatsApp twice or type a code, PIN or pairing code twice. Every phone action of the whole journey
// gets each fault once. Recorded screens on a scripted phone; nothing is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GATEWAY_TRIES, OUTAGE_MS, SAME_SCREEN_LOOKS, confirmShows, isLoading, refusesCode, runStep, whatsappGone } from '../lineService/runner.mjs';
import { advance, receive } from '../lineService/index.mjs';
import { automateNumber, automateSecret } from '../lineService/automate.mjs';
import { createDuoPlusAgent } from '../lib/duoplusAgent.mjs';
import { signedHeaders } from '../lib/security.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { uiNodes } from '../lineService/device.mjs';

const nodesOf = (name) => uiNodes(JSON.parse(readFileSync(new URL(`../lineService/fixtures/recorded/${name}.json`, import.meta.url), 'utf8')).answer);
const W = 'com.whatsapp.w4b:id/';
const DENY = 'com.android.permissioncontroller:id/permission_deny_and_dont_ask_again_button';
const NUMBER = `+966${nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '').slice(-9)}`;
const s = (name, on = {}) => ({ nodes: nodesOf(name), on });
const fast = { settleMs: 0, pollMs: 0, pollLimit: 8 };

/** One phone from the first start to a linked line. The category's box really toggles. */
const SCREENS = {
  launcher: { nodes: [{ text: 'WA Business' }], on: { 'open:com.whatsapp.w4b': 'welcome' } },
  welcome: s('welcome.fresh', { [`tap:${W}eula_accept`]: 'permission' }),
  permission: s('permission.notifications-again', { [`tap:${DENY}`]: 'entry' }),
  entry: s('phone-entry.fresh', { [`tap:${W}registration_submit`]: 'confirm' }),
  confirm: { nodes: nodesOf('confirm-number').map((node) => (node.resourceId.endsWith('confirm_phone_number_text_view') ? { ...node, text: NUMBER } : node)), on: { 'tap:android:id/button1': 'missed' } },
  missed: s('missed-call-offer', { [`tap:${W}secondary_button`]: 'sheet' }),
  sheet: s('verify-method', { [`tap:${W}continue_button`]: 'offer' }),
  offer: s('sms-send-offer', { [`tap:${W}primary_button`]: 'code' }),
  code: s('code-entry.other-phone', { 'type=123456': 'access' }),
  access: s('allow-access', { [`tap:${W}secondary_button`]: 'restore' }),
  restore: s('restore-backup', { [`tap:${W}cancel`]: 'profile' }),
  profile: s('profile', { 'tap:next_button': 'category' }),
  category: s('business-category', { 'tap:Other business': 'ticked' }),
  ticked: s('business-category', { 'tap:Other business': 'category', 'tap:next_button': 'hours' }),
  hours: s('business-hours', { 'tap:next_button': 'select' }),
  select: s('select-hours', { 'tap:next_button': 'picture' }),
  picture: s('profile-picture', { 'tap:skip_button': 'find' }),
  find: s('find-you', { 'tap:skip_button': 'description' }),
  description: s('description', { 'tap:skip_button': 'preview' }),
  preview: s('profile-preview', { 'tap:done_button': 'email' }),
  email: s('email', { [`tap:${W}register_email_skip`]: 'catalogue' }),
  catalogue: s('catalogue', { [`tap:${W}onboarding_decline_button`]: 'tools' }),
  tools: s('tools-tab', { 'tap:Chats': 'home' }),
  home: s('home.run6', { [`tap:${W}menuitem_overflow`]: 'menu' }),
  menu: s('menu', { 'tapAt:Linked devices': 'linked' }),
  linked: s('linked-devices.run6', { [`tap:${W}link_device_button`]: 'scanner' }),
  scanner: s('link-scanner.run6', { [`tap:${W}bottom_banner`]: 'pairing' }),
  pairing: s('pairing-entry.run6', { 'type=ABCD1234': 'named' }),
  named: s('device-name', { [`tap:${W}save_device_name_btn`]: 'done' }),
  done: s('linked-devices.run6'),
};
const STEPS = [['enter_number', 'launcher'], ['type_code', 'code'], ['set_profile', 'access'], ['link_device', 'tools']];
const ACTIONS = ['tap', 'tapAt', 'type', 'openApp', 'back'];
const gatewayError = (reason) => Object.assign(new Error(reason), { reason, unknownOutcome: reason === 'unknown_outcome' });

/**
 * The phone with one fault. `refused`: action number `at` does not happen; `lost`: it happens, its answer is lost;
 * `lost_before`: it does not happen and nobody knows. `late`: after each action the old screen is read this many times.
 * `blank`: after each action the screen is empty for this many reads.
 */
function faulty(device, { at = 0, kind = null, reads = {}, late = 0, blank = 0 } = {}) {
  let action = 0; let read = 0; let old = null; let oldReads = 0; let blankReads = 0;
  const out = { ...device, get screen() { return device.screen; }, log: [], get count() { return action; } };
  for (const name of ACTIONS) {
    out[name] = async (...args) => {
      action += 1;
      const before = device.screen;
      const what = `${before}:${name}:${args[0]?.resourceId ?? args[0]?.text ?? args[0]?.contentDesc ?? ''}`;
      out.log.push(what);
      if (action === at && kind !== 'lost') throw gatewayError(kind === 'refused' ? 'action_failed' : 'unknown_outcome');
      await device[name](...args);
      if (device.screen !== before) { old = before; oldReads = late; blankReads = blank; }
      if (action === at) throw gatewayError('unknown_outcome');
    };
  }
  out.readScreen = async () => {
    read += 1;
    if (reads[read]) throw gatewayError(reads[read]);
    if (oldReads > 0) { oldReads -= 1; return { nodes: nodesFor(old), app: 'com.whatsapp.w4b' }; }
    if (blankReads > 0) { blankReads -= 1; return { nodes: [], app: 'com.whatsapp.w4b' }; }
    return device.readScreen();
  };
  return out;
}
const nodesFor = (name) => SCREENS[name].nodes.map((node) => ({ clickable: true, contentDesc: '', resourceId: '', className: '', bounds: '', text: '', ...node }));
const play = async (step, start, fault, options = {}) => {
  const phone = faulty(createFakeDevice({ screens: SCREENS }, { start }), fault);
  const pairing = [];
  const result = await runStep(phone, step, {
    phoneE164: NUMBER, code: '123456', businessName: 'Test', clearApp: async () => { throw new Error('this order\'s own sign-up must not be cleared'); }, getPairingCode: async () => { pairing.push(1); return 'ABCD-1234'; },
  }, { ...fast, ...options });
  return { phone, result, pairing };
};
// What makes WhatsApp send something, or types a secret: done once, whatever happened to the answer.
const ONCE = (entry) => entry === `sheet:tap:${W}continue_button` || entry === `offer:tap:${W}primary_button` || /^(code|pairing):type:/.test(entry);

test('R5: each phone action of the whole journey, refused or with its answer lost: the robot goes on, and repeats no request or secret', async () => {
  let faults = 0;
  for (const [step, start] of STEPS) {
    const clean = await play(step, start);
    assert.equal(clean.result.status, 'done', step);
    for (let at = 1; at <= clean.phone.count; at += 1) {
      for (const kind of ['refused', 'lost', 'lost_before']) {
        faults += 1;
        const hit = clean.phone.log[at - 1];
        const label = `${step} action ${at} (${hit}) ${kind}`;
        const { phone, result, pairing } = await play(step, start, { at, kind });
        for (const entry of new Set(phone.log.filter(ONCE))) assert.equal(phone.log.filter((item) => item === entry).length, 1, `${label}: ${entry} once`);
        assert.ok(pairing.length <= 1, `${label}: one pairing code asked for`);
        if (ONCE(hit) && kind !== 'lost') {
          // It may have happened: the robot looks for the answer, then a person decides.
          assert.deepEqual([result.status, result.unknownOutcome], ['needs_help', true], label);
          assert.ok(['no_answer_from_whatsapp', 'stuck'].includes(result.reason), `${label}: ${result.reason}`);
        } else assert.deepEqual([result.status, result.outcome], ['done', clean.result.outcome], `${label}: ${result.reason ?? ''}`);
      }
    }
  }
  assert.ok(faults >= 100, `${faults} faults`);
});

test('R5: an unreadable screen is tried three times; an action is given up after three failures in a row, with the phone\'s own reason', async () => {
  for (const reason of ['screen_unreadable', 'network', 'timeout', 'agent_failed', 'not_ready', 'invalid_json']) {
    assert.equal((await play('enter_number', 'launcher', { reads: { 3: reason, 4: reason } })).result.status, 'done', reason);
  }
  const three = await play('enter_number', 'launcher', { reads: { 3: 'screen_unreadable', 4: 'screen_unreadable', 5: 'screen_unreadable' } });
  assert.deepEqual([three.result.status, three.result.reason], ['needs_help', 'screen_unreadable']);
  // A refused key or the end of the run's time is never tried again.
  for (const reason of ['unauthorized', 'time_budget']) assert.equal((await play('enter_number', 'launcher', { reads: { 3: reason } })).result.reason, reason);
  const dead = createFakeDevice({ screens: { welcome: s('welcome.fresh', { [`tap:${W}eula_accept`]: { error: 'action_failed' } }) } }, { start: 'welcome' });
  const result = await runStep(dead, 'enter_number', { phoneE164: NUMBER }, fast);
  assert.deepEqual([result.status, result.reason], ['needs_help', 'action_failed']);
  assert.equal(dead.actions.filter((entry) => entry.startsWith('tap')).length, GATEWAY_TRIES);
});

/** A phone nobody can reach for `ms`, from its operation `at` on: every request fails and nothing happens. Time is the test's. */
async function unreachable(t, step, start, { at, ms, reason = 'network', status = null, options = {} }) {
  t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const phone = faulty(createFakeDevice({ screens: SCREENS }, { start }));
  let operation = 0; let until = null;
  const out = { ...phone, wait: async (pause) => { t.mock.timers.tick(Math.max(pause, 3_000)); } };
  for (const name of [...ACTIONS, 'readScreen']) out[name] = async (...args) => {
    operation += 1;
    t.mock.timers.tick(3_000);
    if (operation === at) until = Date.now() + ms;
    if (until !== null && Date.now() < until) throw Object.assign(gatewayError(name === 'readScreen' ? reason : 'unknown_outcome'), { status });
    return phone[name](...args);
  };
  const result = await runStep(out, step, { phoneE164: NUMBER, code: '123456', businessName: 'Test', getPairingCode: async () => 'ABCD-1234' }, { ...fast, pollLimit: 20, ...options });
  return { result, log: phone.log, operations: operation, seconds: (Date.now() - 1_000_000) / 1_000 };
}

test('20 Dec: the way to the phone is down for 15 to 100 s at any operation: the robot waits, goes on, and repeats no request or secret', async (t) => {
  let held = 0;
  for (const [step, start] of STEPS) {
    const clean = await unreachable(t, step, start, { at: 0, ms: 0 });
    for (const seconds of [15, 100]) for (let at = 1; at <= clean.operations; at += 1) {
      const { result, log } = await unreachable(t, step, start, { at, ms: seconds * 1_000 });
      const label = `${step}, operation ${at}, ${seconds} s`;
      for (const entry of new Set(log.filter(ONCE))) assert.equal(log.filter((item) => item === entry).length, 1, `${label}: ${entry} once`);
      if (result.status === 'done') held += 1;
      // Only where the one request or secret itself met the outage nobody knows whether it happened.
      else assert.deepEqual([result.unknownOutcome, ['stuck', 'no_answer_from_whatsapp'].includes(result.reason)], [true, true], `${label}: ${result.reason}`);
    }
  }
  assert.ok(held >= 130, `${held} went on`);
});

test('20 Dec: a connection that stays down ends the step after two minutes, marked so a later run goes on; a refusal is no outage', async (t) => {
  for (const [step, start, at] of [['enter_number', 'launcher', 1], ['enter_number', 'launcher', 4], ['set_profile', 'access', 3]]) {
    const { result, seconds } = await unreachable(t, step, start, { at, ms: 3_600_000 });
    assert.deepEqual([result.status, result.down], ['needs_help', true], step);
    assert.ok(seconds >= OUTAGE_MS / 1_000 && seconds <= OUTAGE_MS / 1_000 + 40, `${seconds} s`);
  }
  const refused = await unreachable(t, 'set_profile', 'access', { at: 1, ms: 3_600_000, reason: 'agent_failed', status: 403 });
  assert.equal(refused.result.down, undefined); assert.ok(refused.seconds < 60);
});

test('20 Dec: a busy gateway (429) is waited for like an outage; an action whose answer is lost every time is tried three times, not for two minutes', async (t) => {
  const busy = await unreachable(t, 'set_profile', 'access', { at: 1, ms: 60_000, reason: 'agent_failed', status: 429 });
  assert.equal(busy.result.status, 'done', busy.result.reason);
  let taps = 0;
  const base = createFakeDevice({ screens: SCREENS }, { start: 'access' });
  const device = { ...base, tap: async () => { taps += 1; throw gatewayError('unknown_outcome'); }, wait: async () => {} };
  const { status, down } = await runStep(device, 'set_profile', { businessName: 'Test' }, fast);
  assert.deepEqual([status, down, taps], ['needs_help', true, GATEWAY_TRIES]);
});

test('20 Dec: after an outage a later run goes on, except with a code that was not typed yet: that goes to a person', async (t) => {
  for (const [run, want] of [[(context) => automateNumber(context), 'resuming'], [(context) => automateSecret(context, 'code', '123456'), 'needs_help']]) {
    t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const kept = [];
    // Down for ever. A robot that never gives up would loop here without end (take-out pass 20 Dec: a TIMEOUT, not a
    // failed test): after 10 000 tries the stand-in says so, and the test fails.
    let tries = 0;
    const down = async () => { tries += 1; if (tries > 10_000) throw new Error('runaway: the robot never gave up'); throw gatewayError('network'); };
    const device = { readScreen: down, openApp: down, tap: down, type: down, wait: async (ms) => { t.mock.timers.tick(Math.max(ms, 3_000)); } };
    const order = { id: 'o1', state: 'code_checking', phone_e164: NUMBER, automation: {} };
    const result = await run({ order, device, runOptions: fast, advanceOrder: async () => {}, saveResume: async (_order, step, why) => { kept.push([step, why]); return { status: 'resuming' }; } });
    assert.deepEqual([result.status, kept.length], [want, want === 'resuming' ? 1 : 0]);
    assert.ok(tries <= 10_000, 'the robot gave up on its own');
  }
});

test('20 Dec: the internet goes between the last look and the one press or secret: the company does not answer, so the robot waits for the phone, asks again and then presses once', async (t) => {
  for (const [step, start, once] of [['enter_number', 'launcher', `sheet:tap:${W}continue_button`], ['enter_number', 'offer', `offer:tap:${W}primary_button`], ['type_code', 'code', 'code:type:'], ['link_device', 'pairing', 'pairing:type:']]) {
    for (const [name, ms, moved] of [['back after 15 s', 15_000, false], ['only the company is away', 0, false], ['another screen when it is back', 15_000, true]]) {
      t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
      const base = createFakeDevice({ screens: SCREENS }, { start });
      const phone = faulty(base);
      let until = null; let asks = 0; let cover = 0;
      const out = { ...phone, wait: async (pause) => { t.mock.timers.tick(Math.max(pause, 3_000)); } };
      for (const action of [...ACTIONS, 'readScreen']) out[action] = async (...args) => {
        if (until !== null && Date.now() < until) throw gatewayError(action === 'readScreen' ? 'network' : 'unknown_outcome');
        if (action === 'readScreen' && cover > 0) { cover -= 1; return { nodes: SCREENS.permission.nodes, app: 'com.whatsapp.w4b' }; }
        return phone[action](...args);
      };
      const stillWanted = async ({ ask, silent }) => {
        if (!ask) return null;
        asks += 1;
        if (until === null) { until = Date.now() + ms; if (moved) cover = 1; }
        if (ms === 0 || Date.now() < until) silent();
        return null;
      };
      const result = await runStep(out, step, { phoneE164: NUMBER, code: '123456', smsRequested: start === 'offer' ? 'sheet' : null, getPairingCode: async () => 'ABCD-1234' }, { ...fast, stillWanted });
      const label = `${step} on ${start}, ${name}`;
      assert.equal(phone.log.filter((entry) => entry.startsWith(once)).length, 1, label);
      assert.ok(asks >= 2, label);
      assert.equal(result.status, 'done', `${label}: ${result.reason}`);
    }
  }
});

test('20 Dec: Continue on the method sheet, its answer lost and the next screen late: the robot keeps looking, presses once, and is not "stuck"', async () => {
  const clean = await play('enter_number', 'launcher');
  const at = clean.phone.log.findIndex((entry) => entry === `sheet:tap:${W}continue_button`) + 1;
  assert.ok(at > 0);
  for (const [looks, status] of [[15, 'done'], [60, 'needs_help']]) {
    const phone = faulty(createFakeDevice({ screens: SCREENS }, { start: 'launcher' }), { at, kind: 'lost' });
    // Only the screen after the sheet is late.
    const { tap, readScreen } = phone; let late = 0;
    phone.tap = async (...args) => { try { await tap(...args); } catch (error) { late = looks; throw error; } };
    phone.readScreen = async () => { if (late > 0) { late -= 1; return { nodes: nodesFor('sheet'), app: 'com.whatsapp.w4b' }; } return readScreen(); };
    const result = await runStep(phone, 'enter_number', { phoneE164: NUMBER }, { ...fast, pollLimit: 10 });
    assert.equal(phone.log.filter((entry) => entry === `sheet:tap:${W}continue_button`).length, 1);
    assert.equal(result.status, status, `${looks} looks: ${result.reason}`);
    if (status === 'needs_help') assert.equal(result.reason, 'no_answer_from_whatsapp');
  }
});

test('20 Dec: Continue on the method sheet was answered and the sheet stays: looked at for 20 looks, not "stuck" after a few; pressed once', async () => {
  for (const [step, start, press] of [['enter_number', 'launcher', 'sheet'], ['resend_code', 'sheet', 'sheet']]) for (const [looks, status] of [[18, 'done'], [60, 'needs_help']]) {
    const phone = faulty(createFakeDevice({ screens: SCREENS }, { start }));
    const { tap, readScreen } = phone; let late = 0;
    phone.tap = async (...args) => { const before = phone.screen; await tap(...args); if (before === press && phone.screen !== press) late = looks; };
    phone.readScreen = async () => { if (late > 0) { late -= 1; return { nodes: nodesFor(press), app: 'com.whatsapp.w4b' }; } return readScreen(); };
    const result = await runStep(phone, step, { phoneE164: NUMBER }, { ...fast, pollLimit: 20 });
    assert.equal(phone.log.filter((entry) => entry === `sheet:tap:${W}continue_button`).length, 1, step);
    assert.deepEqual([result.status, result.reason ?? null], [status, status === 'done' ? null : 'no_answer_from_whatsapp'], `${step}, ${looks} looks`);
  }
});

test('20 Dec: a phone that refuses to open WhatsApp is no outage: three tries, then a person', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let opens = 0;
  const device = { readScreen: async () => { throw gatewayError('screen_unreadable'); }, openApp: async () => { opens += 1; throw gatewayError('action_failed'); }, wait: async (ms) => { t.mock.timers.tick(Math.max(ms, 3_000)); } };
  const result = await runStep(device, 'enter_number', { phoneE164: NUMBER }, fast);
  assert.deepEqual([result.status, result.reason, result.down, opens], ['needs_help', 'action_failed', undefined, GATEWAY_TRIES]);
});

test('20 Dec: the screen goes empty right before the one press or the code: nothing is pressed or typed on it, and the order goes on', async () => {
  for (const [step, start, once] of [['enter_number', 'launcher', `sheet:tap:${W}continue_button`], ['type_code', 'code', 'code:type:']]) {
    const clean = await play(step, start);
    const base = createFakeDevice({ screens: SCREENS }, { start });
    const phone = faulty(base);
    let empty = 0; let done = false;
    const before = clean.phone.log[clean.phone.log.findIndex((entry) => entry.startsWith(once)) - 1];
    const tap = phone.tap; const read = phone.readScreen; const type = phone.type;
    phone.tap = async (...args) => { if (empty > 0) throw gatewayError('action_failed'); await tap(...args); if (!done && phone.log.at(-1) === before) { done = true; empty = 3; } };
    phone.type = async (...args) => { if (empty > 0) throw gatewayError('action_failed'); await type(...args); };
    phone.readScreen = async () => { if (empty > 0) { empty -= 1; return { nodes: [], app: 'com.whatsapp.w4b' }; } return read(); };
    const result = await runStep(phone, step, { phoneE164: NUMBER, code: '123456' }, fast);
    assert.equal(done, true, step);
    assert.equal(result.status, 'done', `${step}: ${result.reason}`);
    assert.equal(phone.log.filter((entry) => entry.startsWith(once)).length, 1);
  }
});

test('20 Dec: the answer to the request was lost and the screen moves late: looked at twice as long before a person is called', async () => {
  for (const [looks, status] of [[20, 'done'], [40, 'needs_help']]) {
    const phone = faulty(createFakeDevice({ screens: SCREENS }, { start: 'offer' }), { at: 2, kind: 'lost', late: looks });
    const result = await runStep(phone, 'enter_number', { phoneE164: NUMBER, smsRequested: 'sheet' }, { ...fast, pollLimit: 10 });
    assert.equal(phone.log.filter((entry) => entry === `offer:tap:${W}primary_button`).length, 1);
    assert.equal(result.status, status, `${looks} looks: ${result.reason}`);
  }
});

test('as recorded on the real phone, 20 Dec 15:57: Android\'s question outlives a stopped WhatsApp, then only the home screen is left: the robot opens WhatsApp again', async () => {
  const launcher = { nodes: uiNodes(JSON.parse(readFileSync(new URL('../lineService/fixtures/launcher-after-question.json', import.meta.url), 'utf8')).answer) };
  const screens = { ...SCREENS, permission: { ...SCREENS.permission, on: { [`tap:${DENY}`]: 'home_screen' } }, home_screen: { ...launcher, on: { 'open:com.whatsapp.w4b': 'entry' } } };
  const base = createFakeDevice({ screens }, { start: 'permission' });
  const device = { ...base, readScreen: async () => ({ ...(await base.readScreen()), app: base.screen === 'home_screen' ? 'com.android.launcher3' : base.screen === 'permission' ? 'com.android.permissioncontroller' : 'com.whatsapp.w4b' }) };
  const result = await runStep(device, 'enter_number', { phoneE164: NUMBER }, fast);
  assert.deepEqual([result.status, result.outcome], ['done', 'code_requested'], result.reason);
  assert.equal(base.actions.filter((entry) => entry === 'open:com.whatsapp.w4b').length, 2);
  assert.equal(base.actions.filter((entry) => /primary_button/.test(entry)).length, 1);
});

test('R5: "Try another way" with its answer lost is tried again, and still leads to one voice call', async () => {
  for (const kind of ['refused', 'lost', 'lost_before']) {
    const phone = faulty(createFakeDevice({ screens: {
      wait: s('wait-limit', { 'tap:android:id/button1': 'sheet' }), sheet: s('verify-method.sms-used', { [`tap:${W}continue_button`]: 'code' }), code: s('code-entry.other-phone'),
    } }, { start: 'wait' }), { at: 2, kind });
    const result = await runStep(phone, 'enter_number', { phoneE164: NUMBER, smsRequested: 'send' }, { ...fast, callFallback: true });
    assert.deepEqual([result.status, result.outcome], ['done', 'code_requested'], kind);
    assert.equal(phone.log.filter((entry) => entry.endsWith('continue_button')).length, 1, kind);
  }
});

test('R5: WhatsApp said "wrong code"; the answer to closing its pop-up is lost: still a wrong code', async () => {
  for (const [step, input, dialog, outcome] of [['type_code', { code: '000000' }, 'The code you entered is incorrect', 'wrong_code'], ['type_pin', { pin: '111111' }, 'Wrong PIN', 'wrong_pin']]) {
    const entry = step === 'type_code' ? nodesOf('code-entry.other-phone') : [{ text: 'Two-step verification' }, { text: 'Enter your PIN', resourceId: `${W}verify_pin_input` }];
    const screens = { entry: { nodes: entry, on: { type: 'wrong' } }, wrong: { nodes: [{ text: dialog }, { text: 'OK', resourceId: 'android:id/button1' }], on: { 'tap:android:id/button1': 'entry' } } };
    for (const kind of ['refused', 'lost', 'lost_before']) {
      const phone = faulty(createFakeDevice({ screens }, { start: 'entry' }), { at: 3, kind });
      const result = await runStep(phone, step, input, fast);
      assert.deepEqual([result.status, result.outcome], ['done', outcome], `${step} ${kind}`);
      assert.equal(phone.screen, 'entry', `${step} ${kind}: the pop-up is closed`);
    }
  }
});

test('R6: on a slow phone the old screen is still up for a while: every action is done once', async () => {
  for (const [step, first] of STEPS) {
    const start = first === 'launcher' ? 'welcome' : first;
    const clean = await play(step, start);
    const slow = await play(step, start, { late: SAME_SCREEN_LOOKS });
    assert.deepEqual([slow.result.status, slow.result.outcome], ['done', clean.result.outcome], `${step}: ${slow.result.reason}`);
    assert.deepEqual(slow.phone.log, clean.phone.log, step);
  }
  // The same screen for longer: the robot does act again, three times in all, then it stops.
  const never = createFakeDevice({ screens: { welcome: s('welcome.fresh') } }, { start: 'welcome' });
  const result = await runStep(never, 'enter_number', { phoneE164: NUMBER }, fast);
  assert.deepEqual([result.reason, never.actions.filter((entry) => entry.startsWith('tap')).length], ['stuck', 3]);
});

test('R4: an empty or loading screen between two screens is waited for, without the AI; one that stays goes to a person untouched', async () => {
  const asked = [];
  const screenHelper = { async decide() { asked.push(1); return { action: 'hand_over', reason: 'stand_in' }; }, async judge() {}, async stepFailed() {} };
  for (const [step, start] of STEPS) {
    const clean = await play(step, start);
    const slow = await play(step, start, { blank: 15 }, { screenHelper });
    assert.deepEqual([slow.result.status, slow.result.outcome], ['done', clean.result.outcome], step);
    assert.deepEqual(slow.phone.log, clean.phone.log, step);
  }
  const empty = createFakeDevice({ screens: { blank: { nodes: [], on: {} } } }, { start: 'blank' });
  const result = await runStep(empty, 'set_profile', {}, { ...fast, screenHelper });
  assert.deepEqual([result.status, result.reason, result.screen], ['needs_help', 'blank_screen', 'unknown']);
  assert.deepEqual([empty.actions.filter((entry) => entry !== 'wait'), asked], [[], []]);
  assert.ok(empty.actions.length <= 20, `${empty.actions.length} looks`);

  const n = (text, extra = {}) => ({ text, resourceId: '', contentDesc: '', clickable: false, ...extra });
  for (const loading of [[], [n('')], [n('Please wait a moment')], [n('Connecting…')], [n('Anything', { resourceId: `${W}progress_dialog_message` }), n('Cancel', { clickable: true })]]) assert.equal(isLoading(loading), true, JSON.stringify(loading));
  for (const real of [[n('Please wait'), n('Cancel', { clickable: true })], [n('Rate your experience')], [n('Connecting', { clickable: true })]]) assert.equal(isLoading(real), false, JSON.stringify(real));
});

test('R4: the wait for an empty screen ends after 60 s on the clock', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const empty = createFakeDevice({ screens: { blank: { nodes: [], on: {} } } }, { start: 'blank' });
  const slow = { ...empty, wait: async (ms) => { t.mock.timers.tick(10_000); return empty.wait(ms); } };
  assert.equal((await runStep(slow, 'set_profile', {}, fast)).reason, 'blank_screen');
  assert.equal(empty.actions.length, 6);
});

test('R5: a gateway 5xx on an action is an unknown outcome: the command is asked about, never sent again', async () => {
  for (const [found, want] of [[{ state: 'SUCCEEDED', success: true, result_json: '{"success":true}' }, 'ok'], [{}, 'unknown_outcome']]) {
    const sent = [];
    const agent = createDuoPlusAgent({ apiKey: 'synthetic', region: 'r', cloudIp: 'c', fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body); sent.push(body.operation);
      return body.operation === 'submit' ? new Response('bad gateway', { status: 502 }) : Response.json(found);
    } });
    const answer = await agent.act('CLICK_ELEMENT', { text: 'Next' }).then(() => 'ok', (error) => error.reason);
    assert.equal(answer, want);
    assert.deepEqual(sent, ['submit', 'query']);
  }
});

// ---------------------------------------------------------------- R7: the number on the phone's own check

const SHOWN = `${W}confirm_phone_number_text_view`;
const confirming = (text) => nodesOf('confirm-number').filter((node) => text !== null || node.resourceId !== SHOWN).map((node) => (node.resourceId === SHOWN ? { ...node, text } : node));
const ORDERED = '+966500000001';
const WRONG = { 'a digit wrong': '+966 50 000 0002', 'a digit missing': '+966 50 000 000', 'a digit too many': '+966 50 000 00012', 'another country': '+971 50 000 0001', 'the number twice': '+966 50 000 0001 966500000001', 'a masked number': '+966 5• ••• ••01', 'an empty text': '', 'no number at all': null };
const YES = 'tap:android:id/button1';
const EDIT = 'tap:android:id/button2';

test('R7: Yes is tapped only when the phone shows exactly this order\'s number; otherwise Edit and type it again, once, then a person', async () => {
  const phone = { countryCode: '966', national: '500000001' };
  for (const text of ['+966 50 000 0001', '+966\u00a050\u202f000\u00a00001', '\u2068+966500000001\u2069']) assert.equal(confirmShows(confirming(text), phone), true, text);
  for (const [why, text] of Object.entries(WRONG)) {
    assert.equal(confirmShows(confirming(text), phone), false, why);
    for (const second of ['+966 50 000 0001', text]) {
      const device = createFakeDevice({ screens: {
        entry: s('phone-entry.fresh', { [`tap:${W}registration_submit`]: 'wrong' }),
        wrong: { nodes: confirming(text), on: { [EDIT]: 'entry2', [YES]: 'stranger' } },
        entry2: s('phone-entry.fresh', { [`tap:${W}registration_submit`]: 'confirm2' }),
        confirm2: { nodes: confirming(second), on: { [YES]: second === text ? 'stranger' : 'code', [EDIT]: 'entry2' } },
        code: s('code-entry.other-phone'), stranger: s('code-entry.other-phone'),
      } }, { start: 'entry' });
      const result = await runStep(device, 'enter_number', { phoneE164: ORDERED }, fast);
      if (second === text) assert.deepEqual([result.status, result.reason, result.screen], ['needs_help', 'number_mismatch', 'confirm_number'], why);
      else assert.deepEqual([result.status, result.outcome], ['done', 'code_requested'], why);
      assert.notEqual(device.screen, 'stranger', why);
      assert.equal(device.actions.filter((entry) => entry === EDIT).length, 1, why);
      assert.equal(device.typed.filter((entry) => entry === '500000001').length, 2, why);
    }
  }
});

test('R7: presses the phone refused before the number is typed again do not count against the second try', async () => {
  for (const refuse of [{ [`tap:${W}registration_cc`]: 2 }, { [EDIT]: 2 }, { [`tap:${W}registration_cc`]: 2, [EDIT]: 2 }]) {
    const device = createFakeDevice({ screens: {
      entry: s('phone-entry.fresh', { [`tap:${W}registration_submit`]: 'wrong' }),
      wrong: { nodes: confirming('+966 50 000 0002'), on: { [EDIT]: 'entry2', [YES]: 'stranger' } },
      entry2: s('phone-entry.fresh', { [`tap:${W}registration_submit`]: 'confirm2' }),
      confirm2: { nodes: confirming('+966 50 000 0001'), on: { [YES]: 'code', [EDIT]: 'entry2' } },
      code: s('code-entry.other-phone'), stranger: s('code-entry.other-phone'),
    } }, { start: 'entry' });
    const left = { ...refuse }; const { tap } = device;
    device.tap = async (control) => { const key = `tap:${control.resourceId}`; if (left[key] > 0) { left[key] -= 1; throw gatewayError('action_failed'); } return tap(control); };
    const result = await runStep(device, 'enter_number', { phoneE164: ORDERED }, fast);
    assert.deepEqual([result.status, result.outcome ?? result.reason], ['done', 'code_requested'], JSON.stringify(refuse));
    assert.deepEqual([device.screen, device.typed.filter((entry) => entry === '500000001').length], ['code', 2], JSON.stringify(refuse));
  }
});

test('R7: a number check without Edit, or one that never goes away, goes to a person; the AI helper never answers it', async () => {
  const asked = [];
  const screenHelper = { async decide() { asked.push(1); return { action: 'tap', selector: { resourceId: 'android:id/button1' } }; }, async judge() {}, async stepFailed() {} };
  const noEdit = createFakeDevice({ screens: { confirm: { nodes: confirming('+966 50 000 0002').filter((node) => node.resourceId !== 'android:id/button2') } } }, { start: 'confirm' });
  assert.equal((await runStep(noEdit, 'enter_number', { phoneE164: ORDERED }, { ...fast, screenHelper })).reason, 'number_mismatch');
  const stays = createFakeDevice({ screens: { confirm: { nodes: confirming('+966 50 000 0001') } } }, { start: 'confirm' });
  assert.equal((await runStep(stays, 'enter_number', { phoneE164: ORDERED }, { ...fast, screenHelper })).reason, 'stuck');
  assert.deepEqual([noEdit.actions.includes(YES), asked], [false, []]);
});

// ---------------------------------------------------------------- R10: WhatsApp closes, or Android says it isn't responding

const LAUNCHER = { nodes: [{ text: 'WA Business' }, { text: 'Play Store' }], app: 'com.android.launcher3' };
const NOT_RESPONDING = { nodes: [{ text: "WhatsApp Business isn't responding", resourceId: 'android:id/alertTitle' }, { text: 'Close app', resourceId: 'android:id/aerr_close' }, { text: 'Wait', resourceId: 'android:id/aerr_wait' }], app: 'com.whatsapp.w4b' };
/** The phone on which WhatsApp goes away after action number `at` (`kind`), for `times` reopenings. */
function closing(device, { at, kind, reads = Infinity, times = 1 }) {
  let action = 0; let away = at === 0; let seen = 0; let back = 0;
  const out = { ...device, get screen() { return device.screen; }, log: [], answers: [], missed: [] };
  const answer = (what) => { out.answers.push(what); back += 1; if (back >= times) away = false; };
  for (const name of ACTIONS) {
    out[name] = async (...args) => {
      const key = args[0]?.resourceId ?? args[0]?.text ?? args[0]?.contentDesc ?? args[0];
      if (away && name === 'openApp' && kind === 'closed') return answer('open');
      if (away && key === 'android:id/aerr_wait' && kind === 'not_responding') return answer('wait');
      // The robot is in the middle of one screen (field, text, field, text, Next): a tap finds nothing, typing goes nowhere.
      if (away) { out.missed.push(name); if (name === 'type') return undefined; throw gatewayError('action_failed'); }
      action += 1;
      out.log.push(`${device.screen}:${name}:${name === 'type' ? '' : key}`);
      await device[name](...args);
      if (action === at) away = true;
      return undefined;
    };
  }
  out.readScreen = async () => {
    if (away) { seen += 1; if (seen > reads) away = false; }
    if (!away) return device.readScreen();
    const shown = kind === 'closed' ? LAUNCHER : NOT_RESPONDING;
    return { ...shown, nodes: shown.nodes.map((node) => ({ clickable: true, contentDesc: '', resourceId: '', className: '', bounds: '', ...node })) };
  };
  return out;
}
const INPUT = { phoneE164: NUMBER, code: '123456', businessName: 'Test', getPairingCode: async () => 'ABCD-1234' };

test('R10: WhatsApp closes or stops responding after any action of the journey: it is opened again (or waited for), nothing is done twice', async () => {
  let faults = 0;
  for (const [step, first] of STEPS) {
    const start = first === 'launcher' ? 'welcome' : first;
    const device = () => createFakeDevice({ screens: SCREENS }, { start });
    const clean = closing(device(), { at: -1 });
    const want = await runStep(clean, step, INPUT, fast);
    for (let at = 1; at <= clean.log.length; at += 1) {
      for (const kind of ['closed', 'not_responding']) {
        faults += 1;
        const phone = closing(device(), { at, kind });
        const result = await runStep(phone, step, INPUT, fast);
        const label = `${step}, ${kind} after action ${at} (${clean.log[at - 1]})`;
        for (const entry of new Set(phone.log.filter(ONCE))) assert.equal(phone.log.filter((item) => item === entry).length, 1, `${label}: ${entry} once`);
        assert.deepEqual([result.status, result.outcome], ['done', want.outcome], `${label}: ${result.reason}`);
        assert.equal(phone.missed.length <= 2, true, `${label}: ${phone.missed}`);
        // Between a tap and the request or secret after it the robot looked first: that tap is done again, nothing else.
        if (phone.missed.length === 0) assert.deepEqual(phone.log.filter((entry, i) => entry !== phone.log[i - 1]), clean.log, label);
        assert.deepEqual(phone.answers, [kind === 'closed' ? 'open' : 'wait'], label);
      }
    }
  }
  assert.ok(faults > 60, `${faults} faults`);
});

test('R10: one look first; at most two tries a step, then a person with a clear reason, without the AI', async () => {
  const asked = [];
  const screenHelper = { async decide() { asked.push(1); return { action: 'hand_over', reason: 'stand_in' }; }, async judge() {}, async stepFailed() {} };
  const device = () => createFakeDevice({ screens: SCREENS }, { start: 'access' });
  const opening = closing(device(), { at: 0, kind: 'closed', reads: 1 });
  assert.equal((await runStep(opening, 'set_profile', INPUT, fast)).status, 'done');
  assert.deepEqual(opening.answers, [], 'WhatsApp was only opening');
  for (const [kind, reason, answer] of [['closed', 'whatsapp_closed', 'open'], ['not_responding', 'whatsapp_not_responding', 'wait']]) {
    const twice = closing(device(), { at: 0, kind, times: 2 });
    assert.equal((await runStep(twice, 'set_profile', INPUT, fast)).status, 'done', kind);
    const phone = closing(device(), { at: 0, kind, times: Infinity });
    const result = await runStep(phone, 'set_profile', INPUT, { ...fast, screenHelper });
    assert.deepEqual([result.status, result.reason], ['needs_help', reason]);
    assert.deepEqual(phone.answers, [answer, answer]);
  }
  assert.deepEqual(asked, []);
  // A home screen on which nothing can be read is not WhatsApp loading.
  const bare = closing(device(), { at: 0, kind: 'closed' });
  const read = bare.readScreen;
  bare.readScreen = async () => { const screen = await read(); return screen.app === LAUNCHER.app ? { ...screen, nodes: [] } : screen; };
  assert.equal((await runStep(bare, 'set_profile', INPUT, fast)).status, 'done');
  assert.deepEqual(bare.answers, ['open']);
  // Closed between the tap on "Voice call" and Continue: the call is still asked for, once.
  const voice = closing(createFakeDevice({ screens: {
    wait: s('wait-limit', { 'tap:android:id/button1': 'sheet' }), sheet: s('verify-method.sms-used', { [`tap:${W}continue_button`]: 'code' }), code: s('code-entry.other-phone'),
  } }, { start: 'wait' }), { at: 3, kind: 'closed' });
  assert.equal((await runStep(voice, 'enter_number', { phoneE164: NUMBER, smsRequested: 'send' }, { ...fast, callFallback: true })).outcome, 'code_requested');
  assert.deepEqual([voice.log.filter((entry) => entry.endsWith('continue_button')).length, voice.missed, voice.answers], [1, [], ['open']]);
  // An unknown window of Android itself is over WhatsApp: opening WhatsApp is not the answer to it.
  for (const app of ['com.google.android.inputmethod.latin', 'com.google.android.permissioncontroller', 'com.android.systemui', 'android', 'com.whatsapp.w4b', null, undefined]) {
    assert.equal(whatsappGone({ name: 'unknown', nodes: [{ text: 'Something' }], app }), null, String(app));
  }
  assert.equal(whatsappGone({ name: 'unknown', nodes: [], app: 'com.android.launcher3' }), 'closed', 'an empty launcher too');
  assert.equal(whatsappGone({ name: 'permission_prompt', nodes: [], app: 'com.other' }), null, 'a screen the robot knows');
});

// ---------------------------------------------------------------- no code came: one voice call, or stop (Saad, 20 Dec 2026)

const CONTINUES = (entry) => [`tap:${W}continue_button`, `tap:${W}primary_button`, 'tap:Resend SMS', 'tap:Receive SMS', 'tap:Voice call'].includes(entry);
const noCode = (device, input = {}) => runStep(device, 'resend_code', { smsRequested: 'send', ...input }, { ...fast, preferCall: true, callFallback: true });
const withoutVoice = (name) => { const nodes = nodesOf(name); const at = nodes.findIndex((node) => node.text === 'Voice call'); return [...nodes.slice(0, at), ...nodes.slice(at + 2)]; };
const voiceWaits = (name) => { const nodes = nodesOf(name); const at = nodes.findIndex((node) => node.text === 'Voice call'); return nodes.map((node, index) => (index === at + 1 ? { ...node, text: 'Try again in 2 hours' } : node)); };

test('no code came and no voice call is offered: the run stops; it never asks for a second SMS, whatever WhatsApp offers', async () => {
  const oldLink = [{ text: 'Enter 6-digit code' }, { text: 'Resend SMS' }];
  for (const [why, screens, start, reason] of [
    ['no voice row, SMS offered', { sheet: { nodes: withoutVoice('verify-method') } }, 'sheet', 'voice_call_not_offered'],
    ['the voice row has to wait, SMS offered', { sheet: { nodes: voiceWaits('verify-method') } }, 'sheet', 'voice_call_not_offered'],
    ['neither is offered', { sheet: { nodes: withoutVoice('verify-method.sms-used') } }, 'sheet', 'sms_limited_wait_24h_0m'],
    ['the send screen without another way', { offer: { nodes: nodesOf('sms-send-offer').filter((node) => !node.resourceId.endsWith('secondary_button')) } }, 'offer', 'voice_call_not_offered'],
    ['the old "Resend SMS" link only', { code: { nodes: oldLink } }, 'code', 'voice_call_not_offered'],
  ]) {
    const device = createFakeDevice({ screens }, { start });
    const result = await noCode(device);
    assert.deepEqual([result.status, result.reason], ['needs_help', reason], why);
    assert.deepEqual(device.actions.filter(CONTINUES), [], why);
  }
});

test('no code came, the voice call is offered: one call; a resumed run whose call was asked for only looks', async () => {
  const screens = {
    offer: s('sms-send-offer', { [`tap:${W}secondary_button`]: 'sheet' }),
    old: { nodes: [{ text: 'Enter 6-digit code' }, { text: 'Resend SMS' }, ...nodesOf('code-entry.other-phone').filter((node) => node.resourceId.endsWith('fallback_methods_entry_button'))], on: { [`tap:${W}fallback_methods_entry_button`]: 'sheet' } },
    sheet: s('verify-method', { [`tap:${W}continue_button`]: 'code' }), code: s('code-entry.other-phone'),
  };
  for (const start of ['offer', 'old', 'sheet']) {
    const device = createFakeDevice({ screens }, { start });
    assert.equal((await noCode(device)).outcome, 'code_requested', start);
    assert.deepEqual(device.actions.filter(CONTINUES), ['tap:Voice call', `tap:${W}continue_button`], start);
  }
  for (const [start, want] of [['code', 'code_requested'], ['sheet', 'no_answer_from_whatsapp'], ['offer', 'no_answer_from_whatsapp']]) {
    const device = createFakeDevice({ screens }, { start });
    const result = await noCode(device, { voiceRequested: true });
    assert.equal(result.outcome ?? result.reason, want, start);
    assert.deepEqual(device.actions.filter((entry) => entry.startsWith('tap')), [], start);
  }
});

// ---------------------------------------------------------------- R15: WhatsApp said the code expired

const EXPIRED = {
  expired: { nodes: [{ text: 'This code has expired' }, { resourceId: `${W}fallback_methods_entry_button`, text: "Didn't receive code?" }], on: { [`tap:${W}fallback_methods_entry_button`]: 'sheet' } },
  sheet: SCREENS.sheet, offer: SCREENS.offer, code: SCREENS.code,
};
const resendWith = async (screens, start, input = {}, options = {}, fault = {}) => {
  const phone = faulty(createFakeDevice({ screens }, { start }), fault);
  return { phone, result: await runStep(phone, 'resend_code', input, { ...fast, ...options }) };
};

test('R15: after an expired code the new SMS is asked for once, on the sheet and on the send screen after it, whatever is refused or lost', async () => {
  const clean = await resendWith(EXPIRED, 'expired');
  assert.deepEqual([clean.result.outcome, clean.phone.log.filter(ONCE)], ['code_requested', [`sheet:tap:${W}continue_button`, `offer:tap:${W}primary_button`]]);
  for (let at = 1; at <= clean.phone.count; at += 1) {
    for (const kind of ['refused', 'lost', 'lost_before']) {
      const { phone, result } = await resendWith(EXPIRED, 'expired', {}, {}, { at, kind });
      const label = `${clean.phone.log[at - 1]} ${kind}: ${result.reason ?? ''}`;
      for (const entry of new Set(phone.log.filter(ONCE))) assert.equal(phone.log.filter((item) => item === entry).length, 1, label);
      if (ONCE(clean.phone.log[at - 1]) && kind !== 'lost') assert.equal(result.status, 'needs_help', label);
      else assert.equal(result.outcome, 'code_requested', label);
    }
  }
  // Also when the sheet sends at once, and on the send screen left open.
  const atOnce = await resendWith({ ...EXPIRED, sheet: s('verify-method', { [`tap:${W}continue_button`]: 'code' }) }, 'expired');
  assert.deepEqual([atOnce.result.outcome, atOnce.phone.log.filter(ONCE).length], ['code_requested', 1]);
});

test('R15: a resend that stopped goes on from its own note: what it asked for is never asked for again', async () => {
  for (const [start, smsRequested, want, taps] of [
    ['expired', null, 'code_requested', 2], ['offer', 'sheet', 'code_requested', 1], ['code', 'sheet', 'code_requested', 0], ['code', 'send', 'code_requested', 0], ['code', 'voice', 'code_requested', 0],
    ['sheet', 'sheet', 'no_answer_from_whatsapp', 0], ['offer', 'send', 'no_answer_from_whatsapp', 0], ['offer', 'voice', 'no_answer_from_whatsapp', 0], ['expired', 'send', 'no_answer_from_whatsapp', 0],
  ]) {
    const { phone, result } = await resendWith(EXPIRED, start, { smsRequested });
    assert.deepEqual([result.outcome ?? result.reason, phone.log.filter(ONCE).length], [want, taps], `${start}, asked ${smsRequested}`);
    if (taps === 0) assert.deepEqual(phone.log, [], `${start}, asked ${smsRequested}: only looked at`);
  }
});

test('R15: SMS has to wait, so the new code comes by one voice call; its own confirm screen is pressed once, never as an SMS', async () => {
  const screens = { ...EXPIRED, sheet: s('verify-method.sms-used', { [`tap:${W}continue_button`]: 'offer' }) };
  const { phone, result } = await resendWith(screens, 'expired', {}, { callFallback: true });
  assert.deepEqual([result.outcome, phone.log.filter((entry) => /Receive/.test(entry)).length, phone.log.filter(ONCE).length], ['code_requested', 0, 2]);
  const stays = await resendWith({ ...screens, offer: s('sms-send-offer') }, 'expired', {}, { callFallback: true });
  assert.deepEqual([stays.result.status, stays.phone.log.filter((entry) => entry === `offer:tap:${W}primary_button`).length], ['needs_help', 1]);
});

// ---------------------------------------------------------------- the company's callback

const order = { id: 'c0000000-0000-4000-8000-000000000001', company_order_id: '11111111-1111-4111-8111-111111111111', company: 'alpha', queue: 'automation', phone_e164: '+966500000001', state: 'phone_ready', callback_origin: 'https://alpha.example.test', callback_key_secret_name: 'line_service/alpha' };
function callbackTo(answers, options = {}) {
  const bodies = []; const pauses = [];
  const run = advance(order, 'number_sent', {}, {
    resolveSecret: async () => 'synthetic-key', sleep: async (ms) => { pauses.push(ms); }, ...options,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (typeof next === 'number') return next < 400 ? Response.json({ order: { state: 'number_sent' } }) : new Response('', { status: next });
      throw next;
    },
  });
  return { run, bodies, pauses };
}

test('R5: a callback the company did not answer is sent again with the same event id; a refusal is final', async () => {
  for (const answers of [[503, 200], [new TypeError('fetch failed'), 502, 200]]) {
    const tries = answers.length;
    const { run, bodies } = callbackTo([...answers]);
    assert.equal((await run).companyState, 'number_sent');
    assert.equal(bodies.length, tries);
    assert.equal(new Set(bodies.map((body) => body.event_id)).size, 1);
  }
  const dead = callbackTo([503]);
  await assert.rejects(dead.run, (error) => error.status === 503 && error.companyDown === true);
  assert.deepEqual([dead.bodies.length, dead.pauses], [7, [1_000, 3_000, 6_000, 10_000, 15_000, 20_000]]);
  const refused = callbackTo([409]);
  await assert.rejects(refused.run, (error) => error.status === 409 && error.companyDown === undefined);
  assert.equal(refused.bodies.length, 1);
  // Inside the company's own request there is little time: no new try after the limit.
  const short = callbackTo([503], { retryWithinMs: 500 });
  await assert.rejects(short.run);
  assert.equal(short.bodies.length, 1);
});

test('R5: the code request of the company limits its own callback tries to what fits in 15 s', async () => {
  const seen = [];
  const rawBody = JSON.stringify({ code: '123456' });
  const now = Date.now();
  await receive({
    action: 'code', orderId: order.company_order_id, rawBody, headers: signedHeaders('synthetic-key', rawBody, now), now,
    company: { slug: 'alpha', key_secret_name: 'line_service/alpha' }, resolveSecret: async () => 'synthetic-key',
    db: { query: async (text) => ({ rows: /^SELECT \*/.test(text) ? [{ ...order, state: 'waiting_for_code', checklist: [] }] : [] }) },
    phoneStep: async () => {}, advanceOrder: async (_o, state, _d, options) => { seen.push([state, options]); return { ok: true }; },
  });
  assert.deepEqual(seen, [['code_checking', { retryWithinMs: 10_000 }]]);
});

test('20 Dec: "keeps stopping": the message is closed and WhatsApp opened again, twice at most, with nothing asked or typed again', async () => {
  const CLOSE = 'android:id/aerr_close';
  const crashed = { nodes: [{ text: 'WhatsApp Business keeps stopping', clickable: false }, { text: 'App info', resourceId: 'android:id/aerr_app_info' }, { text: 'Close app', resourceId: CLOSE }], on: { [`tap:${CLOSE}`]: 'gone' }, app: 'android' };
  for (const [step, start, after, once] of [['enter_number', 'launcher', 'offer', `offer:tap:${W}primary_button`], ['type_code', 'code', 'code', 'code:type:'], ['link_device', 'pairing', 'pairing', 'pairing:type:']]) {
    for (const [times, status] of [[1, 'done'], [3, 'needs_help']]) {
      let left = times; let back = null;
      const screens = { ...SCREENS, crashed, gone: { nodes: [{ text: 'WA Business' }], app: 'com.android.launcher3', on: {} } };
      const base = createFakeDevice({ screens }, { start });
      const phone = faulty(base);
      const out = { ...phone, openApp: async (...args) => { await phone.openApp(...args); if (base.screen === 'gone') base.jump(left > 0 ? 'crashed' : back); if (back && left > 0) left -= 1; } };
      for (const name of ['tap', 'type']) out[name] = async (...args) => { const before = base.screen; await phone[name](...args); if (before === after && base.screen !== before && back === null) { back = base.screen; left -= 1; base.jump('crashed'); } };
      const result = await runStep(out, step, { phoneE164: NUMBER, code: '123456', getPairingCode: async () => 'ABCD-1234' }, fast);
      const label = `${step}, ${times} crashes`;
      assert.deepEqual([result.status, result.reason ?? null], [status, status === 'done' ? null : 'whatsapp_crashed'], label);
      assert.equal(phone.log.filter((entry) => entry.startsWith(once)).length, 1, label);
    }
  }
});

test('20 Dec: a refused code in words nobody recorded: only a message with one button, OK, after the code was typed; everything else stays unknown', async () => {
  const OKAY = 'android:id/button1';
  const message = (text, ...more) => [{ text, resourceId: 'android:id/message', className: 'TextView', clickable: false, contentDesc: '' }, ...more];
  const button = (text, resourceId = OKAY) => ({ text, resourceId, className: 'Button', clickable: true, contentDesc: '' });
  for (const text of ["That code didn't work", 'This code is not valid', 'Incorrect code', 'The code is wrong', 'الرمز غير صحيح']) assert.equal(refusesCode(message(text, button('OK'))), true, text);
  assert.equal(refusesCode(message('الرمز الذي أدخلته خاطئ', button('حسنًا'))), true);
  for (const [why, nodes] of [
    ['a second button', message("That code didn't work", button('OK'), button('Cancel', 'android:id/button2'))],
    ['a box', message("That code didn't work", button('OK'), { text: '', resourceId: `${W}otp`, className: 'EditText', clickable: true })],
    ['another button', message("That code didn't work", button('Continue'))],
    ['another id', message("That code didn't work", button('OK', `${W}x1`))],
    ['it sends a new one', message("That code didn't work. We will send you a new code", button('OK'))],
    ['it calls', message("That code didn't work. You will get a phone call", button('OK'))],
    ['no word about the code', message('Something went wrong', button('OK'))],
    ['the code did not come', message("The code didn't arrive", button('OK'))],
    ['only the button says it', message('Hello', button('Wrong code'))],
  ]) assert.equal(refusesCode(nodes), false, why);
  const refused = { nodes: message("That code didn't work", button('OK')), on: { [`tap:${OKAY}`]: 'code' } };
  const phone = createFakeDevice({ screens: { ...SCREENS, code: s('code-entry.other-phone', { 'type=000000': 'refused' }), refused } }, { start: 'code' });
  const result = await runStep(phone, 'type_code', { code: '000000' }, fast);
  assert.deepEqual([result.status, result.outcome, phone.screen, phone.typed.length], ['done', 'wrong_code', 'code', 1]);
  // The same message before the robot typed anything, or in another step, is nobody's answer.
  for (const step of ['type_code', 'enter_number', 'link_device']) {
    const early = createFakeDevice({ screens: { ...SCREENS, refused } }, { start: 'refused' });
    const { status } = await runStep(early, step, { phoneE164: NUMBER, code: '123456', getPairingCode: async () => 'ABCD-1234' }, fast);
    assert.deepEqual([status, early.actions.filter((entry) => entry.startsWith('tap'))], ['needs_help', []], step);
  }
  // Left over from before this code was typed, and it goes away by itself: the order goes on and its code is typed once.
  const base = createFakeDevice({ screens: { ...SCREENS, refused } }, { start: 'refused' });
  const passing = { ...base, wait: async (...args) => { if (base.screen === 'refused') base.jump('code'); return base.wait(...args); } };
  const after = await runStep(passing, 'type_code', { code: '123456' }, fast);
  assert.deepEqual([after.status, after.outcome, base.typed.length], ['done', 'registered', 1], after.reason);
});

test('R6: a number the robot typed itself is never cleared as a left-over, also when the phone said FAILED on Next but pressed it and the check shows another digit', async () => {
  // DuoPlus does not promise that FAILED means nothing was pressed; a cloud phone can drop or swap a digit.
  const other = `+96650000000${NUMBER.endsWith('1') ? '2' : '1'}`;
  const wrong = { nodes: SCREENS.confirm.nodes.map((node) => (node.resourceId.endsWith('confirm_phone_number_text_view') ? { ...node, text: other } : node)), on: { 'tap:android:id/button2': 'entry' } };
  const base = createFakeDevice({ screens: { ...SCREENS, wrong, entry: { ...SCREENS.entry, on: { [`tap:${W}registration_submit`]: 'wrong' } } } }, { start: 'entry' });
  let next = 0;
  const phone = { ...base, get screen() { return base.screen; }, tap: async (...args) => {
    await base.tap(...args);
    if (args[0]?.resourceId === `${W}registration_submit` && (next += 1) === 1) throw gatewayError('action_failed');
  } };
  let cleared = 0;
  const result = await runStep(phone, 'enter_number', { phoneE164: NUMBER, clearApp: async () => { cleared += 1; return true; } }, fast);
  assert.equal(cleared, 0, `${result.status} ${result.reason ?? ''}`);
  assert.notEqual(result.outcome, 'code_requested');
});
