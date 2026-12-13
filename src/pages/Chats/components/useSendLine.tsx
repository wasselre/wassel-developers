import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { openChatLine } from '@/lib/chat/openLine';
import { conversationData, resolveSendLine, sendLineName, type SendLine } from '@/lib/chat/sendLine';
import { lastCustomerMessageAt } from '@/lib/whatsappCloud/data';
import { useAppStore } from '@/stores/appStore';
import type { WhatsAppNumber } from '@/types';
import { lineKind } from '../lib/chatLines';
import './sendLine.css';

/** After 24 hours of silence Meta takes only an approved template on an official line. */
const ANSWER_WINDOW_MS = 24 * 3_600_000;
const HELD_MS = 10 * 60_000;

/**
 * The line chosen for a sending that has not gone through yet: the window closes as soon as the person presses Send, so
 * a file that could not be made or uploaded leaves the choice here for the next try. Dropped once something was sent.
 */
const held = new Map<string, { deviceId: string; until: number }>();
export const holdSendLine = (chatWid: string, deviceId: string | null) => { if (deviceId) held.set(chatWid, { deviceId, until: Date.now() + HELD_MS }); };
export const dropSendLine = (chatWid: string) => { held.delete(chatWid); };
const heldLine = (chatWid: string | null | undefined) => {
  const kept = chatWid ? held.get(chatWid) : undefined;
  return kept && kept.until > Date.now() ? kept.deviceId : null;
};

const TEXT = {
  ar: {
    label: 'الإرسال من',
    last: (name: string) => `آخر رسالة من العميل وصلت على ${name}`,
    choose: 'اختر خط واتساب قبل الإرسال.',
    unknown: 'لا نعرف على أي خط يتواصل هذا العميل. اختر خط واتساب قبل الإرسال.',
    off: 'الخط الذي كتب عليه العميل متوقف. اختر خطاً آخر قبل الإرسال.',
    none: 'كل خطوط واتساب متوقفة، فلا يمكن الإرسال. بلّغ المسؤول عن واتساب.',
    loading: 'تُحمّل خطوط واتساب…',
    window: 'لم يكتب العميل على هذا الخط الرسمي خلال آخر 24 ساعة: لا يُرسل منه إلا قالب معتمد، من المحادثة نفسها.',
  },
  en: {
    label: 'Send from',
    last: (name: string) => `The customer’s last message came in on ${name}`,
    choose: 'Choose a WhatsApp line before sending.',
    unknown: 'We do not know which line this customer writes on. Choose a WhatsApp line before sending.',
    off: 'The line this customer wrote on is off. Choose another line before sending.',
    none: 'Every WhatsApp line is off, so nothing can be sent. Tell whoever manages WhatsApp.',
    loading: 'Loading the WhatsApp lines…',
    window: 'The customer has not written on this official line in the last 24 hours: only an approved template can go from it, in the chat itself.',
  },
};

/** When the customer last wrote on each line. A line whose answer did not come is left out: unknown is not "never". */
function useLastMessages(chatWid: string | null | undefined, lines: WhatsAppNumber[], data: Record<string, unknown> | null) {
  const key = chatWid && lines.length ? `${chatWid}|${lines.map((d) => d.device_id).join('|')}` : '';
  const [read, setRead] = useState<{ key: string; at: Record<string, string | null> }>({ key: '', at: {} });
  useEffect(() => {
    if (!key || !chatWid) return undefined;
    let alive = true;
    const meta = (data?.line_meta ?? {}) as Record<string, { last_message_at?: string; last_message_flow?: string } | undefined>;
    void Promise.all(lines.map(async ({ device_id }) => {
      try {
        return [device_id, await lastCustomerMessageAt(chatWid, device_id)] as const;
      } catch (err) {
        console.error('[send-line] last customer message:', err instanceof Error ? err.message : String(err));
        const last = meta[device_id];
        return last?.last_message_flow === 'in' && last.last_message_at ? [device_id, last.last_message_at] as const : null;
      }
    })).then((rows) => { if (alive) setRead({ key, at: Object.fromEntries(rows.filter((row) => row !== null)) }); });
    return () => { alive = false; };
    // The key says which lines of which customer; the conversation's own changes do not ask again while a window is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { ready: !key || read.key === key, at: read.key === key ? read.at : {} };
}

export interface SendLineChoice {
  /** The line everything in this sending leaves from; null until it is known. */
  deviceId: string | null;
  /** Nothing may leave yet. The reason is in `picker`. */
  blocked: boolean;
  /** An official line's free answers end at this moment; a later time cannot be scheduled on it. */
  until: number | null;
  /** The choice and its reasons, or nothing when there is nothing to say. */
  picker: ReactNode;
}

/**
 * Which WhatsApp line a sending window sends from. One possible line: no question. Several, or none known: the person
 * chooses among the switcher's lines, the one the customer last wrote on first, and nothing is chosen for them.
 * `active`: whether the window (or the button's question) is showing.
 */
export function useSendLine(chatWid: string | null | undefined, { active = true, requested, offerAll = false }: {
  active?: boolean;
  /** The line of the chat the window was opened from. */
  requested?: string | null;
  /** A new conversation may start on any of our lines, and may change the one line found. */
  offerAll?: boolean;
} = {}): SendLineChoice {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const reasonId = useId();
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const waDevices = useAppStore((s) => s.waDevices);
  const waDevicesLive = useAppStore((s) => s.waDevicesLive);
  const loaded = useAppStore((s) => s.waDevicesLoaded);
  const data = useMemo(() => (active ? conversationData(models, records, chatWid) : null), [active, models, records, chatWid]);
  const known = (id: string | null | undefined) => (id && (waDevices ?? []).some((d) => d.device_id === id && d.is_active) ? id : null);
  // The open chat is read once, when the window opens: closing it meanwhile does not move the sending.
  const [open] = useState(() => openChatLine(chatWid));
  const found: SendLine = resolveSendLine({ data, waDevices, waDevicesLive, loaded: loaded !== false, requested: known(requested), open });

  const [choice, setChoice] = useState<{ chatWid: string | null | undefined; deviceId: string } | null>(() => {
    const kept = heldLine(chatWid);
    return kept ? { chatWid, deviceId: kept } : null;
  });
  const everyLine = useMemo(() => (waDevices ?? []).filter((d) => d.is_active), [waDevices]);
  const options = offerAll && everyLine.length > 1 ? everyLine : found.status === 'choose' ? found.options : [];
  const chosen = choice && choice.chatWid === chatWid && options.some((d) => d.device_id === choice.deviceId) ? choice.deviceId : null;
  const deviceId = chosen ?? (found.status === 'line' ? found.deviceId : null);
  const line = deviceId ? (waDevices ?? []).find((d) => d.device_id === deviceId) ?? null : null;

  const asked = !active ? [] : options.length > 0 ? options : line && lineKind(line) === 'official' ? [line] : [];
  const last = useLastMessages(chatWid, asked, data);
  const newest = options.filter((d) => last.at[d.device_id]).sort((a, b) => last.at[b.device_id]!.localeCompare(last.at[a.device_id]!))[0];
  const ordered = newest ? [newest, ...options.filter((d) => d !== newest)] : options;

  const official = !!line && lineKind(line) === 'official';
  const lastHere = deviceId ? last.at[deviceId] : undefined;
  const until = official && lastHere !== undefined ? (lastHere ? Date.parse(lastHere) + ANSWER_WINDOW_MS : 0) : null;
  const windowOver = until !== null && until <= Date.now();

  const reason = found.status === 'none' ? (found.why === 'loading' ? t.loading : t.none)
    : !deviceId ? (found.status === 'choose' && found.why !== 'several' ? t[found.why] : t.choose)
      : windowOver ? t.window : null;
  const picker = !active || (options.length === 0 && !reason) ? null : (
    <div className="send-line" data-send-line role="group" aria-label={t.label} aria-describedby={reason ? reasonId : undefined}>
      {options.length > 0 && <span className="send-line__label" aria-hidden="true">{t.label}</span>}
      {options.length > 0 && (last.ready || deviceId
        ? <ChoiceButtons label={t.label} value={deviceId ?? ''} onChange={(id) => setChoice({ chatWid, deviceId: id })}
            options={ordered.map((d) => ({ value: d.device_id, label: sendLineName(d, isAr) }))} />
        : <span className="send-line__hint" role="status">{t.loading}</span>)}
      {last.ready && newest && <p className="send-line__hint">{t.last(sendLineName(newest, isAr))}</p>}
      {reason && <p id={reasonId} className="send-line__reason" role="status">{reason}</p>}
    </div>
  );
  return { deviceId, blocked: !deviceId || windowOver, until, picker };
}
