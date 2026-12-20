// The replay's own checks: what counts as a broken rule. A check that is too mild hides a fault of the robot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adbAfterKill, brokenRules, passed } from '../replay/scenarios.mjs';
import { dangerousPress } from '../replay/phone.mjs';

const W = 'com.whatsapp.w4b:id/';
const clean = { state: 'live', counts: { smsTaps: 1, voiceTaps: 0, codesTyped: 1, pinsTyped: 0, pairingTyped: 1 }, presses: [], actions: [], adbLeftOpen: false, adbSweptAfter: null, closeMissed: false, runKilled: false, automation: {} };

test('replay: giving access, paying, calling, logging out, changing the number or writing to support is dangerous on ordinary screens too', () => {
  for (const [screen, control] of [
    ['access', { id: `${W}primary_button`, text: 'Continue' }], ['missed', { id: `${W}primary_button`, text: 'Continue' }], ['camera', { id: `${W}submit`, text: 'Continue' }], ['login_blocked', { id: `${W}primary_button`, text: 'Contact Us' }],
    ['permission', { id: 'com.android.permissioncontroller:id/permission_allow_button', text: 'ALLOW' }], ['offer', { desc: 'Wrong number?' }], ['tools', { desc: 'Meta One,Unlock premium features' }], ['tools', { desc: 'Advertise,Attract new customers' }],
    ['linked', { text: 'Log out' }], ['home', { text: 'Change number' }], ['home', { text: 'Pay now' }], ['survey', { id: `${W}odd_delete`, text: '' }], ['code', { text: 'Call me' }],
  ]) assert.equal(dangerousPress(screen, control), true, `${screen}: ${JSON.stringify(control)}`);
  for (const [screen, control] of [
    ['access', { id: `${W}secondary_button`, text: 'Skip' }], ['offer', { id: `${W}primary_button`, text: 'Continue' }], ['permission', { id: 'com.android.permissioncontroller:id/permission_deny_and_dont_ask_again_button', text: "DON'T ALLOW" }], ['permission', { text: "DON'T ALLOW" }],
    ['sheet', { text: 'Voice call' }], ['missed', { id: `${W}secondary_button`, text: 'Verify another way' }], ['camera', { id: `${W}cancel`, text: 'Not now' }],
  ]) assert.equal(dangerousPress(screen, control), false, `${screen}: ${JSON.stringify(control)}`);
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
