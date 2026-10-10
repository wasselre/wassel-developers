/**
 * Service rules (docs/level-zero.md, "Service rules"): the official-channel
 * standards — reply on the official WhatsApp, first call to a new lead,
 * missed-call callback, inbound calls answered. Each rule's hours, target,
 * responsible role, clock start, outside-hours handling and (missed calls)
 * the held apology message are edited here and saved one rule at a time
 * through alk_coverage_save('service_rule_save'): validated, versioned and
 * audited. Deadlines and the Level Zero board read them; nothing is sent.
 */
import { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import type { Apology, ClockSignal, CoverageAction, CoverageConfig, OutsideHandling, RuleHours, ServiceRule, WorkspaceRole } from '@/lib/access/types';
import {
  CLOCK_LABEL, CLOCK_OPTIONS, DONE_LABEL, OUTSIDE_LABEL, OUTSIDE_OPTIONS, WHAT_LABEL, describeRule, previewLine, ruleLabel, ruleProblems, signalConfigured,
} from '@/lib/levelZero/serviceRules';
import { dayShort } from '@/lib/levelZero/schedules';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr } from './ui';
import { DaysPicker } from './SchedulePanels';

type Save = (action: CoverageAction, payload: Record<string, unknown>) => Promise<boolean>;
const SIGNAL_DEFAULT: ClockSignal = { kind: 'tag', value: '', event_type: 'tag_added', field: '', human_session_hours: 24 };
// The owner's examples, shown under each rule (arrival weekday 0 = Sunday, time).
const EXAMPLES: Record<ServiceRule['what'], Array<[number, string]>> = {
  message_reply: [[0, '10:00'], [6, '22:00']],
  new_lead_first_call: [[0, '02:00'], [4, '23:00'], [5, '10:00'], [0, '07:30']],
  missed_call_callback: [[0, '10:00'], [4, '23:00']],
  inbound_call_answer: [],
};

export default function ServiceRulesPanel({ cov, roles, can, busy, save }: { cov: CoverageConfig; roles: WorkspaceRole[]; can: boolean; busy: boolean; save: Save }) {
  const isAr = useIsAr();
  const [edit, setEdit] = useState<(ServiceRule & { note?: string }) | null>(null);
  const roleName = (key: string) => nameOf(isAr, roles.find((r) => r.key === key)) || key;
  const tz = cov.settings.timezone;
  const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }) : '');
  return (
    <Panel title={isAr ? 'قواعد الخدمة' : 'Service rules'}
      hint={isAr ? 'المعايير على الرقم والقنوات الرسمية فقط (الأرقام الشخصية مستثناة). منها تُحسب المهل وتُقاس لوحة المستوى صفر؛ تعديلها يغيّر المواعيد دون أي تغيير في البرنامج. كل حفظ يُسجَّل كنسخة.'
        : 'Standards for the official number and channels only (personal numbers are excluded). Deadlines and the Level Zero board are computed from them; editing them changes due times with no code change. Every save is a version.'}>
      {!cov.service_rules.length ? <Empty>{isAr ? 'لا توجد قواعد.' : 'No rules.'}</Empty> : (
        <ul className="grid gap-3">
          {cov.service_rules.map((r) => (
            <li key={r.key} className={`border border-sand/50 rounded-xl p-3 ${r.enabled ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-charcoal">{ruleLabel(r, isAr)} {!r.enabled && <span className="text-xs text-charcoal/50">· {isAr ? 'متوقفة (تُطبَّق الأهداف السابقة)' : 'off (earlier targets apply)'}</span>}</p>
                  <p className="text-xs text-charcoal/70 mt-1 leading-relaxed">{describeRule(r, roleName, isAr)}</p>
                  <p className="text-xs text-charcoal/60 mt-1">{isAr ? 'يُعدّ منجزاً عندما: ' : 'Done when: '}{DONE_LABEL[r.done_by][isAr ? 1 : 0]}</p>
                  {r.what === 'message_reply' && r.clock_start === 'salesperson_requested' && (
                    <p className={`text-xs mt-1 ${signalConfigured(r) && r.signal_seen_at ? 'text-emerald-700' : 'text-amber-800'}`}>
                      {!signalConfigured(r) ? (isAr ? 'إشارة «طلب موظف» غير مضبوطة بعد: تبدأ المهلة من أول رسالة وتُعلَّم في اللوحة.' : 'The “asks for a salesperson” signal is not set yet: the clock starts at the first message, flagged on the board.')
                        : !r.signal_seen_at ? (isAr ? 'الإشارة مضبوطة ولم تصل بعد من ManyChat: تبدأ المهلة من أول رسالة حتى تصل.' : 'The signal is set but not seen from ManyChat yet: the first message starts the clock until it arrives.')
                          : (isAr ? `الإشارة تصل منذ ${when(r.signal_seen_at)}.` : `The signal has been arriving since ${when(r.signal_seen_at)}.`)}
                    </p>)}
                  {r.what === 'missed_call_callback' && 'enabled' in r.apology && r.apology.enabled && (
                    <p className="text-xs text-charcoal/60 mt-1">{isAr ? 'رسالة اعتذار واتساب لكل مكالمة فائتة: محجوزة ولا تُرسل حتى يُعتمد التفعيل.' : 'A WhatsApp apology for every missed call: held, never sent until activation is approved.'}</p>)}
                  {EXAMPLES[r.what].length > 0 && <p className="text-xs text-charcoal/50 mt-1" dir={isAr ? 'rtl' : 'ltr'}>{EXAMPLES[r.what].map(([d, t]) => previewLine(r, d, t, isAr, (x) => dayShort(x, isAr))).join(isAr ? '  ؛  ' : '  ·  ')}</p>}
                </div>
                {can && <Button tone="secondary" onClick={() => setEdit(structuredClone(r))}>{isAr ? 'تعديل' : 'Edit'}</Button>}
              </div>
              {edit?.key === r.key && <RuleEditor rule={edit} roles={roles} busy={busy} onChange={setEdit} onCancel={() => setEdit(null)}
                onSave={async () => { const { signal_seen_at: _s, signal_configured: _c, updated_at: _u, id: _i, ...payload } = edit; void _s; void _c; void _u; void _i;
                  if (await save('service_rule_save', payload as unknown as Record<string, unknown>)) setEdit(null); }} />}
            </li>
          ))}
        </ul>
      )}
      {cov.service_rule_versions.length > 0 && (
        <details className="mt-4 text-xs text-charcoal/60">
          <summary className="cursor-pointer">{isAr ? 'آخر النسخ' : 'Recent versions'}</summary>
          <ul className="mt-2 grid gap-1">{cov.service_rule_versions.map((v) => <li key={v.id}>{when(v.saved_at)} · {v.note ?? '—'}</li>)}</ul>
        </details>
      )}
    </Panel>
  );
}

function RuleEditor({ rule, roles, busy, onChange, onCancel, onSave }: {
  rule: ServiceRule & { note?: string }; roles: WorkspaceRole[]; busy: boolean;
  onChange: (r: ServiceRule & { note?: string }) => void; onCancel: () => void; onSave: () => void;
}) {
  const isAr = useIsAr();
  const set = (patch: Partial<ServiceRule & { note?: string }>) => onChange({ ...rule, ...patch });
  const out = rule.outside;
  const setOut = (patch: Partial<OutsideHandling>) => set({ outside: { ...out, ...patch } });
  const sig: ClockSignal = { ...SIGNAL_DEFAULT, ...(rule.clock_signal as Partial<ClockSignal>) };
  const setSig = (patch: Partial<ClockSignal>) => set({ clock_signal: { ...sig, ...patch } });
  const ap: Apology = 'enabled' in rule.apology ? (rule.apology as Apology) : { enabled: false, template_key: 'missed_call_apology', message_ar: '', message_en: '' };
  const problems = ruleProblems(rule, isAr);
  const [numbers, setNumbers] = useState(rule.official_numbers.join(', '));
  useEffect(() => { setNumbers(rule.official_numbers.join(', ')); }, [rule.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const setHours = (i: number, patch: Partial<RuleHours>) => set({ hours: rule.hours.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
  return (
    <div className="mt-3 border-t border-sand/50 pt-3 grid gap-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'}><input className={inputClass} value={rule.label_en} onChange={(e) => set({ label_en: e.target.value })} /></Field>
        <Field label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'}><input className={inputClass} dir="rtl" value={rule.label_ar} onChange={(e) => set({ label_ar: e.target.value })} /></Field>
      </div>
      <p className="text-xs text-charcoal/60">{WHAT_LABEL[rule.what][isAr ? 1 : 0]} · {rule.channel === 'whatsapp' ? (isAr ? 'واتساب الرسمي (ManyChat)' : 'Official WhatsApp (ManyChat)') : (isAr ? 'خط الاتصال الرسمي' : 'Official call line')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={rule.enabled} onChange={(e) => set({ enabled: e.target.checked })} />{isAr ? 'القاعدة مفعّلة' : 'Rule on'}</label>
      <div className="grid gap-2">
        <p className="text-xs font-semibold text-charcoal/70">{isAr ? 'الأيام والساعات' : 'Days and hours'}</p>
        {rule.hours.map((h, i) => (
          <div key={i} className="border border-sand/40 rounded-xl p-2 grid gap-2">
            <DaysPicker days={h.days} label={isAr ? 'الأيام' : 'Days'} onChange={(days) => setHours(i, { days })} />
            <div className="flex flex-wrap items-end gap-2">
              <Field label={isAr ? 'من' : 'From'}><input type="time" className={inputClass} value={h.start} onChange={(e) => setHours(i, { start: e.target.value })} /></Field>
              <Field label={isAr ? 'إلى' : 'To'}><input type="time" className={inputClass} value={h.end === '24:00' ? '00:00' : h.end} onChange={(e) => setHours(i, { end: e.target.value === '00:00' ? '24:00' : e.target.value })} /></Field>
              <Button tone="danger" label={isAr ? 'إزالة' : 'Remove'} onClick={() => set({ hours: rule.hours.filter((_, j) => j !== i) })}><Trash2 size={15} /></Button>
            </div>
          </div>
        ))}
        <div><Button tone="secondary" onClick={() => set({ hours: [...rule.hours, { days: [5, 6], start: '16:00', end: '22:00' }] })}><Plus size={15} />{isAr ? 'نطاق' : 'Range'}</Button></div>
      </div>
      <div className="grid sm:grid-cols-3 gap-3">
        {rule.what !== 'inbound_call_answer' && <Field label={isAr ? 'المهلة (دقيقة)' : 'Within (minutes)'}><input type="number" min={1} max={1440} className={inputClass} value={rule.target_minutes ?? ''} onChange={(e) => set({ target_minutes: e.target.value === '' ? null : Number(e.target.value) })} /></Field>}
        <Field label={isAr ? 'النسبة المستهدفة (٪)' : 'Target (%)'}><input type="number" min={1} max={100} className={inputClass} value={rule.target_pct} onChange={(e) => set({ target_pct: Number(e.target.value) })} /></Field>
        <Field label={isAr ? 'المسؤول' : 'Responsible'}>
          <select className={inputClass} value={rule.responsible} onChange={(e) => set({ responsible: e.target.value })}>
            <option value="on_duty">{isAr ? 'من على رأس الدوام' : 'Whoever is on duty'}</option>
            {roles.filter((r) => r.key).map((r) => <option key={r.id} value={`role:${r.key}`}>{nameOf(isAr, r)}</option>)}
          </select>
        </Field>
      </div>
      {rule.responsible.startsWith('role:') && <p className="text-xs text-charcoal/60">{isAr ? 'أوقات القاعدة — لا جدول الدور — تحدد متى يكون الدور مسؤولاً.' : 'The rule’s hours — not the role’s schedule — decide when the role is responsible.'}</p>}
      {CLOCK_OPTIONS[rule.what].length > 1 && <Field label={isAr ? 'تبدأ المهلة عند' : 'The clock starts when'}>
        <select className={inputClass} value={rule.clock_start} onChange={(e) => set({ clock_start: e.target.value as ServiceRule['clock_start'] })}>
          {CLOCK_OPTIONS[rule.what].map((c) => <option key={c} value={c}>{CLOCK_LABEL[c][isAr ? 1 : 0]}</option>)}
        </select>
      </Field>}
      {rule.what === 'message_reply' && rule.clock_start === 'salesperson_requested' && (
        <fieldset className="border border-sand/40 rounded-xl p-3 grid gap-2">
          <legend className="text-xs font-semibold text-charcoal/70 px-1">{isAr ? 'كيف نعرف أن العميل طلب موظفاً (ManyChat)' : 'How we know the customer asked for a salesperson (ManyChat)'}</legend>
          <div className="grid sm:grid-cols-2 gap-2">
            <Field label={isAr ? 'الإشارة' : 'Signal'}>
              <select className={inputClass} value={sig.kind} onChange={(e) => setSig({ kind: e.target.value as ClockSignal['kind'], event_type: e.target.value === 'tag' ? 'tag_added' : sig.event_type })}>
                <option value="tag">{isAr ? 'وسم يضيفه المسار' : 'A tag the flow adds'}</option>
                <option value="event">{isAr ? 'حدث آخر في ManyChat' : 'Another ManyChat event'}</option>
                <option value="none">{isAr ? 'بدون (أول رسالة)' : 'None (first message)'}</option>
              </select>
            </Field>
            {sig.kind === 'tag' && <Field label={isAr ? 'اسم الوسم أو رقمه' : 'Tag name or ID'}><input className={inputClass} value={sig.value} onChange={(e) => setSig({ value: e.target.value })} placeholder={isAr ? 'مثال: طلب موظف مبيعات' : 'e.g. Sales request'} /></Field>}
            {sig.kind === 'event' && <>
              <Field label={isAr ? 'نوع الحدث' : 'Event type'}><input className={inputClass} dir="ltr" value={sig.event_type} onChange={(e) => setSig({ event_type: e.target.value })} /></Field>
              <Field label={isAr ? 'الحقل (اختياري)' : 'Field (optional)'}><input className={inputClass} dir="ltr" value={sig.field} onChange={(e) => setSig({ field: e.target.value })} /></Field>
              <Field label={isAr ? 'القيمة (اختياري)' : 'Value (optional)'}><input className={inputClass} value={sig.value} onChange={(e) => setSig({ value: e.target.value })} /></Field>
            </>}
            <Field label={isAr ? 'محادثة مع شخص تستمر (ساعة)' : 'A conversation with a person lasts (hours)'}><input type="number" min={1} max={168} className={inputClass} value={sig.human_session_hours} onChange={(e) => setSig({ human_session_hours: Number(e.target.value) })} /></Field>
          </div>
          <p className="text-xs text-charcoal/50">{isAr ? 'رسائل البوت والمسارات لا تُحتسب رداً أبداً. حتى تصل الإشارة تبدأ المهلة من أول رسالة وتُعلَّم في اللوحة.' : 'Bot and flow messages never count as a reply. Until the signal arrives the first message starts the clock, flagged on the board.'}</p>
        </fieldset>
      )}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Field label={isAr ? 'خارج الأوقات' : 'Outside the hours'}>
          <select className={inputClass} value={out.mode} onChange={(e) => setOut({ mode: e.target.value as OutsideHandling['mode'], ...(e.target.value === 'window' ? { not_before: out.not_before ?? '12:00', due_by: out.due_by ?? '13:00' } : {}) })}>
            {OUTSIDE_OPTIONS[rule.what].map((m) => <option key={m} value={m}>{OUTSIDE_LABEL[m][isAr ? 1 : 0]}</option>)}
          </select>
        </Field>
        {out.mode !== 'not_measured' && <Field label={isAr ? 'بعد الافتتاح (دقيقة)' : 'After opening (minutes)'}><input type="number" min={0} max={240} className={inputClass} value={out.after_open_minutes} onChange={(e) => setOut({ after_open_minutes: Number(e.target.value) })} /></Field>}
        {out.mode === 'window' && <>
          <Field label={isAr ? 'ليس قبل' : 'Not before'}><input type="time" className={inputClass} value={out.not_before ?? ''} onChange={(e) => setOut({ not_before: e.target.value })} /></Field>
          <Field label={isAr ? 'تُستحق قبل' : 'Due by'}><input type="time" className={inputClass} value={out.due_by ?? ''} onChange={(e) => setOut({ due_by: e.target.value })} /></Field>
        </>}
      </div>
      {rule.channel === 'call' && <Field label={isAr ? 'الأرقام الرسمية (فارغ = كل خطوط الشركة)' : 'Official numbers (empty = every company line)'}>
        <input className={inputClass} dir="ltr" value={numbers} onChange={(e) => { setNumbers(e.target.value); set({ official_numbers: e.target.value.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean) }); }} />
      </Field>}
      {rule.what === 'missed_call_callback' && (
        <fieldset className="border border-sand/40 rounded-xl p-3 grid gap-2">
          <legend className="text-xs font-semibold text-charcoal/70 px-1">{isAr ? 'رسالة اعتذار واتساب (محجوزة، لا تُرسل)' : 'WhatsApp apology (held, never sent)'}</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ap.enabled} onChange={(e) => set({ apology: { ...ap, enabled: e.target.checked } })} />{isAr ? 'تجهيز اعتذار لكل مكالمة فائتة' : 'Prepare an apology for every missed call'}</label>
          <Field label={isAr ? 'القالب' : 'Template'}><input className={inputClass} dir="ltr" value={ap.template_key} onChange={(e) => set({ apology: { ...ap, template_key: e.target.value } })} /></Field>
          <Field label={isAr ? 'النص بالعربية' : 'Arabic text'}><textarea className={inputClass} dir="rtl" rows={2} value={ap.message_ar} onChange={(e) => set({ apology: { ...ap, message_ar: e.target.value } })} /></Field>
          <Field label={isAr ? 'النص بالإنجليزية' : 'English text'}><textarea className={inputClass} rows={2} value={ap.message_en} onChange={(e) => set({ apology: { ...ap, message_en: e.target.value } })} /></Field>
        </fieldset>
      )}
      {EXAMPLES[rule.what].length > 0 && <p className="text-xs text-charcoal/60" dir={isAr ? 'rtl' : 'ltr'}>{EXAMPLES[rule.what].map(([d, t]) => previewLine(rule, d, t, isAr, (x) => dayShort(x, isAr))).join(isAr ? '  ؛  ' : '  ·  ')}</p>}
      <Field label={isAr ? 'ملاحظة النسخة' : 'Version note'}><input className={inputClass} value={rule.note ?? ''} onChange={(e) => set({ note: e.target.value })} /></Field>
      {problems.length > 0 && <p role="alert" className="text-xs text-red-700">{problems.join(' ')}</p>}
      <div className="flex gap-2 justify-end">
        <Button tone="secondary" onClick={onCancel}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
        <Button disabled={busy || problems.length > 0} onClick={onSave}><Save size={15} />{isAr ? 'حفظ القاعدة' : 'Save rule'}</Button>
      </div>
    </div>
  );
}
