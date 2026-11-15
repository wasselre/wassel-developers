import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  connectionOAuthToken, connectionToken, createSocialConnectionRequest, disconnect,
  permitsSocialAccount, setHealth, upsertConnection,
} from './index.js';

type Reply = { data: unknown; error: { message: string } | null };
const ok = (data: unknown = null): Reply => ({ data, error: null });

function fake(replies: Record<string, Reply | (() => Reply)>) {
  const rpc = vi.fn(async (name: string) => {
    const reply = replies[name];
    if (!reply) throw new Error(`Unexpected RPC ${name}`);
    return typeof reply === 'function' ? reply() : reply;
  });
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe('social connection server helpers', () => {
  it('maps the Connect flow input to the registry RPC', async () => {
    const { client, rpc } = fake({ app_social_connection_upsert: ok('connection-id') });
    await expect(upsertConnection(client, {
      platform: 'meta', kind: 'business', externalId: 'external', displayName: 'Business',
      scopes: ['pages_show_list'], token: 'fake-token', expiresAt: '2026-12-01T00:00:00Z',
      parent: 'parent', mode: 'client_owned', connectedBy: 'user-id',
    })).resolves.toBe('connection-id');
    expect(rpc).toHaveBeenCalledWith('app_social_connection_upsert', {
      p_platform: 'meta', p_kind: 'business', p_external_id: 'external', p_display_name: 'Business',
      p_scopes: ['pages_show_list'], p_token: 'fake-token', p_expires_at: '2026-12-01T00:00:00Z',
      p_parent: 'parent', p_mode: 'client_owned', p_connected_by: 'user-id',
    });
  });

  it('round-trips the OAuth bundle while existing token readers receive only the access token', async () => {
    let secret: string | null = null;
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === 'app_social_connection_upsert') {
        secret = args.p_token as string;
        return ok('connection-id');
      }
      if (name === 'app_social_connection_token') return ok(secret);
      throw new Error(`Unexpected RPC ${name}`);
    });
    const client = { rpc } as unknown as SupabaseClient;
    await upsertConnection(client, {
      platform: 'google_ads', kind: 'customer', externalId: '1234567890', displayName: 'Customer',
      scopes: ['https://www.googleapis.com/auth/adwords'], token: 'access-token', refreshToken: 'refresh-token',
    });
    expect(JSON.parse(secret!)).toEqual({ v: 1, access_token: 'access-token', refresh_token: 'refresh-token' });
    await expect(connectionToken(client, 'connection-id')).resolves.toBe('access-token');
    await expect(connectionOAuthToken(client, 'connection-id')).resolves.toEqual({ token: 'access-token', refreshToken: 'refresh-token' });
  });

  it('defaults optional upsert values without inventing a token', async () => {
    const { client, rpc } = fake({ app_social_connection_upsert: ok('connection-id') });
    await upsertConnection(client, {
      platform: 'x', kind: 'profile', externalId: 'external', displayName: 'Profile', scopes: [],
    });
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_token: null, p_expires_at: null, p_parent: null, p_mode: 'wassel_managed', p_connected_by: null,
    });
  });

  it('reads tokens and writes health only through their RPCs', async () => {
    const { client, rpc } = fake({
      app_social_connection_token: ok('fake-token'),
      app_social_connection_set_health: ok(),
      app_social_connection_disconnect: ok(),
    });
    await expect(connectionToken(client, 'id')).resolves.toBe('fake-token');
    await setHealth(client, 'id', 'needs_reconnect', 'Expired');
    await disconnect(client, 'id');
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'app_social_connection_token', 'app_social_connection_set_health', 'app_social_connection_disconnect',
    ]);
  });

  it('surfaces registry failures instead of hiding them', async () => {
    const { client } = fake({ app_social_connection_token: { data: null, error: { message: 'denied' } } });
    await expect(connectionToken(client, 'id')).rejects.toThrow('app_social_connection_token failed: denied');
  });

  it('caches permits only inside one request and fails closed', async () => {
    let allowed = true;
    const { client, rpc } = fake({ app_social_connection_permits: () => ok(allowed) });
    const request = createSocialConnectionRequest(client);
    const [first, second] = await Promise.all([
      permitsSocialAccount('meta', 'account', request),
      permitsSocialAccount('meta', 'account', request),
    ]);
    expect([first, second]).toEqual([true, true]);
    expect(rpc).toHaveBeenCalledTimes(1);

    allowed = false;
    expect(await permitsSocialAccount('meta', 'account', request)).toBe(true);
    expect(await permitsSocialAccount('meta', 'account', createSocialConnectionRequest(client))).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('turns a permit RPC failure into a refusal', async () => {
    const { client } = fake({
      app_social_connection_permits: { data: null, error: { message: 'database unavailable' } },
    });
    expect(await permitsSocialAccount('meta', 'account', createSocialConnectionRequest(client))).toBe(false);
  });
});
