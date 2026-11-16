import { describe, expect, it } from 'vitest';
import { arabicCount, CHANGES, MESSAGES } from './arabicCount';

describe('arabicCount', () => {
  it('agrees with the number', () => {
    expect([0, 1, 2, 3, 10, 11, 99, 100, 103].map((n) => arabicCount(n, CHANGES))).toEqual([
      'لا تغييرات', 'تغيير واحد', 'تغييران', '3 تغييرات', '10 تغييرات', '11 تغييراً', '99 تغييراً', '100 تغيير', '103 تغييرات',
    ]);
    expect(arabicCount(1, MESSAGES)).toBe('رسالة واحدة');
    expect(arabicCount(5, MESSAGES)).toBe('5 رسائل');
    expect(arabicCount(12, MESSAGES)).toBe('12 رسالة');
  });
});
