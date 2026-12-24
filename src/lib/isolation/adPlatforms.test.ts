import { describe, expect, it, vi } from 'vitest';
import {
  adPlatformCapability, adPlatformEnabled, adPlatformEnvironmentVariable, permitsAdPlatform,
  type AdPlatform, type AdPlatformCapability, type AdPlatformOperation,
} from './adPlatforms';

function configuration(platform: AdPlatform, operation: AdPlatformOperation, patch: Record<string, boolean> = {}): AdPlatformCapability {
  return {
    ...adPlatformCapability,
    platforms: {
      ...adPlatformCapability.platforms,
      [platform]: {
        ...adPlatformCapability.platforms[platform],
        [operation === 'ads' ? 'adsEnabled' : 'organicEnabled']: true,
        ...patch,
      },
    },
  };
}

function options(platform: AdPlatform, operation: AdPlatformOperation, config = configuration(platform, operation)) {
  return {
    env: { [adPlatformEnvironmentVariable(platform)]: 'true' },
    config,
    operation,
    accountExternalId: 'registered_synthetic',
    permitAccount: vi.fn(async () => true),
  };
}

describe('non-Meta platform switches', () => {
  it('ships every platform off and requires both config and an exact environment flag', () => {
    for (const platform of ['tiktok', 'snapchat', 'google_ads', 'linkedin', 'x'] as const) {
      // 30 Nov (TikTok board F1): TikTok organic is on in config for TEST's private test post; the env flag still decides.
      expect(adPlatformCapability.platforms[platform].organicEnabled).toBe(platform === 'tiktok');
      // 2 Dec (Google board E5 stage 1): Google ads are on in config for TEST's paused campaigns; the env flag still decides.
      // 24 Dec (TikTok ads stage 1): TikTok ads are on in config too, for the advertiser sign-in only.
      expect(adPlatformCapability.platforms[platform].adsEnabled).toBe(platform === 'google_ads' || platform === 'tiktok');
      for (const operation of ['organic', 'ads'] as const) {
        expect(adPlatformEnabled(platform, operation)).toBe(false);
        expect(adPlatformEnabled(platform, operation, { [adPlatformEnvironmentVariable(platform)]: 'true' }))
          .toBe((platform === 'tiktok' && operation === 'organic') || ((platform === 'google_ads' || platform === 'tiktok') && operation === 'ads'));
        expect(adPlatformEnabled(platform, operation, { [adPlatformEnvironmentVariable(platform)]: '1' }, configuration(platform, operation))).toBe(false);
        expect(adPlatformEnabled(platform, operation, {}, configuration(platform, operation))).toBe(false);
      }
    }
    expect(adPlatformCapability.platforms.tiktok.tiktokAuditPassed).toBe(false);
    expect(adPlatformCapability.platforms.tiktok.tiktokSandboxEnabled).toBe(false);
    expect(adPlatformCapability.platforms.snapchat.snapchatAllowlisted).toBe(false);
    expect(adPlatformCapability.platforms.x.xAdsApproved).toBe(false);
    expect(adPlatformEnvironmentVariable('google_ads')).toBe('APP_GOOGLE_ADS_ENABLED');
  });

  it('does not confuse the selected organic and ads capabilities', async () => {
    const gate = options('tiktok', 'organic', configuration('tiktok', 'ads', { organicEnabled: false }));
    await expect(permitsAdPlatform(new URL('https://open.tiktokapis.com/v2/post/publish/creator_info/query/'), 'POST', gate)).resolves.toBe(false);
    expect(gate.permitAccount).not.toHaveBeenCalled();
  });
});

describe('reviewed TikTok routes', () => {
  it('allows creator info, video init and status only through HTTPS POST', async () => {
    const gate = options('tiktok', 'organic');
    for (const path of ['creator_info/query', 'video/init', 'status/fetch']) {
      await expect(permitsAdPlatform(new URL(`https://open.tiktokapis.com/v2/post/publish/${path}/`), 'post', gate)).resolves.toBe(true);
    }
    expect(gate.permitAccount).toHaveBeenCalledTimes(3);
    expect(gate.permitAccount).toHaveBeenLastCalledWith('tiktok', 'registered_synthetic');
    await expect(permitsAdPlatform(new URL('https://open.tiktokapis.com/v2/post/publish/video/init/?unexpected=1'), 'POST', gate)).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://open.tiktokapis.com/v2/post/publish/video/init/'), 'GET', gate)).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('http://open.tiktokapis.com/v2/post/publish/video/init/'), 'POST', gate)).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://user@open.tiktokapis.com/v2/post/publish/video/init/'), 'POST', gate)).resolves.toBe(false);
  });

  it('requires exactly one provider upload id and token and rejects lookalike hosts', async () => {
    const gate = options('tiktok', 'organic');
    const upload = new URL('https://open-upload.tiktokapis.com/video/?upload_id=synthetic&upload_token=synthetic');
    await expect(permitsAdPlatform(upload, 'PUT', gate)).resolves.toBe(true);
    upload.searchParams.append('upload_id', 'duplicate');
    await expect(permitsAdPlatform(upload, 'PUT', gate)).resolves.toBe(false);
    upload.searchParams.set('unexpected', '1');
    await expect(permitsAdPlatform(upload, 'PUT', gate)).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://open-upload.tiktokapis.com/video/?upload_id=synthetic'), 'PUT', gate)).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://open-upload.tiktokapis.com.evil.example/video/?upload_id=synthetic&upload_token=synthetic'), 'PUT', gate)).resolves.toBe(false);
  });

  it('enables the deprecated sandbox only with its separate config switch', async () => {
    const url = new URL('https://sandbox-ads.tiktok.com/open_api/v1.3/campaign/create/');
    await expect(permitsAdPlatform(url, 'POST', options('tiktok', 'ads'))).resolves.toBe(false);
    const gate = options('tiktok', 'ads', configuration('tiktok', 'ads', { tiktokSandboxEnabled: true }));
    await expect(permitsAdPlatform(url, 'POST', gate)).resolves.toBe(true);
    expect(gate.permitAccount).toHaveBeenCalledOnce();
  });

  it('rejects duplicate or unexpected reporting query keys and unregistered advertisers', async () => {
    const gate = options('tiktok', 'ads');
    const query = 'advertiser_id=registered_synthetic&report_type=BASIC&data_level=AUCTION_CAMPAIGN&dimensions=%5B%22campaign_id%22%5D&metrics=%5B%22spend%22%5D&start_date=2026-11-01&end_date=2026-11-02&page=1&page_size=1000';
    const report = new URL(`https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/?${query}`);
    await expect(permitsAdPlatform(report, 'GET', gate)).resolves.toBe(true);
    report.searchParams.append('page', '2');
    await expect(permitsAdPlatform(report, 'GET', gate)).resolves.toBe(false);
    report.searchParams.delete('page');
    report.searchParams.set('page', '1');
    report.searchParams.set('unknown', '1');
    await expect(permitsAdPlatform(report, 'GET', gate)).resolves.toBe(false);
    report.searchParams.delete('unknown');
    const blank = new URL(report);
    blank.searchParams.set('advertiser_id', '');
    await expect(permitsAdPlatform(blank, 'GET', { ...gate, accountExternalId: undefined })).resolves.toBe(false);
    gate.permitAccount.mockResolvedValueOnce(false);
    await expect(permitsAdPlatform(report, 'GET', gate)).resolves.toBe(false);
    gate.permitAccount.mockRejectedValueOnce(new Error('Registry unavailable'));
    await expect(permitsAdPlatform(report, 'GET', gate)).resolves.toBe(false);
  });
});

describe('reviewed Snapchat routes', () => {
  it('requires the organic allowlist in addition to both capability switches', async () => {
    const url = new URL('https://businessapi.snapchat.com/v1/public_profiles/registered_synthetic/media');
    await expect(permitsAdPlatform(url, 'POST', options('snapchat', 'organic'))).resolves.toBe(false);
    const gate = options('snapchat', 'organic', configuration('snapchat', 'organic', { snapchatAllowlisted: true }));
    await expect(permitsAdPlatform(url, 'POST', gate)).resolves.toBe(true);
    gate.permitAccount.mockResolvedValueOnce(false);
    await expect(permitsAdPlatform(new URL('https://businessapi.snapchat.com/v1/public_profiles/unregistered_synthetic/stories'), 'POST', { ...gate, accountExternalId: undefined })).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://businessapi.snapchat.com/v1/public_profiles/registered_synthetic/media?unexpected=1'), 'POST', gate)).resolves.toBe(false);
  });

  it('checks URL account ids, JSON-body account ids, stats queries and update methods', async () => {
    const gate = options('snapchat', 'ads');
    await expect(permitsAdPlatform(new URL('https://adsapi.snapchat.com/v1/adaccounts/registered_synthetic/campaigns'), 'POST', gate)).resolves.toBe(true);
    await expect(permitsAdPlatform(new URL('https://adsapi.snapchat.com/v1/campaigns/campaign_synthetic/adsquads'), 'POST', gate)).resolves.toBe(true);
    expect(gate.permitAccount).toHaveBeenCalledTimes(2);
    await expect(permitsAdPlatform(new URL('https://adsapi.snapchat.com/v1/adaccounts/registered_synthetic/campaigns'), 'PATCH', gate)).resolves.toBe(false);
    const stats = new URL('https://adsapi.snapchat.com/v1/campaigns/campaign_synthetic/stats?granularity=DAY&start_time=2026-11-01T00%3A00%3A00.000Z&end_time=2026-11-04T00%3A00%3A00.000Z&fields=impressions%2Cswipes%2Cspend&limit=200&omit_empty=false');
    await expect(permitsAdPlatform(stats, 'GET', gate)).resolves.toBe(true);
    stats.searchParams.append('limit', '200');
    await expect(permitsAdPlatform(stats, 'GET', gate)).resolves.toBe(false);
    stats.searchParams.delete('limit');
    stats.searchParams.set('limit', '200');
    stats.searchParams.set('unexpected', '1');
    await expect(permitsAdPlatform(stats, 'GET', gate)).resolves.toBe(false);
  });
});


describe('Google, LinkedIn and X reviewed routes', () => {
  it('allows Google v26 requests only for their registered customer', async () => {
    const gate = options('google_ads', 'ads');
    const url = new URL('https://googleads.googleapis.com/v26/customers/1234567890/googleAds:mutate');
    await expect(permitsAdPlatform(url, 'POST', { ...gate, accountExternalId: '1234567890' })).resolves.toBe(true);
    await expect(permitsAdPlatform(new URL('https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search?developer_token=forbidden'), 'POST', { ...gate, accountExternalId: '1234567890' })).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://googleads.googleapis.com/v25/customers/1234567890/googleAds:mutate'), 'POST', gate)).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://googleads.googleapis.com/v26/customers/9988776655:createCustomerClient'), 'POST', { ...gate, accountExternalId: undefined })).resolves.toBe(true);
  });

  it('allows the campaign edit services (budget, keywords, ad) only for the registered customer', async () => {
    // The registry knows only customer 1234567890; the path's customer is what it is asked about.
    const gate = { ...options('google_ads', 'ads'), accountExternalId: undefined, permitAccount: vi.fn(async (_platform: string, id: string) => id === '1234567890') };
    for (const service of ['campaignBudgets:mutate', 'adGroupCriteria:mutate', 'ads:mutate']) {
      await expect(permitsAdPlatform(new URL(`https://googleads.googleapis.com/v26/customers/1234567890/${service}`), 'POST', gate)).resolves.toBe(true);
      await expect(permitsAdPlatform(new URL(`https://googleads.googleapis.com/v26/customers/5555555555/${service}`), 'POST', gate)).resolves.toBe(false);
      await expect(permitsAdPlatform(new URL(`https://googleads.googleapis.com/v26/customers/1234567890/${service}`), 'GET', gate)).resolves.toBe(false);
      await expect(permitsAdPlatform(new URL(`https://googleads.googleapis.com/v26/customers/1234567890/${service}?validateOnly=true`), 'POST', gate)).resolves.toBe(false);
    }
    // Other services stay closed: ad group ads, assets and the ad group itself are not edited by Wassel.
    for (const service of ['adGroupAds:mutate', 'assets:mutate', 'adGroups:mutate', 'ads:get']) {
      await expect(permitsAdPlatform(new URL(`https://googleads.googleapis.com/v26/customers/1234567890/${service}`), 'POST', gate)).resolves.toBe(false);
    }
  });

  it('binds LinkedIn routes and rejects unexpected upload or analytics parameters', async () => {
    const gate = options('linkedin', 'organic');
    await expect(permitsAdPlatform(new URL('https://api.linkedin.com/rest/images?action=initializeUpload'), 'POST', gate)).resolves.toBe(true);
    await expect(permitsAdPlatform(new URL('https://www.linkedin.com/dms-uploads/synthetic?ut=synthetic'), 'PUT', gate)).resolves.toBe(true);
    await expect(permitsAdPlatform(new URL('https://www.linkedin.com/dms-uploads/synthetic?ut=synthetic&unexpected=1'), 'PUT', gate)).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://api.linkedin.com/rest/posts/urn%3Ali%3Ashare%3A42?viewContext=AUTHOR'), 'GET', gate)).resolves.toBe(true);
    const ads = options('linkedin', 'ads');
    const analytics = new URL('https://api.linkedin.com/rest/adAnalytics?q=analytics&accounts=List(urn%3Ali%3AsponsoredAccount%3A123456)');
    await expect(permitsAdPlatform(analytics, 'GET', { ...ads, accountExternalId: undefined })).resolves.toBe(true);
    expect(ads.permitAccount).toHaveBeenLastCalledWith('linkedin', '123456');
    analytics.searchParams.set('accounts', 'List(urn:li:sponsoredAccount:123456),List(urn:li:sponsoredAccount:654321)');
    await expect(permitsAdPlatform(analytics, 'GET', { ...ads, accountExternalId: undefined })).resolves.toBe(false);
  });

  it('admits only one exact first-page LinkedIn comments read', async () => {
    const gate = options('linkedin', 'organic');
    const path = '/rest/socialActions/urn%3Ali%3AugcPost%3A7096759617162018816/comments';
    await expect(permitsAdPlatform(new URL(`https://api.linkedin.com${path}?start=0&count=50`), 'GET', gate)).resolves.toBe(true);
    const disabled = options('linkedin', 'organic', configuration('linkedin', 'ads'));
    await expect(permitsAdPlatform(new URL(`https://api.linkedin.com${path}?start=0&count=50`), 'GET', disabled)).resolves.toBe(false);
    expect(disabled.permitAccount).not.toHaveBeenCalled();
    for (const [target, method] of [
      [`https://api.linkedin.com${path}?start=0&count=50`, 'POST'],
      ['https://api.linkedin.com/rest/socialActions/urn%3Ali%3Ashare%3A42/likes?start=0&count=50', 'GET'],
      [`https://api.linkedin.com${path}?start=0&count=50&ids=unexpected`, 'GET'],
      [`https://api.linkedin.com${path}?start=0`, 'GET'],
      [`https://api.linkedin.com${path}?count=50`, 'GET'],
      ['https://example.com/rest/socialActions/urn%3Ali%3Ashare%3A42/comments?start=0&count=50', 'GET'],
      ['https://api.linkedin.com/rest/socialActions/urn%3Ali%3Acomment%3A42/comments?start=0&count=50', 'GET'],
      [`https://api.linkedin.com${path}?start=0&count=50&count=50`, 'GET'],
      [`https://api.linkedin.com${path}?start=0&count=0`, 'GET'],
      [`https://api.linkedin.com${path}?start=0&count=101`, 'GET'],
    ] as const) {
      await expect(permitsAdPlatform(new URL(target), method, gate)).resolves.toBe(false);
    }
    expect(gate.permitAccount).toHaveBeenCalledOnce();
  });

  it('allows only the two X organic creates and keeps ads approval closed', async () => {
    const gate = options('x', 'organic');
    for (const path of ['/2/tweets', '/2/media/upload']) await expect(permitsAdPlatform(new URL(`https://api.x.com${path}`), 'POST', gate)).resolves.toBe(true);
    await expect(permitsAdPlatform(new URL('https://api.x.com/2/media/upload/initialize'), 'POST', gate)).resolves.toBe(false);
    await expect(permitsAdPlatform(new URL('https://ads-api.x.com/12/accounts/synthetic/campaigns?entity_status=PAUSED'), 'POST', options('x', 'ads'))).resolves.toBe(false);
  });
});
