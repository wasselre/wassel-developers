import { adPlatforms, tiktokSnapchatAds as manifest } from '../../../config/runtimeBindings.js';

/**
 * B14 for TikTok and Snapchat (docs/marketing/platforms/tiktok.md and snapchat.md, "Ads writes"): connect the
 * client's own TikTok advertiser account, and create campaigns paused on the client's own TikTok or Snapchat ad
 * account. There is no turn-on: it waits for TikTok's and Snap's payment answers (platform-applications.md T1, S2).
 *
 * Every switch needs its config flag, the platform's `adsEnabled` in config/ad-platforms.json, and on the server
 * the platform's APP_<PLATFORM>_ENABLED plus the route's own environment flag. The browser sees config only.
 */
export interface TikTokSnapchatAdsCapability {
  _comment?: string;
  tiktok: { advertiserAuthEnabled: boolean; campaignsEnabled: boolean; activationEnabled?: boolean };
  snapchat: { campaignsEnabled: boolean; activationEnabled?: boolean };
}

export const tiktokSnapchatAdsCapability: TikTokSnapchatAdsCapability = manifest;

type Environment = Record<string, string | undefined>;
const serverEnv = (): Environment | undefined => typeof process !== 'undefined' ? process.env : undefined;
const egressEnv = (): Environment => typeof process !== 'undefined' ? process.env : {};

export const TIKTOK_ADS_PATH = '/api/tiktok-ads';
export const SNAPCHAT_ADS_PATH = '/api/snapchat-ads';
/** The relay's callback name for TikTok advertiser authorization (connect.wassel.re/callback/tiktok_ads). */
export const TIKTOK_ADS_CONNECT_PLATFORM = 'tiktok_ads';

/** The platform's own ads switch (config/ad-platforms.json `adsEnabled`); tests pass their own. */
export type PlatformAds = Record<'tiktok' | 'snapchat', boolean>;
const manifestAds = (): PlatformAds => ({
  tiktok: adPlatforms.platforms.tiktok?.adsEnabled === true,
  snapchat: adPlatforms.platforms.snapchat?.adsEnabled === true,
});

function switched(configured: boolean, platform: 'tiktok' | 'snapchat', flag: string, env: Environment | undefined, ads: PlatformAds): boolean {
  if (!configured || ads[platform] !== true) return false;
  if (env === undefined) return true;
  return env[`APP_${platform.toUpperCase()}_ENABLED`] === 'true' && env[flag] === 'true';
}

export function tiktokAdvertiserAuthEnabled(
  env: Environment | undefined = serverEnv(),
  config: TikTokSnapchatAdsCapability = tiktokSnapchatAdsCapability,
  ads: PlatformAds = manifestAds(),
): boolean {
  return switched(config.tiktok?.advertiserAuthEnabled === true, 'tiktok', 'APP_TIKTOK_ADS_AUTH_ENABLED', env, ads);
}

export function tiktokCampaignsEnabled(
  env: Environment | undefined = serverEnv(),
  config: TikTokSnapchatAdsCapability = tiktokSnapchatAdsCapability,
  ads: PlatformAds = manifestAds(),
): boolean {
  return switched(config.tiktok?.campaignsEnabled === true, 'tiktok', 'APP_TIKTOK_ADS_CAMPAIGNS_ENABLED', env, ads);
}

export function snapchatCampaignsEnabled(
  env: Environment | undefined = serverEnv(),
  config: TikTokSnapchatAdsCapability = tiktokSnapchatAdsCapability,
  ads: PlatformAds = manifestAds(),
): boolean {
  return switched(config.snapchat?.campaignsEnabled === true, 'snapchat', 'APP_SNAPCHAT_ADS_CAMPAIGNS_ENABLED', env, ads);
}

/** /api/tiktok-ads serves while either TikTok switch is on; each action checks its own switch again. */
export function tiktokAdsPathEnabled(path: string): boolean {
  return path === TIKTOK_ADS_PATH && (tiktokAdvertiserAuthEnabled() || tiktokCampaignsEnabled());
}

export function snapchatAdsPathEnabled(path: string): boolean {
  return path === SNAPCHAT_ADS_PATH && snapchatCampaignsEnabled();
}

function clean(url: URL): boolean {
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.port;
}

function exactQuery(url: URL, keys: readonly string[]): boolean {
  const present = [...new Set(url.searchParams.keys())];
  return present.length === keys.length && keys.every(key => url.searchParams.getAll(key).length === 1 && Boolean(url.searchParams.get(key)));
}

/**
 * The account set-up reads and the token exchange these routes add, exactly (tiktok.md "Ads writes" A2–A5):
 * POST `/open_api/v1.3/oauth2/access_token/` (advertiser authorization on), GET `/open_api/v1.3/advertiser/info/`
 * with only `advertiser_ids` and `fields` (either TikTok switch on), and the creative pickers GET `/identity/get/`
 * (TT_USER) and GET `/file/video/ad/search/` (campaigns on). Production host only.
 */
export function permitsTikTokAdsSetup(
  url: URL,
  method: string,
  env: Environment = egressEnv(),
  config: TikTokSnapchatAdsCapability = tiktokSnapchatAdsCapability,
  ads: PlatformAds = manifestAds(),
): boolean {
  if (!clean(url) || url.origin !== 'https://business-api.tiktok.com') return false;
  const verb = method.toUpperCase();
  if (verb === 'POST' && url.pathname === '/open_api/v1.3/oauth2/access_token/') {
    return !url.search && tiktokAdvertiserAuthEnabled(env, config, ads);
  }
  if (verb === 'GET' && url.pathname === '/open_api/v1.3/advertiser/info/') {
    return exactQuery(url, ['advertiser_ids', 'fields']) && (tiktokAdvertiserAuthEnabled(env, config, ads) || tiktokCampaignsEnabled(env, config, ads));
  }
  // A3–A4 (tiktok.md §5.2): the creative pickers, while the campaigns switch is on.
  if (verb === 'GET' && url.pathname === '/open_api/v1.3/identity/get/') {
    return exactQuery(url, ['advertiser_id', 'identity_type', 'page', 'page_size']) && url.searchParams.get('identity_type') === 'TT_USER'
      && tiktokCampaignsEnabled(env, config, ads);
  }
  if (verb === 'GET' && url.pathname === '/open_api/v1.3/file/video/ad/search/') {
    return exactQuery(url, ['advertiser_id', 'page', 'page_size']) && tiktokCampaignsEnabled(env, config, ads);
  }
  return false;
}

/**
 * Snapchat set-up reads (snapchat.md "Ads writes" S1–S4): GET `/v1/me/organizations?with_ad_accounts=true`,
 * GET `/v1/adaccounts/{id}` with no query, GET `/v1/adaccounts/{id}/media?type=VIDEO`, and GET
 * `businessapi.snapchat.com/v1/organizations/{id}/public_profiles?limit=50`, only while the Snapchat campaigns
 * switch is on.
 */
export function permitsSnapchatAdsSetup(
  url: URL,
  method: string,
  env: Environment = egressEnv(),
  config: TikTokSnapchatAdsCapability = tiktokSnapchatAdsCapability,
  ads: PlatformAds = manifestAds(),
): boolean {
  if (!clean(url) || method.toUpperCase() !== 'GET' || !snapchatCampaignsEnabled(env, config, ads)) return false;
  // S4 (snapchat.md §5.1): the Public Profiles of the ad account's organization, one page of 50.
  if (url.origin === 'https://businessapi.snapchat.com') {
    return /^\/v1\/organizations\/[A-Za-z0-9_-]{1,100}\/public_profiles$/.test(url.pathname)
      && exactQuery(url, ['limit']) && url.searchParams.get('limit') === '50';
  }
  if (url.origin !== 'https://adsapi.snapchat.com') return false;
  if (url.pathname === '/v1/me/organizations') return exactQuery(url, ['with_ad_accounts']) && url.searchParams.get('with_ad_accounts') === 'true';
  // S3: the ad account's videos.
  if (/^\/v1\/adaccounts\/[A-Za-z0-9_-]{1,100}\/media$/.test(url.pathname)) return exactQuery(url, ['type']) && url.searchParams.get('type') === 'VIDEO';
  return /^\/v1\/adaccounts\/[A-Za-z0-9_-]{1,100}$/.test(url.pathname) && !url.search;
}

export function tiktokActivationEnabled(env: Environment | undefined = serverEnv(), config: TikTokSnapchatAdsCapability = tiktokSnapchatAdsCapability, ads: PlatformAds = manifestAds()): boolean {
  return tiktokCampaignsEnabled(env, config, ads) && switched(config.tiktok?.activationEnabled === true, 'tiktok', 'APP_TIKTOK_ADS_ACTIVATION_ENABLED', env, ads);
}
export function snapchatActivationEnabled(env: Environment | undefined = serverEnv(), config: TikTokSnapchatAdsCapability = tiktokSnapchatAdsCapability, ads: PlatformAds = manifestAds()): boolean {
  return snapchatCampaignsEnabled(env, config, ads) && switched(config.snapchat?.activationEnabled === true, 'snapchat', 'APP_SNAPCHAT_ADS_ACTIVATION_ENABLED', env, ads);
}
