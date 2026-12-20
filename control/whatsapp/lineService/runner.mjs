// The automatic phone steps of a Wassel line: enter the number, type the SMS code, type the PIN, set the
// profile, open Linked devices and type the gateway's pairing code. No person in the loop.
//
// Every action follows DuoPlus's own guidance for its device-control API: read the screen, check the control
// is there, act, read the screen again to confirm the change, and give up after three tries. A screen the
// table in screens.mjs does not know is never tapped blindly: the step returns `needs_help` with the step and
// the screen, and the line service hands the order to a Wassel person.
//
// Run 6 (6 Dec 2026) recorded every screen from the number to a linked line; each one is handled below and has a
// test on its recording (test/recorded-screens.node.mjs, fixtures/recorded/).
import { CONTROLS, WA_BUSINESS, classify, hasControl, hasNode, isTextBox, splitE164 } from './screens.mjs';
import { asksWhatsApp, fingerprint, normalise, tapRule, waitTime } from './screenHelper.mjs';
import { failureNote } from './failure.mjs';

export const STEPS = ['enter_number', 'type_code', 'type_pin', 'set_profile', 'link_device', 'resend_code'];
const MAX_SAME_SCREEN = 3;
const MAX_UNKNOWN = 2;
/** Visits of the business category screen: tick, Next, Next, tick, Next, Next. */
const CATEGORY_TURNS = 6;
/** How often the robot asks the company for the gateway's pairing code before a person takes over. */
export const PAIRING_CODE_TRIES = 3;

/** Screens WhatsApp shows once it accepted the code (or the PIN): the number is registered. */
export const AFTER_REGISTRATION = Object.freeze([
  'allow_access', 'restore_backup', 'profile', 'business_details', 'business_hours', 'select_hours', 'profile_picture',
  'find_you', 'description', 'profile_preview', 'email', 'catalogue', 'backup_setup', 'home', 'tools_tab',
]);

/** An account's own pages: at the number step they mean another account is on the phone (review 17, M3). */
const ACCOUNT_PAGES = new Set([...AFTER_REGISTRATION, 'linked_devices', 'link_scanner', 'menu', 'settings', 'camera_permission', 'device_name', 'logging_in']);

/** Screens of a sign-up that was begun and not finished: before this order typed its number, they are an earlier order's. */
const UNFINISHED = new Set(['confirm_number', 'missed_call_offer', 'verify_method', 'sms_send_offer', 'code_entry', 'code_wrong', 'code_expired', 'pin_entry', 'pin_wrong']);
/** Screens on which WhatsApp sends something to the number, or which lead there: the screen helper's model never acts on them. */
const REQUEST_SCREENS = new Set(['confirm_number', 'verify_method', 'sms_send_offer', 'code_entry', 'code_expired', 'sms_failed', 'wait_limit', 'too_many_attempts', 'pin_entry', 'pairing_entry']);

class Help extends Error {
  constructor(reason, screen) { super(reason); this.reason = reason; this.screen = screen; }
}
/** A harmless action failed, or nobody knows whether it happened: the robot looks at the screen again and decides anew. */
class Again extends Error {}

/** The order does not want this run any more (the customer typed the code, or cancelled): no tap, no person. */
class Stop extends Error {}

/** Failures of the phone's gateway after which looking again is right. Never the run's own time, never a refused key. */
const GATEWAY_FAILURES = new Set(['action_failed', 'unknown_outcome', 'network', 'timeout', 'agent_failed', 'not_ready', 'invalid_json', 'screen_unreadable', 'screen_position_unreadable']);
/** One screen read, or one harmless action in a row, is tried this many times. */
export const GATEWAY_TRIES = 3;
/** The way to the phone is down (our internet, or DuoPlus's gateway): nothing was refused, so it is waited for. */
const OUTAGE = new Set(['network', 'timeout', 'agent_failed', 'not_ready', 'invalid_json']);
const isDown = (error) => OUTAGE.has(error?.reason) && !(error.status >= 400 && error.status < 500 && error.status !== 429);
/** So long without one answer, then the step ends (automate.mjs may go on with it later). Waiting repeats nothing. */
export const OUTAGE_MS = 120_000;
/** After an action the same screen is looked at this many more times (pollMs apart) before the robot acts on it again. */
export const SAME_SCREEN_LOOKS = 5;
/** An empty or loading screen is waited for this long, then it goes to a person (`blank_screen`). */
export const BLANK_MS = 60_000;
const BLANK_LOOKS = 20;

/**
 * The second press (decided 20 Dec 2026). When nobody knows whether the press that makes WhatsApp send the SMS, or the
 * typing of the code or pairing code, reached the phone, the robot looks for this long. Only when every look shows the
 * very same screen, still offering it, and the company still wants the order, it is done once more. Never a third time.
 */
export const SECOND_AFTER_MS = 90_000;
export const SECOND_LOOKS = 4;
/** No failed read, and no look older than this, right before it. */
export const SECOND_QUIET_MS = 15_000;
/** Our own screen gives a pairing code two minutes (src/lib/whatsappSetup/pairing.ts): an older one is not typed again. */
export const PAIRING_CODE_MS = 120_000;
/** The order's state, at Control and at the company, in which each may happen. */
const SECOND_STATES = { sheet: ['phone_ready', 'number_sent'], send: ['phone_ready', 'number_sent'], code: ['code_checking'], pairing: ['linking'] };

const WAITING_WORDS = /^(please wait|connecting|loading|initiali[sz]ing|just a moment|one moment|يرجى الانتظار|يُرجى الانتظار|جار[ٍي]? )/i;

/** An empty screen, WhatsApp's progress pop-up, or only words like "Please wait": nothing to do here but wait. */
export function isLoading(nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  if (list.some((node) => /:id\/progress_dialog_message$/.test(String(node.resourceId ?? '')))) return true;
  const label = (node) => String(node.text || node.contentDesc || '').trim();
  const labelled = list.filter((node) => label(node));
  return labelled.every((node) => WAITING_WORDS.test(label(node)) && node.clickable !== true);
}

/** Android's own windows over WhatsApp (a permission prompt, the status bar, the keyboard): WhatsApp is not closed. */
const OVER_WHATSAPP = /permissioncontroller|packageinstaller|systemui|inputmethod|keyboard|^android$/;
/** In one step WhatsApp is opened again, and Android's "isn't responding" answered with Wait, this many times. */
export const MAX_REOPENS = 2;

const CODE_REFUSED = /\b(code|that)( you entered)? (((is|was|did|does) not|(is|was|did|does)n.t) (right|correct|valid|work|match)|(is|was) (wrong|incorrect|invalid))\b|\b(wrong|incorrect|invalid) code\b|(الرمز|رمز)( الذي ادخلته)? (غير صحيح|غير صالح|خاطي|خطا|خاطئ)/iu;
/** A message that also says one of these is more than a mistyped code: a wait, a block, a count of tries, an old code. */
const NOT_ONLY_REFUSED = /\bwait|\bhours?\b|\bminutes?\b|block|attempt|\btries\b|expir|any ?more\b|\bqr\b|انتظ|ساع|دقيق|دقائق|حظر|محاول|صلاحيت/iu;
/**
 * After the code was typed: a message that says this code was refused, in words the table does not know, with one button
 * only, OK. Any other button, a box, or a word about sending a code makes it an unknown screen again.
 */
export function refusesCode(nodes) {
  const buttons = nodes.filter((node) => node.clickable !== false);
  const ok = buttons.length === 1 && buttons[0].resourceId === CONTROLS.dialogOk.resourceId && /^(ok|okay|got it|حسنًا|حسنا|موافق)$/i.test(String(buttons[0].text ?? '').trim());
  const words = nodes.map((node) => normalise(node.text));
  return ok && !asksWhatsApp(nodes, buttons[0]) && words.some((text) => CODE_REFUSED.test(text)) && !words.some((text) => NOT_ONLY_REFUSED.test(text));
}

/** The steps in which WhatsApp can tell this number to wait. In the profile a time means something else ("24 hours open"). */
const MAY_WAIT = new Set(['enter_number', 'type_code', 'type_pin', 'resend_code']);
// "24h" and the Arabic dual ("ساعتين", two hours) are times too (review 17, I4).
const TIME = String.raw`(?:\p{Nd}{1,2}\s?(?:days?|hours?|hrs?|h(?!\p{L})|minutes?|mins?|ايام|يوم|ساعات|ساعه|دقائق|دقيقه)|يومين|يومان|ساعتين|ساعتان|دقيقتين|دقيقتان)`;
// A clock time ("at 10:42 PM", "الساعة 10:42") or "tomorrow" after "try again" is a wait without a length (review 17, I4).
const CLOCK = String.raw`\p{Nd}{1,2}[:٫]\p{Nd}{2}`;
const AGAIN = String.raw`(?:\bagain\b|\bretry\b|\blater\b|come back|اخري|المحاوله|حاول)`;
// "Please wait, this can take 5 minutes" is no limit; nor does one sentence belong to the next; nor does "wait up to
// 10 minutes for the SMS" (review 17, M5), which is how long a code may take.
const gap = (length, more = '') => String.raw`(?:(?!\btak(?:e|es|ing)\b|يستغرق|تستغرق${more})[^.!?؟]){0,${length}}?`;
const NAMES_A_WAIT = new RegExp([
  `(?:\\bwait\\b|انتظ)${gap(40, String.raw`|\bup to\b|حتي`)}${TIME}`,
  `(?:too (?:many|often)|\\blocked\\b|كثيره)[^]{0,80}?${TIME}`,
  `(?:\\bagain|\\bretry|\\blater|come back|اخري|المحاوله)\\s+(?:in|after|بعد)\\s${gap(15)}${TIME}`,
  `${TIME}${gap(30)}(?:before|until|قبل|حتي)${gap(20)}(?:\\btry|\\brequest|again|محاول|حاول|طلب)`,
  `${AGAIN}[^.!?؟]{0,25}?(?:\\bat\\b|\\bafter\\b|\\buntil\\b|بعد|الساعه|حتي|في)\\s?${CLOCK}`,
  `${AGAIN}[^.!?؟]{0,25}?(?:\\btomorrow\\b|غدا)`,
].join('|'), 'iu');
/** Does the page tell us to wait a time it names ("Wait 3 hours", "Too many guesses / 7 hours")? Its texts count together. */
export function namesAWait(nodes) {
  return NAMES_A_WAIT.test(normalise(nodes.map((node) => node.text || node.contentDesc || '').filter(Boolean).join(' ')));
}

/** Is WhatsApp gone from the screen: 'not_responding' or 'crashed' (Android's pop-ups), 'closed' (another app is in front), or null? */
export function whatsappGone({ name, nodes, app }) {
  if (name !== 'unknown') return null;
  if (hasControl(nodes, CONTROLS.keepWaiting)) return 'not_responding';
  if (hasControl(nodes, CONTROLS.closeCrashed)) return 'crashed';
  return typeof app === 'string' && app && app !== WA_BUSINESS && !OVER_WHATSAPP.test(app) ? 'closed' : null;
}

/** The same screen looks the same here whatever was typed into it and whatever its countdown says. */
function screenPrint(screen) {
  return `${screen.name}|${screen.nodes.map((node) => [node.resourceId, /EditText/.test(node.className ?? '') ? '' : `${node.text}~${node.contentDesc}`.replace(/\p{Nd}+/gu, '#')].join(':')).join('|')}`;
}

/** Every difference counts here, also what stands in a field and whether a control can be tapped; only a countdown may run. */
export function strictPrint({ app, nodes }) {
  return JSON.stringify([app ?? null, nodes.map((node) => {
    const words = [node.text ?? '', node.contentDesc ?? ''].map((word) => (/EditText/.test(node.className ?? '') ? word : word.replace(/\p{Nd}+/gu, '#')));
    return [node.resourceId ?? '', node.className ?? '', node.clickable ?? null, ...words];
  })]);
}

/** Nothing stands in any of these boxes (DuoPlus shows an empty box's hint as its text). */
function boxesEmpty(nodes) {
  return nodes.filter((node) => /EditText/.test(node.className ?? '')).every((node) => !/[\p{Nd}•*●]/u.test(node.text ?? ''));
}

function digitsOnly(value, length) {
  const text = String(value ?? '');
  if (!new RegExp(`^\\d{${length}}$`).test(text)) throw new Help('invalid_input', null);
  return text;
}

const SMS_ROW = /^Receive (new )?SMS$/i;

/** The "Receive SMS" (or, after one SMS, "Receive new SMS") row label on the "Choose how to verify" sheet. */
export function smsRow(nodes) {
  return (Array.isArray(nodes) ? nodes : []).find((node) => SMS_ROW.test(node.text)) ?? null;
}

/** On the "Choose how to verify" sheet: is SMS offered now (and not "Try again in …")? */
export function smsOffered(nodes) {
  return methodOffered(nodes, SMS_ROW);
}

const NEXT_LABEL = /^(continue|next|send|send sms|ok|متابعة|التالي|استمرار|إرسال)$/i;
const NEXT_IDS = /:id\/(primary_button|continue_button|registration_submit|next_button)$/;

/** Does the screen still offer a clickable Continue / Next (English or Arabic, or WhatsApp's own button ids)? */
export function hasNextButton(nodes) {
  return (Array.isArray(nodes) ? nodes : []).some((node) => node.clickable !== false
    && (NEXT_LABEL.test(String(node.text ?? '').trim()) || NEXT_IDS.test(String(node.resourceId ?? ''))));
}

/** A real code screen: the code box, or WhatsApp's words for a code already sent (English; Arabic via the box id). */
export function looksLikeCodeScreen(nodes) {
  return (Array.isArray(nodes) ? nodes : []).some((node) => /:id\/verify_sms_code_input$/.test(String(node.resourceId ?? ''))
    || /waiting to automatically detect|enter (the )?6-digit code|6-digit code sent|code (was )?sent/i.test(String(node.text ?? '')));
}

/** The send-offer sentence (id description) shows digits that begin this phone number (country code first). */
export function offerShowsNumber(nodes, phone) {
  const full = `${phone?.countryCode ?? ''}${phone?.national ?? ''}`;
  if (full.length < 8) return false;
  return (Array.isArray(nodes) ? nodes : []).some((node) => {
    if (!/:id\/description$/.test(String(node.resourceId ?? ''))) return false;
    const digits = String(node.text ?? '').replace(/\D/g, '').replace(/^6(?=966)/, '');
    return digits.length >= 6 && (full.startsWith(digits) || digits.startsWith(full));
  });
}

/** Does the code screen name this phone number (digits of any text ending in the national number)? */
export function codeScreenShows(nodes, phone) {
  const national = String(phone?.national ?? '');
  if (!national) return false;
  return (Array.isArray(nodes) ? nodes : []).some((node) => {
    const digits = String(node.text ?? '').replace(/\D/g, '');
    return digits.length >= national.length && digits.endsWith(national);
  });
}

/** "Is this the correct number?" shows exactly this order's number (country code and all digits). */
export function confirmShows(nodes, phone) {
  const shown = (Array.isArray(nodes) ? nodes : []).filter((node) => node.resourceId === CONTROLS.confirmedNumber.resourceId);
  return shown.length === 1 && shown[0].text.replace(/\D/g, '') === `${phone?.countryCode}${phone?.national}`;
}

/**
 * Does a page nobody knows show a long number (a phone number), outside a text box? The AI sees it masked, so it cannot know
 * whose it is (review of 20 Dec 2026: it said "Yes" to a number the phone had typed wrong).
 */
export function showsLongNumber(nodes) {
  const words = (Array.isArray(nodes) ? nodes : []).filter((node) => !/EditText/.test(node.className ?? '')).flatMap((node) => [node.text, node.contentDesc]).map((text) => String(text ?? '').replace(/\p{Cf}/gu, ''));
  // Also one cut into pieces: labels of digits alone count together.
  return [...words, words.filter((text) => /^[+(]?[\p{Nd}\s().-]+$/u.test(text)).join(' ')].some((text) => /(\p{Nd}[\s().\/-]*){7,}/u.test(text));
}

/** A text of this screen ends in this order's whole number, country code included ("… by SMS to +966 50 000 0001"). */
function showsWholeNumber(nodes, phone) {
  const full = `${phone?.countryCode ?? ''}${phone?.national ?? ''}`;
  return full.length >= 8 && nodes.some((node) => { const digits = String(node.text ?? '').replace(/\D/g, ''); return digits === full || digits === `6${full}`; }); // "6-digit code by SMS to …"
}

const VOICE_ROW = /^Voice call$/i;

/** The "Voice call" row label on the "Choose how to verify" sheet (recorded 6 Dec 2026), or null. */
export function voiceRow(nodes) {
  return (Array.isArray(nodes) ? nodes : []).find((node) => VOICE_ROW.test(node.text)) ?? null;
}

/** Is the method whose row label matches `row` offered now: present, and its detail line not "Try again in …"? */
export function methodOffered(nodes, row) {
  const index = (Array.isArray(nodes) ? nodes : []).findIndex((node) => row.test(node.text));
  if (index < 0) return false;
  const detail = nodes[index + 1]?.text ?? '';
  return !/try again in/i.test(detail);
}

/**
 * Run one step on a device. Returns
 *   { status: 'done', outcome, trace }      the step reached its goal (outcome names what WhatsApp did);
 *   { status: 'needs_help', reason, screen, trace }  a person must finish it.
 * `trace` lists the screens seen, never what was typed.
 */
export async function runStep(device, step, input = {}, {
  maxActions = 40,
  settleMs = 1500,
  pollMs = 3000,
  pollLimit = 20,
  // screenHelper.mjs createScreenHelper(): learned rules, then a Claude model, on a screen the table does not know.
  // Without it an unknown screen goes to a person after MAX_UNKNOWN looks, as before.
  screenHelper: givenHelper = null,
  // Or a factory, called once per step, so each step gets its own decision limit (handler.mjs automationFor).
  makeScreenHelper = null,
  // Values the robot holds for the whole order (the company's name), masked on every step, not only where typed.
  held: orderHeld = [],
  // The company's choice (off by default): when WhatsApp refuses SMS for now, ask for the code by one voice call.
  callFallback = false,
  // Set only by the `nocode` timer's resend: prefer the voice call over a second SMS (needs callFallback too).
  preferCall = false,
  // Asked before every action: null, or why this run must stop now ('superseded', 'cancelled'; index.mjs stillWantedIn).
  // With `{ ask: true }` (before anything WhatsApp sends, and before a code, PIN or pairing code) the company is asked too;
  // `silent()` is called when the company could not be asked.
  stillWanted = null,
} = {}) {
  if (!STEPS.includes(step)) throw new Error('Unknown automation step');
  const screenHelper = givenHelper ?? (typeof makeScreenHelper === 'function' ? makeScreenHelper() : null);
  const trace = [];
  const seen = new Map();
  let unknown = 0;
  let actions = 0;
  let polls = 0;
  // What this order already asked WhatsApp for in an earlier run (index.mjs keeps it on the order): never asked again.
  const earlier = { sms: input.smsRequested ?? null, voice: input.voiceRequested === true };
  // The code, PIN or pairing code was typed by an earlier run that ran out of time: this run only looks, never types again.
  const typedBefore = input.typedBefore === true;
  const asked = { ...earlier };
  /** Kept on the order BEFORE the tap that makes WhatsApp send something, so a run that dies right after it is known. */
  const beforeRequest = async (kind) => {
    const before = { ...asked };
    const undo = typeof input.beforeRequest === 'function' ? await input.beforeRequest(kind) : null;
    if (kind === 'voice') asked.voice = true; else asked.sms = kind;
    return async () => { Object.assign(asked, before); if (typeof undo === 'function') await undo(); };
  };
  const state = { typed: typedBefore, submitted: false, opened: false, methodChosen: false, category: 0, cameraRefused: 0, codeScreen: null, helperTyped: new Set(), goal: false, pairing: null, fallbacks: new Set(), gone: 0, reopened: 0, waited: 0, confirmed: input.numberConfirmed === true };
  if (typedBefore) state.codeScreen = input.codeScreen ?? null;

  // The second press: what is waited for since an answer was lost (null: nothing, or something changed), and the last look.
  let second = null;
  let look = null;
  const looked = (screen) => {
    const print = strictPrint(screen);
    if (second) { if (print === second.print) second.looks += 1; else second = null; }
    look = { ...screen, print, at: Date.now() };
  };
  const read = async () => {
    let downSince = null;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const screen = await device.readScreen();
        answered = true;
        looked(screen);
        return { name: classify(screen.nodes), nodes: screen.nodes, app: screen.app };
      } catch (error) {
        if (!GATEWAY_FAILURES.has(error?.reason)) throw error;
        if (second) second.failedAt = Date.now();
        // Reading repeats nothing: a connection that is down is waited for, a phone that answers "unreadable" gets its tries.
        if (isDown(error)) {
          downSince ??= Date.now();
          if (Date.now() - downSince >= OUTAGE_MS) throw error;
          attempt -= 1;
        } else if (attempt >= GATEWAY_TRIES) throw error;
        await device.wait(pollMs);
      }
    }
  };
  const goOn = async (ask = false) => {
    let silent = false;
    const stop = typeof stillWanted === 'function' ? await stillWanted({ ask, silent: () => { silent = true; } }) : null;
    if (stop) throw new Stop(stop);
    return !silent;
  };
  // The screen the robot acts on now, and the one it acted on last: the same screen again means the phone is slow, not
  // that the robot should act again at once.
  let here = null;
  let acted = null;
  let failures = 0;
  // Was a screen read since the last failed action? If not, the connection is down and the same failure goes on.
  let answered = true;
  let failingSince = 0;
  /**
   * One harmless action (a tap that opens, skips or closes something). A refusal or a lost answer is not the end: the
   * robot looks again, goes on when the screen moved, and acts again only on the same screen; three in a row is enough.
   * What makes WhatsApp send something, and every code, PIN and pairing code, goes through request() and typeSecret().
   */
  const act = async (run) => {
    second = null;
    await goOn();
    actions += 1;
    acted = { print: here, looks: SAME_SCREEN_LOOKS };
    try { await run(); failures = 0; } catch (error) {
      if (!GATEWAY_FAILURES.has(error?.reason)) throw error;
      // The phone's own refusal is an answer, also when no screen was read since the last one (opening WhatsApp).
      if (answered || !(isDown(error) || error.reason === 'unknown_outcome')) failures += 1;
      if (answered) failingSince = Date.now();
      answered = false;
      if (failures >= GATEWAY_TRIES || Date.now() - failingSince >= OUTAGE_MS) throw error;
      // Refused means it did not happen: one look is enough.
      if (error.reason !== 'unknown_outcome') acted.looks = 1;
      throw new Again(error.reason);
    }
  };
  /**
   * Right before a request or a secret that follows another tap: is the screen still up? When WhatsApp closed or moved on
   * in between, nothing was asked or typed yet, so the robot looks again instead of losing its one try.
   */
  const stillHere = async (nodes) => {
    const name = classify(nodes);
    const now = await read();
    // An empty screen is not this screen either: a press on it is lost, and it would have been the only one.
    if (now.name !== name || (name === 'unknown' && screenPrint(now) !== screenPrint({ name, nodes }))) throw new Again('screen_changed');
  };
  /**
   * The last check before a request or a secret. No answer from the company may mean that our own internet just went: a
   * press now would be lost, and it is the only one. So the phone is read again, which waits until it answers, and the
   * company is asked once more. When only the company is away, the robot goes on.
   */
  const beforeTheOne = async (nodes) => {
    if (await goOn(true)) return;
    await stillHere(nodes);
    await goOn(true);
  };
  /** `again` ({ kind, offered }, see SECOND_AFTER_MS) comes only from the steps that may: its answer was lost, so it is watched from here. */
  const watch = (error, again, run) => {
    second = again && error.reason === 'unknown_outcome' && look ? { ...again, run, print: look.print, since: Date.now(), looks: 0, failedAt: -Infinity } : null;
  };
  /** Called while the robot waits for an answer: does it once more when everything above SECOND_AFTER_MS holds. Answers whether it did. */
  const onceMore = async () => {
    if (!second || Date.now() - second.since < SECOND_AFTER_MS || second.looks < SECOND_LOOKS || Date.now() - second.failedAt < SECOND_QUIET_MS) return false;
    const { kind, offered, run } = second;
    let states = null;
    const stop = typeof stillWanted === 'function' ? await stillWanted({ ask: true, states: (found) => { states = found; } }) : null;
    if (stop) throw new Stop(stop);
    // The company did not answer, or the order stands somewhere else by now: never.
    if (!states || states.control !== states.company || !SECOND_STATES[kind].includes(states.control) || !offered(look.nodes)) { second = null; return false; }
    // The question took long: one more look first.
    if (Date.now() - look.at >= SECOND_QUIET_MS) return false;
    second = null;
    // Kept on the order BEFORE it is done; already there (another run's) or not kept means no.
    const undo = typeof input.beforeSecond === 'function' ? await input.beforeSecond(kind).catch(() => null) : null;
    if (typeof undo !== 'function') return false;
    actions += 1;
    polls = 0;
    acted = null;
    try { await run(); } catch (error) {
      if (error?.reason === 'time_budget') await undo();
      if (!GATEWAY_FAILURES.has(error?.reason)) throw error;
    }
    return true;
  };
  const tap = async (nodes, ...choices) => {
    const control = choices.find((selector) => hasControl(nodes, selector));
    if (!control) throw new Help('control_missing', null);
    await act(() => device.tap(control));
  };
  const type = async (nodes, field, text) => {
    if (field && hasControl(nodes, field)) await act(() => device.tap(field));
    await act(() => device.type(text, { clearFirst: true }));
  };
  /**
   * Nothing is asked of WhatsApp for a number the phone has not shown: a cloud phone can drop or swap a digit, and then a
   * stranger gets the SMS or the call (review of 20 Dec 2026). The number counts as this order's when WhatsApp's own check
   * showed exactly it (kept on the order, number_confirmed), when this very screen shows all of it, or when this order
   * asked before and no number was typed since.
   */
  const numberIsOurs = (nodes) => {
    if (step !== 'enter_number' || state.confirmed) return;
    if (showsWholeNumber(nodes, phone)) { state.confirmed = true; return; }
    // Not after an HQ retry (review 17, M7): a person may have touched the phone, so the number has to be seen again.
    if (startedRequest() && !state.numberTyped && input.askedBeforeCounts !== false) return;
    throw new Help('number_not_confirmed', classify(nodes));
  };
  const confirmNumber = async (yes) => {
    if (state.confirmed === yes) return;
    if (typeof input.confirmNumber === 'function') await input.confirmNumber(yes);
    state.confirmed = yes;
  };
  /**
   * The tap that makes WhatsApp send an SMS or call: once. `kind` is kept on the order first (null: already kept).
   * Whatever the gateway answers, it may have happened, so from here the robot only looks. Only a tap that was never
   * sent, because the run's time was up, takes the note back.
   */
  const request = async (nodes, kind, control, again = null) => {
    second = null;
    numberIsOurs(nodes);
    if (!hasControl(nodes, control)) throw new Help('control_missing', null);
    await beforeTheOne(nodes);
    const undo = kind ? await beforeRequest(kind) : null;
    actions += 1;
    acted = { print: here, looks: SAME_SCREEN_LOOKS };
    try { await device.tap(control); } catch (error) {
      if (error?.reason === 'time_budget' && undo) await undo();
      if (!GATEWAY_FAILURES.has(error?.reason)) throw error;
      state.lost = true;
      watch(error, again, () => device.tap(control));
    }
  };
  /**
   * Type a code, PIN or pairing code: once per order's secret (a code or pairing code: see also SECOND_AFTER_MS). It is kept on the order BEFORE it is typed, so a run that
   * dies right after it is known; a phone that had no time left to type it takes that note back.
   */
  const typeSecret = async (nodes, kind, field, text, detail = {}, again = null) => {
    if (field && hasControl(nodes, field)) { await act(() => device.tap(field)); await stillHere(nodes); }
    await beforeTheOne(nodes);
    const undo = typeof input.beforeSecret === 'function' ? await input.beforeSecret(kind, detail) : null;
    actions += 1;
    try { await device.type(text, { clearFirst: true }); } catch (error) {
      if (error?.reason === 'time_budget') { if (typeof undo === 'function') await undo(); throw error; }
      state.typed = true;
      if (!GATEWAY_FAILURES.has(error?.reason)) throw error;
      // Refused or lost: it may be on the phone, so it is not typed again here. The next screens tell.
      state.lost = true;
      watch(error, again, () => device.type(text, { clearFirst: true }));
    }
    state.typed = true;
    acted = null;
  };
  const poll = async () => {
    if (await onceMore()) { await device.wait(settleMs); return; }
    polls += 1;
    // The answer to a request or secret was lost: looked at twice as long, because the screen often shows what happened.
    if (polls > (state.lost ? pollLimit * 2 : pollLimit)) throw new Help('no_answer_from_whatsapp', null);
    await device.wait(pollMs);
  };
  const dismiss = async (screen) => {
    if (screen.name === 'permission_prompt') {
      await tap(screen.nodes, CONTROLS.permissionDeny, CONTROLS.permissionDenyAgain, CONTROLS.notNow);
      return true;
    }
    return false;
  };
  /**
   * One verification method only, and only SMS: run 5 switched between missed call, SMS and voice call within
   * minutes and WhatsApp blocked the login. The sheet is answered once; if it comes back, or SMS is not offered
   * right now, a person takes over instead of trying another method.
   */
  /** sms_limited, with WhatsApp's waiting time when it named one (e.g. sms_limited_wait_22h_42m). */
  const saveLimit = async () => { if (typeof input.onLimit === 'function') await input.onLimit(state.wait ?? null); };
  const limitedReason = () => (state.wait ? `sms_limited_wait_${state.wait.hours}h_${state.wait.minutes}m` : 'sms_limited');
  const chooseSms = async (screen) => {
    if (state.methodChosen) {
      if (seen.get(screen.name) > MAX_SAME_SCREEN) throw new Help('stuck', screen.name);
      await device.wait(settleMs);
      return;
    }
    // After "Try another way" (WhatsApp refused SMS): Voice call or nothing. SMS is never asked for again here, whatever
    // the sheet says about it (one method switch, review 16 Dec 2026).
    if (state.preferVoice) {
      const voice = callFallback && !asked.voice ? voiceRow(screen.nodes) : null;
      if (!voice || !methodOffered(screen.nodes, VOICE_ROW)) throw new Help(limitedReason(), screen.name);
      await act(() => device.tap({ text: voice.text }));
      await stillHere(screen.nodes);
      await request(screen.nodes, 'voice', CONTROLS.methodContinue);
      state.methodChosen = true;
      state.lastMethod = 'voice';
      return;
    }
    let row = smsRow(screen.nodes);
    // No SMS came (the `nocode` timer, company's call fallback on): one voice call when WhatsApp offers it, else the order
    // stops (Saad, 20 Dec 2026). Never a second SMS, whatever the sheet offers.
    if (preferCall && callFallback && !asked.voice && voiceRow(screen.nodes) && methodOffered(screen.nodes, VOICE_ROW)) row = voiceRow(screen.nodes);
    else if (preferCall && row && smsOffered(screen.nodes)) throw new Help('voice_call_not_offered', screen.name);
    else if (!row || !smsOffered(screen.nodes)) {
      // WhatsApp will not send an SMS now ("Try again in …"). Only when the company switched it on
      // (line_service_settings.verification.call_fallback, off by default) the code comes by one voice call instead;
      // still one method, chosen once. Otherwise the order stops with a clear reason.
      state.wait ??= waitTime(screen.nodes[screen.nodes.indexOf(row) + 1]?.text ?? '');
      await saveLimit();
      const voice = callFallback && !asked.voice ? voiceRow(screen.nodes) : null;
      if (!voice || !methodOffered(screen.nodes, VOICE_ROW)) throw new Help(row ? limitedReason() : 'verification_method_unavailable', screen.name);
      row = voice;
    }
    await act(() => device.tap({ text: row.text }));
    await stillHere(screen.nodes);
    // With SMS, Continue either sends at once or opens "We'll send you a code" (then that Continue sends it).
    const again = step === 'enter_number' && !VOICE_ROW.test(row.text) ? { kind: 'sheet', offered: (nodes) => smsOffered(nodes) && hasControl(nodes, CONTROLS.methodContinue) } : null;
    await request(screen.nodes, VOICE_ROW.test(row.text) ? 'voice' : 'sheet', CONTROLS.methodContinue, again);
    state.methodChosen = true;
    state.lastMethod = VOICE_ROW.test(row.text) ? 'voice' : 'sms';
    // Choosing voice is the one method switch of this run: no "Try another way" after it.
    if (state.lastMethod === 'voice') state.smsFailedOnce = true;
  };

  /**
   * The screen helper (Layer 2/3) acts on this screen: tap, tap by position, type a held value, back, wait, or
   * "goal reached" (number step only). Returns true when it acted, false when the helper is off; throws Help when
   * the model hands over. Used on unknown screens, and on a known screen whose expected control is missing.
   */
  /**
   * Run 2 (16 Dec 2026): WhatsApp opened on a code screen left by an earlier order, and it was taken for this order's.
   * Before this order typed its number, an unfinished sign-up is an earlier one's: WhatsApp is put back to its first
   * start, once, when index.mjs `clearLeftOver` allows it. Never past a wait or limit, never a registered account.
   */
  const startedHere = () => state.confirmed || typedOrAsked();
  /** A code can only be this order's after that; a number confirmed by an earlier run asked for nothing yet. */
  const typedOrAsked = () => state.numberTyped || state.submitted || state.methodChosen || asked.sms !== null || asked.voice;
  /** Was WhatsApp asked for a code or call, by this run or an earlier one of this order? */
  const startedRequest = () => state.methodChosen || state.smsSent || asked.sms !== null || asked.voice;
  const clearLeftOver = async () => {
    if (state.cleared || typeof input.clearApp !== 'function' || !await input.clearApp()) return false;
    state.cleared = true; // only ever without a confirmed number (startedHere): nothing to take back
    seen.clear();
    state.opened = false;
    return true;
  };
  // Set once the step starts (inside the try below); read by helperAct when the model asks to type a held value.
  let phone = null;
  let code = null;
  let pin = null;
  // Every value the robot holds: masked literally before anything reaches the model or the learned-rule table.
  const heldValues = () => [
    phone && `+${phone.countryCode}${phone.national}`, phone && `${phone.countryCode}${phone.national}`, phone?.national,
    code, pin, input.businessName, state.pairing, ...orderHeld,
  ].filter(Boolean);
  /** The number check after the registration: Yes to exactly this order's number, anything else is a person's. */
  const sayYes = async (screen) => {
    if (!phone || !confirmShows(screen.nodes, phone)) throw new Help('number_mismatch', screen.name);
    await tap(screen.nodes, CONTROLS.dialogOk);
  };
  const helperAct = async (screen) => {
        if (step === 'enter_number' && !state.confirmed && !startedRequest() && showsLongNumber(screen.nodes)) throw new Help('number_not_confirmed', screen.name);
        const decision = await screenHelper.decide({
          step, nodes: screen.nodes, previous: trace.slice(0, -1), held: heldValues(),
          // The masked screenshot, taken only if the model is asked (screenshot.mjs); none when it cannot be masked.
          image: typeof device.screenshot === 'function' ? () => device.screenshot(heldValues()) : null,
        });
        // Between the helper's answer and the phone: our own rule, whatever the AI or a learned rule says.
        const rule = decision.action === 'tap'
          ? tapRule({ step, nodes: screen.nodes, selector: decision.selector, known: screen.name !== 'unknown', asked: startedRequest(),
            // Re-check of review 17, N1: a number an earlier run typed and confirmed counts too (a resumed or restarted run).
            numberTyped: state.numberTyped === true || state.confirmed === true }) : null;
        if (rule === 'refuse') throw new Help('unexpected_screen:tap_not_allowed', screen.name);
        // The AI thinks for seconds. The answer was for the screen it saw: on any other, a button with the same id may do
        // something else (20 Dec 2026, review: an "OK" landed on the send screen's Continue). Then nothing is done.
        if (['tap', 'type', 'back', 'goal_reached'].includes(decision.action) && strictPrint(await read()) !== strictPrint(screen)) {
          screenHelper.forget?.();
          throw new Again('screen_changed');
        }
        if (rule === 'request') {
          await request(screen.nodes, 'send', decision.selector);
          Object.assign(state, { smsSent: true, methodChosen: true, submitted: true, lastMethod: 'sms' });
          await device.wait(settleMs);
          return true;
        }
        if (decision.action === 'tap') {
          if (decision.selector?.byPosition) {
            if (typeof device.tapAt !== 'function') throw new Help('unexpected_screen:position_tap_unavailable', 'unknown');
            await act(() => device.tapAt({ text: decision.selector.text }));
          } else await act(() => device.tap(decision.selector));
          await device.wait(settleMs);
          return true;
        }
        if (decision.action === 'goal_reached' && step === 'enter_number') {
          // Run 3 (16 Dec 2026): a screen that still offers Continue/Next has not sent the SMS yet. "Code requested" is
          // only believed on a screen without such a button; otherwise a person decides (never a silent wait).
          // "Done" is checked, not trusted: only a real code screen (the code box, or WhatsApp's words for a code already
          // sent) without a Continue/Next counts. Otherwise the robot looks again (each look counts toward the helper's
          // limit) and, after two refusals, a person decides.
          // Nor does a code screen that was there before this order typed its number (run 2).
          if (hasNextButton(screen.nodes) || !looksLikeCodeScreen(screen.nodes) || !typedOrAsked()) {
            state.goalRefused = (state.goalRefused ?? 0) + 1;
            if (state.goalRefused > 2) throw new Help(hasNextButton(screen.nodes) ? 'unexpected_screen:goal_with_next_button' : 'unexpected_screen:goal_not_code_screen', screen.name === 'unknown' ? 'unknown' : screen.name);
            await device.wait(settleMs);
            return true;
          }
          state.goal = true;
          return true;
        }
        if (decision.action === 'type') {
          // The model named a value the robot holds for this step; it never sees it. Each value is typed once.
          // Its field is tapped first: only a text box, on the screen as it is now (review 17, I1).
          if (!decision.selector || !isTextBox(screen.nodes, decision.selector)) throw new Help('unexpected_screen:type_not_a_text_box', 'unknown');
          if (!isTextBox(screen.nodes, decision.selector, decision.value)) throw new Help('unexpected_screen:type_box_does_not_fit', 'unknown');
          if (state.helperTyped.has(decision.value)) throw new Help('unexpected_screen:value_already_typed', 'unknown');
          state.helperTyped.add(decision.value);
          let value = null;
          if (decision.value === 'country_code') value = phone?.countryCode ?? null;
          else if (decision.value === 'phone_number') value = phone?.national ?? null;
          else if (decision.value === 'code') value = code;
          else if (decision.value === 'pin') value = pin;
          else if (decision.value === 'business_name') value = input.businessName ?? null;
          else if (decision.value === 'pairing_code' && typeof input.getPairingCode === 'function') {
            try { value = String(await input.getPairingCode() ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase() || null; } catch { value = null; }
            if (value) state.pairing = value;
          }
          if (!value) throw new Help('unexpected_screen:value_unavailable', 'unknown');
          const kind = { code: 'code', pin: 'pin', pairing_code: 'pairing' }[decision.value] ?? null;
          if (kind && state.typed) throw new Help('unexpected_screen:value_already_typed', 'unknown');
          if (decision.value === 'phone_number' || decision.value === 'country_code') await confirmNumber(false);
          if (kind) await typeSecret(screen.nodes, kind, decision.selector, value);
          else {
            try { await type(screen.nodes, decision.selector, value); } catch (error) {
              if (error instanceof Again) state.helperTyped.delete(decision.value);
              throw error;
            }
          }
          if (decision.value === 'phone_number') state.numberTyped = true;
          // Typing changes only the field: nothing to wait for.
          acted = null;
          if (decision.value === 'code') state.codeScreen = 'sms';
          await device.wait(settleMs);
          return true;
        }
        if (decision.action === 'back') { await act(() => device.back()); await device.wait(settleMs); return true; }
        if (decision.action === 'wait') { await device.wait(settleMs); return true; }
        // The model looked and said a person must decide (or its limit is reached): no more guessing.
        if (decision.reason !== 'screen_helper_off') throw new Help(`unexpected_screen:${decision.reason}`, screen.name === 'unknown' ? 'unknown' : screen.name);
        return false;
  };
  try {
    phone = null;
    if (step === 'enter_number') {
      phone = splitE164(input.phoneE164);
      if (!phone) throw new Help('unsupported_country_code', null);
    } else if (input.phoneE164) phone = splitE164(input.phoneE164);
    code = step === 'type_code' && !typedBefore ? digitsOnly(input.code, 6) : null;
    pin = step === 'type_pin' && !typedBefore ? digitsOnly(input.pin, 6) : null;

    let blank = null;
    for (;;) {
      if (actions > maxActions) throw new Help('too_many_actions', trace.at(-1) ?? null);
      if (step === 'enter_number' && !state.opened) {
        here = null;
        try { await act(() => device.openApp(WA_BUSINESS)); } catch (error) {
          if (!(error instanceof Again)) throw error;
          await device.wait(pollMs);
          continue;
        }
        acted = null;
        state.opened = true;
      }
      await goOn();
      const screen = await read();
      // Run 3 and 8 Dec: WhatsApp shows nothing for a while between two screens. Waited for, never acted on.
      const gone = whatsappGone(screen);
      // A limit in words the table does not know, or on the page that also says the code or PIN was wrong or too old:
      // an order that goes on here would ask, or let the customer try, against WhatsApp's own wait.
      if (!gone && MAY_WAIT.has(step) && ['unknown', 'code_wrong', 'code_expired', 'pin_wrong'].includes(screen.name) && namesAWait(screen.nodes)) screen.name = 'too_many_attempts';
      if (screen.name === 'unknown' && !gone && isLoading(screen.nodes)) {
        blank ??= { since: Date.now(), looks: 0 };
        blank.looks += 1;
        if (Date.now() - blank.since >= BLANK_MS || blank.looks > BLANK_LOOKS) throw new Help('blank_screen', 'unknown');
        await device.wait(pollMs);
        continue;
      }
      blank = null;
      here = screenPrint(screen);
      // The screen the robot just acted on is still up: a slow phone gets about 15 s before the robot acts again.
      if (acted?.print === here && acted.looks > 0) {
        acted.looks -= 1;
        await device.wait(pollMs);
        continue;
      }
      acted = null;
      trace.push(screen.name);
      // The helper's last decision is judged on this screen: changed = it worked (learned), unchanged = it did not.
      if (screenHelper) await screenHelper.judge(screen.nodes);
      try {
      if (gone === 'not_responding') {
        if (state.waited >= MAX_REOPENS) throw new Help('whatsapp_not_responding', 'unknown');
        await tap(screen.nodes, CONTROLS.keepWaiting);
        state.waited += 1;
        continue;
      }
      if (gone === 'crashed') {
        // Closing the message leaves the home screen; from there WhatsApp is opened again, as below.
        if (state.waited >= MAX_REOPENS) throw new Help('whatsapp_crashed', 'unknown');
        await tap(screen.nodes, CONTROLS.closeCrashed);
        state.waited += 1;
        continue;
      }
      if (gone) {
        // It may only be opening: one more look before it is opened again. Nothing typed or asked is repeated after it.
        state.gone += 1;
        if (state.gone === 1) { await device.wait(pollMs); continue; }
        if (state.reopened >= MAX_REOPENS) throw new Help('whatsapp_closed', 'unknown');
        await act(() => device.openApp(WA_BUSINESS));
        state.reopened += 1;
        continue;
      }
      state.gone = 0;
      if (step === 'type_code' && state.typed && screen.name === 'unknown' && refusesCode(screen.nodes)) screen.name = 'code_wrong';
      if (screen.name === 'unknown') {
        if (screenHelper && await helperAct(screen)) {
          if (state.goal) return { status: 'done', outcome: 'code_requested', trace, via: 'screen_helper' };
          continue;
        }
        unknown += 1;
        if (unknown > MAX_UNKNOWN) throw new Help('unexpected_screen', 'unknown');
        await device.wait(settleMs);
        continue;
      }
      unknown = 0;
      const visits = (seen.get(screen.name) ?? 0) + 1;
      seen.set(screen.name, visits);
      if (screen.name === 'banned') return { status: 'done', outcome: 'banned', trace };
      // Never retried and never "Contact Us": a person decides what happens to this number.
      if (screen.name === 'login_blocked') throw new Help('whatsapp_login_blocked', screen.name);
      if (screen.name === 'update_required') throw new Help('whatsapp_update_required', screen.name);
      // WhatsApp's SMS limit ("Try again in …", "Couldn't send an SMS"): the order stops at once with one clear
      // reason instead of waiting for a code that will not come. No other method is tried here.
      // A limit that was on the phone before this order did anything belongs to an earlier order: never cleared away,
      // never answered with "Try another way" (that would call the earlier order's number).
      if (step === 'enter_number' && !startedHere() && ['wait_limit', 'sms_failed', 'too_many_attempts'].includes(screen.name)) throw new Help('whatsapp_left_on_a_limit', screen.name);
      if (['wait_limit', 'sms_failed', 'too_many_attempts'].includes(screen.name)) {
        // WhatsApp's own waiting time ("Please wait 22 hours, 42 minutes") is kept on the reason: sms_limited_wait_22h_42m.
        const wait = waitTime(screen.nodes.map((node) => node.text).join(' '));
        if (wait) state.wait = wait;
        // With the company's call fallback on, "Try another way" once opens the method sheet, where Voice call is
        // chosen (chooseSms: SMS refused → voice). Otherwise, and on a second time, the order stops as sms_limited.
        await saveLimit();
        // Not recorded, its buttons unknown: always an immediate stop, never a tap. Nor while a code or PIN is typed: there
        // "Try another way" would ask for a call nobody waits for.
        if (screen.name === 'too_many_attempts' || !['enter_number', 'resend_code'].includes(step)) throw new Help(limitedReason(), screen.name);
        if (!callFallback || state.smsFailedOnce || asked.voice || !hasControl(screen.nodes, CONTROLS.smsTryAnotherWay)) throw new Help(limitedReason(), screen.name);
        state.methodChosen = false;
        state.smsSent = false; // the voice method's own confirm screen may be pressed once
        state.preferVoice = true;
        await tap(screen.nodes, CONTROLS.smsTryAnotherWay);
        state.smsFailedOnce = true;
        continue;
      }
      if (await dismiss(screen)) continue;

      if (step === 'enter_number') {
        if (ACCOUNT_PAGES.has(screen.name)) throw new Help('phone_holds_an_account', screen.name);
        // A number check with exactly this order's number is answered below, whoever left it there: it asks for nothing yet.
        const ours = screen.name === 'confirm_number' && confirmShows(screen.nodes, phone);
        if (!startedHere() && !ours && UNFINISHED.has(screen.name) && await clearLeftOver()) continue;
        if (screen.name === 'code_entry') {
          // 16 Dec 2026: a phone left on "Verifying your number" for an earlier order opens straight on the code screen.
          // Before this order's number was typed, the code screen counts only when it shows this order's number AND this
          // order asked for the code (run 2 took an old code screen of the same number for a new SMS).
          if (!state.submitted && !state.methodChosen) {
            if (!codeScreenShows(screen.nodes, phone)) throw new Help('whatsapp_holds_other_number', screen.name);
            if (!typedOrAsked()) throw new Help('whatsapp_old_code_screen', screen.name);
          }
          return { status: 'done', outcome: 'code_requested', trace };
        }
        if (screen.name === 'sms_send_offer') {
          // Continue sends the SMS (once) and the code screen follows. Before this order's number was typed, the screen
          // must show this order's number (a phone left from an earlier order is never sent another client's SMS).
          // Still shown after Continue: polled (WhatsApp may take a few seconds), then no_answer_from_whatsapp.
          if (state.smsSent || (earlier.sms === 'send' && !state.preferVoice) || earlier.voice) { await poll(); continue; }
          // After "Try another way" only the voice call's own confirm may be pressed, never a new SMS.
          if (state.preferVoice && state.lastMethod !== 'voice') throw new Help(limitedReason(), screen.name);
          // (An earlier run of this order may have chosen SMS: then the check below, on the digits shown, is the one.)
          if (!startedHere() && !codeScreenShows(screen.nodes, phone)) throw new Help('whatsapp_holds_other_number', screen.name);
          // The screen is known by its ids in any language: its sentence must also show this order's number (it may be
          // cut off, so the digits shown must start this number) before Continue is pressed.
          if (!offerShowsNumber(screen.nodes, phone)) throw new Help('unexpected_screen:offer_without_this_number', screen.name);
          await request(screen.nodes, state.lastMethod === 'voice' ? null : 'send', CONTROLS.sendSms,
            state.lastMethod === 'voice' ? null : { kind: 'send', offered: (nodes) => hasControl(nodes, CONTROLS.sendSms) && offerShowsNumber(nodes, phone) });
          state.smsSent = true;
          state.methodChosen = true;
          continue;
        }
        // Asked for already in an earlier run of this order, and the sheet is still up: whether it worked is unknown.
        if (screen.name === 'verify_method' && earlier.sms && !state.preferVoice) { await poll(); continue; }
        // Continue on this sheet was pressed and it is still up: looked at as long as the send screen after its Continue, not
        // "stuck" after 45 s (a sheet that stays a minute and a half ended 97 of 100 replayed orders, 20 Dec 2026).
        if (screen.name === 'verify_method' && state.methodChosen) { await poll(); continue; }
        if (visits > MAX_SAME_SCREEN) throw new Help('stuck', screen.name);
        if (screen.name === 'welcome') { await tap(screen.nodes, CONTROLS.agree, CONTROLS.agreeText); continue; }
        if (screen.name === 'phone_entry') {
          await confirmNumber(false);
          state.numberTyped = true;
          await type(screen.nodes, CONTROLS.countryCode, phone.countryCode);
          await type(screen.nodes, CONTROLS.phoneNumber, phone.national);
          await tap(screen.nodes, CONTROLS.next, CONTROLS.nextText);
          state.submitted = true;
          continue;
        }
        if (screen.name === 'confirm_number') {
          // A cloud phone can drop or swap a digit: the SMS would go to a stranger. Edit and type it again, once.
          if (ours) { await confirmNumber(true); await tap(screen.nodes, CONTROLS.dialogOk); continue; }
          await confirmNumber(false);
          if (state.retyped || !hasControl(screen.nodes, CONTROLS.dialogEdit)) throw new Help('number_mismatch', screen.name);
          await tap(screen.nodes, CONTROLS.dialogEdit);
          state.retyped = true;
          // Once only, so this cannot go round: presses refused before it do not count against typing it again.
          seen.delete('phone_entry'); seen.delete('confirm_number');
          continue;
        }
        if (screen.name === 'missed_call_offer') {
          if (state.methodChosen) throw new Help('verification_method_unavailable', screen.name);
          await tap(screen.nodes, CONTROLS.verifyAnotherWay);
          continue;
        }
        if (screen.name === 'verify_method') { await chooseSms(screen); continue; }
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'resend_code') {
        // A resumed voice-call run whose call was asked for already: only looked at, never asked again.
        const called = preferCall && earlier.voice;
        // The new SMS of this expiry was asked for (in this run, or in one that stopped): never asked for twice.
        const requested = !preferCall && (state.smsSent || earlier.sms !== null);
        if (screen.name === 'code_entry' && (state.submitted || called || requested)) return { status: 'done', outcome: 'code_requested', trace };
        if (called && ['verify_method', 'sms_send_offer', 'code_expired'].includes(screen.name)) { await poll(); continue; }
        if (screen.name === 'code_expired' && (state.submitted || requested)) { await poll(); continue; }
        if (screen.name === 'verify_method' && requested && !state.methodChosen && !state.preferVoice) { await poll(); continue; }
        if (screen.name === 'verify_method' && state.methodChosen) { await poll(); continue; }
        // Continue was pressed already: for the SMS, for the voice call, or by a run that stopped.
        const pressed = state.smsSent || (state.lastMethod === 'voice' && !state.voiceConfirm) || (!preferCall && !state.preferVoice && earlier.sms && earlier.sms !== 'sheet');
        if (screen.name === 'sms_send_offer' && pressed) { await poll(); continue; }
        if (visits > MAX_SAME_SCREEN) throw new Help('stuck', screen.name);
        if (screen.name === 'code_entry' || screen.name === 'code_expired') {
          // The old "Resend SMS" link sends at once; the recorded "Didn't receive code?" opens the method sheet.
          if (preferCall && !hasControl(screen.nodes, CONTROLS.codeHelp)) throw new Help('voice_call_not_offered', screen.name);
          if (!preferCall && hasControl(screen.nodes, CONTROLS.resendSms)) {
            await request(screen.nodes, 'send', CONTROLS.resendSms);
            state.smsSent = true;
            state.submitted = true;
          } else {
            await tap(screen.nodes, CONTROLS.codeHelp);
          }
          continue;
        }
        if (screen.name === 'verify_method') {
          await chooseSms(screen);
          state.submitted = true;
          // A voice call may come with its own confirm screen (same ids): it may be pressed once.
          if (state.lastMethod === 'voice') state.voiceConfirm = true;
          continue;
        }
        if (screen.name === 'sms_send_offer') {
          // The no-code run goes to the method sheet ("Verify another way" → Voice call); it never presses Continue, which
          // sends an SMS. After an expired code Continue sends the new one, once: choosing SMS on the sheet only opens this screen.
          if (state.voiceConfirm) { state.voiceConfirm = false; await request(screen.nodes, null, CONTROLS.sendSms); continue; }
          // After "Try another way" only a voice call's confirm may be pressed here too, never a new SMS.
          if (state.preferVoice && state.lastMethod !== 'voice') throw new Help(limitedReason(), screen.name);
          if (preferCall) {
            if (!hasControl(screen.nodes, CONTROLS.sendOtherWay)) throw new Help('voice_call_not_offered', screen.name);
            await tap(screen.nodes, CONTROLS.sendOtherWay);
          } else { await request(screen.nodes, 'send', CONTROLS.sendSms); state.smsSent = true; state.submitted = true; }
          continue;
        }
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'type_code') {
        if (state.result) {
          // WhatsApp's answer is known; only its pop-up is still to be closed.
          if (screen.name === 'code_wrong' && visits <= MAX_SAME_SCREEN && hasControl(screen.nodes, CONTROLS.dialogOk)) await tap(screen.nodes, CONTROLS.dialogOk);
          return { status: 'done', outcome: state.result, trace };
        }
        if (!state.typed) {
          // The voice-call run opened the method sheet and stopped because this code came: back to the code screen, once.
          if (screen.name === 'verify_method' && !state.wentBack) {
            state.wentBack = true;
            await act(() => device.back());
            continue;
          }
          if (screen.name !== 'code_entry') throw new Help('not_on_code_screen', screen.name);
          state.codeScreen = hasNode(screen.nodes, CONTROLS.otherPhoneCode) ? 'other_phone' : 'sms';
          await typeSecret(screen.nodes, 'code', CONTROLS.codeInput, code, { screen: state.codeScreen },
            { kind: 'code', offered: (nodes) => hasControl(nodes, CONTROLS.codeInput) && boxesEmpty(nodes) });
          await device.wait(settleMs);
          continue;
        }
        if (screen.name === 'code_entry') {
          // WhatsApp accepted the first code and asks for another (e.g. the code sent to the old phone, then SMS):
          // the code screen changed under us. The client is asked for the second code.
          const now = hasNode(screen.nodes, CONTROLS.otherPhoneCode) ? 'other_phone' : 'sms';
          if (state.codeScreen && now !== state.codeScreen) return { status: 'done', outcome: 'second_code', trace };
          await poll();
          continue;
        }
        if (screen.name === 'code_wrong') {
          state.result = 'wrong_code';
          if (hasControl(screen.nodes, CONTROLS.dialogOk)) await tap(screen.nodes, CONTROLS.dialogOk);
          return { status: 'done', outcome: 'wrong_code', trace };
        }
        if (screen.name === 'code_expired') return { status: 'done', outcome: 'code_expired', trace };
        if (screen.name === 'pin_entry') return { status: 'done', outcome: 'pin_needed', trace };
        if (AFTER_REGISTRATION.includes(screen.name)) return { status: 'done', outcome: 'registered', trace };
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'type_pin') {
        if (state.result) {
          if (screen.name === 'pin_wrong' && visits <= MAX_SAME_SCREEN && hasControl(screen.nodes, CONTROLS.dialogOk)) await tap(screen.nodes, CONTROLS.dialogOk);
          return { status: 'done', outcome: state.result, trace };
        }
        if (!state.typed) {
          if (screen.name !== 'pin_entry') throw new Help('not_on_pin_screen', screen.name);
          await typeSecret(screen.nodes, 'pin', CONTROLS.pinInput, pin);
          await device.wait(settleMs);
          continue;
        }
        if (screen.name === 'pin_wrong') {
          state.result = 'wrong_pin';
          if (hasControl(screen.nodes, CONTROLS.dialogOk)) await tap(screen.nodes, CONTROLS.dialogOk);
          return { status: 'done', outcome: 'wrong_pin', trace };
        }
        if (screen.name === 'pin_entry') { await poll(); continue; }
        // A second code after the PIN (WhatsApp moved the number from another phone): the client is asked for it.
        if (screen.name === 'code_entry') return { status: 'done', outcome: 'second_code', trace };
        if (AFTER_REGISTRATION.includes(screen.name)) return { status: 'done', outcome: 'registered', trace };
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'set_profile') {
        if (screen.name === 'home' || screen.name === 'tools_tab') return { status: 'done', outcome: 'profile_set', trace };
        if (visits > (screen.name === 'business_details' ? CATEGORY_TURNS : MAX_SAME_SCREEN)) throw new Help('stuck', screen.name);
        if (screen.name === 'allow_access') { await tap(screen.nodes, CONTROLS.permissionsSkip, CONTROLS.skip); continue; }
        if (screen.name === 'restore_backup') { await tap(screen.nodes, CONTROLS.restoreCancel, CONTROLS.skip); continue; }
        if (screen.name === 'confirm_number') { await sayYes(screen); continue; }
        if (screen.name === 'profile') {
          const name = String(input.businessName ?? '').trim().slice(0, 25);
          const field = [CONTROLS.businessNameField, CONTROLS.businessName].find((selector) => hasControl(screen.nodes, selector));
          const filled = field && screen.nodes.some((node) => node.resourceId === field.resourceId && node.text.trim());
          // A name already on the field (a number that had WhatsApp Business before) is kept when we have none.
          if (!name && !filled) throw new Help('business_name_missing', screen.name);
          if (name) await type(screen.nodes, field, name);
          await tap(screen.nodes, CONTROLS.profileNext, CONTROLS.next, CONTROLS.nextText);
          continue;
        }
        if (screen.name === 'business_details') {
          // "Other business", then Next. A second tap would untick it and the screen does not say which it is, so only when
          // Next twice led nowhere (the tick never landed, or landed twice) it is tapped once more, then Next.
          if ((state.category === 0 || state.category === 3) && hasControl(screen.nodes, CONTROLS.categoryOther)) {
            state.category += 1;
            try { await tap(screen.nodes, CONTROLS.categoryOther); } catch (error) {
              if (error instanceof Again && error.message !== 'unknown_outcome') state.category -= 1;
              throw error;
            }
            acted = null; // the tick changes nothing the robot can see
            continue;
          }
          await tap(screen.nodes, CONTROLS.profileNext, CONTROLS.nextText, CONTROLS.skip, CONTROLS.notNow);
          state.category += 1;
          continue;
        }
        if (screen.name === 'business_hours' || screen.name === 'select_hours') { await tap(screen.nodes, CONTROLS.profileNext); continue; }
        if (['profile_picture', 'find_you', 'description'].includes(screen.name)) { await tap(screen.nodes, CONTROLS.profileSkip); continue; }
        if (screen.name === 'profile_preview') { await tap(screen.nodes, CONTROLS.profileDone); continue; }
        if (screen.name === 'email') { await tap(screen.nodes, CONTROLS.emailSkip); continue; }
        if (screen.name === 'catalogue') { await tap(screen.nodes, CONTROLS.catalogueNotNow); continue; }
        if (screen.name === 'backup_setup') { await tap(screen.nodes, CONTROLS.backupNotNow); continue; }
        throw new Help('unexpected_screen', screen.name);
      }

      if (step === 'link_device') {
        if (state.typed && ['linked_devices', 'home', 'tools_tab'].includes(screen.name)) return { status: 'done', outcome: 'linked', trace };
        if (state.typed && (screen.name === 'pairing_entry' || screen.name === 'logging_in')) { await poll(); continue; }
        if (screen.name === 'logging_in') { await poll(); continue; }
        if (visits > MAX_SAME_SCREEN) throw new Help('stuck', screen.name);
        if (screen.name === 'backup_setup') { await tap(screen.nodes, CONTROLS.backupNotNow); continue; }
        if (screen.name === 'email') { await tap(screen.nodes, CONTROLS.emailSkip); continue; }
        if (screen.name === 'catalogue') { await tap(screen.nodes, CONTROLS.catalogueNotNow); continue; }
        if (screen.name === 'tools_tab') { await tap(screen.nodes, CONTROLS.chatsTab); continue; }
        if (screen.name === 'home') { await tap(screen.nodes, CONTROLS.moreOptions); continue; }
        // On a DuoPlus phone a menu row tapped as an element opens the menu's middle row (screens.mjs), so the
        // "Linked devices" row is tapped by its position. A device that cannot, or a dump that does not show exactly
        // that row, goes to a person; a tap that lands elsewhere meets an unknown or wrong screen and does too.
        if (screen.name === 'menu') {
          if (typeof device.tapAt !== 'function' || !screen.nodes.some((node) => node.text === CONTROLS.linkedDevicesRow.text)) {
            throw new Help('control_missing', screen.name);
          }
          await act(() => device.tapAt(CONTROLS.linkedDevicesRow));
          continue;
        }
        if (screen.name === 'settings') { await tap(screen.nodes, CONTROLS.settingsLinkedDevices); continue; }
        if (screen.name === 'linked_devices') { await tap(screen.nodes, CONTROLS.linkDevice); continue; }
        if (screen.name === 'link_scanner') {
          // Recorded 6 Dec 2026: the scanner's OK asks for the camera. "Link with phone number instead" is tapped
          // first, while the hint is still up; the OK is never tapped.
          await tap(screen.nodes, CONTROLS.linkWithNumber);
          continue;
        }
        if (screen.name === 'camera_permission') {
          // Not now goes back to Linked devices, and the robot opens the scanner again (twice at most).
          state.cameraRefused += 1;
          if (state.cameraRefused > 2) throw new Help('stuck', screen.name);
          await tap(screen.nodes, CONTROLS.cameraNotNow, CONTROLS.notNow);
          continue;
        }
        if (screen.name === 'confirm_number') { await sayYes(screen); continue; }
        if (screen.name === 'device_name') {
          // The name is optional: Save with the field as it is; when that led nowhere twice, back.
          if (visits <= 2) await tap(screen.nodes, CONTROLS.saveDeviceName);
          else await act(() => device.back());
          continue;
        }
        if (screen.name === 'pairing_entry') {
          if (typeof input.getPairingCode !== 'function') throw new Help('pairing_code_unavailable', screen.name);
          // The company creates the gateway session when the order reaches `linking`; the gateway may need a few
          // seconds before it gives a code, so the code is asked for up to three times.
          // A code fetched already (the box could not be tapped) is used, not replaced by a new one.
          let pairing = state.pairing;
          for (let attempt = 1; attempt <= PAIRING_CODE_TRIES && pairing === null; attempt += 1) {
            state.pairingAt = Date.now();
            try { pairing = await input.getPairingCode(); } catch { pairing = null; }
            if (pairing === null && attempt < PAIRING_CODE_TRIES) await device.wait(pollMs);
          }
          if (pairing === null) throw new Help('pairing_code_unavailable', screen.name);
          const text = String(pairing ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
          if (!/^[0-9A-Z]{8}$/.test(text)) throw new Help('pairing_code_invalid', screen.name);
          state.pairing = text;
          // RECORDED 6 Dec 2026: the first box is tapped, then all eight characters are typed; WhatsApp moves on by itself.
          await typeSecret(screen.nodes, 'pairing', CONTROLS.pairingFirstBox, text, {},
            { kind: 'pairing', offered: (nodes) => hasControl(nodes, CONTROLS.pairingFirstBox) && boxesEmpty(nodes) && Date.now() - state.pairingAt < PAIRING_CODE_MS });
          await device.wait(settleMs);
          continue;
        }
        throw new Help('unexpected_screen', screen.name);
      }
      } catch (error) {
        if (error instanceof Again) continue;
        // A screen the table knows, but WhatsApp changed it: the control the robot expects is missing, the robot is
        // going round in circles on it, or this step has no rule for it. The screen helper looks once more before a
        // person is called (it has its own limit per step).
        const fallback = error instanceof Help && !REQUEST_SCREENS.has(screen.name) && ['control_missing', 'stuck', 'unexpected_screen'].includes(error.reason);
        // Once per screen fingerprint: the stuck check stays on, so a known screen cannot keep the helper going round.
        const print = fallback && screenHelper && screen.name !== 'unknown' ? fingerprint(screen.nodes, heldValues()) : null;
        if (print && !state.fallbacks.has(print)) {
          state.fallbacks.add(print);
          try {
            if (await helperAct(screen)) {
              if (state.goal) return { status: 'done', outcome: 'code_requested', trace, via: 'screen_helper' };
              continue;
            }
          } catch (failure) {
            if (failure instanceof Again) continue;
            throw failure;
          }
        }
        throw error;
      }
    }
  } catch (error) {
    if (error instanceof Stop) return { status: 'done', outcome: error.message, trace };
    // The step ends with a person: what the helper learned in this step led to a dead end.
    if (screenHelper?.stepFailed) { try { await screenHelper.stepFailed(); } catch { /* memory only */ } }
    if (error instanceof Help) return { status: 'needs_help', reason: error.reason, screen: error.screen ?? trace.at(-1) ?? null, ...(state.lost ? { unknownOutcome: true } : {}), typed: state.typed, trace };
    // A device or gateway failure.
    const why = error?.reason ? {} : failureNote(error, heldValues());
    return { status: 'needs_help', reason: error?.reason ?? `device_error_${why.error}`, ...why, ...(isDown(error) || error?.reason === 'unknown_outcome' ? { down: true } : {}), screen: trace.at(-1) ?? null, unknownOutcome: error?.unknownOutcome === true, typed: state.typed, trace };
  }
}
