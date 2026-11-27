// Development tickets in their order: Saad builds from the top. "Mine" is a builder's queue across workspaces,
// "Waiting for me to check" what the opener checks and closes. Move a ticket up, down or to the top to reorder.
import { ArrowDown, ArrowUp, ChevronsUp, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TICKET_STATUSES, loadTickets, reorderTickets, type DevTicketRow, type DevWorkspace, type TicketStatus } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Chip, Choices, Empty, Loaded, Notice, mainButton, quietButton, useLoad } from '../ui';
import { Meta, formatDate, ticketWords, useRefusal, useT } from './devUi';

type Whose = 'everyone' | 'mine' | 'to_check';

export default function Tickets({ source, workspace, navigate }: { source: HqSource; workspace: DevWorkspace; navigate: Navigate }) {
  const T = useT();
  const [status, setStatus] = useState<'active' | 'all' | TicketStatus>('active');
  const [whose, setWhose] = useState<Whose>('everyone');
  const [scope, setScope] = useState<'workspace' | 'all'>('workspace');
  const [state, reload, replace] = useLoad(() => loadTickets(source, {
    ...(scope === 'workspace' ? { workspace: workspace.key } : {}),
    status: whose === 'to_check' ? 'checking' : status,
    ...(whose === 'mine' ? { assignee: 'me' } : {}),
    ...(whose === 'to_check' ? { whose: 'to_check' as const } : {}),
  }), [source, workspace.key, status, whose, scope]);
  // Reordering is per workspace, on its whole active list.
  const canMove = scope === 'workspace' && whose === 'everyone' && (status === 'active' || status === 'all');
  return (
    <div className="space-y-5">
      <HqLink className={mainButton} navigate={navigate} to={{ name: 'devTicket', id: 'new', ws: workspace.key }}><Plus aria-hidden="true" size={18} />{T('تذكرة تطوير جديدة', 'New development ticket')}</HqLink>
      <p className="text-sm leading-6 text-brand-earth">{T('أسرع طريقة: حدد خطوات أو إجراءات على اللوحة ثم «فتح تذكرة للمحدد».', 'The quickest way: select steps or processes on the board, then “Open a ticket for the selection”.')}</p>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <Choices label={T('لمن', 'Whose')} value={whose} onChange={setWhose} options={[
          { value: 'everyone' as const, label: T('الكل', 'Everyone’s') },
          { value: 'mine' as const, label: T('المسندة إليّ', 'Assigned to me') },
          { value: 'to_check' as const, label: T('تنتظر تحققي', 'Waiting for me to check') },
        ]} />
        <Choices label={T('أين', 'Where')} value={scope} onChange={setScope} options={[
          { value: 'workspace' as const, label: T(`في ${workspace.nameAr}`, `In ${workspace.nameEn}`) },
          { value: 'all' as const, label: T('كل المساحات', 'Every workspace') },
        ]} />
        {whose !== 'to_check' && (
          <Choices label={T('الحالة', 'Status')} value={status} onChange={setStatus} options={[
            { value: 'active' as const, label: T('الجارية', 'In progress') },
            ...TICKET_STATUSES.map((value) => ({ value, label: T(...ticketWords[value]) })),
            { value: 'all' as const, label: T('الكل', 'All') },
          ]} />
        )}
      </div>
      <Loaded state={state} onRetry={reload}>{(rows) => rows.length === 0
        ? <Empty title={whose === 'to_check' ? T('لا شيء ينتظر تحققك', 'Nothing waits for you to check') : T('لا تذاكر هنا', 'No tickets here')} />
        : <Ordered source={source} workspace={workspace} rows={rows} navigate={navigate} canMove={canMove} showWorkspace={scope === 'all'} onOrdered={(next) => replace(next.filter((t) => rows.some((r) => r.id === t.id)))} />}
      </Loaded>
    </div>
  );
}

function Ordered({ source, workspace, rows, navigate, canMove, showWorkspace, onOrdered }: {
  source: HqSource; workspace: DevWorkspace; rows: DevTicketRow[]; navigate: Navigate; canMove: boolean; showWorkspace: boolean; onOrdered: (rows: DevTicketRow[]) => void;
}) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  // After a move, keyboard focus stays on the same control of the moved ticket (or its title once it is at the top).
  const [refocus, setRefocus] = useState<{ id: string; control: 'top' | 'up' | 'down' } | null>(null);
  useEffect(() => {
    if (!refocus || typeof document === 'undefined') return;
    const target = document.getElementById(`ticket-${refocus.control}-${refocus.id}`) as HTMLButtonElement | null;
    (target && !target.disabled ? target : document.getElementById(`ticket-title-${refocus.id}`))?.focus();
    setRefocus(null);
  }, [rows, refocus]);
  const move = async (index: number, to: number, control: 'top' | 'up' | 'down') => {
    const next = [...rows];
    const [item] = next.splice(index, 1);
    next.splice(to, 0, item!);
    setBusy(true); setError(null);
    try {
      onOrdered(await reorderTickets(source, workspace.key, next.map((t) => t.id)));
      setRefocus({ id: item!.id, control });
      setMoved(T(`نُقلت «${item!.title}» إلى المرتبة ${formatNumber(to + 1, language)}.`, `Moved “${item!.title}” to place ${formatNumber(to + 1, language)}.`));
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
              <HqLink linkRef={(node) => { if (node) node.id = `ticket-title-${ticket.id}`; }} to={{ name: 'devTicket', id: ticket.id }} navigate={navigate} className="block min-h-11 py-1 text-base font-bold leading-7 text-brand-shade underline-offset-4 hover:underline">
                #{formatNumber(ticket.number, language)} {ticket.title}
              </HqLink>
              <p className="text-sm text-brand-earth">
                {showWorkspace ? `${ticket.workspace} · ` : ''}
                {[...ticket.targets.map((t) => t.title), ...ticket.screens.map((s) => (language === 'ar' ? s.labelAr : s.labelEn))].filter(Boolean).join('، ') || T('غير مرتبطة بخطوة أو إجراء', 'Not on a step or process')}
              </p>
              <Meta parts={[ticket.assigneeEmail ?? T('بلا مسؤول', 'Unassigned'), `${T('آخر نشاط', 'Last activity')} ${formatDate(ticket.updatedAt, language)}`,
                ticket.comments > 0 ? (ticket.comments === 1 ? T('تعليق واحد', '1 comment') : T(`${formatNumber(ticket.comments, language)} تعليقات`, `${formatNumber(ticket.comments, language)} comments`)) : null]} />
            </div>
            <Chip tone={ticket.status === 'done' ? 'success' : 'neutral'}>{T(...ticketWords[ticket.status])}</Chip>
            {canMove && (
              <div className="flex gap-1">
                <button type="button" className={quietButton} disabled={busy || index === 0} id={`ticket-top-${ticket.id}`} onClick={() => void move(index, 0, 'top')} aria-label={T(`نقل «${ticket.title}» إلى الأعلى`, `Move “${ticket.title}” to the top`)}><ChevronsUp aria-hidden="true" size={18} /></button>
                <button type="button" className={quietButton} disabled={busy || index === 0} id={`ticket-up-${ticket.id}`} onClick={() => void move(index, index - 1, 'up')} aria-label={T(`رفع «${ticket.title}»`, `Move “${ticket.title}” up`)}><ArrowUp aria-hidden="true" size={18} /></button>
                <button type="button" className={quietButton} disabled={busy || index === rows.length - 1} id={`ticket-down-${ticket.id}`} onClick={() => void move(index, index + 1, 'down')} aria-label={T(`إنزال «${ticket.title}»`, `Move “${ticket.title}” down`)}><ArrowDown aria-hidden="true" size={18} /></button>
              </div>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}
