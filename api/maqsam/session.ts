import type { IncomingMessage, ServerResponse } from 'node:http';
import { isolatedHandler } from '../_lib/isolation.js';
import { maqsamHttp, requestBody } from '../_lib/maqsamHttp.js';
import { maqsamCaller, accessiblePhone } from '../_lib/maqsamAccess.js';
import { autoLoginUrl, listAgents, MaqsamError } from '../_lib/maqsam.js';

export const maxDuration = 60;
export async function sessionAction(req: Request) {
  const { client, context } = await maqsamCaller(req, [['sales', 'conversations.view']]);
  if (!context.email) throw new MaqsamError(409, 'Your app account needs a Maqsam agent mapping in Sales settings.');
  const body = req.method === 'GET' ? {} : await requestBody(req);
  const phone = body.phone == null ? undefined : await accessiblePhone(client, body.phone);
  const agent = (await listAgents()).find(a => a.email?.toLowerCase() === context.email);
  if (!agent?.active) throw new MaqsamError(409, 'Your mapped Maqsam agent is inactive.');
  const status = { email: context.email, incomingEnabled: agent.incomingEnabled === true, outgoingEnabled: agent.outgoingEnabled === true, state: typeof agent.state === 'string' ? agent.state : agent.state?.state ?? 'Unknown' };
  if (req.method === 'GET') return status;
  if (phone && !agent.outgoingEnabled) throw new MaqsamError(409, 'Outbound calling is disabled for your Maqsam agent.');
  if (!phone && !agent.incomingEnabled) throw new MaqsamError(409, 'Incoming calls are disabled for your Maqsam agent.');
  // Login token creation does not place a call. Auto-dial runs once in the user-opened dialer.
  return { url: await autoLoginUrl(context.email, phone), expiresIn: 60, agent: context.email, status };
}
async function handler(req: IncomingMessage, res: ServerResponse) { await maqsamHttp(req, res, ['GET','POST'], sessionAction); }
export default isolatedHandler(handler);
