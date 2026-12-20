// 20 Dec 2026, what a fresh reviewer and 1,200 unseen orders found (section T of the builder's notes): one group per fix.
// Screens are recordings where one is named, otherwise made up; nothing is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runStep } from '../lineService/runner.mjs';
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
    for (const label of ['OK', 'Next', 'Continue', 'Got it', 'Not now', "Don't allow", 'حسنًا', 'التالي', 'عدم السماح']) assert.equal(ruleFor([say('Something new'), button(label)], label, phase), 'act', label);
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
