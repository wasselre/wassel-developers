import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/whatsapp/cloud-send  { session, phone, template: { name, language, params }, reference }
 *
 * Sends an approved template from the inbox on an official line: what a person sends once
 * 24 hours have passed since the customer last wrote. The send is authorised and recorded
 * like the composer's (authorizeWhatsappSend, recordOutboundMessage), and a flow running in
 * the conversation stops, as it does when a person writes.
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { authorizeWhatsappSend, recordOutboundMessage } from '../_lib/whatsappSendAuth.js';
import { HaberchatError } from '../_lib/whatsappTypes.js';
import { stopFlowsForPerson } from '../_lib/whatsappCloud/flows.js';
import { cloudLineBySession } from '../_lib/whatsappCloud/lines.js';
import { sendCloudTemplate } from '../_lib/whatsappCloud/send.js';
import { appUserIdFor } from '../_lib/appUser.js';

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
    const reference = typeof input?.reference === 'string' && /^[A-Za-z0-9_:.-]{8,120}$/.test(input.reference) ? input.reference : null;
    const template = input?.template as { name?: unknown; language?: unknown; params?: unknown } | undefined;
    if (!session || !phone || !reference || typeof template?.name !== 'string' || typeof template.language !== 'string') {
      return jsonError(400, 'session, phone, reference and a template are required');
    }
    const params = Array.isArray(template.params) ? template.params.filter((p): p is string => typeof p === 'string').slice(0, 20) : [];

    const auth = await authorizeWhatsappSend({ req, user, phone, source: 'composer' });
    if (!auth.ok) return jsonError(auth.status, auth.error);
    const line = await cloudLineBySession(session);
    if (!line) return jsonError(404, 'This is not an official line');

    try {
      const sent = await sendCloudTemplate(line, phone, { name: template.name, language: template.language, bodyParams: params }, reference);
      await recordOutboundMessage({
        chatWid: auth.chatWid, deviceId: line.session, body: `[${template.name}] ${params.join(' · ')}`.trim(),
        reference, messageWid: sent.wid, outcome: 'accepted', sendSource: 'template', sentBy: user.userId,
      });
      try {
        await stopFlowsForPerson(line.session, auth.chatWid, await appUserIdFor(user.userId));
      } catch (err) {
        // The template went; a flow left running is reported, not a failed send.
        console.error('[cloud-send] stopping the flow failed:', err instanceof Error ? err.message : String(err));
      }
      return jsonOk(sent);
    } catch (err) {
      if (err instanceof HaberchatError) {
        const body = err.body as { code?: string } | undefined;
        return Response.json({ error: err.message, code: body?.code ?? null }, { status: err.status });
      }
      throw err;
    }
  });
}

export default isolatedHandler(handler);
