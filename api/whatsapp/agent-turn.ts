import { isolatedHandler } from '../_lib/isolation.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { assertAgentActivated, runClaimedAgent, deliverAgentOnce, runAgentTick, rpc } from '../_lib/appAgent/runtime.js';
import { authorized, bodyOf, respond, tickAuthorized, uuid } from '../_lib/appAgent/http.js';
/**
 * POST /api/whatsapp/agent-turn
 *
 * - The database timer (app-wa-agent-tick, migration 20261112500004): `Authorization: Bearer
 *   APP_WA_AGENT_TICK_SECRET`, body `{"action":"tick"}`. One round of turns, follow-ups and
 *   deliveries (runAgentTick). The timer posts only while app_wa_agent_due() and the vault hold
 *   work and the secret.
 * - A runner with `x-app-agent-secret` (APP_WHATSAPP_AGENT_SECRET): one claimed turn, or one
 *   delivery, as before. The Fly polling worker that used it is retired.
 *
 * Either way it opens only while config/whatsapp-agent.json and config/whatsapp.json allow it
 * (whatsappPathEnabled, assertAgentActivated).
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };
async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // The tick's time budget counts from here, not from when its work begins.
    const startedAt = Date.now();
    if (req.method !== 'POST')
        return respond(res, 405, { error: 'Method not allowed' });
    const runner = authorized(req);
    const timer = !runner && tickAuthorized(req);
    if (!runner && !timer)
        return respond(res, 401, { error: 'unauthorized' });
    let body: Record<string, unknown>;
    try {
        body = await bodyOf(req);
    }
    catch {
        return respond(res, 400, { error: 'Invalid request' });
    }
    // The timer's bearer may only ask for a tick; the runner's secret keeps its two actions.
    if (timer ? body.action !== 'tick' : body.action !== 'turn' && body.action !== 'deliver')
        return respond(res, 400, { error: 'Unknown action' });
    if (Object.keys(body).some(k => !['action', 'job_id', 'token'].includes(k)) || (body.action === 'turn' && (!uuid(body.job_id) || !uuid(body.token))) || (body.action !== 'turn' && Object.keys(body).length !== 1))
        return respond(res, 400, { error: 'Invalid claim' });
    try {
        assertAgentActivated();
    }
    catch {
        return respond(res, 503, { error: 'Agent is prepared but inactive' });
    }
    const svc = getServiceSupabase();
    try {
        if (body.action === 'tick')
            return respond(res, 200, await runAgentTick(svc, { startedAt }));
        return respond(res, 200, body.action === 'deliver' ? await deliverAgentOnce(svc) : await runClaimedAgent(svc, { id: body.job_id as string, token: body.token as string }));
    }
    catch {
        if (body.action === 'turn')
            await rpc(svc, 'app_wa_agent_fail', { p_job: body.job_id, p_token: body.token }).catch(() => { });
        return respond(res, 500, { error: 'Agent operation failed; inspect the review queue' });
    }
}
export default isolatedHandler(handler);
