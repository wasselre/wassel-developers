import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { SocialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import { refreshPlatformConnection, type RefreshConnectionInput } from './refresh';

const capability: SocialConnectCapability = {
  connectEnabled: true,
  relayOrigin: 'https://connect.wassel.re',
  platforms: {
    meta: { enabled: false }, tiktok: { enabled: false }, snapchat: { enabled: false },
    google_ads: { enabled: true }, linkedin: { enabled: false }, x: { enabled: true },
  },
};
const env = {
  APP_CONNECT_ENABLED: 'true',
  APP_GOOGLE_ADS_CLIENT_ID: 'google-id',
  APP_GOOGLE_ADS_CLIENT_SECRET: 'google-secret',
  APP_X_CLIENT_ID: 'x-id',
  APP_X_CLIENT_SECRET: 'x-secret',
};
const connection: RefreshConnectionInput = {
  id: 'connection-id',
  platform: 'google_ads',
  kind: 'customer',
  externalId: '1234567890',
  displayName: 'Google Ads customer 1234567890',
  scopes: ['https://www.googleapis.com/auth/adwords'],
  mode: 'client_owned',
  connectedBy: '00000000-0000-4000-8000-000000000010',
};

function registry(secret: string | null) {
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'app_social_connection_token') return { data: secret, error: null };
    if (name === 'app_social_connection_upsert') return { data: 'connection-id', error: null };
    throw new Error(`Unexpected RPC ${name}`);
  });
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe('stored OAuth refresh', () => {
  it('reads the Vault bundle and writes the renewed token through the registry', async () => {
    const { client, rpc } = registry(JSON.stringify({
      v: 1, access_token: 'old-access-token', refresh_token: 'stored-refresh-token',
    }));
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({
      access_token: 'renewed-access-token', expires_in: 3600,
      scope: 'https://www.googleapis.com/auth/adwords', token_type: 'Bearer',
    }));
    const result = await refreshPlatformConnection(client, connection, { fetch: fetchFake, env, capability, now: 1_800_000_000_000 });
    expect(result.refreshToken).toBe('stored-refresh-token');
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['app_social_connection_token', 'app_social_connection_upsert']);
    const stored = rpc.mock.calls[1]?.[1];
    expect(stored).toMatchObject({
      p_platform: 'google_ads', p_kind: 'customer', p_external_id: '1234567890',
      p_expires_at: new Date(1_800_000_000_000 + 3600 * 1000).toISOString(),
      p_mode: 'client_owned', p_connected_by: connection.connectedBy,
    });
    expect(JSON.parse(stored?.p_token as string)).toEqual({
      v: 1, access_token: 'renewed-access-token', refresh_token: 'stored-refresh-token',
    });
  });

  it('refuses to refresh a raw access-token-only secret without provider or registry writes', async () => {
    const { client, rpc } = registry('raw-access-token');
    const fetchFake = vi.fn();
    await expect(refreshPlatformConnection(client, connection, {
      fetch: fetchFake as typeof fetch, env, capability,
    })).rejects.toMatchObject({ code: 'token_exchange_failed' });
    expect(fetchFake).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
