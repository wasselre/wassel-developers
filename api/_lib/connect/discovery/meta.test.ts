import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaAds } from '../../../../config/runtimeBindings';
import { socialConnectCapability } from '../../../../src/lib/isolation/socialConnect';
import {
  discoverMetaAccounts,
  META_REQUIRED_SCOPES,
  MetaDiscoveryError,
  missingMetaScopes,
  permitsMetaDiscovery,
  requestPartnerAccess,
} from './meta';

let originalCapability: typeof socialConnectCapability;
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

const pageId = '134895793791914';
const instagramId = '17841405822304914';
const page = {
  access_token: 'page_access_token', category: 'Internet Company', name: 'Documented Page', id: pageId,
  tasks: ['ANALYZE', 'ADVERTISE', 'MODERATE', 'CREATE_CONTENT'],
};

function fakeDiscovery(linked = true) {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname === `/${metaAds.graphVersion}/me/accounts`) {
      return Response.json({ data: [page] });
    }
    if (url.pathname === `/${metaAds.graphVersion}/${pageId}` && url.searchParams.get('fields') === 'instagram_business_account') {
      return Response.json(linked ? { instagram_business_account: { id: instagramId }, id: pageId } : { id: pageId });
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
});

describe('Meta account discovery', () => {
  it('registers the documented Page and linked Instagram account with the Page token', async () => {
    const fetcher = fakeDiscovery();
    const accounts = await discoverMetaAccounts('user-token', { fetch: fetcher, grantedScopes: [...META_REQUIRED_SCOPES], expiresAt: null });
    expect(accounts).toEqual([
      expect.objectContaining({ kind: 'page', externalId: pageId, token: 'page_access_token', health: 'connected', parent: null }),
      expect.objectContaining({ kind: 'ig_account', externalId: instagramId, token: 'page_access_token', health: 'connected', parent: pageId }),
    ]);
    expect(vi.mocked(fetcher)).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(fetcher).mock.calls) {
      expect(call[1]).toMatchObject({ method: 'GET', redirect: 'manual', headers: { Authorization: 'Bearer user-token' } });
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

  it.each(['read_insights', 'instagram_manage_insights'] as const)('requires %s for health only while Meta post results are enabled', async scope => {
    const { socialAdapters } = await import('../../../../config/runtimeBindings.js');
    socialAdapters.metaPostResultsEnabled = true;
    try {
      for (const enabled of [false, true]) {
        const env = { APP_CONNECT_ENABLED: 'true', APP_META_POST_RESULTS_ENABLED: String(enabled) };
        const granted = META_REQUIRED_SCOPES.filter(item => item !== scope);
        const accounts = await discoverMetaAccounts('user-token', { fetch: fakeDiscovery(), grantedScopes: [...granted], env });
        expect(missingMetaScopes(granted, env).includes(scope)).toBe(enabled);
        for (const account of accounts) {
          expect(account.health).toBe(enabled ? 'needs_reconnect' : 'connected');
          expect(account.healthDetail).toContain(`${enabled ? 'Missing scopes' : 'Optional scopes missing'}: ${scope}`);
        }
      }
    } finally {
      socialAdapters.metaPostResultsEnabled = false;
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
    expect(permitsMetaDiscovery(new URL(`https://graph.facebook.com/${metaAds.graphVersion}/${pageId}?fields=instagram_business_account`), 'GET')).toBe(true);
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
