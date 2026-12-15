/**
 * Reading what people say (docs/marketing/engagement.md "Opinion analysis"): each comment or message gets an opinion
 * (positive, neutral, negative), its topics from a fixed list, whether it shows buying interest, and whether it asks
 * something. A period's summary is written from those readings. The prompts name no company: the words come from the
 * company's own followers, and the model is told to read, never to invent.
 */
import { z } from 'zod';

export const TOPICS = ['price', 'payment', 'location', 'design', 'quality', 'delivery', 'availability', 'service', 'trust', 'other'] as const;

export const ReadingsSchema = z.object({
  readings: z.array(z.object({
    id: z.string(),
    sentiment: z.enum(['positive', 'neutral', 'negative']),
    topics: z.array(z.enum(TOPICS)),
    buying_signal: z.boolean(),
    is_question: z.boolean(),
  })),
});
export type Readings = z.infer<typeof ReadingsSchema>;

export const READ_SYSTEM = `You read comments and private messages that people left on a real-estate company's social media accounts in Saudi Arabia. They are mostly in Arabic (often Saudi dialect), sometimes English.

For each item, decide:
- sentiment: "positive" (praise, excitement, approval), "negative" (complaint, doubt, anger, mockery, a bad experience), or "neutral" (a plain question, a tag of a friend, an emoji with no clear feeling, anything unclear). Sarcasm counts as what it means, not what it says. A question about price is neutral unless it complains.
- topics: zero or more of: price (the price itself, too high or fair), payment (instalments, down payment, bank financing, payment plans), location (the area, distance, access, services nearby), design (layout, sizes, rooms, look), quality (build, finishing, materials, defects), delivery (handover dates, delays, construction progress), availability (units left, sold out, which types are available), service (the company's replies, sales staff, responsiveness, after-sales), trust (the developer's reputation, licences, whether it is real), other (anything else). Use only these words.
- buying_signal: true only when the person shows they may buy or rent: asks for the price of a unit, asks what is available, asks to visit or be called, asks how to book, or leaves a phone number. Praise alone is not a buying signal.
- is_question: true when the item asks the company something that deserves an answer.

Read only what is written. Do not guess beyond it. Return one reading for every id you were given, with the same id.`;

export const DigestSchema = z.object({
  summary_ar: z.string(),
  summary_en: z.string(),
  points: z.array(z.object({
    topic: z.enum(TOPICS),
    sentiment: z.enum(['positive', 'neutral', 'negative', 'mixed']),
    ar: z.string(),
    en: z.string(),
  })),
});
export type Digest = z.infer<typeof DigestSchema>;

export const DIGEST_SYSTEM = `You write a short report for a real-estate company's marketing team on what people said on its social media accounts in a period. You are given counts and a sample of the comments and messages, each with its reading.

Write two separate texts, each written natively in its own language, not translated from the other:
- summary_ar: three to five sentences of clear, natural Modern Standard Arabic as a Saudi marketing manager would write it. Plain words, no slogans, no exaggeration.
- summary_en: the same report in plain English.

Then give up to six points: each a topic from the list (price, payment, location, design, quality, delivery, availability, service, trust, other), the overall feeling on it, and one sentence in Arabic (ar) and one in English (en) saying what people said, ideally with what they asked for. Lead with what needs action (repeated complaints, unanswered questions, buying interest).

Report only what the sample and counts show. Give numbers as given. Never invent a number or a cause. If the sample is small, say so.

The report is read by the whole team, so it speaks about people only in general. Never quote anyone word for word, and never name, describe or point to a single person (no names, handles, numbers, emails or details that tell who wrote it). Say what people said in your own words.`;

/**
 * Takes out what tells who wrote a comment before it goes to the model: emails, handles and Saudi mobile numbers (in
 * Latin, Arabic-Indic or Persian digits, as the phone hint reads them, never the tail of a longer number), Saudi
 * landlines, international numbers (+ or 00), and as a fallback any unbroken run of 10 or more digits.
 * Prices, dates and unit numbers stay, so the summary can still speak of them.
 */
export function scrub(text: string): string {
  const latin = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  return latin
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/@[\p{L}\p{N}_.]{2,}/gu, '[handle]')
    .replace(/(?:\+|00)[1-9][0-9]{0,2}(?:[ -]?[0-9]){7,}/g, '[number]')
    .replace(/(?<![0-9])(?:\+?966[ -]?|00966[ -]?|0)?5[0-9][ -]?[0-9]{3}[ -]?[0-9]{4}(?![0-9])/g, '[number]')
    .replace(/(?<![0-9])01[1-7][ -]?[0-9]{3}[ -]?[0-9]{4}(?![0-9])/g, '[number]')
    .replace(/[0-9]{10,}/g, '[number]');
}

export interface DigestInput {
  from: string; to: string;
  total: number; read: number; unread: number;
  sentiment: { positive: number; neutral: number; negative: number };
  topics: { topic: string; total: number; positive: number; neutral: number; negative: number }[];
  questions: number; buying: number;
  sample: { body: string; sentiment: string | null; topics: string[]; platform: string }[];
}

export function digestPrompt(input: DigestInput): string {
  const lines = input.sample.slice(0, 80).map((s, i) => `${i + 1}. [${s.platform}] [${s.sentiment ?? 'unread'}] [${s.topics.join(', ') || '-'}] ${scrub(s.body.replace(/\s+/g, ' ')).slice(0, 400)}`);
  return [
    `Period: ${input.from} to ${input.to}.`,
    `Comments and messages: ${input.total} (read ${input.read}, not read yet ${input.unread}).`,
    `Of those read: positive ${input.sentiment.positive}, neutral ${input.sentiment.neutral}, negative ${input.sentiment.negative}.`,
    `Questions: ${input.questions}. Showing buying interest: ${input.buying}.`,
    `By topic: ${input.topics.map((t) => `${t.topic} ${t.total} (+${t.positive} / =${t.neutral} / -${t.negative})`).join('; ') || 'none'}.`,
    '',
    'Sample:',
    ...lines,
  ].join('\n');
}

export function readPrompt(items: { id: string; body: string; platform: string; kind: string; post?: string; project?: string | null }[]): string {
  return items.map((i) => JSON.stringify({ id: i.id, platform: i.platform, kind: i.kind, project: i.project ?? undefined,
    post: i.post ? i.post.slice(0, 200) : undefined, text: i.body.slice(0, 1500) })).join('\n');
}

/** Keeps only readings for ids that were asked about, once each. */
export function keepAsked(readings: Readings['readings'], asked: Set<string>): Readings['readings'] {
  const seen = new Set<string>();
  return readings.filter((r) => asked.has(r.id) && !seen.has(r.id) && seen.add(r.id));
}

/** The model answered (and the call was paid for), but the answer cannot be used: refused, cut off or unreadable. */
export class AnsweredUnusable extends Error {
  constructor(message: string) { super(message); this.name = 'AnsweredUnusable'; }
}

/**
 * Whether a read counts toward the timer's 3 tries: only the timer's own calls, and only when the model answered
 * (`err` null: answered, items left unread; or an unusable answer). A call that got no answer only delays.
 */
export function countsAsTry(timer: boolean, err: unknown): boolean {
  return timer && (err === null || err instanceof AnsweredUnusable);
}
