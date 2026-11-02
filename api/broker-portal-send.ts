import { isolatedHandler } from './_lib/isolation.js';
/**
 * POST /api/broker-portal-send — what an outside broker does on the portal (docs/sales/broker-portal.md).
 *
 *   {token, action: 'message', projectId}            → {message: {ar, en} | null, tracked, can_send}
 *       the broker's own project message, with tracked links that follow the broker's access
 *   {token, action: 'unit-link', projectId, unitId}  → {ok, url} — a customer page for one unit
 *   {token, action: 'register', projectId, clientName, clientPhone, note?} → {ok, status: 'pending'}
 *       a request a person reviews; it entitles the broker to nothing by itself
 *   {token, action: 'send', …}                       → {ok: false, reason: 'sending_off'}
 *       sending from the company's line for a broker is not switched on
 *
 * No account: the secret link is the credential, checked by app_broker_portal_public, which also
 * bounds how many links one broker can make (60 an hour) and requests (30 a day).
 */
import { jsonError } from './_lib/auth.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { portalFailure, portalSend } from './_lib/brokerPortal/portal.js';
import { deploymentOrigin } from '../src/lib/isolation/deployment.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

const MAX_BODY = 16_384;

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  const db = makeServiceClient('api:broker-portal-send');
  if (!db) return jsonError(500, 'Server database settings are missing.');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return jsonError(413, 'request too large');
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch (e) {
    console.error('[broker-portal-send] unreadable body:', (e as Error).message);
    return jsonError(400, 'invalid JSON body');
  }
  if (!body || typeof body !== 'object') return jsonError(400, 'invalid JSON body');
  try {
    return await portalSend(db, body, deploymentOrigin() ?? new URL(req.url).origin);
  } catch (e) {
    return portalFailure(e, 'broker-portal-send');
  }
}

export default isolatedHandler(handler);
