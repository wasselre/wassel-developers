import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/whatsapp/cloud-line  { session }
 *
 * Checks an official line with Meta and activates it, for holders of the Technical
 * workspace's connections.manage permission (Settings → WhatsApp). The line must be saved
 * (app_whatsapp_cloud_line_save) and opened (app_whatsapp_pairing_set) first. Meta is asked
 * about the line's phone number id with this company's own token; the line is activated
 * only when Meta's number is the registered phone (app_whatsapp_cloud_line_activate).
 *
 * Returns the line and what Meta said: name, name review, quality and messaging limit.
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { scopedClient } from '../_lib/whatsappChatAccess.js';
import { classifyGraphError, phoneNumberInfoRequest, registryPhone } from '../_lib/whatsappCloud/graph.js';
import { cloudLineBySession } from '../_lib/whatsappCloud/lines.js';
import { refusalFor } from '../_lib/whatsappCloud/send.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

interface NumberFacts {
  display_phone_number?: unknown;
  verified_name?: unknown;
  name_status?: unknown;
  quality_rating?: unknown;
  messaging_limit_tier?: unknown;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    // Directly, as /api/whatsapp/session does: a failed check here must refuse.
    const { data: allowed, error: accessError } = await scopedClient(req).rpc('app_authorize', { p_kind: 'technical', p_key: 'connections.manage' });
    if (accessError) return jsonError(503, 'Permission check is unavailable');
    if (allowed !== true) return jsonError(403, 'Official WhatsApp lines require the connections permission');

    const input = (await req.json().catch(() => ({}))) as { session?: unknown };
    const session = typeof input.session === 'string' ? input.session : '';
    if (!/^app_[a-z0-9_]{1,48}$/.test(session)) return jsonError(400, 'session is required');

    const line = await cloudLineBySession(session);
    if (!line) return jsonError(404, 'No official line has this name');
    if (!line.open) return jsonError(409, 'Open the line in Settings before checking it with Meta');
    const token = process.env.APP_WA_CLOUD_TOKEN;
    if (!token) return jsonError(503, 'This deployment has no token for its official line');

    const request = phoneNumberInfoRequest({ token }, line.phoneNumberId);
    const response = await fetch(request.url, request.init);
    const facts = (await response.json().catch(() => null)) as NumberFacts | null;
    if (!response.ok) {
      const refusal = refusalFor(classifyGraphError(response.status, facts));
      return Response.json({ error: refusal.message, code: refusal.code }, { status: refusal.status });
    }
    const phone = registryPhone(facts?.display_phone_number);
    if (!phone) return jsonError(502, 'Meta did not say which number this is');
    if (phone !== line.expectedPhone) {
      return Response.json({ error: 'Meta\'s number is not the phone registered for this line', code: 'NUMBER_MISMATCH', meta_phone: phone }, { status: 409 });
    }

    const svc = makeServiceClient('api:whatsapp-cloud-line');
    if (!svc) return jsonError(500, 'service client unavailable');
    const { data, error } = await svc.rpc('app_whatsapp_cloud_line_activate', {
      p_session: session,
      p_phone: phone,
      p_phone_number_id: line.phoneNumberId,
      p_facts: {
        verified_name: text(facts?.verified_name),
        name_status: text(facts?.name_status),
        quality_rating: text(facts?.quality_rating),
        messaging_limit: text(facts?.messaging_limit_tier),
      },
    });
    if (error) return jsonError(500, `line activation failed: ${error.message}`);
    return jsonOk(data);
  });
}

export default isolatedHandler(handler);
