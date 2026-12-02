import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adPlatformCapability } from './adPlatforms';
import { apiPathEnabled } from './policy';
import {
  googleAdsManagerId, googleAdsWasselPaysCapability, googleCampaignsEnabled, googleClientPaysEnabled, googleWasselBillingEnabled,
  permitsGoogleAdsManagerFallback, permitsGoogleAdsWasselBilling, permitsGoogleAdsWasselBillingCustomer,
} from './googleAdsWasselPays';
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
afterEach(() => {
  adPlatformCapability.platforms.google_ads.adsEnabled = oldGoogle;
  vi.unstubAllGlobals();
});

describe('Google Wassel-pays and fee-notice switches', () => {
  it('ships off and composes the existing Google platform switch', () => {
    // 2 Dec (board E5 stage 1): campaigns (create paused) are on in config for TEST; Wassel billing, customer pays and
    // the fee notice stay off. The server still needs APP_GOOGLE_ADS_CAMPAIGNS_ENABLED, set on wd-test only.
    expect(googleAdsWasselPaysCapability).toMatchObject({ campaignsEnabled: true, wasselBillingEnabled: false, clientPaysEnabled: false });
    expect(googleCampaignsEnabled({}, googleAdsWasselPaysCapability)).toBe(false);
    adPlatformCapability.platforms.google_ads.adsEnabled = false;
    expect(googleAdsWasselPaysCapability._comment).toContain('must not go on until');
    expect(adsFeeNoticeCapability).toMatchObject({ enabled: false, version: '2026-11-17' });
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

  it('uses config-only gates in a browser with no process.env while server env remains mandatory', () => {
    vi.stubGlobal('process', undefined);
    expect(googleCampaignsEnabled(undefined, config)).toBe(true);
    expect(googleWasselBillingEnabled(undefined, config)).toBe(true);
    expect(googleCampaignsEnabled(undefined, { ...config, campaignsEnabled: false })).toBe(false);
    expect(googleWasselBillingEnabled(undefined, { ...config, wasselBillingEnabled: false })).toBe(false);
    expect(googleClientPaysEnabled(undefined, { ...config, clientPaysEnabled: true })).toBe(true);
    expect(googleClientPaysEnabled(undefined, config)).toBe(false);
  });

  it('ships the customer-pays switch off, separate from Wassel billing, and needs its own server flag', () => {
    expect(googleAdsWasselPaysCapability.clientPaysEnabled).toBe(false);
    expect(googleClientPaysEnabled()).toBe(false);
    const clientEnv = { ...env, APP_GOOGLE_ADS_BILLING_ENABLED: 'false', APP_GOOGLE_ADS_MANAGER_ID: '', APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED: 'true' };
    const clientOnly = { campaignsEnabled: true, wasselBillingEnabled: false, clientPaysEnabled: true };
    // On without Wassel billing or any manager id: the customer's own billing pays Google.
    expect(googleClientPaysEnabled(clientEnv, clientOnly)).toBe(true);
    expect(googleWasselBillingEnabled(clientEnv, clientOnly)).toBe(false);
    // Both switches may be on together.
    expect(googleClientPaysEnabled({ ...env, APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED: 'true' }, { ...config, clientPaysEnabled: true })).toBe(true);
    expect(googleWasselBillingEnabled({ ...env, APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED: 'true' }, { ...config, clientPaysEnabled: true })).toBe(true);
    // Off unless the config switch, the exact server flag and the campaign switches are all on.
    expect(googleClientPaysEnabled({ ...clientEnv, APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED: '1' }, clientOnly)).toBe(false);
    expect(googleClientPaysEnabled(clientEnv, { ...clientOnly, clientPaysEnabled: false })).toBe(false);
    expect(googleClientPaysEnabled(clientEnv, { ...clientOnly, campaignsEnabled: false })).toBe(false);
    expect(googleClientPaysEnabled({ ...clientEnv, APP_GOOGLE_ADS_CAMPAIGNS_ENABLED: 'false' }, clientOnly)).toBe(false);
    adPlatformCapability.platforms.google_ads.adsEnabled = false;
    expect(googleClientPaysEnabled(clientEnv, clientOnly)).toBe(false);
  });

  it('opens no manager egress for the customer-pays switch', () => {
    const clientEnv = { ...env, APP_GOOGLE_ADS_BILLING_ENABLED: 'false', APP_GOOGLE_ADS_CLIENT_PAYS_ENABLED: 'true' };
    const clientOnly = { campaignsEnabled: true, wasselBillingEnabled: false, clientPaysEnabled: true };
    expect(permitsGoogleAdsWasselBilling(new URL('https://oauth2.googleapis.com/token'), 'POST', clientEnv, clientOnly)).toBe(false);
    expect(permitsGoogleAdsWasselBilling(new URL('https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search'), 'POST', clientEnv, clientOnly)).toBe(false);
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

  it.each([
    ['POST', '/v26/customers/123456789012/customerManagerLinks:mutate'],
    ['GET', '/v26/customers/123456789012/paymentsAccounts'],
    ['POST', '/v26/customers/123456789012/billingSetups:mutate'],
  ])('binds the billing customer permit to the path and fresh chosen connection for %s %s', async (method, path) => {
    const chosen = vi.fn(async () => true);
    await expect(permitsGoogleAdsWasselBillingCustomer(url(path), method, '123456789012', chosen, env, config)).resolves.toBe(true);
    expect(chosen).toHaveBeenCalledWith('123456789012');
    await expect(permitsGoogleAdsWasselBillingCustomer(url(path), method, '999999999999', chosen, env, config)).resolves.toBe(false);
    await expect(permitsGoogleAdsWasselBillingCustomer(url(path), method, '123456789012', async () => false, env, config)).resolves.toBe(false);
  });

  it('refuses a customer permit when its path customer differs even if the callback would allow it', async () => {
    const chosen = vi.fn(async () => true);
    await expect(permitsGoogleAdsWasselBillingCustomer(
      url('/v26/customers/999999999999/billingSetups:mutate'), 'POST', '123456789012', chosen, env, config,
    )).resolves.toBe(false);
    expect(chosen).not.toHaveBeenCalled();
  });

  it('allows manager fallback search without a body and only an exact PAUSED campaign mutation', async () => {
    const active = vi.fn(async () => true);
    const customer = '123456789012';
    const pause = { operations: [{ update: { resourceName: `customers/${customer}/campaigns/42`, status: 'PAUSED' }, updateMask: 'status' }] };
    await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/googleAds:search`), 'POST', customer, active, env, config)).resolves.toBe(true);
    await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/campaigns:mutate`), 'POST', customer, active, env, config, pause)).resolves.toBe(true);
    await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/campaigns:mutate`), 'POST', customer, active, env, config)).resolves.toBe(false);

    const invalid = [
      { operations: [{ update: { resourceName: `customers/${customer}/campaigns/42`, status: 'ENABLED' }, updateMask: 'status' }] },
      { operations: [{ update: { resourceName: `customers/${customer}/campaigns/42`, status: 'PAUSED', name: 'Renamed' }, updateMask: 'status' }] },
      { operations: [{ update: { resourceName: `customers/${customer}/campaigns/42`, status: 'PAUSED', campaignBudget: 'customers/123456789012/campaignBudgets/7' }, updateMask: 'status' }] },
      { operations: [{ update: { resourceName: 'customers/999999999999/campaigns/42', status: 'PAUSED' }, updateMask: 'status' }] },
      { operations: [{ update: { resourceName: `customers/${customer}/campaigns/42`, status: 'PAUSED' }, updateMask: 'status', create: {} }] },
      { operations: pause.operations, validateOnly: true },
      { operations: [{ update: { resourceName: `customers/${customer}/campaigns/42`, status: 'PAUSED' }, updateMask: 'status,name' }] },
    ];
    for (const body of invalid) {
      await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/campaigns:mutate`), 'POST', customer, active, env, config, body)).resolves.toBe(false);
    }
    await expect(permitsGoogleAdsManagerFallback(url('/v26/customers/999999999999/googleAds:search'), 'POST', customer, active, env, config)).resolves.toBe(false);
    await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/billingSetups:mutate`), 'POST', customer, active, env, config)).resolves.toBe(false);
    await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/googleAds:search?x=1`), 'POST', customer, active, env, config)).resolves.toBe(false);
    await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/googleAds:search`), 'GET', customer, active, env, config)).resolves.toBe(false);
    await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/googleAds:search`), 'POST', customer, async () => false, env, config)).resolves.toBe(false);
    await expect(permitsGoogleAdsManagerFallback(url(`/v26/customers/${customer}/campaigns:mutate`), 'POST', customer, active, env, googleAdsWasselPaysCapability, pause)).resolves.toBe(false);
  });
});
