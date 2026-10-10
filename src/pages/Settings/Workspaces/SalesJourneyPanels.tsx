/**
 * Sales → Task types & workflows (Level Zero, Phase 4): the parts of the sales
 * catalog that shape the journey — outreach sequences, appointment reminders,
 * reservation and financing checkpoints — plus the variant editor used by the
 * outcome rows and the list of held automatic messages. Every edit changes the
 * same draft catalog; the database validates, versions and audits the save.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Inbox, Plus, Trash2 } from 'lucide-react';
import type {
  AppointmentReminder, DelayUnit, NextActionCondition, NextActionPreview, SalesProcessConfig, SequenceConfig, SequenceStep,
} from '@/lib/salesProcess/types';
import { actionDelay, describeDelay, listHeldMessages, unitLabel, withDelay, type HeldMessage, type SalesCatalogState } from '@/lib/levelZero/nextAction';
import { Button, Field, Panel, inputClass } from './ui';

type Catalog = SalesProcessConfig;
type Patch = (fn: (c: Catalog) => Catalog) => void;
const label = (isAr: boolean, en: string, ar: string) => (isAr ? ar : en);
const typeName = (catalog: Catalog, isAr: boolean, key?: string) => {
  const t = catalog.followup_types.find((x) => x.type === key);
  return t ? (isAr ? t.label_ar : t.label_en) : key ?? '';
};
const seqName = (catalog: Catalog, isAr: boolean, key?: string) => {
  const s = key ? catalog.sequences?.[key] : undefined;
  return s ? (isAr ? s.label_ar : s.label_en) : key ?? '';
};

// ---------------------------------------------------------------- next action picker
/** The value a "Next" select shows for an action: a task type, a sequence to
 *  start, "continue the sequence", or nothing. */
export function nextValue(a: Partial<NextActionPreview> | null | undefined): string {
  if (!a) return '';
  if (a.kind === 'start_sequence') return `sequence:${a.sequence ?? ''}`;
  if (a.kind === 'continue_sequence') return 'continue';
  if (a.kind === 'none' || a.kind === 'book_appointment') return '';
  return a.create_followup_type ?? '';
}

/** Applies a "Next" choice to an action, keeping its timing where it applies. */
export function applyNext<T extends Partial<NextActionPreview>>(a: T, value: string): T {
  const { create_followup_type: _t, sequence: _s, ...rest } = a as Partial<NextActionPreview>;
  void _t; void _s;
  if (!value) return { ...rest, kind: a.kind === 'book_appointment' ? 'book_appointment' : 'none' } as T;
  if (value === 'continue') return { ...rest, kind: 'continue_sequence' } as T;
  if (value.startsWith('sequence:')) return { ...rest, kind: 'start_sequence', sequence: value.slice(9) } as T;
  return { ...rest, kind: a.kind === 'schedule_recontact' ? 'schedule_recontact' : 'create_followup', create_followup_type: value } as T;
}

export function NextPicker({ catalog, isAr, value, onChange, disabled, allowContinue = false, allowNone = true, ariaLabel }: {
  catalog: Catalog; isAr: boolean; value: string; onChange: (v: string) => void; disabled?: boolean; allowContinue?: boolean; allowNone?: boolean; ariaLabel?: string;
}) {
  return (
    <select aria-label={ariaLabel} className={inputClass} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
      {allowNone && <option value="">{label(isAr, '— none —', '— لا شيء —')}</option>}
      <optgroup label={label(isAr, 'Task', 'مهمة')}>
        {catalog.followup_types.map((t) => <option key={t.type} value={t.type}>{isAr ? t.label_ar : t.label_en}</option>)}
      </optgroup>
      {Object.keys(catalog.sequences ?? {}).length > 0 && (
        <optgroup label={label(isAr, 'Start a sequence', 'بدء سلسلة')}>
          {Object.entries(catalog.sequences ?? {}).map(([k, s]) => <option key={k} value={`sequence:${k}`}>{isAr ? s.label_ar : s.label_en}</option>)}
        </optgroup>
      )}
      {allowContinue && <option value="continue">{label(isAr, 'Continue the running sequence', 'متابعة السلسلة الجارية')}</option>}
    </select>
  );
}

const UNITS: DelayUnit[] = ['minutes', 'hours', 'days', 'at_time', 'next_open', 'next_period'];
export function DelayInputs({ action, isAr, disabled, defaultTime, onChange, units = UNITS, allowNegative = false }: {
  action: Partial<NextActionPreview>; isAr: boolean; disabled: boolean; defaultTime: string; onChange: (a: Partial<NextActionPreview>) => void; units?: DelayUnit[]; allowNegative?: boolean;
}) {
  const d = actionDelay(action);
  const timed = d.unit === 'days' || d.unit === 'at_time';
  return (
    <>
      <Field label={label(isAr, 'After', 'بعد')}>
        <input type="number" className={inputClass} disabled={disabled || d.unit === 'next_open' || d.unit === 'next_period'} min={allowNegative ? -30 : 0}
          max={d.unit === 'minutes' ? 1440 : d.unit === 'hours' ? 168 : 365} value={d.value}
          onChange={(e) => onChange(withDelay(action as NextActionPreview, { value: Number(e.target.value || 0), unit: d.unit }, action.at_time))} />
      </Field>
      <Field label={label(isAr, 'Unit', 'الوحدة')}>
        <select className={inputClass} disabled={disabled} value={d.unit}
          onChange={(e) => { const unit = e.target.value as DelayUnit; onChange(withDelay(action as NextActionPreview, { value: unit === 'next_open' || unit === 'next_period' ? 0 : d.value, unit }, unit === 'days' || unit === 'at_time' ? action.at_time : null)); }}>
          {units.map((u) => <option key={u} value={u}>{unitLabel(u, isAr)}</option>)}
        </select>
      </Field>
      {timed && (
        <Field label={label(isAr, 'At', 'الساعة')}>
          <input type="time" className={inputClass} disabled={disabled} value={action.at_time ?? ''} placeholder={defaultTime}
            onChange={(e) => onChange(withDelay(action as NextActionPreview, d, e.target.value || null))} />
        </Field>
      )}
    </>
  );
}

// ---------------------------------------------------------------- variants
type Variant = NonNullable<NextActionPreview['variants']>[number];
const CONDITION_KEYS = ['field', 'client_stage', 'recorded_by_role'] as const;

function ConditionEditor({ when, catalog, state, isAr, disabled, onChange }: {
  when: NextActionCondition; catalog: Catalog; state: SalesCatalogState; isAr: boolean; disabled: boolean; onChange: (w: NextActionCondition) => void;
}) {
  const kind = when.recorded_by_role !== undefined ? 'recorded_by_role' : when.client_stage !== undefined ? 'client_stage' : 'field';
  const setKind = (k: (typeof CONDITION_KEYS)[number]) => onChange(k === 'field' ? { field: '', present: true } : k === 'client_stage' ? { client_stage: catalog.stages[0]!.value }
    : { recorded_by_role: state.roles[0]?.key ?? '', recorded_by_owner: false });
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label={label(isAr, 'When', 'عندما')}>
        <select className={inputClass} disabled={disabled} value={kind} onChange={(e) => setKind(e.target.value as (typeof CONDITION_KEYS)[number])}>
          <option value="field">{label(isAr, 'A task field', 'حقل في المهمة')}</option>
          <option value="client_stage">{label(isAr, 'The client stage is', 'مرحلة العميل')}</option>
          <option value="recorded_by_role">{label(isAr, 'Recorded by a role', 'سجّلها صاحب دور')}</option>
        </select>
      </Field>
      {kind === 'field' && (
        <>
          <Field label={label(isAr, 'Field', 'الحقل')}>
            <input className={inputClass} disabled={disabled} value={when.field ?? ''} onChange={(e) => onChange({ ...when, field: e.target.value.trim() })} placeholder="interest_reason" />
          </Field>
          <Field label={label(isAr, 'Equals (empty = any value)', 'يساوي (فارغ = أي قيمة)')}>
            <input className={inputClass} disabled={disabled} value={when.equals ?? ''}
              onChange={(e) => { const { equals: _e, present: _p, ...rest } = when; void _e; void _p; onChange(e.target.value ? { ...rest, equals: e.target.value } : { ...rest, present: true }); }} />
          </Field>
        </>
      )}
      {kind === 'client_stage' && (
        <Field label={label(isAr, 'Stage', 'المرحلة')}>
          <select className={inputClass} disabled={disabled} value={when.client_stage ?? ''} onChange={(e) => onChange({ client_stage: e.target.value as NextActionCondition['client_stage'] })}>
            {catalog.stages.map((s) => <option key={s.value} value={s.value}>{isAr ? s.label_ar : s.label_en}</option>)}
          </select>
        </Field>
      )}
      {kind === 'recorded_by_role' && (
        <>
          <Field label={label(isAr, 'Role', 'الدور')}>
            <select className={inputClass} disabled={disabled} value={when.recorded_by_role ?? ''} onChange={(e) => onChange({ ...when, recorded_by_role: e.target.value })}>
              {state.roles.map((r) => <option key={r.key} value={r.key}>{isAr ? r.name_ar : r.name_en}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-1.5 text-xs pb-2">
            <input type="checkbox" disabled={disabled} checked={when.recorded_by_owner === false}
              onChange={(e) => { const { recorded_by_owner: _o, ...rest } = when; void _o; onChange(e.target.checked ? { ...rest, recorded_by_owner: false } : rest); }} />
            {label(isAr, 'and not the client owner', 'وليس مالك العميل')}
          </label>
        </>
      )}
    </div>
  );
}

/** Exceptions to an outcome's next action, checked in order (first match wins). */
export function VariantsEditor({ action, catalog, state, isAr, disabled, onChange }: {
  action: NextActionPreview; catalog: Catalog; state: SalesCatalogState; isAr: boolean; disabled: boolean; onChange: (a: NextActionPreview) => void;
}) {
  const variants = action.variants ?? [];
  const set = (list: Variant[]) => { const { variants: _v, ...rest } = action; void _v; onChange(list.length ? { ...rest, variants: list } : rest); };
  const patch = (i: number, fn: (v: Variant) => Variant) => set(variants.map((v, j) => (j === i ? fn(v) : v)));
  return (
    <details className="mt-2" open={variants.length > 0 && variants.length < 4}>
      <summary className="text-[11px] text-copper cursor-pointer">{label(isAr, `Exceptions (${variants.length}) — checked in order`, `الاستثناءات (${variants.length}) — بالترتيب`)}</summary>
      <ul className="grid gap-2 mt-2">
        {variants.map((v, i) => {
          const kindValue = nextValue({ kind: v.kind ?? (v.create_followup_type ? 'create_followup' : undefined), create_followup_type: v.create_followup_type, sequence: v.sequence });
          return (
            <li key={i} className="rounded-xl border border-sand/60 p-2.5 grid gap-2" data-testid="variant-row">
              <ConditionEditor when={v.when} catalog={catalog} state={state} isAr={isAr} disabled={disabled} onChange={(w) => patch(i, (x) => ({ ...x, when: w }))} />
              <div className="grid sm:grid-cols-6 gap-2 items-end">
                <Field label={label(isAr, 'Then', 'فإن')}>
                  <NextPicker catalog={catalog} isAr={isAr} disabled={disabled} value={kindValue} allowContinue allowNone={false}
                    onChange={(val) => patch(i, (x) => ({ ...(applyNext(x as Partial<NextActionPreview>, val) as Variant), when: x.when }))} />
                </Field>
                {v.create_followup_type && v.kind !== 'start_sequence' && v.kind !== 'continue_sequence' && (
                  <DelayInputs action={v} isAr={isAr} disabled={disabled} defaultTime={state.config.default_contact_time}
                    onChange={(a) => patch(i, (x) => ({ ...x, ...a, when: x.when }) as Variant)} />
                )}
                <Field label={label(isAr, 'Client status (optional)', 'حالة العميل (اختياري)')}>
                  <input className={inputClass} disabled={disabled} value={v.client_status ?? ''}
                    onChange={(e) => patch(i, (x) => { const { client_status: _c, ...rest } = x; void _c; return e.target.value ? { ...rest, client_status: e.target.value } : rest; })} />
                </Field>
                {!disabled && <Button tone="danger" onClick={() => set(variants.filter((_, j) => j !== i))} label={label(isAr, 'Remove exception', 'حذف الاستثناء')}><Trash2 size={14} /></Button>}
              </div>
            </li>
          );
        })}
      </ul>
      {!disabled && (
        <div className="mt-2"><Button tone="secondary" onClick={() => set([...variants, { when: { field: '', present: true }, create_followup_type: action.create_followup_type ?? catalog.followup_types[0]!.type }])}>
          <Plus size={14} />{label(isAr, 'Add an exception', 'إضافة استثناء')}</Button></div>
      )}
    </details>
  );
}

// ---------------------------------------------------------------- sequences
const newStep = (day: number): SequenceStep => ({ day, channel: 'whatsapp', mode: 'task', template_key: 'weekly_check_in' });

export function SequencesPanel({ catalog, patch, isAr, canManage, saveBar }: { catalog: Catalog; patch: Patch; isAr: boolean; canManage: boolean; saveBar?: ReactNode }) {
  const seqs = catalog.sequences ?? {};
  const [newKey, setNewKey] = useState('');
  const dis = !canManage;
  const setSeq = (key: string, fn: (s: SequenceConfig) => SequenceConfig) => patch((c) => ({ ...c, sequences: { ...(c.sequences ?? {}), [key]: fn(structuredClone((c.sequences ?? {})[key]!)) } }));
  const remove = (key: string) => patch((c) => { const next = { ...(c.sequences ?? {}) }; delete next[key]; return { ...c, sequences: next }; });
  const whatsappTypes = catalog.followup_types.filter((t) => t.primary_channel === 'whatsapp');
  return (
    <Panel title={label(isAr, 'Sequences', 'سلاسل المتابعة')}
      hint={label(isAr,
        'Timed WhatsApp steps an outcome can start (e.g. after two unanswered calls). A reply, an appointment, a reservation or a closing outcome ends the sequence. After the last step without a reply the client gets the end status and outreach stops. “Task” = a task for the owner with the suggested message (active); “Automatic” = a held message that is never sent until messaging is activated.',
        'خطوات واتساب مجدولة تبدؤها نتيجة (مثل مكالمتين بلا رد). ينهيها رد العميل أو موعد أو حجز أو نتيجة إغلاق. بعد آخر خطوة بلا رد يأخذ العميل حالة النهاية وتتوقف المتابعة. «مهمة» = مهمة للمسؤول مع الرسالة المقترحة (مفعّل)؛ «تلقائي» = رسالة محجوزة لا تُرسل حتى تفعيل المراسلة.')}>
      <div className="grid gap-4">
        {Object.entries(seqs).map(([key, s]) => (
          <article key={key} className="rounded-xl border border-sand/70 p-3" data-testid={`sequence-${key}`}>
            <div className="grid sm:grid-cols-6 gap-2 items-end">
              <Field label={label(isAr, 'Name (English)', 'الاسم (إنجليزي)')}><input className={inputClass} disabled={dis} value={s.label_en} onChange={(e) => setSeq(key, (x) => ({ ...x, label_en: e.target.value }))} /></Field>
              <Field label={label(isAr, 'Name (Arabic)', 'الاسم (عربي)')}><input className={inputClass} disabled={dis} value={s.label_ar} onChange={(e) => setSeq(key, (x) => ({ ...x, label_ar: e.target.value }))} /></Field>
              <Field label={label(isAr, 'Task type of the steps', 'نوع مهمة الخطوات')}>
                <select className={inputClass} disabled={dis} value={s.task_type ?? 'whatsapp_follow_up'} onChange={(e) => setSeq(key, (x) => ({ ...x, task_type: e.target.value as SequenceConfig['task_type'] }))}>
                  {whatsappTypes.map((t) => <option key={t.type} value={t.type}>{isAr ? t.label_ar : t.label_en}</option>)}
                </select>
              </Field>
              <Field label={label(isAr, 'Client status at the end', 'حالة العميل في النهاية')}><input className={inputClass} disabled={dis} value={s.end_status} onChange={(e) => setSeq(key, (x) => ({ ...x, end_status: e.target.value }))} /></Field>
              <Field label={label(isAr, 'Ends … days after the last step', 'تنتهي بعد … أيام من آخر خطوة')}>
                <input type="number" min={0} max={30} className={inputClass} disabled={dis} value={s.end_after_days ?? 2} onChange={(e) => setSeq(key, (x) => ({ ...x, end_after_days: Number(e.target.value) }))} />
              </Field>
              <code className="text-[11px] text-charcoal/40 pb-2">{key}</code>
            </div>
            <table className="w-full text-xs mt-3">
              <thead><tr className="text-charcoal/50 text-start">
                <th className="text-start font-semibold py-1">{label(isAr, 'Day', 'اليوم')}</th><th className="text-start font-semibold">{label(isAr, 'At', 'الساعة')}</th>
                <th className="text-start font-semibold">{label(isAr, 'Mode', 'الطريقة')}</th><th className="text-start font-semibold">{label(isAr, 'Template', 'القالب')}</th>
                <th className="text-start font-semibold">{label(isAr, 'Suggested message', 'الرسالة المقترحة')}</th><th />
              </tr></thead>
              <tbody>
                {s.steps.map((st, i) => (
                  <tr key={i} className="align-top border-t border-sand/40" data-testid="sequence-step">
                    <td className="py-1.5 pe-2 w-20"><input type="number" min={0} max={365} className={inputClass} disabled={dis} value={st.day} aria-label={label(isAr, 'Day', 'اليوم')}
                      onChange={(e) => setSeq(key, (x) => { x.steps[i] = { ...x.steps[i]!, day: Number(e.target.value) }; return x; })} /></td>
                    <td className="py-1.5 pe-2 w-28"><input type="time" className={inputClass} disabled={dis} value={st.at_time ?? ''}
                      onChange={(e) => setSeq(key, (x) => { const step = { ...x.steps[i]! }; if (e.target.value) step.at_time = e.target.value; else delete step.at_time; x.steps[i] = step; return x; })} /></td>
                    <td className="py-1.5 pe-2 w-32"><select className={inputClass} disabled={dis} value={st.mode} aria-label={label(isAr, 'Mode', 'الطريقة')}
                      onChange={(e) => setSeq(key, (x) => { x.steps[i] = { ...x.steps[i]!, mode: e.target.value as SequenceStep['mode'] }; return x; })}>
                      <option value="task">{label(isAr, 'Task for the owner', 'مهمة للمسؤول')}</option>
                      <option value="auto">{label(isAr, 'Automatic (held)', 'تلقائي (محجوز)')}</option>
                    </select></td>
                    <td className="py-1.5 pe-2 w-40"><input className={inputClass} disabled={dis} value={st.template_key}
                      onChange={(e) => setSeq(key, (x) => { x.steps[i] = { ...x.steps[i]!, template_key: e.target.value.trim() }; return x; })} /></td>
                    <td className="py-1.5 pe-2">
                      <textarea rows={2} className={inputClass} disabled={dis} dir="rtl" value={st.message_ar ?? ''} placeholder={label(isAr, 'Arabic', 'عربي')}
                        onChange={(e) => setSeq(key, (x) => { x.steps[i] = { ...x.steps[i]!, message_ar: e.target.value }; return x; })} />
                      <textarea rows={2} className={`${inputClass} mt-1`} disabled={dis} dir="ltr" value={st.message_en ?? ''} placeholder={label(isAr, 'English', 'إنجليزي')}
                        onChange={(e) => setSeq(key, (x) => { x.steps[i] = { ...x.steps[i]!, message_en: e.target.value }; return x; })} />
                    </td>
                    <td className="py-1.5">{!dis && s.steps.length > 1 && <Button tone="danger" label={label(isAr, 'Remove step', 'حذف الخطوة')} onClick={() => setSeq(key, (x) => ({ ...x, steps: x.steps.filter((_, j) => j !== i) }))}><Trash2 size={13} /></Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!dis && (
              <div className="flex flex-wrap gap-2 mt-2">
                <Button tone="secondary" onClick={() => setSeq(key, (x) => ({ ...x, steps: [...x.steps, newStep((x.steps[x.steps.length - 1]?.day ?? 0) + 7)] }))}><Plus size={14} />{label(isAr, 'Add a step', 'إضافة خطوة')}</Button>
                <Button tone="danger" onClick={() => remove(key)}><Trash2 size={14} />{label(isAr, 'Remove the sequence', 'حذف السلسلة')}</Button>
              </div>
            )}
            <p className="text-[11px] text-charcoal/50 mt-2">{label(isAr,
              `WhatsApp on days ${s.steps.map((x) => x.day).join(', ')}, then “${s.end_status}”.`,
              `واتساب في الأيام ${s.steps.map((x) => x.day).join('، ')}، ثم «${s.end_status}».`)}
              {s.steps.some((x) => x.mode === 'auto') && <span className="ms-1 text-indigo-700">{label(isAr, 'Automatic steps are held and never sent until messaging is activated.', 'الخطوات التلقائية محجوزة ولا تُرسل حتى تفعيل المراسلة.')}</span>}
            </p>
          </article>
        ))}
      </div>
      {canManage && (
        <div className="flex flex-wrap items-end gap-2 mt-4">
          <Field label={label(isAr, 'New sequence key (a-z, 0-9, _)', 'مفتاح سلسلة جديدة (a-z, 0-9, _)')}>
            <input className={`${inputClass} sm:w-60`} value={newKey} onChange={(e) => setNewKey(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} />
          </Field>
          <Button tone="secondary" disabled={!newKey || !!seqs[newKey]} onClick={() => {
            patch((c) => ({ ...c, sequences: { ...(c.sequences ?? {}), [newKey]: { label_en: newKey, label_ar: newKey, task_type: 'whatsapp_follow_up', steps: [newStep(0)], end_status: 'غير متجاوب', end_after_days: 2 } } }));
            setNewKey('');
          }}><Plus size={14} />{label(isAr, 'Add a sequence', 'إضافة سلسلة')}</Button>
        </div>
      )}
      {saveBar}
    </Panel>
  );
}

// ---------------------------------------------------------------- appointment reminders
export function AppointmentRemindersPanel({ catalog, patch, isAr, canManage, defaultTime, saveBar }: {
  catalog: Catalog; patch: Patch; isAr: boolean; canManage: boolean; defaultTime: string; saveBar?: ReactNode;
}) {
  const reminders = catalog.appointment?.reminders ?? [];
  const dis = !canManage;
  const set = (list: AppointmentReminder[]) => patch((c) => ({ ...c, appointment: { reminders: list } }));
  const edit = (i: number, fn: (r: AppointmentReminder) => AppointmentReminder) => set(reminders.map((r, j) => (j === i ? fn(structuredClone(r)) : r)));
  return (
    <Panel title={label(isAr, 'Appointment reminders', 'تذكيرات الموعد')}
      hint={label(isAr,
        'Created when an appointment is booked, replaced when it is moved, removed when it is cancelled, missed or visited. Times are relative to the appointment day; calls fall inside the owner’s shift, WhatsApp reminders at the exact time. The no-show grace is in Sales timings.',
        'تُنشأ عند حجز موعد، وتُستبدل عند تغييره، وتُحذف عند إلغائه أو عدم الحضور أو الزيارة. الأوقات نسبة ليوم الموعد؛ المكالمات ضمن دوام المسؤول وتذكيرات واتساب في الوقت المحدد. مهلة عدم الحضور ضمن توقيتات المبيعات.')}>
      <ul className="grid gap-2">
        {reminders.map((r, i) => (
          <li key={r.key} className="rounded-xl border border-sand/70 p-3 grid sm:grid-cols-8 gap-2 items-end" data-testid={`reminder-${r.key}`}>
            <label className="flex items-center gap-1.5 text-sm pb-2"><input type="checkbox" disabled={dis} checked={r.enabled} onChange={(e) => edit(i, (x) => ({ ...x, enabled: e.target.checked }))} />{label(isAr, 'On', 'مفعّل')}</label>
            <Field label={label(isAr, 'Task', 'المهمة')}>
              <select className={inputClass} disabled={dis} value={r.type} onChange={(e) => edit(i, (x) => ({ ...x, type: e.target.value as AppointmentReminder['type'] }))}>
                {catalog.followup_types.map((t) => <option key={t.type} value={t.type}>{isAr ? t.label_ar : t.label_en}</option>)}
              </select>
            </Field>
            <DelayInputs action={r} isAr={isAr} disabled={dis} defaultTime={defaultTime} units={['days', 'at_time']} allowNegative
              onChange={(a) => edit(i, (x) => ({ ...x, ...a }) as AppointmentReminder)} />
            <Field label={label(isAr, 'Channel', 'القناة')}>
              <select className={inputClass} disabled={dis} value={r.channel ?? 'call'} onChange={(e) => edit(i, (x) => ({ ...x, channel: e.target.value as 'call' | 'whatsapp' }))}>
                <option value="call">{label(isAr, 'Call', 'مكالمة')}</option><option value="whatsapp">WhatsApp</option>
              </select>
            </Field>
            <Field label={label(isAr, 'Mode', 'الطريقة')}>
              <select className={inputClass} disabled={dis} value={r.mode ?? 'task'} onChange={(e) => edit(i, (x) => ({ ...x, mode: e.target.value as 'task' | 'auto' }))}>
                <option value="task">{label(isAr, 'Task', 'مهمة')}</option><option value="auto">{label(isAr, 'Automatic (held)', 'تلقائي (محجوز)')}</option>
              </select>
            </Field>
            <code className="text-[11px] text-charcoal/40 pb-2">{r.key}</code>
            {r.channel === 'whatsapp' && (
              <div className="sm:col-span-8 grid sm:grid-cols-3 gap-2">
                <Field label={label(isAr, 'Template', 'القالب')}><input className={inputClass} disabled={dis} value={r.template_key ?? ''} onChange={(e) => edit(i, (x) => ({ ...x, template_key: e.target.value.trim() }))} /></Field>
                <Field label={label(isAr, 'Message (Arabic)', 'الرسالة (عربي)')}><textarea rows={2} dir="rtl" className={inputClass} disabled={dis} value={r.message_ar ?? ''} onChange={(e) => edit(i, (x) => ({ ...x, message_ar: e.target.value }))} /></Field>
                <Field label={label(isAr, 'Message (English)', 'الرسالة (إنجليزي)')}><textarea rows={2} dir="ltr" className={inputClass} disabled={dis} value={r.message_en ?? ''} onChange={(e) => edit(i, (x) => ({ ...x, message_en: e.target.value }))} /></Field>
              </div>
            )}
            <p className="sm:col-span-8 text-[11px] text-charcoal/50">{typeName(catalog, isAr, r.type)} {describeDelay(r, isAr, defaultTime)} {label(isAr, '(relative to the appointment day)', '(نسبة ليوم الموعد)')}</p>
          </li>
        ))}
      </ul>
      {saveBar}
    </Panel>
  );
}

// ---------------------------------------------------------------- reservation & financing checkpoints
const FINANCING: Array<[string, string, string]> = [
  ['documents_required', 'Documents required', 'مطلوب مستندات'], ['bank_submitted', 'Submitted to the bank', 'تم التقديم للبنك'], ['valuation', 'Valuation', 'التقييم'],
  ['approval', 'Approval', 'الموافقة'], ['checks', 'Cheques', 'الشيكات'], ['contract', 'Contract', 'العقد'], ['rejected', 'Rejected by the bank', 'رفض البنك'],
  ['valuation_below_price', 'Valuation below the price', 'التقييم أقل من السعر'],
];
export function CheckpointsPanel({ catalog, patch, isAr, canManage, saveBar }: { catalog: Catalog; patch: Patch; isAr: boolean; canManage: boolean; saveBar?: ReactNode }) {
  const dis = !canManage;
  const fin = catalog.financing ?? { checkpoint_days: 3, statuses: {} };
  const setStatus = (key: string, value: { client_status?: string; checkpoint_days?: number }) =>
    patch((c) => ({ ...c, financing: { ...(c.financing ?? fin), statuses: { ...(c.financing?.statuses ?? {}), [key]: value } } }));
  return (
    <Panel title={label(isAr, 'Reservation and financing checkpoints', 'متابعات الحجز والتمويل')}
      hint={label(isAr,
        'A requested reservation gets a document follow-up every N days until it is confirmed (sent → signed form + payment evidence → confirmed by someone with “Confirm reservations”). Every financing status creates the next financing checkpoint; cash buyers skip financing.',
        'لطلب الحجز متابعة مستندات كل N يوم حتى تأكيده (الإرسال ← النموذج الموقّع وإثبات الدفع ← التأكيد ممن لديه «تأكيد الحجوزات»). كل حالة تمويل تنشئ نقطة المتابعة التالية؛ المشتري النقدي يتجاوز التمويل.')}>
      <div className="grid sm:grid-cols-3 gap-3 mb-4">
        <Field label={label(isAr, 'Reservation document follow-up every (days)', 'متابعة مستندات الحجز كل (أيام)')}>
          <input type="number" min={1} max={30} className={inputClass} disabled={dis} value={catalog.reservation?.followup_days ?? 1}
            onChange={(e) => patch((c) => ({ ...c, reservation: { followup_days: Number(e.target.value) } }))} />
        </Field>
        <Field label={label(isAr, 'Financing checkpoint after (days, default)', 'نقطة متابعة التمويل بعد (أيام، افتراضي)')}>
          <input type="number" min={1} max={60} className={inputClass} disabled={dis} value={fin.checkpoint_days}
            onChange={(e) => patch((c) => ({ ...c, financing: { ...(c.financing ?? fin), checkpoint_days: Number(e.target.value) } }))} />
        </Field>
      </div>
      <table className="w-full text-xs">
        <thead><tr className="text-charcoal/50"><th className="text-start py-1">{label(isAr, 'Financing status', 'حالة التمويل')}</th><th className="text-start">{label(isAr, 'Client status', 'حالة العميل')}</th><th className="text-start">{label(isAr, 'Next checkpoint after (days)', 'المتابعة التالية بعد (أيام)')}</th></tr></thead>
        <tbody>
          {FINANCING.map(([key, en, ar]) => {
            const s = fin.statuses[key] ?? {};
            return (
              <tr key={key} className="border-t border-sand/40" data-testid={`financing-${key}`}>
                <td className="py-1.5 pe-2">{isAr ? ar : en} <code className="text-[10px] text-charcoal/40">{key}</code></td>
                <td className="py-1.5 pe-2"><input className={inputClass} disabled={dis} value={s.client_status ?? ''} onChange={(e) => setStatus(key, { ...s, client_status: e.target.value || undefined })} /></td>
                <td className="py-1.5"><input type="number" min={1} max={60} className={inputClass} disabled={dis} value={s.checkpoint_days ?? ''} placeholder={String(fin.checkpoint_days)}
                  onChange={(e) => { const { checkpoint_days: _d, ...rest } = s; void _d; setStatus(key, e.target.value ? { ...rest, checkpoint_days: Number(e.target.value) } : rest); }} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {saveBar}
    </Panel>
  );
}

// ---------------------------------------------------------------- held messages
export function HeldMessagesPanel({ isAr }: { isAr: boolean }) {
  const [state, setState] = useState<{ held: number; items: HeldMessage[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { listHeldMessages(30).then(setState).catch((e) => setError(e instanceof Error ? e.message : String(e))); }, []);
  if (error) return null; // managers only
  const kindLabel = (k: HeldMessage['kind']) => ({
    sequence_step: label(isAr, 'Sequence step', 'خطوة سلسلة'), appointment_reminder: label(isAr, 'Appointment reminder', 'تذكير موعد'),
    outside_hours_ack: label(isAr, 'Outside-hours reply', 'رد خارج الدوام'),
  })[k] ?? k;
  return (
    <Panel title={label(isAr, 'Held automatic messages', 'الرسائل التلقائية المحجوزة')}
      hint={label(isAr, 'Customer messages the engine would send in “Automatic” mode. Sending is off: they stay held and are never sent until messaging is activated (docs/level-zero.md).',
        'رسائل للعملاء كان النظام سيرسلها في الوضع «التلقائي». الإرسال متوقف: تبقى محجوزة ولا تُرسل حتى تفعيل المراسلة.')}>
      {!state ? <p className="text-sm text-charcoal/50">{label(isAr, 'Loading…', 'جارٍ التحميل…')}</p> : (
        <>
          <p className="text-sm mb-2 flex items-center gap-2"><Inbox size={15} className="text-copper" />{label(isAr, `${state.held} held, none sent.`, `${state.held} محجوزة، ولم يُرسل شيء.`)}</p>
          <ul className="divide-y divide-sand/40 text-xs">
            {state.items.map((m) => (
              <li key={m.id} className="py-1.5 flex flex-wrap gap-2 justify-between">
                <span><strong>{kindLabel(m.kind)}</strong> · {m.client_name ?? '—'} · <code>{m.template}</code></span>
                <span className="text-charcoal/55">{m.scheduled_for ? new Date(m.scheduled_for).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB') : ''} · {m.status === 'cancelled' ? label(isAr, 'cancelled', 'ملغاة') : label(isAr, 'held', 'محجوزة')}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

export { seqName, typeName };
