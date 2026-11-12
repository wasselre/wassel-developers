import { afterEach, describe, expect, it, vi } from 'vitest';
import { isolation } from '../../../config/runtimeBindings';
import { metaAds } from '../isolation/deployment';
import { permitsMetaRead } from './policy';
import { apiPathEnabled } from '../isolation/policy';
import { guardedFetch } from '../isolation/network';
import { loadMetaConfig, MetaMarketingClient } from '../../../api/_lib/marketing/metaMarketingApi';
import { checkMetaConnection } from '../../../api/_lib/meta/connection';
import { metaHttp } from '../../../api/_lib/meta/http';
import { AuthError } from '../../../api/_lib/auth';

const env = { META_APP_ID: metaAds.appId, META_APP_SECRET: 'fixture-secret', META_SYSTEM_USER_TOKEN: 'fixture-token',
  META_AD_ACCOUNT_ID: metaAds.adAccountId, META_PAGE_ID: metaAds.pageId, META_INSTAGRAM_ID: metaAds.instagramId };
const accountUrl = `https://graph.facebook.com/${metaAds.graphVersion}/act_${metaAds.adAccountId}`;
const identity = { id: metaAds.instagramId, username: metaAds.instagramHandle };
const transport = (accountStatus = 1, ig = identity, valid = true) => vi.fn(async (input: RequestInfo | URL) => {
  const path = new URL(String(input)).pathname;
  if (path.endsWith('/debug_token')) return Response.json({ data: { app_id: metaAds.appId, type: 'SYSTEM_USER', is_valid: valid, scopes: ['ads_read', 'ads_management'], expires_at: 0, data_access_expires_at: 0 } });
  if (path.endsWith('_accounts')) return Response.json({ data: [ig] });
  return Response.json({ id: `act_${metaAds.adAccountId}`, name: 'Fake account', account_status: accountStatus });
});
afterEach(() => vi.unstubAllGlobals());

const emptyRegistry = {
  from: () => {
    const query = {
      select: () => query,
      eq: () => query,
      then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => resolve({ data: [], error: null }),
    };
    return query;
  },
};
const checkLegacyConnection = (environment: NodeJS.ProcessEnv) => checkMetaConnection(environment, undefined, emptyRegistry);

describe('reviewed Meta connection', () => {
  it('exposes only the connection route; advertising and worker capabilities stay off', () => {
    expect(apiPathEnabled('/api/meta')).toBe(true);
    expect(apiPathEnabled('/api/marketing-os')).toBe(false);
    expect(isolation.externalActionsEnabled).toBe(false);
    expect(isolation.workersEnabled).toBe(false);
    expect(metaAds.writesEnabled).toBe(false);
  });
  it('verifies token app/scopes, account, and both Instagram associations without writes or leaking credentials', async () => {
    const raw = transport(); vi.stubGlobal('fetch', guardedFetch(raw, undefined, permitsMetaRead));
    const result = await checkLegacyConnection(env);
    expect(result.connected).toBe(true);
    expect(result.advertisingEnabled).toBe(false);
    expect(result.instagram.connected).toBe(true);
    expect(raw).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(result)).not.toMatch(/fixture-token|fixture-secret/);
  });
  it.each(['META_APP_ID', 'META_AD_ACCOUNT_ID', 'META_PAGE_ID', 'META_INSTAGRAM_ID', 'META_GRAPH_VERSION'])('rejects foreign %s before transport', async key => {
    const raw = transport(); vi.stubGlobal('fetch', raw);
    expect((await checkLegacyConnection({ ...env, [key]: 'foreign' })).reason).toBe('binding_mismatch');
    expect(raw).not.toHaveBeenCalled();
  });
  it('rejects constructor bypass and campaign writes even when credentials exist', async () => {
    const cfg = loadMetaConfig(env)!;
    expect(() => new MetaMarketingClient({ ...cfg, adAccountId: 'other' })).toThrow('approved assets');
    const raw = transport(); vi.stubGlobal('fetch', raw);
    await expect(new MetaMarketingClient(cfg).setStatus('123', 'ACTIVE')).rejects.toThrow('not activated');
    expect(raw).not.toHaveBeenCalled();
  });
  it('does not mistake a different Instagram handle or disabled account for a connection', async () => {
    vi.stubGlobal('fetch', transport(1, { ...identity, username: 'foreign' }));
    expect((await checkLegacyConnection(env)).reason).toBe('instagram_missing');
    vi.stubGlobal('fetch', transport(2));
    expect((await checkLegacyConnection(env)).reason).toBe('account_unavailable');
  });
  it('rejects an invalid token before reading assets and sanitizes provider failures', async () => {
    const raw = transport(1, identity, false); vi.stubGlobal('fetch', raw);
    expect((await checkLegacyConnection(env)).reason).toBe('verification_failed');
    expect(raw).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('fixture-token fixture-secret'); }));
    expect(JSON.stringify(await checkLegacyConnection(env))).not.toMatch(/fixture-token|fixture-secret/);
    expect((await checkLegacyConnection({})).reason).toBe('not_configured');
  });
  it.each([['POST', accountUrl], ['GET', accountUrl + '/insights'], ['GET', accountUrl.replace(metaAds.adAccountId, '123')],
    ['GET', accountUrl.replace('facebook.com', 'facebook.com.evil.example')], ['GET', accountUrl + '?batch=x'],
    ['GET', accountUrl.replace(metaAds.graphVersion, 'v21.0')], ['GET', accountUrl + '#fragment']])('rejects unreviewed %s %s', (method, url) => {
    expect(permitsMetaRead(new URL(url), method)).toBe(false);
  });
  it('requires sign-in and marketing authorization before any Meta call; refuses writes and payload queries', async () => {
    const check = vi.fn(checkMetaConnection);
    const unauthorized = vi.fn(async () => { throw new AuthError(403, 'Marketing administrator required.'); });
    expect((await metaHttp(new Request('https://app.invalid/api/meta'), { authorize: unauthorized, check })).status).toBe(403);
    expect((await metaHttp(new Request('https://app.invalid/api/meta'))).status).toBe(401);
    expect((await metaHttp(new Request('https://app.invalid/api/meta', { method: 'POST' }), { authorize: unauthorized, check })).status).toBe(403);
    expect((await metaHttp(new Request('https://app.invalid/api/meta?action=activate'), { authorize: unauthorized, check })).status).toBe(400);
    expect(check).not.toHaveBeenCalled();
  });
});
