/**
 * What a sales manager chooses for the WhatsApp assistant (Sales settings → Assistant).
 *
 * Every choice is a key from a list here, so nothing a manager types reaches a prompt
 * as an instruction: the prompt's wording for a tone, a question or a refused topic is
 * this file's, and the free texts (greeting, after-hours line) go to the customer
 * verbatim and never to the model. The assistant's name is the one typed value in a
 * prompt, and it is checked (assistantNameOk) and quoted as data.
 *
 * Pure, so the API, the browser and the tests share one list. The database checks the
 * same keys (app_private.wa_agent_options); api/_lib/appAgent/assistantDatabase.test.ts
 * fails when the two differ.
 */
import type { PublicCompanyProfile } from '../companyProfile/format';
import { companyNameForText } from '../companyProfile/format.js';

export type Language = 'ar' | 'en';
export type AssistantMode = 'off' | 'test' | 'on';
export type ScheduleMode = 'always' | 'inside_hours' | 'outside_hours';
export type LanguageChoice = 'ar' | 'en' | 'both';
export type BrokerPolicy = 'handover' | 'answer' | 'decline';
export type HandoverRecipient = 'owner' | 'person';

interface Option { key: string; label_ar: string; label_en: string }

export const ASSISTANT_TONES = [
  { key: 'warm', label_ar: 'ودود ومهذب', label_en: 'Warm and polite',
    prompt: 'Warm, polite and brief. Plain modern Arabic, or plain English.' },
  { key: 'saudi', label_ar: 'سعودي عفوي', label_en: 'Casual Saudi',
    prompt: 'Warm, brief Saudi colloquial Arabic the way a good salesperson texts, never stiff written Arabic; plain short English for an English-speaking customer. A softener at most once.' },
  { key: 'formal', label_ar: 'رسمي', label_en: 'Formal',
    prompt: 'Formal and respectful written Arabic, or formal English. Still short: this is a WhatsApp message, not a letter.' },
  { key: 'brief', label_ar: 'مختصر ومباشر', label_en: 'Brief and direct',
    prompt: 'As few words as the answer allows. One line whenever one line is enough. No pleasantries beyond a greeting returned.' },
  { key: 'energetic', label_ar: 'حماسي', label_en: 'Energetic',
    prompt: 'Upbeat and positive, like a salesperson who believes in the project, but never pushy and never exaggerating a fact. Short.' },
  { key: 'calm', label_ar: 'هادئ ومطمئن', label_en: 'Calm and reassuring',
    prompt: 'Calm, patient and reassuring; no pressure and no urgency words. Answers worries plainly. Short.' },
  { key: 'expert', label_ar: 'مستشار خبير', label_en: 'Expert adviser',
    prompt: 'A knowledgeable property adviser: clear, confident, explains the why in one short line when it helps the choice. Never lectures. Short.' },
] as const;
export type AssistantTone = (typeof ASSISTANT_TONES)[number]['key'];

/** What it may ask, in a manager's words; `ask` tells the model what the question is after. */
export const QUALIFYING_QUESTIONS = [
  { key: 'area', label_ar: 'المنطقة أو الحي', label_en: 'Area or district', ask: 'which area or district they want' },
  { key: 'unit_type', label_ar: 'نوع الوحدة', label_en: 'Unit type', ask: 'which type of home they want' },
  { key: 'bedrooms', label_ar: 'عدد الغرف', label_en: 'Bedrooms', ask: 'how many bedrooms they need' },
  { key: 'budget', label_ar: 'الميزانية', label_en: 'Budget', ask: 'their budget' },
  { key: 'readiness', label_ar: 'جاهز أو على الخارطة', label_en: 'Ready or off-plan', ask: 'whether they want a ready home or off-plan is fine' },
  { key: 'purpose', label_ar: 'للسكن أو للاستثمار', label_en: 'To live in or to invest', ask: 'whether the home is to live in or to invest' },
  { key: 'timing', label_ar: 'موعد الشراء', label_en: 'When they plan to buy', ask: 'when they plan to buy' },
  { key: 'payment', label_ar: 'كاش أو تمويل', label_en: 'Cash or financing', ask: 'whether they plan to pay in cash or through financing' },
] as const;
export type QualifyingQuestion = (typeof QUALIFYING_QUESTIONS)[number]['key'];

/**
 * Topics a manager can refuse. `patterns` match the customer's words and the assistant's
 * reply, on text folded by foldForTopics. They are narrow on purpose: a miss still meets
 * the prompt's own rule, and a wrong hit only declines one line.
 */
export const REFUSED_TOPICS = [
  { key: 'legal', label_ar: 'الاستشارات القانونية والعقود', label_en: 'Legal advice and contract terms',
    prompt: 'legal advice or what a contract clause means',
    ask: [/استشاره قانونيه|محامي|قانونيا|تفسير (?:العقد|البند)|legal advice|lawyer|is it legal/],
    claim: [/من الناحيه القانونيه|قانونيا (?:يحق|لا يحق)|you (?:are|re) legally|legally (?:you|entitled)/] },
  { key: 'financing', label_ar: 'موافقة البنوك وأهلية التمويل', label_en: 'Bank approval and financing eligibility',
    prompt: 'whether a bank will approve them or how much financing they qualify for',
    ask: [/(?:هل|كم).{0,20}(?:يوافق|يمولني|اهليتي|استحق).{0,20}(?:البنك|تمويل)|اهليه التمويل|(?:bank|mortgage).{0,20}approv|do i qualify/],
    claim: [/البنك (?:بيوافق|يوافق|راح يوافق)|you(?:'ll| will)? qualify|the bank will approve/] },
  { key: 'returns', label_ar: 'العوائد الاستثمارية وارتفاع الأسعار', label_en: 'Investment returns and price growth',
    prompt: 'investment returns or how prices will move',
    ask: [/عائد(?: استثماري| سنوي)?|ارتفاع (?:الاسعار|السعر)|بتغلى|بيرتفع السعر|\broi\b|investment return|rental yield|will (?:the )?price(?:s)? (?:go up|rise)/],
    claim: [/عائد (?:مضمون|سنوي)|مضمون يرتفع|guaranteed return|prices will (?:rise|go up)/] },
  { key: 'discounts', label_ar: 'الخصومات والتفاوض على السعر', label_en: 'Discounts and price negotiation',
    prompt: 'discounts or negotiating the price',
    ask: [/خصم|تخفيض|اخر سعر|اقل سعر (?:ممكن|عندك)|تنزل(?:ون)? السعر|discount|best price|lower the price|negotiate/],
    claim: [/نقدر نخصم|بنعطيك خصم|خصم خاص|we can (?:offer|give) (?:you )?a discount/] },
  { key: 'competitors', label_ar: 'المطورون الآخرون ومشاريعهم', label_en: 'Other developers and their projects',
    prompt: 'other developers, their projects, or comparing the company with them',
    ask: [/مطور(?:ين)? (?:اخر|ثاني)|شركه ثانيه|مشاريع غيركم|other developers?|competitor|another developer/],
    claim: [/افضل من (?:مشاريع|شركه)|better than (?:the )?other developers?/] },
  { key: 'politics_religion', label_ar: 'السياسة والدين', label_en: 'Politics and religion',
    prompt: 'politics or religion',
    ask: [/سياسه|سياسي|حكومه|فتوى|حلال ولا حرام|politics|political|religio/],
    claim: [/فتوى|رايي السياسي|my political/] },
  { key: 'fees_taxes', label_ar: 'الضرائب والرسوم الحكومية', label_en: 'Taxes and government fees',
    prompt: 'taxes or government fees',
    ask: [/ضريبه|ضرايب|رسوم (?:حكوميه|الدوله|التسجيل)|\bvat\b|real estate tax|government fees?/],
    claim: [/الضريبه (?:تكون|بتكون) \d|the tax is/] },
  { key: 'staff', label_ar: 'بيانات الموظفين وشؤون الشركة الداخلية', label_en: 'Staff details and internal matters',
    prompt: 'staff personal details or the company\'s internal matters',
    ask: [/جوال (?:الموظف|المدير)|رقم (?:المدير|الموظف)|راتب|رواتب|salary|manager'?s (?:number|phone)/],
    claim: [/رقم المدير هو|the manager'?s number is/] },
] as const;
export type RefusedTopic = (typeof REFUSED_TOPICS)[number]['key'];

/** When a person takes over. person_ask and complaint are always on: see LOCKED_TRIGGERS. */
export const HANDOVER_TRIGGERS = [
  { key: 'person_ask', label_ar: 'طلب التحدث مع موظف', label_en: 'Asks for a person or a call' },
  { key: 'complaint', label_ar: 'شكوى', label_en: 'A complaint' },
  { key: 'negotiation', label_ar: 'تفاوض على السعر', label_en: 'Negotiates the price' },
  { key: 'reservation', label_ar: 'يريد الحجز أو الدفع', label_en: 'Wants to reserve or pay' },
  { key: 'financing', label_ar: 'يسأل عن قرار تمويل', label_en: 'Asks for a financing decision' },
  { key: 'on_site', label_ar: 'في الموقع أو في الطريق', label_en: 'At the site or on the way' },
  { key: 'visit', label_ar: 'اتفق على زيارة', label_en: 'Agreed a visit' },
  { key: 'multi_unit', label_ar: 'يريد أكثر من وحدة', label_en: 'Wants several units' },
  { key: 'high_budget', label_ar: 'ميزانيته فوق الحد', label_en: 'Budget above the line' },
] as const;
export type HandoverTrigger = (typeof HANDOVER_TRIGGERS)[number]['key'];

/** A customer who asks for a person always reaches one; no setting turns that off. */
export const LOCKED_TRIGGERS: readonly HandoverTrigger[] = ['person_ask', 'complaint'];

export const BROKER_POLICIES: ReadonlyArray<Option & { key: BrokerPolicy; hint_ar: string; hint_en: string }> = [
  { key: 'handover', label_ar: 'تحويلهم للفريق', label_en: 'Pass them to the team',
    hint_ar: 'يصل طلب الوسيط إلى مسؤول المبيعات، ويتوقف المساعد في هذه المحادثة.',
    hint_en: 'The broker reaches the sales owner, and the assistant stops in that chat.' },
  { key: 'answer', label_ar: 'معاملتهم كعملاء', label_en: 'Treat them as customers',
    hint_ar: 'يجيب من المعلومات المعتمدة نفسها، ولا يناقش العمولات.',
    hint_en: 'It answers from the same approved facts and does not discuss commission.' },
  { key: 'decline', label_ar: 'الاعتذار منهم', label_en: 'Decline politely',
    hint_ar: 'جملة اعتذار واحدة، بلا مهمة لأحد، ويتوقف المساعد في المحادثة.',
    hint_en: 'One polite line, no task for anyone, and the assistant stops in that chat.' },
];

export const MAX_FOLLOWUP_ROUNDS = 6;
/** The catalogue sequence the follow-up rounds run through (config/sales-catalog.json). */
export const ASSISTANT_SEQUENCE = 'assistant_follow_up';

export interface AssistantSettings {
  assistant_name_ar: string;
  assistant_name_en: string;
  tone: AssistantTone;
  languages: LanguageChoice;
  greeting_ar: string;
  greeting_en: string;
  after_hours_ar: string;
  after_hours_en: string;
  qualifying_questions: QualifyingQuestion[];
  refused_topics: RefusedTopic[];
  broker_policy: BrokerPolicy;
  handover: {
    triggers: HandoverTrigger[];
    /** high_budget hands over at or above this amount. */
    budget_line: number;
    recipient: HandoverRecipient;
    recipient_user_id: string | null;
  };
  /** v2: appointment_reminders sends the reminders Sales queues for a booked visit; after_visit thanks the customer after a recorded visit. */
  followups: { enabled: boolean; gaps_days: number[]; appointment_reminders?: boolean; after_visit?: boolean };
  /** v2: the assistant knows every project in the Projects workspace (and their inventory), new ones too. */
  knows_all_projects?: boolean;
  /** v2 tools (10 Dec): the assistant may give a monthly instalment ESTIMATE from the app's financing calculator. Off by default. */
  financing_estimates?: boolean;
}

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  assistant_name_ar: '', assistant_name_en: '',
  tone: 'warm', languages: 'both',
  greeting_ar: '', greeting_en: '', after_hours_ar: '', after_hours_en: '',
  qualifying_questions: ['unit_type', 'area', 'bedrooms', 'budget'],
  refused_topics: ['legal', 'financing', 'returns', 'competitors', 'politics_religion'],
  broker_policy: 'handover',
  handover: { triggers: ['person_ask', 'complaint', 'negotiation', 'reservation', 'financing', 'on_site'], budget_line: 0, recipient: 'owner', recipient_user_id: null },
  followups: { enabled: false, gaps_days: [1, 3, 7] },
};

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;
const picks = <T extends string>(value: unknown, allowed: readonly T[], fallback: readonly T[]): T[] =>
  Array.isArray(value) ? [...new Set(value.filter((v): v is T => allowed.includes(v as T)))] : [...fallback];
const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const TONE_KEYS = ASSISTANT_TONES.map((t) => t.key);
const QUESTION_KEYS = QUALIFYING_QUESTIONS.map((q) => q.key);
const TOPIC_KEYS = REFUSED_TOPICS.map((t) => t.key);
const TRIGGER_KEYS = HANDOVER_TRIGGERS.map((t) => t.key);

/** The saved row as settings: a company that never opened the page gets the defaults, and an unknown value never reaches a prompt. */
export function readAssistantSettings(raw: unknown): AssistantSettings {
  const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_ASSISTANT_SETTINGS;
  const handover = (row.handover && typeof row.handover === 'object' ? row.handover : {}) as Record<string, unknown>;
  const followups = (row.followups && typeof row.followups === 'object' ? row.followups : {}) as Record<string, unknown>;
  const gaps = Array.isArray(followups.gaps_days)
    ? followups.gaps_days.filter((g): g is number => Number.isInteger(g) && (g as number) >= 1 && (g as number) <= 60).slice(0, MAX_FOLLOWUP_ROUNDS)
    : d.followups.gaps_days;
  const line = Number(handover.budget_line);
  return {
    assistant_name_ar: assistantNameOk(words(row.assistant_name_ar)) ? words(row.assistant_name_ar) : '',
    assistant_name_en: assistantNameOk(words(row.assistant_name_en)) ? words(row.assistant_name_en) : '',
    tone: pick(row.tone, TONE_KEYS, d.tone),
    languages: pick<LanguageChoice>(row.languages, ['ar', 'en', 'both'], d.languages),
    greeting_ar: words(row.greeting_ar), greeting_en: words(row.greeting_en),
    after_hours_ar: words(row.after_hours_ar), after_hours_en: words(row.after_hours_en),
    qualifying_questions: picks(row.qualifying_questions, QUESTION_KEYS, d.qualifying_questions),
    refused_topics: picks(row.refused_topics, TOPIC_KEYS, d.refused_topics),
    broker_policy: pick<BrokerPolicy>(row.broker_policy, ['handover', 'answer', 'decline'], d.broker_policy),
    handover: {
      // Whatever was saved, the locked triggers stay on.
      triggers: [...new Set([...LOCKED_TRIGGERS, ...picks(handover.triggers, TRIGGER_KEYS, d.handover.triggers)])],
      budget_line: Number.isFinite(line) && line > 0 ? line : 0,
      recipient: pick<HandoverRecipient>(handover.recipient, ['owner', 'person'], d.handover.recipient),
      recipient_user_id: typeof handover.recipient_user_id === 'string' ? handover.recipient_user_id : null,
    },
    followups: { enabled: followups.enabled === true, gaps_days: gaps.length ? gaps : d.followups.gaps_days, appointment_reminders: followups.appointment_reminders === true, after_visit: followups.after_visit === true },
    knows_all_projects: row.knows_all_projects === true,
    financing_estimates: row.financing_estimates === true,
  };
}

/** A name in letters and spaces only: it is the one typed value a prompt carries. */
export function assistantNameOk(name: string): boolean {
  return name === '' || /^[A-Za-zء-ي ]{1,40}$/.test(name);
}

/** Why a greeting or after-hours line cannot be saved, or null. These go to customers word for word. */
export function openingLineProblem(text: string): 'too_long' | 'link' | 'number' | 'placeholder' | null {
  if (text.length > 300) return 'too_long';
  if (/https?:\/\/|www\./i.test(text)) return 'link';
  // A number here would reach a customer without passing the number checks.
  if (/[0-9٠-٩۰-۹]/.test(text)) return 'number';
  const named = [...text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]);
  if (named.some((n) => n !== 'company' && n !== 'assistant') || /\{\{|\}\}/.test(text.replace(/\{\{\s*(?:company|assistant)\s*\}\}/g, ''))) return 'placeholder';
  return null;
}

const WORD_SPLIT = /[\s\p{P}\p{S}]+/u;
/** A word as names are compared: lower case, no Arabic marks or tatweel, one alef, ه for ة, ي for ى. */
const foldWord = (word: string): string => word.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
/** The words of the catalogue's project names (each name holds its Arabic and English form), folded. */
export function nameWords(names: Iterable<string | null | undefined>): Set<string> {
  const out = new Set<string>();
  for (const name of names) for (const word of (name ?? '').split(WORD_SPLIT)) if (/[\u0621-\u064AA-Za-z]/.test(word)) out.add(foldWord(word));
  return out;
}
/**
 * The language of the customer's own words in a message: the one most of them are in. A word with an Arabic letter
 * is Arabic, a word of two or more Latin letters is English; numbers and single letters count for neither, and so
 * does a word of a project's name (`names`, from nameWords): a project named in the other language never decides
 * («ابي Sky Garden Tower» is Arabic, «Hi, prices in صفا 78?» English). Equal counts: the first such word's language.
 * Null when no word of the customer's own is left.
 */
export function ownWordsLanguage(text: string, names: ReadonlySet<string> = new Set()): Language | null {
  let ar = 0, en = 0, first: Language | null = null;
  for (const word of text.split(WORD_SPLIT)) {
    const lang: Language | null = /[\u0621-\u064A]/.test(word) ? 'ar' : /[A-Za-z]{2,}/.test(word) ? 'en' : null;
    if (!lang || names.has(foldWord(word))) continue;
    first ??= lang;
    if (lang === 'ar') ar++; else en++;
  }
  return ar === en ? first : ar > en ? 'ar' : 'en';
}
/** ownWordsLanguage without a catalogue, Arabic when the message has no words. */
export const textLanguage = (text: string): Language => ownWordsLanguage(text) ?? 'ar';

/** The language of this reply: the manager's choice, then the customer's own. */
export function replyLanguage(choice: LanguageChoice, customer: Language): Language {
  return choice === 'both' ? customer : choice;
}

export function assistantName(settings: Pick<AssistantSettings, 'assistant_name_ar' | 'assistant_name_en'>, lang: Language): string {
  return (lang === 'en' ? settings.assistant_name_en || settings.assistant_name_ar : settings.assistant_name_ar || settings.assistant_name_en).trim();
}

const fillOpening = (text: string, company: PublicCompanyProfile, settings: AssistantSettings, lang: Language): string =>
  text.replace(/\{\{\s*company\s*\}\}/g, () => companyNameForText(company, lang))
    .replace(/\{\{\s*assistant\s*\}\}/g, () => assistantName(settings, lang))
    .replace(/[ \t]{2,}/g, ' ').trim();

/**
 * The first line of a conversation. Used only when the assistant is allowed to answer at
 * all: outside the team's hours it is the after-hours line when one is set. A company with
 * no greeting yet gets a neutral one, with its name when it has a name.
 */
export function openingLine(settings: AssistantSettings, company: PublicCompanyProfile, lang: Language, insideTeamHours: boolean): string {
  const afterHours = lang === 'en' ? settings.after_hours_en || settings.after_hours_ar : settings.after_hours_ar || settings.after_hours_en;
  const greeting = lang === 'en' ? settings.greeting_en || settings.greeting_ar : settings.greeting_ar || settings.greeting_en;
  const chosen = (!insideTeamHours && afterHours) || greeting;
  if (chosen) return fillOpening(chosen, company, settings, lang);
  const hasName = company.display_name_ar.trim() || company.display_name_en.trim() || company.legal_name_ar.trim() || company.legal_name_en.trim();
  if (!hasName) return lang === 'en' ? 'Welcome. How can I help you?' : 'حياك الله، كيف أقدر أخدمك؟';
  return lang === 'en' ? `Welcome to ${companyNameForText(company, 'en')}. How can I help you?` : `حياك الله في ${companyNameForText(company, 'ar')}، كيف أقدر أخدمك؟`;
}

/** Fold Arabic spelling and case so one pattern covers how customers write. */
export function foldForTopics(text: string): string {
  return text.toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
}

/** The ticked topics a customer's message touches. */
export function refusedTopicsIn(text: string, topics: readonly RefusedTopic[]): RefusedTopic[] {
  const folded = foldForTopics(text);
  return REFUSED_TOPICS.filter((t) => topics.includes(t.key) && (t.ask as readonly RegExp[]).some((re) => re.test(folded))).map((t) => t.key);
}

/** The ticked topics a reply speaks to with a claim; the guard refuses such a reply. */
export function refusedClaimsIn(text: string, topics: readonly RefusedTopic[]): RefusedTopic[] {
  const folded = foldForTopics(text);
  return REFUSED_TOPICS.filter((t) => topics.includes(t.key) && (t.claim as readonly RegExp[]).some((re) => re.test(folded))).map((t) => t.key);
}

/** One line for declined topics; the reply, when there is one, follows it. */
export function refusalLine(lang: Language): string {
  return lang === 'en' ? 'I cannot help with that subject here, but I can help you with our projects and units.' : 'هذا الموضوع ما أقدر أتكلم فيه هنا، لكن أخدمك في مشاريعنا ووحداتها.';
}

export function brokerDeclineLine(lang: Language): string {
  return lang === 'en' ? 'Thank you for reaching out. This line serves home buyers only.' : 'شكراً لتواصلك، هذا الرقم مخصص لخدمة المشترين.';
}

export function handoverLine(lang: Language): string {
  return lang === 'en' ? 'A colleague will follow up with you.' : 'زميلي بيتابع معك.';
}
