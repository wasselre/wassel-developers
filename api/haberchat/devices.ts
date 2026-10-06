import approved from '../../config/whatsapp.json';
import { requireChatSession } from '../_lib/whatsappChatAccess.js';
import { pairedPhoneMatches } from '../../src/lib/whatsappSetup/config.js';
import { isolatedHandler } from '../_lib/isolation.js';
/**
 * GET /api/haberchat/devices
 *
 * Returns only the registered Alkhoyool Sales session with its expected phone.
 * Browser-initiated; requires a valid Supabase JWT in Authorization header.
 *
 * The compatibility URL is retained; WAHA is the provider. Other sessions and
 * mismatched phones are excluded even if the gateway key can see them.
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { listDevices, HaberchatError } from '../_lib/whatsappGateway.js';

export const config = {
  runtime: 'edge',
};

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') {
    return jsonError(405, `Method ${req.method} not allowed`);
  }
  return withAuth(req, async () => {
    const binding = await requireChatSession(approved.salesSession);
    try {
      const devices = await listDevices();
      return jsonOk({ devices: devices.filter(d => d.id === approved.salesSession && pairedPhoneMatches(binding.expected_phone, d.phone)) });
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
