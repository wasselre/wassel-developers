// The stop list: customers who asked for no more automatic messages. The browser reads a chat's row under the table's
// own row security; taking a chat off the list goes through the database function, which checks the person's
// permission and keeps their name and the time.
import { cloudDatabase } from './client';

export interface StopEntry {
  chat_wid: string;
  source: 'keyword' | 'person';
  opted_out_at: string;
}

/** This chat's row on the stop list; null when it is not on it, or this person may not read it. */
export async function loadStopEntry(chatWid: string): Promise<StopEntry | null> {
  const client = cloudDatabase();
  if (!client) return null;
  const { data, error } = await client.from('app_whatsapp_opt_outs').select('chat_wid, source, opted_out_at').eq('chat_wid', chatWid).limit(1);
  if (error) throw new Error(error.message);
  return (data as StopEntry[])[0] ?? null;
}

/** Automatic messages start again for this customer. True when the chat was taken off the stop list. */
export async function startAutomaticMessages(chatWid: string): Promise<boolean> {
  const client = cloudDatabase();
  if (!client) throw new TypeError('Failed to fetch');
  const { data, error } = await client.rpc('app_wa_opt_back_staff', { p_chat_wid: chatWid });
  if (error) throw new Error(error.message);
  return (data as { back?: boolean } | null)?.back === true;
}

/** Marketing turned off by the customer in WhatsApp (Meta's 131050): marketing broadcasts skip them until they come back. */
export interface MarketingOffEntry {
  chat_wid: string;
  off_at: string;
}

/** This chat's marketing-off row while marketing stays off; null when it is on, or this person may not read it. */
export async function loadMarketingOff(chatWid: string): Promise<MarketingOffEntry | null> {
  const client = cloudDatabase();
  if (!client) return null;
  const { data, error } = await client.from('app_whatsapp_marketing_off').select('chat_wid, off_at').eq('chat_wid', chatWid).is('back_at', null).limit(1);
  if (error) throw new Error(error.message);
  return (data as MarketingOffEntry[])[0] ?? null;
}

/** Marketing broadcasts reach this customer again. True when marketing is now on for the chat. */
export async function startMarketingMessages(chatWid: string): Promise<boolean> {
  const client = cloudDatabase();
  if (!client) throw new TypeError('Failed to fetch');
  const { data, error } = await client.rpc('app_wa_marketing_back', { p_chat_wid: chatWid });
  if (error) throw new Error(error.message);
  return (data as { back?: boolean } | null)?.back === true;
}

/** A flow's marketing step that did not go to this customer for want of a recorded consent (migration 20261224500000). */
export interface FlowSkipEntry {
  reason: 'no_consent';
  flow_name_ar: string;
  flow_name_en: string;
  at: string;
}

/**
 * The newest such skip in the last 30 days, while the customer still has no consent; null when there is none, or this
 * person may not open the conversation. The database decides both.
 */
export async function loadFlowSkip(chatWid: string): Promise<FlowSkipEntry | null> {
  const client = cloudDatabase();
  if (!client) return null;
  const { data, error } = await client.rpc('app_whatsapp_chat_flow_skip', { p_chat_wid: chatWid });
  if (error) throw new Error(error.message);
  return (data as FlowSkipEntry | null) ?? null;
}
