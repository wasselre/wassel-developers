import type { IncomingMessage, ServerResponse } from 'node:http';
import { isolatedHandler } from '../_lib/isolation.js';
import { maqsamHttp, requestBody } from '../_lib/maqsamHttp.js';
import { maqsamCaller } from '../_lib/maqsamAccess.js';
import { listAgents, MaqsamError } from '../_lib/maqsam.js';

export const maxDuration = 60;
export async function settingsAction(req: Request) {
  const { client, context } = await maqsamCaller(req, [['sales', 'conversations.view'], ['sales', 'calls.settings']]);
  if (!context.is_manager) return { context };
  const agents = await listAgents();
  if (req.method === 'POST') {
    const body = await requestBody(req);
    if (typeof body.userId !== 'string' || typeof body.email !== 'string' || typeof body.enabled !== 'boolean') throw new MaqsamError(400, 'Choose an app user and a Maqsam agent.');
    const email = body.email.trim().toLowerCase();
    if (!agents.some(a => a.email?.toLowerCase() === email)) throw new MaqsamError(400, 'The selected Maqsam agent does not belong to this account.');
    const { error } = await client.rpc('app_maqsam_agent_save', { p_user: body.userId, p_email: email, p_enabled: body.enabled });
    if (error) throw new MaqsamError(409, 'Agent mapping could not be saved. Check the active Sales user and existing mappings.');
  }
  const [{ data: mappings, error: mappingError }, { data: sync, error: syncError }] = await Promise.all([
    client.from('app_maqsam_agents').select('user_id,email,enabled'),
    client.from('app_maqsam_sync').select('last_success_at,last_error,window_start,window_end,page').single(),
  ]);
  if (mappingError || syncError) throw new MaqsamError(500, 'Telephony settings could not be loaded.');
  return { context, mappings, sync, agents: agents.map(a => ({ email: a.email, name: a.name, active: a.active, outgoingEnabled: a.outgoingEnabled, incomingEnabled: a.incomingEnabled === true })) };
}
async function handler(req: IncomingMessage, res: ServerResponse) { await maqsamHttp(req, res, ['GET','POST'], settingsAction); }
export default isolatedHandler(handler);
