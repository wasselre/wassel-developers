import { describe, expect, it } from 'vitest';
import {
  addDays,
  formatDate,
  formatDateTime,
  formatFull,
  formatMonth,
  formatTime,
  hijriLine,
  monthGrid,
  nextDays,
  pastDays,
  pastMode,
  pastQuickPicks,
  normalizeDateTimeValue,
  normalizeDateValue,
  quickPicks,
  timesBetween,
  toDateValue,
} from './dates';

const now = new Date('2026-11-16T13:30:00Z');

describe('Riyadh date formatting', () => {
  it('writes the full date and time with Latin digits and omits the current year', () => {
    expect(formatFull(now, now)).toBe('الاثنين 16 نوفمبر · 4:30 م');
    expect(formatDate('2026-11-16', now)).toBe('الاثنين 16 نوفمبر');
    expect(formatTime('16:30')).toBe('4:30 م');
    expect(formatDateTime('2026-11-16', '16:30', now)).toBe('الاثنين 16 نوفمبر · 4:30 م');
  });

  it('includes the year only outside the current Riyadh year', () => {
    expect(formatDate('2027-01-01', now)).toBe('الجمعة 1 يناير 2027');
    expect(formatFull(new Date('2027-01-01T01:30:00Z'), now)).toBe('الجمعة 1 يناير 2027 · 4:30 ص');
  });

  it('uses the Riyadh calendar day rather than the local machine day', () => {
    expect(toDateValue(new Date('2026-12-31T21:30:00Z'))).toBe('2027-01-01');
  });

  it('formats the Hijri date with Latin digits', () => {
    expect(hijriLine('2026-11-16')).toBe('6 جمادى الآخرة 1448 هـ');
    expect(hijriLine(new Date('2026-11-16T13:30:00Z'))).toBe('6 جمادى الآخرة 1448 هـ');
  });
});

describe('safe input values and English formatting', () => {
  it('uses a leading ISO date and fails soft on other values', () => {
    expect(normalizeDateValue('2026-11-16T00:00:00+00:00')).toBe('2026-11-16');
    expect(normalizeDateValue('2026-11-16T22:30:00Z')).toBe('2026-11-17');
    expect(normalizeDateValue('2026-11-16T22:30:00+00:00')).toBe('2026-11-17');
    expect(normalizeDateValue('2026-11-17T01:30:00+03:00')).toBe('2026-11-17');
    expect(normalizeDateValue('2026-11-16T23:30')).toBe('2026-11-16');
    expect(normalizeDateValue('16/11/2026')).toBe('');
    expect(normalizeDateValue('2026-02-30')).toBe('');
    expect(normalizeDateValue('')).toBe('');
  });

  it('reads and writes a Riyadh wall-time date and time', () => {
    expect(normalizeDateTimeValue('2026-11-16T16:30')).toEqual({ date: '2026-11-16', time: '16:30' });
    expect(normalizeDateTimeValue('2026-11-17T13:30:00+00:00')).toEqual({ date: '2026-11-17', time: '16:30' });
    expect(normalizeDateTimeValue('2026-11-17T13:30:00Z')).toEqual({ date: '2026-11-17', time: '16:30' });
    expect(normalizeDateTimeValue('2026-11-17T13:30:00.000Z')).toEqual({ date: '2026-11-17', time: '16:30' });
    expect(normalizeDateTimeValue('2026-11-17T16:30:00+03:00')).toEqual({ date: '2026-11-17', time: '16:30' });
    expect(normalizeDateTimeValue('2026-11-17T16:30:00+0300')).toEqual({ date: '2026-11-17', time: '16:30' });
    expect(normalizeDateTimeValue('2026-11-16T22:30:00Z')).toEqual({ date: '2026-11-17', time: '01:30' });
    expect(normalizeDateTimeValue('2026-12-31T21:15:00+00:00')).toEqual({ date: '2027-01-01', time: '00:15' });
    expect(normalizeDateTimeValue('2026-11-17T13:30:00-05:00')).toEqual({ date: '2026-11-17', time: '21:30' });
    expect(normalizeDateTimeValue('2026-11-16')).toEqual({ date: '', time: '' });
    expect(normalizeDateTimeValue('not-a-date')).toEqual({ date: '', time: '' });
  });

  it('uses en-GB Gregorian wording in English', () => {
    expect(formatDate('2026-11-16', now, 'en')).toBe('Monday 16 November');
    expect(formatDate('2027-01-01', now, 'en')).toBe('Friday 1 January 2027');
    expect(formatDateTime('2026-11-16', '16:30', now, 'en')).toBe('Monday 16 November · 4:30 pm');
    expect(formatMonth(2026, 10, 'en')).toBe('November 2026');
  });
});

describe('quick picks and day sequences', () => {
  it('offers today, tomorrow, next Sunday and next week', () => {
    expect(quickPicks(now)).toEqual([
      { label: 'اليوم', value: '2026-11-16' },
      { label: 'غداً', value: '2026-11-17' },
      { label: 'الأحد القادم', value: '2026-11-22' },
      { label: 'بعد أسبوع', value: '2026-11-23' },
    ]);
  });

  it('does not repeat quick-pick dates on Saturday or Sunday', () => {
    const saturday = new Date('2026-11-14T12:00:00+03:00');
    expect(quickPicks(saturday).map((pick) => pick.value)).toEqual([
      '2026-11-14', '2026-11-15', '2026-11-21',
    ]);
    const sunday = new Date('2026-11-15T12:00:00+03:00');
    expect(quickPicks(sunday).map((pick) => pick.value)).toEqual([
      '2026-11-15', '2026-11-16', '2026-11-22',
    ]);
  });

  it('crosses month and year boundaries in a seven-day strip', () => {
    expect(nextDays(new Date('2026-12-29T12:00:00+03:00'), 7)).toEqual([
      '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01',
      '2027-01-02', '2027-01-03', '2027-01-04',
    ]);
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
  });
});

describe('Sunday-first month grids', () => {
  it('starts November 2026 on Sunday and ends on Monday', () => {
    const grid = monthGrid(2026, 10);
    expect(grid).toHaveLength(35);
    expect(grid.slice(0, 3)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    expect(grid[29]).toBe('2026-11-30');
    expect(grid.slice(30)).toEqual([null, null, null, null, null]);
  });

  it('pads a month starting on Saturday and handles February leap years', () => {
    const august = monthGrid(2026, 7);
    expect(august.slice(0, 7)).toEqual([null, null, null, null, null, null, '2026-08-01']);
    expect(august).toHaveLength(42);
    const february = monthGrid(2028, 1);
    expect(february).toContain('2028-02-29');
    expect(february).not.toContain('2028-02-30');
    expect(formatMonth(2027, 0)).toBe('يناير 2027');
  });
});

describe('time steps', () => {
  it('creates inclusive ISO time steps', () => {
    expect(timesBetween('16:00', '17:00', 30)).toEqual(['16:00', '16:30', '17:00']);
    expect(timesBetween('09:00', '09:40', 30)).toEqual(['09:00', '09:30']);
  });
});

describe('past dates', () => {
  // 21:30 UTC on 15 November is 00:30 on 16 November in Riyadh: the days follow Riyadh.
  const now = new Date('2026-11-15T21:30:00Z');

  it('lists the past seven Riyadh days, today first, and the past quick choices', () => {
    expect(pastDays(now)).toEqual(['2026-11-16', '2026-11-15', '2026-11-14', '2026-11-13', '2026-11-12', '2026-11-11', '2026-11-10']);
    expect(pastQuickPicks(now).map((pick) => [pick.label, pick.value])).toEqual([
      ['اليوم', '2026-11-16'], ['أمس', '2026-11-15'], ['قبل يومين', '2026-11-14'], ['قبل أسبوع', '2026-11-09'],
    ]);
  });

  it('is past mode when asked, or when max is today or earlier, never for a later max; past={false} wins', () => {
    expect(pastMode(now, true, undefined)).toBe(true);
    expect(pastMode(now, undefined, '2026-11-16')).toBe(true);
    expect(pastMode(now, false, '2026-11-16')).toBe(false);
    expect(pastMode(now, true, '2026-12-31')).toBe(true);
    expect(pastMode(now, undefined, '2026-11-01')).toBe(true);
    expect(pastMode(now, undefined, '2026-11-17')).toBe(false);
    expect(pastMode(now, undefined, undefined)).toBe(false);
  });
});
