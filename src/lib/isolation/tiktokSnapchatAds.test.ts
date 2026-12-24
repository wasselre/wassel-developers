import { describe, expect, it } from 'vitest';
import {
  permitsSnapchatAdsSetup, permitsTikTokAdsSetup, snapchatAdsPathEnabled, snapchatCampaignsEnabled, tiktokActivationEnabled, tiktokAdsPathEnabled,
  tiktokAdvertiserAuthEnabled, tiktokCampaignsEnabled, tiktokSnapchatAdsCapability, type TikTokSnapchatAdsCapability,
} from './tiktokSnapchatAds';
import { adPlatforms } from '../../../config/runtimeBindings';
import { apiPathEnabled } from './policy';
import { permitsAdPlatform } from './adPlatforms';

const on: TikTokSnapchatAdsCapability = { tiktok: { advertiserAuthEnabled: true, campaignsEnabled: true }, snapchat: { campaignsEnabled: true } };
const env = {
  APP_TIKTOK_ENABLED: 'true', APP_TIKTOK_ADS_AUTH_ENABLED: 'true', APP_TIKTOK_ADS_CAMPAIGNS_ENABLED: 'true',
  APP_SNAPCHAT_ENABLED: 'true', APP_SNAPCHAT_ADS_CAMPAIGNS_ENABLED: 'true',
};

describe('B14 TikTok and Snapchat switches', () => {
  const accessToken = new URL('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/');
  const advertiserInfo = new URL('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/?advertiser_ids=%5B%221%22%5D&fields=%5B%22name%22%5D');

  it('ship with only TikTok advertiser sign-in on in config: no campaigns, no turn-on, nothing for Snapchat', () => {
    expect(tiktokSnapchatAdsCapability.tiktok).toEqual({ advertiserAuthEnabled: true, campaignsEnabled: false, activationEnabled:false });
    expect(tiktokSnapchatAdsCapability.snapchat).toEqual({ campaignsEnabled: false,activationEnabled:false });
    // Even with every env flag set, campaigns stay off until config says otherwise.
    expect(tiktokAdvertiserAuthEnabled(env)).toBe(true);
    expect(tiktokCampaignsEnabled(env)).toBe(false);
    expect(tiktokActivationEnabled({ ...env, APP_TIKTOK_ADS_ACTIVATION_ENABLED: 'true' })).toBe(false);
    expect(snapchatCampaignsEnabled(env)).toBe(false);
    expect(snapchatAdsPathEnabled('/api/snapchat-ads')).toBe(false);
    expect(apiPathEnabled('/api/snapchat-ads')).toBe(false);
    expect(permitsSnapchatAdsSetup(new URL('https://adsapi.snapchat.com/v1/me/organizations?with_ad_accounts=true'), 'GET', env)).toBe(false);
  });

  it('keeps TikTok sign-in closed on every deployment that does not set both env flags', () => {
    for (const closed of [{}, { APP_TIKTOK_ENABLED: 'true' }, { APP_TIKTOK_ADS_AUTH_ENABLED: 'true' }]) {
      expect(tiktokAdvertiserAuthEnabled(closed)).toBe(false);
      expect(permitsTikTokAdsSetup(accessToken, 'POST', closed)).toBe(false);
      expect(permitsTikTokAdsSetup(advertiserInfo, 'GET', closed)).toBe(false);
    }
    expect(permitsTikTokAdsSetup(accessToken, 'POST', env)).toBe(true);
    expect(permitsTikTokAdsSetup(advertiserInfo, 'GET', env)).toBe(true);
    // The creative pickers belong to campaigns, which are off.
    expect(permitsTikTokAdsSetup(new URL('https://business-api.tiktok.com/open_api/v1.3/identity/get/?advertiser_id=1&identity_type=TT_USER&page=1&page_size=100'), 'GET', env)).toBe(false);
  });

  it('also needs the platform ads switch in config/ad-platforms.json', () => {
    expect(adPlatforms.platforms.tiktok.adsEnabled).toBe(true);
    expect(adPlatforms.platforms.snapchat.adsEnabled).toBe(false);
    // The route config alone is not enough while adsEnabled is off.
    expect(tiktokAdvertiserAuthEnabled(env, on, { tiktok: false, snapchat: false })).toBe(false);
    expect(tiktokCampaignsEnabled(env, on, { tiktok: false, snapchat: false })).toBe(false);
    expect(snapchatCampaignsEnabled(env, on)).toBe(false);
  });

  it('refuses every set-up request without the env flags, whatever the URL', async () => {
    for (const [url, method] of [
      [accessToken.href, 'POST'],
      [advertiserInfo.href, 'GET'],
      ['https://adsapi.snapchat.com/v1/me/organizations?with_ad_accounts=true', 'GET'],
      ['https://adsapi.snapchat.com/v1/adaccounts/acct_1', 'GET'],
    ] as const) {
      await expect(permitsAdPlatform(new URL(url), method, { env: {} })).resolves.toBe(false);
    }
  });
});

describe('B14 set-up egress shapes (switches on)', () => {
  const ads = { tiktok: true, snapchat: true };
  const tiktok = (url: string, method = 'GET') => permitsTikTokAdsSetup(new URL(url), method, env, on, ads);
  const snap = (url: string, method = 'GET') => permitsSnapchatAdsSetup(new URL(url), method, env, on, ads);

  it('allows TikTok only the token exchange and the advertiser read with exactly its two keys', () => {
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/', 'POST')).toBe(true);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/?advertiser_ids=%5B%221%22%5D&fields=%5B%22name%22%5D')).toBe(true);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/?x=1', 'POST')).toBe(false);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/', 'GET')).toBe(false);
    expect(tiktok('https://sandbox-ads.tiktok.com/open_api/v1.3/oauth2/access_token/', 'POST')).toBe(false);
    expect(tiktok('https://business-api.tiktok.com:8443/open_api/v1.3/oauth2/access_token/', 'POST')).toBe(false);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/?advertiser_ids=%5B%221%22%5D')).toBe(false);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/?advertiser_ids=a&fields=b&page=1')).toBe(false);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/oauth2/advertiser/get/?app_id=1&secret=2')).toBe(false);
  });

  it('allows the creative pickers only with exactly their documented query keys', () => {
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/identity/get/?advertiser_id=1&identity_type=TT_USER&page=1&page_size=100')).toBe(true);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/identity/get/?advertiser_id=1&identity_type=CUSTOMIZED_USER&page=1&page_size=100')).toBe(false);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/identity/get/?advertiser_id=1&page=1&page_size=100')).toBe(false);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/file/video/ad/search/?advertiser_id=1&page=1&page_size=100')).toBe(true);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/file/video/ad/search/?advertiser_id=1&page=1&page_size=100&filtering=%7B%7D')).toBe(false);
    expect(tiktok('https://business-api.tiktok.com/open_api/v1.3/file/video/ad/upload/', 'POST')).toBe(false);
    const authOnly = { ...on, tiktok: { advertiserAuthEnabled: true, campaignsEnabled: false } };
    expect(permitsTikTokAdsSetup(new URL('https://business-api.tiktok.com/open_api/v1.3/file/video/ad/search/?advertiser_id=1&page=1&page_size=100'), 'GET', env, authOnly, ads)).toBe(false);
    expect(snap('https://adsapi.snapchat.com/v1/adaccounts/acct_1/media?type=VIDEO')).toBe(true);
    expect(snap('https://adsapi.snapchat.com/v1/adaccounts/acct_1/media')).toBe(false);
    expect(snap('https://adsapi.snapchat.com/v1/adaccounts/acct_1/media?type=IMAGE')).toBe(false);
    expect(snap('https://businessapi.snapchat.com/v1/organizations/org_1/public_profiles?limit=50')).toBe(true);
    expect(snap('https://businessapi.snapchat.com/v1/organizations/org_1/public_profiles?limit=50&cursor=x')).toBe(false);
    expect(snap('https://businessapi.snapchat.com/v1/public_profiles/p1/stories')).toBe(false);
  });

  it('closes the token exchange when only campaigns are on, but keeps the advertiser read', () => {
    const campaignsOnly = { ...on, tiktok: { advertiserAuthEnabled: false, campaignsEnabled: true } };
    expect(permitsTikTokAdsSetup(new URL('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/'), 'POST', env, campaignsOnly, ads)).toBe(false);
    expect(permitsTikTokAdsSetup(new URL('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/?advertiser_ids=a&fields=b'), 'GET', env, campaignsOnly, ads)).toBe(true);
  });

  it('allows Snapchat only the organization list and one ad account read', () => {
    expect(snap('https://adsapi.snapchat.com/v1/me/organizations?with_ad_accounts=true')).toBe(true);
    expect(snap('https://adsapi.snapchat.com/v1/adaccounts/acct_1')).toBe(true);
    expect(snap('https://adsapi.snapchat.com/v1/me/organizations')).toBe(false);
    expect(snap('https://adsapi.snapchat.com/v1/me/organizations?with_ad_accounts=false')).toBe(false);
    expect(snap('https://adsapi.snapchat.com/v1/adaccounts/acct_1?x=1')).toBe(false);
    expect(snap('https://adsapi.snapchat.com/v1/adaccounts/acct_1', 'POST')).toBe(false);
    expect(snap('https://adsapi.snapchat.com/v1/organizations/org/adaccounts')).toBe(false);
  });

  it('turns each switch on only with config, the platform ads switch and both env flags', () => {
    expect(tiktokCampaignsEnabled(env, on, ads)).toBe(true);
    expect(tiktokCampaignsEnabled({ ...env, APP_TIKTOK_ADS_CAMPAIGNS_ENABLED: undefined }, on, ads)).toBe(false);
    expect(tiktokAdvertiserAuthEnabled({ ...env, APP_TIKTOK_ENABLED: 'false' }, on, ads)).toBe(false);
    expect(snapchatCampaignsEnabled({ ...env, APP_SNAPCHAT_ADS_CAMPAIGNS_ENABLED: '1' }, on, ads)).toBe(false);
    expect(snapchatCampaignsEnabled(env, on, { tiktok: true, snapchat: false })).toBe(false);
    expect(snapchatCampaignsEnabled(env, on, ads)).toBe(true);
  });
});
