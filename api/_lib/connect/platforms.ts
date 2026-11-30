// Provider references: docs/marketing/platforms/meta.md, tiktok.md, snapchat.md,
// google-ads.md, linkedin.md and x.md; Google Ads and X OAuth read 2026-11-15.
import { metaAds } from '../../../config/runtimeBindings.js';
import {
  connectRedirectUri,
  isConnectPlatform,
  permitsConnectAccountDiscovery,
  permitsConnectTokenExchange,
  socialConnectCapability,
  type ConnectPlatform,
  type SocialConnectCapability,
} from '../../../src/lib/isolation/socialConnect.js';
import type { AccountKind, Health } from '../../../src/lib/socialConnections/types.js';
import { LINKEDIN_ADS_SCOPES, linkedinCampaignsEnabled } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { deriveConnectCodeVerifier, type ConnectStatePayload } from './state.js';
import {
  discoverMetaAccounts,
  metaRequiredScopes,
  type MetaDiscoveryOptions,
} from './discovery/meta.js';

export {
  discoverMetaAdAccounts,
  logMetaDiscoveryFailure,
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
    // The FLfB configuration (config_id) carries these; `read_insights` only while Facebook post results are offered.
    get scopes() {
      return metaRequiredScopes();
    },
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
    authorizeEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    // openid adds Google's id_token, whose `sub` keys one login row per Google user (google-ads.md, OAuth).
    scopes: ['https://www.googleapis.com/auth/adwords', 'openid'],
    kind: 'login',
    displayName: 'Google login',
  },
  linkedin: {
    authorizeEndpoint: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenEndpoint: 'https://www.linkedin.com/oauth/v2/accessToken',
    // B14: the Advertising scopes are asked for only while LinkedIn ads is on, so a Page-only company never sees
    // them. LinkedIn invalidates earlier tokens when the scope set changes, so existing Page connections reconnect.
    get scopes() {
      const organic = ['r_basicprofile', 'rw_organization_admin', 'r_organization_social', 'r_organization_social_feed', 'w_organization_social'];
      return linkedinCampaignsEnabled() ? [...organic, ...LINKEDIN_ADS_SCOPES] : organic;
    },
    kind: 'profile',
    displayName: 'LinkedIn profile',
  },
  x: {
    authorizeEndpoint: 'https://x.com/i/oauth2/authorize',
    tokenEndpoint: 'https://api.x.com/2/oauth2/token',
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'],
    kind: 'profile',
    displayName: 'X profile',
  },
};

export class ConnectPlatformError extends Error {
  /** grant_invalid: the platform answered invalid_grant for the code or refresh token; reconnecting is the fix. */
  constructor(public readonly code: 'not_configured' | 'spec_gap' | 'token_exchange_failed' | 'grant_invalid' | 'egress_refused') {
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
    // Always show TikTok's permission page, even for an account that approved Wassel before: the publisher sees
    // exactly what is granted on every Connect (TikTok Login Kit `disable_auto_auth=1`; docs/marketing/platforms/tiktok.md).
    url.searchParams.set('disable_auto_auth', '1');
  } else if (platform === 'snapchat' || platform === 'linkedin') {
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', definition.scopes.join(' '));
  } else if (platform === 'x' || platform === 'google_ads') {
    if (!codeChallenge) throw new ConnectPlatformError('not_configured');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', definition.scopes.join(' '));
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    if (platform === 'google_ads') {
      url.searchParams.set('access_type', 'offline');
      url.searchParams.set('prompt', 'consent');
    }
  }
  return url.toString();
}

interface TokenRequest {
  url: string;
  init: RequestInit;
}

function formRequest(url: string, fields: Record<string, string>, authorization?: string): TokenRequest {
  return {
    url,
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: new URLSearchParams(fields).toString(),
    },
  };
}

function basicAuthorization(clientId: string, clientSecret: string): string {
  const bytes = new TextEncoder().encode(`${clientId}:${clientSecret}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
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
  if (platform === 'x' || platform === 'google_ads') {
    if (!env.APP_CONNECT_STATE_SECRET) throw new ConnectPlatformError('not_configured');
    const codeVerifier = await deriveConnectCodeVerifier(env.APP_CONNECT_STATE_SECRET, state.nonce);
    if (platform === 'x') {
      return formRequest(definition.tokenEndpoint, {
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      }, basicAuthorization(clientId, clientSecret));
    }
    return formRequest(definition.tokenEndpoint, {
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });
  }
  throw new ConnectPlatformError('spec_gap');
}

export function supportsPlatformRefresh(platform: string): platform is 'x' | 'google_ads' | 'snapchat' | 'tiktok' {
  return platform === 'x' || platform === 'google_ads' || platform === 'snapchat' || platform === 'tiktok';
}

export function buildPlatformRefreshRequest(
  platform: ConnectPlatform,
  refreshToken: string,
  env: Environment = process.env,
  capability: SocialConnectCapability = socialConnectCapability,
): TokenRequest {
  if (!supportsPlatformRefresh(platform)) throw new ConnectPlatformError('token_exchange_failed');
  if (!refreshToken.trim()) throw new ConnectPlatformError('token_exchange_failed');
  const { clientId, clientSecret } = credentials(platform, env);
  const definition = CONNECT_PLATFORM_DEFINITIONS[platform];
  connectRedirectUri(platform, capability);
  if (platform === 'tiktok') {
    return formRequest(definition.tokenEndpoint, {
      client_key: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }
  if (platform === 'snapchat') {
    // snapchat.md §1.3: Snap's access token lasts 3600 s; the documented refresh is these four form fields.
    return formRequest(definition.tokenEndpoint, {
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    });
  }
  if (platform === 'x') {
    return formRequest(definition.tokenEndpoint, {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }, basicAuthorization(clientId, clientSecret));
  }
  return formRequest(definition.tokenEndpoint, {
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
}

export interface ExchangedConnectToken {
  token: string;
  refreshToken: string | null;
  refreshExpiresAt?: string;
  expiresAt: string | null;
  scopes: string[];
  /** TikTok's open_id, or the Google user's OpenID `sub` from the initial exchange's id_token. */
  externalId: string | null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function optionalSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * The `sub` claim of an id_token received straight from Google's token endpoint over TLS with the client secret.
 * Google says such a token needs no signature check (openid-connect, read 2026-11-15); it is never passed on.
 */
function googleSubject(idToken: unknown): string | null {
  if (typeof idToken !== 'string') return null;
  const payload = idToken.split('.')[1];
  if (!payload || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  try {
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - payload.length % 4) % 4);
    const claims = record(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(padded), char => char.charCodeAt(0)))));
    return typeof claims.sub === 'string' && /^[A-Za-z0-9._-]{1,255}$/.test(claims.sub) ? claims.sub : null;
  } catch {
    return null;
  }
}

function parseTokenResponse(platform: ConnectPlatform, value: unknown, now: number, previousRefreshToken: string | null = null): ExchangedConnectToken {
  const body = record(value);
  const token = typeof body.access_token === 'string' && body.access_token.length > 0 ? body.access_token : null;
  if (!token) throw new ConnectPlatformError('token_exchange_failed');
  const suppliedRefreshToken = typeof body.refresh_token === 'string' && body.refresh_token.trim() ? body.refresh_token : null;
  const refreshToken = suppliedRefreshToken ?? previousRefreshToken;
  const seconds = optionalSeconds(body.expires_in);
  if (platform === 'tiktok') {
    const refreshSeconds = optionalSeconds(body.refresh_expires_in);
    const openId = typeof body.open_id === 'string' ? body.open_id.trim() : '';
    const scopes = typeof body.scope === 'string' ? body.scope.split(',').map(scope => scope.trim()) : [];
    if (!suppliedRefreshToken || !openId || !seconds || !refreshSeconds || scopes.length === 0
      || scopes.some(scope => !/^[a-z][a-z0-9_.]*$/.test(scope))) throw new ConnectPlatformError('token_exchange_failed');
    const expires = new Date(now + seconds * 1000);
    const refreshExpiry = new Date(now + refreshSeconds * 1000);
    if (!Number.isFinite(expires.getTime()) || !Number.isFinite(refreshExpiry.getTime())) throw new ConnectPlatformError('token_exchange_failed');
    return { token, refreshToken: suppliedRefreshToken, expiresAt: expires.toISOString(),
      refreshExpiresAt: refreshExpiry.toISOString(), scopes: [...new Set(scopes)], externalId: openId };
  }
  if ((platform === 'x' || platform === 'google_ads') && !refreshToken) throw new ConnectPlatformError('token_exchange_failed');
  const expiresAt = seconds === null ? null : new Date(now + seconds * 1000).toISOString();
  const definition = CONNECT_PLATFORM_DEFINITIONS[platform];
  let scopes = [...definition.scopes];
  if (typeof body.scope === 'string' && body.scope.trim()) {
    scopes = body.scope.split(' ').map(scope => scope.trim()).filter(Boolean);
  }
  const initial = previousRefreshToken === null;
  const externalId = platform === 'google_ads' && initial ? googleSubject(body.id_token) : null;
  if (platform === 'google_ads' && initial && !externalId) throw new ConnectPlatformError('token_exchange_failed');
  return { token, refreshToken, expiresAt, scopes, externalId };
}

export interface PlatformTokenOptions {
  fetch?: typeof fetch;
  env?: Environment;
  now?: number;
  capability?: SocialConnectCapability;
  permit?: (url: URL, method: string) => boolean;
}

const TOKEN_TIMEOUT_MS = 15_000;

async function requestPlatformToken(platform: ConnectPlatform, request: TokenRequest, options: PlatformTokenOptions, previousRefreshToken: string | null = null): Promise<ExchangedConnectToken> {
  const env = options.env ?? process.env;
  const method = request.init.method ?? 'GET';
  const permit = options.permit ?? ((url: URL, requestMethod: string) => permitsConnectTokenExchange(
    url,
    requestMethod,
    env.APP_CONNECT_ENABLED === 'true',
    options.capability ?? socialConnectCapability,
  ));
  if (!permit(new URL(request.url), method)) throw new ConnectPlatformError('egress_refused');
  let response: Response;
  try {
    // RV-5: a token request always ends within 15 s, well inside the 30-second refresh lease.
    response = await (options.fetch ?? fetch)(request.url, { ...request.init, signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS), redirect: 'manual' });
  } catch {
    throw new ConnectPlatformError('token_exchange_failed');
  }
  const body = await response.json().catch(() => null) as unknown;
  if (!response.ok || record(body).error !== undefined) {
    const error = record(body).error;
    // Only invalid_grant means the person must sign in again. Any other refusal (invalid_request, invalid_client,
    // a server error) is a temporary or configuration failure; its OAuth error code alone is logged, never a
    // token, secret or provider description.
    if (error === 'invalid_grant') throw new ConnectPlatformError('grant_invalid');
    const code = typeof error === 'string' && /^[a-z_]{1,40}$/.test(error) ? error : 'none';
    console.warn(`[connect] ${platform} token request refused: HTTP ${response.status}, OAuth error ${code}`);
    throw new ConnectPlatformError('token_exchange_failed');
  }
  return parseTokenResponse(platform, body, options.now ?? Date.now(), previousRefreshToken);
}

export async function exchangePlatformCode(
  platform: ConnectPlatform,
  code: string,
  state: ConnectStatePayload,
  options: PlatformTokenOptions = {},
): Promise<ExchangedConnectToken> {
  const request = await buildPlatformTokenRequest(platform, code, state, options.env ?? process.env, options.capability);
  return requestPlatformToken(platform, request, options);
}

export async function refreshPlatformToken(
  platform: ConnectPlatform,
  refreshToken: string,
  options: PlatformTokenOptions = {},
): Promise<ExchangedConnectToken> {
  const request = buildPlatformRefreshRequest(platform, refreshToken, options.env ?? process.env, options.capability);
  return requestPlatformToken(platform, request, options, refreshToken);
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
  /** Google Ads customers: what GAQL said about the account (google-ads.md, Accessible customers). */
  google?: GoogleCustomerDetails;
}

export interface GoogleCustomerDetails {
  name: string | null;
  manager: boolean;
  currency: string | null;
  /** False when the customer's own details could not be read; it is listed but cannot be chosen. */
  readable: boolean;
}

/**
 * account_discovery_failed: the platform's account request failed. no_accessible_customers: Google answered
 * with an empty list (the login opens no Google Ads account). The profile codes name the platform whose
 * identity could not be read.
 */
export type ConnectDiscoveryCode = 'account_discovery_failed' | 'no_accessible_customers' | 'x_profile_failed' | 'tiktok_profile_failed';

export class ConnectDiscoveryError extends Error {
  constructor(readonly code: ConnectDiscoveryCode = 'account_discovery_failed') {
    super(code);
    this.name = 'ConnectDiscoveryError';
  }
}

export const GOOGLE_ADS_API_ORIGIN = 'https://googleads.googleapis.com';
export const GOOGLE_ADS_CUSTOMER_QUERY = 'SELECT customer.id, customer.descriptive_name, customer.manager, customer.currency_code FROM customer';
const GOOGLE_DISCOVERY_CONCURRENCY = 5;

/** "1234567890" → "123-456-7890", the way Google Ads shows a customer id. */
export function dashedCustomerId(id: string): string {
  return /^\d{10}$/.test(id) ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;
}

export function googleCustomerDisplayName(id: string, name: string | null): string {
  return name ? `${name} (${dashedCustomerId(id)})` : dashedCustomerId(id);
}

type DiscoveryPermit = (url: URL, method: string) => boolean;

async function discoveryFetch(
  url: URL, init: RequestInit, permit: DiscoveryPermit, fetcher: typeof fetch, code: ConnectDiscoveryCode,
  allowErrorObject = false,
): Promise<{ response: Response; body: Record<string, unknown> }> {
  if (!permit(url, init.method ?? 'GET')) throw new ConnectDiscoveryError(code);
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(15_000), redirect: 'manual' });
  } catch {
    throw new ConnectDiscoveryError(code);
  }
  const body = record(await response.json().catch(() => null));
  if (!response.ok || (!allowErrorObject && body.error !== undefined && body.error !== null)) throw new ConnectDiscoveryError(code);
  return { response, body };
}

/** One customer's own details; a refusal (a cancelled or unreachable account) lists it by its id only. */
async function readGoogleCustomer(id: string, token: string, permit: DiscoveryPermit, fetcher: typeof fetch): Promise<GoogleCustomerDetails> {
  try {
    const { body } = await discoveryFetch(new URL(`${GOOGLE_ADS_API_ORIGIN}/v26/customers/${id}/googleAds:search`), {
      method: 'POST',
      // Direct access needs no login-customer-id (rest/examples): every id here came from listAccessibleCustomers.
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: GOOGLE_ADS_CUSTOMER_QUERY }),
    }, permit, fetcher, 'account_discovery_failed');
    const customer = record(Array.isArray(body.results) ? record(body.results[0]).customer : null);
    if (String(customer.id ?? '') !== id) return { name: null, manager: false, currency: null, readable: false };
    const name = typeof customer.descriptiveName === 'string' && customer.descriptiveName.trim() ? customer.descriptiveName.trim().slice(0, 200) : null;
    const currency = typeof customer.currencyCode === 'string' && /^[A-Z]{3}$/.test(customer.currencyCode) ? customer.currencyCode : null;
    return { name, manager: customer.manager === true, currency, readable: true };
  } catch {
    return { name: null, manager: false, currency: null, readable: false };
  }
}

export async function discoverAccounts(
  platform: ConnectPlatform,
  token: string,
  options: MetaDiscoveryOptions = {},
): Promise<DiscoveredAccount[]> {
  if (platform === 'meta') return discoverMetaAccounts(token, options);
  if (platform !== 'x' && platform !== 'google_ads' && platform !== 'tiktok') return [];
  const env = options.env ?? process.env;
  const definition = CONNECT_PLATFORM_DEFINITIONS[platform];
  const permit: DiscoveryPermit = options.permit ?? ((candidate: URL, method: string) => permitsConnectAccountDiscovery(
    candidate,
    method,
    env.APP_CONNECT_ENABLED === 'true',
    options.capability ?? socialConnectCapability,
  ));
  const fetcher = options.fetch ?? fetch;
  const scopes = [...new Set(options.grantedScopes ?? definition.scopes)];
  if (platform === 'tiktok') {
    const { body } = await discoveryFetch(new URL('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url'), {
      method: 'GET', headers: { Authorization: `Bearer ${token}` },
    }, permit, fetcher, 'tiktok_profile_failed', true);
    if (record(body.error).code !== 'ok') throw new ConnectDiscoveryError('tiktok_profile_failed');
    const user = record(record(body.data).user);
    if (typeof user.open_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(user.open_id)) {
      throw new ConnectDiscoveryError('tiktok_profile_failed');
    }
    const displayName = typeof user.display_name === 'string' ? user.display_name.trim().slice(0, 200) : '';
    return [{ kind: 'profile', externalId: user.open_id, displayName: displayName || definition.displayName, scopes, parent: null }];
  }
  if (platform === 'x') {
    const { body } = await discoveryFetch(new URL('https://api.x.com/2/users/me'), {
      method: 'GET', headers: { Authorization: `Bearer ${token}` },
    }, permit, fetcher, 'x_profile_failed');
    if (body.errors !== undefined && (!Array.isArray(body.errors) || body.errors.length > 0)) throw new ConnectDiscoveryError('x_profile_failed');
    const data = record(body.data);
    if (typeof data.id !== 'string' || !/^\d{1,64}$/.test(data.id)
      || typeof data.username !== 'string' || !/^[A-Za-z0-9_]{1,50}$/.test(data.username)) {
      throw new ConnectDiscoveryError('x_profile_failed');
    }
    return [{ kind: 'profile', externalId: data.id, displayName: `@${data.username}`, scopes, parent: null }];
  }
  // Developer tokens were retired on 2026-09-09 (google-ads.md §2), so no developer-token header is sent.
  const { body } = await discoveryFetch(new URL(`${GOOGLE_ADS_API_ORIGIN}/v26/customers:listAccessibleCustomers`), {
    method: 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  }, permit, fetcher, 'account_discovery_failed');
  if (body.resourceNames !== undefined && !Array.isArray(body.resourceNames)) throw new ConnectDiscoveryError();
  const names = Array.isArray(body.resourceNames) ? body.resourceNames : [];
  const customers = names.map(value => typeof value === 'string' ? /^customers\/(\d{1,20})$/.exec(value)?.[1] ?? null : null);
  if (customers.some(id => id === null)) throw new ConnectDiscoveryError();
  const ids = [...new Set(customers as string[])];
  if (!ids.length) throw new ConnectDiscoveryError('no_accessible_customers');
  const details: GoogleCustomerDetails[] = new Array(ids.length);
  for (let start = 0; start < ids.length; start += GOOGLE_DISCOVERY_CONCURRENCY) {
    const slice = ids.slice(start, start + GOOGLE_DISCOVERY_CONCURRENCY);
    const read = await Promise.all(slice.map(id => readGoogleCustomer(id, token, permit, fetcher)));
    read.forEach((value, index) => { details[start + index] = value; });
  }
  return ids.map((id, index) => ({
    kind: 'customer', externalId: id, displayName: googleCustomerDisplayName(id, details[index]!.name), scopes, parent: null, google: details[index]!,
  }));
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
  read_insights: 'social_publishing',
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
  openid: 'shared',
  // LinkedIn (linkedin.md)
  r_basicprofile: 'shared',
  r_organization_admin: 'shared',
  rw_organization_admin: 'shared',
  r_organization_social: 'social_publishing',
  r_organization_social_feed: 'social_publishing',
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
