import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adPlatformCapability } from './adPlatforms';
import { apiPathEnabled } from './policy';
import { googleAdsManagerId, googleAdsWasselPaysCapability, googleCampaignsEnabled, googleWasselBillingEnabled, permitsGoogleAdsWasselBilling } from './googleAdsWasselPays';
import { adsFeeNoticeCapability, adsFeeNoticeEnabled } from './adsFeeNotice';

const env = {
  APP_GOOGLE_ADS_ENABLED: 'true',
  APP_GOOGLE_ADS_CAMPAIGNS_ENABLED: 'true',
  APP_GOOGLE_ADS_BILLING_ENABLED: 'true',
  APP_GOOGLE_ADS_MANAGER_ID: '1234567890',
};
const config = { campaignsEnabled: true, wasselBillingEnabled: true };
let oldGoogle = adPlatformCapability.platforms.google_ads.adsEnabled;
beforeEach(() => {
  oldGoogle = adPlatformCapability.platforms.google_ads.adsEnabled;
  adPlatformCapability.platforms.google_ads.adsEnabled = true;
});
afterEach(() => { adPlatformCapability.platforms.google_ads.adsEnabled = oldGoogle; });

describe('Google Wassel-pays and fee-notice switches', () => {
  it('ships off and composes the existing Google platform switch', () => {
    adPlatformCapability.platforms.google_ads.adsEnabled = false;
    expect(googleAdsWasselPaysCapability).toEqual({ campaignsEnabled: false, wasselBillingEnabled: false });
    expect(adsFeeNoticeCapability.enabled).toBe(false);
    expect(adsFeeNoticeEnabled()).toBe(false);
    expect(googleCampaignsEnabled(env, config)).toBe(false);
    expect(apiPathEnabled('/api/google-ads')).toBe(false);
    expect(apiPathEnabled('/api/ads-fee-notice')).toBe(false);
    adPlatformCapability.platforms.google_ads.adsEnabled = true;
    try {
      expect(googleCampaignsEnabled(env, config)).toBe(true);
      expect(googleCampaignsEnabled({ ...env, APP_GOOGLE_ADS_CAMPAIGNS_ENABLED: '1' }, config)).toBe(false);
      expect(googleWasselBillingEnabled(env, config)).toBe(true);
      expect(googleWasselBillingEnabled({ ...env, APP_GOOGLE_ADS_MANAGER_ID: '123-456-7890' }, config)).toBe(false);
      expect(googleWasselBillingEnabled({ ...env, APP_GOOGLE_ADS_BILLING_ENABLED: 'false' }, config)).toBe(false);
      expect(googleAdsManagerId({ APP_GOOGLE_ADS_MANAGER_ID: '123456789' })).toBeNull();
    } finally {
      adPlatformCapability.platforms.google_ads.adsEnabled = oldGoogle;
    }
  });
});

describe('Google Wassel-pays exact egress permits', () => {
  const url = (path: string) => new URL(`https://googleads.googleapis.com${path}`);
  const allowed = [
    ['POST', '/v26/customers/1234567890/customerClientLinks:mutate'],
    ['POST', '/v26/customers/1234567890/googleAds:search'],
    ['POST', '/v26/customers/123456789012/customerManagerLinks:mutate'],
    ['GET', '/v26/customers/123456789012/paymentsAccounts'],
    ['POST', '/v26/customers/123456789012/billingSetups:mutate'],
  ];
  it.each(allowed)('allows %s %s', (method, path) => {
    expect(permitsGoogleAdsWasselBilling(url(path), method, env, config)).toBe(true);
  });
  it('allows only the manager token exchange on the OAuth host', () => {
    expect(permitsGoogleAdsWasselBilling(new URL('https://oauth2.googleapis.com/token'), 'POST', env, config)).toBe(true);
    expect(permitsGoogleAdsWasselBilling(new URL('https://oauth2.googleapis.com/token?x=1'), 'POST', env, config)).toBe(false);
    expect(permitsGoogleAdsWasselBilling(new URL('https://oauth2.googleapis.com/token'), 'GET', env, config)).toBe(false);
  });
  it.each([
    ['GET', '/v26/customers/1234567890/customerClientLinks:mutate'],
    ['POST', '/v26/customers/1234567891/customerClientLinks:mutate'],
    ['POST', '/v26/customers/1234567891/googleAds:search'],
    ['POST', '/v26/customers/1234567890/customerClientLinks:mutate/extra'],
    ['POST', '/v26/customers/123456789012/customerManagerLinks:moveManagerLink'],
    ['GET', '/v26/customers/123456789012/paymentsAccounts/x'],
    ['GET', '/v26/customers/123456789012/billingSetups:mutate'],
    ['POST', '/v26/customers/123456789012/googleAds:search'],
  ])('refuses %s %s', (method, path) => {
    expect(permitsGoogleAdsWasselBilling(url(path), method, env, config)).toBe(false);
  });
  it('refuses a wrong host, credentials, query and every path while off', () => {
    expect(permitsGoogleAdsWasselBilling(new URL('https://example.com/v26/customers/1234567890/googleAds:search'), 'POST', env, config)).toBe(false);
    expect(permitsGoogleAdsWasselBilling(url('/v26/customers/1234567890/googleAds:search?x=1'), 'POST', env, config)).toBe(false);
    expect(permitsGoogleAdsWasselBilling(new URL('https://user@googleads.googleapis.com/v26/customers/1234567890/googleAds:search'), 'POST', env, config)).toBe(false);
    for (const [method, path] of allowed) expect(permitsGoogleAdsWasselBilling(url(path), method, env, googleAdsWasselPaysCapability)).toBe(false);
  });
});
