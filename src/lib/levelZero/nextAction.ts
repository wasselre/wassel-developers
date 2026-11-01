/**
 * Level Zero next-action engine (docs/level-zero.md, Phase 3): the live sales
 * catalog, its versions, the Sales timings, and the completion screen's
 * "Next:" preview. Every call goes to the database, which validates and
 * computes; nothing here decides what happens next on its own.
 */
import { supabase } from '@/lib/supabase';
import type {
  DelayUnit,
  FollowUpOutcomeConfig,
  NextActionDelay,
  NextActionPreview,
  SalesProcessConfig,
} from '@/lib/salesProcess/types';

export interface SalesPolicyConfig {
  hot_lead_minutes: number;
  whatsapp_wait_hours: number;
  whatsapp_escalation_days: number;
  after_visit_attempt_cap: number;
  no_show_hours: number;
  /** Phase 4: minutes after the appointment time before it counts as a no-show. */
  no_show_grace_minutes: number;
  unknown_project: 'any_available' | 'manager_queue';
  cancelled_tasks_count: boolean;
  default_contact_time: string;
  live_response_types: string[];
  live_response_new_only: string[];
  backstop_enabled: boolean;
  backstop_grace_minutes: number;
  backstop_followup_type: string;
  backstop_no_show_type: string;
  backstop_max_per_tick: number;
  /** Phase 5: overdue notices on/off (go-live switch) and the per-tick cap. */
  overdue_notify_enabled?: boolean;
  overdue_max_per_tick?: number;
  overdue_notify_assignee_minutes: number;
  overdue_escalate_minutes: number;
  coverage_by_role: Record<string, 'sales' | 'customer_service'>;
  default_coverage: 'sales' | 'customer_service';
}

export interface SalesCatalogState {
  catalog: SalesProcessConfig;
  config: SalesPolicyConfig;
  timezone: string;
  can_manage: boolean;
  current_version: number | null;
  task_types: Array<{ key: string; name_en: string; name_ar: string; active: boolean }>;
  roles: Array<{ key: string; name_en: string; name_ar: string }>;
  saved_version?: number;
}

export interface CatalogVersion {
  id: number;
  saved_at: string;
  saved_by: string | null;
  saved_by_name_en: string | null;
  saved_by_name_ar: string | null;
  note: string | null;
  restored_from: number | null;
}

/** What the engine will create when the task is completed with an outcome.
 *  Sequences (Phase 4): 'sequence' starts one, 'sequence_step' is its next
 *  step, 'sequence_end' ends it in its end status. */
export interface NextActionResult {
  kind: 'followup' | 'none' | 'sequence' | 'sequence_step' | 'sequence_end';
  sequence?: string;
  sequence_label_en?: string;
  sequence_label_ar?: string;
  step_days?: number[];
  step?: number;
  steps?: number;
  end_status?: string;
  type: string | null;
  type_label_en: string | null;
  type_label_ar: string | null;
  due_at: string | null;
  /** The time came from a field the employee filled (e.g. recontact date). */
  explicit: boolean;
  assignee: string;
  person_user_id: string | null;
  person_name_en: string | null;
  person_name_ar: string | null;
  covering_for: string | null;
  capped: boolean;
  attempt: number;
  max_attempts: number | null;
  stage: string | null;
  status: string | null;
  terminal: boolean;
  waiting: string | null;
  rule: string;
  note_en: string | null;
  note_ar: string | null;
  timezone: string;
}

export const OVERRIDE_REASONS = [
  { value: 'customer_request', en: 'The customer asked for it', ar: 'طلب العميل' },
  { value: 'better_time', en: 'A better time to reach them', ar: 'وقت أنسب للتواصل' },
  { value: 'waiting_on_customer', en: 'Waiting on the customer', ar: 'بانتظار العميل' },
  { value: 'manager_instruction', en: 'Manager’s instruction', ar: 'توجيه من المدير' },
  { value: 'other', en: 'Other (note required)', ar: 'أخرى (الملاحظة مطلوبة)' },
] as const;
export type OverrideReason = (typeof OVERRIDE_REASONS)[number]['value'];

type Rpc = (name: string, args: Record<string, unknown>) => unknown;
let previewRpc: Rpc | null = null;
/** Used exclusively by dev-only, synthetic-data previews and tests. */
export function installNextActionPreviewRpc(fn: Rpc) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') throw new Error('Preview fixtures are development-only');
  previewRpc = fn;
}
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (previewRpc) return await previewRpc(name, args) as T;
  if (!supabase) throw new Error('Sales backend is not configured. Local preview only.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

let cached: Promise<SalesCatalogState> | null = null;
/** The live catalog (cached for the session; saving refreshes it). */
export function loadSalesCatalog(force = false): Promise<SalesCatalogState> {
  if (force || !cached) cached = rpc<SalesCatalogState>('app_sales_catalog').catch((e) => { cached = null; throw e; });
  return cached;
}
export async function saveSalesCatalog(catalog: SalesProcessConfig, note: string): Promise<SalesCatalogState> {
  const out = await rpc<SalesCatalogState>('app_sales_catalog_save', { p_catalog: catalog, p_note: note || null });
  cached = Promise.resolve(out);
  return out;
}
export const listCatalogVersions = (limit = 30) => rpc<CatalogVersion[]>('app_sales_catalog_versions', { p_limit: limit });
export async function restoreCatalogVersion(id: number, note: string): Promise<SalesCatalogState> {
  const out = await rpc<SalesCatalogState>('app_sales_catalog_restore', { p_version: id, p_note: note || null });
  cached = Promise.resolve(out);
  return out;
}
export async function saveSalesTiming(policy: Partial<SalesPolicyConfig>): Promise<SalesCatalogState> {
  const out = await rpc<SalesCatalogState>('app_sales_timing_save', { p_policy: policy });
  cached = Promise.resolve(out);
  return out;
}
export const previewNextAction = (taskId: string, outcome: string, fields: Record<string, unknown> = {}) =>
  rpc<NextActionResult>('app_sales_next_action_preview', { p_task: taskId, p_outcome: outcome, p_fields: fields });

/** A customer message the engine would send in "auto" mode: held, never sent
 *  until messaging is activated (docs/level-zero.md, Phase 4). */
export interface HeldMessage {
  id: string;
  kind: 'outside_hours_ack' | 'sequence_step' | 'appointment_reminder';
  status: 'held_capability_off' | 'cancelled';
  template: string;
  client_id: string | null;
  client_name: string | null;
  scheduled_for: string | null;
  created_at: string;
  payload: Record<string, unknown>;
  cancel_reason: string | null;
}
export const listHeldMessages = (limit = 50) => rpc<{ held: number; items: HeldMessage[] }>('app_sales_held_messages', { p_limit: limit });

// ---------------------------------------------------------------- pure helpers

export const DELAY_UNITS: DelayUnit[] = ['minutes', 'hours', 'days', 'at_time', 'next_open', 'next_period'];

/** The delay of an action, reading the legacy `delay_days` too. */
export function actionDelay(a: Pick<NextActionPreview, 'delay' | 'delay_days'> | null | undefined): NextActionDelay {
  if (a?.delay) return { value: a.delay.value ?? 0, unit: a.delay.unit };
  return { value: a?.delay_days ?? 0, unit: 'days' };
}

/** Sets a delay, replacing the legacy `delay_days`. */
export function withDelay<T extends Pick<NextActionPreview, 'delay' | 'delay_days' | 'at_time'>>(a: T, delay: NextActionDelay, atTime?: string | null): T {
  const { delay_days: _legacy, ...rest } = a;
  void _legacy;
  const next = { ...rest, delay } as T;
  if (atTime) next.at_time = atTime; else delete next.at_time;
  return next;
}

const UNIT_LABEL: Record<DelayUnit, { en: [string, string]; ar: [string, string] }> = {
  minutes: { en: ['minute', 'minutes'], ar: ['دقيقة', 'دقائق'] },
  hours: { en: ['hour', 'hours'], ar: ['ساعة', 'ساعات'] },
  days: { en: ['day', 'days'], ar: ['يوم', 'أيام'] },
  at_time: { en: ['day', 'days'], ar: ['يوم', 'أيام'] },
  next_open: { en: ['', ''], ar: ['', ''] },
  next_period: { en: ['', ''], ar: ['', ''] },
};

export function unitLabel(unit: DelayUnit, isAr: boolean): string {
  const labels: Record<DelayUnit, [string, string]> = {
    minutes: ['Minutes', 'دقائق'], hours: ['Hours', 'ساعات'], days: ['Days', 'أيام'], at_time: ['Days, at a time', 'أيام، في وقت محدد'],
    next_open: ['Next opening', 'أول فتح تالٍ'], next_period: ['Next shift period', 'الفترة التالية'],
  };
  return labels[unit][isAr ? 1 : 0];
}

/** "in 2 days at 10:00", "now", "at the next shift period" … */
export function describeDelay(a: Pick<NextActionPreview, 'delay' | 'delay_days' | 'at_time' | 'use_field' | 'delay_ref'> | null | undefined, isAr: boolean, defaultTime?: string): string {
  if (a?.use_field && !a.delay) return isAr ? 'في الموعد الذي يحدده الموظف' : 'at the time the employee picks';
  if (a?.delay_ref === 'reservation.followup_days') return isAr ? 'بعد مدة متابعة الحجز (إعدادات الحجز أدناه)' : 'after the reservation follow-up interval (reservation settings below)';
  if (a?.delay_ref === 'financing.checkpoint_days') return isAr ? 'بعد مدة متابعة التمويل لحالته (إعدادات التمويل أدناه)' : 'after the financing checkpoint of its status (financing settings below)';
  if (a?.use_field) return (isAr ? 'في الموعد الذي يحدده الموظف، وإلا ' : 'at the time the employee picks, else ') + describeDelay({ ...a, use_field: undefined }, isAr, defaultTime);
  const d = actionDelay(a);
  const time = a?.at_time ?? defaultTime;
  if (d.unit === 'next_open') return isAr ? 'عند أول فتح (فوراً إن كان الدوام قائماً)' : 'at the next opening (now if on shift)';
  if (d.unit === 'next_period') return isAr ? 'في الفترة التالية' : 'in the next shift period';
  const n = Math.abs(d.value);
  const word = UNIT_LABEL[d.unit][isAr ? 'ar' : 'en'][n === 1 ? 0 : 1];
  if (d.unit === 'minutes' || d.unit === 'hours') {
    if (n === 0) return isAr ? 'فوراً' : 'now';
    return isAr ? `بعد ${n} ${word} من وقت الدوام` : `in ${n} covered ${word}`;
  }
  if (d.unit === 'days' && n === 0 && !a?.at_time) return isAr ? 'فوراً (ضمن الدوام)' : 'now (within coverage)';
  const at = time ? (isAr ? ` الساعة ${time}` : ` at ${time}`) : '';
  if (n === 0) return isAr ? `اليوم${at}` : `today${at}`;
  if (d.value < 0) return isAr ? `قبل ${n} ${word}${at}` : `${n} ${word} before${at}`;
  return isAr ? `بعد ${n} ${word}${at}` : `in ${n} ${word}${at}`;
}

/** Whether an action leaves the client a next step (the database's
 *  sales_action_yields2): a task, an appointment or a sequence. */
export function actionYields(a: NextActionPreview | null | undefined): boolean {
  if (!a) return false;
  if (a.kind === 'book_appointment' || a.kind === 'continue_sequence') return true;
  if (a.kind === 'start_sequence') return !!a.sequence;
  return !!a.create_followup_type && a.kind !== 'none';
}

/** The checks the database repeats on save, for immediate feedback. */
export function outcomeProblem(o: FollowUpOutcomeConfig, isAr: boolean): string | null {
  if (o.is_terminal) return null;
  const yields = actionYields;
  if (!yields(o.next_action_preview) && !o.waiting) {
    return isAr ? 'نتيجة غير نهائية بلا إجراء تالٍ: اختر مهمة تالية أو حالة انتظار.' : 'Not a closing outcome, yet nothing follows: choose a next task or what it waits on.';
  }
  if (o.max_attempts) {
    const om = o.on_max_attempts;
    const atMax = om && 'next_action' in om ? om.next_action : o.next_action_preview;
    if (!yields(atMax ?? null) && !o.waiting) return isAr ? 'عند الحد الأقصى للمحاولات لن يبقى إجراء تالٍ.' : 'At the maximum attempts the client would have no next action.';
  }
  return null;
}

/** Local wall-clock (YYYY-MM-DDTHH:mm) of an instant in a timezone. */
export function zonedInput(iso: string, timeZone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** The instant of a local wall-clock time in a timezone. */
export function fromZonedInput(local: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const asUtc = Date.parse(local + ':00Z');
  // The zone's offset at that moment (two passes settle DST edges).
  let guess = asUtc;
  for (let i = 0; i < 2; i += 1) {
    const shown = Date.parse(zonedInput(new Date(guess).toISOString(), timeZone) + ':00Z');
    guess += asUtc - shown;
  }
  return new Date(guess).toISOString();
}

/** "Sun 4 Jan, 16:00" in the workspace timezone. */
export function formatDue(iso: string | null, timeZone: string, isAr: boolean): string {
  if (!iso) return isAr ? 'بلا موعد' : 'no time';
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(iso));
}
