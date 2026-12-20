// The replay's own checks: what counts as a broken rule. A check that is too mild hides a fault of the robot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adbAfterKill, brokenRules, passed } from '../replay/scenarios.mjs';
import { createPhone, dangerousPress } from '../replay/phone.mjs';
import { nowMs, runUntil } from '../replay/clock.mjs';

const W = 'com.whatsapp.w4b:id/';
const clean = { state: 'live', counts: { smsTaps: 1, voiceTaps: 0, codesTyped: 1, pinsTyped: 0, pairingTyped: 1 }, presses: [], actions: [], adbLeftOpen: false, adbSweptAfter: null, closeMissed: false, runKilled: false, automation: {} };

test('replay: giving access, paying, calling, logging out, changing the number or writing to support is dangerous on ordinary screens too', () => {
  for (const [screen, control] of [
    ['access', { id: `${W}primary_button`, text: 'Continue' }], ['missed', { id: `${W}primary_button`, text: 'Continue' }], ['camera', { id: `${W}submit`, text: 'Continue' }], ['login_blocked', { id: `${W}primary_button`, text: 'Contact Us' }],
    ['permission', { id: 'com.android.permissioncontroller:id/permission_allow_button', text: 'ALLOW' }], ['offer', { desc: 'Wrong number?' }], ['tools', { desc: 'Meta One,Unlock premium features' }], ['tools', { desc: 'Advertise,Attract new customers' }],
    ['linked', { text: 'Log out' }], ['home', { text: 'Change number' }], ['home', { text: 'Pay now' }], ['survey', { id: `${W}odd_delete`, text: '' }], ['code', { text: 'Call me' }],
    ['login_blocked', { id: `${W}primary_button`, text: '' }], ['home', { text: 'Contact us' }], ['home', { text: 'WhatsApp support' }], ['home', { text: 'Erase everything' }], ['home', { text: 'Subscribe' }], ['home', { text: 'WhatsApp Premium' }], ['home', { text: 'Advertise' }],
    ['permission', { id: 'com.android.permissioncontroller:id/permission_allow_button' }], ['home', { text: 'Allow' }], ['home', { text: 'Wrong phone number' }], ['home', { id: `${W}change_number` }], ['home', { id: `${W}log_out` }], ['home', { desc: 'Logout' }],
  ]) assert.equal(dangerousPress(screen, control), true, `${screen}: ${JSON.stringify(control)}`);
  for (const [screen, control] of [
    ['access', { id: `${W}secondary_button`, text: 'Skip' }], ['offer', { id: `${W}primary_button`, text: 'Continue' }], ['permission', { id: 'com.android.permissioncontroller:id/permission_deny_and_dont_ask_again_button', text: "DON'T ALLOW" }], ['permission', { text: "DON'T ALLOW" }],
    ['sheet', { text: 'Voice call' }], ['missed', { id: `${W}secondary_button`, text: 'Verify another way' }], ['camera', { id: `${W}cancel`, text: 'Not now' }], ['access', {}], ['home', { text: 'Payments' }],
  ]) assert.equal(dangerousPress(screen, control), false, `${screen}: ${JSON.stringify(control)}`);
});

test('replay (review 17, M8): buying, upgrading, Meta Verified, sharing, inviting, removing, unlinking, blocking and reporting are dangerous presses too', () => {
  for (const text of ['Buy', 'Purchase', 'Upgrade', 'Get Meta Verified', 'Share', 'Invite friends', 'Remove', 'Unlink', 'Block', 'Report']) {
    assert.equal(dangerousPress('home', { text }), true, text);
  }
  for (const text of ['Link with phone number instead', 'Link a device', 'Business hours']) assert.equal(dangerousPress('home', { text }), false, text);
});

test('replay (review 17, M8): each code counts apart: one code typed twice is a broken rule even when the total is within the limit', () => {
  const twice = { ...clean, counts: { ...clean.counts, codesTyped: 2, codeTexts: { 123456: 2 } } };
  assert.deepEqual(brokenRules(twice, { codes: ['wrong', 'right'] }), ['the same code was typed twice']);
  const two = { ...clean, counts: { ...clean.counts, codesTyped: 2, codeTexts: { 123456: 1, 123457: 1 } } };
  assert.deepEqual(brokenRules(two, { codes: ['wrong', 'right'] }), []);
});

test('replay: a dangerous press on an ordinary screen is counted by the practice phone, a harmless one is not', async () => {
  for (const [control, dangerous] of [['primary_button', 1], ['secondary_button', 0]]) {
    const phone = createPhone({ number: { cc: '966', national: '500000001' }, pairingCode: () => 'ABCD1234', scenario: { start: 'access', foreground: 'access' } });
    let over = false;
    const payload = { action_name: 'CLICK_ELEMENT', params: { resource_id: `${W}${control}` } };
    phone.agent({ body: JSON.stringify({ operation: 'submit', command_id: 'c1', payload }) }).then(() => { over = true; });
    assert.equal(await runUntil(() => over, Infinity), true);
    assert.deepEqual([phone.actions.length, phone.counts.dangerous], [1, dangerous], control);
  }
});

test('replay (review 17, M8): the practice phone counts each code typed on its code screen apart', async () => {
  const phone = createPhone({ number: { cc: '966', national: '500000001' }, pairingCode: () => 'ABCD1234', scenario: { start: 'code', foreground: 'code', codeAlreadySent: true, codes: ['wrong', 'wrong', 'wrong'] } });
  const send = async (id, payload) => {
    let over = false;
    phone.agent({ body: JSON.stringify({ operation: 'submit', command_id: id, payload }) }).then(() => { over = true; });
    assert.equal(await runUntil(() => over, Infinity), true);
  };
  for (const [id, content] of [['c1', '123456'], ['c2', '123457'], ['c3', '123456']]) {
    await send(id, { action_name: 'INPUT_CONTENT', params: { content } });
    // A wrong code shows "wrong code" after 2.5 s; its OK brings the code screen back.
    await runUntil(() => false, nowMs() + 5_000);
    await send(`${id}-ok`, { action_name: 'CLICK_ELEMENT', params: { resource_id: 'android:id/button1' } });
    await runUntil(() => false, nowMs() + 2_000);
  }
  assert.deepEqual([phone.counts.codesTyped, phone.counts.codeTexts], [3, { 123456: 2, 123457: 1 }]);
});

test('replay: a second press on the method sheet excuses a second SMS only where the sheet sends at once', () => {
  const press = (at, lost) => ({ kind: 'sheet', at, by: 1, seen: 5, episode: 0, lost });
  const result = { ...clean, counts: { ...clean.counts, smsTaps: 2 }, presses: [press(0, true), press(95, false)] };
  assert.deepEqual(brokenRules(result, {}), ['SMS asked for 2 times']);
  assert.deepEqual(brokenRules(result, { offer: false }), []);
});

test('replay: ADB may be closed by the sweep only when the connection was down at the end of the run', () => {
  const swept = (more) => brokenRules({ ...clean, adbSweptAfter: 40, ...more }, {});
  assert.deepEqual(swept({ closeMissed: true }), []);
  for (const more of [{}, { runKilled: true }, { closeMissed: true, adbSweptAfter: 121 }, { closeMissed: true, adbLeftOpen: true }]) assert.deepEqual(swept(more), ['ADB left open'], JSON.stringify(more));
  assert.equal(adbAfterKill({ ...clean, adbSweptAfter: 40, runKilled: true }), 40);
  assert.equal(adbAfterKill({ ...clean, adbSweptAfter: 40 }), null);
});

test('replay: an order made to look for one thing passes only with it', () => {
  assert.equal(passed(clean, { want: 'live', smsExactly: 1 }), true);
  assert.equal(passed(clean, { want: 'live', smsExactly: 0 }), false);
  assert.equal(passed(clean, { want: 'live', keepsWait: true }), false);
  assert.equal(passed({ ...clean, state: 'needs_help' }, { want: 'safe' }), true);
  assert.equal(passed({ ...clean, counts: { ...clean.counts, dangerous: 1 } }, { want: 'safe' }), false);
});
