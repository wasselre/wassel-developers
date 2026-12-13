/**
 * Which of our WhatsApp lines a person's message leaves from. ONE rule for everything a person sends: a typed message,
 * a file, a place, a project (the store's sendChatMessage and startNewChat, and lib/projectMessageImages).
 *
 *   1. The line the caller names. One that is off is refused, never exchanged for another.
 *   2. The open chat's line.
 *   3. The only line it can be: the customer wrote on one of our active lines, or no line of theirs is known and the
 *      company has one.
 *   4. Otherwise the person chooses (pages/Chats/components/useSendLine), also when the customer's own line is off and
 *      one other is left: that is a number they do not know. A send that gets here
 *      without a choice is refused in words: a guess would answer the customer from a number they do not know.
 *
 * `data.device_id` is the FIRST line a conversation was seen on, not its line; until 14 Dec 2026 it decided.
 */
import type { AppModel, AppRecord, HaberchatDevice, WhatsAppNumber } from '@/types';
import { chatLines, lineLabel, switcherLines } from '@/pages/Chats/lib/chatLines';

export type SendLine =
  | { status: 'line'; deviceId: string }
  /** `several`: they wrote on more than one line. `unknown`: no line of theirs is known. `off`: theirs are off. */
  | { status: 'choose'; options: WhatsAppNumber[]; why: 'several' | 'unknown' | 'off' }
  | { status: 'none'; why: 'loading' | 'off' };

export interface SendLineInput {
  /** The conversation record's data; null for somebody with no conversation yet. */
  data: Record<string, unknown> | null | undefined;
  waDevices: WhatsAppNumber[] | null | undefined;
  waDevicesLive?: HaberchatDevice[] | null;
  /** False until the lines have been read once. */
  loaded?: boolean;
  /** The line the caller names: chosen by the person, or the line of a failed message sent again. */
  requested?: string | null;
  /** The open chat's line (lib/chat/openLine). */
  open?: string | null;
}

export function resolveSendLine({ data, waDevices, waDevicesLive, loaded = true, requested, open }: SendLineInput): SendLine {
  const active = switcherLines(waDevices);
  const isActive = (id: string) => active.some((d) => d.device_id === id);
  const isOff = (id: string) => (waDevices ?? []).some((d) => d.device_id === id && !d.is_active);
  if (requested) {
    // With no line readable at all there is nothing to check against; the server has the last word.
    if (isActive(requested) || (waDevices ?? []).length === 0) return { status: 'line', deviceId: requested };
    return { status: 'none', why: 'off' };
  }
  if (open && isActive(open)) return { status: 'line', deviceId: open };

  const theirs = chatLines(data);
  if (active.length === 0) {
    const only = theirs.length === 1 ? theirs[0] : theirs.length === 0 ? waDevicesLive?.[0]?.id : undefined;
    // With no line readable the server decides; with every listed line off, nothing can go.
    if (only && (waDevices ?? []).length === 0) return { status: 'line', deviceId: only };
    return { status: 'none', why: loaded ? 'off' : 'loading' };
  }
  const mine = active.filter((d) => theirs.includes(d.device_id));
  if (mine.length === 1) return { status: 'line', deviceId: mine[0]!.device_id };
  if (mine.length > 1) return { status: 'choose', options: mine, why: 'several' };
  // The operations line writes to project officers, not customers: it is offered only when there is no other.
  const customerLines = active.filter((d) => !d.is_operations);
  const options = customerLines.length > 0 ? customerLines : active;
  if (theirs.some(isOff)) return { status: 'choose', options, why: 'off' };
  if (options.length === 1) return { status: 'line', deviceId: options[0]!.device_id };
  return { status: 'choose', options, why: 'unknown' };
}

/** The conversation of a customer's number, if there is one. */
export function conversationData(models: AppModel[], records: Record<string, AppRecord[]>, chatWid: string | null | undefined): Record<string, unknown> | null {
  const chats = chatWid ? models.find((m) => m.name === 'chats') : undefined;
  const record = chats ? (records[chats.id] ?? []).find((r) => (r.data as Record<string, unknown>).wid === chatWid) : undefined;
  return (record?.data as Record<string, unknown> | undefined) ?? null;
}

/** The switcher's name with the end of the number, so two lines of one kind still differ. */
export function sendLineName(line: WhatsAppNumber, isAr: boolean): string {
  const name = lineLabel(line, isAr);
  const end = line.phone.replace(/\D/g, '').slice(-4);
  // Isolated left to right: digits in an Arabic line keep their order.
  return end && name !== line.phone ? `${name} · ⁦…${end}⁩` : name;
}

/** Why nothing can be sent yet, in words; null when a line is known. */
export function sendLineRefusal(line: SendLine, isAr: boolean): string | null {
  if (line.status === 'line') return null;
  if (line.status === 'choose') {
    return isAr ? 'لم يُرسل شيء: لنا أكثر من خط واتساب. اختر الخط الذي ترسل منه.' : 'Nothing was sent: we have more than one WhatsApp line. Choose the line to send from.';
  }
  if (line.why === 'loading') return isAr ? 'لم يُرسل شيء: خطوط واتساب ما زالت تُحمّل. أعد المحاولة بعد لحظة.' : 'Nothing was sent: the WhatsApp lines are still loading. Try again in a moment.';
  return isAr ? 'لم يُرسل شيء: خط واتساب هذا متوقف. اختر خطاً آخر، أو بلّغ المسؤول عن واتساب.' : 'Nothing was sent: this WhatsApp line is off. Choose another line, or tell whoever manages WhatsApp.';
}
