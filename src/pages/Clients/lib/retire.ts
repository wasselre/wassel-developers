/**
 * Retiring a client, shared by the client page («الأدوات» › «تقاعد») and the records screens, which offer it where a
 * client's delete is held because other records link to it (DHI-BW-4). The window is components/retire/RetireWindow.
 * Retire is the store's retireClient: it marks
 * the client retired (hidden from lists and counts, not deleted), and the database cancels its open follow-ups
 * (trigger records_cancel_followups_on_retire).
 */
import { saveConflictText } from '@/lib/parties/errors';
import type { SaveResult } from '@/types';

export const RETIRE_TEXT = {
  ar: {
    retire: 'تقاعد',
    retireTitle: 'تقاعد هذا العميل؟',
    // BW4-BW-4: the count is what this browser holds; the database cancels every open follow-up, so with none counted
    // it still says they are cancelled, if there are any, and a count shown is a floor («على الأقل»).
    retireConsequence: (n: number) => `سيُخفى العميل من القوائم والأعداد وتُلغى متابعاته المفتوحة ${n ? `(${n === 1 ? 'واحدة' : n === 2 ? 'اثنتان' : n} على الأقل)` : 'إن وُجدت'}. يظهر تلقائيًا إذا راسلنا.`,
    retireAction: 'تقاعد العميل',
    reason: 'السبب',
    reasonFirst: 'اكتب السبب أولاً.',
    returnOn: 'تاريخ الرجوع',
    optional: 'اختياري',
    returnHint: 'في ذلك اليوم يعود العميل نشطًا وتصل متابعة إلى مستشاره. لا تصل للعميل أي رسالة.',
    by: 'بواسطة',
    returns: 'تاريخ الرجوع',
    queued: 'لم يُؤكَّد الحفظ بعد: لا يوجد اتصال. سنحفظه عند عودة الاتصال.',
    notSaved: 'لم يُحفظ: لم نجد العميل. أعد تحميل الصفحة وحاول مرة أخرى.',
    retiredDone: (name: string) => `أخفينا ${name} من القوائم والأعداد`,
  },
  en: {
    retire: 'Retire',
    retireTitle: 'Retire this client?',
    retireConsequence: (n: number) => `They will be hidden from lists and counts (not deleted), and ${n ? `their open follow-ups (at least ${n})` : 'any open follow-ups they have'} will be cancelled. They will reappear automatically if they message us.`,
    retireAction: 'Retire the client',
    reason: 'Reason',
    reasonFirst: 'Write the reason first.',
    returnOn: 'Return to them on',
    optional: 'Optional',
    returnHint: 'On that day they are active again and their sales rep gets a follow-up. The client gets no message.',
    by: 'Retired by',
    returns: 'Returns on',
    queued: 'Not confirmed yet: no connection. It will be saved when the connection is back.',
    notSaved: 'Not saved: the client was not found. Reload the page and try again.',
    retiredDone: (name: string) => `Client retired: ${name}`,
  },
} as const;

/** What a save that did not happen says (a conflict, kept on this device, or not saved). */
export function retireFailureText(result: SaveResult | null, lang: 'ar' | 'en'): string {
  const t = RETIRE_TEXT[lang];
  return result?.status === 'conflict' ? saveConflictText(result, lang === 'ar')
    : result?.status === 'queued' ? t.queued
      : t.notSaved;
}

/** Follow-up states the database cancels when a client is retired (trigger records_cancel_followups_on_retire). */
const OPEN_FOLLOWUP = new Set(['open', 'in_progress', 'scheduled']);

/**
 * Whether the retire trigger cancels this follow-up, read as the trigger reads it: `data->>'client_id'` equals the
 * client's id as text, and `COALESCE(NULLIF(data->>'followup_status', ''), 'open')` is open, in progress or scheduled.
 * `->>` gives a JSON string as itself and anything else as its JSON text, so only a plain string can match.
 */
export function cancelledOnRetire(data: Record<string, unknown>, clientId: string): boolean {
  const text = (value: unknown) => (value === undefined || value === null ? null : typeof value === 'string' ? value : JSON.stringify(value));
  if (text(data.client_id) !== clientId) return false;
  const status = text(data.followup_status);
  return OPEN_FOLLOWUP.has(status === null || status === '' ? 'open' : status);
}

/** The clients list's word for the day a retired client returns, with its year, so a day far away is noticed. */
export function returnDayText(day: string, isAr: boolean): string {
  const date = new Date(`${day}T12:00:00+03:00`);
  if (Number.isNaN(date.getTime())) return '';
  const words = date.toLocaleDateString(isAr ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' });
  return `${isAr ? 'يعود في' : 'Returns'} ${words}`;
}
