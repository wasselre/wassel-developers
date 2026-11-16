import { describe, expect, it } from 'vitest';
import { dateText } from './StudioWorkspace';

// A fixed "now" in 2026, so the current year is left out (B6.4).
const NOW = new Date('2026-11-15T09:00:00Z');

describe('Marketing dates follow the standard (B6.1, B6.3, B6.4)', () => {
  it('writes a campaign day in Latin digits with its weekday, never «٠٨‏/١١‏/٢٠٢٦»', () => {
    expect(dateText('2026-11-08', true, false, NOW)).toBe('الأحد 8 نوفمبر');
    expect(dateText('2026-11-08', false, false, NOW)).toMatch(/^Sunday 8 November$/);
    expect(dateText('2026-11-08', true, false, NOW)).not.toMatch(/[٠-٩۰-۹]/);
  });

  it('takes the Riyadh calendar day of a moment, not the browser\'s', () => {
    // 22:30 UTC on 7 November is 01:30 on Sunday 8 November in Riyadh.
    expect(dateText('2026-11-07T22:30:00Z', true, false, NOW)).toBe('الأحد 8 نوفمبر');
    expect(dateText('2026-11-07T22:30:00Z', true, true, NOW)).toMatch(/^الأحد 8 نوفمبر · 1:30 ص$/);
  });

  it('uses today and yesterday with the Riyadh 12-hour time', () => {
    expect(dateText('2026-11-15T09:00:00Z', true, true, NOW)).toBe('اليوم 12:00 م');
    expect(dateText('2026-11-14T18:12:00Z', true, true, NOW)).toBe('أمس 9:12 م');
    expect(dateText('2026-11-14T18:12:00Z', false, true, NOW)).toBe('Yesterday 9:12 pm');
  });

  it('writes another year after the month', () => {
    expect(dateText('2027-01-03', true, false, NOW)).toBe('الأحد 3 يناير 2027');
  });

  it('shows a dash for no date or one that cannot be read', () => {
    expect(dateText(null, true)).toBe('—');
    expect(dateText('', false)).toBe('—');
    expect(dateText('not a date', true)).toBe('—');
    expect(dateText('2026-02-30', true)).toBe('—');
  });
});
