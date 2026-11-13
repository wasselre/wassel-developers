// Provider references: docs/marketing/platforms/meta.md, tiktok.md, snapchat.md,
// google-ads.md, linkedin.md and x.md (all read 2026-11-11).
import { metaAds } from '../../../config/runtimeBindings.js';
import {
  connectRedirectUri,
  isConnectPlatform,
  permitsConnectTokenExchange,
  socialConnectCapability,
  type ConnectPlatform,
  type SocialConnectCapability,
} from '../../../src/lib/isolation/socialConnect.js';
import type { AccountKind, Health } from '../../../src/lib/socialConnections/types.js';
import type { ConnectStatePayload } from './state.js';
import {
  discoverMetaAccounts,
  META_REQUIRED_SCOPES,
  type MetaDiscoveryOptions,
} from './discovery/meta.js';

export {
  discoverMetaAdAccounts,
  MetaDiscoveryError,
  missingMetaScopeDetail,
  missingMetaScopes,
  requestPartnerAccess,
  type MetaAdAccountChoice,
  type MetaBusinessDiscovery,
} from './discovery/meta.js';

export interface ConnectPlatformDefinition {
  authorizeEndpoint: string | null;
  tokenEndpoint: string;
  scopes: readonly string[];
  kind: AccountKind;
  displayName: string;
  authorizeSpecGap?: string;
  exchangeSpecGap?: string;
}

export const CONNECT_PLATFORM_DEFINITIONS: Record<ConnectPlatform, ConnectPlatformDefinition> = {
  meta: {
    authorizeEndpoint: `https://www.facebook.com/${metaAds.graphVersion}/dialog/oauth`,
    tokenEndpoint: `https://graph.facebook.com/${metaAds.graphVersion}/oauth/access_token`,
    scopes: [...META_REQUIRED_SCOPES],
    kind: 'business',
    displayName: 'Meta business',
  },
  tiktok: {
    authorizeEndpoint: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenEndpoint: 'https://open.tiktokapis.com/v2/oauth/token/',
    scopes: ['video.publish', 'user.info.basic'],
    kind: 'profile',
    displayName: 'TikTok profile',
  },
  snapchat: {
    authorizeEndpoint: 'https://accounts.snapchat.com/login/oauth2/authorize',
    tokenEndpoint: 'https://accounts.snapchat.com/login/oauth2/access_token',
    scopes: ['snapchat-marketing-api', 'snapchat-profile-api'],
    kind: 'profile',
    displayName: 'Snapchat profile',
  },
  google_ads: {
    // SPEC GAP: the Google spec documents only refresh at this token endpoint, not web authorize or code exchange.
    authorizeEndpoint: null,
    tokenEndpoint: 'https://www.googleapis.com/oauth2/v3/token',
    scopes: ['https://www.googleapis.com/auth/adwords'],
    kind: 'customer',
    displayName: 'Google Ads customer',
    authorizeSpecGap: 'Google web authorization and code exchange are absent from docs/marketing/platforms/google-ads.md.',
    exchangeSpecGap: 'Google authorization-code exchange is absent from docs/marketing/platforms/google-ads.md.',
  },
  linkedin: {
    authorizeEndpoint: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenEndpoint: 'https://www.linkedin.com/oauth/v2/accessToken',
    scopes: ['r_basicprofile', 'r_organization_admin', 'r_organization_social', 'w_organization_social', 'rw_ads', 'r_ads_reporting'],
    kind: 'profile',
    displayName: 'LinkedIn profile',
  },
  x: {
    authorizeEndpoint: 'https://x.com/i/oauth2/authorize',
    tokenEndpoint: 'https://api.x.com/2/oauth2/token',
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'],
    kind: 'profile',
    displayName: 'X profile',
    // SPEC GAP: X's confidential-client Authorization header and full exchange response are not in the spec.
    exchangeSpecGap: 'X confidential-client code exchange is incomplete in docs/marketing/platforms/x.md.',
  },
};

export class ConnectPlatformError extends Error {
  constructor(public readonly code: 'not_configured' | 'spec_gap' | 'token_exchange_failed' | 'egress_refused') {
    super(code);
    this.name = 'ConnectPlatformError';
  }
}

type Environment = Record<string, string | undefined>;

function credentials(platform: ConnectPlatform, env: Environment): { clientId: string; clientSecret: string; configId: string | null } {
  const prefix = `APP_${platform.toUpperCase()}`;
  const clientId = env[`${prefix}_CLIENT_ID`]?.trim() ?? '';
  const clientSecret = env[`${prefix}_CLIENT_SECRET`]?.trim() ?? '';
  const configId = platform === 'meta' ? env.APP_META_CONFIG_ID?.trim() ?? '' : null;
  if (!clientId || !clientSecret || (platform === 'meta' && !configId)) throw new ConnectPlatformError('not_configured');
  return { clientId, clientSecret, configId };
}

export function buildPlatformAuthorizeUrl(
  platform: ConnectPlatform,
  state: string,
  codeChallenge?: string,
  env: Environment = process.env,
  capability: SocialConnectCapability = socialConnectCapability,
): string {
  const definition = CONNECT_PLATFORM_DEFINITIONS[platform];
  if (definition.authorizeSpecGap || !definition.authorizeEndpoint) throw new ConnectPlatformError('spec_gap');
  const { clientId, configId } = credentials(platform, env);
  const url = new URL(definition.authorizeEndpoint);
  const redirectUri = connectRedirectUri(platform, capability);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);

  if (platform === 'meta') {
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('config_id', configId!);
    url.searchParams.set('response_type', 'code');
    // The FLfB configuration carries definition.scopes; config_id replaces scope in the documented flow.
  } else if (platform === 'tiktok') {
    url.searchParams.set('client_key', clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', definition.scopes.join(','));
  } else if (platform === 'snapchat' || platform === 'linkedin') {
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', definition.scopes.join(' '));
  } else if (platform === 'x') {
    if (!codeChallenge) throw new ConnectPlatformError('not_configured');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', definition.scopes.join(' '));
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  return url.toString();
}

interface TokenRequest {
  url: string;
  init: RequestInit;
}

function formRequest(url: string, fields: Record<string, string>): TokenRequest {
  return {
    url,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    },
  };
}

export async function buildPlatformTokenRequest(
  platform: ConnectPlatform,
  code: string,
  state: ConnectStatePayload,
  env: Environment = process.env,
  capability: SocialConnectCapability = socialConnectCapability,
): Promise<TokenRequest> {
  const definition = CONNECT_PLATFORM_DEFINITIONS[platform];
  if (definition.exchangeSpecGap) throw new ConnectPlatformError('spec_gap');
  const { clientId, clientSecret } = credentials(platform, env);
  const redirectUri = connectRedirectUri(platform, capability);
  if (platform === 'meta') {
    const url = new URL(definition.tokenEndpoint);
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('client_secret', clientSecret);
    url.searchParams.set('code', code);
    return { url: url.toString(), init: { method: 'GET' } };
  }
  if (platform === 'tiktok') {
    return formRequest(definition.tokenEndpoint, {
      client_key: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });
  }
  if (platform === 'snapchat' || platform === 'linkedin') {
    return formRequest(definition.tokenEndpoint, {
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
    });
  }
  void state;
  throw new ConnectPlatformError('spec_gap');
}

export interface ExchangedConnectToken {
  token: string;
  expiresAt: string | null;
  scopes: string[];
  externalId: string | null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function optionalSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function parseTokenResponse(platform: ConnectPlatform, value: unknown, now: number): ExchangedConnectToken {
  const body = record(value);
  const token = typeof body.access_token === 'string' && body.access_token.length > 0 ? body.access_token : null;
  if (!token) throw new ConnectPlatformError('token_exchange_failed');
  const seconds = optionalSeconds(body.expires_in);
  const expiresAt = seconds === null ? null : new Date(now + seconds * 1000).toISOString();
  const definition = CONNECT_PLATFORM_DEFINITIONS[platform];
  let scopes = [...definition.scopes];
  if (typeof body.scope === 'string' && body.scope.trim()) {
    scopes = body.scope.split(platform === 'tiktok' ? ',' : ' ').map(scope => scope.trim()).filter(Boolean);
  }
  const externalId = platform === 'tiktok' && typeof body.open_id === 'string' && body.open_id ? body.open_id : null;
  if (platform === 'tiktok' && !externalId) throw new ConnectPlatformError('token_exchange_failed');
  return { token, expiresAt, scopes, externalId };
}

export async function exchangePlatformCode(
  platform: ConnectPlatform,
  code: string,
  state: ConnectStatePayload,
  options: {
    fetch?: typeof fetch;
    env?: Environment;
    now?: number;
    capability?: SocialConnectCapability;
    permit?: (url: URL, method: string) => boolean;
  } = {},
): Promise<ExchangedConnectToken> {
  const env = options.env ?? process.env;
  const request = await buildPlatformTokenRequest(platform, code, state, env, options.capability);
  const method = request.init.method ?? 'GET';
  const permit = options.permit ?? ((url: URL, requestMethod: string) => permitsConnectTokenExchange(
    url,
    requestMethod,
    env.APP_CONNECT_ENABLED === 'true',
    options.capability ?? socialConnectCapability,
  ));
  if (!permit(new URL(request.url), method)) throw new ConnectPlatformError('egress_refused');
  const response = await (options.fetch ?? fetch)(request.url, request.init);
  const body = await response.json().catch(() => null) as unknown;
  if (!response.ok) throw new ConnectPlatformError('token_exchange_failed');
  return parseTokenResponse(platform, body, options.now ?? Date.now());
}

export interface DiscoveredAccount {
  kind: AccountKind;
  externalId: string;
  displayName: string;
  scopes: string[];
  token?: string;
  expiresAt?: string | null;
  parent?: string | null;
  health?: Health;
  healthDetail?: string | null;
}

export async function discoverAccounts(
  platform: ConnectPlatform,
  token: string,
  options: MetaDiscoveryOptions = {},
): Promise<DiscoveredAccount[]> {
  return platform === 'meta' ? discoverMetaAccounts(token, options) : [];
}

export function isExchangedConnectPlatform(value: unknown): value is ConnectPlatform {
  return isConnectPlatform(value);
}

/**
 * Which module each requested scope serves (config/modules.json): ad scopes are `paid_ads`, posting and
 * profile-content scopes are `social_publishing`, and identity or business-listing scopes are `shared`
 * (they decide nothing). A login needs every module its scopes serve, so a platform that asks for ad
 * scopes needs paid ads. A scope missing from this list needs both modules until it is classified.
 */
export type ConnectModule = 'social_publishing' | 'paid_ads';

export const CONNECT_SCOPE_MODULES: Readonly<Record<string, ConnectModule | 'shared'>> = {
  // Meta (meta.md)
  pages_show_list: 'social_publishing',
  pages_read_engagement: 'social_publishing',
  pages_manage_posts: 'social_publishing',
  instagram_basic: 'social_publishing',
  instagram_content_publish: 'social_publishing',
  instagram_manage_insights: 'social_publishing',
  business_management: 'shared',
  pages_manage_ads: 'paid_ads',
  ads_management: 'paid_ads',
  ads_read: 'paid_ads',
  leads_retrieval: 'paid_ads',
  // TikTok (tiktok.md)
  'video.publish': 'social_publishing',
  'user.info.basic': 'shared',
  // Snapchat (snapchat.md)
  'snapchat-marketing-api': 'paid_ads',
  'snapchat-profile-api': 'social_publishing',
  // Google Ads (google-ads.md)
  'https://www.googleapis.com/auth/adwords': 'paid_ads',
  // LinkedIn (linkedin.md)
  r_basicprofile: 'shared',
  r_organization_admin: 'shared',
  r_organization_social: 'social_publishing',
  w_organization_social: 'social_publishing',
  rw_ads: 'paid_ads',
  r_ads_reporting: 'paid_ads',
  // X (x.md)
  'tweet.read': 'social_publishing',
  'tweet.write': 'social_publishing',
  'users.read': 'shared',
  'media.write': 'social_publishing',
  'offline.access': 'shared',
};

/** The modules a platform's Connect login needs, from the scopes it requests. */
export function connectModulesFor(platform: ConnectPlatform): ConnectModule[] {
  const needed = new Set<ConnectModule>();
  for (const scope of CONNECT_PLATFORM_DEFINITIONS[platform].scopes) {
    const module = CONNECT_SCOPE_MODULES[scope];
    if (module === 'shared') continue;
    if (module) needed.add(module);
    else { needed.add('social_publishing'); needed.add('paid_ads'); }
  }
  // A login of shared scopes alone would serve no module, so it needs both rather than none.
  if (needed.size === 0) return ['social_publishing', 'paid_ads'];
  return (['social_publishing', 'paid_ads'] as const).filter(module => needed.has(module));
}
