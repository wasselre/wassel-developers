/**
 * One canvas per sales PROCESS (processes.ts), derived from the live catalog
 * (app_sales_policy.catalog), the Sales timings (app_sales_policy.config) and
 * the workspace operating settings — Settings → Workspaces → Sales → Task
 * types & workflows. Pure: no React, no database. `processToGraph` returns
 * boxes and lines with a deterministic left-to-right layout (no overlaps);
 * `overviewGraph` the map of all ten processes. The edits live in
 * processEdits.ts and are saved through the stores that own them.
 */
import type {
  AppointmentReminder, FollowUpOutcomeConfig, FollowUpTypeConfig, MilestoneKey, MilestoneTask, NextActionAssignee, NextActionCondition,
  NextActionPreview, OutcomeWaiting, SalesProcessConfig,
} from './types';
import { choiceLabel, getOutcome } from './outcomes';
import { stagesOf, stageWords } from './lostReasons';
import { PROCESSES, getProcess, processOfMilestone, processOfSequence, processOfTaskType, type ProcessDef, type ProcessKey } from './processes';
import { actionDelay, effectiveVariant, getSetting, partKey, ruleOf, type ActionPart, type ServiceSettings } from './processEdits';
import { DUTY_KEYS, dutyLabel } from '@/lib/levelZero/duties';
import type { DutyKey } from '@/lib/access/types';

type Catalog = SalesProcessConfig;
export type Lang = 'en' | 'ar';

// ---------------------------------------------------------------- inputs
export interface GraphTaskType { key: string; active: boolean; name_en?: string; name_ar?: string; role_ids?: string[] }
export interface GraphRole { id?: string; key: string | null; name_en: string; name_ar: string }
export interface GraphOptions {
  /** Task types whose secondary ("More") outcomes are shown. */
  expanded?: ReadonlySet<string>;
  /** Show every secondary outcome (tests, search). */
  expandAll?: boolean;
}

// ---------------------------------------------------------------- output
export type NodeKind = 'trigger' | 'task' | 'event' | 'sequence' | 'end' | 'goto' | 'wait' | 'service' | 'missing' | 'process';
export type EdgeStyle = 'solid' | 'dashed' | 'dotted';
export type EdgeRef =
  | { kind: 'outcome'; type: string; value: string; system: boolean; part: ActionPart }
  | { kind: 'milestone'; key: string; index: number }
  | { kind: 'reminder'; index: number }
  | { kind: 'sequence'; key: string }
  | { kind: 'info' };

export interface OutcomeRow {
  value: string;
  label: string;
  system: boolean;
  secondary: boolean;
  terminal: boolean;
  handleId: string;
  /** The next step in words: "→ WhatsApp Follow-up · +2 days at 10:00", "→ Lost",
   *  "↻ again next shift · up to 2×, then → …" (a loop back into the same task),
   *  "waits for the appointment", "no next step". */
  target: string;
  /** The outcome creates the same task again: shown in the row, no line drawn. */
  loop: boolean;
  /** "If Interested → WhatsApp follow-up in 2 days at 10:00, assigned to the owner." */
  summary: string;
  deadEnd: boolean;
}
export interface TaskNodeData {
  type: string; label: string; channel: string; roles: string; inactive: boolean; objective: string; keepDue: boolean;
  rows: OutcomeRow[]; hiddenCount: number; expanded: boolean; lines: string[];
}
export interface LinesNodeData { label: string; sub?: string; lines: string[]; key?: string }
export interface SequenceNodeData { key: string; label: string; days: string; mode: string; endStatus: string; lines: string[] }
export type EndTone = 'won' | 'loss' | 'unqualified' | 'unresponsive' | 'suspended' | 'neutral';
export interface EndNodeData { label: string; sub: string; tone: EndTone }
export interface GotoNodeData { process: ProcessKey; label: string; sub: string; target: string }
export interface ServiceNodeData { step: string; label: string; lines: Array<{ label: string; value: string }>; settings: string[]; note?: string }
export interface ProcessNodeData { process: ProcessKey; kind: 'journey' | 'service'; order: number; label: string; trigger: string; tasks: number; lines: string[] }
export type NodeData = TaskNodeData | LinesNodeData | SequenceNodeData | EndNodeData | GotoNodeData | ServiceNodeData | ProcessNodeData;

export interface ProcessNode { id: string; kind: NodeKind; column: number; position: { x: number; y: number }; width: number; height: number; data: NodeData }
export interface ProcessEdge {
  id: string; source: string; sourceHandle?: string; target: string; style: EdgeStyle; label: string;
  /** Default: the box's input on its leading side. */
  targetHandle?: string;
  /** "up to 2×" on a capped outcome's main line. */
  badge?: string;
  /** A switched-off reminder. */
  faded?: boolean;
  /** Where the pill sits: next to the outcome row, or mid-way. */
  labelAt: 'source' | 'middle';
  /** Words for hover/drawer. */
  sentence: string;
  ref: EdgeRef;
  /** The pill is shown only on hover/selection (the outcome row already says it). */
  quiet?: boolean;
  /** Several outcomes of one task that lead to the same box share one line. */
  refs?: EdgeRef[];
}
export interface ProcessGraph { process: ProcessKey | 'overview'; nodes: ProcessNode[]; edges: ProcessEdge[]; width: number; height: number }

// ---------------------------------------------------------------- ids & geometry
export const TRIGGER_ID = 'trigger';
export const taskId = (type: string) => `task:${type}`;
export const eventId = (key: string) => `event:${key}`;
export const sequenceId = (key: string) => `seq:${key}`;
export const RUNNING_SEQUENCE_ID = 'seq:*running';
export const endStageId = (stage: string) => `end:stage:${stage}`;
export const endStatusId = (status: string) => `end:status:${status}`;
export const waitId = (w: string) => `wait:${w}`;
export const gotoId = (p: ProcessKey, target: string) => `goto:${p}:${target}`;
export const missingId = (type: string) => `missing:${type}`;
export const serviceId = (step: string) => `svc:${step}`;
export const processNodeId = (p: ProcessKey) => `process:${p}`;
export const outcomeHandle = (value: string, system = false) => `${system ? 's' : 'o'}:${value}`;
export const MORE_HANDLE = 'more';
export const IN_HANDLE = 'in';
export const OUT_HANDLE = 'out';

export const TASK_WIDTH = 380;
export const SIDE_WIDTH = 260;
export const SERVICE_WIDTH = 272;
export const COLUMN_GAP = 150;
export const NODE_GAP = 34;
export const TASK_HEADER = 66;
export const ROW_HEIGHT = 30;
export const LINE_HEIGHT = 18;
export const PROCESS_WIDTH = 270;
export const PROCESS_HEIGHT = 176;
export const SERVICE_BOX_WIDTH = 225;

/** Box height of a task node: fixed row heights keep the layout exact. */
export function taskHeight(rows: number, hasMore: boolean, lines = 0): number {
  return TASK_HEADER + lines * LINE_HEIGHT + (rows + (hasMore ? 1 : 0)) * ROW_HEIGHT + 10;
}
const linesHeight = (base: number, lines: number) => base + lines * LINE_HEIGHT;

// ---------------------------------------------------------------- words
const L = (lang: Lang, en: string, ar: string) => (lang === 'ar' ? ar : en);
/** Who a service rule makes responsible, in words: the holders of its duty (owner first), a legacy role, or whoever is on duty. */
const responsibleWords = (responsible: string, role: (key: string) => string, lang: Lang) => {
  if (responsible.startsWith('duty:') && DUTY_KEYS.includes(responsible.slice(5) as DutyKey)) {
    return `${dutyLabel(responsible.slice(5) as DutyKey, lang === 'ar')} · ${L(lang, 'on duty, owner first', 'المناوبون، المالك أولاً')}`;
  }
  if (responsible.startsWith('role:')) return `${role(responsible.slice(5))} · ${L(lang, 'in the rule’s hours', 'في أوقات القاعدة')}`;
  return L(lang, 'whoever is on duty', 'من على رأس الدوام');
};
const typeLabel = (c: Catalog, lang: Lang, key?: string) => {
  const t = c.followup_types.find((x) => x.type === key);
  return t ? L(lang, t.label_en, t.label_ar) : key ?? '';
};
const seqLabel = (c: Catalog, lang: Lang, key?: string) => {
  const s = key ? c.sequences?.[key] : undefined;
  return s ? L(lang, s.label_en, s.label_ar) : key ?? '';
};
const stageLabelOf = (c: Catalog, lang: Lang, value?: string) => {
  const s = c.stages.find((x) => x.value === value);
  return s ? L(lang, s.label_en, s.label_ar) : value ?? '';
};
export const outcomeLabel = (value: string, lang: Lang) => {
  const o = getOutcome(value);
  return o ? L(lang, o.label_en, o.label_ar) : value;
};
/** English names of the client statuses the canvas shows as endings. */
const STATUS_EN: Record<string, string> = {
  'غير متجاوب': 'Unresponsive', 'تعذّر التواصل بعد الزيارة': 'Unreachable after the visit', 'لا يوجد رد': 'No answer', 'غير مهتم': 'Not interested',
  'رقم خاطئ': 'Invalid number', 'مكرر': 'Duplicate', 'يريد إيجار': 'Wants rent', 'تم الإفراغ': 'Transferred', 'تم إلغاء الموعد': 'Appointment cancelled', 'يتم البحث': 'Searching',
};
export const statusLabel = (status: string, lang: Lang) => (lang === 'ar' ? status : STATUS_EN[status] ?? status);
const roleName = (roles: GraphRole[], key: string, lang: Lang) => {
  const r = roles.find((x) => x.key === key);
  return r ? L(lang, r.name_en, r.name_ar) : key;
};

const FIELD_WORDS: Record<string, [string, string]> = {
  interest_reason: ['reason', 'السبب'], financing_next_step: ['next step', 'الخطوة التالية'], payment_method: ['payment method', 'طريقة الدفع'],
  campaign_day: ['a campaign lead', 'عميل حملة'], escalation_reason: ['escalation', 'سبب التصعيد'], sequence_run_id: ['on a sequence step', 'ضمن خطوة سلسلة'],
};
const VALUE_WORDS: Record<string, [string, string]> = {
  whatsapp_no_response_5d: ['WhatsApp silence', 'عدم الرد على واتساب'], financing: ['financing', 'تمويل'], cash: ['cash', 'نقدي'],
};

/** A variant / milestone condition in words: "if recorded by Customer service (not the owner)". */
export function describeCondition(w: NextActionCondition | undefined, c: Catalog, lang: Lang, roles: GraphRole[] = []): string {
  if (!w) return '';
  const parts: string[] = [];
  if (w.recorded_by_role !== undefined) {
    const name = roleName(roles, w.recorded_by_role, lang);
    parts.push(L(lang, `recorded by ${name}`, `سجّلها ${name}`)
      + (w.recorded_by_owner === false ? L(lang, ' (not the owner)', ' (ليس المالك)') : w.recorded_by_owner === true ? L(lang, ' (the owner)', ' (المالك)') : ''));
  } else if (w.recorded_by_owner !== undefined) {
    parts.push(w.recorded_by_owner ? L(lang, 'recorded by the owner', 'سجّلها المالك') : L(lang, 'not recorded by the owner', 'لم يسجّلها المالك'));
  }
  if (w.client_stage) parts.push(L(lang, `the client is ${stageLabelOf(c, lang, w.client_stage)}`, `العميل في مرحلة ${stageLabelOf(c, lang, w.client_stage)}`));
  if (w.client_status) parts.push(L(lang, `status is ${statusLabel(w.client_status, lang)}`, `الحالة ${w.client_status}`));
  if (w.field) {
    const fw = FIELD_WORDS[w.field];
    const field = fw ? fw[lang === 'ar' ? 1 : 0] : w.field;
    if (w.equals !== undefined) {
      const vw = VALUE_WORDS[String(w.equals)];
      const value = vw ? vw[lang === 'ar' ? 1 : 0] : choiceLabel(String(w.equals), lang === 'ar');
      parts.push(w.field === 'escalation_reason' ? L(lang, `escalated from ${value}`, `مصعّد بسبب ${value}`) : `${field} = ${value}`);
    } else if (w.present === false) parts.push(L(lang, `no ${field}`, `بلا ${field}`));
    else parts.push(w.field === 'campaign_day' || w.field === 'sequence_run_id' ? field : L(lang, `${field} is set`, `${field} محدد`));
  }
  return L(lang, 'if ', 'إذا ') + parts.join(L(lang, ' and ', ' و'));
}

/** Short timing for a line: "+2 days at 10:00", "next shift", "next opening", "in 30 min", "on chosen date". */
export function timingWords(a: Partial<NextActionPreview> | Partial<MilestoneTask> | null | undefined, c: Catalog, lang: Lang, defaultTime = '10:00'): string {
  if (!a) return '';
  if (a.delay_ref === 'reservation.followup_days') {
    const n = c.reservation?.followup_days ?? 1;
    return L(lang, `+${n} ${n === 1 ? 'day' : 'days'} (reservation setting)`, `+${n} يوم (إعداد الحجز)`);
  }
  if (a.delay_ref === 'financing.checkpoint_days') {
    const n = c.financing?.checkpoint_days ?? 3;
    return L(lang, `+${n} days per status (financing setting)`, `+${n} أيام حسب الحالة (إعداد التمويل)`);
  }
  const useField = 'use_field' in a ? a.use_field : undefined;
  const hasDelay = !!a.delay || a.delay_days !== undefined;
  if (useField && !hasDelay) return useField === 'new_appointment_datetime' ? L(lang, 'at the new time', 'في الموعد الجديد') : L(lang, 'on chosen date', 'في التاريخ المختار');
  const d = actionDelay(a);
  const time = a.at_time ?? defaultTime;
  let words: string;
  if (d.unit === 'next_open') words = L(lang, 'next opening', 'عند أول فتح');
  else if (d.unit === 'next_period') words = L(lang, 'next shift', 'الفترة التالية');
  else if (d.unit === 'minutes') words = d.value === 0 ? L(lang, 'now', 'فوراً') : L(lang, `in ${d.value} min`, `بعد ${d.value} دقيقة`);
  else if (d.unit === 'hours') words = d.value === 0 ? L(lang, 'now', 'فوراً') : L(lang, `in ${d.value} h`, `بعد ${d.value} ساعة`);
  else if (d.unit === 'at_time') words = d.value === 0 ? L(lang, `today ${time}`, `اليوم ${time}`) : L(lang, `+${d.value} ${d.value === 1 ? 'day' : 'days'} at ${time}`, `+${d.value} يوم الساعة ${time}`);
  else if (d.value === 0) words = a.at_time ? L(lang, `today ${a.at_time}`, `اليوم ${a.at_time}`) : L(lang, 'now', 'فوراً');
  else words = L(lang, `+${d.value} ${d.value === 1 ? 'day' : 'days'} at ${time}`, `+${d.value} يوم الساعة ${time}`);
  if ('coverage' in a && a.coverage === 'sales') words += L(lang, ' (sales hours)', ' (دوام المبيعات)');
  if ('coverage' in a && a.coverage === 'customer_service') words += L(lang, ' (CS hours)', ' (دوام خدمة العملاء)');
  return useField ? L(lang, `on chosen date, else ${words}`, `في التاريخ المختار، وإلا ${words}`) : words;
}

/** Timing relative to the appointment day: "day before 10:00", "same day 09:00". */
export function reminderTiming(r: AppointmentReminder, lang: Lang, defaultTime = '10:00'): string {
  const d = actionDelay(r);
  const time = r.at_time ?? defaultTime;
  if (d.value === 0) return L(lang, `same day ${time}`, `يوم الموعد ${time}`);
  if (d.value === -1) return L(lang, `day before ${time}`, `قبل الموعد بيوم ${time}`);
  if (d.value < 0) return L(lang, `${-d.value} days before ${time}`, `قبل الموعد بـ${-d.value} أيام ${time}`);
  return L(lang, `${d.value} days after ${time}`, `بعد الموعد بـ${d.value} أيام ${time}`);
}

/** "→ on-shift Customer service", "→ whoever recorded it"; empty for the owner. */
export function assigneeWords(a: NextActionAssignee | undefined, roles: GraphRole[], lang: Lang): string {
  if (!a || a === 'owner') return '';
  if (a === 'responder') return L(lang, '→ whoever recorded it', '← من سجّلها');
  return L(lang, `→ on-shift ${roleName(roles, a.slice(5), lang)}`, `← ${roleName(roles, a.slice(5), lang)} المناوب`);
}
function assigneeSentence(a: NextActionAssignee | undefined, roles: GraphRole[], lang: Lang, live: boolean): string {
  if (live && (!a || a === 'owner')) return L(lang, 'for whoever is on shift (the owner first)', 'لمن على رأس الدوام (المالك أولاً)');
  if (!a || a === 'owner') return L(lang, 'assigned to the owner', 'للمالك');
  if (a === 'responder') return L(lang, 'assigned to whoever recorded it', 'لمن سجّل النتيجة');
  return L(lang, `assigned to an on-shift ${roleName(roles, a.slice(5), lang)}`, `لـ${roleName(roles, a.slice(5), lang)} المناوب`);
}

const WAIT_WORDS: Record<OutcomeWaiting, [string, string]> = {
  appointment: ['waits for the appointment', 'ينتظر الموعد'],
  customer_reply: ['waits for the customer’s reply', 'ينتظر رد العميل'],
  existing_work: ['the client’s other work continues', 'تستمر مهام العميل الأخرى'],
};
const WEEKDAYS: Array<[string, string]> = [['Sunday', 'الأحد'], ['Monday', 'الإثنين'], ['Tuesday', 'الثلاثاء'], ['Wednesday', 'الأربعاء'], ['Thursday', 'الخميس'], ['Friday', 'الجمعة'], ['Saturday', 'السبت']];
export const weekdayName = (d: number, lang: Lang) => WEEKDAYS[d]?.[lang === 'ar' ? 1 : 0] ?? String(d);

// ---------------------------------------------------------------- builder
interface Ctx {
  c: Catalog; lang: Lang; roles: GraphRole[]; settings: ServiceSettings; defaultTime: string; tt: Map<string, GraphTaskType>;
  def: ProcessDef; opts: GraphOptions; nodes: Map<string, ProcessNode>; edges: ProcessEdge[]; live: Set<string>;
}
const newNode = (id: string, kind: NodeKind, width: number, height: number, data: NodeData): ProcessNode => ({ id, kind, column: -1, position: { x: 0, y: 0 }, width, height, data });
function add(x: Ctx, n: ProcessNode): ProcessNode {
  if (!x.nodes.has(n.id)) x.nodes.set(n.id, n);
  return x.nodes.get(n.id)!;
}
function edge(x: Ctx, e: Omit<ProcessEdge, 'labelAt' | 'sentence'> & { labelAt?: ProcessEdge['labelAt']; sentence?: string }) {
  if (x.edges.some((y) => y.id === e.id)) return;
  x.edges.push({ labelAt: 'middle', sentence: e.label, ...e });
}
const inProcess = (x: Ctx, type: string) => x.def.task_types.includes(type) && x.c.followup_types.some((t) => t.type === type);

function gotoNode(x: Ctx, p: ProcessKey, target: string, sub: string): string {
  const def = getProcess(p)!;
  const id = gotoId(p, target);
  add(x, newNode(id, 'goto', SIDE_WIDTH, 76, { process: p, label: L(x.lang, def.name_en, def.name_ar), sub, target } satisfies GotoNodeData));
  return id;
}
function missingNode(x: Ctx, type: string, known: boolean): string {
  const id = missingId(type);
  add(x, newNode(id, 'missing', SIDE_WIDTH, 68, {
    label: known ? L(x.lang, `“${typeLabel(x.c, x.lang, type)}” belongs to no process`, `«${typeLabel(x.c, x.lang, type)}» لا تتبع أي عملية`)
      : L(x.lang, `Unknown task type “${type}”`, `نوع مهمة غير معروف «${type}»`),
    sub: L(x.lang, 'Fix it in the side panel or the list view', 'صحّحه من اللوحة الجانبية أو عرض القائمة'), lines: [],
  } satisfies LinesNodeData));
  return id;
}

/** The node a task type leads to: its own box here, a "go to" box of its process, or a problem box. */
function taskTarget(x: Ctx, type: string): { node: string; label: string } {
  const label = typeLabel(x.c, x.lang, type);
  if (inProcess(x, type)) return { node: taskId(type), label };
  const known = x.c.followup_types.some((t) => t.type === type);
  const p = known ? processOfTaskType(type) : null;
  if (p) return { node: gotoNode(x, p, type, label), label };
  return { node: missingNode(x, type, known), label };
}

/** What an action leads to: a node, or nothing. */
function resolveAction(x: Ctx, a: NextActionPreview | null | undefined): { node: string; label: string } | null {
  if (!a) return null;
  if (a.kind === 'book_appointment') {
    const label = L(x.lang, 'Appointment booked', 'حجز موعد');
    if (x.def.milestones.includes('appointment_booked')) return { node: eventId('appointment_booked'), label };
    return { node: gotoNode(x, 'appointment_visit', '@appointment', label), label };
  }
  if (a.kind === 'start_sequence') {
    if (!a.sequence) return null;
    const label = seqLabel(x.c, x.lang, a.sequence);
    const p = processOfSequence(a.sequence, x.c);
    if (!x.c.sequences?.[a.sequence]) return { node: missingNode(x, `sequence ${a.sequence}`, false), label };
    if (p && p !== x.def.key) return { node: gotoNode(x, p, `seq:${a.sequence}`, label), label };
    sequenceNode(x, a.sequence);
    return { node: sequenceId(a.sequence), label };
  }
  if (a.kind === 'continue_sequence') {
    add(x, newNode(RUNNING_SEQUENCE_ID, 'sequence', SIDE_WIDTH, linesHeight(70, 1), {
      key: '*running', label: L(x.lang, 'The running sequence', 'السلسلة الجارية'), days: L(x.lang, 'its next step', 'خطوتها التالية'), mode: 'WhatsApp', endStatus: '',
      lines: [L(x.lang, 'After its last step it ends', 'تنتهي بعد آخر خطوة')],
    } satisfies SequenceNodeData));
    return { node: RUNNING_SEQUENCE_ID, label: L(x.lang, 'Next sequence step', 'خطوة السلسلة التالية') };
  }
  if (a.kind === 'none' || !a.create_followup_type) return null;
  return taskTarget(x, a.create_followup_type);
}

function endNode(x: Ctx, id: string): string {
  const isStage = id.startsWith('end:stage:');
  const value = id.startsWith('end:stage:') ? id.slice(10) : id.startsWith('end:status:') ? id.slice(11) : '';
  const stage = isStage ? x.c.stages.find((s) => s.value === value) : undefined;
  const won = isStage && value === 'مغلق ناجح';
  const tone: EndTone = won ? 'won' : stage?.is_suspended ? 'suspended' : value === 'غير مؤهل' ? 'unqualified' : value === 'خاسر' || value === 'يريد إيجار' ? 'loss'
    : value === 'غير متجاوب' || value === 'تعذّر التواصل بعد الزيارة' ? 'unresponsive' : isStage ? 'loss' : 'neutral';
  const label = isStage ? stageLabelOf(x.c, x.lang, value) : value ? statusLabel(value, x.lang) : L(x.lang, 'Closed', 'مغلق');
  add(x, newNode(id, 'end', SIDE_WIDTH, 64, {
    label, tone,
    sub: won ? L(x.lang, 'Closed won — the sale is recorded', 'مغلق ناجح — تم تسجيل البيع')
      : isStage ? L(x.lang, 'Closed — follow-up ends', 'مغلق — تنتهي المتابعة') : tone === 'unresponsive' ? L(x.lang, 'Outreach stops; a reply reopens', 'تتوقف المتابعة؛ الرد يعيد فتحها') : L(x.lang, 'Client status', 'حالة العميل'),
  } satisfies EndNodeData));
  return id;
}
function waitNode(x: Ctx, w: OutcomeWaiting): string {
  const id = waitId(w);
  const lines: string[] = [];
  if (w === 'appointment' && x.def.key === 'appointment_visit') {
    const grace = getSetting(x.settings, 'no_show_grace_minutes');
    lines.push(L(x.lang, `No-show after ${grace ?? '—'} min`, `عدم حضور بعد ${grace ?? '—'} دقيقة`));
  }
  add(x, newNode(id, 'wait', SIDE_WIDTH, linesHeight(58, lines.length), {
    label: w === 'appointment' ? L(x.lang, 'Waits for the appointment', 'ينتظر الموعد') : w === 'customer_reply' ? L(x.lang, 'Waits for the customer’s reply', 'ينتظر رد العميل') : L(x.lang, 'Other open work continues', 'تستمر مهام العميل الأخرى'),
    sub: w === 'existing_work' ? L(x.lang, 'The client keeps their own follow-up', 'يبقى للعميل متابعته') : '', lines, key: w,
  } satisfies LinesNodeData));
  return id;
}

function sequenceNode(x: Ctx, key: string) {
  const s = x.c.sequences?.[key];
  if (!s) return;
  const modes = [...new Set(s.steps.map((st) => st.mode))];
  const last = s.steps[s.steps.length - 1]?.day ?? 0;
  add(x, newNode(sequenceId(key), 'sequence', SIDE_WIDTH, linesHeight(82, 2), {
    key, label: L(x.lang, s.label_en, s.label_ar),
    days: L(x.lang, 'Day ', 'اليوم ') + s.steps.map((st) => st.day).join(' · '),
    mode: `WhatsApp (${modes.map((m) => (m === 'auto' ? L(x.lang, 'held', 'محجوز') : L(x.lang, 'task', 'مهمة'))).join(' / ')})`,
    endStatus: statusLabel(s.end_status, x.lang),
    lines: [L(x.lang, 'A reply stops it', 'الرد يوقفها'), L(x.lang, `Ends ${s.end_after_days ?? 2} days after day ${last}`, `تنتهي بعد ${s.end_after_days ?? 2} يوم من اليوم ${last}`)],
  } satisfies SequenceNodeData));
  const end = endNode(x, endStatusId(s.end_status));
  edge(x, { id: `e:s:${key}`, source: sequenceId(key), sourceHandle: OUT_HANDLE, target: end, style: 'solid',
    label: L(x.lang, `no reply after day ${last}`, `لا رد بعد اليوم ${last}`),
    sentence: L(x.lang, `No reply after the last step (day ${last}) → the client becomes ${statusLabel(s.end_status, 'en')}; a later reply reopens them.`,
      `لا رد بعد آخر خطوة (اليوم ${last}) ← تصبح حالة العميل ${s.end_status}؛ أي رد لاحق يعيد فتحه.`),
    ref: { kind: 'sequence', key } });
}

function shortAction(x: Ctx, a: NextActionPreview): string {
  if (a.kind === 'start_sequence') return seqLabel(x.c, x.lang, a.sequence);
  if (a.kind === 'continue_sequence') return L(x.lang, 'continue the sequence', 'متابعة السلسلة');
  if (a.kind === 'book_appointment') return L(x.lang, 'book the appointment', 'حجز الموعد');
  return [typeLabel(x.c, x.lang, a.create_followup_type), timingWords(a, x.c, x.lang, x.defaultTime), assigneeWords(a.assignee, x.roles, x.lang)].filter(Boolean).join(' ');
}
function lineLabel(x: Ctx, a: NextActionPreview): string {
  if (a.kind === 'start_sequence') return L(x.lang, 'starts the sequence', 'تبدأ السلسلة');
  if (a.kind === 'continue_sequence') return L(x.lang, 'next step', 'الخطوة التالية');
  if (a.kind === 'book_appointment') return a.use_field ? L(x.lang, 'at the new time', 'في الموعد الجديد') : L(x.lang, 'books the visit', 'يحجز الزيارة');
  const live = !!a.create_followup_type && x.live.has(a.create_followup_type) && (!a.assignee || a.assignee === 'owner');
  return [timingWords(a, x.c, x.lang, x.defaultTime), assigneeWords(a.assignee, x.roles, x.lang), live ? L(x.lang, '→ on shift', '← المناوب') : '',
    a.priority === 'high' ? L(x.lang, '· high', '· عالية') : ''].filter(Boolean).join(' ');
}
function actionSentence(x: Ctx, a: NextActionPreview, target: string): string {
  if (a.kind === 'start_sequence') return L(x.lang, `the sequence “${target}” starts`, `تبدأ سلسلة «${target}»`);
  if (a.kind === 'continue_sequence') return L(x.lang, 'the running sequence continues with its next step', 'تستمر السلسلة الجارية بخطوتها التالية');
  if (a.kind === 'book_appointment') return L(x.lang, 'the appointment is booked (its reminders follow)', 'يُحجز الموعد (وتتبعه تذكيراته)');
  const live = !!a.create_followup_type && x.live.has(a.create_followup_type);
  return `${target} ${timingWords(a, x.c, x.lang, x.defaultTime)}, ${assigneeSentence(a.assignee, x.roles, x.lang, live)}`;
}

const reservationOutcome = (o: FollowUpOutcomeConfig) => !!o.requires?.reservation_id;

function taskNode(x: Ctx, t: FollowUpTypeConfig) {
  const tt = x.tt.get(t.type);
  const roles = (tt?.role_ids ?? []).map((id) => x.roles.find((r) => r.id === id)).filter(Boolean).map((r) => L(x.lang, r!.name_en, r!.name_ar)).join(L(x.lang, ', ', '، '));
  const expanded = !!x.opts.expandAll || !!x.opts.expanded?.has(t.type);
  const all = [...t.allowed_outcomes.filter((o) => !o.secondary).map((o) => [o, false] as const), ...t.allowed_outcomes.filter((o) => o.secondary).map((o) => [o, false] as const),
    ...(t.system_outcomes ?? []).map((o) => [o, true] as const)];
  const rows: OutcomeRow[] = all.map(([o, system]) => outcomeRow(x, t, o, system));
  const visible = rows.filter((r) => expanded || !r.secondary);
  const hidden = rows.length - visible.length;
  const lines: string[] = [];
  if (t.type === 'reservation_document_follow_up' && x.c.reservation) lines.push(L(x.lang, `Checkpoint every ${x.c.reservation.followup_days} day(s) while waiting`, `متابعة كل ${x.c.reservation.followup_days} يوم أثناء الانتظار`));
  if (t.type === 'financing_follow_up' && x.c.financing) lines.push(L(x.lang, `Checkpoint ${x.c.financing.checkpoint_days} days after each status`, `متابعة بعد ${x.c.financing.checkpoint_days} أيام من كل حالة`));
  if (x.live.has(t.type)) lines.push(L(x.lang, 'Goes to whoever is on shift (the owner first)', 'تذهب لمن على رأس الدوام (المالك أولاً)'));
  add(x, newNode(taskId(t.type), 'task', TASK_WIDTH, taskHeight(visible.length, rows.some((r) => r.secondary), lines.length), {
    type: t.type, label: L(x.lang, t.label_en, t.label_ar), channel: t.primary_channel, roles, inactive: x.tt.size > 0 && !(tt?.active ?? false),
    objective: L(x.lang, t.objective_en, t.objective_ar), keepDue: !!t.keep_due, rows, hiddenCount: hidden, expanded, lines,
  } satisfies TaskNodeData));
}

/** Whether an action creates the same task again (a retry or checkpoint loop). */
const loopsBack = (a: NextActionPreview | null | undefined, type: string) =>
  !!a && (a.kind === 'create_followup' || a.kind === 'schedule_recontact' || (!a.kind && !!a.create_followup_type)) && a.create_followup_type === type;

function outcomeRow(x: Ctx, t: FollowUpTypeConfig, o: FollowUpOutcomeConfig, system: boolean): OutcomeRow {
  const label = outcomeLabel(o.value, x.lang);
  const na = o.next_action_preview;
  const status = o.client_update_preview?.status;
  let target: string; let summary: string; let deadEnd = false; let loop = false;
  const resolved = o.is_terminal ? null : resolveTargetLabel(x, na);
  const exceptions = na?.variants?.length ? L(x.lang, ` · ${na.variants.length} exception${na.variants.length > 1 ? 's' : ''}`, ` · ${na.variants.length} استثناء`) : '';
  if (o.is_terminal) {
    const stage = stageWords(x.c, o.client_update_preview, x.lang);
    target = `→ ${stage ? stage : status ? statusLabel(status, x.lang) : L(x.lang, 'Closed', 'مغلق')}`;
    summary = L(x.lang, `If ${label} → the follow-up ends${stage ? ` (stage ${stage})` : ''}; every open task of the client closes.`,
      `إذا ${label} ← تنتهي المتابعة${stage ? ` (المرحلة ${stage})` : ''}؛ تُغلق كل مهام العميل المفتوحة.`);
  } else if (resolved && loopsBack(na, t.type)) {
    loop = true;
    const om = o.on_max_attempts;
    const atMax = o.max_attempts && om ? (om.next_action ? resolveTargetLabel(x, om.next_action) : om.status ? statusLabel(om.status, x.lang) : null) : null;
    target = L(x.lang, '↻ again ', '↻ مجدداً ') + lineLabel(x, na!)
      + (o.max_attempts ? L(x.lang, ` · up to ${o.max_attempts}×`, ` · حتى ${o.max_attempts} مرات`) : '')
      + (atMax ? L(x.lang, `, then → ${atMax}`, `، ثم ← ${atMax}`) : '') + exceptions;
    summary = L(x.lang, `If ${label} → the same task again: ${actionSentence(x, na!, resolved)}.`, `إذا ${label} ← المهمة نفسها مجدداً: ${actionSentence(x, na!, resolved)}.`);
  } else if (resolved) {
    const timing = na!.kind === 'create_followup' || na!.kind === 'schedule_recontact' || !na!.kind ? lineLabel(x, na!) : '';
    target = `→ ${resolved}${timing ? ` · ${timing}` : ''}${exceptions}`;
    summary = L(x.lang, `If ${label} → ${actionSentence(x, na!, resolved)}.`, `إذا ${label} ← ${actionSentence(x, na!, resolved)}.`);
  } else if (o.waiting) {
    target = reservationOutcome(o) ? L(x.lang, 'waits for the reservation request', 'ينتظر طلب الحجز') : WAIT_WORDS[o.waiting][x.lang === 'ar' ? 1 : 0];
    summary = L(x.lang, `If ${label} → no new task; ${target}.`, `إذا ${label} ← لا مهمة جديدة؛ ${target}.`);
  } else {
    deadEnd = true;
    target = L(x.lang, 'no next step', 'لا خطوة تالية');
    summary = L(x.lang, `If ${label} → nothing follows (no next step).`, `إذا ${label} ← لا شيء بعدها (لا خطوة تالية).`);
  }
  if (o.max_attempts) summary += L(x.lang, ` Up to ${o.max_attempts} times in a row.`, ` حتى ${o.max_attempts} مرات متتالية.`);
  if (na?.variants?.length) summary += L(x.lang, ` ${na.variants.length} exception(s).`, ` ${na.variants.length} استثناء.`);
  if (status && !o.is_terminal) summary += L(x.lang, ` Client status: ${statusLabel(status, x.lang)}.`, ` حالة العميل: ${status}.`);
  return { value: o.value, label, system, secondary: !!o.secondary || system, terminal: !!o.is_terminal, handleId: outcomeHandle(o.value, system), target, loop, summary, deadEnd };
}
function resolveTargetLabel(x: Ctx, a: NextActionPreview | undefined): string | null {
  if (!a) return null;
  if (a.kind === 'book_appointment') return L(x.lang, 'Appointment booked', 'حجز موعد');
  if (a.kind === 'start_sequence') return a.sequence ? seqLabel(x.c, x.lang, a.sequence) : null;
  if (a.kind === 'continue_sequence') return L(x.lang, 'Next sequence step', 'خطوة السلسلة التالية');
  if (a.kind === 'none' || !a.create_followup_type) return null;
  return typeLabel(x.c, x.lang, a.create_followup_type);
}

/** The lines of one task's outcomes: one primary line per outcome (or an
 *  explicit "no next step" row), dotted variants, dashed "after N×". */
function outcomeEdges(x: Ctx, t: FollowUpTypeConfig) {
  const src = taskId(t.type);
  const node = x.nodes.get(src)!.data as TaskNodeData;
  const shown = new Set(node.rows.filter((r) => node.expanded || !r.secondary).map((r) => r.handleId));
  const all = [...t.allowed_outcomes.map((o) => [o, false] as const), ...(t.system_outcomes ?? []).map((o) => [o, true] as const)];
  for (const [o, system] of all) {
    const handle = shown.has(outcomeHandle(o.value, system)) ? outcomeHandle(o.value, system) : MORE_HANDLE;
    const ref = (part: ActionPart) => ({ kind: 'outcome' as const, type: t.type, value: o.value, system, part });
    const id = (part: ActionPart) => `e:${t.type}:${system ? 's' : 'o'}:${o.value}:${partKey(part)}`;
    const label = outcomeLabel(o.value, x.lang);
    const na = o.next_action_preview;
    const cap = o.max_attempts ? L(x.lang, `up to ${o.max_attempts}×`, `حتى ${o.max_attempts} مرات`) : undefined;
    if (o.is_terminal) {
      const p = o.client_update_preview;
      const end = endNode(x, p?.stage ? endStageId(p.stage) : p?.status ? endStatusId(p.status) : 'end:closed');
      edge(x, { id: id('primary'), source: src, sourceHandle: handle, target: end, style: 'solid', labelAt: 'source', quiet: true,
        label: p?.status ? statusLabel(p.status, x.lang) : L(x.lang, 'closes', 'إغلاق'),
        sentence: L(x.lang, `If ${label} → the follow-up ends; every open task of the client closes.`, `إذا ${label} ← تنتهي المتابعة؛ تُغلق كل مهام العميل المفتوحة.`), ref: ref('primary') });
      // The loss reason can choose another stage: that one has its line too.
      for (const stage of stagesOf(p).slice(1)) edge(x, { id: `${id('primary')}:${stage}`, source: src, sourceHandle: handle, target: endNode(x, endStageId(stage)), style: 'solid',
        labelAt: 'source', quiet: true, label: p?.status ? statusLabel(p.status, x.lang) : L(x.lang, 'closes', 'إغلاق'),
        sentence: L(x.lang, `If ${label}, for some loss reasons → ${stageLabelOf(x.c, x.lang, stage)}.`, `إذا ${label}، لبعض أسباب الخسارة ← ${stageLabelOf(x.c, x.lang, stage)}.`), ref: ref('primary') });
      continue;
    }
    const r = resolveAction(x, na);
    if (r && r.node === src) {
      // A retry or checkpoint loop: the row says "↻ again …"; no line back into the box.
    } else if (r) {
      edge(x, { id: id('primary'), source: src, sourceHandle: handle, target: r.node, style: 'solid', labelAt: 'source', label: lineLabel(x, na!), badge: cap, quiet: true,
        sentence: L(x.lang, `If ${label} → ${actionSentence(x, na!, r.label)}.`, `إذا ${label} ← ${actionSentence(x, na!, r.label)}.`), ref: ref('primary') });
    } else if (o.waiting) {
      // Inside the Reservation process a new request starts it again (its own
      // trigger); elsewhere it leads to the Reservation process.
      const target = reservationOutcome(o) && x.def.key === 'reservation' && x.c.milestones?.reservation_created ? eventId('reservation_created')
        : reservationOutcome(o) ? gotoNode(x, 'reservation', '@reservation', L(x.lang, 'The reservation request (draft)', 'طلب الحجز (مسودة)'))
        : x.def.key === 'quality_review' && o.waiting === 'existing_work' ? serviceId('form')
          : x.def.key === 'incoming_message' && o.waiting === 'existing_work' ? endNode(x, endStatusId('__answered'))
            : x.def.key === 'missed_call' && o.waiting === 'existing_work' ? endNode(x, endStatusId('__reached'))
              : waitNode(x, o.waiting);
      edge(x, { id: id('primary'), source: src, sourceHandle: handle, target, style: 'dashed', labelAt: 'source', badge: cap, quiet: true,
        label: reservationOutcome(o) ? L(x.lang, 'the reservation tool records it', 'تسجله أداة الحجز') : L(x.lang, 'waits', 'ينتظر'),
        sentence: L(x.lang, `If ${label} → no new task; ${WAIT_WORDS[o.waiting][0]}.`, `إذا ${label} ← لا مهمة جديدة؛ ${WAIT_WORDS[o.waiting][1]}.`), ref: ref('primary') });
    }
    (na?.variants ?? []).forEach((v, i) => {
      const eff = effectiveVariant(na!, v);
      const rv = resolveAction(x, eff);
      if (!rv || rv.node === src) return;
      const cond = describeCondition(v.when, x.c, x.lang, x.roles);
      edge(x, { id: id({ variant: i }), source: src, sourceHandle: handle, target: rv.node, style: 'dotted', label: `${cond} · ${shortAction(x, eff)}`,
        sentence: L(x.lang, `If ${label}, ${cond} → ${actionSentence(x, eff, rv.label)}.`, `إذا ${label}، ${cond} ← ${actionSentence(x, eff, rv.label)}.`), ref: ref({ variant: i }) });
    });
    if (o.max_attempts && o.on_max_attempts) {
      const om = o.on_max_attempts;
      const after = L(x.lang, `after ${o.max_attempts}×`, `بعد ${o.max_attempts} مرات`);
      if (om.next_action) {
        const rm = resolveAction(x, om.next_action);
        if (rm && rm.node !== src) edge(x, { id: id('max'), source: src, sourceHandle: handle, target: rm.node, style: 'dashed', label: `${after} · ${shortAction(x, om.next_action)}`,
          sentence: L(x.lang, `After ${o.max_attempts} times ${label} in a row → ${actionSentence(x, om.next_action, rm.label)}${om.status ? ` (status ${statusLabel(om.status, 'en')})` : ''}.`,
            `بعد ${o.max_attempts} مرات ${label} متتالية ← ${actionSentence(x, om.next_action, rm.label)}${om.status ? ` (الحالة ${om.status})` : ''}.`), ref: ref('max') });
        (om.next_action.variants ?? []).forEach((v, i) => {
          const eff = effectiveVariant(om.next_action!, v);
          const rv = resolveAction(x, eff);
          if (!rv || rv.node === src) return;
          const cond = describeCondition(v.when, x.c, x.lang, x.roles);
          edge(x, { id: id({ maxVariant: i }), source: src, sourceHandle: handle, target: rv.node, style: 'dotted', label: `${after}, ${cond} · ${shortAction(x, eff)}`,
            sentence: L(x.lang, `After ${o.max_attempts} times, ${cond} → ${actionSentence(x, eff, rv.label)}.`, `بعد ${o.max_attempts} مرات، ${cond} ← ${actionSentence(x, eff, rv.label)}.`), ref: ref({ maxVariant: i }) });
        });
      } else if (om.status) {
        const end = endNode(x, endStatusId(om.status));
        edge(x, { id: id('max'), source: src, sourceHandle: handle, target: end, style: 'dashed', label: `${after} · ${statusLabel(om.status, x.lang)}`,
          sentence: L(x.lang, `After ${o.max_attempts} times → status ${statusLabel(om.status, 'en')}.`, `بعد ${o.max_attempts} مرات ← الحالة ${om.status}.`), ref: ref('max') });
      }
    }
  }
}

/** A milestone's box (the trigger when it starts the process) and what it cancels and creates. */
function milestoneNode(x: Ctx, key: MilestoneKey, asTrigger: boolean) {
  const m = x.c.milestones?.[key];
  const label = m ? L(x.lang, m.label_en, m.label_ar) : key;
  const sup = m?.supersedes;
  const lines: string[] = [];
  if (sup === 'all') lines.push(L(x.lang, 'Cancels every open task', 'يلغي كل المهام المفتوحة'));
  else if (sup?.length) lines.push(L(x.lang, `Cancels: ${sup.slice(0, 3).map((s) => typeLabel(x.c, 'en', s)).join(', ')}${sup.length > 3 ? ` +${sup.length - 3}` : ''}`,
    `يلغي: ${sup.slice(0, 3).map((s) => typeLabel(x.c, 'ar', s)).join('، ')}${sup.length > 3 ? ` +${sup.length - 3}` : ''}`));
  if (m?.ends_sequences) lines.push(L(x.lang, 'Ends a running sequence', 'ينهي السلسلة الجارية'));
  if (key === 'financing_started' && x.c.financing) {
    for (const [st, v] of Object.entries(x.c.financing.statuses ?? {}).slice(0, 8))
      lines.push(`${st}: ${v.client_status ?? '—'} · +${v.checkpoint_days ?? x.c.financing.checkpoint_days}${L(x.lang, 'd', 'ي')}`);
  }
  const sub = asTrigger ? (x.def.key === 'after_visit' ? L(x.lang, 'Walk-in visits too', 'ومنها الزيارات بدون موعد') : x.def.key === 'ownership_transfer'
    ? L(x.lang, 'Also reached from financing completed or a cash reservation', 'ويصلها اكتمال التمويل أو الحجز النقدي') : L(x.lang, 'Record event', 'حدث في السجل'))
    : L(x.lang, 'Record event', 'حدث في السجل');
  add(x, newNode(eventId(key), asTrigger ? 'trigger' : 'event', SIDE_WIDTH, linesHeight(asTrigger ? 76 : 66, lines.length), {
    label: asTrigger ? L(x.lang, `When: ${label}`, `عند: ${label}`) : label, sub, lines, key,
  } satisfies LinesNodeData));
  (m?.creates ?? []).forEach((cr, i) => {
    const target = taskTarget(x, cr.type);
    const cond = cr.when ? `${describeCondition(cr.when, x.c, x.lang, x.roles)} · ` : '';
    const timing = timingWords(cr, x.c, x.lang, x.defaultTime);
    edge(x, { id: `e:m:${key}:${i}`, source: eventId(key), sourceHandle: OUT_HANDLE, target: target.node, style: cr.when ? 'dotted' : 'solid', label: cond + timing,
      sentence: L(x.lang, `${label}: ${cond}${target.label} ${timing}, for the owner.`, `${label}: ${cond}${target.label} ${timing}، للمالك.`), ref: { kind: 'milestone', key, index: i } });
  });
  if (key === 'appointment_booked') {
    (x.c.appointment?.reminders ?? []).forEach((r, i) => {
      const target = taskTarget(x, r.type);
      const channel = r.channel === 'whatsapp' ? 'WhatsApp' : L(x.lang, 'call', 'مكالمة');
      const mode = r.mode === 'auto' ? L(x.lang, 'held message', 'رسالة محجوزة') : L(x.lang, 'task', 'مهمة');
      edge(x, { id: `e:r:${r.key}`, source: eventId(key), sourceHandle: OUT_HANDLE, target: target.node, style: r.enabled ? 'solid' : 'dashed', faded: !r.enabled,
        label: `${reminderTiming(r, x.lang, x.defaultTime)} · ${channel} (${mode})${r.enabled ? '' : L(x.lang, ' · off', ' · متوقف')}`,
        sentence: L(x.lang, `Reminder ${r.key}: ${target.label} ${reminderTiming(r, 'en', x.defaultTime)} (${r.enabled ? 'on' : 'off'}).`,
          `تذكير ${r.key}: ${target.label} ${reminderTiming(r, 'ar', x.defaultTime)} (${r.enabled ? 'مفعل' : 'متوقف'}).`), ref: { kind: 'reminder', index: i } });
    });
  }
  if (key === 'transfer_completed') {
    edge(x, { id: 'e:i:transfer_completed', source: eventId(key), sourceHandle: OUT_HANDLE, target: endNode(x, endStageId('مغلق ناجح')), style: 'solid',
      label: L(x.lang, 'the sale closes', 'تُغلق الصفقة'), sentence: L(x.lang, 'Transfer completed → Closed won; every open task closes.', 'اكتمال الإفراغ ← مغلق ناجح؛ تُغلق كل المهام.'), ref: { kind: 'info' } });
  }
  if (key === 'customer_reply' && m?.ends_sequences) {
    for (const s of x.def.sequences.filter((k) => x.c.sequences?.[k])) {
      sequenceNode(x, s);
      edge(x, { id: `e:i:reply:${s}`, source: eventId(key), sourceHandle: OUT_HANDLE, target: sequenceId(s), style: 'dashed',
        label: L(x.lang, 'stops it', 'يوقفها'), sentence: L(x.lang, 'A customer reply ends the running sequence; the reply task follows as usual.', 'رد العميل ينهي السلسلة الجارية؛ وتُنشأ مهمة الرد كالمعتاد.'), ref: { kind: 'info' } });
    }
  }
}

// ---------------------------------------------------------------- journey processes
function buildJourney(x: Ctx) {
  const def = x.def;
  if (def.trigger_milestone) milestoneNode(x, def.trigger_milestone, true);
  else {
    add(x, newNode(TRIGGER_ID, 'trigger', SIDE_WIDTH, linesHeight(76, 1), {
      label: L(x.lang, `When: ${def.trigger_en}`, `عند: ${def.trigger_ar}`), sub: L(x.lang, 'The intake creates the first task', 'الاستقبال ينشئ أول مهمة'),
      lines: [L(x.lang, 'A known client’s message reopens their own work', 'رسالة العميل المعروف تعيد فتح متابعته')],
    } satisfies LinesNodeData));
    if (def.key === 'lead_to_appointment') {
      const first = taskTarget(x, 'appointment_booking_call');
      edge(x, { id: 'e:t:intake', source: TRIGGER_ID, sourceHandle: OUT_HANDLE, target: first.node, style: 'solid', label: L(x.lang, 'now', 'فوراً'),
        sentence: L(x.lang, 'A new lead → appointment booking call now (whoever is on shift answers).', 'عميل جديد ← مكالمة حجز موعد فوراً (يرد من على رأس الدوام).'), ref: { kind: 'info' } });
      if (x.c.followup_types.some((t) => t.type === 'whatsapp_follow_up')) {
        const wa = taskTarget(x, 'whatsapp_follow_up');
        edge(x, { id: 'e:t:intake:wa', source: TRIGGER_ID, sourceHandle: OUT_HANDLE, target: wa.node, style: 'dotted', label: L(x.lang, 'if the lead asked for WhatsApp', 'إذا طلب العميل واتساب'),
          sentence: L(x.lang, 'A lead that asked for WhatsApp → WhatsApp follow-up now.', 'عميل طلب واتساب ← متابعة واتساب فوراً.'), ref: { kind: 'info' } });
      }
    }
  }
  for (const type of def.task_types) {
    const t = x.c.followup_types.find((y) => y.type === type);
    if (t) taskNode(x, t);
  }
  for (const key of def.milestones) if (key !== def.trigger_milestone && x.c.milestones?.[key]) milestoneNode(x, key, false);
  for (const s of def.sequences) if (x.c.sequences?.[s]) sequenceNode(x, s);
  for (const type of def.task_types) {
    const t = x.c.followup_types.find((y) => y.type === type);
    if (t) outcomeEdges(x, t);
  }
  // Sequences that belong here but were added in the app (not in the registry).
  for (const s of Object.keys(x.c.sequences ?? {})) if (!def.sequences.includes(s) && processOfSequence(s, x.c) === def.key) sequenceNode(x, s);
  // The appointment: a visit leads to "After the visit"; no visit within the grace is a no-show.
  if (def.key === 'appointment_visit' && x.nodes.has(waitId('appointment'))) {
    const visit = gotoNode(x, 'after_visit', '@visit', L(x.lang, 'Visit recorded', 'تسجيل الزيارة'));
    edge(x, { id: 'e:i:visit', source: waitId('appointment'), sourceHandle: OUT_HANDLE, target: visit, style: 'dashed', label: L(x.lang, 'visit recorded', 'تسجيل الزيارة'),
      sentence: L(x.lang, 'When the visit is recorded → After the visit.', 'عند تسجيل الزيارة ← ما بعد الزيارة.'), ref: { kind: 'info' } });
    if (x.nodes.has(eventId('appointment_no_show'))) {
      const grace = getSetting(x.settings, 'no_show_grace_minutes');
      edge(x, { id: 'e:i:noshow', source: waitId('appointment'), sourceHandle: OUT_HANDLE, target: eventId('appointment_no_show'), style: 'dashed',
        label: L(x.lang, `not visited ${grace ?? '—'} min after`, `لا زيارة بعد ${grace ?? '—'} دقيقة`),
        sentence: L(x.lang, `No visit ${grace ?? '—'} minutes after the appointment → no-show.`, `لا زيارة بعد ${grace ?? '—'} دقيقة من الموعد ← عدم حضور.`), ref: { kind: 'info' } });
    }
  }
}

// ---------------------------------------------------------------- service processes
function service(x: Ctx, step: string, label: string, lines: Array<{ label: string; value: string }>, settings: string[], note?: string) {
  add(x, newNode(serviceId(step), 'service', SERVICE_WIDTH, linesHeight(62, lines.length + (note ? 1 : 0)), { step, label, lines, settings, note } satisfies ServiceNodeData));
  return serviceId(step);
}
const fmt = (v: unknown, unit = '') => (v === undefined || v === null ? '—' : `${v}${unit}`);
function info(x: Ctx, id: string, source: string, target: string, label: string, style: EdgeStyle = 'solid', sentence?: string) {
  edge(x, { id: `e:i:${id}`, source, sourceHandle: OUT_HANDLE, target, style, label, sentence: sentence ?? label, ref: { kind: 'info' } });
}

function buildService(x: Ctx) {
  const def = x.def;
  const s = (id: string) => getSetting(x.settings, id);
  const min = L(x.lang, ' min', ' دقيقة');
  const onOff = (v: unknown) => (v === undefined ? '—' : v ? L(x.lang, 'On', 'مفعّل') : L(x.lang, 'Off', 'متوقف'));
  const role = (k: unknown) => (typeof k === 'string' ? roleName(x.roles, k, x.lang) : '—');
  const trigger = (sub: string, lines: string[] = []) => add(x, newNode(TRIGGER_ID, 'trigger', SIDE_WIDTH, linesHeight(76, lines.length), {
    label: L(x.lang, `When: ${def.trigger_en}`, `عند: ${def.trigger_ar}`), sub, lines } satisfies LinesNodeData));
  const typeNodes = () => def.task_types.forEach((type) => { const t = x.c.followup_types.find((y) => y.type === type); if (t) taskNode(x, t); });
  const typeEdges = () => def.task_types.forEach((type) => { const t = x.c.followup_types.find((y) => y.type === type); if (t) outcomeEdges(x, t); });
  const end = (key: string, en: string, ar: string, tone: EndTone, subEn: string, subAr: string) => {
    const id = endStatusId(key);
    add(x, newNode(id, 'end', SIDE_WIDTH, 64, { label: L(x.lang, en, ar), sub: L(x.lang, subEn, subAr), tone } satisfies EndNodeData));
    return id;
  };

  if (def.key === 'incoming_message') {
    const rule = ruleOf(x.settings, 'message_reply');
    const hoursWords = (r: NonNullable<typeof rule>) => r.hours.map((h) => `${h.days.length === 7 ? L(x.lang, 'every day', 'كل الأيام') : h.days.map((d) => (x.lang === 'ar' ? weekdayName(d, x.lang) : weekdayName(d, x.lang).slice(0, 3))).join(x.lang === 'ar' ? '، ' : ' ')} ${h.start}–${h.end}`).join(L(x.lang, '; ', '؛ '));
    trigger(rule ? L(x.lang, 'A customer writes on the official WhatsApp (when capture is on)', 'رسالة عميل على واتساب الرسمي (عند تفعيل التسجيل)')
      : L(x.lang, 'WhatsApp or any connected line (when capture is on)', 'واتساب أو أي خط مرتبط (عند تفعيل التسجيل)'));
    const realtime = (s('realtime_for') as string[] | undefined) ?? [];
    const rtWords: Record<string, [string, string]> = { new_lead: ['new leads', 'العملاء الجدد'], active_customer: ['active customers', 'العملاء النشطون'], all: ['everything', 'الكل'] };
    const assign = rule
      ? service(x, 'assign', L(x.lang, 'Responsible (service rule)', 'المسؤول (قاعدة الخدمة)'), [
        { label: L(x.lang, 'Who', 'من'), value: responsibleWords(rule.responsible, role, x.lang) },
        { label: L(x.lang, 'Hours', 'الأوقات'), value: hoursWords(rule) },
        { label: L(x.lang, 'Clock starts', 'تبدأ المهلة'), value: L(x.lang, 'at the first message', 'عند أول رسالة') }], [])
      : service(x, 'assign', L(x.lang, 'Assign to the on-shift responder', 'الإسناد لمن على رأس الدوام'), [
        { label: L(x.lang, 'Who', 'من'), value: L(x.lang, 'The owner if on shift, else the first primary', 'المالك إن كان في دوامه، وإلا أول أساسي') },
        { label: L(x.lang, 'Schedules', 'الجداول'), value: L(x.lang, 'Roles and Members tabs', 'تبويبا الأدوار والأعضاء') }], []);
    const clock = rule
      ? service(x, 'clock', L(x.lang, 'Response clock', 'مهلة الرد'), [
        { label: L(x.lang, 'Reply within', 'الرد خلال'), value: fmt(s('rule_reply_minutes'), min) },
        { label: L(x.lang, 'Target', 'المستهدف'), value: `${rule.target_pct}%` },
        { label: L(x.lang, 'Counts', 'يُحتسب'), value: L(x.lang, 'a person’s reply (never a bot)', 'رد شخص (لا البوت)') }], ['rule_reply_minutes'])
      : service(x, 'clock', L(x.lang, 'Response clock', 'مهلة الرد'), [
        { label: L(x.lang, 'Reply within', 'الرد خلال'), value: fmt(s('message_response_minutes'), min) }], ['message_response_minutes']);
    const backup = service(x, 'backup', L(x.lang, 'Warn the person on duty', 'تنبيه المناوب'), [
      { label: L(x.lang, 'Before the deadline', 'قبل المهلة'), value: fmt(s('warn_backup_before_minutes'), min) }], ['warn_backup_before_minutes']);
    const late = service(x, 'late', L(x.lang, 'Late → supervisor', 'تأخر ← المشرف'), [
      { label: L(x.lang, 'Supervisor', 'المشرف'), value: role(s('supervisor_role')) },
      { label: L(x.lang, 'At once for', 'فوراً عند'), value: realtime.map((k) => rtWords[k]?.[x.lang === 'ar' ? 1 : 0] ?? k).join(L(x.lang, ', ', '، ')) || '—' },
      { label: L(x.lang, 'Others: digest every', 'الباقي: ملخص كل'), value: fmt(s('digest_every_minutes'), min) },
      { label: L(x.lang, 'Mode', 'الوضع'), value: s('escalation_mode') === 'live' ? L(x.lang, 'Live', 'مفعّل') : L(x.lang, 'Log only', 'تسجيل فقط') }],
    ['supervisor_role', 'realtime_for', 'digest_every_minutes', 'escalation_mode']);
    const outcomes = service(x, 'outcomes', L(x.lang, 'The responder answers', 'المسؤول يرد'), [
      { label: L(x.lang, 'Reply', 'رد'), value: L(x.lang, 'a person’s message or an answered call', 'رسالة من شخص أو مكالمة مُجابة') },
      { label: L(x.lang, 'No reply needed', 'لا حاجة للرد'), value: L(x.lang, 'with a reason', 'مع السبب') },
      { label: L(x.lang, 'I’ll get back by…', 'سأعود إليك…'), value: L(x.lang, 'a promised-answer task', 'مهمة رد موعود') }], []);
    const afterOpen = rule ? 'rule_reply_after_open' : 'backlog_due_after_opening_minutes';
    const outside = service(x, 'outside', L(x.lang, 'Outside hours', 'خارج الدوام'), [
      { label: L(x.lang, 'Acknowledgement', 'رد تلقائي'), value: `${onOff(s('ack_enabled'))} · ${L(x.lang, 'held, never sent', 'محجوز، لا يُرسل')}` },
      { label: L(x.lang, 'Due at', 'تُستحق عند'), value: L(x.lang, `opening + ${fmt(s(afterOpen), ' min')}`, `الافتتاح + ${fmt(s(afterOpen), ' دقيقة')}`) }],
    ['ack_enabled', 'ack_template', afterOpen]);
    const returning = service(x, 'returning', L(x.lang, 'Unresponsive or Lost client writes', 'عميل غير متجاوب أو خاسر يكتب'), [
      { label: L(x.lang, 'Goes to', 'يذهب إلى'), value: L(x.lang, 'the client’s owner (status reopened)', 'مالك العميل (تُعاد الحالة)') }], []);
    typeNodes();
    const replied = end('__replied', 'Replied', 'تم الرد', 'won', 'On time or late (both counted)', 'في الوقت أو متأخراً (يُحتسب)');
    const noReply = end('__no_reply', 'No reply needed', 'لا حاجة للرد', 'neutral', 'Reason recorded', 'تم تسجيل السبب');
    end('__answered', 'Answered', 'تمت الإجابة', 'won', 'The client keeps their own follow-up', 'يبقى للعميل متابعته');
    info(x, 'in', TRIGGER_ID, assign, L(x.lang, 'in hours', 'خلال الدوام'));
    info(x, 'out', TRIGGER_ID, outside, L(x.lang, 'outside hours', 'خارج الدوام'), 'dashed');
    info(x, 'opening', outside, assign, L(x.lang, 'at opening + ' + fmt(s(afterOpen), ' min'), 'عند الافتتاح + ' + fmt(s(afterOpen), ' دقيقة')), 'dashed');
    info(x, 'returning', TRIGGER_ID, returning, L(x.lang, 'if Unresponsive or Lost', 'إذا كان غير متجاوب أو خاسراً'), 'dotted');
    info(x, 'clock', assign, clock, L(x.lang, 'deadline starts', 'تبدأ المهلة'));
    info(x, 'backup', clock, backup, L(x.lang, `${fmt(s('warn_backup_before_minutes'))} min before`, `قبل ${fmt(s('warn_backup_before_minutes'))} دقيقة`), 'dashed');
    info(x, 'late', backup, late, L(x.lang, 'at the deadline', 'عند انتهاء المهلة'), 'dashed');
    info(x, 'answers', clock, outcomes, L(x.lang, 'answered', 'تم الرد'));
    info(x, 'replied', outcomes, replied, L(x.lang, 'reply', 'رد'));
    info(x, 'no_reply', outcomes, noReply, L(x.lang, 'no reply needed', 'لا حاجة للرد'));
    if (x.nodes.has(taskId('promised_answer'))) info(x, 'promise', outcomes, taskId('promised_answer'), L(x.lang, 'on the promised time', 'في الموعد الموعود'));
    typeEdges();
    return;
  }
  const cbRule = def.key === 'missed_call' ? ruleOf(x.settings, 'missed_call_callback') : undefined;
  if (def.key === 'missed_call' && cbRule) {
    trigger(L(x.lang, 'A call nobody answered on the official line (when capture is on)', 'مكالمة لم يرد عليها أحد على الخط الرسمي (عند تفعيل التسجيل)'));
    const due = service(x, 'due', L(x.lang, 'Callback task due (service rule)', 'استحقاق مهمة المعاودة (قاعدة الخدمة)'), [
      { label: L(x.lang, 'Within', 'خلال'), value: L(x.lang, `${fmt(s('rule_callback_minutes'), ' min')} of the rule’s hours`, `${fmt(s('rule_callback_minutes'), ' دقيقة')} من أوقات القاعدة`) },
      { label: L(x.lang, 'Measured from', 'يُقاس من'), value: L(x.lang, 'the Call-button tap', 'الضغط على زر الاتصال') },
      { label: L(x.lang, 'Who', 'من'), value: responsibleWords(cbRule.responsible, role, x.lang) }],
    ['rule_callback_minutes', 'missed_call_live']);
    const outside = service(x, 'outside', L(x.lang, 'Outside hours', 'خارج الدوام'), cbRule.outside.mode === 'window' ? [
      { label: L(x.lang, 'Next working day', 'يوم العمل التالي'), value: L(x.lang, `not before ${fmt(s('rule_callback_not_before'))}`, `ليس قبل ${fmt(s('rule_callback_not_before'))}`) },
      { label: L(x.lang, 'Due', 'تُستحق'), value: L(x.lang, `by ${fmt(s('rule_callback_due_by'))} or opening + ${fmt(s('rule_callback_after_open'), ' min')}`, `قبل ${fmt(s('rule_callback_due_by'))} أو الافتتاح + ${fmt(s('rule_callback_after_open'), ' دقيقة')}`) }]
      : [{ label: L(x.lang, 'Due at', 'تُستحق عند'), value: L(x.lang, `opening + ${fmt(s('rule_callback_after_open'), ' min')}`, `الافتتاح + ${fmt(s('rule_callback_after_open'), ' دقيقة')}`) }],
    ['rule_callback_not_before', 'rule_callback_due_by', 'rule_callback_after_open']);
    const apology = service(x, 'apology', L(x.lang, 'Apology WhatsApp', 'اعتذار واتساب'), [
      { label: L(x.lang, 'Every missed call', 'كل مكالمة فائتة'), value: `${onOff(s('rule_apology'))} · ${L(x.lang, 'held, never sent', 'محجوز، لا يُرسل')}` }], ['rule_apology']);
    typeNodes();
    end('__reached', 'Reached', 'تم الوصول', 'won', 'The client’s own follow-up continues', 'تستمر متابعة العميل');
    info(x, 'in', TRIGGER_ID, due, L(x.lang, 'in hours', 'خلال الأوقات'));
    info(x, 'out', TRIGGER_ID, outside, L(x.lang, 'outside hours', 'خارج الأوقات'), 'dashed');
    info(x, 'apology', TRIGGER_ID, apology, L(x.lang, 'always', 'دائماً'), 'dotted');
    if (x.nodes.has(taskId('missed_call_callback'))) {
      info(x, 'task', due, taskId('missed_call_callback'), L(x.lang, `in ${fmt(s('rule_callback_minutes'), ' min')}`, `خلال ${fmt(s('rule_callback_minutes'), ' دقيقة')}`));
      info(x, 'task_out', outside, taskId('missed_call_callback'), L(x.lang, 'next working day', 'يوم العمل التالي'), 'dashed');
    }
    typeEdges();
    return;
  }
  if (def.key === 'missed_call') {
    trigger(L(x.lang, 'A call nobody answered (when capture is on)', 'مكالمة لم يرد عليها أحد (عند تفعيل التسجيل)'));
    const due = service(x, 'due', L(x.lang, 'Callback task due', 'استحقاق مهمة المعاودة'), [
      { label: L(x.lang, 'Within', 'خلال'), value: L(x.lang, `${fmt(s('missed_call_callback_minutes'), ' min')} of covered time`, `${fmt(s('missed_call_callback_minutes'), ' دقيقة')} من وقت الدوام`) },
      { label: L(x.lang, 'Who', 'من'), value: s('missed_call_live') ? L(x.lang, 'whoever is on shift', 'من على رأس الدوام') : L(x.lang, 'the owner', 'المالك') }],
    ['missed_call_callback_minutes', 'missed_call_live']);
    const outside = service(x, 'outside', L(x.lang, 'Outside hours', 'خارج الدوام'), [
      { label: L(x.lang, 'Due at', 'تُستحق عند'), value: L(x.lang, `opening + ${fmt(s('call_callback_after_opening_minutes'), ' min')}`, `الافتتاح + ${fmt(s('call_callback_after_opening_minutes'), ' دقيقة')}`) }],
    ['call_callback_after_opening_minutes']);
    typeNodes();
    end('__reached', 'Reached', 'تم الوصول', 'won', 'The client’s own follow-up continues', 'تستمر متابعة العميل');
    info(x, 'in', TRIGGER_ID, due, L(x.lang, 'in hours', 'خلال الدوام'));
    info(x, 'out', TRIGGER_ID, outside, L(x.lang, 'outside hours', 'خارج الدوام'), 'dashed');
    if (x.nodes.has(taskId('missed_call_callback'))) {
      info(x, 'task', due, taskId('missed_call_callback'), L(x.lang, `in ${fmt(s('missed_call_callback_minutes'), ' min')}`, `خلال ${fmt(s('missed_call_callback_minutes'), ' دقيقة')}`));
      info(x, 'task_out', outside, taskId('missed_call_callback'), L(x.lang, `opening + ${fmt(s('call_callback_after_opening_minutes'), ' min')}`, `الافتتاح + ${fmt(s('call_callback_after_opening_minutes'), ' دقيقة')}`), 'dashed');
    }
    typeEdges();
    return;
  }
  if (def.key === 'safety_net') {
    trigger(L(x.lang, 'app_ops_tick — not scheduled yet', 'app_ops_tick — غير مجدول بعد'));
    const bType = s('backstop_followup_type') as string | undefined;
    const nType = s('backstop_no_show_type') as string | undefined;
    const backstop = service(x, 'backstop', L(x.lang, 'Client without a next action', 'عميل بلا إجراء تالٍ'), [
      { label: L(x.lang, 'Switch', 'التشغيل'), value: onOff(s('backstop_enabled')) },
      { label: L(x.lang, 'After', 'بعد'), value: fmt(s('backstop_grace_minutes'), min) },
      { label: L(x.lang, 'Creates', 'ينشئ'), value: bType ? typeLabel(x.c, x.lang, bType) : '—' },
      { label: L(x.lang, 'After a no-show', 'بعد عدم الحضور'), value: nType ? typeLabel(x.c, x.lang, nType) : '—' },
      { label: L(x.lang, 'At most per run', 'الحد في كل دورة'), value: fmt(s('backstop_max_per_tick')) }],
    ['backstop_enabled', 'backstop_grace_minutes', 'backstop_followup_type', 'backstop_no_show_type', 'backstop_max_per_tick']);
    const overdue = service(x, 'overdue', L(x.lang, 'Overdue tasks', 'المهام المتأخرة'), [
      { label: L(x.lang, 'Switch', 'التشغيل'), value: onOff(s('overdue_notify_enabled')) },
      { label: L(x.lang, 'Tell the assignee after', 'تنبيه المسؤول بعد'), value: fmt(s('overdue_notify_assignee_minutes'), min) },
      { label: L(x.lang, 'Tell the supervisor after', 'تنبيه المشرف بعد'), value: fmt(s('overdue_escalate_minutes'), min) },
      { label: L(x.lang, 'At most per run', 'الحد في كل دورة'), value: fmt(s('overdue_max_per_tick')) }],
    ['overdue_notify_enabled', 'overdue_notify_assignee_minutes', 'overdue_escalate_minutes', 'overdue_max_per_tick'], L(x.lang, 'The due time never moves', 'موعد الاستحقاق لا يتغير'));
    const mode = service(x, 'mode', L(x.lang, 'Escalation mode', 'وضع التصعيد'), [
      { label: L(x.lang, 'Now', 'الآن'), value: s('escalation_mode') === 'live' ? L(x.lang, 'Live — people are notified', 'مفعّل — يُنبَّه الأشخاص') : L(x.lang, 'Log only — recorded, nobody notified', 'تسجيل فقط — دون تنبيه') }],
    ['escalation_mode']);
    info(x, 'backstop', TRIGGER_ID, backstop, L(x.lang, 'every run', 'كل دورة'));
    info(x, 'overdue', TRIGGER_ID, overdue, L(x.lang, 'every run', 'كل دورة'));
    info(x, 'mode', overdue, mode, L(x.lang, 'notices follow the mode', 'التنبيهات حسب الوضع'), 'dashed');
    for (const [k, type, words] of [['b', bType, L(x.lang, `after ${fmt(s('backstop_grace_minutes'), ' min')} → for the owner`, `بعد ${fmt(s('backstop_grace_minutes'), ' دقيقة')} ← للمالك`)],
      ['n', nType, L(x.lang, 'after a no-show', 'بعد عدم الحضور')]] as const) {
      if (!type) continue;
      const t = taskTarget(x, type);
      info(x, `backstop:${k}`, backstop, t.node, words);
    }
    return;
  }
  // quality_review
  const weekday = s('quality_weekday');
  trigger(L(x.lang, `${typeof weekday === 'number' ? weekdayName(weekday, 'en') : '—'}, once the first shift opens`, `${typeof weekday === 'number' ? weekdayName(weekday, 'ar') : '—'}، بعد بدء أول وردية`));
  const roles = (s('quality_roles') as string[] | undefined) ?? [];
  const sample = service(x, 'sample', L(x.lang, 'Sample per person', 'عينة لكل موظف'), [
    { label: L(x.lang, 'Switch', 'التشغيل'), value: onOff(s('quality_enabled')) },
    { label: L(x.lang, 'Calls + conversations', 'مكالمات + محادثات'), value: `${fmt(s('quality_calls'))} + ${fmt(s('quality_conversations'))}` },
    { label: L(x.lang, 'People holding', 'لمن يحملون'), value: roles.map((r) => roleName(x.roles, r, x.lang)).join(L(x.lang, ', ', '، ')) || '—' },
    { label: L(x.lang, 'Day', 'اليوم'), value: typeof weekday === 'number' ? weekdayName(weekday, x.lang) : '—' }],
  ['quality_enabled', 'quality_calls', 'quality_conversations', 'quality_roles', 'quality_weekday']);
  typeNodes();
  const form = service(x, 'form', L(x.lang, 'Review form', 'نموذج المراجعة'), [
    { label: L(x.lang, 'Points', 'النقاط'), value: L(x.lang, '5 · pass / fail / not applicable', '5 · ناجح / راسب / لا ينطبق') },
    { label: L(x.lang, 'Failed point', 'نقطة راسبة'), value: L(x.lang, 'needs corrections', 'تحتاج تصحيحات') }], []);
  const ack = service(x, 'ack', L(x.lang, 'Employee acknowledges', 'الموظف يطّلع'), [
    { label: L(x.lang, 'Where', 'أين'), value: L(x.lang, 'My Work → “I have read this”', 'عملي ← «اطلعت على هذا»') }], []);
  const done = end('__acknowledged', 'Acknowledged', 'تم الاطلاع', 'won', 'The review is closed', 'أُغلقت المراجعة');
  if (x.nodes.has(taskId('quality_review'))) info(x, 'task', sample, taskId('quality_review'), L(x.lang, 'for the supervisor, due end of day', 'للمشرف، مستحقة نهاية اليوم'));
  info(x, 'sample', TRIGGER_ID, sample, L(x.lang, 'weekly', 'أسبوعياً'));
  typeEdges();
  info(x, 'ack', form, ack, L(x.lang, 'employee notified', 'يُنبَّه الموظف'));
  info(x, 'done', ack, done, L(x.lang, 'I have read this', 'اطلعت على هذا'));
}

// ---------------------------------------------------------------- bundling
/** Outcomes of one task that lead to the same box with the same timing (or
 *  to the same ending) share one line, labelled with all their names
 *  ("Not interested · Wants rent"). The line starts at the first outcome's
 *  handle; every row keeps its own handle for dragging. */
export function bundleEdges(edges: ProcessEdge[], lang: Lang): ProcessEdge[] {
  const out: ProcessEdge[] = [];
  const groups = new Map<string, ProcessEdge>();
  for (const e of edges) {
    if (e.ref.kind !== 'outcome' || e.ref.part !== 'primary') { out.push(e); continue; }
    const toEnd = e.target.startsWith('end:');
    const key = `${e.source}→${e.target}|${e.style}|${toEnd ? '' : e.label}|${e.badge ?? ''}`;
    const g = groups.get(key);
    if (!g) { const first = { ...e, refs: [e.ref] }; groups.set(key, first); out.push(first); continue; }
    g.refs!.push(e.ref);
    if (toEnd) g.label = `${g.label} · ${e.label}`;
    g.sentence = `${g.sentence} ${e.sentence}`;
  }
  for (const e of out) {
    if (e.refs && e.refs.length > 1 && !e.target.startsWith('end:')) {
      const names = e.refs.map((r) => (r.kind === 'outcome' ? outcomeLabel(r.value, lang) : '')).join(' · ');
      e.label = `${names} · ${e.label}`;
    }
  }
  return out;
}

// ---------------------------------------------------------------- layout
const KIND_RANK: Record<NodeKind, number> = { trigger: 0, event: 1, service: 2, task: 3, sequence: 4, wait: 5, goto: 6, end: 7, missing: 8, process: 9 };
const TERMINAL_KINDS = new Set<NodeKind>(['goto', 'end', 'missing']);

/** Deterministic left-to-right columns: the trigger and record events first,
 *  then breadth-first along the lines; endings and "go to" boxes last. Boxes
 *  in a column are stacked with a gap, so nothing overlaps. */
export function layoutGraph(nodes: ProcessNode[], edges: ProcessEdge[]): { width: number; height: number } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const out = new Map<string, string[]>();
  for (const e of edges) if (e.source !== e.target) out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
  const col = new Map<string, number>();
  const queue: string[] = [];
  for (const n of nodes) if (n.kind === 'trigger') { col.set(n.id, 0); queue.push(n.id); }
  for (const n of nodes) if (n.kind === 'event') { col.set(n.id, 0); queue.push(n.id); }
  while (queue.length) {
    const id = queue.shift()!;
    for (const t of out.get(id) ?? []) {
      const tn = byId.get(t);
      if (!tn || col.has(t) || TERMINAL_KINDS.has(tn.kind)) continue;
      col.set(t, col.get(id)! + 1);
      queue.push(t);
    }
  }
  for (const n of nodes) if (!col.has(n.id) && !TERMINAL_KINDS.has(n.kind)) col.set(n.id, 1);
  const last = Math.max(0, ...[...col.values()]) + 1;
  for (const n of nodes) if (TERMINAL_KINDS.has(n.kind)) col.set(n.id, last);
  const columns = [...new Set(col.values())].sort((a, b) => a - b);
  // Order inside a column: kind, then the average place of what leads into it.
  const incoming = new Map<string, string[]>();
  for (const e of edges) if (e.source !== e.target) incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source]);
  const place = new Map<string, number>();
  let x = 0; let height = 0;
  columns.forEach((c, ci) => {
    const inCol = nodes.filter((n) => col.get(n.id) === c);
    const bary = (n: ProcessNode) => {
      const ps = (incoming.get(n.id) ?? []).filter((p) => place.has(p)).map((p) => place.get(p)!);
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : Number.MAX_SAFE_INTEGER;
    };
    inCol.sort((a, b) => (ci === 0 ? KIND_RANK[a.kind] - KIND_RANK[b.kind] : 0) || bary(a) - bary(b) || KIND_RANK[a.kind] - KIND_RANK[b.kind] || order.get(a.id)! - order.get(b.id)!);
    const width = Math.max(...inCol.map((n) => n.width));
    let y = 0;
    inCol.forEach((n, i) => {
      n.column = ci;
      n.position = { x, y };
      place.set(n.id, i + ci * 1000);
      y += n.height + NODE_GAP;
    });
    height = Math.max(height, y - NODE_GAP);
    x += width + COLUMN_GAP;
  });
  return { width: Math.max(0, x - COLUMN_GAP), height };
}

/** Mirrors positions for right-to-left reading (Arabic): the process flows from the right. */
function mirror(nodes: ProcessNode[], width: number) {
  for (const n of nodes) n.position = { x: width - n.position.x - n.width, y: n.position.y };
}

// ---------------------------------------------------------------- public API
function context(key: ProcessKey, catalog: Catalog, settings: ServiceSettings, taskTypes: GraphTaskType[], roles: GraphRole[], lang: Lang, opts: GraphOptions): Ctx {
  const def = getProcess(key);
  if (!def) throw new Error(`Unknown process ${key}`);
  return {
    c: catalog, lang, roles, settings, opts, def, nodes: new Map(), edges: [],
    defaultTime: settings.policy?.default_contact_time ?? '10:00', tt: new Map(taskTypes.map((t) => [t.key, t])),
    live: new Set(settings.policy?.live_response_types ?? []),
  };
}

/** The canvas of one process. */
export function processToGraph(key: ProcessKey, catalog: Catalog, settings: ServiceSettings, taskTypes: GraphTaskType[], roles: GraphRole[], lang: Lang, opts: GraphOptions = {}): ProcessGraph {
  const x = context(key, catalog, settings, taskTypes, roles, lang, opts);
  if (x.def.kind === 'journey') buildJourney(x); else buildService(x);
  const nodes = [...x.nodes.values()];
  const edges = bundleEdges(x.edges, lang);
  const { width, height } = layoutGraph(nodes, edges);
  if (lang === 'ar') mirror(nodes, width);
  return { process: key, nodes, edges, width, height };
}

/** Short lines for a process box on the overview map: its first timings. */
export function processSummary(key: ProcessKey, catalog: Catalog, settings: ServiceSettings, lang: Lang): string[] {
  const def = getProcess(key)!;
  const s = (id: string) => getSetting(settings, id);
  const reply = ruleOf(settings, 'message_reply') ? 'rule_reply_minutes' : 'message_response_minutes';
  const cbRule = ruleOf(settings, 'missed_call_callback');
  if (def.key === 'missed_call' && cbRule) return [L(lang, `Call back within ${fmt(s('rule_callback_minutes'), ' min')} (from the Call tap)`, `المعاودة خلال ${fmt(s('rule_callback_minutes'), ' دقيقة')} (من زر الاتصال)`),
    cbRule.outside.mode === 'window' ? L(lang, `Outside hours: next working day ${fmt(s('rule_callback_not_before'))}–${fmt(s('rule_callback_due_by'))}`, `خارج الأوقات: يوم العمل التالي ${fmt(s('rule_callback_not_before'))}–${fmt(s('rule_callback_due_by'))}`)
      : L(lang, `Outside hours: opening + ${fmt(s('rule_callback_after_open'), ' min')}`, `خارج الأوقات: الافتتاح + ${fmt(s('rule_callback_after_open'), ' دقيقة')}`)];
  if (def.key === 'incoming_message') return [L(lang, `Reply within ${fmt(s(reply), ' min')}`, `الرد خلال ${fmt(s(reply), ' دقيقة')}`),
    L(lang, `Person on duty warned ${fmt(s('warn_backup_before_minutes'), ' min')} before`, `تنبيه المناوب قبل ${fmt(s('warn_backup_before_minutes'), ' دقيقة')}`)];
  if (def.key === 'missed_call') return [L(lang, `Call back within ${fmt(s('missed_call_callback_minutes'), ' min')}`, `المعاودة خلال ${fmt(s('missed_call_callback_minutes'), ' دقيقة')}`),
    L(lang, `Outside hours: opening + ${fmt(s('call_callback_after_opening_minutes'), ' min')}`, `خارج الدوام: الافتتاح + ${fmt(s('call_callback_after_opening_minutes'), ' دقيقة')}`)];
  if (def.key === 'safety_net') return [L(lang, `Backstop after ${fmt(s('backstop_grace_minutes'), ' min')}`, `الاحتياط بعد ${fmt(s('backstop_grace_minutes'), ' دقيقة')}`),
    L(lang, `Overdue: ${fmt(s('overdue_notify_assignee_minutes'))} / ${fmt(s('overdue_escalate_minutes'), ' min')}`, `التأخر: ${fmt(s('overdue_notify_assignee_minutes'))} / ${fmt(s('overdue_escalate_minutes'), ' دقيقة')}`)];
  if (def.key === 'quality_review') {
    const d = s('quality_weekday');
    return [L(lang, `${fmt(s('quality_calls'))} calls + ${fmt(s('quality_conversations'))} conversations`, `${fmt(s('quality_calls'))} مكالمات + ${fmt(s('quality_conversations'))} محادثات`),
      typeof d === 'number' ? L(lang, `Every ${weekdayName(d, 'en')}`, `كل ${weekdayName(d, 'ar')}`) : '—'];
  }
  const lines: string[] = [];
  const dt = settings.policy?.default_contact_time ?? '10:00';
  const words = (a: NextActionPreview) => [typeLabel(catalog, lang, a.create_followup_type), timingWords(a, catalog, lang, dt)].filter(Boolean).join(' ');
  if (def.trigger_milestone) {
    const cr = catalog.milestones?.[def.trigger_milestone]?.creates?.[0];
    if (cr) lines.push(`${typeLabel(catalog, lang, cr.type)} ${timingWords(cr, catalog, lang, dt)}`);
    if (def.trigger_milestone === 'appointment_booked') for (const r of (catalog.appointment?.reminders ?? []).filter((y) => y.enabled).slice(0, 2))
      lines.push(`${typeLabel(catalog, lang, r.type)} · ${reminderTiming(r, lang, dt)}`);
  }
  for (const type of def.task_types) {
    const t = catalog.followup_types.find((y) => y.type === type);
    for (const o of t?.allowed_outcomes ?? []) {
      if (lines.length >= 3) break;
      if (o.secondary || o.is_terminal || !o.next_action_preview?.create_followup_type || o.next_action_preview.kind === 'none') continue;
      if (o.next_action_preview.create_followup_type === type && !o.max_attempts) continue;
      lines.push(`${outcomeLabel(o.value, lang)} → ${words(o.next_action_preview)}${o.max_attempts ? L(lang, `, up to ${o.max_attempts}×`, `، حتى ${o.max_attempts} مرات`) : ''}`);
    }
  }
  return lines.slice(0, 3);
}

/** The map of the ten processes, compact enough to read without zooming:
 *  the journey as two rows of three (1 2 3 / 4 5 6), the service processes in
 *  a row below. Each box lists its exits; the lines between boxes show their
 *  words on hover. */
export const OVERVIEW_GAP = 40;
export const OVERVIEW_ROW_GAP = 30;
export function overviewGraph(catalog: Catalog, settings: ServiceSettings, lang: Lang): ProcessGraph {
  const nodes: ProcessNode[] = [];
  const edges: ProcessEdge[] = [];
  const W = PROCESS_WIDTH; const H = PROCESS_HEIGHT; const gap = OVERVIEW_GAP; const rowGap = OVERVIEW_ROW_GAP;
  const sw = SERVICE_BOX_WIDTH;
  const place = (p: ProcessDef) => {
    if (p.kind === 'journey') { const i = p.order - 1; return { x: (i % 3) * (W + gap), y: Math.floor(i / 3) * (H + rowGap), w: W }; }
    return { x: (p.order - 7) * (sw + gap), y: 2 * (H + rowGap), w: sw };
  };
  const pos = new Map(PROCESSES.map((p) => [p.key, place(p)]));
  for (const p of PROCESSES) {
    const at = pos.get(p.key)!;
    const tasks = p.task_types.filter((t) => catalog.followup_types.some((y) => y.type === t)).length;
    const exits = p.exits.map((e) => `→ ${getProcess(e.to)!.order} ${L(lang, e.en, e.ar)}`);
    nodes.push({ id: processNodeId(p.key), kind: 'process', column: 0, width: at.w, height: H, position: { x: at.x, y: at.y },
      data: { process: p.key, kind: p.kind, order: p.order, label: L(lang, p.name_en, p.name_ar), trigger: L(lang, p.trigger_en, p.trigger_ar), tasks,
        lines: [...processSummary(p.key, catalog, settings, lang).slice(0, Math.max(1, 3 - exits.length)), ...exits].slice(0, 4) } satisfies ProcessNodeData });
  }
  for (const p of PROCESSES) {
    const from = pos.get(p.key)!;
    for (const e of p.exits) {
      const to = pos.get(e.to)!;
      // Side to side along a row when the target is to the right; otherwise
      // through the top and bottom of the boxes, so lines never share a path.
      const sameRowForward = from.y === to.y && to.x > from.x && p.kind === 'journey';
      const down = to.y > from.y;
      edges.push({ id: `e:x:${p.key}:${e.to}`, source: processNodeId(p.key), target: processNodeId(e.to), quiet: true,
        sourceHandle: sameRowForward ? OUT_HANDLE : down ? 'bottom-out' : 'top-out', targetHandle: sameRowForward ? undefined : down ? 'top-in' : 'bottom-in',
        style: p.kind === 'service' ? 'dotted' : e.via === 'event' ? 'dashed' : 'solid', label: L(lang, e.en, e.ar), labelAt: 'middle',
        sentence: L(lang, `${p.name_en} → ${getProcess(e.to)!.name_en}: ${e.en}`, `${p.name_ar} ← ${getProcess(e.to)!.name_ar}: ${e.ar}`), ref: { kind: 'info' } });
    }
  }
  const width = Math.max(3 * W + 2 * gap, 4 * sw + 3 * gap);
  if (lang === 'ar') mirror(nodes, width);
  return { process: 'overview', nodes, edges, width, height: 3 * H + 2 * rowGap };
}

/** The node a catalog problem belongs to (for red badges). */
export function problemNode(p: { type?: string; milestone?: string; sequence?: string; reminder?: string }, key: ProcessKey): string | null {
  const def = getProcess(key)!;
  if (p.type && def.task_types.includes(p.type)) return taskId(p.type);
  if (p.milestone && processOfMilestone(p.milestone) === key) return eventId(p.milestone);
  if (p.sequence && def.sequences.includes(p.sequence)) return sequenceId(p.sequence);
  if (p.reminder !== undefined && key === 'appointment_visit') return eventId('appointment_booked');
  return null;
}
