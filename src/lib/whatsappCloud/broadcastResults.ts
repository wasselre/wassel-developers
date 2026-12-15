// A broadcast's results per recipient (docs/whatsapp/workspace.md, «الحملات»): the groups the page counts and
// filters by, and why a message did not reach someone, in plain words.
//
// Meta's codes and their meaning: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
// (read 15 Dec 2026). Our own codes come from the send (api/_lib/whatsappCloud/broadcasts.ts) and the claim's skips.

export type ResultGroup = 'all' | 'waiting' | 'reached' | 'delivered' | 'read' | 'replied' | 'failed' | 'skipped';

export interface BroadcastReport {
  total: number;
  waiting: number;
  reached: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  /** Of the failed, those whose reason can pass: they may be sent the broadcast again. */
  retryable: number;
  skipped: number;
}

export interface BroadcastRecipient {
  chat_record_id: string | null;
  chat_wid: string;
  name: string | null;
  status: 'pending' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';
  error: Record<string, unknown> | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  failed_at: string | null;
  replied_at: string | null;
  updated_at: string;
}

/** «+966 50 123 4567» for a phone conversation; a business-scoped id stays as Meta gave it. */
export function recipientNumber(chatWid: string): string {
  if (chatWid.startsWith('bsuid:')) return chatWid.slice('bsuid:'.length);
  const digits = chatWid.split('@')[0] ?? '';
  if (/^966\d{9}$/.test(digits)) return `+966 ${digits.slice(3, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
  return digits ? `+${digits}` : chatWid;
}

/** The latest thing that happened to this recipient and when: the time the row shows. */
export function recipientMoment(row: BroadcastRecipient): string | null {
  if (row.status === 'failed') return row.failed_at ?? row.updated_at;
  if (row.status === 'read') return row.read_at ?? row.updated_at;
  if (row.status === 'delivered') return row.delivered_at ?? row.updated_at;
  if (row.status === 'sent') return row.sent_at ?? row.updated_at;
  if (row.status === 'skipped') return row.updated_at;
  return null;
}

type Words = [string, string];

/** Meta's failure codes a broadcast can meet, each with what it means for the sender and what to do. */
const META: Record<number, Words> = {
  131026: ["This number can't receive it: it is not on WhatsApp, or the customer hasn't updated WhatsApp or accepted its terms.", 'لا يستقبل هذا الرقم الرسالة: ليس على واتساب، أو لم يحدّث العميل التطبيق أو يقبل شروطه.'],
  131049: ['Meta held back this marketing message to keep the customer from getting too many. A broadcast a day or more later can reach them.', 'لم ترسلها ميتا كي لا تكثر الرسائل التسويقية على هذا العميل، وقد تصله رسالة جماعية بعد يوم أو أكثر.'],
  131050: ['The customer turned off marketing messages in WhatsApp. Marketing broadcasts now leave them out until they turn them back on.', 'أوقف العميل الرسائل التسويقية من واتساب، فلن تصله الرسائل الجماعية التسويقية حتى يعيد تفعيلها.'],
  130472: ["Meta left this customer out as part of its marketing experiment. It isn't a fault in the line.", 'استبعدت ميتا هذا العميل ضمن تجربة لها على الرسائل التسويقية، وليس في الخط خلل.'],
  131048: ['Meta limited this line because customers blocked or reported it. Check the line\'s quality in Lines.', 'قيّدت ميتا هذا الخط لأن عملاء حظروه أو أبلغوا عنه. راجع جودة الخط في «الخطوط».'],
  131056: ['Too many messages to this customer in a short time. A later broadcast can reach them.', 'رسائل كثيرة إلى هذا العميل في وقت قصير، وقد تصله رسالة جماعية لاحقة.'],
  130429: ["The line reached Meta's sending speed when this customer's turn came.", 'بلغ الخط حد سرعة الإرسال لدى ميتا حين جاء دور هذا العميل.'],
  131042: ["Meta refused it over payment: check the card on the WhatsApp account at Meta.", 'رفضتها ميتا لمشكلة في الدفع. راجع البطاقة على حساب واتساب لدى ميتا.'],
  131031: ['Meta has restricted this WhatsApp account. Check its status at Meta.', 'قيّدت ميتا حساب واتساب هذا. راجع حالته لدى ميتا.'],
  368: ['Meta has restricted this WhatsApp account for a policy breach. Check its status at Meta.', 'قيّدت ميتا حساب واتساب هذا لمخالفة سياساتها. راجع حالته لدى ميتا.'],
  131064: ["Meta limited marketing on this account because templates were in the wrong category. It lifts after Meta's period.", 'قيّدت ميتا التسويق على هذا الحساب لأن قوالب صُنّفت في غير فئتها، ويُرفع القيد بعد المدة التي تحددها ميتا.'],
  131063: ['Marketing templates are switched off for this account at Meta.', 'القوالب التسويقية موقوفة لهذا الحساب لدى ميتا.'],
  131066: ["Meta didn't deliver it because of the template's quality or its price setting.", 'لم توصلها ميتا بسبب جودة القالب أو إعداد سعره.'],
  131021: ["The customer's number is the line's own number.", 'رقم العميل هو رقم الخط نفسه.'],
  131037: ["The line's display name isn't approved by Meta yet.", 'لم توافق ميتا على اسم الخط الظاهر بعد.'],
  131045: ['The line is not registered with Meta. Check it in Lines.', 'الخط غير مسجّل لدى ميتا. راجعه في «الخطوط».'],
  133010: ['The line is not registered with Meta. Check it in Lines.', 'الخط غير مسجّل لدى ميتا. راجعه في «الخطوط».'],
  131057: ['The WhatsApp account was in maintenance at Meta at that moment.', 'كان حساب واتساب في صيانة لدى ميتا في تلك اللحظة.'],
  131016: ["Meta's service was down at that moment.", 'تعطّلت خدمة ميتا في تلك اللحظة.'],
  131000: ["Meta didn't say why.", 'لم تذكر ميتا السبب.'],
  131005: ["The line's access at Meta was removed. Connect it again in Lines.", 'أُلغي إذن الخط لدى ميتا. اربطه من جديد في «الخطوط».'],
  131053: ["Meta couldn't take the template's header file. Check the file in Templates.", 'لم تقبل ميتا ملف عنوان القالب. راجع الملف في «القوالب».'],
  131051: ["Meta doesn't support this kind of message.", 'لا تدعم ميتا هذا النوع من الرسائل.'],
  131008: ['A value the template needs was missing. Open the broadcast and check its values.', 'نقصت قيمة يحتاجها القالب. افتح الرسالة وراجع قيمها.'],
  131009: ['A value in the template is not valid. Open the broadcast and check its values.', 'قيمة في القالب غير صالحة. افتح الرسالة وراجع قيمها.'],
  132000: ["The number of values doesn't match the template. Open the broadcast and check its values.", 'عدد القيم لا يطابق القالب. افتح الرسالة وراجع قيمها.'],
  132012: ["A value isn't in the form the template expects. Open the broadcast and check its values.", 'قيمة ليست بالصيغة التي يطلبها القالب. افتح الرسالة وراجع قيمها.'],
  132018: ["Meta refused the template's values. Open the broadcast and check them.", 'رفضت ميتا قيم القالب. افتح الرسالة وراجعها.'],
  132001: ["The template isn't approved in this language, or no longer exists at Meta.", 'القالب غير معتمد بهذه اللغة، أو لم يعد موجوداً لدى ميتا.'],
  132005: ['The template text is too long once the values are filled in.', 'نص القالب أطول من المسموح بعد تعبئة القيم.'],
  132007: ["The template breaks one of WhatsApp's rules.", 'يخالف القالب إحدى سياسات واتساب.'],
  132015: ['Meta paused the template for low quality. Edit it in Templates.', 'أوقفت ميتا القالب لضعف جودته. عدّله من «القوالب».'],
  132016: ['Meta disabled the template for good. Make a new one with different text.', 'عطّلت ميتا القالب نهائياً. أنشئ قالباً جديداً بنص مختلف.'],
  131047: ['The conversation window was closed. Only an approved template can be sent.', 'نافذة المحادثة مغلقة، ولا يُرسل فيها إلا قالب معتمد.'],
  470: ['The conversation window was closed. Only an approved template can be sent.', 'نافذة المحادثة مغلقة، ولا يُرسل فيها إلا قالب معتمد.'],
};

/** Our own codes: a send refused before Meta, and recipients the claim left out. */
const OURS: Record<string, Words> = {
  LINE_NOT_ACTIVE: ['The official line was not active when this customer\'s turn came.', 'لم يكن الخط الرسمي مفعّلاً حين جاء دور هذا العميل.'],
  LINE_REFUSED: ['Meta refused the line. Check it in Lines.', 'رفضت ميتا الخط. راجعه في «الخطوط».'],
  RECIPIENT_UNAVAILABLE: ["This number can't receive WhatsApp messages.", 'لا يستقبل هذا الرقم رسائل واتساب.'],
  RATE_LIMITED: ["The line reached Meta's sending speed.", 'بلغ الخط حد سرعة الإرسال لدى ميتا.'],
  META_UNAVAILABLE: ["Meta's service was down at that moment.", 'تعطّلت خدمة ميتا في تلك اللحظة.'],
  TEMPLATE_REFUSED: ['Meta refused the template.', 'رفضت ميتا القالب.'],
  TEMPLATE_IN_REVIEW: ['The template was back in review at Meta.', 'كان القالب قيد المراجعة لدى ميتا.'],
  TEMPLATE_FILE_MISSING: ["The template's header file was missing.", 'لم يكن ملف عنوان القالب موجوداً.'],
  TEMPLATE_FILE_NEEDED: ["The template's header file was missing.", 'لم يكن ملف عنوان القالب موجوداً.'],
  TEMPLATE_VALUES_CHANGED: ['The template changed and asks for different values.', 'تغيّر القالب وصار يطلب قيماً أخرى.'],
  WINDOW_CLOSED: ['The conversation window was closed.', 'كانت نافذة المحادثة مغلقة.'],
};

const SKIPPED: Record<string, Words> = {
  opted_out: ['Left out: the customer asked to stop messages.', 'لم تُرسل: طلب العميل إيقاف الرسائل.'],
  client_retired: ["Left out: the customer's record was closed.", 'لم تُرسل: أُغلق سجل العميل.'],
  cancelled: ['Left out: the broadcast was stopped before their turn.', 'لم تُرسل: أُوقفت الرسالة الجماعية قبل دوره.'],
  broadcast_stopped: ['Left out: the broadcast was stopped before their turn.', 'لم تُرسل: أُوقفت الرسالة الجماعية قبل دوره.'],
  template_changed: ['Left out: the template changed before their turn.', 'لم تُرسل: تغيّر القالب قبل دوره.'],
  marketing_off: ['Left out: the customer turned off marketing messages in WhatsApp.', 'لم تُرسل: أوقف العميل الرسائل التسويقية من واتساب.'],
  no_consent: ['Left out: the customer has not agreed to marketing messages.', 'لم تُرسل: لم يوافق العميل على الرسائل التسويقية.'],
};

/** Failures that can pass (Meta held it back, too many in a short time, the sending speed, Meta down or in
 * maintenance, no reason given, the line not active at their turn). The database keeps the same list
 * (app_private.wa_broadcast_retryable, migration 20261221100000). */
export const RETRYABLE: ReadonlySet<string> = new Set(['131049', '131056', '130429', '131057', '131016', '131000', 'LINE_NOT_ACTIVE', 'RATE_LIMITED', 'META_UNAVAILABLE']);

/** Whether a failed recipient may be sent the broadcast again. */
export function isRetryable(row: Pick<BroadcastRecipient, 'status' | 'error'>): boolean {
  if (row.status !== 'failed') return false;
  const code = row.error?.meta_code ?? row.error?.code;
  return code !== null && code !== undefined && RETRYABLE.has(String(code));
}

/** Why this recipient was not reached, in plain words; null when nothing went wrong. */
export function recipientReason(row: Pick<BroadcastRecipient, 'status' | 'error'>, ar: boolean): string | null {
  if (row.status !== 'failed' && row.status !== 'skipped') return null;
  const error = row.error ?? {};
  const pick = (words: Words | undefined) => words ? words[ar ? 1 : 0] : null;
  if (row.status === 'skipped') {
    return pick(SKIPPED[String(error.reason ?? '')]) ?? (ar ? 'لم تُرسل إلى هذا العميل.' : 'Not sent to this customer.');
  }
  const metaCode = Number(error.meta_code ?? error.code);
  const fromMeta = Number.isInteger(metaCode) ? pick(META[metaCode]) : null;
  if (fromMeta) return fromMeta;
  const ours = typeof error.code === 'string' ? pick(OURS[error.code]) : null;
  if (ours) return ours;
  // A code we have no words for yet: say it plainly, with Meta's number so support can look it up.
  const shown = Number.isInteger(metaCode) ? metaCode : typeof error.code === 'string' ? error.code : null;
  return shown !== null
    ? (ar ? `لم تصل، ولم توضح ميتا السبب (الرمز ${shown}).` : `Not delivered; Meta gave no reason (code ${shown}).`)
    : (ar ? 'لم تصل، ولم توضح ميتا السبب.' : 'Not delivered; Meta gave no reason.');
}
