// The Wassel line robot doing the whole job alone (7 Dec 2026), on the screens recorded during runs 4–6 on 6 Dec 2026
// (lineService/fixtures/recorded/, personal data removed). The only human step left is typing the WhatsApp code into
// test.app. No provider, company or network is contacted: phones are scripted, databases are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStep, smsOffered, PAIRING_CODE_TRIES } from '../lineService/runner.mjs';
import { automateAfterRegistration, automateRetry, automateSecret, finishLinked, MAX_RESENDS } from '../lineService/automate.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { uiNodes } from '../lineService/device.mjs';
import { CONTROLS, classify, hasControl } from '../lineService/screens.mjs';
import { advance, exitLoggerIn, markLiveIn, powerPhoneOn, syncLiveOrders, waitWhileConfiguring } from '../lineService/index.mjs';
import { proxyExit } from '../lineService/proxy.mjs';
import { failureNote, failureText, failureWord } from '../lineService/failure.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lineService', 'fixtures', 'recorded');
const fixtures = Object.fromEntries(readdirSync(DIR).filter((name) => name.endsWith('.json'))
  .map((name) => [name.replace(/\.json$/, ''), JSON.parse(readFileSync(join(DIR, name), 'utf8'))]));
const nodesOf = (name) => uiNodes(fixtures[name].answer);
const fast = { settleMs: 0, pollMs: 0, pollLimit: 4 };
const W = 'com.whatsapp.w4b:id/';
const PC = 'com.android.permissioncontroller:id/';
const phone = (screens, start) => createFakeDevice({ screens }, { start });
const order = { id: 'c0000000-0000-4000-8000-000000000007', company_order_id: '510f50f2-0000-4000-8000-000000000001', company: 'test', queue: 'automation', phone_e164: '+966551234567', state: 'code_checking', phone: 'p1' };

function context(device, extra = {}) {
  const calls = [];
  const helps = [];
  return {
    calls,
    helps,
    ctx: {
      order, device, runOptions: fast, profile: { businessName: 'Test business' },
      advanceOrder: async (o, state, detail) => { calls.push({ state, detail }); return { ok: true }; },
      saveHelp: async (o, help) => { helps.push(help); },
      getPairingCode: async () => 'ABCD-1234',
      liveCheckMs: 0,
      ...extra,
    },
  };
}

test('every screen from the run-6 recordings is named, and the robot\'s controls are on them', () => {
  const expected = {
    'permission.notifications-again': 'permission_prompt', 'confirm-number': 'confirm_number', 'missed-call-offer': 'missed_call_offer',
    'verify-method': 'verify_method', 'verify-method.sms-used': 'verify_method', 'sms-failed': 'sms_failed', 'login-blocked': 'login_blocked',
    'code-entry.other-phone': 'code_entry', 'allow-access': 'allow_access', 'restore-backup': 'restore_backup', profile: 'profile',
    'business-category': 'business_details', 'business-hours': 'business_hours', 'select-hours': 'select_hours', 'profile-picture': 'profile_picture',
    'find-you': 'find_you', description: 'description', 'profile-preview': 'profile_preview', email: 'email', catalogue: 'catalogue',
    'tools-tab': 'tools_tab', 'home.run6': 'home', 'camera-permission': 'camera_permission', 'linked-devices.run6': 'linked_devices',
    'link-scanner.run6': 'link_scanner', 'pairing-entry.run6': 'pairing_entry', 'logging-in': 'logging_in', 'device-name': 'device_name',
  };
  for (const [name, screen] of Object.entries(expected)) assert.equal(classify(nodesOf(name)), screen, name);
  const controls = {
    'permission.notifications-again': ['permissionDenyAgain'], 'confirm-number': ['dialogOk'], 'missed-call-offer': ['verifyAnotherWay'],
    'verify-method': ['methodContinue'], 'code-entry.other-phone': ['codeInput', 'codeHelp'], 'allow-access': ['permissionsSkip'],
    'restore-backup': ['restoreCancel'], profile: ['businessNameField', 'profileNext'], 'business-category': ['categoryOther', 'profileNext'],
    'business-hours': ['profileNext'], 'select-hours': ['profileNext'], 'profile-picture': ['profileSkip'], 'find-you': ['profileSkip'],
    description: ['profileSkip'], 'profile-preview': ['profileDone'], email: ['emailSkip'], catalogue: ['catalogueNotNow'],
    'tools-tab': ['chatsTab'], 'home.run6': ['moreOptions'], 'camera-permission': ['cameraNotNow'], 'linked-devices.run6': ['linkDevice'],
    'link-scanner.run6': ['linkWithNumber'], 'pairing-entry.run6': ['pairingFirstBox'], 'device-name': ['saveDeviceName'],
  };
  for (const [name, list] of Object.entries(controls)) {
    for (const control of list) assert.equal(hasControl(nodesOf(name), CONTROLS[control]), true, `${name}: ${control}`);
  }
  // Same id, different buttons: "Verify another way" is not the permissions Skip, and the camera's "Not now" is not
  // the restore pop-up's Cancel.
  assert.equal(hasControl(nodesOf('missed-call-offer'), CONTROLS.permissionsSkip), false);
  assert.equal(hasControl(nodesOf('allow-access'), CONTROLS.verifyAnotherWay), false);
  assert.equal(hasControl(nodesOf('camera-permission'), CONTROLS.restoreCancel), false);
});

test('the "Try again in 24 hours" row on the method sheet is not "too many attempts" (run 5 was misread)', () => {
  assert.equal(classify(nodesOf('verify-method.sms-used')), 'verify_method');
  assert.equal(smsOffered(nodesOf('verify-method')), true);
  assert.equal(smsOffered(nodesOf('verify-method.sms-used')), false);
});

test('entering the number on a fresh phone, as in runs 4 and 5: second notification prompt, number check, missed-call offer, SMS once', async () => {
  const device = phone({
    launcher: { app: 'com.android.launcher3', nodes: [{ text: 'WA Business', className: 'TextView' }], on: { 'open:com.whatsapp.w4b': 'welcome' } },
    welcome: { nodes: nodesOf('welcome.fresh'), on: { [`tap:${W}eula_accept`]: 'again' } },
    again: { nodes: nodesOf('permission.notifications-again'), on: { [`tap:${PC}permission_deny_and_dont_ask_again_button`]: 'number' } },
    number: { nodes: nodesOf('phone-entry.fresh'), on: { [`tap:${W}registration_submit`]: 'confirm' } },
    confirm: { nodes: nodesOf('confirm-number'), on: { 'tap:android:id/button1': 'missed' } },
    missed: { nodes: nodesOf('missed-call-offer'), on: { [`tap:${W}secondary_button`]: 'sheet' } },
    sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'code' } },
    code: { nodes: nodesOf('code-entry.other-phone'), on: {} },
  }, 'launcher');
  const result = await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.deepEqual([result.status, result.outcome], ['done', 'code_requested']);
  assert.deepEqual(result.trace, ['welcome', 'permission_prompt', 'phone_entry', 'confirm_number', 'missed_call_offer', 'verify_method', 'code_entry']);
  // SMS was picked by its row, then Continue; missed call and voice call were never touched, the call permissions never granted.
  assert.ok(device.actions.includes('tap:Receive SMS'));
  assert.equal(device.actions.some((action) => /Missed call|Voice call|primary_button|permission_allow/.test(action)), false);
});

test('one verification method only: the robot never switches to another method (run 5 was blocked for that)', async () => {
  // The SMS could not be sent: a person takes over; "Try another way" is never tapped.
  const failed = phone({ sheet: { nodes: nodesOf('verify-method'), on: { [`tap:${W}continue_button`]: 'failed' } }, failed: { nodes: nodesOf('sms-failed'), on: {} } }, 'sheet');
  const first = await runStep(failed, 'enter_number', { phoneE164: '+966551234567', numberConfirmed: true }, fast);
  assert.deepEqual([first.status, first.reason, first.screen], ['needs_help', 'sms_limited', 'sms_failed']);
  assert.equal(failed.actions.includes('tap:android:id/button1'), false);
  // SMS is not offered right now ("Try again in 24 hours"): wait for a person, no other method.
  const used = phone({ sheet: { nodes: nodesOf('verify-method.sms-used'), on: {} } }, 'sheet');
  const second = await runStep(used, 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.deepEqual([second.status, second.reason], ['needs_help', 'sms_limited_wait_24h_0m']);
  assert.equal(used.actions.filter((action) => action.startsWith('tap:')).length, 0);
  // The sheet coming back after SMS was chosen: the robot waits, then hands over; it picks nothing else.
  const back = phone({ sheet: { nodes: nodesOf('verify-method'), on: {} } }, 'sheet');
  const third = await runStep(back, 'enter_number', { phoneE164: '+966551234567', numberConfirmed: true }, fast);
  // Until 20 Dec 2026 'stuck' after about 45 s; now the sheet is looked at as long as the send screen. Still pressed once, then a person.
  assert.deepEqual([third.status, third.reason], ['needs_help', 'no_answer_from_whatsapp']);
  assert.equal(back.actions.filter((action) => action === 'tap:Receive SMS').length, 1);
});

test('the login block screen stops the robot, and HQ\'s automatic retry is refused for it', async () => {
  const device = phone({ blocked: { nodes: nodesOf('login-blocked'), on: {} } }, 'blocked');
  const result = await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.deepEqual([result.status, result.reason, result.screen], ['needs_help', 'whatsapp_login_blocked', 'login_blocked']);
  assert.equal(device.actions.filter((action) => action.startsWith('tap:')).length, 0);
  const blocked = { ...order, automation: { help: { step: 'enter_number', reason: 'whatsapp_login_blocked', screen: 'login_blocked' } } };
  const { ctx, calls } = context(device, { order: blocked });
  const retry = await automateRetry(ctx, 'enter_number');
  assert.equal(retry.status, 'needs_help');
  assert.equal(retry.help.reason, 'retry_not_possible');
  assert.deepEqual(calls.map((call) => call.state), ['needs_help']);
});

test('after the code: the recorded run-6 screens from "Allow access" to the Tools tab, with no person', async () => {
  const device = phone({
    code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'access' } },
    access: { nodes: nodesOf('allow-access'), on: { [`tap:${W}secondary_button`]: 'restore' } },
    restore: { nodes: nodesOf('restore-backup'), on: { [`tap:${W}cancel`]: 'profile' } },
    profile: { nodes: nodesOf('profile'), on: { 'tap:next_button': 'category' } },
    category: { nodes: nodesOf('business-category'), on: { 'tap:Other business': 'category_ticked' } },
    category_ticked: { nodes: nodesOf('business-category'), on: { 'tap:next_button': 'hours' } },
    hours: { nodes: nodesOf('business-hours'), on: { 'tap:next_button': 'select' } },
    select: { nodes: nodesOf('select-hours'), on: { 'tap:next_button': 'picture' } },
    picture: { nodes: nodesOf('profile-picture'), on: { 'tap:skip_button': 'find' } },
    find: { nodes: nodesOf('find-you'), on: { 'tap:skip_button': 'description' } },
    description: { nodes: nodesOf('description'), on: { 'tap:skip_button': 'preview' } },
    preview: { nodes: nodesOf('profile-preview'), on: { 'tap:done_button': 'email' } },
    email: { nodes: nodesOf('email'), on: { [`tap:${W}register_email_skip`]: 'catalogue' } },
    catalogue: { nodes: nodesOf('catalogue'), on: { [`tap:${W}onboarding_decline_button`]: 'tools' } },
    tools: { nodes: nodesOf('tools-tab'), on: {} },
  }, 'code');
  const typed = await runStep(device, 'type_code', { code: '123456' }, fast);
  assert.deepEqual([typed.status, typed.outcome], ['done', 'registered']);
  const result = await runStep(device, 'set_profile', { businessName: 'Test business' }, fast);
  assert.deepEqual([result.status, result.outcome], ['done', 'profile_set']);
  assert.deepEqual(result.trace, ['allow_access', 'restore_backup', 'profile', 'business_details', 'business_details', 'business_hours', 'select_hours',
    'profile_picture', 'find_you', 'description', 'profile_preview', 'email', 'catalogue', 'tools_tab']);
  assert.deepEqual(device.typed, ['123456', 'Test business']);
  // The name went into the Compose field (no package prefix); "Other business" was ticked exactly once; nothing was granted.
  assert.ok(device.actions.includes('tap:biz_name_field'));
  assert.equal(device.actions.filter((action) => action === 'tap:Other business').length, 1);
  assert.equal(device.actions.includes(`tap:${W}submit`), false);
  assert.equal(device.actions.includes(`tap:${W}primary_button`), false);
});

test('a name already on the profile is kept when the company has none; an empty one goes to a person', async () => {
  const kept = phone({ profile: { nodes: nodesOf('profile'), on: { 'tap:next_button': 'tools' } }, tools: { nodes: nodesOf('tools-tab'), on: {} } }, 'profile');
  const ok = await runStep(kept, 'set_profile', {}, fast);
  assert.deepEqual([ok.status, ok.outcome], ['done', 'profile_set']);
  assert.deepEqual(kept.typed, []);
  const emptyNodes = nodesOf('profile').map((node) => (node.resourceId === 'biz_name_field' ? { ...node, text: '' } : node));
  const empty = phone({ profile: { nodes: emptyNodes, on: {} } }, 'profile');
  const help = await runStep(empty, 'set_profile', {}, fast);
  assert.deepEqual([help.status, help.reason], ['needs_help', 'business_name_missing']);
});

test('linking from the Tools tab as recorded: Chats, ⋮, Linked devices, link by number before OK, code, "Logging in…", device name', async () => {
  const device = phone({
    tools: { nodes: nodesOf('tools-tab'), on: { 'tap:Chats': 'home' } },
    home: { nodes: nodesOf('home.run6'), on: { [`tap:${W}menuitem_overflow`]: 'menu' } },
    menu: { nodes: nodesOf('menu'), on: { 'tapAt:Linked devices': 'linked' } },
    linked: { nodes: nodesOf('linked-devices.run6'), on: { [`tap:${W}link_device_button`]: 'scanner' } },
    scanner: { nodes: nodesOf('link-scanner.run6'), on: { [`tap:${W}bottom_banner`]: 'pairing', [`tap:${W}ok`]: 'camera' } },
    pairing: { nodes: nodesOf('pairing-entry.run6'), on: { 'type=ABCD1234': 'logging' } },
    logging: { nodes: nodesOf('logging-in'), on: { wait: { to: 'name', after: 3 } } },
    name: { nodes: nodesOf('device-name'), on: { [`tap:${W}save_device_name_btn`]: 'done' } },
    done: { nodes: nodesOf('linked-devices.run6'), on: {} },
  }, 'tools');
  const result = await runStep(device, 'link_device', { getPairingCode: async () => 'ABCD-1234' }, fast);
  assert.deepEqual([result.status, result.outcome], ['done', 'linked']);
  assert.deepEqual(result.trace, ['tools_tab', 'home', 'menu', 'linked_devices', 'link_scanner', 'pairing_entry', 'logging_in', 'logging_in', 'device_name', 'linked_devices']);
  assert.deepEqual(device.typed, ['ABCD1234']);
  assert.equal(device.actions.includes(`tap:${W}ok`), false);
});

test('if the camera prompt shows anyway, Not now goes back to Linked devices and the robot links by number', async () => {
  const device = phone({
    linked: { nodes: nodesOf('linked-devices.run6'), on: { [`tap:${W}link_device_button`]: 'scanner' } },
    // The first tap on the link did not react and the camera was asked for (as after OK on 6 Dec).
    scanner: { nodes: nodesOf('link-scanner.run6'), on: { [`tap:${W}bottom_banner`]: 'camera' } },
    camera: { nodes: nodesOf('camera-permission'), on: { [`tap:${W}cancel`]: 'linked_again' } },
    linked_again: { nodes: nodesOf('linked-devices.run6'), on: { [`tap:${W}link_device_button`]: 'scanner_again' } },
    scanner_again: { nodes: nodesOf('link-scanner.run6'), on: { [`tap:${W}bottom_banner`]: 'pairing' } },
    pairing: { nodes: nodesOf('pairing-entry.run6'), on: { 'type=ABCD1234': 'done' } },
    done: { nodes: nodesOf('linked-devices.run6'), on: {} },
  }, 'linked');
  const result = await runStep(device, 'link_device', { getPairingCode: async () => 'ABCD1234' }, fast);
  assert.deepEqual([result.status, result.outcome], ['done', 'linked']);
  assert.deepEqual(result.trace, ['linked_devices', 'link_scanner', 'camera_permission', 'linked_devices', 'link_scanner', 'pairing_entry', 'linked_devices']);
  assert.equal(device.actions.includes(`tap:${W}submit`), false); // the camera is never allowed
});

test('the pairing code is asked for again while the gateway session starts; after three misses a person takes over', async () => {
  let asked = 0;
  const flaky = async () => { asked += 1; if (asked < PAIRING_CODE_TRIES) throw new Error('409 still starting'); return 'ABCD-1234'; };
  const device = phone({ pairing: { nodes: nodesOf('pairing-entry.run6'), on: { 'type=ABCD1234': 'done' } }, done: { nodes: nodesOf('linked-devices.run6'), on: {} } }, 'pairing');
  const result = await runStep(device, 'link_device', { getPairingCode: flaky }, fast);
  assert.deepEqual([result.status, result.outcome, asked], ['done', 'linked', PAIRING_CODE_TRIES]);
  const never = phone({ pairing: { nodes: nodesOf('pairing-entry.run6'), on: {} } }, 'pairing');
  const failed = await runStep(never, 'link_device', { getPairingCode: async () => { throw new Error('404'); } }, fast);
  assert.deepEqual([failed.status, failed.reason], ['needs_help', 'pairing_code_unavailable']);
  assert.deepEqual(never.typed, []);
});

test('a wrong code asks the client again', async () => {
  const device = phone({
    code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=000000': 'wrong' } },
    wrong: { nodes: [{ text: 'The code you entered is incorrect.' }, { resourceId: 'android:id/button1', text: 'OK' }], on: { 'tap:android:id/button1': 'code' } },
  }, 'code');
  const { ctx, calls } = context(device);
  const result = await automateSecret(ctx, 'code', '000000');
  assert.deepEqual(result, { status: 'waiting_for_code', wrongCodes: 1 });
  assert.deepEqual(calls.map((call) => call.state), ['wrong_code', 'waiting_for_code']);
});

test('an expired code is sent again once through "Didn\'t receive code?" and SMS; a second expiry goes to a person', async () => {
  const sheet = nodesOf('verify-method');
  const device = phone({
    code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=111111': 'expired' } },
    expired: { nodes: [{ text: 'This code has expired.' }, { resourceId: `${W}fallback_methods_entry_button`, text: "Didn't receive code?" }], on: { [`tap:${W}fallback_methods_entry_button`]: 'sheet' } },
    sheet: { nodes: sheet, on: { [`tap:${W}continue_button`]: 'code_again' } },
    code_again: { nodes: nodesOf('code-entry.other-phone'), on: {} },
  }, 'code');
  const saved = [];
  const { ctx, calls } = context(device, { saveResends: async (o, count) => { saved.push(count); } });
  const result = await automateSecret(ctx, 'code', '111111');
  assert.deepEqual(result, { status: 'waiting_for_code', resent: true });
  assert.deepEqual(calls.map((call) => call.state), ['code_expired', 'waiting_for_code']);
  assert.deepEqual(saved, [1]);
  assert.equal(device.actions.filter((action) => action === 'tap:Receive SMS').length, 1);

  const again = phone({ code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=111111': 'expired' } }, expired: { nodes: [{ text: 'This code has expired.' }], on: {} } }, 'code');
  const second = context(again, { order: { ...order, automation: { resends: MAX_RESENDS } } });
  const handed = await automateSecret(second.ctx, 'code', '111111');
  assert.equal(handed.status, 'needs_help');
  assert.equal(handed.help.reason, 'code_expired_again');
});

test('WhatsApp asking for a second code, or for the two-step PIN, asks the client again', async () => {
  // The code went to the old phone, then WhatsApp asks for the SMS code: the code screen changed under the robot.
  const smsScreen = nodesOf('code-entry.other-phone').filter((node) => !/verify_wa_old_content/.test(node.resourceId));
  const device = phone({ code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'second' } }, second: { nodes: smsScreen, on: {} } }, 'code');
  const { ctx, calls } = context(device);
  assert.deepEqual(await automateSecret(ctx, 'code', '123456'), { status: 'waiting_for_code', secondCode: true });
  assert.deepEqual(calls, [{ state: 'waiting_for_code', detail: { reason: 'second_code' } }]);

  const pin = phone({
    code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'pin' } },
    pin: { nodes: [{ text: 'Two-step verification' }, { text: 'Enter your 6-digit PIN' }, { resourceId: `${W}verify_pin_input` }], on: {} },
  }, 'code');
  const pinCtx = context(pin);
  assert.deepEqual(await automateSecret(pinCtx.ctx, 'code', '123456'), { status: 'pin_needed' });
  assert.deepEqual(pinCtx.calls.map((call) => call.state), ['pin_needed']);
});

test('a slow boot: the robot waits out DuoPlus status 11 (configuring) and 10 (starting) before anything', async () => {
  const statuses = [11, 11, 11, 2];
  const calls = [];
  const duoplus = {
    async status(ids) { const status = statuses.length > 1 ? statuses.shift() : statuses[0]; calls.push(['status', status]); return { list: [{ id: ids[0], status }] }; },
    async powerOn(ids, control) { calls.push(['powerOn', control.priceCeilingUsd]); return { success: ids }; },
  };
  const waits = [];
  const power = { sleep: async (ms) => { waits.push(ms); }, priceCeilingUsd: 1.2, estimatedPriceUsd: 1.2, configuringPollMs: 5 };
  assert.deepEqual(await powerPhoneOn({ duoplus, phone: { duoplus_id: 'SYN' }, power }), { ok: true, starting: true });
  assert.deepEqual(calls.map(([name]) => name), ['status', 'status', 'status', 'status', 'status', 'powerOn']);
  assert.equal(waits.length, 3);
  // Still configuring at the end: no power-on at all.
  const stuck = { async status(ids) { return { list: [{ id: ids[0], status: 11 }] }; }, async powerOn() { throw new Error('must not power on'); } };
  assert.deepEqual(await powerPhoneOn({ duoplus: stuck, phone: { duoplus_id: 'SYN' }, power: { ...power, configuringTries: 3 } }), { ok: false, reason: 'phone_configuring' });
  assert.equal(await waitWhileConfiguring({}, 'SYN', power), true); // an unreadable status does not wait
});

test('"already live" is success: the company\'s live answer, or a refusal followed by a live read, closes Control\'s order', async () => {
  const device = phone({ x: { nodes: [{ text: 'x' }], on: {} } }, 'x');
  const marked = [];
  const live = context(device, { advanceOrder: async () => ({ ok: true, companyState: 'live' }), markLive: async (o) => { marked.push(o.id); } });
  assert.deepEqual(await finishLinked(live.ctx), { status: 'live' });
  assert.deepEqual(marked, [order.id]);

  const refused = context(device, {
    advanceOrder: async () => { throw Object.assign(new Error('The company refused the line-order callback'), { status: 409 }); },
    companyState: async () => 'live', markLive: async (o) => { marked.push(o.id); },
  });
  assert.deepEqual(await finishLinked(refused.ctx), { status: 'live' });
  assert.equal(marked.length, 2);

  // Not live yet: a few checks, then the order waits at checking_number for the \`live\` timer.
  let asked = 0;
  const waiting = context(device, { companyState: async () => { asked += 1; return 'checking_number'; }, markLive: async () => { throw new Error('not live'); }, liveChecks: 2 });
  assert.deepEqual(await finishLinked(waiting.ctx), { status: 'checking_number' });
  assert.equal(asked, 2);

  // A refusal that is not "already live" still goes to a person.
  const broken = context(device, { advanceOrder: async () => { throw new Error('refused'); }, companyState: async () => 'linking' });
  await assert.rejects(finishLinked(broken.ctx), /refused/);
});

test('the whole run after the code reaches live with no person: registered, linking, live', async () => {
  // set_profile ends at once on the Tools tab; link_device then goes through the recorded screens.
  const screens = {
    tools: { nodes: nodesOf('tools-tab'), on: { 'tap:Chats': 'home' } },
    home: { nodes: nodesOf('home.run6'), on: { [`tap:${W}menuitem_overflow`]: 'menu' } },
    menu: { nodes: nodesOf('menu'), on: { 'tapAt:Linked devices': 'linked' } },
    linked: { nodes: nodesOf('linked-devices.run6'), on: { [`tap:${W}link_device_button`]: 'scanner' } },
    scanner: { nodes: nodesOf('link-scanner.run6'), on: { [`tap:${W}bottom_banner`]: 'pairing' } },
    pairing: { nodes: nodesOf('pairing-entry.run6'), on: { 'type=ABCD1234': 'done' } },
    done: { nodes: nodesOf('linked-devices.run6'), on: {} },
  };
  const full = phone(screens, 'tools');
  const states = [];
  const marked = [];
  const { ctx } = context(full, {
    advanceOrder: async (o, state) => { states.push(state); return { ok: true, companyState: state === 'checking_number' ? 'live' : state }; },
    markLive: async (o) => { marked.push(o.id); },
  });
  assert.deepEqual(await automateAfterRegistration(ctx), { status: 'live' });
  assert.deepEqual(states, ['registered', 'linking', 'checking_number']);
  assert.deepEqual(marked, [order.id]);
});

function fakeDb(rows = {}) {
  const queries = [];
  const db = {
    queries,
    async query(sql, params) {
      queries.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (/^SELECT \* FROM public\.wa_line_service_orders WHERE state = ANY/.test(sql.replace(/\s+/g, ' ').trim())) return { rows: rows.orders ?? [] };
      if (/UPDATE public\.wa_line_service_orders SET state = 'live'/.test(sql.replace(/\s+/g, ' '))) return { rows: rows.updated ?? [{ id: params[0], phone: 'p1' }] };
      return { rows: [] };
    },
    async transaction(run) { return run(db); },
  };
  return db;
}

test('Control sets its own order live once, closes it and puts the phone in use', async () => {
  const db = fakeDb();
  assert.equal(await markLiveIn(db)(order), true);
  const sql = db.queries.map((query) => query.sql);
  assert.match(sql[0], /SET state = 'live', queue = 'closed', failure_reason = NULL/);
  assert.match(sql[0], /WHERE id = \$1 AND state <> 'live'/);
  assert.match(sql[1], /'company_live'/);
  assert.match(sql[2], /UPDATE public\.wa_phones SET state = 'in_use'/);
  const again = fakeDb({ updated: [] });
  assert.equal(await markLiveIn(again)(order), false);
  assert.equal(again.queries.length, 1);
});

test('the live timer closes orders the company already has live (the stuck order 510f50f2 of 6 Dec)', async () => {
  const stuck = { ...order, state: 'linking', queue: 'assisted', automation: { help: { step: 'link_device', reason: 'unexpected_screen' } } };
  const other = { ...order, id: 'c0000000-0000-4000-8000-000000000008', state: 'checking_number' };
  const db = fakeDb({ orders: [stuck, other] });
  const marked = [];
  const results = await syncLiveOrders({
    db, companyState: async (o) => (o.id === stuck.id ? 'live' : 'checking_number'), markLive: async (o) => { marked.push(o.id); return true; },
  });
  assert.deepEqual(results, [
    { order: stuck.id, company_state: 'live', marked_live: true },
    { order: other.id, company_state: 'checking_number', marked_live: false },
  ]);
  assert.deepEqual(marked, [stuck.id]);
  assert.deepEqual(db.queries[0].params[0], ['registered', 'linking', 'checking_number', 'needs_help']);
});

test('advance hands back the company\'s order state from its answer', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, order: { state: 'live' } }) });
  const company = { slug: 'test', callback_origin: 'https://test.app.example.test', key_secret_name: 'line_service/test' };
  const result = await advance(order, 'checking_number', {}, { company, resolveSecret: async () => 'synthetic-key', fetchImpl });
  assert.equal(result.companyState, 'live');
  const refusing = async () => ({ ok: false, status: 409, json: async () => ({}) });
  await assert.rejects(advance(order, 'checking_number', {}, { company, resolveSecret: async () => 'synthetic-key', fetchImpl: refusing }), (error) => error.status === 409);
});

test('the proxy exit is logged with IP, city and region only, never the proxy login', async () => {
  const duoplus = {
    async info() { return { id: 'SYN', proxy: { id: 'px-1' } }; },
    async checkProxy(body) {
      assert.deepEqual(body, { proxy_id: 'px-1', ip_scan_channel: 'ip2location' });
      return { success: true, ip: '188.48.0.10', city: 'Riyadh', region: 'Ar Riyad', country: 'sa', user: 'login__cr.sa;sessttl.120', password: 'secret-password' };
    },
  };
  const exit = await proxyExit(duoplus, 'SYN');
  assert.deepEqual(exit, { ip: '188.48.0.10', city: 'Riyadh', region: 'Ar Riyad', country: 'sa' });
  const db = fakeDb();
  const logged = await exitLoggerIn(db, async () => exit)(order, 'type_code');
  assert.deepEqual(logged, { step: 'type_code', ip: '188.48.0.10', city: 'Riyadh', region: 'Ar Riyad', country: 'sa' });
  const text = JSON.stringify(db.queries);
  assert.match(text, /proxy_exit/);
  assert.doesNotMatch(text, /login__|secret-password/);
  assert.equal(await proxyExit({ async info() { return { proxy: {} }; }, async checkProxy() { throw new Error('no'); } }, 'SYN'), null);
  // No proxy id: DuoPlus's own last reading of the phone's proxy, marked as such, and still no login.
  const fromInfo = await proxyExit({ async info() { return { proxy: { ip: '188.48.0.11', city: 'Jeddah', region: 'Makkah', country: 'sa', user: 'login' } }; }, async checkProxy() { throw new Error('unused'); } }, 'SYN');
  assert.deepEqual(fromInfo, { ip: '188.48.0.11', city: 'Jeddah', region: 'Makkah', country: 'sa', source: 'phone_info' });
});

test('a failing exit log never stops a step', async () => {
  const device = phone({ code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'pin' } }, pin: { nodes: [{ resourceId: `${W}verify_pin_input` }], on: {} } }, 'code');
  const steps = [];
  const { ctx } = context(device, { logExit: async (o, step) => { steps.push(step); throw new Error('check failed'); } });
  assert.deepEqual(await automateSecret(ctx, 'code', '123456'), { status: 'pin_needed' });
  assert.deepEqual(steps, ['type_code']);
});

// ---- 8 Dec 2026, head's review of #66 (points 4 and 5) ----

test('review 4: the proxy exit is logged once per run, and a slow exit log does not hold the steps up', async () => {
  const { EXIT_LOG_MS } = await import('../lineService/automate.mjs');
  assert.ok(EXIT_LOG_MS <= 5000);
  const device = phone({
    code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'second' } },
    second: { nodes: nodesOf('code-entry.other-phone').filter((node) => !/verify_wa_old_content/.test(node.resourceId)), on: {} },
  }, 'code');
  const logged = [];
  const { ctx } = context(device, { logExit: async (_o, step) => { logged.push(step); } });
  await automateSecret(ctx, 'code', '123456');
  await automateSecret(ctx, 'code', '123456');
  assert.deepEqual(logged, ['type_code'], 'one exit log for the run, not one per step');

  const slow = context(phone({ code: { nodes: nodesOf('code-entry.other-phone'), on: {} } }, 'code'), { logExit: () => new Promise(() => {}) });
  const started = Date.now();
  await Promise.race([automateSecret(slow.ctx, 'code', '123456'), new Promise((r) => setTimeout(r, EXIT_LOG_MS + 3000))]);
  assert.ok(Date.now() - started < EXIT_LOG_MS + 3000, 'an exit log that never answers is given up after EXIT_LOG_MS');
});

test('review 5: the code resends count starts again when a new code is accepted and on a retry', async () => {
  const saved = [];
  const resent = { ...order, automation: { resends: 2 } };
  const second = phone({
    code: { nodes: nodesOf('code-entry.other-phone'), on: { 'type=123456': 'second' } },
    second: { nodes: nodesOf('code-entry.other-phone').filter((node) => !/verify_wa_old_content/.test(node.resourceId)), on: {} },
  }, 'code');
  const accepted = context(second, { order: resent, saveResends: async (_o, count) => { saved.push(count); } });
  await automateSecret(accepted.ctx, 'code', '123456');
  assert.deepEqual(saved, [0], 'a second code means the first was accepted');
  const retry = context(phone({ code: { nodes: nodesOf('code-entry.other-phone'), on: {} } }, 'code'), { order: resent, saveResends: async (_o, count) => { saved.push(count); } });
  await automateRetry(retry.ctx, 'type_code');
  assert.deepEqual(saved, [0, 0], 'a person asking for a retry gives the client new resends');
});

test('20 Dec: the line is linked and the run has no time left to wait for "live": not a failure, nobody is called', async () => {
  const spent = { wait: async () => { throw Object.assign(new Error('The phone run used its time'), { reason: 'time_budget' }); } };
  const marked = [];
  const { ctx, helps } = context(spent, { companyState: async () => { throw new Error('not asked without time'); }, markLive: async () => { marked.push(1); } });
  assert.deepEqual(await finishLinked(ctx), { status: 'checking_number' });
  assert.deepEqual([helps.length, marked.length], [0, 0]);
  // Anything else that goes wrong there is still an error.
  const odd = context({ wait: async () => { throw new Error('odd'); } }, { companyState: async () => 'linking' });
  await assert.rejects(finishLinked(odd.ctx), /odd/);
});

test('20 Dec: an unexpected error keeps its kind and its words, with every number, code, name and address masked', async () => {
  const held = ['+966551234567', 'Alpha Homes'];
  assert.equal(failureWord(Object.assign(new Error('x'), { reason: 'time_budget' })), 'time_budget');
  assert.equal(failureWord(Object.assign(new Error('x'), { companyDown: true })), 'company_unreachable');
  assert.equal(failureWord(Object.assign(new Error('The company refused the line-order callback'), { status: 409 })), 'company_refused');
  assert.equal(failureWord(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timeout');
  assert.equal(failureWord(new TypeError('fetch failed')), 'network');
  assert.equal(failureWord(Object.assign(new Error('x'), { code: '23505' })), 'database');
  assert.equal(failureWord(new TypeError('x is not a function')), 'type_error');
  // A reason that is not one plain word is never shown as one.
  assert.equal(failureWord(Object.assign(new Error('x'), { reason: 'code 123456' })), 'unknown');
  for (const value of [undefined, null, 'text']) assert.equal(failureWord(value), 'unknown');
  const text = failureText(new Error('Alpha Homes 0551234567 code 123456 ABCD-EFGH ABCDEFGH at https://alpha.example.test/x?key=abc for "secret words" me@example.test\nsecond line'), held);
  for (const secret of ['Alpha', '0551234567', '123456', 'ABCD', 'example', 'secret', 'second']) assert.ok(!text.includes(secret), `${secret}: ${text}`);
  assert.match(text, /code/);
  assert.deepEqual(failureNote(new Error('')), { error: 'unknown', error_text: null });
  // A phone step that fails in a way nobody planned says what it was.
  const broken = { readScreen: async () => { throw new RangeError('bad index'); }, wait: async () => {} };
  const result = await runStep(broken, 'set_profile', { businessName: 'Test' }, fast);
  assert.deepEqual([result.reason, result.error, result.error_text], ['device_error_range_error', 'range_error', 'bad index']);
});
