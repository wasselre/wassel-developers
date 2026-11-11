import { isolatedHandler } from '../_lib/isolation.js';
import { jsonError, jsonOk, withAuth } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { scopedClient } from '../_lib/whatsappChatAccess.js';
import { onboardCloudLine } from '../_lib/whatsappCloud/onboard.js';
import { HaberchatError } from '../_lib/whatsappTypes.js';

export const config = { runtime: 'edge', regions: ['bom1'] };
const ID = /^\d{5,30}$/;

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, 'POST required.');
  return withAuth(req, async () => {
    await requirePermission(req, [['technical', 'whatsapp.official.connect']]);
    const input = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const code = typeof input?.code === 'string' ? input.code : '';
    const waba = typeof input?.waba_id === 'string' ? input.waba_id : '';
    const number = typeof input?.phone_number_id === 'string' ? input.phone_number_id : '';
    const business = typeof input?.business_id === 'string' ? input.business_id : '';
    const event = typeof input?.event === 'string' ? input.event : '';
    if (!code || code.length > 4096 || !ID.test(waba) || !ID.test(number) || !ID.test(business)
        || !['FINISH', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', 'FINISH_GRANT_ONLY_API_ACCESS'].includes(event)) {
      return jsonError(400, 'The completed Meta sign-up details are required.');
    }
    try {
      // The 30-second code is forwarded immediately and is never stored or logged.
      const line = await onboardCloudLine({ code, waba_id: waba, phone_number_id: number, business_id: business, event }, scopedClient(req));
      return jsonOk({ line });
    } catch (error) {
      if (error instanceof HaberchatError) {
        const body = error.body as { code?: string } | undefined;
        return Response.json({ error: error.message, code: body?.code ?? 'SIGNUP_FAILED' }, { status: error.status });
      }
      return jsonError(502, 'Official WhatsApp sign-up could not finish. Start again.');
    }
  });
}

export default isolatedHandler(handler);
