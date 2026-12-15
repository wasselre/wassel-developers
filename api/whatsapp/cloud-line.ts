import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/whatsapp/cloud-line { session }: Meta's number check, then activation.
 * POST /api/whatsapp/cloud-line { session, action: 'health' }: Meta's facts read again, nothing activated. The people
 *      who see official lines (Technical `connections.manage` or `whatsapp.official.connect`); the lines page calls it
 *      for an open line whose health is older than six hours.
 * GET  /api/whatsapp/cloud-line?view=readiness: whether every official sign-up prerequisite is in
 *      place (names only, never a value). Technical `whatsapp.official.connect`, the people who
 *      press Connect with Facebook, so the same key opens the check that says whether it can work.
 */
import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { scopedClient } from '../_lib/whatsappChatAccess.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { readinessFor } from '../_lib/whatsappCloud/readiness.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { activateCloudLine, refreshCloudLineHealth } from '../_lib/whatsappCloud/activation.js';
import { HaberchatError } from '../_lib/whatsappTypes.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

async function handler(req: Request): Promise<Response> {
  if (req.method === 'GET') {
    if (new URL(req.url).searchParams.get('view') !== 'readiness') return jsonError(400, 'view=readiness is required');
    return withAuth(req, async () => {
      await requirePermission(req, [['technical', 'whatsapp.official.connect']]);
      const readiness = await readinessFor(scopedClient(req), getServiceSupabase() as unknown as Parameters<typeof readinessFor>[1]);
      return Response.json(readiness, { headers: { 'Cache-Control': 'no-store' } });
    });
  }
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async () => {
    const input = (await req.json().catch(() => ({}))) as { session?: unknown; action?: unknown };
    const health = input.action === 'health';
    if (input.action !== undefined && !health) return jsonError(400, 'action must be health');
    await requirePermission(req, health ? [['technical', 'connections.manage'], ['technical', 'whatsapp.official.connect']] : [['technical', 'connections.manage']]);
    const session = typeof input.session === 'string' ? input.session : '';
    if (!/^app_[a-z0-9_]{1,48}$/.test(session)) return jsonError(400, 'session is required');
    try {
      return jsonOk(health ? { health: await refreshCloudLineHealth(session) } : await activateCloudLine(session));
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
