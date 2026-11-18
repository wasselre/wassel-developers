import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectRelayHandler, relayOriginAllowed } from './index';

const secret = 'fixture-state-secret-with-at-least-32-bytes';
const nonce = 'AAAAAAAAAAAAAAAAAAAAAA';
const uid = '00000000-0000-4000-8000-000000000010';
const code = 'sensitive-documented-code';

function state(origin = 'https://example.app.wassel.re', platform = 'meta', exp = Math.floor(Date.now() / 1000) + 600) {
  const payload = Buffer.from(JSON.stringify({ v: 1, origin, platform, nonce, exp, uid })).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function request(origin?: string, platform = 'meta', suffix = `&code=${code}`) {
  const signed = state(origin, platform);
  return new Request(`https://connect.wassel.re/callback/${platform}?state=${encodeURIComponent(signed)}${suffix}`);
}

describe('Connect relay', () => {
  beforeEach(() => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    vi.stubEnv('APP_CONNECT_STATE_SECRET', secret);
    vi.stubEnv('CONNECT_ALLOWED_ORIGINS', '');
  });

  afterEach(() => vi.unstubAllEnvs());

  async function xStart(token = 'synthetic-token', signed = state(undefined, 'x_ads')) {
    return connectRelayHandler(new Request(`https://connect.wassel.re/start/x_ads?state=${encodeURIComponent(signed)}&oauth_token=${token}`));
  }
  async function xCallback(suffix: string, cookie?: string) {
    return connectRelayHandler(new Request(`https://connect.wassel.re/callback/x_ads?${suffix}`, { headers: cookie ? { Cookie: cookie } : {} }));
  }

  it('uses a fixed OAuth1 callback and a secure token-specific browser state cookie', async () => {
    const start = await xStart();
    expect(start.status).toBe(302);
    expect(new URL(start.headers.get('Location')!).origin).toBe('https://api.x.com');
    const cookie = start.headers.get('Set-Cookie')!;
    expect(cookie).toMatch(/^__Host-wassel-x-ads-[a-f0-9]{64}=/);
    expect(cookie).toContain('Path=/; Secure; HttpOnly; SameSite=Lax');
    expect(cookie).not.toContain('Domain=');
    expect(cookie).toMatch(/Max-Age=[1-6][0-9]{0,2};/);
    const response = await xCallback('oauth_token=synthetic-token&oauth_verifier=synthetic-verifier', cookie.split(';')[0]);
    expect(response.status).toBe(302);
    const destination = new URL(response.headers.get('Location')!);
    expect(destination.origin).toBe('https://example.app.wassel.re');
    expect(destination.searchParams.get('platform')).toBe('x_ads');
    expect(destination.searchParams.get('state')).toBe(cookie.split(';')[0]!.split('=')[1]);
    expect(destination.searchParams.get('oauth_verifier')).toBe('synthetic-verifier');
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it('rejects missing, mismatched, duplicate, expired and forged OAuth1 cookie state', async () => {
    const cookie = (await xStart()).headers.get('Set-Cookie')!.split(';')[0]!;
    const suffix = 'oauth_token=synthetic-token&oauth_verifier=synthetic-verifier';
    expect((await xCallback(suffix)).status).toBe(400);
    expect((await xCallback(suffix.replace('synthetic-token', 'another-token'), cookie)).status).toBe(400);
    expect((await xCallback(suffix, `${cookie}; ${cookie}`)).status).toBe(400);
    const name = cookie.slice(0, cookie.indexOf('='));
    for (const signed of [state(undefined, 'x_ads', 1), state('https://evil.example', 'x_ads'), `${state(undefined, 'x_ads')}.forged`, state(undefined, 'meta')]) {
      expect((await xCallback(suffix, `${name}=${signed}`)).status).toBe(400);
      expect((await xStart('synthetic-token', signed)).status).toBe(400);
    }
    for (const extra of ['&state=forged', '&denied=synthetic-token', '&oauth_verifier=duplicate', '&redirect=https://evil.example']) {
      expect((await xCallback(`${suffix}${extra}`, cookie)).status).toBe(400);
    }
    expect((await xStart('synthetic-token&oauth_token=duplicate')).status).toBe(400);
  });

  it('keeps concurrent OAuth1 requests independent and returns denial to the signed company', async () => {
    const first = (await xStart()).headers.get('Set-Cookie')!.split(';')[0]!;
    const second = (await xStart('other-token')).headers.get('Set-Cookie')!.split(';')[0]!;
    expect(first.split('=')[0]).not.toBe(second.split('=')[0]);
    const denied = await xCallback('denied=synthetic-token', `${first}; ${second}`);
    expect(denied.status).toBe(302);
    expect(new URL(denied.headers.get('Location')!).searchParams.get('denied')).toBe('synthetic-token');
    expect((await xCallback('oauth_token=other-token&oauth_verifier=other-verifier', `${first}; ${second}`)).status).toBe(302);
    expect((await xCallback('denied=&oauth_token=other-token&oauth_verifier=other-verifier', second)).status).toBe(400);
  });

  it('forwards only TikTok advertiser auth_code, never code, for tiktok_ads (tiktok.md §3.2)', async () => {
    const req = request(undefined, 'tiktok_ads', `&code=portal-code&auth_code=${code}&id=1701890905779201`);
    const response = await connectRelayHandler(req);
    expect(response.status).toBe(302);
    const destination = new URL(response.headers.get('Location')!);
    expect(destination.pathname).toBe('/api/connect/callback');
    expect(destination.searchParams.get('platform')).toBe('tiktok_ads');
    expect(destination.searchParams.get('auth_code')).toBe(code);
    expect(destination.searchParams.has('code')).toBe(false);
    expect(destination.searchParams.has('id')).toBe(false);
    expect((await connectRelayHandler(request(undefined, 'tiktok_ads', '&code=only-code'))).status).toBe(400);
  });

  it('redirects a valid company state to its own callback', async () => {
    const req = request();
    const response = await connectRelayHandler(req);
    expect(response.status).toBe(302);
    const destination = new URL(response.headers.get('Location')!);
    expect(destination.origin).toBe('https://example.app.wassel.re');
    expect(destination.pathname).toBe('/api/connect/callback');
    expect(destination.searchParams.get('platform')).toBe('meta');
    expect(destination.searchParams.get('code')).toBe(code);
    expect(destination.searchParams.get('state')).toBe(new URL(req.url).searchParams.get('state'));
  });

  it('allows an explicitly listed additional HTTPS origin', async () => {
    vi.stubEnv('CONNECT_ALLOWED_ORIGINS', 'https://connections.example.test');
    const response = await connectRelayHandler(request('https://connections.example.test'));
    expect(response.status).toBe(302);
    expect(new URL(response.headers.get('Location')!).origin).toBe('https://connections.example.test');
  });

  it('refuses an unknown origin without reflecting code or state in HTML', async () => {
    const req = request('https://unknown.example.test');
    const response = await connectRelayHandler(req);
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain('تعذر إكمال الربط');
    expect(html).toContain('Connection could not be completed');
    expect(html).not.toContain(code);
    expect(html).not.toContain(new URL(req.url).searchParams.get('state')!);
  });

  it('refuses HTTP, paths and userinfo even when an allowlist contains them', async () => {
    for (const origin of ['http://example.app.wassel.re', 'https://example.app.wassel.re/path', 'https://user@example.app.wassel.re']) {
      vi.stubEnv('CONNECT_ALLOWED_ORIGINS', origin);
      const response = await connectRelayHandler(request(origin));
      expect(response.status).toBe(400);
      expect(await response.text()).not.toContain(code);
    }
  });

  it('refuses forged, expired and cross-platform state', async () => {
    const forged = request();
    const forgedUrl = new URL(forged.url);
    const signed = forgedUrl.searchParams.get('state')!;
    forgedUrl.searchParams.set('state', `${signed.slice(0, -1)}${signed.endsWith('A') ? 'B' : 'A'}`);
    expect((await connectRelayHandler(new Request(forgedUrl))).status).toBe(400);

    const expired = state();
    const expiredUrl = new URL(request().url);
    expiredUrl.searchParams.set('state', expired);
    const originalNow = Date.now;
    Date.now = () => (Math.floor(originalNow() / 1000) + 601) * 1000;
    try {
      expect((await connectRelayHandler(new Request(expiredUrl))).status).toBe(400);
    } finally {
      Date.now = originalNow;
    }

    const wrongPlatformUrl = new URL(request('https://example.app.wassel.re', 'tiktok').url);
    wrongPlatformUrl.pathname = '/callback/meta';
    expect((await connectRelayHandler(new Request(wrongPlatformUrl))).status).toBe(400);
  });

  it('forwards provider error parameters without requiring a code', async () => {
    const response = await connectRelayHandler(request(undefined, 'meta', '&error=access_denied&error_reason=user_denied&error_description=Permissions+error'));
    expect(response.status).toBe(302);
    const destination = new URL(response.headers.get('Location')!);
    expect(destination.searchParams.get('error')).toBe('access_denied');
    expect(destination.searchParams.get('error_reason')).toBe('user_denied');
    expect(destination.searchParams.get('error_description')).toBe('Permissions error');
    expect(destination.searchParams.has('code')).toBe(false);
  });

  it('refuses while disabled or unconfigured and never echoes the code', async () => {
    vi.stubEnv('APP_CONNECT_ENABLED', 'false');
    const disabled = await connectRelayHandler(request());
    expect(disabled.status).toBe(503);
    expect(await disabled.text()).not.toContain(code);
    vi.stubEnv('APP_CONNECT_ENABLED', 'true');
    vi.stubEnv('APP_CONNECT_STATE_SECRET', '');
    expect((await connectRelayHandler(request())).status).toBe(503);
  });

  it('validates canonical origins independently of the signature check', () => {
    expect(relayOriginAllowed('https://example.app.wassel.re')).toBe(true);
    expect(relayOriginAllowed('https://deep.example.app.wassel.re')).toBe(false);
    expect(relayOriginAllowed('https://custom.example.test', 'https://custom.example.test')).toBe(true);
    expect(relayOriginAllowed('http://custom.example.test', 'http://custom.example.test')).toBe(false);
  });
});
