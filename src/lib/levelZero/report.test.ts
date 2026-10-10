import { describe, expect, it } from 'vitest';
import { captureBanner, customRange, meets, minutesLabel, pctLabel, rangeFor, reviewError, zonedDate, zonedMidnight } from './report';

const TZ = 'Asia/Riyadh';

describe('Level Zero report helpers', () => {
  it('ranges are computed in the workspace timezone; the week starts on Sunday', () => {
    // Wednesday 2026-01-07 01:30 in Riyadh is still Tuesday in UTC.
    const now = new Date('2026-01-06T22:30:00Z');
    expect(zonedDate(now, TZ)).toBe('2026-01-07');
    expect(zonedMidnight('2026-01-07', TZ)).toBe('2026-01-06T21:00:00.000Z');
    expect(rangeFor('today', now, TZ)).toMatchObject({ from: '2026-01-06T21:00:00.000Z', to: '2026-01-07T21:00:00.000Z' });
    expect(rangeFor('this_week', now, TZ)).toMatchObject({ fromDate: '2026-01-04', toDate: '2026-01-07' });
    expect(rangeFor('last_7_days', now, TZ)).toMatchObject({ fromDate: '2026-01-01', toDate: '2026-01-07' });
    expect(rangeFor('this_month', now, TZ)).toMatchObject({ fromDate: '2026-01-01', from: '2025-12-31T21:00:00.000Z' });
    expect(customRange('2026-01-05', '2026-01-05', TZ)).toEqual({ from: '2026-01-04T21:00:00.000Z', to: '2026-01-05T21:00:00.000Z' });
    expect(customRange('2026-01-06', '2026-01-05', TZ)).toBeNull();
  });

  it('not measured is never shown as success', () => {
    expect(pctLabel(null, false, false)).toBe('No data — capture off');
    expect(pctLabel(100, false, false)).toBe('No data — capture off');
    expect(pctLabel(null, true, false)).toBe('—');
    expect(pctLabel(25, true, false)).toBe('25%');
    expect(minutesLabel(4.5, true, false)).toBe('4.5 min');
    expect(minutesLabel(4.5, false, true)).toBe('لا توجد بيانات — التسجيل متوقف');
    expect(meets(96, 95, true, true)).toBe(true);
    expect(meets(6, 5, true, false)).toBe(false);
    expect(meets(100, 95, false, true)).toBeNull();
    const c = { enabled_now: true, since: null, windows: [], measured_minutes: 720, range_minutes: 1440 };
    expect(captureBanner({ ...c, status: 'full' }, false)).toBeNull();
    expect(captureBanner({ ...c, status: 'partial' }, false)).toMatch(/50%/);
    expect(captureBanner({ ...c, status: 'off' }, false)).toMatch(/no data/);
  });

  it('the review form mirrors the database: every point scored, corrections for failed points', () => {
    const all = { identified_self_company: 'pass', answered_question: 'pass', accurate_information: 'pass', clear_next_step: 'na', accurate_record: 'pass' } as const;
    expect(reviewError({ identified_self_company: 'pass' }, '', false)).toMatch(/every point/);
    expect(reviewError(all, '', false)).toBeNull();
    expect(reviewError({ ...all, answered_question: 'fail' }, '', false)).toMatch(/corrections/);
    expect(reviewError({ ...all, answered_question: 'fail' }, 'Quote the current price list.', false)).toBeNull();
  });
});
