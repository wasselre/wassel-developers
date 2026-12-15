import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';

/**
 * A chat's linked client when the client record is not in the browser. Someone who reads only some clients (own or
 * team, or none: the WhatsApp workspace's inbox key opens client chats by itself, migration 20261225300000) sees client
 * chats whose clients and follow-ups never load for them. The server says, for those links only, whether the client
 * still exists and whether its WhatsApp follow-up waits on the customer (`app_whatsapp_chat_clients`, 20261228100000).
 * Someone who reads every client has them all loaded, so a link to a record that is not there is a deleted client.
 */
export interface ChatClientState { waiting: boolean }
export type ChatClientStates = ReadonlyMap<string, ChatClientState>;

const NONE: ChatClientStates = new Map();

/** The client id a chat links to, stored as a string or a one-item list. */
export function chatClientLink(data: Record<string, unknown>): string | null {
  const raw = Array.isArray(data.client_link) ? data.client_link[0] : data.client_link;
  return typeof raw === 'string' && raw !== '' ? raw : null;
}

export type ClientLinkState = 'client' | 'deleted' | 'none' | 'pending';

/** `hasClient`: the client (stored link or phone match) is in the browser. `known`: the server's answer, null while it loads. */
export function clientLinkState(link: string | null, hasClient: boolean, known: ChatClientStates | null): ClientLinkState {
  if (hasClient) return 'client';
  if (!link) return 'none';
  if (known === null) return 'pending';
  return known.has(link) ? 'client' : 'deleted';
}

/**
 * The server's answer for linked clients that are not in the browser; null until it can be trusted (access still
 * loading, or the first answer not back). While a newer set is asked, the last answer stands and a newly linked client
 * counts as live, so the counts never jump while the list grows. A failed read counts every asked client as live and
 * not waiting: a chat is never called deleted on a guess.
 */
export function useChatClientStates(missing: readonly string[], ready: boolean, readsEveryClient: boolean): ChatClientStates | null {
  const key = useMemo(() => [...new Set(missing)].sort().join(','), [missing]);
  const [answer, setAnswer] = useState<{ key: string; states: ChatClientStates } | null>(null);
  const asking = ready && !readsEveryClient && key !== '';
  useEffect(() => {
    if (!asking) return;
    const ids = key.split(',');
    const assumeLive = () => new Map(ids.map((id) => [id, { waiting: false }]));
    if (!supabase) { setAnswer({ key, states: assumeLive() }); return; }
    let live = true;
    void Promise.resolve(supabase.rpc('app_whatsapp_chat_clients', { p_ids: ids })).then(({ data, error }) => {
      if (!live) return;
      if (error) {
        console.error('[chats] linked clients not read:', error.code, error.message);
        setAnswer({ key, states: assumeLive() });
        return;
      }
      const rows = (data ?? []) as { client_id: string; waiting: boolean }[];
      setAnswer({ key, states: new Map(rows.map((row) => [row.client_id, { waiting: row.waiting === true }])) });
    });
    return () => { live = false; };
  }, [asking, key]);
  return useMemo(() => {
    if (!ready) return null;
    if (!asking) return NONE;
    if (!answer) return null;
    if (answer.key === key) return answer.states;
    const asked = new Set(answer.key.split(','));
    const merged = new Map(answer.states);
    for (const id of key.split(',')) if (!asked.has(id)) merged.set(id, { waiting: false });
    return merged;
  }, [ready, asking, answer, key]);
}
