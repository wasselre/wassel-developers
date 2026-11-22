import { xAdsEnabled } from '../../src/lib/isolation/xAds.js';
import { xAdsCallback, xAdsCallbackRedirect } from '../_lib/xAds/connect.js';
import { isolatedHandler } from '../_lib/isolation.js';
import { jsonError } from '../_lib/auth.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { setHealth, upsertConnection } from '../_lib/socialConnections/index.js';
import { deploymentOrigin } from '../../src/lib/isolation/deployment.js';
import {
  isConnectPlatform,
  metaAdAccountPickerEnabled,
  socialConnectPathEnabled,
  socialConnectPlatformEnabled,
} from '../../src/lib/isolation/socialConnect.js';
import { ConnectStateError, verifyConnectState } from '../_lib/connect/state.js';
import {
  CONNECT_PLATFORM_DEFINITIONS,
  ConnectDiscoveryError,
  ConnectPlatformError,
  discoverAccounts,
  discoverMetaAdAccounts,
  exchangePlatformCode,
  logMetaDiscoveryFailure,
  MetaDiscoveryError,
  missingMetaScopeDetail,
  missingMetaScopes,
  type DiscoveredAccount,
  type MetaBusinessDiscovery,
} from '../_lib/connect/platforms.js';
import { autoChooseAfterLogin, finishMetaLogin, followMetaLoginIdentity, saveMetaLogin } from '../_lib/connect/adAccounts.js';
import { HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE } from '../../src/lib/socialConnections/healthDetails.js';
import { requireConnectModules } from '../_lib/connect/modules.js';
import { linkMetaIdentity } from '../_lib/platformData/metaIdentity.js';
import { tiktokAdvertiserCallback, tiktokCallbackRedirect } from '../_lib/tiktokAds/connect.js';
import { TIKTOK_ADS_CONNECT_PLATFORM, tiktokAdvertiserAuthEnabled } from '../../src/lib/isolation/tiktokSnapchatAds.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

function callbackRedirect(origin: string, result: { connected?: string; error?: string }): Response {
  const url = new URL('/marketing/connections', origin);
  if (result.connected) url.searchParams.set('connected', result.connected);
  if (result.error) url.searchParams.set('error', result.error);
  return new Response(null, {
    status: 302,
    headers: { Location: url.toString(), 'Cache-Control': 'no-store' },
  });
}

/**
 * Everything stored here comes from the client's own platform login, so it is the company's own account.
 * Only accounts provisioned under Wassel's business manager (scripts/fleet/ads-accounts.mjs through
 * api/_lib/ads/provisionCore.mjs) are `wassel_managed`.
 */
const CLIENT_LOGIN_MODE = 'client_owned' as const;

/** B13: the customers one Google login opens, stored under it with what GAQL said about each. */
async function storeGoogleCustomers(service: ReturnType<typeof getServiceSupabase>, loginId: string, customers: DiscoveredAccount[]): Promise<void> {
  const { error } = await service.rpc('app_google_ads_login_customers_replace', {
    p_login: loginId,
    p_customers: customers.map(customer => ({
      customerId: customer.externalId,
      displayName: customer.displayName,
      name: customer.google?.name ?? null,
      manager: customer.google?.manager ?? false,
      currency: customer.google?.currency ?? null,
      readable: customer.google?.readable ?? false,
    })),
  });
  if (error) throw new Error('google_customers_store_failed');
}

function stateErrorCode(error: unknown): string {
  return error instanceof ConnectStateError ? error.code : 'invalid_state';
}

export async function connectCallbackHandler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return jsonError(405, `Method ${req.method} not allowed`);
  if (process.env.APP_CONNECT_ENABLED !== 'true' || !socialConnectPathEnabled('/api/connect/callback')) {
    return jsonError(503, 'Social account Connect is disabled.');
  }
  const origin = deploymentOrigin();
  const secret = process.env.APP_CONNECT_STATE_SECRET;
  if (!origin || !secret) return jsonError(503, 'Social account Connect is not configured.');

  const requestUrl = new URL(req.url);
  const platformValue = requestUrl.searchParams.get('platform');
  if (platformValue === 'x_ads' && requestUrl.searchParams.getAll('platform').length === 1) {
    if (!xAdsEnabled('auth')) return xAdsCallbackRedirect(origin,'x_ads_disabled');
    return xAdsCallback(req,getServiceSupabase(),origin);
  }
  // B14: TikTok's advertiser authorization (API for Business) returns through the same relay with `auth_code`.
  if (platformValue === TIKTOK_ADS_CONNECT_PLATFORM && requestUrl.searchParams.getAll('platform').length === 1) {
    // Checked before any database client exists: with the switch off the callback touches nothing.
    if (!tiktokAdvertiserAuthEnabled()) return tiktokCallbackRedirect(origin, { error: 'tiktok_auth_disabled' });
    return tiktokAdvertiserCallback(req, { service: getServiceSupabase(), origin, secret });
  }
  if (!isConnectPlatform(platformValue) || requestUrl.searchParams.getAll('platform').length !== 1) {
    return callbackRedirect(origin, { error: 'invalid_platform' });
  }
  const platform = platformValue;
  if (!socialConnectPlatformEnabled(platform)) return jsonError(503, 'This platform connection is disabled.');
  // Checked before the nonce, the token exchange or any write: a login whose module is off stores nothing.
  const gate = await requireConnectModules(platform);
  if (!gate.ok) {
    return callbackRedirect(origin, { error: gate.status === 403 ? 'module_not_in_plan' : 'module_state_unavailable' });
  }
  const serializedState = requestUrl.searchParams.get('state') ?? '';
  if (!serializedState || requestUrl.searchParams.getAll('state').length !== 1) {
    return callbackRedirect(origin, { error: 'invalid_state' });
  }

  let state;
  try {
    state = await verifyConnectState(serializedState, secret, { origin, platform });
  } catch (error) {
    return callbackRedirect(origin, { error: stateErrorCode(error) });
  }

  const service = getServiceSupabase();
  const { data: nonceUsed, error: nonceError } = await service.rpc('app_connect_nonce_use', {
    p_nonce: state.nonce,
    p_expires_at: new Date(state.exp * 1000).toISOString(),
  });
  if (nonceError) return callbackRedirect(origin, { error: 'nonce_check_failed' });
  if (nonceUsed !== true) return callbackRedirect(origin, { error: 'replayed_nonce' });

  const providerError = requestUrl.searchParams.get('error');
  if (providerError) {
    const denied = ['access_denied', 'user_cancelled_login', 'user_cancelled_authorize'].includes(providerError);
    return callbackRedirect(origin, { error: denied ? 'access_denied' : 'platform_error' });
  }
  const code = requestUrl.searchParams.get('code') ?? '';
  if (!code || code.length > 8192 || requestUrl.searchParams.getAll('code').length !== 1) {
    return callbackRedirect(origin, { error: 'missing_code' });
  }

  let exchanged;
  try {
    exchanged = await exchangePlatformCode(platform, code, state);
  } catch (error) {
    const code = error instanceof ConnectPlatformError && error.code === 'spec_gap' ? 'spec_gap' : 'token_exchange_failed';
    return callbackRedirect(origin, { error: code });
  }

  const picker = platform === 'meta' && metaAdAccountPickerEnabled();
  try {
    const definition = CONNECT_PLATFORM_DEFINITIONS[platform];
    const grantedScopes = platform === 'meta' && requestUrl.searchParams.has('granted_scopes')
      ? (requestUrl.searchParams.get('granted_scopes') ?? '').split(/[\s,]+/).filter(Boolean)
      : exchanged.scopes;
    // B7 (switch metaAdAccountPickerEnabled): the client's portfolios and ad accounts are listed for the picker.
    // The client chooses on /m/connections; only an unambiguous single choice is made here (autoChooseAfterLogin).
    let portfolios: MetaBusinessDiscovery | null = null;
    if (picker) {
      try {
        portfolios = await discoverMetaAdAccounts(exchanged.token, { grantedScopes, expiresAt: exchanged.expiresAt });
      } catch (error) {
        if (!(error instanceof MetaDiscoveryError)) throw error;
        // The login is saved with "Ad accounts could not be read"; the log says which read failed and why.
        logMetaDiscoveryFailure('ad account discovery', error);
        portfolios = null;
      }
    }
    // X, TikTok and Google: the identity (and Google's customers) are read before any registry write, so a failed
    // or empty discovery stores nothing.
    let identity: DiscoveredAccount[] = [];
    if (platform === 'x' || platform === 'tiktok' || platform === 'google_ads') {
      identity = await discoverAccounts(platform, exchanged.token, { grantedScopes, expiresAt: exchanged.expiresAt, env: process.env });
      if (!identity.length) throw new ConnectDiscoveryError(platform === 'x' ? 'x_profile_failed' : platform === 'tiktok' ? 'tiktok_profile_failed' : 'no_accessible_customers');
    }
    // The row that holds the login's token: the Meta business, the X or TikTok profile, or one Google login per
    // Google user (its OpenID `sub`); Google's customers are tokenless children of that login (20261112301600).
    const loginProfile = platform === 'x' || platform === 'tiktok' ? identity[0] : undefined;
    let businessId: string;
    try {
      businessId = await upsertConnection(service, {
        platform,
        kind: loginProfile?.kind ?? definition.kind,
        externalId: loginProfile?.externalId ?? exchanged.externalId ?? portfolios?.clientBusinessId ?? state.uid,
        displayName: loginProfile?.displayName ?? definition.displayName,
        scopes: exchanged.scopes,
        token: exchanged.token,
        refreshToken: exchanged.refreshToken,
        refreshExpiresAt: exchanged.refreshExpiresAt,
        expiresAt: exchanged.expiresAt,
        parent: null,
        mode: CLIENT_LOGIN_MODE,
        connectedBy: state.uid,
      });
    } catch (error) {
      // A client's login never takes over a business Wassel manages (BW-8).
      if (error instanceof Error && error.message.includes('managed_row_protected')) {
        return callbackRedirect(origin, { error: 'managed_business' });
      }
      throw error;
    }
    if (platform === 'google_ads') {
      await storeGoogleCustomers(service, businessId, identity);
      return callbackRedirect(origin, { connected: platform });
    }
    if (picker) await saveMetaLogin(service, businessId, portfolios);
    if (platform === 'meta') {
      const missing = missingMetaScopes(grantedScopes);
      // Required scopes take precedence so the login records one actionable detail, never joined translations.
      const detail = missing.length
        ? missingMetaScopeDetail(missing)
        : picker && !portfolios
          ? HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE
          : null;
      if (detail) await setHealth(service, businessId, missing.length ? 'needs_reconnect' : 'connected', detail);
    }
    let discovered: DiscoveredAccount[] = [];
    let pagesRead = true;
    try {
      // Meta's Pages and Instagram accounts; every other platform finds nothing more here.
      discovered = platform === 'x' || platform === 'tiktok' ? [] : await discoverAccounts(platform, exchanged.token, {
        grantedScopes,
        expiresAt: exchanged.expiresAt,
      });
    } catch (error) {
      if (!(error instanceof MetaDiscoveryError)) throw error;
      logMetaDiscoveryFailure('page discovery', error);
      pagesRead = false;
      await setHealth(service, businessId, 'needs_reconnect', error.message);
    }
    // Meta data deletion finds these rows by the person's app-scoped id (meta-data-deletion.md §3).
    const storedIds = [businessId];
    const pages: string[] = [];
    const instagram: string[] = [];
    for (const account of discovered) {
      const accountPlatform = account.kind === 'page' ? 'facebook' : account.kind === 'ig_account' ? 'instagram' : platform;
      const id = await upsertConnection(service, {
        platform: accountPlatform,
        kind: account.kind,
        externalId: account.externalId,
        displayName: account.displayName,
        scopes: account.scopes,
        token: account.token,
        expiresAt: account.expiresAt,
        parent: account.parent,
        mode: CLIENT_LOGIN_MODE,
        connectedBy: state.uid,
      });
      storedIds.push(id);
      if (account.kind === 'page') pages.push(id);
      if (account.kind === 'ig_account') instagram.push(id);
      if (account.health || account.healthDetail !== undefined) {
        await setHealth(service, id, account.health ?? 'connected', account.healthDetail);
      }
    }
    if (picker) {
      // Pages that could not be read keep the earlier login's Pages (null), never an empty list.
      await finishMetaLogin(service, businessId, pagesRead ? pages : null, pagesRead ? instagram : null);
      await autoChooseAfterLogin(service, state.uid);
    }
    if (platform === 'meta') {
      await linkMetaIdentity(service, exchanged.token, storedIds);
      // B7, R1: the ad account chosen through this login carries the same person, so a Meta deletion request finds it.
      if (picker) await followMetaLoginIdentity(service, businessId);
    }
  } catch (error) {
    if (error instanceof ConnectDiscoveryError) return callbackRedirect(origin, { error: error.code });
    return callbackRedirect(origin, { error: 'connection_store_failed' });
  }
  return callbackRedirect(origin, { connected: platform });
}

export default isolatedHandler(connectCallbackHandler);
