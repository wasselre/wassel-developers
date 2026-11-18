import { describe, expect, it } from 'vitest';
import { adsBillingCapability, adsHoldsEnabled, adsSettlementEnabled } from './adsBilling';

describe('ads billing capability', () => {
  it('ships both switches off', () => {
    expect(adsBillingCapability).toEqual({ holdsEnabled: false, settlementEnabled: false, monitorEnabled:false });
    expect(adsHoldsEnabled({ APP_ADS_HOLDS_ENABLED: 'true' })).toBe(false);
    expect(adsSettlementEnabled({ APP_ADS_HOLDS_ENABLED: 'true' })).toBe(false);
  });

  it('requires the exact environment flag and the relevant config switch', () => {
    const config = { holdsEnabled: true, settlementEnabled: true };
    expect(adsHoldsEnabled({ APP_ADS_HOLDS_ENABLED: 'true' }, config)).toBe(true);
    expect(adsHoldsEnabled({ APP_ADS_HOLDS_ENABLED: '1' }, config)).toBe(false);
    expect(adsHoldsEnabled({}, config)).toBe(false);
    expect(adsHoldsEnabled({ APP_ADS_HOLDS_ENABLED: 'true' }, { ...config, holdsEnabled: false })).toBe(false);
    expect(adsSettlementEnabled({ APP_ADS_HOLDS_ENABLED: 'true' }, config)).toBe(true);
    expect(adsSettlementEnabled({ APP_ADS_HOLDS_ENABLED: 'true' }, { ...config, settlementEnabled: false })).toBe(false);
  });
});
