// HQ support tickets across all clients, filtered by status, most urgent first.
import { Inbox, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { loadTickets, type HqSource, type HqTicketRow, type TicketStatus } from '../../data/hq';
import { useHqText } from '../../hqI18n';
import { formatFleetDate, formatNumber, type Language } from '../../i18n';
import { HqLink, type Navigate } from './routes';
import { Chip, Choices, Empty, Loaded, PageTitle, card, clientName, quietButton, quietTextStyle, useLoad, type Tone } from './ui';

type Filter = TicketStatus | 'active';
const filters: Filter[] = ['active', 'open', 'waiting_wassel', 'waiting_client', 'closed'];

export default function TicketsPage({ source, navigate }: { source: HqSource; navigate: Navigate }) {
  const { t, language } = useHqText();
  const [filter, setFilter] = useState<Filter>('active');
  const [state, reload] = useLoad(() => loadTickets(source, filter), [source, filter]);
  return (
    <>
      <PageTitle
        title={t('ticketsTitle')}
        actions={<button type="button" className={quietButton} onClick={reload}><RefreshCw aria-hidden="true" className="text-brand-copper" size={20} strokeWidth={2} />{t('refresh')}</button>}
      />
      <div className="mt-4">
        <Choices label={t('status')} value={filter} onChange={(value) => setFilter(value as Filter)} options={filters.map((value) => ({ value, label: t(`filter.${value}`) }))} />
      </div>
      <div className="mt-6" aria-live="polite">
        <Loaded state={state} onRetry={reload}>
          {(tickets) => tickets.length === 0
            ? <Empty title={t('ticketsNoneHere')} hint={t('ticketsNoneHint')} icon={<Inbox aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />} />
            : <TicketList tickets={tickets} language={language} navigate={navigate} showClient />}
        </Loaded>
      </div>
    </>
  );
}

/** Unanswered tickets turn red only after four hours; before that they are simply waiting. */
export function unansweredTone(openedAt: string, now = Date.now()): Tone {
  return now - new Date(openedAt).getTime() > 4 * 3_600_000 ? 'danger' : 'neutral';
}

export function priorityTone(priority: HqTicketRow['priority']): Tone {
  return priority === 'urgent' ? 'danger' : 'neutral';
}

export function statusTone(status: HqTicketRow['status']): Tone {
  return status === 'closed' ? 'success' : 'neutral';
}

export function TicketList({ tickets, language, navigate, showClient }: { tickets: HqTicketRow[]; language: Language; navigate: Navigate; showClient: boolean }) {
  const { t } = useHqText();
  return (
    <ul className={`${card} divide-y divide-brand-earth/10`}>
      {tickets.map((ticket) => (
        <li key={ticket.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
          <div className="min-w-0">
            <HqLink to={{ name: 'ticket', id: ticket.id }} navigate={navigate} className="inline-flex min-h-11 items-center text-base font-bold leading-7 text-brand-shade underline decoration-brand-copper underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-earth">
              <span style={quietTextStyle} className="me-2"><bdi>{`#${formatNumber(ticket.number, language)}`}</bdi></span>{ticket.title}
            </HqLink>
            <p className="text-sm leading-6" style={quietTextStyle}>
              {showClient && <>{clientName(ticket, language)} · </>}
              {t('opened')} <bdi>{formatFleetDate(ticket.openedAt, language)}</bdi>
              {ticket.updatedAt !== ticket.openedAt && <> · {t('updated')} <bdi>{formatFleetDate(ticket.updatedAt, language)}</bdi></>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={priorityTone(ticket.priority)}>{t(`priority.${ticket.priority}`)}</Chip>
            <Chip tone={statusTone(ticket.status)}>{t(`ticketStatus.${ticket.status}`)}</Chip>
            {ticket.status !== 'closed' && !ticket.firstAnswerAt && <Chip tone={unansweredTone(ticket.openedAt)}>{t('noAnswerYet')}</Chip>}
          </div>
        </li>
      ))}
    </ul>
  );
}
