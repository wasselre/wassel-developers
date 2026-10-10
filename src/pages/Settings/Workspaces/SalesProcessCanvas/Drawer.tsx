/**
 * The side panel of the process canvases (a bottom sheet on phones): what a
 * box or a line does in plain words, and — for people who manage workspace
 * settings — its editors. Every change goes to the draft (catalog or
 * settings); the top bar saves it through the store that owns it.
 */
import type { ReactNode } from 'react';
import { CircleArrowRight, Plus, Trash2, X } from 'lucide-react';
import type {
  AppointmentReminder, DelayUnit, FollowUpOutcomeConfig, MilestoneKey, NextActionAssignee, NextActionPreview, SalesProcessConfig,
} from '@/lib/salesProcess/types';
import { PROCESSES, getProcess, processOfTaskType, type ProcessKey } from '@/lib/salesProcess/processes';
import {
  describeCondition, outcomeLabel, reminderTiming, statusLabel, timingWords, weekdayName, type GraphRole, type Lang, type ProcessNode, type ServiceNodeData,
} from '@/lib/salesProcess/graph';
import {
  SETTINGS, actionDelay, addSequenceStep, getOutcomeConfig, getSetting, parseTargetValue, removeSequenceStep, resolvePart, setFinancingDays, setFinancingStatus,
  setMaxAttempts, setMilestoneTaskTiming, setOnMaxTarget, setOutcomeAskDate, setOutcomeAssignee, setOutcomePriority, setOutcomeTarget, setOutcomeTiming,
  setReminder, setReservationDays, setSequenceProps, setSequenceStep, setSetting, targetOf, targetValue, type ActionPart, type OutcomeRef, type ServiceSettings,
} from '@/lib/salesProcess/processEdits';
import { choiceLabel } from '@/lib/salesProcess/outcomes';
import { Field, inputClass } from '../ui';

type Catalog = SalesProcessConfig;
export type Selection =
  | { kind: 'outcome'; ref: OutcomeRef; part: ActionPart }
  | { kind: 'task'; type: string }
  | { kind: 'milestone'; key: MilestoneKey }
  | { kind: 'sequence'; key: string }
  | { kind: 'service'; node: ProcessNode }
  | { kind: 'goto'; process: ProcessKey; sub: string }
  | { kind: 'note'; title: string; text: string };

export interface DrawerProps {
  sel: Selection;
  process: ProcessKey | 'overview';
  catalog: Catalog;
  settings: ServiceSettings;
  roles: GraphRole[];
  activeTypes: Set<string>;
  isAr: boolean;
  canManage: boolean;
  onCatalog: (c: Catalog) => void;
  onSettings: (s: ServiceSettings) => void;
  onSelect: (s: Selection) => void;
  onOpenProcess: (p: ProcessKey) => void;
  onClose: () => void;
}

const T = (isAr: boolean, en: string, ar: string) => (isAr ? ar : en);
const lang = (isAr: boolean): Lang => (isAr ? 'ar' : 'en');
const typeName = (c: Catalog, isAr: boolean, key?: string) => {
  const t = c.followup_types.find((x) => x.type === key);
  return t ? (isAr ? t.label_ar : t.label_en) : key ?? '';
};
const REQUIRE_LABEL: Record<string, [string, string]> = {
  actual_datetime: ['Completion time', 'وقت الإكمال'], appointment_id: ['Appointment', 'الموعد'], appointment_created: ['New appointment', 'موعد جديد'],
  visit: ['Visit', 'الزيارة'], reschedule_contact_date: ['Date to contact again', 'موعد إعادة التواصل'], new_appointment_datetime: ['New appointment time', 'وقت الموعد الجديد'],
  lost_reason: ['Lost reason', 'سبب الخسارة'], outcome_notes: ['Notes', 'ملاحظات'], client_request_ready: ['Client preferences', 'تفضيلات العميل'], reservation_id: ['Requested reservation', 'طلب الحجز'],
};

function Section({ title, children, highlight }: { title: string; children: ReactNode; highlight?: boolean }) {
  return (
    <section className={`border-t border-sand/50 px-4 py-3 ${highlight ? 'bg-amber-50/70' : ''}`}>
      <h4 className="text-xs font-bold uppercase tracking-wide text-charcoal/60 mb-2">{title}</h4>
      <div className="grid gap-2.5">{children}</div>
    </section>
  );
}

export default function Drawer(p: DrawerProps) {
  const { sel, isAr } = p;
  let title = ''; let body: ReactNode = null;
  if (sel.kind === 'outcome') {
    const o = getOutcomeConfig(p.catalog, sel.ref);
    title = `${typeName(p.catalog, isAr, sel.ref.type)} → ${outcomeLabel(sel.ref.value, lang(isAr))}`;
    body = o ? <OutcomeEditor {...p} sel={sel} o={o} /> : <p className="p-4 text-sm">{T(isAr, 'This outcome is no longer in the catalog.', 'هذه النتيجة لم تعد في الدليل.')}</p>;
  } else if (sel.kind === 'task') {
    title = typeName(p.catalog, isAr, sel.type);
    body = <TaskEditor {...p} type={sel.type} />;
  } else if (sel.kind === 'milestone') {
    const m = p.catalog.milestones?.[sel.key];
    title = m ? (isAr ? m.label_ar : m.label_en) : sel.key;
    body = <MilestoneEditor {...p} mkey={sel.key} />;
  } else if (sel.kind === 'sequence') {
    const s = p.catalog.sequences?.[sel.key];
    title = s ? (isAr ? s.label_ar : s.label_en) : T(isAr, 'The running sequence', 'السلسلة الجارية');
    body = s ? <SequenceEditor {...p} skey={sel.key} /> : <p className="p-4 text-sm text-charcoal/70">{T(isAr, 'A step of the running sequence was resolved without a reply: the sequence continues with its next step, or ends after the last one.', 'خطوة من السلسلة الجارية انتهت بلا رد: تستمر السلسلة بخطوتها التالية، أو تنتهي بعد آخر خطوة.')}</p>;
  } else if (sel.kind === 'service') {
    const d = sel.node.data as ServiceNodeData;
    title = d.label;
    body = <ServiceEditor {...p} data={d} />;
  } else if (sel.kind === 'goto') {
    const def = getProcess(sel.process)!;
    title = `${T(isAr, 'Go to', 'إلى')}: ${isAr ? def.name_ar : def.name_en}`;
    body = (
      <div className="p-4 grid gap-3 text-sm">
        <p>{T(isAr, `This result continues in the process “${def.name_en}”: ${sel.sub}.`, `تستمر هذه النتيجة في عملية «${def.name_ar}»: ${sel.sub}.`)}</p>
        <p className="text-charcoal/65">{isAr ? def.purpose_ar : def.purpose_en}</p>
        <button type="button" className="inline-flex items-center gap-2 justify-center rounded-xl bg-copper text-white px-3 py-2 font-semibold" onClick={() => p.onOpenProcess(sel.process)}>
          <CircleArrowRight size={16} />{T(isAr, 'Open this process', 'افتح هذه العملية')}
        </button>
      </div>
    );
  } else {
    title = sel.title;
    body = <p className="p-4 text-sm leading-relaxed">{sel.text}</p>;
  }
  return (
    <aside className="spc-drawer" aria-label={T(isAr, 'Details', 'التفاصيل')} dir={isAr ? 'rtl' : 'ltr'}>
      <div className="sticky top-0 bg-white z-10 flex items-start justify-between gap-2 px-4 py-3 border-b border-sand/50">
        <h3 className="font-bold text-chocolate text-sm leading-snug">{title}</h3>
        <button type="button" className="p-1 rounded-lg hover:bg-sand/30" aria-label={T(isAr, 'Close', 'إغلاق')} onClick={p.onClose}><X size={18} /></button>
      </div>
      {!p.canManage && <p className="px-4 py-2 text-xs bg-sand/20 text-charcoal/70">{T(isAr, 'View only — editing needs “Manage workspace settings”.', 'عرض فقط — يلزم «إدارة إعدادات المساحة» للتعديل.')}</p>}
      {body}
    </aside>
  );
}

// ---------------------------------------------------------------- the "Then" picker
function TargetSelect({ catalog, process, value, onChange, disabled, isAr, allowAppointment, allowContinue, allowWait, label, allowSame }: {
  catalog: Catalog; process: ProcessKey | 'overview'; value: string; onChange: (v: string) => void; disabled: boolean; isAr: boolean;
  allowAppointment: boolean; allowContinue: boolean; allowWait: boolean; label: string; allowSame?: boolean;
}) {
  const types = catalog.followup_types;
  const here = types.filter((t) => processOfTaskType(t.type) === process);
  return (
    <Field label={label}>
      <select className={inputClass} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {allowSame && <option value="">{T(isAr, 'The same next step (status only)', 'الخطوة نفسها (الحالة فقط)')}</option>}
        {!allowSame && !value && <option value="">{T(isAr, '— nothing (choose one) —', '— لا شيء (اختر) —')}</option>}
        {here.length > 0 && <optgroup label={T(isAr, 'A task in this process', 'مهمة في هذه العملية')}>
          {here.map((t) => <option key={t.type} value={`task:${t.type}`}>{isAr ? t.label_ar : t.label_en}</option>)}
        </optgroup>}
        {PROCESSES.filter((d) => d.key !== process).map((d) => {
          const list = types.filter((t) => processOfTaskType(t.type) === d.key);
          return list.length ? <optgroup key={d.key} label={`${T(isAr, 'Another process', 'عملية أخرى')}: ${isAr ? d.name_ar : d.name_en}`}>
            {list.map((t) => <option key={t.type} value={`task:${t.type}`}>{isAr ? t.label_ar : t.label_en}</option>)}
          </optgroup> : null;
        })}
        {types.filter((t) => !processOfTaskType(t.type)).map((t) => <option key={t.type} value={`task:${t.type}`}>{isAr ? t.label_ar : t.label_en}</option>)}
        {Object.keys(catalog.sequences ?? {}).length > 0 && <optgroup label={T(isAr, 'Start a sequence', 'بدء سلسلة')}>
          {Object.entries(catalog.sequences ?? {}).map(([k, s]) => <option key={k} value={`seq:${k}`}>{isAr ? s.label_ar : s.label_en}</option>)}
        </optgroup>}
        {(allowAppointment || value === 'appointment') && <option value="appointment">{T(isAr, 'Book the appointment (its reminders follow)', 'حجز الموعد (وتتبعه تذكيراته)')}</option>}
        {(allowContinue || value === 'continue') && <option value="continue">{T(isAr, 'Continue the running sequence', 'متابعة السلسلة الجارية')}</option>}
        {(allowWait || value.startsWith('wait:')) && <optgroup label={T(isAr, 'No new task — wait for', 'لا مهمة جديدة — انتظار')}>
          <option value="wait:appointment">{T(isAr, 'The appointment', 'الموعد')}</option>
          <option value="wait:customer_reply">{T(isAr, 'The customer’s reply', 'رد العميل')}</option>
          <option value="wait:existing_work">{T(isAr, 'The client’s other open work', 'مهام العميل الأخرى المفتوحة')}</option>
        </optgroup>}
      </select>
    </Field>
  );
}

// ---------------------------------------------------------------- timing
const UNITS: Array<[DelayUnit, string, string]> = [
  ['minutes', 'Minutes', 'دقائق'], ['hours', 'Hours', 'ساعات'], ['days', 'Days', 'أيام'], ['at_time', 'At a time (days + time)', 'في وقت محدد (أيام + ساعة)'],
  ['next_period', 'Next shift', 'الفترة التالية'], ['next_open', 'Next opening', 'أول فتح'],
];
function TimingEditor({ action, isAr, disabled, defaultTime, onChange, units = UNITS.map((u) => u[0]), negative = false, catalog }: {
  action: Partial<NextActionPreview> & { delay_ref?: string }; isAr: boolean; disabled: boolean; defaultTime: string; catalog: Catalog;
  onChange: (delay: { value: number; unit: DelayUnit }, atTime: string | null) => void; units?: DelayUnit[]; negative?: boolean;
}) {
  if (action.delay_ref) {
    return (
      <div className="text-sm grid gap-1.5">
        <p>{T(isAr, 'Timing comes from a setting: ', 'التوقيت من إعداد: ')}<strong>{timingWords(action, catalog, lang(isAr), defaultTime)}</strong></p>
        <button type="button" disabled={disabled} className="justify-self-start text-xs font-semibold text-copper underline disabled:opacity-40"
          onClick={() => onChange({ value: 1, unit: 'days' }, action.at_time ?? null)}>{T(isAr, 'Use a fixed delay instead', 'استخدم تأخيراً ثابتاً بدلاً منه')}</button>
      </div>
    );
  }
  const d = actionDelay(action);
  const timed = d.unit === 'days' || d.unit === 'at_time';
  const max = d.unit === 'minutes' ? 1440 : d.unit === 'hours' ? 168 : 365;
  return (
    <div className="grid grid-cols-3 gap-2 items-end">
      <Field label={T(isAr, 'After', 'بعد')}>
        <input type="number" className={inputClass} disabled={disabled || d.unit === 'next_open' || d.unit === 'next_period'} min={negative ? -30 : 0} max={max} value={d.value}
          aria-label={T(isAr, 'Delay value', 'قيمة التأخير')}
          onChange={(e) => onChange({ value: Math.round(Number(e.target.value || 0)), unit: d.unit }, timed ? action.at_time ?? null : null)} />
      </Field>
      <Field label={T(isAr, 'Unit', 'الوحدة')}>
        <select className={inputClass} disabled={disabled} value={d.unit} aria-label={T(isAr, 'Delay unit', 'وحدة التأخير')}
          onChange={(e) => { const unit = e.target.value as DelayUnit; onChange({ value: unit === 'next_open' || unit === 'next_period' ? 0 : d.value, unit }, unit === 'days' || unit === 'at_time' ? action.at_time ?? null : null); }}>
          {UNITS.filter((u) => units.includes(u[0])).map(([u, en, ar]) => <option key={u} value={u}>{isAr ? ar : en}</option>)}
        </select>
      </Field>
      {timed ? (
        <Field label={T(isAr, 'At', 'الساعة')}>
          <input type="time" className={inputClass} disabled={disabled} value={action.at_time ?? ''} placeholder={defaultTime} aria-label={T(isAr, 'At time', 'الساعة')}
            onChange={(e) => onChange(d, e.target.value || null)} />
        </Field>
      ) : <span />}
      {timed && !action.at_time && <p className="col-span-3 text-xs text-charcoal/55">{T(isAr, `No time set: the default contact time (${defaultTime}) is used.`, `بلا وقت: يُستخدم وقت التواصل الافتراضي (${defaultTime}).`)}</p>}
    </div>
  );
}

function AssigneeFields({ a, roles, isAr, disabled, onAssignee, onPriority }: {
  a: Partial<NextActionPreview>; roles: GraphRole[]; isAr: boolean; disabled: boolean; onAssignee: (v: NextActionAssignee) => void; onPriority: (v: 'low' | 'normal' | 'high' | null) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label={T(isAr, 'Assigned to', 'المسؤول')}>
        <select className={inputClass} disabled={disabled} value={a.assignee ?? 'owner'} onChange={(e) => onAssignee(e.target.value as NextActionAssignee)}>
          <option value="owner">{T(isAr, 'The client’s owner', 'مالك العميل')}</option>
          <option value="responder">{T(isAr, 'Whoever recorded it', 'من سجّل النتيجة')}</option>
          {roles.filter((r) => r.key).map((r) => <option key={r.key!} value={`role:${r.key}`}>{T(isAr, 'On-shift ', 'المناوب: ')}{isAr ? r.name_ar : r.name_en}</option>)}
        </select>
      </Field>
      <Field label={T(isAr, 'Priority', 'الأولوية')}>
        <select className={inputClass} disabled={disabled} value={a.priority ?? ''} onChange={(e) => onPriority((e.target.value || null) as 'low' | 'normal' | 'high' | null)}>
          <option value="">{T(isAr, 'Default', 'افتراضية')}</option><option value="high">{T(isAr, 'High', 'عالية')}</option>
          <option value="normal">{T(isAr, 'Normal', 'عادية')}</option><option value="low">{T(isAr, 'Low', 'منخفضة')}</option>
        </select>
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------- outcomes
function OutcomeEditor(p: DrawerProps & { sel: Extract<Selection, { kind: 'outcome' }>; o: FollowUpOutcomeConfig }) {
  const { o, isAr, catalog: c, sel } = p;
  const ref = sel.ref;
  const dis = !p.canManage;
  const dt = p.settings.policy?.default_contact_time ?? '10:00';
  const na = o.next_action_preview;
  const recordsAppointment = !!(o.requires?.appointment_created || o.requires?.new_appointment_datetime);
  const requires = Object.entries(o.requires ?? {}).filter(([, v]) => v).map(([k]) => REQUIRE_LABEL[k]?.[isAr ? 1 : 0] ?? k);
  const stage = c.stages.find((x) => x.value === o.client_update_preview?.stage);
  const effect = [o.client_update_preview?.stage && `${T(isAr, 'Stage', 'المرحلة')}: ${stage ? (isAr ? stage.label_ar : stage.label_en) : o.client_update_preview.stage}`,
    o.client_update_preview?.status && `${T(isAr, 'Status', 'الحالة')}: ${statusLabel(o.client_update_preview.status, lang(isAr))}`].filter(Boolean).join(' · ');
  const set = (fn: (x: Catalog) => Catalog) => p.onCatalog(fn(c));
  const partTarget = (part: ActionPart) => {
    const a = resolvePart(o, part);
    return targetValue(targetOf(a, part === 'primary' ? o.waiting : undefined));
  };
  const isPart = (part: ActionPart) => JSON.stringify(part) === JSON.stringify(sel.part);
  const taskish = (a: NextActionPreview | null) => !!a && (a.kind === 'create_followup' || a.kind === 'schedule_recontact' || (!a.kind && !!a.create_followup_type)) && !!a.create_followup_type;
  return (
    <div>
      <div className="px-4 py-3 text-sm grid gap-1.5">
        {requires.length > 0 && <p className="text-xs text-charcoal/65">{T(isAr, 'The employee must fill: ', 'يجب على الموظف تعبئة: ')}{requires.join(isAr ? '، ' : ', ')}</p>}
        {effect && <p className="text-xs text-charcoal/65">{T(isAr, 'Effect on the client (read-only): ', 'الأثر على العميل (للعرض): ')}{effect}</p>}
        {o.choice && <p className="text-xs text-charcoal/65">{T(isAr, 'Choice with the outcome: ', 'اختيار مع النتيجة: ')}{o.choice.options.map((x) => choiceLabel(x, isAr)).join(' · ')}{o.choice.required ? T(isAr, ' (required)', ' (مطلوب)') : ''}</p>}
      </div>
      {o.is_terminal ? (
        <Section title={T(isAr, 'Then', 'ثم')}>
          <p className="text-sm">{T(isAr, 'A closing outcome: the follow-up ends and every open task of the client closes. Its stage effect is fixed (read-only).', 'نتيجة إغلاق: تنتهي المتابعة وتُغلق كل مهام العميل المفتوحة. أثرها على المرحلة ثابت (للعرض فقط).')}</p>
        </Section>
      ) : (
        <>
          <Section title={T(isAr, 'Then', 'ثم')} highlight={isPart('primary')}>
            <TargetSelect catalog={c} process={p.process} value={partTarget('primary')} disabled={dis} isAr={isAr} allowAppointment={recordsAppointment}
              allowContinue={na?.kind === 'continue_sequence'} allowWait label={T(isAr, 'Next step', 'الخطوة التالية')}
              onChange={(v) => { const t = parseTargetValue(v); if (t) set((x) => setOutcomeTarget(x, ref, t, 'primary')); }} />
            {taskish(na ?? null) && (
              <>
                {na!.use_field && !na!.delay && na!.delay_days === undefined ? null : (
                  <TimingEditor action={na!} isAr={isAr} disabled={dis} defaultTime={dt} catalog={c}
                    onChange={(d, at) => set((x) => setOutcomeTiming(x, ref, 'primary', d, at))} />
                )}
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled={dis} checked={na!.use_field === 'reschedule_contact_date'} onChange={(e) => set((x) => setOutcomeAskDate(x, ref, e.target.checked))} />
                  {T(isAr, 'Ask the employee for the date (the delay is the fallback)', 'اطلب من الموظف التاريخ (والتأخير احتياطي)')}
                </label>
                <AssigneeFields a={na!} roles={p.roles} isAr={isAr} disabled={dis}
                  onAssignee={(v) => set((x) => setOutcomeAssignee(x, ref, 'primary', v))} onPriority={(v) => set((x) => setOutcomePriority(x, ref, 'primary', v))} />
              </>
            )}
            {na?.kind === 'book_appointment' && <p className="text-xs text-charcoal/60">{T(isAr, 'The appointment process creates its reminders.', 'تنشئ عملية الموعد تذكيراته.')}</p>}
          </Section>
          <Section title={T(isAr, 'Try up to N times, then …', 'حاول حتى N مرات، ثم …')} highlight={isPart('max')}>
            <Field label={T(isAr, 'Times in a row (empty = no limit)', 'مرات متتالية (فارغ = بلا حد)')}>
              <input type="number" min={1} max={50} className={inputClass} disabled={dis} value={o.max_attempts ?? ''} placeholder={T(isAr, 'No limit', 'بلا حد')}
                onChange={(e) => set((x) => setMaxAttempts(x, ref, e.target.value ? Math.max(1, Math.min(50, Math.round(Number(e.target.value)))) : null))} />
            </Field>
            {!!o.max_attempts && (
              <>
                <TargetSelect catalog={c} process={p.process} value={o.on_max_attempts && 'next_action' in o.on_max_attempts ? partTarget('max') : ''} disabled={dis} isAr={isAr}
                  allowAppointment={false} allowContinue={false} allowWait={false} allowSame label={T(isAr, `After ${o.max_attempts} times`, `بعد ${o.max_attempts} مرات`)}
                  onChange={(v) => set((x) => setOnMaxTarget(x, ref, v ? parseTargetValue(v) : null))} />
                {o.on_max_attempts?.next_action && taskish(o.on_max_attempts.next_action) && (
                  <TimingEditor action={o.on_max_attempts.next_action} isAr={isAr} disabled={dis} defaultTime={dt} catalog={c}
                    onChange={(d, at) => set((x) => setOutcomeTiming(x, ref, 'max', d, at))} />
                )}
                {o.on_max_attempts?.status && <p className="text-xs text-charcoal/60">{T(isAr, 'Client status at the limit: ', 'حالة العميل عند الحد: ')}{statusLabel(o.on_max_attempts.status, lang(isAr))}</p>}
              </>
            )}
          </Section>
          {(['variant', 'maxVariant'] as const).map((which) => {
            const base = which === 'variant' ? na : o.on_max_attempts?.next_action;
            const vs = base?.variants ?? [];
            if (!vs.length) return null;
            return (
              <Section key={which} title={which === 'variant' ? T(isAr, 'Exceptions (first match wins)', 'استثناءات (أول تطابق)') : T(isAr, 'Exceptions at the limit', 'استثناءات عند الحد')}>
                {vs.map((v, i) => {
                  const part: ActionPart = which === 'variant' ? { variant: i } : { maxVariant: i };
                  const eff = resolvePart(o, part);
                  return (
                    <div key={i} className={`rounded-xl border border-sand/60 p-2.5 grid gap-2 ${isPart(part) ? 'ring-2 ring-amber-300' : ''}`}>
                      <p className="text-xs font-semibold text-violet-800">{describeCondition(v.when, c, lang(isAr), p.roles)}</p>
                      <TargetSelect catalog={c} process={p.process} value={partTarget(part)} disabled={dis} isAr={isAr} allowAppointment={recordsAppointment}
                        allowContinue allowWait={false} label={T(isAr, 'Then', 'ثم')}
                        onChange={(val) => { const t = parseTargetValue(val); if (t) set((x) => setOutcomeTarget(x, ref, t, part)); }} />
                      {taskish(eff) && <TimingEditor action={eff!} isAr={isAr} disabled={dis} defaultTime={dt} catalog={c} onChange={(d, at) => set((x) => setOutcomeTiming(x, ref, part, d, at))} />}
                      {v.client_status && <p className="text-xs text-charcoal/60">{T(isAr, 'Client status: ', 'حالة العميل: ')}{statusLabel(v.client_status, lang(isAr))}</p>}
                    </div>
                  );
                })}
                <p className="text-xs text-charcoal/55">{T(isAr, 'Conditions are edited in the list view.', 'تُعدّل الشروط من عرض القائمة.')}</p>
              </Section>
            );
          })}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- tasks
function TaskEditor(p: DrawerProps & { type: string }) {
  const { catalog: c, isAr } = p;
  const t = c.followup_types.find((x) => x.type === p.type);
  if (!t) return <p className="p-4 text-sm">{T(isAr, 'Not in the catalog.', 'غير موجود في الدليل.')}</p>;
  const dis = !p.canManage;
  const outcomes = [...t.allowed_outcomes.map((o) => [o, false] as const), ...(t.system_outcomes ?? []).map((o) => [o, true] as const)];
  return (
    <div>
      <div className="px-4 py-3 grid gap-1 text-sm">
        <p className="text-charcoal/75">{isAr ? t.objective_ar : t.objective_en}</p>
        {!p.activeTypes.has(t.type) && <p className="text-xs text-red-700">{T(isAr, 'This task type is switched off (list view → Task types).', 'نوع المهمة متوقف (عرض القائمة ← أنواع المهام).')}</p>}
        <p className="text-xs text-charcoal/55">{T(isAr, 'Roles, name and on/off are edited in the list view (Task types).', 'الأدوار والاسم والتشغيل تُعدّل من عرض القائمة (أنواع المهام).')}</p>
      </div>
      <Section title={T(isAr, 'Outcomes — click one to edit what happens next', 'النتائج — انقر نتيجة لتعديل ما بعدها')}>
        {outcomes.map(([o, system]) => (
          <button key={`${system}${o.value}`} type="button" className="text-start rounded-lg border border-sand/60 px-3 py-2 text-sm hover:bg-sand/20"
            onClick={() => p.onSelect({ kind: 'outcome', ref: { type: t.type, value: o.value, system }, part: 'primary' })}>
            <span className={`font-semibold ${system ? 'italic' : ''}`}>{outcomeLabel(o.value, lang(isAr))}</span>
            {o.secondary && <span className="text-xs text-charcoal/50"> · {T(isAr, 'under “More”', 'ضمن «المزيد»')}</span>}
            {system && <span className="text-xs text-charcoal/50"> · {T(isAr, 'recorded by the engine', 'يسجلها النظام')}</span>}
          </button>
        ))}
      </Section>
      {t.type === 'reservation_document_follow_up' && c.reservation && (
        <Section title={T(isAr, 'Reservation checkpoints', 'متابعات الحجز')}>
          <Field label={T(isAr, 'Every N days while the reservation waits', 'كل N أيام أثناء انتظار الحجز')}>
            <input type="number" min={1} max={30} className={inputClass} disabled={dis} value={c.reservation.followup_days}
              onChange={(e) => p.onCatalog(setReservationDays(c, Math.max(1, Math.min(30, Math.round(Number(e.target.value) || 1)))))} />
          </Field>
        </Section>
      )}
      {t.type === 'financing_follow_up' && c.financing && (
        <Section title={T(isAr, 'Financing checkpoints per status', 'متابعات التمويل لكل حالة')}>
          <Field label={T(isAr, 'Default: days after each status', 'الافتراضي: أيام بعد كل حالة')}>
            <input type="number" min={1} max={60} className={inputClass} disabled={dis} value={c.financing.checkpoint_days}
              onChange={(e) => p.onCatalog(setFinancingDays(c, Math.max(1, Math.min(60, Math.round(Number(e.target.value) || 1)))))} />
          </Field>
          {Object.entries(c.financing.statuses ?? {}).map(([st, v]) => (
            <div key={st} className="grid grid-cols-[1fr_1fr_70px] gap-2 items-end">
              <span className="text-xs font-semibold self-center">{st}</span>
              <Field label={T(isAr, 'Client status', 'حالة العميل')}>
                <input className={inputClass} disabled={dis} value={v.client_status ?? ''} onChange={(e) => p.onCatalog(setFinancingStatus(c, st, { client_status: e.target.value }))} />
              </Field>
              <Field label={T(isAr, 'Days', 'أيام')}>
                <input type="number" min={1} max={60} className={inputClass} disabled={dis} value={v.checkpoint_days ?? ''} placeholder={String(c.financing!.checkpoint_days)}
                  onChange={(e) => p.onCatalog(setFinancingStatus(c, st, { checkpoint_days: e.target.value ? Math.round(Number(e.target.value)) : null }))} />
              </Field>
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- record events
function MilestoneEditor(p: DrawerProps & { mkey: MilestoneKey }) {
  const { catalog: c, isAr } = p;
  const m = c.milestones?.[p.mkey];
  const dis = !p.canManage;
  const dt = p.settings.policy?.default_contact_time ?? '10:00';
  const sup = m?.supersedes;
  return (
    <div>
      <div className="px-4 py-3 grid gap-1 text-sm">
        <p className="text-xs text-charcoal/65">{T(isAr, 'Cancels (read-only): ', 'يلغي (للعرض): ')}{sup === 'all' ? T(isAr, 'every open task', 'كل المهام المفتوحة') : (sup ?? []).map((s) => typeName(c, isAr, s)).join(isAr ? '، ' : ', ') || '—'}</p>
        {m?.ends_sequences && <p className="text-xs text-charcoal/65">{T(isAr, 'Ends a running sequence.', 'ينهي السلسلة الجارية.')}</p>}
      </div>
      <Section title={T(isAr, 'Tasks it creates', 'المهام التي ينشئها')}>
        {!(m?.creates ?? []).length && <p className="text-sm text-charcoal/60">{T(isAr, 'None of its own.', 'لا شيء خاص به.')}</p>}
        {(m?.creates ?? []).map((cr, i) => (
          <div key={i} className="rounded-xl border border-sand/60 p-2.5 grid gap-2">
            <p className="text-sm font-semibold">{typeName(c, isAr, cr.type)}{cr.when && <span className="text-xs font-normal text-violet-800"> · {describeCondition(cr.when, c, lang(isAr), p.roles)}</span>}</p>
            <TimingEditor action={cr} isAr={isAr} disabled={dis} defaultTime={dt} catalog={c} negative
              onChange={(d, at) => p.onCatalog(setMilestoneTaskTiming(c, p.mkey, i, d, at))} />
          </div>
        ))}
      </Section>
      {p.mkey === 'appointment_booked' && (
        <Section title={T(isAr, 'Appointment reminders', 'تذكيرات الموعد')}>
          {(c.appointment?.reminders ?? []).map((r, i) => <ReminderEditor key={r.key} r={r} i={i} {...p} />)}
        </Section>
      )}
    </div>
  );
}

function ReminderEditor(p: DrawerProps & { r: AppointmentReminder; i: number }) {
  const { r, i, catalog: c, isAr } = p;
  const dis = !p.canManage;
  const d = actionDelay(r);
  const dt = p.settings.policy?.default_contact_time ?? '10:00';
  return (
    <div className={`rounded-xl border p-2.5 grid gap-2 ${r.enabled ? 'border-sand/60' : 'border-dashed border-sand bg-sand/10'}`}>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={dis} checked={r.enabled} onChange={(e) => p.onCatalog(setReminder(c, i, { enabled: e.target.checked }))} />
        {typeName(c, isAr, r.type)} · {reminderTiming(r, lang(isAr), dt)}
      </label>
      <div className="grid grid-cols-2 gap-2">
        <Field label={T(isAr, 'Day (−1 = the day before)', 'اليوم (−1 = قبل الموعد بيوم)')}>
          <input type="number" min={-30} max={30} className={inputClass} disabled={dis} value={d.value}
            onChange={(e) => p.onCatalog(setReminder(c, i, { delay: { value: Math.round(Number(e.target.value) || 0), unit: d.unit === 'days' ? 'days' : 'at_time' } }))} />
        </Field>
        <Field label={T(isAr, 'At', 'الساعة')}>
          <input type="time" className={inputClass} disabled={dis} value={r.at_time ?? ''} placeholder={dt} onChange={(e) => p.onCatalog(setReminder(c, i, { at_time: e.target.value || null }))} />
        </Field>
        <Field label={T(isAr, 'Mode', 'الوضع')}>
          <select className={inputClass} disabled={dis || r.channel !== 'whatsapp'} value={r.mode ?? 'task'} onChange={(e) => p.onCatalog(setReminder(c, i, { mode: e.target.value as 'task' | 'auto' }))}>
            <option value="task">{T(isAr, 'A task for a person', 'مهمة لشخص')}</option>
            <option value="auto">{T(isAr, 'Automatic (held, never sent)', 'تلقائي (محجوز، لا يُرسل)')}</option>
          </select>
        </Field>
        <Field label={T(isAr, 'Channel', 'القناة')}><input className={inputClass} disabled value={r.channel === 'whatsapp' ? 'WhatsApp' : T(isAr, 'Call', 'مكالمة')} readOnly /></Field>
      </div>
      {r.channel === 'whatsapp' && (
        <>
          <Field label={T(isAr, 'Template key', 'مفتاح القالب')}>
            <input className={inputClass} dir="ltr" disabled={dis} value={r.template_key ?? ''} onChange={(e) => p.onCatalog(setReminder(c, i, { template_key: e.target.value.trim() }))} />
          </Field>
          <Field label={T(isAr, 'Message (Arabic)', 'الرسالة (عربي)')}>
            <textarea className={inputClass} dir="rtl" rows={2} disabled={dis} value={r.message_ar ?? ''} onChange={(e) => p.onCatalog(setReminder(c, i, { message_ar: e.target.value }))} />
          </Field>
          <Field label={T(isAr, 'Message (English)', 'الرسالة (إنجليزي)')}>
            <textarea className={inputClass} dir="ltr" rows={2} disabled={dis} value={r.message_en ?? ''} onChange={(e) => p.onCatalog(setReminder(c, i, { message_en: e.target.value }))} />
          </Field>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- sequences
function SequenceEditor(p: DrawerProps & { skey: string }) {
  const { catalog: c, isAr, skey } = p;
  const s = c.sequences![skey]!;
  const dis = !p.canManage;
  return (
    <div>
      <p className="px-4 py-3 text-sm text-charcoal/70">{T(isAr, 'Each step is a WhatsApp task for the owner with the suggested message; “automatic” steps are held and never sent. A customer reply stops the sequence.',
        'كل خطوة مهمة واتساب للمالك مع رسالة مقترحة؛ الخطوات «التلقائية» محجوزة ولا تُرسل. رد العميل يوقف السلسلة.')}</p>
      <Section title={T(isAr, 'Steps', 'الخطوات')}>
        {s.steps.map((st, i) => (
          <div key={i} className="rounded-xl border border-sand/60 p-2.5 grid gap-2">
            <div className="grid grid-cols-3 gap-2 items-end">
              <Field label={T(isAr, `Step ${i + 1}: day`, `الخطوة ${i + 1}: اليوم`)}>
                <input type="number" min={0} max={365} className={inputClass} disabled={dis} value={st.day} onChange={(e) => p.onCatalog(setSequenceStep(c, skey, i, { day: Math.round(Number(e.target.value) || 0) }))} />
              </Field>
              <Field label={T(isAr, 'At', 'الساعة')}>
                <input type="time" className={inputClass} disabled={dis} value={st.at_time ?? ''} onChange={(e) => p.onCatalog(setSequenceStep(c, skey, i, { at_time: e.target.value || undefined }))} />
              </Field>
              <Field label={T(isAr, 'Mode', 'الوضع')}>
                <select className={inputClass} disabled={dis} value={st.mode} onChange={(e) => p.onCatalog(setSequenceStep(c, skey, i, { mode: e.target.value as 'task' | 'auto' }))}>
                  <option value="task">{T(isAr, 'Task', 'مهمة')}</option><option value="auto">{T(isAr, 'Held', 'محجوز')}</option>
                </select>
              </Field>
            </div>
            <Field label={T(isAr, 'Template key', 'مفتاح القالب')}>
              <input className={inputClass} dir="ltr" disabled={dis} value={st.template_key} onChange={(e) => p.onCatalog(setSequenceStep(c, skey, i, { template_key: e.target.value.trim() }))} />
            </Field>
            <Field label={T(isAr, 'Message (Arabic)', 'الرسالة (عربي)')}>
              <textarea className={inputClass} dir="rtl" rows={2} disabled={dis} value={st.message_ar ?? ''} onChange={(e) => p.onCatalog(setSequenceStep(c, skey, i, { message_ar: e.target.value }))} />
            </Field>
            <Field label={T(isAr, 'Message (English)', 'الرسالة (إنجليزي)')}>
              <textarea className={inputClass} dir="ltr" rows={2} disabled={dis} value={st.message_en ?? ''} onChange={(e) => p.onCatalog(setSequenceStep(c, skey, i, { message_en: e.target.value }))} />
            </Field>
            {!dis && s.steps.length > 1 && (
              <button type="button" className="justify-self-end inline-flex items-center gap-1 text-xs text-red-700" onClick={() => p.onCatalog(removeSequenceStep(c, skey, i))}>
                <Trash2 size={13} />{T(isAr, 'Remove step', 'حذف الخطوة')}
              </button>
            )}
          </div>
        ))}
        {!dis && <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-copper" onClick={() => p.onCatalog(addSequenceStep(c, skey))}><Plus size={15} />{T(isAr, 'Add a step', 'إضافة خطوة')}</button>}
      </Section>
      <Section title={T(isAr, 'End', 'النهاية')}>
        <div className="grid grid-cols-2 gap-2">
          <Field label={T(isAr, 'Client status at the end', 'حالة العميل في النهاية')}>
            <input className={inputClass} disabled={dis} value={s.end_status} onChange={(e) => p.onCatalog(setSequenceProps(c, skey, { end_status: e.target.value }))} />
          </Field>
          <Field label={T(isAr, 'End N days after the last step', 'الإنهاء بعد N يوم من آخر خطوة')}>
            <input type="number" min={0} max={30} className={inputClass} disabled={dis} value={s.end_after_days ?? 2} onChange={(e) => p.onCatalog(setSequenceProps(c, skey, { end_after_days: Math.round(Number(e.target.value) || 0) }))} />
          </Field>
        </div>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- service settings
const REALTIME: Array<[string, string, string]> = [['new_lead', 'New leads', 'العملاء الجدد'], ['active_customer', 'Active customers', 'العملاء النشطون'], ['all', 'Everything', 'الكل']];
function ServiceEditor(p: DrawerProps & { data: ServiceNodeData }) {
  const { isAr, settings, data } = p;
  const dis = !p.canManage;
  const set = (id: string, v: unknown) => p.onSettings(setSetting(settings, id, v));
  if (!data.settings.length) {
    return (
      <div className="p-4 text-sm grid gap-1.5">
        {data.lines.map((l, i) => <p key={i}><span className="text-charcoal/60">{l.label}: </span>{l.value}</p>)}
        <p className="text-xs text-charcoal/55 mt-2">{T(isAr, 'Built into the engine; shifts and people are set in the Coverage tab.', 'جزء من المحرك؛ الورديات والأشخاص تُضبط من تبويب التغطية.')}</p>
      </div>
    );
  }
  return (
    <div className="p-4 grid gap-3">
      {data.settings.map((id) => {
        const def = SETTINGS[id]!;
        const v = getSetting(settings, id);
        const label = isAr ? def.ar : def.en;
        if (v === undefined) return <p key={id} className="text-xs text-charcoal/55">{label}: {T(isAr, 'not loaded', 'غير محمّل')}</p>;
        if (def.kind === 'boolean' || def.kind === 'live') return (
          <label key={id} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={dis} checked={!!v} onChange={(e) => set(id, e.target.checked)} />{label}</label>
        );
        if (def.kind === 'number') return (
          <Field key={id} label={label}><input type="number" className={inputClass} disabled={dis} min={def.min} max={def.max} value={Number(v)}
            onChange={(e) => set(id, e.target.value === '' ? def.min ?? 0 : Math.round(Number(e.target.value)))} /></Field>
        );
        if (def.kind === 'time') return <Field key={id} label={label}><input type="time" className={inputClass} disabled={dis} value={String(v)} onChange={(e) => set(id, e.target.value)} /></Field>;
        if (def.kind === 'text') return <Field key={id} label={label}><input className={inputClass} dir="ltr" disabled={dis} value={String(v)} onChange={(e) => set(id, e.target.value)} /></Field>;
        if (def.kind === 'role') return (
          <Field key={id} label={label}><select className={inputClass} disabled={dis} value={String(v)} onChange={(e) => set(id, e.target.value)}>
            {p.roles.filter((r) => r.key).map((r) => <option key={r.key!} value={r.key!}>{isAr ? r.name_ar : r.name_en}</option>)}</select></Field>
        );
        if (def.kind === 'mode') return (
          <Field key={id} label={label}><select className={inputClass} disabled={dis} value={String(v)} onChange={(e) => set(id, e.target.value)}>
            <option value="log_only">{T(isAr, 'Log only — recorded, nobody is notified', 'تسجيل فقط — دون تنبيه أحد')}</option>
            <option value="live">{T(isAr, 'Live — notify the people on duty, supervisors and assignees', 'مفعّل — تنبيه المناوبين والمشرف والمسؤول')}</option></select></Field>
        );
        if (def.kind === 'type') return (
          <Field key={id} label={label}><select className={inputClass} disabled={dis} value={String(v)} onChange={(e) => set(id, e.target.value)}>
            {p.catalog.followup_types.map((t) => <option key={t.type} value={t.type}>{isAr ? t.label_ar : t.label_en}</option>)}</select></Field>
        );
        if (def.kind === 'weekday') return (
          <Field key={id} label={label}><select className={inputClass} disabled={dis} value={Number(v)} onChange={(e) => set(id, Number(e.target.value))}>
            {[0, 1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{weekdayName(d, lang(isAr))}</option>)}</select></Field>
        );
        const list = (v as string[]) ?? [];
        const options: Array<[string, string, string]> = def.kind === 'realtime' ? REALTIME : p.roles.filter((r) => r.key).map((r) => [r.key!, r.name_en, r.name_ar]);
        return (
          <fieldset key={id} className="grid gap-1.5" disabled={dis}>
            <legend className="text-xs font-semibold text-charcoal/70 mb-1">{label}</legend>
            {options.map(([k, en, ar]) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={list.includes(k)} onChange={() => set(id, list.includes(k) ? list.filter((x) => x !== k) : [...list, k])} />{isAr ? ar : en}
              </label>
            ))}
          </fieldset>
        );
      })}
      <p className="text-xs text-charcoal/55">{T(isAr, 'Saved with “Save” at the top, through the same settings as Coverage and Sales timings.', 'تُحفظ بزر «حفظ» في الأعلى، عبر إعدادات التغطية وتوقيتات المبيعات نفسها.')}</p>
    </div>
  );
}
