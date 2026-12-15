import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  handleTikTokAdsRelay, relayNodeRoute, relayTikTokAds, signTikTokAdsRelay, TIKTOK_ADS_RELAY_REQUEST_LIMIT,
  TIKTOK_ADS_RELAY_SIGNATURE_HEADER, TikTokAdsRelayError,
} from './relay.js';
import { exchangeTikTokAuthCode, readTikTokAdvertisers } from './connect.js';
import {
  TIKTOK_ADS_RELAY_PATH, TIKTOK_ADS_RELAY_REGION, tiktokAdsRelayNeeded, tiktokAdsRelayPathEnabled,
} from '../../../src/lib/isolation/tiktokAdsRelay.js';
import { adPlatformCapability } from '../../../src/lib/isolation/adPlatforms.js';
import { marketingEngagementCapability, permitsMarketingEngagementPlatform } from '../../../src/lib/isolation/marketingEngagement.js';
import { apiPathEnabled } from '../../../src/lib/isolation/policy.js';
import { moduleForApiPath } from '../../../src/lib/modules/manifest.js';

const secret = 'fixture-state-secret-with-at-least-32-bytes';
const origin = 'https://example.app.wassel.re';
const now = 1_795_948_800_000;
/** A Mumbai function and the Singapore relay of the same deployment. */
const mumbai = { VERCEL: '1', VERCEL_REGION: 'bom1', APP_CONNECT_STATE_SECRET: secret };
const singapore = { VERCEL: '1', VERCEL_REGION: 'sin1', APP_CONNECT_STATE_SECRET: secret };
const tiktokJson = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const reportUrl = 'https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/?advertiser_id=123&report_type=BASIC';

/** A Mumbai client whose relay hop lands on the Singapore handler; `tiktok` stands in for TikTok. */
function wired(tiktok: (url: URL, init: RequestInit) => Promise<Response>, handler: Parameters<typeof handleTikTokAdsRelay>[1] = {}) {
  const relayHops: Request[] = [];
  const handlerFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => tiktok(new URL(String(input)), init ?? {}));
  const original = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(String(input), init);
    relayHops.push(request.clone());
    return handleTikTokAdsRelay(request, { env: singapore, enabled: () => true, fetch: handlerFetch as typeof fetch, now: () => now, ...handler });
  });
  const client = relayTikTokAds(original as typeof fetch, { env: mumbai, origin: () => origin, now: () => now });
  return { client, original, handlerFetch, relayHops };
}

async function signedRequest(envelope: Record<string, unknown> | string, options: { key?: string; signature?: string } = {}) {
  const text = typeof envelope === 'string' ? envelope : JSON.stringify(envelope);
  return new Request(`${origin}${TIKTOK_ADS_RELAY_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain; charset=utf-8', [TIKTOK_ADS_RELAY_SIGNATURE_HEADER]: options.signature ?? await signTikTokAdsRelay(options.key ?? secret, text) },
    body: text,
  });
}

const envelopeFor = (overrides: Record<string, unknown> = {}) => ({
  v: 1, ts: now, method: 'GET', url: reportUrl, headers: { 'access-token': 'token_synthetic' }, body: null, ...overrides,
});
const relay = (request: Request, options: Parameters<typeof handleTikTokAdsRelay>[1] = {}) =>
  handleTikTokAdsRelay(request, { env: singapore, enabled: () => true, fetch: vi.fn(async () => tiktokJson({ code: 0, data: {} })) as unknown as typeof fetch, now: () => now, ...options });

describe('where TikTok ads calls leave from (B2)', () => {
  it('relays from every Vercel region but sin1, and never off Vercel', () => {
    expect(TIKTOK_ADS_RELAY_REGION).toBe('sin1');
    expect(tiktokAdsRelayNeeded({ VERCEL: '1', VERCEL_REGION: 'bom1' })).toBe(true);
    expect(tiktokAdsRelayNeeded({ VERCEL: '1', VERCEL_REGION: 'fra1' })).toBe(true);
    expect(tiktokAdsRelayNeeded({ VERCEL: '1', VERCEL_REGION: 'sin1' })).toBe(false);
    expect(tiktokAdsRelayNeeded({ VERCEL: '1' })).toBe(true);
    expect(tiktokAdsRelayNeeded({})).toBe(false);
  });

  it('pins only the relay to sin1; the project and every other function stay in Mumbai', () => {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as { regions: string[]; functions: Record<string, { regions?: string[] }> };
    expect(vercel.regions).toEqual(['bom1']);
    const pinned = Object.entries(vercel.functions).filter(([, value]) => value.regions);
    expect(pinned).toEqual([['api/tiktok-ads-relay.ts', { maxDuration: 60, regions: ['sin1'] }]]);
    expect(readFileSync('api/tiktok-ads-relay.ts', 'utf8')).toContain("regions: ['sin1']");
    expect(readFileSync('api/tiktok-ads-relay.ts', 'utf8')).toContain("export default isolatedHandler(relayNodeRoute(");
  });

  it('serves the relay only while TikTok ads or TikTok engagement are on, in the always-on core module', () => {
    const on = { ...adPlatformCapability, platforms: { ...adPlatformCapability.platforms, tiktok: { ...adPlatformCapability.platforms.tiktok, adsEnabled: true } } };
    expect(tiktokAdsRelayPathEnabled(TIKTOK_ADS_RELAY_PATH, { APP_TIKTOK_ENABLED: 'true' }, on)).toBe(true);
    expect(tiktokAdsRelayPathEnabled(TIKTOK_ADS_RELAY_PATH, {}, on)).toBe(false);
    expect(tiktokAdsRelayPathEnabled(`${TIKTOK_ADS_RELAY_PATH}/x`, { APP_TIKTOK_ENABLED: 'true' }, on)).toBe(false);
    // Kept off today: config/ad-platforms.json has TikTok ads off.
    expect(apiPathEnabled(TIKTOK_ADS_RELAY_PATH)).toBe(false);
    // An internal hop signed with this deployment's own secret: each caller is gated by its own module
    // (/api/tiktok-ads under paid ads, /api/marketing-engagement under marketing), so the relay is not.
    expect(moduleForApiPath(TIKTOK_ADS_RELAY_PATH)).toBe('core');
    expect(moduleForApiPath('/api/tiktok-ads')).toBe('paid_ads');
    // Marketing Engagement's TikTok comments open it too, and only with their own switch and the environment flag.
    const engagementOn = { ...marketingEngagementCapability, platforms: { ...marketingEngagementCapability.platforms, tiktok: { comments: true } } };
    expect(tiktokAdsRelayPathEnabled(TIKTOK_ADS_RELAY_PATH, { APP_MKT_ENGAGEMENT_PLATFORMS_ENABLED: 'true' }, adPlatformCapability, engagementOn)).toBe(true);
    expect(tiktokAdsRelayPathEnabled(TIKTOK_ADS_RELAY_PATH, {}, adPlatformCapability, engagementOn)).toBe(false);
    expect(tiktokAdsRelayPathEnabled(TIKTOK_ADS_RELAY_PATH, { APP_MKT_ENGAGEMENT_PLATFORMS_ENABLED: 'true' }, adPlatformCapability)).toBe(false);
  });

  it('carries an engagement request only while its own rule is on: the relay\'s guard runs the engagement permits again', () => {
    const list = new URL('https://business-api.tiktok.com/open_api/v1.3/business/comment/list/?business_id=b1&video_id=v1&max_count=50');
    const env = { APP_MKT_ENGAGEMENT_PLATFORMS_ENABLED: 'true' };
    const engagementOn = { ...marketingEngagementCapability, platforms: { ...marketingEngagementCapability.platforms, tiktok: { comments: true } } };
    expect(permitsMarketingEngagementPlatform(list, 'GET', 'tiktok', env, engagementOn)).toBe(true);
    expect(permitsMarketingEngagementPlatform(list, 'GET', 'tiktok', env, marketingEngagementCapability)).toBe(false);
    // Engagement on opens no ads call.
    expect(permitsMarketingEngagementPlatform(new URL('https://business-api.tiktok.com/open_api/v1.3/campaign/create/'), 'POST', 'tiktok', env, engagementOn)).toBe(false);
  });

  it('wires the relay beneath the network guard, so permits see the real TikTok address first', () => {
    const source = readFileSync('api/_lib/networkIsolation.ts', 'utf8');
    expect(source).toContain('guardedFetch(relayTikTokAds(globalThis.fetch.bind(globalThis)), deploymentOrigin()');
  });
});

describe('relay client', () => {
  it('leaves every other request, and TikTok calls off Vercel or in sin1, to the original fetch', async () => {
    const original = vi.fn(async () => new Response('direct'));
    for (const [env, url] of [
      [mumbai, 'https://open.tiktokapis.com/v2/post/publish/creator_info/query/'],
      [mumbai, 'https://graph.facebook.com/v26.0/me'],
      [singapore, reportUrl],
      [{ APP_CONNECT_STATE_SECRET: secret }, reportUrl],
    ] as const) {
      const response = await relayTikTokAds(original as unknown as typeof fetch, { env, origin: () => origin })(new URL(url), { method: 'GET' });
      expect(await response.text()).toBe('direct');
    }
    // A relative address is left to the original fetch and the guard, exactly as before.
    expect(await (await relayTikTokAds(original as unknown as typeof fetch, { env: mumbai, origin: () => origin })('/api/version')).text()).toBe('direct');
    expect(original).toHaveBeenCalledTimes(5);
    expect(original.mock.calls.every(call => !String((call as unknown[])[0]).includes(TIKTOK_ADS_RELAY_PATH))).toBe(true);
  });

  it('sends a TikTok ads call from Mumbai to its own relay, signed, and hands back TikTok\'s answer', async () => {
    const { client, original, handlerFetch, relayHops } = wired(async () => tiktokJson({ code: 0, data: { list: [] } }, 200));
    const controller = new AbortController();
    const response = await client(new URL(reportUrl), { method: 'GET', headers: { 'Access-Token': 'token_synthetic' }, signal: controller.signal });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ code: 0, data: { list: [] } });
    expect(original).toHaveBeenCalledTimes(1);
    const hop = relayHops[0]!;
    expect(hop.url).toBe(`${origin}${TIKTOK_ADS_RELAY_PATH}`);
    expect(hop.method).toBe('POST');
    expect(hop.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    const text = await hop.text();
    expect(hop.headers.get(TIKTOK_ADS_RELAY_SIGNATURE_HEADER)).toBe(await signTikTokAdsRelay(secret, text));
    expect(JSON.parse(text)).toEqual({ v: 1, ts: now, method: 'GET', url: reportUrl, headers: { 'access-token': 'token_synthetic' }, body: null });
    expect((original.mock.calls[0] as unknown[])[1]).toMatchObject({ redirect: 'manual', signal: controller.signal });
    // The relay calls TikTok with the same address, method and headers, and never follows a redirect.
    const [target, init] = handlerFetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(target)).toBe(reportUrl);
    expect(init).toMatchObject({ method: 'GET', headers: { 'access-token': 'token_synthetic' }, redirect: 'manual' });
    expect(init.body).toBeUndefined();
  });

  it('passes TikTok\'s own refusals through unchanged', async () => {
    const { client } = wired(async () => tiktokJson({ code: 40100, message: 'Too many requests' }, 429));
    const response = await client(new URL(reportUrl), { method: 'GET', headers: { 'Access-Token': 'token_synthetic' } });
    expect(response.status).toBe(429);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await response.json()).toEqual({ code: 40100, message: 'Too many requests' });
  });

  it('carries the advertiser sign-in token swap and the advertiser read through the relay', async () => {
    const { client, handlerFetch } = wired(async url => url.pathname.endsWith('/oauth2/access_token/')
      ? tiktokJson({ code: 0, data: { access_token: 'token_synthetic', advertiser_ids: ['123'], scope: [4] } })
      : tiktokJson({ code: 0, data: { list: [{ advertiser_id: '123', name: 'Advertiser', currency: 'SAR', timezone: 'Asia/Riyadh', status: 'STATUS_ENABLE' }] } }));
    const env = { ...mumbai, APP_TIKTOK_ADS_APP_ID: 'app_synthetic', APP_TIKTOK_ADS_SECRET: 'secret_synthetic' };
    const exchanged = await exchangeTikTokAuthCode('code_synthetic', { fetch: client, env, permit: () => true });
    expect(exchanged).toEqual({ token: 'token_synthetic', advertiserIds: ['123'], scopes: ['4'] });
    const advertisers = await readTikTokAdvertisers('token_synthetic', ['123'], { fetch: client, env, permit: () => true });
    expect(advertisers).toEqual([{ advertiserId: '123', name: 'Advertiser', currency: 'SAR', timezone: 'Asia/Riyadh', status: 'STATUS_ENABLE' }]);
    const [swapUrl, swap] = handlerFetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(swapUrl)).toBe('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/');
    expect(swap).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/json' } });
    expect(JSON.parse(String(swap.body))).toEqual({ app_id: 'app_synthetic', secret: 'secret_synthetic', auth_code: 'code_synthetic' });
    const [readUrl, read] = handlerFetch.mock.calls[1] as unknown as [URL, RequestInit];
    expect(readUrl.pathname).toBe('/open_api/v1.3/advertiser/info/');
    expect(read).toMatchObject({ method: 'GET', headers: { 'access-token': 'token_synthetic' } });
  });

  it('fails like a network error when the relay does not answer with TikTok\'s reply', async () => {
    for (const relayAnswer of [
      new Response('{"error":"bad_signature"}', { status: 401 }),
      new Response('{"error":"tiktok_unreachable"}', { status: 502 }),
      new Response('not json', { status: 200 }),
      Response.json({ status: 99, body: '', contentType: null }),
      Response.json({ status: 200, body: {}, contentType: null }),
    ]) {
      const client = relayTikTokAds((async () => relayAnswer) as typeof fetch, { env: mumbai, origin: () => origin, now: () => now });
      await expect(client(new URL(reportUrl), { method: 'GET', headers: { 'Access-Token': 't' } })).rejects.toBeInstanceOf(TikTokAdsRelayError);
    }
  });

  it('refuses what a TikTok ads call never sends, before anything leaves', async () => {
    const original = vi.fn(async () => new Response('{}'));
    const client = relayTikTokAds(original as unknown as typeof fetch, { env: mumbai, origin: () => origin, now: () => now });
    const refused = async (input: string | URL | Request, init: RequestInit, code: string) =>
      expect(client(input as never, init)).rejects.toMatchObject({ code });
    await refused(new URL(reportUrl), { method: 'GET', headers: { 'Access-Token': 't', Authorization: 'Bearer x' } }, 'header_refused');
    await refused(new URL(reportUrl), { method: 'PUT', body: '{}' }, 'method_refused');
    await refused(new URL(reportUrl), { method: 'GET', body: '{}' }, 'body_refused');
    await refused(new URL('https://business-api.tiktok.com/open_api/v1.3/x/'), { method: 'POST', body: new Blob(['x']) }, 'body_refused');
    await refused(new URL('https://business-api.tiktok.com/portal/auth'), { method: 'GET' }, 'address_refused');
    await refused(new URL('https://business-api.tiktok.com:8443/open_api/v1.3/x/'), { method: 'GET' }, 'address_refused');
    await refused(new Request(reportUrl), {}, 'request_object_refused');
    await refused(new URL(reportUrl), { method: 'POST', body: 'x'.repeat(TIKTOK_ADS_RELAY_REQUEST_LIMIT) }, 'request_too_large');
    await expect(relayTikTokAds(original as unknown as typeof fetch, { env: { VERCEL_REGION: 'bom1' }, origin: () => origin })(new URL(reportUrl), {}))
      .rejects.toMatchObject({ code: 'not_configured' });
    await expect(relayTikTokAds(original as unknown as typeof fetch, { env: mumbai, origin: () => null })(new URL(reportUrl), {}))
      .rejects.toMatchObject({ code: 'not_configured' });
    expect(original).not.toHaveBeenCalled();
  });
});

describe('relay handler (sin1)', () => {
  it('answers only a POST, only while TikTok ads are on, only in sin1, only with the secret', async () => {
    expect((await relay(new Request(`${origin}${TIKTOK_ADS_RELAY_PATH}`))).status).toBe(405);
    expect(await (await relay(await signedRequest(envelopeFor()), { enabled: () => false })).json()).toMatchObject({ code: 'tiktok_ads_relay_disabled' });
    const misplaced = await relay(await signedRequest(envelopeFor()), { env: mumbai });
    expect([misplaced.status, (await misplaced.json()).code]).toEqual([503, 'tiktok_ads_relay_wrong_region']);
    const unconfigured = await relay(await signedRequest(envelopeFor()), { env: { VERCEL_REGION: 'sin1' } });
    expect([unconfigured.status, (await unconfigured.json()).code]).toEqual([503, 'tiktok_ads_relay_not_configured']);
  });

  it('refuses an envelope another key signed, one changed after signing, or an unsigned one', async () => {
    const fetchTikTok = vi.fn(async () => tiktokJson({ code: 0 }));
    const text = JSON.stringify(envelopeFor());
    const changed = text.replace('token_synthetic', 'token_other');
    for (const request of [
      await signedRequest(envelopeFor(), { key: 'another-deployment-secret-of-32-bytes!!' }),
      await signedRequest(changed, { signature: await signTikTokAdsRelay(secret, text) }),
      await signedRequest(envelopeFor(), { signature: '' }),
    ]) {
      const response = await relay(request, { fetch: fetchTikTok as unknown as typeof fetch });
      expect([response.status, (await response.json()).code]).toEqual([401, 'bad_signature']);
    }
    expect(fetchTikTok).not.toHaveBeenCalled();
  });

  it('refuses a stale envelope', async () => {
    for (const ts of [now - 60_001, now + 60_001]) {
      const response = await relay(await signedRequest(envelopeFor({ ts })));
      expect([response.status, (await response.json()).code]).toEqual([401, 'stale_envelope']);
    }
    expect((await relay(await signedRequest(envelopeFor({ ts: now - 60_000 })))).status).toBe(200);
  });

  it('carries only TikTok ads requests, even when correctly signed', async () => {
    const fetchTikTok = vi.fn(async () => tiktokJson({ code: 0 }));
    const cases: [Record<string, unknown>, string][] = [
      [envelopeFor({ url: 'https://evil.example/open_api/v1.3/x/' }), 'address_refused'],
      [envelopeFor({ url: 'https://open.tiktokapis.com/v2/user/info/' }), 'address_refused'],
      [envelopeFor({ url: 'http://business-api.tiktok.com/open_api/v1.3/x/' }), 'address_refused'],
      [envelopeFor({ url: 'https://user:pw@business-api.tiktok.com/open_api/v1.3/x/' }), 'address_refused'],
      [envelopeFor({ url: 'https://business-api.tiktok.com/portal/auth' }), 'address_refused'],
      [envelopeFor({ url: 'not a url' }), 'bad_envelope'],
      [envelopeFor({ method: 'DELETE' }), 'bad_envelope'],
      [envelopeFor({ body: '{}' }), 'bad_envelope'],
      [envelopeFor({ headers: { cookie: 'x' } }), 'bad_envelope'],
      [envelopeFor({ method: 'POST', headers: { 'content-type': 'text/html' }, body: '{}' }), 'bad_envelope'],
      [envelopeFor({ headers: { 'access-token': 'a\r\nx-other: 1' } }), 'bad_envelope'],
      [{ ...envelopeFor(), extra: true }, 'bad_envelope'],
      [envelopeFor({ v: 2 }), 'bad_envelope'],
    ];
    for (const [envelope, code] of cases) {
      const response = await relay(await signedRequest(envelope), { fetch: fetchTikTok as unknown as typeof fetch });
      expect([response.status, (await response.json()).code]).toEqual([400, code]);
    }
    expect(fetchTikTok).not.toHaveBeenCalled();
  });

  it('refuses a body over the limit before checking anything else', async () => {
    const response = await relay(await signedRequest('x'.repeat(TIKTOK_ADS_RELAY_REQUEST_LIMIT + 1)));
    expect(response.status).toBe(413);
  });

  it('says plainly when TikTok did not answer or the network guard refused', async () => {
    const unreachable = await relay(await signedRequest(envelopeFor()), { fetch: (async () => { throw new TypeError('fetch failed'); }) as typeof fetch });
    expect([unreachable.status, (await unreachable.json()).code]).toEqual([502, 'tiktok_unreachable']);
    const refused = await relay(await signedRequest(envelopeFor()), { fetch: (async () => { throw new Error('External network actions are disabled for this deployment.'); }) as typeof fetch });
    expect([refused.status, (await refused.json()).code]).toEqual([503, 'egress_refused']);
    const huge = await relay(await signedRequest(envelopeFor()), { fetch: (async () => new Response('x'.repeat(4 * 1024 * 1024 + 1))) as typeof fetch });
    expect([huge.status, (await huge.json()).code]).toEqual([502, 'tiktok_answer_too_large']);
  });

  it('returns TikTok\'s status, content type and body, and stores nothing', async () => {
    const response = await relay(await signedRequest(envelopeFor({ method: 'POST', url: 'https://business-api.tiktok.com/open_api/v1.3/campaign/create/', headers: { 'access-token': 't', 'content-type': 'application/json' }, body: '{"advertiser_id":"123"}' })),
      { fetch: (async () => tiktokJson({ code: 40002, message: 'bad' }, 200)) as typeof fetch });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 200, contentType: 'application/json; charset=utf-8', body: '{"code":40002,"message":"bad"}' });
  });
});

describe('relay Node adapter', () => {
  const nodeResponse = () => {
    const state = { statusCode: 0, headers: {} as Record<string, string>, body: '' };
    return { state, res: { set statusCode(value: number) { state.statusCode = value; }, get statusCode() { return state.statusCode; }, setHeader: (k: string, v: string) => { state.headers[k] = v; }, end: (b?: string) => { state.body = b ?? ''; } } };
  };

  it('hands the exact streamed body text to the handler', async () => {
    const text = JSON.stringify(envelopeFor());
    const seen: string[] = [];
    const route = relayNodeRoute(async req => { seen.push(await req.text()); return Response.json({ ok: true }); });
    const { state, res } = nodeResponse();
    const encoded = new TextEncoder().encode(text);
    await route({ method: 'POST', url: TIKTOK_ADS_RELAY_PATH, headers: { 'content-length': String(encoded.length) },
      async *[Symbol.asyncIterator]() { yield encoded.slice(0, 10); yield encoded.slice(10); } }, res);
    expect(seen).toEqual([text]);
    expect(state.statusCode).toBe(200);
  });

  it('takes a body Vercel already read as text, and refuses an oversized stream', async () => {
    const seen: string[] = [];
    const route = relayNodeRoute(async req => { seen.push(await req.text()); return Response.json({}); });
    await route({ method: 'POST', headers: {}, body: 'exact text', async *[Symbol.asyncIterator]() { /* already read */ } }, nodeResponse().res);
    expect(seen).toEqual(['exact text']);
    const { state, res } = nodeResponse();
    await route({ method: 'POST', headers: {}, async *[Symbol.asyncIterator]() { yield new Uint8Array(TIKTOK_ADS_RELAY_REQUEST_LIMIT + 1); } }, res);
    expect(state.statusCode).toBe(413);
    expect(seen).toHaveLength(1);
  });
});
