import { adPlatforms as manifest } from '../../../config/runtimeBindings.js';
import { permitsSnapchatAdsSetup, permitsTikTokAdsSetup } from './tiktokSnapchatAds.js';

export const AD_PLATFORMS = ['tiktok', 'snapchat', 'google_ads', 'linkedin', 'x'] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];
export type AdPlatformOperation = 'organic' | 'ads';

export interface AdPlatformSwitch {
  organicEnabled: boolean;
  adsEnabled: boolean;
  tiktokAuditPassed?: boolean;
  tiktokSandboxEnabled?: boolean;
  snapchatAllowlisted?: boolean;
  xAdsApproved?: boolean;
}

export interface AdPlatformCapability {
  application: string;
  platforms: Record<AdPlatform, AdPlatformSwitch>;
}

export const adPlatformCapability = manifest as AdPlatformCapability;

type Environment = Record<string, string | undefined>;

export function adPlatformEnvironmentVariable(platform: AdPlatform): string {
  return `APP_${platform.toUpperCase()}_ENABLED`;
}

export function adPlatformEnabled(
  platform: AdPlatform,
  operation: AdPlatformOperation,
  env: Environment = typeof process !== 'undefined' ? process.env : {},
  config: AdPlatformCapability = adPlatformCapability,
): boolean {
  const flag = operation === 'ads' ? config.platforms[platform]?.adsEnabled : config.platforms[platform]?.organicEnabled;
  return flag === true && env[adPlatformEnvironmentVariable(platform)] === 'true';
}

export function tiktokAuditPassed(config: AdPlatformCapability = adPlatformCapability): boolean {
  return config.platforms.tiktok.tiktokAuditPassed === true;
}

export function snapchatAllowlisted(config: AdPlatformCapability = adPlatformCapability): boolean {
  return config.platforms.snapchat.snapchatAllowlisted === true;
}

export interface AdPlatformPermitOptions {
  env?: Environment;
  config?: AdPlatformCapability;
  operation?: AdPlatformOperation;
  accountExternalId?: string;
  permitAccount?: (platform: AdPlatform, externalId: string) => Promise<boolean>;
}

function cleanUrl(url: URL): boolean {
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
}

function singleQueryKeys(url: URL, allowed: readonly string[]): boolean {
  const keys = [...new Set(url.searchParams.keys())];
  return keys.every(key => allowed.includes(key) && url.searchParams.getAll(key).length === 1);
}

function tiktokOrganicRoute(url: URL, method: string): null | false {
  if (url.origin === 'https://open-upload.tiktokapis.com') {
    return method === 'PUT' && url.pathname === '/video/'
      && singleQueryKeys(url, ['upload_id', 'upload_token'])
      && Boolean(url.searchParams.get('upload_id') && url.searchParams.get('upload_token')) ? null : false;
  }
  if (url.origin !== 'https://open.tiktokapis.com' || url.search) return false;
  return method === 'POST' && [
    '/v2/post/publish/creator_info/query/',
    '/v2/post/publish/video/init/',
    '/v2/post/publish/status/fetch/',
  ].includes(url.pathname) ? null : false;
}

function tiktokAdsRoute(url: URL, method: string, config: AdPlatformCapability): string | null | false {
  const production = url.origin === 'https://business-api.tiktok.com';
  const sandbox = url.origin === 'https://sandbox-ads.tiktok.com' && config.platforms.tiktok.tiktokSandboxEnabled === true;
  if (!production && !sandbox) return false;
  if (method === 'POST' && !url.search && [
    '/open_api/v1.3/campaign/create/',
    '/open_api/v1.3/adgroup/create/',
    '/open_api/v1.3/ad/create/',
    '/open_api/v1.3/campaign/status/update/',
    '/open_api/v1.3/adgroup/status/update/',
    '/open_api/v1.3/ad/status/update/',
  ].includes(url.pathname)) return null;
  if (method === 'GET' && /^\/open_api\/v1.3\/(campaign|adgroup|ad)\/get\/$/.test(url.pathname)) {
    return singleQueryKeys(url, ['advertiser_id','filtering','page','page_size']) ? url.searchParams.get('advertiser_id') || false : false;
  }
  if (method !== 'GET' || url.pathname !== '/open_api/v1.3/report/integrated/get/') return false;
  if (!singleQueryKeys(url, [
    'advertiser_id', 'report_type', 'data_level', 'dimensions', 'metrics', 'start_date', 'end_date',
    'page', 'page_size', 'filtering', 'query_lifetime', 'enable_total_metrics',
  ])) return false;
  return url.searchParams.get('advertiser_id') || false;
}

function snapchatOrganicRoute(url: URL, method: string): string | null | false {
  if (url.origin !== 'https://businessapi.snapchat.com' || method !== 'POST' || url.search) return false;
  const direct = url.pathname.match(/^\/v1\/public_profiles\/([A-Za-z0-9_-]+)\/(media|stories|spotlights)$/);
  if (direct) return direct[1]!;
  const upload = url.pathname.match(/^\/us\/v1\/public_profiles\/([A-Za-z0-9_-]+)\/media\/([A-Za-z0-9_-]+)\/multipart-upload$/);
  return upload ? upload[1]! : false;
}

function snapchatAdsRoute(url: URL, method: string): string | null | false {
  if (url.origin !== 'https://adsapi.snapchat.com') return false;
  if (method === 'POST' && !url.search) {
    const account = url.pathname.match(/^\/v1\/adaccounts\/([A-Za-z0-9_-]+)\/(campaigns|creatives)$/);
    if (account) return account[1]!;
    if (/^\/v1\/campaigns\/[A-Za-z0-9_-]+\/adsquads$/.test(url.pathname)
      || /^\/v1\/adsquads\/[A-Za-z0-9_-]+\/ads$/.test(url.pathname)) return null;
  }
  if (method === 'PUT' && !url.search) {
    const account = url.pathname.match(/^\/v1\/adaccounts\/([A-Za-z0-9_-]+)\/campaigns$/);
    if (account) return account[1]!;
    return /^\/v1\/(?:campaigns\/[A-Za-z0-9_-]+\/adsquads|adsquads\/[A-Za-z0-9_-]+\/ads)$/.test(url.pathname) ? null : false;
  }
  if (method === 'GET') {
    const campaigns = url.pathname.match(/^\/v1\/adaccounts\/([A-Za-z0-9_-]+)\/campaigns$/);
    if (campaigns) return singleQueryKeys(url,['limit','cursor']) ? campaigns[1]! : false;
    if (/^\/v1\/(?:campaigns|adsquads|ads)\/[A-Za-z0-9_-]+$/.test(url.pathname)) return url.search === '' ? null : false;
    if (/^\/v1\/campaigns\/[A-Za-z0-9_-]+\/stats$/.test(url.pathname)) {
      return singleQueryKeys(url, ['granularity', 'start_time', 'end_time', 'fields', 'limit', 'omit_empty']) ? null : false;
    }
  }
  return false;
}

function googleAdsRoute(url: URL, method: string): string | null | false {
  if (url.origin !== 'https://googleads.googleapis.com' || method !== 'POST' || url.search) return false;
  if (/^\/v26\/customers\/\d+:createCustomerClient$/.test(url.pathname)) return null;
  // adGroupCriteria and ads: keyword and responsive search ad edits on a campaign Wassel created (6 Dec 2026).
  const customer = url.pathname.match(/^\/v26\/customers\/(\d+)\/(googleAds:(?:mutate|search)|campaigns:mutate|campaignBudgets:mutate|adGroupCriteria:mutate|ads:mutate)$/);
  return customer?.[1] ?? false;
}

function encodedUrnPath(pathname: string, collection: 'posts' | 'images'): string | null {
  const match = pathname.match(new RegExp(`^/rest/${collection}/([^/]+)$`));
  if (!match) return null;
  try {
    const urn = decodeURIComponent(match[1]!);
    return /^urn:li:(?:share|ugcPost|image):[A-Za-z0-9_-]+$/.test(urn) ? urn : null;
  } catch {
    return null;
  }
}

function linkedinOrganicRoute(url: URL, method: string): string | null | false {
  if (url.origin === 'https://www.linkedin.com') {
    if (method !== 'PUT' || !url.pathname.startsWith('/dms-uploads/')) return false;
    return singleQueryKeys(url, ['ca', 'cn', 'sync', 'v', 'ut']) && Boolean(url.searchParams.get('ut')) ? null : false;
  }
  if (url.origin !== 'https://api.linkedin.com') return false;
  if (url.pathname === '/rest/posts' && method === 'POST') return url.search === '' ? null : false;
  if (url.pathname === '/rest/images' && method === 'POST') {
    return singleQueryKeys(url, ['action']) && url.searchParams.get('action') === 'initializeUpload' ? null : false;
  }
  const post = encodedUrnPath(url.pathname, 'posts');
  if (post) {
    if (method === 'DELETE') return url.search === '' ? null : false;
    if (method !== 'GET') return false;
    return singleQueryKeys(url, ['viewContext']) && url.searchParams.get('viewContext') === 'AUTHOR' ? null : false;
  }
  const image = encodedUrnPath(url.pathname, 'images');
  if (image) return method === 'GET' && url.search === '' ? null : false;
  const comments = url.pathname.match(/^\/rest\/socialActions\/([^/]+)\/comments$/);
  if (!comments || method !== 'GET' || !singleQueryKeys(url, ['start', 'count'])) return false;
  try {
    if (!/^urn:li:(?:share|ugcPost):[A-Za-z0-9_-]+$/.test(decodeURIComponent(comments[1]!))) return false;
  } catch {
    return false;
  }
  const count = url.searchParams.get('count');
  return url.searchParams.get('start') === '0' && count !== null && /^\d{1,3}$/.test(count)
    && Number(count) >= 1 && Number(count) <= 100 ? null : false;
}

function linkedinAdsRoute(url: URL, method: string): string | null | false {
  if (url.origin !== 'https://api.linkedin.com') return false;
  if (url.pathname === '/rest/adAccounts') return method === 'POST' && url.search === '' ? null : false;
  const account = url.pathname.match(/^\/rest\/adAccounts\/(\d+)\/(adCampaignGroups|adCampaigns|creatives)$/);
  if (account && method === 'POST') {
    if (account[2] === 'creatives' && url.search) {
      return singleQueryKeys(url, ['action']) && url.searchParams.get('action') === 'createInline' ? account[1]! : false;
    }
    return url.search === '' ? account[1]! : false;
  }
  const update = url.pathname.match(/^\/rest\/adAccounts\/(\d+)\/(adCampaignGroups|adCampaigns|creatives)\/([^/]+)$/);
  if (update && method === 'POST' && url.search === '') return update[1]!;
  if (url.pathname === '/rest/adAnalytics' && method === 'GET') {
    const accounts = url.searchParams.get('accounts')?.match(/^List\(urn:li:sponsoredAccount:(\d+)\)$/)?.[1];
    return singleQueryKeys(url, ['q', 'dateRange', 'timeGranularity', 'accounts', 'campaigns', 'pivot', 'fields'])
      && ['analytics', 'statistics'].includes(url.searchParams.get('q') ?? '') ? accounts ?? false : false;
  }
  return false;
}

function xOrganicRoute(url: URL, method: string): null | false {
  if (url.origin !== 'https://api.x.com' || method !== 'POST' || url.search) return false;
  if (url.pathname === '/2/tweets' || url.pathname === '/2/media/upload') return null;
  return false;
}

function xAdsRoute(url: URL, method: string, config: AdPlatformCapability): string | null | false {
  if (url.origin !== 'https://ads-api.x.com' || !config.platforms.x.xAdsApproved) return false;
  const collection=url.pathname.match(/^\/12\/accounts\/([A-Za-z0-9_-]+)\/(campaigns|line_items|promoted_tweets|targeting_criteria)$/);
  if(collection&&method==='POST'){
    const keys:Record<string,string[]>={
      campaigns:['funding_instrument_id','name','daily_budget_amount_local_micro','total_budget_amount_local_micro','entity_status','budget_optimization'],
      line_items:['campaign_id','objective','placements','product_type','bid_strategy','bid_amount_local_micro','entity_status','start_time','end_time'],
      promoted_tweets:['line_item_id','tweet_ids'],targeting_criteria:['line_item_id','targeting_type','targeting_value'],
    };
    return singleQueryKeys(url,keys[collection[2]!]!)?collection[1]!:false;
  }
  const update=url.pathname.match(/^\/12\/accounts\/([A-Za-z0-9_-]+)\/(campaigns|line_items)\/([A-Za-z0-9_-]+)$/);
  if(update&&method==='PUT')return singleQueryKeys(url,['entity_status'])?update[1]!:false;
  if(method==='GET'){
    const account=url.pathname.match(/^\/12\/accounts\/([A-Za-z0-9_-]+)\/(campaigns|line_items|promoted_tweets|targeting_criteria|funding_instruments|promotable_users|tweets)(?:\/([A-Za-z0-9_-]+))?$/);
    if(account)return singleQueryKeys(url,['count','cursor','tweet_type','timeline_type','user_id','trim_user'])?account[1]!:false;
    if(url.pathname==='/12/targeting_criteria/locations')return singleQueryKeys(url,['location_type','q','count','cursor'])?null:false;
    const stats=url.pathname.match(/^\/12\/stats\/accounts\/([A-Za-z0-9_-]+)$/);
    if(stats)return singleQueryKeys(url,['entity','entity_ids','start_time','end_time','granularity','placement','metric_groups'])?stats[1]!:false;
  }
  return false;
}

async function registryPermit(platform: AdPlatform, externalId: string): Promise<boolean> {
  const [{ getServiceSupabase }, { createSocialConnectionRequest, permitsSocialAccount }] = await Promise.all([
    import('../../../api/_lib/supabaseServer.js'),
    import('../../../api/_lib/socialConnections/index.js'),
  ]);
  return permitsSocialAccount(platform, externalId, createSocialConnectionRequest(getServiceSupabase()));
}

/**
 * The URL gate checks the reviewed host/path. Account ids carried in JSON bodies cannot be read here,
 * so each adapter calls this again with accountExternalId; only then can an outbound request proceed.
 * TikTok's provider-issued upload URL is also checked against the account by the organic adapter.
 */
export async function permitsAdPlatform(url: URL, method: string, options: AdPlatformPermitOptions = {}): Promise<boolean> {
  if (!cleanUrl(url)) return false;
  const config = options.config ?? adPlatformCapability;
  const normalized = method.toUpperCase();
  // B14 set-up reads and TikTok's advertiser token exchange, each behind its own route switch (tiktokSnapchatAds.ts).
  const setupEnv = options.env ?? (typeof process !== 'undefined' ? process.env : {});
  if (!options.accountExternalId && (options.operation ?? 'ads') === 'ads'
    && (permitsTikTokAdsSetup(url, normalized, setupEnv) || permitsSnapchatAdsSetup(url, normalized, setupEnv))) return true;
  let platform: AdPlatform;
  let operation: AdPlatformOperation;
  let route: string | null | false;
  if (url.hostname.endsWith('tiktokapis.com')) {
    platform = 'tiktok';
    operation = 'organic';
    route = tiktokOrganicRoute(url, normalized);
  } else if (url.hostname === 'business-api.tiktok.com' || url.hostname === 'sandbox-ads.tiktok.com') {
    platform = 'tiktok';
    operation = 'ads';
    route = tiktokAdsRoute(url, normalized, config);
  } else if (url.hostname === 'businessapi.snapchat.com') {
    platform = 'snapchat';
    operation = 'organic';
    route = snapchatOrganicRoute(url, normalized);
  } else if (url.hostname === 'adsapi.snapchat.com') {
    platform = 'snapchat';
    operation = 'ads';
    route = snapchatAdsRoute(url, normalized);
  } else if (url.hostname === 'googleads.googleapis.com') {
    platform = 'google_ads';
    operation = 'ads';
    route = googleAdsRoute(url, normalized);
  } else if (url.hostname === 'api.linkedin.com' || url.hostname === 'www.linkedin.com') {
    platform = 'linkedin';
    operation = url.pathname === '/rest/adAccounts' || url.pathname.startsWith('/rest/adAccounts/') || url.pathname === '/rest/adAnalytics' ? 'ads' : 'organic';
    route = operation === 'organic' ? linkedinOrganicRoute(url, normalized) : linkedinAdsRoute(url, normalized);
  } else if (url.hostname === 'api.x.com') {
    platform = 'x';
    operation = 'organic';
    route = xOrganicRoute(url, normalized);
  } else if (url.hostname === 'ads-api.x.com') {
    platform = 'x';
    operation = 'ads';
    route = xAdsRoute(url, normalized, config);
  } else {
    return false;
  }
  if (options.operation && options.operation !== operation) return false;
  if (route === false || !adPlatformEnabled(platform, operation, options.env ?? (typeof process !== 'undefined' ? process.env : {}), config)) return false;
  if (platform === 'snapchat' && operation === 'organic' && !snapchatAllowlisted(config)) return false;
  const externalId = options.accountExternalId ?? route;
  if (!externalId) return true;
  try {
    return await (options.permitAccount ?? registryPermit)(platform, externalId);
  } catch {
    return false;
  }
}
