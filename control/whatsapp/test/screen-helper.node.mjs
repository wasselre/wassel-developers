// Layers 2 and 3 of the Wassel line robot (Saad, 8 Dec 2026): on a WhatsApp screen the table does not know, a learned
// rule answers first, then a Claude model picks one action; what worked is remembered. These "new" screens are made up
// (no recording exists for them); the home screen is the run 6 recording. No model, phone or database is contacted:
// the model is a scripted fake, the phone is scripted, the memory is an in-memory store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStep } from '../lineService/runner.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { uiNodes } from '../lineService/device.mjs';
import {
  MAX_DECISIONS, MAX_TOKENS, PROMOTE_AFTER, candidates, cleanReason, createScreenHelper, describeScreen, fingerprint, isDangerous, masked, trusted,
} from '../lineService/screenHelper.mjs';
import { lineServiceSwitches, screenHelperOptions } from '../../supabase/functions/line-orders/handler.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lineService', 'fixtures', 'recorded');
const homeNodes = uiNodes(JSON.parse(readFileSync(join(DIR, 'home.run6.json'), 'utf8')).answer);
const fast = { settleMs: 0, pollMs: 0, pollLimit: 4 };
const W = 'com.whatsapp.w4b:id/';

// A made-up WhatsApp "what's new" screen the robot has never seen.
const promoNodes = [
  { text: 'Meet your new AI business assistant', resourceId: `${W}nux_title`, clickable: false },
  { text: 'Let customers get answers any time', resourceId: `${W}nux_body`, clickable: false },
  { text: 'Try it', resourceId: `${W}nux_primary` },
  { text: 'Not now', resourceId: `${W}nux_secondary` },
];

/** A fake model: picks the control whose label matches `pick`, or answers `answer` as given. Records every request. */
function fakeModel({ pick = null, answer = null, stop = 'end_turn' } = {}) {
  const requests = [];
  return {
    requests,
    messages: {
      async create(request) {
        requests.push(request);
        let decision = answer;
        if (!decision) {
          const line = request.messages[0].content.split('\n').find((row) => new RegExp(`^\\d+: ${pick}`).test(row));
          decision = line ? { action: 'tap', target: Number(line.split(':')[0]), reason: `tap ${pick}` } : { action: 'hand_over', target: -1, reason: 'not found' };
        }
        return { stop_reason: stop, content: [{ type: 'text', text: JSON.stringify(decision) }] };
      },
    },
  };
}

/** An in-memory learned-screens store with the same contract as learnedScreensIn(db). */
function memoryStore(seed = []) {
  const rows = seed.map((row) => ({ successes: 0, failures: 0, approved: false, ...row }));
  return {
    rows,
    async lookup(step, print) { return rows.filter((row) => row.step === step && row.fingerprint === print); },
    async record({ step, print, action, selector, outcome, source }) {
      let row = rows.find((r) => r.step === step && r.fingerprint === print && r.action === action && JSON.stringify(r.selector) === JSON.stringify(selector ?? {}));
      if (!row) { row = { step, fingerprint: print, action, selector: selector ?? {}, source, successes: 0, failures: 0, approved: false }; rows.push(row); }
      if (outcome === 'success') row.successes += 1;
      if (outcome === 'failure') row.failures += 1;
    },
  };
}

const phone = (screens, start) => createFakeDevice({ screens }, { start });

test('Layer 2: an unknown screen is passed by the model\'s choice, and the step finishes', async () => {
  const device = phone({
    promo: { nodes: promoNodes, on: { [`tap:${W}nux_secondary`]: 'home' } },
    home: { nodes: homeNodes },
  }, 'promo');
  const model = fakeModel({ pick: 'Not now' });
  const store = memoryStore();
  const result = await runStep(device, 'set_profile', {}, { ...fast, screenHelper: createScreenHelper({ store, client: model }) });
  assert.equal(result.status, 'done');
  assert.equal(result.outcome, 'profile_set');
  assert.deepEqual(device.actions.filter((a) => a.startsWith('tap')), [`tap:${W}nux_secondary`]);
  assert.equal(model.requests.length, 1);
  assert.equal(model.requests[0].output_config.format.type, 'json_schema');
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].successes, 1, 'the screen changed, so the decision is remembered as a success');
});

test('Layer 3: a rule with enough successes taps by itself; the model is not asked', async () => {
  const print = fingerprint(promoNodes);
  const store = memoryStore([{ step: 'set_profile', fingerprint: print, action: 'tap', selector: { resourceId: `${W}nux_secondary`, text: 'Not now' }, successes: PROMOTE_AFTER }]);
  const model = fakeModel({ pick: 'Try it' });
  const device = phone({ promo: { nodes: promoNodes, on: { [`tap:${W}nux_secondary`]: 'home' } }, home: { nodes: homeNodes } }, 'promo');
  const result = await runStep(device, 'set_profile', {}, { ...fast, screenHelper: createScreenHelper({ store, client: model }) });
  assert.equal(result.status, 'done');
  assert.equal(model.requests.length, 0, 'no model call for a learned screen');
  assert.equal(store.rows[0].successes, PROMOTE_AFTER + 1);
});

test('a rule that is not trusted yet (1 success, or any failure) still asks the model', () => {
  assert.equal(trusted({ action: 'tap', successes: 1, failures: 0 }), false);
  assert.equal(trusted({ action: 'tap', successes: 5, failures: 1 }), false);
  assert.equal(trusted({ action: 'tap', successes: 0, failures: 0, approved: true }), true);
  assert.equal(trusted({ action: 'tap', successes: PROMOTE_AFTER, failures: 0 }), true);
  assert.equal(trusted({ action: 'back', successes: 9, failures: 0, approved: true }), false, 'only taps are ever trusted');
});

test('a tap that leaves the robot on the same screen is remembered as a failure', async () => {
  const store = memoryStore();
  const model = fakeModel({ pick: 'Not now' });
  const device = phone({ promo: { nodes: promoNodes, on: {} } }, 'promo');
  const result = await runStep(device, 'set_profile', {}, { ...fast, screenHelper: createScreenHelper({ store, client: model }) });
  assert.equal(result.status, 'needs_help');
  assert.ok(store.rows.some((row) => row.failures >= 1));
});

test('the danger list is never offered and never tapped, whatever the model says', async () => {
  const nodes = [
    { text: 'Your account needs attention.', clickable: false },
    { text: 'Advertise', clickable: false },
    { text: 'Delete account', resourceId: `${W}delete` },
    { text: 'Pay now', resourceId: `${W}pay` },
    { text: 'Log out', resourceId: `${W}logout` },
    { text: 'Contact us', resourceId: `${W}contact` },
    { text: 'Share your contacts', resourceId: `${W}contacts` },
    { text: 'Change number', resourceId: `${W}change` },
    { text: 'Report', resourceId: `${W}report` },
  ];
  assert.equal(candidates(nodes).length, 0);
  assert.ok(nodes.filter((node) => node.clickable !== false).every(isDangerous));
  // The model asks to tap control 0, which does not exist in the (empty) safe list: a person takes over.
  const model = fakeModel({ answer: { action: 'tap', target: 0, reason: 'try' } });
  const device = phone({ scary: { nodes } }, 'scary');
  const result = await runStep(device, 'set_profile', {}, { ...fast, screenHelper: createScreenHelper({ client: model }) });
  assert.equal(result.status, 'needs_help');
  assert.match(result.reason, /model_target_invalid/);
  assert.equal(device.actions.filter((a) => a.startsWith('tap')).length, 0, 'nothing was tapped');
});

test('the model never sees a phone number or a code: digit runs are masked', () => {
  const nodes = [
    { text: 'Verifying +966 55 123 4567', clickable: false },
    { text: 'Enter code 123456', clickable: false },
    { text: 'Next', resourceId: `${W}next` },
  ];
  const prompt = describeScreen({ step: 'enter_number', nodes, choices: candidates(nodes) });
  assert.doesNotMatch(prompt, /\d{4,}|55 123|4567|123456/);
  assert.match(prompt, /0: Next \[next\]/);
});

test('the same screen on another number has the same fingerprint; another screen does not', () => {
  const a = [{ text: 'Verifying +966 55 123 4567', clickable: false }, { text: 'Next', resourceId: `${W}next` }];
  const b = [{ text: 'Verifying +966 50 999 0000', clickable: false }, { text: 'Next', resourceId: `${W}next` }];
  assert.equal(fingerprint(a), fingerprint(b));
  assert.notEqual(fingerprint(a), fingerprint(promoNodes));
});

test('when the model says a person must decide, the robot stops at once (no guessing, no second call)', async () => {
  const model = fakeModel({ answer: { action: 'hand_over', target: -1, reason: 'looks like a security warning' } });
  const device = phone({ promo: { nodes: promoNodes } }, 'promo');
  const result = await runStep(device, 'set_profile', {}, { ...fast, screenHelper: createScreenHelper({ client: model }) });
  assert.equal(result.status, 'needs_help');
  assert.match(result.reason, /^unexpected_screen:/);
  assert.equal(model.requests.length, 1);
});

test('a refused or failed model call hands over instead of guessing', async () => {
  for (const client of [fakeModel({ stop: 'refusal', answer: { action: 'tap', target: 0, reason: 'x' } }),
    { messages: { async create() { throw new Error('network'); } } }]) {
    const device = phone({ promo: { nodes: promoNodes } }, 'promo');
    const result = await runStep(device, 'set_profile', {}, { ...fast, screenHelper: createScreenHelper({ client }) });
    assert.equal(result.status, 'needs_help');
    assert.equal(device.actions.filter((a) => a.startsWith('tap')).length, 0);
  }
});

test(`at most ${MAX_DECISIONS} model decisions in one step, then a person`, async () => {
  // Every "Next" leads to yet another new screen.
  const screens = {};
  for (let i = 0; i < MAX_DECISIONS + 3; i += 1) {
    screens[`new${i}`] = { nodes: [{ text: `Brand new screen number ${'abcdefghij'[i]}`, clickable: false }, { text: 'Next', resourceId: `${W}next${i}` }], on: { [`tap:${W}next${i}`]: `new${i + 1}` } };
  }
  const model = fakeModel({ pick: 'Next' });
  const result = await runStep(phone(screens, 'new0'), 'set_profile', {}, { ...fast, maxActions: 100, screenHelper: createScreenHelper({ client: model }) });
  assert.equal(result.status, 'needs_help');
  assert.match(result.reason, /screen_helper_limit/);
  assert.equal(model.requests.length, MAX_DECISIONS);
});

test('with the helper off, an unknown screen goes to a person exactly as before', async () => {
  const device = phone({ promo: { nodes: promoNodes } }, 'promo');
  const result = await runStep(device, 'set_profile', {}, fast);
  assert.equal(result.status, 'needs_help');
  assert.equal(result.reason, 'unexpected_screen');
  const learnedOnly = await runStep(phone({ promo: { nodes: promoNodes } }, 'promo'), 'set_profile', {}, { ...fast, screenHelper: createScreenHelper({ store: memoryStore() }) });
  assert.equal(learnedOnly.reason, 'unexpected_screen', 'learned-only mode with nothing learned falls back to the old path');
});

test('switches: off unless LINE_SERVICE_SCREEN_HELPER says learned or model; the model name is checked', () => {
  const env = (values) => (name) => values[name];
  assert.equal(lineServiceSwitches(env({})).screenHelper, 'off');
  assert.equal(lineServiceSwitches(env({ LINE_SERVICE_SCREEN_HELPER: 'yes' })).screenHelper, 'off');
  assert.equal(lineServiceSwitches(env({ LINE_SERVICE_SCREEN_HELPER: 'model' })).screenHelper, 'model');
  assert.equal(lineServiceSwitches(env({ LINE_SERVICE_SCREEN_MODEL: 'claude-haiku-5-5' })).screenModel, 'claude-haiku-5-5');
  assert.equal(lineServiceSwitches(env({ LINE_SERVICE_SCREEN_MODEL: 'gpt; drop' })).screenModel, 'claude-opus-5-5');
  const deps = { db: { query: async () => ({ rows: [] }) }, log: () => {} };
  assert.equal(screenHelperOptions({ deps, switches: { screenHelper: 'off' } }), undefined);
  const options = screenHelperOptions({ deps, switches: { screenHelper: 'model', screenModel: 'claude-opus-5-5' } });
  assert.equal(typeof options.makeScreenHelper, 'function');
});

test('each step gets its own helper (and its own decision limit) from the factory', async () => {
  let made = 0;
  const makeScreenHelper = () => { made += 1; return createScreenHelper({ client: fakeModel({ pick: 'Not now' }) }); };
  for (let i = 0; i < 2; i += 1) {
    const device = phone({ promo: { nodes: promoNodes, on: { [`tap:${W}nux_secondary`]: 'home' } }, home: { nodes: homeNodes } }, 'promo');
    assert.equal((await runStep(device, 'set_profile', {}, { ...fast, makeScreenHelper })).status, 'done');
  }
  assert.equal(made, 2);
});

test('what leaves for the model: pairing codes, e-mails and every word with a digit are masked; chat rows are never sent', () => {
  const nodes = [
    { text: 'Your code is ABCD-1234', clickable: false },
    { text: 'Or type ABCDEFGH', clickable: false },
    { text: 'Code 4K9P-7XQ2 expires', clickable: false },
    { text: 'SMS sent to +966 55 123 4567 at 10:42', clickable: false },
    { text: 'Write to owner@example.com', clickable: false },
    { text: 'Customer name here', resourceId: `${W}conversations_row_contact_name`, clickable: false },
    { text: 'Is the flat still free?', resourceId: `${W}single_msg_tv`, clickable: false },
    { text: '123456', clickable: false },
    { text: 'Continue', resourceId: `${W}continue` },
    { text: 'Open chat', resourceId: `${W}conversations_row` },
  ];
  // An all-letter pairing code (ABCDEFGH) is masked because the robot holds it; an all-capitals word like CONTINUE is not.
  const held = ['ABCDEFGH'];
  const choices = candidates(nodes, held);
  const prompt = describeScreen({ step: 'link_device', nodes, choices, held });
  for (const secret of ['ABCD', '1234', 'ABCDEFGH', '4K9P', '7XQ2', '966', '4567', '10:42', 'owner@', 'example.com', 'Customer name', 'flat still free', '123456']) {
    assert.ok(!prompt.includes(secret), `"${secret}" must not reach the model`);
  }
  assert.match(prompt, /Your code is #/);
  assert.match(prompt, /Write to \[email\]/);
  assert.deepEqual(choices.map((node) => node.text), ['Continue'], 'a chat row is never offered as a control');
  assert.doesNotMatch(prompt, /^- #$/m, 'a line with nothing left but # is not sent');
});

test('the model request carries text only (no image) and the fixed system prompt', async () => {
  const model = fakeModel({ pick: 'Not now' });
  await createScreenHelper({ client: model }).decide({ step: 'set_profile', nodes: promoNodes });
  const [request] = model.requests;
  assert.equal(typeof request.messages[0].content, 'string', 'one plain text message: no screenshot or file');
  assert.equal(request.messages.length, 1);
  assert.equal(typeof request.system, 'string');
});

// ---- 8 Dec 2026, after the fake-WhatsApp run with the real model (D:/wassel-dammam/wa-robot-test/sim.mjs) ----

/** A fake model that answers a fixed list of decisions, one per request. */
function scriptedModel(answers) {
  const requests = [];
  return {
    requests,
    messages: {
      async create(request) {
        requests.push(request);
        const decision = answers[Math.min(requests.length - 1, answers.length - 1)];
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ value: 'none', ...decision }) }] };
      },
    },
  };
}

test('a new code screen: the model says the number step reached its goal, then asks the robot to type the code it never sees', async () => {
  const codeNodes = [{ text: 'Enter the 6-digit code', clickable: false }, { text: 'Code', resourceId: `${W}otp_field`, className: 'android.widget.EditText' }];
  const device = createFakeDevice({ start: 'code', screens: {
    code: { nodes: codeNodes, on: { 'type=123456': 'done' } },
    done: { nodes: [{ text: 'Restore backup' }, { text: 'Skip' }, { text: 'Restore' }], on: {} },
  } });
  const numberModel = scriptedModel([{ action: 'goal_reached', target: -1, reason: 'code screen' }]);
  const first = await runStep(device, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, { ...fast, screenHelper: createScreenHelper({ client: numberModel }) });
  assert.equal(first.status, 'done');
  assert.equal(first.outcome, 'code_requested');
  const codeModel = scriptedModel([{ action: 'type', target: 0, value: 'code', reason: 'the code field' }]);
  const second = await runStep(device, 'type_code', { code: '123456' }, { ...fast, screenHelper: createScreenHelper({ client: codeModel }) });
  assert.equal(second.outcome, 'registered');
  assert.deepEqual(device.typed, ['123456']);
  assert.ok(!JSON.stringify(codeModel.requests).includes('123456'), 'the code never reaches the model');
});

test('the model can only type a value the robot holds for this step, and each value only once', async () => {
  const nodes = [{ text: 'Enter your PIN', clickable: false }, { text: 'PIN', resourceId: `${W}pin_box`, className: 'android.widget.EditText' }];
  const device = createFakeDevice({ start: 's', screens: { s: { nodes, on: {} } } });
  const model = scriptedModel([{ action: 'type', target: 0, value: 'pin', reason: 'pin' }]);
  const result = await runStep(device, 'type_code', { code: '123456' }, { ...fast, screenHelper: createScreenHelper({ client: model }) });
  assert.equal(result.status, 'needs_help');
  assert.match(result.reason, /model_value_not_held/);
  assert.equal(device.typed.length, 0);
  const again = createFakeDevice({ start: 's', screens: { s: { nodes: [{ text: 'Your business name', clickable: false }, { text: 'Name', resourceId: `${W}bn`, className: 'android.widget.EditText' }], on: {} } } });
  const twice = scriptedModel([{ action: 'type', target: 0, value: 'business_name', reason: 'name' }]);
  const result2 = await runStep(again, 'set_profile', { businessName: 'Test' }, { ...fast, screenHelper: createScreenHelper({ client: twice }) });
  assert.match(result2.reason, /value_already_typed/);
  assert.deepEqual(again.typed, ['Test'], 'typed once, never twice');
});

// Until the review of 20 Dec 2026 such a row was pressed on an unknown screen too (the language "English"); now by position
// only on a screen the table knows (the next-but-one test).
test('a row WhatsApp reports as not clickable is offered as "(row)", and not tapped by position on an unknown screen', async () => {
  const nodes = [{ text: 'Choose your language', clickable: false }, { text: 'English', clickable: false }, { text: 'Next', resourceId: `${W}lang_next` }];
  const choices = candidates(nodes);
  assert.deepEqual(choices.map((node) => [node.text, Boolean(node.byPosition)]), [['Next', false], ['Choose your language', true], ['English', true]]);
  assert.match(describeScreen({ step: 'enter_number', nodes, choices }), /2: English \(row\)/);
  const device = createFakeDevice({ start: 'lang', screens: { lang: { nodes, on: { 'tapAt:English': 'welcome' } }, welcome: { nodes: [{ text: 'Welcome to WhatsApp Business' }, { text: 'Agree and continue', resourceId: `${W}eula_accept` }], on: {} } } });
  const model = scriptedModel([{ action: 'tap', target: 2, reason: 'English' }, { action: 'hand_over', target: -1, reason: 'stop here' }]);
  await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, { ...fast, screenHelper: createScreenHelper({ client: model }) });
  assert.ok(!device.actions.includes('tapAt:English'));
});

test('what the model tried that left the screen unchanged is told to it the next time', async () => {
  const nodes = [{ text: 'Choose your language', clickable: false }, { text: 'English', clickable: false }, { text: 'Next', resourceId: `${W}lang_next` }];
  const device = createFakeDevice({ start: 'lang', screens: { lang: { nodes, on: {} } } });
  const model = scriptedModel([{ action: 'tap', target: 0, reason: 'Next' }, { action: 'hand_over', target: -1, reason: 'stop' }]);
  await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, { ...fast, screenHelper: createScreenHelper({ client: model }) });
  assert.match(model.requests[1].messages[0].content, /Already tried on this screen[\s\S]*tap 0: Next/);
});

test('a known screen whose expected control is missing goes to the model instead of a person', async () => {
  // The table reads this as Linked devices, but "Link a device" is a plain row, not the recorded button.
  const nodes = [{ text: 'Linked devices', clickable: false }, { text: 'Link a device', clickable: false }, { text: 'Use WhatsApp on Web, Desktop, or other devices.', clickable: false }];
  const device = createFakeDevice({ start: 'linked', screens: { linked: { nodes, on: { 'tapAt:Link a device': 'linked' } } } });
  const model = scriptedModel([{ action: 'tap', target: 1, reason: 'Link a device' }, { action: 'hand_over', target: -1, reason: 'stop' }]);
  await runStep(device, 'link_device', { getPairingCode: async () => 'ABCD1234' }, { ...fast, screenHelper: createScreenHelper({ client: model }) });
  assert.ok(model.requests.length >= 1, 'the model was asked');
  assert.ok(device.actions.includes('tapAt:Link a device'));
});

test('money words in an id alone do not hide a Close button; on a label they do', () => {
  assert.equal(isDangerous({ contentDesc: 'Close', resourceId: `${W}boost_close` }), false);
  assert.equal(isDangerous({ text: 'Boost now', resourceId: `${W}boost_start` }), true);
  assert.equal(isDangerous({ text: 'Advertise' }), true);
});

// ---- 8 Dec 2026, head's review of #71 (points 2-5 and nits; point 1 is in learned-screens-database.node.mjs) ----

test('review 2: the danger list holds in Arabic, and Android permission allow buttons are refused by id and label', () => {
  for (const text of ['حذف الحساب', 'تسجيل الخروج', 'ادفع الآن', 'شراء', 'اشترك', 'ترقية', 'إبلاغ', 'حظر', 'اتصل بي', 'مكالمة صوتية', 'نقل الحساب', 'مشاركة', 'دعوة', 'أرشفة', 'كتم', 'السماح', 'إعلان']) {
    assert.equal(isDangerous({ text }), true, text);
  }
  assert.equal(isDangerous({ text: 'While using the app', resourceId: 'com.android.permissioncontroller:id/permission_allow_foreground_only_button' }), true);
  assert.equal(isDangerous({ text: 'Only this time', resourceId: 'com.android.permissioncontroller:id/permission_allow_one_time_button' }), true);
  assert.equal(isDangerous({ text: 'ليس الآن' }), false, 'Not now (Arabic) stays tappable');
  assert.equal(isDangerous({ text: 'إلغاء' }), false, 'Cancel (Arabic) stays tappable; only "unlink" is dangerous');
  const offered = candidates([{ text: 'اتصل بي', resourceId: `${W}call` }, { text: 'ليس الآن', resourceId: `${W}later` }]).map((n) => n.text);
  assert.deepEqual(offered, ['ليس الآن']);
});

test('review 3: Arabic-Indic digits and every held value (the company name too) are masked; CONTINUE is not', () => {
  assert.equal(masked('+٩٦٦ ٥٥ ١٢٣ ٤٥٦٧'), '#');
  assert.equal(masked('الرمز ١٢٣٤٥٦'), 'الرمز #');
  assert.equal(masked('CONTINUE'), 'CONTINUE');
  assert.equal(masked('Welcome, Alpha Homes!', ['Alpha Homes']), 'Welcome, #!');
  const nodes = [{ text: 'Business name', clickable: false }, { text: 'Alpha Homes', resourceId: `${W}biz` }, { text: 'Next', resourceId: `${W}next` }];
  const prompt = describeScreen({ step: 'set_profile', nodes, choices: candidates(nodes, ['Alpha Homes']), held: ['Alpha Homes'] });
  assert.ok(!prompt.includes('Alpha'), 'the company name never reaches the model');
  assert.match(prompt, /\(filled in, value hidden\)/);
  assert.equal(cleanReason('Typing <b>Alpha Homes</b> for +966 55', ['Alpha Homes']), 'Typing b#b for #');
});

test('review 4: back and wait are never learned; a step that ends with a person turns its successes into failures', async () => {
  const store = memoryStore();
  const promo = [{ text: 'Meet Meta AI', clickable: false }, { text: 'Not now', resourceId: `${W}later` }];
  const helper = createScreenHelper({ store, client: fakeModel({ answer: { action: 'back', target: -1, value: 'none', reason: 'back' } }) });
  await helper.decide({ step: 'set_profile', nodes: promo });
  await helper.judge([{ text: 'Other' }]);
  assert.equal(store.rows.length, 0, 'back is not stored');
  const tapper = createScreenHelper({ store, client: fakeModel({ pick: 'Not now' }) });
  await tapper.decide({ step: 'set_profile', nodes: promo });
  await tapper.judge([{ text: 'Dead end' }]);
  assert.equal(store.rows[0].successes, 1);
  await tapper.stepFailed();
  assert.equal(store.rows[0].failures, 1, 'the dead end is remembered as a failure, so the rule is never trusted');
  assert.equal(trusted(store.rows[0]), false);
});

test('review 4: learned taps count toward the step limit, and the runner calls stepFailed when the step goes to a person', async () => {
  const promo = [{ text: 'Meet Meta AI', clickable: false }, { text: 'Not now', resourceId: `${W}later` }];
  const store = memoryStore([{ step: 'set_profile', fingerprint: fingerprint(promo), action: 'tap', selector: { resourceId: `${W}later`, text: 'Not now' }, successes: 5 }]);
  const helper = createScreenHelper({ store });
  const device = phone({ promo: { nodes: promo } }, 'promo'); // tapping does nothing: the robot goes round
  const result = await runStep(device, 'set_profile', {}, { ...fast, screenHelper: helper });
  assert.equal(result.status, 'needs_help');
  assert.ok(store.rows[0].failures >= 1, 'the rule that left the screen unchanged is marked failed, so it stops at once');
  assert.equal(trusted(store.rows[0]), false);
  // Counted like model answers: the 6th learned tap in one step is refused.
  const fresh = memoryStore([{ step: 'set_profile', fingerprint: fingerprint(promo), action: 'tap', selector: { resourceId: `${W}later`, text: 'Not now' }, successes: 5 }]);
  const counted = createScreenHelper({ store: fresh });
  const answers = [];
  for (let i = 0; i <= MAX_DECISIONS; i += 1) answers.push((await counted.decide({ step: 'set_profile', nodes: promo })).action);
  assert.deepEqual(answers, [...Array(MAX_DECISIONS).fill('tap'), 'hand_over']);
});

test('review 4: a known screen gets one helper fallback per screen, and the stuck check stays on', async () => {
  const nodes = [{ text: 'Linked devices', clickable: false }, { text: 'Link a device', clickable: false }, { text: 'Use WhatsApp on Web, Desktop, or other devices.', clickable: false }];
  const device = createFakeDevice({ start: 'linked', screens: { linked: { nodes, on: {} } } });
  const model = fakeModel({ answer: { action: 'tap', target: 1, value: 'none', reason: 'Link a device' } });
  const result = await runStep(device, 'link_device', { getPairingCode: async () => 'ABCD1234' }, { ...fast, screenHelper: createScreenHelper({ client: model }) });
  assert.equal(result.status, 'needs_help');
  assert.equal(model.requests.length, 1, 'one fallback on this screen, then a person');
});

test('review 5: the model gets room to think (max_tokens) and a per-order budget refusal hands over without a call', async () => {
  const model = fakeModel({ pick: 'Not now' });
  await createScreenHelper({ client: model }).decide({ step: 'set_profile', nodes: promoNodes });
  assert.equal(model.requests[0].max_tokens, MAX_TOKENS);
  assert.ok(MAX_TOKENS >= 4096);
  const refused = fakeModel({ pick: 'Not now' });
  const decision = await createScreenHelper({ client: refused, budget: { take: async () => false } }).decide({ step: 'set_profile', nodes: promoNodes });
  assert.deepEqual(decision, { action: 'hand_over', reason: 'screen_helper_order_limit' });
  assert.equal(refused.requests.length, 0);
});

// ---- 8 Dec 2026, head's second review of #71 ----

test('review2 1: Arabic is normalised before the danger list (tashkeel, tatweel, alef forms); Arabic "allow" labels refused', async () => {
  const { normalise } = await import('../lineService/screenHelper.mjs');
  assert.equal(normalise('إبلَاغ'), 'ابلاغ');
  for (const text of ['حَذْف', 'حـذف', 'اتَّصِل بي', 'إبلَاغ', 'أثناء استخدام التطبيق', 'هذه المرة فقط', 'سماح', 'السماح', 'مُشارَكة', 'دعوة']) {
    assert.equal(isDangerous({ text }), true, text);
  }
  assert.equal(isDangerous({ text: 'ليس الآن' }), false);
});

test('review2 2: held values are masked through NBSP, Arabic spelling and a cut-off company name, on every step', async () => {
  assert.equal(masked('Welcome Alpha Homes', ['Alpha Homes']), 'Welcome #');
  assert.equal(masked('Alpha Homes Real Es…', ['Alpha Homes Real Estate']), '#');
  assert.equal(masked('Alpha Homes Real...', ['Alpha Homes Real Estate']), '#');
  assert.equal(masked('شركة الأُفق', ['شركة الافق']), '#');
  assert.equal(masked('Alpha', ['Alpha Homes Real Estate']), 'Alpha', 'a short word is not a cut-off name');
  // The company name reaches the runner as an order-wide held value and is masked on the number step too.
  const model = fakeModel({ answer: { action: 'hand_over', target: -1, value: 'none', reason: 'stop' } });
  const device = phone({ s: { nodes: [{ text: 'Account for Alpha Homes Real Estate', clickable: false }, { text: 'Continue', resourceId: `${W}c` }] } }, 's');
  await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, { ...fast, screenHelper: createScreenHelper({ client: model }), held: ['Alpha Homes Real Estate'] });
  assert.ok(!JSON.stringify(model.requests).includes('Alpha'), 'the company name never reaches the model on the number step');
});

test('review2 3: no order id means no model call (fail closed); a database error refuses too', async () => {
  const { orderModelBudget } = await import('../lineService/screenHelper.mjs');
  const model = fakeModel({ pick: 'Not now' });
  const options = screenHelperOptions({
    deps: { db: { query: async () => ({ rows: [] }) }, anthropic: model, log: () => {} },
    switches: lineServiceSwitches((name) => ({ LINE_SERVICE_SCREEN_HELPER: 'model' })[name]),
  });
  const decision = await options.makeScreenHelper({}).decide({ step: 'set_profile', nodes: promoNodes });
  assert.deepEqual(decision, { action: 'hand_over', reason: 'screen_helper_order_limit' });
  assert.equal(model.requests.length, 0);
  const broken = orderModelBudget({ query: async () => { throw new Error('connection lost'); } }, '00000000-0000-4000-8000-000000000001');
  assert.equal(await broken.take(), false);
});
