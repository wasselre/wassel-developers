/**
 * Files what Meta's webhook reports into the same places as the gateway path
 * (`api/webhook/waha.ts`): `chat_messages` rows, the conversation record, Click-to-WhatsApp
 * ad attribution and delivery receipts. The inbox, the sales reconcile and the
 * ad reports then treat an official line like any other.
 *
 * Mapping and storage are split: `inboundRow`, `cloudAdReferral` and `statusAck` are
 * pure and tested; `ingestInbound` and `ingestStatus` do the writes.
 */

import {
  applyAck,
  attachAdResolution,
  bumpConversationRecord,
  upsertChatMessage,
  uuidV5FromWidSync,
  type ChatMessageRow,
} from '../chatIngest.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { queueCloudVoiceNote } from '../transcription/voiceNotes.js';
import type { CloudInboundMessage, CloudReferral, CloudStatus } from './webhook.js';

/** The registered line a message arrived on, as the line registry knows it. */
export interface CloudLine {
  /** The line's session name: what `chat_messages.device_id` and the inbox use for every line. */
  deviceId: string;
  /** An internal line (operations, outreach) is stored and shown but kept out of the sales funnel. */
  internal: boolean;
}

/** A visible phone shares the usual thread; a hidden number has its own business-scoped thread. */
export function cloudChatWid(phoneDigits: string | null, userId?: string | null): string | null {
  if (phoneDigits) return `${phoneDigits}@c.us`;
  return userId && /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/.test(userId) ? `bsuid:${userId}` : null;
}

/**
 * The ad details in the shape the gateway path stores on the opening message
 * (`meta.ad`), so `attachAdResolution` and the ad reports read both alike.
 * `source_id` names an ad only when `source_type` is `ad`; a post is kept but not resolved.
 */
export function cloudAdReferral(referral: CloudReferral | null, capturedAt: string): Record<string, unknown> | null {
  if (!referral) return null;
  return {
    ad_id: referral.sourceType === 'ad' ? referral.sourceId : null,
    ctwa_clid: referral.ctwaClid,
    source_app: null,
    source_url: referral.sourceUrl,
    source_type: referral.sourceType,
    source_id: referral.sourceId,
    conversion_source: null,
    ad_title: referral.headline,
    ad_body: referral.body,
    media_type: referral.mediaType,
    captured_at: capturedAt,
  };
}

const MEDIA_KINDS = new Set(['image', 'video', 'audio', 'document', 'sticker']);

/** The inbox's kind and subtype for a Meta message type. Replies, places and contacts read as text. */
export function cloudKind(message: CloudInboundMessage): { kind: string; subtype: string | null } {
  if (MEDIA_KINDS.has(message.type)) return { kind: message.type, subtype: message.type === 'audio' && message.media?.voice ? 'voice' : null };
  if (message.type === 'reaction') return { kind: 'reaction', subtype: null };
  if (message.type === 'text') return { kind: 'text', subtype: null };
  if (message.reply) return { kind: 'text', subtype: message.reply.kind };
  return { kind: 'text', subtype: message.type };
}

/**
 * The `chat_messages` row for a customer's message. A received file is described in
 * `meta.cloud_media` and named `wc_<Meta's media id>`: Meta's file needs this line's token,
 * so /api/whatsapp/cloud-media serves it rather than the gateway's file route.
 */
export function inboundRow(message: CloudInboundMessage, line: CloudLine, chatWid: string, receivedAt: string, ad: Record<string, unknown> | null): ChatMessageRow {
  const { kind, subtype } = cloudKind(message);
  const meta: Record<string, unknown> = { provider: 'meta_cloud' };
  if (ad) meta.ad = ad;
  if (message.userId) meta.bsuid = message.userId;
  if (message.reply) meta.reply = message.reply;
  if (message.location) meta.location = message.location;
  if (message.media) meta.cloud_media = message.media;
  if (message.media?.filename) meta.media_filename = message.media.filename;
  if (message.errors.length > 0) meta.errors = message.errors;
  if (message.sentAt === null) meta.time_from = 'received';
  return {
    id: message.messageId,
    chat_wid: chatWid,
    conversation_record_id: uuidV5FromWidSync(chatWid),
    device_id: line.deviceId,
    flow: 'in',
    kind,
    subtype,
    body: message.text,
    from_phone: message.fromPhone ? `+${message.fromPhone}` : null,
    to_phone: null,
    ack: null,
    date: message.sentAt ?? receivedAt,
    media_file_id: message.media?.id ? `wc_${message.media.id}` : null,
    media_mime: message.media?.mimeType ?? null,
    media_size: null,
    media_caption: message.media?.caption ?? null,
    reference: null,
    quoted: message.contextMessageId ? { wid: message.contextMessageId, body: null, kind: 'text' } : null,
    meta,
  };
}

/** A Meta status in the inbox's ack words; `failed` is handled apart because the ack order never moves back to it. */
export function statusAck(status: string): 'sent' | 'delivered' | 'read' | 'failed' | null {
  if (status === 'sent' || status === 'delivered' || status === 'read' || status === 'failed') return status;
  return null;
}

export type InboundResult =
  | { stored: true; isNew: boolean; chatWid: string }
  /** Kept out on purpose; the reason goes to the log. */
  | { stored: false; reason: 'no_phone' | 'reaction_target' };

/** Stores one customer message and its conversation, including a customer whose number is hidden. */
export async function ingestInbound(message: CloudInboundMessage, line: CloudLine, receivedAt: string = new Date().toISOString()): Promise<InboundResult> {
  const chatWid = cloudChatWid(message.fromPhone, message.userId);
  if (!chatWid) return { stored: false, reason: 'no_phone' };
  const phone = message.fromPhone ? `+${message.fromPhone}` : null;
  const senderKey = message.fromPhone ?? message.userId;

  if (message.type === 'reaction') {
    if (!message.reaction) return { stored: false, reason: 'reaction_target' };
    const rowId = `reaction_${message.reaction.messageId}_${senderKey}`;
    if (!message.reaction.emoji) {
      const { error } = await getServiceSupabase().from('chat_messages').delete().eq('id', rowId);
      if (error) throw new Error(`WhatsApp reaction removal: ${error.message}`);
      return { stored: true, isNew: false, chatWid };
    }
    const row = inboundRow(message, line, chatWid, receivedAt, null);
    await upsertChatMessage({ ...row, id: rowId, body: message.reaction.emoji, quoted: { wid: message.reaction.messageId, body: null, kind: 'text' } });
    return { stored: true, isNew: false, chatWid };
  }

  const inFunnel = !line.internal && phone !== null;
  const ad = inFunnel ? await attachAdResolution(cloudAdReferral(message.referral, receivedAt), { body: message.text }) : null;
  const row = inboundRow(message, line, chatWid, receivedAt, ad);
  const { isNew } = await upsertChatMessage(row);
  // A voice note is queued for transcription (AI-22); off by default, never fails the delivery.
  if (isNew && row.kind === 'audio') await queueCloudVoiceNote(row);

  const resolvedAd = ad && typeof ad.resolved === 'object' && ad.resolved !== null ? (ad.resolved as Record<string, unknown>) : null;
  await bumpConversationRecord({
    chatWid,
    deviceId: line.deviceId,
    messageId: row.id,
    attribution: ad
      ? { ad_id: ad.ad_id, campaign_id: resolvedAd?.campaign_id, project_id: resolvedAd?.project_id, name: message.profileName }
      : (message.profileName ? { name: message.profileName } : undefined),
    phone,
    lastBody: row.body ?? '[media]',
    lastAt: row.date,
    lastFlow: 'in',
    incrementUnread: isNew,
    processInbound: true,
    isOperations: line.internal,
    group: null,
  });

  if (isNew && resolvedAd && inFunnel && phone) {
    try {
      const { error } = await getServiceSupabase().rpc('mos_capture_ad_acquisition', {
        p_phone: phone,
        p_resolved: resolvedAd,
        p_occurred_at: row.date,
        p_suggested_name: message.profileName,
      });
      if (error) console.error('[whatsapp-cloud] mos_capture_ad_acquisition failed:', error.message);
    } catch (err) {
      console.error('[whatsapp-cloud] mos_capture_ad_acquisition threw:', err instanceof Error ? err.message : String(err));
    }
  }
  return { stored: true, isNew, chatWid };
}

/**
 * Applies a delivery receipt. `sent`, `delivered` and `read` only move forward. A failure
 * is recorded with Meta's reason on the message (`meta.send_error`) so the bubble can say
 * why, unless the message was already delivered.
 */
export async function ingestStatus(status: CloudStatus): Promise<void> {
  const ack = statusAck(status.status);
  if (ack === null) {
    console.warn('[whatsapp-cloud] unknown status', status.status, 'for', status.messageId);
    return;
  }
  if (ack !== 'failed') {
    await applyAck(status.messageId, ack);
    return;
  }
  const supa = getServiceSupabase();
  const { data, error } = await supa.from('chat_messages').select('ack, meta, chat_wid, conversation_record_id, send_source').eq('id', status.messageId).maybeSingle();
  if (error) throw new Error(`WhatsApp status lookup: ${error.message}`);
  // A message this app did not send (Meta's own tools, a test send) has no row to mark.
  if (!data) return;
  const current = (data as { ack?: string | null }).ack ?? null;
  if (current === 'delivered' || current === 'read') return;
  const meta = ((data as { meta?: Record<string, unknown> | null }).meta ?? {}) as Record<string, unknown>;
  const first = status.errors[0] ?? null;
  const { error: updateError } = await supa
    .from('chat_messages')
    .update({ ack: 'failed', meta: { ...meta, send_error: { code: first?.code ?? null, title: first?.title ?? null, details: first?.details ?? first?.message ?? null, at: status.at } } })
    .eq('id', status.messageId);
  if (updateError) throw new Error(`WhatsApp failure update: ${updateError.message}`);
  // Meta's 131050 can come on the receipt rather than the send. A broadcast's is recorded by its own trigger; any other
  // (a flow's, or a template sent by hand from the chat) is recorded here as the runner records one in the send
  // answer, so later marketing skips this customer too. Meta sends 131050 only for a marketing template.
  const row = data as { chat_wid?: string | null; conversation_record_id?: string | null; send_source?: string | null };
  // Only on the message's first failure: a repeated or late copy of the same receipt must not turn marketing off again
  // for a customer the team has since restored.
  if (current !== 'failed' && String(first?.code ?? '') === '131050' && row.send_source !== 'broadcast' && row.chat_wid) {
    const { error: offError } = await supa.rpc('app_whatsapp_marketing_off_flow', { p_chat_wid: row.chat_wid, p_chat_record_id: row.conversation_record_id ?? null });
    if (offError) throw new Error(`WhatsApp marketing off: ${offError.message}`);
  }
}
