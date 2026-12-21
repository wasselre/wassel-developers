import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaAds, socialAdapters } from '../../../../config/runtimeBindings';
import { socialConnectCapability } from '../../../../src/lib/isolation/socialConnect';
import {
  discoverMetaAccounts,
  META_REQUIRED_SCOPES,
  MetaDiscoveryError,
  metaRequiredScopes,
  missingMetaScopes,
  permitsMetaDiscovery,
  requestPartnerAccess,
} from './meta';

let originalCapability: typeof socialConnectCapability;
// The shipped adapter switches; tests that flip them are put back after each test.
const shippedAdapters = { ...socialAdapters };
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

// What Facebook Login for Business configuration 1761920818632709 grants today (no read_insights).
const LOGIN_CONFIGURATION_SCOPES = [
  'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_ads',
  'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights',
  'business_management', 'ads_management', 'ads_read',
];
const pageId = '134895793791914';
const instagramId = '17841405822304914';
const page = {
  access_token: 'page_access_token', category: 'Internet Company', name: 'Documented Page', id: pageId,
  tasks: ['ANALYZE', 'ADVERTISE', 'MODERATE', 'CREATE_CONTENT'],
};

function fakeDiscovery(linked = true, username: unknown = 'documented.page') {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname === `/${metaAds.graphVersion}/me/accounts`) {
      return Response.json({ data: [page] });
    }
    if (url.pathname === `/${metaAds.graphVersion}/${pageId}` && url.searchParams.get('fields') === 'instagram_business_account{id,username}') {
      const account = username === null ? { id: instagramId } : { id: instagramId, username };
      return Response.json(linked ? { instagram_business_account: account, id: pageId } : { id: pageId });
    }
    throw new Error('Unexpected fake Graph path');
  });
  return fetcher as typeof fetch;
}

beforeEach(() => {
  vi.stubEnv('APP_CONNECT_ENABLED', 'true');
  socialConnectCapability.connectEnabled = true;
  socialConnectCapability.platforms.meta.enabled = true;
});

afterEach(() => {
  vi.unstubAllEnvs();
  Object.assign(socialConnectCapability, structuredClone(originalCapability));
  Object.assign(socialAdapters, shippedAdapters);
});

describe('Meta account discovery', () => {
  it('registers the documented Page and linked Instagram account with the Page token', async () => {
    const fetcher = fakeDiscovery();
    const accounts = await discoverMetaAccounts('user-token', { fetch: fetcher, grantedScopes: [...META_REQUIRED_SCOPES], expiresAt: null });
    expect(accounts).toEqual([
      expect.objectContaining({ kind: 'page', externalId: pageId, token: 'page_access_token', health: 'connected', parent: null }),
      expect.objectContaining({ kind: 'ig_account', externalId: instagramId, displayName: 'documented.page', token: 'page_access_token', health: 'connected', parent: pageId }),
    ]);
    expect(vi.mocked(fetcher)).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(fetcher).mock.calls) {
      expect(call[1]).toMatchObject({ method: 'GET', redirect: 'manual', headers: { Authorization: 'Bearer user-token' } });
    }
  });

  it('names the Instagram account by its number when Meta gives no usable username', async () => {
    // null: Meta sends no username at all.
    for (const username of [null, '','has space', 'a'.repeat(31), 42]) {
      const accounts = await discoverMetaAccounts('user-token', { fetch: fakeDiscovery(true, username) });
      expect(accounts[1]).toMatchObject({ kind: 'ig_account', externalId: instagramId, displayName: `Instagram business account ${instagramId}` });
    }
  });

  it('keeps a Page without Instagram connected and gives a plain linking hint', async () => {
    const accounts = await discoverMetaAccounts('user-token', { fetch: fakeDiscovery(false) });
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ kind: 'page', health: 'connected' });
    expect(accounts[0]!.healthDetail).toContain('Instagram not linked');
    expect(accounts[0]!.healthDetail).toContain('Business or Creator');
  });

  it('names refused and partially granted scopes and marks the accounts for reconnect', async () => {
    const granted = ['pages_show_list', 'instagram_basic'];
    const accounts = await discoverMetaAccounts('user-token', { fetch: fakeDiscovery(), grantedScopes: granted });
    expect(accounts).toHaveLength(2);
    for (const account of accounts) {
      expect(account.health).toBe('needs_reconnect');
      expect(account.healthDetail).toContain('instagram_content_publish');
      expect(account.healthDetail).toContain('pages_manage_posts');
    }
    expect(missingMetaScopes(granted)).not.toContain('pages_show_list');
  });

  it('requires instagram_manage_insights for health only while Meta post results are enabled', async () => {
    const { socialAdapters } = await import('../../../../config/runtimeBindings.js');
    socialAdapters.metaPostResultsEnabled = true;
    try {
      for (const enabled of [false, true]) {
        const env = { APP_CONNECT_ENABLED: 'true', APP_META_POST_RESULTS_ENABLED: String(enabled) };
        const granted = META_REQUIRED_SCOPES.filter(item => item !== 'instagram_manage_insights');
        const accounts = await discoverMetaAccounts('user-token', { fetch: fakeDiscovery(), grantedScopes: [...granted], env });
        expect(missingMetaScopes(granted, env).includes('instagram_manage_insights')).toBe(enabled);
        for (const account of accounts) {
          expect(account.health).toBe(enabled ? 'needs_reconnect' : 'connected');
          expect(account.healthDetail).toBe(enabled ? 'Missing scopes: instagram_manage_insights' : null);
        }
      }
    } finally {
      Object.assign(socialAdapters, shippedAdapters);
    }
  });

  it('asks for the ten permissions of the login configuration, and read_insights only with Facebook post results', async () => {
    const { socialAdapters } = await import('../../../../config/runtimeBindings.js');
    expect(META_REQUIRED_SCOPES).toEqual(LOGIN_CONFIGURATION_SCOPES);
    const results = { APP_META_POST_RESULTS_ENABLED: 'true' };
    const facebook = { ...results, APP_META_FACEBOOK_POST_RESULTS_ENABLED: 'true' };
    socialAdapters.metaPostResultsEnabled = true;
    try {
      expect(metaRequiredScopes(facebook)).toEqual([...META_REQUIRED_SCOPES]);
      socialAdapters.metaFacebookPostResultsEnabled = true;
      expect(metaRequiredScopes(results)).toEqual([...META_REQUIRED_SCOPES]);
      expect(metaRequiredScopes(facebook)).toEqual([...META_REQUIRED_SCOPES, 'read_insights']);
      socialAdapters.metaPostResultsEnabled = false;
      expect(metaRequiredScopes(facebook)).toEqual([...META_REQUIRED_SCOPES]);
    } finally {
      Object.assign(socialAdapters, shippedAdapters);
    }
  });

  it('keeps the Page and Instagram connected without read_insights while only Instagram post results are on', async () => {
    const { socialAdapters } = await import('../../../../config/runtimeBindings.js');
    socialAdapters.metaPostResultsEnabled = true;
    try {
      const env = { APP_CONNECT_ENABLED: 'true', APP_META_POST_RESULTS_ENABLED: 'true', APP_META_FACEBOOK_POST_RESULTS_ENABLED: 'true' };
      const granted = [...LOGIN_CONFIGURATION_SCOPES];
      expect(missingMetaScopes(granted, env)).toEqual([]);
      const accounts = await discoverMetaAccounts('user-token', { fetch: fakeDiscovery(), grantedScopes: granted, env });
      expect(accounts).toHaveLength(2);
      for (const account of accounts) {
        expect(account.health).toBe('connected');
        expect(account.healthDetail).toBeNull();
      }
    } finally {
      Object.assign(socialAdapters, shippedAdapters);
    }
  });

  it('requires read_insights like every other permission once Facebook post results are on', async () => {
    const { socialAdapters } = await import('../../../../config/runtimeBindings.js');
    socialAdapters.metaPostResultsEnabled = true;
    socialAdapters.metaFacebookPostResultsEnabled = true;
    try {
      const env = { APP_CONNECT_ENABLED: 'true', APP_META_POST_RESULTS_ENABLED: 'true', APP_META_FACEBOOK_POST_RESULTS_ENABLED: 'true' };
      const granted = [...LOGIN_CONFIGURATION_SCOPES];
      expect(missingMetaScopes(granted, env)).toEqual(['read_insights']);
      const accounts = await discoverMetaAccounts('user-token', { fetch: fakeDiscovery(), grantedScopes: granted, env });
      expect(accounts).toEqual([
        expect.objectContaining({ kind: 'page', health: 'needs_reconnect', healthDetail: 'Missing scopes: read_insights' }),
        expect.objectContaining({ kind: 'ig_account', health: 'needs_reconnect', healthDetail: 'Missing scopes: read_insights' }),
      ]);
      expect(missingMetaScopes([...granted, 'read_insights'], env)).toEqual([]);
    } finally {
      Object.assign(socialAdapters, shippedAdapters);
    }
  });

  it('does not request discovery when the Page-list scope was refused', async () => {
    const fetcher = fakeDiscovery();
    await expect(discoverMetaAccounts('user-token', { fetch: fetcher, grantedScopes: [] })).resolves.toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fails closed on an invalid Page-list response', async () => {
    const fetcher = vi.fn(async () => Response.json({ unexpected: true })) as typeof fetch;
    await expect(discoverMetaAccounts('user-token', { fetch: fetcher })).rejects.toBeInstanceOf(MetaDiscoveryError);
  });

  it('permits only the two documented GET forms behind both Connect switches', () => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    socialConnectCapability.connectEnabled = true;
    socialConnectCapability.platforms.meta.enabled = true;
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/me/accounts`), 'GET')).toBe(true);
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${pageId}?fields=instagram_business_account{id,username}`), 'GET')).toBe(true);
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${pageId}?fields=instagram_business_account`), 'GET')).toBe(false);
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${pageId}?fields=instagram_business_account{id,username,followers_count}`), 'GET')).toBe(false);
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}x/me/accounts`), 'GET')).toBe(false);
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/me/accounts?fields=instagram_business_account`), 'GET')).toBe(false);
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${pageId}?fields=id`), 'GET')).toBe(false);
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${pageId}/agencies`), 'POST')).toBe(false);
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/me/accounts`), 'GET')).toBe(false);
  });

  it('prepares partner access as a marked dry run and never calls fetch', async () => {
    const outbound = vi.spyOn(globalThis, 'fetch');
    const prepared = requestPartnerAccess({ pageId, businessId: '123456789012345' });
    expect(prepared).toMatchObject({
      dryRun: true, notVerifiedApi: true,
      request: { method: 'POST', url: `https://graph.facebook.com/${metaAds.graphVersion}/${pageId}/agencies` },
    });
    expect(prepared.request.body.permitted_tasks).toContain('CREATE_CONTENT');
    expect(outbound).not.toHaveBeenCalled();
    expect(() => requestPartnerAccess({ pageId: '../me', businessId: '123' })).toThrow();
  });
});
