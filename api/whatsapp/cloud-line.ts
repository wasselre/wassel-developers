import { isolatedHandler } from '../_lib/isolation.js';
/** POST /api/whatsapp/cloud-line { session }: Meta's number check, then activation. */
import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { activateCloudLine } from '../_lib/whatsappCloud/activation.js';
import { HaberchatError } from '../_lib/whatsappTypes.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    await requirePermission(req, [['technical', 'connections.manage']]);
    const input = (await req.json().catch(() => ({}))) as { session?: unknown };
    const session = typeof input.session === 'string' ? input.session : '';
    if (!/^app_[a-z0-9_]{1,48}$/.test(session)) return jsonError(400, 'session is required');
    try {
      return jsonOk(await activateCloudLine(session));
    } catch (err) {
      if (err instanceof HaberchatError) {
        const body = err.body as { code?: string; meta_phone?: string } | undefined;
        return Response.json({ error: err.message, code: body?.code ?? null, ...(body?.meta_phone ? { meta_phone: body.meta_phone } : {}) }, { status: err.status });
      }
      throw err;
    }
  });
}

export default isolatedHandler(handler);
