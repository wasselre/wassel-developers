/**
 * Short dates for table cells in the app's room (about 972 px at 1366): day, month and year without the weekday, so a
 * cell stays one line (P13.S5.1). A range says a shared month and year once («1–30 ديسمبر 2026», "1 Nov 2026 – 1 Nov 2027").
 */
const locale = (language: 'ar' | 'en') => (language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB');
const day = (value: unknown) => {
  const text = String(value ?? '').slice(0, 10), date = new Date(text + 'T00:00:00Z');
  return Number.isNaN(date.getTime()) ? null : date;
};
const format = (language: 'ar' | 'en') =>
  new Intl.DateTimeFormat(locale(language), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function shortDay(value: unknown, language: 'ar' | 'en'): string {
  const date = day(value);
  return date ? format(language).format(date) : String(value ?? '').slice(0, 10) || '—';
}

export function shortRange(from: unknown, to: unknown, language: 'ar' | 'en'): string {
  const start = day(from), end = day(to);
  if (!start) return end ? '– ' + format(language).format(end) : '—';
  if (!end) return format(language).format(start) + ' –';
  // formatRange is in every supported browser; this project's TypeScript library predates it.
  return (format(language) as Intl.DateTimeFormat & { formatRange: (a: Date, b: Date) => string }).formatRange(start, end);
}

/** A moment (an appointment, a next step) in Riyadh time: day, short month, the year only when it is not this year, and
 * the time («5 ديسمبر · 9:49 ص», "1 Jan 2020 · 12:17 pm"). */
export function shortMoment(value: unknown, language: 'ar' | 'en'): string {
  const date = new Date(String(value ?? ''));
  if (!value || Number.isNaN(date.getTime())) return '—';
  const zone = 'Asia/Riyadh', year = (d: Date) => new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: zone }).format(d);
  const dayText = new Intl.DateTimeFormat(locale(language), { day: 'numeric', month: 'short', ...(year(date) === year(new Date()) ? {} : { year: 'numeric' }), timeZone: zone }).format(date);
  const time = new Intl.DateTimeFormat(locale(language), { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone }).format(date);
  return dayText + ' · ' + time;
}
