import { describe, expect, it } from 'vitest';
import { foldArabic, normalizeDigits, normalizeForSearch } from './recordSearch';

describe('shared record search normalization', () => {
  it('preserves the existing folding and digit behavior for current inputs', () => {
    expect(normalizeForSearch('إسكان ABC ١٤ ۰۵')).toBe('اسكان abc 14 05');
    expect(normalizeForSearch('Sara 050 000 1234')).toBe('sara 050 000 1234');
    expect(foldArabic('أإآةىـ')).toBe('اااهي');
    expect(normalizeDigits('٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789 0123456789');
  });
});
