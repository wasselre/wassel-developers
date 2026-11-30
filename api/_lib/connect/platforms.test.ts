import { describe, expect, it, vi } from 'vitest';
import type { SocialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import {
  buildPlatformAuthorizeUrl,
  buildPlatformTokenRequest,
  CONNECT_PLATFORM_DEFINITIONS,
  discoverAccounts,
  exchangePlatformCode,
} from './platforms';
import type { ConnectStatePayload } from './state';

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
  APP_META_CLIENT_ID: 'meta-id', APP_META_CLIENT_SECRET: 'meta-secret', APP_META_CONFIG_ID: 'meta-config',
  APP_TIKTOK_CLIENT_ID: 'tiktok-id', APP_TIKTOK_CLIENT_SECRET: 'tiktok-secret',
  APP_SNAPCHAT_CLIENT_ID: 'snap-id', APP_SNAPCHAT_CLIENT_SECRET: 'snap-secret',
  APP_GOOGLE_ADS_CLIENT_ID: 'google-id', APP_GOOGLE_ADS_CLIENT_SECRET: 'google-secret',
  APP_LINKEDIN_CLIENT_ID: 'linkedin-id', APP_LINKEDIN_CLIENT_SECRET: 'linkedin-secret',
  APP_X_CLIENT_ID: 'x-id', APP_X_CLIENT_SECRET: 'x-secret',
};
const state: ConnectStatePayload = {
  v: 1,
  origin: 'https://example.app.wassel.re',
  platform: 'meta',
  nonce: 'AAAAAAAAAAAAAAAAAAAAAA',
  exp: 1_800_000_600,
  uid: '00000000-0000-4000-8000-000000000010',
};
const jsonResponse = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('Connect platform contracts', () => {
  it('uses Facebook Login for Business with the plan scopes carried by config_id', async () => {
    const url = new URL(await buildPlatformAuthorizeUrl('meta', 'signed-state', undefined, env, capability));
    expect(url.origin).toBe('https://www.facebook.com');
    expect(url.pathname).toBe('/v26.0/dialog/oauth');
    expect(url.searchParams.get('config_id')).toBe('meta-config');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe('https://connect.wassel.re/callback/meta');
    expect(url.searchParams.has('scope')).toBe(false);
    // The ten permissions Facebook Login for Business configuration 1761920818632709 carries.
    expect(CONNECT_PLATFORM_DEFINITIONS.meta.scopes).toEqual([
      'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_ads',
      'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights',
      'business_management', 'ads_management', 'ads_read',
    ]);
  });

  it('adds read_insights to the Meta permissions only while Facebook post results are on', async () => {
    const { socialAdapters } = await import('../../../config/runtimeBindings.js');
    const shipped = { ...socialAdapters };
    vi.stubEnv('APP_META_POST_RESULTS_ENABLED', 'true');
    vi.stubEnv('APP_META_FACEBOOK_POST_RESULTS_ENABLED', 'true');
    socialAdapters.metaPostResultsEnabled = true;
    try {
      expect(CONNECT_PLATFORM_DEFINITIONS.meta.scopes).not.toContain('read_insights');
      socialAdapters.metaFacebookPostResultsEnabled = true;
      expect(CONNECT_PLATFORM_DEFINITIONS.meta.scopes).toHaveLength(11);
      expect(CONNECT_PLATFORM_DEFINITIONS.meta.scopes.at(-1)).toBe('read_insights');
    } finally {
      Object.assign(socialAdapters, shipped);
      vi.unstubAllEnvs();
    }
  });

  it('uses TikTok Login Kit scopes and X OAuth2 PKCE', async () => {
    const tiktok = new URL(await buildPlatformAuthorizeUrl('tiktok', 'signed-state', undefined, env, capability));
    expect(tiktok.searchParams.get('client_key')).toBe('tiktok-id');
    expect(tiktok.searchParams.get('scope')).toBe('video.publish,user.info.basic');
    expect(tiktok.searchParams.get('disable_auto_auth')).toBe('1');
    const x = new URL(await buildPlatformAuthorizeUrl('x', 'signed-state', 'challenge', env, capability));
    expect(x.origin).toBe('https://x.com');
    expect(x.searchParams.get('code_challenge')).toBe('challenge');
    expect(x.searchParams.get('code_challenge_method')).toBe('S256');
    expect(x.searchParams.get('scope')).toBe('tweet.read tweet.write users.read media.write offline.access');
  });

  it('requests only the five Community Management scopes for LinkedIn', async () => {
    const url = new URL(await buildPlatformAuthorizeUrl('linkedin', 'signed-state', undefined, env, capability));
    const scopes = 'r_basicprofile rw_organization_admin r_organization_social r_organization_social_feed w_organization_social';
    expect(url.searchParams.get('scope')).toBe(scopes);
    for (const refused of ['r_organization_admin', 'rw_ads', 'r_ads_reporting', 'w_organization_social_feed', 'openid']) {
      expect(scopes.split(' ')).not.toContain(refused);
    }
  });

  it('builds Meta token exchange exactly as the documented GET', async () => {
    const request = await buildPlatformTokenRequest('meta', 'documented-code', state, env, capability);
    expect(request.init.method).toBe('GET');
    const url = new URL(request.url);
    expect(url.pathname).toBe('/v26.0/oauth/access_token');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'meta-id',
      redirect_uri: 'https://connect.wassel.re/callback/meta',
      client_secret: 'meta-secret',
      code: 'documented-code',
    });
  });

  it('parses the documented Meta token response through a fake fetch', async () => {
    const fetchFake = vi.fn(async () => jsonResponse({ access_token: 'documented-meta-token', token_type: 'bearer', expires_in: 3600 }));
    const result = await exchangePlatformCode('meta', 'code', state, {
      fetch: fetchFake, env, capability, now: 1_800_000_000_000, permit: () => true,
    });
    expect(fetchFake).toHaveBeenCalledOnce();
    expect(result.token).toBe('documented-meta-token');
    expect(result.expiresAt).toBe(new Date(1_800_000_000_000 + 3600 * 1000).toISOString());
  });

  it('posts the documented TikTok form and reads open_id and granted scopes', async () => {
    const fetchFake = vi.fn(async () => jsonResponse({
      access_token: 'documented-tiktok-token', expires_in: 7200, refresh_token: 'refresh', refresh_expires_in: 15_552_000,
      open_id: 'documented-open-id', scope: 'video.publish,user.info.basic', token_type: 'Bearer',
    }));
    const result = await exchangePlatformCode('tiktok', 'url-decoded-code', { ...state, platform: 'tiktok' }, {
      fetch: fetchFake, env, capability, permit: () => true,
    });
    const [requestUrl, init] = fetchFake.mock.calls[0] as unknown as [string, RequestInit];
    expect(requestUrl).toBe('https://open.tiktokapis.com/v2/oauth/token/');
    expect(init.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(init.body as string))).toEqual({
      client_key: 'tiktok-id', client_secret: 'tiktok-secret', code: 'url-decoded-code',
      grant_type: 'authorization_code', redirect_uri: 'https://connect.wassel.re/callback/tiktok',
    });
    expect(result.externalId).toBe('documented-open-id');
    expect(result.scopes).toEqual(['video.publish', 'user.info.basic']);
  });

  it.each([undefined, ['user.info.basic'], 'user.info.basic video.publish'])('does not infer TikTok grants from the request when scope is %j', async scope => {
    await expect(exchangePlatformCode('tiktok', 'code', { ...state, platform: 'tiktok' }, {
      env, capability, permit: () => true,
      fetch: async () => jsonResponse({ access_token: 'access', open_id: 'creator', refresh_token: 'refresh', expires_in: 7200, refresh_expires_in: 15_552_000, scope }),
    })).rejects.toMatchObject({ code: 'token_exchange_failed' });
  });

  it('reads exactly one TikTok profile and accepts only its documented ok error object', async () => {
    const fetchFake = vi.fn(async () => jsonResponse({
      data: { user: { open_id: 'documented-open_id-1', display_name: '  Documented TikTok  ', avatar_url: 'https://cdn.example/avatar' } },
      error: { code: 'ok', message: '', log_id: 'documented-log-id' },
    }));
    const accounts = await discoverAccounts('tiktok', 'tiktok-access-token', {
      fetch: fetchFake, env, capability, grantedScopes: ['video.publish', 'user.info.basic'],
    });
    expect(fetchFake).toHaveBeenCalledOnce();
    const [requestUrl, init] = fetchFake.mock.calls[0] as unknown as [URL, RequestInit];
    expect(requestUrl.toString()).toBe('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url');
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual({ Authorization: 'Bearer tiktok-access-token' });
    expect(accounts).toEqual([{
      kind: 'profile', externalId: 'documented-open_id-1', displayName: 'Documented TikTok',
      scopes: ['video.publish', 'user.info.basic'], parent: null,
    }]);
    expect(JSON.stringify(accounts)).not.toContain('avatar');
  });

  it('trims and caps TikTok display names, with a bilingual-UI fallback for an empty name', async () => {
    const longName = `  ${'ن'.repeat(240)}  `;
    const named = await discoverAccounts('tiktok', 'token', {
      fetch: vi.fn(async () => jsonResponse({ data: { user: { open_id: 'valid-open-id', display_name: longName } }, error: { code: 'ok' } })),
      env, capability,
    });
    expect(named[0]!.displayName).toBe('ن'.repeat(200));
    const unnamed = await discoverAccounts('tiktok', 'token', {
      fetch: vi.fn(async () => jsonResponse({ data: { user: { open_id: 'valid-open-id', display_name: '   ' } }, error: { code: 'ok' } })),
      env, capability,
    });
    expect(unnamed[0]!.displayName).toBe('TikTok profile');
  });

  it.each([
    ['a non-ok code', { data: { user: { open_id: 'valid-open-id' } }, error: { code: 'access_token_invalid' } }, 200],
    ['a non-2xx status', { data: { user: { open_id: 'valid-open-id' } }, error: { code: 'ok' } }, 401],
    ['a missing open_id', { data: { user: { display_name: 'No id' } }, error: { code: 'ok' } }, 200],
    ['an invalid open_id', { data: { user: { open_id: 'invalid open id!' } }, error: { code: 'ok' } }, 200],
    ['a missing error code', { data: { user: { open_id: 'valid-open-id' } } }, 200],
  ])('fails TikTok discovery with tiktok_profile_failed for %s', async (_name, body, status) => {
    const fetchFake = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
    await expect(discoverAccounts('tiktok', 'token', { fetch: fetchFake, env, capability }))
      .rejects.toMatchObject({ name: 'ConnectDiscoveryError', code: 'tiktok_profile_failed' });
    expect(fetchFake).toHaveBeenCalledOnce();
  });

  it('uses the documented Snapchat and LinkedIn response fields', async () => {
    const snapFetch = vi.fn(async () => jsonResponse({ expires_in: 3600, token_type: 'Bearer', refresh_token: 'refresh', access_token: '0.MGQCxyz123' }));
    const snap = await exchangePlatformCode('snapchat', 'code', { ...state, platform: 'snapchat' }, { fetch: snapFetch, env, capability, permit: () => true });
    expect(snap.token).toBe('0.MGQCxyz123');
    const linkedinFetch = vi.fn(async () => jsonResponse({ access_token: 'AQUvlL_DYEzvT2wz1QJiEPeLioeA', expires_in: 5184000, scope: 'r_basicprofile' }));
    const linkedin = await exchangePlatformCode('linkedin', 'code', { ...state, platform: 'linkedin' }, { fetch: linkedinFetch, env, capability, permit: () => true });
    expect(linkedin.scopes).toEqual(['r_basicprofile']);
  });

  it('has no remaining Google or X authorize/exchange spec gaps', () => {
    for (const platform of ['google_ads', 'x'] as const) {
      expect(CONNECT_PLATFORM_DEFINITIONS[platform].authorizeSpecGap).toBeUndefined();
      expect(CONNECT_PLATFORM_DEFINITIONS[platform].exchangeSpecGap).toBeUndefined();
    }
  });

  it('does not call fetch when the egress permit refuses the exchange', async () => {
    const fetchFake = vi.fn();
    await expect(exchangePlatformCode('meta', 'code', state, { fetch: fetchFake as typeof fetch, env, capability, permit: () => false })).rejects.toMatchObject({ code: 'egress_refused' });
    expect(fetchFake).not.toHaveBeenCalled();
  });
});

describe('Connect platform modules', () => {
  it('classifies every requested scope, so no login falls back to needing both by accident', async () => {
    const { CONNECT_PLATFORM_DEFINITIONS, CONNECT_SCOPE_MODULES } = await import('./platforms');
    for (const definition of Object.values(CONNECT_PLATFORM_DEFINITIONS)) {
      for (const scope of definition.scopes) expect(CONNECT_SCOPE_MODULES[scope], scope).toBeDefined();
    }
  });

  it('needs paid_ads for ad scopes and social_publishing for organic scopes', async () => {
    const { connectModulesFor } = await import('./platforms');
    expect(connectModulesFor('google_ads')).toEqual(['paid_ads']);
    expect(connectModulesFor('tiktok')).toEqual(['social_publishing']);
    expect(connectModulesFor('x')).toEqual(['social_publishing']);
    expect(connectModulesFor('meta')).toEqual(['social_publishing', 'paid_ads']);
    expect(connectModulesFor('linkedin')).toEqual(['social_publishing']);
    expect(connectModulesFor('snapchat')).toEqual(['social_publishing', 'paid_ads']);
  });
});
