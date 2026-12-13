import type { WhatsAppNumber } from '@/types';
import { chatLineRows, lineGroupOf, switcherLines, type ChatLineRow } from './chatLines';

/**
 * Which of a customer's chats (one per line) a page opens.
 *
 * The address's `?line=`, when this customer has a chat on it. An address without one (a notification, a task, an old
 * link), or with a line that is gone, opens the line of the customer's NEWEST INCOMING message; a customer who never
 * wrote opens on our newest message's line. The list's rows carry each line's newest message in either direction, which
 * often settles it; when one of our answers is newer than anything they are known to have written, the messages are asked.
 */
export type PageLine =
  | { status: 'open'; group: string }
  | { status: 'ask'; rows: ChatLineRow[] };

export function decidePageLine(
  data: Record<string, unknown>, waDevices: WhatsAppNumber[] | null | undefined, requested: string | null,
): PageLine | null {
  const rows = chatLineRows(data, switcherLines(waDevices));
  if (rows.length === 0) return null;
  const asked = rows.find((row) => row.group === requested);
  if (asked) return { status: 'open', group: asked.group };
  if (rows.length === 1) return { status: 'open', group: rows[0]!.group };
  const wrote = newestIncoming(rows);
  if (wrote && rows.every((row) => row === wrote || row.last_message_flow === 'in' || (row.last_message_at ?? '') <= (wrote.last_message_at ?? ''))) {
    return { status: 'open', group: wrote.group };
  }
  return { status: 'ask', rows };
}

/** The line after asking. `session`: where the customer's newest message came in; null when they never wrote; undefined when it could not be read. */
export function answeredPageLine(rows: ChatLineRow[], waDevices: WhatsAppNumber[], session: string | null | undefined): string {
  const group = session ? lineGroupOf(session, switcherLines(waDevices)) : null;
  if (group && rows.some((row) => row.group === group)) return group;
  // Rows come newest first.
  return (session === undefined ? newestIncoming(rows) : undefined)?.group ?? rows[0]!.group;
}

function newestIncoming(rows: ChatLineRow[]): ChatLineRow | undefined {
  return rows.filter((row) => row.last_message_flow === 'in' && row.last_message_at)
    .sort((a, b) => b.last_message_at!.localeCompare(a.last_message_at!))[0];
}

/** The session a conversation's newest incoming message is on, as its record knows it: for a link made from the record. */
export function incomingLine(data: Record<string, unknown>): string | null {
  const meta = (data.line_meta ?? {}) as Record<string, { last_message_at?: string | null; last_message_flow?: string | null } | null>;
  return Object.entries(meta).filter(([, m]) => m?.last_message_flow === 'in' && m.last_message_at)
    .sort(([, a], [, b]) => b!.last_message_at!.localeCompare(a!.last_message_at!))[0]?.[0] ?? null;
}
