import { describe, expect, it } from 'vitest';
import { paidAdsReason } from './PaidAdsPage';

describe('paidAdsReason', () => {
  it('sends a missing Meta setup to Connected accounts, worded for Connect when it is on', () => {
    const on = paidAdsReason('not_configured', true);
    expect(on?.href).toBe('/m/connections');
    expect(on?.text).toEqual(['اربط حساب Meta واختر حساب الإعلانات.', 'Connect your Meta account and choose an ad account.']);
    const off = paidAdsReason('not_configured', false);
    expect(off?.href).toBe('/m/connections');
    expect(off?.text[1]).not.toBe('Connect your Meta account and choose an ad account.');
  });

  it('returns nothing for an unknown reason', () => {
    expect(paidAdsReason('nope', true)).toBeNull();
    expect(paidAdsReason(null, true)).toBeNull();
  });
});
