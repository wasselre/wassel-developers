/**
 * When a person takes over. Pure: no IO, and no clock unless defaulted.
 *
 * The model reads, this file decides. A reason counts only when the customer's own words
 * back it, the manager's settings decide which reasons hand over, and the order below is
 * the only way to a person:
 *
 *   1. a quote that is not the customer's own words contributes nothing
 *   2. high_budget comes from the stated budget against the manager's line, never from a reading
 *   3. shortly after a person gave the chat back, only a person request, a complaint or a
 *      customer on site hands over again
 *   4. a reason the manager ticked hands over; any other reason stays with the assistant
 *
 * person_ask and complaint are always ticked: readAssistantSettings keeps them on, so a
 * customer who asks for a person always reaches one.
 */
import { foldForTopics, type AssistantSettings, type HandoverTrigger } from '../../../src/lib/whatsappAgent/settings.js';
import { DEFAULT_ASSISTANT_RULES, handoverSignalsBy, looksLikeBrokerBy, type AssistantRules } from '../../../src/lib/whatsappAgent/rules.js';

/** The reasons the customer's words signal, in the order the settings would act on them; built-in words plus the company's. */
export function readHandoverSignals(text: string, rules: AssistantRules = DEFAULT_ASSISTANT_RULES): HandoverTrigger[] {
  return handoverSignalsBy(rules, text);
}

/** An outside broker, by the built-in words and the company's own; never when the company switched detection off. */
export function looksLikeBroker(text: string, rules: AssistantRules = DEFAULT_ASSISTANT_RULES): boolean {
  return looksLikeBrokerBy(rules, text);
}

/** The customer really said it. Whitespace and spelling are folded; an empty quote says nothing. */
export function customerSaidIt(quote: string | null | undefined, customerMessages: readonly string[]): boolean {
  const wanted = foldForTopics(quote ?? '');
  return wanted.length > 0 && customerMessages.some((m) => foldForTopics(m).includes(wanted));
}

const RETURN_WINDOW_MS = 72 * 3600 * 1000;
const RETURN_EXEMPT: readonly HandoverTrigger[] = ['person_ask', 'complaint', 'on_site'];

export interface HandoverDecision {
  handOver: boolean;
  trigger: HandoverTrigger | null;
  /** Why not, for the turn's record. */
  held: 'unverified_quote' | 'returned_recently' | 'not_ticked' | 'nothing' | null;
}

export function decideHandover(input: {
  /** What was read, with the quote that backs it. */
  reading: { trigger: HandoverTrigger | null; quote: string | null };
  settings: AssistantSettings;
  customerMessages: readonly string[];
  /** The largest budget the customer has stated. */
  budget?: number | null;
  /** When a person last gave this chat back. */
  resumedAt?: string | null;
  now?: Date;
}): HandoverDecision {
  const { reading, settings } = input;
  const ticked = (t: HandoverTrigger) => settings.handover.triggers.includes(t);
  const line = settings.handover.budget_line;
  const highBudget = ticked('high_budget') && line > 0 && typeof input.budget === 'number' && input.budget >= line;
  const verified = reading.trigger !== null && customerSaidIt(reading.quote, input.customerMessages);
  const trigger = verified ? reading.trigger : highBudget ? 'high_budget' : null;
  if (!trigger) return { handOver: false, trigger: null, held: reading.trigger ? 'unverified_quote' : 'nothing' };
  if (input.resumedAt && !RETURN_EXEMPT.includes(trigger)) {
    const since = (input.now ?? new Date()).getTime() - Date.parse(input.resumedAt);
    if (Number.isFinite(since) && since < RETURN_WINDOW_MS) return { handOver: false, trigger, held: 'returned_recently' };
  }
  return ticked(trigger) ? { handOver: true, trigger, held: null } : { handOver: false, trigger, held: 'not_ticked' };
}
