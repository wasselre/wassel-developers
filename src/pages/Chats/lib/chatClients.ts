import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

/**
 * A chat's linked client when the client record is not in the browser. Someone who reads only some clients (own or
 * team, or none: the WhatsApp workspace's inbox key opens client chats by itself, migration 20261225300000) sees client
 * chats whose clients and follow-ups never load for them. The server says, for those links only, whether the client
 * still exists and whether its WhatsApp follow-up waits on the customer (`app_whatsapp_chat_clients`, 20261228100000).
 * Someone who reads every client has them all loaded, so a link to a record that is not there is a deleted client.
 *
 * An entry exists only for a link that was considered: a link nobody asked about (not an id, not sent yet) is never
 * called deleted.
 */
export interface ChatClientState { live: boolean; waiting: boolean }
export type ChatClientStates = ReadonlyMap<string, ChatClientState>;

/** The server takes at most 1000 ids per call (it refuses more, never cuts them). */
export const CHAT_CLIENTS_BATCH = 1000;
const ANSWER_WAIT_MS = 8000;
const RETRY_MS = 5000;
const SETTLE_MS = 400;
const FOLLOW_UP_MS = 4000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The client id a chat links to, stored as a string or a one-item list. */
export function chatClientLink(data: Record<string, unknown>): string | null {
  const raw = Array.isArray(data.client_link) ? data.client_link[0] : data.client_link;
  // The server answers in lower case; a link stored otherwise must still find its answer.
  return typeof raw === 'string' && raw !== '' ? raw.toLowerCase() : null;
}

export type ClientLinkState = 'client' | 'deleted' | 'none' | 'pending';

/** `hasClient`: the client (stored link or phone match) is in the browser. `known`: the answer so far, null while it loads. */
export function clientLinkState(link: string | null, hasClient: boolean, known: ChatClientStates | null): ClientLinkState {
  if (hasClient) return 'client';
  if (!link) return 'none';
  if (known === null) return 'pending';
  const state = known.get(link);
  return !state || state.live ? 'client' : 'deleted';
}

/** Asks the server in batches. Every asked id gets an entry: returned ones are live, the others deleted. */
export async function askChatClients(ids: readonly string[]): Promise<Map<string, ChatClientState>> {
  if (!supabase) throw new Error('No database connection');
  const out = new Map<string, ChatClientState>();
  for (let at = 0; at < ids.length; at += CHAT_CLIENTS_BATCH) {
    const batch = ids.slice(at, at + CHAT_CLIENTS_BATCH);
    const { data, error } = await supabase.rpc('app_whatsapp_chat_clients', { p_ids: batch });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    for (const id of batch) out.set(id, { live: false, waiting: false });
    for (const row of (data ?? []) as { client_id: string; waiting: boolean }[]) out.set(row.client_id, { live: true, waiting: row.waiting === true });
  }
  return out;
}

const assumeLive = (ids: readonly string[]) => new Map(ids.map((id) => [id, { live: true, waiting: false }]));

/**
 * The answer for linked clients that are not in the browser; null only until the first answer can be trusted (access
 * still loading, the first reply not back and not yet given up on). It asks again when the set of links changes or
 * one of those chats changes (`freshness`: a customer's reply moves a chat out of «بانتظار الرد»), keeping the last
 * answer meanwhile, with a newly linked client counted as live, so no count jumps. A failed or late read counts every
 * client as live and not waiting (never deleted on a guess) and is tried once more.
 */
export function useChatClientStates(missing: readonly string[], ready: boolean, readsEveryClient: boolean, freshness = ''): ChatClientStates | null {
  const ids = useMemo(() => [...new Set(missing.filter((id) => UUID.test(id)))].sort(), [missing]);
  const key = ids.join(',');
  const asking = ready && !readsEveryClient && ids.length > 0;
  const [answer, setAnswer] = useState<Map<string, ChatClientState> | null>(null);
  const [retry, setRetry] = useState(0);
  const seq = useRef(0);
  const applied = useRef(0);
  const retried = useRef(false);
  const settled = useRef(false);

  // Nothing to ask is an answer too: a link that appears later is then provisional, not a reason to show loading.
  useEffect(() => { if (ready && !asking) setAnswer((prev) => prev ?? new Map()); }, [ready, asking]);

  useEffect(() => {
    if (!asking) return;
    const asked = key.split(',');
    const timers: ReturnType<typeof setTimeout>[] = [];
    const ask = (onFail: (err: unknown, stale: boolean) => void) => {
      const mine = ++seq.current;
      return askChatClients(asked).then((states) => {
        if (mine < applied.current) return;
        applied.current = mine;
        settled.current = true;
        setAnswer((prev) => new Map([...(prev ?? []), ...states]));
      }, (err: unknown) => onFail(err, mine < applied.current));
    };
    // A chat changes before its follow-up does (the reply is saved, then the intake moves the follow-up), so a change
    // is asked about once at once and once more a few seconds later (business review, 16 Dec).
    const followUp = settled.current;
    timers.push(setTimeout(() => setAnswer((prev) => prev ?? assumeLive(asked)), ANSWER_WAIT_MS));
    timers.push(setTimeout(() => {
      void ask((err, stale) => {
        console.error('[chats] linked clients not read:', err);
        // A newer answer already landed: a failure never overwrites it with a guess.
        if (!stale) setAnswer((prev) => new Map([...assumeLive(asked), ...(prev ?? [])]));
        if (!retried.current) { retried.current = true; timers.push(setTimeout(() => setRetry((n) => n + 1), RETRY_MS)); }
      });
    }, SETTLE_MS));
    if (followUp) timers.push(setTimeout(() => { void ask(() => undefined); }, FOLLOW_UP_MS));
    return () => { for (const timer of timers) clearTimeout(timer); };
  }, [asking, key, freshness, retry]);

  return useMemo(() => {
    if (!ready) return null;
    if (readsEveryClient) return new Map(ids.map((id) => [id, { live: false, waiting: false }]));
    if (!answer) return asking ? null : new Map();
    const merged = new Map(answer);
    for (const id of ids) if (!merged.has(id)) merged.set(id, { live: true, waiting: false });
    return merged;
  }, [ready, readsEveryClient, asking, answer, ids]);
}

export type InboxChatClient = { status: 'none' | 'loading' | 'failed' } | { status: 'found'; name: string | null };

/**
 * The conversation's linked client for someone who does not have the client record in the browser (the inbox key
 * alone, or own/team clients): its name and nothing else, within their chat scope (`app_whatsapp_chat_client`,
 * migration 20261228200000). `none`: no live client they may see; the conversation then behaves as an unlinked chat.
 */
export function useInboxChatClient(clientId: string | null): InboxChatClient {
  const [state, setState] = useState<{ id: string; value: InboxChatClient } | null>(null);
  useEffect(() => {
    if (!clientId || !UUID.test(clientId)) return;
    let live = true;
    const read = async () => {
      if (!supabase) throw new Error('No database connection');
      const { data, error } = await supabase.rpc('app_whatsapp_chat_client', { p_client: clientId });
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      const row = ((data ?? []) as { client_id: string; client_name: string | null }[])[0];
      return row ? { status: 'found' as const, name: row.client_name } : { status: 'none' as const };
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    const attempt = (tries: number) => read().then((value) => { if (live) setState({ id: clientId, value }); }, (err: unknown) => {
      console.error('[chats] linked client not read:', err);
      // Tried once more: a failure keeps the chat linked (no second client), so it should not last the visit.
      if (live && tries > 0) retry = setTimeout(() => attempt(tries - 1), 3000);
      else if (live) setState({ id: clientId, value: { status: 'failed' } });
    });
    attempt(1);
    return () => { live = false; clearTimeout(retry); };
  }, [clientId]);
  if (!clientId || !UUID.test(clientId)) return { status: 'none' };
  return state?.id === clientId ? state.value : { status: 'loading' };
}
