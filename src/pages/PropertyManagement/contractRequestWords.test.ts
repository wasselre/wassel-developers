import { describe, expect, it } from 'vitest';
import { durationOf, endAfter, hasArabic } from './contractRequestWords';

describe('agreement length', () => {
  it('ends the day before the same date after the length', () => {
    expect(endAfter('2026-12-06', 12)).toBe('2027-12-05');
    expect(endAfter('2026-12-06', 6)).toBe('2027-06-05');
    expect(endAfter('2026-01-01', 24)).toBe('2027-12-31');
  });

  it('keeps month ends inside the shorter month', () => {
    expect(endAfter('2026-08-31', 6)).toBe('2027-02-27');
    expect(endAfter('2028-02-29', 12)).toBe('2029-02-27');
  });

  it('reads a saved pair of dates back as its length', () => {
    expect(durationOf('2026-12-06', '2027-12-05')).toBe('12m');
    expect(durationOf('2026-12-06', '2027-03-01')).toBe('custom');
    expect(durationOf('2026-12-06', '')).toBe('open');
  });
});

describe('one name box', () => {
  it('tells Arabic from English', () => {
    expect(hasArabic('مالك تجريبي')).toBe(true);
    expect(hasArabic('Owner One')).toBe(false);
  });
});
