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

/** A customer on these words is signalling this reason; narrow, because a hit stops the assistant. */
const SIGNALS: ReadonlyArray<[HandoverTrigger, RegExp]> = [
  ['person_ask', /(?:ابي|ابغي|ابغى|اريد|ودي|ممكن) (?:اكلم|اتكلم|اتحدث|موظف|مندوب|احد)|كلموني|اتصلوا علي|اتصل علي|تواصلوا معي|رقم (?:المبيعات|الموظف)|(?:speak|talk) (?:to|with) (?:a |an |your )?(?:person|human|agent|someone|sales)|call me|real person/],
  ['complaint', /شكوي|اشتكي|مو راضي|غير راضي|خدمه سيئه|تاخرتوا علي|\bcomplain|terrible service|unacceptable/],
  ['negotiation', /اخر سعر|تخفيض|تنزل(?:ون)? السعر|نتفاوض|تفاوض علي السعر|\bnegotiate|lower the price|best price/],
  ['reservation', /(?:ابي|ابغي|ابغى|اريد) احجز|كيف ادفع|عربون|رقم الحساب|\b(?:i want to|how do i|can i) (?:reserve|pay)\b|pay the deposit/],
  ['financing', /اهليه التمويل|(?:هل|كم).{0,20}(?:يوافق|يمولني|اهليتي).{0,20}(?:البنك|تمويل)|(?:bank|mortgage) approval|do i qualify/],
  ['on_site', /(?:انا|وصلت)(?: الحين)? (?:في|عند|الي) (?:المشروع|الموقع)|في الطريق لكم|جايكم الحين|\bi(?:'m| am) (?:here|at the (?:site|project)|on (?:the|my) way)/],
  ['multi_unit', /وحدتين|ثلاث وحدات|كذا وحده|عده وحدات|(?:two|several|multiple) units/],
];

const BROKER = /وسيط عقاري|سمسار|مسوق عقاري|مكتب عقار|معي عميل|عندي عميل|لدي عميل|عمولتي|عموله للوسيط|\breal estate (?:agent|broker)\b|\bbroker\b|\bmy client\b|broker commission/;

/** The reasons the customer's words signal, in the order the settings would act on them. */
export function readHandoverSignals(text: string): HandoverTrigger[] {
  const folded = foldForTopics(text);
  return SIGNALS.filter(([, re]) => re.test(folded)).map(([key]) => key);
}

export function looksLikeBroker(text: string): boolean {
  return BROKER.test(foldForTopics(text));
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
