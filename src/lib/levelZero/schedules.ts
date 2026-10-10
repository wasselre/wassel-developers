/**
 * Working schedules (docs/level-zero.md, "Working schedules"): each Sales
 * role has a default week and a coverage kind; a person may work their own
 * hours, another role on certain days, or take time off (dated or recurring).
 * The database decides who is on duty (ws_duty / ws_on_shift); this module
 * only formats what alk_coverage_workspace returns and checks drafts before
 * they are saved.
 */
import type { Absence, Closure, CoverageConfig, CoverageKind, DutyWindow, MemberSchedule, RoleCoverage, ScheduleRange } from '@/lib/access/types';
import { tzOffsetMs } from '@/lib/access/zonedTime';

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

export type OverrideKind = 'own_hours' | 'other_role' | 'time_off';
export const overrideKind = (m: Pick<MemberSchedule, 'mode' | 'role_id'>): OverrideKind => (m.mode === 'off' ? 'time_off' : m.role_id ? 'other_role' : 'own_hours');

export function overrideProblems(m: MemberSchedule, isAr: boolean): string[] {
  const out = rangeProblems(m, isAr);
  if (overrideKind(m) === 'other_role' && !m.role_id) out.push(isAr ? 'اختر الدور.' : 'Choose the role.');
  if (m.valid_from && m.valid_to && m.valid_to < m.valid_from) out.push(isAr ? 'تاريخ النهاية بعد تاريخ البداية.' : 'The end date must not be before the start date.');
  return out;
}

/** One sentence for a person's override, e.g. "Covers Customer service · Thu · 08:00–16:00 (from 2027-01-05)". */
export function overrideLabel(m: MemberSchedule, roleName: (id: string | null) => string, isAr: boolean): string {
  const k = overrideKind(m);
  const what = k === 'time_off' ? (isAr ? 'إجازة / غير متاح' : 'Time off')
    : k === 'other_role' ? (isAr ? `يعمل بدور ${roleName(m.role_id)}` : `Works as ${roleName(m.role_id)}`)
      : (isAr ? 'ساعاته الخاصة' : 'Own hours');
  const level = m.level === 'backup' ? (isAr ? ' (احتياطي)' : ' (backup)') : '';
  const dated = m.valid_from || m.valid_to
    ? ` (${m.valid_from ?? '…'} → ${m.valid_to ?? '…'})` : (isAr ? ' (أسبوعياً)' : ' (every week)');
  return `${what}${level} · ${rangeLabel(m, isAr)}${dated}`;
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

// ---------------------------------------------------------------- the week view
export interface WeekPerson { user_id: string; from: string; to: string; level: 'primary' | 'backup'; source: DutyWindow['source']; role_id: string; covering?: string }
export interface WeekLane { coverage: CoverageKind; hours: Array<{ from: string; to: string }>; people: WeekPerson[] }
export interface WeekDay { date: string; dow: number; lanes: WeekLane[]; closures: Closure[]; absences: Absence[] }

const localParts = (iso: string, tz: string) => {
  const ms = Date.parse(iso);
  const local = new Date(ms + tzOffsetMs(ms, tz)).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
};
const endTime = (iso: string, tz: string, date: string) => {
  const p = localParts(iso, tz);
  return p.date > date ? '24:00' : p.time;
};

/** Seven days from week_from: per coverage kind, the roles' hours and who is on duty when (absent people shown with their cover). */
export function weekView(cov: Pick<CoverageConfig, 'duty' | 'role_hours' | 'closures' | 'absences' | 'week_from'>, tz: string): WeekDay[] {
  const start = localParts(cov.week_from, tz).date;
  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i += 1) {
    const date = new Date(Date.parse(start + 'T00:00:00Z') + i * 86400_000).toISOString().slice(0, 10);
    const dow = new Date(date + 'T00:00:00Z').getUTCDay();
    const lanes: WeekLane[] = (['customer_service', 'sales'] as CoverageKind[]).map((coverage) => {
      const hours = cov.role_hours.filter((h) => h.coverage === coverage && localParts(h.starts_at, tz).date === date)
        .map((h) => ({ from: localParts(h.starts_at, tz).time, to: endTime(h.ends_at, tz, date) }))
        .sort((a, b) => a.from.localeCompare(b.from));
      const merged: Array<{ from: string; to: string }> = [];
      for (const h of hours) {
        const last = merged[merged.length - 1];
        if (last && h.from <= last.to) last.to = h.to > last.to ? h.to : last.to; else merged.push({ ...h });
      }
      const people: WeekPerson[] = [];
      for (const d of cov.duty.filter((x) => x.coverage === coverage && localParts(x.starts_at, tz).date === date)) {
        const from = localParts(d.starts_at, tz).time; const to = endTime(d.ends_at, tz, date);
        const absence = cov.absences.find((a) => a.user_id === d.user_id && Date.parse(a.starts_at) <= Date.parse(d.starts_at) && Date.parse(d.starts_at) < Date.parse(a.ends_at));
        const p: WeekPerson = { user_id: absence?.cover_user_id ?? d.user_id, from, to, level: d.level, source: d.source, role_id: d.role_id };
        if (absence) { if (!absence.cover_user_id) continue; p.covering = d.user_id; }
        if (!people.some((x) => x.user_id === p.user_id && x.from === p.from && x.to === p.to)) people.push(p);
      }
      people.sort((a, b) => (a.level === b.level ? a.from.localeCompare(b.from) : a.level === 'primary' ? -1 : 1));
      return { coverage, hours: merged, people };
    });
    days.push({
      date, dow, lanes,
      closures: cov.closures.filter((c) => c.starts_on <= date && date <= c.ends_on),
      absences: cov.absences.filter((a) => localParts(a.starts_at, tz).date <= date && date <= localParts(a.ends_at, tz).date),
    });
  }
  return days;
}
