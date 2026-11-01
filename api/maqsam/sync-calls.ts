import type { IncomingMessage, ServerResponse } from 'node:http';
import { isolatedHandler } from '../_lib/isolation.js';
import { maqsamHttp, requestBody } from '../_lib/maqsamHttp.js';
import { maqsamCaller, accessiblePhone } from '../_lib/maqsamAccess.js';
import { syncMaqsam } from '../_lib/maqsamSync.js';
import { MaqsamError } from '../_lib/maqsam.js';

export const maxDuration = 60;
export async function syncAction(req: Request) {
  if (req.method === 'GET') {
    const secret = process.env.MAQSAM_SYNC_SECRET;
    if (!secret || secret.length < 32 || req.headers.get('authorization') !== `Bearer ${secret}`) throw new MaqsamError(401, 'Sync authorization required.');
    return syncMaqsam();
  }
  const { client, context } = await maqsamCaller(req, [['sales', 'conversations.view'], ['sales', 'calls.settings']]); const body = await requestBody(req);
  if (body.phone != null) return syncMaqsam(await accessiblePhone(client, body.phone));
  if (body.agent === true) {
    if (!context.email) throw new MaqsamError(409, 'A Maqsam agent mapping is required.');
    return syncMaqsam(undefined, context.email);
  }
  if (!context.is_manager) throw new MaqsamError(403, 'Sales manager access is required for account-wide sync.');
  return syncMaqsam();
}
async function handler(req: IncomingMessage, res: ServerResponse) { await maqsamHttp(req, res, ['GET','POST'], syncAction); }
export default isolatedHandler(handler);
