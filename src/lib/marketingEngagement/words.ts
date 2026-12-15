/**
 * The words Engagement shows: platforms, opinions, topics, times and the reasons a step was refused. Arabic is written
 * as Arabic first (ARABIC-WRITING.md), English beside it; nothing technical reaches the screen (W5).
 */
import { addDays, formatDate, formatFull, formatTime, toDateValue, toTimeValue } from '@/components/ui/standard/dates';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { ENGAGEMENT_UNSUPPORTED, engagementSwitch, type EngagementAction } from '@/lib/isolation/marketingEngagement';
import { EngagementError, type Box, type EngagementPlatform, type Sentiment } from './api';

type Pair = readonly [string, string];
const pick = (pair: Pair, language: StandardLanguage) => (language === 'ar' ? pair[0] : pair[1]);

export const ENGAGEMENT_PLATFORMS: readonly EngagementPlatform[] = ['instagram', 'facebook', 'tiktok', 'x', 'linkedin', 'snapchat'];

const PLATFORM: Record<EngagementPlatform, Pair> = {
  instagram: ['إنستغرام', 'Instagram'], facebook: ['فيسبوك', 'Facebook'], tiktok: ['تيك توك', 'TikTok'],
  x: ['إكس', 'X'], linkedin: ['لينكدإن', 'LinkedIn'], snapchat: ['سناب شات', 'Snapchat'],
};
export const platformWord = (p: string, l: StandardLanguage) => (p in PLATFORM ? pick(PLATFORM[p as EngagementPlatform], l) : p);

export const BOX: Record<Box, Pair> = {
  needs_reply: ['تنتظر ردًا', 'Waiting for a reply'], open: ['مفتوحة', 'Open'], done: ['منتهية', 'Done'], all: ['الكل', 'All'],
};

export const SENTIMENT: Record<Sentiment | 'unread', Pair> = {
  positive: ['إيجابي', 'Positive'], neutral: ['محايد', 'Neutral'], negative: ['سلبي', 'Negative'], mixed: ['متباين', 'Mixed'],
  unread: ['لم يُقرأ بعد', 'Not read yet'],
};
export const sentimentTone = (s: Sentiment | null): 'success' | 'danger' | 'sand' | 'quiet' =>
  s === 'positive' ? 'success' : s === 'negative' ? 'danger' : s === 'mixed' ? 'sand' : 'quiet';

const TOPIC: Record<string, Pair> = {
  price: ['السعر', 'Price'], payment: ['طرق الدفع والتمويل', 'Payment and finance'], location: ['الموقع', 'Location'],
  design: ['التصميم والمساحات', 'Design and layout'], quality: ['الجودة والتشطيب', 'Quality and finish'], delivery: ['موعد التسليم', 'Handover date'],
  availability: ['التوفر', 'Availability'], service: ['التعامل والخدمة', 'Service'], trust: ['الثقة بالمطور', 'Trust in the developer'], other: ['أخرى', 'Other'],
};
export const topicWord = (t: string, l: StandardLanguage) => (TOPIC[t] ? pick(TOPIC[t], l) : t);

export const KIND: Record<'comment' | 'message', Pair> = { comment: ['تعليق', 'Comment'], message: ['رسالة خاصة', 'Private message'] };

/** What Wassel can do on a platform once it is switched on, and why not otherwise (a reason that stays visible, P13.S7.2). */
export function platformCan(platform: string, action: EngagementAction): boolean {
  return engagementSwitch(platform, action);
}
export function unsupported(platform: string, action: EngagementAction): boolean {
  return Boolean(ENGAGEMENT_UNSUPPORTED[platform as EngagementPlatform]?.includes(action));
}
export function replyOffReason(platform: string, kind: 'comment' | 'message', l: StandardLanguage): string {
  const action: EngagementAction = kind === 'message' ? 'messages' : 'reply';
  if (unsupported(platform, action)) {
    return kind === 'message'
      ? pick([`${platformWord(platform, 'ar')} لا تتيح الرد على الرسائل الخاصة من خارج تطبيقها.`, `${platformWord(platform, 'en')} does not let other apps reply to private messages.`], l)
      : pick([`${platformWord(platform, 'ar')} لا تتيح الرد على التعليقات من خارج تطبيقها.`, `${platformWord(platform, 'en')} does not let other apps reply to comments.`], l);
  }
  return pick([`الرد من وصل على ${platformWord(platform, 'ar')} لم يُفعَّل لشركتك بعد. رد من تطبيق المنصة، وسيظهر ردك هنا.`,
    `Replying from Wassel on ${platformWord(platform, 'en')} is not switched on for your company yet. Reply in the platform's app and your reply will show here.`], l);
}
export function hideOffReason(platform: string, l: StandardLanguage): string {
  if (unsupported(platform, 'hide')) {
    return pick([`${platformWord(platform, 'ar')} لا تتيح إخفاء التعليقات من خارج تطبيقها.`, `${platformWord(platform, 'en')} does not let other apps hide comments.`], l);
  }
  return pick([`إخفاء التعليقات من وصل على ${platformWord(platform, 'ar')} لم يُفعَّل لشركتك بعد.`,
    `Hiding comments from Wassel on ${platformWord(platform, 'en')} is not switched on for your company yet.`], l);
}

/** The reason a step was refused, in plain words with what to do (W4). */
const REASON: Record<string, Pair> = {
  forbidden: ['ليست لديك صلاحية لهذا. اطلبها من مسؤول مساحة التسويق.', 'You do not have permission for this. Ask a Marketing workspace administrator.'],
  signed_out: ['انتهت جلستك. سجّل دخولك من جديد ثم أعد المحاولة.', 'Your session ended. Sign in again, then try again.'],
  no_answer: ['لا يوجد اتصال. لم يتغير شيء؛ أعد المحاولة.', 'No connection. Nothing changed; try again.'],
  mkt_eng_missing: ['لم تعد هذه المحادثة في صندوقك. ربما أُسندت لغيرك.', 'This conversation is no longer in your inbox. It may have been assigned to someone else.'],
  mkt_eng_busy: ['ما زال الرد السابق يُرسل. انتظر لحظة ثم أعد المحاولة.', 'The last reply is still being sent. Wait a moment, then try again.'],
  mkt_eng_empty: ['اكتب الرد أولًا.', 'Write the reply first.'],
  mkt_eng_long: ['الرد أطول من الحد الذي تقبله المنصات (2,000 حرف). اختصره ثم أرسله.', 'The reply is longer than the platforms take (2,000 characters). Shorten it, then send.'],
  mkt_eng_no_account: ['الحساب الذي وصلت عليه هذه المحادثة لم يعد متصلًا بوصل. أعد ربطه من حسابات النشر.', 'The account this arrived on is no longer connected to Wassel. Reconnect it from publishing accounts.'],
  reconnect: ['الحساب يحتاج إلى إعادة ربط قبل أن يرد وصل منه. أعد ربطه من حسابات النشر ثم أعد المحاولة.', 'The account needs reconnecting before Wassel can reply from it. Reconnect it from publishing accounts, then try again.'],
  not_enabled: ['هذه الخطوة لم تُفعَّل على هذه المنصة لشركتك بعد.', 'This step is not switched on for this platform for your company yet.'],
  outside_window: ['مرّ أكثر من 24 ساعة على آخر رسالة من هذا الشخص، فلم تعد المنصة تقبل الرد. سيصلك ما يكتبه بعد ذلك هنا.', 'More than 24 hours have passed since this person last wrote, so the platform no longer accepts a reply. Anything they write next arrives here.'],
  not_changed: ['لم يتغير التعليق في المنصة. أعد المحاولة.', 'The comment did not change on the platform. Try again.'],
  reconnect_hide: ['الحساب يحتاج إلى إعادة ربط قبل أن يغيّر وصل هذا التعليق. أعد ربطه من حسابات النشر ثم أعد المحاولة.', 'The account needs reconnecting before Wassel can change this comment. Reconnect it from publishing accounts, then try again.'],
  not_sent: ['لم يُرسل الرد. نصّك ما زال هنا؛ أعد المحاولة.', 'The reply was not sent. Your text is still here; try again.'],
  mkt_eng_already_sent: ['أُرسل هذا الشخص إلى المبيعات من قبل.', 'This person was already sent to Sales.'],
  mkt_eng_phone: ['اكتب رقم جوال صحيحًا حتى يتصل به فريق المبيعات.', 'Write a valid mobile number so Sales can call.'],
  mkt_eng_sales_refused: ['لم تقبل المبيعات هذا الرقم؛ ربما يعود لجهة اتصال محفوظة بعيدًا عن العملاء. راجع الرقم أو اسأل مدير المبيعات.', 'Sales did not take this number; it may belong to a contact kept apart from clients. Check the number or ask the Sales manager.'],
  mkt_eng_project: ['هذا المشروع لم يعد موجودًا. اختر مشروعًا آخر أو اتركه فارغًا.', 'This project no longer exists. Choose another or leave it empty.'],
  mkt_eng_person: ['هذا الشخص لم يعد يعمل في مساحة التسويق. اختر شخصًا آخر.', 'This person no longer works in Marketing. Choose someone else.'],
  mkt_eng_analysis_off: ['قراءة الآراء بالذكاء الاصطناعي متوقفة لشركتك. يشغّلها من يملك صلاحية إعدادات التفاعل.', 'Reading opinions with AI is off for your company. Someone with Engagement settings can turn it on.'],
  not_configured: ['قراءة الآراء بالذكاء الاصطناعي غير مهيأة على الخادم بعد. أبلغ مسؤول النظام.', 'AI reading is not set up on the server yet. Tell your system administrator.'],
  budget_reached: ['بلغت شركتك حد استخدام الذكاء الاصطناعي لهذا الشهر. يرفعه المسؤول من إعدادات استخدام الذكاء الاصطناعي.', 'Your company reached this month\'s AI limit. An administrator can raise it in AI use settings.'],
  nothing_to_summarise: ['لم يُكتب شيء في هذه الفترة، فلا يوجد ما يُلخَّص.', 'Nothing was said in this period, so there is nothing to summarise.'],
  not_read: ['تعذّرت قراءة التعليقات الآن. لم يتغير شيء؛ أعد المحاولة.', 'The comments could not be read just now. Nothing changed; try again.'],
  not_written: ['تعذّرت كتابة الملخص الآن. لم يتغير شيء؛ أعد المحاولة.', 'The summary could not be written just now. Nothing changed; try again.'],
  mkt_eng_period: ['اختر فترة لا تزيد على سنة.', 'Choose a period of up to a year.'],
  mkt_eng_other_client: ['هذه المحادثة تحت منشور عميل تسويق آخر، فلا تذهب إلى مبيعات شركتك. تواصل مع ذلك العميل ليتابعها.', 'This conversation is under another marketing client\'s post, so it does not go to your company\'s Sales. Pass it to that client.'],
  mkt_eng_phone_shared: ['أكثر من عميل في المبيعات يحمل هذا الرقم. اسأل مدير المبيعات ليوحّدهم، ثم أعد المحاولة.', 'More than one Sales client has this number. Ask the Sales manager to merge them, then try again.'],
  mkt_eng_summary_scope: ['الملخص يقرأ كل محادثات الفترة، فيكتبه من يرى الوارد كله.', 'A summary reads every conversation of the period, so it is written by someone who sees the whole inbox.'],
  hourly_cap: ['بلغت القراءة حدها لهذه الساعة. أعد المحاولة بعد قليل.', 'Reading reached its limit for this hour. Try again a little later.'],
  feature_paused: ['أوقف المسؤول قراءة الآراء بالذكاء الاصطناعي مؤقتًا. يعيد تشغيلها من إعدادات استخدام الذكاء الاصطناعي.', 'An administrator paused AI reading. They can resume it in AI use settings.'],
  feature_not_offered: ['قراءة الآراء بالذكاء الاصطناعي ليست ضمن باقة شركتك.', 'AI reading is not part of your company\'s plan.'],
  unavailable: ['خدمة الذكاء الاصطناعي لا تجيب الآن. لم يتغير شيء؛ أعد المحاولة بعد قليل.', 'The AI service is not answering just now. Nothing changed; try again in a little while.'],
};
const FALLBACK: Pair = ['تعذّر إكمال الخطوة. لم يتغير شيء؛ أعد المحاولة.', 'That did not work. Nothing changed; try again.'];

export function reasonText(error: unknown, l: StandardLanguage): string {
  const reason = error instanceof EngagementError ? error.reason : null;
  if (reason && REASON[reason]) return pick(REASON[reason], l);
  if (reason && /budget/.test(reason)) return pick(REASON.budget_reached!, l);
  return pick(FALLBACK, l);
}
export const reasonOf = (error: unknown) => (error instanceof EngagementError ? error.reason : null);

// ---------------------------------------------------------------- times (B6.3, B6.4, B6.8)
function valid(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}
const clock = (date: Date, l: StandardLanguage) => formatTime(toTimeValue(date), l);

/** «اليوم 4:30 م», «أمس 9:12 م», else «الاثنين 16 نوفمبر · 4:30 م». */
export function whenText(iso: string | null | undefined, l: StandardLanguage, now = new Date()): string {
  const date = valid(iso);
  if (!date) return '';
  const day = toDateValue(date);
  const today = toDateValue(now);
  if (day === today) return `${l === 'ar' ? 'اليوم' : 'Today'} ${clock(date, l)}`;
  if (day === addDays(today, -1)) return `${l === 'ar' ? 'أمس' : 'Yesterday'} ${clock(date, l)}`;
  return formatFull(date, now, l);
}

/** A list row's time: the clock today, «أمس» yesterday, else the day and month. */
export function listTime(iso: string | null | undefined, l: StandardLanguage, now = new Date()): string {
  const date = valid(iso);
  if (!date) return '';
  const day = toDateValue(date);
  const today = toDateValue(now);
  if (day === today) return clock(date, l);
  if (day === addDays(today, -1)) return l === 'ar' ? 'أمس' : 'Yesterday';
  return formatDate(day, now, l).replace(/^\S+\s/, '');
}

/** A day of the analysis (YYYY-MM-DD) as «16 نوفمبر». */
export const dayShort = (day: string, l: StandardLanguage, now = new Date()) => formatDate(day, now, l).replace(/^\S+\s/, '');

export const personName = (p: { name_ar: string | null; name_en: string | null } | null | undefined, l: StandardLanguage) =>
  p ? (l === 'ar' ? p.name_ar ?? p.name_en : p.name_en ?? p.name_ar) ?? '' : '';

/**
 * A count with its noun in natural Arabic agreement (ARABIC-WRITING rule 4): 1 and 2 by the noun's own forms, 3–10 the
 * plural, 11 and above the singular accusative. English: singular or plural.
 * forms: [one, two, plural (3–10), many (11+, accusative)], [one, many] in English.
 */
export function counted(n: number, ar: [string, string, string, string], en: [string, string], l: StandardLanguage): string {
  if (l !== 'ar') return `${n} ${n === 1 ? en[0] : en[1]}`;
  if (n === 1) return ar[0];
  if (n === 2) return ar[1];
  const r = n % 100;
  return `${n} ${r >= 3 && r <= 10 ? ar[2] : ar[3]}`;
}
