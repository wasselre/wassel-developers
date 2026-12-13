/**
 * Built-in word lists for the assistant's rules before the AI (v2, 9 Dec 2026). A sales manager types
 * none of these: they come from 4,919 real customer messages in 614 old-CRM chats (Stage 2), plus the
 * common Saudi and Gulf ways of saying the same things. A company may still add its own words; these
 * always apply. Matching is on folded text (foldForTopics): no diacritics, أ/إ/آ → ا, ة → ه, ى → ي.
 */
import { foldForTopics } from './settings.js';

/**
 * Greetings and pleasantries that make a message "a bare greeting" when nothing else is in it.
 * In the old CRM: السلام عليكم (50 chats), مساء النور (15), وعليكم السلام (11), مرحبا (11), يعطيك العافيه (9),
 * مساء الخير (8), صباح النور (8), هلا (7), صباح الخير (7), hello (7), hi (9), حياك الله (4).
 */
export const BUILT_IN_GREETINGS: readonly string[] = [
  // Salam and its answers
  'السلام عليكم', 'سلام عليكم', 'السلام', 'سلام', 'السلام عليكم ورحمة الله', 'السلام عليكم ورحمة الله وبركاته', 'سلام عليكم ورحمة الله',
  'السلام عليكم والرحمة', 'وعليكم السلام', 'عليكم السلام', 'وعليكم السلام ورحمة الله', 'وعليكم السلام ورحمة الله وبركاته', 'وعليكم السلام والرحمة',
  'السلام عليكم ورحمه الله وبركاته', 'سلامات', 'السلام عليكم جميعا', 'السلام وعليكم', 'سلام وعليكم',
  // Hello
  'هلا', 'هلا والله', 'هلا وغلا', 'هلا بك', 'هلا فيك', 'هلا وسهلا', 'هلا هلا', 'هلاا', 'هلو', 'هاي', 'مرحبا', 'مرحبتين', 'مرحبا بك', 'مراحب',
  'اهلا', 'اهلين', 'اهلا وسهلا', 'اهلا بك', 'اهلا فيك', 'اهلين فيك', 'هلا فيكم', 'هلا فيك', 'وعليكم السلام يامرحبا', 'وعليكم السلام ومرحبا', 'يا هلا', 'يا مرحبا', 'حياك', 'حياك الله', 'حياكم الله', 'الله يحييك', 'الله يحييكم', 'تحياتي',
  // Time of day
  'صباح الخير', 'صباح النور', 'صباح الورد', 'صباح الفل', 'صباحك خير', 'صباحكم خير', 'صبحك الله بالخير', 'مساء الخير', 'مساء النور', 'مساء الورد',
  'مساء الفل', 'مساك الله بالخير', 'مساك الله بالنور', 'مساء الخيرات', 'مساء النور والسرور', 'صباح الخيرات', 'صبحك الله بالخير', 'صبحك الله بنور', 'صبحك الله بالرضا والعافيه', 'اسعد الله مساك', 'اسعد الله صباحك', 'اسعد الله مساكم', 'اسعد الله اوقاتك', 'مسا الخير', 'مسا النور', 'مسيت بالخير', 'طاب مساك', 'طاب مساكم', 'طاب يومك', 'جمعه مباركه',
  // Pleasantries. «How are you» stays with the AI: it deserves a real answer, not the fixed greeting.
  'يعطيك العافيه', 'يعطيكم العافيه', 'الله يعطيك العافيه', 'الله يعافيك', 'تسلم',
  // English
  'hi', 'hello', 'hey', 'hii', 'helo', 'hi there', 'hello there', 'good morning', 'good afternoon', 'good evening', 'salam', 'salam alaikum',
  'assalamu alaikum', 'as salamu alaykum',
];

/** Words that may sit beside a greeting without making it a question: «هلا اخوي»، «السلام عليكم يالغالي». */
export const GREETING_FILLERS: readonly string[] = [
  'يا', 'يالغالي', 'الغالي', 'يا غالي', 'غالي', 'اخوي', 'اخي', 'يا اخوي', 'اختي', 'يا اختي', 'استاذ', 'استاذي', 'استاذه', 'طال عمرك', 'الله يسعدك',
  'الله يحفظك', 'و', 'ورحمه الله', 'وبركاته', 'جميعا', 'كلكم', 'لك', 'لكم', 'عليك', 'there', 'sir', 'dear',
];

const clean = (text: string) => foldForTopics(text).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const byLength = (words: readonly string[]) => [...new Set(words.map(clean).filter(Boolean))].sort((a, b) => b.length - a.length);
const GREETING_PARTS = byLength(BUILT_IN_GREETINGS);
const FILLER_PARTS = byLength(GREETING_FILLERS);
const strip = (text: string, parts: readonly string[]) => parts.reduce((t, p) => t.replace(new RegExp(`(^| )${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?= |$)`, 'gu'), ' '), ` ${text} `).replace(/\s+/g, ' ').trim();

/**
 * The message is only greetings and pleasantries («السلام عليكم مساء الخير يالغالي»), with at least one
 * real greeting, built in or the company's own. Anything else in it (a question, a project) makes it not bare.
 */
export function isOnlyGreeting(raw: string, extra: readonly string[] = []): boolean {
  const text = clean(raw);
  if (!text || text.length > 120) return false;
  const greetings = extra.length ? byLength([...BUILT_IN_GREETINGS, ...extra]) : GREETING_PARTS;
  const left = strip(text, greetings);
  if (left === text) return false;
  return strip(left, FILLER_PARTS) === '';
}

/**
 * More ways to say «stop messaging me», on top of the database's required list (DEFAULT_OPT_OUT_PHRASES).
 * An opt-out is permanent on every line, so only phrases that cannot mean anything else are here: a polite
 * «لا شكرا» or «مو مهتم» (10 old-CRM chats) is a no to an offer, not a request to stop.
 */
export const EXTRA_OPT_OUT_PHRASES: readonly string[] = [
  'لا تراسلني', 'لا تراسلوني', 'لا ترسلون', 'لا ترسلوا', 'لا ترسلي', 'لا تتواصلون', 'لا تتواصلوا', 'لا تتواصل معي', 'لا تتصل علي', 'لا تتصلون علي', 'لا تتصلوا',
  'لا تكلمني', 'لا تكلموني', 'لا تزعجني', 'لا تزعجوني', 'لا عاد ترسل', 'لا عاد تراسل', 'لا عاد تتواصل', 'احذف رقمي', 'احذفوا رقمي', 'امسح رقمي', 'امسحوا رقمي',
  'شيل رقمي', 'شيلوا رقمي', 'اشيلوا رقمي', 'وقفوا الرسائل', 'وقف الرسايل', 'وقفوا الرسايل', 'بطلوا ترسلون', 'بطل ترسل', 'كفايه رسائل', 'كفايه رسايل',
  'ابي توقفون الرسايل', 'ما ابي رسايل', 'مابي رسايل', 'لا ابي رسايل', 'لا اريد رسائل', 'لا اريد التواصل', 'لا ارغب بالتواصل', 'لا ارغب في التواصل',
  'الغاء التواصل', 'لا ارغب باستقبال', 'stop messaging', 'stop texting', 'stop sending', 'do not contact', 'dont contact', "don't contact", 'do not message',
  "don't message", 'remove my number', 'delete my number', 'no more messages', 'leave me alone', 'opt out', 'opt-out',
];

/**
 * Words that stop messages only when they are the whole message, on top of the database's required list
 * (DEFAULT_OPT_OUT_EXACT, which the database keeps and checks, so a new word goes here). The assistant and the
 * official line both read it. «وقف» also means an endowment, so it never counts inside a longer message.
 */
export const EXTRA_OPT_OUT_EXACT: readonly string[] = ['وقف'];

/** Marks nobody sees, or that only vowel a word: diacritics, tatweel, direction marks, zero-width characters. */
const UNSEEN = /[\p{M}\p{Cf}ـ]/gu;
const AROUND = /^[\p{P}\s]+|[\p{P}\s]+$/gu;
/** A message or a word as it is compared whole: folded, with no punctuation around it and no unseen marks. */
export const bareWord = (text: string): string => foldForTopics(text.normalize('NFKC').replace(UNSEEN, '')).replace(AROUND, '');
const EXTRA_OPT_OUT_BARE = new Set(EXTRA_OPT_OUT_EXACT.map(bareWord));
/** The whole message is one of EXTRA_OPT_OUT_EXACT, give or take spaces, punctuation around it and unseen marks. */
export const isExtraOptOutWord = (raw: string): boolean => EXTRA_OPT_OUT_BARE.has(bareWord(raw));

/** Words that bring a customer back after a stop, when they are the whole message. The confirmation below names them. */
export const OPT_BACK_WORDS: readonly string[] = ['start', 'اشتراك'];
const OPT_BACK_BARE = new Set(OPT_BACK_WORDS.map(bareWord));
export const isOptBackWord = (raw: string): boolean => OPT_BACK_BARE.has(bareWord(raw));

/** What a customer who stopped is told, word for word (Saad, 13 Dec 2026). */
export const STOP_CONFIRMATION = {
  ar: 'تم إيقاف رسائلنا التلقائية لك. للعودة اكتب: اشتراك',
  en: "We've stopped our automatic messages to you. To get them again, reply START.",
} as const;
/** The message as it is sent: both languages, whatever the customer wrote in. */
export const STOP_CONFIRMATION_TEXT = `${STOP_CONFIRMATION.ar}\n${STOP_CONFIRMATION.en}`;
/**
 * The confirmation stands on the assistant's side of the chat, but it answered nothing: no greeting, no first reply.
 * Read by how it opens, so the official line's own wording («تم إيقاف رسائلنا الجماعية») counts too.
 */
export const isStopConfirmation = (text: string): boolean => text.trim().startsWith('تم إيقاف رسائلنا ');

/** Real-data ways to ask for a person, added to the built-in person_ask signal (rules.ts). Matched on folded text. */
export const EXTRA_PERSON_ASK = /(?:ابي|ابغي|ابغى|اريد|ودي)? ?احد (?:يكلمني|يتواصل معي|يتصل علي)|تواصل معي|تواصلو معي|كلمني|ابي اتصال|ممكن (?:اتصال|مكالمه)|ممكن رقم (?:التواصل|الموظف|المسؤول|المندوب|مدير|جوال|جوالك|المبيعات)|ارسل(?:ي|وا|و)? (?:لي )?رقم(?:كم|ك)|مدير (?:المبيعات|التسويق)|(?:can i|could i|i want to) (?:call|speak|talk)|(?:give me|send me) (?:your|a) number|call me/;
