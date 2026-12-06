import { afterEach, describe, expect, it, vi } from 'vitest';
import { adPlatformEnabled } from './adPlatforms';
import {
  connectRedirectUri,
  GOOGLE_ADS_ACCOUNT_PATH,
  GOOGLE_SIGNIN_CHECK_PATH,
  metaAdAccountPickerEnabled,
  permitsConnectAccountDiscovery,
  permitsConnectTokenExchange,
  socialConnectCapability,
  socialConnectPathEnabled,
  socialConnectPlatformEnabled,
  type SocialConnectCapability,
} from './socialConnect';

const capability = (connectEnabled: boolean, platformEnabled = true): SocialConnectCapability => ({
  connectEnabled,
  relayOrigin: 'https://connect.wassel.re',
  platforms: {
    meta: { enabled: platformEnabled },
    tiktok: { enabled: platformEnabled },
    snapchat: { enabled: platformEnabled },
    google_ads: { enabled: platformEnabled },
    linkedin: { enabled: platformEnabled },
    x: { enabled: platformEnabled },
  },
});

const metaTokenUrl = 'https://graph.facebook.com/v26.0/oauth/access_token?client_id=id&redirect_uri=https%3A%2F%2Fconnect.wassel.re%2Fcallback%2Fmeta&client_secret=secret&code=code';

describe('social Connect capability', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('shipped switches (TEST recordings, 2026-11-16; X Connect only, 2026-11-29)', () => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    expect(socialConnectCapability.connectEnabled).toBe(true);
    expect(socialConnectCapability.metaAdAccountPickerEnabled).toBe(true);
    for (const platform of ['meta', 'google_ads', 'tiktok', 'x'] as const) {
      expect(socialConnectCapability.platforms[platform].enabled).toBe(true);
    }
    for (const platform of ['snapchat', 'linkedin'] as const) {
      expect(socialConnectCapability.platforms[platform].enabled).toBe(false);
    }
    for (const path of [
      '/api/connect/start',
      '/api/connect/callback',
      '/api/connect/disconnect',
      '/api/connect/ad-accounts',
      '/api/connect/google-ads-account',
      '/api/connect/google-signin-check',
    ]) {
      expect(socialConnectPathEnabled(path)).toBe(true);
    }
    expect(socialConnectPathEnabled('/api/connect/erase')).toBe(false);
  });

  it('shipped X switch opens Connect egress only, never X posting or X Ads (2026-11-29)', () => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    expect(permitsConnectTokenExchange(new URL('https://api.x.com/2/oauth2/token'), 'POST')).toBe(true);
    expect(permitsConnectAccountDiscovery(new URL('https://api.x.com/2/users/me'), 'GET')).toBe(true);
    expect(permitsConnectAccountDiscovery(new URL('https://api.x.com/2/tweets'), 'POST')).toBe(false);
    const env = { APP_X_ENABLED: 'true' };
    expect(adPlatformEnabled('x', 'organic', env)).toBe(false);
    expect(adPlatformEnabled('x', 'ads', env)).toBe(false);
  });

  it('opens only the reviewed Connect paths while the capability is on', () => {
    expect(socialConnectPathEnabled('/api/connect/start', capability(true))).toBe(true);
    expect(socialConnectPathEnabled('/api/connect/callback', capability(true))).toBe(true);
    expect(socialConnectPathEnabled('/api/connect/disconnect', capability(true))).toBe(true);
    expect(socialConnectPathEnabled('/api/connect/other', capability(true))).toBe(false);
    expect(socialConnectPathEnabled('/api/connect/start', capability(false))).toBe(false);
    expect(socialConnectPathEnabled('/api/connect/callback', capability(false))).toBe(false);
    expect(socialConnectPathEnabled('/api/connect/disconnect', capability(false))).toBe(false);
  });

  it('opens the daily Google sign-in check only with Connect and Google Connect on (board E9)', () => {
    expect(GOOGLE_SIGNIN_CHECK_PATH).toBe('/api/connect/google-signin-check');
    expect(socialConnectPathEnabled(GOOGLE_SIGNIN_CHECK_PATH, capability(true))).toBe(true);
    expect(socialConnectPathEnabled(GOOGLE_SIGNIN_CHECK_PATH, capability(true, false))).toBe(false);
    expect(socialConnectPathEnabled(GOOGLE_SIGNIN_CHECK_PATH, capability(false))).toBe(false);
  });

  it('opens the Meta ad-account picker only with Connect, Meta and its own switch on', () => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    const path = '/api/connect/ad-accounts';
    expect(socialConnectPathEnabled(path, capability(true))).toBe(false);
    expect(metaAdAccountPickerEnabled(capability(true))).toBe(false);
    expect(socialConnectPathEnabled(path, { ...capability(true), metaAdAccountPickerEnabled: true })).toBe(true);
    expect(socialConnectPathEnabled(path, { ...capability(true, false), metaAdAccountPickerEnabled: true })).toBe(false);
    expect(socialConnectPathEnabled(path, { ...capability(false), metaAdAccountPickerEnabled: true })).toBe(false);
    expect(metaAdAccountPickerEnabled({ ...capability(true), metaAdAccountPickerEnabled: false })).toBe(false);
  });

  it('requires the server Connect env for picker routing, but remains config-only without a server process', () => {
    const on = { ...capability(true), metaAdAccountPickerEnabled: true };
    expect(metaAdAccountPickerEnabled(on, {})).toBe(false);
    expect(metaAdAccountPickerEnabled(on, { APP_CONNECT_ENABLED: 'false' })).toBe(false);
    expect(metaAdAccountPickerEnabled(on, { APP_CONNECT_ENABLED: 'true' })).toBe(true);
    vi.stubGlobal('process', undefined);
    expect(metaAdAccountPickerEnabled(on)).toBe(true);
    expect(metaAdAccountPickerEnabled({ ...on, metaAdAccountPickerEnabled: false })).toBe(false);
  });

  it('requires both the global and platform switches', () => {
    expect(socialConnectPlatformEnabled('meta', capability(true))).toBe(true);
    expect(socialConnectPlatformEnabled('meta', capability(true, false))).toBe(false);
    expect(socialConnectPlatformEnabled('meta', capability(false))).toBe(false);
  });

  it('builds only an HTTPS relay callback with no path, credentials or port', () => {
    expect(connectRedirectUri('meta', capability(true))).toBe('https://connect.wassel.re/callback/meta');
    for (const relayOrigin of ['http://connect.wassel.re', 'https://user@connect.wassel.re', 'https://connect.wassel.re:444', 'https://connect.wassel.re/path']) {
      expect(() => connectRedirectUri('meta', { ...capability(true), relayOrigin })).toThrow('Invalid Connect relay origin');
    }
  });

  it('allows only the documented token exchange while both switches and the env flag are on', () => {
    const url = new URL('https://open.tiktokapis.com/v2/oauth/token/');
    expect(permitsConnectTokenExchange(url, 'POST', true, capability(true))).toBe(true);
    expect(permitsConnectTokenExchange(url, 'POST', false, capability(true))).toBe(false);
    expect(permitsConnectTokenExchange(url, 'POST', true, capability(false))).toBe(false);
    expect(permitsConnectTokenExchange(url, 'POST', true, capability(true, false))).toBe(false);
    expect(permitsConnectTokenExchange(url, 'GET', true, capability(true))).toBe(false);
  });

  it("permits Meta's documented GET exchange with exactly its documented query fields", () => {
    expect(permitsConnectTokenExchange(new URL(metaTokenUrl), 'GET', true, capability(true))).toBe(true);
    expect(permitsConnectTokenExchange(new URL(metaTokenUrl), 'POST', true, capability(true))).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://graph.facebook.com/v26.0/oauth/access_token'), 'GET', true, capability(true))).toBe(false);
    expect(permitsConnectTokenExchange(new URL(`${metaTokenUrl}&extra=1`), 'GET', true, capability(true))).toBe(false);
  });

  it('refuses other hosts, paths, queries, credentials and fragments', () => {
    const on = capability(true);
    expect(permitsConnectTokenExchange(new URL('https://example.test/v2/oauth/token/'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://open.tiktokapis.com/v2/oauth/token'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://open.tiktokapis.com/v2/oauth/token/?code=code'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://u:p@open.tiktokapis.com/v2/oauth/token/'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://open.tiktokapis.com/v2/oauth/token/#fragment'), 'POST', true, on)).toBe(false);
  });

  it('permits exactly the Google and X token endpoints only while their Connect switches are on', () => {
    const on = capability(true);
    for (const url of ['https://oauth2.googleapis.com/token', 'https://api.x.com/2/oauth2/token']) {
      expect(permitsConnectTokenExchange(new URL(url), 'POST', true, on)).toBe(true);
      expect(permitsConnectTokenExchange(new URL(`${url}?code=code`), 'POST', true, on)).toBe(false);
      expect(permitsConnectTokenExchange(new URL(url), 'GET', true, on)).toBe(false);
      expect(permitsConnectTokenExchange(new URL(url), 'POST', false, on)).toBe(false);
      expect(permitsConnectTokenExchange(new URL(url), 'POST', true, capability(false))).toBe(false);
      expect(permitsConnectTokenExchange(new URL(url), 'POST', true, capability(true, false))).toBe(false);
    }
    expect(permitsConnectTokenExchange(new URL('https://www.googleapis.com/oauth2/v3/token'), 'POST', true, on)).toBe(false);
    expect(permitsConnectTokenExchange(new URL('https://example.test/token'), 'POST', true, on)).toBe(false);
  });

  it('permits exactly the two discovery GETs, with no query, credentials or fragment', () => {
    const on = capability(true);
    for (const url of ['https://api.x.com/2/users/me', 'https://googleads.googleapis.com/v26/customers:listAccessibleCustomers']) {
      expect(permitsConnectAccountDiscovery(new URL(url), 'GET', true, on)).toBe(true);
      expect(permitsConnectAccountDiscovery(new URL(url), 'POST', true, on)).toBe(false);
      expect(permitsConnectAccountDiscovery(new URL(`${url}?user=id`), 'GET', true, on)).toBe(false);
      expect(permitsConnectAccountDiscovery(new URL(`${url}#fragment`), 'GET', true, on)).toBe(false);
      expect(permitsConnectAccountDiscovery(new URL(url), 'GET', false, on)).toBe(false);
      expect(permitsConnectAccountDiscovery(new URL(url), 'GET', true, capability(false))).toBe(false);
      expect(permitsConnectAccountDiscovery(new URL(url), 'GET', true, capability(true, false))).toBe(false);
    }
    for (const url of [
      'https://api.x.com/2/users/2244994945',
      'https://api.x.com/2/tweets',
      'https://googleads.googleapis.com/v25/customers:listAccessibleCustomers',
      'https://googleads.googleapis.com/v26/customers/1234567890',
      'https://u:p@api.x.com/2/users/me',
      'https://example.test/2/users/me',
    ]) expect(permitsConnectAccountDiscovery(new URL(url), 'GET', true, on)).toBe(false);
  });

  it('permits exactly TikTok\'s identity GET and its one fields query while TikTok is on', () => {
    const url = 'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url';
    const on = capability(true);
    expect(permitsConnectAccountDiscovery(new URL(url), 'GET', true, on)).toBe(true);
    for (const candidate of [
      'https://open.tiktokapis.com/v2/user/info?fields=open_id,display_name,avatar_url',
      'https://open.tiktokapis.com/v2/video/query/?fields=open_id,display_name,avatar_url',
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,avatar_url,display_name',
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url&extra=1',
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url&fields=open_id',
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',
      'https://open.tiktokapis.com/v2/user/info/',
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url#fragment',
      'https://u:p@open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url',
      'https://example.test/v2/user/info/?fields=open_id,display_name,avatar_url',
    ]) expect(permitsConnectAccountDiscovery(new URL(candidate), 'GET', true, on)).toBe(false);
    expect(permitsConnectAccountDiscovery(new URL(url), 'POST', true, on)).toBe(false);
    expect(permitsConnectAccountDiscovery(new URL(url), 'GET', false, on)).toBe(false);
    expect(permitsConnectAccountDiscovery(new URL(url), 'GET', true, capability(false))).toBe(false);
    expect(permitsConnectAccountDiscovery(new URL(url), 'GET', true, capability(true, false))).toBe(false);
  });

  it('permits the Google customer-details search as a POST on one numeric customer only', () => {
    const on = capability(true);
    const search = 'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search';
    expect(permitsConnectAccountDiscovery(new URL(search), 'POST', true, on)).toBe(true);
    expect(permitsConnectAccountDiscovery(new URL(search), 'GET', true, on)).toBe(false);
    expect(permitsConnectAccountDiscovery(new URL(`${search}?alt=json`), 'POST', true, on)).toBe(false);
    expect(permitsConnectAccountDiscovery(new URL(search), 'POST', true, capability(false))).toBe(false);
    for (const url of [
      'https://googleads.googleapis.com/v26/customers/123-456-7890/googleAds:search',
      'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:searchStream',
      'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:mutate',
      'https://googleads.googleapis.com/v25/customers/1234567890/googleAds:search',
      'https://api.x.com/v26/customers/1234567890/googleAds:search',
    ]) expect(permitsConnectAccountDiscovery(new URL(url), 'POST', true, on)).toBe(false);
  });

  it('serves the Google Ads account choice only while Connect and Google Ads are on', () => {
    expect(socialConnectPathEnabled(GOOGLE_ADS_ACCOUNT_PATH, capability(true))).toBe(true);
    expect(socialConnectPathEnabled(GOOGLE_ADS_ACCOUNT_PATH, capability(false))).toBe(false);
    expect(socialConnectPathEnabled(GOOGLE_ADS_ACCOUNT_PATH, capability(true, false))).toBe(false);
  });
});
