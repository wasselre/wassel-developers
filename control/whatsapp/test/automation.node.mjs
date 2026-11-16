// Scripted-phone tests of the automatic Wassel-line setup. The scripts are synthetic (not recorded from a
// device); see lineService/fixtures/scripts.mjs. No provider, company or network is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runStep } from '../lineService/runner.mjs';
import { automateNumber, automateRetry, automateSecret, helpReason, MAX_WRONG_CODES } from '../lineService/automate.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { bannedScript, setupScript, SYNTHETIC_LABEL, unexpectedScript, updateScript } from '../lineService/fixtures/scripts.mjs';
import { classify, splitE164 } from '../lineService/screens.mjs';

const fast = { settleMs: 0, pollMs: 0, pollLimit: 5 };
const order = { id: 'c0000000-0000-4000-8000-000000000001', company_order_id: '11111111-1111-4111-8111-111111111111', company: 'alpha', queue: 'automation', phone_e164: '+966551234567', state: 'phone_ready' };

function context(device, extra = {}) {
  const calls = [];
  const helps = [];
  return {
    calls,
    helps,
    ctx: {
      order, device, runOptions: fast, profile: { businessName: 'شركة تجربة' },
      advanceOrder: async (o, state, detail) => { calls.push({ state, detail, queue: o.queue }); return { ok: true }; },
      saveHelp: async (o, help) => { helps.push({ queue: o.queue, help }); },
      getPairingCode: async () => 'ABCD-1234',
      ...extra,
    },
  };
}

test('every script is labelled synthetic', () => {
  for (const script of [setupScript(), bannedScript(), unexpectedScript(), updateScript()]) assert.equal(script.label, SYNTHETIC_LABEL);
});

test('E.164 numbers split into the country code WhatsApp asks for', () => {
  assert.deepEqual(splitE164('+966551234567'), { countryCode: '966', national: '551234567' });
  assert.deepEqual(splitE164('+971501234567'), { countryCode: '971', national: '501234567' });
  assert.deepEqual(splitE164('+12025550123'), { countryCode: '1', national: '2025550123' });
  assert.equal(splitE164('0551234567'), null);
  assert.equal(splitE164('+999123456789'), null);
});

test('an empty or unknown screen is never classified as a known one', () => {
  assert.equal(classify([]), 'unknown');
  assert.equal(classify([{ text: 'Rate your experience', resourceId: '', contentDesc: '' }]), 'unknown');
});

test('a full setup runs with no person: number, code, profile, Linked devices and pairing code', async () => {
  const device = createFakeDevice(setupScript());
  const { ctx, calls, helps } = context(device);
  assert.deepEqual(await automateNumber(ctx), { status: 'waiting_for_code' });
  assert.deepEqual(device.typed, ['966', '551234567']);
  assert.equal(device.actions[0], 'open:com.whatsapp.w4b');
  assert.equal(device.actions.includes('tap:com.android.permissioncontroller:id/permission_deny_button'), true);

  const result = await automateSecret(ctx, 'code', '123456');
  assert.deepEqual(result, { status: 'checking_number' });
  assert.deepEqual(calls.map((call) => call.state), ['number_sent', 'waiting_for_code', 'registered', 'linking', 'checking_number']);
  assert.deepEqual(device.typed, ['966', '551234567', '123456', 'شركة تجربة', 'ABCD1234']);
  assert.equal(device.screen, 'linked_one');
  assert.equal(helps.length, 0);
  // The code is typed once and never leaves the phone step: not in a callback, not in a detail.
  assert.equal(device.typed.filter((text) => text === '123456').length, 1);
  assert.equal(JSON.stringify(calls).includes('123456'), false);
});

test('a PIN request, a wrong PIN and the right PIN', async () => {
  const device = createFakeDevice(setupScript(), { start: 'code_entry' });
  const { ctx, calls } = context(device);
  assert.deepEqual(await automateSecret(ctx, 'code', '222222'), { status: 'pin_needed' });
  assert.deepEqual(await automateSecret(ctx, 'pin', '111111'), { status: 'pin_needed', wrongPin: true, wrongPins: 1 });
  assert.deepEqual(calls.at(-1).detail, { reason: 'wrong_pin', pin_attempt: 1 });
  assert.deepEqual(await automateSecret({ ...ctx, wrongPins: 1 }, 'pin', '654321'), { status: 'checking_number' });
  assert.equal(JSON.stringify(calls).includes('654321'), false);
});

test('a second wrong PIN goes to a person before WhatsApp locks the number', async () => {
  const device = createFakeDevice(setupScript(), { start: 'pin_screen_after_code' });
  let saved = 0;
  const { ctx, calls, helps } = context(device, { wrongPins: 1, saveWrongPins: async (_o, count) => { saved = count; } });
  const result = await automateSecret(ctx, 'pin', '111111');
  assert.equal(result.status, 'needs_help');
  assert.equal(saved, 2);
  assert.deepEqual(calls.map((call) => [call.state, call.detail.reason]), [['needs_help', 'automation:type_pin:wrong_pins']]);
  assert.equal(helps[0].queue, 'assisted');
});

test('a retry resumes from the stopped step: the code asks the client again, later steps continue on the phone', async () => {
  const codeCtx = context(createFakeDevice(setupScript(), { start: 'code_entry' }));
  assert.deepEqual(await automateRetry(codeCtx.ctx, 'type_code'), { status: 'waiting_for_code' });
  const linkCtx = context(createFakeDevice(setupScript(), { start: 'home' }));
  assert.deepEqual(await automateRetry(linkCtx.ctx, 'link_device'), { status: 'checking_number' });
  assert.deepEqual(linkCtx.calls.map((call) => call.state), ['registered', 'linking', 'checking_number']);
  const unknown = context(createFakeDevice(setupScript()));
  assert.equal((await automateRetry(unknown.ctx, 'mystery')).status, 'needs_help');
});

test('a wrong code asks for another; the third goes to a person', async () => {
  const device = createFakeDevice(setupScript(), { start: 'code_entry' });
  let wrong = 0;
  const { ctx, calls, helps } = context(device, { saveWrongCodes: async (_o, count) => { wrong = count; } });
  assert.deepEqual(await automateSecret({ ...ctx, wrongCodes: 0 }, 'code', '000000'), { status: 'waiting_for_code', wrongCodes: 1 });
  assert.deepEqual(calls.map((call) => call.state), ['wrong_code', 'waiting_for_code']);
  assert.equal(device.screen, 'code_entry_again');
  calls.length = 0;
  const third = createFakeDevice(setupScript(), { start: 'code_entry' });
  const result = await automateSecret({ ...ctx, device: third, wrongCodes: MAX_WRONG_CODES - 1 }, 'code', '000000');
  assert.equal(result.status, 'needs_help');
  assert.equal(wrong, MAX_WRONG_CODES);
  assert.deepEqual(calls.map((call) => call.state), ['needs_help']);
  assert.equal(calls[0].queue, 'assisted');
  assert.equal(calls[0].detail.reason, helpReason('type_code', 'three_wrong_codes'));
  assert.equal(helps[0].queue, 'assisted');
});

test('an expired code is resent on the phone and the client is asked for the new one', async () => {
  const device = createFakeDevice(setupScript(), { start: 'code_entry' });
  const { ctx, calls } = context(device);
  assert.deepEqual(await automateSecret(ctx, 'code', '333333'), { status: 'waiting_for_code', resent: true });
  assert.deepEqual(calls.map((call) => call.state), ['code_expired', 'waiting_for_code']);
  assert.equal(device.actions.includes('tap:Resend SMS'), true);
  assert.equal(device.screen, 'code_entry_new');
});

test('a banned number is reported as banned, not handed over', async () => {
  const device = createFakeDevice(bannedScript());
  const { ctx, calls } = context(device);
  assert.deepEqual(await automateNumber(ctx), { status: 'number_banned' });
  assert.deepEqual(calls.map((call) => call.state), ['number_banned']);
});

test('an unknown screen is never tapped: the order goes to a person with the step and screen', async () => {
  const device = createFakeDevice(unexpectedScript());
  const { ctx, calls, helps } = context(device);
  const result = await automateNumber(ctx);
  assert.equal(result.status, 'needs_help');
  assert.deepEqual(helps[0].help, { step: 'enter_number', reason: 'unexpected_screen', screen: 'unknown', unknown_outcome: false, at: helps[0].help.at });
  assert.deepEqual(calls.map((call) => call.state), ['needs_help']);
  assert.equal(calls[0].detail.reason, 'automation:enter_number:unexpected_screen');
  assert.equal(device.actions.filter((action) => action.startsWith('tap:')).at(-1), 'tap:android:id/button1');
});

test('WhatsApp asking for an update goes to a person', async () => {
  const result = await runStep(createFakeDevice(updateScript()), 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.equal(result.status, 'needs_help');
  assert.equal(result.reason, 'whatsapp_update_required');
});

test('a code typed on the wrong screen, a bad pairing code and a lost answer all hand over', async () => {
  const notCode = await runStep(createFakeDevice(setupScript(), { start: 'home' }), 'type_code', { code: '123456' }, fast);
  assert.deepEqual([notCode.status, notCode.reason, notCode.screen], ['needs_help', 'not_on_code_screen', 'home']);

  const badPairing = await runStep(createFakeDevice(setupScript(), { start: 'home' }), 'link_device', { getPairingCode: async () => 'nope' }, fast);
  assert.equal(badPairing.reason, 'pairing_code_invalid');

  const lost = setupScript();
  lost.screens.code_entry.on['type=123456'] = { error: 'unknown_outcome' };
  const unknown = await runStep(createFakeDevice(lost, { start: 'code_entry' }), 'type_code', { code: '123456' }, fast);
  assert.deepEqual([unknown.status, unknown.unknownOutcome], ['needs_help', true]);

  const stuck = setupScript();
  stuck.screens.verifying.on = {};
  const slow = await runStep(createFakeDevice(stuck, { start: 'code_entry' }), 'type_code', { code: '123456' }, fast);
  assert.equal(slow.reason, 'no_answer_from_whatsapp');
});

test('input is checked before anything is typed', async () => {
  const device = createFakeDevice(setupScript(), { start: 'code_entry' });
  const result = await runStep(device, 'type_code', { code: '12345' }, fast);
  assert.equal(result.reason, 'invalid_input');
  assert.deepEqual(device.typed, []);
});
