import { describe, expect, it } from 'vitest';
import { externalMaqsamCallUrl, maqsamPortalUrl } from './external';
const session = 'https://portal.fake1.maqsam.com/autologin?auth_token=synthetic&continue_path=%2Fphone%2Fdialer';
describe('external Maqsam calling with a per-company session', () => {
  it('derives the portal from an authenticated session with international digits, without exposing its token', () => {
    expect(maqsamPortalUrl(session)).toBe('https://portal.fake1.maqsam.com/phone/dialer');
    expect(externalMaqsamCallUrl('050 123 4567', session)).toBe('https://portal.fake1.maqsam.com/phone/dialer#autodial=966501234567');
    expect(externalMaqsamCallUrl('+44 20 7946 0958', session)).toBe('https://portal.fake1.maqsam.com/phone/dialer#autodial=442079460958');
  });
  it('rejects absent, malformed, oversized destinations and unverified session origins', () => {
    for (const value of [null, '', '123', 'https://evil.test/966501234567', '+966501234567#x', '+1234567890123456']) expect(externalMaqsamCallUrl(value, session)).toBeNull();
    expect(externalMaqsamCallUrl('050 123 4567', 'https://evil.test/autologin')).toBeNull();
  });
});
