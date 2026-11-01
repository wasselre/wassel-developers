/**
 * Working schedules (docs/level-zero.md, "Working schedules" and "Duty
 * roster"): each Sales role has a default week of blocks with duties; a person
 * may work their own hours, another role on certain days, add or remove
 * duties, or take time off (dated or recurring). The database decides who
 * holds which duty when (ws_roster / duty_holders); this module only formats
 * what app_coverage_workspace returns and checks drafts before they are saved.
 * The week per person and day: duties.ts (rosterGrid).
 */
import type { MemberSchedule, RoleCoverage, ScheduleRange } from '@/lib/access/types';
import { dutiesLabel } from './duties';

export const DAY_NAMES: ReadonlyArray<readonly [string, string, string, string]> = [
  ['Sun', 'Sunday', 'الأحد', 'أحد'], ['Mon', 'Monday', 'الإثنين', 'إثنين'], ['Tue', 'Tuesday', 'الثلاثاء', 'ثلاثاء'], ['Wed', 'Wednesday', 'الأربعاء', 'أربعاء'],
  ['Thu', 'Thursday', 'الخميس', 'خميس'], ['Fri', 'Friday', 'الجمعة', 'جمعة'], ['Sat', 'Saturday', 'السبت', 'سبت'],
];
export const dayShort = (d: number, isAr: boolean) => (isAr ? DAY_NAMES[d]![2] : DAY_NAMES[d]![0]);

export const COVERAGE_LABEL: Record<RoleCoverage, [string, string]> = {
  customer_service: ['Customer service', 'خدمة العملاء'], sales: ['Sales', 'المبيعات'], none: ['Not counted as coverage', 'لا تُحتسب تغطية'],
};
export const coverageLabel = (c: RoleCoverage | null | undefined, isAr: boolean) => (c ? COVERAGE_LABEL[c][isAr ? 1 : 0] : '—');

/** "08:00:00" → "08:00"; a midnight end is shown as 24:00. */
export const hhmm = (t: string | null | undefined, end = false) => {
  if (!t) return '';
  const v = t.slice(0, 5);
  return end && (v === '00:00' || t.startsWith('24:')) ? '24:00' : v;
};

/** Days as words: consecutive days are joined (Sun–Thu), "every day" for all seven. */
export function daysLabel(days: readonly number[], isAr: boolean): string {
  const set = [...new Set(days)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  if (set.length === 7) return isAr ? 'كل الأيام' : 'every day';
  if (!set.length) return '—';
  const runs: number[][] = [];
  for (const d of set) {
    const last = runs[runs.length - 1];
    if (last && d === last[last.length - 1]! + 1) last.push(d); else runs.push([d]);
  }
  return runs.map((r) => (r.length >= 3 ? `${dayShort(r[0]!, isAr)}–${dayShort(r[r.length - 1]!, isAr)}` : r.map((d) => dayShort(d, isAr)).join(isAr ? '، ' : ', ')))
    .join(isAr ? '، ' : ', ');
}

export const rangeLabel = (r: Pick<ScheduleRange, 'days' | 'start_time' | 'end_time'>, isAr: boolean) =>
  `${daysLabel(r.days, isAr)} · ${hhmm(r.start_time)}–${hhmm(r.end_time, true)}`;

/** Problems with a range before it is saved (the database checks again). */
export function rangeProblems(r: Pick<ScheduleRange, 'days' | 'start_time' | 'end_time'>, isAr: boolean): string[] {
  const out: string[] = [];
  if (!r.days.length) out.push(isAr ? 'اختر يوماً واحداً على الأقل.' : 'Choose at least one day.');
  const start = hhmm(r.start_time); const end = hhmm(r.end_time, true);
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) out.push(isAr ? 'أدخل وقت البداية والنهاية.' : 'Enter a start and an end time.');
  else if (end <= start) out.push(isAr ? 'النهاية بعد البداية (والوقت لا يتجاوز منتصف الليل).' : 'The end must be after the start (a range ends by midnight).');
  return out;
}

export type OverrideKind = 'own_hours' | 'other_role' | 'add_duties' | 'remove_duties' | 'time_off';
export const overrideKind = (m: Pick<MemberSchedule, 'mode' | 'role_id'>): OverrideKind =>
  (m.mode === 'off' ? 'time_off' : m.mode === 'add' ? 'add_duties' : m.mode === 'remove' ? 'remove_duties' : m.role_id ? 'other_role' : 'own_hours');
/** The mode stored for a kind. */
export const overrideMode = (k: OverrideKind): MemberSchedule['mode'] => (k === 'time_off' ? 'off' : k === 'add_duties' ? 'add' : k === 'remove_duties' ? 'remove' : 'work');

export function overrideProblems(m: MemberSchedule, isAr: boolean): string[] {
  const out = rangeProblems(m, isAr);
  const k = overrideKind(m);
  if (k === 'other_role' && !m.role_id) out.push(isAr ? 'اختر الدور.' : 'Choose the role.');
  if ((k === 'add_duties' || k === 'remove_duties') && !(m.duties ?? []).length) out.push(isAr ? 'اختر مهمة واحدة على الأقل.' : 'Choose at least one duty.');
  if (m.valid_from && m.valid_to && m.valid_to < m.valid_from) out.push(isAr ? 'تاريخ النهاية بعد تاريخ البداية.' : 'The end date must not be before the start date.');
  return out;
}

/** One sentence for a person's override, e.g. "Works as Customer service · Thu · 08:00–16:00 (every week)". */
export function overrideLabel(m: MemberSchedule, roleName: (id: string | null) => string, isAr: boolean): string {
  const k = overrideKind(m);
  const duties = m.duties?.length ? dutiesLabel(m.duties, isAr) : '';
  const what = k === 'time_off' ? (isAr ? 'إجازة / غير متاح' : 'Time off')
    : k === 'other_role' ? (isAr ? `يعمل بدور ${roleName(m.role_id)}` : `Works as ${roleName(m.role_id)}`) + (duties ? ` (${duties})` : '')
      : k === 'add_duties' ? (isAr ? `يضاف: ${duties}` : `Adds ${duties}`)
        : k === 'remove_duties' ? (isAr ? `يُزال: ${duties}` : `Removes ${duties}`)
          : (isAr ? 'ساعاته الخاصة' : 'Own hours') + (duties ? ` (${duties})` : '');
  const dated = m.valid_from || m.valid_to
    ? ` (${m.valid_from ?? '…'} → ${m.valid_to ?? '…'})` : (isAr ? ' (أسبوعياً)' : ' (every week)');
  return `${what} · ${rangeLabel(m, isAr)}${dated}`;
}

/** KSA mobile → 9665XXXXXXXX (as the database stores it), null when it is not one. */
export function ksaMobile(input: string | null | undefined): string | null {
  let d = (input ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('966')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^5\d{8}$/.test(d) ? `966${d}` : null;
}
/** 9665XXXXXXXX → 05X XXX XXXX for display. */
export const ksaDisplay = (canon: string | null | undefined) =>
  canon && /^9665\d{8}$/.test(canon) ? `0${canon.slice(3, 5)} ${canon.slice(5, 8)} ${canon.slice(8)}` : (canon ?? '');
