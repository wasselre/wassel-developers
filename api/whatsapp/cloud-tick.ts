import { isolatedHandler } from '../_lib/isolation.js';
import { nodeRoute } from '../_lib/whatsappCloud/nodeRoute.js';
/**
 * POST /api/whatsapp/cloud-tick   (Authorization: Bearer APP_WA_CLOUD_TICK_SECRET)
 *
 * The official lines' timer. The database schedules it every minute while there is due work
 * (app-whatsapp-cloud-tick, migration 20261103210200) and this company's vault holds the same
 * secret. One round: flow steps that are due, then broadcast messages, then the templates of
 * each account that is due (in use by a scheduled broadcast or an active flow every 15 minutes, just before a broadcast
 * sends, in Meta's review, or six hours old; their changes raise Meta alerts, migration 20261222400000; a failing account
 * waits an hour), then official lines whose health is six hours old. Each part stops at its own time budget and leaves the rest for the
 * next minute.
 */

import { timingSafeEqual } from 'node:crypto';
import { jsonOk, jsonError } from '../_lib/auth.js';
import { sendDueBroadcasts } from '../_lib/whatsappCloud/broadcasts.js';
import { runDueFlows } from '../_lib/whatsappCloud/flows.js';
import { syncDueTemplates } from '../_lib/whatsappCloud/templates.js';
import { refreshDueHealth } from '../_lib/whatsappCloud/activation.js';
import { whatsappCloudCapability } from '../../src/lib/isolation/whatsappCloud.js';

export const config = { runtime: 'nodejs', regions: ['bom1'], maxDuration: 120 };

export function tickAuthorized(value: string | null, secret = process.env.APP_WA_CLOUD_TICK_SECRET): boolean {
  if (!secret || secret.length < 32 || !value) return false;
  const actual = Buffer.from(value);
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function part<T>(name: string, run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (err) {
    // One part failing must not stop the others; the next minute tries again.
    console.error(`[cloud-tick] ${name} failed:`, err instanceof Error ? err.message : String(err));
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  if (!tickAuthorized(req.headers.get('authorization'))) return jsonError(401, 'Unauthorized');
  const flows = await part('flows', () => runDueFlows(100));
  const broadcasts = await part('broadcasts', () => sendDueBroadcasts(60_000, 50));
  const templates = whatsappCloudCapability.templateManagementEnabled
    ? await part('templates', () => syncDueTemplates())
    : 0;
  // Lines and health: open lines whose facts from Meta are six hours old are read again (docs/whatsapp/workspace.md).
  const health = await part('health', () => refreshDueHealth(10));
  return jsonOk({ flows, broadcasts, templates, health });
}

// Vercel's Node runtime passes Node's request and response: nodeRoute adapts them.
export default isolatedHandler(nodeRoute(handler));
