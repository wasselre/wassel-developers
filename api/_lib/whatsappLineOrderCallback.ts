import { jsonError, jsonOk } from './auth.js';
import { makeServiceClient } from './serviceClient.js';
import { isWhatsAppLineOrderState } from '../../src/lib/whatsappLineOrders/types.js';
import { ensureLineSession, lineOrderPairingCode, lineOrderState } from './whatsappLineOrderPairing.js';
import { WhatsAppSetupError } from './whatsappConnection.js';
import { WahaError } from './whatsappGateway.js';
import { tenantPrefix } from './whatsappTenant.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CALLBACK_BODY = 16_384;

export async function signedLineServiceHeaders(rawBody: string, secret: string, now = Date.now()): Promise<Record<string, string>> {
  const timestamp = Math.floor(now / 1000).toString();
  const key = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const hex = Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { 'Content-Type': 'application/json', 'x-wassel-timestamp': timestamp, 'x-wassel-signature': hex };
}

export async function validLineServiceSignature(
  rawBody: string,
  timestamp: string | null,
  signature: string | null,
  secret: string | undefined,
  now = Date.now(),
): Promise<boolean> {
  if (!secret || !timestamp || !/^\d{10}$/.test(timestamp) || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const at = Number(timestamp) * 1000;
  if (!Number.isFinite(at) || Math.abs(now - at) > 300_000) return false;
  try {
    const key = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const bytes = new Uint8Array(32);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(signature.slice(i * 2, i * 2 + 2), 16);
    return await globalThis.crypto.subtle.verify('HMAC', key, bytes, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  } catch {
    return false;
  }
}

/**
 * Wassel-line limits pushed by the line service from Wassel HQ (docs/whatsapp/line-orders.md, "Limits from
 * Wassel HQ"). Signed like every callback; the database keeps only a newer version, so a retry changes nothing.
 * No person calls this, so it checks no workspace permission: the signature is the access check.
 */
async function applyLineCaps(eventId: string, input: Record<string, unknown>): Promise<Response> {
  const version = input.version;
  const caps = input.caps;
  if (!eventId || eventId.length > 200 || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1
    || !caps || typeof caps !== 'object' || Array.isArray(caps)) {
    return jsonError(400, 'Invalid line limits.');
  }
  const service = makeServiceClient('api:whatsapp-line-caps');
  if (!service) return jsonError(500, 'Server database settings are missing.');
  const { data, error } = await service.rpc('app_whatsapp_line_caps_apply', { p_version: version, p_caps: caps });
  if (error) return jsonError(error.code === 'WS422' ? 422 : error.code === 'WS404' ? 404 : 500, error.code === 'WS422' ? 'Invalid line limits.' : 'The line limits could not be stored.');
  const result = (data ?? {}) as { applied?: boolean; version?: number };
  return jsonOk({ ok: true, applied: result.applied === true, version: result.version ?? version });
}

export async function handleWhatsAppLineOrderCallback(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, 'POST required.');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_CALLBACK_BODY) return jsonError(413, 'Request too large.');
  const rawBody = await req.text();
  if (new TextEncoder().encode(rawBody).length > MAX_CALLBACK_BODY) return jsonError(413, 'Request too large.');
  const timestamp = req.headers.get('x-wassel-timestamp');
  const signature = req.headers.get('x-wassel-signature');
  if (!(await validLineServiceSignature(rawBody, timestamp, signature, process.env.APP_WHATSAPP_LINE_SERVICE_KEY))) {
    return jsonError(401, 'Invalid line-service signature.');
  }
  let input: Record<string, unknown>;
  try { input = JSON.parse(rawBody) as Record<string, unknown>; } catch { return jsonError(400, 'Invalid JSON body.'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return jsonError(400, 'Invalid JSON body.');
  const eventId = typeof input.event_id === 'string' ? input.event_id.trim() : '';
  const orderId = typeof input.order_id === 'string' ? input.order_id : '';
  const detail = input.detail ?? {};
  if (input.action === 'request_pairing_code') {
    if (!eventId || eventId.length > 200 || !UUID.test(orderId)) return jsonError(400, 'Invalid pairing-code request.');
    try {
      const code = await lineOrderPairingCode(orderId);
      return Response.json(code, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof WhatsAppSetupError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
      if (error instanceof WahaError) return jsonError(error.status === 401 ? 502 : error.status, error.message);
      return jsonError(500, 'The gateway pairing code could not be requested.');
    }
  }
  if (input.action === 'order_state') {
    if (!eventId || eventId.length > 200 || !UUID.test(orderId)) return jsonError(400, 'Invalid order-state request.');
    try {
      return Response.json(await lineOrderState(orderId), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof WhatsAppSetupError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
      return jsonError(500, 'The order state could not be read.');
    }
  }
  if (input.action === 'line_caps') return applyLineCaps(eventId, input);
  if (!eventId || eventId.length > 200 || !UUID.test(orderId) || !isWhatsAppLineOrderState(input.state)) return jsonError(400, 'Invalid callback event.');
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return jsonError(400, 'detail must be an object.');
  const service = makeServiceClient('api:whatsapp-line-order-callback');
  if (!service) return jsonError(500, 'Server database settings are missing.');
  const { data, error } = await service.rpc('app_whatsapp_line_order_advance', {
    p_order: orderId,
    p_state: input.state,
    p_event_id: eventId,
    p_detail: input.state === 'registered' || input.state === 'linking'
      ? { ...detail, session_prefix: tenantPrefix() }
      : detail,
  });
  if (error) {
    const status = error.code === 'WS404' ? 404 : error.code === 'WS422' ? 422 : error.code === 'WS409' ? 409 : 500;
    return jsonError(status, error.message);
  }
  // The robot opens Linked devices next: the gateway session is created now, with no "Link phone" click in Settings.
  // A failure is only logged; the pairing-code request tries again.
  const order = (data ?? {}) as { state?: unknown; connection_session?: unknown };
  if (input.state === 'linking' && order.state === 'linking' && typeof order.connection_session === 'string' && order.connection_session) {
    try {
      await ensureLineSession(order.connection_session);
    } catch (sessionError) {
      console.error('[whatsapp-line-order] the gateway session could not be prepared', orderId, sessionError instanceof Error ? sessionError.message : String(sessionError));
    }
  }
  // A retry a Wassel person asked for after three wrong codes or two wrong PINs starts the count again.
  if ((input.state === 'waiting_for_code' || input.state === 'pin_needed') && (detail as { reset_attempts?: unknown }).reset_attempts === true) {
    const { data: reset, error: resetError } = await service.rpc('app_whatsapp_line_order_reset_attempts', { p_order: orderId });
    if (resetError) console.error('[whatsapp-line-order] the attempt count could not be reset', orderId);
    else return jsonOk({ ok: true, order: reset });
  }
  // A wrong two-step PIN: remember which attempt it was, so the client's screen can say so.
  const pinAttempt = (detail as { pin_attempt?: unknown }).pin_attempt;
  if (input.state === 'pin_needed' && typeof pinAttempt === 'number' && Number.isInteger(pinAttempt) && pinAttempt >= 1 && pinAttempt <= 10) {
    const { data: pins, error: pinError } = await service.rpc('app_whatsapp_line_order_pin_attempt', { p_order: orderId, p_attempt: pinAttempt });
    if (pinError) console.error('[whatsapp-line-order] the wrong-PIN count could not be recorded', orderId);
    else if (data && typeof data === 'object') return jsonOk({ ok: true, order: { ...(data as Record<string, unknown>), wrong_pins: pins } });
  }
  return jsonOk({ ok: true, order: data });
}
