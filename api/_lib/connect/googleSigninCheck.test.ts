import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  checkGoogleSignins,
  GOOGLE_SIGNIN_CHECK_LIMIT,
  GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS,
  googleSigninCheckAuthorized,
  googleSigninCheckHttp,
} from './googleSigninCheck';
import { RefreshConnectionError } from './refresh';

const SECRET = 's'.repeat(40);
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

/** A fake service client that records the one list query the check makes. */
function client(rows: Record<string, unknown>[], options: { error?: boolean } = {}) {
  const calls: unknown[][] = [];
  const query = {
    select: (...args: unknown[]) => { calls.push(['select', ...args]); return query; },
    eq: (...args: unknown[]) => { calls.push(['eq', ...args]); return query; },
    not: (...args: unknown[]) => { calls.push(['not', ...args]); return query; },
    order: (...args: unknown[]) => { calls.push(['order', ...args]); return query; },
    limit: async (...args: unknown[]) => {
      calls.push(['limit', ...args]);
      return options.error ? { data: null, error: { message: 'down' } } : { data: rows, error: null };
    },
  };
  const from = vi.fn((table: string) => { calls.push(['from', table]); return query; });
  return { db: { from } as unknown as SupabaseClient, calls };
}

const get = (headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }, method = 'GET') =>
  new Request('https://app.invalid/api/connect/google-signin-check', { method, headers });

describe('daily Google sign-in check (board E9)', () => {
  it('reads only connected Google logins that hold a key, oldest check first, at most the limit', async () => {
    const { db, calls } = client([]);
    await checkGoogleSignins(db, { refresh: vi.fn() });
    expect(calls).toEqual([
      ['from', 'app_social_connections'],
      ['select', 'id'],
      ['eq', 'platform', 'google_ads'],
      ['eq', 'account_kind', 'login'],
      ['eq', 'health', 'connected'],
      ['not', 'token_secret_name', 'is', null],
      ['order', 'last_checked_at', { ascending: true, nullsFirst: true }],
      ['limit', GOOGLE_SIGNIN_CHECK_LIMIT],
    ]);
  });

  it('renews each sign-in once with a margin that always claims a one-hour Google token', async () => {
    const { db } = client([{ id: A }, { id: B }]);
    const refresh = vi.fn(async () => ({ token: 't', expiresAt: null, refreshed: true }));
    const result = await checkGoogleSignins(db, { refresh });
    expect(GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS).toBeGreaterThan(3600);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenNthCalledWith(1, db, A, { marginSeconds: GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS });
    expect(refresh).toHaveBeenNthCalledWith(2, db, B, { marginSeconds: GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS });
    expect(result).toEqual({ checked: 2, healthy: 2, needs_reconnect: 0, unavailable: 0 });
  });

  it('counts a refused grant (refresh.ts deleted the key and revoked it) apart from a temporary failure, and keeps going', async () => {
    const { db } = client([{ id: A }, { id: B }, { id: C }, { id: 7 }]);
    const refresh = vi.fn(async (_db: SupabaseClient, id: string) => {
      if (id === A) throw new RefreshConnectionError('needs_reconnect');
      if (id === B) throw new RefreshConnectionError('unavailable');
      return { token: 't', expiresAt: null, refreshed: true };
    });
    const result = await checkGoogleSignins(db, { refresh });
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ checked: 3, healthy: 1, needs_reconnect: 1, unavailable: 1 });
  });

  it('counts an unexpected error as temporary, never as refused', async () => {
    const { db } = client([{ id: A }]);
    const result = await checkGoogleSignins(db, { refresh: vi.fn(async () => { throw new Error('boom'); }) });
    expect(result).toEqual({ checked: 1, healthy: 0, needs_reconnect: 0, unavailable: 1 });
  });

  it('passes the token options through and lets a smaller limit apply', async () => {
    const { db, calls } = client([{ id: A }]);
    const refresh = vi.fn(async () => ({ token: 't', expiresAt: null, refreshed: true }));
    const fetcher = vi.fn() as unknown as typeof fetch;
    await checkGoogleSignins(db, { refresh, limit: 3, fetch: fetcher, env: { APP_CONNECT_ENABLED: 'true' } });
    expect(calls.at(-1)).toEqual(['limit', 3]);
    expect(refresh).toHaveBeenCalledWith(db, A, { fetch: fetcher, env: { APP_CONNECT_ENABLED: 'true' }, marginSeconds: GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS });
  });

  it('throws when the sign-ins cannot be read', async () => {
    const { db } = client([], { error: true });
    await expect(checkGoogleSignins(db, { refresh: vi.fn() })).rejects.toThrow('Google sign-ins could not be read.');
  });
});

describe('the check route', () => {
  it('accepts only the exact bearer CRON_SECRET of 32+ characters', () => {
    expect(googleSigninCheckAuthorized(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(googleSigninCheckAuthorized(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(googleSigninCheckAuthorized(SECRET, SECRET)).toBe(false);
    expect(googleSigninCheckAuthorized(null, SECRET)).toBe(false);
    expect(googleSigninCheckAuthorized('Bearer short', 'short')).toBe(false);
    expect(googleSigninCheckAuthorized(`Bearer ${SECRET}`, undefined)).toBe(false);
  });

  it('refuses a missing or wrong secret with 401 before reading anything', async () => {
    const db = vi.fn();
    for (const headers of [{}, { authorization: 'Bearer wrong' }]) {
      const response = await googleSigninCheckHttp(get(headers), { secret: SECRET, client: db });
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect(db).not.toHaveBeenCalled();
  });

  it('refuses anything but GET with 405', async () => {
    const db = vi.fn();
    const response = await googleSigninCheckHttp(get(undefined, 'POST'), { secret: SECRET, client: db });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
    expect(db).not.toHaveBeenCalled();
  });

  it('answers and logs the counts only, never an id or token', async () => {
    const { db } = client([{ id: A }, { id: B }]);
    const log = vi.fn();
    const refresh = vi.fn(async (_db: SupabaseClient, id: string) => {
      if (id === B) throw new RefreshConnectionError('needs_reconnect');
      return { token: 'secret-access-token', expiresAt: null, refreshed: true };
    });
    const response = await googleSigninCheckHttp(get(), { secret: SECRET, client: () => db, refresh, log });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ checked: 2, healthy: 1, needs_reconnect: 1, unavailable: 0 });
    expect(log).toHaveBeenCalledWith('google_signin_check {"checked":2,"healthy":1,"needs_reconnect":1,"unavailable":0}');
    const written = JSON.stringify(body) + JSON.stringify(log.mock.calls);
    for (const leak of [A, B, 'secret-access-token']) expect(written).not.toContain(leak);
  });

  it('answers 503 when the sign-ins cannot be read, so the scheduler shows a failed run', async () => {
    const { db } = client([], { error: true });
    const log = vi.fn();
    const response = await googleSigninCheckHttp(get(), { secret: SECRET, client: () => db, refresh: vi.fn(), log });
    expect(response.status).toBe(503);
    expect(log).toHaveBeenCalledWith('google_signin_check {"error":"unavailable"}');
  });
});
