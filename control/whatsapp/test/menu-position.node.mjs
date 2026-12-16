// Tapping WhatsApp's ⋮ menu rows by position on a DuoPlus phone (RECORDINGS.md: CLICK_ELEMENT on a pop-up menu row
// taps the menu's middle). The screens are the recorded get_ui_state answers in lineService/fixtures/recorded/; the
// uiautomator dump is a synthetic fixture built to the recorded menu's rows (lineService/fixtures/menu-dump.txt).
// No provider, phone or network is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDuoPlusDevice, dumpCommand, parseDump, positionOf } from '../lineService/device.mjs';
import { runStep } from '../lineService/runner.mjs';
import { CONTROLS } from '../lineService/screens.mjs';

const fixture = (path) => readFileSync(new URL(`../lineService/fixtures/${path}`, import.meta.url), 'utf8');
const recorded = (name) => JSON.parse(fixture(`recorded/${name}.json`)).answer;
const DUMP = fixture('menu-dump.txt');
const ROW = CONTROLS.linkedDevicesRow;
// The fixture's "Linked devices" text is at [588,807][1008,885] on a 1080x2400 screen: centre (798, 846).
const ROW_CENTRE = { x: Math.round((798 / 1080) * 1000), y: Math.round((846 / 2400) * 1000) };

function fakeAgent() {
  const acts = [];
  return { acts, uiState: async () => ({}), act: async (name, params) => { acts.push([name, params]); return { ok: true }; } };
}
function fakeOpenApi(answer) {
  const calls = [];
  return { calls, command: async (body, control) => { calls.push([body, control]); if (answer instanceof Error) throw answer; return answer; } };
}

test('the position read is one fixed command: DuoPlus\'s own dump (DuoPlusDumpUI2 on 15pro), the screen size, the dump, then removed', () => {
  assert.equal(dumpCommand('Android 15'), 'rm -f /sdcard/wassel-ui.xml; DuoPlusDumpUI /sdcard/wassel-ui.xml >/dev/null 2>&1; wm size; cat /sdcard/wassel-ui.xml; rm -f /sdcard/wassel-ui.xml');
  assert.equal(dumpCommand(null), dumpCommand('12A'));
  for (const os of ['15pro', 'Android 15 Pro', '15-pro']) assert.match(dumpCommand(os), /^rm -f \/sdcard\/wassel-ui\.xml; DuoPlusDumpUI2 /, os);
});

test('the menu dump: exactly one "Linked devices" row of WhatsApp Business, tapped at its centre on the 0-1000 scale', () => {
  const dump = parseDump(DUMP);
  assert.deepEqual([dump.width, dump.height, dump.rotation], [1080, 2400, 0]);
  assert.equal(dump.nodes.filter((node) => node.resourceId === ROW.resourceId).length, 10);
  assert.deepEqual(positionOf(dump, ROW), ROW_CENTRE);
  // Every given field must match exactly; a different row or a cut label is not "Linked devices".
  assert.deepEqual(positionOf(dump, { text: 'Linked device', resourceId: ROW.resourceId }), { reason: 'control_missing' });
  assert.deepEqual(positionOf(dump, { text: 'Linked devices', resourceId: 'com.whatsapp.w4b:id/other' }), { reason: 'control_missing' });
});

test('a dump that does not clearly show the row is never tapped', () => {
  const twice = DUMP.replace('text="Starred"', 'text="Linked devices"');
  assert.deepEqual(positionOf(parseDump(twice), ROW), { reason: 'control_ambiguous' });
  const elsewhere = DUMP.replaceAll('package="com.whatsapp.w4b"', 'package="com.android.systemui"');
  assert.deepEqual(positionOf(parseDump(elsewhere), ROW), { reason: 'control_missing' });
  assert.deepEqual(positionOf(parseDump(DUMP.replace('rotation="0"', 'rotation="1"')), ROW), { reason: 'screen_rotated' });
  assert.deepEqual(positionOf(parseDump(DUMP.replace('[588,807][1008,885]', '[588,807][1200,885]')), ROW), { reason: 'control_off_screen' });
  assert.deepEqual(positionOf(parseDump(DUMP.replace('[588,807][1008,885]', '[588,885][1008,807]')), ROW), { reason: 'control_off_screen' });
  assert.deepEqual(positionOf(parseDump(DUMP.replace('[588,807][1008,885]', '')), ROW), { reason: 'control_off_screen' });
  for (const broken of [undefined, '', 'Physical size: 1080x2400', DUMP.replace('Physical size: 1080x2400', ''), 'error: ADB is off']) {
    assert.deepEqual(positionOf(parseDump(broken), ROW), { reason: 'screen_position_unreadable' }, String(broken).slice(0, 30));
  }
  // uiautomator measures in the size the screen is drawn at: an override size wins over the physical one.
  const scaled = DUMP.replace('Physical size: 1080x2400', 'Physical size: 1080x2400\nOverride size: 2160x4800');
  assert.deepEqual(positionOf(parseDump(scaled), ROW), { x: Math.round((798 / 2160) * 1000), y: Math.round((846 / 4800) * 1000) });
});

test('the DuoPlus phone reads the dump through the ADB command and sends one CLICK_COORDINATE', async () => {
  const agent = fakeAgent();
  const openApi = fakeOpenApi({ success: true, content: DUMP, message: '' });
  const device = createDuoPlusDevice({ agent, phoneId: 'SYN-PHONE', duoplus: openApi, os: 'Android 15' });
  await device.tapAt(ROW);
  assert.deepEqual(openApi.calls, [[{ image_id: 'SYN-PHONE', command: dumpCommand('Android 15') }, { apply: true }]]);
  assert.deepEqual(agent.acts, [['CLICK_COORDINATE', { ...ROW_CENTRE, wait_after: 800 }]]);
});

test('no ADB, no OpenAPI client or a dump without the row: a reason, and nothing is tapped', async () => {
  const cases = [
    [fakeOpenApi(new Error('DuoPlus request failed (500) for /api/v1/cloudPhone/command')), 'screen_position_unreadable'],
    [fakeOpenApi({ success: true, content: 'sh: DuoPlusDumpUI: not found' }), 'screen_position_unreadable'],
    [fakeOpenApi({ success: true, content: DUMP.replace('text="Linked devices"', 'text="Lists"') }), 'control_missing'],
    [null, 'screen_position_unavailable'],
  ];
  for (const [openApi, reason] of cases) {
    const agent = fakeAgent();
    const device = createDuoPlusDevice({ agent, phoneId: 'SYN-PHONE', duoplus: openApi });
    await assert.rejects(device.tapAt(ROW), (error) => error.reason === reason, reason);
    assert.deepEqual(agent.acts, [], reason);
  }
});

test('through the real DuoPlus phone on recorded screens: home, ⋮, Linked devices by position, pairing code, linked', async () => {
  // A phone whose screens are the recorded get_ui_state answers. Only a coordinate inside the "Linked devices"
  // row opens Linked devices; anywhere else in the menu opens Lists, as recorded for element taps.
  const box = { left: 588 / 1080, right: 1008 / 1080, top: 807 / 2400, bottom: 885 / 2400 };
  let screen = 'home';
  const acts = [];
  const answers = {
    home: recorded('home'), menu: recorded('menu'), linked: recorded('linked-devices'), pairing: recorded('pairing-entry'),
    lists: { message: 'Current screen interactive elements:\n\n[Text Information]\n  - "Lists" (TextView)\n' },
  };
  const agent = {
    uiState: async () => ({ ...answers[screen], currentApp: 'com.whatsapp.w4b' }),
    act: async (name, params) => {
      acts.push(name);
      if (screen === 'home' && name === 'CLICK_ELEMENT' && params.resource_id === 'com.whatsapp.w4b:id/menuitem_overflow') screen = 'menu';
      else if (screen === 'menu' && name === 'CLICK_COORDINATE') {
        const inside = params.x / 1000 >= box.left && params.x / 1000 <= box.right && params.y / 1000 >= box.top && params.y / 1000 <= box.bottom;
        screen = inside ? 'linked' : 'lists';
      } else if (screen === 'menu' && name === 'CLICK_ELEMENT') screen = 'lists';
      else if (screen === 'linked' && name === 'CLICK_ELEMENT' && params.resource_id === 'com.whatsapp.w4b:id/link_device_button') screen = 'pairing';
      else if (screen === 'pairing' && name === 'INPUT_CONTENT') screen = 'linked';
      return { ok: true };
    },
  };
  const device = createDuoPlusDevice({ agent, phoneId: 'SYN-PHONE', duoplus: fakeOpenApi({ success: true, content: DUMP }), os: 'Android 15', sleep: async () => {} });
  const result = await runStep(device, 'link_device', { getPairingCode: async () => 'ABCD1234' }, { settleMs: 0, pollMs: 0, pollLimit: 3 });
  assert.deepEqual([result.status, result.outcome], ['done', 'linked']);
  assert.deepEqual(result.trace, ['home', 'menu', 'linked_devices', 'pairing_entry', 'linked_devices']);
  assert.deepEqual(acts, ['CLICK_ELEMENT', 'CLICK_COORDINATE', 'CLICK_ELEMENT', 'CLICK_ELEMENT', 'INPUT_CONTENT']);
});
