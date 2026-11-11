import { describe, expect, it } from 'vitest';
import { lateWords } from './dates';

describe('lateWords', () => {
  it('writes singular, dual and plural minutes and hours', () => {
    expect(lateWords(60_000)).toBe('متأخرة دقيقة');
    expect(lateWords(2 * 60_000)).toBe('متأخرة دقيقتين');
    expect(lateWords(5 * 60_000)).toBe('متأخرة 5 دقائق');
    expect(lateWords(12 * 60_000)).toBe('متأخرة 12 دقيقة');
    expect(lateWords(3_600_000)).toBe('متأخرة ساعة');
    expect(lateWords(2 * 3_600_000)).toBe('متأخرة ساعتين');
    expect(lateWords(5 * 3_600_000)).toBe('متأخرة 5 ساعات');
    expect(lateWords(12 * 3_600_000)).toBe('متأخرة 12 ساعة');
  });

  it('uses the largest whole unit and follows English when selected', () => {
    expect(lateWords(26 * 3_600_000)).toBe('متأخرة يوماً');
    expect(lateWords(2 * 86_400_000)).toBe('متأخرة يومين');
    expect(lateWords(2 * 3_600_000, 'en')).toBe('2 hours late');
    expect(lateWords(60_000, 'en')).toBe('1 minute late');
  });

  it('returns no lateness for a non-positive duration', () => {
    expect(lateWords(0)).toBe('');
    expect(lateWords(-1)).toBe('');
    expect(lateWords(Number.NaN)).toBe('');
  });
});
