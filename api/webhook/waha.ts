import { isolatedHandler } from '../_lib/isolation.js';
import { assertInboundEnabled, requireRegisteredSession, WhatsAppSetupError } from '../_lib/whatsappConnection.js';
import { verifyWahaSignature } from '../_lib/whatsappWebhookAuth.js';
import { whatsapp as whatsappConfig, whatsappAgent as agentConfig } from '../../config/runtimeBindings.js';
/**
 * POST /api/webhook/waha
 *
 * Receives events from the self-hosted WAHA gateway (engine GOWS). Registered
 * PER SESSION when the session is created (api/_lib/waha.ts#createSession) with:
 *   events: ['message', 'message.any', 'message.ack', 'session.status']
 *   hmac:   { key: WAHA_WEBHOOK_SECRET }
 *   retries: exponential ×6
 *
 * Auth: WAHA signs each delivery with `X-Webhook-Hmac` = hex HMAC-SHA512 of the
 * RAW body using WAHA_WEBHOOK_SECRET. We verify it before processing.
 *
 * We process `message.any` ONLY (it is the superset incl. fromMe) and ignore the
 * `message` event to avoid double-counting the same message id. Every message
 * flows through the SAME chatIngest helpers as the Haberchat path, so
 * chat_messages rows / record bumps / reply reconciliation are identical.
 *
 * CRITICAL (eval §4b): GOWS delivers the inbound sender as a LID
 * (`<n>@lid`), phone only in `_data.Info.SenderAlt`. We resolve the phone
 * (resolveWahaPhone) and derive a canonical `<digits>@c.us` chat_wid so the
 * conversation record id (uuidv5) and phone→client matching line up with what
 * the chats-list sync produces.
 */

import { getServiceSupabase } from '../_lib/supabaseServer.js';
import { logWebhookReceipt } from '../_lib/activityLogger.js';
import { wahaMediaFacts } from '../_lib/whatsappMediaFacts.js';
import {
  upsertChatMessage,
  bumpConversationRecord,
  applyAck,
  attachAdResolution,
  uuidV5FromWidSync,
  type ChatMessageRow,
} from '../_lib/chatIngest.js';
import { wakeWorker } from '../_lib/leadPortals.js';
import { resolveWahaCounterpartyPhone, resolveLidToPhone, extractAdReferral, mirrorWahaHostedMedia, recoverWahaText, getGroupSubject, type WahaMessageRaw } from '../_lib/whatsappGateway.js';
import { observeLine } from '../_lib/whatsappLine.js';
import { queueForAgent } from '../_lib/whatsappAgentQueue.js';
import { fileStopWord, holdsAssistant, isConfirmationEcho } from '../_lib/whatsappStop.js';
import { queueGatewayVoiceNote } from '../_lib/transcription/voiceNotes.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

interface WahaEvent {
  id?: string;
  event?: string;
  session?: string;
  timestamp?: number;
  payload?: WahaMessageRaw & { id?: string; ack?: number | string; ackName?: string; data?: Record<string, unknown> | null };
  [k: string]: unknown;
}

async function handler(req: Request): Promise<Response> {
  if (req.method === 'GET') {
    return json({ ok: true, hint: 'POST WAHA events here (HMAC-SHA512 signed)' });
  }
  if (req.method !== 'POST') {
    return json({ error: `Method ${req.method} not allowed` }, 405);
  }

  const secret = process.env.WAHA_WEBHOOK_SECRET;
  if (!secret) return json({ error: 'WAHA_WEBHOOK_SECRET not configured' }, 500);

  // Read the RAW body once — HMAC is computed over these exact bytes.
  if (Number(req.headers.get('content-length') ?? 0) > 2_000_000) return json({ error: 'Webhook body too large' }, 413);
  const rawBytes = new Uint8Array(await req.arrayBuffer());
  if (rawBytes.length > 2_000_000) return json({ error: 'Webhook body too large' }, 413);
  const sig = req.headers.get('x-webhook-hmac');
  const ok = await verifyWahaSignature(rawBytes, secret, sig);
  if (!ok) {
    console.warn('[webhook.waha] 401 bad HMAC — sigPresent:', sig !== null);
    return json({ error: 'bad signature' }, 401);
  }

  let event: WahaEvent;
  try {
    event = JSON.parse(new TextDecoder().decode(rawBytes)) as WahaEvent;
    if (!event || typeof event !== 'object' || Array.isArray(event)) return json({ error: 'Invalid event' }, 400);
  } catch {
    return json({ error: 'invalid JSON body' }, 400);
  }

  const type = String(event.event ?? '').toLowerCase();
  const session = String(event.session ?? '');
  try {
    assertInboundEnabled();
    await requireRegisteredSession(session, true, true);
  } catch (err) {
    if (err instanceof WhatsAppSetupError) return json({ error: err.message, code: err.code }, err.status);
    return json({ error: 'WhatsApp registry unavailable' }, 503);
  }

  // In-instance dedupe on the WAHA event id (retries + any accidental double
  // registration). chat_messages upsert is also idempotent, but this keeps the
  // unread bump / reply RPC from firing twice within a warm instance.
  //
  // The key MUST include the event TYPE: WhatsApp emits an inbound message as
  // BOTH `message` and `message.any` sharing one envelope id, so keying on the
  // id alone let the ignored `message` consume the slot and silently skip the
  // `message.any` that does the actual write — inbound messages never landed
  // while outbound (which only fires `message.any`) worked. Caught live
  // 2026-07-19.
  const eventKey = event.id ? `${session}:${type}:${event.id}` : null;
  if (eventKey && seen.has(eventKey)) {
    return json({ ok: true, dedup: true });
  }

  // A session we have no active number for is a gateway nobody registered —
  // in practice an old companion device still linked to the same WhatsApp
  // account after a re-pair, reporting every message a second time under its
  // own addressing mode. Ingest is now duplicate-safe (chatIngest merges on the
  // message hash), so this does NOT drop the event; it exists so the operator
  // can SEE the stray gateway instead of inferring it from doubled rows a week
  // later. Diagnosed exactly that way on 2026-07-27.
  void warnIfForeignSession(session);

  let handlerError: string | undefined;
  try {
    if (type === 'message.any') {
      await handleMessage(event, session);
    } else if (type === 'message.ack') {
      await handleAck(event);
    } else if (type === 'message.reaction') {
      await handleReaction(event, session);
    } else if (type === 'message.revoked') {
      await handleRevoked(event);
    } else if (type === 'message.edited') {
      await handleEdited(event);
    } else if (type === 'session.status') {
      await handleSessionStatus(event, session);
    } else if (type === 'message') {
      // A duplicate of `message.any`. No-op.
    } else {
      console.warn('[webhook.waha] ignoring event type:', type);
    }
  } catch (err) {
    console.error('[webhook.waha] handler error:', err);
    handlerError = err instanceof Error ? err.message : String(err);
    await writeDlq(type, session, event, err).catch((e) => console.error('[webhook.waha] DLQ failed:', e));
  }

  void logWebhookReceipt({
    source: 'waha',
    eventType: type || '(unknown)',
    payload: event,
    status: handlerError ? 'error' : 'success',
    error: handlerError,
  });

  if (handlerError) return json({ error: 'WhatsApp event was not fully processed; retry delivery.', code: 'INGEST_RETRY' }, 503);
  if (eventKey) seenEvent(eventKey); // Mark only successful work; failed events remain retryable.
  if (type === 'message.any') await lineHeartbeat(event, session);
  return json({ ok: true });
}

// ─── session.status → the line's state ───────────────────────────────

/**
 * This is the first anyone hears of a logout, and WORKING is what ends an outage after a
 * re-link. app_whatsapp_line_observe does the rest and orders a late retry by the event's
 * own time. A failed report never fails the webhook: it goes to the dead-letter queue and
 * WAHA gets its 200, because a retry storm on a dead line helps nobody.
 *
 * Payload: `{ timestamp, payload: { name, status, statuses: [...] } }`.
 */
async function handleSessionStatus(event: WahaEvent, session: string): Promise<void> {
  const status = String((event.payload as { status?: unknown } | undefined)?.status ?? '');
  if (!status) {
    console.warn('[webhook.waha] session.status without a status:', event.id);
    return;
  }
  const at = typeof event.timestamp === 'number' ? new Date(event.timestamp).toISOString() : null;
  if (await observeLine(getServiceSupabase(), session, status, 'webhook', at, event.payload?.data ?? null)) return;
  await writeDlq('session.status', session, event, new Error('app_whatsapp_line_observe failed')).catch((e) => console.error('[webhook.waha] DLQ failed:', e));
}

/**
 * A message proves its line is up: the gateway only reports them from a live session. Nothing
 * probes a line on a timer, so this is what heals the state when the WORKING event was lost,
 * and what keeps the last good time true on a busy line. Once a minute per line is plenty.
 * An event with no time of its own cannot be ordered against a status, so it says nothing.
 */
const LINE_HEARTBEAT_MS = 60_000;
const lastHeartbeat = new Map<string, number>();
async function lineHeartbeat(event: WahaEvent, session: string): Promise<void> {
  if (typeof event.timestamp !== 'number' || Date.now() - (lastHeartbeat.get(session) ?? 0) < LINE_HEARTBEAT_MS) return;
  lastHeartbeat.set(session, Date.now());
  await observeLine(getServiceSupabase(), session, 'WORKING', 'message', new Date(event.timestamp).toISOString());
}

// ─── message.any → chat_messages ─────────────────────────────────────

async function handleMessage(event: WahaEvent, session: string): Promise<void> {
  const p = event.payload;
  if (!p || !p.id) {
    console.warn('[webhook.waha] message.any without payload id');
    return;
  }
  const flow: 'in' | 'out' = p.fromMe ? 'out' : 'in';

  // Sales/ops separation: a message on the OPERATIONS line (internal outreach to
  // project officers) is stored + shown in its own inbox, but must NOT enter the
  // sales funnel — no AI auto-reply, no lead capture, no follow-up reconcile, no
  // ad attribution. Everything below gates on this. Defaults to false (normal
  // sales behavior) if the role can't be resolved.
  const isOps = await isOperationsSession(session);
  // The OFFICE-OUTREACH line (office_outreach_settings.device_id) writes to
  // real-estate offices, never to customers. Its threads are stored and shown
  // like any other, but stay out of the sales funnel exactly like the
  // operations line: an office's reply ("we have a villa in Al-Malqa") must not
  // start the auto-reply bot, ad attribution, client linking or a follow-up.
  // Kept separate from isOps because the portal code relay below belongs to the
  // operations line only.
  const isOutreach = await isOfficeOutreachSession(session);
  const internalLine = isOps || isOutreach;

  // WhatsApp Status posts and broadcasts are not conversations. Ingesting them
  // created customer-looking chats in the list — 9 of them — and one shadowed a
  // real contact's phone, so the same person appeared twice with the status row
  // outranking the actual conversation (WA-23).
  const rawId = String(p.id ?? '');
  if (/@(status|broadcast)/.test(rawId) || /@(status|broadcast)$/.test(String(p.from ?? ''))) {
    return;
  }

  // Counterparty phone → canonical <digits>@c.us chat wid.
  //
  // Primary source is the CHAT ID embedded in the message id
  // ("<true|false>_<chatId>_<hash>"): WAHA sends `to: null` on outbound
  // messages, so relying on `to` silently dropped every message we sent
  // (caught live 2026-07-19). Falls back to from/to, then to the LID->phone
  // SenderAlt resolution for inbound messages whose `from` is a @lid.
  const rawChat =
    chatIdFromMessageId(p.id) ??
    (flow === 'in' ? String(p.from ?? '') : String(p.to ?? ''));
  // Resolution ladder: plain @c.us → nested SenderAlt → WAHA's LID map. The
  // last step is required: a real inbound arrives identified ONLY by LID with
  // no SenderAlt (verified live 2026-07-19).
  let counterpartyPhone = phoneFromJid(rawChat) ?? resolveWahaCounterpartyPhone(p, flow);
  if (!counterpartyPhone && rawChat.endsWith('@lid')) {
    counterpartyPhone = await resolveLidToPhone(session, rawChat);
  }
  // NEVER drop a message we cannot identify. This used to `return`, which threw
  // away every message from a LID-only contact — WhatsApp's LID map is populated
  // by the contact sync at pairing time and covers a minority of chats (16 of
  // 264 after the 2026-07-24 re-pair), so real client messages vanished with
  // nothing but a console warning. Two of them were a client standing at a
  // property asking who would open the door (2026-07-25).
  //
  // Fall back to keying the conversation by its LID. The thread is preserved and
  // visible; only the phone link is missing, and it heals by itself once the LID
  // map fills in. Losing the message is never the better trade.
  // A GROUP post belongs to the group's own conversation. The phone resolved
  // above is then the SENDER's (kept on from_phone so the bubble can say who
  // wrote it) — it must never pick the chat, or the post lands in that person's
  // private thread (64 posts filed that way on the ops line, 2026-09-05→29).
  const groupWid = rawChat.endsWith('@g.us') ? rawChat : null;
  const digits = counterpartyPhone?.replace(/\D/g, '') ?? '';
  const chatWid = groupWid ?? (digits ? `${digits}@c.us` : rawChat);
  if (!counterpartyPhone) {
    if (!rawChat) {
      console.error('[webhook.waha] no chat identity at all for', p.id, '— cannot store');
      return;
    }
    console.warn('[webhook.waha] unresolved phone for', p.id, '— storing under LID', rawChat);
  }

  const mime = p.media?.mimetype ?? null;
  const kind = (p.hasMedia || p.media) ? kindFromMime(mime, p._data?.Info?.MediaType) : 'text';

  let mediaFileId: string | null = null;
  if (p.media?.url) {
    const fname = p.media.url.split('/').pop() ?? '';
    if (fname) mediaFileId = `wf_${session}/${fname}`;
  }
  // The document's own name and the file's size, as WhatsApp records them —
  // the bubble shows both before anything is downloaded.
  const file = mediaFileId ? wahaMediaFacts(p) : { fileName: null, fileSize: null };

  const ts = typeof p.timestamp === 'number' ? p.timestamp : (typeof event.timestamp === 'number' ? Math.floor(event.timestamp / 1000) : null);
  const date = ts ? new Date(ts * 1000).toISOString() : new Date().toISOString();

  // Click-to-WhatsApp ad attribution rides ONLY the opening inbound message.
  // Capture it unconditionally (even if the ad isn't in our Paid Ads yet) —
  // this is the durable copy; the 16 KB activity-log receipt is not a store and
  // already truncated real leads. Stored write-once on chat_messages.meta, which
  // the SPA store never rewrites (the chats record's data blob does get rewritten,
  // so it is NOT a safe home for attribution). We resolve the Paid Ads chain here
  // too; resolved stays null until the ad exists, then mos_reresolve_first_touch
  // back-fills it onto this same meta.
  //
  // Text body. WAHA's top-level `p.body` comes through EMPTY for some inbound
  // messages (observed on @lid first-contacts on the NOWEB engine, 2026-09) —
  // the customer's text was silently lost and the bot then replied to nothing.
  // Fall back to the raw decoded message (`_data.Message`/`RawMessage`). We LOG
  // the exact field we recovered from — and, when we recover nothing from an
  // empty-body TEXT message, the available raw keys — so the shape stays
  // diagnosable if a new message layout appears. Recovered BEFORE the ad
  // resolution: an ad lead without an ad ID is attributed from this text.
  const recovered = recoverWahaText(p);
  // A group is never a lead: no ad attribution, no bot, no follow-ups.
  const inFunnel = !internalLine && !groupWid;
  const adReferral = flow === 'in' && inFunnel ? extractAdReferral(p) : null;
  const adMeta = adReferral ? await attachAdResolution(adReferral, { body: recovered?.text ?? null }) : null;

  if (flow === 'in' && !(p.body ?? '').trim()) {
    if (recovered) {
      console.log(`[waha-webhook] recovered empty inbound body from ${recovered.field} id=${p.id} chat=${chatWid}`);
    } else if (kind === 'text') {
      const mk = p._data?.Message ? Object.keys(p._data.Message) : [];
      const rk = p._data?.RawMessage ? Object.keys(p._data.RawMessage) : [];
      console.warn(`[waha-webhook] inbound empty-body text, nothing recovered id=${p.id} chat=${chatWid} type=${p._data?.Info?.Type ?? ''} Message.keys=${JSON.stringify(mk)} RawMessage.keys=${JSON.stringify(rk)}`);
    }
  }

  const row: ChatMessageRow = {
    id: p.id,
    chat_wid: chatWid,
    conversation_record_id: uuidV5FromWidSync(chatWid),
    device_id: session,
    flow,
    kind,
    subtype: null,
    body: recovered?.text ?? null,
    from_phone: flow === 'in' ? counterpartyPhone : null,
    to_phone: flow === 'out' && !groupWid ? counterpartyPhone : null,
    // Ack is a delivery receipt for messages WE sent. NOWEB reports -1/"ERROR"
    // on INBOUND messages, which rendered delivered client messages as red
    // "failed" bubbles. Only trust ack on outbound. (Live 2026-07-26.)
    ack: flow === 'out' ? (mapAck(p.ackName ?? p.ack) ?? 'sent') : null,
    date,
    media_file_id: mediaFileId,
    media_mime: mime,
    media_size: file.fileSize,
    media_caption: null,
    reference: null, // WAHA has no send-time reference; optimistic swap uses the send-response wid
    quoted: p.replyTo?.id ? { wid: p.replyTo.id, body: p.replyTo.body ?? null, kind: 'text' } : null,
    meta: adMeta || file.fileName
      ? { ...(adMeta ? { ad: adMeta } : {}), ...(file.fileName ? { media_filename: file.fileName } : {}) }
      : undefined,
  };

  const { isNew } = await upsertChatMessage(row);

  // Untranscribed customer media goes to team review; legacy bot dispatch is retired.
  // Proactively mirror WAHA-hosted media the instant it arrives, while the
  // gateway still holds its transient /api/files copy (it evicts within minutes).
  // Covers INBOUND client media — photos/voice notes/documents — which had no
  // send-time mirror and was 404'd forever once evicted, showing the red
  // "تعذّر تحميل الملف" bubble the operator kept hitting. Awaited so it completes
  // on the Edge runtime; idempotent + time-bounded + never throws, so it can't
  // slow retries or break ingest (the message is already stored above).
  if (mediaFileId) {
    const fname = mediaFileId.slice(mediaFileId.indexOf('/') + 1);
    const kept = await mirrorWahaHostedMedia(session, fname, mime); // fast first attempt (best-effort, ~10s)
    // A customer's voice note joins the transcription lane from that copy (11 Dec 2026); never throws.
    if (flow === 'in' && kind === 'audio') {
      const queued = await queueGatewayVoiceNote({ id: p.id, flow, kind, mime: mime ?? null }, kept);
      if (queued !== 'queued' && queued !== 'off') console.log(`[waha-webhook] voice note ${p.id} transcription: ${queued}`);
    }
    // Durable backstop + voice transcription (2026-09-27): hand the save to the
    // Fly worker, which retries the WAHA fetch over a LONGER window than this hot
    // path allows (voice notes transcode async and miss the 10s budget) and
    // transcribes audio via fal wizper. INBOUND only; fire-safe (never blocks ingest).
    if (flow === 'in' && whatsappConfig.mediaWorkerEnabled) {
      try {
        const svc = getServiceSupabase();
        // A transcript may enrich history, but must not invoke the source responder.
        const triggerBot = false;
        await svc.rpc('inbound_media_enqueue', {
          p_message_id: p.id, p_chat_wid: chatWid, p_session: session,
          p_fname: fname, p_mime: mime, p_kind: kind, p_trigger_bot: triggerBot,
        });
        if (kind === 'audio') {
          // Show "جارٍ التفريغ…/transcribing…" at once; the worker flips it to done/none/failed.
          await svc.from('chat_messages').update({ transcript_status: 'pending' }).eq('id', p.id);
        }
      } catch (e) {
        console.error('[waha-webhook] inbound_media_enqueue failed:', e instanceof Error ? e.message : String(e));
      }
    }
  }

  // Ad-sourced lead → marketing acquisition capture (2026-08-23).
  //
  // When this opening inbound resolved to one of our paid ads, find-or-create
  // the client by phone, tag its source Promotion (ترويج), and append a
  // first/last-touch client_attributions row linking it to the ad — the Ad stays
  // the hub for everything else (content / project / ad set / campaign /
  // platform), so nothing marketing is copied onto the client.
  //
  // Runs BEFORE bumpConversationRecord ON PURPOSE: the client must exist and be
  // matchable by the time bumpConversationRecord resolves the chat's client_link
  // and calls reconcile_inbound_whatsapp — that RPC then creates the "your turn"
  // follow-up task, so the normal sales process kicks off automatically.
  //
  // Fire-safe: any failure is logged and never blocks ingest (the message is
  // already stored). Idempotent server-side (find-or-create + one row per ad),
  // and gated on isNew so a retried webhook doesn't re-run it needlessly.
  //
  // An ad lead WITHOUT an ad ID (2026-09-28) is onboarded too: WhatsApp said it
  // came from our ad, so it reaches sales like any other ad lead. Its ledger
  // row is written only when the greeting pointed at one live campaign
  // (source 'inferred', no ad); otherwise the client is created and tagged with
  // no attribution row, since there is no campaign to name.
  const resolvedAd =
    adMeta && typeof adMeta.resolved === 'object' && adMeta.resolved !== null
      ? (adMeta.resolved as Record<string, unknown>)
      : null;
  const adWithoutId = adMeta?.ad_id_missing === true;
  await bumpConversationRecord({
    chatWid,
    deviceId: session,
    messageId: row.id,
    attribution: adMeta
      ? { ad_id: adMeta.ad_id, ad_id_missing: adMeta.ad_id_missing, campaign_id: resolvedAd?.campaign_id, project_id: resolvedAd?.project_id, name: p._data?.Info?.PushName }
      : (flow === 'in' && p._data?.Info?.PushName ? { name: p._data.Info.PushName } : undefined),
    // The composer's identity gate needs the phone on the record. We already
    // resolved it above (may be null for a LID-only chat with no map entry yet).
    phone: groupWid ? null : counterpartyPhone,
    lastBody: row.body ?? '[media]',
    lastAt: date,
    lastFlow: flow,
    // Only a genuinely new inbound message bumps unread (retry-safe).
    incrementUnread: flow === 'in' && isNew,
    processInbound: flow === 'in', // Sales event ledger deduplicates retries even when the message already persisted.
    // No reopen push-back for WAHA — chat status is fully CRM-owned.
    // Operations- and outreach-line threads skip client-linking + the
    // sales-funnel reconcile.
    isOperations: internalLine,
    group: groupWid ? { name: () => getGroupSubject(session, groupWid) } : null,
  });

  // A stop or start word, whoever has the chat and before the assistant hears of it. Not tied to isNew: a message
  // whose word was not saved comes again. The failure waits until the rest is done, so it costs only the resend.
  let wordNotSaved: unknown = null;
  const typed = flow === 'in' && inFunnel && kind === 'text' ? typedText(p, row.body ?? null) : null;
  if (typed) {
    try {
      await fileStopWord({ session, chatWid, messageId: row.id, text: typed, at: ts ? date : null });
    } catch (err) {
      console.error('[waha-webhook] stop or start word not saved:', err instanceof Error ? err.message : String(err));
      wordNotSaved = err;
    }
  }
  const ownConfirmation = flow === 'out' && inFunnel && await isConfirmationEcho(chatWid, row.id, row.body ?? null);

  // Await durable enqueue on retries too: persisted message IDs provide dedupe.
  // The database kill switch blocks generation without discarding human observations.
  // When this integration is disabled, enqueue also checks prior human history at restart.
  if (agentConfig.enabled && inFunnel && !groupWid && !ownConfirmation && !holdsAssistant(wordNotSaved)) {
    await queueForAgent(session, { flow }, row.id);
  }

  if (flow === 'in' && isNew && counterpartyPhone && (resolvedAd || adWithoutId) && inFunnel) {
    if (adWithoutId) {
      console.log(`[waha-webhook] ad lead without an ad ID chat=${chatWid} entry=${String(adMeta?.entry_point_source ?? '')} campaign=${resolvedAd ? String(resolvedAd.campaign_id ?? '') : 'not inferred'}`);
    }
    try {
      const pushName = p._data?.Info?.PushName ?? null;
      const { error } = await getServiceSupabase().rpc('mos_capture_ad_acquisition', {
        p_phone: counterpartyPhone,
        p_resolved: resolvedAd ?? {},
        p_occurred_at: date,
        p_suggested_name: pushName,
      });
      if (error) console.error('[waha-webhook] mos_capture_ad_acquisition failed:', error.message);
    } catch (err) {
      console.error('[waha-webhook] mos_capture_ad_acquisition threw:', err instanceof Error ? err.message : String(err));
    }
  }


  // Portal code relay (2026-09-24): a lead portal that signs in with an SMS
  // code asks for it on the OPERATIONS line; the phone owner's reply lands
  // here. portal_otp_relay_inbound decides what it means — the code for a run
  // that is waiting, or "I'm back" for runs parked while nobody answered (they
  // restart and a NEW code is texted). Only inbound, new, ops-line messages
  // from a known phone; a phone that relays no portal is a no-op in SQL.
  // Fire-safe: the message is already stored above.
  if (whatsappConfig.portalRelayEnabled && flow === 'in' && isNew && counterpartyPhone && isOps && !groupWid) {
    try {
      const svc = getServiceSupabase();
      const { data, error } = await svc.rpc('portal_otp_relay_inbound', {
        p_phone: counterpartyPhone,
        p_body: row.body ?? '',
      });
      if (error) {
        console.error('[waha-webhook] portal_otp_relay_inbound failed:', error.message);
      } else {
        const r = (data ?? {}) as { action?: string; job_id?: string; count?: number };
        if (r.action && r.action !== 'none') {
          console.log(`[waha-webhook] portal code relay: ${r.action} job=${r.job_id ?? '-'} count=${r.count ?? '-'}`);
        }
        if (r.action === 'restarted' && r.job_id) {
          void wakeWorker(r.job_id);
        } else if (r.action === 'no_code' && r.job_id) {
          const { error: nErr } = await svc.rpc('portal_otp_relay_notify', {
            p_job_id: r.job_id,
            p_body: 'لم أجد رمزاً في رسالتك — أرسل أرقام رمز التحقق فقط.',
          });
          if (nErr) console.error('[waha-webhook] relay hint failed:', nErr.message);
        }
      }
    } catch (err) {
      console.error('[waha-webhook] portal code relay threw:', err instanceof Error ? err.message : String(err));
    }
  }

  // AI auto-reply (outside working hours only). The RPC is the single gate —
  // it decides enabled / working-hours / human-active / reply-cap and debounces
  // to ONE live job per chat, so a customer firing three messages produces one
  // session that sees all three. Returns null when it declines.
  //
  // Fire-and-forget by design: this webhook must stay fast (WAHA retries on
  // slow responses) and a missed auto-reply is far better than a duplicated
  // one. The actual reply is written by a real Claude Code session on the
  // wa-agent worker, not here.
  // Automated replies use only app_wa_agent_enqueue above; no generic source bot is invoked.

  if (wordNotSaved) throw wordNotSaved;
}

/** What the customer typed: not a tapped button or list row, an edit, or anything else that carries text of ours. */
const NOT_TYPED = ['buttonsresponsemessage', 'listresponsemessage', 'templatebuttonreplymessage', 'interactiveresponsemessage', 'editedmessage', 'protocolmessage', 'reactionmessage', 'pollupdatemessage'];
const ENVELOPES = ['ephemeralmessage', 'viewoncemessage', 'viewoncemessagev2'];
function typedText(p: WahaMessageRaw, text: string | null): string | null {
  const typed = (node: unknown): boolean => !node || typeof node !== 'object' || Object.entries(node).every(([key, value]) => {
    const name = key.toLowerCase();
    if (!value || (typeof value === 'object' && Object.keys(value).length === 0)) return true;
    return !NOT_TYPED.includes(name) && (!ENVELOPES.includes(name) || typed((value as { message?: unknown; Message?: unknown }).message ?? (value as { Message?: unknown }).Message));
  });
  return text?.trim() && typed(p._data?.Message) && typed(p._data?.RawMessage) ? text : null;
}

/**
 * message.reaction → a `reaction` row pointing at the target message.
 *
 * Payload: `{ payload: { from, fromMe?, reaction: { text, messageId } } }`.
 * An EMPTY `text` means the reaction was REMOVED. Reactions carry no id of their
 * own, so the row id is synthesized per (target, sender) — re-reacting upserts
 * over the previous emoji instead of stacking rows.
 */
async function handleReaction(event: WahaEvent, session: string): Promise<void> {
  const p = event.payload as (WahaMessageRaw & {
    reaction?: { text?: string | null; messageId?: string | null };
  }) | undefined;
  const targetId = p?.reaction?.messageId;
  if (!p || !targetId) return;

  const emoji = (p.reaction?.text ?? '').trim();
  const flow: 'in' | 'out' = p.fromMe ? 'out' : 'in';

  // The conversation is WHO REACTED (payload.from) — NOT the target message id.
  // WhatsApp writes the target id from the REACTOR's perspective
  // ("false_<ourOwnLid>_<hash>"), so deriving the chat from it resolved to our
  // OWN number and filed every reaction into the self-chat (live 2026-07-19).
  const rawChat = String(p.from ?? '') || (chatIdFromMessageId(targetId) ?? '');
  const reactionGroup = rawChat.endsWith('@g.us') ? rawChat : (chatIdFromMessageId(targetId)?.endsWith('@g.us') ? chatIdFromMessageId(targetId) : null);

  let chatWid: string;
  let counterpartyPhone: string | null;
  let reactorKey: string;
  if (reactionGroup) {
    // A reaction inside a group stays in the group's chat, not the reactor's DM.
    // The group wid is no phone, so the chat never depends on resolving one: the
    // reactor's phone only fills from_phone. These were all dropped until
    // 2026-10-18 because the chat waited on a phone a group cannot give.
    chatWid = reactionGroup;
    const reactor = flow === 'in' ? await resolveGroupReactor(p, session) : null;
    counterpartyPhone = reactor?.phone ?? null;
    reactorKey = flow === 'out' ? 'me' : (reactor?.phone?.replace(/\D/g, '') || reactor?.jid || 'unknown');
  } else {
    counterpartyPhone = phoneFromJid(rawChat) ?? resolveWahaCounterpartyPhone(p, flow);
    if (!counterpartyPhone && rawChat.endsWith('@lid')) {
      counterpartyPhone = await resolveLidToPhone(session, rawChat);
    }
    if (!counterpartyPhone) {
      console.warn('[webhook.waha] reaction: could not resolve chat for target', targetId, 'rawChat=', rawChat);
      return;
    }
    chatWid = `${counterpartyPhone.replace(/\D/g, '')}@c.us`;
    reactorKey = flow === 'out' ? 'me' : counterpartyPhone.replace(/\D/g, '');
  }
  const rowId = `reaction_${targetId}_${reactorKey}`;

  // Reaction REMOVED — drop the stored reaction rather than leaving a stale one.
  if (!emoji) {
    const supa = getServiceSupabase();
    const { error } = await supa.from('chat_messages').delete().eq('id', rowId);
    if (error) console.error('[webhook.waha] reaction delete failed:', error.message);
    return;
  }

  const ts = typeof p.timestamp === 'number' ? p.timestamp : Math.floor(Date.now() / 1000);
  await upsertChatMessage({
    id: rowId,
    chat_wid: chatWid,
    conversation_record_id: uuidV5FromWidSync(chatWid),
    device_id: session,
    flow,
    kind: 'reaction',
    subtype: null,
    body: emoji,
    from_phone: flow === 'in' ? counterpartyPhone : null,
    to_phone: flow === 'out' && !reactionGroup ? counterpartyPhone : null,
    ack: null,
    date: new Date(ts * 1000).toISOString(),
    media_file_id: null,
    media_mime: null,
    media_size: null,
    media_caption: null,
    reference: null,
    // Points at the message that was reacted to.
    quoted: { wid: targetId, body: null, kind: 'text' },
  });
  // Deliberately NOT bumping the conversation record: a reaction should not
  // steal the last-message preview or raise an unread badge.
}

/**
 * message.revoked → the customer DELETED a message ("deleted for everyone").
 *
 * Payload: `{ payload: { revokedMessageId, after: { id } } }`. We keep the row
 * (deleting it would silently rewrite history and hide that a deletion
 * happened) and re-kind it to 'revoked', which the bubble already renders as a
 * muted "message deleted" notice. The original body is cleared — the customer
 * asked for it to be withdrawn.
 */
async function handleRevoked(event: WahaEvent): Promise<void> {
  const p = event.payload as { revokedMessageId?: string | null } | undefined;
  const targetId = p?.revokedMessageId;
  if (!targetId) return;
  const supa = getServiceSupabase();
  const { error } = await supa
    .from('chat_messages')
    .update({ kind: 'revoked', body: null, media_file_id: null })
    .eq('id', targetId);
  if (error) console.error('[webhook.waha] revoke update failed:', error.message);
}

/**
 * message.edited → the customer EDITED a message. Payload:
 * `{ payload: { editedMessageId, body } }`. Update the stored text in place so
 * the thread shows what the message actually says now.
 */
async function handleEdited(event: WahaEvent): Promise<void> {
  const p = event.payload as { editedMessageId?: string | null; body?: string | null } | undefined;
  const targetId = p?.editedMessageId;
  if (!targetId) return;
  const supa = getServiceSupabase();
  const { error } = await supa
    .from('chat_messages')
    .update({ body: p?.body ?? null })
    .eq('id', targetId);
  if (error) console.error('[webhook.waha] edit update failed:', error.message);
}

async function handleAck(event: WahaEvent): Promise<void> {
  const p = event.payload;
  const wid = p?.id;
  if (!wid) return;
  const ack = mapAck(p?.ackName ?? p?.ack);
  if (!ack) return;
  await applyAck(wid, ack);
}

// ─── helpers ─────────────────────────────────────────────────────────

function phoneFromJid(jid: string): string | null {
  const m = jid.match(/^\+?(\d+)@c\.us$/) ?? jid.match(/^\+?(\d+)@s\.whatsapp\.net$/);
  return m ? `+${m[1]}` : null;
}

/**
 * Who reacted inside a group. GOWS names the member in `participant` and
 * `_data.Info.Sender` (usually a LID), with the phone, when it has one, in
 * `_data.Info.SenderAlt`. Ladder: a phone in any of them → WAHA's LID map.
 * `jid` is the member's own id, kept so an unresolved reactor still gets a
 * stable row of their own. Never reads `from`: in a group that is the group.
 */
async function resolveGroupReactor(p: WahaMessageRaw, session: string): Promise<{ phone: string | null; jid: string | null }> {
  const info = p._data?.Info;
  const candidates = [info?.SenderAlt, typeof p.participant === 'string' ? p.participant : null, info?.Sender]
    .filter((c): c is string => typeof c === 'string' && c.length > 0)
    .map((c) => c.replace(/:\d+@/, '@')); // drop a device suffix ("<n>:12@s.whatsapp.net")
  for (const c of candidates) {
    const phone = phoneFromJid(c);
    if (phone) return { phone, jid: c };
  }
  const lid = candidates.find((c) => c.endsWith('@lid')) ?? null;
  const phone = lid ? await resolveLidToPhone(session, lid) : null;
  return { phone, jid: lid ?? candidates[0] ?? null };
}

/**
 * WhatsApp message ids embed the chat they belong to:
 *   "<true|false>_<chatId>_<hash>[_<participant>]"
 * e.g. "true_966554620315@c.us_3EB0..." → "966554620315@c.us".
 * This is the ONLY field present in both directions (outbound payloads have
 * `to: null`), so it is the primary chat resolver.
 */
function chatIdFromMessageId(id: string | undefined): string | null {
  if (!id) return null;
  const parts = id.split('_');
  return parts.length >= 3 && parts[1]?.includes('@') ? parts[1]! : null;
}

/**
 * Media kind. WhatsApp stickers are `image/webp` and WAHA additionally reports
 * `_data.Info.MediaType === 'sticker'` — without this they were stored as plain
 * images and lost the sticker rendering the UI already supports (verified live
 * 2026-07-19: an inbound sticker arrived as image/webp).
 */
function kindFromMime(mime: string | null, mediaType?: string | null): string {
  if (mediaType && mediaType.toLowerCase() === 'sticker') return 'sticker';
  if (!mime) return 'document';
  if (mime === 'image/webp') return 'sticker';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

/** WAHA ack int/name → the chatIngest ack vocabulary (played folds to read). */
function mapAck(ack: number | string | null | undefined): string | null {
  if (ack == null) return null;
  const s = String(ack).toUpperCase();
  if (s === 'ERROR' || s === '-1') return 'failed';
  if (s === 'PENDING' || s === '0') return 'pending';
  if (s === 'SERVER' || s === '1') return 'sent';
  if (s === 'DEVICE' || s === '2') return 'delivered';
  if (s === 'READ' || s === '3') return 'read';
  if (s === 'PLAYED' || s === '4') return 'read';
  return null;
}

// In-instance recent-event dedupe (bounded ring).
const seen = new Set<string>();
const seenOrder: string[] = [];
function seenEvent(id: string): boolean {
  if (seen.has(id)) return true;
  seen.add(id);
  seenOrder.push(id);
  if (seenOrder.length > 2000) {
    const evicted = seenOrder.shift();
    if (evicted) seen.delete(evicted);
  }
  return false;
}

/**
 * Warn once per session per warm instance when events arrive from a WAHA
 * session that has no active `whatsapp_numbers` row. Fire-and-forget and
 * failure-tolerant: this is diagnostics, and must never delay or fail ingest.
 */
const warnedSessions = new Set<string>();
async function warnIfForeignSession(session: string): Promise<void> {
  if (!session || warnedSessions.has(session)) return;
  warnedSessions.add(session);
  try {
    const { data } = await getServiceSupabase()
      .from('whatsapp_numbers')
      .select('is_active')
      .eq('device_id', session)
      .maybeSingle();
    if (!(data as { is_active?: boolean } | null)?.is_active) {
      console.warn(
        `[webhook.waha] events from UNREGISTERED session "${session}" — a stray gateway is still linked to this WhatsApp account. Unlink it (WhatsApp → Linked Devices) or add it to whatsapp_numbers.`,
      );
    }
  } catch (err) {
    console.error('[webhook.waha] foreign-session check failed:', err instanceof Error ? err.message : String(err));
  }
}

/**
 * Is this WAHA session the OPERATIONS line? (whatsapp_numbers.is_operations)
 *
 * Cached per warm instance with a short TTL: toggling the flag in the app takes
 * effect within ~30s without a redeploy, but we don't hit the DB on every
 * message. On error we default to `false` (normal sales behavior) and do NOT
 * cache the guess, so the next message re-checks — the ops line is the
 * exception, and briefly treating it as sales is safer than the reverse
 * silently disabling the sales funnel for a lookup blip.
 */
const opsRoleCache = new Map<string, { isOps: boolean; ts: number }>();
const OPS_ROLE_TTL_MS = 30_000;
async function isOperationsSession(session: string): Promise<boolean> {
  if (!session) return false;
  const now = Date.now();
  const cached = opsRoleCache.get(session);
  if (cached && now - cached.ts < OPS_ROLE_TTL_MS) return cached.isOps;
  try {
    const { data } = await getServiceSupabase()
      .from('whatsapp_numbers')
      .select('is_operations')
      .eq('device_id', session)
      .maybeSingle();
    const isOps = (data as { is_operations?: boolean } | null)?.is_operations === true;
    opsRoleCache.set(session, { isOps, ts: now });
    return isOps;
  } catch (err) {
    console.error('[webhook.waha] ops-role check failed:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

/**
 * Is this WAHA session the OFFICE-OUTREACH line? (office_outreach_settings.device_id)
 *
 * One singleton row, cached per warm instance with the same 30 s TTL as the
 * ops role, so changing the line in «إعدادات الإرسال» takes effect without a
 * redeploy. On a lookup failure we keep the last VERIFIED answer rather than
 * guessing: guessing "not outreach" would let the bot answer an office, and
 * guessing "outreach" would silence the bot for a customer. Only before the
 * first successful lookup does a failure fall back to `false`.
 */
const outreachLine: { device: string | null; ts: number; loaded: boolean } = { device: null, ts: 0, loaded: false };
async function isOfficeOutreachSession(session: string): Promise<boolean> {
  if (!session) return false;
  const now = Date.now();
  if (!outreachLine.loaded || now - outreachLine.ts >= OPS_ROLE_TTL_MS) {
    try {
      const { data, error } = await getServiceSupabase()
        .from('office_outreach_settings')
        .select('device_id')
        .eq('id', 1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      outreachLine.device = (data as { device_id?: string | null } | null)?.device_id ?? null;
      outreachLine.ts = now;
      outreachLine.loaded = true;
    } catch (err) {
      console.error(
        `[webhook.waha] outreach-line check failed (${outreachLine.loaded ? 'reusing the last known line' : 'no known line yet'}):`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  return outreachLine.device !== null && outreachLine.device === session;
}

async function writeDlq(eventType: string, session: string, payload: unknown, err: unknown): Promise<void> {
  const supa = getServiceSupabase();
  const { error } = await supa.from('haberchat_webhook_dlq').insert({
    event_type: `waha:${eventType}`,
    device_wid: session || null,
    payload: payload as Record<string, unknown>,
    error_class: err instanceof Error ? err.name : 'unknown',
    error_message: err instanceof Error ? err.message : String(err),
  });
  if (error) console.error('[webhook.waha] DLQ insert error:', error.message);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export default isolatedHandler(handler);
export { handler as handleWahaWebhook }; // Core handler for local transport fixtures; the deployed default retains isolation.
