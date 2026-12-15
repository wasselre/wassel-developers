/**
 * What follows a customer's message or a receipt on an official line, after it is filed:
 * opt-out words, flows, and broadcast receipts. None of it may fail the filing: the message
 * stays in the inbox. A failure is logged, and a stop or start word not saved is asked for again.
 */

import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud.js';
import { uuidV5FromWidSync } from '../chatIngest.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { fileStopWord } from '../whatsappStop.js';
import { flowsOnInbound } from './flows.js';
import type { CloudLineRecord } from './lines.js';
import type { CloudInboundMessage, CloudStatus } from './webhook.js';

export function broadcastsOn(): boolean {
  const c = whatsappCloudCapability;
  return c.broadcastsEnabled === true && c.sendingEnabled === true && c.templateSendingEnabled === true;
}

/**
 * A customer's stop or start word, the same words as on a gateway line; true when the message was one. Read on
 * Meta's retries too, and throws when it could not be saved, so that Meta sends it again.
 */
export async function optOutWord(line: CloudLineRecord, message: CloudInboundMessage, chatWid: string): Promise<boolean> {
  if (message.type !== 'text' || !message.text) return false;
  return await fileStopWord({ session: line.session, chatWid, messageId: message.messageId, text: message.text, at: message.sentAt }) !== null;
}

/** Runs after a new customer message is filed. `wasWord` is optOutWord's answer, when the caller already has it. */
export async function afterInbound(line: CloudLineRecord, message: CloudInboundMessage, chatWid: string, wasWord?: boolean): Promise<void> {
  if (wasWord ?? await optOutWord(line, message, chatWid)) return;
  try {
    const reply = message.reply;
    await flowsOnInbound({
      line,
      chatWid,
      chatRecordId: uuidV5FromWidSync(chatWid),
      contactName: message.profileName,
      messageId: message.messageId,
      sentAt: message.sentAt,
      text: message.text ?? reply?.title ?? null,
      choiceId: reply && reply.kind !== 'button' ? reply.id : null,
      buttonPayload: reply?.kind === 'button' ? reply.id : null,
      adId: message.referral?.sourceType === 'ad' ? message.referral.sourceId : null,
      fromAd: message.referral?.sourceType === 'ad',
    });
  } catch (err) {
    console.error(`[whatsapp-cloud] flows after ${message.messageId} failed:`, err instanceof Error ? err.message : String(err));
  }
}

/** A receipt for a broadcast message moves that recipient's status forward. */
export async function afterStatus(status: CloudStatus): Promise<void> {
  // `sent` adds nothing: the recipient was marked sent when Meta took the message.
  if (!broadcastsOn() || !['delivered', 'read', 'failed'].includes(status.status)) return;
  try {
    const first = status.errors[0];
    const { error } = await getServiceSupabase().rpc('app_whatsapp_broadcast_ack', {
      p_message_id: status.messageId,
      p_status: status.status,
      p_error: first ? { code: first.code, title: first.title, details: first.details } : null,
      p_at: status.at && Number.isFinite(Date.parse(status.at)) ? new Date(status.at).toISOString() : null,
    });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error(`[whatsapp-cloud] broadcast receipt for ${status.messageId} failed:`, err instanceof Error ? err.message : String(err));
  }
}
