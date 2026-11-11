export const RIYADH_TIME_ZONE = 'Asia/Riyadh';
export const WEEKDAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] as const;
export const WEEKDAY_LETTERS = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'] as const;

export interface QuickPick {
  label: 'اليوم' | 'غداً' | 'الأحد القادم' | 'بعد أسبوع';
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

export function quickPicks(now: Date): QuickPick[] {
  const today = toDateValue(now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const untilSunday = (7 - weekday) % 7 || 7;
  return [
    { label: 'اليوم', value: today },
    { label: 'غداً', value: addDays(today, 1) },
    { label: 'الأحد القادم', value: addDays(today, untilSunday) },
    { label: 'بعد أسبوع', value: addDays(today, 7) },
  ];
}

export function monthGrid(year: number, month: number): Array<string | null> {
  validYearMonth(year, month);
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const cells: Array<string | null> = Array.from({ length: firstWeekday }, () => null);
  for (let day = 1; day <= daysInMonth(year, month); day += 1) cells.push(dateValue(year, month, day));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function formattedParts(date: Date, includeYear: boolean, includeTime: boolean) {
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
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

export function formatDate(value: string, now = new Date()) {
  const { year } = dateParts(value);
  const parts = formattedParts(fromDateValue(value), year !== Number(toDateValue(now).slice(0, 4)), false);
  const weekday = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: RIYADH_TIME_ZONE,
    weekday: 'long',
  }).format(fromDateValue(value));
  const yearLine = year !== Number(toDateValue(now).slice(0, 4)) ? ` ${part(parts, 'year')}` : '';
  return `${weekday} ${Number(part(parts, 'day'))} ${part(parts, 'month')}${yearLine}`;
}

export function formatTime(value: string) {
  const match = TIME_VALUE.exec(value);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    throw new RangeError('Expected an ISO time in HH:mm form.');
  }
  const parts = formattedParts(new Date(`2000-01-01T${value}:00+03:00`), false, true);
  return `${Number(part(parts, 'hour'))}:${part(parts, 'minute')} ${part(parts, 'dayPeriod')}`;
}

export function formatFull(date: Date, now = new Date()) {
  const value = toDateValue(date);
  const includeYear = value.slice(0, 4) !== toDateValue(now).slice(0, 4);
  const dateLine = formatDate(value, now);
  const timeParts = formattedParts(date, includeYear, true);
  return `${dateLine} · ${Number(part(timeParts, 'hour'))}:${part(timeParts, 'minute')} ${part(timeParts, 'dayPeriod')}`;
}

export function formatDateTime(date: string, time: string, now = new Date()) {
  return `${formatDate(date, now)} · ${formatTime(time)}`;
}

export function formatMonth(year: number, month: number) {
  validYearMonth(year, month);
  const parts = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: RIYADH_TIME_ZONE,
    month: 'long',
    year: 'numeric',
  }).formatToParts(fromDateValue(dateValue(year, month, 1)));
  return `${part(parts, 'month')} ${part(parts, 'year')}`;
}

export function hijriLine(date: Date | string) {
  const value = typeof date === 'string' ? fromDateValue(date) : date;
  if (Number.isNaN(value.getTime())) throw new RangeError('Expected a valid Date.');
  const parts = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', {
    timeZone: RIYADH_TIME_ZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    numberingSystem: 'latn',
  }).formatToParts(value);
  return `${Number(part(parts, 'day'))} ${part(parts, 'month')} ${part(parts, 'year')} هـ`;
}

export function timesBetween(from = '09:00', to = '17:00', step = 30) {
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
