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
// An id_token shaped like Google's (header.payload.signature); only `sub` is read. Fake values.
const idToken = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2ln`;
const GOOGLE_SUB = '110169484474386276334';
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
      scope: 'https://www.googleapis.com/auth/adwords openid',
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
      scope: 'openid https://www.googleapis.com/auth/adwords',
      refresh_token: '1//xEoDL4iW3cxlI7yDbSRFYNG01kVKM2C-259HOF2aQbI',
      id_token: idToken({ iss: 'https://accounts.google.com', sub: GOOGLE_SUB, aud: 'google-id' }),
    }));
    const result = await exchangePlatformCode('google_ads', 'code', stateFor('google_ads'), { fetch: fetchFake, env, capability, now });
    expect(result).toMatchObject({
      token: '1/fFAGRNJru1FTz70BzhT3Zg',
      refreshToken: '1//xEoDL4iW3cxlI7yDbSRFYNG01kVKM2C-259HOF2aQbI',
      expiresAt: new Date(now + 3920 * 1000).toISOString(),
      scopes: ['openid', 'https://www.googleapis.com/auth/adwords'],
      // One login row per Google user: the OpenID subject.
      externalId: GOOGLE_SUB,
    });
  });

  it('refuses an initial Google exchange without a usable id_token subject', async () => {
    for (const id_token of [undefined, 'not-a-jwt', idToken({ sub: '' }), idToken({ sub: 'has space' })]) {
      const fetchFake = vi.fn(async () => jsonResponse({ access_token: 'a', refresh_token: 'r', expires_in: 3600, id_token }));
      await expect(exchangePlatformCode('google_ads', 'code', stateFor('google_ads'), { fetch: fetchFake, env, capability }))
        .rejects.toMatchObject({ code: 'token_exchange_failed' });
    }
  });

  it.each(['x', 'google_ads'] as const)('reports invalid_grant for %s as grant_invalid without reflecting provider details', async platform => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      error: 'invalid_grant', error_description: 'provider detail that must not be returned',
    }, 400));
    await expect(exchangePlatformCode(platform, 'code', stateFor(platform), { fetch: fetchFake, env, capability }))
      .rejects.toMatchObject({ code: 'grant_invalid', message: 'grant_invalid' });
    await expect(refreshPlatformToken(platform, 'stored-refresh-token', { fetch: fetchFake, env, capability }))
      .rejects.toMatchObject({ code: 'grant_invalid', message: 'grant_invalid' });
    // A server failure is temporary, not a refused grant.
    const down = vi.fn(async () => jsonResponse({ error: 'server_error' }, 503));
    await expect(refreshPlatformToken(platform, 'stored-refresh-token', { fetch: down, env, capability }))
      .rejects.toMatchObject({ code: 'token_exchange_failed' });
  });

  it.each(['invalid_request', 'invalid_client', undefined])('treats a 400 with %s as a temporary or configuration failure, logged without secrets', async error => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchFake = vi.fn(async () => jsonResponse({ error, error_description: 'provider detail that must not be logged' }, 400));
    await expect(refreshPlatformToken('x', 'stored-refresh-token', { fetch: fetchFake, env, capability }))
      .rejects.toMatchObject({ code: 'token_exchange_failed' });
    const logged = warn.mock.calls.map(call => call.join(' ')).join('\n');
    expect(logged).toContain('HTTP 400');
    expect(logged).not.toMatch(/stored-refresh-token|x-secret|provider detail/);
    warn.mockRestore();
  });

  it('bounds every token request with a 15-second timeout and no redirects (RV-5)', async () => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ access_token: 'a', refresh_token: 'r', expires_in: 60 }));
    await refreshPlatformToken('x', 'stored-refresh-token', { fetch: fetchFake, env, capability });
    const init = fetchFake.mock.calls[0]![1]!;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.redirect).toBe('manual');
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

  it('refreshes Snapchat with the documented form fields and reads the documented refresh response (B14)', async () => {
    const fetchFake = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      access_token: '0.MGQCxyz123', token_type: 'Bearer', expires_in: 3600,
      refresh_token: '32eb12f037712a6b60404d6d9c170ee9ae4d5b9936c73dd03c23fffff1213cb3', scope: 'snapchat-marketing-api',
    }));
    const snapEnv = { ...env, APP_SNAPCHAT_CLIENT_ID: 'snap-id', APP_SNAPCHAT_CLIENT_SECRET: 'snap-secret' };
    const result = await refreshPlatformToken('snapchat', 'stored-snap-refresh-token', { fetch: fetchFake, env: snapEnv, capability, now });
    const [url, init] = fetchFake.mock.calls[0]!;
    expect(String(url)).toBe('https://accounts.snapchat.com/login/oauth2/access_token');
    await expectForm({ init: init! }, {
      grant_type: 'refresh_token', client_id: 'snap-id', client_secret: 'snap-secret', refresh_token: 'stored-snap-refresh-token',
    });
    expect(result).toMatchObject({ token: '0.MGQCxyz123', refreshToken: '32eb12f037712a6b60404d6d9c170ee9ae4d5b9936c73dd03c23fffff1213cb3', scopes: ['snapchat-marketing-api'] });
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

  it('lists accessible customers and reads each one\'s name, manager flag and currency without a developer token', async () => {
    const fetchFake = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('customers:listAccessibleCustomers')) return jsonResponse({ resourceNames: ['customers/1234567890', 'customers/9876543210', 'customers/5555555555'] });
      // REST JSON mapping: int64 ids are strings, fields are lowerCamelCase.
      if (url.includes('/1234567890/')) return jsonResponse({ results: [{ customer: { resourceName: 'customers/1234567890', id: '1234567890', descriptiveName: 'Riyadh Launches', manager: false, currencyCode: 'SAR' } }], fieldMask: 'customer.id,customer.descriptiveName,customer.manager,customer.currencyCode' });
      if (url.includes('/9876543210/')) return jsonResponse({ results: [{ customer: { id: '9876543210', descriptiveName: 'Agency MCC', manager: true, currencyCode: 'USD' } }] });
      return jsonResponse({ error: { code: 403, message: 'CUSTOMER_NOT_ENABLED' } }, 403);
    });
    const scopes = CONNECT_PLATFORM_DEFINITIONS.google_ads.scopes;
    await expect(discoverAccounts('google_ads', 'google-access-token', { fetch: fetchFake, env, capability })).resolves.toEqual([
      { kind: 'customer', externalId: '1234567890', displayName: 'Riyadh Launches (123-456-7890)', scopes, parent: null, google: { name: 'Riyadh Launches', manager: false, currency: 'SAR', readable: true } },
      { kind: 'customer', externalId: '9876543210', displayName: 'Agency MCC (987-654-3210)', scopes, parent: null, google: { name: 'Agency MCC', manager: true, currency: 'USD', readable: true } },
      { kind: 'customer', externalId: '5555555555', displayName: '555-555-5555', scopes, parent: null, google: { name: null, manager: false, currency: null, readable: false } },
    ]);
    const [url, init] = fetchFake.mock.calls[0]!;
    expect(String(url)).toBe('https://googleads.googleapis.com/v26/customers:listAccessibleCustomers');
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
    for (const [, call] of fetchFake.mock.calls) {
      const headers = new Headers(call?.headers);
      expect(headers.get('Authorization')).toBe('Bearer google-access-token');
      // Developer tokens were retired on 2026-09-09; no header is sent and none is configured here.
      expect(headers.has('developer-token')).toBe(false);
      expect(headers.has('login-customer-id')).toBe(false);
    }
    const search = fetchFake.mock.calls.find(([candidate]) => String(candidate).includes('/1234567890/'))!;
    expect(String(search[0])).toBe('https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search');
    expect(search[1]?.method).toBe('POST');
    expect(JSON.parse(search[1]?.body as string)).toEqual({ query: 'SELECT customer.id, customer.descriptive_name, customer.manager, customer.currency_code FROM customer' });
  });

  it('tells an empty Google list from a failed request, and names a failed X profile read', async () => {
    const partial = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      data: { id: '2244994945', username: 'DocumentedUser' }, errors: [{ detail: 'not reflected' }],
    }));
    await expect(discoverAccounts('x', 'token', { fetch: partial, env, capability }))
      .rejects.toMatchObject({ code: 'x_profile_failed', message: 'x_profile_failed' });
    await expect(discoverAccounts('x', 'token', { fetch: vi.fn(async () => jsonResponse({}, 401)), env, capability }))
      .rejects.toMatchObject({ code: 'x_profile_failed' });
    for (const body of [{ resourceNames: [] }, {}]) {
      await expect(discoverAccounts('google_ads', 'token', { fetch: vi.fn(async () => jsonResponse(body)), env, capability }))
        .rejects.toMatchObject({ code: 'no_accessible_customers' });
    }
    await expect(discoverAccounts('google_ads', 'token', { fetch: vi.fn(async () => jsonResponse({ error: { code: 401 } }, 401)), env, capability }))
      .rejects.toMatchObject({ code: 'account_discovery_failed' });
    await expect(discoverAccounts('google_ads', 'token', { fetch: vi.fn(async () => jsonResponse({ resourceNames: ['customers/12-3'] })), env, capability }))
      .rejects.toMatchObject({ code: 'account_discovery_failed' });
  });

  it('does not call discovery when its egress permit refuses the request', async () => {
    const fetchFake = vi.fn();
    await expect(discoverAccounts('x', 'token', {
      fetch: fetchFake as typeof fetch, env, capability, permit: () => false,
    })).rejects.toMatchObject({ code: 'x_profile_failed' });
    await expect(discoverAccounts('google_ads', 'token', {
      fetch: fetchFake as typeof fetch, env, capability, permit: () => false,
    })).rejects.toMatchObject({ code: 'account_discovery_failed' });
    expect(fetchFake).not.toHaveBeenCalled();
  });
});
