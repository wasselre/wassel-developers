import type { SupabaseClient } from '@supabase/supabase-js';
import { socialConnectPlatformEnabled } from '../../../src/lib/isolation/socialConnect.js';
import { connectionOAuthToken } from '../socialConnections/index.js';

export function permitsGoogleTokenRevoke(
  url: URL,
  method: string,
  enabled = socialConnectPlatformEnabled('google_ads'),
): boolean {
  return enabled && method === 'POST' && url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/revoke'
    && url.search === '' && !url.username && !url.password && !url.hash;
}

export async function googleTokenBeforeDisconnect(
  client: SupabaseClient,
  id: string,
  enabled = socialConnectPlatformEnabled('google_ads'),
): Promise<string | null> {
  try {
    if (!enabled) return null;
    const { data, error } = await client.from('app_social_connections')
      .select('platform,account_kind,mode').eq('id', id).single();
    if (error || data?.platform !== 'google_ads' || data.account_kind !== 'login' || data.mode !== 'client_owned') return null;
    const stored = await connectionOAuthToken(client, id);
    return stored?.refreshToken || stored?.token || null;
  } catch {
    return null;
  }
}

export async function revokeGoogleToken(token: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetchImpl('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(5_000),
    });
    return response.status === 200;
  } catch {
    return false;
  }
}
