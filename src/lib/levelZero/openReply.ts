/**
 * The conversation of a reply somebody was given to answer, where they do not see the client's conversation otherwise
 * (20261214220000_open_reply_access.sql, docs/whatsapp/sales-lines.md). The database decides at every call whether the
 * reply is still theirs; nothing here is kept in the app's store, so no other screen can show it.
 */
import { sendMessage } from '@/lib/haberchat/client';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import { markRead } from '@/lib/whatsappCloud/data';
import type { ChatMessage } from '@/types';
import { responseRpc } from './responses';

export interface OpenReply {
  access: 'open_reply';
  reply_id: string;
  line: string;
  line_name_ar?: string | null;
  line_name_en?: string | null;
  wid: string;
  phone: string;
  can_send: boolean;
  official: boolean;
  /** Null while the reply is open; after their own answer, the moment this ends. */
  until: string | null;
  owner_name_ar?: string | null;
  owner_name_en?: string | null;
}
export type ReplyAccess = OpenReply | { access: 'normal' | 'none' };

export interface ReplyMessages {
  access: 'open_reply';
  messages: ChatMessage[];
  has_more: boolean;
  stopped_at: string | null;
  /** The customer's last message on the line this reply goes out on. */
  last_in_at: string | null;
  until: string | null;
}

export const openReplyAccess = (chat: string, opened = false): Promise<ReplyAccess> =>
  responseRpc<ReplyAccess>('app_open_reply_access', { p_chat: chat, p_opened: opened });

export const openReplyMessages = (chat: string, before?: ChatMessage): Promise<ReplyMessages | { access: 'none' }> =>
  responseRpc('app_open_reply_messages', { p_chat: chat, p_before: before?.date ?? null, p_before_id: before?.id ?? null });

type Send = (reply: OpenReply, body: string, reference: string) => Promise<void>;
let previewSend: Send | null = null;
export function installOpenReplyPreviewSend(send: Send): void {
  if (!import.meta.env.DEV) throw new Error('Preview only');
  previewSend = send;
}

/** Sends text on the line the customer wrote to. The same `reference` never goes out twice, so a retry is safe. */
export const sendOpenReply: Send = async (reply, body, reference) => {
  if (previewSend) return previewSend(reply, body, reference);
  await sendMessage({ deviceId: reply.line, phone: reply.phone, body, reference });
};

/** On an official line the customer sees their message as read once somebody opens it, as in every other conversation. */
export function markReplyRead(reply: OpenReply): void {
  if (previewSend || !reply.official || !cloudCapability().sendingEnabled) return;
  void markRead(reply.line, reply.phone).catch((err: unknown) => console.error('[open-reply] marking read failed:', err));
}

const DAY = 24 * 3_600_000;
/** WhatsApp takes free text on an official line for 24 hours after the customer's last message. */
export function textStillGoes(reply: Pick<OpenReply, 'official'>, lastInAt: string | null, now: number): boolean {
  return !reply.official || (lastInAt !== null && now - Date.parse(lastInAt) < DAY);
}

/** One thread from what is on screen and a new page or a fresh read: each message once, the fresh copy wins, in order. */
export function mergeMessages(shown: ChatMessage[], fresh: ChatMessage[]): ChatMessage[] {
  const byId = new Map(shown.map((m) => [m.id, m]));
  for (const m of fresh) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || (a.id < b.id ? -1 : 1));
}
