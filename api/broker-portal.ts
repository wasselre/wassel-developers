import { isolatedHandler } from './_lib/isolation.js';
/**
 * /api/broker-portal — the public /brokers/<token> page (docs/sales/broker-portal.md).
 *
 *   POST {token, action: 'overview' | 'project' | 'library' | 'sign', projectId?, fileIds?}
 *   GET  ?t=<token>&f=<file id>&v=thumb|cover|full|download — opens one file
 *
 * No account: the secret link is the credential. Every step goes through
 * app_broker_portal_public (service role only), which checks the link, the broker and the
 * mandates; api/_lib/brokerPortal/portal.ts reshapes its answers for the page. A wrong,
 * withdrawn or expired link, a suspended broker or an ended mandate all answer the same 404.
 */
import { jsonError } from './_lib/auth.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { openFile, portalFailure, portalRead } from './_lib/brokerPortal/portal.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

const MAX_BODY = 16_384;

async function handler(req: Request): Promise<Response> {
  const db = makeServiceClient('api:broker-portal');
  if (req.method === 'GET') {
    if (!db) return new Response('Server database settings are missing.', { status: 500 });
    try {
      return await openFile(db, new URL(req.url));
    } catch (e) {
      console.error('[broker-portal] file open failed:', (e as Error).message);
      return new Response('Temporarily unavailable', { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  if (!db) return jsonError(500, 'Server database settings are missing.');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return jsonError(413, 'request too large');
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch (e) {
    console.error('[broker-portal] unreadable body:', (e as Error).message);
    return jsonError(400, 'invalid JSON body');
  }
  if (!body || typeof body !== 'object') return jsonError(400, 'invalid JSON body');
  try {
    return await portalRead(db, body);
  } catch (e) {
    return portalFailure(e, 'broker-portal');
  }
}

export default isolatedHandler(handler);
