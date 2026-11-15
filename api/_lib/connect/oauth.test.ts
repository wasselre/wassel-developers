import { describe, expect, it, vi } from 'vitest';
import type { ConnectPlatform, SocialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import {
  buildPlatformAuthorizeUrl,
  buildPlatformTokenRequest,
  CONNECT_PLATFORM_DEFINITIONS,
  discoverAccounts,
  exchangePlatformCode,
  refreshPlatformToken,
} from './platforms';
import { deriveConnectCodeVerifier, type ConnectStatePayload } from './state';

const capability: SocialConnectCapability = {
  connectEnabled: true,
  relayOrigin: 'https://connect.wassel.re',
  platforms: {
    meta: { enabled: true }, tiktok: { enabled: true }, snapchat: { enabled: true },
    google_ads: { enabled: true }, linkedin: { enabled: true }, x: { enabled: true },
  },
};
const env = {
  APP_CONNECT_ENABLED: 'true',
  APP_CONNECT_STATE_SECRET: 'fixture-connect-state-secret-with-32-bytes',
  APP_GOOGLE_ADS_CLIENT_ID: 'google-id',
  APP_GOOGLE_ADS_CLIENT_SECRET: 'google-secret',
  APP_GOOGLE_ADS_DEVELOPER_TOKEN: 'google-developer-token',
  APP_X_CLIENT_ID: 'x-id',
  APP_X_CLIENT_SECRET: 'x-secret',
};
const baseState: ConnectStatePayload = {
  v: 1,
  origin: 'https://example.app.wassel.re',
  platform: 'x',
  nonce: 'AAAAAAAAAAAAAAAAAAAAAA',
  exp: 1_800_000_600,
  uid: '00000000-0000-4000-8000-000000000010',
};
const now = 1_800_000_000_000;
const stateFor = (platform: ConnectPlatform): ConnectStatePayload => ({ ...baseState, platform });
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

async function expectForm(request: { init: RequestInit }, fields: Record<string, string>): Promise<void> {
  expect(Object.fromEntries(new URLSearchParams(request.init.body as string))).toEqual(fields);
}

describe('Google Ads and X OAuth contracts', () => {
  it('builds the Google offline PKCE authorize URL and confidential X authorize URL', async () => {
    const google = new URL(await buildPlatformAuthorizeUrl('google_ads', 'signed-state', 'challenge', env, capability));
    expect(google.origin + google.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(google.searchParams)).toEqual({
      client_id: 'google-id',
      redirect_uri: 'https://connect.wassel.re/callback/google_ads',
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/adwords',
      state: 'signed-state',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
    });
    const x = new URL(await buildPlatformAuthorizeUrl('x', 'signed-state', 'challenge', env, capability));
    expect(x.origin + x.pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(x.searchParams.get('scope')).toBe('tweet.read tweet.write users.read media.write offline.access');
    expect(x.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it('uses Basic auth and exactly the documented X confidential exchange form', async () => {
    const request = await buildPlatformTokenRequest('x', 'documented-code', stateFor('x'), env, capability);
    expect(request.url).toBe('https://api.x.com/2/oauth2/token');
    expect(new Headers(request.init.headers).get('Authorization')).toBe(`Basic ${btoa('x-id:x-secret')}`);
    await expectForm(request, {
      code: 'documented-code',
      grant_type: 'authorization_code',
      redirect_uri: 'https://connect.wassel.re/callback/x',
      code_verifier: await deriveConnectCodeVerifier(env.APP_CONNECT_STATE_SECRET, baseState.nonce),
    });
  });

  it('uses exactly the documented Google exchange form with the same PKCE verifier', async () => {
    const request = await buildPlatformTokenRequest('google_ads', 'documented-code', stateFor('google_ads'), env, capability);
    expect(request.url).toBe('https://oauth2.googleapis.com/token');
    expect(new Headers(request.init.headers).has('Authorization')).toBe(false);
    await expectForm(request, {
      client_id: 'google-id',
      client_secret: 'google-secret',
      code: 'documented-code',
      code_verifier: await deriveConnectCodeVerifier(env.APP_CONNECT_STATE_SECRET, baseState.nonce),
      grant_type: 'authorization_code',
      redirect_uri: 'https://connect.wassel.re/callback/google_ads',
    });
  });

  it('parses X token fields through fake fetch with the real egress permit', async () => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      access_token: 'documented-x-access-token',
      refresh_token: 'documented-x-refresh-token',
      expires_in: 7200,
      token_type: 'bearer',
      scope: 'tweet.read tweet.write users.read media.write offline.access',
    }));
    const result = await exchangePlatformCode('x', 'code', stateFor('x'), { fetch: fetchFake, env, capability, now });
    expect(fetchFake).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      token: 'documented-x-access-token',
      refreshToken: 'documented-x-refresh-token',
      expiresAt: new Date(now + 7200 * 1000).toISOString(),
      scopes: ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'],
    });
  });

  it("parses Google's documented token example through fake fetch", async () => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      access_token: '1/fFAGRNJru1FTz70BzhT3Zg',
      expires_in: 3920,
      token_type: 'Bearer',
      scope: 'https://www.googleapis.com/auth/adwords',
      refresh_token: '1//xEoDL4iW3cxlI7yDbSRFYNG01kVKM2C-259HOF2aQbI',
    }));
    const result = await exchangePlatformCode('google_ads', 'code', stateFor('google_ads'), { fetch: fetchFake, env, capability, now });
    expect(result).toMatchObject({
      token: '1/fFAGRNJru1FTz70BzhT3Zg',
      refreshToken: '1//xEoDL4iW3cxlI7yDbSRFYNG01kVKM2C-259HOF2aQbI',
      expiresAt: new Date(now + 3920 * 1000).toISOString(),
      scopes: ['https://www.googleapis.com/auth/adwords'],
    });
  });

  it.each(['x', 'google_ads'] as const)('collapses invalid_grant for %s without reflecting provider details', async platform => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      error: 'invalid_grant', error_description: 'provider detail that must not be returned',
    }, 400));
    await expect(exchangePlatformCode(platform, 'code', stateFor(platform), { fetch: fetchFake, env, capability }))
      .rejects.toMatchObject({ code: 'token_exchange_failed', message: 'token_exchange_failed' });
    await expect(refreshPlatformToken(platform, 'stored-refresh-token', { fetch: fetchFake, env, capability }))
      .rejects.toMatchObject({ code: 'token_exchange_failed', message: 'token_exchange_failed' });
  });

  it.each(['x', 'google_ads'] as const)('refuses an initial %s response without a refresh token', async platform => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      access_token: 'short-lived-access-token', expires_in: 3600, token_type: 'Bearer',
    }));
    await expect(exchangePlatformCode(platform, 'code', stateFor(platform), { fetch: fetchFake, env, capability }))
      .rejects.toMatchObject({ code: 'token_exchange_failed' });
  });

  it('refreshes X with Basic auth and adopts a rotated refresh token', async () => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      access_token: 'rotated-x-access-token', refresh_token: 'rotated-x-refresh-token', expires_in: 7200,
      token_type: 'bearer', scope: 'tweet.read tweet.write users.read media.write offline.access',
    }));
    const result = await refreshPlatformToken('x', 'stored-x-refresh-token', { fetch: fetchFake, env, capability, now });
    const [url, init] = fetchFake.mock.calls[0]!;
    expect(String(url)).toBe('https://api.x.com/2/oauth2/token');
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Basic ${btoa('x-id:x-secret')}`);
    await expectForm({ init: init! }, { grant_type: 'refresh_token', refresh_token: 'stored-x-refresh-token' });
    expect(result.refreshToken).toBe('rotated-x-refresh-token');
  });

  it('refreshes Google with client credentials and retains an omitted refresh token', async () => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      access_token: 'renewed-google-access-token', expires_in: 3600,
      scope: 'https://www.googleapis.com/auth/adwords', token_type: 'Bearer',
    }));
    const result = await refreshPlatformToken('google_ads', 'stored-google-refresh-token', { fetch: fetchFake, env, capability, now });
    const [url, init] = fetchFake.mock.calls[0]!;
    expect(String(url)).toBe('https://oauth2.googleapis.com/token');
    await expectForm({ init: init! }, {
      client_id: 'google-id', client_secret: 'google-secret',
      refresh_token: 'stored-google-refresh-token', grant_type: 'refresh_token',
    });
    expect(result.refreshToken).toBe('stored-google-refresh-token');
    expect(result.expiresAt).toBe(new Date(now + 3600 * 1000).toISOString());
  });

  it('reads the documented X user identity response with only a Bearer GET', async () => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      data: { id: '2244994945', name: 'Documented name', username: 'DocumentedUser' },
    }));
    await expect(discoverAccounts('x', 'x-access-token', { fetch: fetchFake, env, capability })).resolves.toEqual([{
      kind: 'profile', externalId: '2244994945', displayName: '@DocumentedUser', scopes: CONNECT_PLATFORM_DEFINITIONS.x.scopes, parent: null,
    }]);
    const [url, init] = fetchFake.mock.calls[0]!;
    expect(String(url)).toBe('https://api.x.com/2/users/me');
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer x-access-token');
  });

  it('reads the documented v26 accessible-customer response with the required headers', async () => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      resourceNames: ['customers/1234567890', 'customers/9876543210'],
    }));
    await expect(discoverAccounts('google_ads', 'google-access-token', { fetch: fetchFake, env, capability })).resolves.toEqual([
      { kind: 'customer', externalId: '1234567890', displayName: 'Google Ads customer 1234567890', scopes: CONNECT_PLATFORM_DEFINITIONS.google_ads.scopes, parent: null },
      { kind: 'customer', externalId: '9876543210', displayName: 'Google Ads customer 9876543210', scopes: CONNECT_PLATFORM_DEFINITIONS.google_ads.scopes, parent: null },
    ]);
    const [url, init] = fetchFake.mock.calls[0]!;
    expect(String(url)).toBe('https://googleads.googleapis.com/v26/customers:listAccessibleCustomers');
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer google-access-token');
    expect(headers.get('developer-token')).toBe('google-developer-token');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('refuses invalid identity responses and missing Google discovery configuration', async () => {
    const partial = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      data: { id: '2244994945', username: 'DocumentedUser' }, errors: [{ detail: 'not reflected' }],
    }));
    await expect(discoverAccounts('x', 'token', { fetch: partial, env, capability }))
      .rejects.toMatchObject({ code: 'account_discovery_failed', message: 'account_discovery_failed' });
    const missingDeveloperToken = vi.fn();
    await expect(discoverAccounts('google_ads', 'token', {
      fetch: missingDeveloperToken as typeof fetch,
      env: { ...env, APP_GOOGLE_ADS_DEVELOPER_TOKEN: '' }, capability,
    })).rejects.toMatchObject({ code: 'account_discovery_failed' });
    expect(missingDeveloperToken).not.toHaveBeenCalled();
    await expect(discoverAccounts('google_ads', 'token', {
      fetch: vi.fn(async () => jsonResponse({ resourceNames: [] })), env, capability,
    })).resolves.toEqual([]);
  });

  it('does not call discovery when its egress permit refuses the request', async () => {
    const fetchFake = vi.fn();
    await expect(discoverAccounts('x', 'token', {
      fetch: fetchFake as typeof fetch, env, capability, permit: () => false,
    })).rejects.toMatchObject({ code: 'account_discovery_failed' });
    expect(fetchFake).not.toHaveBeenCalled();
  });
});
