import { describe, expect, it } from 'vitest';
import { GOOGLE_TOTAL_BUDGET_DAYS, googleWholeDays, riyadhToday } from './schedule';

describe('Google total-budget dates', () => {
  it('counts the whole days Google runs, narrowed like the server does', () => {
    // 12:00 am to 12:00 am: the end moves back to 23:59:59 the day before.
    expect(googleWholeDays('2026-12-10 00:00:00', '2026-12-13 00:00:00')).toEqual({ first: '2026-12-10', last: '2026-12-12', days: 3 });
    // Times inside a day never widen the window.
    expect(googleWholeDays('2026-12-10 09:00:00', '2026-12-13 18:00:00')).toEqual({ first: '2026-12-11', last: '2026-12-12', days: 2 });
    // Already whole days, across a month end.
    expect(googleWholeDays('2026-12-31 00:00:00', '2027-01-01 23:59:59')).toEqual({ first: '2026-12-31', last: '2027-01-01', days: 2 });
    // No whole day inside the times.
    expect(googleWholeDays('2026-12-10 10:00:00', '2026-12-11 09:00:00').days).toBe(0);
    // 4, not the 3 in Google's help: on TEST on 7 Dec 2026 Google refused 3 whole days and created 4.
    expect(GOOGLE_TOTAL_BUDGET_DAYS).toEqual({ min: 4, max: 90 });
  });

  it('reads today in Riyadh, three hours ahead of UTC', () => {
    expect(riyadhToday(Date.parse('2026-12-06T20:59:59Z'))).toBe('2026-12-06');
    expect(riyadhToday(Date.parse('2026-12-06T21:00:00Z'))).toBe('2026-12-07');
  });
});
