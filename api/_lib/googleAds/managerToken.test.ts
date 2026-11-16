import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearManagerTokenCache, managerAccessToken } from './managerToken.js';

const env = {
  APP_GOOGLE_ADS_MANAGER_ID: '1234567890', APP_GOOGLE_ADS_MANAGER_REFRESH_TOKEN: 'synthetic-refresh',
  APP_GOOGLE_ADS_CLIENT_ID: 'synthetic-client', APP_GOOGLE_ADS_CLIENT_SECRET: 'synthetic-secret',
};

beforeEach(() => clearManagerTokenCache());

describe('Google manager access token', () => {
  it('renews once for concurrent callers and caches until five minutes before expiry', async () => {
    let now = Date.parse('2026-11-16T10:00:00Z');
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ access_token: 'synthetic-access', expires_in: 3600 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
    const options = { enabled: () => true, permit: () => true, fetcher, now: () => now };
    const [first, second] = await Promise.all([managerAccessToken(env, options), managerAccessToken(env, options)]);
    expect(first).toBe('synthetic-access');
    expect(second).toBe(first);
    expect(fetcher).toHaveBeenCalledOnce();
    await managerAccessToken(env, options);
    expect(fetcher).toHaveBeenCalledOnce();
    const [, init] = vi.mocked(fetcher).mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(String(init?.body)).toContain('grant_type=refresh_token');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    now += 3_301_000;
    await managerAccessToken(env, options);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('fails closed when its switch or exact token-exchange permit is off', async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    await expect(managerAccessToken(env, { enabled: () => false, fetcher })).rejects.toMatchObject({ status: 503, code: 'google_billing_disabled' });
    await expect(managerAccessToken(env, { enabled: () => true, permit: () => false, fetcher })).rejects.toMatchObject({ status: 503, code: 'egress_refused' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not expose or accept a malformed provider answer', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ access_token: 'synthetic-access', expires_in: 100 }), { status: 200 })) as unknown as typeof fetch;
    await expect(managerAccessToken(env, { enabled: () => true, permit: () => true, fetcher })).rejects.toMatchObject({ code: 'manager_token_unavailable' });
  });
});
