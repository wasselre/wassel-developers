// One cloud phone as the automation sees it: read the screen, tap, type, press a key, open an app.
// `createDuoPlusDevice` drives a real DuoPlus phone through the agent gateway (lib/duoplusAgent.mjs);
// `lineService/fakeDevice.mjs` replays a scripted phone for tests. Both return the same shapes.
import { WA_BUSINESS } from './screens.mjs';
import { safeScreenshot } from './screenshot.mjs';

/** The one fixed shell command for a screenshot (the PNG as base64 on one line); never built from input. */
export const SCREENCAP_COMMAND = 'screencap -p | base64 | tr -d "\\n"';
/** The one fixed command for the window state: which window has the focus, and whether the keyboard shows. */
export const WINDOW_COMMAND = "dumpsys window | grep mCurrentFocus; dumpsys input_method | grep mInputShown; dumpsys window | grep 'mType=ime' | grep -o 'mInsetsHint=Insets{[^}]*}' | head -1";

/** The one fixed command that puts WhatsApp Business back to its first start; never built from input. */
export const CLEAR_COMMAND = `pm clear ${WA_BUSINESS}`;

function decode(value) {
  return value.replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
}

function str(value) {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
}

/** A uiautomator XML dump as nodes. */
export function xmlNodes(xml) {
  if (typeof xml !== 'string') return [];
  return [...xml.matchAll(/<node\b([^>]*)>/g)].map((match) => {
    const attributes = {};
    for (const attribute of match[1].matchAll(/([:\w-]+)="([^"]*)"/g)) attributes[attribute[1]] = decode(attribute[2]);
    return {
      text: attributes.text ?? '', resourceId: attributes['resource-id'] ?? '', contentDesc: attributes['content-desc'] ?? '',
      className: attributes.class ?? '', clickable: attributes.clickable !== 'false', bounds: attributes.bounds ?? '',
    };
  });
}

// One element line of a get_ui_state listing: `- <label> (<Class>) [id:<resource-id>] [clickable] [long-clickable]`,
// where the label is "text", [content description] or (no text). Parsed from the end, so a label may contain
// brackets or parentheses of its own.
const LISTING_LINE = /^\s*-\s+(.*)\s+\(([A-Za-z][\w.$]*)\)(?:\s+id:(\S+))?((?:\s+\[[a-z-]+\])*)\s*$/;

/**
 * The element listing DuoPlus's get_ui_state returns, as flat nodes. RECORDED 2026-11-30 on a real DuoPlus
 * phone: the answer's `message` (with `result_text` empty) reads
 *   Current screen interactive elements:
 *   [Buttons]
 *     - "Agree and continue" (Button) id:com.whatsapp.w4b:id/eula_accept [clickable]
 *   [Input Fields]
 *     - "Phone number" (EditText) id:com.whatsapp.w4b:id/registration_phone [clickable] [long-clickable]
 *   [Text Information]
 *     - "Enter your phone number" (TextView) id:com.whatsapp.w4b:id/register_phone_toolbar_title
 * Long texts are cut to about 50 characters and end in "...". There are no bounds, so a node cannot be tapped
 * by position. An element without [clickable] (a pop-up menu row, a plain text) is not clickable.
 */
export function listingNodes(text) {
  if (typeof text !== 'string') return [];
  const nodes = [];
  for (const line of text.split('\n')) {
    const match = LISTING_LINE.exec(line);
    if (!match) continue;
    const [, label, className, resourceId = '', flags] = match;
    const quoted = /^"(.*)"$/s.exec(label);
    const bracketed = /^\[(.*)\]$/s.exec(label);
    nodes.push({
      text: quoted ? quoted[1] : '',
      resourceId,
      contentDesc: bracketed ? bracketed[1] : '',
      className,
      clickable: /\[clickable\]/.test(flags),
      bounds: '',
    });
  }
  return nodes;
}

function isListing(value) {
  return typeof value === 'string' && /^\s*-\s+.*\([A-Za-z][\w.$]*\)/m.test(value);
}

/**
 * The elements of a get_ui_state answer, as flat nodes.
 * RECORDED: DuoPlus answers with the text listing above in `message` (see `listingNodes`). Also accepted, for
 * other gateways and older answers: a uiautomator XML string (in `result_text`, `ui_tree` or `xml`) or an array
 * of elements under `elements`, `nodes`, `ui_tree`, `a11y_tree` or `children`.
 */
export function uiNodes(state) {
  if (!state || typeof state !== 'object') return [];
  for (const field of ['ui_tree', 'xml', 'result_text']) {
    if (typeof state[field] === 'string' && state[field].includes('<node')) return xmlNodes(state[field]);
  }
  for (const field of ['message', 'result_text']) {
    if (isListing(state[field])) return listingNodes(state[field]);
  }
  const out = [];
  const walk = (value) => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    const text = str(value.text ?? value.Text);
    const resourceId = str(value.resource_id ?? value.resourceId ?? value['resource-id']);
    const contentDesc = str(value.content_desc ?? value.contentDesc ?? value['content-desc'] ?? value.description);
    const className = str(value.class_name ?? value.className ?? value.class);
    if (text || resourceId || contentDesc || className) {
      out.push({ text, resourceId, contentDesc, className, clickable: value.clickable !== false && value.clickable !== 'false', bounds: str(value.bounds) });
    }
    for (const field of ['children', 'elements', 'nodes']) if (Array.isArray(value[field])) walk(value[field]);
  };
  for (const field of ['elements', 'nodes', 'ui_tree', 'a11y_tree', 'children']) {
    if (Array.isArray(state[field])) { walk(state[field]); return out; }
    if (state[field] && typeof state[field] === 'object') { walk(state[field]); return out; }
  }
  return out;
}

// Tapping by position, for pop-up menu rows (RECORDINGS.md: CLICK_ELEMENT on a pop-up menu row taps the menu's
// middle, get_ui_state gives no bounds, CLICK_COORDINATE on DuoPlus's 0–1000 scale is exact). The real bounds
// come from DuoPlus's own uiautomator dump, which runs only through its OpenAPI ADB command
// (`/api/v1/cloudPhone/command`, ADB on, 10 s limit; docs/whatsapp/providers/duoplus.md: `DuoPlusDumpUI` on
// Android 10/11/12/15, `DuoPlusDumpUI2` on 15pro). `wm size` gives the screen the bounds are measured in.
const DUMP_FILE = '/sdcard/wassel-ui.xml';

/** The one fixed shell command for a position read; never built from input. */
export function dumpCommand(os) {
  const tool = /15\s*-?\s*pro/i.test(String(os ?? '')) ? 'DuoPlusDumpUI2' : 'DuoPlusDumpUI';
  return `rm -f ${DUMP_FILE}; ${tool} ${DUMP_FILE} >/dev/null 2>&1; wm size; cat ${DUMP_FILE}; rm -f ${DUMP_FILE}`;
}

function positionError(reason) {
  return Object.assign(new Error(`The phone screen position could not be used (${reason})`), { reason });
}

/**
 * The output of `dumpCommand` as `{ width, height, rotation, nodes }`, each node with its package and pixel
 * bounds, or null when it is not a size line plus a uiautomator dump. An override size wins over the physical
 * one, because uiautomator measures bounds in the size the screen is drawn at.
 */
export function parseDump(content) {
  if (typeof content !== 'string') return null;
  const size = /Override size:\s*(\d+)x(\d+)/.exec(content) ?? /Physical size:\s*(\d+)x(\d+)/.exec(content);
  const start = content.indexOf('<');
  if (!size || start < 0 || !/<hierarchy\b/.test(content)) return null;
  const xml = content.slice(start);
  const rotation = Number(/<hierarchy\b[^>]*\brotation="(\d+)"/.exec(xml)?.[1] ?? 0);
  const nodes = [...xml.matchAll(/<node\b([^>]*)>/g)].map((match) => {
    const attributes = {};
    for (const attribute of match[1].matchAll(/([:\w-]+)="([^"]*)"/g)) attributes[attribute[1]] = decode(attribute[2]);
    const bounds = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(attributes.bounds ?? '');
    return {
      text: attributes.text ?? '', resourceId: attributes['resource-id'] ?? '', contentDesc: attributes['content-desc'] ?? '',
      className: attributes.class ?? '', packageName: attributes.package ?? '',
      box: bounds ? bounds.slice(1, 5).map(Number) : null,
    };
  });
  return { width: Number(size[1]), height: Number(size[2]), rotation, nodes };
}

/**
 * Where to tap one control, on DuoPlus's 0–1000 scale: `{ x, y }`, or `{ reason }` when the dump does not show
 * exactly one element of WhatsApp Business matching every given field of the selector (text, resource id,
 * content description: exact), with bounds inside an upright screen. The caller then hands the order to a person.
 */
export function positionOf(dump, selector, { packageName = WA_BUSINESS } = {}) {
  if (!dump || !(dump.width > 0) || !(dump.height > 0)) return { reason: 'screen_position_unreadable' };
  if (dump.rotation !== 0) return { reason: 'screen_rotated' };
  const fields = [['text', selector?.text], ['resourceId', selector?.resourceId], ['contentDesc', selector?.contentDesc]]
    .filter(([, value]) => typeof value === 'string' && value);
  if (fields.length === 0) return { reason: 'control_missing' };
  const matches = dump.nodes.filter((node) => node.packageName === packageName && fields.every(([field, value]) => node[field] === value));
  if (matches.length !== 1) return { reason: matches.length === 0 ? 'control_missing' : 'control_ambiguous' };
  const [left, top, right, bottom] = matches[0].box ?? [];
  if (!(left >= 0 && top >= 0 && left < right && top < bottom && right <= dump.width && bottom <= dump.height)) {
    return { reason: 'control_off_screen' };
  }
  const scale = (value, size) => Math.min(1000, Math.max(0, Math.round((value / size) * 1000)));
  return { x: scale((left + right) / 2, dump.width), y: scale((top + bottom) / 2, dump.height) };
}

/** The documented CLICK_ELEMENT / WAIT_FOR_SELECTOR selector for one of our selectors. */
function agentSelectorOf(selector) {
  const result = {};
  if (selector.resourceId) result.resource_id = selector.resourceId;
  else if (selector.text) result.text = selector.text;
  else if (selector.contentDesc) result.content_desc = selector.contentDesc;
  else if (selector.className) result.class_name = selector.className;
  return result;
}

/**
 * `duoplus` (the OpenAPI client, lib/duoplus.mjs) and `os` (the phone's list item `os`) are needed only to tap
 * by position; without them `tapAt` refuses and the order goes to a person.
 */
export function createDuoPlusDevice({ agent, phoneId, duoplus = null, os = null, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  if (!agent || typeof agent.uiState !== 'function' || typeof agent.act !== 'function') throw new Error('A DuoPlus agent is required');
  return {
    id: phoneId ?? null,
    async readScreen() {
      const state = await agent.uiState();
      return { nodes: uiNodes(state), app: state.currentApp ?? null };
    },
    /** Whether the phone's control agent answers yet (false while the phone is still starting). */
    async ready() {
      return typeof agent.ready === 'function' ? agent.ready() : true;
    },
    async tap(selector) {
      await agent.act('CLICK_ELEMENT', { ...agentSelectorOf(selector), wait_after: 800 });
    },
    /**
     * Tap a control by its real position: read the uiautomator dump through the OpenAPI ADB command, find
     * exactly that control (`positionOf`), and send CLICK_COORDINATE. Nothing is tapped unless the dump shows it.
     */
    async tapAt(selector) {
      if (typeof duoplus?.command !== 'function' || typeof phoneId !== 'string' || !phoneId) throw positionError('screen_position_unavailable');
      let answer;
      try {
        answer = await duoplus.command({ image_id: phoneId, command: dumpCommand(os) }, { apply: true });
      } catch {
        throw positionError('screen_position_unreadable');
      }
      const place = positionOf(parseDump(answer?.content), selector);
      if (!Number.isInteger(place.x) || !Number.isInteger(place.y)) throw positionError(place.reason);
      await agent.act('CLICK_COORDINATE', { x: place.x, y: place.y, wait_after: 800 });
    },
    /**
     * The screen as a picture for the screen helper's model, masked (screenshot.mjs safeScreenshot): numbers, codes,
     * held values, e-mails, typed fields and the status bar painted black, scaled to a 1568 px long edge. null when it
     * cannot be masked (no dump: ADB off, a refused command) or on any error: then no picture is sent.
     */
    async screenshot(held = []) {
      if (typeof duoplus?.command !== 'function' || typeof phoneId !== 'string' || !phoneId) return null;
      try {
        // A dump right before and right after the picture: they must agree, or no picture is sent (screenshot.mjs).
        const before = await duoplus.command({ image_id: phoneId, command: dumpCommand(os) }, { apply: true });
        const shot = await duoplus.command({ image_id: phoneId, command: SCREENCAP_COMMAND }, { apply: true });
        const after = await duoplus.command({ image_id: phoneId, command: dumpCommand(os) }, { apply: true });
        const windows = await duoplus.command({ image_id: phoneId, command: WINDOW_COMMAND }, { apply: true });
        const base64 = String(shot?.content ?? '').replace(/\s+/g, '');
        if (base64.length < 100 || !/^[A-Za-z0-9+/=]+$/.test(base64)) return null;
        const png = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
        return await safeScreenshot(png, before?.content, held, after?.content, String(windows?.content ?? ''));
      } catch {
        return null;
      }
    },
    /**
     * Put WhatsApp Business back to its first start (an unfinished sign-up left by an earlier order). Only the runner
     * asks for it, through index.mjs `clearLeftOver`, which decides whether it is allowed. Answers whether Android
     * said "Success"; anything else is false and nothing is assumed.
     */
    async clearApp() {
      if (typeof duoplus?.command !== 'function' || typeof phoneId !== 'string' || !phoneId) return false;
      try {
        const answer = await duoplus.command({ image_id: phoneId, command: CLEAR_COMMAND }, { apply: true });
        return /^\s*Success\s*$/.test(String(answer?.content ?? ''));
      } catch {
        return false;
      }
    },
    /** Types into the focused field. The text (a code, PIN or pairing code) is never logged. */
    async type(text, { clearFirst = true } = {}) {
      await agent.act('INPUT_CONTENT', { content: String(text), clear_first: clearFirst });
    },
    async key(name) {
      await agent.act('KEYBOARD_OPERATION', { key: name });
    },
    async openApp(packageName) {
      await agent.act('OPEN_APP', { package_name: packageName, wait_after: 1500 });
    },
    async back() {
      await agent.act('PAGE_BACK', {});
    },
    async wait(ms) {
      await sleep(ms);
    },
  };
}
