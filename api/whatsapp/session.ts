import { isolatedHandler } from '../_lib/isolation.js';
import { assertPairingEnabled, approvedWebhookUrl, requireRegisteredSession, verifyPairedIdentity, WhatsAppSetupError } from '../_lib/whatsappConnection.js';
/**
 * /api/whatsapp/session — admin-only WAHA session lifecycle + pairing.
 *
 *   POST  { session, action: 'create'|'start'|'restart' }
 *         'create' provisions the session on the WAHA host with a per-session
 *         webhook pointing at THIS app's /api/webhook/waha (HMAC-signed), and
 *         starts it. 'start'/'restart' operate an existing session.
 *   GET   ?session=<name>&mode=status  → { status, me, activityTs }
 *   GET   ?session=<name>&mode=qr      → image/png QR bytes for pairing
 *
 * Admin-gated through the active Alkhoyool user and administrator profile. The
 * WAHA host + API key stay server-side.
 */

import { withAuth, jsonOk, jsonError } from '../_lib/auth.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { createSession, startSession, restartSession, stopSession, requestPairingCode, getSessionStatus, getQrImage, WahaError } from '../_lib/waha.js';

export const config = {
  runtime: 'edge',
  regions: ['syd1'], // next to the Sydney database; see docs/database-region.md
};

function webhookUrl(): string {
  return approvedWebhookUrl(process.env.APP_URL);
}

async function handler(req: Request): Promise<Response> {
  return withAuth(req, async (user) => {
    // Admin gate.
    const svc = makeServiceClient('api:whatsapp-session');
    if (!svc) return jsonError(500, 'service client unavailable');
    const { data: actor, error: adminErr } = await svc.from('users').select('is_active,profiles(is_admin)').eq('auth_uid',user.userId).maybeSingle();
    if (adminErr) return jsonError(500, `admin check failed: ${adminErr.message}`);
    const profile = actor?.profiles as unknown as { is_admin?: boolean } | null;
    if (!actor?.is_active || profile?.is_admin !== true) return jsonError(403, 'WAHA session management is admin-only');

    const hmac = process.env.WAHA_WEBHOOK_SECRET;
    if (!hmac) return jsonError(500, 'WAHA_WEBHOOK_SECRET not configured');

    try {
      assertPairingEnabled();
      if (req.method === 'GET') {
        const url = new URL(req.url);
        const session = url.searchParams.get('session') ?? '';
        const mode = url.searchParams.get('mode') ?? 'status';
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
        const st = await getSessionStatus(session);
        verifyPairedIdentity(registered.expected_phone, st);
        return jsonOk(st);
      }

      if (req.method === 'POST') {
        const body = (await req.json().catch(() => ({}))) as { session?: string; action?: string };
        const session = body.session ?? '';
        const action = body.action ?? 'create';
        if (!session) return jsonError(400, 'session is required');
        const registered = await requireRegisteredSession(session, true);
        if (action === 'request-code') {
          const code = await requestPairingCode(session, registered.expected_phone);
          return Response.json(code, { headers: { 'Cache-Control': 'no-store' } });
        }
        if (action === 'create') {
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
        return jsonOk(st);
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
