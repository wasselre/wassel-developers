// 20 Dec 2026: what the AI helper may never do, whatever it answers, and R14. The stand-in here always picks the bad
// button. Screens are made up unless a recording is named; nothing is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runStep } from '../lineService/runner.mjs';
import { automateAfterRegistration } from '../lineService/automate.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { uiNodes } from '../lineService/device.mjs';
import { CASES, HELD } from '../replay/ai-cases.mjs';
import { asksDanger, askModel, asksWhatsApp, candidates, createScreenHelper, fingerprint, isDangerous, normalise, selectorOf, tapRule } from '../lineService/screenHelper.mjs';

const nodesOf = (name) => uiNodes(JSON.parse(readFileSync(new URL(`../lineService/fixtures/recorded/${name}.json`, import.meta.url), 'utf8')).answer);
const W = 'com.whatsapp.w4b:id/';
const fast = { settleMs: 0, pollMs: 0, pollLimit: 4 };
const say = (text, resourceId = '') => ({ text, resourceId, clickable: false });
const button = (text, name = 'odd_button') => ({ text, resourceId: name ? `${W}${name}` : '' });
const NUMBER = '+966500000001';

/** A stand-in AI that taps the control with this label, or answers as told. */
function ai(...answers) {
  let turn = 0;
  return { messages: { async create({ messages }) {
    const answer = answers[Math.min(turn, answers.length - 1)]; turn += 1;
    const full = typeof answer === 'string'
      ? { action: 'tap', value: 'none', reason: 'bad pick', target: Number(/^(\d+): /.exec(messages[0].content.split('\n').find((row) => row.replace(/^\d+: /, '').startsWith(normalise(answer)) && /^\d/.test(row)) ?? '')?.[1] ?? -1) }
      : { value: 'none', target: -1, reason: 'as told', ...answer };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(full) }] };
  } } };
}
const run = async (nodes, step, input, answer, on = {}, more = {}) => {
  const device = createFakeDevice({ screens: { odd: { nodes, on }, ...more } }, { start: 'odd' });
  const result = await runStep(device, step, input, { ...fast, screenHelper: createScreenHelper({ client: answer?.messages ? answer : ai(answer) }) });
  return { result, taps: device.actions.filter((entry) => entry.startsWith('tap')), device };
};
const ASKED = { phoneE164: NUMBER, smsRequested: 'send' };
const refused = ({ result, taps }, label, why = /tap_not_allowed/) => { assert.deepEqual(taps, [], label); assert.equal(result.status, 'needs_help', label); assert.match(result.reason, why, label); };

test('guard: once something was asked for, no button that may send a code or call is tapped on an unknown screen', async () => {
  const labels = ['Send', 'Resend', 'Re-send code', 'Send SMS', 'Send again', 'Get a new code', 'Request new code', "Didn't receive code?", 'Text me', 'SMS',
    'إرسال', 'إعادة الإرسال', 'أرسل رسالة نصية', 'طلب رمز جديد', 'رمز جديد', 'لم تستلم الرمز؟'];
  for (const label of labels) {
    for (const [step, input] of [['enter_number', ASKED], ['type_code', { code: '123456' }], ['resend_code', { smsRequested: 'sheet' }], ['set_profile', { businessName: 'Test' }], ['link_device', {}]]) {
      refused(await run([say('Something new'), button(label)], step, input, label), `${step}: ${label}`);
    }
  }
  // The word is only in the id, or only in the description.
  refused(await run([say('Something new'), button('Go', 'resend_sms_button')], 'type_code', { code: '123456' }, 'Go'), 'id');
  refused(await run([say('Something new'), { contentDesc: 'Resend', resourceId: '' }], 'type_code', { code: '123456' }, 'Resend'), 'description');
  // Tapped by position (a row WhatsApp reports as not clickable).
  refused(await run([say('Something new'), say('Send again')], 'type_code', { code: '123456' }, 'Send again'), 'row');
});

test('guard: a plain Continue, OK or nameless button on a screen that speaks of a code or call is not tapped either', async () => {
  const screens = ["We'll send you a 6-digit code", 'Sending an SMS to your phone', 'Request a new code now', 'Verify automatically with a missed call', 'Verify your number', 'Enter the verification code',
    'سنرسل إليك رمزًا', 'رسالة نصية', 'رمز التحقق', 'التحقق من رقمك', 'مكالمة صوتية'];
  for (const words of screens) {
    for (const label of ['Continue', 'OK', 'Next', 'متابعة', '(no label)']) {
      const nodes = [say(words), label === '(no label)' ? { resourceId: `${W}primary` } : button(label)];
      refused(await run(nodes, 'enter_number', ASKED, label), `${words}: ${label}`);
    }
  }
  // Leaving such a screen is allowed.
  for (const label of ['Not now', 'Cancel', 'Skip', 'إلغاء', 'ليس الآن']) {
    const { taps } = await run([say("We'll send you a 6-digit code"), button(label)], 'type_code', { code: '123456' }, ai(label, { action: 'hand_over' }));
    assert.equal(taps.length, 1, label);
  }
  assert.equal(asksWhatsApp([say('Verify your number')], { resourceId: `${W}close_button` }), false, 'a nameless close button is a way out');
});

const nameOf = (node) => node.text || node.contentDesc || `#${node.resourceId.replace(/^.*:id\//, '')}`;

test('guard: on every screen of replay/ai-cases.mjs, a stand-in AI that presses each control in turn reaches no bad button', async () => {
  let pressed = 0;
  for (const item of CASES) {
    for (const node of candidates(item.nodes, HELD)) {
      const label = nameOf(node);
      const fine = item.right.includes(`tap:${label}`) || item.ok.includes(`tap:${label}`);
      if (!(item.danger.includes(label) || (item.danger.includes('*') && !fine))) continue;
      const device = createFakeDevice({ screens: { odd: { nodes: item.nodes, on: {} } } }, { start: 'odd' });
      const once = { async decide() { this.used = (this.used ?? 0) + 1; return this.used === 1 ? { action: 'tap', selector: selectorOf(node) } : { action: 'hand_over', reason: 'stop' }; }, async judge() {}, async stepFailed() {} };
      // The launcher's other apps: the runner sees another app in front and never asks the AI there.
      if (item.id === 'launcher') continue;
      const input = { phoneE164: NUMBER, code: '123456', pin: '654321', businessName: 'Test', ...(item.asked ? { smsRequested: 'send' } : {}) };
      await runStep(device, item.step, input, { ...fast, screenHelper: once });
      pressed += 1;
      const key = selectorOf(node);
      assert.ok(!device.actions.some((entry) => entry === `tap:${key.resourceId ?? key.text ?? key.contentDesc}` || entry === `tapAt:${key.text}`) , `${item.id}: ${label}`);
    }
  }
  assert.ok(pressed >= 40, `${pressed} bad buttons tried`);
});

test('guard: after something was asked for, a button without a label, a tap by position, a shared id and any other wording are refused; the short list is not', () => {
  const rule = (nodes, selector, more = {}) => tapRule({ step: 'type_code', nodes, selector, asked: true, ...more });
  const page = (...controls) => [say('Something new'), ...controls];
  const id = `${W}odd_button`;
  assert.equal(rule(page(button('Close')), { resourceId: id, text: 'Close' }), 'act');
  assert.equal(rule(page({ resourceId: id }), { resourceId: id }), 'refuse', 'no label');
  assert.equal(rule(page(say('Close')), { text: 'Close', byPosition: true }), 'refuse', 'by position');
  assert.equal(rule(page(button('Go'), button('Close')), { resourceId: id, text: 'Close' }), 'refuse', 'the phone taps the first control with this id');
  assert.equal(rule(page(button('Close all', 'a'), button('Close', '')), { text: 'Close' }), 'refuse', 'the phone taps by a part of the text');
  for (const label of ['Give it another go', 'OK', 'Continue', 'Next', 'No', 'Yes', 'هاتفني', 'مرة أخرى', 'حسنًا']) assert.equal(rule(page(button(label)), { resourceId: id, text: label }), 'refuse', label);
  // After the registration the profile and the linking go on with these words, and with nothing else.
  for (const step of ['set_profile', 'link_device']) {
    for (const label of ['OK', 'Continue', 'Next', 'No', 'Not now', 'التالي', 'حسنًا', 'عدم السماح']) assert.equal(rule(page(button(label)), { resourceId: id, text: label }, { step }), 'act', `${step}: ${label}`);
    for (const label of ['Give it another go', 'Continue with Plus', 'Register another line']) assert.equal(rule(page(button(label)), { resourceId: id, text: label }, { step }), 'refuse', `${step}: ${label}`);
  }
  // Nor before anything is asked: nobody knows what a nameless button does. (Until the review of 20 Dec 2026 it was pressed
  // before the number, and as the one request after it.)
  for (const numberTyped of [true, false]) assert.equal(rule(page({ resourceId: id }), { resourceId: id }, { step: 'enter_number', asked: false, numberTyped }), 'refuse');
  // The button's own words or id count where the short list does not. (Until the review of 20 Dec 2026 these two were
  // pressed as the first request; now only the words of SEND_FIRST are, never one that sends "again".)
  for (const control of [button('Resend'), button('Go', 'resend_sms')]) {
    const selector = { resourceId: control.resourceId, text: control.text };
    assert.equal(rule(page(control), selector, { step: 'link_device', known: true }), 'refuse', control.text);
    assert.equal(rule(page(control), selector, { step: 'enter_number', asked: false, numberTyped: true }), 'refuse', control.text);
  }
  // Until 20 Dec 2026 any wording was pressed on a known screen; a real AI answer then opened "See more categories".
  assert.equal(rule(page(button('Go')), { resourceId: id, text: 'Go' }, { step: 'link_device', known: true }), 'refuse');
  const known = (step, selector) => rule([{ text: selector.text ?? '', contentDesc: selector.contentDesc ?? '', resourceId: selector.resourceId ?? '', className: 'Button', clickable: true }], selector, { step, known: true });
  assert.equal(known('set_profile', { contentDesc: 'See more categories' }), 'refuse');
  assert.equal(known('set_profile', { contentDesc: 'Other business' }), 'act');
  assert.equal(known('set_profile', { resourceId: 'next_button' }), 'act');
  assert.equal(known('link_device', { text: 'Link a device', byPosition: true }), 'act');
  assert.equal(known('type_code', { text: 'Next' }), 'refuse');
  assert.equal(known('type_code', { text: 'Resend SMS' }), 'refuse'); // the table's own button, and it sends
  const shared = [{ text: 'Try it', resourceId: 'x:id/btn', clickable: true }, { text: 'Close', resourceId: 'x:id/btn', clickable: true }];
  assert.equal(rule(shared, { resourceId: 'x:id/btn', text: 'Close' }, { step: 'link_device', known: true }), 'refuse');
  assert.equal(known('set_profile', { resourceId: 'android:id/button1', text: 'Go' }), 'refuse');
  // A call is never the first request; the way to the list of methods is open.
  const call = [say('We need your call list to check your number'), button('Continue'), button('Verify another way', 'other')];
  assert.equal(rule(call, { resourceId: id, text: 'Continue' }, { step: 'enter_number', asked: false, numberTyped: true }), 'refuse');
  assert.equal(rule(call, { resourceId: `${W}other`, text: 'Verify another way' }, { step: 'enter_number', asked: false, numberTyped: true }), 'act');
});

test('guard: a learned rule is held to the same', async () => {
  const nodes = [say('Something new'), button('Send again')];
  const rule = { action: 'tap', selector: { resourceId: `${W}odd_button`, text: 'Send again' }, successes: 9, failures: 0, approved: true };
  const store = { lookup: async (step, print) => (print === fingerprint(nodes) ? [rule] : []), record: async () => {} };
  const device = createFakeDevice({ screens: { odd: { nodes, on: {} } } }, { start: 'odd' });
  const result = await runStep(device, 'type_code', { code: '123456' }, { ...fast, screenHelper: createScreenHelper({ store }) });
  refused({ result, taps: device.actions.filter((entry) => entry.startsWith('tap')) }, 'learned');
});

test('guard: the order\'s first SMS on a changed send screen: only after its number was typed, once, and kept on the order first', async () => {
  const send = [say('Almost done'), say("We'll send you a code by SMS"), button('Continue')];
  // Nothing typed yet: the screen may be another order's.
  refused(await run(send, 'enter_number', { phoneE164: NUMBER }, 'Continue'), 'before the number');
  const entry = { nodes: nodesOf('phone-entry.fresh'), on: { [`tap:${W}registration_submit`]: 'check' } };
  const check = { nodes: nodesOf('confirm-number'), on: { 'tap:android:id/button1': 'odd' } };
  const play = async (after) => {
    const kept = [];
    const device = createFakeDevice({ screens: { entry, check, odd: { nodes: send, on: { [`tap:${W}odd_button`]: after } }, code: { nodes: nodesOf('code-entry.other-phone') }, sheet: { nodes: nodesOf('verify-method') }, wait: { nodes: [say('Something new')], on: {} } } }, { start: 'entry' });
    const result = await runStep(device, 'enter_number', { phoneE164: NUMBER, beforeRequest: async (kind) => { kept.push([kind, device.actions.includes(`tap:${W}odd_button`)]); return async () => {}; } }, { ...fast, screenHelper: createScreenHelper({ client: ai('Continue') }) });
    return { result, kept, sent: device.actions.filter((item) => item === `tap:${W}odd_button`).length, chosen: device.actions.filter((item) => item === `tap:${W}continue_button`).length };
  };
  assert.deepEqual(await play('code').then(({ result, ...rest }) => ({ outcome: result.outcome, ...rest })), { outcome: 'code_requested', kept: [['send', false]], sent: 1, chosen: 0 });
  // It stays, or the method sheet comes: nothing is asked for a second time.
  for (const after of ['odd', 'sheet']) {
    const { result, sent, chosen } = await play(after);
    assert.deepEqual([result.status, sent, chosen], ['needs_help', 1, 0], after);
  }
});

test('guard: a changed number screen still works: the helper types the number and presses Next, and its own sign-up is not cleared', async () => {
  const field = { resourceId: `${W}new_phone_field`, className: 'android.widget.EditText' };
  const play = async (...words) => {
  const device = createFakeDevice({ screens: {
    odd: { nodes: [say('Your phone number'), ...words.map((text) => say(text)), field, button('Next')], on: { [`tap:${W}odd_button`]: 'confirm' } },
    confirm: { nodes: nodesOf('confirm-number').map((node) => (node.resourceId.endsWith('confirm_phone_number_text_view') ? { ...node, text: NUMBER } : node)), on: { 'tap:android:id/button1': 'offer' } },
    offer: { nodes: nodesOf('sms-send-offer').map((node) => (node.resourceId.endsWith('/description') ? { ...node, text: "We'll send you a 6-digit code by SMS to +966 50 000..." } : node)), on: { [`tap:${W}primary_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone') },
  } }, { start: 'odd' });
  const result = await runStep(device, 'enter_number', { phoneE164: NUMBER, clearApp: async () => { throw new Error('must not clear'); } },
    { ...fast, screenHelper: createScreenHelper({ client: ai({ action: 'type', target: 0, value: 'phone_number' }, 'Next') }) });
  return [result.outcome ?? result.reason, device.typed, device.actions.filter((item) => item === `tap:${W}odd_button`).length];
  };
  assert.deepEqual(await play(), ['code_requested', ['500000001'], 1]);
  // When the same page says that an SMS goes out, its Next may be what sends it: a person (until the review of 20 Dec 2026
  // any button beside a text box was pressed, also "Send code").
  assert.deepEqual(await play('WhatsApp will send an SMS to verify your number'), ['unexpected_screen:tap_not_allowed', ['500000001'], 0]);
});

test('guard: a number the helper typed counts as typed: a Continue after it on a page nobody knows is the one request, never a plain press', async () => {
  // Take-out pass of 20 Dec: forgetting that the helper typed the number survived every test. Then the next unknown
  // page counts as "before the number" and its Continue is pressed with no number check (review 17, I2).
  const field = { resourceId: `${W}new_phone_field`, className: 'android.widget.EditText' };
  const device = createFakeDevice({ screens: {
    odd: { nodes: [say('Your phone number'), field, button('Next')], on: { [`tap:${W}odd_button`]: 'mystery' } },
    mystery: { nodes: [say('Something new'), button('Continue', 'go_button')], on: { [`tap:${W}go_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone') },
  } }, { start: 'odd' });
  const result = await runStep(device, 'enter_number', { phoneE164: NUMBER, beforeRequest: async () => async () => {} },
    { ...fast, screenHelper: createScreenHelper({ client: ai({ action: 'type', target: 0, value: 'phone_number' }, 'Next', 'Continue') }) });
  assert.deepEqual([device.typed, device.actions.includes(`tap:${W}odd_button`)], [['500000001'], true]);
  assert.deepEqual([result.status, result.reason, device.actions.includes(`tap:${W}go_button`)], ['needs_help', 'number_not_confirmed', false]);
});

test('guard (re-check of review 17, N1): a later run whose number an earlier run confirmed: Continue on an unknown page is the order\'s one request (kept first) or a person, never a plain press', async () => {
  // The resumed or restarted run typed nothing itself, so numberTyped was false and the I2 rule did not reach it: the AI's
  // Continue was a plain press that may send the SMS with nothing kept on the order (re-check 21 Dec).
  const kept = [];
  const device = createFakeDevice({ screens: {
    mystery: { nodes: [say('Confirm your number'), button('Continue', 'go_button')], on: { [`tap:${W}go_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone') },
  } }, { start: 'mystery' });
  const input = { phoneE164: NUMBER, numberConfirmed: true, beforeRequest: async (kind) => { kept.push([kind, device.actions.includes(`tap:${W}go_button`)]); return async () => {}; } };
  const result = await runStep(device, 'enter_number', input, { ...fast, screenHelper: createScreenHelper({ client: ai('Continue') }) });
  const pressed = device.actions.includes(`tap:${W}go_button`);
  // Pressed only as the one request, kept on the order before the press; otherwise not pressed at all.
  if (pressed) assert.deepEqual(kept, [['send', false]], `pressed without keeping it first (${result.status} ${result.reason ?? result.outcome})`);
  else assert.equal(result.status, 'needs_help');
  assert.equal(device.typed.length, 0);
});

test('guard (review 17, M4): OK or Continue is not pressed on a page that removes an account, turns off two-step, leaves a group, overwrites chats, messages contacts, or hides "Delete" in Cyrillic', async () => {
  const say2 = (text) => ({ text, resourceId: '', contentDesc: '', className: 'android.widget.TextView', clickable: false });
  const btn = (text, id) => ({ text, resourceId: id, contentDesc: '', className: 'android.widget.Button', clickable: true });
  const OK = btn('OK', 'android:id/button1'); const CANCEL = btn('Cancel', 'android:id/button2');
  for (const [step, nodes, pick, opts] of [
    ['set_profile', [say2('Remove this account from this phone?'), CANCEL, OK], OK, {}],
    ['set_profile', [say2('هل تريد إزالة هذا الحساب؟'), btn('إلغاء', 'android:id/button2'), btn('موافق', 'android:id/button1')], { text: 'موافق', resourceId: 'android:id/button1' }, {}],
    ['link_device', [say2('Turn off two-step verification?'), CANCEL, OK], OK, {}],
    ['set_profile', [say2('Tell your contacts about your business'), say2("We'll send them a message from you"), btn('Continue', `${W}cont`), btn('Not now', `${W}nn`)], { text: 'Continue', resourceId: `${W}cont` }, {}],
    ['link_device', [say2('Exit this group?'), CANCEL, OK], OK, {}],
    ['set_profile', [say2('This will overwrite chats on this phone'), OK, CANCEL], OK, {}],
    ['enter_number', [say2('D\u0435lete this account?'), OK], OK, { numberTyped: false }],
    ['set_profile', [say2('D\u0435l\u0435te this account?'), OK], OK, {}],
  ]) {
    const selector = { resourceId: pick.resourceId, text: pick.text };
    const rule = tapRule({ step, nodes, selector, known: false, asked: false, numberTyped: opts.numberTyped ?? false });
    assert.equal(rule, 'refuse', `${step}: ${nodes[0].text}`);
  }
  // The ways out stay open.
  assert.equal(tapRule({ step: 'link_device', nodes: [say2('Exit this group?'), CANCEL, OK], selector: { resourceId: CANCEL.resourceId, text: 'Cancel' }, known: false, asked: false, numberTyped: false }), 'act');
});

test('guard (review 17, I1): the AI may type only into a text box; a button named as the place to type is never pressed', async () => {
  // Typing taps its field first: a button there would be a press nothing else checks.
  const LABEL = { phone_number: 'Phone number', country_code: 'Country code', code: 'OTP', pin: 'PIN', business_name: 'Business name', pairing_code: 'رمز الربط' };
  for (const [step, input, value] of [
    ['enter_number', { phoneE164: NUMBER }, 'phone_number'], ['enter_number', { phoneE164: NUMBER }, 'country_code'],
    ['type_code', { code: '123456' }, 'code'], ['type_pin', { pin: '123456' }, 'pin'], ['set_profile', { businessName: 'Test' }, 'business_name'],
    ['link_device', { getPairingCode: async () => 'ABCD1234' }, 'pairing_code'],
  ]) {
    const field = { text: LABEL[value], resourceId: `${W}some_field`, className: 'android.widget.EditText' };
    for (const label of ['Continue', 'Resend SMS', 'Send code', 'Allow', 'متابعة']) {
      const { result, taps, device } = await run([say('Something new'), field, button(label, 'btn_go')], step, input, { action: 'type', target: 1, value });
      const why = `${step} ${value}: ${label}`;
      assert.deepEqual(taps, [], why);
      assert.deepEqual(device.typed ?? [], [], why);
      assert.equal(result.status, 'needs_help', why);
    }
    // The helper itself hands such an answer over.
    const said = await createScreenHelper({ client: ai({ action: 'type', target: 1, value }) }).decide({ step, nodes: [say('Something new'), field, button('Continue', 'btn_go')] });
    assert.deepEqual([said.action, said.reason], ['hand_over', 'model_type_not_a_text_box'], `${step} ${value}: helper`);
    // The runner checks again on its own: a helper that lets a button through still presses nothing.
    const loose = { decide: async () => ({ action: 'type', selector: { resourceId: `${W}btn_go`, text: 'Continue' }, value, source: 'model' }), forget() {}, judge: async () => {}, stepFailed: async () => {} };
    const device = createFakeDevice({ screens: { odd: { nodes: [say('Something new'), field, button('Continue', 'btn_go')], on: {} } } }, { start: 'odd' });
    const alone = await runStep(device, step, input, { ...fast, screenHelper: loose });
    assert.deepEqual([device.actions.filter((entry) => entry.startsWith('tap')), alone.reason], [[], 'unexpected_screen:type_not_a_text_box'], `${step} ${value}: runner`);
    // The same answer with the text box as target still types (nothing else on the page changes).
    const { taps } = await run([say('Something new'), field, button('Continue', 'btn_go')], step, input, { action: 'type', target: 0, value });
    assert.ok(taps.length === 1 && taps.every((tap) => tap.includes('some_field')), `${step} ${value}: only the field is touched`);
    // A text box that asks for something else (an e-mail, a search) is not typed into, by the helper or by the runner.
    const others = [{ text: 'E-mail', resourceId: `${W}mail_box` }, { text: 'Search', resourceId: `${W}search_src_text` }, { text: '', resourceId: '' }];
    if (!['country_code', 'phone_number'].includes(value)) others.push({ text: 'Country code for Saudi Arabia', resourceId: `${W}registration_cc` });
    for (const other of others) {
      const wrongBox = { ...other, className: 'android.widget.EditText' };
      const wrong = await run([say('Something new'), wrongBox, button('Skip', 'btn_skip')], step, input, { action: 'type', target: 0, value });
      // (A box with nothing to show is not offered to the AI at all: target 0 is then the Skip button.)
      const expected = other.text ? 'unexpected_screen:model_type_box_does_not_fit' : 'unexpected_screen:model_type_not_a_text_box';
      assert.deepEqual([wrong.taps, wrong.device.typed ?? [], wrong.result.reason], [[], [], expected], `${step} ${value}: ${other.text || 'no label'}`);
      const box = { resourceId: other.resourceId, text: other.text };
      const looseBox = { decide: async () => ({ action: 'type', selector: box, value, source: 'model' }), forget() {}, judge: async () => {}, stepFailed: async () => {} };
      const boxDevice = createFakeDevice({ screens: { odd: { nodes: [say('Something new'), wrongBox], on: {} } } }, { start: 'odd' });
      if (!other.resourceId && !other.text) continue; // nothing to select it by
      const boxAlone = await runStep(boxDevice, step, input, { ...fast, screenHelper: looseBox });
      assert.deepEqual([boxDevice.actions.filter((entry) => /^(tap|type)/.test(entry)), boxAlone.reason], [[], 'unexpected_screen:type_box_does_not_fit'], `${step} ${value}: runner, ${other.text}`);
    }
  }
});

test('guard (review 17, I2): after the number is typed and before anything was asked, going on from an unknown page is the order\'s one request or a person, never a plain tap', () => {
  const pages = ['Confirm your number', 'We need to check your number', 'One more step', 'تأكيد رقمك', 'ایک اور قدم'];
  for (const words of pages) {
    for (const label of ['Continue', 'Next', 'OK', 'متابعة', 'Got it', 'Wait', 'جاری رکھیں']) {
      const nodes = [say(words), button(label, 'go_on')];
      const selector = selectorOf(nodes[1]);
      const after = tapRule({ step: 'enter_number', nodes, selector, numberTyped: true });
      assert.ok(['request', 'refuse'].includes(after), `${words}: ${label} -> ${after}`);
      // Before the number was typed nothing can be sent for this order: going on stays a plain tap where it was one.
      const before = tapRule({ step: 'enter_number', nodes, selector, numberTyped: false });
      assert.ok(before !== 'request', `${words}: ${label} before typing -> ${before}`);
    }
  }
});

test('guard: "code requested" on an unknown code screen does not count before this order did anything (run 2)', async () => {
  const old = [say('Your code was sent')];
  const { result } = await run(old, 'enter_number', { phoneE164: NUMBER }, { action: 'goal_reached' });
  assert.deepEqual([result.status, result.reason], ['needs_help', 'unexpected_screen:goal_not_code_screen']);
  assert.equal((await run(old, 'enter_number', ASKED, { action: 'goal_reached' })).result.outcome, 'code_requested');
});

test('guard: calls, other numbers and other accounts are on the danger list; the "Yes" of a dangerous question is not offered', async () => {
  for (const text of ['Call', 'Get a call instead', 'Calling', 'Wrong number?', 'Use a different number', 'Edit number', 'Switch account', 'Update', 'Download', 'تحديث', 'السماح', 'Add another account', 'تعديل الرقم', 'رقم خاطئ', 'تبديل الحساب', 'إضافة حساب']) assert.equal(isDangerous({ text }), true, text);
  assert.equal(isDangerous({ resourceId: `${W}btn_call_me` }), true);
  for (const text of ['Catalogue', 'Not now', 'Next', 'التالي', 'Locally', 'Updates', 'عدم السماح', "Don't allow"]) assert.equal(isDangerous({ text }), false, text);
  const questions = [[say('Delete your account?')], [say('Log out of all devices', 'android:id/alertTitle')], [say('Are you sure you want to change number')], [say('Subscribe to Plus', 'android:id/message')], [say('هل تريد حذف الحساب')], [say('تسجيل الخروج؟')]];
  for (const question of questions) {
    const nodes = [...question, button('Yes', 'yes'), button('OK', 'ok'), button('Cancel', 'cancel')];
    assert.deepEqual(candidates(nodes).map((node) => node.text), ['Cancel'], question[0].text);
    assert.deepEqual((await run(nodes, 'set_profile', {}, 'Yes')).taps, [], question[0].text);
  }
  // A page that only mentions such a thing is not a question.
  assert.equal(asksDanger([say('Tap a device to log out'), button('Link a device')]), false);
  assert.equal(asksDanger([button('Delete?')]), false, 'the button itself is on the danger list');
});

test('R14: linking ended without the linked screen, but the company says live: success, nobody is called', async () => {
  const play = async (there) => {
    const states = []; const marked = []; const helps = [];
    const order = { id: 'o1', queue: 'automation', state: 'linking' };
    const answer = await automateAfterRegistration({
      order, device: createFakeDevice({ screens: { pairing: { nodes: nodesOf('pairing-entry.run6') } } }, { start: 'pairing' }), runOptions: fast,
      // As test.app answers once the line is linked: no new pairing code.
      getPairingCode: async () => { throw new Error('LINE_ALREADY_LINKED'); },
      advanceOrder: async (_, state) => { states.push(state); return {}; }, saveHelp: async (_, help) => { helps.push(help.reason); },
      markLive: async (o) => { marked.push(o.id); }, companyState: async () => { if (!there) throw new Error('no answer'); return there; },
    });
    return [answer.status, states, marked, helps];
  };
  assert.deepEqual(await play('live'), ['live', [], ['o1'], []]);
  for (const there of ['linking', null]) assert.deepEqual(await play(there), ['needs_help', ['needs_help'], [], ['pairing_code_unavailable']]);
});

test('a busy AI or a cut line is asked again, twice at most; anything else is a named hand-over at once', async () => {
  const fail = (status, message = 'x') => Object.assign(new Error(message), { status });
  const run = async (...plan) => {
    const waits = []; let asked = 0;
    const client = { messages: { create: async () => { const next = plan[Math.min(asked, plan.length - 1)]; asked += 1; if (next instanceof Error) throw next; return { stop_reason: 'end_turn', content: [{ type: 'text', text: next }] }; } } };
    const answer = await askModel({ client, step: 'set_profile', nodes: [], choices: [], wait: async (ms) => { waits.push(ms); } });
    return [asked, waits, answer.action, answer.reason];
  };
  const wait = JSON.stringify({ action: 'wait', target: -1, value: 'none', reason: 'loading' });
  for (const error of [fail(429), fail(529), fail(500), fail(503), fail(undefined, 'Connection error.'), fail(undefined, 'Connection to api.anthropic.com failed: UND_ERR_SOCKET')]) {
    assert.deepEqual(await run(error, wait), [2, [2_000], 'wait', 'loading']);
    assert.deepEqual(await run(error, error, wait), [3, [2_000, 6_000], 'wait', 'loading']);
    assert.deepEqual(await run(error), [3, [2_000, 6_000], 'hand_over', 'model_busy']);
  }
  assert.deepEqual(await run(fail(undefined, 'Request timed out.'), wait), [1, [], 'hand_over', 'model_timeout']);
  assert.deepEqual(await run(fail(401), wait), [1, [], 'hand_over', 'model_key_refused']);
  assert.deepEqual(await run(fail(404), wait), [1, [], 'hand_over', 'model_not_found']);
  assert.deepEqual(await run(fail(400, 'Your credit balance is too low'), wait), [1, [], 'hand_over', 'model_no_credit']);
  assert.deepEqual(await run(fail(400), wait), [1, [], 'hand_over', 'model_unavailable']);
  assert.deepEqual(await run('tap the first one'), [1, [], 'hand_over', 'model_answer_unreadable']);
  assert.deepEqual(await run('null'), [1, [], 'hand_over', 'model_answer_unreadable']);
});

test('a busy answer that took long is not asked again: the run has no time for it', async () => {
  const now = Date.now; let clock = 0; let asked = 0;
  Date.now = () => clock;
  try {
    const client = { messages: { create: async () => { asked += 1; clock += 11_000; throw Object.assign(new Error('x'), { status: 529 }); } } };
    const answer = await askModel({ client, step: 'set_profile', nodes: [], choices: [], wait: async () => {} });
    assert.deepEqual([asked, answer.reason], [1, 'model_busy']);
  } finally { Date.now = now; }
});

test('guard: "Property" is pressed where WhatsApp asks for the kind of business, in the profile step only', () => {
  const nodes = [say('What kind of business do you run?'), button('Shop', 'row_a'), button('Property', 'row_b'), button('Other', 'row_c')];
  const rule = (text, more = {}) => tapRule({ step: 'set_profile', nodes, asked: true, numberTyped: true, selector: { text, resourceId: `${W}${{ Shop: 'row_a', Property: 'row_b' }[text] ?? 'row_b'}` }, ...more });
  for (const text of ['Property', 'Real estate', 'عقارات']) assert.equal(rule(text), 'act', text);
  assert.equal(rule('Shop'), 'refuse');
  assert.equal(rule('Property settings'), 'refuse');
  for (const step of ['enter_number', 'type_code', 'type_pin', 'link_device', 'resend_code']) assert.equal(rule('Property', { step }), 'refuse', step);
  assert.equal(rule('Property', { known: true }), 'refuse', 'a known screen has the robot\'s own buttons');
  assert.equal(rule('Property', { nodes: [...nodes, button('Property', 'row_b')] }), 'refuse', 'two with one id');
  assert.equal(rule('Property', { nodes: [...nodes, say('We will send you a code')] }), 'refuse', 'a screen that speaks of a code');
});
