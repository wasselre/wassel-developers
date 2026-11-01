/**
 * Level Zero phase 5 — the manager board, quality reviews and go-live
 * readiness (docs/level-zero.md). The database computes every figure
 * (app_level_zero_report) with sales visibility; this module loads it, offers
 * the range presets in the workspace timezone and small display helpers. A
 * figure that was not measured (contact capture off) is shown as "No data",
 * never as a percentage.
 */
import { supabase } from '@/lib/supabase';

export type CaptureStatus = 'off' | 'partial' | 'full';
export interface UserRef { id: string; en: string; ar: string }

export interface CallItem { id: string; client_id: string | null; client_name: string | null; customer_phone: string | null; arrived_at: string; kind: 'missed' | 'abandoned' | 'missing_evidence'; callback: 'done' | 'pending' | string | null; task_id: string | null }
export interface MessageItem { id: string; client_id: string | null; client_name: string | null; customer_phone: string; channel: string; first_arrival_at: string; due_at: string | null; responded_at: string | null; status: string; kind: 'open' | 'late_open' | 'late_responded'; minutes: number | null; assigned: UserRef | null }
export interface LeadItem { client_id: string; client_name: string | null; arrived_at: string; first_contact_at: string | null; minutes: number | null; owner: UserRef | null }
export interface OutsideItem { kind: 'message' | 'callback'; id: string; client_id: string | null; customer_phone: string | null; at: string; due_at: string | null; done_at: string | null; status: string; task_id?: string | null }
export interface StrandedItem { client_id: string; client_name: string | null; owner: UserRef | null; quiet_since: string | null }
export interface OverdueItem { task_id: string; client_id: string | null; client_name: string | null; type: string; due_at: string; age_minutes: number; state: 'new' | 'assignee_notified' | 'escalated'; recorded: boolean; assignee: UserRef | null }
export interface QualityPending { assignment_id: string; employee: UserRef; reviewer: UserRef | null; subject_kind: 'call' | 'conversation'; subject_at: string | null; client_id: string | null; task_id: string | null; week_start: string }
export interface QualityCorrection { review_id: string; employee: UserRef; reviewer: UserRef; reviewed_at: string; corrections: string; subject_kind: 'call' | 'conversation' }
export interface HealthRow { channel_key: string; label_en: string; label_ar: string; enabled: boolean; last_ok_at: string | null; error: string | null; status: 'ok' | 'stale' | 'error' | 'off' }
export interface AlertRow { id: number; kind: string; severity: string; created_at: string; detail: Record<string, unknown> }
export interface OutboxItem { id: string; kind: string; template: string; customer_phone: string; client_id: string | null; scheduled_for: string | null; created_at: string; status: string }

/** One service rule's card (20261010200100): on time vs its target, inside/outside its hours, misses per person, how it was measured. */
export interface ServiceRuleItem {
  id?: string; task_id?: string | null; contact_id?: string; client_id: string | null; client_name?: string | null; customer_phone?: string | null;
  at: string; first_arrival_at?: string; due_at?: string | null; scheduled_at?: string | null; done_at?: string | null;
  result: 'on_time' | 'late' | 'pending' | 'missed' | 'missing_evidence'; inside: boolean; basis?: string | null; assigned?: UserRef | null;
}
export interface ServiceRuleCard {
  key: string; label_en: string; label_ar: string; what: 'message_reply' | 'new_lead_first_call' | 'missed_call_callback' | 'inbound_call_answer';
  enabled: boolean; measured: boolean; target_minutes: number | null; target_pct: number; responsible: string;
  hours: Array<{ days: number[]; start: string; end: string }>; outside_rule: { mode: string; after_open_minutes?: number; not_before?: string; due_by?: string };
  total: number; on_time: number; late: number; pending: number; pct_on_time: number | null; meets: boolean | null; median_minutes?: number | null;
  inside: { total: number; on_time: number; pct?: number | null }; outside: { total: number; on_time?: number; pct?: number | null; excluded?: boolean; answered?: number };
  basis?: Record<string, number>; by_person: Array<{ user: UserRef | null; user_id: string | null; total: number; misses: number }>; items: ServiceRuleItem[];
  answered?: number; missed?: number; missing_evidence?: number; apologies_held?: number; awaiting_signal?: number;
  /** The duty responsible (20261010200200); misses per person are the duty holder's at the deadline. */
  duty?: string;
  /** Rule 4 (new leads): measured ad leads and broadcast replies, and the other new leads that are not measured. */
  by_kind?: { ad: number; broadcast: number }; not_measured?: number;
  not_measured_items?: Array<{ task_id: string; client_id: string | null; client_name: string | null; at: string; source: string | null; assigned: UserRef | null }>;
  signal?: { clock_start: string; configured: boolean; seen_at: string | null; kind?: string; value?: string; event_type?: string };
}

export interface LevelZeroReport {
  from: string; to: string; now: string; timezone: string; is_manager: boolean;
  targets: { message_response_minutes: number; first_call_minutes: number; inbound_answer_rate_pct: number; call_answer_coverages: string[] };
  escalation_mode: 'log_only' | 'live';
  capture: { enabled_now: boolean; since: string | null; status: CaptureStatus; measured_minutes: number; range_minutes: number; windows: Array<{ from: string; to: string }> };
  calls: { measured: boolean; total: number; human_answered: number; missing_evidence: number; missed: number; abandoned: number; callbacks_done: number; callbacks_pending: number; outside_coverage: number; rate_pct: number | null; target_pct: number; coverages: string[]; items: CallItem[] };
  messages: { measured: boolean; total: number; on_time: number; late_responded: number; late_open: number; open: number; no_reply_needed: number; pct_on_time: number | null; median_minutes: number | null; target_minutes: number; items: MessageItem[] };
  speed_to_lead: { measured: boolean; leads: number; contacted: number; median_minutes: number | null; within_target: number; over_target: number; target_minutes: number; items: LeadItem[] };
  outside_hours: { measured: boolean; backlog_total: number; backlog_on_time: number; backlog_late: number; backlog_pending: number; callbacks_total: number; callbacks_on_time: number; callbacks_late: number; callbacks_pending: number; items: OutsideItem[] };
  invariant: { count: number; past_grace: number; grace_minutes: number; target: number; items: StrandedItem[] };
  overdue: { count: number; escalated: number; assignee_notified: number; recorded: number; notify_minutes: number; escalate_minutes: number; by_assignee: Array<{ user: UserRef | null; user_id: string | null; count: number; oldest_minutes: number; escalated: number }>; items: OverdueItem[] };
  health: { channels: HealthRow[]; alerts: AlertRow[] };
  quality: { required: number; done: number; open_corrections: number; pending: QualityPending[]; corrections: QualityCorrection[] };
  outbox: { held: number; cancelled: number; by_kind: Record<string, number>; items: OutboxItem[] } | null;
  /** One card per service rule (absent before 20261010200100). */
  service_rules?: ServiceRuleCard[];
}

export const RUBRIC = [
  ['identified_self_company', 'Identified self and company', 'عرّف بنفسه وبالشركة'],
  ['answered_question', 'Answered the question', 'أجاب عن سؤال العميل'],
  ['accurate_information', 'Accurate information', 'معلومات صحيحة'],
  ['clear_next_step', 'Clear next step', 'خطوة تالية واضحة'],
  ['accurate_record', 'Accurate record in the app', 'تسجيل صحيح في النظام'],
] as const;
export type RubricKey = (typeof RUBRIC)[number][0];
export type Score = 'pass' | 'fail' | 'na';
export type Scores = Record<RubricKey, Score>;

export interface QualitySubject {
  kind: 'call' | 'conversation'; id: string; at: string; customer_phone: string | null; client_id: string | null;
  direction?: string; agent_name?: string | null; duration_seconds?: number | null; summary?: string | null; has_recording?: boolean; call_log_id?: string | null;
  responded_at?: string | null; status?: string; resolution?: string | null;
  messages?: Array<{ at: string; direction: 'inbound' | 'outbound'; text: string | null; outcome: string; by: string | null }>;
}
export interface QualityReview { id: string; employee_user_id: string; reviewer_user_id: string; scores: Scores; corrections: string | null; status: 'open' | 'acknowledged'; reviewed_at: string; acknowledged_at: string | null }
export interface QualityQueueItem { assignment_id: string; week_start: string; employee: UserRef; reviewer: UserRef | null; subject_kind: 'call' | 'conversation'; subject_id: string; subject_at: string | null; client_id: string | null; client_name: string | null; task_id: string | null; subject: QualitySubject | null; review: QualityReview | null }
export interface MyReview { id: string; reviewed_at: string; subject_kind: 'call' | 'conversation'; client_id: string | null; client_name: string | null; scores: Scores; corrections: string | null; status: 'open' | 'acknowledged'; acknowledged_at: string | null; reviewer: UserRef | null }

export interface Readiness {
  now: string; timezone: string;
  capture: { enabled: boolean; since: string | null };
  escalation_mode: 'log_only' | 'live';
  quality: { enabled: boolean; calls_per_week: number; conversations_per_week: number; weekday: number; roles: string[] };
  digest: { daily_enabled: boolean };
  tick: { pg_cron_installed: boolean; scheduled: boolean; job: { schedule?: string; active?: boolean; error?: string } | null };
  backstop: { enabled: boolean; clients: number; per_tick: number; minutes_to_clear: number; grace_minutes: number };
  overdue: { enabled: boolean; would_notify_assignee: number; would_escalate: number; assignees: number; per_tick: number };
  /** Coverage roles with a working schedule: their holders and whether any is primary (shifts before 20261010200100). */
  shifts: Array<{ id: string; name_en: string; name_ar: string; coverage: string; primaries: number; members: number; ranges?: number }>;
  shifts_without_primary: number;
  on_duty_now?: number;
  service_rules?: Array<{ key: string; label_en: string; label_ar: string; what: string; enabled: boolean; target_minutes: number | null; target_pct: number;
    responsible: string; responsible_staffed: boolean; signal: { clock_start: string; configured: boolean; seen_at: string | null } | null }>;
  closures: Array<{ label: string; starts_on: string; ends_on: string; coverage: string | null }>;
  held_outbox: Record<string, number>; held_outbox_total: number;
  escalations_logged: number;
}
export interface Switches { escalation_mode?: 'log_only' | 'live'; backstop_enabled?: boolean; overdue_notify_enabled?: boolean }

type Rpc = (name: string, args: Record<string, unknown>) => unknown;
let previewRpc: Rpc | null = null;
/** Used exclusively by dev-only, synthetic-data previews and tests. */
export function installLevelZeroPreviewRpc(fn: Rpc) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewRpc = fn;
}
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (previewRpc) return await previewRpc(name, args) as T;
  if (!supabase) throw new Error('Sales backend is not configured.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const loadLevelZeroReport = (fromIso: string, toIso: string) => rpc<LevelZeroReport>('app_level_zero_report', { p_from: fromIso, p_to: toIso });
export const loadReadiness = () => rpc<Readiness>('app_level_zero_readiness');
export const saveSwitches = (s: Switches) => rpc<Readiness>('app_level_zero_switches_save', { p_switches: s });
export const loadQualityQueue = (taskId?: string | null) => rpc<{ is_manager: boolean; items: QualityQueueItem[] }>('app_quality_queue', { p_task: taskId ?? null });
export const saveQualityReview = (assignmentId: string, scores: Scores, corrections: string) =>
  rpc<QualityReview>('app_quality_review_save', { p_assignment: assignmentId, p_scores: scores, p_corrections: corrections || null, p_ai_flags: null });
export const loadMyReviews = () => rpc<MyReview[]>('app_quality_my_reviews');
export const acknowledgeReview = (id: string) => rpc<QualityReview>('app_quality_review_acknowledge', { p_review: id });

/** Mirrors the database check so the form can explain before saving. */
export function reviewError(scores: Partial<Scores>, corrections: string, isAr: boolean): string | null {
  const missing = RUBRIC.filter(([k]) => !scores[k]);
  if (missing.length) return isAr ? 'قيّم كل نقاط المعايير.' : 'Score every point of the rubric.';
  if (RUBRIC.some(([k]) => scores[k] === 'fail') && !corrections.trim()) return isAr ? 'اكتب التصحيحات لكل نقطة غير مستوفاة.' : 'Write the corrections for every failed point.';
  if (corrections.length > 2000) return isAr ? 'التصحيحات طويلة جداً.' : 'The corrections are too long.';
  return null;
}

// ---------------------------------------------------------------- ranges
export type RangeKey = 'today' | 'this_week' | 'last_7_days' | 'this_month' | 'custom';
export const RANGES: Array<[RangeKey, string, string]> = [
  ['today', 'Today', 'اليوم'], ['this_week', 'This week', 'هذا الأسبوع'], ['last_7_days', 'Last 7 days', 'آخر ٧ أيام'],
  ['this_month', 'This month', 'هذا الشهر'], ['custom', 'Custom', 'مخصص'],
];

/** The timezone's offset (ms) from UTC at an instant. */
function offsetMs(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(at).reduce<Record<string, number>>((a, p) => (p.type === 'literal' ? a : { ...a, [p.type]: Number(p.value) }), {});
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!) - Math.floor(at.getTime() / 1000) * 1000;
}
/** The local calendar date (YYYY-MM-DD) of an instant in a timezone. */
export function zonedDate(at: Date, timeZone: string): string {
  return new Date(at.getTime() + offsetMs(timeZone, at)).toISOString().slice(0, 10);
}
/** Midnight of a local date in the timezone, as an ISO instant. */
export function zonedMidnight(ymd: string, timeZone: string): string {
  const guess = new Date(ymd + 'T00:00:00Z');
  const first = new Date(guess.getTime() - offsetMs(timeZone, guess));
  return new Date(guess.getTime() - offsetMs(timeZone, first)).toISOString();
}
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);

/** [from, to) for a preset, in the workspace timezone. The week starts on Sunday. */
export function rangeFor(key: Exclude<RangeKey, 'custom'>, now: Date, timeZone: string): { from: string; to: string; fromDate: string; toDate: string } {
  const today = zonedDate(now, timeZone);
  const dow = new Date(today + 'T00:00:00Z').getUTCDay();
  const [start, endExclusive] =
    key === 'today' ? [today, addDays(today, 1)]
    : key === 'this_week' ? [addDays(today, -dow), addDays(today, 1)]
    : key === 'last_7_days' ? [addDays(today, -6), addDays(today, 1)]
    : [today.slice(0, 8) + '01', addDays(today, 1)];
  return { from: zonedMidnight(start, timeZone), to: zonedMidnight(endExclusive, timeZone), fromDate: start, toDate: addDays(endExclusive, -1) };
}
/** A custom inclusive date range (local dates) → [from, to). */
export function customRange(fromDate: string, toDate: string, timeZone: string): { from: string; to: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || toDate < fromDate) return null;
  return { from: zonedMidnight(fromDate, timeZone), to: zonedMidnight(addDays(toDate, 1), timeZone) };
}

// ---------------------------------------------------------------- display
export const NO_DATA: [string, string] = ['No data — capture off', 'لا توجد بيانات — التسجيل متوقف'];
/** A percentage, "—" when nothing happened, or "No data" when not measured. */
export function pctLabel(value: number | null | undefined, measured: boolean, isAr: boolean): string {
  if (!measured) return NO_DATA[isAr ? 1 : 0];
  if (value === null || value === undefined) return '—';
  return `${Number(value).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { maximumFractionDigits: 1 })}%`;
}
export function minutesLabel(value: number | null | undefined, measured: boolean, isAr: boolean): string {
  if (!measured) return NO_DATA[isAr ? 1 : 0];
  if (value === null || value === undefined) return '—';
  return isAr ? `${Number(value).toLocaleString('ar-SA', { maximumFractionDigits: 1 })} د` : `${Number(value).toLocaleString('en-GB', { maximumFractionDigits: 1 })} min`;
}
/** Meets the standard? null when not measured or nothing to judge. */
export function meets(value: number | null | undefined, target: number, measured: boolean, higherIsBetter: boolean): boolean | null {
  if (!measured || value === null || value === undefined) return null;
  return higherIsBetter ? value >= target : value <= target;
}
/** "Capture was off for part of this range" banner text, or null. */
export function captureBanner(c: LevelZeroReport['capture'], isAr: boolean): string | null {
  if (c.status === 'full') return null;
  if (c.status === 'off') return isAr ? 'تسجيل المكالمات والرسائل كان متوقفاً طوال هذه الفترة: لا توجد بيانات، والأرقام لا تعني نجاحاً.' : 'Contact capture was off for this whole range: there is no data, and no figure means success.';
  const pct = c.range_minutes ? Math.round((c.measured_minutes / c.range_minutes) * 100) : 0;
  return isAr ? `تسجيل المكالمات والرسائل كان متوقفاً في جزء من هذه الفترة؛ الأرقام تغطي ${pct}٪ منها فقط.` : `Contact capture was off for part of this range; figures cover only ${pct}% of it.`;
}
