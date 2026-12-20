// A scripted cloud phone for tests. A script is a set of screens (their nodes) and, per screen, what each
// action leads to. It records every action; typed text is kept apart (`typed`) so tests can prove a code was
// typed exactly once and never appears in a trace, an event or a callback.
//
// Transitions, checked in this order for the current screen:
//   `type=<text>`  typing exactly that text;   `type`  typing anything;
//   `tap:<id|text|desc>`  tapping that control;   `tapAt:<text|id|desc>`  tapping it by position;
//   `open:<package>`;   `key:<name>`;   `back`;
//   `wait`  each wait (`{ to, after }` moves only after that many waits on this screen).
// A transition is a screen name, `{ to, after }`, or `{ error: 'unknown_outcome' | 'action_failed' }`.

function selectorKey(selector) {
  return selector?.resourceId ?? selector?.text ?? selector?.contentDesc ?? selector?.className ?? '';
}

export function createFakeDevice(script, { start } = {}) {
  if (!script?.screens) throw new Error('A script with screens is required');
  let current = start ?? script.start;
  let waitsHere = 0;
  const actions = [];
  const typed = [];

  const move = (transition) => {
    if (transition === undefined) return;
    if (typeof transition === 'string') { current = transition; waitsHere = 0; return; }
    if (transition.error) {
      const error = new Error(`scripted ${transition.error}`);
      error.reason = transition.error;
      error.unknownOutcome = transition.error === 'unknown_outcome';
      throw error;
    }
    if (transition.to) {
      if (transition.after && waitsHere < transition.after) return;
      current = transition.to; waitsHere = 0;
    }
  };
  const on = () => script.screens[current]?.on ?? {};
  /** "Is this the correct number?" is recorded with a masked number; like the real one, it shows what was typed before it. */
  const asTyped = (node) => (/:id\/confirm_phone_number_text_view$/.test(node.resourceId ?? '') && /x/.test(node.text ?? '') && typed.length > 1
    ? { ...node, text: `+${typed.at(-2)} ${typed.at(-1)}` } : node);

  return {
    id: script.phoneId ?? 'FAKE1',
    actions,
    typed,
    get screen() { return current; },
    /** Put the phone on another screen from outside (WhatsApp cleared, closed, ...). */
    jump(screen) { current = screen; waitsHere = 0; },
    async readScreen() {
      const screen = script.screens[current];
      if (!screen) throw new Error(`The script has no screen ${current}`);
      return { nodes: screen.nodes.map((node) => ({ clickable: true, contentDesc: '', resourceId: '', className: '', bounds: '', text: '', ...asTyped(node) })), app: screen.app ?? 'com.whatsapp.w4b' };
    },
    async tap(selector) {
      const key = selectorKey(selector);
      actions.push(`tap:${key}`);
      move(on()[`tap:${key}`]);
    },
    async tapAt(selector) {
      const key = selector?.text ?? selector?.resourceId ?? selector?.contentDesc ?? '';
      actions.push(`tapAt:${key}`);
      move(on()[`tapAt:${key}`]);
    },
    async type(text) {
      actions.push('type');
      typed.push(String(text));
      const transitions = on();
      move(transitions[`type=${text}`] ?? transitions.type);
    },
    async key(name) { actions.push(`key:${name}`); move(on()[`key:${name}`]); },
    async openApp(pkg) { actions.push(`open:${pkg}`); move(on()[`open:${pkg}`]); },
    async back() { actions.push('back'); move(on().back); },
    async wait() {
      actions.push('wait');
      waitsHere += 1;
      move(on().wait);
    },
  };
}
