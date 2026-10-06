/** Compatibility endpoint: enqueue persisted inbound only. No legacy generic responder. */
import { isolatedHandler } from '../_lib/isolation.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { authorized, bodyOf, respond } from '../_lib/alkhoyoolAgent/http.js';
import { rpc } from '../_lib/alkhoyoolAgent/runtime.js';
import agent from '../../config/whatsapp-agent.json';
import whatsapp from '../../config/whatsapp.json';
export const config = { runtime: 'nodejs', maxDuration: 30 };
async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST')
        return respond(res, 405, { error: 'Method not allowed' });
    if (!authorized(req))
        return respond(res, 401, { error: 'unauthorized' });
    if (!agent.enabled || !whatsapp.aiRepliesEnabled)
        return respond(res, 503, { error: 'Agent inactive' });
    try {
        const b = await bodyOf(req);
        if (Object.keys(b).some(k => !['session', 'message_id'].includes(k)) || typeof b.session !== 'string' || !/^alkhoyool_[a-z0-9_]{1,48}$/.test(b.session) || typeof b.message_id !== 'string' || b.message_id.length > 300)
            return respond(res, 400, { error: 'Invalid persisted event' });
        return respond(res, 200, await rpc(getServiceSupabase(), 'alk_wa_agent_enqueue', { p_session: b.session, p_message: b.message_id }));
    }
    catch {
        return respond(res, 500, { error: 'Intake failed' });
    }
}
export default isolatedHandler(handler);
