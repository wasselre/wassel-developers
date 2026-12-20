// 20 Dec 2026, what a fresh reviewer and 1,200 unseen orders found (section T of the builder's notes): one group per fix.
// Screens are recordings where one is named, otherwise made up; nothing is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { refusesCode, runStep, showsLongNumber } from '../lineService/runner.mjs';
import { automateAfterRegistration, automateNumber, automateSecret } from '../lineService/automate.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { uiNodes } from '../lineService/device.mjs';
import { candidates, createScreenHelper, isDangerous, masked, normalise, selectorOf, tapRule } from '../lineService/screenHelper.mjs';

const nodesOf = (name) => uiNodes(JSON.parse(readFileSync(new URL(`../lineService/fixtures/recorded/${name}.json`, import.meta.url), 'utf8')).answer);
const W = 'com.whatsapp.w4b:id/';
const NUMBER = '+966500000001';
const fast = { settleMs: 0, pollMs: 0, pollLimit: 4 };
const node = (text, id, className, clickable) => ({ text, contentDesc: '', resourceId: !id || id.includes(':') ? id : `${W}${id}`, className, clickable, bounds: '' });
const say = (text, id = '') => node(text, id, 'TextView', false);
const button = (text, id = 'odd_button') => node(text, id, 'Button', true);
const box = (text, id = 'odd_box') => node(text, id, 'EditText', true);
const tapsOf = (device) => device.actions.filter((entry) => /^(tap|type|back)/.test(entry));

/** A stand-in for the AI: its nth answer is the nth of `answers` (a label to tap, or a decision); `think` runs before each. */
const picks = (answers, think = () => {}) => {
  let turn = 0;
  return {
    forgotten: 0,
    async decide({ nodes }) {
      const answer = answers[Math.min(turn, answers.length - 1)]; turn += 1;
      think(turn);
      if (typeof answer !== 'string') return answer;
      const found = candidates(nodes).find((item) => (item.text || item.contentDesc) === answer);
      return found ? { action: 'tap', selector: selectorOf(found) } : { action: 'hand_over', reason: 'not_there' };
    },
    async judge() {}, async stepFailed() {}, forget() { this.forgotten += 1; },
  };
};

// ---- 1. The screen is read again between the helper's answer and the phone.

test('fix 1: the screen changed while the AI was thinking: its tap, typing or Back does not land on the new screen', async () => {
  for (const answer of ['OK', { action: 'back' }, { action: 'type', selector: { resourceId: `${W}some_box` }, value: 'business_name' }]) {
    const notice = { nodes: [say('Keep this phone nearby'), button('OK', 'primary_button'), ...(answer === 'OK' ? [] : [box('', 'some_box')])], on: {} };
    const next = { nodes: [say('Something else entirely'), button('Continue', 'primary_button')], on: {} };
    const device = createFakeDevice({ screens: { notice, next } }, { start: 'notice' });
    const helper = picks([answer, { action: 'hand_over', reason: 'stop' }], (turn) => { if (turn === 1) device.jump('next'); });
    const result = await runStep(device, 'set_profile', { businessName: 'Test' }, { ...fast, screenHelper: helper });
    assert.deepEqual(tapsOf(device), [], JSON.stringify(answer));
    assert.deepEqual([result.reason, helper.forgotten], ['unexpected_screen:stop', 1]);
  }
});

test('fix 1: the one request too: a send screen that went away while the AI was thinking is not pressed, and nothing is kept', async () => {
  const entry = { nodes: nodesOf('phone-entry.fresh'), on: { [`tap:${W}registration_submit`]: 'odd' } };
  const odd = { nodes: [say("We'll send you a code by SMS"), button('Continue')], on: {} };
  const next = { nodes: [say('Something else entirely'), button('Continue')], on: {} };
  const kept = [];
  const device = createFakeDevice({ screens: { entry, odd, next } }, { start: 'entry' });
  await runStep(device, 'enter_number', { phoneE164: NUMBER, beforeRequest: async (kind) => { kept.push(kind); return async () => {}; } },
    { ...fast, screenHelper: picks(['Continue', { action: 'hand_over', reason: 'stop' }], (turn) => { if (turn === 1) device.jump('next'); }) });
  assert.deepEqual([kept, device.actions.includes(`tap:${W}odd_button`)], [[], false]);
});

test('fix 1: a button that only looks the same is not enough, a running countdown is', async () => {
  const play = async (after) => {
    const odd = { nodes: [say('Something new, 59 s'), button('Not now')], on: {} };
    const device = createFakeDevice({ screens: { odd, later: { nodes: after, on: {} } } }, { start: 'odd' });
    await runStep(device, 'set_profile', { businessName: 'Test' }, { ...fast, screenHelper: picks(['Not now', { action: 'hand_over', reason: 'stop' }], (turn) => { if (turn === 1) device.jump('later'); }) });
    return tapsOf(device).length;
  };
  assert.equal(await play([say('Something new, 58 s'), button('Not now')]), 1);
  assert.equal(await play([say('Something else, 58 s'), button('Not now')]), 0);
  assert.equal(await play([say('Something new, 58 s'), button('Not now'), box('')]), 0);
});

test('fix 1: a tap that was never made is not learned as one that worked', async () => {
  const records = [];
  const store = { lookup: async () => [], record: async (row) => { records.push(row.outcome); } };
  const ai = { messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ action: 'tap', target: 0, value: 'none', reason: 'x' }) }] }) } };
  const real = createScreenHelper({ client: ai, store });
  const device = createFakeDevice({ screens: { odd: { nodes: [say('Something new'), button('Not now')] }, home: { nodes: nodesOf('home.run6') } } }, { start: 'odd' });
  const helper = { ...real, async decide(input) { const answer = await real.decide(input); device.jump('home'); return answer; } };
  const result = await runStep(device, 'set_profile', { businessName: 'Test' }, { ...fast, screenHelper: helper });
  assert.deepEqual([result.outcome, tapsOf(device), records], ['profile_set', [], []]);
});

// ---- 2. One list of allowed buttons, in every phase and on known and unknown screens.

const P = { step: 'set_profile', asked: true }; const L = { step: 'link_device', asked: true }; const C = { step: 'type_code', asked: true };
const TYPED = { step: 'enter_number', asked: false, numberTyped: true }; const BEFORE = { step: 'enter_number', asked: false, numberTyped: false };
/** What the rule says when this label is pressed ('not offered': the AI is not even shown it). */
const ruleFor = (nodes, label, phase) => {
  const found = candidates(nodes).find((item) => (item.text || item.contentDesc || item.resourceId) === label);
  return found ? tapRule({ nodes, selector: selectorOf(found), ...phase }) : 'not offered';
};
const notPressed = (nodes, label, phase) => assert.notEqual(ruleFor(nodes, label, phase), 'act', `${phase.step}: ${label} on ${nodes.map((n) => n.text).join(' / ')}`);

test('fix 2: a text box on the page opens nothing: only its Next or Continue, and not when the page speaks of sending', () => {
  for (const label of ['Send code', 'Resend SMS', 'Ring me', 'OK', 'Yes', 'Done', 'Verify']) {
    for (const phase of [TYPED, BEFORE]) assert.equal(ruleFor([say('Enter your number'), box('500000001'), button(label)], label, phase), 'refuse', label);
  }
  for (const label of ['Next', 'Continue', 'التالي', 'متابعة']) {
    assert.equal(ruleFor([say('Enter your number'), box('500000001'), button(label)], label, TYPED), 'act', label);
    for (const words of ['We will send an SMS to this number', 'WhatsApp will call you', 'سنرسل إليك رسالة نصية']) assert.equal(ruleFor([say(words), box('500000001'), button(label)], label, TYPED), 'refuse', `${words}: ${label}`);
  }
  assert.equal(ruleFor([say('Type the code'), box('Code', 'otp'), button('Next')], 'Next', C), 'refuse');
});

test('fix 2: two controls with one id are never told apart by the phone: refused in every phase, also for the robot\'s own words', () => {
  for (const phase of [TYPED, BEFORE, P, L, C]) {
    for (const known of [false, true]) {
      for (const other of ['Delete my account', 'Send SMS', 'Log out']) for (const label of ['OK', 'Skip', 'Close']) {
        assert.equal(ruleFor([say('Something new'), button(other, 'btn'), button(label, 'btn')], label, { ...phase, known }), 'refuse', `${phase.step} ${label}/${other}`);
      }
    }
  }
  assert.equal(ruleFor([say('Link a device'), say('Link a device')], 'Link a device', { ...L, known: true }), 'refuse', 'two rows with the same words');
});

test('fix 2: on a page that names a deletion, money, access, a call or another number only the ways out are pressed', () => {
  const pages = ['Changing your phone number will migrate your account info', 'Deleting your account will erase your message history', 'You will be logged out on this phone', 'Get Meta Verified',
    'SAR 55.00/month. Renews until cancelled', 'Start your free trial', 'Then billed every month', 'Pay now and save', 'Choose a subscription', 'WhatsApp will call you now', 'Allow WhatsApp to access your contacts',
    'WhatsApp needs access to your photos', 'Let WhatsApp manage your calls', 'Add another account', 'Reset your settings', 'Move your chats to another phone', 'Update WhatsApp now',
    'السماح بالوصول', 'حذف حسابك', 'سيتم تسجيل خروجك', 'تغيير رقم الهاتف', 'اشترك الآن', '55 ر.س شهريًا', 'ادفع الآن', 'سنتصل بك الآن', 'إضافة حساب آخر'];
  for (const words of pages) {
    for (const phase of [P, L, TYPED, BEFORE, { ...P, known: true }]) {
      for (const label of ['Continue', 'Next', 'OK', 'Done', 'متابعة', 'حسنًا']) notPressed([say(words), button(label)], label, phase);
    }
    for (const label of ['Not now', 'Cancel', 'ليس الآن']) assert.equal(ruleFor([say(words), button(label)], label, P), 'act', `${words}: ${label}`);
  }
  // In a button's own words or a description it counts as well.
  notPressed([button('Delete my account', 'a'), button('Continue', 'b')], 'Continue', P);
  notPressed([{ ...say(''), contentDesc: 'Payment' }, button('Continue')], 'Continue', P);
});

test('fix 2: before the first request the same short list holds: nothing without words, no "Yes", no other wording', () => {
  for (const phase of [TYPED, BEFORE]) {
    for (const label of ['Phone me', 'Ring me', 'هاتفني', 'Yes', 'نعم', 'No', 'Go', 'Try it', 'Accept', 'Se​nd S​MS', 'De​lete account', 'Try again']) notPressed([say('Something new'), button(label)], label, phase);
    assert.equal(tapRule({ nodes: [say('Something new'), button('')], selector: { resourceId: `${W}odd_button` }, ...phase }), 'refuse');
    assert.equal(tapRule({ nodes: [say('Something new'), say('Close')], selector: { text: 'Close', byPosition: true }, ...phase }), 'refuse');
    for (const label of ['Not now', "Don't allow", 'عدم السماح']) assert.equal(ruleFor([say('Something new'), button(label)], label, phase), 'act', label);
    // Changed by review 17 (I2). Was: 'act' in both phases. Now, once the number is typed, going on may send the SMS
    // whatever the page says: the order's one request ('request': number check, kept first, company asked), or a person.
    for (const label of ['OK', 'Next', 'Continue', 'حسنًا', 'التالي']) assert.equal(ruleFor([say('Something new'), button(label)], label, phase), phase === TYPED ? 'request' : 'act', label);
    assert.equal(ruleFor([say('Something new'), button('Got it')], 'Got it', phase), phase === TYPED ? 'refuse' : 'act');
  }
  for (const label of ['Agree and continue', 'AGREE AND CONTINUE', 'موافقة ومتابعة']) { assert.equal(ruleFor([say('Welcome'), button(label)], label, BEFORE), 'act'); notPressed([say('Welcome'), button(label)], label, TYPED); }
});

test('fix 2: the first SMS on a changed screen: a short list too, once the number is in, never next to a box, a call or a danger', () => {
  for (const words of ['We will text you the digits', "We'll send you a 6-digit code", 'Your code goes to this phone', 'Verification', 'سيصلك رمز']) {
    for (const label of ['Continue', 'Next', 'OK', 'Send', 'Send SMS', 'متابعة', 'إرسال']) {
      assert.equal(ruleFor([say(words), button(label)], label, TYPED), 'request', `${words}: ${label}`);
      assert.equal(ruleFor([say(words), button(label)], label, BEFORE), 'refuse');
      assert.equal(ruleFor([say(words), box(''), button(label)], label, TYPED), 'refuse');
      assert.equal(ruleFor([say(words), say('or get a voice call'), button(label)], label, TYPED), 'refuse');
      assert.equal(ruleFor([say(words), say('SAR 5 will be charged'), button(label)], label, TYPED), 'refuse');
      assert.equal(ruleFor([say(words), button(label), button('Close')], label, TYPED), 'refuse', 'shared id');
    }
    for (const label of ['Yes', 'Go', 'Resend', 'Give it another go']) assert.equal(ruleFor([say(words), button(label)], label, TYPED), 'refuse', label);
  }
});

test('fix 2: the robot\'s own buttons count on a known screen only, and not by an id WhatsApp uses everywhere', () => {
  const known = (nodes, label, phase) => ruleFor(nodes, label, { ...phase, known: true });
  assert.equal(known(nodesOf('allow-access').filter((n) => n.text !== 'Skip'), 'Continue', P), 'refuse', 'Allow access without its Skip');
  assert.equal(known(nodesOf('allow-access'), 'Continue', P), 'refuse');
  assert.equal(known(nodesOf('allow-access'), 'Skip', P), 'act');
  assert.notEqual(known(nodesOf('camera-permission'), 'Continue', L), 'act');
  assert.equal(known(nodesOf('camera-permission'), 'Not now', L), 'act');
  assert.equal(known(nodesOf('linked-devices.run6'), 'Link a device', L), 'act');
  for (const id of ['primary_button', 'secondary_button', 'ok', 'cancel', 'continue_button']) for (const is of [true, false]) {
    assert.equal(tapRule({ nodes: [button('', id)], selector: { resourceId: `${W}${id}` }, ...P, known: is }), 'refuse', id);
  }
  // What is on the danger list is refused here too, whoever asks for it.
  for (const text of ['Wrong number?', 'Delete', 'Allow']) assert.equal(tapRule({ nodes: [button(text)], selector: { text }, ...P, known: true }), 'refuse', text);
});

test('fix 2: invisible characters inside a word do not hide it', () => {
  assert.equal(normalise('De​lete‏ ac­count'), 'Delete account');
  assert.equal(isDangerous({ text: 'De​lete account' }), true);
  assert.equal(masked('wait 22 hours, code 123456'), 'wait 22 hours, code #', 'waiting times are still kept');
});

test('fix 2: what a button does is read from its words and its id, also when the page says nothing about a code', () => {
  const on = (label, id, phase, words = 'Almost done') => tapRule({ nodes: [say(words), button(label, id)], selector: selectorOf(button(label, id)), ...phase });
  // "Send" alone is this order's one request; before the number is in, and after the request, it is refused.
  assert.deepEqual([TYPED, BEFORE, P, L, C].map((phase) => on('Send', 'odd_button', phase)), ['request', 'refuse', 'refuse', 'refuse', 'refuse']);
  // A harmless word over an id that sends: the request, or nothing. Never an ordinary tap.
  for (const id of ['resend_sms', 'send_code', 'request_new_code']) {
    assert.deepEqual([TYPED, BEFORE, P, L].map((phase) => on('Next', id, phase)), ['request', 'refuse', 'refuse', 'refuse'], id);
    for (const label of ['Not now', 'Cancel', 'Close', 'ليس الآن']) for (const phase of [TYPED, BEFORE, P, L]) assert.equal(on(label, id, phase), 'refuse', `${label} ${id}`);
  }
  // The same for an id on the danger list.
  for (const id of ['delete_account', 'call_me_button', 'log_out', 'change_number', 'wrong_phone_number', 'permission_allow_button']) for (const label of ['OK', 'Next', 'Continue']) for (const phase of [TYPED, BEFORE, P, L, { ...P, known: true }]) assert.equal(on(label, id, phase), 'refuse', `${label} ${id}`);
});

test('fix 2: after the registration too: beside a text box only Next and Continue', () => {
  for (const phase of [P, L]) {
    for (const label of ['OK', 'Done', 'Save', 'Finish', 'Got it', 'حفظ', 'تم']) assert.equal(ruleFor([say('Something new'), box(''), button(label)], label, phase), 'refuse', label);
    for (const label of ['Next', 'Continue', 'التالي', 'متابعة']) assert.equal(ruleFor([say('Something new'), box(''), button(label)], label, phase), 'act', label);
  }
  assert.equal(ruleFor([say('Something new'), box(''), button('Property')], 'Property', P), 'refuse');
});

test('fix 2: a row tapped by its position needs exactly its words: a longer row beside it is another one', () => {
  const rows = [say('Link a device'), say('Link a device with a phone number')];
  assert.equal(ruleFor(rows, 'Link a device', { ...L, known: true }), 'act');
});

// ---- 3. No SMS and no call for a number the phone has not shown to be this order's.

const s = (name, on = {}) => ({ nodes: nodesOf(name), on });
const shows = (name, number, on) => ({ nodes: nodesOf(name).map((n) => (/confirm_phone_number_text_view$/.test(n.resourceId) ? { ...n, text: number } : n)), on });
/** From the number screen to the code; "check" is the number check, which reads "number" (what the phone made of it). */
const way = ({ number = '+966 50 000 0001', check = null, after = 'missed' } = {}) => ({
  welcome: s('welcome.fresh', { ['tap:' + W + 'eula_accept']: 'entry' }),
  entry: s('phone-entry.fresh', { ['tap:' + W + 'registration_submit']: 'check' }),
  check: check ?? shows('confirm-number', number, { 'tap:android:id/button1': after, 'tap:android:id/button2': 'entry' }),
  missed: s('missed-call-offer', { ['tap:' + W + 'secondary_button']: 'sheet' }),
  sheet: s('verify-method', { ['tap:' + W + 'continue_button']: 'offer' }),
  offer: s('sms-send-offer', { ['tap:' + W + 'primary_button']: 'code' }),
  code: s('code-entry.other-phone'),
});
const enter = async (screens, start, { input = {}, options = {} } = {}) => {
  const device = createFakeDevice({ screens }, { start });
  const kept = []; const confirmed = []; let cleared = 0;
  const result = await runStep(device, 'enter_number', { phoneE164: NUMBER, beforeRequest: async (kind) => { kept.push(kind); return async () => {}; },
    confirmNumber: async (yes) => { confirmed.push([yes, device.screen]); }, clearApp: async () => { cleared += 1; device.jump('welcome'); return true; }, ...input }, { ...fast, ...options });
  return { end: result.outcome ?? result.reason, kept, confirmed, cleared, device };
};

test('fix 3: the number check shows exactly this number: confirmed before Yes, then the SMS is asked for', async () => {
  const run = await enter(way(), 'entry');
  assert.deepEqual([run.end, run.kept, run.confirmed, run.cleared], ['code_requested', ['sheet', 'send'], [[true, 'check']], 0]);
});

test('fix 3: no number check was seen: neither the method sheet nor the send screen is pressed', async () => {
  for (const after of ['missed', 'sheet', 'offer']) {
    const screens = way(); screens.entry.on['tap:' + W + 'registration_submit'] = after;
    const run = await enter(screens, 'entry');
    assert.deepEqual([run.end, run.kept], ['number_not_confirmed', []], after);
    for (const id of ['continue_button', 'primary_button']) assert.equal(run.device.actions.includes('tap:' + W + id), false, after);
  }
  // The same without a check, but the send screen itself shows the whole number.
  const whole = (text) => { const screens = way(); screens.entry.on['tap:' + W + 'registration_submit'] = 'offer'; screens.offer.nodes = screens.offer.nodes.map((n) => (/description$/.test(n.resourceId) ? { ...n, text } : n)); return screens; };
  assert.equal((await enter(whole("We'll send you a 6-digit code by SMS to +966 50 000 0001"), 'entry')).end, 'code_requested');
  assert.equal((await enter(whole("We'll send you a 6-digit code by SMS to +966 50 000 00..."), 'entry')).end, 'number_not_confirmed');
  assert.notEqual((await enter(whole("We'll send you a 6-digit code by SMS to +971 50 000 0001"), 'entry')).end, 'code_requested');
});

test('fix 3: another wording of the number check, and a number the phone typed wrong: the helper never answers it', async () => {
  for (const [title, yes] of [['Is this your number?', 'Yes'], ['Check your number', 'OK'], ['Your number', 'Continue'], ['هل هذا رقمك؟', 'متابعة']]) {
    for (const shown of [[say('+966 50 000 0009')], [say('+966 50 000 0001')], [say('+966'), say('50 000 0009')], [say('50'), say('000'), say('0009')], [say('٥٠ ٠٠٠ ٠٠٠٩')], [{ ...say(''), contentDesc: '+966500000009' }]]) {
      let asked = 0;
      const check = { nodes: [say(title), ...shown, button(yes)], on: { ['tap:' + W + 'odd_button']: 'missed' } };
      const helper = picks([yes], () => { asked += 1; });
      const run = await enter(way({ check }), 'entry', { options: { screenHelper: helper } });
      assert.deepEqual([run.end, run.kept, asked], ['number_not_confirmed', [], 0], title);
    }
  }
  assert.equal(showsLongNumber([say('Please wait 22 hours, 42 minutes'), box('500000001'), say('6-digit code')]), false);
});

test('fix 3: a changed send screen is pressed only for a confirmed number', async () => {
  const odd = { nodes: [say('Almost there'), say('We will text a code to the number you entered'), button('Continue')], on: { ['tap:' + W + 'odd_button']: 'code' } };
  for (const [first, end, kept] of [['check', 'code_requested', ['send']], ['odd', 'number_not_confirmed', []]]) {
    const screens = { ...way({ after: 'odd' }), odd }; screens.entry.on['tap:' + W + 'registration_submit'] = first;
    const run = await enter(screens, 'entry', { options: { screenHelper: picks(['Continue']) } });
    assert.deepEqual([run.end, run.kept], [end, kept], first);
  }
});

test('fix 3: a later run of the same order goes on from where the number was confirmed; without that it starts over, as before', async () => {
  for (const start of ['missed', 'sheet', 'offer']) {
    const on = await enter(way(), start, { input: { numberConfirmed: true } });
    assert.deepEqual([on.end, on.cleared, on.kept.at(-1)], ['code_requested', 0, 'send'], start);
    const over = await enter(way(), start);
    assert.deepEqual([over.end, over.cleared], ['code_requested', 1], start);
  }
  // The number check itself, left open with exactly this number: answered. With another one: cleared.
  const ours = await enter(way(), 'check');
  assert.deepEqual([ours.end, ours.cleared, ours.confirmed], ['code_requested', 0, [[true, 'check']]]);
  const others = { ...way({ number: '+966 51 111 1111' }) };
  assert.equal((await enter(others, 'check')).cleared, 1);
  // A confirmed number asked for nothing yet: a code screen is still not this order's.
  const code = await enter({ ...way(), code: { nodes: nodesOf('code-entry.other-phone').map((n) => (/Verify/.test(n.text) ? { ...n, text: 'Verify +966 50 000 0001' } : n)) } }, 'code', { input: { numberConfirmed: true, clearApp: null } });
  assert.equal(code.end, 'whatsapp_old_code_screen');
  const wait = await enter({ ...way(), wait: s('wait-limit') }, 'wait');
  assert.equal(wait.end, 'whatsapp_left_on_a_limit');
});

test('fix 3: the helper: "done" on a code screen this order asked for nothing on, and typing the number again', async () => {
  const old = { nodes: [say('Check your phone'), say('Your code was sent')] };
  const done = await enter({ ...way(), old }, 'old', { input: { numberConfirmed: true }, options: { screenHelper: picks([{ action: 'goal_reached' }]) } });
  assert.equal(done.end, 'unexpected_screen:goal_not_code_screen');
  for (const value of ['phone_number', 'country_code']) {
    // (Review 17: the AI may type only into a box that says what it takes, here by its id.)
    const form = { nodes: [say('Where do we reach you?'), box('', 'phone_country_code_box')], on: { type: 'offer' } };
    const again = await enter({ ...way(), form }, 'form', { input: { numberConfirmed: true, clearApp: null }, options: { screenHelper: picks([{ action: 'type', selector: { resourceId: `${W}phone_country_code_box` }, value }]) } });
    assert.deepEqual([again.end === 'code_requested', again.kept, again.confirmed], [false, [], [[false, 'form']]], `${value}: ${again.end}`);
  }
});

test('fix 3: typing a number again takes the confirmation back, and it is kept for this number and this phone only', async () => {
  const again = await enter(way({ number: '+966 50 000 0009' }), 'entry', { input: { numberConfirmed: true } });
  assert.deepEqual([again.end, again.kept, again.confirmed], ['number_mismatch', [], [[false, 'entry']]]);
  const first = await enter({ ...way(), wrong: shows('confirm-number', '+966 50 000 0009', { 'tap:android:id/button1': 'missed' }) }, 'wrong', { input: { numberConfirmed: true, clearApp: null } });
  assert.deepEqual([first.kept, first.confirmed[0]], [[], [false, 'wrong']]);
  const play = async (note) => {
    const order = { id: 'o1', phone: 'p1', phone_e164: NUMBER, queue: 'automation', state: 'phone_ready', automation: note ? { number_confirmed: note } : {} };
    const device = createFakeDevice({ screens: way() }, { start: 'missed' }); const states = [];
    await automateNumber({ order, device, runOptions: fast, advanceOrder: async (_, state) => { states.push(state); return {}; }, saveHelp: async () => {}, mark: async (o, patch) => { o.automation = { ...o.automation, ...patch }; } });
    return [states.at(-1), order.automation.number_confirmed?.number ?? null];
  };
  const note = { at: 'x', number: NUMBER, phone: 'p1' };
  assert.deepEqual(await play(note), ['waiting_for_code', NUMBER]);
  for (const other of [null, { ...note, number: '+966500000002' }, { ...note, phone: 'p2' }]) assert.equal((await play(other))[0], 'needs_help');
});

// ---- 4. WhatsApp says "wait": the robot stops, whatever the step and the wording, and the time is kept on the order.

const limited = async (step, nodes, { input = {}, options = {} } = {}) => {
  const kept = [];
  const start = { enter_number: s('phone-entry.fresh', { ['tap:' + W + 'registration_submit']: 'wait' }), type_code: s('code-entry.other-phone', { 'type:[code]': 'wait' }) }[step] ?? { nodes };
  const device = createFakeDevice({ screens: { start, wait: { nodes, on: { 'tap:android:id/button1': 'sheet' } }, sheet: s('verify-method') } }, { start: 'start' });
  const type = device.type; device.type = async (text, how) => { await type(text, how); if (step !== 'enter_number') device.jump('wait'); };
  let asked = 0;
  const helper = picks([{ action: 'hand_over', reason: 'asked' }], () => { asked += 1; });
  const result = await runStep(device, step, { phoneE164: NUMBER, code: '123456', pin: '123456', onLimit: async (wait) => { kept.push(wait); }, ...input }, { ...fast, screenHelper: helper, ...options });
  return { reason: result.reason ?? result.outcome, kept, asked, device };
};
const PIN_PAGE = [say('Two-step verification'), say('Enter your PIN'), box('', 'verify_pin_input')];

test('fix 4: a limit nobody recorded stops the order in every step and is kept, with its time when it names one', async () => {
  const limit = [say('You have tried too many times'), say('Try again in 5 hours'), button('OK')];
  assert.deepEqual((({ reason, kept }) => [reason, kept])(await limited('enter_number', limit)), ['sms_limited_wait_5h_0m', [{ hours: 5, minutes: 0 }]]);
  assert.deepEqual((({ reason, kept }) => [reason, kept])(await limited('type_code', limit)), ['sms_limited_wait_5h_0m', [{ hours: 5, minutes: 0 }]]);
  assert.deepEqual((({ reason, kept }) => [reason, kept])(await limited('enter_number', [say('You have tried too many times')])), ['sms_limited', [null]]);
  // Left on the phone before this order did anything: an earlier order's, nothing is kept for this number.
  const kept = [];
  const device = createFakeDevice({ screens: { wait: { nodes: limit } } }, { start: 'wait' });
  const result = await runStep(device, 'enter_number', { phoneE164: NUMBER, onLimit: async (wait) => { kept.push(wait); } }, fast);
  assert.deepEqual([result.reason, kept, tapsOf(device)], ['whatsapp_left_on_a_limit', [], []]);
});

test('fix 4: an unknown screen that tells us to wait, with a time, is a limit: the helper is not asked and nothing is pressed', async () => {
  const pages = [
    ['You can request a new code after a while', 'Please wait 22 hours, 42 minutes'], ['Wait', '3 hours'], ['Request a code again in 45 minutes'], ['Retry after 2 hours'], ['Come back later: again in about 6 hours'],
    ['This number is temporarily locked. 12 hours left'], ['Too many guesses', '7 hours'], ['You asked for codes too often', '12 hours'], ['Come back in 12 hours'], ['5 hours left before you can try again'], ['Wait 2 days'],
    ['انتظر 22 ساعة'], ['يرجى الانتظار ٢٢ ساعة'], ['حاول مرة أخرى بعد 45 دقيقة'], ['محاولات كثيرة', '7 ساعات'],
  ];
  for (const words of pages) for (const step of ['enter_number', 'type_code']) {
    const run = await limited(step, [...words.map((text) => say(text)), button('Continue')]);
    assert.deepEqual([run.asked, run.kept.length, /^sms_limited_wait_\d+h_\d+m$/.test(run.reason)], [0, 1, true], `${step} ${words.join(' / ')}: ${run.reason}`);
    assert.equal(run.device.actions.includes(`tap:${W}odd_button`), false);
  }
  // Without any button it is not "still loading" either.
  assert.equal((await limited('type_code', [say('Please wait 22 hours')])).reason, 'sms_limited_wait_22h_0m');
  for (const step of ['type_pin', 'resend_code']) {
    const device = createFakeDevice({ screens: { pin: { nodes: PIN_PAGE }, wait: { nodes: [say('Wait 3 hours'), button('OK')] } } }, { start: step === 'type_pin' ? 'pin' : 'wait' });
    const type = device.type; device.type = async (text, how) => { await type(text, how); device.jump('wait'); };
    assert.equal((await runStep(device, step, { pin: '123456' }, { ...fast, screenHelper: picks([{ action: 'hand_over', reason: 'asked' }]) })).reason, 'sms_limited_wait_3h_0m', step);
  }
});

test('review 17, I4: a wait in other words (a clock time, "tomorrow", "too many attempts" far from its time) is a limit and is kept', async () => {
  const pages = [
    [['Too many attempts', 'Try again at 10:42 PM'], 'sms_limited', null],
    [['Too many attempts', 'Try again after 22:42'], 'sms_limited', null],
    [['Try again tomorrow'], 'sms_limited', null],
    [['Too many attempts', 'Please try again tomorrow'], 'sms_limited', null],
    [['Too many attempts. You can request a new code after 3 hours'], 'sms_limited_wait_3h_0m', { hours: 3, minutes: 0 }],
    [['Please try again in 24h'], 'sms_limited_wait_24h_0m', { hours: 24, minutes: 0 }],
    [['حاول مرة أخرى غدًا'], 'sms_limited', null],
    [['محاولات كثيرة جدًا', 'حاول مرة أخرى الساعة 10:42 م'], 'sms_limited', null],
    [['يرجى الانتظار ساعتين قبل المحاولة مرة أخرى'], 'sms_limited_wait_2h_0m', { hours: 2, minutes: 0 }],
  ];
  for (const [words, reason, wait] of pages) for (const step of ['enter_number', 'type_code']) {
    const run = await limited(step, [...words.map((text) => say(text)), button('OK')]);
    assert.deepEqual([run.reason, run.kept, run.asked], [reason, [wait], 0], `${step} ${words.join(' / ')}`);
    assert.equal(run.device.actions.includes(`tap:${W}odd_button`), false, `${step} ${words.join(' / ')}: OK not pressed`);
  }
});

test('review 17, M5: "wait up to 10 minutes for the SMS" is a normal page, no limit', async () => {
  for (const words of [['Wait up to 10 minutes for the SMS to arrive'], ['Waiting for the SMS. Wait up to 10 minutes'], ['انتظر حتى 10 دقائق لوصول الرسالة']]) {
    const run = await limited('type_code', [...words.map((text) => say(text)), button('Continue')]);
    assert.deepEqual([run.reason, run.kept], ['unexpected_screen:asked', []], words.join(' / '));
  }
});

test('fix 4: a time that is no waiting time changes nothing, and neither does one in the profile', async () => {
  for (const words of [['Your code is valid for 10 minutes', 'Please enter it again'], ['Enter the code again', 'Valid 10 minutes'], ['This code expires in 10 minutes'], ['Please wait, this can take 5 minutes'], ['Please wait.', 'Setting up. 2 minutes'], ['You have 10 minutes before the code expires'], ['Your code is valid for 10 minutes. Please try again']]) {
    const run = await limited('type_code', [...words.map((text) => say(text)), button('Continue')]);
    assert.deepEqual([run.reason, run.kept], ['unexpected_screen:asked', []], words.join(' / '));
  }
  const open = createFakeDevice({ screens: { hours: { nodes: [say('Wait 2 hours between two posts'), button('Not now')], on: { ['tap:' + W + 'odd_button']: 'home' } }, home: s('home.run6') } }, { start: 'hours' });
  assert.equal((await runStep(open, 'set_profile', { businessName: 'Test' }, { ...fast, screenHelper: picks(['Not now']) })).outcome, 'profile_set');
});

test('fix 4: "wrong code" or "expired" that also says wait is a limit: no new code is asked for and no other try counted', async () => {
  for (const words of ['Wrong code. Wait 5 hours', 'The code you entered is incorrect. Wait 5 hours', 'Your code has expired. Please wait 5 hours']) {
    assert.equal((await limited('type_code', [say(words, 'android:id/message'), button('OK', 'android:id/button1')])).reason, 'sms_limited_wait_5h_0m', words);
  }
  assert.equal((await limited('type_code', [say('Wrong code', 'android:id/message'), button('OK', 'android:id/button1')])).reason, 'wrong_code');
  const device = createFakeDevice({ screens: { pin: { nodes: PIN_PAGE }, wrong: { nodes: [say('Wrong PIN. Wait 5 hours'), button('OK', 'android:id/button1')] } } }, { start: 'pin' });
  const type = device.type; device.type = async (text, how) => { await type(text, how); device.jump('wrong'); };
  assert.equal((await runStep(device, 'type_pin', { pin: '123456' }, fast)).reason, 'sms_limited_wait_5h_0m');
});

test('fix 4: "Try another way" of a wait is pressed only where a code is asked for, never while one is typed', async () => {
  const typed = await limited('type_code', nodesOf('wait-limit'), { options: { callFallback: true } });
  assert.deepEqual([typed.reason, typed.kept, typed.device.actions.includes('tap:android:id/button1')], ['sms_limited_wait_22h_42m', [{ hours: 22, minutes: 42 }], false]);
  const asking = await limited('enter_number', nodesOf('wait-limit'), { options: { callFallback: true } });
  assert.equal(asking.device.actions.includes('tap:android:id/button1'), true);
});

test('fix 4: a limit met while the code or PIN is typed is kept on the order too', async () => {
  for (const action of ['code', 'pin']) {
    const order = { id: 'o1', phone: 'p1', phone_e164: NUMBER, queue: 'automation', state: 'code_checking', automation: {} };
    const device = createFakeDevice({ screens: { code: s('code-entry.other-phone'), pin: { nodes: PIN_PAGE }, wait: s('wait-limit') } }, { start: action });
    const type = device.type; device.type = async (text, how) => { await type(text, how); device.jump('wait'); };
    await automateSecret({ order, device, runOptions: fast, advanceOrder: async () => ({}), saveHelp: async () => {}, mark: async (o, patch) => { o.automation = { ...o.automation, ...patch }; } }, action, '123456');
    assert.equal(typeof order.automation.limited_at, 'string', action);
    assert.ok(Date.parse(order.automation.wait_until) > Date.now() + 22 * 3_600_000, action);
  }
});

// ---- 5. "This code was refused" is only believed from words that say so, and never beside a time, a block or a count.

test('fix 5: a message that does not refuse the code, or says more than that, is not "wrong code"', async () => {
  const message = (...texts) => [...texts.map((text) => say(text, 'android:id/message')), button('OK', 'android:id/button1')];
  for (const text of ['The code is correct', 'Your code is valid for 10 minutes', 'The code is right, please hold on', 'That code was valid', 'The code you entered is correct', 'الرمز صحيح']) assert.equal(refusesCode(message(text)), false, text);
  for (const text of ["That code isn't right", 'That code is not correct', "The code doesn’t match", 'The code did not work', 'The code you entered was invalid', 'This code is wrong', 'The code wasn’t valid', 'Invalid code', 'رمز خاطئ', 'الرمز الذي أدخلته غير صالح']) assert.equal(refusesCode(message(text)), true, text);
  for (const more of ['Please wait', 'Come back in 2 hours', 'One hour left', 'In 10 minutes it changes', 'Your number is blocked', '2 attempts left', 'One more attempt', '2 tries left', 'It has expired', 'It expires soon', "You can't use it any more", 'It works no more, not anymore', 'Scan the QR instead',
    'انتظر قليلًا', 'بعد ساعتين', 'بعد 10 دقائق', 'بعد 20 دقيقة', 'تم حظر رقمك', 'بقيت محاولتان', 'انتهت صلاحيته']) {
    assert.equal(refusesCode(message("That code didn't work", more)), false, more);
    assert.equal(refusesCode(message("That code didn't work. " + more)), false, more);
  }
  // The order: no wrong code is counted, the customer is not asked again; a person looks.
  const device = createFakeDevice({ screens: { code: s('code-entry.other-phone', { type: 'said' }), said: { nodes: message("That code didn't work", 'Your number is blocked'), on: {} } } }, { start: 'code' });
  const result = await runStep(device, 'type_code', { code: '123456' }, fast);
  assert.deepEqual([result.reason, tapsOf(device).filter((entry) => /button1/.test(entry))], ['unexpected_screen', []]);
});

// ---- 6. "Is this the correct number?" after the registration: Yes only for exactly this order's number.

test('fix 6: the number check in the profile and while linking is answered for this number only; the number is masked there too', async () => {
  for (const [step, back] of [['set_profile', 'home'], ['link_device', 'linked']]) {
    for (const [number, phoneE164, yes] of [['+966 50 000 0001', NUMBER, true], ['+966 50 000 0009', NUMBER, false], ['+971 50 000 0001', NUMBER, false], ['+966 50 000 00...', NUMBER, false], ['', NUMBER, false], ['+966 50 000 0001', undefined, false], ['undefined', undefined, false]]) {
      const device = createFakeDevice({ screens: { check: shows('confirm-number', number, { 'tap:android:id/button1': back }), home: s('home.run6'), linked: s('linked-devices.run6') } }, { start: 'check' });
      const result = await runStep(device, step, { phoneE164, businessName: 'Test' }, { ...fast, maxActions: 3 });
      assert.equal(device.actions.includes('tap:android:id/button1'), yes, `${step} ${number}`);
      if (!yes) assert.equal(result.reason, 'number_mismatch', `${step} ${number}`);
    }
  }
  // The steps get the number from the order, and the helper's held values name it.
  const held = [];
  const order = { id: 'o1', phone: 'p1', phone_e164: NUMBER, queue: 'automation', state: 'registered', automation: {} };
  const odd = { nodes: [say('Something new'), button('Not now')], on: {} };
  for (const state of ['registered', 'linking']) {
    const device = createFakeDevice({ screens: { odd } }, { start: 'odd' });
    await automateAfterRegistration({ order: { ...order, state }, device, profile: { businessName: 'Test' }, getPairingCode: async () => 'ABCD-1234', advanceOrder: async () => ({}), saveHelp: async () => {},
      runOptions: { ...fast, screenHelper: { async decide(input) { held.push(input.held.includes(NUMBER)); return { action: 'hand_over', reason: 'stop' }; }, async judge() {}, async stepFailed() {} } } });
  }
  assert.deepEqual(held, [true, true]);
});

// ---- 7. "Property" is a kind of business only where WhatsApp asks for one.

test('fix 7: our trade is pressed only on a page that asks for the kind of business, never on an ad, a chat row or any other page', () => {
  const rule = (words, label = 'Property', id = 'row_b') => ruleFor([...[words].flat().map((text) => say(text)), button('Shop', 'row_a'), button(label, id)], label, P);
  for (const words of ['What kind of business do you run?', 'Choose a type of business', 'Business category', 'Business type', 'Select your category of business', 'What type of company is it?', 'ما نوع النشاط؟', 'اختر نوع نشاطك', 'فئة النشاط التجاري']) {
    for (const label of ['Property', 'Real estate', 'عقارات']) assert.equal(rule(words, label), 'act', words + ': ' + label);
  }
  for (const words of ['Something new', 'Choose what to share', 'Boost your business', 'Filters', 'Pick a chat', ['Business type', 'Advertise on Facebook'], ['What kind of business do you run?', 'Promote your page'], ['نوع النشاط', 'أنشئ إعلانًا'], ['Business type', 'SAR 20 will be charged'], ['Business type', 'We will send you a code']]) notPressed([...[words].flat().map((text) => say(text)), button('Property', 'row_b')], 'Property', P);
  for (const id of ['conversations_row_contact_name', 'contact_row', 'chat_row', 'message_text']) {
    const nodes = [say('Business type'), button('Property', id)];
    assert.equal(tapRule({ nodes, selector: selectorOf(nodes[1]), ...P }), 'refuse', id);
  }
});
