import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountKind, ConnectionMode, Health, Platform } from '../../../src/lib/socialConnections/types.js';
import { getServiceSupabase } from '../supabaseServer.js';

export interface UpsertConnectionInput {
  platform: Platform;
  kind: AccountKind;
  externalId: string;
  displayName: string;
  scopes: string[];
  token?: string | null;
  refreshToken?: string | null;
  refreshExpiresAt?: string;
  expiresAt?: string | null;
  parent?: string | null;
  mode?: ConnectionMode;
  connectedBy?: string | null;
}

export interface SocialConnectionRequest {
  client: SupabaseClient;
  permitCache: Map<string, Promise<boolean>>;
}

export function createSocialConnectionRequest(client = getServiceSupabase()): SocialConnectionRequest {
  return { client, permitCache: new Map() };
}

async function call<T>(client: SupabaseClient, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error(`${name} failed: ${error.message}`);
  return data as T;
}

export function upsertConnection(client: SupabaseClient, input: UpsertConnectionInput): Promise<string> {
  return call<string>(client, 'app_social_connection_upsert', {
    p_platform: input.platform,
    p_kind: input.kind,
    p_external_id: input.externalId,
    p_display_name: input.displayName,
    p_scopes: input.scopes,
    p_token: input.token && input.refreshToken ? encodeOAuthToken(input.token, input.refreshToken, input.refreshExpiresAt) : input.token ?? null,
    p_expires_at: input.expiresAt ?? null,
    p_parent: input.parent ?? null,
    p_mode: input.mode ?? 'wassel_managed',
    p_connected_by: input.connectedBy ?? null,
  });
}

export interface ConnectionOAuthToken {
  token: string;
  refreshToken: string | null;
  refreshExpiresAt?: string;
}

/** The versioned Vault value for an access token and its refresh grant. */
export function encodeOAuthToken(token: string, refreshToken: string, refreshExpiresAt?: string): string {
  return JSON.stringify({ v: 1, access_token: token, refresh_token: refreshToken, refresh_expires_at: refreshExpiresAt });
}

export function decodeOAuthToken(value: string | null): ConnectionOAuthToken | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && 'v' in parsed) {
      const bundle = parsed as Record<string, unknown>;
      if (bundle.v !== 1 || typeof bundle.access_token !== 'string' || !bundle.access_token
        || typeof bundle.refresh_token !== 'string' || !bundle.refresh_token) return null;
      return { token: bundle.access_token, refreshToken: bundle.refresh_token,
        ...(typeof bundle.refresh_expires_at === 'string' && Number.isFinite(Date.parse(bundle.refresh_expires_at))
          ? { refreshExpiresAt: bundle.refresh_expires_at } : {}) };
    }
  } catch {
    return { token: value, refreshToken: null };
  }
  return { token: value, refreshToken: null };
}

export async function connectionOAuthToken(client: SupabaseClient, id: string): Promise<ConnectionOAuthToken | null> {
  return decodeOAuthToken(await call<string | null>(client, 'app_social_connection_token', { p_id: id }));
}

export async function connectionToken(client: SupabaseClient, id: string): Promise<string | null> {
  return (await connectionOAuthToken(client, id))?.token ?? null;
}

export async function setHealth(client: SupabaseClient, id: string, health: Health, detail?: string | null): Promise<void> {
  await call<null>(client, 'app_social_connection_set_health', { p_id: id, p_health: health, p_detail: detail ?? null });
}

export async function disconnect(client: SupabaseClient, id: string): Promise<void> {
  await call<null>(client, 'app_social_connection_disconnect', { p_id: id });
}

export async function permitsSocialAccount(
  platform: Platform,
  externalId: string,
  request: SocialConnectionRequest = createSocialConnectionRequest(),
): Promise<boolean> {
  const key = `${platform}:${externalId}`;
  const cached = request.permitCache.get(key);
  if (cached) return cached;
  const permitted = Promise.resolve(request.client.rpc('app_social_connection_permits', {
    p_platform: platform,
    p_external_id: externalId,
  })).then(({ data, error }) => {
    if (error) return false;
    return data === true;
  }).catch(() => false);
  request.permitCache.set(key, permitted);
  return permitted;
}
