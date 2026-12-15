import { isolatedHandler } from '../_lib/isolation.js';
/**
 * GET/POST /api/webhook/whatsapp-cloud
 *
 * Meta's WhatsApp Cloud API webhook for this company's official lines
 * (docs/whatsapp/official-platform.md). Each company's WhatsApp account points here
 * through Meta's callback override, so a deployment receives only its own messages.
 *
 *   GET   Meta's subscription check: echoes `hub.challenge` for APP_WA_CLOUD_VERIFY_TOKEN.
 *   POST  Messages and receipts, signed with the Wassel Messaging app secret
 *         (`X-Hub-Signature-256`, APP_WA_CLOUD_APP_SECRET), checked on the raw body
 *         before anything is read.
 *
 * A message lands in `chat_messages` and its conversation exactly as a gateway message
 * does (api/_lib/whatsappCloud/ingest.ts). A sender without a phone gets a business-scoped
 * thread. What cannot be filed (an unknown number, a closed line or an unreadable sender)
 * goes to the dead-letter queue and Meta gets
 * its 200: a retry would fail the same way. A failed write answers 503 so Meta retries;
 * the writes are idempotent on Meta's message id.
 */

import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { logWebhookReceipt } from '../_lib/activityLogger.js';
import { observeLine } from '../_lib/whatsappLine.js';
import { classifyGraphError } from '../_lib/whatsappCloud/graph.js';
import { afterInbound, afterStatus, optOutWord } from '../_lib/whatsappCloud/automation.js';
import { ingestInbound, ingestStatus } from '../_lib/whatsappCloud/ingest.js';
import { cloudLineByNumber, cloudLines, type CloudLineRecord } from '../_lib/whatsappCloud/lines.js';
import { HEALTH_FIELDS, refreshCloudLineHealth } from '../_lib/whatsappCloud/activation.js';
import { meterCloudStatus } from '../_lib/whatsappCloud/usage.js';
import { recordMetaEvent } from '../_lib/whatsappCloud/metaAlerts.js';
import { parseWebhook, subscriptionAnswer, verifySignature, type CloudEvent } from '../_lib/whatsappCloud/webhook.js';
import { queueForAgent } from '../_lib/whatsappAgentQueue.js';
import { holdsAssistant } from '../_lib/whatsappStop.js';
import { whatsappAgent as agentConfig } from '../../config/runtimeBindings.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

const MAX_BODY = 3_000_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function writeDlq(reason: string, where: string | null, payload: unknown, err?: unknown): Promise<void> {
  const { error } = await getServiceSupabase().from('haberchat_webhook_dlq').insert({
    event_type: `meta_cloud:${reason}`,
    device_wid: where,
    payload: payload as Record<string, unknown>,
    error_class: err instanceof Error ? err.name : reason,
    error_message: err instanceof Error ? err.message : reason,
  });
  if (error) console.error('[webhook.whatsapp-cloud] DLQ insert error:', error.message);
}

/** A message proves the line is up; once a minute per line is plenty. */
const lastHeartbeat = new Map<string, number>();
async function heartbeat(line: CloudLineRecord, at: string | null): Promise<void> {
  if (!at || Date.now() - (lastHeartbeat.get(line.session) ?? 0) < 60_000) return;
  lastHeartbeat.set(line.session, Date.now());
  await observeLine(getServiceSupabase(), line.session, 'WORKING', 'meta', at);
}

/**
 * Meta reported a change to an account's quality, name review or standing: its open lines' health is read again from
 * Meta (the payload itself is not trusted for the facts), at most once a minute per account and kind of change in this
 * instance. A failure is logged only. Meta sends these to the app's own callback, so this runs for the test company;
 * every company's lines are also read on the official lines' timer (refreshDueHealth).
 */
const lastHealth = new Map<string, number>();
async function refreshAccountHealth(wabaId: string, field: string): Promise<void> {
  const key = `${wabaId}:${field}`;
  if (Date.now() - (lastHealth.get(key) ?? 0) < 60_000) return;
  lastHealth.set(key, Date.now());
  try {
    for (const line of (await cloudLines()).filter((l) => l.wabaId === wabaId && l.open))
      await refreshCloudLineHealth(line.session).catch((err) => console.warn(`[webhook.whatsapp-cloud] health of ${line.session} not read:`, err instanceof Error ? err.message : String(err)));
  } catch (err) {
    console.warn(`[webhook.whatsapp-cloud] health for account ${wabaId} not read:`, err instanceof Error ? err.message : String(err));
  }
}

async function handleEvent(event: CloudEvent, receivedAt: string): Promise<void> {
  if (event.kind === 'status') {
    await meterCloudStatus(event);
    await ingestStatus(event);
    await afterStatus(event);
    return;
  }
  if (event.kind === 'change') {
    // Template and account updates. Meta sends them to the app's own callback, so here they are
    // only the test company's; the template manager reads templates from Meta instead.
    console.log(`[webhook.whatsapp-cloud] ${event.field} for account ${event.wabaId}`);
    // Kept once and, when it needs attention, told in the app to whoever gets line alerts. A failure is logged only:
    // the change itself is still read from Meta below and on the lines' timer.
    try {
      await recordMetaEvent(getServiceSupabase(), event);
    } catch (err) {
      console.error(`[webhook.whatsapp-cloud] ${event.field} for account ${event.wabaId} not kept:`, err instanceof Error ? err.message : String(err));
    }
    if (HEALTH_FIELDS.has(event.field)) await refreshAccountHealth(event.wabaId, event.field);
    return;
  }
  if (event.kind === 'error') {
    console.error(`[webhook.whatsapp-cloud] account errors for ${event.wabaId}/${event.phoneNumberId ?? '-'}:`, JSON.stringify(event.errors));
    const line = event.phoneNumberId ? await cloudLineByNumber(event.phoneNumberId) : null;
    const stops = event.errors.some((e) => classifyGraphError(400, { error: { code: e.code } }).pauseLine);
    if (line && stops) await observeLine(getServiceSupabase(), line.session, 'FAILED', 'meta');
    return;
  }
  const line = await cloudLineByNumber(event.phoneNumberId);
  if (!line) {
    console.warn(`[webhook.whatsapp-cloud] message for unregistered number ${event.phoneNumberId}`);
    await writeDlq('unknown_number', event.phoneNumberId, event);
    return;
  }
  // A paused or not yet checked line still gets its customers' messages: Meta keeps delivering them, so they are
  // filed in the chats like any other. Nothing answers them while it is paused: the assistant is not asked, and a
  // flow keeps the answer for when the line is active again (docs/whatsapp/workspace.md "Pausing a line").
  const result = await ingestInbound(event, { deviceId: line.session, internal: line.purpose === 'operations' }, receivedAt);
  if (!result.stored) {
    console.warn(`[webhook.whatsapp-cloud] kept ${event.messageId} aside: ${result.reason}`);
    await writeDlq(result.reason, line.session, event);
    return;
  }
  if (line.active) await heartbeat(line, event.sentAt);
  // A stop or start word is read first, and on Meta's retries too: one that was not saved comes again. The failure
  // waits until the rest is done, so it costs only the retry.
  let word = false;
  let wordNotSaved: unknown = null;
  try {
    word = await optOutWord(line, event, result.chatWid);
  } catch (err) {
    console.error(`[webhook.whatsapp-cloud] stop or start word on ${line.session} not saved:`, err instanceof Error ? err.message : String(err));
    wordNotSaved = err;
  }
  if (agentConfig.enabled && line.active && line.purpose === 'sales' && event.fromPhone && !holdsAssistant(wordNotSaved)) {
    await queueForAgent(line.session, { flow: 'in' }, event.messageId);
  }
  if (wordNotSaved) throw wordNotSaved;
  // Flows answer only a message seen for the first time, never Meta's retry of it.
  if (result.isNew) await afterInbound(line, event, result.chatWid, word);
}

async function handler(req: Request): Promise<Response> {
  if (req.method === 'GET') {
    const answer = subscriptionAnswer(new URL(req.url).searchParams, process.env.APP_WA_CLOUD_VERIFY_TOKEN);
    if (answer.status !== 200) return json({ error: 'Verification refused' }, 403);
    return new Response(answer.body, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  if (req.method !== 'POST') return json({ error: `Method ${req.method} not allowed` }, 405);

  const secret = process.env.APP_WA_CLOUD_APP_SECRET;
  if (!secret) return json({ error: 'APP_WA_CLOUD_APP_SECRET not configured' }, 500);
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return json({ error: 'Webhook body too large' }, 413);
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.length > MAX_BODY) return json({ error: 'Webhook body too large' }, 413);
  const signature = req.headers.get('x-hub-signature-256');
  if (!(await verifySignature(raw, signature, secret))) {
    console.warn('[webhook.whatsapp-cloud] 401 bad signature, present:', signature !== null);
    return json({ error: 'bad signature' }, 401);
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch (err) {
    // Signed by Meta yet unreadable: keep it for a person and do not ask for a retry of the same bytes.
    await writeDlq('invalid_json', null, { length: raw.length }, err);
    return json({ error: 'invalid JSON body' }, 400);
  }

  const receivedAt = new Date().toISOString();
  const { events, skipped } = parseWebhook(body);
  for (const line of skipped) console.warn('[webhook.whatsapp-cloud] skipped:', line);

  let failed: string | undefined;
  for (const event of events) {
    try {
      await handleEvent(event, receivedAt);
    } catch (err) {
      console.error('[webhook.whatsapp-cloud] handler error:', err);
      failed = err instanceof Error ? err.message : String(err);
      await writeDlq('handler_error', event.kind === 'change' ? null : event.phoneNumberId, event, err);
    }
  }

  void logWebhookReceipt({
    source: 'meta_cloud',
    eventType: events.map((e) => (e.kind === 'change' ? e.field : e.kind)).join(',') || '(none)',
    payload: body,
    status: failed ? 'error' : 'success',
    error: failed,
  });
  if (failed) return json({ error: 'WhatsApp event was not fully processed; retry delivery.', code: 'INGEST_RETRY' }, 503);
  return json({ ok: true });
}

export default isolatedHandler(handler);
export { handler as handleWhatsAppCloudWebhook }; // Core handler for tests; the deployed default keeps isolation.
