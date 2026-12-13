import { describe, expect, it } from 'vitest';
import { formats } from './StudioMetaNumbers';

describe('Marketing money presentation', () => {
  it('spells out the Arabic riyal unit with Latin digits and keeps both decimal places', () => {
    const f = formats(true, 'SAR');
    expect(f.money(1234.56)).toBe('\u2067\u20661,234.56\u2069\u00a0ر.س\u061c\u2069');
    expect(f.money(1234.56)).toContain('1,234.56');
    expect(f.money(-12.34)).toContain('12.34');
    expect(f.money(1234.56)).not.toMatch(/[٠-٩۰-۹]/);
    expect(f.money(null)).toBe('—');
  });
  it('preserves the reported currency and numeric amount for other accounts', () => {
    const value = 1234.56;
    expect(formats(false, 'USD').money(value)).toBe(new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(value));
    expect(formats(true, 'USD').money(value)).not.toContain('ر.س');
  });
});
