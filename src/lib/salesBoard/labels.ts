/**
 * The manager board's wording, in one place, and the small display rules the screen needs. Every
 * lookup tolerates a value the database adds later: an unknown rule shows as its key, never as a
 * blank. Nothing here computes a number; it only says what the database returned.
 */
import type { Attention, AlarmUrgency, BoardAlarm, StageKey } from './client';

type Pair = [en: string, ar: string];
const pick = (p: Pair, isAr: boolean) => p[isAr ? 1 : 0];

interface RuleWords { title: Pair; why: Pair }
export const RULES: Record<string, RuleWords> = {
  customer_waiting: { title: ['Customer waiting for a reply', 'عميل ينتظر الرد'], why: ['A customer’s message is past its reply deadline.', 'رسالة عميل تجاوزت مهلة الرد.'] },
  missed_call: { title: ['Missed call not returned', 'مكالمة فائتة بلا معاودة'], why: ['The customer called and was not called back in time.', 'اتصل العميل ولم يُعاود الاتصال به في الوقت.'] },
  new_lead_waiting: { title: ['New lead not called', 'عميل جديد لم يُتصل به'], why: ['A new lead is past the first-call deadline.', 'عميل جديد تجاوز مهلة أول اتصال.'] },
  task_overdue: { title: ['Task overdue', 'مهمة متأخرة'], why: ['An open task is well past its time.', 'مهمة مفتوحة تجاوزت موعدها.'] },
  task_postponed: { title: ['Task postponed again and again', 'مهمة أُجّلت مراراً'], why: ['A person keeps moving this task later.', 'يؤجل الموظف هذه المهمة مرة بعد مرة.'] },
  visit_result_missing: { title: ['Visit with no result', 'زيارة بلا نتيجة'], why: ['The visit time passed with no visit and no no-show recorded.', 'مضى موعد الزيارة ولم تُسجَّل زيارة ولا عدم حضور.'] },
  no_next_step: { title: ['Client with no next step', 'عميل بلا خطوة تالية'], why: ['An active client has no open task and no coming appointment.', 'عميل نشط بلا مهمة مفتوحة ولا موعد قادم.'] },
  reservation_hold_ending: { title: ['Reservation hold ending', 'مدة الحجز تنتهي'], why: ['The hold on this unit ends soon, or has ended.', 'مدة حجز هذه الوحدة تنتهي قريباً أو انتهت.'] },
  reservation_unconfirmed: { title: ['Receipt waiting for confirmation', 'إيصال بانتظار التأكيد'], why: ['The customer’s receipt is in and the reservation is not confirmed.', 'وصل إيصال العميل ولم يُؤكَّد الحجز.'] },
  financing_decision: { title: ['Decision needed after the bank', 'قرار مطلوب بعد رد البنك'], why: ['The bank refused, or the valuation is below the price.', 'رفض البنك أو جاء التقييم أقل من السعر.'] },
  financing_stalled: { title: ['Financing not moving', 'التمويل لا يتحرك'], why: ['No financing step has been recorded for too long.', 'لم تُسجَّل خطوة تمويل منذ مدة طويلة.'] },
  transfer_overdue: { title: ['Title transfer date passed', 'موعد الإفراغ مضى'], why: ['The scheduled transfer date passed and it is not done.', 'مضى موعد الإفراغ ولم يتم.'] },
  handover_overdue: { title: ['Handover date passed', 'موعد التسليم مضى'], why: ['The planned handover date passed and the keys are not handed over.', 'مضى موعد التسليم ولم تُسلَّم المفاتيح.'] },
  handover_unplanned: { title: ['No handover date', 'لا موعد للتسليم'], why: ['The sale is done and no handover date is set.', 'تم البيع ولم يُحدَّد موعد التسليم.'] },
  refund_pending: { title: ['Client’s money not settled', 'مبلغ العميل لم يُسوَّ'], why: ['A cancelled deal still has money to refund, move or decide on.', 'طُلب استرداد ولم يُصرف بعد.'] },
  deal_stalled: { title: ['Deal not moving', 'صفقة لا تتحرك'], why: ['No step has been recorded on this deal for too long.', 'لم تُسجَّل خطوة على هذه الصفقة منذ مدة طويلة.'] },
  contact_unlinked: { title: ['Contact with no client', 'تواصل بلا عميل'], why: ['Someone wrote or called and the app could not tell which client it is.', 'تواصل شخص ولم يحدد النظام أي عميل هو.'] },
};
export const ruleTitle = (rule: string, isAr: boolean) => (RULES[rule] ? pick(RULES[rule]!.title, isAr) : rule);
export const ruleWhy = (rule: string, isAr: boolean) => (RULES[rule] ? pick(RULES[rule]!.why, isAr) : '');

const URGENCY: Record<AlarmUrgency, Pair> = { now: ['Now', 'الآن'], today: ['Today', 'اليوم'], watch: ['Watch', 'للمتابعة'], system: ['System', 'النظام'] };
export const URGENCIES: AlarmUrgency[] = ['now', 'today', 'watch', 'system'];
export const urgencyLabel = (u: string, isAr: boolean) => (URGENCY[u as AlarmUrgency] ? pick(URGENCY[u as AlarmUrgency], isAr) : u);

const ESCALATION: Record<string, Pair> = { time: ['Not fixed in time', 'لم يُعالج في وقته'], repeat_client: ['This client’s alarms keep coming', 'تنبيهات هذا العميل تتكرر'] };
export const escalationLabel = (r: string | null, isAr: boolean) => (r ? (ESCALATION[r] ? pick(ESCALATION[r]!, isAr) : r) : '');

export const EXCEPTION_REASONS: Array<[string, ...Pair]> = [
  ['customer_asked_later', 'The customer asked for a later date', 'العميل طلب التواصل لاحقاً'],
  ['waiting_internal', 'Waiting for a decision inside the company', 'بانتظار قرار داخل الشركة'],
  ['customer_travelling', 'The customer is travelling', 'العميل مسافر'],
  ['not_a_customer', 'Not a buyer', 'ليس عميل شراء'],
  ['duplicate', 'Duplicate', 'مكرر'],
  ['other', 'Another reason (write it)', 'سبب آخر (اكتبه)'],
];
export const exceptionLabel = (r: string, isAr: boolean) => { const x = EXCEPTION_REASONS.find((e) => e[0] === r); return x ? x[isAr ? 2 : 1] : r; };

const CLOSED: Record<string, Pair> = { cleared: ['Fixed', 'عولج'], dispute_accepted: ['Dispute accepted', 'اعتراض مقبول'], rule_off: ['Rule switched off', 'أُوقفت القاعدة'] };
export const closedLabel = (k: string | null, isAr: boolean) => (k ? (CLOSED[k] ? pick(CLOSED[k]!, isAr) : k) : '');

export const STAGE_TITLE: Record<StageKey, Pair> = {
  new_leads: ['New leads', 'عملاء جدد'], qualified: ['Qualified', 'مؤهلون'], visit: ['Visited', 'زاروا'], reservation: ['Reserved', 'حجزوا'], sale: ['Sold', 'اشتروا'],
};
/** What each stage's list is called in board_events. */
export const STAGE_METRIC: Record<StageKey, string> = { new_leads: 'new_lead', qualified: 'qualified', visit: 'visit', reservation: 'reservation', sale: 'sale' };
/**
 * The list behind a pipeline figure, in unique clients as the figure counts them (migration
 * 20261103300400): the stage, the clients who reached the next stage, or those now in one bucket.
 */
export const stageDrill = (stage: StageKey, part?: { moved: true } | { now: string }) =>
  `stage:${stage}${part ? ('moved' in part ? ':moved' : `:now:${part.now}`) : ''}`;

/** The status a list row carries: an appointment's attendance, a task's timing, a client's place now. */
const ROW_STATUS: Record<string, Pair> = {
  attended: ['Attended', 'حضر'], no_show: ['No-show', 'لم يحضر'], awaiting: ['Awaiting the result', 'بانتظار النتيجة'],
  on_time: ['Done on its day', 'أُنجزت في يومها'], late: ['Done late', 'أُنجزت متأخرة'], not_done: ['Not done', 'لم تُنجز'], pending: ['Still due today', 'مستحقة اليوم'],
  scheduled: ['Scheduled', 'مجدول'], confirmed: ['Confirmed', 'مؤكد'], rescheduled: ['Rescheduled', 'أُعيدت جدولته'], completed: ['Completed', 'مكتمل'],
  cancelled: ['Cancelled', 'ملغي'], draft: ['Requested', 'طلب حجز'], sold: ['Sold', 'مباع'], expired: ['Expired', 'منتهي'],
  open: ['Open', 'مفتوحة'], in_progress: ['In progress', 'قيد التنفيذ'],
};
export const rowStatusLabel = (s: string | null, isAr: boolean) => (!s ? '' : ROW_STATUS[s] ? pick(ROW_STATUS[s]!, isAr) : BUCKET[s] ? pick(BUCKET[s]!, isAr) : s);

const BUCKET: Record<string, Pair> = {
  won: ['Sold', 'تم البيع'], transfer: ['Title transfer', 'الإفراغ'], financing: ['Financing', 'تمويل'], reservation: ['Reservation', 'حجز'],
  reservation_requested: ['Requested a reservation', 'طلب حجز'], visited: ['Visited', 'زار المشروع'], visit_booked: ['Visit booked', 'موعد زيارة'],
  interested: ['Interested', 'مهتم'], new: ['New', 'جديد'], no_answer: ['No answer', 'لا يرد'], lost: ['Lost', 'خاسر'], unqualified: ['Unqualified', 'غير مؤهل'],
  rent: ['Wants to rent', 'يريد إيجار'], searching: ['Unanswered request', 'طلب غير مجاب'], retired: ['Retired', 'مؤرشف'],
};
export const bucketLabel = (b: string, isAr: boolean) => (BUCKET[b] ? pick(BUCKET[b]!, isAr) : b);
export const BUCKET_ORDER = Object.keys(BUCKET);

export const METRIC_LABEL: Record<string, Pair> = {
  new_leads: ['New leads', 'عملاء جدد'], appointments: ['Appointments booked', 'مواعيد محجوزة'], visits: ['Visits', 'زيارات'],
  reservations: ['Reservations confirmed', 'حجوزات مؤكدة'], sales: ['Sales', 'مبيعات'], tasks_on_time: ['Tasks done on their day', 'مهام أُنجزت في يومها'],
  attendance: ['Visit attendance', 'حضور المواعيد'], message_reply: ['WhatsApp replies on time', 'ردود واتساب في الوقت'],
  new_lead_first_call: ['New leads called on time', 'الاتصال بالعملاء الجدد في الوقت'], missed_call_callback: ['Missed calls returned on time', 'معاودة المكالمات الفائتة في الوقت'],
  inbound_call_answer: ['Inbound calls answered', 'الرد على المكالمات الواردة'],
};
export const metricLabel = (m: string, isAr: boolean) => (METRIC_LABEL[m] ? pick(METRIC_LABEL[m]!, isAr) : m);

export const NO_DATA: Pair = ['No data', 'لا توجد بيانات'];
const num = (v: number, isAr: boolean) => v.toLocaleString(isAr ? 'ar-SA' : 'en-GB', { maximumFractionDigits: 1 });

/** A rate as the board says it: "No data" when nothing was measured, "x of y" on a small sample. */
export function rateText(pct: number | null | undefined, done: number, total: number, isAr: boolean): string {
  if (pct === null || pct === undefined || total === 0) return pick(NO_DATA, isAr);
  if (total < 10) return isAr ? `${num(done, true)} من ${num(total, true)}` : `${num(done, false)} of ${num(total, false)}`;
  return `${num(pct, isAr)}${isAr ? '٪' : '%'}`;
}
export const countText = (v: number, isAr: boolean) => num(v, isAr);

/** "Nothing needs you" is said only when the checks have really run. */
export type AttentionState = 'needs_you' | 'nothing' | 'not_checked';
const SWEEP_STALE_MS = 20 * 60_000;
export const attentionCount = (a: Attention) => a.rulings.length + a.escalations.length + a.overdue.length + a.faults.channels.length + a.faults.alerts.length;
export function attentionState(a: Attention, nowMs: number): AttentionState {
  if (attentionCount(a) > 0) return 'needs_you';
  const swept = a.last_sweep_at ? Date.parse(a.last_sweep_at) : NaN;
  return Number.isFinite(swept) && nowMs - swept <= SWEEP_STALE_MS ? 'nothing' : 'not_checked';
}

/** Where an alarm's one fix lives. */
export function alarmLink(a: Pick<BoardAlarm, 'subject_type' | 'subject_id' | 'client_id'>): string | null {
  if (a.subject_type === 'task' && a.subject_id) return `/model/followups/${a.subject_id}`;
  if (a.subject_type === 'reservation' && a.subject_id) return `/sales-workspace/overview?view=deals&deal=${a.subject_id}`;
  return a.client_id ? `/model/clients/${a.client_id}` : null;
}
export const awaitsRuling = (a: BoardAlarm) => a.status === 'disputed' || (a.status === 'snoozed' && !!a.exception && !a.exception.ruling);
