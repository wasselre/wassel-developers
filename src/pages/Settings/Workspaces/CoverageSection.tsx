/**
 * Coverage — who holds which duty when (Level Zero, the duty roster). Right
 * now and the week come from the schedules (role blocks with duties in Roles,
 * people's overrides in Members); then the service rules (each points to a
 * duty), holidays and closures, absences with a cover, escalation and
 * quality. Writes go through app_coverage_save; see docs/level-zero.md.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarOff, Save, Trash2, UserX } from 'lucide-react';
import { loadCoverage, saveCoverage } from '@/lib/access/client';
import { scopeRank } from '@/lib/access/types';
import type { Absence, Closure, CoverageAction, CoverageConfig, CoverageKind, EscalationMode, OpsSettings, QualitySettings, RealtimeFor } from '@/lib/access/types';
import { endTimeOut, isoToZoned, timeIn, zonedToIso } from '@/lib/access/zonedTime';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';
import { RightNowPanel, RosterGrid } from './DutyRoster';
import ServiceRulesPanel from './ServiceRulesSection';
import { daysLabel } from '@/lib/levelZero/schedules';
import { WsDate, WsDateTime, WsSelect, WsTime, settingsFailureMessage } from './WorkspaceStandard';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';

const DAYS: Array<[string, string]> = [['Sun', 'الأحد'], ['Mon', 'الإثنين'], ['Tue', 'الثلاثاء'], ['Wed', 'الأربعاء'], ['Thu', 'الخميس'], ['Fri', 'الجمعة'], ['Sat', 'السبت']];
const KINDS: Record<CoverageKind, [string, string]> = { customer_service: ['Customer service', 'خدمة العملاء'], sales: ['Sales', 'المبيعات'] };
const kindLabel = (isAr: boolean, k: CoverageKind | null) => (k ? KINDS[k][isAr ? 1 : 0] : (isAr ? 'الكل' : 'Everyone'));

export default function CoverageSection({ config }: SectionProps) {
  const isAr = useIsAr();
  const ws = config.workspace.id;
  const canSettings = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  const canCapacity = scopeRank(config.my_permissions['workspace.capacity.manage']) > 0;
  const [cov, setCov] = useState<CoverageConfig | null>(null);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState<{ kind: 'load' | 'save'; attempt: number } | null>(null);
  const [reload, setReload] = useState(0);
  const fail = useCallback((e: unknown, kind: 'load' | 'save') => {
    setError(settingsFailureMessage(e, isAr, kind));
    setFailure((f) => ({ kind, attempt: (f?.attempt ?? 0) + 1 }));
  }, [isAr]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setCov(null); setError('');
    loadCoverage(ws).then((c) => { if (live) { setCov(c); setFailure(null); } }).catch((e) => { if (live) fail(e, 'load'); });
    return () => { live = false; };
  }, [ws, reload, fail]);

  const save = useCallback(async (action: CoverageAction, payload: Record<string, unknown>) => {
    setBusy(true); setError(''); setNotice('');
    try { setCov(await saveCoverage(ws, action, payload)); setNotice(isAr ? 'تم الحفظ.' : 'Saved.'); return true; }
    catch (e) { fail(e, 'save'); return false; }
    finally { setBusy(false); }
  }, [ws, isAr, fail]);

  const people = useMemo(() => config.members.filter((m) => m.status === 'active' && m.role_ids.length), [config.members]);
  const person = (id: string | null) => nameOf(isAr, people.find((p) => p.user_id === id)) || (isAr ? 'شخص' : 'Someone');

  return (
    <>
      <p className="text-lg text-(--standard-earth) mb-4">{isAr
        ? 'جدول المناوبات (نطاقات كل دور ومهامها في قسم الأدوار (الأدوار والصلاحيات)، واستثناءات كل شخص في قسم الأعضاء (الأعضاء والفرق)) يحدد من يتولى كل مهمة ومتى؛ قواعد الخدمة تحدد المهل والمعايير وكل قاعدة تشير إلى مهمة. لا ساعات ثابتة في البرنامج.'
        : 'The duty roster (each role’s blocks and duties under Roles and permissions, each person’s overrides under Members and teams) says who holds which duty when; the service rules set deadlines and standards, each pointing to a duty. No hours are fixed in the code.'}</p>
      {error && failure && (
        <div className="mb-4">
          {failure.kind === 'load' && !cov
            ? <FailureBanner placement="in-place" message={error} attempt={failure.attempt} onRetry={() => setReload((n) => n + 1)}
                retryLabel={isAr ? 'إعادة المحاولة' : 'Try again'} />
            : <FailureBanner message={error} attempt={failure.attempt} onClose={() => { setError(''); setFailure(null); }}
                closeLabel={isAr ? 'إغلاق' : 'Close'} />}
        </div>
      )}
      {notice && !error && <p role="status" className="text-sm text-(--standard-success) mb-4">{notice}</p>}
      {!cov ? (failure?.kind === 'load' ? null : <p role="status" className="text-sm text-(--standard-earth)">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p>) : (
        <>
          <RightNowPanel cov={cov} people={config.members} />
          <RosterGrid cov={cov} people={config.members} />
          <ServiceRulesPanel cov={cov} roles={config.roles} can={canSettings} busy={busy} save={save} />
          <ClosuresPanel cov={cov} can={canCapacity} busy={busy} save={save} />
          <AbsencesPanel cov={cov} people={people} person={person} can={canCapacity} busy={busy} save={save} />
          <TargetsPanel cov={cov} roles={config.roles} people={people} can={canSettings} busy={busy} save={save} />
          <QualityPanel cov={cov} roles={config.roles} can={canSettings} busy={busy} save={save} />
          {cov.legacy_shifts.length > 0 && <details className="text-sm text-(--standard-earth) mb-5">
            <summary className="cursor-pointer">{isAr ? 'الورديات السابقة (للاطلاع؛ استُبدلت بجداول العمل)' : 'Earlier shifts (history; replaced by working schedules)'}</summary>
            <ul className="mt-2 grid gap-1">{cov.legacy_shifts.map((s) => <li key={s.id}>{nameOf(isAr, s)} · {kindLabel(isAr, s.coverage)} · {daysLabel(s.days, isAr)} <span dir="ltr">{timeIn(s.start_time)}–{timeIn(s.end_time) === '00:00' ? '24:00' : timeIn(s.end_time)}</span> · {s.members.length} {isAr ? 'أشخاص' : 'people'}</li>)}</ul>
          </details>}
        </>
      )}
    </>
  );
}

type Save = (action: CoverageAction, payload: Record<string, unknown>) => Promise<boolean>;
type People = SectionProps['config']['members'];

function ClosuresPanel({ cov, can, busy, save }: { cov: CoverageConfig; can: boolean; busy: boolean; save: Save }) {
  const isAr = useIsAr();
  const [edit, setEdit] = useState<Closure | null>(null);
  const today = isoToZoned(new Date().toISOString(), cov.settings.timezone).slice(0, 10);
  const blank: Closure = { kind: 'holiday', label: '', starts_on: today, ends_on: today, coverage: null, from_time: null, to_time: null };
  return (
    <Panel title={isAr ? 'الإجازات والإغلاقات' : 'Holidays and closures'} hint={isAr ? 'تزيل الوقت من جداول العمل وأوقات قواعد الخدمة. اترك الوقت فارغاً لإغلاق اليوم كاملاً.' : 'Remove time from working schedules and service-rule hours. Leave the times empty to close the whole day.'}
      actions={can ? <Button tone="secondary" onClick={() => setEdit(blank)}><CalendarOff size={15} />{isAr ? 'إضافة' : 'Add'}</Button> : undefined}>
      {!cov.closures.length ? <Empty>{isAr ? 'لا توجد إجازات قادمة.' : 'No upcoming closures.'}</Empty> : (
        <ul className="divide-y divide-sand/40 text-sm">
          {cov.closures.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 py-2">
              <span><b>{c.label}</b> · <span dir="ltr">{c.starts_on}{c.ends_on !== c.starts_on ? ` → ${c.ends_on}` : ''}</span>{c.from_time ? <span dir="ltr"> · {timeIn(c.from_time)}–{timeIn(c.to_time)}</span> : ''} · <span className="text-(--standard-earth)">{kindLabel(isAr, c.coverage)}</span></span>
              {can && <span className="flex gap-2"><Button tone="secondary" onClick={() => setEdit({ ...c, from_time: c.from_time ? timeIn(c.from_time) : null, to_time: c.to_time ? timeIn(c.to_time) : null })}>{isAr ? 'تعديل' : 'Edit'}</Button>
                <Button tone="danger" label={isAr ? 'حذف' : 'Delete'} disabled={busy} onClick={() => void save('closure_delete', { id: c.id })}><Trash2 size={15} /></Button></span>}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <div className="mt-4 border-t border-sand/50 pt-4 grid sm:grid-cols-3 gap-3">
          <Field label={isAr ? 'الوصف' : 'Label'}><input className={inputClass} value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} /></Field>
          <WsSelect label={isAr ? 'النوع' : 'Kind'} value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as Closure['kind'] })}>
            <option value="holiday">{isAr ? 'إجازة رسمية' : 'Holiday'}</option><option value="closure">{isAr ? 'إغلاق استثنائي' : 'Exceptional closure'}</option></WsSelect>
          <WsSelect label={isAr ? 'يشمل' : 'Applies to'} value={edit.coverage ?? ''} onChange={(e) => setEdit({ ...edit, coverage: (e.target.value || null) as CoverageKind | null })}>
            <option value="">{kindLabel(isAr, null)}</option>{(Object.keys(KINDS) as CoverageKind[]).map((k) => <option key={k} value={k}>{kindLabel(isAr, k)}</option>)}</WsSelect>
          <WsDate label={isAr ? 'من تاريخ' : 'From date'} value={edit.starts_on} onChange={(e) => setEdit({ ...edit, starts_on: e.target.value })}  />
          <WsDate label={isAr ? 'إلى تاريخ' : 'To date'} value={edit.ends_on} onChange={(e) => setEdit({ ...edit, ends_on: e.target.value })}  />
          <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <WsTime label={isAr ? 'من الساعة' : 'From time'} value={edit.from_time ?? ''} onChange={(e) => setEdit({ ...edit, from_time: e.target.value || null })}  clearable />
            <WsTime label={isAr ? 'إلى الساعة' : 'To time'} value={edit.to_time ?? ''} onChange={(e) => setEdit({ ...edit, to_time: e.target.value || null })}  clearable />
          </div>
          <div className="sm:col-span-3 flex justify-end gap-2">
            <Button tone="secondary" onClick={() => setEdit(null)}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
            <Button disabled={busy || !edit.label.trim()} onClick={() => void save('closure_save', { ...edit, to_time: edit.to_time ? endTimeOut(edit.to_time) : null }).then((ok) => ok && setEdit(null))}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

function AbsencesPanel({ cov, people, person, can, busy, save }: { cov: CoverageConfig; people: People; person: (id: string | null) => string; can: boolean; busy: boolean; save: Save }) {
  const isAr = useIsAr();
  const tz = cov.settings.timezone;
  const [edit, setEdit] = useState<(Omit<Absence, 'starts_at' | 'ends_at'> & { from: string; to: string }) | null>(null);
  const fmt = (iso: string) => isoToZoned(iso, tz).replace('T', ' ');
  const submit = async () => {
    if (!edit) return;
    const starts_at = zonedToIso(edit.from, tz), ends_at = zonedToIso(edit.to, tz);
    if (!starts_at || !ends_at) return;
    if (await save('absence_save', { id: edit.id, user_id: edit.user_id, cover_user_id: edit.cover_user_id, note: edit.note, starts_at, ends_at })) setEdit(null);
  };
  return (
    <Panel title={isAr ? 'الغياب والتغطية المؤقتة' : 'Absences and cover'} hint={isAr ? 'وقت الغائب في جدوله ينتقل لمن يغطيه، ويبقى العملاء باسم مسؤولهم.' : 'The absent person’s duty time goes to their cover; clients keep their owner.'}
      actions={can ? <Button tone="secondary" disabled={!people.length} onClick={() => setEdit({ user_id: people[0]!.user_id, cover_user_id: null, note: null, from: isoToZoned(new Date().toISOString(), tz).slice(0, 11) + '00:00', to: isoToZoned(new Date(Date.now() + 86400_000).toISOString(), tz).slice(0, 11) + '00:00' })}><UserX size={15} />{isAr ? 'تسجيل غياب' : 'Add absence'}</Button> : undefined}>
      {!cov.absences.length ? <Empty>{isAr ? 'لا يوجد غياب مسجل.' : 'No absences recorded.'}</Empty> : (
        <ul className="divide-y divide-sand/40 text-sm">
          {cov.absences.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 py-2">
              <span><b>{person(a.user_id)}</b> · <span dir="ltr">{fmt(a.starts_at)} → {fmt(a.ends_at)}</span> · {a.cover_user_id ? `${isAr ? 'يغطيه' : 'cover'}: ${person(a.cover_user_id)}` : <span className="text-(--standard-earth)">{isAr ? 'بدون تغطية' : 'no cover'}</span>}{a.note ? <span className="text-(--standard-earth)"> · {a.note}</span> : ''}</span>
              {can && <span className="flex gap-2"><Button tone="secondary" onClick={() => setEdit({ id: a.id, user_id: a.user_id, cover_user_id: a.cover_user_id, note: a.note, from: isoToZoned(a.starts_at, tz), to: isoToZoned(a.ends_at, tz) })}>{isAr ? 'تعديل' : 'Edit'}</Button>
                <Button tone="danger" label={isAr ? 'حذف' : 'Delete'} disabled={busy} onClick={() => void save('absence_delete', { id: a.id })}><Trash2 size={15} /></Button></span>}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <div className="mt-4 border-t border-sand/50 pt-4 grid sm:grid-cols-2 gap-3">
          <WsSelect label={isAr ? 'الغائب' : 'Absent person'} value={edit.user_id} onChange={(e) => setEdit({ ...edit, user_id: e.target.value })}>{people.map((p) => <option key={p.user_id} value={p.user_id}>{nameOf(isAr, p)}</option>)}</WsSelect>
          <WsSelect label={isAr ? 'يغطيه' : 'Covered by'} value={edit.cover_user_id ?? ''} onChange={(e) => setEdit({ ...edit, cover_user_id: e.target.value || null })}>
            <option value="">{isAr ? 'بدون تغطية' : 'Nobody'}</option>{people.filter((p) => p.user_id !== edit.user_id).map((p) => <option key={p.user_id} value={p.user_id}>{nameOf(isAr, p)}</option>)}</WsSelect>
          <WsDateTime label={isAr ? `من (${tz})` : `From (${tz})`} value={edit.from} onChange={(e) => setEdit({ ...edit, from: e.target.value })}  />
          <WsDateTime label={isAr ? `إلى (${tz})` : `To (${tz})`} value={edit.to} onChange={(e) => setEdit({ ...edit, to: e.target.value })}  />
          <Field label={isAr ? 'ملاحظة' : 'Note'}><input className={inputClass} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value || null })} /></Field>
          <div className="flex items-end justify-end gap-2">
            <Button tone="secondary" onClick={() => setEdit(null)}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
            <Button disabled={busy || !edit.from || !edit.to} onClick={() => void submit()}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

const TARGETS: Array<[keyof Omit<OpsSettings['targets'], 'call_answer_coverages'>, string, string, number, number]> = [
  ['message_response_minutes', 'Reply to messages within (minutes)', 'الرد على الرسائل خلال (دقيقة)', 1, 240],
  ['first_call_minutes', 'First call to a new lead within (minutes)', 'أول اتصال بالعميل الجديد خلال (دقيقة)', 1, 240],
  ['missed_call_callback_minutes', 'Call back a missed call within (minutes)', 'معاودة الاتصال الفائت خلال (دقيقة)', 1, 240],
  ['inbound_answer_rate_pct', 'Inbound call answer-rate target (%)', 'نسبة الرد المستهدفة على المكالمات (٪)', 1, 100],
  ['backlog_due_after_opening_minutes', 'Overnight messages due after opening (minutes)', 'رسائل خارج الدوام تُستحق بعد الافتتاح بـ (دقيقة)', 0, 240],
];
const REALTIME: Array<[RealtimeFor, string, string]> = [['new_lead', 'New leads', 'العملاء الجدد'], ['active_customer', 'Active customers', 'العملاء النشطون'], ['all', 'Everything', 'الكل']];

function TargetsPanel({ cov, roles, people, can, busy, save }: { cov: CoverageConfig; roles: SectionProps['config']['roles']; people: People; can: boolean; busy: boolean; save: Save }) {
  const isAr = useIsAr();
  const [s, setS] = useState<OpsSettings>(cov.settings);
  useEffect(() => setS(cov.settings), [cov.settings]);
  const num = (v: string) => (v === '' ? 0 : Number(v));
  const { invalid: _ignored, ...payload } = s;
  return (
    <Panel title={isAr ? 'التصعيد والرد خارج الدوام' : 'Escalation and outside-hours reply'}
      hint={isAr ? 'تُستخدم في المهل والتقارير. رسالة "خارج الدوام" تُعدّ هنا، وإرسالها للعملاء يبقى متوقفاً حتى يُعتمد التفعيل.' : 'Used for deadlines and reports. The outside-hours reply is configured here; sending it to customers stays off until activation is approved.'}
      actions={can ? <Button disabled={busy} onClick={() => void save('ops_settings_save', payload)}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button> : undefined}>
      {s.invalid && <p role="alert" className="text-sm text-(--standard-earth) bg-(--standard-cream) rounded-lg px-3 py-2 mb-3">{isAr ? 'الإعدادات المحفوظة لم تعد صالحة، وتظهر القيم الافتراضية: ' : 'Saved settings are no longer valid; defaults are shown: '}{s.invalid}</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <Field label={isAr ? 'المنطقة الزمنية' : 'Timezone'}><input className={inputClass} dir="ltr" disabled={!can} value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} /></Field>
      </div>
      <details className="mt-4 border border-sand/40 rounded-xl px-3 py-2">
        <summary className="text-sm font-bold text-(--standard-earth) cursor-pointer">{isAr ? 'الأهداف السابقة — تُطبَّق فقط عند إيقاف قاعدة الخدمة المقابلة' : 'Earlier targets — used only when the matching service rule is switched off'}</summary>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
          {TARGETS.map(([k, en, ar, min, max]) => (
            <Field key={k} label={isAr ? ar : en}><input type="number" min={min} max={max} className={inputClass} disabled={!can} value={s.targets[k]} onChange={(e) => setS({ ...s, targets: { ...s.targets, [k]: num(e.target.value) } })} /></Field>
          ))}
          <Field label={isAr ? 'معاودة مكالمات خارج الدوام بعد الافتتاح بـ (دقيقة)' : 'Call back outside-hours calls after opening (minutes)'}><input type="number" min={0} max={240} className={inputClass} disabled={!can} value={s.outside_hours.call_callback_after_opening_minutes} onChange={(e) => setS({ ...s, outside_hours: { ...s.outside_hours, call_callback_after_opening_minutes: num(e.target.value) } })} /></Field>
        </div>
        <fieldset className="mt-3 flex flex-wrap gap-4 text-sm" disabled={!can}>
          <legend className="text-sm font-bold text-(--standard-earth) mb-1">{isAr ? 'لوحة المكالمات: نسبة الرد خلال تغطية' : 'Calls dashboard: answer rate during'}</legend>
          {(Object.keys(KINDS) as CoverageKind[]).map((k) => {
            const on = s.targets.call_answer_coverages.includes(k);
            return <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={() => setS({ ...s, targets: { ...s.targets, call_answer_coverages: on ? s.targets.call_answer_coverages.filter((x) => x !== k) : [...s.targets.call_answer_coverages, k] } })} />{kindLabel(isAr, k)}</label>;
          })}
        </fieldset>
      </details>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        <Field label={isAr ? 'تنبيه المناوب قبل المهلة (دقيقة)' : 'Warn the person on duty before the deadline (minutes)'}><input type="number" min={0} max={60} className={inputClass} disabled={!can} value={s.escalation.warn_backup_before_minutes} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, warn_backup_before_minutes: num(e.target.value) } })} /></Field>
        <WsSelect label={isAr ? 'دور المشرف' : 'Supervisor role'} disabled={!can} value={s.escalation.supervisor_role} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, supervisor_role: e.target.value } })}>
          {roles.filter((r) => r.key).map((r) => <option key={r.id} value={r.key!}>{nameOf(isAr, r)}</option>)}</WsSelect>
        <WsSelect label={isAr ? 'المشرف (يتقدم على الدور وقائد الفريق)' : 'Supervisor (overrides role and team leader)'} disabled={!can} value={s.escalation.supervisor_user_id ?? ''} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, supervisor_user_id: e.target.value || undefined } })}>
          <option value="">{isAr ? 'قائد الفريق ثم الدور' : 'Team leader, then role'}</option>{people.map((p) => <option key={p.user_id} value={p.user_id}>{nameOf(isAr, p)}</option>)}</WsSelect>
        <Field label={isAr ? 'ملخص بقية التأخيرات كل (دقيقة)' : 'Digest other late items every (minutes)'}><input type="number" min={15} max={1440} className={inputClass} disabled={!can} value={s.escalation.digest_every_minutes} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, digest_every_minutes: num(e.target.value) } })} /></Field>
      </div>
      <div className="grid sm:grid-cols-2 gap-3 mt-4">
        <WsSelect label={isAr ? 'إشعارات التصعيد' : 'Escalation notifications'} disabled={!can} value={s.escalation.mode ?? 'log_only'} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, mode: e.target.value as EscalationMode } })}>
            <option value="log_only">{isAr ? 'تسجيل فقط — أسبوع القياس (تُسجَّل ولا يُنبَّه أحد)' : 'Log only — baseline week (recorded, nobody is notified)'}</option>
            <option value="live">{isAr ? 'مفعّلة — تنبيه المناوب والمشرف والمسؤول' : 'Live — notify the people on duty, supervisors and assignees'}</option>
          </WsSelect>
        <p className="text-sm text-(--standard-earth) self-end" role="note">{(s.escalation.mode ?? 'log_only') === 'log_only'
          ? (isAr ? 'تحذيرات ما قبل المهلة والردود المتأخرة والمهام المتأخرة تُسجَّل في لوحة المستوى صفر دون إشعارات، حتى يختار المالك التفعيل. إشعارات العمل الجديد للمناوب (رسالة تنتظر، مكالمة فائتة، عميل جديد) تصل دائماً.' : 'Pre-deadline warnings, late replies and overdue tasks are recorded on the Level Zero board without notifications until the owner switches to live. New-work notifications to the person on duty (a waiting message, a missed call, a new lead) always arrive.')
          : (isAr ? 'التصعيدات تصل كإشعارات داخل التطبيق.' : 'Escalations arrive as in-app notifications.')}</p>
      </div>
      <fieldset className="mt-4 flex flex-wrap gap-4 text-sm" disabled={!can}>
        <legend className="text-sm font-bold text-(--standard-earth) mb-1">{isAr ? 'تنبيه المشرف فوراً عند التأخر في' : 'Alert the supervisor immediately for'}</legend>
        {REALTIME.map(([k, en, ar]) => {
          const on = s.escalation.realtime_for.includes(k);
          return <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={() => setS({ ...s, escalation: { ...s.escalation, realtime_for: on ? s.escalation.realtime_for.filter((x) => x !== k) : [...s.escalation.realtime_for, k] } })} />{isAr ? ar : en}</label>;
        })}
      </fieldset>
      <div className="grid sm:grid-cols-2 gap-3 mt-4">
        <label className="flex items-center gap-2 text-base"><input type="checkbox" disabled={!can} checked={s.outside_hours.ack_enabled} onChange={(e) => setS({ ...s, outside_hours: { ...s.outside_hours, ack_enabled: e.target.checked } })} />{isAr ? 'رد آلي خارج الدوام بموعد الافتتاح التالي' : 'Outside-hours auto-reply with the next opening time'}</label>
        <Field label={isAr ? 'قالب الرد خارج الدوام' : 'Outside-hours reply template'}><input className={inputClass} dir="ltr" disabled={!can} value={s.outside_hours.ack_template} onChange={(e) => setS({ ...s, outside_hours: { ...s.outside_hours, ack_template: e.target.value } })} /></Field>
        <Field label={isAr ? 'اعتبار الربط متوقفاً بعد (دقيقة بلا تحديث)' : 'Treat a connection as stale after (minutes without updates)'}><input type="number" min={1} max={1440} className={inputClass} disabled={!can} value={s.health.stale_minutes} onChange={(e) => setS({ ...s, health: { stale_minutes: num(e.target.value) } })} /></Field>
      </div>
      <p className="text-sm text-(--standard-earth) mt-4" role="status">
        {s.capture.enabled
          ? (isAr ? `تسجيل المكالمات والرسائل مفعّل منذ ${s.capture.since ? new Date(s.capture.since).toLocaleString('ar-SA-u-nu-latn-ca-gregory', { timeZone: s.timezone }) : '—'}.` : `Contact capture is on since ${s.capture.since ? new Date(s.capture.since).toLocaleString('en-GB', { timeZone: s.timezone }) : '—'}.`)
          : (isAr ? 'تسجيل المكالمات والرسائل وإنشاء مهام الرد متوقف حتى يُعتمد التفعيل.' : 'Contact capture and response obligations are off until activation is approved.')}
      </p>
    </Panel>
  );
}

const WEEKDAYS = DAYS;
const QUALITY_DEFAULT: QualitySettings = { enabled: true, calls_per_week: 3, conversations_per_week: 3, roles: ['customer_service', 'agent'], weekday: 4 };

/** Weekly quality reviews and the daily digest (Level Zero phase 5). */
function QualityPanel({ cov, roles, can, busy, save }: { cov: CoverageConfig; roles: SectionProps['config']['roles']; can: boolean; busy: boolean; save: Save }) {
  const isAr = useIsAr();
  const [q, setQ] = useState<QualitySettings>(cov.settings.quality ?? QUALITY_DEFAULT);
  const [daily, setDaily] = useState<boolean>(cov.settings.digest?.daily_enabled ?? true);
  useEffect(() => { setQ(cov.settings.quality ?? QUALITY_DEFAULT); setDaily(cov.settings.digest?.daily_enabled ?? true); }, [cov.settings]);
  const count = (v: string) => (v === '' ? 0 : Number(v));
  const bad = [q.calls_per_week, q.conversations_per_week].some((n) => !Number.isInteger(n) || n < 0 || n > 20);
  const { invalid: _ignored, ...settings } = cov.settings;
  return (
    <Panel title={isAr ? 'مراجعات الجودة والملخص اليومي' : 'Quality reviews and daily digest'}
      hint={isAr ? 'كل أسبوع في اليوم المحدد، بعد بدء أول وردية: عيّنة من مكالمات ومحادثات كل موظف يحمل الأدوار المختارة تصل لمشرفه كمهام مراجعة. الملخص اليومي يصل للمشرف بأرقام الأمس.' : 'Each week on the chosen day, once the first shift has opened: a sample of calls and conversations of every person holding the chosen roles becomes review tasks for their supervisor. The daily digest sends the supervisor yesterday’s numbers.'}
      actions={can ? <Button disabled={busy || bad} onClick={() => void save('ops_settings_save', { ...settings, quality: q, digest: { daily_enabled: daily } })}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button> : undefined}>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="flex items-center gap-2 text-base"><input type="checkbox" disabled={!can} checked={q.enabled} onChange={(e) => setQ({ ...q, enabled: e.target.checked })} />{isAr ? 'إنشاء مراجعات الجودة أسبوعياً' : 'Create quality reviews weekly'}</label>
        <Field label={isAr ? 'مكالمات لكل موظف أسبوعياً' : 'Calls per person per week'}><input type="number" min={0} max={20} className={inputClass} disabled={!can} value={q.calls_per_week} onChange={(e) => setQ({ ...q, calls_per_week: count(e.target.value) })} /></Field>
        <Field label={isAr ? 'محادثات لكل موظف أسبوعياً' : 'Conversations per person per week'}><input type="number" min={0} max={20} className={inputClass} disabled={!can} value={q.conversations_per_week} onChange={(e) => setQ({ ...q, conversations_per_week: count(e.target.value) })} /></Field>
        <WsSelect label={isAr ? 'يوم المراجعة' : 'Review day'} disabled={!can} value={q.weekday} onChange={(e) => setQ({ ...q, weekday: Number(e.target.value) })}>
          {WEEKDAYS.map(([en, ar], d) => <option key={d} value={d}>{isAr ? ar : en}</option>)}</WsSelect>
      </div>
      {bad && <p role="alert" className="text-sm text-(--standard-danger) mt-2">{isAr ? 'العدد بين 0 و20.' : 'Use a whole number from 0 to 20.'}</p>}
      <fieldset className="mt-4 flex flex-wrap gap-4 text-sm" disabled={!can}>
        <legend className="text-sm font-bold text-(--standard-earth) mb-1">{isAr ? 'تُراجَع أعمال من يحملون الأدوار' : 'Review the work of people holding'}</legend>
        {roles.filter((r) => r.key).map((r) => {
          const on = q.roles.includes(r.key!);
          return <label key={r.id} className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={() => setQ({ ...q, roles: on ? q.roles.filter((x) => x !== r.key) : [...q.roles, r.key!] })} />{nameOf(isAr, r)}</label>;
        })}
      </fieldset>
      <label className="flex items-center gap-2 text-base mt-4"><input type="checkbox" disabled={!can} checked={daily} onChange={(e) => setDaily(e.target.checked)} />{isAr ? 'ملخص يومي للمشرف بأرقام المستوى صفر (داخل التطبيق)' : 'Daily Level Zero digest to the supervisor (in-app)'}</label>
    </Panel>
  );
}
