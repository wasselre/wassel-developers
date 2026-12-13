/**
 * What a follow-up card on the client's timeline says: the task type (not the
 * model name), its status and call result, why it exists (a call list, a
 * WhatsApp series step, a client message), why it was cancelled, the notes,
 * and what came next after it was done. Pure; TimelineTab only renders.
 */
import { getFollowUpTypeConfig, getOutcome, getSalesProcessConfig } from '@/lib/salesProcess';

export type FollowupTone = 'open' | 'done' | 'cancelled';
export interface FollowupCard {
  title: string;
  status: { label: string; tone: FollowupTone };
  result: string | null;
  badge: string | null;
  /** Short facts, one per line, in reading order. */
  lines: string[];
  /** The date the card is about: when it was done/cancelled, else when it is due. */
  dateISO: string | null;
  datePrefix: string;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const first = (v: unknown): string | null => str(Array.isArray(v) ? v[0] : v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const STATUS: Record<string, [string, string, FollowupTone]> = {
  open: ['مفتوحة', 'Open', 'open'],
  in_progress: ['قيد التنفيذ', 'In progress', 'open'],
  completed: ['مكتملة', 'Completed', 'done'],
  cancelled: ['ملغاة', 'Cancelled', 'cancelled'],
  skipped: ['متخطاة', 'Skipped', 'cancelled'],
};

const CANCEL_REASONS: Record<string, [string, string]> = {
  reply_tracking: ['رسالة العميل تُتابع في الردود على واتساب', 'The client’s message is tracked in WhatsApp replies'],
  owner_request: ['بطلب من الإدارة', 'At the owner’s request'],
  not_a_customer: ['ليس عميلاً', 'Not a client'],
  changed_to_call: ['تحولت إلى مكالمة', 'Changed to a call'],
  maintenance: ['طلب صيانة', 'Maintenance request'],
  reservation_closed: ['أُغلق الحجز', 'Reservation closed'],
  closed_won_project_client: ['عميل مشروع تم البيع له', 'Already a buyer'],
  test_cleanup: ['مهمة تجريبية', 'Test task'],
  superseded: ['استُبدلت بمهمة أحدث', 'Replaced by a newer task'],
  result_corrected: ['صُحّحت النتيجة التي أنشأتها', 'The outcome that made it was corrected'],
  sequence_step_missed: ['فات موعد رسالة السلسلة', 'Series message was missed'],
};

export function followupTypeLabel(key: string | null, isAr: boolean): string {
  const c = getFollowUpTypeConfig(key);
  if (c) return isAr ? c.label_ar : c.label_en;
  return key ?? (isAr ? 'متابعة' : 'Follow-up');
}

function sequenceLabel(key: string | null, isAr: boolean): string | null {
  if (!key) return null;
  const s = getSalesProcessConfig().sequences?.[key];
  return s ? (isAr ? s.label_ar : s.label_en) : key;
}

function resultLabel(value: string | null, isAr: boolean): string | null {
  if (!value) return null;
  const o = getOutcome(value);
  return o ? (isAr ? o.label_ar : o.label_en) : value;
}

/** «التالي: …» — what the engine created when this task was completed. */
function nextLine(next: unknown, isAr: boolean): string | null {
  if (!next || typeof next !== 'object') return null;
  const n = next as Record<string, unknown>;
  const kind = str(n.kind);
  const lead = isAr ? 'التالي: ' : 'Next: ';
  if (kind === 'none') return `${lead}${isAr ? 'لا متابعة' : 'no follow-up'}`;
  if (kind === 'sequence_end') return `${lead}${isAr ? 'انتهت سلسلة الرسائل' : 'the message series ended'}`;
  const type = str(n.type);
  if (!type && !str(n.sequence)) return null;
  const typeText = type ? followupTypeLabel(type, isAr) : '';
  const seq = sequenceLabel(str(n.sequence), isAr);
  return `${lead}${typeText}${seq ? ` — ${seq}` : ''}`;
}

export function describeFollowup(data: Record<string, unknown>, isAr: boolean, updatedAt?: string | null): FollowupCard {
  const statusKey = str(data.followup_status) ?? 'open';
  const [ar, en, tone] = STATUS[statusKey] ?? STATUS.open!;
  const lines: string[] = [];

  const seqKey = str(data.sequence_key);
  const seqStep = num(data.sequence_step);
  const seqSteps = num(data.sequence_steps);
  if (seqKey) {
    const step = seqStep && seqSteps ? (isAr ? ` · الرسالة ${seqStep} من ${seqSteps}` : ` · message ${seqStep} of ${seqSteps}`) : '';
    lines.push(`${isAr ? 'سلسلة واتساب: ' : 'WhatsApp series: '}${sequenceLabel(seqKey, isAr)}${step}`);
  }
  if (str(data.client_messaged_at)) lines.push(isAr ? 'فُتحت لأن العميل راسل على واتساب' : 'Opened because the client messaged on WhatsApp');

  // The day agreed when they were retired (docs/client-retire.md).
  if (data.next_action_rule === 'client_return') {
    const why = str(data.client_return_note);
    lines.push(`${isAr ? 'عاد العميل في التاريخ المتفق عليه' : 'The client returned on the agreed day'}${why ? `${isAr ? '. سبب التقاعد: ' : '. Why they were retired: '}${why}` : ''}`);
  }

  const notes = str(data.outcome_notes) ?? str(data.call_list_note) ?? str(data.notes);
  if (notes) lines.push(notes);

  if (tone === 'cancelled') {
    const reason = str(data.cancel_reason);
    if (reason) {
      const r = CANCEL_REASONS[reason];
      lines.push(`${isAr ? 'سبب الإلغاء: ' : 'Cancelled: '}${r ? (isAr ? r[0] : r[1]) : reason}`);
    }
  }
  if (tone === 'done') {
    // «تصحيح النتيجة»: the old one says what replaced it, the new one what it replaced.
    const to = data.result_corrected_by ? resultLabel(str(data.result_corrected_to), isAr) : null;
    const from = data.corrects_followup_id ? resultLabel(str(data.corrected_result_from), isAr) : null;
    if (to) lines.push(`${isAr ? 'صُحّحت إلى: ' : 'Corrected to: '}${to}`);
    if (from) lines.push(`${isAr ? 'تصحيح لنتيجة: ' : 'Corrects the outcome: '}${from}`);
    const next = to ? null : nextLine(data.default_next_action, isAr);
    if (next) lines.push(next);
  }

  const scheduled = str(data.scheduled_datetime);
  const done = tone === 'done' ? str(data.actual_datetime) ?? str(data.completed_at) ?? updatedAt ?? null
    : tone === 'cancelled' ? str(data.cancelled_at) ?? updatedAt ?? null : null;
  const datePrefix = tone === 'done' ? (isAr ? 'تمت' : 'Done')
    : tone === 'cancelled' ? (isAr ? 'أُلغيت' : 'Cancelled')
    : (isAr ? 'الموعد' : 'Due');

  return {
    title: followupTypeLabel(first(data.followup_type), isAr),
    status: { label: isAr ? ar : en, tone },
    result: resultLabel(str(data.call_result) ?? str(data.outcome), isAr),
    badge: str(data.call_list_badge),
    lines,
    dateISO: done ?? scheduled,
    datePrefix,
  };
}
