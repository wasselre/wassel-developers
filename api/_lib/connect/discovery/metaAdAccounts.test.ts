// B7 contract tests. Response shapes are the documented examples in docs/marketing/platforms/meta.md §3.1
// (read 2026-11-13): built to the published spec, not observed live.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaAds } from '../../../../config/runtimeBindings';
import { socialConnectCapability } from '../../../../src/lib/isolation/socialConnect';
import {
  discoverMetaAdAccounts,
  logMetaDiscoveryFailure,
  META_AD_ACCOUNT_FIELDS,
  META_REQUIRED_SCOPES,
  MetaDiscoveryError,
  metaDiscoveryStep,
  permitsMetaDiscovery,
} from './meta';

let originalCapability: typeof socialConnectCapability;
beforeAll(() => {
  originalCapability = structuredClone(socialConnectCapability);
});

const V = metaAds.graphVersion;
const graph = (path: string) => new URL(`https://graph.facebook.com/${V}/${path}`);
const CLIENT_BUSINESS = '1122334455';
// FLfB: GET /me?fields=client_business_id → { "client_business_id": "<CLIENT_BUSINESS_ID>", "id": "<APP_SCOPED_ID>" }
const meBody = { client_business_id: CLIENT_BUSINESS, id: '5566778899' };
// AdAccount fields per the reference: id "act_{ad_account_id}", account_id numeric string, account_status uint32,
// currency ISO 4217, funding_source numeric string (absent when the account has no payment method).
const owned = { id: 'act_101', account_id: '101', name: 'Riyadh launches', account_status: 1, currency: 'SAR', funding_source: '9001' };
const ownedNoCard = { id: 'act_102', account_id: '102', name: 'Second account', account_status: 1, currency: 'SAR' };
const disabled = { id: 'act_103', account_id: '103', name: 'Old account', account_status: 2, currency: 'USD' };
const shared = { id: 'act_201', account_id: '201', name: 'Agency shared', account_status: 1, currency: 'SAR', funding_source: '9002', permitted_tasks: ['ADVERTISE', 'ANALYZE'] };

type Handler = (url: URL) => unknown;
function fakeGraph(routes: Record<string, Handler>) {
  const seen: URL[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    seen.push(url);
    const key = url.pathname.replace(`/${V}/`, '');
    const route = routes[key];
    if (!route) return Response.json({ error: { message: 'Unsupported get request.', type: 'GraphMethodException', code: 100 } }, { status: 400 });
    return Response.json(route(url));
  });
  return { fetcher: fetcher as unknown as typeof fetch, seen };
}

beforeEach(() => {
  vi.stubEnv('APP_CONNECT_ENABLED', 'true');
  socialConnectCapability.connectEnabled = true;
  socialConnectCapability.platforms.meta.enabled = true;
  socialConnectCapability.metaAdAccountPickerEnabled = true;
});

afterEach(() => {
  vi.unstubAllEnvs();
  Object.assign(socialConnectCapability, structuredClone(originalCapability));
});

describe('Meta business portfolios and ad accounts (B7)', () => {
  it('names the failed read and Meta\'s error on the discovery error, and logs it without the token or query', async () => {
    const { fetcher } = fakeGraph({
      me: () => meBody, [CLIENT_BUSINESS]: () => ({ id: CLIENT_BUSINESS, name: 'C' }),
      // No owned_ad_accounts route: the fake answers 400 with Meta's documented GraphMethodException body.
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const error = await discoverMetaAdAccounts('secret-system-user-token', { fetch: fetcher }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(MetaDiscoveryError);
      expect((error as MetaDiscoveryError).failure).toEqual({
        step: 'owned_ad_accounts', reason: 'http', status: 400, code: 100, subcode: null, type: 'GraphMethodException', message: 'Unsupported get request.', trace: null,
      });
      logMetaDiscoveryFailure('ad account discovery', error);
      const line = String(warn.mock.calls.at(-1)?.[0]);
      expect(line).toContain('[connect] meta ad account discovery failed:');
      expect(line).toContain('"step":"owned_ad_accounts"');
      expect(line).toContain('"code":100');
      for (const secret of ['secret-system-user-token', 'Bearer', 'fields=', CLIENT_BUSINESS]) expect(line).not.toContain(secret);
    } finally {
      warn.mockRestore();
    }
  });

  it('never logs a network error\'s message, which may hold the address and the token', async () => {
    const leaky = Object.assign(new TypeError('request to https://graph.facebook.com/v26.0/me?access_token=SECRET-TOKEN failed'), { cause: { code: 'ECONNRESET' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const error = await discoverMetaAdAccounts('SECRET-TOKEN', { fetch: (async () => { throw leaky; }) as unknown as typeof fetch }).catch((caught: unknown) => caught);
      expect((error as MetaDiscoveryError).failure).toEqual({ step: 'businesses', reason: 'network', message: 'TypeError', cause: 'ECONNRESET' });
      logMetaDiscoveryFailure('ad account discovery', error);
      const lines = warn.mock.calls.map(([line]) => String(line)).join('\n');
      for (const secret of ['SECRET-TOKEN', 'graph.facebook.com', 'access_token']) expect(lines).not.toContain(secret);
    } finally {
      warn.mockRestore();
    }
  });

  it('blanks the token out of Meta\'s message and keeps Meta\'s trace id', async () => {
    const fetcher = (async () => Response.json({ error: { message: 'Bad token TOKEN-123 for this call', type: 'OAuthException', code: 190, fbtrace_id: 'AbC_123-x' } }, { status: 400 })) as unknown as typeof fetch;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = await discoverMetaAdAccounts('TOKEN-123', { fetch: fetcher }).catch((caught: unknown) => caught).finally(() => warn.mockRestore());
    expect((error as MetaDiscoveryError).failure).toMatchObject({
      step: 'businesses', reason: 'http', code: 190, message: 'Bad token [redacted] for this call', trace: 'AbC_123-x',
    });
  });

  it('names each discovery step from its Graph path', () => {
    expect(metaDiscoveryStep('me', 'client_business_id')).toBe('client_business_id');
    expect(metaDiscoveryStep('me/businesses', 'id,name')).toBe('businesses');
    expect(metaDiscoveryStep('me/accounts')).toBe('pages');
    expect(metaDiscoveryStep(`${CLIENT_BUSINESS}`, 'id,name')).toBe('business');
    expect(metaDiscoveryStep('134895793791914', 'instagram_business_account{id,username}')).toBe('instagram_link');
    expect(metaDiscoveryStep(`${CLIENT_BUSINESS}/owned_ad_accounts`, META_AD_ACCOUNT_FIELDS)).toBe('owned_ad_accounts');
    expect(metaDiscoveryStep(`${CLIENT_BUSINESS}/client_ad_accounts`, META_AD_ACCOUNT_FIELDS)).toBe('client_ad_accounts');
  });

  it('no longer asks for leads_retrieval until instant-form leads are built', () => {
    expect(META_REQUIRED_SCOPES).not.toContain('leads_retrieval');
    expect(META_REQUIRED_SCOPES).toEqual(expect.arrayContaining(['business_management', 'ads_management', 'ads_read']));
  });

  it('reads the system-user token\'s client portfolio, then its owned and client ad accounts, following cursors', async () => {
    const { fetcher, seen } = fakeGraph({
      me: () => meBody,
      [CLIENT_BUSINESS]: () => ({ id: CLIENT_BUSINESS, name: 'Client Developer Co' }),
      [`${CLIENT_BUSINESS}/owned_ad_accounts`]: url => url.searchParams.get('after') === 'QVFIUm'
        ? { data: [disabled], paging: { cursors: { before: 'QVFIUm', after: 'QVFIUn' } }, summary: { total_count: 3 } }
        : { data: [owned, ownedNoCard], paging: { cursors: { before: 'QVFIUl', after: 'QVFIUm' }, next: `https://graph.facebook.com/${V}/${CLIENT_BUSINESS}/owned_ad_accounts?after=QVFIUm` }, summary: { total_count: 3 } },
      [`${CLIENT_BUSINESS}/client_ad_accounts`]: () => ({ data: [shared, { ...owned }], paging: { cursors: { before: 'a', after: 'b' } }, summary: { total_count: 2 } }),
    });
    const result = await discoverMetaAdAccounts('system-user-token', { fetch: fetcher });
    expect(result.clientBusinessId).toBe(CLIENT_BUSINESS);
    expect(result.complete).toBe(true);
    expect(result.choices).toEqual([
      { businessId: CLIENT_BUSINESS, businessName: 'Client Developer Co', relation: 'owned', adAccountId: 'act_101', name: 'Riyadh launches', currency: 'SAR', accountStatus: 1, hasFundingSource: true },
      { businessId: CLIENT_BUSINESS, businessName: 'Client Developer Co', relation: 'owned', adAccountId: 'act_102', name: 'Second account', currency: 'SAR', accountStatus: 1, hasFundingSource: false },
      { businessId: CLIENT_BUSINESS, businessName: 'Client Developer Co', relation: 'owned', adAccountId: 'act_103', name: 'Old account', currency: 'USD', accountStatus: 2, hasFundingSource: false },
      { businessId: CLIENT_BUSINESS, businessName: 'Client Developer Co', relation: 'client', adAccountId: 'act_201', name: 'Agency shared', currency: 'SAR', accountStatus: 1, hasFundingSource: true },
    ]);
    for (const url of seen) {
      expect(permitsMetaDiscovery(url, 'GET', undefined, undefined, { businessIds: [CLIENT_BUSINESS] })).toBe(true);
      if (url.pathname.endsWith('_ad_accounts')) {
        expect(url.searchParams.get('fields')).toBe(META_AD_ACCOUNT_FIELDS);
        expect(url.searchParams.get('limit')).toBe('100');
      }
    }
    expect(seen.some(url => url.pathname.endsWith('/me/businesses'))).toBe(false);
    for (const call of vi.mocked(fetcher).mock.calls) {
      expect(call[1]).toMatchObject({ method: 'GET', redirect: 'manual', headers: { Authorization: 'Bearer system-user-token' } });
    }
  });

  it('lists the person\'s businesses when the token names no client portfolio', async () => {
    const { fetcher } = fakeGraph({
      me: () => ({ id: '5566778899' }),
      'me/businesses': () => ({ data: [{ id: '777', name: 'First portfolio', permitted_roles: ['ADMIN'] }, { id: '888', name: 'Second portfolio' }], paging: { cursors: { before: 'x', after: 'y' } } }),
      '777/owned_ad_accounts': () => ({ data: [owned], paging: {} }),
      '777/client_ad_accounts': () => ({ data: [], paging: {} }),
      '888/owned_ad_accounts': () => ({ data: [], paging: {} }),
      '888/client_ad_accounts': () => ({ data: [shared], paging: {} }),
    });
    const result = await discoverMetaAdAccounts('user-token', { fetch: fetcher });
    expect(result.clientBusinessId).toBeNull();
    expect(result.choices.map(choice => [choice.businessName, choice.relation, choice.adAccountId])).toEqual([
      ['First portfolio', 'owned', 'act_101'],
      ['Second portfolio', 'client', 'act_201'],
    ]);
  });

  it('treats a login without business_management or ads_management as a failed read and asks Meta nothing', async () => {
    const { fetcher } = fakeGraph({});
    const scopes = META_REQUIRED_SCOPES.filter(scope => scope !== 'ads_management');
    await expect(discoverMetaAdAccounts('token', { fetch: fetcher, grantedScopes: scopes })).rejects.toBeInstanceOf(MetaDiscoveryError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fails closed when an ad-account list is refused or malformed', async () => {
    const refused = fakeGraph({ me: () => meBody, [CLIENT_BUSINESS]: () => ({ id: CLIENT_BUSINESS, name: 'C' }) });
    await expect(discoverMetaAdAccounts('t', { fetch: refused.fetcher })).rejects.toBeInstanceOf(MetaDiscoveryError);
    const malformed = fakeGraph({
      me: () => meBody, [CLIENT_BUSINESS]: () => ({ id: CLIENT_BUSINESS, name: 'C' }),
      [`${CLIENT_BUSINESS}/owned_ad_accounts`]: () => ({ accounts: [] }),
    });
    await expect(discoverMetaAdAccounts('t', { fetch: malformed.fetcher })).rejects.toBeInstanceOf(MetaDiscoveryError);
  });

  it('skips accounts whose id and account_id disagree or are not Meta ad account ids', async () => {
    const { fetcher } = fakeGraph({
      me: () => meBody, [CLIENT_BUSINESS]: () => ({ id: CLIENT_BUSINESS, name: 'C' }),
      [`${CLIENT_BUSINESS}/owned_ad_accounts`]: () => ({ data: [{ ...owned, account_id: '999' }, { id: '../me', account_status: 1 }, { account_id: '305', account_status: 1 }] }),
      [`${CLIENT_BUSINESS}/client_ad_accounts`]: () => ({ data: [] }),
    });
    const result = await discoverMetaAdAccounts('t', { fetch: fetcher });
    expect(result.choices.map(choice => choice.adAccountId)).toEqual(['act_305']);
    expect(result.choices[0]!.name).toBe('Ad account 305');
  });

  it('stops after five pages even if Meta keeps sending a next link', async () => {
    let calls = 0;
    const { fetcher } = fakeGraph({
      me: () => meBody, [CLIENT_BUSINESS]: () => ({ id: CLIENT_BUSINESS, name: 'C' }),
      [`${CLIENT_BUSINESS}/owned_ad_accounts`]: () => { calls += 1; return { data: [], paging: { cursors: { after: `c${calls}` }, next: 'https://graph.facebook.com/next' } }; },
      [`${CLIENT_BUSINESS}/client_ad_accounts`]: () => ({ data: [] }),
    });
    const result = await discoverMetaAdAccounts('t', { fetch: fetcher });
    expect(calls).toBe(5);
    expect(result.complete).toBe(false);
  });

  it('opens the portfolio and ad-account reads only with the picker switch, and only in their documented forms', () => {
    const ok = [
      graph('me?fields=client_business_id'),
      graph('me/businesses?fields=id%2Cname&limit=100'),
      graph(`${CLIENT_BUSINESS}?fields=id%2Cname`),
      graph(`${CLIENT_BUSINESS}/owned_ad_accounts?fields=${encodeURIComponent(META_AD_ACCOUNT_FIELDS)}&limit=100`),
      graph(`${CLIENT_BUSINESS}/client_ad_accounts?fields=${encodeURIComponent(META_AD_ACCOUNT_FIELDS)}&limit=100&after=QVFIUm`),
    ];
    const scope = { businessIds: [CLIENT_BUSINESS] };
    for (const url of ok) expect(permitsMetaDiscovery(url, 'GET', undefined, undefined, scope)).toBe(true);
    // A portfolio Meta did not name for this login is never read (release F2).
    for (const url of ok.slice(2)) expect(permitsMetaDiscovery(url, 'GET', undefined, undefined, { businessIds: ['999'] })).toBe(false);
    for (const url of ok.slice(2)) expect(permitsMetaDiscovery(url, 'GET')).toBe(false);
    const refused = [
      graph('me?fields=client_business_id,name'),
      graph('me/adaccounts?fields=id'),
      graph(`${CLIENT_BUSINESS}/owned_ad_accounts?fields=id,funding_source_details&limit=100`),
      graph(`${CLIENT_BUSINESS}/owned_ad_accounts?fields=${encodeURIComponent(META_AD_ACCOUNT_FIELDS)}&limit=100&after=a&after=b`),
      graph(`${CLIENT_BUSINESS}/owned_ad_accounts?fields=${encodeURIComponent(META_AD_ACCOUNT_FIELDS)}&limit=500`),
      graph(`${CLIENT_BUSINESS}/adaccount?fields=id`),
      graph(`act_101?fields=id,name`),
    ];
    for (const url of refused) expect(permitsMetaDiscovery(url, 'GET', undefined, undefined, scope)).toBe(false);
    expect(permitsMetaDiscovery(ok[3]!, 'POST', undefined, undefined, scope)).toBe(false);
    socialConnectCapability.metaAdAccountPickerEnabled = false;
    for (const url of ok) expect(permitsMetaDiscovery(url, 'GET', undefined, undefined, scope)).toBe(false);
  });
});
