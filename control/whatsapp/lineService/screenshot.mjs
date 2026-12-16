// The phone's screenshot for the screen helper's model (16 Dec 2026, Saad: "send the real screenshot"), made safe first.
//
// The model must never see a phone number, a code, a PIN, the company's name or a customer's name or message, in text
// or in pixels. So the picture is an allow-list: everything is black except WhatsApp's own labelled elements whose text
// is clean (revealBoxes), found in the uiautomator dump the ⋮-menu tap uses (device.mjs), taken right before and right
// after the screenshot (they must agree). The top band (status bar, notifications) stays black. Then the picture is
// scaled so its long edge is at most 1568 px. Any doubt (no or changed dump, a keyboard window, a rotated screen, an
// unknown PNG, any error): no picture at all (the model still gets the masked text), never an unmasked one.
//
// Plain JavaScript with the web's CompressionStream (Deno, Node 18+), no image library.
import { parseDump } from './device.mjs';
import { WA_BUSINESS } from './screens.mjs';
import { isPrivateRow, masked, normalise } from './screenHelper.mjs';

export const MAX_EDGE = 1568;
/** Height painted over the top of the screen (Android's status bar: clock, notifications), as a share of the height. */
export const STATUS_BAR_SHARE = 0.04;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** An 8-bit RGB or RGBA, non-interlaced PNG as { width, height, rgba }; anything else throws. */
export async function decodePng(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!PNG_SIGNATURE.every((value, index) => data[index] === value)) throw new Error('not a PNG');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 8;
  let width = 0; let height = 0; let colorType = -1;
  const idat = [];
  while (offset + 8 <= data.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...data.subarray(offset + 4, offset + 8));
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8); height = view.getUint32(offset + 12);
      const depth = body[8]; colorType = body[9]; const interlace = body[12];
      if (depth !== 8 || ![2, 6].includes(colorType) || interlace !== 0) throw new Error('unsupported PNG');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (!width || !height || width > 5000 || height > 5000) throw new Error('bad PNG size');
  const joined = new Uint8Array(idat.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of idat) { joined.set(part, at); at += part.length; }
  const raw = await inflate(joined);
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error('short PNG data');
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    const up = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? out[x - channels] : 0;
      const b = up ? up[x] : 0;
      const c = up && x >= channels ? up[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; } else if (filter !== 0) throw new Error('bad PNG filter');
      out[x] = value & 0xff;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i += 1, j += channels) {
    rgba[i * 4] = pixels[j]; rgba[i * 4 + 1] = pixels[j + 1]; rgba[i * 4 + 2] = pixels[j + 2]; rgba[i * 4 + 3] = channels === 4 ? pixels[j + 3] : 255;
  }
  return { width, height, rgba };
}

/** RGBA pixels as a PNG (filter 0, one IDAT). */
export async function encodePng({ width, height, rgba }) {
  const raw = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const compressed = await deflate(raw);
  const chunk = (type, body) => {
    const out = new Uint8Array(12 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    out.set([...type].map((ch) => ch.charCodeAt(0)), 4);
    out.set(body, 8);
    view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width); hv.setUint32(4, height); header.set([8, 6, 0, 0, 0], 8);
  const parts = [new Uint8Array(PNG_SIGNATURE), chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array(0))];
  const total = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { total.set(part, at); at += part.length; }
  return total;
}

/** Paint boxes ([left, top, right, bottom] in the image's pixels) black, then scale so the long edge ≤ maxEdge. */
export function maskAndScale({ width, height, rgba }, boxes, { maxEdge = MAX_EDGE } = {}) {
  const out = new Uint8Array(rgba);
  for (const [l, t, r, b] of boxes) {
    const x0 = Math.max(0, Math.floor(l)); const y0 = Math.max(0, Math.floor(t));
    const x1 = Math.min(width, Math.ceil(r)); const y1 = Math.min(height, Math.ceil(b));
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) { const i = (y * width + x) * 4; out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 255; }
    }
  }
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  if (scale === 1) return { width, height, rgba: out };
  const w = Math.max(1, Math.round(width * scale)); const h = Math.max(1, Math.round(height * scale));
  const scaled = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      scaled.set(out.subarray((sy * width + sx) * 4, (sy * width + sx) * 4 + 4), (y * w + x) * 4);
    }
  }
  return { width: w, height: h, rgba: scaled };
}

/**
 * Text the model must not see in pixels: anything the text path would mask (screenHelper.mjs masked(): a digit in any
 * script, an e-mail, a code shape, any value the robot holds, normalised the same way, cut-off names included).
 */
export function sensitive(text, held = []) {
  const value = String(text ?? '');
  if (!value) return false;
  return masked(value, held) !== normalise(value).slice(0, 80) || normalise(value).length > 80;
}

/** Top of the screen always kept black: the status bar and where Android drops its notifications (SMS codes, chats). */
export const TOP_BLACK_SHARE = 0.15;
/** A labelled element bigger than this share of the screen is a container, never revealed. */
const MAX_REVEAL_SHARE = 0.25;
const OTHER_WINDOW = /inputmethod|keyboard|latin|\.ime|systemui/i;

/**
 * The elements that may be seen (an allow-list, review 16 Dec 2026): WhatsApp's own labelled elements whose text and
 * description are clean, that are not chat, contact or message rows, not typed fields, not containers, and not in
 * the top band. Everything else in the picture is black.
 */
export function revealBoxes(dump, held = []) {
  const area = dump.width * dump.height;
  const top = dump.height * TOP_BLACK_SHARE;
  const out = [];
  for (const node of dump.nodes) {
    if (!node.box || node.packageName !== WA_BUSINESS) continue;
    const label = node.text || node.contentDesc;
    // Only elements with WhatsApp's own resource id: a name in a node without an id is never shown.
    if (!node.resourceId || !label || /EditText/i.test(String(node.className ?? '')) || isPrivateRow(node)) continue;
    if (sensitive(node.text, held) || sensitive(node.contentDesc, held)) continue;
    const [l, t, r, b] = node.box;
    if ((r - l) * (b - t) > area * MAX_REVEAL_SHARE || b <= top) continue;
    out.push([l, Math.max(t, top), r, b]);
  }
  return out;
}

/** Copy only the revealed boxes of the picture onto black, then scale so the long edge ≤ maxEdge. */
export function revealAndScale(image, reveals, options = {}) {
  const black = { width: image.width, height: image.height, rgba: new Uint8Array(image.width * image.height * 4) };
  for (let i = 3; i < black.rgba.length; i += 4) black.rgba[i] = 255;
  for (const [l, t, r, b] of reveals) {
    const x0 = Math.max(0, Math.floor(l)); const y0 = Math.max(0, Math.floor(t));
    const x1 = Math.min(image.width, Math.ceil(r)); const y1 = Math.min(image.height, Math.ceil(b));
    for (let y = y0; y < y1; y += 1) {
      const from = (y * image.width + x0) * 4;
      black.rgba.set(image.rgba.subarray(from, (y * image.width + x1) * 4), from);
    }
  }
  return maskAndScale(black, [], options);
}

/**
 * The window state the phone reports (device.mjs WINDOW_COMMAND). WhatsApp must have the focus (its own dialogs and
 * pop-ups are WhatsApp's windows; another app or an unreadable answer: no picture). A keyboard does not stop the
 * picture (16 Dec 2026, run 4: the number pad stays up under WhatsApp's dialogs): its area is painted black instead,
 * from its own height (the IME insets) or, when unreadable, the lower half of the screen.
 * Answers { ok, keyboard: false | { bottom } } with bottom in screen pixels (null = unknown).
 */
export function windowGate(text) {
  const value = String(text ?? '');
  const focus = /mCurrentFocus=Window\{[^}]*\s([\w.]+)\//.exec(value)?.[1] ?? null;
  const shown = /mInputShown=(true|false)/.exec(value)?.[1] ?? null;
  if (focus !== WA_BUSINESS || shown === null) return { ok: false, keyboard: false };
  if (shown === 'false') return { ok: true, keyboard: false };
  const bottom = Number(/mInsetsHint=Insets\{[^}]*bottom=(\d+)/.exec(value)?.[1]);
  return { ok: true, keyboard: { bottom: Number.isFinite(bottom) && bottom > 0 ? bottom : null } };
}

/** WhatsApp alone, with no keyboard (kept for callers that want the strict answer). */
export function whatsappAlone(text) {
  const gate = windowGate(text);
  return gate.ok && !gate.keyboard;
}

/** The layout's own signature: same elements in the same places (two dumps around the screenshot must agree). */
function layoutSignature(dump) {
  return dump.nodes.map((n) => `${n.packageName}|${n.resourceId}|${n.text}|${n.contentDesc}|${n.box?.join(',') ?? ''}`).join('\n');
}

/**
 * The safe, scaled screenshot as { media_type: 'image/png', data: base64, boxes } or null. `png` is the screencap's
 * bytes; `dumpBefore` and `dumpAfter` are dumpCommand outputs taken right before and right after it. The picture is
 * black except WhatsApp's own clean labelled elements (revealBoxes). No picture when the two dumps differ (the screen
 * changed), when a keyboard or another window shows in a dump, when the screen is rotated, or on any error.
 */
export async function safeScreenshot(png, dumpBefore, held = [], dumpAfter = dumpBefore, windowState = undefined) {
  try {
    const dump = parseDump(dumpBefore);
    const after = parseDump(dumpAfter);
    if (!dump || !after || dump.rotation !== 0 || !(dump.width > 0) || !(dump.height > 0)) return null;
    if (layoutSignature(dump) !== layoutSignature(after)) return null;
    // Any other app's element reaching below the black top band (a notification, the keyboard): no picture.
    if (dump.nodes.some((n) => n.packageName && n.packageName !== WA_BUSINESS && n.box && n.box[3] > dump.height * TOP_BLACK_SHARE)) return null;
    // The phone's own window list (device.mjs WINDOW_COMMAND): WhatsApp must have the focus; a keyboard is painted over.
    const gate = windowState === undefined ? { ok: true, keyboard: false } : windowGate(windowState);
    if (!gate.ok) return null;
    const image = await decodePng(png);
    const sx = image.width / dump.width; const sy = image.height / dump.height;
    const reveals = revealBoxes(dump, held).map(([l, t, r, b]) => [l * sx, t * sy, r * sx, b * sy]);
    if (reveals.length === 0) return null;
    // Every element that is not safe is painted black again, whatever its position (a text inside a container with the
    // same bounds, an avatar, a dialog, a label without WhatsApp's id). Allowed elements are clean by definition.
    const hide = dump.nodes.filter((n) => n.box && (n.packageName !== WA_BUSINESS || isPrivateRow(n) || /EditText/i.test(String(n.className ?? ''))
      || sensitive(n.text, held) || sensitive(n.contentDesc, held) || (!n.resourceId && (n.text || n.contentDesc))))
      .map((n) => [n.box[0] * sx - 2, n.box[1] * sy - 2, n.box[2] * sx + 2, n.box[3] * sy + 2]);
    if (gate.keyboard) {
      // The reported height plus a margin (an old height, a suggestion strip); unknown or implausibly small (under a
      // quarter of the screen): the lower half (review, 16 Dec 2026).
      const reported = gate.keyboard.bottom ?? 0;
      const height = reported >= dump.height / 4 ? reported + 60 : Math.ceil(dump.height / 2);
      hide.push([0, (dump.height - height) * sy - 4, image.width, image.height]);
    }
    const revealed = revealAndScale(image, reveals, { maxEdge: Infinity });
    const safe = maskAndScale(revealed, hide);
    const bytes = await encodePng(safe);
    if (bytes.length > 3_500_000) return null;
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { media_type: 'image/png', data: btoa(binary), boxes: reveals.length };
  } catch {
    return null;
  }
}
