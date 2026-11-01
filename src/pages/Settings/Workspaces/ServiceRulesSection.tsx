/**
 * Service rules (docs/level-zero.md, "Service rules" and "Duty roster"): the
 * official-channel standards — inbound calls answered by a person, missed
 * calls called back, WhatsApp answered by a person, new leads from ads called.
 * Each rule's duty (who is responsible), hours, target, clock start,
 * outside-hours handling, (missed calls) the held apology and (new leads)
 * which leads count as ad leads are edited here and saved one rule at a time through app_coverage_save('service_rule_save'):
 * validated, versioned and audited. Deadlines, routing and the Level Zero
 * board read them; nothing is sent.
 */
import { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import type { Apology, CoverageAction, CoverageConfig, LeadMarkers, OutsideHandling, RuleHours, ServiceRule, WorkspaceRole } from '@/lib/access/types';
import {
  AD_SOURCES, CLOCK_LABEL, CLOCK_OPTIONS, DONE_LABEL, OUTSIDE_LABEL, OUTSIDE_OPTIONS, RESPONSIBLE_DUTIES, WHAT_LABEL, describeRule, leadMarkers, markersLabel, previewLine,
  ruleDuty, ruleLabel, ruleProblems,
} from '@/lib/levelZero/serviceRules';
import { dutyLabel } from '@/lib/levelZero/duties';
import { dayShort } from '@/lib/levelZero/schedules';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr } from './ui';
import { DaysPicker, DutyChips } from './SchedulePanels';

type Save = (action: CoverageAction, payload: Record<string, unknown>) => Promise<boolean>;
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
                  {r.what === 'missed_call_callback' && 'enabled' in r.apology && r.apology.enabled && (
                    <p className="text-xs text-charcoal/60 mt-1">{isAr ? 'رسالة اعتذار واتساب لكل مكالمة فائتة: محجوزة ولا تُرسل حتى يُعتمد التفعيل.' : 'A WhatsApp apology for every missed call: held, never sent until activation is approved.'}</p>)}
                  {EXAMPLES[r.what].length > 0 && <p className="text-xs text-charcoal/50 mt-1" dir={isAr ? 'rtl' : 'ltr'}>{EXAMPLES[r.what].map(([d, t]) => previewLine(r, d, t, isAr, (x) => dayShort(x, isAr))).join(isAr ? '  ؛  ' : '  ·  ')}</p>}
                </div>
                {can && <Button tone="secondary" onClick={() => setEdit(structuredClone(r))}>{isAr ? 'تعديل' : 'Edit'}</Button>}
              </div>
              {edit?.key === r.key && <RuleEditor rule={edit} busy={busy} onChange={setEdit} onCancel={() => setEdit(null)}
                onSave={async () => { const { updated_at: _u, id: _i, duty: _d, ...payload } = edit; void _u; void _i; void _d;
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

/** Rule 4: what makes a new lead an ad lead (the rest are not measured). */
function MarkersEditor({ value, onChange }: { value: LeadMarkers; onChange: (v: LeadMarkers) => void }) {
  const isAr = useIsAr();
  return (
    <fieldset className="border border-sand/40 rounded-xl p-3 grid gap-3 min-w-0">
      <legend className="text-xs font-semibold text-charcoal/70 px-1">{isAr ? 'أي العملاء الجدد يُقاسون: عملاء الإعلانات' : 'Which new leads are measured: ad leads'}</legend>
      <p className="text-xs text-charcoal/60">{isAr ? 'بقية العملاء الجدد يحصلون على مكالمتهم الأولى كالمعتاد لكنها لا تُحتسب في هذا المعيار (تظهر في اللوحة «غير مقيسة»).'
        : 'Other new leads still get their first call but are not counted in this standard (the board shows them as “not measured”).'}</p>
      <div className="grid gap-1.5">
        <div className="flex flex-wrap gap-3 text-sm">{AD_SOURCES.map(([k, en, ar]) => (
          <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={value.ad_sources.includes(k)}
            onChange={(e) => onChange({ ...value, ad_sources: e.target.checked ? [...value.ad_sources, k].sort() : value.ad_sources.filter((x) => x !== k) })} />{isAr ? ar : en}</label>))}</div>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={value.ad_fields} onChange={(e) => onChange({ ...value, ad_fields: e.target.checked })} />
          {isAr ? 'العميل يحمل بيانات إعلان (رقم الإعلان أو النموذج أو الحملة)' : 'The client carries ad data (ad, form or campaign ID)'}</label>
      </div>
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
      <p className="text-xs text-charcoal/60">{WHAT_LABEL[rule.what][isAr ? 1 : 0]} · {rule.channel === 'whatsapp' ? (isAr ? 'واتساب الرسمي' : 'Official WhatsApp') : (isAr ? 'خط الاتصال الرسمي' : 'Official call line')}</p>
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
