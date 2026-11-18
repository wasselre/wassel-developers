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

  it('forwards OAuth1 verifier only to the signed company and rejects ambiguous callbacks',async()=>{
    const response=await connectRelayHandler(request(undefined,'x_ads','&oauth_token=synthetic-token&oauth_verifier=synthetic-verifier'));
    expect(response.status).toBe(302);const destination=new URL(response.headers.get('Location')!);
    expect(destination.origin).toBe('https://example.app.wassel.re');expect(destination.searchParams.get('platform')).toBe('x_ads');
    expect(destination.searchParams.get('oauth_verifier')).toBe('synthetic-verifier');expect(destination.searchParams.has('code')).toBe(false);
    for(const suffix of ['&oauth_token=x','&oauth_token=x&oauth_verifier=y&denied=x','&oauth_token=x&oauth_verifier=y&oauth_verifier=z','&oauth_token=x&oauth_verifier=y&redirect=https://evil.example'])expect((await connectRelayHandler(request(undefined,'x_ads',suffix))).status).toBe(400);
    expect((await connectRelayHandler(request(undefined,'x_ads','&denied=synthetic-token'))).status).toBe(302);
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
