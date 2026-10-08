import { createContext, useContext } from 'react';
import { useLocation } from 'react-router-dom';

// The WhatsApp inbox renders in two places: standalone at /model/chats, and as
// the WhatsApp section of the Sales workspace. Its links (open a conversation,
// the phone back arrow, the source tabs, a newly started chat) must stay in
// whichever place the user is in, so they are built from this base path.

export const STANDALONE_CHATS_BASE = '/model/chats';
export const SALES_CHATS_BASE = '/sales-workspace/whatsapp';

/** Set by the host that renders the inbox; null outside any inbox. */
export const ChatsBasePathContext = createContext<string | null>(null);

/** The inbox's base path: the rendering host's, else the Sales workspace's
 *  when the user is anywhere in it (e.g. its tools menu), else standalone. */
export function useChatsBasePath(): string {
  const fromHost = useContext(ChatsBasePathContext);
  const { pathname } = useLocation();
  return fromHost ?? chatsBaseForPath(pathname);
}

export function chatsBaseForPath(pathname: string): string {
  return pathname === '/sales-workspace' || pathname.startsWith('/sales-workspace/') ? SALES_CHATS_BASE : STANDALONE_CHATS_BASE;
}

/** A conversation's URL under `base`, with its per-number `line` when given. */
export function chatPath(base: string, recordId: string, line?: string | null): string {
  const path = `${base}/${recordId}`;
  return line ? `${path}?line=${encodeURIComponent(line)}` : path;
}

/** An open conversation, in either place (not the list, not /new). */
export function isConversationPath(pathname: string): boolean {
  return /^\/(model\/chats|sales-workspace\/whatsapp)\/(?!new$)[^/]+$/.test(pathname);
}
