import { isolatedHandler } from '../_lib/isolation.js';
import { jsonError, withAuth } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { deploymentOrigin } from '../../src/lib/isolation/deployment.js';
import {
  isConnectPlatform,
  socialConnectPathEnabled,
  socialConnectPlatformEnabled,
} from '../../src/lib/isolation/socialConnect.js';
import {
  connectCodeChallenge,
  createConnectState,
  deriveConnectCodeVerifier,
  newConnectNonce,
} from '../_lib/connect/state.js';
import { buildPlatformAuthorizeUrl, ConnectPlatformError } from '../_lib/connect/platforms.js';
import { moduleRefusalMessage, requireConnectModules } from '../_lib/connect/modules.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

export async function connectStartHandler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  if (process.env.APP_CONNECT_ENABLED !== 'true' || !socialConnectPathEnabled('/api/connect/start')) {
    return jsonError(503, 'Social account Connect is disabled.');
  }
  return withAuth(req, async user => {
    await requirePermission(req, [['marketing', 'marketing.connections_manage']]);
    const body = await req.json().catch(() => null) as { platform?: unknown } | null;
    if (!isConnectPlatform(body?.platform)) return jsonError(400, 'A supported platform is required.');
    const platform = body.platform;
    if (!socialConnectPlatformEnabled(platform)) return jsonError(503, 'This platform connection is disabled.');
    const gate = await requireConnectModules(platform);
    if (!gate.ok) {
      return Response.json({ error: moduleRefusalMessage(gate), code: gate.code }, { status: gate.status, headers: { 'Cache-Control': 'no-store' } });
    }
    const origin = deploymentOrigin();
    const secret = process.env.APP_CONNECT_STATE_SECRET;
    if (!origin || !secret) return jsonError(503, 'Social account Connect is not configured.');

    try {
      const nonce = newConnectNonce();
      const state = await createConnectState({ origin, platform, uid: user.userId }, secret, undefined, nonce);
      const codeChallenge = platform === 'x' || platform === 'google_ads'
        ? await connectCodeChallenge(await deriveConnectCodeVerifier(secret, nonce))
        : undefined;
      const url = buildPlatformAuthorizeUrl(platform, state, codeChallenge);
      return Response.json({ url }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof ConnectPlatformError && error.code === 'spec_gap') {
        return jsonError(503, 'This platform connection is not available yet.');
      }
      return jsonError(503, 'Social account Connect is not configured.');
    }
  });
}

export default isolatedHandler(connectStartHandler);
