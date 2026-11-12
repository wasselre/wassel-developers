import { jsonError, jsonOk } from './auth.js';
import { makeServiceClient } from './serviceClient.js';
import { validLineServiceSignature } from './whatsappLineOrderCallback.js';

const MAX_PROBE_BODY = 16_384;
const SESSION = /^app_[a-z0-9_]{1,48}$/;

export async function handleWhatsAppLineProbe(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, 'POST required.');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_PROBE_BODY) return jsonError(413, 'Request too large.');
  const rawBody = await req.text();
  if (new TextEncoder().encode(rawBody).length > MAX_PROBE_BODY) return jsonError(413, 'Request too large.');
  if (!(await validLineServiceSignature(
    rawBody,
    req.headers.get('x-wassel-timestamp'),
    req.headers.get('x-wassel-signature'),
    process.env.APP_WHATSAPP_LINE_SERVICE_KEY,
  ))) return jsonError(401, 'Invalid line-service signature.');

  let input: Record<string, unknown>;
  try { input = JSON.parse(rawBody) as Record<string, unknown>; } catch { return jsonError(400, 'Invalid JSON body.'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return jsonError(400, 'Invalid JSON body.');
  const eventId = typeof input.event_id === 'string' ? input.event_id.trim() : '';
  const session = typeof input.session === 'string' ? input.session : '';
  const status = typeof input.status === 'string' ? input.status.trim() : '';
  const at = typeof input.at === 'string' ? input.at : '';
  const detail = input.detail ?? null;
  if (!eventId || eventId.length > 200 || !SESSION.test(session) || !status || status.length > 40 || !at || !Number.isFinite(Date.parse(at))) {
    return jsonError(400, 'Invalid line probe.');
  }
  if (detail !== null && (typeof detail !== 'object' || Array.isArray(detail))) return jsonError(400, 'detail must be an object.');
  const service = makeServiceClient('api:whatsapp-line-probe');
  if (!service) return jsonError(500, 'Server database settings are missing.');
  // The database records the event id and the observation together, so a replay is recognised by every
  // server instance, and a failed observation leaves the id free for the control plane's retry.
  try {
    const { data, error } = await service.rpc('app_whatsapp_line_probe_observe', {
      p_event_id: eventId, p_session: session, p_status: status, p_at: at, p_detail: detail,
    });
    if (error) {
      console.error(`[whatsapp-line] probe for ${session} was not recorded: ${error.message}`);
      return jsonError(503, 'Line state was not recorded.');
    }
    const replayed = Boolean(data && typeof data === 'object' && (data as { replayed?: unknown }).replayed === true);
    return jsonOk({ ok: true, replayed });
  } catch (err) {
    console.error(`[whatsapp-line] probe for ${session} was not recorded:`, err instanceof Error ? err.message : String(err));
    return jsonError(503, 'Line state was not recorded.');
  }
}
