import { useEffect, useMemo, useState } from 'react';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { newestCustomerSession } from '@/lib/whatsappCloud/data';
import { useAppStore } from '@/stores/appStore';
import { chatLineRows, switcherLines } from '../lib/chatLines';
import { answeredPageLine, decidePageLine } from '../lib/pageLine';
import ChatDetail from './ChatDetail';

/**
 * A conversation on ONE of the customer's lines, wherever it opens (the Chats page, the pop-ups): its messages, badge,
 * 24-hour rule, templates and the number it answers from are all that line's. The line is settled once, when the
 * conversation opens (lib/pageLine): a message that comes in on another line is said beside the message box and never
 * moves the conversation under somebody's hands.
 */
export default function ChatAtLine({ recordId, line = null, onePane, onLine, sidePanel = false }: {
  recordId: string;
  /** Room for the client status panel beside the conversation. */
  sidePanel?: boolean;
  /** The line the address or the caller names. */
  line?: string | null;
  onePane?: boolean;
  /** The page keeps the line in its address: `settled` writes the line found there, otherwise the person went to it. */
  onLine?: (line: string, settled: boolean) => void;
}) {
  const language = useStandardLanguage();
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const waDevices = useAppStore((s) => s.waDevices);
  const loaded = useAppStore((s) => s.waDevicesLoaded);
  const data = useMemo(() => {
    const chats = models.find((m) => m.name === 'chats');
    return (chats ? (records[chats.id] ?? []).find((r) => r.id === recordId)?.data : undefined) as Record<string, unknown> | undefined;
  }, [models, records, recordId]);

  // `asked`: the line that was named when this one was settled. Naming another line, or coming back through a link that
  // names none, settles anew.
  const [open, setOpen] = useState<{ recordId: string; asked: string | null; group: string } | null>(null);
  const held = open && open.recordId === recordId && (open.asked === line || open.group === line) ? open : null;
  const found = !held && data && loaded ? decidePageLine(data, waDevices, line) : null;
  const group = held?.group ?? (found?.status === 'open' ? found.group : null);

  useEffect(() => {
    if (!group) return;
    if (!held) setOpen({ recordId, asked: line, group });
    else if (held.asked !== line && line === group) setOpen({ ...held, asked: line });
  }, [group, held, line, recordId]);

  const ask = found?.status === 'ask' ? found.rows : null;
  const wid = typeof data?.wid === 'string' ? data.wid : '';
  const askKey = ask ? `${recordId}|${line ?? ''}` : '';
  useEffect(() => {
    if (!askKey || !ask) return undefined;
    let alive = true;
    const settle = (session: string | null | undefined) => {
      if (alive) setOpen({ recordId, asked: line, group: answeredPageLine(ask, waDevices, session) });
    };
    newestCustomerSession(wid).then(settle, (err: unknown) => {
      console.error('[chat-line] the customer\'s newest message:', err instanceof Error ? err.message : String(err));
      settle(undefined);
    });
    return () => { alive = false; };
    // Asked once per opening: the rows it was asked with are the ones it answers for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey]);

  // The address names the line it shows, so the list marks the same row and a copied link opens the same chat.
  const several = useMemo(() => !!data && chatLineRows(data, switcherLines(waDevices)).length > 1, [data, waDevices]);
  useEffect(() => {
    if (group && several && group !== line) onLine?.(group, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group, several, line]);

  if (ask && !group) {
    return <div className="chats-detail chats-detail--state"><LoadingShapes variant="record" label={language === 'ar' ? 'جارٍ فتح المحادثة' : 'Opening the conversation'} /></div>;
  }
  return (
    <ChatDetail
      key={`${recordId}:${group ?? ''}`}
      recordId={recordId}
      line={group}
      onePane={onePane}
      sidePanel={sidePanel}
      onOpenLine={(next) => { if (onLine) onLine(next, false); else setOpen({ recordId, asked: line, group: next }); }}
    />
  );
}
