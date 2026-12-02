import type { SupabaseClient } from '@supabase/supabase-js';
import { HEALTH_DETAIL_CONSENT_EXPIRED, HEALTH_DETAIL_RENEWAL_NOT_SAVED } from '../../../src/lib/socialConnections/healthDetails.js';
import { decodeOAuthToken, encodeOAuthToken } from '../socialConnections/index.js';
import { ConnectPlatformError, refreshPlatformToken, supportsPlatformRefresh, type PlatformTokenOptions } from './platforms.js';

/** Renew when the stored token has less than this left (B13 round 1: about five minutes). */
export const REFRESH_MARGIN_SECONDS = 300;
const BUSY_ATTEMPTS = 4;

/**
 * needs_reconnect: the platform refused the grant (the row now says so) or nothing usable is stored.
 * unavailable: a temporary failure (provider, network, another worker still renewing); try again later.
 */
export class RefreshConnectionError extends Error {
  constructor(readonly code: 'needs_reconnect' | 'unavailable') {
    super(code);
    this.name = 'RefreshConnectionError';
  }
}

export interface RefreshConnectionOptions extends PlatformTokenOptions {
  sleep?: (ms: number) => Promise<void>;
  marginSeconds?: number;
}

export interface FreshAccessToken {
  token: string;
  expiresAt: string | null;
  refreshed: boolean;
}

interface Begin {
  state: 'fresh' | 'busy' | 'unavailable' | 'claimed';
  token?: string | null;
  lease?: string;
  platform?: string;
  expires_at?: string | null;
}

async function rpc<T>(client: SupabaseClient, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw Object.assign(new Error(`${name} failed`), { rpcMessage: error.message });
  return data as T;
}

const begin = (client: SupabaseClient, id: string, margin: number) => rpc<Begin>(client, 'app_social_connection_refresh_begin', { p_id: id, p_margin_seconds: margin });

async function release(client: SupabaseClient, id: string, lease: string, health: 'needs_reconnect' | null, detail: string | null): Promise<void> {
  await rpc<boolean>(client, 'app_social_connection_refresh_release', { p_id: id, p_lease: lease, p_health: health, p_detail: detail }).catch(() => undefined);
}

/**
 * Google refused the stored grant (invalid_grant: the person removed Wassel's access in their Google Account, or
 * Google revoked it). The privacy page promises the stored key is deleted once Wassel detects that, so the key is
 * dropped from Vault and the connection marked revoked, which starts the 30-day purge clock for the rest
 * (`app_social_connection_disconnect`: also its Google customer rows, and it clears the refresh lease). If that
 * cannot be saved, the row is still marked needs_reconnect as before, and the next renewal tries again.
 * Board E9 (small part), 2 Dec 2026. Other platforms keep the needs_reconnect behaviour.
 */
async function revokeRefusedGoogleGrant(client: SupabaseClient, id: string, lease: string): Promise<void> {
  try {
    await rpc<null>(client, 'app_social_connection_disconnect', { p_id: id });
  } catch {
    await release(client, id, lease, 'needs_reconnect', HEALTH_DETAIL_CONSENT_EXPIRED);
  }
}

/**
 * Returns an access token for the connection holding a renewable grant, renewing it first when it has
 * less than five minutes left. Takes only the connection id; everything else is read on the server.
 *
 * Single-flight (X may rotate its refresh token): a 30-second lease from `app_social_connection_refresh_begin`
 * lets one worker renew while others wait and then use the renewed token. The new token is stored through
 * `app_social_connection_replace_token`, which swaps only the Vault secret, expiry and scopes; a failed store is
 * retried once. invalid_grant marks the row needs_reconnect with a plain detail.
 */
export async function refreshPlatformConnection(
  client: SupabaseClient,
  id: string,
  options: RefreshConnectionOptions = {},
): Promise<FreshAccessToken> {
  const margin = options.marginSeconds ?? REFRESH_MARGIN_SECONDS;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < BUSY_ATTEMPTS; attempt += 1) {
    let started: Begin;
    try {
      started = await begin(client, id, margin);
    } catch {
      throw new RefreshConnectionError('unavailable');
    }
    if (started.state === 'fresh') {
      const stored = decodeOAuthToken(started.token ?? null);
      if (!stored) throw new RefreshConnectionError('needs_reconnect');
      return { token: stored.token, expiresAt: started.expires_at ?? null, refreshed: false };
    }
    if (started.state === 'unavailable') throw new RefreshConnectionError('needs_reconnect');
    if (started.state === 'busy') {
      await sleep(500 * (attempt + 1));
      continue;
    }
    return renew(client, id, started, options, margin);
  }
  throw new RefreshConnectionError('unavailable');
}

async function renew(client: SupabaseClient, id: string, started: Begin, options: RefreshConnectionOptions, margin: number): Promise<FreshAccessToken> {
  const lease = started.lease!;
  const platform = started.platform ?? '';
  const stored = decodeOAuthToken(started.token ?? null);
  if (!stored?.refreshToken || !supportsPlatformRefresh(platform)
    || (stored.refreshExpiresAt && Date.parse(stored.refreshExpiresAt) <= (options.now ?? Date.now()))) {
    await release(client, id, lease, 'needs_reconnect', HEALTH_DETAIL_CONSENT_EXPIRED);
    throw new RefreshConnectionError('needs_reconnect');
  }
  let expectedTikTokId: string | null = null;
  if (platform === 'tiktok') {
    try {
      const { data, error } = await client.from('app_social_connections').select('external_id')
        .eq('id', id).eq('platform', 'tiktok').eq('account_kind', 'profile').single();
      if (error || typeof data?.external_id !== 'string' || !data.external_id) throw new Error('connection missing');
      expectedTikTokId = data.external_id;
    } catch {
      await release(client, id, lease, null, null);
      throw new RefreshConnectionError('unavailable');
    }
  }
  let refreshed;
  try {
    refreshed = await refreshPlatformToken(platform, stored.refreshToken, options);
    if (expectedTikTokId && refreshed.externalId !== expectedTikTokId) throw new ConnectPlatformError('grant_invalid');
  } catch (error) {
    const refused = error instanceof ConnectPlatformError && error.code === 'grant_invalid';
    if (refused && platform === 'google_ads') {
      await revokeRefusedGoogleGrant(client, id, lease);
      throw new RefreshConnectionError('needs_reconnect');
    }
    await release(client, id, lease, refused ? 'needs_reconnect' : null, refused ? HEALTH_DETAIL_CONSENT_EXPIRED : null);
    throw new RefreshConnectionError(refused ? 'needs_reconnect' : 'unavailable');
  }
  const value = encodeOAuthToken(refreshed.token, refreshed.refreshToken ?? stored.refreshToken, refreshed.refreshExpiresAt);
  const args = { p_id: id, p_lease: lease, p_token: value, p_expires_at: refreshed.expiresAt, p_scopes: refreshed.scopes };
  for (let store = 0; store < 2; store += 1) {
    try {
      await rpc<null>(client, 'app_social_connection_replace_token', args);
      return { token: refreshed.token, expiresAt: refreshed.expiresAt, refreshed: true };
    } catch {
      // Retried once below; an answer lost after the store committed shows up as a fresh token next.
    }
  }
  const after = await begin(client, id, margin).catch(() => null);
  if (after?.state === 'fresh') {
    const now = decodeOAuthToken(after.token ?? null);
    if (now) return { token: now.token, expiresAt: after.expires_at ?? null, refreshed: true };
  }
  if (after?.state === 'claimed' && after.lease) {
    await release(client, id, after.lease, 'needs_reconnect', HEALTH_DETAIL_RENEWAL_NOT_SAVED);
  } else {
    await release(client, id, lease, 'needs_reconnect', HEALTH_DETAIL_RENEWAL_NOT_SAVED);
  }
  throw new RefreshConnectionError('needs_reconnect');
}
