import { shapeOf } from '../../src/lib/whatsappCloud/templateParts.js';
import { isolatedHandler } from '../_lib/isolation.js';
/**
 * POST /api/whatsapp/cloud-flow
 *   { action: 'publish', id, version }           switch a flow's saved version on (automations.manage)
 *   { action: 'start', flow_id, session, phone } start a flow by hand in a conversation (as a send)
 *
 * Publishing checks the flow here, with the same checks the builder shows, so nothing broken
 * ever runs: a step pointing nowhere, too many buttons, a loop that never waits.
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { authorizeWhatsappSend } from '../_lib/whatsappSendAuth.js';
import { HaberchatError } from '../_lib/whatsappTypes.js';
import { requirePermission } from '../_lib/workspaceAccess.js';
import { appUserIdFor } from '../_lib/appUser.js';
import { uuidV5FromWidSync } from '../_lib/chatIngest.js';
import { startFlowByPerson } from '../_lib/whatsappCloud/flows.js';
import { cloudLineBySession, cloudLines } from '../_lib/whatsappCloud/lines.js';
import { checkFlow, checkTriggers } from '../../src/lib/whatsappFlows/validate.js';
import type { FlowGraph, FlowTrigger } from '../../src/lib/whatsappFlows/types.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    const input = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    try {
      if (input?.action === 'publish') {
        await requirePermission(req, [['sales', 'automations.manage']]);
        const id = typeof input.id === 'string' ? input.id : '';
        const version = typeof input.version === 'number' ? input.version : -1;
        const db = getServiceSupabase();
        const { data, error } = await db.from('app_whatsapp_flows').select('graph, triggers, version, sessions').eq('id', id).maybeSingle();
        if (error) return jsonError(500, `The flow could not be read: ${error.message}`);
        const flow = data as { graph: FlowGraph; triggers: FlowTrigger[]; version: number; sessions?: string[] | null } | null;
        if (!flow) return jsonError(404, 'Flow not found');
        if (flow.version !== version) return Response.json({ error: 'The flow changed since it was opened. Reload it.', code: 'version_mismatch' }, { status: 409 });
        const check = checkFlow(flow.graph);
        const problems = [...check.errors, ...checkTriggers(flow.triggers), ...(await templateStepsChanged(flow.graph, flow.sessions ?? []))];
        if (problems.length > 0) return Response.json({ error: 'Fix the flow before switching it on', code: 'FLOW_PROBLEMS', problems }, { status: 422 });
        // updated_by references users(id): the person's own id, never the login's.
        const actor = await appUserIdFor(user.userId, db);
        if (!actor) return jsonError(403, 'Active account required');
        const { data: published, error: publishError } = await db.rpc('app_whatsapp_flow_publish', { p_id: id, p_version: version, p_user: actor });
        if (publishError) return Response.json({ error: publishError.message, code: publishError.message === 'version_mismatch' ? 'version_mismatch' : null }, { status: 409 });
        return jsonOk(published);
      }
      if (input?.action === 'start') {
        const phone = typeof input.phone === 'string' ? input.phone : '';
        const session = typeof input.session === 'string' ? input.session : '';
        const flowId = typeof input.flow_id === 'string' ? input.flow_id : '';
        const auth = await authorizeWhatsappSend({ req, user, phone, source: 'workflow' });
        if (!auth.ok) return jsonError(auth.status, auth.error);
        const line = await cloudLineBySession(session);
        if (!line?.active) return jsonError(404, 'This is not an active official line');
        const runId = await startFlowByPerson(flowId, line, auth.chatWid, uuidV5FromWidSync(auth.chatWid));
        return jsonOk({ run_id: runId });
      }
      return jsonError(400, 'Unknown action');
    } catch (err) {
      if (err instanceof HaberchatError) {
        const body = err.body as { code?: string } | undefined;
        return Response.json({ error: err.message, code: body?.code ?? null }, { status: err.status });
      }
      throw err;
    }
  });
}

/** A template step whose values were filled for what the template asked before (its shape) waits to be filled again. */
async function templateStepsChanged(graph: FlowGraph, sessions: string[]): Promise<Array<{ node: string; code: 'template_changed' }>> {
  if (!Array.isArray(graph?.nodes)) return [];
  const steps = graph.nodes.filter((n): n is Extract<FlowGraph['nodes'][number], { type: 'template' }> => n.type === 'template' && typeof n.shape === 'string');
  if (steps.length === 0) return [];
  const { data, error } = await getServiceSupabase().from('app_whatsapp_templates').select('waba_id, name, language, components').in('name', [...new Set(steps.map((s) => s.name))]);
  if (error) throw new Error(`Templates: ${error.message}`);
  // Only the accounts of the flow's lines (none named: every line).
  const lines = (await cloudLines()).filter((l) => sessions.length === 0 || sessions.includes(l.session));
  const accounts = new Set(lines.map((l) => l.wabaId));
  const rows = ((data ?? []) as Array<{ waba_id: string; name: string; language: string; components: unknown }>).filter((r) => accounts.has(r.waba_id));
  return steps.filter((s) => {
    const shapes = rows.filter((r) => r.name === s.name && r.language === s.language).map((r) => shapeOf(r.components));
    return shapes.length > 0 && !shapes.includes(s.shape!);
  }).map((s) => ({ node: s.id, code: 'template_changed' as const }));
}

export default isolatedHandler(handler);
