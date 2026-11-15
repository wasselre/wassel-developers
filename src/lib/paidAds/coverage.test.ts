import { describe, expect, it } from 'vitest';
import { coverageNotice, metaNumbers, metaTotalText } from './coverage';

const covered = { state: 'covered' as const, covered_from: '2026-08-05', covered_to: '2026-11-03' };

describe('paid ads coverage', () => {
  it('follows the server: never imported is unknown, beyond the import is partial, inside it is known', () => {
    expect(metaNumbers({ coverage: { state: 'never_imported', covered_from: null, covered_to: null }, updated_at: null })).toBe('unknown');
    expect(metaNumbers({ coverage: { ...covered, state: 'outside_import' }, updated_at: '2026-11-03T08:00:00Z' })).toBe('partial');
    expect(metaNumbers({ coverage: covered, updated_at: '2026-11-03T08:00:00Z' })).toBe('known');
  });
  it('a server that sends no coverage still never turns a missing import into a number', () => {
    expect(metaNumbers({ updated_at: null })).toBe('unknown');
    expect(metaNumbers({ updated_at: '2026-11-03T08:00:00Z' })).toBe('known');
  });
  it('words a card total, in both languages', () => {
    expect(metaTotalText('SAR 0.00', 'unknown', false)).toBe('Unknown');
    expect(metaTotalText('SAR 0.00', 'unknown', true)).toBe('غير معروف');
    expect(metaTotalText('SAR 1,200.00', 'partial', false)).toBe('at least SAR 1,200.00');
    expect(metaTotalText('١٬٢٠٠٫٠٠ ر.س.', 'partial', true)).toBe('١٬٢٠٠٫٠٠ ر.س. على الأقل');
    expect(metaTotalText('SAR 1,200.00', 'known', false)).toBe('SAR 1,200.00');
  });
  it('explains an unknown or partial period, and says nothing when covered', () => {
    expect(coverageNotice({ updated_at: null }, false)).toMatch(/never been imported/);
    expect(coverageNotice({ updated_at: null }, true)).toMatch(/لم تُستورد/);
    const partial = coverageNotice({ coverage: { ...covered, state: 'outside_import' }, updated_at: '2026-11-03T08:00:00Z' }, false);
    // The standard's day words in Latin digits, never a raw ISO day (B6.1, B6.3).
    expect(partial).toMatch(/from Wednesday 5 August( 2026)? to Tuesday 3 November( 2026)?;/);
    const partialAr = coverageNotice({ coverage: { ...covered, state: 'outside_import' }, updated_at: '2026-11-03T08:00:00Z' }, true);
    expect(partialAr).toMatch(/من الأربعاء 5 أغسطس( 2026)? إلى الثلاثاء 3 نوفمبر/);
    expect(partialAr).not.toMatch(/[٠-٩]|2026-08-05/);
    expect(coverageNotice({ coverage: covered, updated_at: '2026-11-03T08:00:00Z' }, false)).toBeNull();
  });
});
