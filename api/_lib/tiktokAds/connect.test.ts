import { describe, expect, it, vi } from 'vitest';
import { createConnectState } from '../connect/state.js';
import { fakeDb } from '../adRoutes/fakes.js';
import {
  exchangeTikTokAuthCode, readTikTokAdvertisers, startTikTokAdvertiserAuth, tiktokAdvertiserAuthorizeUrl, tiktokAdvertiserCallback,
} from './connect.js';

const secret = 'fixture-state-secret-with-at-least-32-bytes';
const origin = 'https://example.app.wassel.re';
const uid = '00000000-0000-4000-8000-000000000010';
const env = {
  APP_TIKTOK_ADS_APP_ID: 'app_synthetic', APP_TIKTOK_ADS_SECRET: 'secret_synthetic',
  APP_TIKTOK_ADS_AUTH_URL: 'https://business-api.tiktok.com/portal/auth?app_id=app_synthetic&state=your_custom_params&redirect_uri=https%3A%2F%2Fconnect.wassel.re%2Fcallback%2Ftiktok_ads',
  APP_CONNECT_ENABLED: 'true', APP_CONNECT_STATE_SECRET: secret,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// tiktok.md §3.2: the documented /oauth2/access_token/ response.
const exchangeExample = { message: 'OK', code: 0, data: { access_token: 'xxxxxxxxxxxxx', scope: [4], advertiser_ids: ['123456789', '123456781'] }, request_id: '2020042715295501023125104093250' };
// "Get ad account details" (read 2026-11-17): the documented response, trimmed to the fields Wassel asks for.
const infoExample = { code: 0, message: 'OK', request_id: 'request_synthetic', data: { list: [
  { advertiser_id: '123456789', name: 'Synthetic advertiser', currency: 'SAR', timezone: 'Asia/Riyadh', status: 'STATUS_ENABLE' },
  { advertiser_id: '123456781', name: 'Second advertiser', currency: 'USD', timezone: 'Etc/GMT+8', status: 'STATUS_ENABLE' },
] } };

describe('TikTok advertiser authorization (tiktok.md §3.2, Ads writes A1–A2)', () => {
  it('uses the portal URL as given and sets only Wassel’s signed state', () => {
    const url = new URL(tiktokAdvertiserAuthorizeUrl('signed.state', env));
    expect(url.origin + url.pathname).toBe('https://business-api.tiktok.com/portal/auth');
    expect(url.searchParams.get('state')).toBe('signed.state');
    expect(url.searchParams.get('app_id')).toBe('app_synthetic');
    expect(() => tiktokAdvertiserAuthorizeUrl('s', { ...env, APP_TIKTOK_ADS_AUTH_URL: 'https://tiktok.com.evil.example/auth' })).toThrow('tiktok_auth_not_configured');
    expect(() => tiktokAdvertiserAuthorizeUrl('s', { ...env, APP_TIKTOK_ADS_AUTH_URL: 'http://business-api.tiktok.com/portal/auth' })).toThrow('tiktok_auth_not_configured');
  });

  it('starts nothing while the switch is off', async () => {
    await expect(startTikTokAdvertiserAuth(uid, env, origin)).rejects.toMatchObject({ code: 'tiktok_auth_disabled' });
  });

  it('exchanges auth_code as JSON with app_id and secret and reads the documented response', async () => {
    const fetchFake = vi.fn(async () => json(exchangeExample));
    const result = await exchangeTikTokAuthCode('1234c21d', { fetch: fetchFake as unknown as typeof fetch, env, permit: () => true });
    expect(result).toEqual({ token: 'xxxxxxxxxxxxx', advertiserIds: ['123456789', '123456781'], scopes: ['4'] });
    const [url, init] = fetchFake.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ app_id: 'app_synthetic', secret: 'secret_synthetic', auth_code: '1234c21d' });
  });

  it('treats an HTTP 200 with a non-zero code as a failure', async () => {
    const fetchFake = vi.fn(async () => json({ code: 40110, message: 'invalid auth code', data: {} }));
    await expect(exchangeTikTokAuthCode('bad', { fetch: fetchFake as unknown as typeof fetch, env, permit: () => true })).rejects.toMatchObject({ code: 'token_exchange_failed' });
  });

  it('reads the advertisers with exactly advertiser_ids and fields, and sends no request when egress refuses', async () => {
    const fetchFake = vi.fn(async () => json(infoExample));
    const advertisers = await readTikTokAdvertisers('token', ['123456789', '123456781'], { fetch: fetchFake as unknown as typeof fetch, permit: () => true });
    expect(advertisers.map(item => [item.advertiserId, item.currency])).toEqual([['123456789', 'SAR'], ['123456781', 'USD']]);
    const url = new URL(String((fetchFake.mock.calls[0] as unknown as [URL])[0]));
    expect([...url.searchParams.keys()]).toEqual(['advertiser_ids', 'fields']);
    expect(JSON.parse(url.searchParams.get('fields')!)).toEqual(['advertiser_id', 'name', 'currency', 'timezone', 'status']);
    const refused = vi.fn();
    await expect(readTikTokAdvertisers('token', ['1'], { fetch: refused as unknown as typeof fetch, permit: () => false })).rejects.toMatchObject({ code: 'egress_refused' });
    expect(refused).not.toHaveBeenCalled();
  });
});

describe('TikTok advertiser callback', () => {
  async function request(auth = 'auth_synthetic') {
    const state = await createConnectState({ origin, platform: 'tiktok_ads', uid }, secret);
    return new Request(`${origin}/api/connect/callback?platform=tiktok_ads&state=${encodeURIComponent(state)}&auth_code=${auth}`);
  }

  it('does nothing while advertiser authorization is off: no nonce, no exchange, no row', async () => {
    const { db, calls } = fakeDb({});
    const fetchFake = vi.fn();
    const response = await tiktokAdvertiserCallback(await request(), { service: db, origin, secret, env, fetch: fetchFake as unknown as typeof fetch });
    expect(new URL(response.headers.get('Location')!).searchParams.get('tiktok_ads_error')).toBe('tiktok_auth_disabled');
    expect(fetchFake).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('with the switch on, stores each authorized advertiser as the client’s own ad account with its details', async () => {
    vi.resetModules();
    vi.doMock('../../../src/lib/isolation/tiktokSnapchatAds.js', async original => ({
      ...(await original() as object), tiktokAdvertiserAuthEnabled: () => true,
    }));
    const { tiktokAdvertiserCallback: callback } = await import('./connect.js');
    const upserts: Record<string, unknown>[] = [];
    const { db, tables } = fakeDb({}, {
      app_connect_nonce_use: () => true,
      app_social_connection_upsert: args => { upserts.push(args); return `connection-${args.p_external_id}`; },
    });
    const fetchFake = vi.fn(async (url: URL) => String(url).includes('/oauth2/access_token/') ? json(exchangeExample) : json(infoExample));
    const response = await callback(await request(), {
      service: db, origin, secret, env, fetch: fetchFake as unknown as typeof fetch, permit: () => true, moduleGate: async () => ({ ok: true }),
    });
    const back = new URL(response.headers.get('Location')!);
    expect(back.pathname).toBe('/m/campaigns');
    expect(back.searchParams.get('tiktok_ads')).toBe('connected');
    expect(back.searchParams.get('tiktok_ads_count')).toBe('2');
    expect(upserts.map(args => [args.p_platform, args.p_kind, args.p_external_id, args.p_mode, args.p_expires_at])).toEqual([
      ['tiktok', 'ad_account', '123456789', 'client_owned', null], ['tiktok', 'ad_account', '123456781', 'client_owned', null],
    ]);
    expect(tables.app_ad_platform_accounts!.map(row => [row.external_id, row.connection_id, row.currency])).toEqual([
      ['123456789', 'connection-123456789', 'SAR'], ['123456781', 'connection-123456781', 'USD'],
    ]);
    // A replayed state is refused before any exchange.
    const replay = fakeDb({}, { app_connect_nonce_use: () => false });
    fetchFake.mockClear();
    const again = await callback(await request(), { service: replay.db, origin, secret, env, fetch: fetchFake as unknown as typeof fetch, permit: () => true, moduleGate: async () => ({ ok: true }) });
    expect(new URL(again.headers.get('Location')!).searchParams.get('tiktok_ads_error')).toBe('replayed_nonce');
    expect(fetchFake).not.toHaveBeenCalled();
    vi.doUnmock('../../../src/lib/isolation/tiktokSnapchatAds.js');
  });
});
