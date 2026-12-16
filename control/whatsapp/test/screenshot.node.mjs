// The screen helper with a picture (16 Dec 2026, Saad): the screenshot is masked before the model sees it, the
// progress buttons are always offered, the model is asked with adaptive thinking, and what it received is logged.
// Synthetic pictures and screens only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng, safeScreenshot, whatsappAlone, windowGate, MAX_EDGE } from '../lineService/screenshot.mjs';
import { askModel, candidates, createScreenHelper } from '../lineService/screenHelper.mjs';
import { uiNodes } from '../lineService/device.mjs';

const W = 'com.whatsapp.w4b:id/';
const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'lineService', 'fixtures', 'recorded');
const nodesOf = (name) => uiNodes(JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')).answer);

/** A plain white picture of the given size, as PNG bytes. */
async function whitePng(width, height) {
  return encodePng({ width, height, rgba: new Uint8Array(width * height * 4).fill(255) });
}
/** A dump as dumpCommand prints it: wm size, then the uiautomator XML. */
function dumpOf(width, height, nodes) {
  const xml = nodes.map((n) => `<node text="${n.text ?? ''}" resource-id="${n.id ?? ''}" class="${n.cls ?? 'android.widget.TextView'}" package="${n.pkg ?? 'com.whatsapp.w4b'}" content-desc="" bounds="${n.bounds}" />`).join('');
  return `Physical size: ${width}x${height}\n<?xml version='1.0'?><hierarchy rotation="0">${xml}</hierarchy>`;
}
const pixel = (img, x, y) => [...img.rgba.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];

test('the screenshot is masked: the number, a typed field and the status bar are black; Continue stays readable', async () => {
  const png = await whitePng(1080, 1920);
  const dump = dumpOf(1080, 1920, [
    { text: 'Verifying your number', id: `${W}headline`, bounds: '[100,700][980,780]' },
    { text: "We'll send you a 6-digit code by SMS to +966 55 123 4567.", id: `${W}description`, bounds: '[100,820][980,940]' },
    { text: 'Continue', id: `${W}primary_button`, cls: 'android.widget.Button', bounds: '[90,1620][990,1740]' },
    { text: 'Test Business', id: `${W}biz_name`, cls: 'android.widget.EditText', bounds: '[100,1000][980,1080]' },
    { text: 'A customer name', id: `${W}conversations_row_contact_name`, bounds: '[100,1200][980,1280]' },
  ]);
  const shot = await safeScreenshot(png, dump, ['+966551234567', 'Test Business']);
  assert.ok(shot && shot.media_type === 'image/png');
  const img = await decodePng(Uint8Array.from(atob(shot.data), (c) => c.charCodeAt(0)));
  assert.ok(Math.max(img.width, img.height) <= MAX_EDGE, 'scaled to a 1568 px long edge');
  const s = img.width / 1080;
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(880 * s)), [0, 0, 0], 'the sentence with the number is black');
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(1040 * s)), [0, 0, 0], 'the typed field is black');
  assert.deepEqual(pixel(img, Math.round(500 * s), 5), [0, 0, 0], 'the status bar is black');
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(1680 * s)), [255, 255, 255], 'Continue is not masked');
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(740 * s)), [255, 255, 255], 'the headline is not masked');
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(1240 * s)), [0, 0, 0], 'a chat row is black (allow-list)');
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(1500 * s)), [0, 0, 0], 'anything not on the allow-list is black');
  // The screen changed between the two dumps: no picture.
  const changed = dump.replace('Continue', 'Continue now');
  assert.equal(await safeScreenshot(png, dump, [], changed), null);
  // A keyboard window in the dump: no picture.
  const keyboard = dump.replace('</hierarchy>', '<node text="" resource-id="" class="android.view.View" package="com.google.android.inputmethod.latin" content-desc="" bounds="[0,1300][1080,1920]" /></hierarchy>');
  assert.equal(await safeScreenshot(png, keyboard, [], keyboard), null);
});

test('no dump, a rotated screen or a picture it cannot read: no screenshot at all (never an unmasked one)', async () => {
  const png = await whitePng(100, 200);
  assert.equal(await safeScreenshot(png, null), null);
  assert.equal(await safeScreenshot(png, 'Physical size: 100x200\n<?xml version="1.0"?><hierarchy rotation="1"></hierarchy>'), null);
  assert.equal(await safeScreenshot(new Uint8Array([1, 2, 3]), dumpOf(100, 200, [])), null);
});

test('Continue / Verify another way (and the Arabic متابعة) are always among the choices on the pre-SMS screen', () => {
  const english = candidates(nodesOf('sms-send-offer'));
  assert.ok(english.some((node) => node.text === 'Continue'));
  assert.ok(english.some((node) => node.text === 'Verify another way'));
  const arabic = nodesOf('sms-send-offer').map((node) => (node.resourceId.endsWith('primary_button') ? { ...node, text: 'متابعة' } : node));
  assert.ok(candidates(arabic).some((node) => node.text === 'متابعة'));
});

test('the model gets the picture first, then the masked text, with adaptive thinking; the input is logged masked', async () => {
  const requests = [];
  const client = { messages: { async create(request) { requests.push(request); return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ action: 'tap', target: 0, value: 'none', reason: 'Continue sends the SMS' }) }] }; } } };
  const logs = [];
  const helper = createScreenHelper({ client, model: 'claude-opus-5-5', log: (message, detail) => logs.push({ message, detail }) });
  const nodes = nodesOf('sms-send-offer');
  const decision = await helper.decide({ step: 'enter_number', nodes, held: ['+966551234567'], image: async () => ({ media_type: 'image/png', data: 'AAAA', boxes: 3 }) });
  assert.equal(decision.action, 'tap');
  const [request] = requests;
  assert.equal(request.model, 'claude-opus-5-5');
  assert.deepEqual(request.thinking, { type: 'adaptive' });
  assert.equal(request.messages[0].content[0].type, 'image');
  assert.equal(request.messages[0].content[1].type, 'text');
  assert.match(request.messages[0].content[1].text, /Continue/);
  const input = logs.find((entry) => entry.message === 'screen helper input');
  assert.ok(input && /Continue/.test(input.detail.text) && input.detail.image.boxes === 3);
  assert.equal(/\d{4}/.test(input.detail.text.replace(/6-digit/g, '')), false, 'no number in the logged input');
  // No picture: plain text, as before.
  const plain = await askModel({ client, step: 'enter_number', nodes, choices: candidates(nodes), previous: [] });
  assert.equal(plain.action, 'tap');
  assert.equal(typeof requests[1].messages[0].content, 'string');
});

test('window state (re-review): WhatsApp must have the focus and the keyboard be hidden; a notification from the top blocks the picture', async () => {
  // Read live from the phone on 16 Dec 2026 (format), focus and keyboard varied.
  const live = (focus, shown) => `  mCurrentFocus=Window{280180a u0 ${focus}/com.example.Activity}\n  mInputShown=${shown}\n`;
  assert.equal(whatsappAlone(live('com.whatsapp.w4b', 'false')), true);
  assert.equal(whatsappAlone(live('com.whatsapp.w4b', 'true')), false, 'keyboard shown');
  assert.equal(whatsappAlone(live('com.android.systemui', 'false')), false, 'another window has the focus');
  assert.equal(whatsappAlone(''), false, 'unreadable');
  const png = await whitePng(1080, 1920);
  const base = dumpOf(1080, 1920, [{ text: 'Continue', id: `${W}primary_button`, cls: 'android.widget.Button', bounds: '[90,1620][990,1740]' }]);
  assert.ok(await safeScreenshot(png, base, [], base, live('com.whatsapp.w4b', 'false')));
  // Keyboard shown (16 Dec 2026, run 4): still a picture, with the keyboard's area (here: unknown height, lower half) black.
  const kb = await safeScreenshot(png, base, [], base, live('com.whatsapp.w4b', 'true'));
  const kbImg = await decodePng(Uint8Array.from(atob(kb.data), (c) => c.charCodeAt(0)));
  assert.deepEqual(pixel(kbImg, Math.round(kbImg.width / 2), Math.round(kbImg.height * 0.88)), [0, 0, 0]);
  // A heads-up notification that starts in the black band but reaches below it: no picture.
  const heads = base.replace('</hierarchy>', '<node text="Your code" resource-id="" class="android.widget.TextView" package="com.android.systemui" content-desc="" bounds="[0,0][1080,420]" /></hierarchy>');
  assert.equal(await safeScreenshot(png, heads, [], heads), null);
});

test('re-check: a number inside a clean container with the same bounds is still black; a label without an id too', async () => {
  const png = await whitePng(1080, 1920);
  const dump = dumpOf(1080, 1920, [
    { text: 'Phone number', id: `${W}phone_row`, bounds: '[100,800][980,900]' },
    { text: '+966 55 123 4567', id: '', bounds: '[100,800][980,900]' },
    { text: 'A person', id: '', bounds: '[100,1000][980,1080]' },
    { text: 'Continue', id: `${W}primary_button`, cls: 'android.widget.Button', bounds: '[90,1620][990,1740]' },
  ]);
  const shot = await safeScreenshot(png, dump, ['+966551234567']);
  const img = await decodePng(Uint8Array.from(atob(shot.data), (c) => c.charCodeAt(0)));
  const s = img.width / 1080;
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(850 * s)), [0, 0, 0], 'same-bounds number is black');
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(1040 * s)), [0, 0, 0], 'label without an id is black');
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(1680 * s)), [255, 255, 255], 'Continue still shows');
});

test('run 4: WhatsApp\'s own dialog with the number pad up still gives a picture: the dialog text shows, the keyboard is black', async () => {
  // The real dump read on the phone at the "You recently connected" dialog (WhatsApp's window, nothing personal on it).
  const dump = readFileSync(join(DIR, '..', 'dumps', 'run4-wait-limit.txt'), 'utf8');
  const windows = '  mCurrentFocus=Window{d2e9e6d u0 com.whatsapp.w4b/com.whatsapp.registration.app.verifyphone.VerifyPhoneNumber}\n  mInputShown=true\nmInsetsHint=Insets{left=0, top=0, right=0, bottom=615}';
  assert.deepEqual(windowGate(windows), { ok: true, keyboard: { bottom: 615 } });
  const png = await whitePng(1080, 1920);
  const shot = await safeScreenshot(png, dump, ['+966551234567'], dump, windows);
  assert.ok(shot, 'a picture goes to the model');
  const img = await decodePng(Uint8Array.from(atob(shot.data), (c) => c.charCodeAt(0)));
  const s = img.width / 1080;
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(970 * s)), [255, 255, 255], 'the "Please wait 22 hours…" message shows');
  assert.deepEqual(pixel(img, Math.round(700 * s), Math.round(1165 * s)), [255, 255, 255], '"Try another way" shows');
  assert.deepEqual(pixel(img, Math.round(500 * s), Math.round(1700 * s)), [0, 0, 0], 'the keyboard area is black');
  // Another app has the focus: still no picture. Keyboard shown but its height unreadable: the lower half is black.
  assert.equal(await safeScreenshot(png, dump, [], dump, windows.replace('com.whatsapp.w4b/', 'com.android.chrome/')), null);
  const half = await safeScreenshot(png, dump, [], dump, '  mCurrentFocus=Window{d2e9e6d u0 com.whatsapp.w4b/x}\n  mInputShown=true\n');
  const halfImg = await decodePng(Uint8Array.from(atob(half.data), (c) => c.charCodeAt(0)));
  assert.deepEqual(pixel(halfImg, Math.round(700 * s), Math.round(1165 * s)), [0, 0, 0], 'unknown keyboard height: lower half black');
});
