/**
 * The rules the WhatsApp assistant applies before the AI, per company (Settings → WhatsApp →
 * «مساعد واتساب», card «قواعد قبل الذكاء الاصطناعي»). Pure, so the turn (api/_lib/appAgent/brain.ts),
 * the settings screen's local "try it" panel and the tests read one copy.
 *
 * What a company can change, and what it cannot:
 * - Opt-out words: it can add, never remove the built-in ones, so the list is never empty.
 *   The database refuses the same (constraint app_wa_agent_rules_opt_out_kept).
 * - The bare greeting: on or off, its words, and its reply (empty: the opening line).
 * - Brokers, hand-over signals and refused topics: the built-in wording always applies; a
 *   company adds its own words. Which signals hand over and which topics are refused stay in
 *   the assistant's settings (settings.ts), as before.
 * - The fixed lines (hand-over, refusal, broker): empty means today's wording.
 * - The waiting time before a reply and the visit time zone.
 *
 * Every default here is today's behaviour, so nothing changes until someone edits a rule.
 * Added words are matched as written (folded for spelling), never as patterns, and they never
 * reach a prompt: they only decide which fixed path a message takes.
 */
import type { PublicCompanyProfile } from '../companyProfile/format';
import {
  brokerDeclineLine, foldForTopics, handoverLine, refusalLine, openingLine, openingLineProblem, assistantName, REFUSED_TOPICS,
  type AssistantSettings, type BrokerPolicy, type Language, type RefusedTopic,
} from './settings.js';
import { companyNameForText } from '../companyProfile/format.js';
import { BUILT_IN_GREETINGS, EXTRA_OPT_OUT_EXACT, EXTRA_OPT_OUT_PHRASES, EXTRA_PERSON_ASK, bareWord, isExtraOptOutWord, isOnlyGreeting, isOptBackWord, isStopConfirmation } from './builtInWords.js';
import { whatsappAgent as agentConfig } from '../../../config/runtimeBindings.js';

/** The signals code reads from the customer's words. visit and high_budget come from the turn, not from words. */
export const SIGNAL_TRIGGERS = ['person_ask', 'complaint', 'negotiation', 'reservation', 'financing', 'on_site', 'multi_unit'] as const;
export type SignalTrigger = (typeof SIGNAL_TRIGGERS)[number];

/** A customer on these words is signalling this reason; narrow, because a hit stops the assistant. Matched on folded text. */
export const BUILT_IN_SIGNALS: ReadonlyArray<[SignalTrigger, RegExp]> = [
  ['person_ask', /(?:ابي|ابغي|ابغى|اريد|ودي|ممكن) (?:اكلم|اتكلم|اتحدث|موظف|مندوب|احد)|كلموني|اتصلوا علي|اتصل علي|تواصلوا معي|رقم (?:المبيعات|الموظف)|(?:speak|talk) (?:to|with) (?:a |an |your )?(?:person|human|agent|someone|sales)|call me|real person/],
  ['complaint', /شكوي|اشتكي|مو راضي|غير راضي|خدمه سيئه|تاخرتوا علي|\bcomplain|terrible service|unacceptable/],
  ['negotiation', /اخر سعر|تخفيض|تنزل(?:ون)? السعر|نتفاوض|تفاوض علي السعر|\bnegotiate|lower the price|best price/],
  ['reservation', /(?:ابي|ابغي|ابغى|اريد) احجز|كيف ادفع|عربون|رقم الحساب|\b(?:i want to|i(?: would|'d) like to|how do i|can i) (?:reserve|pay)\b|pay the deposit/],
  ['financing', /اهليه التمويل|(?:هل|كم).{0,20}(?:يوافق|يمولني|اهليتي).{0,20}(?:البنك|تمويل)|(?:bank|mortgage) approval|do i qualify/],
  ['on_site', /(?:انا|وصلت)(?: الحين)? (?:في|عند|الي) (?:المشروع|الموقع)|في الطريق لكم|جايكم الحين|\bi(?:'m| am) (?:here|at the (?:site|project)|on (?:the|my) way)/],
  ['multi_unit', /وحدتين|ثلاث وحدات|كذا وحده|عده وحدات|(?:two|several|multiple) units/],
];

/**
 * A call asked for at a time («ممكن أحد يتصل علي الساعة ٨ الليلة؟», "call me tomorrow at 5"): the assistant books it
 * (callback_request) and stays with the chat, instead of the person_ask hand-over (scenario lab, 10 Dec). Only a
 * customer who wants a person or no bot («ابي موظف», "a real person") still hands over. Matched on folded text.
 */
const CALL_ASK = /اتصل|اتصال|يتصل|تتصل|تتصلون|يكلمني|تكلمني|كلمني|كلموني|\bcall\b|\bring me\b|\bphone me\b/;
const CALL_TIME = /الساعه|ساعه [0-9٠-٩]|[0-9٠-٩]{1,2}(?:[:.][0-9٠-٩]{2})? ?(?:الصبح|الصباح|الظهر|العصر|المغرب|العشا|الليل|مساء|صباحا|(?:ص|م)(?=\s|$|[؟?.!،])|pm\b|am\b)|الليله|بكره|بكرا|بعد بكره|غدا|العصر|المغرب|العشاء|الظهر|tonight|tomorrow|this (?:evening|afternoon|morning)|\bat [0-9]{1,2}\b|[0-9]{1,2} ?(?:pm|am)\b|o'?clock/;
const WANTS_PERSON = /موظف|انسان|بشر|مو بوت|مب بوت|مو روبوت|شخص حقيقي|مندوب|real person|\bhuman\b|not a bot|\bagent\b/;
export const timedCallAsk = (raw: string): boolean => {
  const folded = foldForTopics(raw);
  return CALL_ASK.test(folded) && CALL_TIME.test(folded) && !WANTS_PERSON.test(folded);
};

export const BUILT_IN_BROKER = /وسيط عقاري|سمسار|مسوق عقاري|مكتب عقار|معي عميل|عندي عميل|لدي عميل|عمولتي|عموله للوسيط|\breal estate (?:agent|broker)\b|\bbroker\b|\bmy client\b|broker commission/;

/**
 * The reserve words alone, of the reservation signal above: «ابي أحجز», "I would like to reserve". Its payment and
 * deposit words («كيف ادفع», «عربون», «رقم الحساب», "how do I pay", "pay the deposit") are not here: a person answers
 * those. Matched on folded text.
 */
const RESERVE_ASK = /(?:ابي|ابغي|ابغى|اريد) احجز|\b(?:i want to|i(?: would|'d) like to|can i) reserve\b/;
export const asksToReserve = (raw: string): boolean => RESERVE_ASK.test(foldForTopics(raw));

/** A few of the built-in words, shown on the screen so a manager knows what is already covered. Display only. */
export const BUILT_IN_EXAMPLES: Record<SignalTrigger | 'broker', { ar: string[]; en: string[] }> = {
  person_ask: { ar: ['ابي اكلم موظف', 'كلموني', 'اتصلوا علي'], en: ['talk to a person', 'call me'] },
  complaint: { ar: ['شكوى', 'مو راضي', 'خدمة سيئة'], en: ['complain', 'unacceptable'] },
  negotiation: { ar: ['آخر سعر', 'تخفيض', 'تنزلون السعر'], en: ['negotiate', 'best price'] },
  reservation: { ar: ['ابي احجز', 'كيف ادفع', 'عربون'], en: ['I want to reserve', 'pay the deposit'] },
  financing: { ar: ['أهلية التمويل', 'هل يوافق البنك'], en: ['bank approval', 'do I qualify'] },
  on_site: { ar: ['وصلت المشروع', 'في الطريق لكم'], en: ["I'm at the site", 'on my way'] },
  multi_unit: { ar: ['وحدتين', 'عدة وحدات'], en: ['two units', 'several units'] },
  broker: { ar: ['وسيط عقاري', 'سمسار', 'معي عميل'], en: ['broker', 'my client'] },
};

/** Phrases that stop messages wherever they appear. The database keeps these in every company's list. */
export const DEFAULT_OPT_OUT_PHRASES = ['لا تتواصل', 'لا ترسل', 'لا تراسل', 'وقف الرسائل', 'ايقاف الرسائل', 'إيقاف الرسائل', 'الغاء الاشتراك', 'إلغاء الاشتراك', 'unsubscribe', 'stop messaging'] as const;
/** Words that stop messages when the message is only that word (a full stop or "!" may follow). */
export const DEFAULT_OPT_OUT_EXACT = ['stop', 'إيقاف', 'ايقاف'] as const;
/** Every built-in whole-message word, for the settings screen: the required ones, then the ones only code keeps. */
export const BUILT_IN_OPT_OUT_EXACT: readonly string[] = [...DEFAULT_OPT_OUT_EXACT, ...EXTRA_OPT_OUT_EXACT];
/** What counts as a bare greeting: the whole message, without trailing punctuation. */
export const DEFAULT_GREETING_WORDS = ['السلام عليكم', 'السلام عليكم ورحمة الله', 'السلام عليكم ورحمة الله وبركاته', 'هلا', 'مرحبا', 'أهلا', 'hello', 'hi', 'hey'] as const;

/** Time zones a visit time is agreed in. Fixed offsets only, so a time has one meaning all year. */
export const VISIT_TIMEZONES = [
  { key: 'Asia/Riyadh', offset_minutes: 180, label_ar: 'الرياض', label_en: 'Riyadh' },
  { key: 'Asia/Kuwait', offset_minutes: 180, label_ar: 'الكويت', label_en: 'Kuwait' },
  { key: 'Asia/Bahrain', offset_minutes: 180, label_ar: 'البحرين', label_en: 'Bahrain' },
  { key: 'Asia/Qatar', offset_minutes: 180, label_ar: 'قطر', label_en: 'Qatar' },
  { key: 'Asia/Amman', offset_minutes: 180, label_ar: 'عمّان', label_en: 'Amman' },
  { key: 'Asia/Dubai', offset_minutes: 240, label_ar: 'دبي', label_en: 'Dubai' },
  { key: 'Asia/Muscat', offset_minutes: 240, label_ar: 'مسقط', label_en: 'Muscat' },
] as const;
export type VisitTimezone = (typeof VISIT_TIMEZONES)[number]['key'];

/**
 * The product defaults a company starts from: config/whatsapp-agent.json `debounceSeconds` and `timezone`.
 * The database columns default to the same values (migration 20261116410000_assistant_rules.sql); a test
 * fails when they differ.
 */
export const DEFAULT_WAIT_SECONDS: number = agentConfig.debounceSeconds;
export const DEFAULT_VISIT_TIMEZONE = (VISIT_TIMEZONES.find((z) => z.key === agentConfig.timezone) ?? VISIT_TIMEZONES[0]).key;
export const WAIT_SECONDS = { min: 3, max: 30, default: DEFAULT_WAIT_SECONDS } as const;
export const MAX_RULE_WORDS = 40;
export const MAX_RULE_WORD_LENGTH = 60;

export const FIXED_LINE_KEYS = ['handover_ar', 'handover_en', 'refusal_ar', 'refusal_en', 'broker_ar', 'broker_en'] as const;
export type FixedLineKey = (typeof FIXED_LINE_KEYS)[number];

export interface AssistantRules {
  opt_out_phrases: string[];
  opt_out_exact: string[];
  greeting: { enabled: boolean; words: string[]; reply_ar: string; reply_en: string };
  broker: { enabled: boolean; words: string[] };
  /** Words a company adds to each signal, on top of the built-in ones. */
  signals: Record<SignalTrigger, string[]>;
  /** Words a company adds to each refused topic, on top of the built-in ones. */
  topics: Record<RefusedTopic, string[]>;
  /** Empty means today's wording. */
  lines: Record<FixedLineKey, string>;
  wait_seconds: number;
  visit_timezone: VisitTimezone;
  version: number;
}

const emptyRecord = <K extends string>(keys: readonly K[]): Record<K, string[]> => Object.fromEntries(keys.map((k) => [k, [] as string[]])) as Record<K, string[]>;
const TOPIC_KEYS = REFUSED_TOPICS.map((t) => t.key) as RefusedTopic[];

export const DEFAULT_ASSISTANT_RULES: AssistantRules = {
  opt_out_phrases: [...DEFAULT_OPT_OUT_PHRASES],
  opt_out_exact: [...DEFAULT_OPT_OUT_EXACT],
  greeting: { enabled: true, words: [...DEFAULT_GREETING_WORDS], reply_ar: '', reply_en: '' },
  broker: { enabled: true, words: [] },
  signals: emptyRecord(SIGNAL_TRIGGERS),
  topics: emptyRecord(TOPIC_KEYS),
  lines: { handover_ar: '', handover_en: '', refusal_ar: '', refusal_en: '', broker_ar: '', broker_en: '' },
  wait_seconds: WAIT_SECONDS.default,
  visit_timezone: DEFAULT_VISIT_TIMEZONE,
  version: 0,
};

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
/** A clean word list: strings, trimmed, short, no exact duplicates (spelling variants stay: the database keeps both). */
export function cleanWords(value: unknown, fallback: readonly string[] = []): string[] {
  if (!Array.isArray(value)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value) {
    const word = text(raw).replace(/\s+/g, ' ');
    const key = word.toLowerCase();
    if (!word || word.length > MAX_RULE_WORD_LENGTH || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
    if (out.length >= MAX_RULE_WORDS * 2) break;
  }
  return out;
}
/** The list with the required words first, whatever was saved: the built-in opt-out words are never lost. */
const withRequired = (saved: string[], required: readonly string[]): string[] => cleanWords([...required, ...saved]);

/** The saved row as rules. A company that never saved gets today's behaviour, and an unknown value never applies. */
export function readAssistantRules(raw: unknown): AssistantRules {
  const row = obj(raw);
  const rules = obj(row.rules);
  const d = DEFAULT_ASSISTANT_RULES;
  const greeting = obj(rules.greeting);
  const broker = obj(rules.broker);
  const signals = obj(rules.signals);
  const topics = obj(rules.topics);
  const lines = obj(rules.lines);
  const wait = Number(row.wait_seconds);
  const zone = VISIT_TIMEZONES.find((z) => z.key === row.visit_timezone)?.key ?? d.visit_timezone;
  return {
    opt_out_phrases: withRequired(cleanWords(row.opt_out_phrases), DEFAULT_OPT_OUT_PHRASES),
    opt_out_exact: withRequired(cleanWords(row.opt_out_exact), DEFAULT_OPT_OUT_EXACT),
    greeting: {
      enabled: greeting.enabled !== false,
      words: cleanWords(greeting.words, d.greeting.words),
      reply_ar: text(greeting.reply_ar),
      reply_en: text(greeting.reply_en),
    },
    broker: { enabled: broker.enabled !== false, words: cleanWords(broker.words) },
    signals: Object.fromEntries(SIGNAL_TRIGGERS.map((k) => [k, cleanWords(signals[k])])) as AssistantRules['signals'],
    topics: Object.fromEntries(TOPIC_KEYS.map((k) => [k, cleanWords(topics[k])])) as AssistantRules['topics'],
    lines: Object.fromEntries(FIXED_LINE_KEYS.map((k) => [k, text(lines[k])])) as AssistantRules['lines'],
    wait_seconds: Number.isInteger(wait) && wait >= WAIT_SECONDS.min && wait <= WAIT_SECONDS.max ? wait : d.wait_seconds,
    visit_timezone: zone,
    version: Number.isInteger(Number(row.version)) ? Number(row.version) : 0,
  };
}

/**
 * What the save sends: the editable part only, in the database's shape, and of the rules only what
 * differs from the defaults, so an untouched part keeps following the defaults (the database
 * compacts the same way, app_private.wa_agent_rules_compact).
 */
export function rulesPayload(rules: AssistantRules): Record<string, unknown> {
  const d = DEFAULT_ASSISTANT_RULES;
  const nonEmpty = (record: Record<string, string[]>) => Object.fromEntries(Object.entries(record).filter(([, words]) => words.length > 0));
  const lines = Object.fromEntries(Object.entries(rules.lines).filter(([, line]) => line.trim() !== ''));
  const compact: Record<string, unknown> = {};
  if (JSON.stringify(rules.greeting) !== JSON.stringify(d.greeting)) compact.greeting = rules.greeting;
  if (!rules.broker.enabled || rules.broker.words.length) compact.broker = rules.broker;
  if (Object.keys(nonEmpty(rules.signals)).length) compact.signals = nonEmpty(rules.signals);
  if (Object.keys(nonEmpty(rules.topics)).length) compact.topics = nonEmpty(rules.topics);
  if (Object.keys(lines).length) compact.lines = lines;
  return {
    opt_out_phrases: rules.opt_out_phrases,
    opt_out_exact: rules.opt_out_exact,
    rules: compact,
    wait_seconds: rules.wait_seconds,
    visit_timezone: rules.visit_timezone,
  };
}

// ---------------------------------------------------------------- matching
/** The built-in opt-out phrases match anywhere, as they always have («لا ترسلون» stops too). */
const containsAny = (folded: string, words: readonly string[]): boolean => words.some((w) => {
  const f = foldForTopics(w);
  return f.length > 0 && folded.includes(f);
});
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A company's own word matches as a whole word only: «وقف» never matches «موقف». */
export function wholeWordIn(folded: string, word: string): boolean {
  const f = foldForTopics(word);
  return f.length > 0 && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(f)}(?![\\p{L}\\p{N}])`, 'u').test(folded);
}
const addedMatch = (folded: string, words: readonly string[]): string | null => words.find((w) => wholeWordIn(folded, w)) ?? null;
/**
 * An added word that matches anywhere needs at least three letters, or two words: a short one would
 * match too much, and an opt-out is permanent on every line. The database refuses the same.
 */
export function phraseOk(word: string): boolean {
  const f = foldForTopics(word);
  return f.replace(/\s/g, '').length >= 3 || /\S\s+\S/.test(f);
}

const PROPERTY_AFTER = /(?:لا ترسل|لا تراسل|لا ترسلي|لا ترسلون)(?: لي| لنا)? (?:شقق|شقه|فلل|فيلا|فله|دور|ادوار|وحدات|وحده|تاون|عروض|مشاريع|اراضي|ارض|بنتهاوس|اي شقه|غير)/;
/** A built-in stop phrase is the message's point: a short message, not about which homes to send. */
export const optOutShaped = (folded: string): boolean => folded.split(/\s+/).filter(Boolean).length <= 12 && !PROPERTY_AFTER.test(folded);

/** Why a message opts out: a built-in phrase (null word) or the company's own word. */
export function optOutMatch(rules: AssistantRules, raw: string): { word: string | null } | null {
  const folded = foldForTopics(raw);
  if (!folded) return null;
  // v2 (9 Dec, tested on 4,994 real customer messages): a built-in phrase counts only in a short message, and not
  // when it is about which homes to send («لا ترسل لي شقق»). Matched anywhere, it opted out a buyer's wish list,
  // a long voice note and a bot's auto-reply: an opt-out is permanent, so the rule must be sure.
  if ((containsAny(folded, DEFAULT_OPT_OUT_PHRASES) || containsAny(folded, EXTRA_OPT_OUT_PHRASES)) && optOutShaped(folded)) return { word: null };
  const own = addedMatch(folded, rules.opt_out_phrases.filter((w) => !(DEFAULT_OPT_OUT_PHRASES as readonly string[]).includes(w)));
  if (own) return { word: own };
  if (isExtraOptOutWord(raw)) return { word: null };
  const whole = folded.replace(/[!.]$/, '').trim();
  const exact = withRequired(rules.opt_out_exact, DEFAULT_OPT_OUT_EXACT).find((w) => foldForTopics(w) === whole);
  return exact ? { word: (DEFAULT_OPT_OUT_EXACT as readonly string[]).includes(exact) ? null : exact } : null;
}

const BUILT_IN_WHOLE_STOPS = new Set([...BUILT_IN_OPT_OUT_EXACT, ...DEFAULT_OPT_OUT_PHRASES, ...EXTRA_OPT_OUT_PHRASES].map(bareWord));
/**
 * The whole message is a stop: a built-in word or phrase (null word), or one of the company's own. Surer than
 * optOutMatch, which also finds a phrase inside a short message: it files the stop of a message the assistant never
 * reads (a colleague has the chat, or it is off), so «وقف» and «لا ترسل» count only when nothing else is said.
 */
export function wholeMessageStop(rules: AssistantRules, raw: string): { word: string | null } | null {
  const whole = bareWord(raw);
  if (!whole) return null;
  if (BUILT_IN_WHOLE_STOPS.has(whole)) return { word: null };
  const own = [...rules.opt_out_exact, ...rules.opt_out_phrases].find((w) => bareWord(w) === whole);
  return own === undefined ? null : { word: own };
}
export const isOptOutBy = (rules: AssistantRules, raw: string): boolean => optOutMatch(rules, raw) !== null;

/** The whole message is one of the greeting words, give or take trailing punctuation. */
export function isBareGreetingBy(rules: AssistantRules, raw: string): boolean {
  if (!rules.greeting.enabled) return false;
  const whole = foldForTopics(raw.replace(/[! .،]+$/u, ''));
  if (whole.length > 0 && rules.greeting.words.some((w) => foldForTopics(w.replace(/[! .،]+$/u, '')) === whole)) return true;
  // v2: the built-in list from real chats, and greetings joined with pleasantries («السلام عليكم مساء الخير يالغالي»).
  return isOnlyGreeting(raw, rules.greeting.words);
}

export function brokerMatch(rules: AssistantRules, raw: string): { word: string | null } | null {
  if (!rules.broker.enabled) return null;
  const folded = foldForTopics(raw);
  if (BUILT_IN_BROKER.test(folded)) return { word: null };
  const own = addedMatch(folded, rules.broker.words);
  return own ? { word: own } : null;
}
export const looksLikeBrokerBy = (rules: AssistantRules, raw: string): boolean => brokerMatch(rules, raw) !== null;

/** The reasons the customer's words signal, in the order the settings act on them, with the company's word that matched. */
export function handoverMatches(rules: AssistantRules, raw: string): Array<{ trigger: SignalTrigger; word: string | null }> {
  const folded = foldForTopics(raw);
  return BUILT_IN_SIGNALS.flatMap(([key, re]): Array<{ trigger: SignalTrigger; word: string | null }> => {
    // v2 (real-data test, 9 Dec): a built-in ask for a person counts in a message of up to 25 words; longer ones were
    // broadcasts and notices that mention calling, not a customer asking.
    const builtIn = key === 'person_ask' ? folded.split(/\s+/).length <= 25 && (re.test(folded) || EXTRA_PERSON_ASK.test(folded)) : re.test(folded);
    if (builtIn) return [{ trigger: key, word: null }];
    const own = addedMatch(folded, rules.signals[key] ?? []);
    return own ? [{ trigger: key, word: own }] : [];
  });
}
export const handoverSignalsBy = (rules: AssistantRules, raw: string): SignalTrigger[] => handoverMatches(rules, raw).map((m) => m.trigger);

/** The ticked topics a customer's message touches, by the built-in words or the company's own (whole words). */
export function refusedMatches(rules: AssistantRules, raw: string, ticked: readonly RefusedTopic[]): Array<{ topic: RefusedTopic; word: string | null }> {
  const folded = foldForTopics(raw);
  return REFUSED_TOPICS.flatMap((t): Array<{ topic: RefusedTopic; word: string | null }> => {
    if (!ticked.includes(t.key)) return [];
    if ((t.ask as readonly RegExp[]).some((re) => re.test(folded))) return [{ topic: t.key as RefusedTopic, word: null }];
    const own = addedMatch(folded, rules.topics[t.key] ?? []);
    return own ? [{ topic: t.key as RefusedTopic, word: own }] : [];
  });
}
export const refusedTopicsBy = (rules: AssistantRules, raw: string, ticked: readonly RefusedTopic[]): RefusedTopic[] => refusedMatches(rules, raw, ticked).map((m) => m.topic);

// ---------------------------------------------------------------- the fixed lines
const DEFAULT_LINES: Record<FixedLineKey, string> = {
  handover_ar: handoverLine('ar'), handover_en: handoverLine('en'),
  refusal_ar: refusalLine('ar'), refusal_en: refusalLine('en'),
  broker_ar: brokerDeclineLine('ar'), broker_en: brokerDeclineLine('en'),
};
export const defaultFixedLine = (key: FixedLineKey): string => DEFAULT_LINES[key];

const fill = (line: string, company: PublicCompanyProfile | undefined, settings: AssistantSettings | undefined, lang: Language): string =>
  line.replace(/\{\{\s*company\s*\}\}/g, () => (company ? companyNameForText(company, lang) : ''))
    .replace(/\{\{\s*assistant\s*\}\}/g, () => (settings ? assistantName(settings, lang) : ''))
    .replace(/[ \t]{2,}/g, ' ').trim();

/** A fixed line in the reply's language: the company's wording, then the other language's, then today's. */
export function fixedLine(rules: AssistantRules | undefined, kind: 'handover' | 'refusal' | 'broker', lang: Language,
  company?: PublicCompanyProfile, settings?: AssistantSettings): string {
  const own = rules?.lines[`${kind}_${lang}` as FixedLineKey] ?? '';
  return own ? fill(own, company, settings, lang) : DEFAULT_LINES[`${kind}_${lang}` as FixedLineKey];
}

// ---------------------------------------------------------------- time
export const visitTimezone = (rules: AssistantRules | undefined) => VISIT_TIMEZONES.find((z) => z.key === (rules?.visit_timezone ?? DEFAULT_VISIT_TIMEZONE)) ?? VISIT_TIMEZONES[0];
/** "+03:00" for an offset in minutes. */
export const offsetText = (minutes: number): string => `${minutes < 0 ? '-' : '+'}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, '0')}:${String(Math.abs(minutes) % 60).padStart(2, '0')}`;
/** "UTC+3" for the prompt. */
export const offsetLabel = (minutes: number): string => `UTC${minutes < 0 ? '-' : '+'}${Math.abs(minutes) / 60}`;
/** The local calendar day of an instant in the visit time zone. */
export function localDay(at: string, rules: AssistantRules | undefined): string | null {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? new Date(ms + visitTimezone(rules).offset_minutes * 60_000).toISOString().slice(0, 10) : null;
}
/** The assistant already wrote in this chat earlier today, in the company's time zone. */
export function greetedToday(messages: ReadonlyArray<{ role: string; at: string; text?: string }>, now: string, rules: AssistantRules | undefined): boolean {
  const today = localDay(now, rules);
  return today !== null && messages.some((m) => m.role === 'agent' && !isStopConfirmation(m.text ?? '') && localDay(m.at, rules) === today);
}

// ---------------------------------------------------------------- the order before the AI
export type PreRule =
  /** `word` is the company's own word that matched; null for a built-in one. */
  | { kind: 'opt_out'; word: string | null }
  | { kind: 'media' }
  /** The customer's way back after a stop (START, «اشتراك»), alone: the greeting reply answers it, or the AI when greetings are off. */
  | { kind: 'opt_back'; greeting: boolean }
  | { kind: 'broker'; policy: Exclude<BrokerPolicy, 'answer'>; word: string | null }
  | { kind: 'handover'; trigger: SignalTrigger; word: string | null }
  | { kind: 'greeting' }
  /** A bare greeting after the assistant already wrote today: it goes on to the AI instead of repeating the greeting. */
  | { kind: 'greeting_again' }
  /** A refused topic: the fixed refusal line goes first and the AI answers the rest. */
  | { kind: 'refused'; topics: RefusedTopic[]; words: string[] }
  | { kind: 'model' };

/**
 * The first rule a message meets, in the turn's order: opt-out, unread media, the way back after a stop, brokers, hand-over
 * signals, the bare greeting, refused topics, then the AI. `handsOver` says whether a signal hands
 * over now (the turn asks decideHandover; the settings screen asks whether the signal is ticked).
 */
export function firstPreRule(input: {
  text: string;
  settings: AssistantSettings;
  rules: AssistantRules;
  handsOver: (trigger: SignalTrigger) => boolean;
  greetedToday: boolean;
}): PreRule {
  const raw = input.text.trim();
  const optOut = optOutMatch(input.rules, raw);
  if (optOut) return { kind: 'opt_out', word: optOut.word };
  if (!raw || raw === '[MEDIA_UNTRANSCRIBED]') return { kind: 'media' };
  // Never left to the AI's reading: the history right above it says «stop».
  if (isOptBackWord(raw)) return { kind: 'opt_back', greeting: input.rules.greeting.enabled };
  const broker = input.settings.broker_policy !== 'answer' ? brokerMatch(input.rules, raw) : null;
  if (broker && input.settings.broker_policy !== 'answer') return { kind: 'broker', policy: input.settings.broker_policy, word: broker.word };
  const timedCall = timedCallAsk(raw);
  for (const m of handoverMatches(input.rules, raw)) {
    // A call at a stated time is booked by the AI (callback_request), unless the company's own word matched.
    if (m.trigger === 'person_ask' && timedCall && m.word === null) continue;
    if (input.handsOver(m.trigger)) return { kind: 'handover', trigger: m.trigger, word: m.word };
  }
  if (isBareGreetingBy(input.rules, raw)) return input.greetedToday ? { kind: 'greeting_again' } : { kind: 'greeting' };
  const refused = refusedMatches(input.rules, raw, input.settings.refused_topics);
  return refused.length ? { kind: 'refused', topics: refused.map((m) => m.topic), words: refused.flatMap((m) => (m.word ? [m.word] : [])) } : { kind: 'model' };
}

/** The bare greeting's reply: the rule's own wording, else the conversation's opening line. */
export function greetingReply(rules: AssistantRules, settings: AssistantSettings, company: PublicCompanyProfile, lang: Language, insideTeamHours: boolean): string {
  const own = lang === 'en' ? rules.greeting.reply_en || rules.greeting.reply_ar : rules.greeting.reply_ar || rules.greeting.reply_en;
  return own ? fill(own, company, settings, lang) : openingLine(settings, company, lang, insideTeamHours);
}

// ---------------------------------------------------------------- what stops a save
export type RulesProblem =
  | { kind: 'line'; key: FixedLineKey | 'greeting_reply_ar' | 'greeting_reply_en'; problem: NonNullable<ReturnType<typeof openingLineProblem>> }
  | { kind: 'words_too_many' } | { kind: 'opt_out_removed' } | { kind: 'wait' } | { kind: 'timezone' } | { kind: 'short_word'; word: string };

export function rulesProblem(rules: AssistantRules): RulesProblem | null {
  for (const word of [...DEFAULT_OPT_OUT_PHRASES]) if (!rules.opt_out_phrases.some((w) => foldForTopics(w) === foldForTopics(word))) return { kind: 'opt_out_removed' };
  for (const word of [...DEFAULT_OPT_OUT_EXACT]) if (!rules.opt_out_exact.some((w) => foldForTopics(w) === foldForTopics(word))) return { kind: 'opt_out_removed' };
  const lists = [rules.opt_out_phrases, rules.opt_out_exact, rules.greeting.words, rules.broker.words, ...Object.values(rules.signals), ...Object.values(rules.topics)];
  if (lists.some((l) => l.length > MAX_RULE_WORDS + DEFAULT_OPT_OUT_PHRASES.length)) return { kind: 'words_too_many' };
  const anywhere = [...rules.opt_out_phrases, ...rules.broker.words, ...Object.values(rules.signals).flat(), ...Object.values(rules.topics).flat()];
  const short = anywhere.find((w) => !phraseOk(w));
  if (short) return { kind: 'short_word', word: short };
  for (const key of FIXED_LINE_KEYS) {
    const problem = openingLineProblem(rules.lines[key]);
    if (problem) return { kind: 'line', key, problem };
  }
  for (const key of ['reply_ar', 'reply_en'] as const) {
    const problem = openingLineProblem(rules.greeting[key]);
    if (problem) return { kind: 'line', key: `greeting_${key}`, problem };
  }
  if (!Number.isInteger(rules.wait_seconds) || rules.wait_seconds < WAIT_SECONDS.min || rules.wait_seconds > WAIT_SECONDS.max) return { kind: 'wait' };
  if (!VISIT_TIMEZONES.some((z) => z.key === rules.visit_timezone)) return { kind: 'timezone' };
  return null;
}

/** Follow-up wording: what the assistant sends when a customer goes quiet. Lives in the sales catalogue's sequence. */
export interface FollowupWording { check_in_ar: string; check_in_en: string; last_ar: string; last_en: string }
export const EMPTY_FOLLOWUP_WORDING: FollowupWording = { check_in_ar: '', check_in_en: '', last_ar: '', last_en: '' };
export function readFollowupWording(raw: unknown): FollowupWording {
  const row = obj(raw);
  return { check_in_ar: text(row.check_in_ar), check_in_en: text(row.check_in_en), last_ar: text(row.last_ar), last_en: text(row.last_en) };
}
/** A follow-up goes to a customer word for word: no link, no number, at most 300 characters, only {{company}}. */
export function followupWordingProblem(line: string): 'empty' | 'too_long' | 'link' | 'number' | 'placeholder' | null {
  if (!line.trim()) return 'empty';
  if (line.length > 300) return 'too_long';
  if (/https?:\/\/|www\./i.test(line)) return 'link';
  if (/[0-9٠-٩۰-۹]/.test(line)) return 'number';
  if (/\{\{|\}\}/.test(line.replace(/\{\{\s*company\s*\}\}/g, ''))) return 'placeholder';
  return null;
}

/** How many phrases the built-in lists hold, for the settings screen. */
export const BUILT_IN_COUNTS = { greetings: BUILT_IN_GREETINGS.length, opt_out: DEFAULT_OPT_OUT_PHRASES.length + BUILT_IN_OPT_OUT_EXACT.length + EXTRA_OPT_OUT_PHRASES.length };
