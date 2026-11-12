/**
 * How the manager board writes numbers and times (B6): Latin digits everywhere, dates as
 * "الاثنين 16 نوفمبر · 4:30 م" in the board's own timezone, the year only when it is not this year.
 * Nothing here computes a figure; it only writes what the database returned.
 */
import { latinDigits } from '@/components/ui/standard/format';

export { latinDigits };

/** A count or a figure, with Latin digits and at most one decimal. */
export function n(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(Number(value));
}

/** Text from a shared helper that may carry Arabic-Indic digits, with Latin digits (B6.1). */
export const latin = (text: string) => latinDigits(text).replace(/\u066B/g, '.').replace(/\u066C/g, ',');

function parts(date: Date, timeZone: string, isAr: boolean, options: Intl.DateTimeFormatOptions) {
  const list = new Intl.DateTimeFormat(`${isAr ? 'ar-SA' : 'en-GB'}-u-ca-gregory-nu-latn`, { timeZone, ...options }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => latinDigits(list.find((p) => p.type === type)?.value ?? '');
  return get;
}

function valid(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "الاثنين 16 نوفمبر" in the timezone; the year is added when it is not this year (B6.4). */
export function day(iso: string | null | undefined, timeZone: string, isAr: boolean, now = new Date()): string {
  const date = valid(iso);
  if (!date) return '—';
  const get = parts(date, timeZone, isAr, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const thisYear = parts(now, timeZone, isAr, { year: 'numeric' })('year');
  const year = get('year');
  return `${get('weekday')} ${Number(get('day'))} ${get('month')}${year && year !== thisYear ? ` ${year}` : ''}`;
}

/** "الاثنين 16 نوفمبر · 4:30 م" (B6.3), or "—" when there is no time. */
export function when(iso: string | null | undefined, timeZone: string, isAr: boolean, now = new Date()): string {
  const date = valid(iso);
  if (!date) return '—';
  const get = parts(date, timeZone, isAr, { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${day(iso, timeZone, isAr, now)} · ${Number(get('hour'))}:${get('minute')} ${get('dayPeriod')}`;
}

/** A percentage written with a Latin digit and the % sign. */
export const pct = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${n(value)}%`);
