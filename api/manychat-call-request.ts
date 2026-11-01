import { isolatedHandler } from './_lib/isolation.js';
/**
 * POST /api/manychat-call-request — ManyChat's External Request from the bot
 * (docs/bot-call-tasks.md). Body: { event, contact_id, project_id? } where event
 * is location | register_interest | visit_request | call_request; or, from an
 * ad's automation (docs/ad-attribution.md), { event: "ad", contact_id, tag_id }.
 *
 * There is no secret: the request only says "look at this contact now". The
 * route reads the contact from ManyChat's own API (getInfo: its tags and
 * fields) and the database acts only when ManyChat shows the tag or field
 * behind the event (for "ad": a linked ad tag), so a forged request cannot make
 * a task. Switched off in the database (Settings → Sales → Bot call tasks; for
 * "ad", no linked ads) nothing is read from ManyChat; the database also caps
 * the requests per minute.
 */
import type { IncomingMessage, ServerResponse } from 'http';
import { jsonOk, jsonError } from './_lib/auth.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { manychatTags as binding } from '../config/runtimeBindings.js';
import { manychatTagsClient, manychatTagsKey, ManyChatTagError } from './_lib/manychatTags/client.js';
import { readNodeBodyLimited, PayloadTooLargeError, sendPayloadTooLarge } from './_lib/httpBody.js';
import { parseCallRequest } from './_lib/manychatTags/callRequest.js';

export const config = { runtime: 'nodejs', maxDuration: 20 };

async function handle(body: string): Promise<Response> {
  let input: unknown;
  try { input = JSON.parse(body || '{}'); } catch { return jsonError(400, 'invalid JSON body'); }
  const req = parseCallRequest(input);
  if (!req) return jsonError(400, 'Unsupported request.');
  const svc = makeServiceClient('api:manychat-call-request');
  if (!svc) return jsonError(500, 'Server database settings are missing.');

  const ad = req.event === 'ad';
  const gate = ad ? await svc.rpc('app_ad_lead_gate') : await svc.rpc('app_bot_call_gate', { p_event: req.event });
  if (gate.error) return jsonError(500, 'Unable to check the settings now.');
  if (gate.data !== 'ok') return jsonOk({ ok: true, outcome: gate.data });

  const key = manychatTagsKey();
  if (!binding.tagWritesEnabled || process.env[binding.enableEnvironmentVariable] !== 'true' || !key)
    return Response.json({ error: 'Reading ManyChat contacts is not switched on.', code: 'CAPABILITY_DISABLED' }, { status: 503 });
  let contact;
  try { contact = await manychatTagsClient(key).subscriberInfo(req.contactId); }
  catch (e) {
    const status = e instanceof ManyChatTagError && e.status === 429 ? 429 : 502;
    return Response.json({ error: e instanceof ManyChatTagError ? e.message : 'ManyChat did not respond.' }, { status });
  }
  const { data, error } = ad
    ? await svc.rpc('app_ad_lead_request', { p: { contact_id: req.contactId, tag_id: req.tagId, contact } })
    : await svc.rpc('app_bot_call_request', { p: { event: req.event, contact_id: req.contactId, project_id: req.projectId, contact } });
  if (error) return jsonError(500, 'Unable to record the request now.');
  return jsonOk({ ok: true, outcome: (data as { outcome?: string } | null)?.outcome ?? null });
}

async function handler(nodeReq: IncomingMessage, nodeRes: ServerResponse): Promise<void> {
  let resp: Response;
  if (nodeReq.method !== 'POST') resp = jsonError(405, 'POST required');
  else {
    let body: string;
    try { body = (await readNodeBodyLimited(nodeReq, 4_096)).toString('utf8'); }
    catch (err) {
      if (err instanceof PayloadTooLargeError) return sendPayloadTooLarge(nodeRes, err.limitBytes);
      throw err;
    }
    resp = await handle(body);
  }
  nodeRes.statusCode = resp.status;
  for (const [k, v] of resp.headers) nodeRes.setHeader(k, v);
  nodeRes.setHeader('Cache-Control', 'no-store');
  nodeRes.end(Buffer.from(await resp.arrayBuffer()));
}

export default isolatedHandler(handler);
