import { prepareWhatsAppMediaAccess } from '../../_lib/whatsappChatAccess.js';
import { isolatedHandler } from '../../_lib/isolation.js';
/**
 * GET /api/haberchat/files/:id[?deviceId=<24-hex>]
 *
 * Stream a Haberchat-hosted media file back to the browser. Haberchat
 * has two file namespaces:
 *  - Account-scoped  (no deviceId): files we uploaded via POST /files.
 *    Used by the Chat Templates flow.
 *  - Device-scoped   (deviceId set): media on a delivered message
 *    (Haberchat transcodes audio/video when sending, and inbound media
 *    lives here too). Used when rendering message bubbles.
 *
 * The browser decides which path to take — MessageBubble passes the
 * conversation's device_id so bubble-media resolves correctly;
 * ChatTemplateFormPage (if it ever needs to re-download) passes no
 * deviceId so the template's own uploaded file resolves. MessageBubble
 * also sends the conversation id as `X-Chat-Wid` (a header, so phone-based
 * ids stay out of URLs and request logs); it only speeds up the check.
 *
 * The Token header is added server-side so the browser never holds it.
 */

import { withAuth, jsonError } from '../../_lib/auth.js';
import { requirePermission } from '../../_lib/workspaceAccess.js';
import { discardPrefetch, downloadFile, prefetchFile, HaberchatError } from '../../_lib/whatsappGateway.js';

// Beside the database, the callers and the WAHA gateway (Doha), all near Mumbai: the
// bytes are most of the wait, and the access check is one parallel round trip
// to the database. See docs/database-region.md.
export const config = {
  runtime: 'edge',
  regions: ['bom1'],
};

/** The conversation the browser shows the file in: chooses what the check reads first, grants nothing. */
function chatHint(req: Request): string | undefined {
  const chat = req.headers.get('X-Chat-Wid')?.trim();
  return chat && chat.length <= 200 ? chat : undefined;
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return jsonError(405, `Method ${req.method} not allowed`);
  }
  const url = new URL(req.url);
  const match = url.pathname.match(/\/api\/haberchat\/files\/([^/]+)\/?$/);
  let fileId = '';
  let badPath: unknown;
  try { fileId = match?.[1] ? decodeURIComponent(match[1]) : ''; }
  catch (error) { badPath = error; }
  const deviceId = url.searchParams.get('deviceId') || undefined;

  // Start the access reads and the gateway download now, while withAuth checks
  // the token: the request then waits for one round trip to the database rather
  // than one per read. The bytes go out only after every check has passed.
  const access = fileId ? prepareWhatsAppMediaAccess(req, fileId, deviceId, chatHint(req)) : null;
  const early = access && /^bearer\s+\S/i.test(req.headers.get('Authorization') ?? '') ? prefetchFile(fileId) : undefined;
  let delivered = false;
  const response = await withAuth(req, async () => {
    if (badPath) throw badPath;
    await requirePermission(req, [['sales', 'conversations.view']]);
    if (!access) return jsonError(400, 'fileId is missing from path');

    await access();
    delivered = true;
    try {
      const upstream = await downloadFile(fileId, deviceId, early);
      // Copy through content-type + size + cache headers. Haberchat URLs
      // resolve to immutable file content so a long private cache is
      // safe and saves repeat round-trips when the user scrolls back up.
      const headers = new Headers();
      const ct = upstream.headers.get('content-type');
      if (ct) headers.set('Content-Type', ct);
      const cl = upstream.headers.get('content-length');
      if (cl) headers.set('Content-Length', cl);
      headers.set('Cache-Control', 'private, max-age=86400, immutable');
      return new Response(upstream.body, { status: 200, headers });
    } catch (err) {
      if (err instanceof HaberchatError) {
        return jsonError(err.status === 401 ? 502 : err.status, err.message);
      }
      return jsonError(500, err instanceof Error ? err.message : String(err));
    }
  });
  if (!delivered) discardPrefetch(early);
  return response;
}

export default isolatedHandler(handler);
