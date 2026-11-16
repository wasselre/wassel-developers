import { isolatedHandler } from '../_lib/isolation.js';
import { assertPairingEnabled, approvedWebhookUrl, requireRegisteredSession, verifyPairedIdentity, WhatsAppSetupError } from '../_lib/whatsappConnection.js';
/**
 * /api/whatsapp/session — WAHA session lifecycle + pairing, for holders of the
 * Technical workspace's connections.manage permission (Settings → WhatsApp).
 *
 *   POST  { session, action: 'create'|'start'|'restart' }
 *         'create' provisions the session on the WAHA host with a per-session
 *         webhook pointing at THIS app's /api/webhook/waha (HMAC-signed), and
 *         starts it. 'start'/'restart' operate an existing session.
 *   POST  { session, action: 'activate' }
 *         once the gateway reports the line WORKING on its registered phone,
 *         approves it for messaging (app_whatsapp_line_activate).
 *   GET   ?session=<name>&mode=status  → { status, me, activityTs }
 *   GET   ?session=<name>&mode=qr      → image/png QR bytes for pairing
 *
 * The WAHA host + API key stay server-side.
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { scopedClient } from '../_lib/whatsappChatAccess.js';
import { createSession, startSession, restartSession, stopSession, requestPairingCode, getSessionStatus, getQrImage, reportLine, WahaError } from '../_lib/whatsappGateway.js';
import { assertNewTenantSession, tenantPrefix, whatsappTenant } from '../_lib/whatsappTenant.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

function webhookUrl(): string {
  return approvedWebhookUrl(process.env.APP_ORIGIN);
}

async function handler(req: Request): Promise<Response> {
  return withAuth(req, async () => {
    // Directly, not through hasAnyPermission: its legacy fallback would let a failed
    // check pass for marketing roles, and a failed check here must refuse.
    const { data: allowed, error: accessError } = await scopedClient(req).rpc('app_authorize', { p_kind: 'technical', p_key: 'connections.manage' });
    if (accessError) return jsonError(503, 'Permission check is unavailable');
    if (allowed !== true) return jsonError(403, 'WAHA session management requires the connections permission');

    try {
      assertPairingEnabled();
      const tenant = whatsappTenant();
      const sessionPrefix = tenantPrefix();
      if (req.method === 'GET') {
        const url = new URL(req.url);
        const session = url.searchParams.get('session') ?? '';
        const mode = url.searchParams.get('mode') ?? 'status';
        if (mode === 'tenant') return jsonOk({ tenant, session_prefix: sessionPrefix });
        if (!session) return jsonError(400, 'session is required');
        const registered = await requireRegisteredSession(session, true);
        if (!['qr','status'].includes(mode)) return jsonError(400, 'mode must be qr or status');
        if (mode === 'qr') {
          const upstream = await getQrImage(session);
          return new Response(upstream.body, {
            status: 200,
            headers: {
              'Content-Type': upstream.headers.get('content-type') ?? 'image/png',
              'Cache-Control': 'no-store',
            },
          });
        }
        const st = await getSessionStatus(session, undefined, true);
        verifyPairedIdentity(registered.expected_phone, st);
        await reportLine(session, st.status, 'settings');
        return jsonOk({ ...st, tenant, session_prefix: sessionPrefix });
      }

      if (req.method === 'POST') {
        const body = (await req.json().catch(() => ({}))) as { session?: string; action?: string };
        const session = body.session ?? '';
        const action = body.action ?? 'create';
        if (!session) return jsonError(400, 'session is required');
        if (action === 'create') assertNewTenantSession(session);
        const registered = await requireRegisteredSession(session, true);
        if (action === 'request-code') {
          const code = await requestPairingCode(session, registered.expected_phone);
          return Response.json(code, { headers: { 'Cache-Control': 'no-store' } });
        }
        if (action === 'activate') {
          const current = await getSessionStatus(session);
          if (current.status !== 'WORKING') throw new WhatsAppSetupError(409, 'LINE_NOT_LINKED', 'Link the phone first: the line is not working yet.');
          verifyPairedIdentity(registered.expected_phone, current);
          const svc = makeServiceClient('api:whatsapp-session');
          if (!svc) return jsonError(500, 'service client unavailable');
          const { data, error } = await svc.rpc('app_whatsapp_line_activate', { p_session: session, p_phone: registered.expected_phone });
          if (error) return jsonError(500, `line activation failed: ${error.message}`);
          return jsonOk(data);
        }
        if (action === 'create') {
          // Only a new session needs the webhook signing secret: the tenant, status, QR and the other
          // actions work without it (a company on an official line has none).
          const hmac = process.env.WAHA_WEBHOOK_SECRET;
          if (!hmac) {
            return Response.json({
              error: 'Pairing a new line is not set up for this company yet (the gateway webhook secret is missing). Ask Wassel support to finish the line setup.',
              code: 'PAIRING_NOT_CONFIGURED',
            }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
          }
          await createSession(session, webhookUrl(), hmac);
        } else if (action === 'start') {
          await startSession(session);
        } else if (action === 'restart') {
          await restartSession(session);
        } else if (action === 'stop-pairing') {
          const current = await getSessionStatus(session);
          // Check again because cancellation may race successful linking.
          if (current.status !== 'WORKING') await stopSession(session);
        } else {
          return jsonError(400, `unknown action: ${action}`);
        }
        const st = await getSessionStatus(session);
        verifyPairedIdentity(registered.expected_phone, st);
        await reportLine(session, st.status, 'settings');
        return jsonOk({ ...st, tenant, session_prefix: sessionPrefix });
      }

      return jsonError(405, `Method ${req.method} not allowed`);
    } catch (err) {
      if (err instanceof WhatsAppSetupError) return Response.json({ error: err.message, code: err.code }, { status: err.status });
      if (err instanceof WahaError) return jsonError(err.status === 401 ? 502 : err.status, err.message);
      return jsonError(500, err instanceof Error ? err.message : String(err));
    }
  });
}

export default isolatedHandler(handler);
