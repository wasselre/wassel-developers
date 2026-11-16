import { afterEach, describe, expect, it, vi } from 'vitest';
import { permitsGoogleTokenRevoke, revokeGoogleToken } from './providerRevoke.js';

const endpoint = 'https://oauth2.googleapis.com/revoke';

describe('Google token revoke egress', () => {
  it('allows only POST to the exact endpoint while Google Ads Connect is on', () => {
    expect(permitsGoogleTokenRevoke(new URL(endpoint), 'POST', true)).toBe(true);
    expect(permitsGoogleTokenRevoke(new URL(endpoint), 'GET', true)).toBe(false);
    expect(permitsGoogleTokenRevoke(new URL('https://oauth2.googleapis.com/revoke/'), 'POST', true)).toBe(false);
    expect(permitsGoogleTokenRevoke(new URL(`${endpoint}?token=not-allowed`), 'POST', true)).toBe(false);
    expect(permitsGoogleTokenRevoke(new URL('https://example.test/revoke'), 'POST', true)).toBe(false);
    expect(permitsGoogleTokenRevoke(new URL(endpoint), 'POST', false)).toBe(false);
  });

  it('also refuses credentials and fragments', () => {
    expect(permitsGoogleTokenRevoke(new URL('https://user:pass@oauth2.googleapis.com/revoke'), 'POST', true)).toBe(false);
    expect(permitsGoogleTokenRevoke(new URL(`${endpoint}#token`), 'POST', true)).toBe(false);
  });
});

describe('revokeGoogleToken', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('posts the token in the form body with a five-second timeout and no URL query', async () => {
    const fetchFake = vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 200 }));
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await expect(revokeGoogleToken('refresh/token+with spaces', fetchFake)).resolves.toBe(true);
    expect(fetchFake).toHaveBeenCalledOnce();
    const [url, init] = fetchFake.mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect(new URL(String(url)).search).toBe('');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(new URLSearchParams(String(init?.body)).get('token')).toBe('refresh/token+with spaces');
    expect(timeout).toHaveBeenCalledWith(5_000);
  });

  it.each([400, 503])('reports false for provider HTTP %s', async status => {
    const fetchFake = vi.fn(async () => new Response(null, { status }));
    await expect(revokeGoogleToken('token', fetchFake)).resolves.toBe(false);
  });

  it('catches a network failure or timeout', async () => {
    const fetchFake = vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError'); });
    await expect(revokeGoogleToken('token', fetchFake)).resolves.toBe(false);
  });
});
