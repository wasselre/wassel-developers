/**
 * The browser twin of the database catalog validator
 * (app_private.sales_catalog_validate and its helpers, migrations
 * 20261010023419 + 20261010200000). The canvas runs it on every edit for live
 * feedback (problems panel, red badges); the database still validates every
 * save and its messages are shown when a save fails. Each problem says where
 * it is (task type / outcome / milestone / sequence / reminder) so the canvas
 * can mark the offending node or edge.
 */
import type { SalesProcessConfig } from './types';

export interface CatalogProblem {
  en: string;
  ar: string;
  type?: string;
  outcome?: string;
  system?: boolean;
  milestone?: string;
  sequence?: string;
  reminder?: string;
  /** The catalog-wide timings (app_sales_policy.config) name a missing type. */
  timings?: boolean;
}

export interface ValidateContext {
  /** Active Sales task types (app_task_types.active). Omitted = every catalog type counts as active. */
  activeTypes?: Iterable<string>;
  /** Sales role keys. */
  roles: string[];
  /** app_sales_policy.config: the types the timings use. */
  config?: { live_response_types?: string[]; backstop_followup_type?: string; backstop_no_show_type?: string } | null;
}

type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));
const isWhole = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.round(v) === v;
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

const KINDS = ['create_followup', 'book_appointment', 'schedule_recontact', 'start_sequence', 'continue_sequence', 'none'];
const MILESTONES = ['appointment_booked', 'appointment_no_show', 'appointment_cancelled', 'visit_recorded', 'reservation_created', 'reservation_sent',
  'reservation_confirmed', 'reservation_closed', 'financing_started', 'financing_completed', 'transfer_started', 'transfer_completed', 'customer_reply'];
const FINANCING_STATUSES = ['documents_required', 'bank_submitted', 'valuation', 'approval', 'checks', 'contract', 'rejected', 'valuation_below_price'];
const PROTECTED = ['client_id', 'client_name', 'client_phone', 'sales_rep', 'followup_type', 'followup_status', 'scheduled_datetime', 'sales_event_key',
  'allocation_day', 'routing_reason', 'coverage', 'handled_by', 'initial_contact_satisfied', 'call_result', 'actual_datetime', 'previous_followup_id', 'due_explicit',
  'sequence_run_id', 'appointment_reminder_key'];
const REQUIRES = ['actual_datetime', 'appointment_id', 'appointment_created', 'visit', 'reschedule_contact_date', 'new_appointment_datetime', 'lost_reason', 'outcome_notes',
  'client_request_ready', 'reservation_id'];

/** Whether an action leaves the client a next step (sales_action_yields2). */
export function actionYields2(p: unknown): boolean {
  if (!isObj(p)) return false;
  const kind = p.kind === undefined ? 'create_followup' : str(p.kind);
  if (str(p.create_followup_type) && !['none', 'start_sequence', 'continue_sequence', 'book_appointment'].includes(kind)) return true;
  if (p.kind === 'book_appointment' || p.kind === 'continue_sequence') return true;
  return p.kind === 'start_sequence' && !!str(p.sequence);
}

type Where = Omit<CatalogProblem, 'en' | 'ar'>;
interface Ctx { types: string[]; stages: string[]; roles: string[]; sequences: string[] }

function validateWhen(w: unknown, path: string, ctx: Ctx, recordOnly: boolean, where: Where, out: CatalogProblem[]) {
  const add = (en: string, ar: string) => out.push({ en: `${path}: ${en}`, ar: `${path}: ${ar}`, ...where });
  if (!isObj(w)) { add('when must be an object', 'الشرط يجب أن يكون كائناً'); return; }
  const allowed = recordOnly ? ['field', 'equals', 'present'] : ['field', 'equals', 'present', 'client_stage', 'client_status', 'recorded_by_role', 'recorded_by_owner'];
  for (const k of Object.keys(w)) if (!allowed.includes(k)) add(`unknown condition "${k}"`, `شرط غير معروف «${k}»`);
  if (!['field', 'client_stage', 'client_status', 'recorded_by_role', 'recorded_by_owner'].some((k) => k in w))
    add('a condition needs a field, a client stage or status, or who recorded it', 'الشرط يحتاج حقلاً أو مرحلة أو حالة أو من سجّل النتيجة');
  if (('equals' in w || 'present' in w) && !('field' in w)) add('equals/present need a field', 'equals/present تحتاج حقلاً');
  if ('field' in w && !/^[a-z_]{1,60}$/.test(str(w.field))) add('field must be a task field name', 'الحقل يجب أن يكون اسم حقل في المهمة');
  if ('equals' in w && !['string', 'number', 'boolean'].includes(typeof w.equals)) add('equals must be a value', 'equals يجب أن تكون قيمة');
  if ('present' in w && typeof w.present !== 'boolean') add('present must be true or false', 'present يجب أن تكون صح أو خطأ');
  if ('client_stage' in w && !ctx.stages.includes(str(w.client_stage))) add(`unknown stage "${str(w.client_stage)}"`, `مرحلة غير معروفة «${str(w.client_stage)}»`);
  if ('client_status' in w && (typeof w.client_status !== 'string' || w.client_status.length < 1 || w.client_status.length > 60)) add('client_status must be a status', 'client_status يجب أن تكون حالة');
  if ('recorded_by_role' in w && !ctx.roles.includes(str(w.recorded_by_role))) add(`unknown Sales role "${str(w.recorded_by_role)}"`, `دور مبيعات غير معروف «${str(w.recorded_by_role)}»`);
  if ('recorded_by_owner' in w && typeof w.recorded_by_owner !== 'boolean') add('recorded_by_owner must be true or false', 'recorded_by_owner يجب أن تكون صح أو خطأ');
}

function checkAction(p: unknown, path: string, ctx: Ctx, kind: 'action' | 'milestone' | 'reminder', where: Where, out: CatalogProblem[]) {
  const add = (en: string, ar: string) => out.push({ en: `${path}: ${en}`, ar: `${path}: ${ar}`, ...where });
  if (!isObj(p)) { add('the next action must be an object', 'الإجراء التالي يجب أن يكون كائناً'); return; }
  const milestone = kind === 'milestone' || kind === 'reminder';
  const allowed = kind === 'milestone'
    ? ['type', 'key', 'delay', 'delay_days', 'delay_ref', 'at_time', 'coverage', 'priority', 'set', 'only_before_stage_order', 'only_on_insert', 'only_if_future', 'not_before_now', 'link', 'note_ar', 'note_en', 'when']
    : kind === 'reminder' ? ['type', 'key', 'delay', 'delay_days', 'at_time', 'enabled', 'mode', 'channel', 'template_key', 'message_ar', 'message_en']
      : ['kind', 'create_followup_type', 'delay_days', 'delay', 'delay_ref', 'at_time', 'coverage', 'assignee', 'priority', 'use_field', 'note_ar', 'note_en', 'variants', 'carry', 'set', 'sequence', 'client_status'];
  for (const k of Object.keys(p)) if (!allowed.includes(k)) add(`unknown key "${k}"`, `مفتاح غير معروف «${k}»`);
  if (milestone) {
    if (!str(p.type) || !ctx.types.includes(str(p.type))) add(`unknown follow-up type "${str(p.type)}"`, `نوع متابعة غير معروف «${str(p.type)}»`);
    if ('key' in p && !/^[a-z0-9_]{1,30}$/.test(str(p.key))) add('key must be a short identifier', 'المفتاح يجب أن يكون معرّفاً قصيراً');
    if ('link' in p && !['appointment_id', 'visit'].includes(str(p.link))) add('link must be appointment_id or visit', 'link يجب أن يكون appointment_id أو visit');
    if ('only_before_stage_order' in p && (typeof p.only_before_stage_order !== 'number' || p.only_before_stage_order < 0 || p.only_before_stage_order > 20))
      add('only_before_stage_order must be 0–20', 'only_before_stage_order بين 0 و20');
    for (const k of ['only_on_insert', 'only_if_future', 'not_before_now', 'enabled']) if (k in p && typeof p[k] !== 'boolean') add(`${k} must be true or false`, `${k} يجب أن تكون صح أو خطأ`);
    if ('when' in p) validateWhen(p.when, `${path} (when)`, ctx, true, where, out);
    if (kind === 'reminder') {
      if (typeof p.enabled !== 'boolean') add('say whether the reminder is on (enabled)', 'حدّد إن كان التذكير مفعلاً');
      if (!str(p.key)) add('every reminder needs a key', 'كل تذكير يحتاج مفتاحاً');
      if ('mode' in p && !['task', 'auto'].includes(str(p.mode))) add('mode must be task or auto', 'الوضع مهمة أو تلقائي');
      if ('channel' in p && !['whatsapp', 'call'].includes(str(p.channel))) add('channel must be whatsapp or call', 'القناة واتساب أو مكالمة');
      if (p.mode === 'auto' && ((p.channel !== undefined && p.channel !== 'whatsapp') || !/^[a-z0-9_]{1,60}$/.test(str(p.template_key))))
        add('an automatic reminder is a WhatsApp message with a template key', 'التذكير التلقائي رسالة واتساب بمفتاح قالب');
      if ('template_key' in p && !/^[a-z0-9_]{1,60}$/.test(str(p.template_key))) add('template_key must be a-z, 0-9 and _', 'مفتاح القالب a-z و0-9 و_');
      for (const k of ['message_ar', 'message_en']) if (k in p && (typeof p[k] !== 'string' || (p[k] as string).length > 1000)) add(`${k} must be text up to 1000 characters`, `${k} نص حتى 1000 حرف`);
    }
  } else {
    if ('kind' in p && !KINDS.includes(str(p.kind))) add(`unknown kind "${str(p.kind)}"`, `نوع إجراء غير معروف «${str(p.kind)}»`);
    if (['create_followup', 'schedule_recontact'].includes(str(p.kind)) && !str(p.create_followup_type)) add('choose the follow-up type to create', 'اختر نوع المتابعة التالية');
    if (p.kind === 'start_sequence' && !str(p.sequence)) add('choose the sequence to start', 'اختر السلسلة');
    if ('sequence' in p && !ctx.sequences.includes(str(p.sequence))) add(`unknown sequence "${str(p.sequence)}"`, `سلسلة غير معروفة «${str(p.sequence)}»`);
    if (str(p.create_followup_type) && !ctx.types.includes(str(p.create_followup_type)))
      add(`unknown follow-up type "${str(p.create_followup_type)}"`, `نوع متابعة غير معروف «${str(p.create_followup_type)}»`);
    if ('use_field' in p && !['reschedule_contact_date', 'new_appointment_datetime'].includes(str(p.use_field)))
      add('use_field must be reschedule_contact_date or new_appointment_datetime', 'use_field غير صالح');
    if ('assignee' in p && !(['owner', 'responder'].includes(str(p.assignee)) || (str(p.assignee).startsWith('role:') && ctx.roles.includes(str(p.assignee).slice(5)))))
      add('assignee must be owner, responder or role:<a Sales role key>', 'المسؤول: المالك أو من سجّلها أو دور مبيعات');
    if ('client_status' in p && (typeof p.client_status !== 'string' || p.client_status.length < 1 || p.client_status.length > 60)) add('client_status must be a status', 'client_status يجب أن تكون حالة');
    if ('variants' in p) {
      if (!Array.isArray(p.variants)) add('variants must be a list', 'الاستثناءات يجب أن تكون قائمة');
      else for (const x of p.variants) {
        if (!isObj(x) || !('when' in x)) { add('each variant needs a when condition', 'كل استثناء يحتاج شرطاً'); continue; }
        validateWhen(x.when, `${path} (variant)`, ctx, false, where, out);
        if ('variants' in x) add('a variant cannot have variants', 'الاستثناء لا يحتوي استثناءات');
        const { when: _w, ...rest } = x; void _w;
        checkAction(rest, `${path} (variant)`, ctx, 'action', where, out);
      }
    }
    if ('carry' in p && (!Array.isArray(p.carry) || p.carry.some((c) => typeof c !== 'string' || !/^[a-z_]{1,60}$/.test(c) || PROTECTED.includes(c))))
      add('carry lists task field names', 'carry قائمة بأسماء حقول');
  }
  if ('delay' in p) {
    const d = p.delay;
    if (!isObj(d) || !('unit' in d) || Object.keys(d).some((k) => !['value', 'unit'].includes(k))) add('delay must be {value, unit}', 'التأخير {value, unit}');
    else {
      const unit = str(d.unit);
      const v = d.value === undefined || d.value === null ? 0 : Number(d.value);
      const lo = (unit === 'days' || unit === 'at_time') && milestone ? -30 : 0;
      const hi = unit === 'minutes' ? 1440 : unit === 'hours' ? 168 : unit === 'days' || unit === 'at_time' ? 365 : 0;
      if (!['minutes', 'hours', 'days', 'next_period', 'next_open', 'at_time'].includes(unit) || (kind === 'reminder' && !['days', 'at_time'].includes(unit)))
        add(`unknown delay unit "${unit}"`, `وحدة تأخير غير معروفة «${unit}»`);
      else if (!Number.isFinite(v) || Math.round(v) !== v || v < lo || v > hi)
        add(`a delay in ${unit} must be a whole number from ${lo} to ${hi}`, `التأخير بوحدة ${unit} عدد صحيح من ${lo} إلى ${hi}`);
    }
  }
  if ('delay_days' in p) {
    const v = Number(p.delay_days);
    if (!Number.isFinite(v) || Math.round(v) !== v || v < (milestone ? -30 : 0) || v > 365) add('delay_days must be a whole number of days up to 365', 'delay_days عدد أيام صحيح حتى 365');
  }
  if ('delay_ref' in p && !['reservation.followup_days', 'financing.checkpoint_days'].includes(str(p.delay_ref)))
    add('delay_ref must be reservation.followup_days or financing.checkpoint_days', 'delay_ref غير صالح');
  if ('at_time' in p && !HHMM.test(str(p.at_time))) add('at_time must be HH:MM', 'الوقت بصيغة HH:MM');
  if ('coverage' in p && !['sales', 'customer_service', 'any'].includes(str(p.coverage))) add('coverage must be sales, customer_service or any', 'التغطية: مبيعات أو خدمة عملاء أو أي');
  if ('priority' in p && !['low', 'normal', 'high'].includes(str(p.priority))) add('priority must be low, normal or high', 'الأولوية: منخفضة أو عادية أو عالية');
  if ('set' in p) {
    if (!isObj(p.set)) add('set must be an object', 'set يجب أن يكون كائناً');
    else for (const [k, val] of Object.entries(p.set))
      if (!/^[a-z_]{1,60}$/.test(k) || PROTECTED.includes(k) || !['string', 'number', 'boolean'].includes(typeof val)) add(`set cannot write "${k}"`, `set لا يكتب «${k}»`);
  }
  for (const k of ['note_ar', 'note_en']) if (k in p && (typeof p[k] !== 'string' || (p[k] as string).length > 300)) add(`${k} must be text up to 300 characters`, `${k} نص حتى 300 حرف`);
}

function checkOutcome(o: unknown, type: string, ctx: Ctx, system: boolean, out: CatalogProblem[]) {
  if (!isObj(o) || !/^[a-z0-9_]{1,60}$/.test(str(o.value))) {
    out.push({ en: `${type}: every outcome needs a value (a-z, 0-9, _)`, ar: `${type}: كل نتيجة تحتاج قيمة (a-z و0-9 و_)`, type });
    return;
  }
  const path = `${type} → ${str(o.value)}`;
  const where: Where = { type, outcome: str(o.value), system };
  const add = (en: string, ar: string) => out.push({ en: `${path}: ${en}`, ar: `${path}: ${ar}`, ...where });
  for (const k of Object.keys(o)) if (!['value', 'requires', 'client_update_preview', 'next_action_preview', 'is_terminal', 'max_attempts', 'on_max_attempts', 'attempt_field',
    'supersedes', 'waiting', 'appointment_status', 'secondary', 'choice'].includes(k)) add(`unknown key "${k}"`, `مفتاح غير معروف «${k}»`);
  if ('requires' in o && (!isObj(o.requires) || Object.entries(o.requires).some(([k, v]) => !REQUIRES.includes(k) || typeof v !== 'boolean')))
    add('requires lists known fields as true/false', 'requires قائمة حقول معروفة صح/خطأ');
  if ('client_update_preview' in o) {
    const c = o.client_update_preview;
    if (!isObj(c) || Object.keys(c).some((k) => !['stage', 'stage_by_lost_reason', 'status', 'note_ar', 'note_en'].includes(k))) add('client_update_preview has stage, stage_by_lost_reason, status and notes only', 'أثر العميل: المرحلة والمرحلة حسب سبب الخسارة والحالة والملاحظات فقط');
    else if (str(c.stage) && !ctx.stages.includes(str(c.stage))) add(`unknown stage "${str(c.stage)}"`, `مرحلة غير معروفة «${str(c.stage)}»`);
    if (isObj(c) && 'stage_by_lost_reason' in c) {
      const by = c.stage_by_lost_reason;
      if (!isObj(by)) add('stage_by_lost_reason must list a stage for each loss reason', 'المرحلة حسب سبب الخسارة: مرحلة لكل سبب');
      else {
        if (!isObj(o.requires) || o.requires.lost_reason !== true || !str(c.stage))
          add('stage_by_lost_reason needs a required loss reason and a stage for the other reasons', 'المرحلة حسب سبب الخسارة تحتاج سبباً مطلوباً ومرحلة لبقية الأسباب');
        if (Object.entries(by).some(([k, v]) => k.length < 1 || k.length > 60 || typeof v !== 'string' || !ctx.stages.includes(v)))
          add('stage_by_lost_reason has an unknown stage', 'المرحلة حسب سبب الخسارة فيها مرحلة غير معروفة');
      }
    }
  }
  if ('is_terminal' in o && typeof o.is_terminal !== 'boolean') add('is_terminal must be true or false', 'is_terminal صح أو خطأ');
  if ('secondary' in o && typeof o.secondary !== 'boolean') add('secondary must be true or false', 'secondary صح أو خطأ');
  if ('waiting' in o && !['appointment', 'existing_work', 'customer_reply'].includes(str(o.waiting))) add('waiting must be appointment, existing_work or customer_reply', 'الانتظار: الموعد أو المهام الأخرى أو رد العميل');
  if ('appointment_status' in o && !['confirmed', 'rescheduled', 'cancelled'].includes(str(o.appointment_status))) add('appointment_status must be confirmed, rescheduled or cancelled', 'حالة الموعد غير صالحة');
  if ('attempt_field' in o && !/^[a-z_]{1,60}$/.test(str(o.attempt_field))) add('attempt_field must be a task field name', 'attempt_field اسم حقل');
  if ('supersedes' in o && (!Array.isArray(o.supersedes) || o.supersedes.some((s) => !ctx.types.includes(str(s))))) add('supersedes lists follow-up types of this catalog', 'supersedes قائمة أنواع من الدليل');
  if ('choice' in o) {
    const ch = o.choice;
    const opts = isObj(ch) && Array.isArray(ch.options) ? ch.options : null;
    if (!isObj(ch) || Object.keys(ch).some((k) => !['field', 'options', 'required'].includes(k)) || !/^[a-z_]{1,60}$/.test(str(ch.field))
      || ['client_id', 'sales_rep', 'followup_type', 'followup_status', 'call_result', 'scheduled_datetime', 'sequence_run_id'].includes(str(ch.field))
      || !opts || opts.length < 1 || opts.length > 12 || opts.some((x) => typeof x !== 'string' || !/^[a-z0-9_]{1,60}$/.test(x)) || new Set(opts).size !== opts.length
      || ('required' in ch && typeof ch.required !== 'boolean'))
      add('choice needs a task field, 1–12 distinct options and required true/false', 'الاختيار يحتاج حقلاً و1–12 خياراً مختلفاً');
  }
  const na = o.next_action_preview;
  if (na !== undefined && na !== null) checkAction(na, path, ctx, 'action', where, out);
  const terminal = o.is_terminal === true;
  const yields = actionYields2(na) || !!str(o.waiting);
  if (!terminal && !yields) add('a non-terminal outcome needs a next action, a waiting state, an appointment or a sequence', 'نتيجة غير نهائية تحتاج إجراءً تالياً أو انتظاراً أو موعداً أو سلسلة');
  if ('max_attempts' in o) {
    const v = Number(o.max_attempts);
    if (!Number.isFinite(v) || Math.round(v) !== v || v < 1 || v > 50) add('max_attempts must be 1–50', 'أقصى المحاولات بين 1 و50');
    const om = o.on_max_attempts;
    if (!isObj(om)) add('say what happens at the maximum (on_max_attempts)', 'حدّد ما يحدث عند الحد الأقصى');
    else {
      if (Object.keys(om).some((k) => !['status', 'next_action', 'note_ar', 'note_en'].includes(k))) add('on_max_attempts has status, next_action and notes only', 'عند الحد: الحالة والإجراء والملاحظات فقط');
      if (isObj(om.next_action)) checkAction(om.next_action, `${path} (at maximum)`, ctx, 'action', where, out);
      if (!terminal && !(actionYields2('next_action' in om ? om.next_action : na) || !!str(o.waiting)))
        add('at the maximum attempts the client would have no next action', 'عند الحد الأقصى لن يبقى للعميل إجراء تالٍ');
    }
  } else if ('on_max_attempts' in o) add('on_max_attempts needs max_attempts', 'on_max_attempts تحتاج max_attempts');
}

/** Every problem with a catalog (empty = valid), as the database reports them. */
export function validateCatalog(input: SalesProcessConfig | unknown, context: ValidateContext): CatalogProblem[] {
  // Exactly what the database receives: JSON (undefined keys dropped).
  const p: unknown = input === undefined ? undefined : JSON.parse(JSON.stringify(input));
  const out: CatalogProblem[] = [];
  const top = (en: string, ar: string, where: Where = {}) => out.push({ en, ar, ...where });
  if (!isObj(p)) return [{ en: 'The catalog must be an object', ar: 'الدليل يجب أن يكون كائناً' }];
  for (const k of Object.keys(p)) if (!['stages', 'followup_types', 'milestones', 'sequences', 'appointment', 'reservation', 'financing'].includes(k)) top(`Unknown catalog key "${k}"`, `مفتاح غير معروف في الدليل «${k}»`);
  if (!Array.isArray(p.stages) || !Array.isArray(p.followup_types)) { top('The catalog needs a list of stages and a list of follow-up types', 'الدليل يحتاج قائمة مراحل وقائمة أنواع متابعة'); return out; }
  const types = p.followup_types.filter(isObj).map((x) => str(x.type));
  const stages = p.stages.filter(isObj).map((x) => str(x.value));
  const sequences = isObj(p.sequences) ? Object.keys(p.sequences) : [];
  const ctx: Ctx = { types, stages, roles: context.roles, sequences };
  const active = context.activeTypes ? new Set(context.activeTypes) : null;
  for (const s of p.stages) {
    if (!isObj(s) || !str(s.value)) { top('Every stage needs a value', 'كل مرحلة تحتاج قيمة'); continue; }
    if (Object.keys(s).some((k) => !['value', 'label_ar', 'label_en', 'order', 'color', 'followup_types', 'is_suspended'].includes(k))) top(`Stage ${str(s.value)}: unknown key`, `المرحلة ${str(s.value)}: مفتاح غير معروف`);
    if (typeof s.order !== 'number') top(`Stage ${str(s.value)}: order must be a number`, `المرحلة ${str(s.value)}: الترتيب رقم`);
    const ft = s.followup_types ?? [];
    if (!Array.isArray(ft) || ft.some((y) => !types.includes(str(y)))) top(`Stage ${str(s.value)}: lists a follow-up type that is not in the catalog`, `المرحلة ${str(s.value)}: تذكر نوع متابعة غير موجود في الدليل`);
  }
  if (new Set(stages).size !== stages.length) top('Stage values must be unique', 'قيم المراحل يجب أن تكون فريدة');
  const seen: string[] = [];
  for (const t of p.followup_types) {
    const label = isObj(t) && str(t.type) ? str(t.type) : '?';
    if (!isObj(t) || !/^[a-z0-9_]{1,60}$/.test(label)) { top(`Follow-up type "${label}": the key must use a-z, 0-9 and _`, `نوع المتابعة «${label}»: المفتاح a-z و0-9 و_`); continue; }
    const where: Where = { type: label };
    if (seen.includes(label)) top(`Follow-up type ${label} appears twice`, `نوع المتابعة ${label} مكرر`, where);
    seen.push(label);
    for (const k of Object.keys(t)) if (!['type', 'label_ar', 'label_en', 'objective_ar', 'objective_en', 'primary_channel', 'stage', 'context_blocks', 'preference_summary_fields',
      'allowed_outcomes', 'system_outcomes', 'keep_due', 'script'].includes(k)) top(`${label}: unknown key "${k}"`, `${label}: مفتاح غير معروف «${k}»`, where);
    if (active && !active.has(label)) top(`${label}: not an active Sales task type (add or switch it on in Task types & workflows)`, `${label}: ليس نوع مهمة مبيعات مفعلاً (فعّله من أنواع المهام)`, where);
    if (!str(t.label_en) || !str(t.label_ar)) top(`${label}: needs English and Arabic labels`, `${label}: يحتاج اسماً بالعربية والإنجليزية`, where);
    if (str(t.stage) && !stages.includes(str(t.stage))) top(`${label}: unknown stage "${str(t.stage)}"`, `${label}: مرحلة غير معروفة «${str(t.stage)}»`, where);
    if ('primary_channel' in t && !['call', 'whatsapp', 'manual'].includes(str(t.primary_channel))) top(`${label}: channel must be call, whatsapp or manual`, `${label}: القناة مكالمة أو واتساب أو يدوي`, where);
    if ('keep_due' in t && typeof t.keep_due !== 'boolean') top(`${label}: keep_due must be true or false`, `${label}: keep_due صح أو خطأ`, where);
    if (!Array.isArray(t.allowed_outcomes) || t.allowed_outcomes.length === 0) { top(`${label}: needs at least one outcome`, `${label}: يحتاج نتيجة واحدة على الأقل`, where); continue; }
    if ('system_outcomes' in t && !Array.isArray(t.system_outcomes)) { top(`${label}: system_outcomes must be a list`, `${label}: نتائج النظام قائمة`, where); continue; }
    const outs: string[] = [];
    const all = [...t.allowed_outcomes.map((o) => [o, false] as const), ...((t.system_outcomes as unknown[] | undefined) ?? []).map((o) => [o, true] as const)];
    for (const [o, system] of all) {
      const v = isObj(o) ? str(o.value) : '';
      if (outs.includes(v)) top(`${label}: outcome ${v} appears twice`, `${label}: النتيجة ${v} مكررة`, { type: label, outcome: v, system });
      outs.push(v);
      checkOutcome(o, label, ctx, system, out);
    }
  }
  if ('milestones' in p) {
    if (!isObj(p.milestones)) top('milestones must be an object', 'الأحداث يجب أن تكون كائناً');
    else for (const [key, m] of Object.entries(p.milestones)) {
      const where: Where = { milestone: key };
      if (!MILESTONES.includes(key)) { top(`Unknown milestone "${key}"`, `حدث غير معروف «${key}»`, where); continue; }
      if (!isObj(m) || Object.keys(m).some((k) => !['label_en', 'label_ar', 'supersedes', 'creates', 'ends_sequences'].includes(k))) {
        top(`Milestone ${key}: label_en, label_ar, supersedes, creates and ends_sequences only`, `الحدث ${key}: مفاتيح غير مسموحة`, where); continue;
      }
      if ('ends_sequences' in m && typeof m.ends_sequences !== 'boolean') top(`Milestone ${key}: ends_sequences must be true or false`, `الحدث ${key}: ends_sequences صح أو خطأ`, where);
      if ('supersedes' in m && m.supersedes !== 'all' && (!Array.isArray(m.supersedes) || m.supersedes.some((y) => !types.includes(str(y)))))
        top(`Milestone ${key}: supersedes is "all" or a list of catalog follow-up types`, `الحدث ${key}: الإلغاء «all» أو قائمة أنواع من الدليل`, where);
      if ('creates' in m) {
        if (!Array.isArray(m.creates)) top(`Milestone ${key}: creates must be a list`, `الحدث ${key}: الإنشاء قائمة`, where);
        else for (const cr of m.creates) checkAction(cr, `Milestone ${key}`, ctx, 'milestone', where, out);
      }
    }
  }
  if ('sequences' in p) {
    if (!isObj(p.sequences)) top('sequences must be an object', 'السلاسل يجب أن تكون كائناً');
    else for (const [key, q] of Object.entries(p.sequences)) {
      const label = `Sequence ${key}`;
      const where: Where = { sequence: key };
      const add = (en: string, ar: string) => top(`${label}: ${en}`, `السلسلة ${key}: ${ar}`, where);
      if (!/^[a-z0-9_]{1,40}$/.test(key)) add('the key must use a-z, 0-9 and _', 'المفتاح a-z و0-9 و_');
      if (!isObj(q)) { add('must be an object', 'يجب أن تكون كائناً'); continue; }
      for (const k of Object.keys(q)) if (!['label_en', 'label_ar', 'task_type', 'steps', 'end_status', 'end_after_days'].includes(k)) add(`unknown key "${k}"`, `مفتاح غير معروف «${k}»`);
      if (!str(q.label_en) || !str(q.label_ar) || str(q.label_en).length > 120 || str(q.label_ar).length > 120) add('needs English and Arabic labels (up to 120 characters)', 'تحتاج اسماً بالعربية والإنجليزية (حتى 120 حرفاً)');
      if ('task_type' in q && !types.includes(str(q.task_type))) add(`unknown follow-up type "${str(q.task_type)}"`, `نوع متابعة غير معروف «${str(q.task_type)}»`);
      if (!('task_type' in q) && !types.includes('whatsapp_follow_up')) add('choose the task type of its steps', 'اختر نوع مهمة الخطوات');
      if (!str(q.end_status) || str(q.end_status).length > 60) add('choose the client status at the end', 'اختر حالة العميل في النهاية');
      if ('end_after_days' in q && (!isWhole(q.end_after_days) || (q.end_after_days as number) < 0 || (q.end_after_days as number) > 30)) add('end_after_days must be a whole number 0–30', 'أيام الإنهاء عدد صحيح 0–30');
      if (!Array.isArray(q.steps) || q.steps.length < 1 || q.steps.length > 20) { add('needs 1–20 steps', 'تحتاج 1–20 خطوة'); continue; }
      let prev = -1;
      q.steps.forEach((st, idx) => {
        const i = idx + 1;
        const addS = (en: string, ar: string) => top(`${label} step ${i}: ${en}`, `السلسلة ${key} الخطوة ${i}: ${ar}`, where);
        if (!isObj(st)) { addS('must be an object', 'يجب أن تكون كائناً'); return; }
        for (const k of Object.keys(st)) if (!['day', 'channel', 'mode', 'template_key', 'at_time', 'message_ar', 'message_en'].includes(k)) addS(`unknown key "${k}"`, `مفتاح غير معروف «${k}»`);
        if (!isWhole(st.day) || (st.day as number) < 0 || (st.day as number) > 365) addS('day must be a whole number 0–365', 'اليوم عدد صحيح 0–365');
        else if ((st.day as number) <= prev) addS('days must increase', 'الأيام يجب أن تتزايد');
        else prev = st.day as number;
        if (st.channel !== 'whatsapp') addS('channel must be whatsapp', 'القناة واتساب');
        if (!['task', 'auto'].includes(str(st.mode))) addS('mode must be task or auto', 'الوضع مهمة أو تلقائي');
        if (!/^[a-z0-9_]{1,60}$/.test(str(st.template_key))) addS('template_key must be a-z, 0-9 and _', 'مفتاح القالب a-z و0-9 و_');
        if ('at_time' in st && !HHMM.test(str(st.at_time))) addS('at_time must be HH:MM', 'الوقت بصيغة HH:MM');
        for (const k of ['message_ar', 'message_en']) if (k in st && (typeof st[k] !== 'string' || (st[k] as string).length > 1000)) addS(`${k} must be text up to 1000 characters`, `${k} نص حتى 1000 حرف`);
      });
    }
  }
  if ('appointment' in p) {
    const a = p.appointment;
    if (!isObj(a) || Object.keys(a).some((k) => k !== 'reminders') || !Array.isArray(a.reminders) || a.reminders.length > 10)
      top('appointment must be {reminders: [up to 10]}', 'تذكيرات الموعد: حتى 10');
    else {
      const keys: string[] = [];
      for (const cr of a.reminders) {
        const key = isObj(cr) ? str(cr.key) : '';
        checkAction(cr, `Appointment reminder ${key || '?'}`, ctx, 'reminder', { reminder: key }, out);
        if (keys.includes(key)) top(`Appointment reminder ${key} appears twice`, `تذكير الموعد ${key} مكرر`, { reminder: key });
        keys.push(key);
      }
    }
  }
  if ('reservation' in p) {
    const r = p.reservation;
    if (!isObj(r) || Object.keys(r).some((k) => k !== 'followup_days') || !isWhole(r.followup_days) || (r.followup_days as number) < 1 || (r.followup_days as number) > 30)
      top('reservation.followup_days must be a whole number of days 1–30', 'أيام متابعة الحجز عدد صحيح 1–30', { type: 'reservation_document_follow_up' });
  }
  if ('financing' in p) {
    const f = p.financing;
    if (!isObj(f) || Object.keys(f).some((k) => !['checkpoint_days', 'statuses'].includes(k)) || !isWhole(f.checkpoint_days) || (f.checkpoint_days as number) < 1
      || (f.checkpoint_days as number) > 60 || ('statuses' in f && !isObj(f.statuses)))
      top('financing needs checkpoint_days (1–60) and an object of statuses', 'التمويل يحتاج أيام متابعة 1–60 وقائمة حالات', { type: 'financing_follow_up' });
    else for (const [k, v] of Object.entries((f.statuses as J | undefined) ?? {})) {
      const where: Where = { type: 'financing_follow_up' };
      if (!FINANCING_STATUSES.includes(k)) { top(`Financing status "${k}" is not a financing status`, `«${k}» ليست حالة تمويل`, where); continue; }
      if (!isObj(v) || Object.keys(v).some((x) => !['client_status', 'checkpoint_days'].includes(x))) { top(`Financing status ${k}: client_status and checkpoint_days only`, `حالة التمويل ${k}: الحالة والأيام فقط`, where); continue; }
      if ('checkpoint_days' in v && (!isWhole(v.checkpoint_days) || (v.checkpoint_days as number) < 1 || (v.checkpoint_days as number) > 60))
        top(`Financing status ${k}: checkpoint_days must be a whole number 1–60`, `حالة التمويل ${k}: الأيام عدد صحيح 1–60`, where);
      if ('client_status' in v && (typeof v.client_status !== 'string' || v.client_status.length < 1 || v.client_status.length > 60))
        top(`Financing status ${k}: client_status must be a status`, `حالة التمويل ${k}: حالة العميل غير صالحة`, where);
    }
  }
  const cfg = context.config;
  if (cfg) {
    const used = new Set([...(cfg.live_response_types ?? []), cfg.backstop_followup_type, cfg.backstop_no_show_type].filter(Boolean) as string[]);
    for (const x of used) if (!types.includes(x)) top(`Sales timings use follow-up type "${x}", which this catalog does not have`, `توقيتات المبيعات تستخدم نوع المتابعة «${x}» غير الموجود في الدليل`, { timings: true });
  }
  return out;
}
