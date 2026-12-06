// Tests on screens recorded from a real DuoPlus cloud phone (board step G3, 2026-11-30). Each fixture in
// lineService/fixtures/recorded/ is a get_ui_state answer with personal data removed. No provider, company or
// network is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStep } from '../lineService/runner.mjs';
import { createFakeDevice } from '../lineService/fakeDevice.mjs';
import { createDuoPlusDevice, listingNodes, uiNodes } from '../lineService/device.mjs';
import { CONTROLS, SCREENS, classify, hasControl } from '../lineService/screens.mjs';
import { setupScript } from '../lineService/fixtures/scripts.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lineService', 'fixtures', 'recorded');
const fixtures = Object.fromEntries(readdirSync(DIR).filter((name) => name.endsWith('.json'))
  .map((name) => [name.replace(/\.json$/, ''), JSON.parse(readFileSync(join(DIR, name), 'utf8'))]));
const nodesOf = (name) => uiNodes(fixtures[name].answer);
const fast = { settleMs: 0, pollMs: 0, pollLimit: 3 };

test('every recording is labelled, carries no personal data and is read as the screen it shows', () => {
  assert.ok(Object.keys(fixtures).length >= 16);
  for (const [name, fixture] of Object.entries(fixtures)) {
    assert.match(fixture.label, /recorded from a real DuoPlus cloud phone/, name);
    const text = JSON.stringify(fixture);
    assert.doesNotMatch(text, /\+?\d{3}[\d ]{6,}\d/, `${name}: a phone number`);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.\w/, `${name}: an email address`);
    assert.doesNotMatch(text, /[؀-ۿ]/, `${name}: Arabic text (a name or business name)`);
    const nodes = nodesOf(name);
    assert.ok(nodes.length > 0, `${name}: no elements parsed`);
    assert.equal(classify(nodes), fixture.screen, name);
  }
});

test('each screen marked recorded has a recording, and each recording is of a screen marked recorded', () => {
  const recordedScreens = new Set(SCREENS.filter((screen) => screen.recorded).map((screen) => screen.name));
  const seen = new Set(Object.values(fixtures).map((fixture) => fixture.screen));
  assert.deepEqual([...recordedScreens].sort(), [...seen].sort());
});

test('DuoPlus answers with a text listing: text, content description, class, id and clickable are read', () => {
  const nodes = listingNodes([
    'Current screen interactive elements:',
    '',
    '[Buttons]',
    '  - "Agree and continue" (Button) id:com.whatsapp.w4b:id/eula_accept [clickable]',
    '  - [Google Account,None selected] (Button) id:com.whatsapp.w4b:id/settings_gdrive_change_account_view [clickable]',
    '[Text Information]',
    '  - "Scan QR (beta) code" (TextView)',
    '  - (no text) (LinearLayout) id:com.whatsapp.w4b:id/lists_item_main [clickable] [long-clickable]',
  ].join('\n'));
  assert.deepEqual(nodes.map(({ text, contentDesc, className, resourceId, clickable }) => [text, contentDesc, className, resourceId, clickable]), [
    ['Agree and continue', '', 'Button', 'com.whatsapp.w4b:id/eula_accept', true],
    ['', 'Google Account,None selected', 'Button', 'com.whatsapp.w4b:id/settings_gdrive_change_account_view', true],
    ['Scan QR (beta) code', '', 'TextView', '', false],
    ['', '', 'LinearLayout', 'com.whatsapp.w4b:id/lists_item_main', true],
  ]);
  assert.deepEqual(listingNodes(undefined), []);
});

test('the device reads a real get_ui_state answer into nodes', async () => {
  const answer = fixtures['phone-entry'].answer;
  const device = createDuoPlusDevice({ agent: { uiState: async () => ({ ...answer, currentApp: answer.current_app }), act: async () => ({ ok: true }) } });
  const screen = await device.readScreen();
  assert.equal(screen.app, 'com.whatsapp.w4b');
  assert.equal(classify(screen.nodes), 'phone_entry');
});

test('the controls the robot taps are on the recorded screens and can be clicked', () => {
  const expected = {
    'welcome.add-account': ['agree', 'agreeText'],
    'welcome.add-account.old': ['agree'],
    'phone-entry': ['countryCode', 'phoneNumber', 'next', 'nextText'],
    'backup-setup': ['backupNotNow'],
    'update-required.warning': ['dialogOk'],
    home: ['moreOptions'],
    settings: ['settingsLinkedDevices'],
    'linked-devices': ['linkDevice'],
    'linked-devices.old': ['linkDevice'],
    'link-scanner': ['scannerOk', 'linkWithNumber'],
    'link-scanner.old': ['scannerOk', 'linkWithNumber'],
    'pairing-entry': ['pairingFirstBox'],
    'pairing-entry.old': ['pairingFirstBox'],
  };
  for (const [name, controls] of Object.entries(expected)) {
    for (const control of controls) assert.equal(hasControl(nodesOf(name), CONTROLS[control]), true, `${name}: ${control}`);
  }
});

test('the ⋮ menu rows are not clickable elements on a DuoPlus phone, so the robot never taps one blindly', () => {
  for (const name of ['menu', 'menu.old']) {
    const nodes = nodesOf(name);
    assert.equal(nodes.some((node) => node.text === 'Linked devices'), true, name);
    assert.equal(hasControl(nodes, CONTROLS.linkedDevices), false, name);
  }
});

/** A scripted phone whose screens are recorded nodes where a recording exists. */
function recordedPhone(screens, start) {
  const script = setupScript();
  return createFakeDevice({ ...script, start, screens: { ...script.screens, ...screens } });
}
const W = 'com.whatsapp.w4b:id/';

test('entering the number runs on the recorded welcome and number screens', async () => {
  const device = recordedPhone({
    launcher: { app: 'com.android.launcher3', nodes: [{ text: 'WA Business', className: 'TextView' }], on: { 'open:com.whatsapp.w4b': 'welcome' } },
    welcome: { nodes: nodesOf('welcome.add-account'), on: { [`tap:${W}eula_accept`]: 'phone_entry' } },
    phone_entry: { nodes: nodesOf('phone-entry'), on: { [`tap:${W}registration_submit`]: 'confirm' } },
  }, 'launcher');
  const result = await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.equal(result.status, 'done');
  assert.equal(result.outcome, 'code_requested');
  assert.deepEqual(result.trace.slice(0, 2), ['welcome', 'phone_entry']);
  assert.deepEqual(device.typed, ['966', '551234567']);
  assert.ok(device.actions.includes(`tap:${W}eula_accept`));
  assert.ok(device.actions.includes(`tap:${W}registration_submit`));
});

test('a fresh install, as recorded on 6 Dec 2026: welcome, Android notification prompt (denied), number screen', async () => {
  const PC = 'com.android.permissioncontroller:id/';
  const device = recordedPhone({
    launcher: { app: 'com.android.launcher3', nodes: [{ text: 'WA Business', className: 'TextView' }], on: { 'open:com.whatsapp.w4b': 'welcome' } },
    welcome: { nodes: nodesOf('welcome.fresh'), on: { [`tap:${W}eula_accept`]: 'permission' } },
    permission: { nodes: nodesOf('permission.notifications'), on: { [`tap:${PC}permission_deny_button`]: 'phone_entry' } },
    phone_entry: { nodes: nodesOf('phone-entry.fresh'), on: { [`tap:${W}registration_submit`]: 'confirm' } },
  }, 'launcher');
  const result = await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, fast);
  assert.deepEqual([result.status, result.outcome], ['done', 'code_requested']);
  assert.deepEqual(result.trace.slice(0, 3), ['welcome', 'permission_prompt', 'phone_entry']);
  // The prompt is denied ("DON'T ALLOW"), never allowed; then the code and number go into their own fields.
  assert.ok(device.actions.includes(`tap:${PC}permission_deny_button`));
  assert.equal(device.actions.includes(`tap:${PC}permission_allow_button`), false);
  assert.deepEqual(device.typed, ['966', '551234567']);
  assert.ok(device.actions.includes(`tap:${W}registration_submit`));
});

test('from home the robot opens Linked devices from the recorded ⋮ menu by position, then links', async () => {
  for (const menu of ['menu', 'menu.old']) {
    const scannerWithoutHint = nodesOf('link-scanner').filter((node) => node.resourceId !== `${W}ok`);
    const device = recordedPhone({
      home: { nodes: nodesOf('home'), on: { [`tap:${W}menuitem_overflow`]: 'menu' } },
      menu: { nodes: nodesOf(menu), on: { 'tapAt:Linked devices': 'linked' } },
      linked: { nodes: nodesOf('linked-devices'), on: { [`tap:${W}link_device_button`]: 'scanner' } },
      scanner: { nodes: nodesOf('link-scanner'), on: { [`tap:${W}ok`]: 'scanner_ready' } },
      scanner_ready: { nodes: scannerWithoutHint, on: { [`tap:${W}bottom_banner`]: 'pairing' } },
      pairing: { nodes: nodesOf('pairing-entry'), on: { 'type=ABCD1234': 'linked_after' } },
      linked_after: { nodes: nodesOf('linked-devices'), on: {} },
    }, 'home');
    const result = await runStep(device, 'link_device', { getPairingCode: async () => 'ABCD1234' }, fast);
    assert.deepEqual([result.status, result.outcome], ['done', 'linked'], menu);
    assert.deepEqual(result.trace, ['home', 'menu', 'linked_devices', 'link_scanner', 'link_scanner', 'pairing_entry', 'linked_devices'], menu);
    // The menu row is tapped by position only, never as an element (which would open the menu's middle row).
    assert.ok(device.actions.includes('tapAt:Linked devices'), menu);
    assert.equal(device.actions.includes('tap:Linked devices'), false, menu);
    assert.deepEqual(device.typed, ['ABCD1234'], menu);
  }
});

test('at the recorded ⋮ menu: no position, a phone that cannot tap by position, or a tap that lands elsewhere goes to a person', async () => {
  const home = { nodes: nodesOf('home'), on: { [`tap:${W}menuitem_overflow`]: 'menu' } };
  const unreadable = recordedPhone({ home, menu: { nodes: nodesOf('menu'), on: { 'tapAt:Linked devices': { error: 'screen_position_unreadable' } } } }, 'home');
  const first = await runStep(unreadable, 'link_device', { getPairingCode: async () => 'ABCD1234' }, fast);
  assert.deepEqual([first.status, first.reason, first.screen, first.unknownOutcome], ['needs_help', 'screen_position_unreadable', 'menu', false]);

  const plain = recordedPhone({ home, menu: { nodes: nodesOf('menu'), on: {} } }, 'home');
  delete plain.tapAt;
  const second = await runStep(plain, 'link_device', { getPairingCode: async () => 'ABCD1234' }, fast);
  assert.deepEqual([second.status, second.reason, second.screen], ['needs_help', 'control_missing', 'menu']);
  assert.equal(plain.actions.includes('tap:Linked devices'), false);

  // The tap opened another menu row (Lists): an unknown screen is never tapped, and a person takes over.
  const lists = { nodes: [{ text: 'Lists', className: 'TextView' }, { text: 'Create a list', className: 'TextView' }], on: {} };
  const wrong = recordedPhone({ home, menu: { nodes: nodesOf('menu'), on: { 'tapAt:Linked devices': 'lists' } }, lists }, 'home');
  const third = await runStep(wrong, 'link_device', { getPairingCode: async () => 'ABCD1234' }, fast);
  assert.deepEqual([third.status, third.reason], ['needs_help', 'unexpected_screen']);
  assert.equal(wrong.typed.length, 0);

  // A tap that leaves the menu up is tried three times at most.
  const stuck = recordedPhone({ home, menu: { nodes: nodesOf('menu'), on: {} } }, 'home');
  const fourth = await runStep(stuck, 'link_device', { getPairingCode: async () => 'ABCD1234' }, fast);
  assert.deepEqual([fourth.status, fourth.reason, fourth.screen], ['needs_help', 'stuck', 'menu']);
  assert.equal(stuck.actions.filter((action) => action === 'tapAt:Linked devices').length, 3);
});

test('from Settings the robot links through the recorded screens: Linked devices, OK, link by number, code', async () => {
  const scannerWithoutHint = nodesOf('link-scanner').filter((node) => node.resourceId !== `${W}ok`);
  const device = recordedPhone({
    settings: { nodes: nodesOf('settings'), on: { [`tap:${W}settings_linked_devices_row`]: 'linked' } },
    linked: { nodes: nodesOf('linked-devices'), on: { [`tap:${W}link_device_button`]: 'scanner' } },
    scanner: { nodes: nodesOf('link-scanner'), on: { [`tap:${W}ok`]: 'scanner_ready' } },
    scanner_ready: { nodes: scannerWithoutHint, on: { [`tap:${W}bottom_banner`]: 'pairing' } },
    pairing: { nodes: nodesOf('pairing-entry'), on: { 'type=ABCD1234': 'linked_after' } },
    linked_after: { nodes: nodesOf('linked-devices'), on: {} },
  }, 'settings');
  const result = await runStep(device, 'link_device', { getPairingCode: async () => 'ABCD-1234' }, fast);
  assert.equal(result.status, 'done');
  assert.equal(result.outcome, 'linked');
  assert.deepEqual(result.trace, ['settings', 'linked_devices', 'link_scanner', 'link_scanner', 'pairing_entry', 'linked_devices']);
  assert.ok(device.actions.includes('tap:Enter 8-character code, 1 of 8'));
  assert.deepEqual(device.typed, ['ABCD1234']);
});

test('after sign-up the recorded backup offer is answered NOT NOW', async () => {
  const device = recordedPhone({
    backup: { nodes: nodesOf('backup-setup'), on: { [`tap:${W}gdrive_new_user_setup_not_now_btn`]: 'home' } },
    home: { nodes: nodesOf('home'), on: {} },
  }, 'backup');
  const result = await runStep(device, 'set_profile', { businessName: 'Test company' }, fast);
  assert.deepEqual([result.status, result.outcome], ['done', 'profile_set']);
  assert.deepEqual(result.trace, ['backup_setup', 'home']);
});

test('both recorded update screens go to a person', async () => {
  for (const name of ['update-required.hard', 'update-required.warning']) {
    const device = recordedPhone({ welcome: { nodes: nodesOf(name), on: {} } }, 'welcome');
    const result = await runStep(device, 'enter_number', { phoneE164: '+966551234567' }, fast);
    assert.deepEqual([result.status, result.reason], ['needs_help', 'whatsapp_update_required'], name);
  }
});
