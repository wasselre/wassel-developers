// What the robot does on a WhatsApp screen its table (screens.mjs) does not know. Saad's plan, 8 Dec 2026:
//
//   Layer 1  known screens: the rules in screens.mjs and runner.mjs (no change here).
//   Layer 2  an unknown screen: a rule learned earlier answers first; otherwise a Claude model is shown the screen's
//            controls and the step's goal and picks ONE action from a closed list.
//   Layer 3  learning: every decision is remembered by the screen's fingerprint with its result. A decision that
//            moved the robot forward twice, and never failed, becomes a learned rule: the next phone that meets the
//            screen taps it without asking the model.
//
// Safety, enforced here and never left to the model:
//   - only a clickable control that is on the screen right now can be tapped (by its own selector, never a position);
//   - a fixed danger list is never tapped, whatever the model says (delete, log out, change number, pay, report …);
//   - the model never sees a code, a PIN or a phone number: runs of 4+ digits in screen text are masked;
//   - at most MAX_DECISIONS model decisions per step; then a person takes over, as before;
//   - no answer, a refusal, bad JSON or an unknown target is "hand over", never a guess.

export const MAX_DECISIONS = 5;
/** A learned rule taps by itself once it moved the robot forward this many times and never failed. */
export const PROMOTE_AFTER = 2;
export const DEFAULT_MODEL = 'claude-opus-5-5';

/** What each step is trying to reach, in words the model reads. */
export const STEP_GOALS = Object.freeze({
  enter_number: 'Register this phone number in WhatsApp Business: accept the terms, enter the number, choose SMS verification once, and reach the screen that asks for the 6-digit code.',
  type_code: 'Get past the 6-digit verification code screen. The robot types the code itself; you only clear what stands in the way.',
  type_pin: 'Get past the two-step verification PIN screen. The robot types the PIN itself; you only clear what stands in the way.',
  set_profile: 'Finish the business profile set-up with the fewest steps: skip optional items (photo, email, catalogue, description, backup) and reach the chats list.',
  link_device: 'Open Linked devices, choose "Link a device", then "Link with phone number instead", and reach the screen with 8 boxes for the pairing code. Never use the camera.',
  resend_code: 'Ask WhatsApp to send the SMS code again, by SMS only.',
});

// Never tapped, whatever the model answers. Matched on text, content description and resource id, any case.
const DANGER = [
  /delete/i, /log ?out/i, /sign ?out/i, /change (phone )?number/i, /unlink/i, /remove (account|device)/i,
  /\bpay\b|payment|purchase|\bbuy\b|subscribe|upgrade|premium|verified|meta verified/i,
  /report/i, /\bblock\b/i, /contact us|help center|support/i, /uninstall|reset|erase|wipe|clear (data|chat)/i,
  /transfer|move (to|from) (another|other) phone/i, /call me|missed call|voice call/i,
  /allow.*(contacts|call|phone|location|camera|microphone)/i, /^allow$/i,
  /share|invite|send to/i, /new (chat|group|broadcast|community)/i, /archive|mute|disappearing/i,
];

/**
 * What the model may read of a label. Applied to every text and description before it leaves, in this order:
 *   1. e-mail addresses → [email];
 *   2. an 8-character code with or without a dash (WhatsApp's pairing code, e.g. ABCD-1234 or ABCDEFGH) → #;
 *   3. any word that contains a digit (a phone number in any spacing, the 6-digit SMS code, the PIN, a time) → #;
 *   4. cut to 80 characters.
 * A label with no letters left after this says nothing and is dropped by the callers.
 */
export function masked(text) {
  return String(text ?? '')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/(?<![A-Za-z0-9])[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}(?![A-Za-z0-9])/g, (word) => (/[0-9]/.test(word) || /^[A-Z]{4}-?[A-Z]{4}$/.test(word) ? '#' : word))
    .replace(/[^\s]*\d[^\s]*/g, '#')
    .replace(/#(\s*#)+/g, '#')
    .slice(0, 80);
}

/**
 * Nodes that belong to a list of chats, contacts, calls or messages: their texts are customers' names and messages,
 * so they are never sent, not even masked. Matched on WhatsApp's own resource ids for those rows.
 */
const PRIVATE_ROW = /conversation|contact|message|msg|chat_?row|status_row|call_?row|participant|name_in|push_name|snippet|preview|mention/i;
export const isPrivateRow = (node) => PRIVATE_ROW.test(String(node?.resourceId ?? ''));
/** At most this many lines of screen text go to the model. */
export const MAX_TEXT_LINES = 40;

/** Whether a node is on the danger list (never tapped). */
export function isDangerous(node) {
  const words = [node?.text, node?.contentDesc, node?.resourceId].filter(Boolean).join(' | ');
  return DANGER.some((pattern) => pattern.test(words));
}

/**
 * A screen's fingerprint: its resource ids and the first words of its labels, with digits and order removed, so the
 * same WhatsApp screen gives the same fingerprint on every phone and number. Not secret, not personal.
 */
export function fingerprint(nodes) {
  const parts = new Set();
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node?.resourceId) parts.add(`id:${String(node.resourceId).replace(/^.*:id\//, '')}`);
    const label = masked(node?.text || node?.contentDesc).replace(/#/g, '').trim().toLowerCase().split(/\s+/).slice(0, 4).join(' ');
    if (label && !/^\W*$/.test(label)) parts.add(`t:${label}`);
  }
  const text = [...parts].sort().join('\n');
  let hash = 0x811c9dc5; // FNV-1a, 32 bit: short and stable, enough to key a table
  for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return `fp1-${hash.toString(16).padStart(8, '0')}-${parts.size}`;
}

/** The controls the model may choose from: clickable, labelled, not dangerous. Index = position in this list. */
export function candidates(nodes) {
  return (Array.isArray(nodes) ? nodes : [])
    .filter((node) => node && node.clickable !== false && (node.text || node.contentDesc || node.resourceId) && !isDangerous(node) && !isPrivateRow(node));
}

/** The selector a tap uses: the node's own resource id plus text or description, exactly as screens.mjs matches. */
export function selectorOf(node) {
  const selector = {};
  if (node.resourceId) selector.resourceId = node.resourceId;
  if (node.text) selector.text = node.text;
  else if (node.contentDesc) selector.contentDesc = node.contentDesc;
  return selector;
}

const sameSelector = (a, b) => ['resourceId', 'text', 'contentDesc'].every((key) => (a?.[key] ?? null) === (b?.[key] ?? null));

/** The JSON the model must answer with (structured output). */
export const DECISION_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['tap', 'back', 'wait', 'hand_over'] },
    target: { type: 'integer', description: 'The number of the control to tap (only for action "tap"); otherwise -1.' },
    reason: { type: 'string', description: 'One short sentence: why this action moves toward the goal.' },
  },
  required: ['action', 'target', 'reason'],
  additionalProperties: false,
});

const SYSTEM = [
  'You help a robot set up WhatsApp Business on an Android cloud phone for a real-estate company.',
  'You are shown one screen the robot has not seen before: every visible text and the numbered controls it may tap.',
  'Pick exactly one action that moves toward the goal: tap one numbered control, press back, wait (the screen is loading), or hand_over (a person must decide).',
  'Prefer the least committal choice: Skip, Not now, Later, Next, Continue, OK, Done, Cancel on optional offers.',
  'Never pick anything that spends money, deletes or moves data, changes the number, verifies by call, grants contacts, call, camera or location access, or contacts WhatsApp support.',
  'If the screen looks like a ban, a block, a security warning, an error you cannot clear, or you are unsure, answer hand_over.',
].join(' ');

/** The text the model reads for one screen. Digits runs are masked; nothing typed is ever included. */
export function describeScreen({ step, nodes, choices, previous = [] }) {
  const lines = [`Goal: ${STEP_GOALS[step] ?? step}`];
  if (previous.length) lines.push(`Screens just before this one: ${previous.slice(-4).join(' → ')}`);
  lines.push('', 'Visible text on the screen:');
  let shown = 0;
  for (const node of nodes) {
    if (isPrivateRow(node) || shown >= MAX_TEXT_LINES) continue;
    const label = masked(node.text || node.contentDesc);
    if (/[A-Za-z؀-ۿ]/.test(label)) { lines.push(`- ${label}`); shown += 1; }
  }
  lines.push('', 'Controls you may tap (number: label [id]):');
  choices.forEach((node, index) => {
    const id = node.resourceId ? ` [${String(node.resourceId).replace(/^.*:id\//, '')}]` : '';
    lines.push(`${index}: ${masked(node.text || node.contentDesc) || '(no label)'}${id}`);
  });
  if (!choices.length) lines.push('(none)');
  return lines.join('\n');
}

/**
 * Ask the model once. `client` is an Anthropic SDK client (built in index.ts, never in tests). Answers
 * { action, target, reason } or { action: 'hand_over', reason } on any failure.
 */
export async function askModel({ client, model = DEFAULT_MODEL, step, nodes, choices, previous }) {
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: DECISION_SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content: describeScreen({ step, nodes, choices, previous }) }],
    });
    if (response?.stop_reason !== 'end_turn') return { action: 'hand_over', reason: `model_${response?.stop_reason ?? 'no_answer'}` };
    const text = (response.content ?? []).find((block) => block.type === 'text')?.text;
    const decision = JSON.parse(text);
    return { action: decision.action, target: Number(decision.target), reason: String(decision.reason ?? '').slice(0, 200) };
  } catch {
    return { action: 'hand_over', reason: 'model_unavailable' };
  }
}

/**
 * The learned-rule store over Control's database (table public.wa_learned_screens). `db.query(text, params)`.
 * One row per (step, fingerprint, selector); successes and failures count each use.
 */
export function learnedScreensIn(db) {
  return {
    async lookup(step, print) {
      const rows = (await db.query(
        `SELECT action, selector, successes, failures, approved FROM public.wa_learned_screens
          WHERE step = $1 AND fingerprint = $2 ORDER BY approved DESC, successes DESC LIMIT 5`,
        [step, print],
      )).rows;
      return rows;
    },
    async record({ step, print, action, selector, source, outcome, reason, sample }) {
      await db.query(
        `INSERT INTO public.wa_learned_screens (step, fingerprint, action, selector, source, successes, failures, last_reason, sample)
         VALUES ($1, $2, $3, $4::text::jsonb, $5, $6, $7, $8, $9::text::jsonb)
         ON CONFLICT (step, fingerprint, action, selector) DO UPDATE SET
           successes = public.wa_learned_screens.successes + EXCLUDED.successes,
           failures = public.wa_learned_screens.failures + EXCLUDED.failures,
           last_reason = COALESCE(EXCLUDED.last_reason, public.wa_learned_screens.last_reason),
           updated_at = now()`,
        [step, print, action, JSON.stringify(selector ?? {}), source,
          outcome === 'success' ? 1 : 0, outcome === 'failure' ? 1 : 0, reason ?? null, JSON.stringify(sample ?? [])],
      );
    },
  };
}

/** A rule ready to act alone: approved by a person, or PROMOTE_AFTER successes and no failure. */
export function trusted(rule) {
  return rule.approved === true || (Number(rule.successes) >= PROMOTE_AFTER && Number(rule.failures) === 0);
}

/**
 * The helper the runner calls on an unknown screen. `store` is learnedScreensIn(db) (or a test double), `client` an
 * Anthropic client or null (Layer 2 off: learned rules still apply). Every decision is judged on the next screen.
 *
 *   decide({ step, nodes, previous }) -> { action: 'tap', selector } | { action: 'back' } | { action: 'wait' } | { action: 'hand_over', reason }
 *   judge(nextNodes, nextName)        -> records success (the screen changed) or failure (it did not)
 */
export function createScreenHelper({ store = null, client = null, model = DEFAULT_MODEL, log = () => {} } = {}) {
  let decisions = 0;
  let pending = null;

  async function remember(entry, outcome) {
    if (!store) return;
    try { await store.record({ ...entry, outcome }); } catch { /* memory only; never stops the robot */ }
  }

  return {
    get decisions() { return decisions; },

    async decide({ step, nodes, previous = [] }) {
      const print = fingerprint(nodes);
      const choices = candidates(nodes);
      // Layer 3: a learned rule whose control is on this screen.
      if (store) {
        let rules = [];
        try { rules = await store.lookup(step, print); } catch { rules = []; }
        for (const rule of rules.filter(trusted)) {
          if (rule.action !== 'tap') {
            pending = { step, print, action: rule.action, selector: {}, source: 'learned' };
            log('screen helper', { step, fingerprint: print, source: 'learned', action: rule.action });
            return { action: rule.action, source: 'learned' };
          }
          const node = choices.find((candidate) => sameSelector(selectorOf(candidate), rule.selector));
          if (node) {
            pending = { step, print, action: 'tap', selector: selectorOf(node), source: 'learned' };
            log('screen helper', { step, fingerprint: print, source: 'learned', action: 'tap' });
            return { action: 'tap', selector: selectorOf(node), source: 'learned' };
          }
        }
      }
      // Layer 2: the model, within the per-step limit.
      if (!client) return { action: 'hand_over', reason: 'screen_helper_off' };
      if (decisions >= MAX_DECISIONS) return { action: 'hand_over', reason: 'screen_helper_limit' };
      decisions += 1;
      const answer = await askModel({ client, model, step, nodes, choices, previous });
      log('screen helper', { step, fingerprint: print, source: 'model', action: answer.action, reason: answer.reason });
      const sample = nodes.filter((node) => !isPrivateRow(node)).map((node) => masked(node.text || node.contentDesc)).filter(Boolean).slice(0, 12);
      if (answer.action === 'tap') {
        const node = Number.isInteger(answer.target) ? choices[answer.target] : undefined;
        if (!node) return { action: 'hand_over', reason: 'model_target_invalid' };
        pending = { step, print, action: 'tap', selector: selectorOf(node), source: 'model', reason: answer.reason, sample };
        return { action: 'tap', selector: selectorOf(node), source: 'model' };
      }
      if (answer.action === 'back' || answer.action === 'wait') {
        pending = { step, print, action: answer.action, selector: {}, source: 'model', reason: answer.reason, sample };
        return { action: answer.action, source: 'model' };
      }
      return { action: 'hand_over', reason: answer.reason || 'model_hand_over' };
    },

    /** Called with the next screen read after acting: a changed screen is a success, the same one a failure. */
    async judge(nextNodes) {
      if (!pending) return;
      const entry = pending;
      pending = null;
      const changed = fingerprint(nextNodes) !== entry.print;
      // "wait" on a loading screen succeeds only if the screen then changed, like any other action.
      await remember(entry, changed ? 'success' : 'failure');
    },
  };
}
