/**
 * Words for the review items the WhatsApp assistant leaves for the team (10 Dec 2026): what became a task, and the
 * Sales result a lead status proposes. Shared by the settings screen and the client page.
 */
import { getOutcome } from '@/lib/salesProcess/outcomes';
const LEAD_STATUS: Record<string, [string, string]> = {
  hot: ['Hot: ready to visit or buy soon', 'ساخن: جاهز للزيارة أو الشراء قريباً'],
  warm: ['Warm', 'دافئ'],
  not_now: ['Not now: follow-ups paused', 'ليس الآن: المتابعات متوقفة'],
  lost: ['Lost: follow-ups stopped', 'خسارة: المتابعات توقفت'],
};

/** One line under a review item of a new kind, or null for the older kinds. */
export function reviewKindLine(kind: string, payload: Record<string, unknown>, isAr: boolean): string | null {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  if (kind === 'lead_status') {
    const words = LEAD_STATUS[String(payload.status)];
    const reason = typeof payload.reason === 'string' && payload.reason.trim() ? ` · ${payload.reason.trim()}` : '';
    const outcome = getOutcome(typeof payload.suggested_outcome === 'string' ? payload.suggested_outcome : null);
    const suggested = outcome ? t(` · Suggested result: ${outcome.label_en}`, ` · النتيجة المقترحة: ${outcome.label_ar}`) : '';
    return words ? t(words[0], words[1]) + reason + suggested : null;
  }
  if ((kind === 'question' || kind === 'visit_request' || kind === 'visit_report') && payload.task_id)
    return t('A task is in the work queue for this.', 'أُضيفت مهمة لهذا في قائمة العمل.');
  if (kind === 'reserve_request') {
    const code = typeof payload.unit_code === 'string' && payload.unit_code.trim() ? payload.unit_code.trim() : null;
    return (code ? t(`Unit ${code}. `, `الوحدة ${code}. `) : '') + t('Start or decline it in Reservation requests. Nothing is reserved yet.', 'ابدأه أو ارفضه من طلبات الحجز. لم يُحجز شيء بعد.');
  }
  if (kind === 'callback_request') return t('A call task is in the work queue at the time they asked.', 'أُضيفت مهمة اتصال في قائمة العمل في الوقت الذي طلبه.');
  return null;
}
