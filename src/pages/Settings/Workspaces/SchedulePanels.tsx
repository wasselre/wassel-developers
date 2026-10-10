/**
 * Working schedules (docs/level-zero.md, "Working schedules"): a role's
 * default week (Roles tab), a person's own hours / another role on certain
 * days / time off and their work WhatsApp number (Members tab), and the week
 * view of who is on duty when (Coverage tab). Everything is saved through
 * alk_coverage_save, which checks permissions and writes the audit log.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Phone, Plus, Save, Trash2 } from 'lucide-react';
import { loadCoverage, saveCoverage } from '@/lib/access/client';
import { scopeRank } from '@/lib/access/types';
import type { CoverageAction, CoverageConfig, MemberSchedule, RoleCoverage, ScheduleRange, ShiftLevel, WorkspaceConfig } from '@/lib/access/types';
import {
  DAY_NAMES, coverageLabel, dayShort, hhmm, ksaDisplay, ksaMobile, overrideKind, overrideLabel, overrideProblems, rangeLabel, rangeProblems, weekView,
  type OverrideKind,
} from '@/lib/levelZero/schedules';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr } from './ui';

/** The coverage configuration of a workspace, with a save that refreshes it. */
export function useCoverage(workspaceId: string | null) {
  const isAr = useIsAr();
  const [cov, setCov] = useState<CoverageConfig | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setCov(null); setError('');
    if (workspaceId) loadCoverage(workspaceId).then((c) => live && setCov(c)).catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
  }, [workspaceId]);
  const save = useCallback(async (action: CoverageAction, payload: Record<string, unknown>) => {
    if (!workspaceId) return false;
    setBusy(true); setError(''); setNotice('');
    try { setCov(await saveCoverage(workspaceId, action, payload)); setNotice(isAr ? 'تم الحفظ.' : 'Saved.'); return true; }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; }
    finally { setBusy(false); }
  }, [workspaceId, isAr]);
  return { cov, error, notice, busy, save };
}

export function Messages({ error, notice }: { error: string; notice: string }) {
  return <>
    {error && <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{error}</p>}
    {notice && !error && <p role="status" className="text-sm text-copper mb-4">{notice}</p>}
  </>;
}

/** Day chips (Sunday first). */
export function DaysPicker({ days, onChange, disabled, label }: { days: number[]; onChange: (d: number[]) => void; disabled?: boolean; label: string }) {
  const isAr = useIsAr();
  return (
    <fieldset className="flex flex-wrap gap-1.5" aria-label={label} disabled={disabled}>
      {DAY_NAMES.map((_, d) => {
        const on = days.includes(d);
        return <button key={d} type="button" aria-pressed={on} onClick={() => onChange(on ? days.filter((x) => x !== d) : [...days, d].sort((a, b) => a - b))}
          className={`min-w-[44px] px-2.5 py-1.5 rounded-lg text-xs border ${on ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand text-charcoal/70'} disabled:opacity-50`}>{dayShort(d, isAr)}</button>;
      })}
    </fieldset>
  );
}

/** Days and from–to (to 00:00 or 24:00 = midnight). */
export function RangeFields({ value, onChange, disabled }: { value: Pick<ScheduleRange, 'days' | 'start_time' | 'end_time'>; onChange: (v: Pick<ScheduleRange, 'days' | 'start_time' | 'end_time'>) => void; disabled?: boolean }) {
  const isAr = useIsAr();
  return (
    <div className="grid gap-2">
      <DaysPicker days={value.days} disabled={disabled} label={isAr ? 'الأيام' : 'Days'} onChange={(days) => onChange({ ...value, days })} />
      <div className="grid grid-cols-2 gap-2 max-w-sm">
        <Field label={isAr ? 'من' : 'From'}><input type="time" className={inputClass} disabled={disabled} value={hhmm(value.start_time)} onChange={(e) => onChange({ ...value, start_time: e.target.value })} /></Field>
        <Field label={isAr ? 'إلى (00:00 = منتصف الليل)' : 'To (00:00 = midnight)'}><input type="time" className={inputClass} disabled={disabled} value={hhmm(value.end_time, true) === '24:00' ? '00:00' : hhmm(value.end_time)}
          onChange={(e) => onChange({ ...value, end_time: e.target.value === '00:00' ? '24:00' : e.target.value })} /></Field>
      </div>
    </div>
  );
}

const LEVELS: Array<[ShiftLevel, string, string]> = [['primary', 'Primary (answers first)', 'أساسي (يرد أولاً)'], ['backup', 'Backup (warned before a deadline)', 'احتياطي (يُنبَّه قبل المهلة)']];

// ---------------------------------------------------------------- Roles tab: the role's default week
export function RoleSchedulePanel({ workspaceId, roleId, config }: { workspaceId: string; roleId: string; config: WorkspaceConfig }) {
  const isAr = useIsAr();
  const { cov, error, notice, busy, save } = useCoverage(workspaceId);
  const can = scopeRank(config.my_permissions['workspace.capacity.manage']) > 0;
  const role = cov?.roles.find((r) => r.role_id === roleId);
  const [coverage, setCoverage] = useState<RoleCoverage>('none');
  const [level, setLevel] = useState<ShiftLevel>('primary');
  const [ranges, setRanges] = useState<ScheduleRange[]>([]);
  useEffect(() => {
    if (!role) return;
    setCoverage(role.coverage); setLevel(role.level);
    setRanges(role.schedules.map((s) => ({ days: s.days, start_time: hhmm(s.start_time), end_time: hhmm(s.end_time, true) })));
  }, [role]);
  const problems = ranges.flatMap((r) => rangeProblems(r, isAr));
  if (!cov) return error ? <Messages error={error} notice="" /> : <p role="status" className="text-sm text-charcoal/50">{isAr ? 'جارٍ تحميل الجدول…' : 'Loading the schedule…'}</p>;
  if (!role) return null;
  return (
    <Panel title={isAr ? 'جدول العمل الافتراضي' : 'Default working schedule'}
      hint={isAr ? 'أيام وساعات هذا الدور كل أسبوع. من يحمل الدور يكون على رأس الدوام فيها، ما لم تكن له ساعات خاصة أو دور آخر في تبويب الأعضاء. الإجازات والغياب تُطبَّق تلقائياً.'
        : 'The days and hours this role works every week. Everyone holding it is on duty then, unless they have their own hours or another role in Members. Holidays and absences still apply.'}
      actions={can ? <Button disabled={busy || problems.length > 0} onClick={() => void save('role_schedule_save', {
        role_id: roleId, coverage, level, ranges: ranges.map((r) => ({ days: r.days, start_time: r.start_time, end_time: r.end_time === '00:00' ? '24:00' : r.end_time })) })}><Save size={15} />{isAr ? 'حفظ الجدول' : 'Save schedule'}</Button> : undefined}>
      <Messages error={error} notice={notice} />
      <div className="grid sm:grid-cols-2 gap-3 mb-4">
        <Field label={isAr ? 'التغطية التي يقدمها الدور' : 'Coverage the role gives'}>
          <select className={inputClass} disabled={!can} value={coverage} onChange={(e) => setCoverage(e.target.value as RoleCoverage)}>
            {(['customer_service', 'sales', 'none'] as RoleCoverage[]).map((c) => <option key={c} value={c}>{coverageLabel(c, isAr)}</option>)}
          </select>
        </Field>
        <Field label={isAr ? 'المستوى' : 'Level'}>
          <select className={inputClass} disabled={!can} value={level} onChange={(e) => setLevel(e.target.value as ShiftLevel)}>
            {LEVELS.map(([v, en, ar]) => <option key={v} value={v}>{isAr ? ar : en}</option>)}
          </select>
        </Field>
      </div>
      {coverage === 'none' && <p className="text-xs text-charcoal/60 mb-3">{isAr ? 'هذا الدور لا يُحتسب تغطية (مثل المدير احتياطياً). يمكن جعل شخص يعمل بدور آخر في أيام محددة من تبويب الأعضاء.' : 'This role is not counted as coverage (e.g. the manager as backup). A person can work another role on certain days from Members.'}</p>}
      {!ranges.length ? <Empty>{isAr ? 'لا أيام عمل لهذا الدور.' : 'No working days for this role.'}</Empty> : (
        <ul className="grid gap-3">
          {ranges.map((r, i) => (
            <li key={i} className="border border-sand/50 rounded-xl p-3 grid gap-2">
              <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold text-charcoal">{rangeLabel(r, isAr)}</span>
                {can && <Button tone="danger" label={isAr ? 'إزالة النطاق' : 'Remove range'} onClick={() => setRanges(ranges.filter((_, j) => j !== i))}><Trash2 size={15} /></Button>}</div>
              <RangeFields value={r} disabled={!can} onChange={(v) => setRanges(ranges.map((x, j) => (j === i ? { ...x, ...v } : x)))} />
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && <p role="alert" className="text-xs text-red-700 mt-2">{[...new Set(problems)].join(' ')}</p>}
      {can && <div className="mt-3"><Button tone="secondary" onClick={() => setRanges([...ranges, { days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00' }])}><Plus size={15} />{isAr ? 'نطاق أيام وساعات' : 'Days and hours'}</Button></div>}
      <p className="text-xs text-charcoal/50 mt-3">{isAr ? `${role.holders} شخص يحمل هذا الدور.` : `${role.holders} ${role.holders === 1 ? 'person holds' : 'people hold'} this role.`}</p>
    </Panel>
  );
}

// ---------------------------------------------------------------- Members tab: a person's schedule and number
const KIND_LABEL: Record<OverrideKind, [string, string]> = {
  own_hours: ['Own days and hours (replace the role’s week)', 'أيام وساعات خاصة (بدل أسبوع الدور)'],
  other_role: ['Works another role on these days', 'يعمل بدور آخر في هذه الأيام'],
  time_off: ['Not working (time off)', 'لا يعمل (إجازة)'],
};
const blankOverride = (userId: string): MemberSchedule => ({ user_id: userId, role_id: null, mode: 'work', level: null, days: [4], start_time: '08:00', end_time: '16:00', valid_from: null, valid_to: null, note: null });

export function MemberSchedulePanel({ workspaceId, userId, config, onClose }: { workspaceId: string; userId: string; config: WorkspaceConfig; onClose?: () => void }) {
  const isAr = useIsAr();
  const { cov, error, notice, busy, save } = useCoverage(workspaceId);
  const canCapacity = scopeRank(config.my_permissions['workspace.capacity.manage']) > 0;
  const canMembers = scopeRank(config.my_permissions['workspace.members.manage']) > 0;
  const member = config.members.find((m) => m.user_id === userId);
  const [edit, setEdit] = useState<MemberSchedule | null>(null);
  const [kind, setKind] = useState<OverrideKind>('own_hours');
  const [phone, setPhone] = useState('');
  const savedPhone = cov?.member_profiles.find((p) => p.user_id === userId)?.work_whatsapp ?? null;
  useEffect(() => { setPhone(ksaDisplay(savedPhone)); }, [savedPhone]);
  const roleName = useCallback((id: string | null) => nameOf(isAr, config.roles.find((r) => r.id === id)) || (isAr ? 'دور' : 'a role'), [config.roles, isAr]);
  const rows = useMemo(() => (cov?.member_schedules ?? []).filter((s) => s.user_id === userId), [cov, userId]);
  const roleWeek = (cov?.roles ?? []).filter((r) => member?.role_ids.includes(r.role_id) && r.coverage !== 'none');
  if (!member) return null;
  const phoneCanon = ksaMobile(phone);
  const phoneBad = phone.trim() !== '' && !phoneCanon;
  const problems = edit ? overrideProblems(edit, isAr) : [];
  const submit = async () => {
    if (!edit) return;
    const payload = { ...edit, mode: kind === 'time_off' ? 'off' : 'work', role_id: kind === 'other_role' ? edit.role_id : null, end_time: edit.end_time === '00:00' ? '24:00' : edit.end_time };
    if (await save('member_schedule_save', payload)) setEdit(null);
  };
  return (
    <Panel title={`${nameOf(isAr, member)} — ${isAr ? 'الجدول والرقم' : 'schedule and number'}`}
      hint={isAr ? 'جدول الشخص يتبع أدواره، إلا إذا حددت له أياماً وساعات خاصة (مؤقتة بتاريخ أو أسبوعية)، أو دوراً آخر في أيام محددة، أو إجازة.'
        : 'A person follows their roles’ week unless you give them their own days and hours (dated or every week), another role on certain days, or time off.'}
      actions={onClose ? <Button tone="secondary" onClick={onClose}>{isAr ? 'إغلاق' : 'Close'}</Button> : undefined}>
      <Messages error={error} notice={notice} />
      {!cov ? <p role="status" className="text-sm text-charcoal/50">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p> : <>
        <div className="mb-4 grid gap-1 text-sm">
          <p className="text-xs font-semibold text-charcoal/70">{isAr ? 'أسبوع الأدوار' : 'Their roles’ week'}</p>
          {roleWeek.length ? roleWeek.map((r) => <p key={r.role_id} className="text-charcoal/80"><b>{nameOf(isAr, r)}</b> · {coverageLabel(r.coverage, isAr)} · {r.schedules.map((s) => rangeLabel(s, isAr)).join(isAr ? '؛ ' : '; ') || '—'}</p>)
            : <p className="text-charcoal/50">{isAr ? 'لا يحمل دوراً يُحتسب تغطية.' : 'Holds no role that counts as coverage.'}</p>}
        </div>
        <p className="text-xs font-semibold text-charcoal/70 mb-1">{isAr ? 'الاستثناءات' : 'Overrides'}</p>
        {!rows.length ? <Empty>{isAr ? 'لا استثناءات — يتبع أسبوع أدواره.' : 'No overrides — follows their roles’ week.'}</Empty> : (
          <ul className="divide-y divide-sand/40 text-sm mb-2">
            {rows.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">{overrideLabel(s, roleName, isAr)}{s.note ? <span className="text-charcoal/50"> · {s.note}</span> : null}</span>
                {canCapacity && <span className="flex gap-2">
                  <Button tone="secondary" onClick={() => { setKind(overrideKind(s)); setEdit({ ...s, start_time: hhmm(s.start_time), end_time: hhmm(s.end_time, true) }); }}>{isAr ? 'تعديل' : 'Edit'}</Button>
                  <Button tone="danger" label={isAr ? 'حذف' : 'Delete'} disabled={busy} onClick={() => void save('member_schedule_delete', { id: s.id })}><Trash2 size={15} /></Button>
                </span>}
              </li>
            ))}
          </ul>
        )}
        {canCapacity && !edit && <Button tone="secondary" onClick={() => { setKind('own_hours'); setEdit(blankOverride(userId)); }}><CalendarClock size={15} />{isAr ? 'إضافة استثناء' : 'Add an override'}</Button>}
        {edit && (
          <div className="mt-3 border-t border-sand/50 pt-3 grid gap-3">
            <Field label={isAr ? 'النوع' : 'Kind'}>
              <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as OverrideKind)}>
                {(Object.keys(KIND_LABEL) as OverrideKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k][isAr ? 1 : 0]}</option>)}
              </select>
            </Field>
            {kind === 'other_role' && <Field label={isAr ? 'الدور' : 'Role'}>
              <select className={inputClass} value={edit.role_id ?? ''} onChange={(e) => setEdit({ ...edit, role_id: e.target.value || null })}>
                <option value="">{isAr ? 'اختر الدور…' : 'Choose the role…'}</option>
                {(cov.roles ?? []).filter((r) => r.coverage !== 'none').map((r) => <option key={r.role_id} value={r.role_id}>{nameOf(isAr, r)} · {coverageLabel(r.coverage, isAr)}</option>)}
              </select>
            </Field>}
            {kind !== 'time_off' && <Field label={isAr ? 'المستوى' : 'Level'}>
              <select className={inputClass} value={edit.level ?? ''} onChange={(e) => setEdit({ ...edit, level: (e.target.value || null) as ShiftLevel | null })}>
                <option value="">{isAr ? 'مستوى الدور' : 'The role’s level'}</option>
                {LEVELS.map(([v, en, ar]) => <option key={v} value={v}>{isAr ? ar : en}</option>)}
              </select>
            </Field>}
            <RangeFields value={edit} onChange={(v) => setEdit({ ...edit, ...v })} />
            <div className="grid grid-cols-2 gap-2 max-w-sm">
              <Field label={isAr ? 'من تاريخ (اختياري)' : 'From date (optional)'}><input type="date" className={inputClass} value={edit.valid_from ?? ''} onChange={(e) => setEdit({ ...edit, valid_from: e.target.value || null })} /></Field>
              <Field label={isAr ? 'إلى تاريخ (اختياري)' : 'To date (optional)'}><input type="date" className={inputClass} value={edit.valid_to ?? ''} onChange={(e) => setEdit({ ...edit, valid_to: e.target.value || null })} /></Field>
            </div>
            <p className="text-xs text-charcoal/50">{isAr ? 'بلا تواريخ يتكرر كل أسبوع. الأيام والساعات الخاصة المؤرخة تتقدم على الأسبوعية في أيامها.' : 'Without dates it repeats every week. Dated own hours take precedence over weekly ones on their days.'}</p>
            <Field label={isAr ? 'ملاحظة' : 'Note'}><input className={inputClass} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value || null })} /></Field>
            {problems.length > 0 && <p role="alert" className="text-xs text-red-700">{problems.join(' ')}</p>}
            <div className="flex gap-2 justify-end">
              <Button tone="secondary" onClick={() => setEdit(null)}>{isAr ? 'إلغاء' : 'Cancel'}</Button>
              <Button disabled={busy || problems.length > 0} onClick={() => void submit()}><Save size={15} />{isAr ? 'حفظ' : 'Save'}</Button>
            </div>
          </div>
        )}
        <div className="mt-5 border-t border-sand/50 pt-4 grid gap-2 max-w-md">
          <Field label={isAr ? 'رقم واتساب العمل / الشخصي' : 'Work / personal WhatsApp number'}>
            <input className={inputClass} dir="ltr" inputMode="tel" placeholder="05X XXX XXXX" disabled={!canMembers} value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={phoneBad} />
          </Field>
          <p className="text-xs text-charcoal/50">{isAr ? 'يُحفظ فقط: لا تسجيل ولا متابعة ولا معايير على هذا الرقم.' : 'Stored only: no capture, tracking or standards apply to this number.'}</p>
          {phoneBad && <p role="alert" className="text-xs text-red-700">{isAr ? 'أدخل رقم جوال سعودي (05XXXXXXXX).' : 'Enter a Saudi mobile number (05XXXXXXXX).'}</p>}
          {canMembers && <div><Button tone="secondary" disabled={busy || phoneBad || (phoneCanon ?? null) === savedPhone} onClick={() => void save('member_profile_save', { user_id: userId, work_whatsapp: phoneCanon })}><Phone size={15} />{isAr ? 'حفظ الرقم' : 'Save number'}</Button></div>}
        </div>
      </>}
    </Panel>
  );
}

// ---------------------------------------------------------------- Coverage tab: the week view
const SOURCE_LABEL: Record<string, [string, string]> = { role_default: ['', ''], personal: ['own hours', 'ساعات خاصة'], role_on_day: ['other role', 'دور آخر'] };

export function WeekPanel({ cov, people }: { cov: CoverageConfig; people: WorkspaceConfig['members'] }) {
  const isAr = useIsAr();
  const tz = cov.settings.timezone;
  const days = useMemo(() => weekView(cov, tz), [cov, tz]);
  const person = (id: string) => nameOf(isAr, people.find((p) => p.user_id === id)) || (isAr ? 'شخص' : 'Someone');
  const fmtDay = new Intl.DateTimeFormat(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
  return (
    <Panel title={isAr ? 'الأسبوع: من على رأس الدوام ومتى' : 'The week: who is on duty when'}
      hint={isAr ? `الأيام السبعة القادمة بتوقيت ${tz}، محسوبة من جداول الأدوار والاستثناءات والإجازات والغياب.` : `The next seven days, ${tz} time, from the roles’ schedules, people’s overrides, holidays and absences.`}>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {days.map((d) => (
          <li key={d.date} className="border border-sand/50 rounded-xl p-3 text-sm min-w-0">
            <p className="font-bold text-chocolate mb-1">{fmtDay.format(new Date(d.date + 'T12:00:00Z'))}</p>
            {d.closures.map((c) => <p key={c.id ?? c.label} className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2 py-1 mb-1">{c.label}{c.from_time ? ` · ${hhmm(c.from_time)}–${hhmm(c.to_time, true)}` : ` · ${isAr ? 'اليوم كاملاً' : 'whole day'}`}{c.coverage ? ` · ${coverageLabel(c.coverage, isAr)}` : ''}</p>)}
            {d.lanes.map((lane) => (
              <div key={lane.coverage} className="mt-1.5">
                <p className="text-xs font-semibold text-charcoal/70">{coverageLabel(lane.coverage, isAr)}{lane.hours.length ? <> · <bdi dir="ltr" className="font-normal">{lane.hours.map((h) => `${h.from}–${h.to}`).join(', ')}</bdi></> : null}</p>
                {!lane.people.length ? <p className={`text-xs ${lane.hours.length ? 'text-amber-700' : 'text-charcoal/40'}`}>{lane.hours.length ? (isAr ? 'لا أحد على رأس الدوام' : 'Nobody on duty') : '—'}</p> : (
                  <ul className="flex flex-wrap gap-1 mt-0.5">
                    {lane.people.map((p, i) => (
                      <li key={i} className={`text-xs rounded-lg px-2 py-0.5 border ${p.level === 'backup' ? 'border-sand text-charcoal/60' : 'border-copper/30 bg-copper/5 text-charcoal'}`}>
                        {person(p.user_id)} <bdi dir="ltr">{p.from}–{p.to}</bdi>
                        {p.level === 'backup' ? ` · ${isAr ? 'احتياطي' : 'backup'}` : ''}
                        {SOURCE_LABEL[p.source]?.[0] ? ` · ${SOURCE_LABEL[p.source]![isAr ? 1 : 0]}` : ''}
                        {p.covering ? ` · ${isAr ? 'يغطي' : 'covering'} ${person(p.covering)}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            {d.absences.length > 0 && <p className="text-xs text-charcoal/50 mt-1.5">{isAr ? 'غياب: ' : 'Absent: '}{d.absences.map((a) => person(a.user_id)).join(isAr ? '، ' : ', ')}</p>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
