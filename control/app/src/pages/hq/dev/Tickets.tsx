// A workspace's development tickets in their order: Saad builds from the top. Move a ticket up or down to reorder.
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { useState } from 'react';
import { TICKET_STATUSES, loadTickets, reorderTickets, type DevTicketRow, type DevWorkspace, type TicketStatus } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Chip, Choices, Empty, Loaded, Notice, mainButton, quietButton, useLoad } from '../ui';
import { formatDate, ticketWords, useRefusal, useT } from './devUi';

export default function Tickets({ source, workspace, navigate }: { source: HqSource; workspace: DevWorkspace; navigate: Navigate }) {
  const T = useT();
  const [status, setStatus] = useState<'active' | 'all' | TicketStatus>('active');
  const [state, reload, replace] = useLoad(() => loadTickets(source, { workspace: workspace.key, status }), [source, workspace.key, status]);
  return (
    <div className="space-y-5">
      <HqLink className={mainButton} navigate={navigate} to={{ name: 'devTicket', id: 'new', ws: workspace.key }}><Plus aria-hidden="true" size={18} />{T('تذكرة جديدة', 'New ticket')}</HqLink>
      <p className="text-sm leading-6 text-brand-earth">{T('أسرع طريقة: حدد خطوات أو إجراءات على اللوحة ثم «فتح تذكرة للمحدد».', 'The quickest way: select steps or processes on the board, then “Open a ticket for the selection”.')}</p>
      <Choices label={T('الحالة', 'Status')} value={status} onChange={setStatus} options={[
        { value: 'active' as const, label: T('الجارية', 'In progress') },
        ...TICKET_STATUSES.map((value) => ({ value, label: T(...ticketWords[value]) })),
        { value: 'all' as const, label: T('الكل', 'All') },
      ]} />
      <Loaded state={state} onRetry={reload}>{(rows) => rows.length === 0
        ? <Empty title={T('لا تذاكر هنا', 'No tickets here')} />
        : <Ordered source={source} workspace={workspace} rows={rows} navigate={navigate} canMove={status === 'active' || status === 'all'} onOrdered={(next) => replace(next.filter((t) => rows.some((r) => r.id === t.id)))} />}
      </Loaded>
    </div>
  );
}

function Ordered({ source, workspace, rows, navigate, canMove, onOrdered }: {
  source: HqSource; workspace: DevWorkspace; rows: DevTicketRow[]; navigate: Navigate; canMove: boolean; onOrdered: (rows: DevTicketRow[]) => void;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const move = async (index: number, delta: -1 | 1) => {
    const next = [...rows];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    setBusy(true); setError(null);
    try {
      onOrdered(await reorderTickets(source, workspace.key, next.map((t) => t.id)));
      setMoved(T(`نُقلت «${item!.title}» إلى المرتبة ${formatNumber(index + delta + 1, language)}.`, `Moved “${item!.title}” to place ${formatNumber(index + delta + 1, language)}.`));
    } catch (e) {
      setError(refusal(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {error && <Notice tone="danger">{error}</Notice>}
      <p className="sr-only" role="status">{moved}</p>
      <ol className="space-y-2">
        {rows.map((ticket, index) => (
          <li key={ticket.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-brand-earth/20 bg-white p-3">
            <span className="w-8 text-center text-lg font-bold text-brand-earth">{formatNumber(index + 1, language)}</span>
            <div className="min-w-0 flex-1">
              <HqLink to={{ name: 'devTicket', id: ticket.id }} navigate={navigate} className="block min-h-11 py-1 text-base font-bold leading-7 text-brand-shade underline-offset-4 hover:underline">
                #{formatNumber(ticket.number, language)} {ticket.title}
              </HqLink>
              <p className="text-sm text-brand-earth">
                {ticket.targets.map((t) => t.title).filter(Boolean).join('، ') || T('غير مرتبطة بخطوة أو إجراء', 'Not on a step or process')}
                {' · '}{ticket.assigneeEmail ?? T('بلا مسؤول', 'Unassigned')}{' · '}{formatDate(ticket.updatedAt, language)}
              </p>
            </div>
            <Chip tone={ticket.status === 'done' ? 'success' : ticket.status === 'dropped' ? 'neutral' : 'neutral'}>{T(...ticketWords[ticket.status])}</Chip>
            {canMove && (
              <div className="flex gap-1">
                <button type="button" className={quietButton} disabled={busy || index === 0} onClick={() => void move(index, -1)} aria-label={T(`رفع «${ticket.title}»`, `Move “${ticket.title}” up`)}><ArrowUp aria-hidden="true" size={18} /></button>
                <button type="button" className={quietButton} disabled={busy || index === rows.length - 1} onClick={() => void move(index, 1)} aria-label={T(`إنزال «${ticket.title}»`, `Move “${ticket.title}” down`)}><ArrowDown aria-hidden="true" size={18} /></button>
              </div>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}
