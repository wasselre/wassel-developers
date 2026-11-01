import { describe, expect, it } from 'vitest';
import { findFacts, isScanned } from './check-neutral.mjs';

describe('company facts in runtime files', () => {
  it('finds each kind of fact, with its line', () => {
    const found = findFacts(['ok', 'from Alkhoyool Alarabia', 'الخيول العربية', 'call 920006015', 'tel:+966539488231', 'x 920018322', 'color:#4C3C70', 'Samma - IG1', 'SA9480000454608016990120', 'SA94 8000 0454 6080 1699 0120'].join('\n'));
    expect(found.map((f) => f.line)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(new Set(found.map((f) => f.label))).toEqual(new Set(['source company name', 'source company phone', 'source brand colour', 'source project name', 'IBAN']));
  });
  it('ignores any case of the name, phone or colour', () => {
    expect(findFacts('ALKHOYOOL alkhoyool #4c3c70 SAMMA')).toHaveLength(4);
  });
  it('finds another country\'s IBAN by its check digits, spaced or not', () => {
    expect(findFacts('AE070331234567890123456 GB82 WEST 1234 5698 7654 32')).toHaveLength(2);
    expect(findFacts('AE070331234567890123457 AB12CD34EF56GH78 TX42HOUSE1234567')).toEqual([]);
  });
  it('leaves neutral text alone', () => {
    expect(findFacts('من {{company}} summary 966500000001 #6B4226 SA[0-9]{22}')).toEqual([]);
  });
  it('scans migrations and code, and skips what never ships', () => {
    expect(isScanned('supabase/migrations/20261020090000_reservation_signing.sql')).toBe(true);
    expect(isScanned('src/pages/Login.tsx')).toBe(true);
    expect(isScanned('docs/reservation-tool.md')).toBe(false);
    expect(isScanned('AGENTS.md')).toBe(false);
    expect(isScanned('scripts/product/neutralize.mjs')).toBe(false);
    expect(isScanned('public/brand/fonts/Tajawal-Bold.woff2')).toBe(false);
  });
});
