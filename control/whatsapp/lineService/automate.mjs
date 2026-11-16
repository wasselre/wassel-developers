// Fully automatic Wassel-line setup: what the line service does on the phone and what it tells the company.
//
//   phone_ready → (enter number) → number_sent → waiting_for_code
//   code from the client's app → code_checking → (type code) → registered | pin_needed | wrong_code | code_expired
//   PIN from the client's app → code_checking → (type PIN) → registered | pin_needed (wrong PIN)
//   registered → (profile) → linking → (Linked devices + gateway pairing code) → checking_number
//   The company's gateway then reports WORKING and the company moves the order to live by itself.
//
// Whenever a step cannot finish, the order is handed to a Wassel person: the line service queue becomes
// `assisted` (so the company is told `code_entry: person` and the client's screen says a Wassel person will
// call), the step and screen are kept on the order for the operator, and the company gets `needs_help`.
import { runStep } from './runner.mjs';

export const MAX_WRONG_CODES = 3;
/** WhatsApp locks a number after repeated wrong two-step PINs, so the second wrong PIN goes to a person. */
export const MAX_WRONG_PINS = 2;

/** The reason the company stores and the client's screen reads: `automation:<step>:<why>`. */
export function helpReason(step, reason) {
  return `automation:${step}:${String(reason ?? 'failed').replace(/[^a-z0-9_]/gi, '_').slice(0, 60)}`;
}

/**
 * Give the order to a person. `saveHelp(order, help)` stores the hand-over on the control order (queue
 * `assisted`, the step, the screen, when) and `advanceOrder(order, state, detail)` posts the signed callback.
 */
export async function handOver({ order, step, result, saveHelp, advanceOrder, now = () => new Date() }) {
  const help = {
    step,
    reason: result?.reason ?? 'failed',
    screen: result?.screen ?? null,
    unknown_outcome: result?.unknownOutcome === true,
    at: now().toISOString(),
  };
  const assisted = { ...order, queue: 'assisted' };
  if (typeof saveHelp === 'function') await saveHelp(assisted, help);
  await advanceOrder(assisted, 'needs_help', { reason: helpReason(step, help.reason), help_step: step, help_screen: help.screen });
  return { status: 'needs_help', help };
}

async function stepOrHelp(context, step, input) {
  const result = await runStep(context.device, step, input, context.runOptions);
  if (result.status === 'needs_help') return { help: await handOver({ ...context, step, result }) };
  return { result };
}

/**
 * Pick an order up again after a Wassel person asked HQ to retry it automatically from where it stopped.
 * Steps before the code start over; the code and PIN steps ask the client again; later steps continue.
 */
export async function automateRetry(context, step) {
  const { order, advanceOrder } = context;
  if (step === 'enter_number') return automateNumber(context);
  // After three wrong codes or two wrong PINs the counts start again, here and in the company's order.
  const reset = context.retryReason === 'three_wrong_codes' || context.retryReason === 'wrong_pins';
  if (step === 'type_code' || step === 'resend_code') {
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

/** From a ready phone to WhatsApp waiting for the client's SMS code. */
export async function automateNumber(context) {
  const { order, advanceOrder } = context;
  const { help, result } = await stepOrHelp(context, 'enter_number', { phoneE164: order.phone_e164 });
  if (help) return help;
  if (result.outcome === 'banned') {
    await advanceOrder(order, 'number_banned', { reason: 'number_banned' });
    return { status: 'number_banned' };
  }
  await advanceOrder(order, 'number_sent', {});
  await advanceOrder(order, 'waiting_for_code', {});
  return { status: 'waiting_for_code' };
}

/** After WhatsApp accepted the code (or PIN): profile, Linked devices, the gateway's pairing code. */
export async function automateAfterRegistration(context) {
  const { order, advanceOrder, getPairingCode, profile } = context;
  await advanceOrder(order, 'registered', {});
  const profileStep = await stepOrHelp(context, 'set_profile', { businessName: profile?.businessName });
  if (profileStep.help) return profileStep.help;
  await advanceOrder(order, 'linking', {});
  const link = await stepOrHelp(context, 'link_device', { getPairingCode: () => getPairingCode(order) });
  if (link.help) return link.help;
  if (link.result.outcome === 'banned') {
    await advanceOrder(order, 'number_banned', { reason: 'number_banned' });
    return { status: 'number_banned' };
  }
  await advanceOrder(order, 'checking_number', {});
  return { status: 'checking_number' };
}

/**
 * The client typed a code or PIN in the Wassel app; the line service already told the company
 * `code_checking`. Type it on the phone and report what WhatsApp did. The secret lives only in this call.
 */
export async function automateSecret(context, action, secret) {
  const { order, advanceOrder, wrongCodes = 0 } = context;
  if (action !== 'code' && action !== 'pin') throw new Error('Unknown secret action');
  const step = action === 'code' ? 'type_code' : 'type_pin';
  const { help, result } = await stepOrHelp(context, step, action === 'code' ? { code: secret } : { pin: secret });
  if (help) return help;
  switch (result.outcome) {
    case 'registered':
      return automateAfterRegistration(context);
    case 'pin_needed':
      await advanceOrder(order, 'pin_needed', {});
      return { status: 'pin_needed' };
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
      await advanceOrder(order, 'code_expired', { reason: 'code_expired' });
      const resend = await stepOrHelp(context, 'resend_code', {});
      if (resend.help) return resend.help;
      await advanceOrder(order, 'waiting_for_code', {});
      return { status: 'waiting_for_code', resent: true };
    }
    case 'banned':
      await advanceOrder(order, 'number_banned', { reason: 'number_banned' });
      return { status: 'number_banned' };
    default:
      return handOver({ ...context, step, result: { reason: `unexpected_outcome_${result.outcome}` } });
  }
}
