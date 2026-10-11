/**
 * Service rules (docs/level-zero.md, "Service rules" and "Duty roster"): the
 * official-channel standards — inbound calls answered by a person, missed
 * calls called back, the official WhatsApp answered by a person, new leads
 * (ads and broadcast replies) called. Each rule's duty (who is responsible),
 * hours, target, clock start, outside-hours handling, (missed calls) the held
 * apology and (new leads) the ad / broadcast markers are edited here and saved
 * one rule at a time through alk_coverage_save('service_rule_save'):
 * validated, versioned and audited. Deadlines, routing and the Level Zero
 * board read them; nothing is sent.
 */
import { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import type { Apology, ClockSignal, CoverageAction, CoverageConfig, LeadMarker, LeadMarkers, OutsideHandling, RuleHours, ServiceRule, WorkspaceRole } from '@/lib/access/types';
import {
  AD_SOURCES, CLOCK_LABEL, CLOCK_OPTIONS, DONE_LABEL, OUTSIDE_LABEL, OUTSIDE_OPTIONS, RESPONSIBLE_DUTIES, WHAT_LABEL, describeRule, leadMarkers, markersLabel, previewLine,
  ruleDuty, ruleLabel, ruleProblems, signalConfigured,
} from '@/lib/levelZero/serviceRules';
import { dutyLabel } from '@/lib/levelZero/duties';
import { dayShort } from '@/lib/levelZero/schedules';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr } from './ui';
import { DaysPicker, DutyChips } from './SchedulePanels';

type Save = (action: CoverageAction, payload: Record<string, unknown>) => Promise<boolean>;
const SIGNAL_DEFAULT: ClockSignal = { kind: 'tag', value: '', event_type: 'tag_added', field: '', human_session_hours: 24 };
// The owner's examples, shown under each rule (arrival weekday 0 = Sunday, time).
const EXAMPLES: Record<ServiceRule['what'], Array<[number, string]>> = {
  message_reply: [[0, '21:30'], [5, '10:00'], [6, '22:00']],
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
                  <p className="text-xs text-charcoal/70 mt-1 flex flex-wrap items-center gap-1.5">{isAr ? 'المهمة:' : 'Duty:'} <DutyChips duties={[ruleDuty(r)]} size="sm" /></p>
                  <p className="text-xs text-charcoal/70 mt-1 leading-relaxed">{describeRule(r, roleName, isAr)}</p>
                  {r.what === 'new_lead_first_call' && <p className="text-xs text-charcoal/70 mt-1 leading-relaxed">{markersLabel(leadMarkers(r), isAr)}</p>}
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
              {edit?.key === r.key && <RuleEditor rule={edit} busy={busy} onChange={setEdit} onCancel={() => setEdit(null)}
                onSave={async () => { const { signal_seen_at: _s, signal_configured: _c, updated_at: _u, id: _i, duty: _d, ...payload } = edit; void _s; void _c; void _u; void _i; void _d;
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

const MARKER_BLANK: LeadMarker = { kind: 'tag', value: '', event_type: 'tag_added', field: '' };

/** Rule 4: what makes a new lead an ad lead or a broadcast reply (the rest are not measured). */
function MarkersEditor({ value, onChange }: { value: LeadMarkers; onChange: (v: LeadMarkers) => void }) {
  const isAr = useIsAr();
  const list = (which: 'ad' | 'broadcast') => (
    <div className="grid gap-2">
      {value[which].map((m, i) => {
        const setM = (patch: Partial<LeadMarker>) => onChange({ ...value, [which]: value[which].map((x, j) => (j === i ? { ...x, ...patch } : x)) });
        return (
          <div key={i} className="grid sm:grid-cols-[9rem_1fr_1fr_auto] gap-2 items-end border border-sand/40 rounded-lg p-2">
            <Field label={isAr ? 'النوع' : 'Kind'}>
              <select className={inputClass} value={m.kind} onChange={(e) => setM({ kind: e.target.value as LeadMarker['kind'], event_type: e.target.value === 'tag' ? 'tag_added' : '' })}>
                <option value="tag">{isAr ? 'وسم ManyChat' : 'ManyChat tag'}</option>
                <option value="field">{isAr ? 'حقل مخصص' : 'Custom field'}</option>
                <option value="event">{isAr ? 'حدث ManyChat' : 'ManyChat event'}</option>
              </select>
            </Field>
            {m.kind === 'event' && <Field label={isAr ? 'نوع الحدث' : 'Event type'}><input className={inputClass} dir="ltr" value={m.event_type} onChange={(e) => setM({ event_type: e.target.value })} /></Field>}
            {m.kind !== 'tag' && <Field label={isAr ? 'الحقل' : 'Field'}><input className={inputClass} value={m.field} onChange={(e) => setM({ field: e.target.value })} /></Field>}
            <Field label={m.kind === 'tag' ? (isAr ? 'اسم الوسم أو رقمه' : 'Tag name or ID') : (isAr ? 'القيمة (فارغ = أي قيمة)' : 'Value (empty = any)')}>
              <input className={inputClass} value={m.value} onChange={(e) => setM({ value: e.target.value })} /></Field>
            <Button tone="danger" label={isAr ? 'إزالة' : 'Remove'} onClick={() => onChange({ ...value, [which]: value[which].filter((_, j) => j !== i) })}><Trash2 size={15} /></Button>
          </div>
        );
      })}
      <div><Button tone="secondary" onClick={() => onChange({ ...value, [which]: [...value[which], { ...MARKER_BLANK }] })}><Plus size={15} />{isAr ? 'علامة' : 'Marker'}</Button></div>
    </div>
  );
  return (
    <fieldset className="border border-sand/40 rounded-xl p-3 grid gap-3 min-w-0">
      <legend className="text-xs font-semibold text-charcoal/70 px-1">{isAr ? 'أي العملاء الجدد يُقاسون: الإعلانات وردود البث' : 'Which new leads are measured: ads and broadcast replies'}</legend>
      <p className="text-xs text-charcoal/60">{isAr ? 'بقية العملاء الجدد يحصلون على مكالمتهم الأولى كالمعتاد لكنها لا تُحتسب في هذا المعيار (تظهر في اللوحة «غير مقيسة»). العلامات تُقرأ من ManyChat: وسم يُضاف (اسمه أو رقمه)، حقل مخصص على العميل، أو حدث آخر.'
        : 'Other new leads still get their first call but are not counted in this standard (the board shows them as “not measured”). Markers are read from ManyChat: a tag added (name or ID), a custom field on the contact, or another event.'}</p>
      <div className="grid gap-1.5">
        <span className="text-xs font-semibold text-charcoal/70">{isAr ? 'عملاء الإعلانات' : 'Ad leads'}</span>
        <div className="flex flex-wrap gap-3 text-sm">{AD_SOURCES.map(([k, en, ar]) => (
          <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={value.ad_sources.includes(k)}
            onChange={(e) => onChange({ ...value, ad_sources: e.target.checked ? [...value.ad_sources, k].sort() : value.ad_sources.filter((x) => x !== k) })} />{isAr ? ar : en}</label>))}</div>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={value.ad_fields} onChange={(e) => onChange({ ...value, ad_fields: e.target.checked })} />
          {isAr ? 'العميل يحمل بيانات إعلان (رقم الإعلان أو النموذج أو الحملة)' : 'The client carries ad data (ad, form or campaign ID)'}</label>
        {list('ad')}
      </div>
      <div className="grid gap-1.5">
        <span className="text-xs font-semibold text-charcoal/70">{isAr ? 'ردود البث' : 'Broadcast replies'}</span>
        {!value.broadcast.length && <p className="text-xs text-amber-800">{isAr ? 'لم تُضبط بعد: أضف الوسم أو الحقل الذي يضعه ManyChat عند الرد على البث.' : 'Not set yet: add the tag or field ManyChat sets when a customer replies to a broadcast.'}</p>}
        {list('broadcast')}
      </div>
      <Field label={isAr ? 'العلامة تُحتسب خلال (ساعة) من الرسالة' : 'A marker counts within (hours) of the message'}>
        <input type="number" min={1} max={168} className={`${inputClass} max-w-[8rem]`} value={value.window_hours} onChange={(e) => onChange({ ...value, window_hours: Number(e.target.value) })} />
      </Field>
    </fieldset>
  );
}

function RuleEditor({ rule, busy, onChange, onCancel, onSave }: {
  rule: ServiceRule & { note?: string }; busy: boolean;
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
        <Field label={isAr ? 'المسؤول: من يتولى المهمة' : 'Responsible: whoever holds the duty'}>
          <select className={inputClass} value={ruleDuty(rule)} onChange={(e) => set({ responsible: `duty:${e.target.value}` })}>
            {RESPONSIBLE_DUTIES.map((d) => <option key={d} value={d}>{dutyLabel(d, isAr)}</option>)}
          </select>
        </Field>
      </div>
      <p className="text-xs text-charcoal/60">{isAr ? 'العمل يذهب لمالك العميل إن كان يتولى المهمة في ذلك الوقت، وإلا لمن يتولاها وعمله المفتوح أقل. التأخير يُحتسب على من يتولاها وقت انتهاء المهلة.'
        : 'Work goes to the client’s owner when they hold the duty at that moment, else to the holder with the least open work. A miss counts against whoever held the duty when the deadline passed.'}
        {!rule.responsible.startsWith('duty:') && <span className="text-amber-800">{isAr ? ' (القاعدة محفوظة بقيمة قديمة؛ اختر المهمة واحفظ.)' : ' (Saved with an older value; choose the duty and save.)'}</span>}</p>
      {rule.what === 'new_lead_first_call' && <MarkersEditor value={leadMarkers(rule)} onChange={(lead_markers) => set({ lead_markers })} />}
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
              <select className={inputClass} value={sig.kind} onChange={(e) => setSig({ kind: e.target.value as ClockSignal['kind'], event_type: e.target.value === 'tag' ? 'tag_added' : e.target.value === 'mapped' ? '' : sig.event_type })}>
                <option value="mapped">{isAr ? 'أي طلب مبيعات مربوط في «ManyChat»' : 'Any sales request mapped in “ManyChat”'}</option>
                <option value="tag">{isAr ? 'وسم يضيفه المسار' : 'A tag the flow adds'}</option>
                <option value="event">{isAr ? 'حدث آخر في ManyChat' : 'Another ManyChat event'}</option>
                <option value="none">{isAr ? 'بدون (أول رسالة)' : 'None (first message)'}</option>
              </select>
            </Field>
            {sig.kind === 'mapped' && <p className="text-xs text-charcoal/60 self-end">{isAr ? 'كل وسم أو حقل معناه «طلب موظف مبيعات» في تبويب ManyChat.' : 'Every tag or field whose meaning is “Asked for a salesperson” in the ManyChat tab.'}</p>}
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
