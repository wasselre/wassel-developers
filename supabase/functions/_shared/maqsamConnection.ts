// Product default from config/telephony.json (providers.maqsam.apiOriginPattern). Inlined because this file is
// bundled by both Deno and the Vercel API, which cannot take JSON import attributes;
// telephonyDefaults.test.ts fails if the two ever differ.
export const MAQSAM_API_ORIGIN_PATTERN = '^https://api\\.[a-z0-9-]+\\.maqsam\\.com$';

export type MaqsamConnection = {
  connectionId: string;
  apiOrigin: string;
  portalOrigin: string;
  clientId: string;
  clientSecret: string;
  status: string;
};

export type MaqsamLegacyEnvironment = { origin?: string; clientId?: string; clientSecret?: string };
export type MaqsamRpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export function validMaqsamOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.pathname === '/' && !url.search && !url.hash
      && new RegExp(MAQSAM_API_ORIGIN_PATTERN).test(url.origin);
  } catch { return false; }
}

export function maqsamPortalOrigin(apiOrigin: string): string {
  if (!validMaqsamOrigin(apiOrigin)) throw new Error('Invalid Maqsam API origin.');
  const url = new URL(apiOrigin);
  url.hostname = url.hostname.replace(/^api\./, 'portal.');
  return url.origin;
}

export function parseMaqsamConnection(value: unknown): MaqsamConnection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Maqsam connection is unavailable.');
  const row = value as Record<string, unknown>;
  if (row.provider !== 'maqsam' || typeof row.connection_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(row.connection_id)
    || typeof row.api_origin !== 'string' || !validMaqsamOrigin(row.api_origin)
    || typeof row.client_id !== 'string' || !row.client_id || typeof row.client_secret !== 'string' || !row.client_secret
    || typeof row.status !== 'string') throw new Error('Maqsam connection is invalid.');
  return {
    connectionId: row.connection_id, apiOrigin: row.api_origin, portalOrigin: maqsamPortalOrigin(row.api_origin),
    clientId: row.client_id, clientSecret: row.client_secret, status: row.status,
  };
}

export async function resolveMaqsamConnection(rpc: MaqsamRpc, legacy: MaqsamLegacyEnvironment = {}): Promise<MaqsamConnection> {
  let id = await rpc('app_telephony_provider_connection', { p_provider: 'maqsam' });
  if (id !== null && typeof id !== 'string') throw new Error('Maqsam connection lookup failed.');
  if (!id) {
    const origin = legacy.origin?.replace(/\/$/, '') ?? '';
    if (!validMaqsamOrigin(origin) || !legacy.clientId || !legacy.clientSecret) throw new Error('Maqsam legacy environment is incomplete.');
    id = await rpc('app_maqsam_legacy_bind', { p_origin: origin, p_client_id: legacy.clientId, p_client_secret: legacy.clientSecret });
    if (typeof id !== 'string') throw new Error('Maqsam legacy binding failed.');
  }
  const connection = parseMaqsamConnection(await rpc('app_telephony_credentials', { p_id: id }));
  if (connection.connectionId !== id) throw new Error('Maqsam connection identity mismatch.');
  return connection;
}
