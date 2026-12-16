import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { assistantKey } from './chatQueue';

/**
 * What the WhatsApp assistant is doing in each conversation (app_wa_agent_feed → conversations: active, human, paused,
 * stopped), for the chat list's groups. Read once when the list opens and again when `refresh` changes. The feed is the
 * assistant's own read and keeps its own access check: someone it refuses (no Sales membership) gets `null`, and the list
 * then shows no assistant groups at all rather than a wrong one.
 */
export type AssistantConversation = { session: string; chat_wid: string; status: string };

type Source = () => Promise<AssistantConversation[]>;
let previewSource: Source | null = null;
/** The design preview answers from its sample data; nothing else calls this. */
export function setAssistantStatesSource(source: Source | null) { previewSource = source; }

async function readFeed(): Promise<AssistantConversation[]> {
  if (previewSource) return previewSource();
  if (!supabase) throw new Error('not_configured');
  const { data, error } = await supabase.rpc('app_wa_agent_feed');
  if (error) throw new Error(error.message);
  const rows = ((data ?? {}) as { conversations?: unknown }).conversations;
  return Array.isArray(rows) ? (rows as AssistantConversation[]) : [];
}

export function useAssistantStates(refresh: unknown): Map<string, string> | null {
  const [states, setStates] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    let live = true;
    readFeed()
      .then((rows) => { if (live) setStates(new Map(rows.map((r) => [assistantKey(r.session, r.chat_wid), r.status]))); })
      .catch(() => { if (live) setStates(null); });
    return () => { live = false; };
  }, [refresh]);
  return states;
}
