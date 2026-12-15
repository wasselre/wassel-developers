import { isolatedHandler } from '../_lib/isolation.js';
import { jsonError, jsonOk, withAuth } from '../_lib/auth.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { scopedClient } from '../_lib/whatsappChatAccess.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { estimateCloudBroadcast, scheduleCloudBroadcast, unscheduleCloudBroadcast } from '../_lib/whatsappCloud/broadcastBilling.js';
import { HaberchatError } from '../_lib/whatsappTypes.js';

export const config = { runtime: 'edge', regions: ['bom1'] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, 'POST required.');
  return withAuth(req, async () => {
    await requirePermission(req, [['sales', 'broadcasts.send']]);
    const input = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!input) return jsonError(400, 'A JSON request is required.');
    const id = typeof input.id === 'string' ? input.id : '';
    if (!UUID.test(id) || !['estimate', 'schedule', 'unschedule'].includes(String(input.action))) return jsonError(400, 'A broadcast and action are required.');
    const caller = scopedClient(req);
    try {
      if (input.action === 'estimate') return jsonOk({ estimate: await estimateCloudBroadcast(id, caller) });
      if (input.action === 'unschedule') {
        const current = typeof input.version === 'number' && Number.isInteger(input.version) && input.version >= 0 ? input.version : null;
        if (current === null) return jsonError(400, 'A valid broadcast version is required.');
        return jsonOk({ broadcast: await unscheduleCloudBroadcast({ id, version: current }, getServiceSupabase()) });
      }
      const version = typeof input.version === 'number' && Number.isInteger(input.version) ? input.version : null;
      const at = input.scheduled_at === null || input.scheduled_at === undefined ? null : typeof input.scheduled_at === 'string' && Number.isFinite(Date.parse(input.scheduled_at)) ? new Date(input.scheduled_at).toISOString() : undefined;
      if (version === null || version < 0 || at === undefined) return jsonError(400, 'A valid broadcast version and schedule time are required.');
      const broadcast = await scheduleCloudBroadcast({ id, version, at }, caller, getServiceSupabase());
      return jsonOk({ broadcast });
    } catch (error) {
      if (error instanceof HaberchatError) {
        const body = error.body as { code?: string } | undefined;
        return Response.json({ error: error.message, code: body?.code ?? 'BROADCAST_REFUSED' }, { status: error.status });
      }
      return jsonError(409, error instanceof Error ? error.message : 'Broadcast was not scheduled.');
    }
  });
}

export default isolatedHandler(handler);
