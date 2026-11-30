// One cloud phone as the automation sees it: read the screen, tap, type, press a key, open an app.
// `createDuoPlusDevice` drives a real DuoPlus phone through the agent gateway (lib/duoplusAgent.mjs);
// `lineService/fakeDevice.mjs` replays a scripted phone for tests. Both return the same shapes.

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

/** The documented CLICK_ELEMENT / WAIT_FOR_SELECTOR selector for one of our selectors. */
function agentSelectorOf(selector) {
  const result = {};
  if (selector.resourceId) result.resource_id = selector.resourceId;
  else if (selector.text) result.text = selector.text;
  else if (selector.contentDesc) result.content_desc = selector.contentDesc;
  else if (selector.className) result.class_name = selector.className;
  return result;
}

export function createDuoPlusDevice({ agent, phoneId, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  if (!agent || typeof agent.uiState !== 'function' || typeof agent.act !== 'function') throw new Error('A DuoPlus agent is required');
  return {
    id: phoneId ?? null,
    async readScreen() {
      const state = await agent.uiState();
      return { nodes: uiNodes(state), app: state.currentApp ?? null };
    },
    async tap(selector) {
      await agent.act('CLICK_ELEMENT', { ...agentSelectorOf(selector), wait_after: 800 });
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
