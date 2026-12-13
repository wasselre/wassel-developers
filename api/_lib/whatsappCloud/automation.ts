/**
 * What follows a customer's message or a receipt on an official line, after it is filed:
 * opt-out words, flows, and broadcast receipts. None of it may fail the filing; each part
 * logs its own failure and the message stays in the inbox.
 */

import { EXTRA_OPT_OUT_EXACT, isExtraOptOutWord } from '../../../src/lib/whatsappAgent/builtInWords.js';
import { normalizeText } from '../../../src/lib/whatsappFlows/text.js';
import { whatsappCloudCapability } from '../../../src/lib/isolation/whatsappCloud.js';
import { uuidV5FromWidSync } from '../chatIngest.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { recordOutboundMessage } from '../whatsappSendAuth.js';
import { flowsOnInbound } from './flows.js';
import type { CloudLineRecord } from './lines.js';
import { sendOnCloudLine } from './send.js';
import type { CloudInboundMessage, CloudStatus } from './webhook.js';

/** Words that stop broadcasts, and words that start them again (folded as keywords are). */
export const STOP_WORDS = ['stop', 'unsubscribe', 'ايقاف', 'الغاء الاشتراك', ...EXTRA_OPT_OUT_EXACT].map(normalizeText);
export const START_WORDS = ['start', 'اشتراك'].map(normalizeText);

const STOPPED_REPLY = 'تم إيقاف رسائلنا الجماعية لك. للعودة اكتب: اشتراك\nYou will not receive our broadcasts any more. To join again, reply START.';

export function broadcastsOn(): boolean {
  const c = whatsappCloudCapability;
  return c.broadcastsEnabled === true && c.sendingEnabled === true && c.templateSendingEnabled === true;
}

/** A customer's stop or start word; returns true when the message was one. */
export async function optOutWord(line: CloudLineRecord, message: CloudInboundMessage, chatWid: string): Promise<boolean> {
  if (message.type !== 'text' || !message.text) return false;
  const said = normalizeText(message.text);
  const db = getServiceSupabase();
  if (START_WORDS.includes(said)) {
    const { error } = await db.from('app_whatsapp_opt_outs').delete().eq('chat_wid', chatWid);
    if (error) throw new Error(`Opt-outs: ${error.message}`);
    return true;
  }
  // isExtraOptOutWord also reads «وقف» with a direction mark or a rare diacritic inside it, which normalizeText turns into a space.
  if (!STOP_WORDS.includes(said) && !isExtraOptOutWord(message.text)) return false;
  const { error } = await db.from('app_whatsapp_opt_outs').upsert(
    { chat_wid: chatWid, chat_record_id: uuidV5FromWidSync(chatWid), source: 'keyword', note: message.text.slice(0, 300) },
    { onConflict: 'chat_wid' },
  );
  if (error) throw new Error(`Opt-outs: ${error.message}`);
  const recipient = message.fromPhone ? `+${message.fromPhone}` : message.userId;
  if (broadcastsOn() && recipient) {
    const reference = `optout:${message.messageId}`;
    const sent = await sendOnCloudLine(line, { phone: recipient, body: STOPPED_REPLY, reference });
    await recordOutboundMessage({ chatWid, deviceId: line.session, body: STOPPED_REPLY, reference, sendSource: 'opt_out', messageWid: sent.wid, outcome: 'accepted' });
  }
  return true;
}

/** Runs after a new customer message is filed. */
export async function afterInbound(line: CloudLineRecord, message: CloudInboundMessage, chatWid: string): Promise<void> {
  try {
    if (await optOutWord(line, message, chatWid)) return;
  } catch (err) {
    console.error(`[whatsapp-cloud] opt-out word on ${line.session} failed:`, err instanceof Error ? err.message : String(err));
    return;
  }
  try {
    const reply = message.reply;
    await flowsOnInbound({
      line,
      chatWid,
      chatRecordId: uuidV5FromWidSync(chatWid),
      contactName: message.profileName,
      messageId: message.messageId,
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
    });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error(`[whatsapp-cloud] broadcast receipt for ${status.messageId} failed:`, err instanceof Error ? err.message : String(err));
  }
}
