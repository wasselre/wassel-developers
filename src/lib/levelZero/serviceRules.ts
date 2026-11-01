/**
 * Service rules (docs/level-zero.md, "Service rules"): what is measured, when,
 * against which target, who is responsible and what happens outside the
 * hours. The database owns the rules (app_service_rules, saved through
 * app_coverage_save 'service_rule_save', validated by sr_normalize) and
 * computes every deadline (sr_due). This module labels them, checks a draft
 * before saving and previews due times with the same arithmetic as sr_due
 * (closures are not known here, so the preview is "without holidays").
 */
import type { DutyKey, LeadMarker, LeadMarkers, OutsideHandling, RuleHours, ServiceRule, ServiceWhat } from '@/lib/access/types';
import { daysLabel } from './schedules';
import { DUTY_KEYS, INBOUND_DUTIES, dutyLabel } from './duties';

export const WHAT_LABEL: Record<ServiceWhat, [string, string]> = {
  message_reply: ['Reply to customer messages', 'الرد على رسائل العملاء'],
  new_lead_first_call: ['First call to a new lead', 'أول اتصال بالعميل الجديد'],
  missed_call_callback: ['Call back a missed call', 'معاودة الاتصال بالمكالمة الفائتة'],
  inbound_call_answer: ['Inbound calls answered', 'الرد على المكالمات الواردة'],
};
export const CLOCK_LABEL: Record<ServiceRule['clock_start'], [string, string]> = {
  first_message: ['the customer’s first message', 'أول رسالة من العميل'],
  salesperson_requested: ['the customer asks for a salesperson', 'طلب العميل موظف مبيعات'],
  lead_arrival: ['the lead arrives', 'وصول العميل الجديد'],
  missed_call: ['the call is missed', 'فوات المكالمة'],
  call_arrival: ['the call comes in', 'ورود المكالمة'],
};
export const DONE_LABEL: Record<ServiceRule['done_by'], [string, string]> = {
  human_reply: ['a person replies (bot and flow messages never count)', 'يرد شخص (رسائل البوت والمسارات لا تُحتسب)'],
  call_tap: ['the Call button is tapped on the task (else the result time)', 'الضغط على زر الاتصال في المهمة (وإلا وقت تسجيل النتيجة)'],
  human_answer: ['a person answers the call', 'يرد شخص على المكالمة'],
};
export const CLOCK_OPTIONS: Record<ServiceWhat, Array<ServiceRule['clock_start']>> = {
  message_reply: ['salesperson_requested', 'first_message'],
  new_lead_first_call: ['lead_arrival'], missed_call_callback: ['missed_call'], inbound_call_answer: ['call_arrival'],
};
export const OUTSIDE_OPTIONS: Record<ServiceWhat, Array<OutsideHandling['mode']>> = {
  message_reply: ['next_open', 'window', 'not_measured'], new_lead_first_call: ['window', 'next_open', 'not_measured'],
  missed_call_callback: ['window', 'next_open', 'not_measured'], inbound_call_answer: ['not_measured'],
};
export const OUTSIDE_LABEL: Record<OutsideHandling['mode'], [string, string]> = {
  next_open: ['measured: due after the next opening', 'تُقاس: تُستحق بعد الافتتاح التالي'],
  window: ['measured: a window on the next working day', 'تُقاس: نافذة في يوم العمل التالي'],
  not_measured: ['not measured (excluded)', 'لا تُقاس (مستثناة)'],
};

export const ruleLabel = (r: Pick<ServiceRule, 'label_en' | 'label_ar'>, isAr: boolean) => (isAr ? r.label_ar || r.label_en : r.label_en || r.label_ar);
export const hoursLabel = (hours: RuleHours[], isAr: boolean) =>
  hours.map((h) => `${daysLabel(h.days, isAr)} ${h.start}–${h.end}`).join(isAr ? '؛ ' : '; ');

/** The duty each kind of work needs by default. */
export const DEFAULT_DUTY: Record<ServiceWhat, DutyKey> = {
  message_reply: 'whatsapp_replies', inbound_call_answer: 'inbound_calls', new_lead_first_call: 'new_lead_calls', missed_call_callback: 'missed_call_callbacks',
};
/** The rule's duty (responsible 'duty:<key>'; legacy values → the work's default duty). */
export const ruleDuty = (r: Pick<ServiceRule, 'responsible' | 'what'>): DutyKey =>
  (r.responsible.startsWith('duty:') && DUTY_KEYS.includes(r.responsible.slice(5) as DutyKey) ? r.responsible.slice(5) as DutyKey : DEFAULT_DUTY[r.what]);
export const RESPONSIBLE_DUTIES: DutyKey[] = INBOUND_DUTIES;

/** Who is responsible, in words. */
export function responsibleLabel(responsible: string, roleName: (key: string) => string, isAr: boolean): string {
  if (responsible.startsWith('duty:') && DUTY_KEYS.includes(responsible.slice(5) as DutyKey)) {
    return isAr ? `من يحمل مهمة «${dutyLabel(responsible.slice(5) as DutyKey, true)}» (المالك أولاً، ثم الأقل انشغالاً)`
      : `whoever holds “${dutyLabel(responsible.slice(5) as DutyKey, false)}” (the owner first, then the least busy)`;
  }
  if (responsible.startsWith('role:')) return roleName(responsible.slice(5));
  return isAr ? 'من على رأس الدوام (حسب أدوار نوع المهمة)' : 'whoever is on duty (with the task type’s roles)';
}

// ---------------------------------------------------------------- rule 4: ad leads and broadcast replies
export const AD_SOURCES: Array<[string, string, string]> = [
  ['whatsapp_ad', 'WhatsApp ad (click-to-WhatsApp)', 'إعلان واتساب'], ['lead_form', 'Lead form (Meta)', 'نموذج عملاء (ميتا)'], ['campaign', 'Campaign lead', 'عميل حملة'],
  ['whatsapp', 'Any WhatsApp message', 'أي رسالة واتساب'], ['inbound_call', 'Inbound call', 'مكالمة واردة'], ['missed_call', 'Missed call', 'مكالمة فائتة'],
];
export const MARKERS_DEFAULT: LeadMarkers = { ad_sources: ['campaign', 'lead_form', 'whatsapp_ad'], ad_fields: true, ad: [], broadcast: [], window_hours: 24 };
export const leadMarkers = (r: Pick<ServiceRule, 'lead_markers'>): LeadMarkers => ({ ...MARKERS_DEFAULT, ...((r.lead_markers ?? {}) as Partial<LeadMarkers>) });

/** A marker in words: "tag “Ad lead”", "event custom_field_set (field = x)", "field “Source” = broadcast". */
export function markerLabel(m: LeadMarker, isAr: boolean): string {
  if (m.kind === 'tag') return isAr ? `وسم «${m.value}»` : `tag “${m.value}”`;
  if (m.kind === 'event') return `${isAr ? 'حدث' : 'event'} ${m.event_type}${m.field ? ` (${m.field}${m.value ? ` = ${m.value}` : ''})` : ''}`;
  return isAr ? `حقل «${m.field}»${m.value ? ` = ${m.value}` : ' (أي قيمة)'}` : `field “${m.field}”${m.value ? ` = ${m.value}` : ' (any value)'}`;
}

/** Rule 4's markers in one sentence. */
export function markersLabel(lm: LeadMarkers, isAr: boolean): string {
  const src = lm.ad_sources.map((k) => AD_SOURCES.find((x) => x[0] === k)?.[isAr ? 2 : 1] ?? k).join(isAr ? '، ' : ', ');
  const ad = [src, lm.ad_fields ? (isAr ? 'بيانات إعلان على العميل' : 'ad data on the client') : '', ...lm.ad.map((m) => markerLabel(m, isAr))].filter(Boolean).join(isAr ? '، ' : ', ');
  const bc = lm.broadcast.length ? lm.broadcast.map((m) => markerLabel(m, isAr)).join(isAr ? '، ' : ', ') : (isAr ? 'لم يُضبط بعد' : 'not set yet');
  return isAr ? `إعلانات: ${ad}. ردود البث: ${bc}. خلال ${lm.window_hours} ساعة من الرسالة. البقية لا تُقاس.`
    : `Ads: ${ad}. Broadcast replies: ${bc}. Within ${lm.window_hours} h of the message. Other new leads are not measured.`;
}

export function markerProblems(lm: LeadMarkers, isAr: boolean): string[] {
  const out: string[] = [];
  for (const m of [...lm.ad, ...lm.broadcast]) {
    if (m.kind === 'tag' && !m.value.trim()) out.push(isAr ? 'اكتب اسم الوسم أو رقمه.' : 'Name the ManyChat tag (name or ID).');
    if (m.kind === 'event' && !/^[a-z0-9_]{1,60}$/.test(m.event_type)) out.push(isAr ? 'اكتب نوع حدث ManyChat.' : 'Name the ManyChat event type.');
    if (m.kind === 'field' && !m.field.trim()) out.push(isAr ? 'اكتب اسم الحقل في ManyChat.' : 'Name the ManyChat custom field.');
  }
  if (!Number.isInteger(lm.window_hours) || lm.window_hours < 1 || lm.window_hours > 168) out.push(isAr ? 'المدة من 1 إلى 168 ساعة.' : 'The window is 1–168 hours.');
  return [...new Set(out)];
}

/** The rule in one or two sentences, as the editor and the board show it. */
export function describeRule(r: ServiceRule, roleName: (key: string) => string, isAr: boolean): string {
  const target = r.target_minutes != null
    ? (isAr ? `خلال ${r.target_minutes} دقيقة، والمستهدف ${r.target_pct}٪` : `within ${r.target_minutes} min, target ${r.target_pct}%`)
    : (isAr ? `المستهدف ${r.target_pct}٪ يرد عليها شخص` : `target ${r.target_pct}% answered by a person`);
  const outside = r.outside.mode === 'window'
    ? (isAr ? `خارج الأوقات: في يوم العمل التالي ليس قبل ${r.outside.not_before} ويُستحق ${r.outside.due_by} (أو ${r.outside.after_open_minutes} دقيقة بعد بدء الدوام إن كان أبعد)`
      : `outside: on the next working day, not before ${r.outside.not_before}, due by ${r.outside.due_by} (or ${r.outside.after_open_minutes} min after that day’s opening if later)`)
    : r.outside.mode === 'next_open'
      ? (isAr ? `خارج الأوقات: تُستحق بعد الافتتاح التالي بـ ${r.outside.after_open_minutes} دقيقة` : `outside: due ${r.outside.after_open_minutes} min after the next opening`)
      : (isAr ? 'خارج الأوقات: لا تُقاس' : 'outside: not measured');
  return isAr
    ? `${hoursLabel(r.hours, true)}: ${target}. المسؤول: ${responsibleLabel(r.responsible, roleName, true)}. تبدأ المهلة عند ${CLOCK_LABEL[r.clock_start][1]}. ${outside}.`
    : `${hoursLabel(r.hours, false)}: ${target}. Responsible: ${responsibleLabel(r.responsible, roleName, false)}. The clock starts when ${CLOCK_LABEL[r.clock_start][0]}. ${outside[0]!.toUpperCase()}${outside.slice(1)}.`;
}

/** Problems a draft rule has (the database validates again on save). */
export function ruleProblems(r: ServiceRule, isAr: boolean): string[] {
  const out: string[] = [];
  const t = (en: string, ar: string) => out.push(isAr ? ar : en);
  if (!r.label_en.trim() || !r.label_ar.trim()) t('Give the rule an English and an Arabic name.', 'أدخل اسم القاعدة بالعربية والإنجليزية.');
  if (!r.hours.length) t('Add at least one day/hour range.', 'أضف نطاق أيام وساعات واحداً على الأقل.');
  for (const h of r.hours) {
    if (!h.days.length) t('Every range needs at least one day.', 'كل نطاق يحتاج يوماً واحداً على الأقل.');
    if (!/^\d{2}:\d{2}$/.test(h.start) || !/^\d{2}:\d{2}$/.test(h.end) || h.end <= h.start) t('Every range needs a start before its end (up to 24:00).', 'كل نطاق يحتاج بداية قبل النهاية (حتى 24:00).');
  }
  if (r.what !== 'inbound_call_answer' && (r.target_minutes == null || !Number.isInteger(r.target_minutes) || r.target_minutes < 1 || r.target_minutes > 1440))
    t('The target is 1–1440 minutes.', 'المهلة من 1 إلى 1440 دقيقة.');
  if (!Number.isInteger(r.target_pct) || r.target_pct < 1 || r.target_pct > 100) t('The target percentage is 1–100.', 'النسبة المستهدفة من 1 إلى 100.');
  if (r.outside.mode === 'window' && (!r.outside.not_before || !r.outside.due_by || r.outside.due_by < r.outside.not_before))
    t('The outside-hours window needs "not before" and a later "due by".', 'نافذة خارج الأوقات تحتاج «ليس قبل» و«تُستحق قبل» بعده.');
  if (!Number.isInteger(r.outside.after_open_minutes) || r.outside.after_open_minutes < 0 || r.outside.after_open_minutes > 240)
    t('Minutes after opening are 0–240.', 'الدقائق بعد الافتتاح من 0 إلى 240.');
  const sig = r.clock_signal as Partial<import('@/lib/access/types').ClockSignal>;
  if (r.clock_start === 'salesperson_requested' && sig.kind === 'event' && !sig.event_type) t('Name the ManyChat event type.', 'اكتب نوع حدث ManyChat.');
  if (r.what === 'new_lead_first_call') out.push(...markerProblems(leadMarkers(r), isAr));
  return out;
}

/** Is the "asks for a salesperson" signal configured (any mapped sales request, a tag name/ID or an event type)? */
export function signalConfigured(r: ServiceRule): boolean {
  const s = r.clock_signal as Partial<import('@/lib/access/types').ClockSignal>;
  return r.clock_start === 'salesperson_requested' && (s.kind === 'mapped' || (s.kind === 'tag' && !!s.value?.trim()) || (s.kind === 'event' && !!s.event_type?.trim()));
}

// ---------------------------------------------------------------- due-time preview (the arithmetic of sr_due, without holidays)
/** Minutes since midnight of "HH:MM". */
const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const fmtLocal = (dayIndex: number, minute: number) => ({ day: dayIndex, time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}` });

/** Windows as [startMinute, endMinute) counted from day 0 (a Sunday-based week index), for `daysAhead` days from `startDow`. */
function windows(hours: RuleHours[], startDow: number, daysAhead: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < daysAhead; i += 1) {
    const dow = (startDow + i) % 7;
    for (const h of hours) if (h.days.includes(dow)) out.push([i * 1440 + mins(h.start), i * 1440 + mins(h.end)]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

export interface DuePreview { scheduled: { day: number; time: string }; due: { day: number; time: string } | null; inside: boolean }
/**
 * When work arriving on weekday `dow` (0 = Sunday) at "HH:MM" is scheduled and
 * due under the rule; `day` is the number of days after the arrival day.
 */
export function previewDue(rule: Pick<ServiceRule, 'hours' | 'target_minutes' | 'outside'>, dow: number, at: string): DuePreview {
  const w = windows(rule.hours, dow, 15);
  const t = mins(at);
  const inside = w.some(([a, b]) => a <= t && t < b);
  if (inside) {
    if (rule.target_minutes == null) return { scheduled: fmtLocal(0, t), due: null, inside };
    let remaining = rule.target_minutes; let cursor = t;
    for (const [a, b] of w) {
      if (b <= cursor) continue;
      const s = Math.max(a, cursor);
      if (b - s >= remaining) { const d = s + remaining; return { scheduled: fmtLocal(0, t), due: fmtLocal(Math.floor(d / 1440), d % 1440), inside }; }
      remaining -= b - s; cursor = b;
    }
    return { scheduled: fmtLocal(0, t), due: null, inside };
  }
  const next = w.find(([, b]) => b > t);
  if (!next) return { scheduled: fmtLocal(0, t), due: null, inside };
  const open = Math.max(next[0], t);
  const after = rule.outside.after_open_minutes ?? 0;
  if (rule.outside.mode === 'window') {
    const day = Math.floor(open / 1440);
    const firstOpen = Math.min(...w.filter(([a]) => Math.floor(a / 1440) === day).map(([a]) => a));
    const scheduled = Math.max(day * 1440 + mins(rule.outside.not_before ?? '00:00'), open);
    const due = Math.max(day * 1440 + mins(rule.outside.due_by ?? '00:00'), firstOpen + after, open + after);
    return { scheduled: fmtLocal(Math.floor(scheduled / 1440), scheduled % 1440), due: fmtLocal(Math.floor(due / 1440), due % 1440), inside };
  }
  if (rule.outside.mode === 'next_open') return { scheduled: fmtLocal(Math.floor(open / 1440), open % 1440), due: fmtLocal(Math.floor((open + after) / 1440), (open + after) % 1440), inside };
  return { scheduled: fmtLocal(Math.floor(open / 1440), open % 1440), due: null, inside };
}

/** "Sun 02:00 → Sun 12:00, due 13:00" style example line. */
export function previewLine(rule: Pick<ServiceRule, 'hours' | 'target_minutes' | 'outside'>, dow: number, at: string, isAr: boolean, dayName: (d: number) => string): string {
  const p = previewDue(rule, dow, at);
  const d = (x: { day: number; time: string }) => `${x.day === 0 ? '' : dayName((dow + x.day) % 7) + ' '}${x.time}`;
  const due = p.due ? (isAr ? `، المستحق ${d(p.due)}` : `, due ${d(p.due)}`) : (isAr ? '، بلا مهلة' : ', no deadline');
  return `${dayName(dow)} ${at} → ${d(p.scheduled)}${due}`;
}
