import { timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { refreshPlatformConnection, RefreshConnectionError, type RefreshConnectionOptions } from './refresh.js';

/**
 * Board E9 (timer part, Saad's yes 6 Dec 2026): once a day, renew every connected Google sign-in once. Google
 * answers a renewal for a grant the person removed (in their Google Account's third-party connections) with
 * invalid_grant, and refresh.ts then deletes the stored key and marks the sign-in revoked (826b411b: the existing
 * `app_social_connection_disconnect`, which also revokes its Google customer rows and starts the 30-day purge
 * clock). A healthy sign-in only gets a new one-hour access token; `app_social_connection_replace_token` moves its
 * `last_checked_at`. Without this check, a removal is only noticed at the next campaign call.
 *
 * Google access tokens last one hour, so a margin of two days always claims the renewal.
 */
export const GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS = 2 * 24 * 60 * 60;
/** One run renews at most this many sign-ins, the ones checked longest ago first. */
export const GOOGLE_SIGNIN_CHECK_LIMIT = 25;

export interface GoogleSigninCheckResult {
  /** Connected Google sign-ins this run renewed or tried to. */
  checked: number;
  /** Google renewed the grant: the sign-in stays connected. */
  healthy: number;
  /** Google refused (the key is deleted and the sign-in revoked) or nothing renewable was stored. */
  needs_reconnect: number;
  /** A temporary failure (Google, network, another worker renewing). The next run tries again. */
  unavailable: number;
}

export interface GoogleSigninCheckOptions extends RefreshConnectionOptions {
  limit?: number;
  refresh?: typeof refreshPlatformConnection;
}

export async function checkGoogleSignins(client: SupabaseClient, options: GoogleSigninCheckOptions = {}): Promise<GoogleSigninCheckResult> {
  const { limit = GOOGLE_SIGNIN_CHECK_LIMIT, refresh = refreshPlatformConnection, ...refreshOptions } = options;
  const { data, error } = await client.from('app_social_connections').select('id')
    .eq('platform', 'google_ads').eq('account_kind', 'login').eq('health', 'connected')
    .not('token_secret_name', 'is', null)
    .order('last_checked_at', { ascending: true, nullsFirst: true })
    .limit(limit);
  if (error) throw new Error('Google sign-ins could not be read.');
  const result: GoogleSigninCheckResult = { checked: 0, healthy: 0, needs_reconnect: 0, unavailable: 0 };
  for (const row of (data ?? []) as { id?: unknown }[]) {
    if (typeof row.id !== 'string') continue;
    result.checked += 1;
    try {
      await refresh(client, row.id, { ...refreshOptions, marginSeconds: GOOGLE_SIGNIN_CHECK_MARGIN_SECONDS });
      result.healthy += 1;
    } catch (reason) {
      if (reason instanceof RefreshConnectionError && reason.code === 'needs_reconnect') result.needs_reconnect += 1;
      else result.unavailable += 1;
    }
  }
  return result;
}

/** A constant-time check of `Authorization: Bearer <CRON_SECRET>`, as Cloud Scheduler sends it (docs/cloud-run.md). */
export function googleSigninCheckAuthorized(value: string | null | undefined, secret = process.env.CRON_SECRET): boolean {
  if (!secret || secret.length < 32 || !value) return false;
  const actual = Buffer.from(value), expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * GET /api/connect/google-signin-check, called once a day by the company's Cloud Scheduler job with its
 * CRON_SECRET. Only TEST has that job (6 Dec 2026). Answers the counts only, never an id, name or token.
 */
export async function googleSigninCheckHttp(
  req: Request,
  options: GoogleSigninCheckOptions & { client?: () => SupabaseClient; secret?: string; log?: (line: string) => void } = {},
): Promise<Response> {
  const { client, secret, log = line => console.log(line), ...checkOptions } = options;
  if (!googleSigninCheckAuthorized(req.headers.get('authorization'), secret ?? process.env.CRON_SECRET)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });
  }
  if (req.method !== 'GET') return Response.json({ error: 'Method not allowed' }, { status: 405, headers: { ...NO_STORE, Allow: 'GET' } });
  const db = client ?? (await import('../supabaseServer.js')).getServiceSupabase;
  try {
    const result = await checkGoogleSignins(db(), checkOptions);
    log(`google_signin_check ${JSON.stringify(result)}`);
    return Response.json(result, { headers: NO_STORE });
  } catch {
    log('google_signin_check {"error":"unavailable"}');
    return Response.json({ error: 'The Google sign-in check could not run. The next run tries again.' }, { status: 503, headers: NO_STORE });
  }
}
