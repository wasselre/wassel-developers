/** Words for dashboard choices and results, in the reader's language. */
import { getFollowUpTypeConfig } from '@/lib/salesProcess/config';
import { OUTCOME_CATALOG } from '@/lib/salesProcess/outcomes';
import type { Breakdown, CardSpec, GroupKind, Measure, View } from './client';

type Pair = [string, string]; // [English, Arabic]
const pick = (p: Pair | undefined, isAr: boolean, fallback: string) => (p ? (isAr ? p[1] : p[0]) : fallback);

export const GROUPS: Record<GroupKind, Pair> = {
  all: ['All clients', 'كل العملاء'], new_arrivals: ['New arrivals', 'العملاء الجدد'],
  broadcasts: ['Broadcasts', 'البث'], campaigns: ['ManyChat campaigns', 'حملات ManyChat'], ads: ['Ads', 'الإعلانات'],
};
export const MEASURES: Record<Measure, Pair> = {
  clients: ['Clients', 'العملاء'], events: ['What happened', 'ماذا حدث'], tasks: ['Tasks created', 'المهام المنشأة'],
  task_results: ['Task results', 'نتائج المهام'], funnel: ['Funnel', 'مسار التحويل'], journey: ['Journey', 'الرحلة'],
  report: ['Taps, tasks and results', 'الضغطات والمهام والنتائج'],
};
export const BREAKDOWNS: Record<Breakdown, Pair> = {
  none: ['No breakdown', 'بدون تقسيم'], stage: ['Stage now', 'المرحلة الحالية'], status: ['Status', 'الحالة'], owner: ['Client owner', 'مسؤول العميل'],
  person: ['Person', 'الشخص'], type: ['Task type', 'نوع المهمة'], result: ['Result', 'النتيجة'], kind: ['Event type', 'نوع الحدث'],
  day: ['Day', 'اليوم'], week: ['Week', 'الأسبوع'],
};
export const VIEWS: Record<View, Pair> = {
  number: ['Number', 'رقم'], bars: ['Bars', 'أعمدة'], trend: ['Over time', 'عبر الزمن'], funnel: ['Funnel', 'مسار'], journey: ['Journey tree', 'شجرة الرحلة'], table: ['Table', 'جدول'],
  report: ['Report', 'تقرير'],
};
/** Which breakdowns make sense for each measure. */
export const BREAKDOWNS_FOR: Record<Measure, Breakdown[]> = {
  clients: ['none', 'stage', 'status', 'owner', 'day', 'week'],
  events: ['kind', 'person', 'day', 'week', 'none'],
  tasks: ['status', 'type', 'result', 'person', 'day', 'week'],
  task_results: ['result', 'person'],
  funnel: ['none'], journey: ['none'], report: ['none'],
};
export const VIEWS_FOR: Record<Measure, View[]> = {
  clients: ['number', 'bars', 'trend', 'table'], events: ['bars', 'trend', 'table', 'number'], tasks: ['bars', 'trend', 'table', 'number'],
  task_results: ['bars', 'table'], funnel: ['funnel'], journey: ['journey'], report: ['report'],
};
const KINDS: Record<string, Pair> = {
  client_created: ['Client added', 'أضيف العميل'], client_imported: ['Client imported', 'استيراد العميل'], whatsapp_in: ['WhatsApp from client', 'واتساب من العميل'], whatsapp_out: ['WhatsApp from the bot', 'واتساب من البوت'],
  whatsapp_staff: ['WhatsApp from the team', 'واتساب من الفريق'], bot_signal: ['Bot step', 'خطوة في البوت'], broadcast: ['Broadcast', 'بث'],
  call_in: ['Call in', 'اتصال وارد'], call_out: ['Call out', 'اتصال صادر'], task_created: ['Task created', 'أنشئت مهمة'], task_assigned: ['Task assigned', 'أسندت مهمة'],
  task_done: ['Task done', 'أنجزت مهمة'], task_cancelled: ['Task cancelled', 'ألغيت مهمة'], appointment: ['Appointment booked', 'حجز موعد'],
  visit: ['Visit', 'زيارة'], reservation: ['Reservation', 'حجز وحدة'], change: ['Changed', 'تغيير'],
};
const STATUS: Record<string, Pair> = {
  open: ['Open', 'مفتوحة'], in_progress: ['In progress', 'قيد التنفيذ'], completed: ['Done', 'منجزة'], cancelled: ['Cancelled', 'ملغاة'], overdue: ['Overdue', 'متأخرة'],
};
export const FUNNEL: Record<string, Pair> = {
  '1_in_group': ['In the group', 'في المجموعة'], '2_contacted': ['We contacted', 'تواصلنا معه'], '3_reached': ['Reached', 'تم الوصول'],
  '4_interested': ['Interested', 'مهتم'], '5_booked': ['Booked', 'حجز موعداً'], '6_visited': ['Visited', 'زار'], '7_reserved': ['Reserved', 'حجز وحدة'],
};
const FIELDS: Record<string, Pair> = {
  client_stage: ['Stage', 'المرحلة'], client_status: ['Status', 'الحالة'], client_owner: ['Owner', 'المسؤول'], main_project_id: ['Project', 'المشروع'],
  lost_reason: ['Lost reason', 'سبب الخسارة'], is_retired: ['Retired', 'مؤرشف'], phone_number: ['Phone', 'الجوال'], sales_rep: ['Assigned to', 'مسندة إلى'],
  scheduled_datetime: ['Due', 'الموعد'], followup_status: ['Task status', 'حالة المهمة'], appointment_status: ['Appointment status', 'حالة الموعد'],
  appointment_date: ['Appointment date', 'تاريخ الموعد'], reservation_status: ['Reservation status', 'حالة الحجز'], payment_status: ['Payment', 'الدفع'],
};

/** Bot buttons, by what they mean (the exact ManyChat label is kept on each tap). */
const TAPS: Record<string, Pair> = {
  project_view: ['Project details', 'بيانات المشروع'], location: ['Project location', 'موقع المشروع'], sales_request: ['Talk to sales', 'تحدث مع المبيعات'],
  visit_request: ['Book a visit', 'حجز موعد زيارة'], register_interest: ['Registered interest', 'تسجيل اهتمام'], maintenance: ['Maintenance', 'الصيانة'],
};
const REPORT: Record<string, Pair> = {
  '0_all': ['Everyone in the group', 'كل العملاء في المجموعة'], 'tap:none': ['Tapped nothing', 'لم يضغط شيئاً'],
  'task:yes': ['Got a task', 'أنشئت لهم مهمة'], 'task:none': ['No task', 'بدون مهمة'], tapped_no_task: ['Tapped, but no task', 'ضغطوا ولم تُنشأ لهم مهمة'],
};

export const kindLabel = (k: string, isAr: boolean) => pick(KINDS[k], isAr, k);
/** What a client's "since" time means for this group; null when it means nothing (every client). */
export function sinceLabel(g: CardSpec['group'], isAr: boolean): string | null {
  switch (g.kind) {
    case 'all': return g.active ? (isAr ? 'أول نشاط' : 'First activity') : null;
    case 'new_arrivals': return isAr ? 'أول تواصل' : 'First contact';
    case 'broadcasts': return isAr ? 'وصله البث' : 'Got the broadcast';
    default: return isAr ? 'أول ضغطة' : 'First tap';
  }
}

/** Who a card's first funnel step counts, in plain words (not "in the group"). */
export function groupMembersLabel(g: CardSpec['group'], isAr: boolean): string {
  const inPeriod = g.in_period ? (isAr ? ' في الفترة' : ' in the period') : '';
  switch (g.kind) {
    case 'all': return g.active ? (isAr ? 'العملاء النشطون في الفترة' : 'Clients active in the period') : (isAr ? 'كل العملاء' : 'All clients');
    case 'new_arrivals': return isAr ? 'العملاء الجدد' : 'New arrivals';
    case 'broadcasts': return (isAr ? 'عملاء البث' : 'Broadcast clients') + inPeriod;
    case 'ads': return (isAr ? 'عملاء الإعلانات' : 'Ad clients') + inPeriod;
    default: return (isAr ? 'عملاء الحملات' : 'Campaign clients') + inPeriod;
  }
}

/** The group's name on a card, with how it follows the period. */
export function groupLabel(g: CardSpec['group'], isAr: boolean): string {
  const base = pick(GROUPS[g.kind], isAr, g.kind);
  if (g.kind === 'all' && g.active) return isAr ? 'العملاء النشطون في الفترة' : 'Clients active in the period';
  if ((g.kind === 'broadcasts' || g.kind === 'campaigns' || g.kind === 'ads') && g.in_period) return isAr ? `${base} في الفترة` : `${base} in the period`;
  return base;
}
export const tapLabel = (k: string, isAr: boolean) => pick(TAPS[k], isAr, k.replace(/_/g, ' '));
/** How a task ended: open, overdue, cancelled, or done with its result. */
export const outcomeLabel = (o: string, isAr: boolean) => (o.startsWith('done:') ? `${pick(STATUS.completed, isAr, 'done')} · ${resultLabel(o.slice(5), isAr)}` : pick(STATUS[o], isAr, o));
export const fieldLabel = (k: string, isAr: boolean) => pick(FIELDS[k], isAr, k);
export const taskTypeLabel = (t: string, isAr: boolean) => {
  const c = getFollowUpTypeConfig(t);
  return c ? (isAr ? c.label_ar : c.label_en) : t === '—' ? (isAr ? 'غير محدد' : 'Unknown') : t;
};
export function resultLabel(v: string, isAr: boolean): string {
  if (v === 'open') return pick(STATUS.open, isAr, v);
  const o = OUTCOME_CATALOG.find((x) => x.value === v);
  if (o) return isAr ? o.label_ar : o.label_en;
  return v === '—' ? (isAr ? 'بدون نتيجة' : 'No result') : v.replace(/_/g, ' ');
}

/** The words for one row of a card. */
export function rowLabel(card: Pick<CardSpec, 'measure' | 'breakdown'>, key: string, label: string | null, isAr: boolean): string {
  if (label) return label;
  if (card.measure === 'funnel') return pick(FUNNEL[key], isAr, key);
  if (card.measure === 'report') {
    if (key.startsWith('tap:') && key !== 'tap:none') return tapLabel(key.slice(4), isAr);
    if (key.startsWith('out:')) return outcomeLabel(key.slice(4), isAr);
    return pick(REPORT[key], isAr, key);
  }
  if (card.measure === 'journey') {
    const [type = '', outcome = ''] = key.split('|');
    if (type === 'none') return isAr ? 'بدون مهمة' : 'No task';
    const o = outcome.startsWith('done:') ? `${pick(STATUS.completed, isAr, 'done')} · ${resultLabel(outcome.slice(5), isAr)}` : pick(STATUS[outcome], isAr, outcome);
    return `${taskTypeLabel(type, isAr)} → ${o}`;
  }
  switch (card.breakdown) {
    case 'kind': return kindLabel(key, isAr);
    case 'type': return taskTypeLabel(key, isAr);
    case 'result': return resultLabel(key, isAr);
    case 'status': return card.measure === 'tasks' ? pick(STATUS[key], isAr, key) : key;
    case 'none': return isAr ? 'الكل' : 'All';
    case 'person': case 'owner': return key === 'system' ? (isAr ? 'النظام' : 'System') : key === '—' ? (isAr ? 'غير مسند' : 'Unassigned') : key;
    default: return key;
  }
}
