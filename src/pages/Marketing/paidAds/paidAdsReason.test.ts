import { describe, expect, it } from 'vitest';
import { paidAdsReason } from './PaidAdsPage';

describe('paidAdsReason', () => {
  it('sends a missing Meta setup to Connected accounts, worded for Connect when it is on', () => {
    const on = paidAdsReason('not_configured', true);
    expect(on?.href).toBe('/m/connections');
    expect(on?.text).toEqual(['اربط حساب ميتا واختر حساب الإعلانات.', 'Connect your Meta account and choose an ad account.']);
    const off = paidAdsReason('not_configured', false);
    expect(off?.href).toBeNull();
    expect(off?.text[1]).toBe('Wassel sets up Meta for your company; nothing to do yet.');
  });

  it('keeps the other reasons and their settings link unchanged', () => {
    const r = paidAdsReason('verification_failed', true);
    expect(r?.href).toBe('/m/settings?tab=connections');
    expect(r?.text[1]).toBe('Meta access could not be verified. Check the connection in Settings.');
  });

  it('returns nothing for an unknown reason', () => {
    expect(paidAdsReason('nope', true)).toBeNull();
    expect(paidAdsReason(null, true)).toBeNull();
  });
});
