// The second press (20 Dec 2026): after a lost answer, 90 s of the very same screen, the press that sends the SMS or the
// typing of the code or pairing code is done once more, and never a third time. Each condition has its own case here.
// Recorded screens on a scripted phone with the test's own clock; nothing is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAIRING_CODE_MS, SECOND_AFTER_MS, SECOND_LOOKS, SECOND_QUIET_MS, runStep, strictPrint } from '../lineService/runner.mjs';
import { automateAfterRegistration, automateNumber, automateSecret } from '../lineService/automate.mjs';
import { stillWantedIn } from '../lineService/index.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { uiNodes } from '../lineService/device.mjs';

const nodesOf = (name) => uiNodes(JSON.parse(readFileSync(new URL(`../lineService/fixtures/recorded/${name}.json`, import.meta.url), 'utf8')).answer);
const W = 'com.whatsapp.w4b:id/';
const NUMBER = '+966500000001';
const s = (name, on = {}) => ({ nodes: nodesOf(name), on });
const SCREENS = {
  launcher: { nodes: [{ text: 'WA Business' }], on: { 'open:com.whatsapp.w4b': 'missed' } },
  missed: s('missed-call-offer', { [`tap:${W}secondary_button`]: 'sheet' }),
  sheet: s('verify-method', { [`tap:${W}continue_button`]: 'offer' }),
  offer: s('sms-send-offer', { [`tap:${W}primary_button`]: 'code' }),
  code: s('code-entry.other-phone', { 'type=123456': 'access' }),
  access: s('allow-access'),
  pin: { nodes: [{ text: 'Two-step verification' }, { text: 'Enter your PIN', className: 'EditText', resourceId: `${W}verify_pin_input`, clickable: true }], on: { 'type=654321': 'access' } },
  pairing: s('pairing-entry.run6', { 'type=ABCD1234': 'linked' }),
  linked: s('linked-devices.run6'),
};
/** The four presses: where the step starts, what the press is, and the order's state in it. */
const KINDS = {
  sheet: { step: 'enter_number', start: 'launcher', press: `sheet:tap:${W}continue_button`, state: 'phone_ready' },
  send: { step: 'enter_number', start: 'launcher', press: `offer:tap:${W}primary_button`, state: 'phone_ready' },
  code: { step: 'type_code', start: 'code', press: 'code:type', state: 'code_checking' },
  pairing: { step: 'link_device', start: 'pairing', press: 'pairing:type', state: 'linking' },
};
const failure = (reason) => Object.assign(new Error(reason), { reason, unknownOutcome: reason === 'unknown_outcome' });

/**
 * Play one step. `press` fails with `fails[n]` at its nth time (it does not reach the phone). `see(nodes, ms, look)` may
 * change or fail what is read after the first press (ms since then); `states` is what the company and Control say.
 */
async function play(t, kind, { fails = ['unknown_outcome'], see = null, states, stillWanted, beforeSecond, waitMs = 3_000, opMs = 3_000, askMs = 0, screens = {}, input = {}, options = {}, ...other } = {}) {
  const { step, start, press, state } = { ...KINDS[kind], ...other };
  t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const base = createFakeDevice({ screens: { ...SCREENS, ...screens } }, { start });
  const at = []; const notes = []; const undone = []; const order = []; let looks = 0;
  const device = { ...base, wait: async (ms) => { t.mock.timers.tick(Math.max(ms, waitMs)); } };
  for (const name of ['tap', 'type']) device[name] = async (...args) => {
    t.mock.timers.tick(opMs);
    if (`${base.screen}:${name}${name === 'tap' ? `:${args[0]?.resourceId ?? args[0]?.text}` : ''}` === press) {
      at.push(Date.now()); order.push('press');
      const reason = fails[at.length - 1];
      if (reason) throw failure(reason);
    }
    return base[name](...args);
  };
  device.readScreen = async () => {
    t.mock.timers.tick(opMs);
    const screen = await base.readScreen();
    if (!at.length || !see) return screen;
    looks += 1;
    const seen = see(screen.nodes, Date.now() - at[0], looks);
    return seen instanceof Error ? Promise.reject(seen) : { ...screen, ...(Array.isArray(seen) ? { nodes: seen } : seen) };
  };
  const wanted = stillWanted === undefined ? async (how) => {
    if (how.ask && at.length) { order.push('ask'); t.mock.timers.tick(askMs); }
    if (how.ask) how.states?.(states ?? { control: state, company: state });
    return null;
  } : stillWanted;
  const result = await runStep(device, step, {
    phoneE164: NUMBER, numberConfirmed: true, code: '123456', pin: '654321', getPairingCode: async () => 'ABCD-1234',
    beforeSecond: beforeSecond ?? (async (name) => { notes.push(name); order.push('note'); return async () => { undone.push(name); }; }), ...input,
  }, { settleMs: 0, pollMs: 3_000, pollLimit: 20, stillWanted: wanted, ...options });
  return { result, presses: at.length, gap: at[1] - at[0], notes, undone, order, typed: base.typed };
}
const each = async (work) => { for (const kind of Object.keys(KINDS)) await work(kind); };
const once = ({ presses, result }, label) => { assert.equal(presses, 1, label); assert.deepEqual([result.status, result.reason], ['needs_help', 'no_answer_from_whatsapp'], label); };

test('second press: lost and nothing changed for 90 s: once more, kept on the order before it, after the company was asked; the step goes on', async (t) => {
  await each(async (kind) => {
    const { result, presses, gap, notes, undone, order } = await play(t, kind);
    assert.deepEqual([presses, result.status], [2, 'done'], `${kind}: ${result.reason}`);
    assert.ok(gap >= SECOND_AFTER_MS && gap < SECOND_AFTER_MS + 25_000, `${kind}: ${gap} ms`);
    assert.deepEqual(notes, [kind]); assert.deepEqual(undone, []);
    const note = order.indexOf('note');
    assert.deepEqual(order.slice(note - 1, note + 2), ['ask', 'note', 'press'], kind);
  });
});

test('second press: never a third, whatever became of the second', async (t) => {
  await each(async (kind) => {
    for (const reason of ['unknown_outcome', 'action_failed', 'network']) {
      const { result, presses, notes } = await play(t, kind, { fails: ['unknown_outcome', reason, 'unknown_outcome'], options: { pollLimit: 60 } });
      assert.deepEqual([presses, notes.length, result.status, result.reason, result.unknownOutcome], [2, 1, 'needs_help', 'no_answer_from_whatsapp', true], `${kind} ${reason}`);
    }
  });
});

test('second press: not after a refusal or any other failure than a lost answer, and not after a press that was answered', async (t) => {
  await each(async (kind) => {
    for (const reason of ['action_failed', 'not_ready', 'agent_failed', 'network']) once(await play(t, kind, { fails: [reason] }), `${kind} ${reason}`);
    const answered = await play(t, kind, { fails: [], screens: { [{ send: 'offer' }[kind] ?? kind]: { nodes: SCREENS[{ send: 'offer' }[kind] ?? kind].nodes, on: {} } } });
    assert.deepEqual([answered.presses, answered.result.status], [1, 'needs_help'], kind);
  });
});

test('second press: one difference on one look ends it for good, also when the old screen comes back', async (t) => {
  const changes = {
    'a spinner': (nodes) => [...nodes, { text: '', resourceId: `${W}progress_bar`, className: 'ProgressBar', clickable: false, contentDesc: '' }],
    'a control that cannot be pressed any more': (nodes) => nodes.map((node) => (node.clickable ? { ...node, clickable: false } : node)),
    'a notice': (nodes) => [...nodes, { text: 'Something went wrong', resourceId: '', className: 'TextView', clickable: false, contentDesc: '' }],
    'other words': (nodes) => nodes.map((node, index) => (index === nodes.length - 1 ? { ...node, text: `${node.text} now` } : node)),
    'an unknown screen': () => [{ text: 'Rate us', resourceId: '', className: 'TextView', clickable: false, contentDesc: '' }],
    'an empty screen': () => [],
    'another app in front': () => ({ app: 'com.android.systemui' }),
  };
  await each(async (kind) => {
    for (const [name, change] of Object.entries(changes)) for (const look of [1, 5]) {
      const { presses, notes } = await play(t, kind, { see: (nodes, _ms, n) => (n === look ? change(nodes) : nodes) });
      assert.deepEqual([presses, notes], [1, []], `${kind}: ${name} at look ${look}`);
    }
  });
  for (const kind of ['code', 'pairing']) for (const text of ['1', '12', '••']) {
    const { presses } = await play(t, kind, { see: (nodes, _ms, n) => (n === 5 ? nodes.map((node) => (/EditText/.test(node.className) ? { ...node, text } : node)) : nodes) });
    assert.equal(presses, 1, `${kind}: ${text} in the box`);
  }
});

test('second press: a running countdown is no difference, a digit in a field is', async (t) => {
  const count = (nodes, n) => [...nodes, { text: `Resend in 0:${String(99 - n).padStart(2, '0')}`, resourceId: '', className: 'TextView', clickable: false, contentDesc: '' }];
  const { presses } = await play(t, 'code', { screens: { code: { nodes: count(SCREENS.code.nodes, 0), on: SCREENS.code.on } }, see: (nodes, _ms, n) => [...nodes.slice(0, -1), count([], n)[0]] });
  assert.equal(presses, 2);
  const field = (text) => strictPrint({ nodes: [{ text, className: 'EditText' }] });
  assert.notEqual(field('1'), field('2'));
});

test('second press: after a failed read near the end the robot looks 15 s longer; too few looks are not enough', async (t) => {
  await each(async (kind) => {
    let failed = null;
    const { presses, gap } = await play(t, kind, { opMs: 1_000, see: (nodes, ms) => { if (ms >= 80_000 && failed === null) { failed = ms; return failure('screen_unreadable'); } return nodes; } });
    assert.equal(presses, 2, kind);
    assert.ok(gap >= failed + SECOND_QUIET_MS, `${kind}: failed at ${failed}, pressed at ${gap}`);
    // Slow looks, 37 s apart: 90 s are over after the third.
    const slow = await play(t, kind, { waitMs: 34_000, input: { getPairingCode: async () => 'ABCD-1234' } });
    if (kind === 'pairing') assert.equal(slow.presses, 1, 'the code is too old by then');
    else { assert.equal(slow.presses, 2, kind); assert.ok(slow.gap >= SECOND_LOOKS * 37_000, `${kind}: ${slow.gap}`); }
  });
});

test('second press: the company must answer, and both must say the order stands where the step works; cancelled stops the run', async (t) => {
  await each(async (kind) => {
    const { state } = KINDS[kind];
    once(await play(t, kind, { stillWanted: null }), `${kind}: nobody to ask`);
    once(await play(t, kind, { stillWanted: async ({ silent }) => { silent?.(); return null; } }), `${kind}: silent`);
    for (const states of [{ control: state, company: 'needs_help' }, { control: 'needs_help', company: state }, { control: 'needs_help', company: 'needs_help' }, { control: 'live', company: 'live' }]) {
      const played = await play(t, kind, { states });
      once(played, `${kind}: ${JSON.stringify(states)}`); assert.deepEqual(played.notes, []);
    }
    let lost = false;
    const cancelled = await play(t, kind, { see: (nodes, ms) => { lost = ms > 80_000; return nodes; }, stillWanted: async ({ ask, states }) => { if (ask && lost) return 'cancelled'; states?.({ control: state, company: state }); return null; } });
    assert.deepEqual([cancelled.presses, cancelled.result.outcome, cancelled.notes.length], [1, 'cancelled', 0], kind);
  });
  for (const kind of ['sheet', 'send']) assert.equal((await play(t, kind, { states: { control: 'number_sent', company: 'number_sent' } })).presses, 2);
  // Each state belongs to its own press.
  assert.equal((await play(t, 'code', { states: { control: 'linking', company: 'linking' } })).presses, 1);
  assert.equal((await play(t, 'pairing', { states: { control: 'code_checking', company: 'code_checking' } })).presses, 1);
});

test('second press: a company that takes long to answer: the screen is looked at again first', async (t) => {
  let slow = true;
  const { presses, order } = await play(t, 'send', { stillWanted: async ({ ask, states }) => {
    if (!ask) return null;
    if (Date.now() > 1_090_000 && slow) { slow = false; t.mock.timers.tick(SECOND_QUIET_MS); }
    states?.({ control: 'phone_ready', company: 'phone_ready' });
    return null;
  } });
  assert.equal(slow, false); assert.equal(presses, 2); assert.ok(order.includes('note'));
  let asked = null;
  const moved = await play(t, 'send', { see: (nodes) => (asked ? [] : nodes), stillWanted: async ({ ask, states }) => { if (ask && Date.now() > 1_090_000) { asked = true; t.mock.timers.tick(SECOND_QUIET_MS); } states?.({ control: 'phone_ready', company: 'phone_ready' }); return null; } });
  assert.equal(moved.presses, 1, 'the new look shows something else');
});

test('second press: only with its note on the order; a note that is there already, or cannot be kept, means no; never sent takes it back', async (t) => {
  await each(async (kind) => {
    once(await play(t, kind, { beforeSecond: async () => null }), `${kind}: done before`);
    once(await play(t, kind, { beforeSecond: async () => { throw new Error('database'); } }), `${kind}: not kept`);
    once(await play(t, kind, { input: { beforeSecond: undefined } }), `${kind}: nowhere to keep it`);
    const { presses, undone, result } = await play(t, kind, { fails: ['unknown_outcome', 'time_budget'] });
    assert.deepEqual([presses, undone, result.reason], [2, [kind], 'time_budget'], kind);
  });
});

test('second press: not into a box something stands in from the start, not on a sheet that stopped offering the SMS, not with an old pairing code', async (t) => {
  for (const kind of ['code', 'pairing']) {
    const filled = { nodes: SCREENS[kind].nodes.map((node) => (/EditText/.test(node.className) ? { ...node, text: '1' } : node)), on: SCREENS[kind].on };
    once(await play(t, kind, { screens: { [kind]: filled } }), kind);
  }
  // The sheet changed between the choice of SMS and Continue: what the robot looks at from then on offers no SMS.
  const waiting = SCREENS.sheet.nodes.map((node, index, all) => (all[index - 1]?.text === 'Receive SMS' ? { ...node, text: 'Try again in 5 minutes' } : node));
  const sheet = await play(t, 'sheet', { screens: { sheet: { nodes: SCREENS.sheet.nodes, on: { 'tap:Receive SMS': 'tired' } }, tired: { nodes: waiting, on: { [`tap:${W}continue_button`]: 'offer' } } }, press: `tired:tap:${W}continue_button` });
  assert.equal(sheet.presses, 1);
  const cut = SCREENS.offer.nodes.map((node) => (/description$/.test(node.resourceId) ? { ...node, text: "We'll send you a 6-digit code by SMS to +966 59 99..." } : node));
  assert.equal((await play(t, 'send', { screens: { offer: { nodes: cut, on: SCREENS.offer.on } } })).presses, 0, 'another number on the send screen');
  // The last look before the first press already shows another number: never a second one.
  const offer = { nodes: SCREENS.offer.nodes, on: SCREENS.offer.on };
  let asks = 0;
  const changed = await play(t, 'send', { screens: { offer }, stillWanted: async ({ ask, silent, states }) => {
    if (!ask) return null;
    asks += 1;
    if (asks === 2) { offer.nodes = cut; silent(); return null; }
    states?.({ control: 'phone_ready', company: 'phone_ready' });
    return null;
  } });
  assert.deepEqual([changed.presses, changed.notes], [1, []], 'the send screen shows another number by then');
  const old = await play(t, 'pairing', { input: { getPairingCode: async () => { t.mock.timers.tick(PAIRING_CODE_MS - SECOND_AFTER_MS); return 'ABCD-1234'; } } });
  assert.deepEqual([old.presses, old.notes], [1, []], 'older than two minutes');
});

test('second press: never for a voice call, a PIN, the new SMS after an expired code, or what the AI helper pressed or typed', async (t) => {
  const waiting = SCREENS.sheet.nodes.map((node, index, all) => (all[index - 1]?.text === 'Receive SMS' ? { ...node, text: 'Try again in 5 minutes' } : node));
  const voice = await play(t, 'sheet', { screens: { sheet: { nodes: waiting, on: SCREENS.sheet.on } }, options: { callFallback: true } });
  assert.equal(voice.presses, 1, 'voice call');
  const confirm = await play(t, 'send', { screens: { sheet: { nodes: waiting, on: SCREENS.sheet.on } }, options: { callFallback: true } });
  assert.equal(confirm.presses, 1, 'the confirm screen of a voice call');
  for (const states of [undefined, { control: 'pin_needed', company: 'pin_needed' }]) assert.equal((await play(t, 'code', { step: 'type_pin', start: 'pin', press: 'pin:type', states })).presses, 1, 'PIN');
  for (const [start, press] of [['sheet', KINDS.sheet.press], ['offer', KINDS.send.press]]) {
    assert.equal((await play(t, 'sheet', { step: 'resend_code', start, press })).presses, 1, `new SMS, ${start}`);
  }
  const strange = { nodes: [{ text: 'Get your code', className: 'TextView', clickable: false }, { text: 'Continue', resourceId: `${W}odd`, className: 'Button', clickable: true }], on: { [`tap:${W}odd`]: 'code' } };
  const helper = { judge: async () => {}, decide: async () => ({ action: 'tap', selector: { resourceId: `${W}odd`, text: 'Continue' } }) };
  const helped = await play(t, 'send', { screens: { missed: { ...strange } }, press: `missed:tap:${W}odd`, options: { screenHelper: helper } });
  assert.ok(helped.presses <= 1 && helped.notes.length === 0, `${helped.presses} by the helper`);
});

test('second press: a later run never makes it, and one order has one of each kind, over all its runs', async (t) => {
  for (const [kind, run, state] of [['send', automateNumber, 'phone_ready'], ['code', (context) => automateSecret(context, 'code', '123456'), 'code_checking'], ['pairing', automateAfterRegistration, 'linking']]) {
    const { start, press } = KINDS[kind];
    const runs = [];
    const order = { id: 'o1', state, phone_e164: NUMBER, automation: { number_confirmed: { number: NUMBER, phone: null } } };
    const marks = [];
    for (let round = 0; round < 2; round += 1) {
      t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
      const base = createFakeDevice({ screens: SCREENS }, { start }); let presses = 0;
      const device = { ...base, wait: async (ms) => { t.mock.timers.tick(Math.max(ms, 3_000)); } };
      for (const name of ['tap', 'type']) device[name] = async (...args) => {
        if (`${base.screen}:${name}${name === 'tap' ? `:${args[0]?.resourceId}` : ''}` === press) { presses += 1; marks.push(`press ${JSON.stringify(Object.keys(order.automation.second_press ?? {}))}`); throw failure('unknown_outcome'); }
        return base[name](...args);
      };
      await run({
        order, device, runOptions: { settleMs: 0, pollMs: 3_000 }, advanceOrder: async () => {}, saveHelp: async () => {}, getPairingCode: async () => 'ABCD-1234',
        stillWanted: async (_order, how) => { how?.states?.({ control: state, company: state }); return null; },
        mark: async (_order, patch) => { order.automation = { ...order.automation, ...patch }; },
      });
      runs.push(presses);
      // A person let the robot start the step again: the note of the first request is gone, the second press's stays.
      for (const name of ['sms_requested', 'pairing_typed_at', 'typed', 'help']) delete order.automation[name];
    }
    assert.deepEqual(runs, [2, 1], kind);
    assert.equal(marks[1], `press ["${kind}"]`, 'kept before it was done');
  }
});

test('second press: where the order stands is told only when the company answered', async () => {
  const row = { state: 'linking', run: null };
  const db = { query: async () => ({ rows: [row] }) };
  const ask = async (companyState) => { const told = []; const stop = await stillWantedIn(db, { companyState })({ id: 'o1' }, { ask: true, states: (states) => told.push(states) }); return [stop, told]; };
  assert.deepEqual(await ask(async () => 'linking'), [null, [{ control: 'linking', company: 'linking' }]]);
  assert.deepEqual(await ask(async () => 'checking_number'), [null, [{ control: 'linking', company: 'checking_number' }]]);
  assert.deepEqual(await ask(async () => { throw new Error('down'); }), [null, []]);
  assert.deepEqual(await ask(async () => null), [null, []]);
});
