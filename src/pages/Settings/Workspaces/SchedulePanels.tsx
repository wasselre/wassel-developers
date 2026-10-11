/**
 * Working schedules and duties (docs/level-zero.md, "Duty roster"): a role's
 * default week of blocks, each with days, hours and duties (Roles tab); a
 * person's overrides — own hours, another role on certain days (with that
 * role's duties), duties added or removed, time off — and their work WhatsApp
 * number (Members tab). The weekly roster and the right-now panel live in
 * DutyRoster.tsx (Coverage tab). Everything is saved through
 * alk_coverage_save, which checks permissions and writes the audit log.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Phone, Plus, Save, Trash2 } from 'lucide-react';
import { loadCoverage, saveCoverage } from '@/lib/access/client';
import { scopeRank } from '@/lib/access/types';
import type { CoverageAction, CoverageConfig, DutyKey, MemberSchedule, RoleCoverage, ScheduleRange, WorkspaceConfig } from '@/lib/access/types';
import {
  DAY_NAMES, coverageLabel, dayShort, hhmm, ksaDisplay, ksaMobile, overrideKind, overrideLabel, overrideMode, overrideProblems, rangeLabel, rangeProblems,
  type OverrideKind,
} from '@/lib/levelZero/schedules';
import { DUTY_KEYS, DUTY_TONE, INBOUND_DUTIES, dutiesLabel, dutyLabel, sortDuties } from '@/lib/levelZero/duties';
import { Button, Empty, Field, Panel, inputClass, nameOf, useIsAr } from './ui';
import { MemberManyChatEmail } from './ManyChatSection';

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

/** Duty chips (multi-select). */
export function DutyPicker({ value, onChange, disabled, label }: { value: DutyKey[]; onChange: (d: DutyKey[]) => void; disabled?: boolean; label: string }) {
  const isAr = useIsAr();
  return (
    <fieldset className="flex flex-wrap gap-1.5" aria-label={label} disabled={disabled}>
      {DUTY_KEYS.map((d) => {
        const on = value.includes(d);
        return <button key={d} type="button" aria-pressed={on} title={dutyLabel(d, isAr)} onClick={() => onChange(sortDuties(on ? value.filter((x) => x !== d) : [...value, d]))}
          className={`px-2.5 py-1.5 rounded-lg text-xs border ${on ? `${DUTY_TONE[d]} font-semibold` : 'bg-white border-sand text-charcoal/45'} disabled:opacity-50`}>
          {on ? '✓ ' : ''}{dutyLabel(d, isAr, true)}</button>;
      })}
    </fieldset>
  );
}

/** Read-only duty chips. */
export function DutyChips({ duties, size = 'xs' }: { duties: readonly string[]; size?: 'xs' | 'sm' }) {
  const isAr = useIsAr();
  return <span className="inline-flex flex-wrap gap-1">{sortDuties(duties).map((d) => (
    <span key={d} className={`${size === 'xs' ? 'text-[11px] px-1.5 py-0.5' : 'text-xs px-2 py-0.5'} rounded-md border ${DUTY_TONE[d]}`}>{dutyLabel(d, isAr, true)}</span>))}</span>;
}

const COVERAGE_DUTIES: Record<RoleCoverage, DutyKey[]> = { customer_service: INBOUND_DUTIES, sales: DUTY_KEYS, none: [] };
const unionDuties = (ranges: ReadonlyArray<{ duties?: DutyKey[] }>) => sortDuties([...new Set(ranges.flatMap((s) => s.duties ?? []))]);

// ---------------------------------------------------------------- Roles tab: the role's default blocks and duties
export function RoleSchedulePanel({ workspaceId, roleId, config }: { workspaceId: string; roleId: string; config: WorkspaceConfig }) {
  const isAr = useIsAr();
  const { cov, error, notice, busy, save } = useCoverage(workspaceId);
  const can = scopeRank(config.my_permissions['workspace.capacity.manage']) > 0;
  const role = cov?.roles.find((r) => r.role_id === roleId);
  const [coverage, setCoverage] = useState<RoleCoverage>('none');
  const [ranges, setRanges] = useState<ScheduleRange[]>([]);
  useEffect(() => {
    if (!role) return;
    setCoverage(role.coverage);
    setRanges(role.schedules.map((s) => ({ days: s.days, start_time: hhmm(s.start_time), end_time: hhmm(s.end_time, true), duties: sortDuties(s.duties ?? []) })));
  }, [role]);
  const problems = [...ranges.flatMap((r) => rangeProblems(r, isAr)),
    ...(ranges.some((r) => !(r.duties ?? []).length) ? [isAr ? 'اختر مهمة واحدة على الأقل لكل نطاق.' : 'Choose at least one duty for every block.'] : [])];
  if (!cov) return error ? <Messages error={error} notice="" /> : <p role="status" className="text-sm text-charcoal/50">{isAr ? 'جارٍ تحميل الجدول…' : 'Loading the schedule…'}</p>;
  if (!role) return null;
  return (
    <Panel title={isAr ? 'الجدول الافتراضي والمهام' : 'Default schedule and duties'}
      hint={isAr ? 'أيام وساعات هذا الدور كل أسبوع ومهام كل نطاق: من يحمل الدور يتولى هذه المهام في هذه الأوقات، ما لم يُغيَّر له ذلك في تبويب الأعضاء. لا يوجد احتياطي: كل من يحمل المهمة مسؤول عنها. الإجازات والغياب تُطبَّق تلقائياً.'
        : 'The days and hours this role works every week and the duties of each block: everyone holding the role holds these duties then, unless Members changes it for them. There are no backups: everyone holding a duty is responsible for it. Holidays and absences still apply.'}
      actions={can ? <Button disabled={busy || problems.length > 0} onClick={() => void save('role_schedule_save', {
        role_id: roleId, coverage, level: 'primary',
        ranges: ranges.map((r) => ({ days: r.days, start_time: r.start_time, end_time: r.end_time === '00:00' ? '24:00' : r.end_time, duties: r.duties ?? [] })) })}><Save size={15} />{isAr ? 'حفظ الجدول' : 'Save schedule'}</Button> : undefined}>
      <Messages error={error} notice={notice} />
      {!ranges.length ? <Empty>{isAr ? 'لا أيام عمل لهذا الدور.' : 'No working days for this role.'}</Empty> : (
        <ul className="grid gap-3">
          {ranges.map((r, i) => (
            <li key={i} className="border border-sand/50 rounded-xl p-3 grid gap-2">
              <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold text-charcoal min-w-0">{rangeLabel(r, isAr)}</span>
                {can && <Button tone="danger" label={isAr ? 'إزالة النطاق' : 'Remove block'} onClick={() => setRanges(ranges.filter((_, j) => j !== i))}><Trash2 size={15} /></Button>}</div>
              <RangeFields value={r} disabled={!can} onChange={(v) => setRanges(ranges.map((x, j) => (j === i ? { ...x, ...v } : x)))} />
              <div className="grid gap-1">
                <span className="text-xs font-semibold text-charcoal/70">{isAr ? 'المهام في هذا النطاق' : 'Duties in this block'}</span>
                <DutyPicker value={r.duties ?? []} disabled={!can} label={isAr ? 'المهام في هذا النطاق' : 'Duties in this block'} onChange={(duties) => setRanges(ranges.map((x, j) => (j === i ? { ...x, duties } : x)))} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && <p role="alert" className="text-xs text-red-700 mt-2">{[...new Set(problems)].join(' ')}</p>}
      {can && <div className="mt-3"><Button tone="secondary" onClick={() => setRanges([...ranges, { days: [0, 1, 2, 3, 4], start_time: '08:00', end_time: '16:00', duties: COVERAGE_DUTIES[coverage].length ? COVERAGE_DUTIES[coverage] : ['own_followups'] }])}><Plus size={15} />{isAr ? 'نطاق أيام وساعات' : 'Days and hours'}</Button></div>}
      <details className="mt-4 text-xs text-charcoal/60">
        <summary className="cursor-pointer">{isAr ? 'للإجازات والتقارير' : 'For holidays and reports'}</summary>
        <div className="mt-2 max-w-sm grid gap-1">
          <Field label={isAr ? 'يُحتسب الدور ضمن' : 'The role counts as'}>
            <select className={inputClass} disabled={!can} value={coverage} onChange={(e) => setCoverage(e.target.value as RoleCoverage)}>
              {(['customer_service', 'sales', 'none'] as RoleCoverage[]).map((c) => <option key={c} value={c}>{coverageLabel(c, isAr)}</option>)}
            </select>
          </Field>
          <p>{isAr ? 'إغلاق «خدمة العملاء» أو «المبيعات» في التغطية يزيل نطاقات هذا الدور فقط؛ المسؤولية تأتي من المهام.' : 'A closure for “Customer service” or “Sales” in Coverage removes this role’s blocks only; responsibility comes from the duties.'}</p>
        </div>
      </details>
      <p className="text-xs text-charcoal/50 mt-3">{isAr ? `${role.holders} شخص يحمل هذا الدور.` : `${role.holders} ${role.holders === 1 ? 'person holds' : 'people hold'} this role.`}</p>
    </Panel>
  );
}

// ---------------------------------------------------------------- Members tab: a person's schedule, duties and number
const KIND_LABEL: Record<OverrideKind, [string, string]> = {
  add_duties: ['Takes extra duties on these days and hours', 'يتولى مهام إضافية في هذه الأيام والساعات'],
  remove_duties: ['Drops duties on these days and hours', 'لا يتولى مهام في هذه الأيام والساعات'],
  other_role: ['Works another role on these days (its duties)', 'يعمل بدور آخر في هذه الأيام (بمهامه)'],
  own_hours: ['Own days and hours (replace the roles’ week)', 'أيام وساعات خاصة (بدل أسبوع الأدوار)'],
  time_off: ['Not working (time off)', 'لا يعمل (إجازة)'],
};
const blankOverride = (userId: string): MemberSchedule => ({ user_id: userId, role_id: null, mode: 'add', level: null, days: [4], start_time: '08:00', end_time: '16:00',
  valid_from: null, valid_to: null, note: null, duties: ['inbound_calls'] });

export function MemberSchedulePanel({ workspaceId, userId, config, onClose }: { workspaceId: string; userId: string; config: WorkspaceConfig; onClose?: () => void }) {
  const isAr = useIsAr();
  const { cov, error, notice, busy, save } = useCoverage(workspaceId);
  const canCapacity = scopeRank(config.my_permissions['workspace.capacity.manage']) > 0;
  const canMembers = scopeRank(config.my_permissions['workspace.members.manage']) > 0;
  const member = config.members.find((m) => m.user_id === userId);
  const [edit, setEdit] = useState<MemberSchedule | null>(null);
  const [kind, setKind] = useState<OverrideKind>('add_duties');
  const [phone, setPhone] = useState('');
  const savedPhone = cov?.member_profiles.find((p) => p.user_id === userId)?.work_whatsapp ?? null;
  useEffect(() => { setPhone(ksaDisplay(savedPhone)); }, [savedPhone]);
  const roleName = useCallback((id: string | null) => nameOf(isAr, config.roles.find((r) => r.id === id)) || (isAr ? 'دور' : 'a role'), [config.roles, isAr]);
  const rows = useMemo(() => (cov?.member_schedules ?? []).filter((s) => s.user_id === userId), [cov, userId]);
  const roleWeek = (cov?.roles ?? []).filter((r) => member?.role_ids.includes(r.role_id) && r.schedules.length);
  if (!member) return null;
  const phoneCanon = ksaMobile(phone);
  const phoneBad = phone.trim() !== '' && !phoneCanon;
  const draft: MemberSchedule | null = edit ? { ...edit, mode: overrideMode(kind), role_id: kind === 'other_role' ? edit.role_id : null } : null;
  const problems = draft ? overrideProblems(draft, isAr) : [];
  const inherits = kind === 'own_hours' || kind === 'other_role';
  const inherited = (k: OverrideKind, roleId: string | null) => (k === 'other_role'
    ? unionDuties(cov?.roles.find((r) => r.role_id === roleId)?.schedules ?? []) : unionDuties(roleWeek.flatMap((r) => r.schedules)));
  const submit = async () => {
    if (!draft) return;
    const payload = { ...draft, level: null, duties: kind === 'time_off' ? null : draft.duties ?? null, end_time: draft.end_time === '00:00' ? '24:00' : draft.end_time };
    if (await save('member_schedule_save', payload)) setEdit(null);
  };
  return (
    <Panel title={`${nameOf(isAr, member)} — ${isAr ? 'الجدول والمهام والرقم' : 'schedule, duties and number'}`}
      hint={isAr ? 'الشخص يتولى مهام أدواره في أوقاتها، إلا إذا أضفت له مهام أو أزلتها، أو جعلته يعمل بدور آخر في أيام محددة، أو حددت له أياماً وساعات خاصة، أو إجازة — مؤقتة بتاريخ أو أسبوعية.'
        : 'A person holds their roles’ duties in their hours unless you add or remove duties, have them work another role on certain days, give them their own days and hours, or time off — dated or every week.'}
      actions={onClose ? <Button tone="secondary" onClick={onClose}>{isAr ? 'إغلاق' : 'Close'}</Button> : undefined}>
      <Messages error={error} notice={notice} />
      {!cov ? <p role="status" className="text-sm text-charcoal/50">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p> : <>
        <div className="mb-4 grid gap-1.5 text-sm">
          <p className="text-xs font-semibold text-charcoal/70">{isAr ? 'أسبوع أدواره ومهامه' : 'Their roles’ week and duties'}</p>
          {roleWeek.length ? roleWeek.map((r) => (
            <div key={r.role_id} className="grid gap-1">
              <b className="text-charcoal/80">{nameOf(isAr, r)}</b>
              {r.schedules.map((s, i) => <p key={i} className="flex flex-wrap items-center gap-1.5 text-charcoal/70"><span>{rangeLabel(s, isAr)}</span><DutyChips duties={s.duties ?? []} /></p>)}
            </div>))
            : <p className="text-charcoal/50">{isAr ? 'لا تحمل أدواره مهام في الجدول.' : 'Their roles hold no duties on the schedule.'}</p>}
        </div>
        <p className="text-xs font-semibold text-charcoal/70 mb-1">{isAr ? 'الاستثناءات' : 'Overrides'}</p>
        {!rows.length ? <Empty>{isAr ? 'لا استثناءات — يتبع أسبوع أدواره.' : 'No overrides — follows their roles’ week.'}</Empty> : (
          <ul className="divide-y divide-sand/40 text-sm mb-2">
            {rows.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">{overrideLabel(s, roleName, isAr)}{s.note ? <span className="text-charcoal/50"> · {s.note}</span> : null}</span>
                {canCapacity && <span className="flex gap-2">
                  <Button tone="secondary" onClick={() => { setKind(overrideKind(s)); setEdit({ ...s, start_time: hhmm(s.start_time), end_time: hhmm(s.end_time, true), duties: s.duties ? sortDuties(s.duties) : null }); }}>{isAr ? 'تعديل' : 'Edit'}</Button>
                  <Button tone="danger" label={isAr ? 'حذف' : 'Delete'} disabled={busy} onClick={() => void save('member_schedule_delete', { id: s.id })}><Trash2 size={15} /></Button>
                </span>}
              </li>
            ))}
          </ul>
        )}
        {canCapacity && !edit && <Button tone="secondary" onClick={() => { setKind('add_duties'); setEdit(blankOverride(userId)); }}><CalendarClock size={15} />{isAr ? 'إضافة استثناء' : 'Add an override'}</Button>}
        {edit && (
          <div className="mt-3 border-t border-sand/50 pt-3 grid gap-3">
            <Field label={isAr ? 'النوع' : 'Kind'}>
              <select className={inputClass} value={kind} onChange={(e) => {
                const k = e.target.value as OverrideKind; setKind(k);
                setEdit({ ...edit, duties: k === 'add_duties' || k === 'remove_duties' ? (edit.duties?.length ? edit.duties : ['inbound_calls']) : k === 'time_off' ? null : null });
              }}>
                {(Object.keys(KIND_LABEL) as OverrideKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k][isAr ? 1 : 0]}</option>)}
              </select>
            </Field>
            {kind === 'other_role' && <Field label={isAr ? 'الدور' : 'Role'}>
              <select className={inputClass} value={edit.role_id ?? ''} onChange={(e) => setEdit({ ...edit, role_id: e.target.value || null })}>
                <option value="">{isAr ? 'اختر الدور…' : 'Choose the role…'}</option>
                {(cov.roles ?? []).filter((r) => unionDuties(r.schedules).length).map((r) => <option key={r.role_id} value={r.role_id}>{nameOf(isAr, r)} · {dutiesLabel(unionDuties(r.schedules), isAr)}</option>)}
              </select>
            </Field>}
            {kind !== 'time_off' && <div className="grid gap-1.5">
              {inherits && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.duties == null}
                onChange={(e) => setEdit({ ...edit, duties: e.target.checked ? null : inherited(kind, edit.role_id) })} />
                {kind === 'other_role' ? (isAr ? 'مهام ذلك الدور' : 'That role’s duties') : (isAr ? 'مهام أدواره' : 'Their roles’ duties')}
                {edit.duties == null && <DutyChips duties={inherited(kind, edit.role_id)} />}</label>}
              {(!inherits || edit.duties != null) && <>
                <span className="text-xs font-semibold text-charcoal/70">{kind === 'remove_duties' ? (isAr ? 'المهام التي لا يتولاها' : 'Duties they drop') : kind === 'add_duties' ? (isAr ? 'المهام الإضافية' : 'Duties they take') : (isAr ? 'المهام' : 'Duties')}</span>
                <DutyPicker value={edit.duties ?? []} label={isAr ? 'المهام' : 'Duties'} onChange={(duties) => setEdit({ ...edit, duties })} />
              </>}
            </div>}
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
        <MemberManyChatEmail workspaceId={workspaceId} userId={userId} canEdit={canMembers} />
      </>}
    </Panel>
  );
}
