import { requireChatSession } from '../_lib/whatsappChatAccess.js';
import { pairedPhoneMatches, whatsappStructure } from '../../src/lib/whatsappSetup/config.js';
import { isolatedHandler } from '../_lib/isolation.js';
import { registeredSessions } from '../_lib/whatsappConnection.js';
/**
 * GET /api/haberchat/devices
 *
 * Returns this company's registered lines whose registry row is
 * approved for inbound, each only when its linked phone matches the registry.
 * Browser-initiated; requires a valid Supabase JWT in Authorization header.
 *
 * The compatibility URL is retained; WAHA is the provider. Other sessions and
 * mismatched phones are excluded even if the gateway key can see them.
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { listDevices, reportDevices, HaberchatError } from '../_lib/whatsappGateway.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') {
    return jsonError(405, `Method ${req.method} not allowed`);
  }
  return withAuth(req, async () => {
    await requirePermission(req, [['sales', 'conversations.view']]);
    const bindings = new Map<string, string | null>();
    const sessions = await registeredSessions();
    // A company that has not connected WhatsApp yet has no lines, which is not an error.
    if (!sessions.length) return jsonOk({ devices: [] });
    for (const session of sessions) {
      try { bindings.set(session, (await requireChatSession(session)).expected_phone); }
      catch { /* Not approved for inbound yet: never listed. */ }
    }
    if (!bindings.size) await requireChatSession(sessions[0] ?? whatsappStructure.salesSession); // the original error for the caller
    try {
      const devices = (await listDevices()).filter(d => bindings.has(d.id) && pairedPhoneMatches(bindings.get(d.id) ?? null, d.phone));
      await reportDevices(devices);
      return jsonOk({ devices });
    } catch (err) {
      if (err instanceof HaberchatError) {
        return jsonError(err.status === 401 ? 502 : err.status, err.message);
      }
      const msg = err instanceof Error ? err.message : String(err);
      return jsonError(500, msg);
    }
  });
}

export default isolatedHandler(handler);
