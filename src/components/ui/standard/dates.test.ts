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

describe('quick picks and day sequences', () => {
  it('offers today, tomorrow, next Sunday and next week', () => {
    expect(quickPicks(now)).toEqual([
      { label: 'اليوم', value: '2026-11-16' },
      { label: 'غداً', value: '2026-11-17' },
      { label: 'الأحد القادم', value: '2026-11-22' },
      { label: 'بعد أسبوع', value: '2026-11-23' },
    ]);
  });

  it('chooses the following day as next Sunday on Saturday', () => {
    const saturday = new Date('2026-11-14T12:00:00+03:00');
    expect(quickPicks(saturday)[2]).toEqual({ label: 'الأحد القادم', value: '2026-11-15' });
    const sunday = new Date('2026-11-15T12:00:00+03:00');
    expect(quickPicks(sunday)[2].value).toBe('2026-11-22');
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
