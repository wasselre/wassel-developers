/**
 * The calm chat list's sorting (owner, Chats round 4, 16 Dec 2026): which queue a chat is in (Mine · Unassigned ·
 * All), which group it sits under (Waiting for the team · Assistant is answering · Other chats) and the one small tag
 * a row may carry. Pure functions, no data of their own: the list passes what it already reads.
 */

export type ChatQueue = 'mine' | 'unassigned' | 'all';
export type ChatGroup = 'team' | 'assistant' | 'other';

const firstId = (value: unknown): string | null => {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && v.length > 0 ? v : null;
};

/** Who a chat belongs to: the chat's own owner fields, then its linked client's owner (the client's salesperson). */
export function chatOwners(chat: Record<string, unknown>, client: Record<string, unknown> | null): string[] {
  const out = [chat.client_owner, chat.owner, client?.client_owner, client?.owner]
    .map(firstId)
    .filter((v): v is string => v !== null);
  return [...new Set(out)];
}

/** Mine: someone made me the owner. Unassigned: nobody owns it yet. Every chat is in «All». */
export function inQueue(queue: ChatQueue, owners: readonly string[], me: string | null): boolean {
  if (queue === 'all') return true;
  if (queue === 'unassigned') return owners.length === 0;
  return !!me && owners.includes(me);
}

/** The assistant's state of a conversation (app_wa_agent_conversations.status) as the list's group. */
export function groupOf(assistantStatus: string | null | undefined): ChatGroup {
  if (assistantStatus === 'human') return 'team';
  if (assistantStatus === 'active') return 'assistant';
  return 'other';
}

/** The key the assistant files a conversation under: its line (session) and the customer's WhatsApp id. */
export const assistantKey = (session: string, chatWid: string) => `${session}\u0000${chatWid}`;

export type RowTagKind = 'deleted' | 'closed' | 'archived' | 'waiting' | 'advertiser' | 'officer' | 'contact';

/** At most one small tag per row (P13.S2.2, owner: calm rows): the most useful one wins. */
export function rowTag(state: { deleted: boolean; status: string; waiting: boolean; advertiser: boolean; officer: boolean; contact: boolean }): RowTagKind | null {
  if (state.deleted) return 'deleted';
  if (state.status === 'resolved') return 'closed';
  if (state.status === 'archived') return 'archived';
  if (state.waiting) return 'waiting';
  if (state.advertiser) return 'advertiser';
  if (state.officer) return 'officer';
  if (state.contact) return 'contact';
  return null;
}
