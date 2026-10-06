import { isolatedHandler } from '../_lib/isolation.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { assertAgentActivated, runClaimedAgent, deliverAgentOnce, rpc } from '../_lib/alkhoyoolAgent/runtime.js';
import { authorized, bodyOf, respond, uuid } from '../_lib/alkhoyoolAgent/http.js';
export const config = { runtime: 'nodejs', maxDuration: 120 };
async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST')
        return respond(res, 405, { error: 'Method not allowed' });
    if (!authorized(req))
        return respond(res, 401, { error: 'unauthorized' });
    let body: Record<string, unknown>;
    try {
        body = await bodyOf(req);
    }
    catch {
        return respond(res, 400, { error: 'Invalid request' });
    }
    if (body.action !== 'turn' && body.action !== 'deliver')
        return respond(res, 400, { error: 'Unknown action' });
    if (Object.keys(body).some(k => !['action', 'job_id', 'token'].includes(k)) || (body.action === 'turn' && (!uuid(body.job_id) || !uuid(body.token))) || (body.action === 'deliver' && Object.keys(body).length !== 1))
        return respond(res, 400, { error: 'Invalid claim' });
    try {
        assertAgentActivated();
    }
    catch {
        return respond(res, 503, { error: 'Agent is prepared but inactive' });
    }
    const svc = getServiceSupabase();
    try {
        return respond(res, 200, body.action === 'deliver' ? await deliverAgentOnce(svc) : await runClaimedAgent(svc, { id: body.job_id as string, token: body.token as string }));
    }
    catch {
        if (body.action === 'turn')
            await rpc(svc, 'alk_wa_agent_fail', { p_job: body.job_id, p_token: body.token }).catch(() => { });
        return respond(res, 500, { error: 'Agent operation failed; inspect the review queue' });
    }
}
export default isolatedHandler(handler);
