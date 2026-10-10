/**
 * Coverage — when the workspace is staffed and by whom (Level Zero). Shifts
 * per coverage kind with primary/backup people, holidays and closures,
 * absences with a cover, and the response targets and escalation rules.
 * Writes go through alk_coverage_save; see docs/level-zero.md.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarOff, Plus, Save, Trash2, UserX } from 'lucide-react';
import { loadCoverage, saveCoverage } from '@/lib/access/client';
import { scopeRank } from '@/lib/access/types';
import type { Absence, Closure, CoverageAction, CoverageConfig, CoverageKind, EscalationMode, OpsSettings, QualitySettings, RealtimeFor, Shift, ShiftLevel } from '@/lib/access/types';
import { endTimeOut, isoToZoned, timeIn, zonedToIso } from '@/lib/access/zonedTime';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr, type SectionProps } from './ui';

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
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setCov(null); setError('');
    loadCoverage(ws).then((c) => live && setCov(c)).catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
  }, [ws]);

  const save = useCallback(async (action: CoverageAction, payload: Record<string, unknown>) => {
    setBusy(true); setError(''); setNotice('');
    try { setCov(await saveCoverage(ws, action, payload)); setNotice(isAr ? 'تم الحفظ.' : 'Saved.'); return true; }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; }
    finally { setBusy(false); }
  }, [ws, isAr]);

  const people = useMemo(() => config.members.filter((m) => m.status === 'active' && m.role_ids.length), [config.members]);
  const person = (id: string | null) => nameOf(isAr, people.find((p) => p.user_id === id)) || (isAr ? 'شخص' : 'Someone');

  return (
    <>
      <p className="text-sm text-charcoal/60 mb-4">{isAr
        ? 'الورديات تحدد متى تكون المساحة مغطاة ومن يرد. كل المواعيد والمهل والتنبيهات تُحسب منها، لا من ساعات ثابتة.'
        : 'Shifts say when the workspace is covered and who answers. Deadlines, routing and alerts are computed from them, never from fixed hours.'}</p>
      {error && <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{error}</p>}
      {notice && !error && <p role="status" className="text-sm text-copper mb-4">{notice}</p>}
      {!cov ? <p role="status" className="text-sm text-charcoal/50">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p> : (
        <>
          <ShiftsPanel cov={cov} people={people} can={canCapacity} busy={busy} save={save} />
          <WeekPanel cov={cov} />
          <ClosuresPanel cov={cov} can={canCapacity} busy={busy} save={save} />
          <AbsencesPanel cov={cov} people={people} person={person} can={canCapacity} busy={busy} save={save} />
          <TargetsPanel cov={cov} roles={config.roles} people={people} can={canSettings} busy={busy} save={save} />
          <QualityPanel cov={cov} roles={config.roles} can={canSettings} busy={busy} save={save} />
        </>
      )}
    </>
  );
}

type Save = (action: CoverageAction, payload: Record<string, unknown>) => Promise<boolean>;
type People = SectionProps['config']['members'];

function ShiftsPanel({ cov, people, can, busy, save }: { cov: CoverageConfig; people: People; can: boolean; busy: boolean; save: Save }) {
  const isAr = useIsAr();
  const [edit, setEdit] = useState<Shift | null>(null);
  const blank: Shift = { coverage: 'sales', name_en: '', name_ar: '', days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00', active: true, sort: cov.shifts.length + 1, members: [] };
  const open = (s: Shift) => setEdit({ ...s, start_time: timeIn(s.start_time), end_time: timeIn(s.end_time) });
  const submit = async () => {
    if (!edit) return;
    const ok = await save('shift_save', { ...edit, end_time: endTimeOut(edit.end_time) });
    if (ok) setEdit(null);
  };
  return (
    <Panel title={isAr ? 'الورديات' : 'Shifts'}
      hint={isAr ? 'الأساسي يرد أولاً، والاحتياطي يُنبَّه قبل انتهاء المهلة. الوردية لا تتجاوز منتصف الليل.' : 'Primaries answer first; the backup is warned before a deadline. A shift ends by midnight.'}
      actions={can ? <Button tone="secondary" onClick={() => setEdit(blank)}><Plus size={15} />{isAr ? 'وردية' : 'Shift'}</Button> : undefined}>
      {!cov.shifts.length ? <Empty>{isAr ? 'لا توجد ورديات — المساحة غير مغطاة في أي وقت.' : 'No shifts — the workspace is never covered.'}</Empty> : (
        <ul className="grid gap-2">
          {cov.shifts.map((s) => (
            <li key={s.id} className={`flex flex-wrap items-center justify-between gap-2 border border-sand/50 rounded-xl px-3 py-2 ${s.active ? '' : 'opacity-50'}`}>
              <div className="min-w-0">
                <p className="font-semibold text-sm text-charcoal">{nameOf(isAr, s)} <span className="text-xs text-charcoal/50">· {kindLabel(isAr, s.coverage)}</span></p>
                <p className="text-xs text-charcoal/60">{s.days.map((d) => DAYS[d]![isAr ? 1 : 0]).join(isAr ? '، ' : ', ')} · <span dir="ltr">{timeIn(s.start_time)}–{timeIn(s.end_time) === '00:00' ? '24:00' : timeIn(s.end_time)}</span></p>
                <p className="text-xs text-charcoal/60">{s.members.length
                  ? s.members.map((m) => `${nameOf(isAr, people.find((p) => p.user_id === m.user_id)) || '—'}${m.level === 'backup' ? (isAr ? ' (احتياطي)' : ' (backup)') : ''}`).join(isAr ? '، ' : ', ')
                  : <span className="text-amber-700">{isAr ? 'لم يُعيَّن أحد' : 'Nobody assigned'}</span>}</p>
              </div>
              {can && <div className="flex gap-2">
                <Button tone="secondary" onClick={() => open(s)}>{isAr ? 'تعديل' : 'Edit'}</Button>
                <Button tone="danger" label={isAr ? 'حذف' : 'Delete'} disabled={busy} onClick={() => { if (window.confirm(isAr ? 'حذف هذه الوردية؟' : 'Delete this shift?')) void save('shift_delete', { id: s.id }); }}><Trash2 size={15} /></Button>
              </div>}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <div className="mt-4 border-t border-sand/50 pt-4 grid gap-3">
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label={isAr ? 'التغطية' : 'Coverage'}>
              <select className={inputClass} value={edit.coverage} onChange={(e) => setEdit({ ...edit, coverage: e.target.value as CoverageKind })}>
                {(Object.keys(KINDS) as CoverageKind[]).map((k) => <option key={k} value={k}>{kindLabel(isAr, k)}</option>)}
              </select>
            </Field>
            <Field label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'}><input className={inputClass} value={edit.name_en} onChange={(e) => setEdit({ ...edit, name_en: e.target.value })} /></Field>
            <Field label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'}><input className={inputClass} dir="rtl" value={edit.name_ar} onChange={(e) => setEdit({ ...edit, name_ar: e.target.value })} /></Field>
          </div>
          <fieldset className="flex flex-wrap gap-2" aria-label={isAr ? 'الأيام' : 'Days'}>
            {DAYS.map(([en, ar], d) => {
              const on = edit.days.includes(d);
              return <button key={d} type="button" aria-pressed={on} onClick={() => setEdit({ ...edit, days: on ? edit.days.filter((x) => x !== d) : [...edit.days, d].sort() })}
                className={`px-3 py-1.5 rounded-lg text-xs border ${on ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand text-charcoal/70'}`}>{isAr ? ar : en}</button>;
            })}
          </fieldset>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Field label={isAr ? 'من' : 'From'}><input type="time" className={inputClass} value={edit.start_time} onChange={(e) => setEdit({ ...edit, start_time: e.target.value })} /></Field>
            <Field label={isAr ? 'إلى (00:00 = منتصف الليل)' : 'To (00:00 = midnight)'}><input type="time" className={inputClass} value={edit.end_time} onChange={(e) => setEdit({ ...edit, end_time: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm mt-5"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />{isAr ? 'مفعّلة' : 'Active'}</label>
          </div>
          <div className="grid gap-2">
            <p className="text-xs font-semibold text-charcoal/70">{isAr ? 'الأشخاص' : 'People'}</p>
            {edit.members.map((m, i) => (
              <div key={i} className="grid grid-cols-[1fr_140px_auto] gap-2">
                <select aria-label={isAr ? 'الشخص' : 'Person'} className={inputClass} value={m.user_id} onChange={(e) => setEdit({ ...edit, members: edit.members.map((x, j) => (j === i ? { ...x, user_id: e.target.value } : x)) })}>
                  {people.map((p) => <option key={p.user_id} value={p.user_id}>{nameOf(isAr, p)}</option>)}
                </select>
                <select aria-label={isAr ? 'الدور في الوردية' : 'Shift level'} className={inputClass} value={m.level} onChange={(e) => setEdit({ ...edit, members: edit.members.map((x, j) => (j === i ? { ...x, level: e.target.value as ShiftLevel } : x)) })}>
                  <option value="primary">{isAr ? 'أساسي' : 'Primary'}</option>
                  <option value="backup">{isAr ? 'احتياطي' : 'Backup'}</option>
                </select>
                <Button tone="danger" label={isAr ? 'إزالة' : 'Remove'} onClick={() => setEdit({ ...edit, members: edit.members.filter((_, j) => j !== i) })}><Trash2 size={15} /></Button>
              </div>
            ))}
            <div><Button tone="secondary" disabled={!people.length} onClick={() => setEdit({ ...edit, members: [...edit.members, { user_id: people[0]!.user_id, level: 'primary' }] })}><Plus size={15} />{isAr ? 'إضافة شخص' : 'Add person'}</Button></div>
          </div>
          <div className="flex gap-2 justify-end">
            <Button tone="secondary" onClick={() => setEdit(null)}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
            <Button disabled={busy || !edit.name_en.trim() || !edit.days.length} onClick={() => void submit()}><Save size={15} />{isAr ? 'حفظ الوردية' : 'Save shift'}</Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

function WeekPanel({ cov }: { cov: CoverageConfig }) {
  const isAr = useIsAr();
  const tz = cov.settings.timezone;
  const shiftName = (id?: string) => nameOf(isAr, cov.shifts.find((s) => s.id === id));
  const fmtDay = new Intl.DateTimeFormat(isAr ? 'ar-SA' : 'en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'short' });
  const fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const byDay = new Map<string, typeof cov.week>();
  for (const w of cov.week) { const k = fmtDay.format(new Date(w.starts_at)); byDay.set(k, [...(byDay.get(k) ?? []), w]); }
  return (
    <Panel title={isAr ? 'التغطية في الأيام السبعة القادمة' : 'Coverage over the next seven days'} hint={isAr ? `محسوبة من الورديات والإجازات بتوقيت ${tz}.` : `Computed from shifts and closures, ${tz} time.`}>
      {!byDay.size ? <Empty>{isAr ? 'لا توجد تغطية في الأيام القادمة.' : 'No coverage in the coming days.'}</Empty> : (
        <ul className="grid gap-1 text-sm">
          {[...byDay].map(([day, ws]) => (
            <li key={day} className="flex flex-wrap gap-x-3"><span className="font-semibold w-36">{day}</span>
              {ws.map((w, i) => <span key={i} className="text-charcoal/70">{shiftName(w.shift_id)} <span dir="ltr">{fmtTime.format(new Date(w.starts_at))}–{fmtTime.format(new Date(w.ends_at)).replace(/^00:00$/, '24:00')}</span></span>)}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ClosuresPanel({ cov, can, busy, save }: { cov: CoverageConfig; can: boolean; busy: boolean; save: Save }) {
  const isAr = useIsAr();
  const [edit, setEdit] = useState<Closure | null>(null);
  const today = isoToZoned(new Date().toISOString(), cov.settings.timezone).slice(0, 10);
  const blank: Closure = { kind: 'holiday', label: '', starts_on: today, ends_on: today, coverage: null, from_time: null, to_time: null };
  return (
    <Panel title={isAr ? 'الإجازات والإغلاقات' : 'Holidays and closures'} hint={isAr ? 'تزيل الوقت من الورديات. اترك الوقت فارغاً لإغلاق اليوم كاملاً.' : 'Remove time from shifts. Leave the times empty to close the whole day.'}
      actions={can ? <Button tone="secondary" onClick={() => setEdit(blank)}><CalendarOff size={15} />{isAr ? 'إضافة' : 'Add'}</Button> : undefined}>
      {!cov.closures.length ? <Empty>{isAr ? 'لا توجد إجازات قادمة.' : 'No upcoming closures.'}</Empty> : (
        <ul className="divide-y divide-sand/40 text-sm">
          {cov.closures.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 py-2">
              <span><b>{c.label}</b> · <span dir="ltr">{c.starts_on}{c.ends_on !== c.starts_on ? ` → ${c.ends_on}` : ''}</span>{c.from_time ? <span dir="ltr"> · {timeIn(c.from_time)}–{timeIn(c.to_time)}</span> : ''} · <span className="text-charcoal/50">{kindLabel(isAr, c.coverage)}</span></span>
              {can && <span className="flex gap-2"><Button tone="secondary" onClick={() => setEdit({ ...c, from_time: c.from_time ? timeIn(c.from_time) : null, to_time: c.to_time ? timeIn(c.to_time) : null })}>{isAr ? 'تعديل' : 'Edit'}</Button>
                <Button tone="danger" label={isAr ? 'حذف' : 'Delete'} disabled={busy} onClick={() => void save('closure_delete', { id: c.id })}><Trash2 size={15} /></Button></span>}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <div className="mt-4 border-t border-sand/50 pt-4 grid sm:grid-cols-3 gap-3">
          <Field label={isAr ? 'الوصف' : 'Label'}><input className={inputClass} value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} /></Field>
          <Field label={isAr ? 'النوع' : 'Kind'}><select className={inputClass} value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as Closure['kind'] })}>
            <option value="holiday">{isAr ? 'إجازة رسمية' : 'Holiday'}</option><option value="closure">{isAr ? 'إغلاق استثنائي' : 'Exceptional closure'}</option></select></Field>
          <Field label={isAr ? 'يشمل' : 'Applies to'}><select className={inputClass} value={edit.coverage ?? ''} onChange={(e) => setEdit({ ...edit, coverage: (e.target.value || null) as CoverageKind | null })}>
            <option value="">{kindLabel(isAr, null)}</option>{(Object.keys(KINDS) as CoverageKind[]).map((k) => <option key={k} value={k}>{kindLabel(isAr, k)}</option>)}</select></Field>
          <Field label={isAr ? 'من تاريخ' : 'From date'}><input type="date" className={inputClass} value={edit.starts_on} onChange={(e) => setEdit({ ...edit, starts_on: e.target.value })} /></Field>
          <Field label={isAr ? 'إلى تاريخ' : 'To date'}><input type="date" className={inputClass} value={edit.ends_on} onChange={(e) => setEdit({ ...edit, ends_on: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={isAr ? 'من الساعة' : 'From time'}><input type="time" className={inputClass} value={edit.from_time ?? ''} onChange={(e) => setEdit({ ...edit, from_time: e.target.value || null })} /></Field>
            <Field label={isAr ? 'إلى الساعة' : 'To time'}><input type="time" className={inputClass} value={edit.to_time ?? ''} onChange={(e) => setEdit({ ...edit, to_time: e.target.value || null })} /></Field>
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
    <Panel title={isAr ? 'الغياب والتغطية المؤقتة' : 'Absences and cover'} hint={isAr ? 'وقت الغائب في الورديات ينتقل لمن يغطيه، ويبقى العملاء باسم مسؤولهم.' : 'The absent person’s shift time goes to their cover; clients keep their owner.'}
      actions={can ? <Button tone="secondary" disabled={!people.length} onClick={() => setEdit({ user_id: people[0]!.user_id, cover_user_id: null, note: null, from: isoToZoned(new Date().toISOString(), tz).slice(0, 11) + '00:00', to: isoToZoned(new Date(Date.now() + 86400_000).toISOString(), tz).slice(0, 11) + '00:00' })}><UserX size={15} />{isAr ? 'تسجيل غياب' : 'Add absence'}</Button> : undefined}>
      {!cov.absences.length ? <Empty>{isAr ? 'لا يوجد غياب مسجل.' : 'No absences recorded.'}</Empty> : (
        <ul className="divide-y divide-sand/40 text-sm">
          {cov.absences.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 py-2">
              <span><b>{person(a.user_id)}</b> · <span dir="ltr">{fmt(a.starts_at)} → {fmt(a.ends_at)}</span> · {a.cover_user_id ? `${isAr ? 'يغطيه' : 'cover'}: ${person(a.cover_user_id)}` : <span className="text-amber-700">{isAr ? 'بدون تغطية' : 'no cover'}</span>}{a.note ? <span className="text-charcoal/50"> · {a.note}</span> : ''}</span>
              {can && <span className="flex gap-2"><Button tone="secondary" onClick={() => setEdit({ id: a.id, user_id: a.user_id, cover_user_id: a.cover_user_id, note: a.note, from: isoToZoned(a.starts_at, tz), to: isoToZoned(a.ends_at, tz) })}>{isAr ? 'تعديل' : 'Edit'}</Button>
                <Button tone="danger" label={isAr ? 'حذف' : 'Delete'} disabled={busy} onClick={() => void save('absence_delete', { id: a.id })}><Trash2 size={15} /></Button></span>}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <div className="mt-4 border-t border-sand/50 pt-4 grid sm:grid-cols-2 gap-3">
          <Field label={isAr ? 'الغائب' : 'Absent person'}><select className={inputClass} value={edit.user_id} onChange={(e) => setEdit({ ...edit, user_id: e.target.value })}>{people.map((p) => <option key={p.user_id} value={p.user_id}>{nameOf(isAr, p)}</option>)}</select></Field>
          <Field label={isAr ? 'يغطيه' : 'Covered by'}><select className={inputClass} value={edit.cover_user_id ?? ''} onChange={(e) => setEdit({ ...edit, cover_user_id: e.target.value || null })}>
            <option value="">{isAr ? 'بدون — الاحتياطي فقط' : 'Nobody — backups only'}</option>{people.filter((p) => p.user_id !== edit.user_id).map((p) => <option key={p.user_id} value={p.user_id}>{nameOf(isAr, p)}</option>)}</select></Field>
          <Field label={isAr ? `من (${tz})` : `From (${tz})`}><input type="datetime-local" className={inputClass} value={edit.from} onChange={(e) => setEdit({ ...edit, from: e.target.value })} /></Field>
          <Field label={isAr ? `إلى (${tz})` : `To (${tz})`}><input type="datetime-local" className={inputClass} value={edit.to} onChange={(e) => setEdit({ ...edit, to: e.target.value })} /></Field>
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
    <Panel title={isAr ? 'أهداف الاستجابة والتصعيد' : 'Response targets and escalation'}
      hint={isAr ? 'تُستخدم في المهل والتقارير. رسالة "خارج الدوام" تُعدّ هنا، وإرسالها للعملاء يبقى متوقفاً حتى يُعتمد التفعيل.' : 'Used for deadlines and reports. The outside-hours reply is configured here; sending it to customers stays off until activation is approved.'}
      actions={can ? <Button disabled={busy} onClick={() => void save('ops_settings_save', payload)}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button> : undefined}>
      {s.invalid && <p role="alert" className="text-xs text-amber-800 bg-amber-50 rounded-lg px-3 py-2 mb-3">{isAr ? 'الإعدادات المحفوظة لم تعد صالحة، وتظهر القيم الافتراضية: ' : 'Saved settings are no longer valid; defaults are shown: '}{s.invalid}</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {TARGETS.map(([k, en, ar, min, max]) => (
          <Field key={k} label={isAr ? ar : en}><input type="number" min={min} max={max} className={inputClass} disabled={!can} value={s.targets[k]} onChange={(e) => setS({ ...s, targets: { ...s.targets, [k]: num(e.target.value) } })} /></Field>
        ))}
        <Field label={isAr ? 'المنطقة الزمنية' : 'Timezone'}><input className={inputClass} dir="ltr" disabled={!can} value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} /></Field>
      </div>
      <fieldset className="mt-4 flex flex-wrap gap-4 text-sm" disabled={!can}>
        <legend className="text-xs font-semibold text-charcoal/70 mb-1">{isAr ? 'نسبة الرد تحتسب خلال ورديات' : 'Call answer rate counts calls during'}</legend>
        {(Object.keys(KINDS) as CoverageKind[]).map((k) => {
          const on = s.targets.call_answer_coverages.includes(k);
          return <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={() => setS({ ...s, targets: { ...s.targets, call_answer_coverages: on ? s.targets.call_answer_coverages.filter((x) => x !== k) : [...s.targets.call_answer_coverages, k] } })} />{kindLabel(isAr, k)}</label>;
        })}
      </fieldset>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        <Field label={isAr ? 'تنبيه الاحتياطي قبل المهلة (دقيقة)' : 'Warn backup before deadline (minutes)'}><input type="number" min={0} max={60} className={inputClass} disabled={!can} value={s.escalation.warn_backup_before_minutes} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, warn_backup_before_minutes: num(e.target.value) } })} /></Field>
        <Field label={isAr ? 'دور المشرف' : 'Supervisor role'}><select className={inputClass} disabled={!can} value={s.escalation.supervisor_role} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, supervisor_role: e.target.value } })}>
          {roles.filter((r) => r.key).map((r) => <option key={r.id} value={r.key!}>{nameOf(isAr, r)}</option>)}</select></Field>
        <Field label={isAr ? 'المشرف (يتقدم على الدور وقائد الفريق)' : 'Supervisor (overrides role and team leader)'}><select className={inputClass} disabled={!can} value={s.escalation.supervisor_user_id ?? ''} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, supervisor_user_id: e.target.value || undefined } })}>
          <option value="">{isAr ? 'قائد الفريق ثم الدور' : 'Team leader, then role'}</option>{people.map((p) => <option key={p.user_id} value={p.user_id}>{nameOf(isAr, p)}</option>)}</select></Field>
        <Field label={isAr ? 'ملخص بقية التأخيرات كل (دقيقة)' : 'Digest other late items every (minutes)'}><input type="number" min={15} max={1440} className={inputClass} disabled={!can} value={s.escalation.digest_every_minutes} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, digest_every_minutes: num(e.target.value) } })} /></Field>
      </div>
      <div className="grid sm:grid-cols-2 gap-3 mt-4">
        <Field label={isAr ? 'إشعارات التصعيد' : 'Escalation notifications'}>
          <select className={inputClass} disabled={!can} value={s.escalation.mode ?? 'log_only'} onChange={(e) => setS({ ...s, escalation: { ...s.escalation, mode: e.target.value as EscalationMode } })}>
            <option value="log_only">{isAr ? 'تسجيل فقط — أسبوع القياس (تُسجَّل ولا يُنبَّه أحد)' : 'Log only — baseline week (recorded, nobody is notified)'}</option>
            <option value="live">{isAr ? 'مفعّلة — تنبيه الاحتياطي والمشرف والمسؤول' : 'Live — notify backups, supervisors and assignees'}</option>
          </select>
        </Field>
        <p className="text-xs text-charcoal/60 self-end" role="note">{(s.escalation.mode ?? 'log_only') === 'log_only'
          ? (isAr ? 'تحذيرات الاحتياطي والردود المتأخرة والمهام المتأخرة تُسجَّل في لوحة المستوى صفر دون إشعارات، حتى يختار المالك التفعيل.' : 'Backup warnings, late replies and overdue tasks are recorded on the Level Zero board without notifications until the owner switches to live.')
          : (isAr ? 'التصعيدات تصل كإشعارات داخل التطبيق.' : 'Escalations arrive as in-app notifications.')}</p>
      </div>
      <fieldset className="mt-4 flex flex-wrap gap-4 text-sm" disabled={!can}>
        <legend className="text-xs font-semibold text-charcoal/70 mb-1">{isAr ? 'تنبيه المشرف فوراً عند التأخر في' : 'Alert the supervisor immediately for'}</legend>
        {REALTIME.map(([k, en, ar]) => {
          const on = s.escalation.realtime_for.includes(k);
          return <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={() => setS({ ...s, escalation: { ...s.escalation, realtime_for: on ? s.escalation.realtime_for.filter((x) => x !== k) : [...s.escalation.realtime_for, k] } })} />{isAr ? ar : en}</label>;
        })}
      </fieldset>
      <div className="grid sm:grid-cols-2 gap-3 mt-4">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!can} checked={s.outside_hours.ack_enabled} onChange={(e) => setS({ ...s, outside_hours: { ...s.outside_hours, ack_enabled: e.target.checked } })} />{isAr ? 'رد آلي خارج الدوام بموعد الافتتاح التالي' : 'Outside-hours auto-reply with the next opening time'}</label>
        <Field label={isAr ? 'معاودة مكالمات خارج الدوام بعد الافتتاح بـ (دقيقة)' : 'Call back outside-hours calls after opening (minutes)'}><input type="number" min={0} max={240} className={inputClass} disabled={!can} value={s.outside_hours.call_callback_after_opening_minutes} onChange={(e) => setS({ ...s, outside_hours: { ...s.outside_hours, call_callback_after_opening_minutes: num(e.target.value) } })} /></Field>
        <Field label={isAr ? 'قالب الرد خارج الدوام' : 'Outside-hours reply template'}><input className={inputClass} dir="ltr" disabled={!can} value={s.outside_hours.ack_template} onChange={(e) => setS({ ...s, outside_hours: { ...s.outside_hours, ack_template: e.target.value } })} /></Field>
        <Field label={isAr ? 'اعتبار الربط متوقفاً بعد (دقيقة بلا تحديث)' : 'Treat a connection as stale after (minutes without updates)'}><input type="number" min={1} max={1440} className={inputClass} disabled={!can} value={s.health.stale_minutes} onChange={(e) => setS({ ...s, health: { stale_minutes: num(e.target.value) } })} /></Field>
      </div>
      <p className="text-xs text-charcoal/60 mt-4" role="status">
        {s.capture.enabled
          ? (isAr ? `تسجيل المكالمات والرسائل مفعّل منذ ${s.capture.since ? new Date(s.capture.since).toLocaleString('ar-SA', { timeZone: s.timezone }) : '—'}.` : `Contact capture is on since ${s.capture.since ? new Date(s.capture.since).toLocaleString('en-GB', { timeZone: s.timezone }) : '—'}.`)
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
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!can} checked={q.enabled} onChange={(e) => setQ({ ...q, enabled: e.target.checked })} />{isAr ? 'إنشاء مراجعات الجودة أسبوعياً' : 'Create quality reviews weekly'}</label>
        <Field label={isAr ? 'مكالمات لكل موظف أسبوعياً' : 'Calls per person per week'}><input type="number" min={0} max={20} className={inputClass} disabled={!can} value={q.calls_per_week} onChange={(e) => setQ({ ...q, calls_per_week: count(e.target.value) })} /></Field>
        <Field label={isAr ? 'محادثات لكل موظف أسبوعياً' : 'Conversations per person per week'}><input type="number" min={0} max={20} className={inputClass} disabled={!can} value={q.conversations_per_week} onChange={(e) => setQ({ ...q, conversations_per_week: count(e.target.value) })} /></Field>
        <Field label={isAr ? 'يوم المراجعة' : 'Review day'}><select className={inputClass} disabled={!can} value={q.weekday} onChange={(e) => setQ({ ...q, weekday: Number(e.target.value) })}>
          {WEEKDAYS.map(([en, ar], d) => <option key={d} value={d}>{isAr ? ar : en}</option>)}</select></Field>
      </div>
      {bad && <p role="alert" className="text-xs text-red-700 mt-2">{isAr ? 'العدد بين 0 و20.' : 'Use a whole number from 0 to 20.'}</p>}
      <fieldset className="mt-4 flex flex-wrap gap-4 text-sm" disabled={!can}>
        <legend className="text-xs font-semibold text-charcoal/70 mb-1">{isAr ? 'تُراجَع أعمال من يحملون الأدوار' : 'Review the work of people holding'}</legend>
        {roles.filter((r) => r.key).map((r) => {
          const on = q.roles.includes(r.key!);
          return <label key={r.id} className="flex items-center gap-2"><input type="checkbox" checked={on} onChange={() => setQ({ ...q, roles: on ? q.roles.filter((x) => x !== r.key) : [...q.roles, r.key!] })} />{nameOf(isAr, r)}</label>;
        })}
      </fieldset>
      <label className="flex items-center gap-2 text-sm mt-4"><input type="checkbox" disabled={!can} checked={daily} onChange={(e) => setDaily(e.target.checked)} />{isAr ? 'ملخص يومي للمشرف بأرقام المستوى صفر (داخل التطبيق)' : 'Daily Level Zero digest to the supervisor (in-app)'}</label>
    </Panel>
  );
}
