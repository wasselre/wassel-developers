import type { SupabaseClient } from '@supabase/supabase-js';
import { connectionToken } from '../socialConnections/index.js';
import { refreshPlatformConnection, RefreshConnectionError, type RefreshConnectionOptions } from './refresh.js';

export { RefreshConnectionError } from './refresh.js';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/**
 * The connection that holds the token for `id`: itself, or for a client's Google Ads customer (which holds no
 * token, 20261112301600) the Google login it came from. Null when that login is missing.
 */
export async function tokenHolder(client: SupabaseClient, id: string): Promise<{ id: string; platform: string } | null> {
  const { data, error } = await client.from('app_social_connections')
    .select('id,platform,account_kind,mode,parent_external_id').eq('id', id).single();
  const row = record(data);
  if (error || typeof row.id !== 'string' || typeof row.platform !== 'string') return null;
  if (row.platform !== 'google_ads' || row.account_kind !== 'customer' || row.mode !== 'client_owned') {
    return { id: row.id, platform: row.platform };
  }
  if (typeof row.parent_external_id !== 'string' || !row.parent_external_id) return null;
  const login = await client.from('app_social_connections')
    .select('id,platform').eq('platform', 'google_ads').eq('account_kind', 'login').eq('external_id', row.parent_external_id).single();
  const parent = record(login.data);
  return login.error || typeof parent.id !== 'string' ? null : { id: parent.id, platform: 'google_ads' };
}

/**
 * B13: the one server-side step adapters take before using a stored X, Google or Snapchat (B14) token. It resolves the token
 * holder, and renews the grant when it has expired or has less than five minutes left (single-flight, see
 * refreshPlatformConnection). Other platforms return their stored token unchanged. Throws
 * RefreshConnectionError: `needs_reconnect` (the row says so now) or `unavailable` (temporary).
 */
export async function freshConnectionToken(
  client: SupabaseClient,
  id: string,
  options: RefreshConnectionOptions = {},
): Promise<string> {
  const holder = await tokenHolder(client, id);
  if (!holder) throw new RefreshConnectionError('needs_reconnect');
  if (holder.platform !== 'x' && holder.platform !== 'google_ads' && holder.platform !== 'snapchat') {
    const token = await connectionToken(client, holder.id);
    if (!token) throw new RefreshConnectionError('needs_reconnect');
    return token;
  }
  return (await refreshPlatformConnection(client, holder.id, options)).token;
}
