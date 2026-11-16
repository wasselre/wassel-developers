import { isolatedHandler } from '../_lib/isolation.js';
import { jsonError, withAuth } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { disconnect } from '../_lib/socialConnections/index.js';
import { GOOGLE_REVOKE_ON_DISCONNECT_ENABLED, googleTokenBeforeDisconnect, revokeGoogleToken } from '../_lib/connect/providerRevoke.js';
import { socialConnectPathEnabled, socialConnectPlatformEnabled } from '../../src/lib/isolation/socialConnect.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

export async function disconnectWith(
  req: Request,
  { googleRevokeOnDisconnect = GOOGLE_REVOKE_ON_DISCONNECT_ENABLED }: { googleRevokeOnDisconnect?: boolean } = {},
): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  if (process.env.APP_CONNECT_ENABLED !== 'true' || !socialConnectPathEnabled('/api/connect/disconnect')) {
    return jsonError(503, 'Social account Connect is disabled.');
  }
  return withAuth(req, async () => {
    await requirePermission(req, [['marketing', 'marketing.connections_manage']]);
    const body = await req.json().catch(() => null) as { id?: unknown } | null;
    if (typeof body?.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.id)) {
      return jsonError(400, 'A registered connection is required.');
    }
    let providerToken: string | null = null;
    try {
      const service = getServiceSupabase();
      providerToken = googleRevokeOnDisconnect
        ? await googleTokenBeforeDisconnect(service, body.id, undefined, googleRevokeOnDisconnect)
        : null;
      await disconnect(service, body.id);
    } catch {
      return jsonError(503, 'The connection could not be disconnected. Try again.');
    }
    const providerRevoked = providerToken
      ? await revokeGoogleToken(providerToken, fetch, googleRevokeOnDisconnect && socialConnectPlatformEnabled('google_ads'))
      : false;
    return Response.json(googleRevokeOnDisconnect ? { disconnected: true, providerRevoked } : { disconnected: true }, { headers: { 'Cache-Control': 'no-store' } });
  });
}

export async function connectDisconnectHandler(req: Request): Promise<Response> {
  return disconnectWith(req, { googleRevokeOnDisconnect: GOOGLE_REVOKE_ON_DISCONNECT_ENABLED });
}

export default isolatedHandler(connectDisconnectHandler);
