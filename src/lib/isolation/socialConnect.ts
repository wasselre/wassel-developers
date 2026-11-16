import { metaAds, socialConnect as manifest } from '../../../config/runtimeBindings.js';


export const CONNECT_PLATFORMS = ['meta', 'tiktok', 'snapchat', 'google_ads', 'linkedin', 'x'] as const;
export type ConnectPlatform = (typeof CONNECT_PLATFORMS)[number];

export interface SocialConnectCapability {
  connectEnabled: boolean;
  /**
   * B7: Meta Connect also lists the client's business portfolios and ad accounts, the client chooses the one
   * Wassel runs campaigns on, and that account is registered as `client_owned`. It also needs Connect and Meta.
   */
  metaAdAccountPickerEnabled?: boolean;
  relayOrigin: string;
  platforms: Record<ConnectPlatform, { enabled: boolean }>;
}

export const socialConnectCapability: SocialConnectCapability = manifest;

const API_PATHS: readonly string[] = ['/api/connect/start', '/api/connect/callback', '/api/connect/disconnect'];
export const META_AD_ACCOUNTS_PATH = '/api/connect/ad-accounts';
/** B13: lists the client's Google Ads customers and records the one campaigns use. Connect and Google Ads on. */
export const GOOGLE_ADS_ACCOUNT_PATH = '/api/connect/google-ads-account';
const TOKEN_ENDPOINTS = {
  meta: { origin: 'https://graph.facebook.com', path: `/${metaAds.graphVersion}/oauth/access_token`, method: 'GET' },
  tiktok: { origin: 'https://open.tiktokapis.com', path: '/v2/oauth/token/', method: 'POST' },
  snapchat: { origin: 'https://accounts.snapchat.com', path: '/login/oauth2/access_token', method: 'POST' },
  google_ads: { origin: 'https://oauth2.googleapis.com', path: '/token', method: 'POST' },
  linkedin: { origin: 'https://www.linkedin.com', path: '/oauth/v2/accessToken', method: 'POST' },
  x: { origin: 'https://api.x.com', path: '/2/oauth2/token', method: 'POST' },
} as const;

export function isConnectPlatform(value: unknown): value is ConnectPlatform {
  return typeof value === 'string' && (CONNECT_PLATFORMS as readonly string[]).includes(value);
}

export function socialConnectPathEnabled(path: string, config: SocialConnectCapability = socialConnectCapability): boolean {
  if (path === META_AD_ACCOUNTS_PATH) return metaAdAccountPickerEnabled(config);
  if (path === GOOGLE_ADS_ACCOUNT_PATH) return socialConnectPlatformEnabled('google_ads', config);
  return config.connectEnabled === true && API_PATHS.includes(path);
}

/** The ad-account picker needs Connect, the Meta platform and its own switch. */
export function metaAdAccountPickerEnabled(config: SocialConnectCapability = socialConnectCapability): boolean {
  return config.connectEnabled === true && config.platforms.meta?.enabled === true && config.metaAdAccountPickerEnabled === true;
}

export function socialConnectPlatformEnabled(platform: ConnectPlatform, config: SocialConnectCapability = socialConnectCapability): boolean {
  return config.connectEnabled === true && config.platforms[platform]?.enabled === true;
}

export function connectRedirectUri(platform: ConnectPlatform, config: SocialConnectCapability = socialConnectCapability): string {
  const url = new URL(config.relayOrigin);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !['', '/'].includes(url.pathname) || url.search || url.hash) {
    throw new Error('Invalid Connect relay origin.');
  }
  return `${url.origin}/callback/${platform}`;
}

/** Token exchange only. Meta's reference specifies GET; every other documented exchange is POST. */
export function permitsConnectTokenExchange(
  url: URL,
  method: string,
  enabled = typeof process !== 'undefined' && process.env?.APP_CONNECT_ENABLED === 'true',
  config: SocialConnectCapability = socialConnectCapability,
): boolean {
  if (!enabled || !config.connectEnabled || url.username || url.password || url.hash) return false;
  for (const platform of CONNECT_PLATFORMS) {
    if (!socialConnectPlatformEnabled(platform, config)) continue;
    const endpoint = TOKEN_ENDPOINTS[platform];
    if (method !== endpoint.method || url.origin !== endpoint.origin || url.pathname !== endpoint.path) continue;
    if (platform !== 'meta') return url.search === '';
    const keys = [...new Set(url.searchParams.keys())];
    return keys.length === 4
      && keys.every(key => ['client_id', 'redirect_uri', 'client_secret', 'code'].includes(key) && url.searchParams.getAll(key).length === 1)
      && ['client_id', 'redirect_uri', 'client_secret', 'code'].every(key => url.searchParams.has(key));
  }
  return false;
}

const DISCOVERY_ENDPOINTS = {
  google_ads: { origin: 'https://googleads.googleapis.com', path: '/v26/customers:listAccessibleCustomers' },
  x: { origin: 'https://api.x.com', path: '/2/users/me' },
} as const;
/** Each listed customer's own name, manager flag and currency: POST googleAds:search with one GAQL query (google-ads.md). */
const GOOGLE_CUSTOMER_SEARCH = /^\/v26\/customers\/\d{1,20}\/googleAds:search$/;

/**
 * Connect discovery only: GET X `/2/users/me`, GET Google `customers:listAccessibleCustomers`, and POST Google
 * `customers/{id}/googleAds:search` (the customer's own details), each while its platform is switched on.
 */
export function permitsConnectAccountDiscovery(
  url: URL,
  method: string,
  enabled = typeof process !== 'undefined' && process.env?.APP_CONNECT_ENABLED === 'true',
  config: SocialConnectCapability = socialConnectCapability,
): boolean {
  if (!enabled || !config.connectEnabled || url.search || url.username || url.password || url.hash) return false;
  for (const platform of ['google_ads', 'x'] as const) {
    if (!socialConnectPlatformEnabled(platform, config)) continue;
    const endpoint = DISCOVERY_ENDPOINTS[platform];
    if (url.origin !== endpoint.origin) continue;
    if (method === 'GET' && url.pathname === endpoint.path) return true;
    if (platform === 'google_ads' && method === 'POST' && GOOGLE_CUSTOMER_SEARCH.test(url.pathname)) return true;
  }
  return false;
}
