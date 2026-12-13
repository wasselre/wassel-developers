/**
 * A customer's "stop" and "start" on any line, read from the whole message and saved whoever has the chat: the
 * assistant on, off or paused, or a colleague. The stop list ends broadcasts, flows and the assistant's own
 * messages (migration 20261214100100); "start" goes through the assistant's way back (20261214100000).
 */

import { whatsappCloudCapability } from '../../src/lib/isolation/whatsappCloud.js';
import { isOptBackWord, STOP_CONFIRMATION_TEXT } from '../../src/lib/whatsappAgent/builtInWords.js';
import { DEFAULT_ASSISTANT_RULES, readAssistantRules, wholeMessageStop, type AssistantRules } from '../../src/lib/whatsappAgent/rules.js';
import { uuidV5FromWidSync } from './chatIngest.js';
import { getServiceSupabase } from './supabaseServer.js';
import { cloudLineForSend } from './whatsappCloud/lines.js';
import { sendOnCloudLine } from './whatsappCloud/send.js';
import { sendAnswerOnLine } from './whatsappGateway.js';
import { recordOutboundMessage } from './whatsappSendAuth.js';

const RULES_MEMORY_MS = 60_000;
let rulesMemory: { rules: AssistantRules; until: number } | null = null;
/** The company's stop words, remembered for a minute. When they can't be read the built-in ones stand: never no stop. */
async function companyRules(): Promise<AssistantRules> {
  if (rulesMemory && rulesMemory.until > Date.now()) return rulesMemory.rules;
  try {
    const { data, error } = await getServiceSupabase().from('app_wa_agent_rule_settings').select('opt_out_phrases, opt_out_exact').eq('id', true).maybeSingle();
    if (error) throw new Error(error.message);
    const rules = readAssistantRules(data);
    rulesMemory = { rules, until: Date.now() + RULES_MEMORY_MS };
    return rules;
  } catch (err) {
    console.error('[whatsapp-stop] company stop words not read, using the built-in ones:', err instanceof Error ? err.message : String(err));
    return DEFAULT_ASSISTANT_RULES;
  }
}

/** The whole message asks to stop or to start again; null for anything else. */
async function stopOrStart(text: string): Promise<'stop' | 'start' | null> {
  if (isOptBackWord(text)) return 'start';
  if (wholeMessageStop(DEFAULT_ASSISTANT_RULES, text)) return 'stop';
  return wholeMessageStop(await companyRules(), text) ? 'stop' : null;
}

export interface StopMessage {
  session: string;
  chatWid: string;
  messageId: string;
  text: string;
  /** When the customer sent it, not when it reached us; null when that is unknown. */
  at: string | null;
}

/** A stop or start that could not be saved: the message has to come again. */
export class WordNotSaved extends Error {
  constructor(readonly word: 'stop' | 'start', reason: string) { super(`${word} not saved: ${reason}`); }
}
/**
 * A start not saved must not reach the assistant yet: still stopped, it would answer nothing, and the resend would
 * be a duplicate to it. A stop not saved does: the assistant reads it itself.
 */
export const holdsAssistant = (err: unknown): boolean => err instanceof WordNotSaved && err.word === 'start';

/** Saves a stop for every chat of this customer and confirms it when it is new. Throws when it could not be saved, so the message is sent again. */
async function fileStop(message: StopMessage): Promise<void> {
  const { data, error } = await getServiceSupabase().rpc('app_wa_opt_out_file', {
    p_chat_wid: message.chatWid, p_chat_record: uuidV5FromWidSync(message.chatWid), p_message_id: message.messageId,
    p_at: message.at, p_note: message.text.slice(0, 300),
  });
  if (error) throw new WordNotSaved('stop', error.message);
  if ((data as { confirm?: boolean } | null)?.confirm === true) await sendConfirmation(message.session, message.chatWid, message.messageId);
}

/** Brings the customer back. It takes the chat's own locks, so nothing may be held when this is called. */
async function fileStart(message: Pick<StopMessage, 'chatWid' | 'messageId' | 'at'>): Promise<void> {
  const { error } = await getServiceSupabase().rpc('app_wa_opt_back_keyword', {
    p_chat_wid: message.chatWid, p_message_id: message.messageId, p_at: message.at ?? new Date().toISOString(),
  });
  if (error) throw new WordNotSaved('start', error.message);
}

/** Saves a stop or start word; returns which one the message was. */
export async function fileStopWord(message: StopMessage): Promise<'stop' | 'start' | null> {
  const word = await stopOrStart(message.text);
  if (word === 'stop') await fileStop(message);
  if (word === 'start') await fileStart(message);
  return word;
}

/**
 * Tells the customer their stop is done, for a stop someone else saved (the assistant). Call it after the stop is
 * committed; calling it again is harmless: it sends once per stop, and never to someone who was already stopped.
 */
export async function confirmStop(session: string, chatWid: string, messageId: string): Promise<void> {
  try {
    const { data, error } = await getServiceSupabase().rpc('app_wa_opt_out_confirm', { p_chat_wid: chatWid, p_message_id: messageId });
    if (error) throw new Error(error.message);
    if (data === true) await sendConfirmation(session, chatWid, messageId);
  } catch (err) {
    console.error(`[whatsapp-stop] confirmation on ${session} failed:`, err instanceof Error ? err.message : String(err));
  }
}

/** The gateway may take 20 seconds to answer; the assistant's round and the webhook wait for this, so it gets less. */
const SEND_LIMIT_MS = 10_000;
/** The one for a stop that came in meanwhile gets less again, so that both together take fifteen seconds at most. */
const NEXT_LIMIT_MS = 5_000;
async function withinLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000} seconds`)), ms); });
  try { return await Promise.race([work, limit]); } finally { clearTimeout(timer); }
}

/** The same words on every line, official or gateway: a stop ends every automatic message, not only broadcasts. */
async function send(session: string, chatWid: string, reference: string): Promise<{ wid: string; body: string }> {
  const line = await cloudLineForSend(session);
  if (!line) return { wid: (await sendAnswerOnLine({ deviceId: session, phone: chatWid, body: STOP_CONFIRMATION_TEXT, reference })).wid, body: STOP_CONFIRMATION_TEXT };
  // Sending alone decides, also for a company without broadcasts: this is one plain reply to the customer's own message.
  if (whatsappCloudCapability.sendingEnabled !== true) throw new Error('sending is off on official lines');
  const phone = chatWid.startsWith('bsuid:') ? chatWid.slice('bsuid:'.length) : `+${chatWid.split('@')[0] ?? ''}`;
  return { wid: (await sendOnCloudLine(line, { phone, body: STOP_CONFIRMATION_TEXT, reference })).wid, body: STOP_CONFIRMATION_TEXT };
}

interface Asked { session: string; chatWid: string; messageId: string }

/** Sends one confirmation and records it; false when it did not go, or ran out of time. */
async function trySend({ session, chatWid, messageId }: Asked, ms: number): Promise<boolean> {
  const reference = `optout:${messageId}`;
  try {
    const { wid, body } = await withinLimit(send(session, chatWid, reference), ms);
    await recordOutboundMessage({ chatWid, deviceId: session, body, reference, sendSource: 'opt_out', messageWid: wid, outcome: 'accepted' });
    return true;
  } catch (err) {
    console.error(`[whatsapp-stop] confirmation on ${session} failed:`, err instanceof Error ? err.message : String(err));
    return false;
  }
}

/**
 * A failed confirmation is logged; the stop stands. A stop the customer wrote while it was being sent is answered then,
 * once, where they wrote it; with none, their next stop is answered. One that ran out of time may still have gone: the
 * customer may then hear it twice, never not at all.
 */
async function sendConfirmation(session: string, chatWid: string, messageId: string): Promise<void> {
  if (await trySend({ session, chatWid, messageId }, SEND_LIMIT_MS)) return;
  const { data, error } = await getServiceSupabase().rpc('app_wa_opt_out_confirm_next', { p_chat_wid: chatWid, p_message_id: messageId });
  if (error) { console.error('[whatsapp-stop] the failed confirmation was not noted:', error.message); return; }
  const next = data as { session: string; chat_wid: string; message_id: string } | null;
  if (!next || await trySend({ session: next.session, chatWid: next.chat_wid, messageId: next.message_id }, NEXT_LIMIT_MS)) return;
  const { error: noted } = await getServiceSupabase().rpc('app_wa_opt_out_confirm_failed', { p_chat_wid: next.chat_wid, p_message_id: next.message_id });
  if (noted) console.error('[whatsapp-stop] the failed confirmation was not noted:', noted.message);
}

const ECHO_MINUTES = 10;
/**
 * The gateway echoes our own confirmation back, sometimes before its send was recorded. It is not a colleague
 * writing, which would pause the assistant. True when the message was that echo: our exact words, and a
 * confirmation for this chat tried within the last minutes (one noted as failed may still have gone out), so a
 * colleague who copies the text is still a colleague.
 */
export async function isConfirmationEcho(chatWid: string, messageId: string, body: string | null): Promise<boolean> {
  if (body?.trim() !== STOP_CONFIRMATION_TEXT) return false;
  const since = new Date(Date.now() - ECHO_MINUTES * 60_000).toISOString();
  const { data, error: readError } = await getServiceSupabase().from('app_whatsapp_opt_outs').select('chat_wid')
    .eq('chat_wid', chatWid).gte('confirmation_at', since).maybeSingle();
  if (readError) throw new Error(`Confirmation echo: ${readError.message}`);
  if (!data) return false;
  const { error } = await getServiceSupabase().from('chat_messages').update({ send_source: 'opt_out' }).eq('id', messageId).is('send_source', null);
  if (error) console.error('[whatsapp-stop] could not mark the confirmation echo:', error.message);
  return true;
}
