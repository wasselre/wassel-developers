import { useEffect, useRef, useState } from 'react';
import { clientHistory, type ClientConversation, type ClientHistoryApi } from '@/lib/manychatClientHistory/client';
import { manychatConversationUrl } from '@/lib/manychatConversation';

export type ManyChatConversation =
  | { status: 'loading' | 'none' | 'error'; url: null }
  | { status: 'ready'; url: string };

/** The client's most recently active ManyChat conversation (several numbers can
 *  share one client); contacts without a valid conversation URL are skipped. */
export function latestConversationUrl(contacts: ClientConversation[]): string | null {
  const ranked = [...contacts].sort((a, b) => (b.last_activity_at ?? '').localeCompare(a.last_activity_at ?? ''));
  for (const contact of ranked) {
    const url = manychatConversationUrl(contact.account_id, contact.contact_id);
    if (url) return url;
  }
  return null;
}

/** Link to this client's conversation in ManyChat, where the team replies. */
export function useManyChatConversation(clientId: string | null, api: Pick<ClientHistoryApi, 'contacts'> = clientHistory): ManyChatConversation {
  const [state, setState] = useState<ManyChatConversation>({ status: clientId ? 'loading' : 'none', url: null });
  // Looked up once per client; a caller passing a new api object each render
  // must not refetch.
  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => {
    if (!clientId) { setState({ status: 'none', url: null }); return; }
    let active = true;
    setState({ status: 'loading', url: null });
    apiRef.current.contacts(clientId)
      .then((rows) => {
        if (!active) return;
        const url = latestConversationUrl(rows);
        setState(url ? { status: 'ready', url } : { status: 'none', url: null });
      })
      .catch(() => { if (active) setState({ status: 'error', url: null }); });
    return () => { active = false; };
  }, [clientId]);
  return state;
}
