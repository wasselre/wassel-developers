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
