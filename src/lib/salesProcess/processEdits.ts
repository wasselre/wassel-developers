/**
 * The edits the process canvases make (Settings → Workspaces → Sales →
 * Task types & workflows). Pure: every helper returns a NEW catalog or
 * settings object and never mutates its input; an edit that changes nothing
 * returns the very same object, so a draft that was only looked at saves
 * byte-identical JSON. Catalog edits are saved through app_sales_catalog_save,
 * Sales timings through app_sales_timing_save and workspace operating settings
 * through app_coverage_save('ops_settings_save') — the stores that own them.
 */
import type {
  AppointmentReminder, FollowUpOutcomeConfig, MilestoneKey, NextActionAssignee, NextActionDelay, NextActionPreview, OutcomeWaiting,
  SalesProcessConfig, SequenceConfig, SequenceStep,
} from './types';
import type { OpsSettings, QualitySettings, ServiceRule } from '@/lib/access/types';
import type { SalesPolicyConfig } from '@/lib/levelZero/nextAction';

type Catalog = SalesProcessConfig;

// ---------------------------------------------------------------- small helpers
/** Stable JSON (sorted keys) for "is the draft different from what is saved". */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

/** The delay of an action, reading the legacy `delay_days` too. */
export function actionDelay(a: Pick<NextActionPreview, 'delay' | 'delay_days'> | null | undefined): NextActionDelay {
  if (a?.delay) return { value: a.delay.value ?? 0, unit: a.delay.unit };
  return { value: a?.delay_days ?? 0, unit: 'days' };
}
/** Sets a delay, replacing the legacy `delay_days`; the time of day only where it applies. */
export function withDelay<T extends object>(a: T, delay: NextActionDelay, atTime?: string | null): T {
  const { delay_days: _legacy, at_time: _t, ...rest } = a as T & { delay_days?: number; at_time?: string };
  void _legacy; void _t;
  const next = { ...rest, delay } as unknown as T & { at_time?: string };
  if (atTime) next.at_time = atTime;
  return next;
}

// ---------------------------------------------------------------- outcomes
export interface OutcomeRef { type: string; value: string; system?: boolean }
/** Which action of an outcome: the main one, the one at the cap, or a variant of either. */
export type ActionPart = 'primary' | 'max' | { variant: number } | { maxVariant: number };
export const partKey = (p: ActionPart) => (typeof p === 'string' ? p : 'variant' in p ? `v${p.variant}` : `mv${p.maxVariant}`);
type Variant = NonNullable<NextActionPreview['variants']>[number];

export function getOutcomeConfig(c: Catalog, ref: OutcomeRef): FollowUpOutcomeConfig | undefined {
  const t = c.followup_types.find((x) => x.type === ref.type);
  return (ref.system ? t?.system_outcomes : t?.allowed_outcomes)?.find((o) => o.value === ref.value);
}

/** Applies `fn` to one outcome; returns the input catalog when nothing changed. */
export function updateOutcome(c: Catalog, ref: OutcomeRef, fn: (o: FollowUpOutcomeConfig) => FollowUpOutcomeConfig): Catalog {
  const ti = c.followup_types.findIndex((t) => t.type === ref.type);
  if (ti < 0) return c;
  const t = c.followup_types[ti]!;
  const list = ref.system ? t.system_outcomes ?? [] : t.allowed_outcomes;
  const oi = list.findIndex((o) => o.value === ref.value);
  if (oi < 0) return c;
  const next = fn(structuredClone(list[oi]!));
  if (same(next, list[oi])) return c;
  const nextList = list.map((o, i) => (i === oi ? next : o));
  const nextType = ref.system ? { ...t, system_outcomes: nextList } : { ...t, allowed_outcomes: nextList };
  return { ...c, followup_types: c.followup_types.map((x, i) => (i === ti ? nextType : x)) };
}

/** The action a variant resolves to (the database merges `base - variants || variant - when`). */
export function effectiveVariant(base: NextActionPreview, v: Variant): NextActionPreview {
  const { variants: _v, ...rest } = base; void _v;
  const { when: _w, ...over } = v; void _w;
  return { ...rest, ...over } as NextActionPreview;
}

/** The stored object of a part (a variant is stored partially). */
export function getPart(o: FollowUpOutcomeConfig, part: ActionPart): NextActionPreview | Variant | null | undefined {
  if (part === 'primary') return o.next_action_preview;
  if (part === 'max') return o.on_max_attempts?.next_action;
  if ('variant' in part) return o.next_action_preview?.variants?.[part.variant];
  return o.on_max_attempts?.next_action?.variants?.[part.maxVariant];
}
/** The action a part resolves to (variants merged over their base). */
export function resolvePart(o: FollowUpOutcomeConfig, part: ActionPart): NextActionPreview | null {
  if (part === 'primary') return o.next_action_preview ?? null;
  if (part === 'max') return o.on_max_attempts && 'next_action' in o.on_max_attempts ? o.on_max_attempts.next_action ?? null : o.next_action_preview ?? null;
  if ('variant' in part) { const b = o.next_action_preview; const v = b?.variants?.[part.variant]; return b && v ? effectiveVariant(b, v) : null; }
  const b = o.on_max_attempts?.next_action; const v = b?.variants?.[part.maxVariant];
  return b && v ? effectiveVariant(b, v) : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setPart(o: FollowUpOutcomeConfig, part: ActionPart, fn: (a: any) => any): FollowUpOutcomeConfig {
  if (part === 'primary') return { ...o, next_action_preview: fn(o.next_action_preview ?? { kind: 'none' }) };
  if (part === 'max') {
    const om = o.on_max_attempts ?? {};
    const base = om.next_action ?? { kind: 'create_followup', create_followup_type: o.next_action_preview?.create_followup_type, delay: actionDelay(o.next_action_preview) };
    return { ...o, on_max_attempts: { ...om, next_action: fn(base) } };
  }
  if ('variant' in part) {
    const b = o.next_action_preview; if (!b?.variants?.[part.variant]) return o;
    return { ...o, next_action_preview: { ...b, variants: b.variants.map((v, i) => (i === part.variant ? fn(v) : v)) } };
  }
  const b = o.on_max_attempts?.next_action; if (!b?.variants?.[part.maxVariant]) return o;
  return { ...o, on_max_attempts: { ...o.on_max_attempts, next_action: { ...b, variants: b.variants.map((v, i) => (i === part.maxVariant ? fn(v) : v)) } } };
}

/** Applies `fn` to one action of one outcome (primary, at-the-cap or a variant). */
export function updateAction(c: Catalog, ref: OutcomeRef, part: ActionPart, fn: (a: NextActionPreview) => NextActionPreview): Catalog {
  return updateOutcome(c, ref, (o) => setPart(o, part, fn));
}

/** Where an outcome (or one of its parts) leads. */
export type Target =
  | { kind: 'task'; type: string }
  | { kind: 'sequence'; key: string }
  | { kind: 'appointment' }
  | { kind: 'continue' }
  | { kind: 'wait'; waiting: OutcomeWaiting };

const isTaskKind = (k?: string) => k === 'create_followup' || k === 'schedule_recontact';
function retarget(a: Partial<NextActionPreview>, target: Target, isVariant: boolean, baseKind?: string): Partial<NextActionPreview> {
  const { create_followup_type: _t, sequence: _s, ...rest } = a; void _t; void _s;
  const out: Partial<NextActionPreview> = { ...rest };
  const setKind = (k: NextActionPreview['kind']) => { if (isVariant && k === baseKind) delete out.kind; else out.kind = k; };
  if (target.kind === 'task') {
    const k = isTaskKind(a.kind) ? a.kind! : isTaskKind(baseKind) && isVariant ? baseKind! : 'create_followup';
    setKind(k as NextActionPreview['kind']);
    out.create_followup_type = target.type as NextActionPreview['create_followup_type'];
  } else if (target.kind === 'sequence') { setKind('start_sequence'); out.sequence = target.key; }
  else if (target.kind === 'appointment') setKind('book_appointment');
  else if (target.kind === 'continue') setKind('continue_sequence');
  else setKind('none');
  if (out.kind && !isVariant) { const { kind, ...others } = out; return { kind, ...others }; }
  return out;
}

/** The target an action currently has (for the drawer's "Then"). */
export function targetOf(a: Partial<NextActionPreview> | null | undefined, waiting?: OutcomeWaiting): Target | null {
  if (a?.kind === 'book_appointment') return { kind: 'appointment' };
  if (a?.kind === 'start_sequence' && a.sequence) return { kind: 'sequence', key: a.sequence };
  if (a?.kind === 'continue_sequence') return { kind: 'continue' };
  if (a && a.kind !== 'none' && a.create_followup_type) return { kind: 'task', type: a.create_followup_type };
  if (waiting) return { kind: 'wait', waiting };
  return null;
}
export const targetValue = (t: Target | null) => (!t ? '' : t.kind === 'task' ? `task:${t.type}` : t.kind === 'sequence' ? `seq:${t.key}` : t.kind === 'wait' ? `wait:${t.waiting}` : t.kind);
export function parseTargetValue(v: string): Target | null {
  if (v.startsWith('task:')) return { kind: 'task', type: v.slice(5) };
  if (v.startsWith('seq:')) return { kind: 'sequence', key: v.slice(4) };
  if (v.startsWith('wait:')) return { kind: 'wait', waiting: v.slice(5) as OutcomeWaiting };
  if (v === 'appointment' || v === 'continue') return { kind: v };
  return null;
}

/** Re-routes one action of an outcome. Timing, assignee and notes are kept. */
export function setOutcomeTarget(c: Catalog, ref: OutcomeRef, target: Target, part: ActionPart = 'primary'): Catalog {
  return updateOutcome(c, ref, (o) => {
    if (o.is_terminal) return o;
    const isVariant = typeof part !== 'string';
    const baseKind = typeof part === 'string' ? undefined : 'variant' in part ? o.next_action_preview?.kind : o.on_max_attempts?.next_action?.kind;
    if (target.kind === 'wait') {
      if (part !== 'primary') return o;
      const a = retarget(o.next_action_preview ?? { kind: 'none' }, target, false);
      return { ...o, next_action_preview: a as NextActionPreview, waiting: target.waiting };
    }
    const next = setPart(o, part, (a) => retarget(a, target, isVariant, baseKind));
    if (part === 'primary' && next.waiting) { const { waiting: _w, ...rest } = next; void _w; return rest; }
    return next;
  });
}

/** "Ask the employee for the date" on or off: the delay stays as the fallback. */
export function setOutcomeAskDate(c: Catalog, ref: OutcomeRef, on: boolean): Catalog {
  return updateOutcome(c, ref, (o) => {
    const a = o.next_action_preview;
    if (o.is_terminal || !a || !isTaskKind(a.kind) || !a.create_followup_type) return o;
    if (on) return { ...o, requires: { ...o.requires, reschedule_contact_date: true }, next_action_preview: { ...a, kind: 'schedule_recontact', use_field: 'reschedule_contact_date' } };
    const { use_field: _u, ...rest } = a; void _u;
    const requires = { ...o.requires };
    delete requires.reschedule_contact_date;
    const next: FollowUpOutcomeConfig = { ...o, next_action_preview: { ...rest, kind: 'create_followup' } };
    if (Object.keys(requires).length) next.requires = requires; else delete next.requires;
    if (!rest.delay && rest.delay_days === undefined) next.next_action_preview = { ...next.next_action_preview!, delay: { value: 1, unit: 'days' } };
    return next;
  });
}

/** Sets the delay (and time of day); clears the legacy delay_days and a delay taken from a catalog setting. */
/** The same timing as an action already has (legacy delay_days included): nothing to change. */
function sameTiming(a: Partial<NextActionPreview> | Partial<AppointmentReminder>, delay: NextActionDelay, atTime: string | null): boolean {
  if ('delay_ref' in a && a.delay_ref) return false;
  const d = actionDelay(a);
  return d.unit === delay.unit && d.value === delay.value && (a.at_time ?? null) === atTime;
}
const normalDelay = (delay: NextActionDelay): NextActionDelay => ({ value: delay.unit === 'next_open' || delay.unit === 'next_period' ? 0 : delay.value, unit: delay.unit });
const timedAt = (delay: NextActionDelay, atTime?: string | null) => (delay.unit === 'days' || delay.unit === 'at_time' ? atTime ?? null : null);

/** Sets the delay (and time of day); clears the legacy delay_days and a delay taken from a catalog setting. */
export function setOutcomeTiming(c: Catalog, ref: OutcomeRef, part: ActionPart, delay: NextActionDelay, atTime?: string | null): Catalog {
  return updateAction(c, ref, part, (a) => {
    const d = normalDelay(delay); const t = timedAt(d, atTime);
    if (sameTiming(a, d, t)) return a;
    const { delay_ref: _r, ...rest } = a; void _r;
    return withDelay(rest, d, t);
  });
}

export function setOutcomeAssignee(c: Catalog, ref: OutcomeRef, part: ActionPart, assignee: NextActionAssignee): Catalog {
  return updateAction(c, ref, part, (a) => {
    if (a.assignee === assignee || (assignee === 'owner' && !a.assignee)) return a;
    if (assignee === 'owner') { const { assignee: _x, ...rest } = a; void _x; return rest; }
    return { ...a, assignee };
  });
}

export function setOutcomePriority(c: Catalog, ref: OutcomeRef, part: ActionPart, priority: 'low' | 'normal' | 'high' | null): Catalog {
  return updateAction(c, ref, part, (a) => {
    if ((a.priority ?? null) === priority) return a;
    if (!priority) { const { priority: _p, ...rest } = a; void _p; return rest; }
    return { ...a, priority };
  });
}

/** "Try up to N times, then …": null removes the cap. A new cap keeps the
 *  same next action at the maximum until a target is chosen (still valid). */
export function setMaxAttempts(c: Catalog, ref: OutcomeRef, n: number | null): Catalog {
  return updateOutcome(c, ref, (o) => {
    if (o.is_terminal) return o;
    if (n === null) { const { max_attempts: _m, on_max_attempts: _o, ...rest } = o; void _m; void _o; return rest; }
    return { ...o, max_attempts: n, on_max_attempts: o.on_max_attempts ?? {} };
  });
}

/** What happens at the cap (null = the same next action; only the status changes). */
export function setOnMaxTarget(c: Catalog, ref: OutcomeRef, target: Target | null): Catalog {
  return updateOutcome(c, ref, (o) => {
    if (!o.max_attempts || target?.kind === 'wait') return o;
    const om = o.on_max_attempts ?? {};
    if (!target) { const { next_action: _n, ...rest } = om; void _n; return { ...o, on_max_attempts: rest }; }
    return setPart({ ...o, on_max_attempts: om }, 'max', (a) => retarget(a, target, false));
  });
}

// ---------------------------------------------------------------- milestones, reminders, sequences, checkpoints
export function setMilestoneTaskTiming(c: Catalog, key: MilestoneKey, index: number, delay: NextActionDelay, atTime?: string | null): Catalog {
  const m = c.milestones?.[key];
  const cr = m?.creates?.[index];
  if (!m || !cr) return c;
  const d = normalDelay(delay); const t = timedAt(d, atTime);
  if (sameTiming(cr, d, t)) return c;
  const { delay_ref: _r, ...rest } = cr; void _r;
  const next = withDelay(rest, d, t);
  return { ...c, milestones: { ...c.milestones, [key]: { ...m, creates: m.creates!.map((x, i) => (i === index ? next : x)) } } };
}

export type ReminderPatch = Partial<Pick<AppointmentReminder, 'enabled' | 'mode' | 'template_key' | 'message_ar' | 'message_en'>> & { delay?: NextActionDelay; at_time?: string | null };
export function setReminder(c: Catalog, index: number, patch: ReminderPatch): Catalog {
  const list = c.appointment?.reminders ?? [];
  const r = list[index];
  if (!r) return c;
  const { delay, at_time, ...plain } = patch;
  let next: AppointmentReminder = { ...r, ...plain };
  for (const k of Object.keys(plain) as Array<keyof typeof plain>) if (plain[k] === undefined || plain[k] === '') delete (next as unknown as Record<string, unknown>)[k];
  if (delay || at_time !== undefined) {
    const d = delay ?? actionDelay(next); const t = at_time === undefined ? next.at_time ?? null : at_time;
    if (!sameTiming(next, d, t)) next = withDelay(next, d, t);
  }
  if (same(next, r)) return c;
  return { ...c, appointment: { ...c.appointment, reminders: list.map((x, i) => (i === index ? next : x)) } };
}

function updateSequence(c: Catalog, key: string, fn: (s: SequenceConfig) => SequenceConfig): Catalog {
  const s = c.sequences?.[key];
  if (!s) return c;
  const next = fn(structuredClone(s));
  if (same(next, s)) return c;
  return { ...c, sequences: { ...c.sequences, [key]: next } };
}
export function setSequenceStep(c: Catalog, key: string, index: number, patch: Partial<SequenceStep>): Catalog {
  return updateSequence(c, key, (s) => {
    const st = s.steps[index];
    if (!st) return s;
    const next: SequenceStep = { ...st, ...patch };
    for (const k of Object.keys(patch) as Array<keyof SequenceStep>) if (patch[k] === undefined || patch[k] === '') delete next[k];
    s.steps[index] = next;
    return s;
  });
}
export function addSequenceStep(c: Catalog, key: string): Catalog {
  return updateSequence(c, key, (s) => {
    const last = s.steps[s.steps.length - 1];
    s.steps.push({ day: (last?.day ?? -7) + 7, channel: 'whatsapp', mode: 'task', template_key: last?.template_key ?? 'weekly_check_in' });
    return s;
  });
}
export function removeSequenceStep(c: Catalog, key: string, index: number): Catalog {
  return updateSequence(c, key, (s) => (s.steps.length > 1 ? { ...s, steps: s.steps.filter((_, i) => i !== index) } : s));
}
export function setSequenceProps(c: Catalog, key: string, patch: Partial<Pick<SequenceConfig, 'end_status' | 'end_after_days'>>): Catalog {
  return updateSequence(c, key, (s) => ({ ...s, ...patch }));
}

export function setReservationDays(c: Catalog, days: number): Catalog {
  if (c.reservation?.followup_days === days) return c;
  return { ...c, reservation: { ...c.reservation, followup_days: days } };
}
export function setFinancingDays(c: Catalog, days: number): Catalog {
  if (!c.financing || c.financing.checkpoint_days === days) return c;
  return { ...c, financing: { ...c.financing, checkpoint_days: days } };
}
export function setFinancingStatus(c: Catalog, status: string, patch: { client_status?: string | null; checkpoint_days?: number | null }): Catalog {
  if (!c.financing) return c;
  const cur = c.financing.statuses?.[status] ?? {};
  const next: Record<string, unknown> = { ...cur };
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === '' || v === undefined) delete next[k]; else next[k] = v; }
  if (same(next, cur)) return c;
  return { ...c, financing: { ...c.financing, statuses: { ...c.financing.statuses, [status]: next } } };
}

// ---------------------------------------------------------------- drag & drop
export interface DropResult { ok: boolean; catalog: Catalog; reason_en?: string; reason_ar?: string }
/** Dropping an outcome's handle on a node: a task (here or a "go to" box of
 *  another process) re-routes the outcome to create it, keeping its delay; a
 *  sequence starts it; the appointment box books the appointment. Everything
 *  else is refused with a reason. */
export function validateDrop(c: Catalog, source: OutcomeRef, targetNode: string, activeTypes?: ReadonlySet<string>): DropResult {
  const no = (en: string, ar: string): DropResult => ({ ok: false, catalog: c, reason_en: en, reason_ar: ar });
  const o = getOutcomeConfig(c, source);
  if (!o) return no('Drag from an outcome row of a task.', 'اسحب من صف نتيجة في مهمة.');
  if (o.is_terminal) return no('A closing outcome ends the follow-up; its stage effect is fixed.', 'نتيجة الإغلاق تنهي المتابعة؛ أثرها على المرحلة ثابت.');
  const node = targetNode.startsWith('goto:') ? targetNode.slice(5).split(':').slice(1).join(':') : targetNode;
  let target: Target | null = null;
  const typeKey = node.startsWith('task:') ? node.slice(5) : targetNode.startsWith('goto:') && !node.startsWith('@') && !node.startsWith('seq:') ? node : null;
  if (typeKey !== null) {
    if (!c.followup_types.some((t) => t.type === typeKey)) return no('That task type is not in the catalog.', 'نوع المهمة غير موجود في الدليل.');
    if (activeTypes && !activeTypes.has(typeKey)) return no('That task type is switched off; switch it on in the list view first.', 'نوع المهمة متوقف؛ فعّله أولاً من عرض القائمة.');
    target = { kind: 'task', type: typeKey };
  } else if (node.startsWith('seq:') && node !== 'seq:*running') {
    const key = node.slice(4);
    if (!c.sequences?.[key]) return no('That sequence is not in the catalog.', 'السلسلة غير موجودة في الدليل.');
    target = { kind: 'sequence', key };
  } else if (node === 'event:appointment_booked' || node === '@appointment') {
    if (!(o.requires?.appointment_created || o.requires?.new_appointment_datetime))
      return no('Only outcomes that record an appointment can book one.', 'فقط النتائج التي تسجّل موعداً يمكنها حجز موعد.');
    target = { kind: 'appointment' };
  } else if (node === 'seq:*running') {
    return no('“Continue the sequence” is an exception for sequence steps; set it in the side panel.', '«متابعة السلسلة» استثناء لخطوات السلسلة؛ اضبطه من اللوحة الجانبية.');
  } else if (node.startsWith('end:')) {
    return no('Endings come from closing outcomes; a stage effect cannot be changed here.', 'النهايات تأتي من نتائج الإغلاق؛ لا يمكن تغيير أثر المرحلة هنا.');
  } else if (node.startsWith('wait:')) {
    return no('Choose what the outcome waits for in the side panel.', 'اختر ما تنتظره النتيجة من اللوحة الجانبية.');
  } else {
    return no('Drop on a task, a sequence or the appointment.', 'أفلت على مهمة أو سلسلة أو الموعد.');
  }
  return { ok: true, catalog: setOutcomeTarget(c, source, target) };
}

// ---------------------------------------------------------------- service settings
/** Operating settings the service processes show and edit, each in the store
 *  that owns it today: `ops` = app_workspaces.settings (app_coverage_save
 *  ops_settings_save), `policy` = app_sales_policy.config (app_sales_timing_save),
 *  `rule` = the enabled service rule of a kind (app_coverage_save
 *  service_rule_save, 20261010200100; path = [what, ...keys]). */
export interface ServiceSettings { ops: OpsSettings | null; policy: SalesPolicyConfig | null; rules?: ServiceRule[] | null }
export type SettingKind = 'number' | 'boolean' | 'role' | 'realtime' | 'mode' | 'type' | 'weekday' | 'roles' | 'text' | 'live' | 'time';
export interface SettingDef { id: string; store: 'ops' | 'policy' | 'rule'; path: string[]; kind: SettingKind; min?: number; max?: number; en: string; ar: string; liveType?: string }

/** The enabled rule of a kind in the draft settings (undefined when none is loaded or it is off). */
export const ruleOf = (s: ServiceSettings, what: string) => (s.rules ?? []).find((r) => r.what === what && r.enabled);
/** Rules whose draft differs from what was loaded (saved one by one). */
export function changedRules(saved: ServiceRule[] | null | undefined, draft: ServiceRule[] | null | undefined): ServiceRule[] {
  if (!saved || !draft) return [];
  return draft.filter((r) => !same(saved.find((x) => x.key === r.key), r));
}

const D = (id: string, store: SettingDef['store'], path: string[], kind: SettingKind, en: string, ar: string, min?: number, max?: number, liveType?: string): SettingDef =>
  ({ id, store, path, kind, en, ar, min, max, liveType });
export const SETTINGS: Record<string, SettingDef> = Object.fromEntries([
  D('message_response_minutes', 'ops', ['targets', 'message_response_minutes'], 'number', 'Reply to messages within (minutes)', 'الرد على الرسائل خلال (دقيقة)', 1, 240),
  D('backlog_due_after_opening_minutes', 'ops', ['targets', 'backlog_due_after_opening_minutes'], 'number', 'Outside-hours messages due after opening (minutes)', 'رسائل خارج الدوام تُستحق بعد الافتتاح بـ (دقيقة)', 0, 240),
  D('warn_backup_before_minutes', 'ops', ['escalation', 'warn_backup_before_minutes'], 'number', 'Warn the person on duty before the deadline (minutes)', 'تنبيه المناوب قبل المهلة (دقيقة)', 0, 60),
  D('supervisor_role', 'ops', ['escalation', 'supervisor_role'], 'role', 'Supervisor role', 'دور المشرف'),
  D('realtime_for', 'ops', ['escalation', 'realtime_for'], 'realtime', 'Alert the supervisor at once for', 'تنبيه المشرف فوراً عند'),
  D('digest_every_minutes', 'ops', ['escalation', 'digest_every_minutes'], 'number', 'Digest other late items every (minutes)', 'ملخص بقية التأخيرات كل (دقيقة)', 15, 1440),
  D('escalation_mode', 'ops', ['escalation', 'mode'], 'mode', 'Escalation notifications', 'إشعارات التصعيد'),
  D('ack_enabled', 'ops', ['outside_hours', 'ack_enabled'], 'boolean', 'Outside-hours acknowledgement (held, never sent)', 'رد خارج الدوام (محجوز، لا يُرسل)'),
  D('ack_template', 'ops', ['outside_hours', 'ack_template'], 'text', 'Acknowledgement template', 'قالب الرد خارج الدوام'),
  D('missed_call_callback_minutes', 'ops', ['targets', 'missed_call_callback_minutes'], 'number', 'Call back a missed call within (minutes)', 'معاودة الاتصال الفائت خلال (دقيقة)', 1, 240),
  D('call_callback_after_opening_minutes', 'ops', ['outside_hours', 'call_callback_after_opening_minutes'], 'number', 'Outside hours: call back after opening (minutes)', 'خارج الدوام: المعاودة بعد الافتتاح بـ (دقيقة)', 0, 240),
  D('missed_call_live', 'policy', ['live_response_types'], 'live', 'Goes to whoever is on shift', 'تذهب لمن على رأس الدوام', undefined, undefined, 'missed_call_callback'),
  D('no_show_grace_minutes', 'policy', ['no_show_grace_minutes'], 'number', 'No-show after the appointment (minutes)', 'عدم الحضور بعد الموعد (دقيقة)', 10, 10080),
  D('backstop_enabled', 'policy', ['backstop_enabled'], 'boolean', 'Create a task for every client without a next action', 'إنشاء مهمة لكل عميل بلا إجراء تالٍ'),
  D('backstop_grace_minutes', 'policy', ['backstop_grace_minutes'], 'number', 'After (minutes without a next action)', 'بعد (دقيقة بلا إجراء تالٍ)', 5, 1440),
  D('backstop_max_per_tick', 'policy', ['backstop_max_per_tick'], 'number', 'At most per run', 'الحد الأقصى في كل دورة', 1, 500),
  D('backstop_followup_type', 'policy', ['backstop_followup_type'], 'type', 'Backstop task', 'مهمة الاحتياط'),
  D('backstop_no_show_type', 'policy', ['backstop_no_show_type'], 'type', 'Backstop task after a no-show', 'مهمة الاحتياط بعد عدم الحضور'),
  D('overdue_notify_enabled', 'policy', ['overdue_notify_enabled'], 'boolean', 'Overdue notices on', 'تنبيهات التأخر مفعّلة'),
  D('overdue_notify_assignee_minutes', 'policy', ['overdue_notify_assignee_minutes'], 'number', 'Tell the assignee after (minutes late)', 'تنبيه المسؤول بعد (دقيقة تأخر)', 0, 1440),
  D('overdue_escalate_minutes', 'policy', ['overdue_escalate_minutes'], 'number', 'Tell the supervisor after (minutes late)', 'تنبيه المشرف بعد (دقيقة تأخر)', 1, 10080),
  D('overdue_max_per_tick', 'policy', ['overdue_max_per_tick'], 'number', 'At most notices per run', 'الحد الأقصى للتنبيهات في كل دورة', 1, 1000),
  D('quality_enabled', 'ops', ['quality', 'enabled'], 'boolean', 'Create quality reviews weekly', 'إنشاء مراجعات الجودة أسبوعياً'),
  D('quality_calls', 'ops', ['quality', 'calls_per_week'], 'number', 'Calls per person per week', 'مكالمات لكل موظف أسبوعياً', 0, 20),
  D('quality_conversations', 'ops', ['quality', 'conversations_per_week'], 'number', 'Conversations per person per week', 'محادثات لكل موظف أسبوعياً', 0, 20),
  D('quality_weekday', 'ops', ['quality', 'weekday'], 'weekday', 'Review day', 'يوم المراجعة'),
  D('quality_roles', 'ops', ['quality', 'roles'], 'roles', 'Review people holding', 'مراجعة أعمال من يحملون'),
  // Service rules (20261010200100): what the service processes run on once a rule is on.
  D('rule_reply_minutes', 'rule', ['message_reply', 'target_minutes'], 'number', 'Reply on the official WhatsApp within (minutes)', 'الرد على واتساب الرسمي خلال (دقيقة)', 1, 1440),
  D('rule_reply_after_open', 'rule', ['message_reply', 'outside', 'after_open_minutes'], 'number', 'Outside its hours: due after the next opening (minutes)', 'خارج أوقاتها: تُستحق بعد الافتتاح بـ (دقيقة)', 0, 240),
  D('rule_callback_minutes', 'rule', ['missed_call_callback', 'target_minutes'], 'number', 'Call back a missed call within (minutes)', 'معاودة الاتصال الفائت خلال (دقيقة)', 1, 1440),
  D('rule_callback_not_before', 'rule', ['missed_call_callback', 'outside', 'not_before'], 'time', 'Outside its hours: not before', 'خارج أوقاتها: ليس قبل'),
  D('rule_callback_due_by', 'rule', ['missed_call_callback', 'outside', 'due_by'], 'time', 'Outside its hours: due by', 'خارج أوقاتها: تُستحق قبل'),
  D('rule_callback_after_open', 'rule', ['missed_call_callback', 'outside', 'after_open_minutes'], 'number', '…or minutes after that day’s opening, if later', '…أو دقائق بعد بدء دوام ذلك اليوم إن كان أبعد', 0, 240),
  D('rule_apology', 'rule', ['missed_call_callback', 'apology', 'enabled'], 'boolean', 'WhatsApp apology for every missed call (held, never sent)', 'اعتذار واتساب لكل مكالمة فائتة (محجوز، لا يُرسل)'),
].map((d) => [d.id, d]));

export const QUALITY_DEFAULT: QualitySettings = { enabled: true, calls_per_week: 3, conversations_per_week: 3, roles: ['customer_service', 'agent'], weekday: 4 };
const POLICY_DEFAULTS: Partial<SalesPolicyConfig> = { overdue_notify_enabled: true, overdue_max_per_tick: 100 };

/** The current value of a setting (defaults where the store has none yet); undefined when the store is not loaded. */
export function getSetting(s: ServiceSettings, id: string): unknown {
  const def = SETTINGS[id];
  if (!def) return undefined;
  if (def.store === 'rule') {
    let v: unknown = ruleOf(s, def.path[0]!);
    for (const k of def.path.slice(1)) v = (v as Record<string, unknown> | undefined)?.[k];
    return v;
  }
  const root = def.store === 'ops' ? s.ops : s.policy;
  if (!root) return undefined;
  if (def.kind === 'live') return ((root as SalesPolicyConfig).live_response_types ?? []).includes(def.liveType!);
  let v: unknown = root;
  for (const k of def.path) v = (v as Record<string, unknown> | undefined)?.[k];
  if (v === undefined && def.path[0] === 'quality') v = (QUALITY_DEFAULT as unknown as Record<string, unknown>)[def.path[1]!];
  if (v === undefined && def.store === 'policy') v = (POLICY_DEFAULTS as Record<string, unknown>)[def.path[0]!];
  if (v === undefined && def.id === 'escalation_mode') v = 'log_only';
  return v;
}

/** Sets a setting; returns the same object when the value is unchanged. */
export function setSetting(s: ServiceSettings, id: string, value: unknown): ServiceSettings {
  const def = SETTINGS[id];
  if (!def || same(getSetting(s, id), value)) return s;
  if (def.store === 'rule') {
    const rule = ruleOf(s, def.path[0]!);
    if (!rule) return s;
    const keys = def.path.slice(1);
    const next = structuredClone(rule) as unknown as Record<string, unknown>;
    let at = next;
    for (const k of keys.slice(0, -1)) { at[k] = { ...((at[k] as Record<string, unknown>) ?? {}) }; at = at[k] as Record<string, unknown>; }
    at[keys[keys.length - 1]!] = value;
    return { ...s, rules: (s.rules ?? []).map((r) => (r.key === rule.key ? next as unknown as ServiceRule : r)) };
  }
  if (def.store === 'policy') {
    if (!s.policy) return s;
    if (def.kind === 'live') {
      const list = s.policy.live_response_types ?? [];
      const on = !!value;
      const next = on ? [...list, def.liveType!] : list.filter((x) => x !== def.liveType);
      return { ...s, policy: { ...s.policy, live_response_types: next, ...(on ? {} : { live_response_new_only: (s.policy.live_response_new_only ?? []).filter((x) => x !== def.liveType) }) } };
    }
    return { ...s, policy: { ...s.policy, [def.path[0]!]: value } };
  }
  if (!s.ops) return s;
  const [group, key] = def.path as [string, string];
  const base = group === 'quality' ? { ...QUALITY_DEFAULT, ...(s.ops.quality ?? {}) } : { ...(s.ops as unknown as Record<string, Record<string, unknown>>)[group] };
  return { ...s, ops: { ...s.ops, [group]: { ...base, [key]: value } } as OpsSettings };
}

/** The policy keys a draft changed (sent alone to app_sales_timing_save, which merges). */
export function changedPolicy(saved: SalesPolicyConfig | null, draft: SalesPolicyConfig | null): Partial<SalesPolicyConfig> {
  if (!saved || !draft) return {};
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(draft) as Array<keyof SalesPolicyConfig>) if (!same(saved[k], draft[k])) out[k] = draft[k];
  return out as Partial<SalesPolicyConfig>;
}
