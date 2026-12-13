import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/whatsapp/cloud-read  { session, phone }
 *
 * Marks the customer's latest message on an official line as read when a person opens the
 * conversation: the customer sees the blue ticks. Authorised like a send, since the customer
 * sees it.
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { authorizeWhatsappSend } from '../_lib/whatsappSendAuth.js';
import { classifyGraphError, markReadRequest } from '../_lib/whatsappCloud/graph.js';
import { cloudLineBySession } from '../_lib/whatsappCloud/lines.js';
import { refusalFor } from '../_lib/whatsappCloud/send.js';
import { tokenForLine } from '../_lib/whatsappCloud/token.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    const input = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const session = typeof input?.session === 'string' ? input.session : '';
    const phone = typeof input?.phone === 'string' ? input.phone : '';
    if (!session || !phone) return jsonError(400, 'session and phone are required');
    const auth = await authorizeWhatsappSend({ req, user, phone, source: 'other', replyLine: session });
    if (!auth.ok) return jsonError(auth.status, auth.error);
    const line = await cloudLineBySession(session);
    if (!line?.active) return jsonError(404, 'This is not an active official line');
    const token = await tokenForLine(line);
    if (!token) return jsonError(503, 'This official line has no token');

    const { data, error } = await getServiceSupabase().from('chat_messages').select('id')
      .eq('chat_wid', auth.chatWid).eq('device_id', line.session).eq('flow', 'in').like('id', 'wamid.%')
      .order('date', { ascending: false }).limit(1);
    if (error) return jsonError(500, `Messages could not be read: ${error.message}`);
    const latest = (data as Array<{ id: string }>)[0]?.id;
    if (!latest) return jsonOk({ read: false });

    const request = markReadRequest({ token }, line.phoneNumberId, latest);
    const response = await fetch(request.url, request.init);
    if (!response.ok) {
      const refusal = refusalFor(classifyGraphError(response.status, await response.json().catch(() => null)));
      return Response.json({ error: refusal.message, code: refusal.code }, { status: refusal.status });
    }
    return jsonOk({ read: true, message_id: latest });
  });
}

export default isolatedHandler(handler);
