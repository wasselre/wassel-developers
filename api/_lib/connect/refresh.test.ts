import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { socialConnectCapability, type SocialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import { HEALTH_DETAIL_CONSENT_EXPIRED, HEALTH_DETAIL_RENEWAL_NOT_SAVED } from '../../../src/lib/socialConnections/healthDetails';
import { connectionStatus } from '../../../src/lib/socialConnections/status';
import type { Connection } from '../../../src/lib/socialConnections/types';
import { registryGoogleAccount } from '../ads/adapters/google';
import { registryOrganicAccount } from '../social/adapters/direct';
import { freshConnectionToken } from './freshToken';
import { GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS } from './googleSigninCheck';
import { refreshPlatformConnection } from './refresh';

const capability: SocialConnectCapability = {
  connectEnabled: true,
  relayOrigin: 'https://connect.wassel.re',
  platforms: {
    meta: { enabled: false }, tiktok: { enabled: true }, snapchat: { enabled: false },
    google_ads: { enabled: true }, linkedin: { enabled: false }, x: { enabled: true },
  },
};
const env = {
  APP_CONNECT_ENABLED: 'true',
  APP_GOOGLE_ADS_CLIENT_ID: 'google-id',
  APP_GOOGLE_ADS_CLIENT_SECRET: 'google-secret',
  APP_X_CLIENT_ID: 'x-id',
  APP_X_CLIENT_SECRET: 'x-secret',
  APP_TIKTOK_CLIENT_ID: 'tik-test-key',
  APP_TIKTOK_CLIENT_SECRET: 'tik-test-secret',
};
const now = 1_800_000_000_000;
const PAST = '2020-01-01T00:00:00.000Z';
const LEASE = '00000000-0000-4000-8000-00000000aaaa';
const X_ID = '00000000-0000-4000-8000-000000000001';
const TIKTOK_ID = '00000000-0000-4000-8000-000000000002';
const bundle = (access: string, refresh: string) => JSON.stringify({ v: 1, access_token: access, refresh_token: refresh });
const noSleep = async () => undefined;

type Rows = Record<string, Record<string, unknown>>;

/**
 * A fake service client: connection and chosen-customer rows behind `.single()` / `.maybeSingle()`, and the refresh
 * RPCs of 20261112301600 modelled after their SQL (scripts/connect-google-x-database.test.mjs checks the SQL itself).
 */
function registry(rows: Rows, stored: Record<string, string>, options: { failStores?: number; busyTimes?: number; tables?: Record<string, Rows>; failDisconnect?: boolean } = {}) {
  let failStores = options.failStores ?? 0;
  let busyTimes = options.busyTimes ?? 0;
  const lease: Record<string, string | null> = {};
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    const id = args.p_id as string;
    const row = rows[id];
    if (name === 'app_social_connection_refresh_begin') {
      if (!row || row.health !== 'connected' || !stored[id]) return { data: { state: 'unavailable' }, error: null };
      const expires = row.token_expires_at as string | null;
      if (!expires || Date.parse(expires) > Date.now() + (args.p_margin_seconds as number) * 1000) {
        return { data: { state: 'fresh', token: stored[id], expires_at: expires }, error: null };
      }
      if (busyTimes > 0) { busyTimes -= 1; return { data: { state: 'busy' }, error: null }; }
      if (lease[id]) return { data: { state: 'busy' }, error: null };
      lease[id] = LEASE;
      return { data: { state: 'claimed', lease: LEASE, platform: row.platform, token: stored[id] }, error: null };
    }
    if (name === 'app_social_connection_replace_token') {
      if (failStores > 0) { failStores -= 1; return { data: null, error: { message: 'network' } }; }
      if (lease[id] !== args.p_lease) return { data: null, error: { message: 'refresh_lease_lost' } };
      stored[id] = args.p_token as string;
      row!.token_expires_at = args.p_expires_at;
      if (Array.isArray(args.p_scopes) && args.p_scopes.length) row!.scopes = args.p_scopes;
      lease[id] = null;
      return { data: null, error: null };
    }
    if (name === 'app_social_connection_refresh_release') {
      if (lease[id] !== args.p_lease) return { data: false, error: null };
      lease[id] = null;
      if (args.p_health) { row!.health = args.p_health; row!.health_detail = args.p_detail; }
      return { data: true, error: null };
    }
    if (name === 'app_social_connection_disconnect') {
      // As 20261112302100: drop the Vault secret, mark revoked (the purge clock starts), clear the lease, and take a
      // Google login's customer rows with it.
      if (options.failDisconnect) return { data: null, error: { message: 'network' } };
      if (!row) return { data: null, error: { message: 'Social connection not found' } };
      delete stored[id];
      Object.assign(row, { health: 'revoked', health_detail: null, token_expires_at: null, revoked_at: 'now' });
      lease[id] = null;
      if (row.platform === 'google_ads' && row.account_kind === 'login') {
        for (const child of Object.values(rows)) {
          if (child.platform === 'google_ads' && child.account_kind === 'customer' && child.parent_external_id === row.external_id) {
            Object.assign(child, { health: 'revoked', revoked_at: 'now' });
          }
        }
      }
      return { data: null, error: null };
    }
    if (name === 'app_social_connection_token') return { data: stored[id] ?? null, error: null };
    if (name === 'app_social_connection_permits') {
      const match = Object.values(rows).find(candidate => candidate.platform === args.p_platform && candidate.external_id === args.p_external_id);
      const holder = match?.account_kind === 'customer' && match.mode === 'client_owned'
        ? Object.values(rows).find(candidate => candidate.account_kind === 'login' && candidate.external_id === match.parent_external_id)
        : match;
      const live = holder && holder.health === 'connected' && stored[holder.id as string]
        && (!holder.token_expires_at || Date.parse(holder.token_expires_at as string) > Date.now());
      return { data: Boolean(live), error: null };
    }
    throw new Error(`Unexpected RPC ${name}`);
  });
  function from(table = 'app_social_connections') {
    const filters: [string, unknown][] = [];
    const find = () => Object.values(options.tables?.[table] ?? rows).filter(row => filters.every(([column, value]) => row[column] === value));
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
      single: async () => {
        const found = find();
        return found.length === 1 ? { data: { ...found[0] }, error: null } : { data: null, error: { message: 'not found' } };
      },
      maybeSingle: async () => {
        const found = find();
        return { data: found.length === 1 ? { ...found[0] } : null, error: null };
      },
    };
    return query;
  }
  return { client: { rpc, from } as unknown as SupabaseClient, rpc, stored, rows };
}

const xRow = (expires: string | null) => ({
  id: X_ID, platform: 'x', account_kind: 'profile', external_id: '2244994945', health: 'connected', mode: 'client_owned',
  token_expires_at: expires, scopes: ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'], parent_external_id: null,
});
const tiktokRow = (expires: string) => ({
  id: TIKTOK_ID, platform: 'tiktok', account_kind: 'profile', external_id: 'creator-1',
  health: 'connected', mode: 'client_owned', token_expires_at: expires, scopes: ['user.info.basic', 'video.publish'],
});
const tiktokRenewed = (scope = 'user.info.basic,video.publish', open_id = 'creator-1') =>
  vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => Response.json({
    access_token: 'tt-new', refresh_token: 'tt-rotated', expires_in: 7200, refresh_expires_in: 600, scope, open_id,
  }));
const googleRows = (expires: string | null): Rows => ({
  'login-row': { id: 'login-row', platform: 'google_ads', account_kind: 'login', external_id: '110169484474386276334', health: 'connected', mode: 'client_owned', token_expires_at: expires, parent_external_id: null },
  'customer-row': { id: 'customer-row', platform: 'google_ads', account_kind: 'customer', external_id: '1234567890', health: 'connected', mode: 'client_owned', token_expires_at: null, parent_external_id: '110169484474386276334' },
});
const xRenewed = () => vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => Response.json({
  access_token: 'x-access-2', refresh_token: 'x-refresh-2', expires_in: 7200, scope: 'tweet.read tweet.write users.read media.write offline.access',
}));

describe('stored OAuth refresh (B13 round 1)', () => {
  it('returns a token with more than five minutes left without calling the platform', async () => {
    const { client, rpc } = registry({ [X_ID]: xRow(new Date(Date.now() + 3_600_000).toISOString()) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') });
    const fetchFake = vi.fn();
    await expect(refreshPlatformConnection(client, X_ID, { fetch: fetchFake as typeof fetch, env, capability })).resolves.toMatchObject({ token: 'x-access-1', refreshed: false });
    expect(fetchFake).not.toHaveBeenCalled();
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['app_social_connection_refresh_begin']);
  });

  it('renews an X token within five minutes of expiry, adopts the rotated refresh token and swaps only the secret', async () => {
    const { client, rpc, stored } = registry({ [X_ID]: xRow(new Date(Date.now() + 60_000).toISOString()) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') });
    const fetchFake = xRenewed();
    const result = await refreshPlatformConnection(client, X_ID, { fetch: fetchFake, env, capability, now });
    expect(result).toMatchObject({ token: 'x-access-2', refreshed: true });
    expect(new URLSearchParams(fetchFake.mock.calls[0]![1]!.body as string).get('refresh_token')).toBe('x-refresh-1');
    expect(JSON.parse(stored[X_ID]!)).toEqual({ v: 1, access_token: 'x-access-2', refresh_token: 'x-refresh-2' });
    const replace = rpc.mock.calls.find(([name]) => name === 'app_social_connection_replace_token')![1];
    expect(Object.keys(replace).sort()).toEqual(['p_expires_at', 'p_id', 'p_lease', 'p_scopes', 'p_token']);
    expect(replace).toMatchObject({ p_id: X_ID, p_lease: LEASE, p_expires_at: new Date(now + 7200 * 1000).toISOString() });
    expect(rpc.mock.calls.map(([name]) => name)).not.toContain('app_social_connection_upsert');
  });

  it('waits while another worker renews and then uses its token (single flight)', async () => {
    const rows = { [X_ID]: xRow(PAST) };
    const reg = registry(rows, { [X_ID]: bundle('x-access-1', 'x-refresh-1') }, { busyTimes: 1 });
    const fetchFake = vi.fn();
    const sleep = vi.fn(async () => {
      // The other worker finished meanwhile.
      reg.stored[X_ID] = bundle('x-access-other', 'x-refresh-other');
      rows[X_ID].token_expires_at = new Date(Date.now() + 7_200_000).toISOString();
    });
    await expect(refreshPlatformConnection(reg.client, X_ID, { fetch: fetchFake as typeof fetch, env, capability, sleep })).resolves.toMatchObject({ token: 'x-access-other', refreshed: false });
    expect(fetchFake).not.toHaveBeenCalled();
    expect(sleep).toHaveBeenCalledOnce();
  });

  it('marks the row needs_reconnect with a plain detail when the platform refuses the grant', async () => {
    const { client, rows } = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') });
    const refused = vi.fn(async () => Response.json({ error: 'invalid_grant', error_description: 'not reflected' }, { status: 400 }));
    await expect(refreshPlatformConnection(client, X_ID, { fetch: refused, env, capability })).rejects.toMatchObject({ code: 'needs_reconnect' });
    expect(rows[X_ID]).toMatchObject({ health: 'needs_reconnect', health_detail: HEALTH_DETAIL_CONSENT_EXPIRED });
  });

  it('keeps the row connected and gives the lease back on a temporary platform failure', async () => {
    const { client, rows, rpc } = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') });
    const down = vi.fn(async () => Response.json({ error: 'server_error' }, { status: 503 }));
    await expect(refreshPlatformConnection(client, X_ID, { fetch: down, env, capability })).rejects.toMatchObject({ code: 'unavailable' });
    expect(rows[X_ID].health).toBe('connected');
    expect(rpc).toHaveBeenCalledWith('app_social_connection_refresh_release', expect.objectContaining({ p_health: null }));
  });

  it('reports a token request that times out as temporary, never needs_reconnect (RV-5)', async () => {
    const { client, rows } = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') });
    const timedOut = vi.fn(async () => { throw new DOMException('The operation timed out.', 'TimeoutError'); });
    await expect(refreshPlatformConnection(client, X_ID, { fetch: timedOut, env, capability })).rejects.toMatchObject({ code: 'unavailable' });
    expect(rows[X_ID].health).toBe('connected');
  });

  it('keeps the row connected for a 400 that is not invalid_grant', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client, rows } = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') });
    const misconfigured = vi.fn(async () => Response.json({ error: 'invalid_client' }, { status: 400 }));
    await expect(refreshPlatformConnection(client, X_ID, { fetch: misconfigured, env, capability })).rejects.toMatchObject({ code: 'unavailable' });
    expect(rows[X_ID].health).toBe('connected');
    warn.mockRestore();
  });

  it('retries the store once, and marks the row needs_reconnect only when it fails twice', async () => {
    const once = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') }, { failStores: 1 });
    await expect(refreshPlatformConnection(once.client, X_ID, { fetch: xRenewed(), env, capability })).resolves.toMatchObject({ token: 'x-access-2' });
    expect(JSON.parse(once.stored[X_ID]!).refresh_token).toBe('x-refresh-2');

    const twice = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') }, { failStores: 2 });
    await expect(refreshPlatformConnection(twice.client, X_ID, { fetch: xRenewed(), env, capability, sleep: noSleep })).rejects.toMatchObject({ code: 'needs_reconnect' });
    expect(twice.rows[X_ID]).toMatchObject({ health: 'needs_reconnect', health_detail: HEALTH_DETAIL_RENEWAL_NOT_SAVED });
  });

  it('refuses a stored access token without a refresh token and asks for a reconnect', async () => {
    const { client, rows } = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: 'raw-access-token' });
    const fetchFake = vi.fn();
    await expect(refreshPlatformConnection(client, X_ID, { fetch: fetchFake as typeof fetch, env, capability })).rejects.toMatchObject({ code: 'needs_reconnect' });
    expect(fetchFake).not.toHaveBeenCalled();
    expect(rows[X_ID].health).toBe('needs_reconnect');
  });

  it('deletes the stored Google key and marks the sign-in revoked when Google refuses the grant (E9)', async () => {
    const reg = registry(googleRows(PAST), { 'login-row': bundle('g-access-1', 'g-refresh-1') });
    const refused = vi.fn(async () => Response.json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, { status: 400 }));
    await expect(refreshPlatformConnection(reg.client, 'login-row', { fetch: refused, env, capability })).rejects.toMatchObject({ code: 'needs_reconnect' });
    expect(reg.stored['login-row']).toBeUndefined();
    expect(reg.rows['login-row']).toMatchObject({ health: 'revoked', revoked_at: 'now', token_expires_at: null });
    expect(reg.rows['customer-row']).toMatchObject({ health: 'revoked', revoked_at: 'now' });
    expect(reg.rpc).toHaveBeenCalledWith('app_social_connection_disconnect', { p_id: 'login-row' });
    expect(reg.rpc.mock.calls.map(([name]) => name)).not.toContain('app_social_connection_refresh_release');
  });

  it('keeps the old needs_reconnect marking when the Google revocation cannot be saved', async () => {
    const reg = registry(googleRows(PAST), { 'login-row': bundle('g-access-1', 'g-refresh-1') }, { failDisconnect: true });
    const refused = vi.fn(async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
    await expect(refreshPlatformConnection(reg.client, 'login-row', { fetch: refused, env, capability })).rejects.toMatchObject({ code: 'needs_reconnect' });
    expect(reg.rows['login-row']).toMatchObject({ health: 'needs_reconnect', health_detail: HEALTH_DETAIL_CONSENT_EXPIRED });
  });

  it('keeps a Google sign-in and its key on a temporary failure (no revocation)', async () => {
    const reg = registry(googleRows(PAST), { 'login-row': bundle('g-access-1', 'g-refresh-1') });
    const down = vi.fn(async () => Response.json({ error: 'server_error' }, { status: 503 }));
    await expect(refreshPlatformConnection(reg.client, 'login-row', { fetch: down, env, capability })).rejects.toMatchObject({ code: 'unavailable' });
    expect(reg.rows['login-row'].health).toBe('connected');
    expect(reg.stored['login-row']).toBeDefined();
    expect(reg.rpc.mock.calls.map(([name]) => name)).not.toContain('app_social_connection_disconnect');
  });

  it("the daily check's margin renews a Google sign-in that still has most of its hour left (E9 timer)", async () => {
    const inFiftyMinutes = new Date(Date.now() + 50 * 60_000).toISOString();
    const reg = registry(googleRows(inFiftyMinutes), { 'login-row': bundle('g-access-1', 'g-refresh-1') });
    const renewed = vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => Response.json({ access_token: 'g-access-2', expires_in: 3599, scope: 'https://www.googleapis.com/auth/adwords', token_type: 'Bearer' }));
    await expect(refreshPlatformConnection(reg.client, 'login-row', { fetch: renewed, env, capability })).resolves.toMatchObject({ token: 'g-access-1', refreshed: false });
    expect(renewed).not.toHaveBeenCalled();
    await expect(refreshPlatformConnection(reg.client, 'login-row', { fetch: renewed, env, capability, marginSeconds: GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS }))
      .resolves.toMatchObject({ token: 'g-access-2', refreshed: true });
    expect(renewed).toHaveBeenCalledTimes(1);
    expect(reg.rows['login-row'].health).toBe('connected');
    expect(JSON.parse(reg.stored['login-row']!)).toMatchObject({ access_token: 'g-access-2', refresh_token: 'g-refresh-1' });
  });

  it("the daily check's margin finds a removed Google grant early: key deleted, sign-in and customers revoked (E9 timer)", async () => {
    const inFiftyMinutes = new Date(Date.now() + 50 * 60_000).toISOString();
    const reg = registry(googleRows(inFiftyMinutes), { 'login-row': bundle('g-access-1', 'g-refresh-1') });
    const refused = vi.fn(async () => Response.json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, { status: 400 }));
    await expect(refreshPlatformConnection(reg.client, 'login-row', { fetch: refused, env, capability, marginSeconds: GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS }))
      .rejects.toMatchObject({ code: 'needs_reconnect' });
    expect(reg.stored['login-row']).toBeUndefined();
    expect(reg.rows['login-row']).toMatchObject({ health: 'revoked', revoked_at: 'now' });
    expect(reg.rows['customer-row']).toMatchObject({ health: 'revoked', revoked_at: 'now' });
  });

  it("renews a Google customer's token on its login row, once per grant", async () => {
    const reg = registry(googleRows(PAST), { 'login-row': bundle('g-access-1', 'g-refresh-1') }, { tables: {
      app_google_ads_campaign_account: { choice: { id: true, connection_id: 'customer-row' } },
      app_google_ads_customer_details: { details: { connection_id: 'customer-row', descriptive_name: 'Synthetic client', manager: false, currency: 'SAR', readable: true } },
    } });
    const fetchFake = vi.fn(async () => Response.json({ access_token: 'g-access-2', expires_in: 3600, scope: 'https://www.googleapis.com/auth/adwords openid' }));
    await expect(freshConnectionToken(reg.client, 'customer-row', { fetch: fetchFake, env, capability })).resolves.toBe('g-access-2');
    expect(fetchFake).toHaveBeenCalledOnce();
    expect(JSON.parse(reg.stored['login-row']!)).toEqual({ v: 1, access_token: 'g-access-2', refresh_token: 'g-refresh-1' });
    expect(reg.stored['customer-row']).toBeUndefined();
    expect(reg.rpc.mock.calls.filter(([name]) => name === 'app_social_connection_refresh_begin').every(([, args]) => args.p_id === 'login-row')).toBe(true);
  });
});

describe('adapters take the fresh-token step (B13 finding 1)', () => {
  const asConnection = (row: Record<string, unknown>): Connection => ({
    display_name: 'Account', scopes: [], health_detail: null, connected_by: null, last_checked_at: null,
    created_at: PAST, updated_at: PAST, ...row,
  } as unknown as Connection);

  async function switchedOn<T>(platform: 'x' | 'google_ads' | 'tiktok', run: () => Promise<T>): Promise<T> {
    const originalCapability = structuredClone(socialConnectCapability);
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms[platform].enabled = true;
    try { return await run(); } finally {
      Object.assign(socialConnectCapability, structuredClone(originalCapability));
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  }

  it('renews the expired TikTok grant with the documented form and stores the returned rotation and expiry', async () => {
    const reg = registry({ [TIKTOK_ID]: tiktokRow(PAST) }, { [TIKTOK_ID]: bundle('tt-old', 'tt-prior') });
    const fetch = tiktokRenewed();
    await expect(refreshPlatformConnection(reg.client, TIKTOK_ID, { fetch, env, capability, now }))
      .resolves.toEqual({ token: 'tt-new', refreshed: true, expiresAt: new Date(now + 7_200_000).toISOString() });
    expect(fetch.mock.calls[0]?.[0]).toBe('https://open.tiktokapis.com/v2/oauth/token/');
    expect(Object.fromEntries(new URLSearchParams(fetch.mock.calls[0]?.[1]?.body as string))).toEqual({
      client_key: 'tik-test-key', client_secret: 'tik-test-secret', grant_type: 'refresh_token', refresh_token: 'tt-prior',
    });
    expect(JSON.parse(reg.stored[TIKTOK_ID]!)).toEqual({
      v: 1, access_token: 'tt-new', refresh_token: 'tt-rotated', refresh_expires_at: new Date(now + 600_000).toISOString(),
    });
  });

  it('preserves a narrowed TikTok grant but refuses it for publishing', async () => {
    const reg = registry({ [TIKTOK_ID]: tiktokRow(PAST) }, { [TIKTOK_ID]: bundle('tt-old', 'tt-prior') });
    await switchedOn('tiktok', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(tiktokRenewed('user.info.basic'));
      await expect(registryOrganicAccount('tiktok')({ db: reg.client, destination: { connection_id: TIKTOK_ID } } as never))
        .rejects.toThrow(/required publishing scopes/);
    });
    expect(reg.rows[TIKTOK_ID]?.scopes).toEqual(['user.info.basic']);
    expect(JSON.parse(reg.stored[TIKTOK_ID]!).refresh_token).toBe('tt-rotated');
  });

  it('rejects a renewed token for a different TikTok profile before replacing the stored secret', async () => {
    const prior = bundle('tt-old', 'tt-prior');
    const reg = registry({ [TIKTOK_ID]: tiktokRow(PAST) }, { [TIKTOK_ID]: prior });
    await expect(refreshPlatformConnection(reg.client, TIKTOK_ID, { fetch: tiktokRenewed(undefined, 'unexpected-creator'), env, capability }))
      .rejects.toMatchObject({ code: 'needs_reconnect' });
    expect(reg.stored[TIKTOK_ID]).toBe(prior);
    expect(reg.rows[TIKTOK_ID]?.health).toBe('needs_reconnect');
  });

  it('an X profile with a past expiry and a refresh token shows Connected and the adapter gets a renewed token', async () => {
    const reg = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') });
    expect(connectionStatus([asConnection(reg.rows[X_ID]!)])).toBe('connected');
    await switchedOn('x', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(xRenewed());
      const resolved = await registryOrganicAccount('x')({ db: reg.client, destination: { connection_id: X_ID } } as never);
      expect(resolved).toEqual({ externalId: '2244994945', token: 'x-access-2' });
    });
  });

  it('a Google customer under a login with a past expiry shows Connected and the adapter gets the renewed login token', async () => {
    const reg = registry(googleRows(PAST), { 'login-row': bundle('g-access-1', 'g-refresh-1') }, { tables: {
      app_google_ads_campaign_account: { choice: { id: true, connection_id: 'customer-row' } },
      app_google_ads_customer_details: { details: { connection_id: 'customer-row', descriptive_name: 'Synthetic client', manager: false, currency: 'SAR', readable: true } },
    } });
    expect(connectionStatus(Object.values(reg.rows).map(asConnection))).toBe('connected');
    await switchedOn('google_ads', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ access_token: 'g-access-2', expires_in: 3600 }));
      await expect(registryGoogleAccount('1234567890', { db: reg.client } as never)).resolves.toEqual({
        externalId: '1234567890', token: 'g-access-2', mode: 'client_owned',
      });
      // The login's consent is gone: the customer needs reconnection and no token is returned.
      reg.rows['login-row']!.token_expires_at = PAST;
      fetchSpy.mockImplementation(async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
      await expect(registryGoogleAccount('1234567890', { db: reg.client } as never)).rejects.toThrow(/needs reconnection/);
      // Google refused: the stored key is deleted and the sign-in revoked (E9), so the 30-day purge removes the rest.
      expect(reg.rows['login-row']!.health).toBe('revoked');
      expect(reg.stored['login-row']).toBeUndefined();
    });
  });

  it('says a temporary failure will be retried, not that the account needs reconnecting (N3)', async () => {
    const google = registry(googleRows(PAST), { 'login-row': bundle('g-access-1', 'g-refresh-1') }, { tables: {
      app_google_ads_campaign_account: { choice: { id: true, connection_id: 'customer-row' } },
      app_google_ads_customer_details: { details: { connection_id: 'customer-row', descriptive_name: 'Synthetic client', manager: false, currency: 'SAR', readable: true } },
    } });
    await switchedOn('google_ads', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ error: 'server_error' }, { status: 503 }));
      await expect(registryGoogleAccount('1234567890', { db: google.client } as never)).rejects.toThrow('Google could not be reached; this will be retried.');
      expect(google.rows['login-row']!.health).toBe('connected');
    });
    const x = registry({ [X_ID]: xRow(PAST) }, { [X_ID]: bundle('x-access-1', 'x-refresh-1') });
    await switchedOn('x', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new TypeError('network'); });
      await expect(registryOrganicAccount('x')({ db: x.client, destination: { connection_id: X_ID } } as never)).rejects.toThrow('X could not be reached; this will be retried.');
      expect(x.rows[X_ID]!.health).toBe('connected');
    });
  });
});
