// Robot test B fixes (16 Dec 2026): what stopped the one-button Wassel line on a real phone, each with its test.
// Synthetic phones and answers only; no provider, company or network is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStep } from '../lineService/runner.mjs';
import { automateNoCode, automateResume, automateRetry } from '../lineService/automate.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { uiNodes } from '../lineService/device.mjs';
import { classify } from '../lineService/screens.mjs';
import { masked, waitTime } from '../lineService/screenHelper.mjs';
import { NUMBER_STEP_RESERVE_MS, phoneAdb, waitForCloudIp } from '../lineService/index.mjs';
import { createDuoPlusClient, DUOPLUS_BASE_URL } from '../lib/duoplus.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lineService', 'fixtures', 'recorded');
const fixtures = Object.fromEntries(readdirSync(DIR).filter((name) => name.endsWith('.json'))
  .map((name) => [name.replace(/\.json$/, ''), JSON.parse(readFileSync(join(DIR, name), 'utf8'))]));
const nodesOf = (name) => uiNodes(fixtures[name].answer);
const fast = { settleMs: 0, pollMs: 0, pollLimit: 4 };
const W = 'com.whatsapp.w4b:id/';
const phone = (screens, start) => createFakeDevice({ screens }, { start });

// ---------------------------------------------------------------- 1. power-on: wait for the cloud IP

function listing(answers) {
  const calls = [];
  return {
    calls,
    async list(body) {
      calls.push(body);
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (next instanceof Error) throw next;
      return { list: next ? [{ id: body.image_id[0], ...next }] : [] };
    },
  };
}

test('fix 1: a phone that is still starting is waited for until it is on with a cloud IP', async () => {
  const slept = [];
  const duoplus = listing([{ status: 10 }, new Error('DuoPlus temporarily unavailable'), { status: 10, ip: '' }, { status: 1, ip: '198.51.100.9' }]);
  let clock = 0;
  const ok = await waitForCloudIp(duoplus, 'P1', { sleep: async (ms) => { slept.push(ms); clock += ms; }, cloudIpPollMs: 5_000 }, null, () => clock);
  assert.equal(ok, true);
  assert.equal(duoplus.calls.length, 4);
  assert.deepEqual(slept, [5_000, 5_000, 5_000]);
  assert.deepEqual(duoplus.calls[0], { image_id: ['P1'], pagesize: 1 });
});

test('fix 1: no IP within the limit, or the run\'s deadline less the number step, answers false (phone_not_ready)', async () => {
  let clock = 0;
  const sleep = async (ms) => { clock += ms; };
  const never = listing([{ status: 10 }]);
  assert.equal(await waitForCloudIp(never, 'P1', { sleep, cloudIpPollMs: 5_000, cloudIpTimeoutMs: 30_000 }, null, () => clock), false);
  assert.ok(clock <= 30_000 && never.calls.length >= 6);
  clock = 0;
  const short = listing([{ status: 10 }]);
  assert.equal(await waitForCloudIp(short, 'P1', { sleep, cloudIpPollMs: 5_000 }, NUMBER_STEP_RESERVE_MS + 12_000, () => clock), false);
  assert.ok(clock <= 12_000, 'stops early enough for the number step');
  // A phone already up costs one read; a client that cannot list does not wait.
  assert.equal(await waitForCloudIp(listing([{ status: 1, ip: '198.51.100.9' }]), 'P1', { sleep }, null, () => 0), true);
  assert.equal(await waitForCloudIp({}, 'P1'), true);
});

// ---------------------------------------------------------------- 3. ADB: opened for the run, always closed

function adbFake({ adb = 0, openError = null, closeError = null, afterOpen = 1 } = {}) {
  const calls = [];
  let state = adb;
  return {
    calls,
    async info(id) { calls.push(['info', id]); return { id, adb_status: state }; },
    async openAdb(ids, control) { calls.push(['openAdb', ids, control]); if (openError) throw openError; state = afterOpen; return { success: ids, fail: [] }; },
    async closeAdb(ids, control) { calls.push(['closeAdb', ids, control]); if (closeError) throw closeError; state = 0; return { success: ids, fail: [] }; },
  };
}

test('fix 3: ADB is opened for the order\'s own phone only, logged, and closed; nothing is printed or thrown', async () => {
  const logs = [];
  const duoplus = adbFake();
  const adb = phoneAdb({ duoplus, phoneId: 'P1', order: { id: 'o1' }, step: 'type_code', log: async (_o, detail) => { logs.push(detail); }, sleep: async () => {} });
  assert.equal(await adb.open(), 'opened');
  assert.equal(await adb.close(), 'closed');
  assert.deepEqual(duoplus.calls.map((call) => call[0]), ['info', 'openAdb', 'info', 'closeAdb']);
  assert.deepEqual(duoplus.calls[1], ['openAdb', ['P1'], { apply: true }]);
  assert.deepEqual(duoplus.calls[3], ['closeAdb', ['P1'], { apply: true }]);
  assert.deepEqual(logs, [{ step: 'type_code', action: 'open', result: 'opened' }, { step: 'type_code', action: 'close', result: 'closed' }]);
});

test('20 Dec: an outage while ADB is switched off is waited out; DuoPlus\'s own refusal is final', async () => {
  for (const [fails, error, want, tries] of [[3, new TypeError('fetch failed'), 'closed', 4], [99, new TypeError('fetch failed'), 'close_failed', 6], [99, Object.assign(new Error('busy'), { code: 503 }), 'close_failed', 6], [99, Object.assign(new Error('no'), { code: 403 }), 'close_failed', 1], [99, new Error('DuoPlus HTTP request failed (404)'), 'close_failed', 1]]) {
    let calls = 0;
    const adb = phoneAdb({ duoplus: { openAdb: async () => {}, closeAdb: async () => { calls += 1; if (calls <= fails) throw error; } }, phoneId: 'P1', order: { id: 'o1' }, sleep: async () => {} });
    assert.deepEqual([await adb.close(), calls], [want, tries]);
  }
});

test('fix 3: a refused open is tried again before a position tap; a refused close is logged, never thrown', async () => {
  const logs = [];
  const refusal = Object.assign(new Error('DuoPlus reported 1 failed item(s)'), { failReasons: 'P1: The cloud phone is being configured' });
  const duoplus = adbFake({ openError: refusal, closeError: refusal });
  const adb = phoneAdb({ duoplus, phoneId: 'P1', order: { id: 'o1' }, log: async (_o, d) => { logs.push(d); }, sleep: async () => {} });
  assert.equal(await adb.open(), 'refused');
  assert.equal(await adb.ensure(), false);
  assert.equal(await adb.close(), 'close_failed');
  assert.deepEqual(logs.map((l) => `${l.action}:${l.result}`), ['open:refused', 'open:refused', 'close:close_failed']);
  // Already on: no second open, still closed at the end.
  const on = adbFake({ adb: 1 });
  const adbOn = phoneAdb({ duoplus: on, phoneId: 'P1', order: { id: 'o1' }, sleep: async () => {} });
  assert.equal(await adbOn.open(), 'already_on');
  assert.equal(await adbOn.close(), 'closed');
  assert.deepEqual(on.calls.map((c) => c[0]), ['info', 'closeAdb']);
  // No client: nothing to do, nothing thrown.
  assert.equal(await phoneAdb({ phoneId: 'P1' }).open(), 'unavailable');
});

test('fix 3: the client sends the documented open/close requests and never shows the key', async () => {
  const seen = [];
  const client = createDuoPlusClient({ apiKey: 'synthetic-duoplus-key', fetchImpl: async (url, init) => { seen.push({ url, body: JSON.parse(init.body) }); return Response.json({ code: 200, data: { success: ['P1'], fail: [] }, message: 'Success' }); } });
  const dry = await client.closeAdb(['P1']);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.request.headers['DuoPlus-API-Key'], '[redacted]');
  await client.openAdb(['P1'], { apply: true });
  await client.closeAdb(['P1'], { apply: true });
  assert.deepEqual(seen, [
    { url: `${DUOPLUS_BASE_URL}/api/v1/cloudPhone/openAdb`, body: { image_ids: ['P1'] } },
    { url: `${DUOPLUS_BASE_URL}/api/v1/cloudPhone/closeAdb`, body: { image_ids: ['P1'] } },
  ]);
  assert.throws(() => client.closeAdb([]), /between 1 and 20/);
});

// ---------------------------------------------------------------- 4. no SMS: clear reason, company's call fallback

test('fix 4: SMS refused for now is sms_limited; with the company\'s call fallback the code comes by one voice call', async () => {
  const used = () => phone({ sheet: { nodes: nodesOf('verify-method.sms-used'), on: { 'tap:Voice call': 'sheet', [`tap:${W}continue_button`]: 'code' } }, code: { nodes: nodesOf('code-entry.other-phone'), on: {} } }, 'sheet');
  const off = used();
  const stopped = await runStep(off, 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.deepEqual([stopped.status, stopped.reason], ['needs_help', 'sms_limited_wait_24h_0m']);
  assert.equal(off.actions.filter((a) => a.startsWith('tap:')).length, 0);
  const on = used();
  const called = await runStep(on, 'enter_number', { phoneE164: '+966551234567', numberConfirmed: true }, { ...fast, callFallback: true });
  assert.deepEqual([called.status, called.outcome], ['done', 'code_requested']);
  assert.deepEqual(on.actions.filter((a) => a.startsWith('tap:')), ['tap:Voice call', `tap:${W}continue_button`]);
});

test('fix 4: "Couldn\'t send an SMS" stops at once as sms_limited, never "Try another way"', async () => {
  const failed = phone({ failed: { nodes: nodesOf('sms-failed'), on: {} } }, 'failed');
  const result = await runStep(failed, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, fast);
  assert.deepEqual([result.status, result.reason], ['needs_help', 'sms_limited']);
});

test('fix 4: no SMS came (nocode timer): "Didn\'t receive code?" → Voice call, only when the company allows it', async () => {
  const script = () => phone({
    code: { nodes: nodesOf('code-entry.other-phone'), on: { [`tap:${W}fallback_methods_entry_button`]: 'sheet' } },
    sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'code' } },
  }, 'code');
  const calls = [];
  const advanceOrder = async (_o, state, detail) => { calls.push({ state, detail }); return { ok: true }; };
  const order = { id: 'c0000000-0000-4000-8000-000000000009', queue: 'automation', state: 'waiting_for_code', phone_e164: '+966551234567' };
  const offDevice = script();
  assert.deepEqual(await automateNoCode({ order, device: offDevice, advanceOrder, runOptions: fast, callFallback: false }), { status: 'waiting_for_code', skipped: 'call_fallback_off' });
  assert.equal(offDevice.actions.length, 0);
  const device = script();
  const result = await automateNoCode({ order, device, advanceOrder, runOptions: fast, callFallback: true, saveHelp: async () => {} });
  assert.deepEqual(result, { status: 'waiting_for_code', voiceCall: true });
  assert.ok(device.actions.includes('tap:Voice call'), device.actions.join(','));
  assert.equal(device.actions.includes('tap:Receive SMS'), false);
  assert.deepEqual(calls, [{ state: 'waiting_for_code', detail: { reason: 'voice_call' } }]);
});


test('16 Dec: a phone still on another number\'s code screen is not taken as this order\'s code request', async () => {
  const left = () => phone({ code: { nodes: nodesOf('code-entry.other-phone'), on: {} } }, 'code');
  const shown = nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '');
  const other = await runStep(left(), 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.deepEqual([other.status, other.reason], ['needs_help', 'whatsapp_holds_other_number']);
  // Run 2: the same number, but this order never asked for the code. Not a code request (it was taken as one).
  const same = await runStep(left(), 'enter_number', { phoneE164: '+966' + shown.slice(-9) }, fast);
  assert.deepEqual([same.status, same.reason], ['needs_help', 'whatsapp_old_code_screen']);
  // Only when this order asked for the SMS in an earlier run is that screen its own.
  const own = await runStep(left(), 'enter_number', { phoneE164: '+966' + shown.slice(-9), smsRequested: 'send' }, fast);
  assert.deepEqual([own.status, own.outcome], ['done', 'code_requested']);
});

// Recorded 16 Dec 2026 (run 3, read-only get_ui_state, number masked): the screen BEFORE the SMS is sent.
const SEND_OFFER = nodesOf('sms-send-offer');

test('run 3 (16 Dec): "We\'ll send you a 6-digit code" is not the code screen; Continue is tapped once and the SMS goes out', async () => {
  assert.equal(classify(SEND_OFFER), 'sms_send_offer');
  const device = phone({ entry: { nodes: nodesOf('phone-entry'), on: { [`tap:${W}registration_submit`]: 'check' } }, check: { nodes: nodesOf('confirm-number'), on: { 'tap:android:id/button1': 'offer' } }, offer: { nodes: SEND_OFFER, on: { [`tap:${W}primary_button`]: 'code' } }, code: { nodes: nodesOf('code-entry.other-phone'), on: {} } }, 'entry');
  const shown = nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '');
  const result = await runStep(device, 'enter_number', { phoneE164: '+966' + shown.slice(-9) }, fast);
  assert.deepEqual([result.status, result.outcome], ['done', 'code_requested']);
  assert.deepEqual(device.actions.filter((a) => a.startsWith('tap:')).slice(-1), [`tap:${W}primary_button`]);
  assert.equal(device.actions.filter((a) => a === `tap:${W}primary_button`).length, 1, 'Continue once');
  // A phone left on another number's send screen (nothing typed in this step): Continue is never pressed.
  const left = phone({ offer: { nodes: SEND_OFFER, on: {} } }, 'offer');
  const other = await runStep(left, 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.deepEqual([other.status, other.reason], ['needs_help', 'whatsapp_holds_other_number']);
  assert.equal(left.actions.filter((a) => a.startsWith('tap:')).length, 0);
});

test('run 3 (16 Dec): the no-code resend on that screen takes "Verify another way" → Voice call with the call fallback, else Continue', async () => {
  const script = () => phone({
    offer: { nodes: SEND_OFFER, on: { [`tap:${W}primary_button`]: 'code', [`tap:${W}secondary_button`]: 'sheet' } },
    sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone'), on: {} },
  }, 'offer');
  const call = script();
  const viaCall = await runStep(call, 'resend_code', {}, { ...fast, callFallback: true, preferCall: true });
  assert.deepEqual([viaCall.status, viaCall.outcome], ['done', 'code_requested']);
  assert.ok(call.actions.includes(`tap:${W}secondary_button`) && call.actions.includes('tap:Voice call'), call.actions.join(','));
  const sms = script();
  const viaSms = await runStep(sms, 'resend_code', {}, fast);
  assert.deepEqual([viaSms.status, viaSms.outcome], ['done', 'code_requested']);
  assert.deepEqual(sms.actions.filter((a) => a.startsWith('tap:')), [`tap:${W}primary_button`]);
});

test('run 3 (16 Dec): the same screen in Arabic (only the ids are the same) is the send offer too, not the code screen', () => {
  const arabic = SEND_OFFER.map((node) => ({ ...node, text: node.resourceId.endsWith('primary_button') ? 'متابعة' : node.resourceId.endsWith('secondary_button') ? 'التحقق بطريقة أخرى' : node.resourceId.endsWith('headline') ? 'جارٍ التحقق من رقمك' : node.resourceId.endsWith('description') ? 'سنرسل إليك رمزًا عبر رسالة نصية' : node.text }));
  assert.equal(classify(arabic), 'sms_send_offer');
  // The real code screen of run 2 (code boxes, no Continue) stays the code screen.
  assert.equal(classify(nodesOf('code-entry.other-phone')), 'code_entry');
});

test('run 3 (16 Dec): the screen helper may not call "code requested" on a screen that still has Continue', async () => {
  const unknownWithContinue = [
    { text: 'Almost there', resourceId: `${W}some_title`, contentDesc: '', className: 'TextView', clickable: false, bounds: '' },
    { text: 'Continue', resourceId: `${W}primary_button`, contentDesc: '', className: 'Button', clickable: true, bounds: '' },
  ];
  const helper = { async decide() { return { action: 'goal_reached', source: 'model' }; }, async judge() {}, async stepFailed() {} };
  const device = phone({ odd: { nodes: unknownWithContinue, on: {} } }, 'odd');
  const result = await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, { ...fast, screenHelper: helper });
  assert.deepEqual([result.status, result.reason], ['needs_help', 'unexpected_screen:goal_with_next_button']);
  // Without a Continue/Next the helper's "code requested" is still believed.
  const quiet = phone({ odd: { nodes: [unknownWithContinue[0], { text: 'Your code was sent', resourceId: '', contentDesc: '', className: 'TextView', clickable: false, bounds: '' }], on: {} } }, 'odd');
  const ok = await runStep(quiet, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, { ...fast, screenHelper: helper });
  assert.deepEqual([ok.status, ok.outcome], ['done', 'code_requested']);
});

test('run 3 (16 Dec): SMS failed + call fallback: "Try another way" once, then Voice call; without the fallback: sms_limited', async () => {
  const script = () => phone({
    failed: { nodes: nodesOf('sms-failed'), on: { 'tap:android:id/button1': 'sheet' } },
    sheet: { nodes: nodesOf('verify-method.sms-used'), on: { [`tap:${W}continue_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone'), on: {} },
  }, 'failed');
  const shown = nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '');
  const on = script();
  const called = await runStep(on, 'enter_number', { phoneE164: '+966' + shown.slice(-9), smsRequested: 'send' }, { ...fast, callFallback: true });
  assert.deepEqual([called.status, called.outcome], ['done', 'code_requested']);
  assert.deepEqual(on.actions.filter((a) => a.startsWith('tap:')), ['tap:android:id/button1', 'tap:Voice call', `tap:${W}continue_button`]);
  const off = script();
  const stopped = await runStep(off, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, fast);
  assert.deepEqual([stopped.status, stopped.reason], ['needs_help', 'sms_limited']);
  assert.equal(off.actions.filter((a) => a.startsWith('tap:')).length, 0);
});

// ---------------------------------------------------------------- run 4 (16 Dec 2026): WhatsApp's wait dialog

test('run 4: "You recently connected — Please wait 22 hours, 42 minutes" stops as sms_limited with the waiting time', async () => {
  assert.equal(classify(nodesOf('wait-limit')), 'wait_limit');
  const device = phone({ wait: { nodes: nodesOf('wait-limit'), on: {} } }, 'wait');
  const result = await runStep(device, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, fast);
  assert.deepEqual([result.status, result.reason], ['needs_help', 'sms_limited_wait_22h_42m']);
  assert.equal(device.actions.filter((a) => a.startsWith('tap:')).length, 0, 'nothing tapped without the call fallback');
});

test('run 4: with the call fallback, the wait dialog\'s "Try another way" → Voice call → code screen; no voice: sms_limited + wait', async () => {
  const shown = nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '');
  const script = (sheet) => phone({
    wait: { nodes: nodesOf('wait-limit'), on: { 'tap:android:id/button1': 'sheet' } },
    sheet: { nodes: sheet, on: { [`tap:${W}continue_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone'), on: {} },
  }, 'wait');
  const ok = script(nodesOf('verify-method.sms-used'));
  const called = await runStep(ok, 'enter_number', { phoneE164: '+966' + shown.slice(-9), smsRequested: 'send' }, { ...fast, callFallback: true });
  assert.deepEqual([called.status, called.outcome], ['done', 'code_requested']);
  assert.deepEqual(ok.actions.filter((a) => a.startsWith('tap:')), ['tap:android:id/button1', 'tap:Voice call', `tap:${W}continue_button`]);
  // A sheet without a usable Voice call: stop with the waiting time, nothing else chosen.
  const noVoice = nodesOf('verify-method.sms-used').filter((n) => !/Voice call|Get code at/.test(n.text));
  const none = script(noVoice);
  const stopped = await runStep(none, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, { ...fast, callFallback: true });
  assert.deepEqual([stopped.status, stopped.reason], ['needs_help', 'sms_limited_wait_22h_42m']);
});

test('run 4: the waiting time stays readable for the model; numbers and codes are still masked', () => {
  assert.equal(masked('Please wait 22 hours, 42 minutes before trying again'), 'Please wait 22 hours, 42 minutes before trying again');
  assert.equal(masked('Sent to +966 55 123 4567'), 'Sent to #');
  assert.equal(masked('Your code 123456'), 'Your code #');
  assert.equal(masked('Code 12 hours ago 482913'), 'Code 12 hours ago #');
  assert.deepEqual(waitTime('Please wait 22 hours, 42 minutes before trying again'), { hours: 22, minutes: 42 });
  assert.equal(waitTime('Continue'), null);
});

test('review (run 4): after "Try another way" SMS is never asked for again; too_many_attempts is never tapped', async () => {
  // The sheet still offers SMS but no voice call: stop with the wait, no SMS tap.
  const smsOnly = nodesOf('verify-method').filter((n) => !/Voice call/.test(n.text));
  const device = phone({
    wait: { nodes: nodesOf('wait-limit'), on: { 'tap:android:id/button1': 'sheet' } },
    sheet: { nodes: smsOnly, on: {} },
  }, 'wait');
  const result = await runStep(device, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, { ...fast, callFallback: true });
  assert.deepEqual([result.status, result.reason], ['needs_help', 'sms_limited_wait_22h_42m']);
  assert.equal(device.actions.includes('tap:Receive SMS'), false);
  // WhatsApp goes back to the send screen instead of the sheet: no new SMS either.
  const back = phone({ wait: { nodes: nodesOf('wait-limit'), on: { 'tap:android:id/button1': 'offer' } }, offer: { nodes: nodesOf('sms-send-offer'), on: {} } }, 'wait');
  const again = await runStep(back, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, { ...fast, callFallback: true });
  assert.deepEqual([again.status, again.reason], ['needs_help', 'sms_limited_wait_22h_42m']);
  assert.equal(back.actions.includes(`tap:${W}primary_button`), false);
  // An unrecorded "too many attempts" screen: an immediate stop, even with the fallback.
  const many = phone({ s: { nodes: [{ text: 'You have guessed too many times. Try again in 1 hour.', resourceId: 'android:id/message', clickable: false }, { text: 'OK', resourceId: 'android:id/button1' }], on: {} } }, 's');
  const stop = await runStep(many, 'enter_number', { phoneE164: '+966551234567', smsRequested: 'send' }, { ...fast, callFallback: true });
  assert.equal(stop.status, 'needs_help');
  assert.match(stop.reason, /^sms_limited/);
  assert.equal(many.actions.filter((a) => a.startsWith('tap:')).length, 0);
});

test('review (run 4): a split number before a time unit stays masked; days count in the waiting time', () => {
  for (const text of ['48 29 13 min', '+966 50 123 45 67 days', 'code 12 34 56 hours', '٤٨ ٢٩ ١٣ دقيقة']) assert.equal(/\p{Nd}/u.test(masked(text)), false, text);
  assert.deepEqual(waitTime('Please wait 1 day, 3 hours before trying again'), { hours: 27, minutes: 0 });
  assert.deepEqual(waitTime('wait 678 hours'), null);
});

// ---------------------------------------------------------------- 20 Dec 2026: left-over screens (R1)

const codeShows = '+966' + nodesOf('code-entry.other-phone').find((n) => n.resourceId.endsWith('toolbar_title_text_v2')).text.replace(/\D/g, '').slice(-9);

test('R1: a sign-up left by an earlier order is cleared once, then the number is typed and the SMS asked for', async () => {
  for (const left of ['code-entry.other-phone', 'sms-send-offer', 'verify-method', 'missed-call-offer', 'confirm-number']) {
    const device = phone({
      left: { nodes: nodesOf(left), on: {} },
      launcher: { nodes: [{ text: 'WA Business' }], on: { 'open:com.whatsapp.w4b': 'welcome' } },
      welcome: { nodes: nodesOf('welcome.fresh'), on: { [`tap:${W}eula_accept`]: 'entry' } },
      entry: { nodes: nodesOf('phone-entry.fresh'), on: { [`tap:${W}registration_submit`]: 'check' } },
      check: { nodes: nodesOf('confirm-number'), on: { 'tap:android:id/button1': 'sheet' } }, // it shows what was typed
      sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'code' } },
      code: { nodes: nodesOf('code-entry.other-phone'), on: {} },
    }, 'left');
    let cleared = 0;
    const asked = [];
    const result = await runStep(device, 'enter_number', {
      phoneE164: codeShows, beforeRequest: async (kind) => { asked.push(kind); },
      clearApp: async () => { cleared += 1; device.jump('launcher'); return true; },
    }, fast);
    assert.deepEqual([result.status, result.outcome, cleared], ['done', 'code_requested', 1], left);
    assert.deepEqual(asked, ['sheet'], left);
    assert.equal(device.typed.at(-1), codeShows.slice(4), left);
  }
});

test('R1: a registered account, or a limit left on the phone, is never cleared and never tapped', async () => {
  const cases = { 'home.run6': 'phone_holds_an_account', 'tools-tab': 'phone_holds_an_account', 'wait-limit': 'whatsapp_left_on_a_limit', 'sms-failed': 'whatsapp_left_on_a_limit', 'login-blocked': 'whatsapp_login_blocked' };
  for (const [left, reason] of Object.entries(cases)) {
    const device = phone({ left: { nodes: nodesOf(left), on: {} } }, 'left');
    const result = await runStep(device, 'enter_number', { phoneE164: codeShows, clearApp: async () => { throw new Error('must not clear'); } }, { ...fast, callFallback: true });
    assert.deepEqual([result.status, result.reason], ['needs_help', reason], left);
    assert.equal(device.actions.some((a) => a.startsWith('tap')), false, left);
  }
});

test('review 17, M3: an account\'s own pages (linked devices, its scanner, menu, settings, camera question, device name, logging in) at the number step are an account on the phone', async () => {
  for (const left of ['linked-devices', 'linked-devices.run6', 'link-scanner', 'menu', 'settings', 'camera-permission', 'device-name', 'logging-in']) {
    const device = phone({ left: { nodes: nodesOf(left), on: {} } }, 'left');
    const result = await runStep(device, 'enter_number', { phoneE164: codeShows, clearApp: async () => { throw new Error('must not clear'); } }, { ...fast, callFallback: true });
    assert.deepEqual([result.status, result.reason], ['needs_help', 'phone_holds_an_account'], left);
    assert.equal(device.actions.some((a) => a.startsWith('tap')), false, left);
  }
});

test('R1: nothing is cleared, asked or tapped again once this order asked WhatsApp', async () => {
  const never = { clearApp: async () => { throw new Error('must not clear'); }, beforeRequest: async () => { throw new Error('must not ask'); } };
  for (const left of ['sms-send-offer', 'verify-method']) {
    for (const input of [{ smsRequested: 'send' }, { voiceRequested: true, smsRequested: 'send' }]) {
      const device = phone({ left: { nodes: nodesOf(left), on: {} } }, 'left');
      const result = await runStep(device, 'enter_number', { phoneE164: codeShows, ...input, ...never }, { ...fast, callFallback: true });
      assert.deepEqual([result.status, result.reason], ['needs_help', 'no_answer_from_whatsapp'], left);
      assert.equal(device.actions.some((a) => a.startsWith('tap')), false, left);
    }
  }
});

test('review 17, M7: after an HQ retry "this order asked before" no longer vouches for the number: the voice call waits for a screen that shows it', async () => {
  const script = (sheet) => phone({
    wait: { nodes: nodesOf('wait-limit'), on: { 'tap:android:id/button1': 'sheet' } },
    sheet: { nodes: sheet, on: { [`tap:${W}continue_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone'), on: {} },
  }, 'wait');
  // The sheet as recorded, but its number cut short (as the practice phone's send screen shows it).
  const cut = nodesOf('verify-method.sms-used').map((node) => ({ ...node, text: String(node.text ?? '').replace(/\+?[\d\s\u00a0-]{8,}/g, '+966 50 000...') }));
  const play = async (input) => {
    const device = script(cut);
    const result = await runStep(device, 'enter_number', { phoneE164: codeShows, smsRequested: 'send', beforeRequest: async () => {}, ...input }, { ...fast, callFallback: true });
    return [result.status, result.outcome ?? result.reason, device.actions.includes(`tap:${W}continue_button`)];
  };
  // A run the robot resumed itself: the earlier request vouches (unchanged).
  assert.deepEqual(await play({}), ['done', 'code_requested', true]);
  // An HQ retry: a person may have touched the phone, so the number must be seen first.
  assert.deepEqual(await play({ askedBeforeCounts: false }), ['needs_help', 'number_not_confirmed', false]);
  // HQ's retry of the number step says so to the runner.
  const order = { id: 'o1', phone: 'p1', phone_e164: codeShows, queue: 'automation', state: 'phone_ready', automation: { sms_requested: 'send', sms_requested_at: 'x' } };
  const device = script(cut); const helped = [];
  await automateRetry({ order, device, runOptions: fast, callFallback: true, advanceOrder: async () => ({}), saveHelp: async (_, help) => { helped.push(help.reason); }, mark: async (o, patch) => { o.automation = { ...o.automation, ...patch }; } }, 'enter_number');
  assert.deepEqual([helped, device.actions.includes(`tap:${W}continue_button`)], [['number_not_confirmed'], false]);
  // The robot's own resume of the same order is unchanged: its earlier request still vouches.
  const own = script(cut); const ownHelp = [];
  await automateResume({ order: { ...order, automation: { sms_requested: 'send', sms_requested_at: 'x' } }, device: own, runOptions: fast, callFallback: true, advanceOrder: async () => ({}), saveHelp: async (_, help) => { ownHelp.push(help.reason); }, mark: async (o, patch) => { o.automation = { ...o.automation, ...patch }; } }, 'enter_number');
  assert.deepEqual([ownHelp, own.actions.includes(`tap:${W}continue_button`)], [[], true]);
});

test('voice call: kept on the order before the tap, asked for once, never again after a resume', async () => {
  const script = () => phone({
    wait: { nodes: nodesOf('wait-limit'), on: { 'tap:android:id/button1': 'sheet' } },
    sheet: { nodes: nodesOf('verify-method.sms-used'), on: { [`tap:${W}continue_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone'), on: {} },
  }, 'wait');
  const device = script();
  const order = [];
  const first = await runStep(device, 'enter_number', {
    phoneE164: codeShows, smsRequested: 'send', onLimit: async (wait) => { order.push(wait); }, beforeRequest: async (kind) => { order.push([kind, device.actions.includes(`tap:${W}continue_button`)]); },
  }, { ...fast, callFallback: true });
  assert.deepEqual([first.status, first.outcome], ['done', 'code_requested']);
  assert.deepEqual(order, [{ hours: 22, minutes: 42 }, ['voice', false]]);
  const again = script();
  const second = await runStep(again, 'enter_number', { phoneE164: codeShows, smsRequested: 'send', voiceRequested: true }, { ...fast, callFallback: true });
  assert.deepEqual([second.status, second.reason], ['needs_help', 'sms_limited_wait_22h_42m']);
  assert.equal(again.actions.some((a) => a.startsWith('tap')), false);
});
