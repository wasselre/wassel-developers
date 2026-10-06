import { describe, expect, it } from 'vitest';
import { externalMaqsamCallUrl, maqsamPortalUrl } from './external';
describe('external Maqsam calling while app integration is disabled', () => {
  it('uses the bound portal with international digits, without an app token', () => {
    expect(externalMaqsamCallUrl('050 123 4567')).toBe(`${maqsamPortalUrl}#autodial=966501234567`);
    expect(externalMaqsamCallUrl('+44 20 7946 0958')).toBe(`${maqsamPortalUrl}#autodial=442079460958`);
  });
  it('rejects absent, malformed and oversized destinations', () => {
    for (const value of [null, '', '123', 'https://evil.test/966501234567', '+966501234567#x', '+1234567890123456']) expect(externalMaqsamCallUrl(value)).toBeNull();
  });
});
