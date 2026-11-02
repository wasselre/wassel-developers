import { isolatedHandler } from './_lib/isolation.js';
/**
 * /api/tracked-link — the public /v/<token> pages (docs/sales/broker-portal.md).
 *
 *   POST {token, action: 'page', section?, lang?}   → one section of a project link, or a unit's page
 *   POST {token, action: 'unit', unitId, lang?}     → one unit opened from the units page
 *   POST {token, action: 'track', session, events}  → records what the customer did
 *   GET  ?t=<token>&f=<file id>&v=thumb|cover|full  → opens one file
 *
 * No account: the link's token is the credential. app_tracked_link_public (service role only)
 * decides what a customer may see: the project's own facts, available units only, customer-safe
 * files only, prices only where they may show. Tracking keeps known events only, bounded, at
 * most 40 a call and 2,000 an hour per link; no address or device detail is stored.
 */
import { jsonError } from './_lib/auth.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { linkRead, openLinkFile } from './_lib/trackedLinks/page.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

const MAX_BODY = 32_768;

async function handler(req: Request): Promise<Response> {
  const db = makeServiceClient('api:tracked-link');
  if (req.method === 'GET') {
    if (!db) return new Response('Server database settings are missing.', { status: 500 });
    try {
      return await openLinkFile(db, new URL(req.url));
    } catch (e) {
      console.error('[tracked-link] file open failed:', (e as Error).message);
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
    console.error('[tracked-link] unreadable body:', (e as Error).message);
    return jsonError(400, 'invalid JSON body');
  }
  if (!body || typeof body !== 'object') return jsonError(400, 'invalid JSON body');
  try {
    return await linkRead(db, body);
  } catch (e) {
    console.error('[tracked-link] failed:', (e as Error).message);
    return jsonError(500, 'temporarily unavailable');
  }
}

export default isolatedHandler(handler);
