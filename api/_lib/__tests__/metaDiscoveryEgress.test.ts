import { afterEach, describe, expect, it, vi } from 'vitest';

// The Meta ad-account picker's reads leave through the deployment's global fetch guard
// (networkIsolation.ts installs it on import), not only through discovery's own permit. The B7
// contract tests hand discovery a fake fetch, so they never met that guard; the first real Connect on
// TEST (28 Nov) showed it refusing every portfolio and ad-account read. Install the guard over a fake
// Graph, as every server route does, and run the real discovery through it.
const f = vi.hoisted(() => {
  process.env.APP_CONNECT_ENABLED = 'true';
  const routes: Record<string, unknown> = {
    me: { client_business_id: '1122334455', id: '5566778899' },
    '1122334455': { id: '1122334455', name: 'Client portfolio' },
    '1122334455/owned_ad_accounts': { data: [{ id: 'act_101', account_id: '101', name: 'Riyadh launches', account_status: 1, currency: 'SAR', funding_source: '9001' }] },
    '1122334455/client_ad_accounts': { data: [] },
  };
  const transport = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const body = routes[url.pathname.replace(/^\/v\d+\.\d+\//, '')];
    return body === undefined
      ? new Response(JSON.stringify({ error: { message: 'Unsupported get request.', code: 100 } }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  globalThis.fetch = transport as unknown as typeof fetch;
  return { transport };
});

import '../networkIsolation';
import { metaAds } from '../../../config/runtimeBindings';
import { socialConnectCapability } from '../../../src/lib/isolation/socialConnect';
import { discoverMetaAdAccounts, META_AD_ACCOUNT_FIELDS, permitsMetaDiscovery } from '../connect/discovery/meta';

const graph = (path: string) => `https://graph.facebook.com/${metaAds.graphVersion}/${path}`;
const granted = ['business_management', 'ads_management', 'ads_read', 'pages_show_list'];
const picker = { connectEnabled: true, platforms: { ...socialConnectCapability.platforms, meta: { ...socialConnectCapability.platforms.meta, enabled: true } }, metaAdAccountPickerEnabled: true };

afterEach(() => { f.transport.mockClear(); });

describe('Meta portfolio and ad-account discovery through the global egress guard', () => {
  it('reads the login\'s portfolio and its ad accounts', async () => {
    Object.assign(socialConnectCapability, picker);
    const result = await discoverMetaAdAccounts('system-user-token', { grantedScopes: granted });
    expect(result).toMatchObject({ clientBusinessId: '1122334455', complete: true });
    expect(result.choices).toEqual([expect.objectContaining({ businessId: '1122334455', businessName: 'Client portfolio', adAccountId: 'act_101', relation: 'owned' })]);
    const paths = f.transport.mock.calls.map(([input]) => new URL(String(input)).pathname.replace(/^\/v\d+\.\d+\//, ''));
    expect(paths).toEqual(['me', '1122334455', '1122334455/owned_ad_accounts', '1122334455/client_ad_accounts']);
  });

  it('still refuses a portfolio read outside a discovery, and a portfolio Meta did not name for the login (release F2)', async () => {
    Object.assign(socialConnectCapability, picker);
    const fields = encodeURIComponent(META_AD_ACCOUNT_FIELDS);
    for (const url of [
      graph(`1122334455/owned_ad_accounts?fields=${fields}&limit=100`),
      graph('1122334455?fields=id%2Cname'),
      graph(`999/client_ad_accounts?fields=${fields}&limit=100`),
    ]) await expect(fetch(url)).rejects.toThrow('External network actions are disabled');
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('opens only the exact read in flight: never another portfolio, and never for another login’s own permit', async () => {
    Object.assign(socialConnectCapability, picker);
    const fields = encodeURIComponent(META_AD_ACCOUNT_FIELDS);
    const owned = graph(`1122334455/owned_ad_accounts?fields=${fields}&limit=100`);
    const original = f.transport.getMockImplementation()!;
    let probes: Promise<unknown>[] = [];
    let otherLogin: boolean | null = null;
    let noPortfolios: boolean | null = null;
    f.transport.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === owned) {
        // While this login's ad-account read is open, only that exact address is open: not another portfolio, and
        // not the same portfolio's other reads. A permit asked for another login's portfolios, or for none, does
        // not borrow it either.
        probes = [
          graph(`999/owned_ad_accounts?fields=${fields}&limit=100`),
          graph(`1122334455/client_ad_accounts?fields=${fields}&limit=100`),
          graph('1122334455?fields=id%2Cname'),
        ].map(url => fetch(url).then(() => 'sent', (error: Error) => error.message));
        otherLogin = permitsMetaDiscovery(new URL(owned), 'GET', process.env, socialConnectCapability, { businessIds: ['999'] });
        noPortfolios = permitsMetaDiscovery(new URL(owned), 'GET');
      }
      return original(input, init);
    });
    try {
      const result = await discoverMetaAdAccounts('system-user-token', { grantedScopes: granted });
      expect(result.choices).toHaveLength(1);
    } finally {
      f.transport.mockImplementation(original);
    }
    expect(probes).toHaveLength(3);
    for (const probe of probes) await expect(probe).resolves.toBe('External network actions are disabled for this deployment.');
    expect(otherLogin).toBe(false);
    expect(noPortfolios).toBe(false);
    // Once the discovery is over, the same read is refused again.
    await expect(fetch(owned)).rejects.toThrow('External network actions are disabled');
  });

  it('names a refusal by the global guard as egress_refused', async () => {
    Object.assign(socialConnectCapability, picker);
    // A caller's own permit (as tests use) hands the guard nothing, so the guard refuses the portfolio reads.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const error = await discoverMetaAdAccounts('system-user-token', { grantedScopes: granted, permit: () => true }).catch((caught: unknown) => caught);
      expect((error as { failure?: unknown }).failure).toEqual({ step: 'owned_ad_accounts', reason: 'egress_refused' });
      // The swallowed portfolio-name read is logged too, so the reason is never silent.
      expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
        '[connect] meta portfolio name read failed: {"step":"business","reason":"egress_refused"}',
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it('closes the read again when Meta fails it', async () => {
    Object.assign(socialConnectCapability, picker);
    const owned = graph(`1122334455/owned_ad_accounts?fields=${encodeURIComponent(META_AD_ACCOUNT_FIELDS)}&limit=100`);
    const original = f.transport.getMockImplementation()!;
    f.transport.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === owned) throw new TypeError('network down');
      return original(input, init);
    });
    try {
      await expect(discoverMetaAdAccounts('system-user-token', { grantedScopes: granted })).rejects.toThrow('could not be confirmed');
    } finally {
      f.transport.mockImplementation(original);
    }
    await expect(fetch(owned)).rejects.toThrow('External network actions are disabled');
  });
});
