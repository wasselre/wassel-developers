// Fully automatic Wassel-line setup: what the line service does on the phone and what it tells the company.
//
//   phone_ready → (enter number) → number_sent → waiting_for_code
//   code from the client's app → code_checking → (type code) → registered | pin_needed | wrong_code | code_expired
//   PIN from the client's app → code_checking → (type PIN) → registered | pin_needed (wrong PIN)
//   registered → (profile) → linking → (Linked devices + gateway pairing code) → checking_number → live
//   The company's gateway reports WORKING and the company moves the order to live by itself, often before the robot
//   says checking_number. "Already live" is success: Control's own order row is then set to live too (markLive).
//
// Whenever a step cannot finish, the order is handed to a Wassel person: the line service queue becomes
// `assisted` (so the company is told `code_entry: person` and the client's screen says a Wassel person will
// call), the step and screen are kept on the order for the operator, and the company gets `needs_help`.
import { runStep } from './runner.mjs';
import { failureWord } from './failure.mjs';

export const MAX_WRONG_CODES = 3;
/** WhatsApp locks a number after repeated wrong two-step PINs, so the second wrong PIN goes to a person. */
export const MAX_WRONG_PINS = 2;
/** An expired code is sent again once; a second expiry goes to a person (no rapid re-requests). */
export const MAX_RESENDS = 1;
/** Hand-over reasons a robot never retries by itself (HQ's "retry automatically" is refused for them). */
export const NEVER_RETRY = new Set(['whatsapp_login_blocked']);

/** The reason the company stores and the client's screen reads: `automation:<step>:<why>`. */
export function helpReason(step, reason) {
  return `automation:${step}:${String(reason ?? 'failed').replace(/[^a-z0-9_]/gi, '_').slice(0, 60)}`;
}

/**
 * Give the order to a person. `saveHelp(order, help)` stores the hand-over on the control order (queue
 * `assisted`, the step, the screen, when) and `advanceOrder(order, state, detail)` posts the signed callback.
 */
export async function handOver({ order, step, result, saveHelp, advanceOrder, stillWanted = null, now = () => new Date() }) {
  // Nobody is called for an order that was cancelled, or that another run works on.
  const moved = typeof stillWanted === 'function' ? await stillWanted(order, { ask: true }) : null;
  if (moved) return { status: moved };
  const help = {
    step,
    reason: result?.reason ?? 'failed',
    screen: result?.screen ?? null,
    unknown_outcome: result?.unknownOutcome === true,
    // An error nobody expected: its kind and its masked words (failure.mjs), for the person and for us.
    ...(result?.error ? { error: result.error, error_text: result.error_text ?? null } : {}),
    at: now().toISOString(),
  };
  const assisted = { ...order, queue: 'assisted' };
  if (typeof saveHelp === 'function') await saveHelp(assisted, help);
  await advanceOrder(assisted, 'needs_help', { reason: helpReason(step, help.reason), help_step: step, help_screen: help.screen });
  return { status: 'needs_help', help };
}

/** Steps a later run can pick up where they stopped when the run's time was up: what was asked or typed is on the order. */
const RESUMABLE = new Set(['enter_number', 'resend_code', 'set_profile', 'link_device']);

/** May a later run go on from here? After a code, PIN or pairing code was typed it only looks, and types nothing again. */
function canResume(step, result) {
  if (result.reason === 'time_budget') return RESUMABLE.has(step) || result.typed === true;
  // The way to the phone was down: the same as no time left. What was asked or typed is on the order and is not repeated.
  if (result.down === true) return RESUMABLE.has(step) || result.typed === true;
  // The gateway session is still starting: a later run asks again (no pairing code was typed).
  return step === 'link_device' && result.reason === 'pairing_code_unavailable';
}

/** The exit log may take at most this long (two DuoPlus reads); the run's steps must not wait for it. */
export const EXIT_LOG_MS = 5_000;
const exitLogged = new WeakSet();

/**
 * Log the phone's proxy exit (IP, city, region only) once per run, before its first step, with a short time limit.
 * Never stops or slows a step beyond EXIT_LOG_MS.
 */
async function logExit(context, step) {
  if (typeof context.logExit !== 'function' || exitLogged.has(context)) return;
  exitLogged.add(context);
  let timer;
  try {
    await Promise.race([
      context.logExit(context.order, step),
      new Promise((resolve) => { timer = setTimeout(resolve, EXIT_LOG_MS); }),
    ]);
  } catch { /* a log line only */ } finally { clearTimeout(timer); }
}

/** A new code was accepted (or a person asked for a retry): the client may again ask for MAX_RESENDS new codes. */
async function resetResends(context) {
  if (!(Number(context.order?.automation?.resends ?? 0) > 0) || typeof context.saveResends !== 'function') return;
  try { await context.saveResends(context.order, 0); } catch { /* the count only */ }
}

async function stepOrHelp(context, step, input, extra = null) {
  await logExit(context, step);
  // The screen helper of each step counts this order's model calls (handler.mjs screenHelperOptions).
  // The company's name is masked on every step (screenHelper.mjs), not only on the profile step where it is typed.
  const base = context.runOptions?.makeScreenHelper
    ? {
      ...context.runOptions,
      makeScreenHelper: () => context.runOptions.makeScreenHelper(context.order),
      held: [context.profile?.businessName].filter(Boolean),
    }
    : context.runOptions;
  // The company's call fallback (off by default) only changes how the verification sheet is answered.
  const withCall = context.callFallback === true ? { ...(base ?? {}), callFallback: true } : base;
  const wanted = typeof context.stillWanted === 'function' ? { stillWanted: (how) => context.stillWanted(context.order, how) } : null;
  const options = extra || wanted ? { ...(withCall ?? {}), ...extra, ...wanted } : withCall;
  const result = await runStep(context.device, step, input, options);
  // The order moved on without this run: nothing more to do on the phone, nobody to call.
  if (['superseded', 'cancelled'].includes(result.outcome)) return { help: { status: result.outcome } };
  if (result.status === 'needs_help') {
    const moved = wanted ? await wanted.stillWanted() : null;
    if (moved) return { help: { status: moved } };
    // The gateway may have linked although the phone did not show it (the pairing code is then refused as "already
    // linked"): the company's own "live" is the proof, so no person is called.
    if (step === 'link_device' && typeof context.companyState === 'function' && await context.companyState(context.order).catch(() => null) === 'live') {
      if (typeof context.markLive === 'function') await context.markLive(context.order);
      return { help: { status: 'live' } };
    }
    const again = canResume(step, result) && typeof context.saveResume === 'function' ? await context.saveResume(context.order, step, result.reason) : null;
    if (again) return { help: again };
    return { help: await handOver({ ...context, step, result }) };
  }
  return { result };
}

/**
 * Pick an order up again after a Wassel person asked HQ to retry it automatically from where it stopped.
 * Steps before the code start over; the code and PIN steps ask the client again; later steps continue.
 */
export async function automateRetry(context, step) {
  const { order, advanceOrder } = context;
  // WhatsApp blocked this number's login: trying again is what got it blocked.
  if (NEVER_RETRY.has(order.automation?.help?.reason)) {
    return handOver({ ...context, step: step ?? 'retry', result: { reason: 'retry_not_possible', screen: order.automation?.help?.screen ?? null } });
  }
  // A person asked for this retry and may have touched the phone: an earlier request no longer vouches for the number.
  if (step === 'enter_number') return automateNumber({ ...context, personTouched: true });
  // After three wrong codes or two wrong PINs the counts start again, here and in the company's order.
  const reset = context.retryReason === 'three_wrong_codes' || context.retryReason === 'wrong_pins';
  if (step === 'type_code' || step === 'resend_code') {
    await resetResends(context);
    await advanceOrder(order, 'waiting_for_code', reset ? { reset_attempts: true } : {});
    return { status: 'waiting_for_code' };
  }
  if (step === 'type_pin') {
    await advanceOrder(order, 'pin_needed', reset ? { reset_attempts: true } : {});
    return { status: 'pin_needed' };
  }
  if (step === 'set_profile' || step === 'link_device') return automateAfterRegistration(context);
  return handOver({ ...context, step: step ?? 'retry', result: { reason: 'retry_not_possible' } });
}

/**
 * What the number and resend steps must know and keep about WhatsApp's own requests: what this order already asked for
 * (kept on the order before the tap), and WhatsApp's wait. `mark(order, patch)` writes to the order's automation note.
 * `resend`: the one new SMS after an expired code has a note of its own (resend_requested), beside the first SMS's.
 */
function requestInput(context, { resend = false } = {}) {
  const note = context.order.automation ?? {};
  const mark = async (patch) => { if (typeof context.mark === 'function') await context.mark(context.order, patch); };
  const now = () => new Date().toISOString();
  const [sms, smsAt] = resend ? ['resend_requested', 'resend_requested_at'] : ['sms_requested', 'sms_requested_at'];
  return {
    smsRequested: note[sms] ?? null,
    voiceRequested: typeof note.voice_requested_at === 'string',
    // Answers how to take the note back: the run's time was up before the tap was sent.
    beforeRequest: async (kind) => {
      const kept = context.order.automation ?? {};
      const before = kind === 'voice' ? { voice_requested_at: kept.voice_requested_at ?? null, ...(resend ? { [sms]: kept[sms] ?? null } : {}) } : { [sms]: kept[sms] ?? null, [smsAt]: kept[smsAt] ?? null };
      await mark(kind === 'voice' ? { voice_requested_at: now(), ...(resend ? { [sms]: kind } : {}) } : { [sms]: kind, [smsAt]: now() });
      return () => mark(before);
    },
    onLimit: (wait) => mark({
      limited_at: now(),
      ...(wait ? { wait_until: new Date(Date.now() + (wait.hours * 60 + wait.minutes) * 60_000).toISOString() } : {}),
    }),
  };
}

/**
 * The one second press or typing after a lost answer (runner.mjs SECOND_AFTER_MS): kept on the order before it is done,
 * per kind, across runs. Answers how to take it back, or null when it was done before or cannot be kept.
 */
function secondInput(context) {
  return {
    beforeSecond: async (kind) => {
      const before = context.order.automation?.second_press ?? {};
      if (before[kind] || typeof context.mark !== 'function') return null;
      await context.mark(context.order, { second_press: { ...before, [kind]: new Date().toISOString() } });
      return () => context.mark(context.order, { second_press: before });
    },
  };
}

/**
 * WhatsApp's own check showed exactly this order's number on this phone (kept on the order, so a later run goes on from
 * the next screen instead of starting over); taken back when a number is typed again. Another number or phone does not count.
 */
function numberInput(context) {
  const { order } = context;
  const kept = order.automation?.number_confirmed ?? null;
  return {
    numberConfirmed: kept !== null && kept.number === order.phone_e164 && kept.phone === (order.phone ?? null),
    ...(context.personTouched === true ? { askedBeforeCounts: false } : {}),
    confirmNumber: async (yes) => {
      if (typeof context.mark === 'function') await context.mark(order, { number_confirmed: yes ? { at: new Date().toISOString(), number: order.phone_e164, phone: order.phone ?? null } : null });
    },
  };
}

/** Keeps on the order that a secret is about to be typed (never the secret). Answers how to take that back. */
function secretInput(context, kinds) {
  const note = context.order.automation ?? {};
  const mark = async (patch) => { if (typeof context.mark === 'function') await context.mark(context.order, patch); };
  const at = () => new Date().toISOString();
  return {
    ...(kinds === 'pairing' ? { typedBefore: typeof note.pairing_typed_at === 'string' } : {}),
    beforeSecret: async (kind, detail = {}) => {
      if (kind === 'pairing') { await mark({ pairing_typed_at: at() }); return () => mark({ pairing_typed_at: null }); }
      await mark({ typed: { kind, at: at(), ...detail } });
      return () => mark({ typed: null });
    },
  };
}

/**
 * Go on with an order whose last run ran out of time, from the step it was in (index.mjs runResumes). Nothing that was
 * asked of WhatsApp or typed is repeated: the order's own notes say what already happened.
 */
export async function automateResume(context, step) {
  if (step === 'enter_number') return automateNumber({ ...context, personTouched: true });
  if (step === 'type_code' || step === 'type_pin') return automateSecret(context, step === 'type_code' ? 'code' : 'pin', null);
  // Still waiting for the first code: it was the voice-call run (an expired code has its own state). Never a second SMS.
  if (step === 'resend_code') return context.order.state === 'waiting_for_code' ? automateNoCode(context) : automateResend(context);
  if (step === 'set_profile' || step === 'link_device') return automateAfterRegistration(context);
  return handOver({ ...context, step: step ?? 'resume', result: { reason: 'resume_not_possible' } });
}

/** From a ready phone to WhatsApp waiting for the client's SMS code. */
export async function automateNumber(context) {
  const { order, advanceOrder } = context;
  const { help, result } = await stepOrHelp(context, 'enter_number', {
    phoneE164: order.phone_e164, ...requestInput(context), ...secondInput(context), ...numberInput(context),
    ...(typeof context.clearLeftOver === 'function' ? { clearApp: () => context.clearLeftOver(context.order, context.device) } : {}),
  });
  if (help) return help;
  if (result.outcome === 'banned') {
    await advanceOrder(order, 'number_banned', { reason: 'number_banned' });
    return { status: 'number_banned' };
  }
  if (order.state !== 'number_sent') await advanceOrder(order, 'number_sent', {});
  await advanceOrder(order, 'waiting_for_code', {});
  return { status: 'waiting_for_code' };
}

/**
 * No SMS code came (the `nocode` timer; only with the company's call fallback on). Open "Didn't receive code?" and ask
 * for the code by one voice call; the client types it in the Wassel app as before. A refusal goes to a person.
 */
export async function automateNoCode(context) {
  const { order, advanceOrder } = context;
  if (context.callFallback !== true) return { status: 'waiting_for_code', skipped: 'call_fallback_off' };
  const resend = await stepOrHelp(context, 'resend_code', requestInput(context), { preferCall: true });
  if (resend.help) return resend.help;
  // The customer typed a code while the call was asked for: the company already left `waiting_for_code`.
  const moved = typeof context.stillWanted === 'function' ? await context.stillWanted(order) : null;
  if (moved) return { status: moved, voiceCall: true };
  await advanceOrder(order, 'waiting_for_code', { reason: 'voice_call' });
  return { status: 'waiting_for_code', voiceCall: true };
}

/** After WhatsApp accepted the code (or PIN): profile, Linked devices, the gateway's pairing code. */
export async function automateAfterRegistration(context) {
  const { order, advanceOrder, getPairingCode, profile } = context;
  // A resumed run does not say again what the company already knows (it refuses a step back), and an order that reached
  // `linking` has its profile.
  if (order.state !== 'linking') {
    if (order.state !== 'registered') await advanceOrder(order, 'registered', {});
    const profileStep = await stepOrHelp(context, 'set_profile', { phoneE164: order.phone_e164, businessName: profile?.businessName });
    if (profileStep.help) return profileStep.help;
    await advanceOrder(order, 'linking', {});
  }
  const link = await stepOrHelp(context, 'link_device', { phoneE164: order.phone_e164, getPairingCode: () => getPairingCode(order), ...secretInput(context, 'pairing'), ...secondInput(context) });
  if (link.help) return link.help;
  if (link.result.outcome === 'banned') {
    await advanceOrder(order, 'number_banned', { reason: 'number_banned' });
    return { status: 'number_banned' };
  }
  return finishLinked(context);
}

/** The company's order state from a callback answer, when it gave one. */
function companyStateOf(answer) {
  const state = answer?.companyState ?? answer?.order?.state;
  return typeof state === 'string' ? state : null;
}

/**
 * The line is linked. Tell the company checking_number; it moves the order to live by itself once the gateway reports
 * WORKING, sometimes before this call, so an answer that the order is live, or a refusal followed by a read that says
 * live, is success. Then Control's own order is set to live (`markLive`). If the company is not live yet, the
 * `live` timer job (syncLiveOrders) finishes it later.
 */
export async function finishLinked(context) {
  const { order, advanceOrder } = context;
  let state = null;
  try {
    state = companyStateOf(await advanceOrder(order, 'checking_number', {}));
  } catch (error) {
    state = typeof context.companyState === 'function' ? await context.companyState(order).catch(() => null) : null;
    if (state !== 'live') throw error;
  }
  if (state !== 'live' && typeof context.companyState === 'function') {
    const tries = Number.isSafeInteger(context.liveChecks) ? context.liveChecks : 3;
    for (let check = 1; check <= tries && !['live', 'cancelled', 'number_banned'].includes(state); check += 1) {
      // The line is linked: no time left to wait for "live" is not a failure. The company gets there by itself, and the
      // timers close Control's row (20 Dec 2026: such an order went to a person as "automation_error").
      try { if (typeof context.device?.wait === 'function') await context.device.wait(context.liveCheckMs ?? 10_000); } catch (error) {
        if (failureWord(error) !== 'time_budget') throw error;
        break;
      }
      state = await context.companyState(order).catch(() => null);
    }
  }
  if (state === 'live') {
    if (typeof context.markLive === 'function') await context.markLive(order);
    return { status: 'live' };
  }
  // Cancelled while the robot waited for "live": Control's row is closed now, not when the message arrives.
  if (['cancelled', 'number_banned'].includes(state) && typeof context.stillWanted === 'function') {
    const moved = await context.stillWanted(order, { ask: true });
    if (moved) return { status: moved };
  }
  return { status: 'checking_number' };
}

/** Ask WhatsApp for a new code after the first one expired, then ask the client for it. */
async function automateResend(context) {
  const resend = await stepOrHelp(context, 'resend_code', requestInput(context, { resend: true }));
  if (resend.help) return resend.help;
  await context.advanceOrder(context.order, 'waiting_for_code', {});
  return { status: 'waiting_for_code', resent: true };
}

/**
 * The client typed a code or PIN in the Wassel app; the line service already told the company
 * `code_checking`. Type it on the phone and report what WhatsApp did. The secret lives only in this call. `secret` null:
 * an earlier run typed it and ran out of time; this one only reads what WhatsApp did.
 */
export async function automateSecret(context, action, secret) {
  const { order, advanceOrder, wrongCodes = 0 } = context;
  if (action !== 'code' && action !== 'pin') throw new Error('Unknown secret action');
  const step = action === 'code' ? 'type_code' : 'type_pin';
  const before = secret === null ? { typedBefore: true, codeScreen: order.automation?.typed?.screen ?? null } : {};
  if (secret !== null && typeof context.mark === 'function') await context.mark(order, { typed: null, resume: null });
  const { help, result } = await stepOrHelp(context, step, { ...(action === 'code' ? { code: secret } : { pin: secret }), ...secretInput(context), onLimit: requestInput(context).onLimit, ...(action === 'code' ? secondInput(context) : {}), ...before });
  if (help) return help;
  if (['registered', 'pin_needed', 'second_code'].includes(result.outcome)) await resetResends(context);
  switch (result.outcome) {
    case 'registered':
      return automateAfterRegistration(context);
    case 'pin_needed':
      await advanceOrder(order, 'pin_needed', {});
      return { status: 'pin_needed' };
    case 'second_code':
      // WhatsApp took the code (or PIN) and asks for another one: the client's screen asks again.
      await advanceOrder(order, 'waiting_for_code', { reason: 'second_code' });
      return { status: 'waiting_for_code', secondCode: true };
    case 'wrong_pin': {
      const count = (context.wrongPins ?? 0) + 1;
      if (typeof context.saveWrongPins === 'function') await context.saveWrongPins(order, count);
      if (count >= MAX_WRONG_PINS) return handOver({ ...context, step, result: { reason: 'wrong_pins', screen: 'pin_entry' } });
      await advanceOrder(order, 'pin_needed', { reason: 'wrong_pin', pin_attempt: count });
      return { status: 'pin_needed', wrongPin: true, wrongPins: count };
    }
    case 'wrong_code': {
      const count = wrongCodes + 1;
      if (typeof context.saveWrongCodes === 'function') await context.saveWrongCodes(order, count);
      // The third wrong code goes straight to a person (the company would turn a third wrong_code into
      // needs_help by itself, and needs_help → needs_help is not a transition).
      if (count >= MAX_WRONG_CODES) return handOver({ ...context, step, result: { reason: 'three_wrong_codes', screen: 'code_entry' } });
      await advanceOrder(order, 'wrong_code', { reason: 'wrong_code' });
      await advanceOrder(order, 'waiting_for_code', {});
      return { status: 'waiting_for_code', wrongCodes: count };
    }
    case 'code_expired': {
      const resends = Number(order.automation?.resends ?? 0) || 0;
      if (resends >= MAX_RESENDS) return handOver({ ...context, step, result: { reason: 'code_expired_again', screen: 'code_entry' } });
      if (typeof context.saveResends === 'function') await context.saveResends(order, resends + 1);
      // A new resend starts: what an earlier one asked for does not count for it.
      if (typeof context.mark === 'function') await context.mark(order, { resend_requested: null, resend_requested_at: null });
      await advanceOrder(order, 'code_expired', { reason: 'code_expired' });
      return automateResend(context);
    }
    case 'banned':
      await advanceOrder(order, 'number_banned', { reason: 'number_banned' });
      return { status: 'number_banned' };
    default:
      return handOver({ ...context, step, result: { reason: `unexpected_outcome_${result.outcome}` } });
  }
}
