/**
 * The words for a dead WhatsApp line, in both languages (docs/whatsapp/line-alerts.md).
 *
 * Nothing in this product restarts a line by itself, so no sentence here may promise that.
 * A logged-out line (SCAN_QR_CODE) cannot come back by restarting: only the phone can do it.
 */

/** What the server says about a line that is down. */
export interface LineInfo {
  session_name: string;
  label_ar: string;
  label_en: string;
  status: string;
  down_since: string | null;
  needs_relink: boolean;
  failure_kind?: 'banned' | 'outdated' | 'logged_out' | null;
  banned_until?: string | null;
  restriction_kind?: 'timelock' | 'capped' | 'capping_warning' | null;
  restricted_until?: string | null;
  time_zone?: string;
}

export const lineName = (line: LineInfo, isAr: boolean): string => (isAr ? line.label_ar : line.label_en) || line.session_name;

/** When the line dropped, in the company's own time zone, whatever the device's. */
export function formatSince(value: string | null, isAr: boolean, timeZone?: string): string {
  if (!value) return '';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}),
  }).format(at);
}

export function lineDownTitle(line: LineInfo, isAr: boolean): string {
  const name = lineName(line, isAr);
  const since = formatSince(line.down_since, isAr, line.time_zone);
  if (isAr) return since ? `خط واتساب «${name}» مقطوع منذ ${since}` : `خط واتساب «${name}» مقطوع`;
  return since ? `WhatsApp line “${name}” has been down since ${since}` : `WhatsApp line “${name}” is down`;
}

export const lineDownEffect = (isAr: boolean): string => (isAr
  ? 'لا تُرسل منه رسائل ولا تصل، ورسائل المساعد على هذا الخط تنتظر عودته.'
  : 'Nothing goes out or comes in on this line, and the assistant’s messages on it wait until it is back.');

/** What to do, for someone who can fix the line and for someone who has to tell the person who can. */
export function lineDownAction(line: LineInfo, isAr: boolean, canFix: boolean): string {
  if (line.failure_kind === 'banned') {
    const until = formatSince(line.banned_until ?? null, isAr, line.time_zone);
    if (until) return isAr ? `حظر واتساب هذا الرقم حتى ${until}.` : `WhatsApp banned this number until ${until}.`;
    return isAr ? 'حظر واتساب هذا الرقم.' : 'WhatsApp banned this number.';
  }
  if (line.failure_kind === 'outdated') {
    return isAr ? 'البوابة تحتاج تحديثاً، ويعمل وصل على ذلك.' : 'The gateway needs an update; Wassel is updating it.';
  }
  if (line.failure_kind === 'logged_out' || line.needs_relink) {
    if (canFix) return isAr ? 'لا يرجع بإعادة التشغيل: أعد ربطه من جوال الشركة.' : 'A restart cannot bring it back: re-link it from the company phone.';
    return isAr ? 'يحتاج إعادة ربط من جوال الشركة، بلّغ المسؤول عن واتساب.' : 'It needs re-linking from the company phone. Tell whoever manages WhatsApp.';
  }
  if (canFix) return isAr ? 'أعد تشغيله من إعدادات واتساب، وإن طلب رمزاً فأعد ربطه من جوال الشركة.' : 'Restart it from the WhatsApp settings. If it asks for a code, re-link it from the company phone.';
  return isAr ? 'بلّغ المسؤول عن واتساب.' : 'Tell whoever manages WhatsApp.';
}

export const hasNewContactRestriction = (line: LineInfo): boolean => line.restriction_kind === 'timelock' || line.restriction_kind === 'capped';

export function lineRestrictionText(line: LineInfo, isAr: boolean): string {
  if (!hasNewContactRestriction(line)) return '';
  const until = formatSince(line.restricted_until ?? null, isAr, line.time_zone);
  if (until) return isAr
    ? `يقيّد واتساب المحادثات الجديدة على هذا الخط حتى ${until}؛ الردود ما زالت تعمل.`
    : `WhatsApp is limiting new chats on this line until ${until}; replies still work.`;
  return isAr ? 'يقيّد واتساب المحادثات الجديدة على هذا الخط؛ الردود ما زالت تعمل.' : 'WhatsApp is limiting new chats on this line; replies still work.';
}

/** The send endpoints answer a dead line with this code and the line. */
export interface LineDownFailure { code: 'LINE_DOWN'; line: LineInfo }

export const isLineDownFailure = (err: unknown): err is LineDownFailure =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'LINE_DOWN' && typeof (err as { line?: unknown }).line === 'object' && (err as { line?: unknown }).line !== null;

/** The sentence a person sees when their own send met a dead line, or null for any other error. */
export function lineDownSendError(err: unknown, isAr: boolean): string | null {
  if (!isLineDownFailure(err)) return null;
  return isAr
    ? `لم تُرسل الرسالة: ${lineDownTitle(err.line, true)}. أعد الإرسال بعد عودة الخط.`
    : `Not sent: ${lineDownTitle(err.line, false)}. Send it again once the line is back.`;
}

export interface NewContactRestrictionFailure {
  code: 'NEW_CONTACT_SEND_BLOCKED';
  restricted_until?: string | null;
  time_zone?: string;
}

export const isNewContactRestrictionFailure = (err: unknown): err is NewContactRestrictionFailure =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'NEW_CONTACT_SEND_BLOCKED';

export function restrictionSendError(err: unknown, isAr: boolean): string | null {
  if (!isNewContactRestrictionFailure(err)) return null;
  const failure = err as NewContactRestrictionFailure & { result?: { restricted_until?: string | null } };
  const until = formatSince(failure.restricted_until ?? failure.result?.restricted_until ?? null, isAr, failure.time_zone);
  if (isAr) return until
    ? `لم تُرسل الرسالة: لا يمكن مراسلة جهات جديدة حتى ${until}. الردود على العملاء الحاليين ما زالت تعمل.`
    : 'لم تُرسل الرسالة: لا يمكن مراسلة جهات جديدة على هذا الخط الآن. الردود على العملاء الحاليين ما زالت تعمل.';
  return until
    ? `Not sent: new contacts cannot be messaged until ${until}. Replies to existing customers still work.`
    : 'Not sent: new contacts cannot be messaged on this line right now. Replies to existing customers still work.';
}
