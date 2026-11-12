import { riyadhInputValue } from '@/lib/time/riyadhInput';
import type { StandardLanguage } from './language';

export const RIYADH_TIME_ZONE = 'Asia/Riyadh';
export const WEEKDAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] as const;
export const WEEKDAY_LETTERS = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'] as const;
export const WEEKDAY_SHORT_ENGLISH = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface QuickPick {
  label: string;
  value: string;
}

const DATE_VALUE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_VALUE = /^(\d{2}):(\d{2})$/;

function latinDigits(text: string) {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) & 15));
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function validYearMonth(year: number, month: number) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 0 || month > 11) {
    throw new RangeError('Expected a year and a zero-based month.');
  }
}

function warnInvalidValue(subject: string, value: string) {
  if (import.meta.env.DEV) console.warn(`${subject}: expected an ISO value; showing an empty field instead of "${value}".`);
}

export function dateParts(value: string) {
  const match = DATE_VALUE.exec(value);
  if (!match) throw new RangeError('Expected an ISO date in YYYY-MM-DD form.');
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (month < 0 || month > 11 || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError('Expected a valid calendar date.');
  }
  return { year, month, day };
}

const WITH_OFFSET = /T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/**
 * A saved moment with Z or ±hh:mm (how the database returns timestamptz) becomes Riyadh wall time before it is
 * split, so "2026-11-17T13:30:00+00:00" reads 4:30 م on the 17th, not 1:30 م. Values without an offset are already
 * Riyadh wall time and pass through unchanged.
 */
function riyadhWallValue(value: string) {
  return WITH_OFFSET.test(value.trim()) ? riyadhInputValue(value) : value;
}

export function normalizeDateValue(value: string | undefined, subject = 'DatePicker value') {
  if (!value) return '';
  const wall = riyadhWallValue(value);
  const leading = wall.slice(0, 10);
  try {
    dateParts(leading);
    return leading;
  } catch {
    warnInvalidValue(subject, value);
    return '';
  }
}

export function normalizeTimeValue(value: string | undefined, subject = 'TimePicker value') {
  if (!value) return '';
  const match = TIME_VALUE.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    warnInvalidValue(subject, value);
    return '';
  }
  return value;
}

export function normalizeDateTimeValue(value: string | undefined, subject = 'DateTimePicker value') {
  if (!value) return { date: '', time: '' };
  const wall = riyadhWallValue(value);
  const date = normalizeDateValue(wall, subject);
  const time = wall.length > 10 && wall[10] === 'T' ? wall.slice(11, 16) : '';
  const validTime = normalizeTimeValue(time, subject);
  if (!date || !validTime) {
    warnInvalidValue(subject, value);
    return { date: '', time: '' };
  }
  return { date, time: validTime };
}

export function dateValue(year: number, month: number, day: number) {
  validYearMonth(year, month);
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)) {
    throw new RangeError('Expected a valid calendar day.');
  }
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function fromDateValue(value: string) {
  dateParts(value);
  return new Date(`${value}T12:00:00+03:00`);
}

export function toDateValue(date: Date) {
  if (Number.isNaN(date.getTime())) throw new RangeError('Expected a valid Date.');
  const parts = new Intl.DateTimeFormat('en-CA-u-ca-gregory-nu-latn', {
    timeZone: RIYADH_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function toTimeValue(date: Date) {
  if (Number.isNaN(date.getTime())) throw new RangeError('Expected a valid Date.');
  const parts = new Intl.DateTimeFormat('en-GB-u-ca-gregory-nu-latn', {
    timeZone: RIYADH_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('hour')}:${part('minute')}`;
}

export function addDays(value: string, amount: number) {
  dateParts(value);
  if (!Number.isInteger(amount)) throw new RangeError('Expected a whole number of days.');
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function nextDays(now: Date, count = 7) {
  if (!Number.isInteger(count) || count < 0) throw new RangeError('Expected a non-negative day count.');
  const today = toDateValue(now);
  return Array.from({ length: count }, (_, index) => addDays(today, index));
}

export function quickPicks(now: Date, language: StandardLanguage = 'ar'): QuickPick[] {
  const today = toDateValue(now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const untilSunday = (7 - weekday) % 7 || 7;
  const labels = language === 'ar'
    ? ['اليوم', 'غداً', 'الأحد القادم', 'بعد أسبوع']
    : ['Today', 'Tomorrow', 'Next Sunday', 'Next week'];
  const picks = [
    { label: labels[0]!, value: today },
    { label: labels[1]!, value: addDays(today, 1) },
    { label: labels[2]!, value: addDays(today, untilSunday) },
    { label: labels[3]!, value: addDays(today, 7) },
  ];
  const seen = new Set<string>();
  return picks.filter((pick) => {
    if (seen.has(pick.value)) return false;
    seen.add(pick.value);
    return true;
  });
}

/** The seven days ending today, today first: the strip of a past-date picker (payment dates, report ranges). */
export function pastDays(now: Date, count = 7) {
  if (!Number.isInteger(count) || count < 0) throw new RangeError('Expected a non-negative day count.');
  const today = toDateValue(now);
  return Array.from({ length: count }, (_, index) => addDays(today, -index));
}

/** Quick choices for a past date: today, yesterday, two days ago and a week ago. */
export function pastQuickPicks(now: Date, language: StandardLanguage = 'ar'): QuickPick[] {
  const today = toDateValue(now);
  const labels = language === 'ar'
    ? ['اليوم', 'أمس', 'قبل يومين', 'قبل أسبوع']
    : ['Today', 'Yesterday', 'Two days ago', 'A week ago'];
  return [0, 1, 2, 7].map((back, index) => ({ label: labels[index]!, value: addDays(today, -back) }));
}

/** Past mode when asked (past), else when the latest allowed day is today or earlier; an explicit past={false} wins. */
export function pastMode(now: Date, past: boolean | undefined, max: string | undefined) {
  return past ?? Boolean(max && max <= toDateValue(now));
}

export function monthGrid(year: number, month: number): Array<string | null> {
  validYearMonth(year, month);
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const cells: Array<string | null> = Array.from({ length: firstWeekday }, () => null);
  for (let day = 1; day <= daysInMonth(year, month); day += 1) cells.push(dateValue(year, month, day));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function locale(language: StandardLanguage, calendar = 'gregory') {
  return `${language === 'ar' ? 'ar-SA' : 'en-GB'}-u-ca-${calendar}-nu-latn`;
}

function formattedParts(date: Date, includeYear: boolean, includeTime: boolean, language: StandardLanguage) {
  return new Intl.DateTimeFormat(locale(language), {
    timeZone: RIYADH_TIME_ZONE,
    weekday: includeTime ? 'long' : undefined,
    day: includeTime ? undefined : 'numeric',
    month: includeTime ? undefined : 'long',
    year: includeYear ? 'numeric' : undefined,
    hour: includeTime ? 'numeric' : undefined,
    minute: includeTime ? '2-digit' : undefined,
    hour12: includeTime ? true : undefined,
  }).formatToParts(date);
}

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) {
  return latinDigits(parts.find((item) => item.type === type)?.value ?? '');
}

export function formatDate(value: string, now = new Date(), language: StandardLanguage = 'ar') {
  const { year } = dateParts(value);
  const parts = formattedParts(fromDateValue(value), year !== Number(toDateValue(now).slice(0, 4)), false, language);
  const weekday = new Intl.DateTimeFormat(locale(language), {
    timeZone: RIYADH_TIME_ZONE,
    weekday: 'long',
  }).format(fromDateValue(value));
  const yearLine = year !== Number(toDateValue(now).slice(0, 4)) ? ` ${part(parts, 'year')}` : '';
  return `${weekday} ${Number(part(parts, 'day'))} ${part(parts, 'month')}${yearLine}`;
}

export function formatTime(value: string, language: StandardLanguage = 'ar') {
  const match = TIME_VALUE.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    throw new RangeError('Expected an ISO time in HH:mm form.');
  }
  const parts = formattedParts(new Date(`2000-01-01T${value}:00+03:00`), false, true, language);
  return `${Number(part(parts, 'hour'))}:${part(parts, 'minute')} ${part(parts, 'dayPeriod')}`;
}

export function formatFull(date: Date, now = new Date(), language: StandardLanguage = 'ar') {
  const value = toDateValue(date);
  const includeYear = value.slice(0, 4) !== toDateValue(now).slice(0, 4);
  const dateLine = formatDate(value, now, language);
  const timeParts = formattedParts(date, includeYear, true, language);
  return `${dateLine} · ${Number(part(timeParts, 'hour'))}:${part(timeParts, 'minute')} ${part(timeParts, 'dayPeriod')}`;
}

export function formatDateTime(date: string, time: string, now = new Date(), language: StandardLanguage = 'ar') {
  return `${formatDate(date, now, language)} · ${formatTime(time, language)}`;
}

export function formatMonth(year: number, month: number, language: StandardLanguage = 'ar') {
  validYearMonth(year, month);
  const parts = new Intl.DateTimeFormat(locale(language), {
    timeZone: RIYADH_TIME_ZONE,
    month: 'long',
    year: 'numeric',
  }).formatToParts(fromDateValue(dateValue(year, month, 1)));
  return `${part(parts, 'month')} ${part(parts, 'year')}`;
}

export function hijriLine(date: Date | string, language: StandardLanguage = 'ar') {
  const value = typeof date === 'string' ? fromDateValue(date) : date;
  if (Number.isNaN(value.getTime())) throw new RangeError('Expected a valid Date.');
  const parts = new Intl.DateTimeFormat(locale(language, 'islamic-umalqura'), {
    timeZone: RIYADH_TIME_ZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    numberingSystem: 'latn',
  }).formatToParts(value);
  return `${Number(part(parts, 'day'))} ${part(parts, 'month')} ${part(parts, 'year')}${language === 'ar' ? ' هـ' : ''}`;
}

export function lateWords(milliseconds: number, language: StandardLanguage = 'ar') {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '';
  const minutes = Math.max(1, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const days = Math.floor(milliseconds / 86_400_000);
  const amount = days || hours || minutes;
  const unit = days ? 'day' : hours ? 'hour' : 'minute';
  if (language === 'en') {
    const englishUnit = amount === 1 ? unit : `${unit}s`;
    return `${amount} ${englishUnit} late`;
  }
  if (unit === 'day') {
    if (amount === 1) return 'متأخرة يوماً';
    if (amount === 2) return 'متأخرة يومين';
    return `متأخرة ${amount} ${amount >= 3 && amount <= 10 ? 'أيام' : 'يوماً'}`;
  }
  if (unit === 'hour') {
    if (amount === 1) return 'متأخرة ساعة';
    if (amount === 2) return 'متأخرة ساعتين';
    return `متأخرة ${amount} ${amount >= 3 && amount <= 10 ? 'ساعات' : 'ساعة'}`;
  }
  if (amount === 1) return 'متأخرة دقيقة';
  if (amount === 2) return 'متأخرة دقيقتين';
  return `متأخرة ${amount} ${amount >= 3 && amount <= 10 ? 'دقائق' : 'دقيقة'}`;
}

export function timesBetween(from: string, to: string, step = 30) {
  const minutes = (value: string) => {
    const match = TIME_VALUE.exec(value);
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
      throw new RangeError('Expected an ISO time in HH:mm form.');
    }
    return Number(match[1]) * 60 + Number(match[2]);
  };
  const start = minutes(from);
  const end = minutes(to);
  if (!Number.isInteger(step) || step <= 0) throw new RangeError('Expected a positive step in minutes.');
  const times = [];
  for (let time = start; time <= end; time += step) {
    times.push(`${String(Math.floor(time / 60)).padStart(2, '0')}:${String(time % 60).padStart(2, '0')}`);
  }
  return times;
}
