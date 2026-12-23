// One HQ ticket: the conversation, replies and internal notes, status and priority changes. Closing asks in place.
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { loadTicket, replyTicket, updateTicket, type HqSource, type HqTicketDetail, type TicketPriority, type TicketStatus } from '../../data/hq';
import { useHqText } from '../../hqI18n';
import { formatFleetDate, formatNumber, type Language } from '../../i18n';
import { useCan } from './access';
import { AreaProvider, type Area } from './products/parts';
import { TicketGoals } from './products/TicketGoals';
import { HqLink, type Navigate } from './routes';
import { priorityTone, statusTone, unansweredTone } from './TicketsPage';
import {
  Busy, Chip, Choices, Empty, Loaded, Notice, TextField, card, clientName, mainButton, neutralStyle,
  outlineButton, quietButton, quietTextStyle, refusalMessage, successStyle, useLoad,
} from './ui';

type ReplyKind = 'client' | 'internal' | 'fromClient';

export default function TicketPage({ source, id, navigate, products = null }: { source: HqSource; id: string; navigate: Navigate; products?: Area | null }) {
  const { t, language } = useHqText();
  const [state, reload, replace] = useLoad(() => loadTicket(source, id), [source, id]);
  const BackIcon = language === 'ar' ? ArrowRight : ArrowLeft;
  return (
    <>
      <HqLink to={{ name: 'tickets' }} navigate={navigate} className={`${quietButton} -ms-4`}>
        <BackIcon aria-hidden="true" size={20} strokeWidth={2} />{t('navTickets')}
      </HqLink>
      <div className="mt-2" aria-live="polite">
        <Loaded state={state} onRetry={reload} missing={<Empty heading="h1" title={t('ticketNotFound')} action={<HqLink to={{ name: 'tickets' }} navigate={navigate} className={mainButton}>{t('navTickets')}</HqLink>} />}>
          {(detail) => <TicketDetail detail={detail} source={source} language={language} navigate={navigate} products={products} refresh={async () => replace(await loadTicket(source, id))} />}
        </Loaded>
      </div>
    </>
  );
}

function TicketDetail({ detail, source, language, navigate, products, refresh }: {
  detail: HqTicketDetail; source: HqSource; language: Language; navigate: Navigate; products: Area | null; refresh: () => Promise<void>;
}) {
  const { t } = useHqText();
  const { ticket, messages } = detail;
  const canManage = useCan('hq.tickets.manage');
  const closed = ticket.status === 'closed';
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-6">
        <header>
          <p className="text-sm" style={quietTextStyle}><bdi>{`${t('ticketNumber')} #${formatNumber(ticket.number, language)}`}</bdi></p>
          <h1 className="mt-1 text-2xl font-bold leading-9 sm:text-[28px]">{ticket.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Chip tone={priorityTone(ticket.priority)}>{t(`priority.${ticket.priority}`)}</Chip>
            <Chip tone={statusTone(ticket.status)}>{t(`ticketStatus.${ticket.status}`)}</Chip>
          </div>
        </header>
        <section aria-labelledby="ticket-messages">
          <h2 id="ticket-messages" className="mb-3 text-xl font-bold">{t('messages')}</h2>
          <ol className="space-y-3">
            {messages.map((message) => (
              <li key={message.id} className={`${card} p-4 ${message.fromClient ? 'sm:me-12' : 'sm:ms-12'}`} style={message.internal ? neutralStyle : undefined}>
                <p className="text-sm font-bold" style={message.internal ? undefined : quietTextStyle}>
                  {message.internal ? t('internalNote') : message.fromClient ? t('fromClient') : t('fromWassel')}
                  {!message.fromClient && message.authorEmail && <> · <bdi dir="ltr">{message.authorEmail}</bdi></>}
                  {' · '}<bdi>{formatFleetDate(message.at, language)}</bdi>
                </p>
                <p className="mt-2 whitespace-pre-wrap text-base leading-7" dir="auto">{message.body}</p>
              </li>
            ))}
          </ol>
        </section>
        {canManage && (closed
          ? <p className={`${card} p-4 text-base text-brand-earth`}>{t('ticketClosedNote')}</p>
          : <ReplyForm ticketId={ticket.id} contact={ticket.requester_contact} source={source} language={language} onAdded={refresh} />)}
      </div>
      <aside className="space-y-6">
        <dl className={`${card} space-y-3 p-4 text-base`}>
          <Fact label={t('client')}><HqLink to={{ name: 'client', slug: ticket.slug }} navigate={navigate} className="inline-flex min-h-11 items-center font-bold underline decoration-brand-copper underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-earth">{clientName(ticket, language)}</HqLink></Fact>
          <Fact label={t('channel')}>{t(`channel.${ticket.channel}`)}</Fact>
          {(ticket.requester_name || ticket.requester_contact) && (
            <Fact label={t('requester')}>{ticket.requester_name}{ticket.requester_contact && <> <bdi dir="ltr">{ticket.requester_contact}</bdi></>}</Fact>
          )}
          <Fact label={t('opened')}><bdi>{formatFleetDate(ticket.opened_at, language)}</bdi></Fact>
          <Fact label={t('firstAnswer')}>{ticket.first_answer_at ? <bdi>{formatFleetDate(ticket.first_answer_at, language)}</bdi> : <Chip tone={ticket.status === 'closed' ? 'neutral' : unansweredTone(ticket.opened_at)}>{t('noAnswerYet')}</Chip>}</Fact>
        </dl>
        {canManage && <TicketControls ticket={ticket} source={source} language={language} onChanged={refresh} />}
        {products && <AreaProvider value={products}><TicketGoals ticket={ticket} /></AreaProvider>}
      </aside>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt className="text-sm text-brand-earth">{label}</dt><dd className="mt-1">{children}</dd></div>;
}

function ReplyForm({ ticketId, contact, source, language, onAdded }: { ticketId: string; contact: string | null; source: HqSource; language: Language; onAdded: () => Promise<void> }) {
  const { t } = useHqText();
  const [kind, setKind] = useState<ReplyKind>('client');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit() {
    if (!body.trim()) { setError(t('refusal.body_required')); return; }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await replyTicket(source, ticketId, body.trim(), kind === 'internal', kind === 'fromClient');
      await onAdded();
      setBody('');
      setSaved(true);
    } catch (cause) {
      setError(refusalMessage(cause, language));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`${card} space-y-4 p-4`} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Choices label={t('replyKind')} value={kind} onChange={(value) => setKind(value as ReplyKind)} disabled={busy} options={[
        { value: 'client', label: t('replyToClient') },
        { value: 'internal', label: t('replyInternal') },
        { value: 'fromClient', label: t('replyFromClient') },
      ]} />
      {kind === 'client' && (
        <p className="text-base leading-7 text-brand-earth">{t('replySendYourself')}{contact && <> {t('contactCopy')}: <bdi dir="ltr" className="font-bold select-all">{contact}</bdi></>}</p>
      )}
      <TextField id="ticket-reply" label={t('replyLabel')} value={body} onChange={(value) => { setBody(value); setSaved(false); }} multiline dir="auto" disabled={busy} invalid={Boolean(error)} />
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="success">{t('replySaved')}</Notice>}
      <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{busy ? t('saving') : t('sendReply')}</Busy></button>
    </form>
  );
}

function TicketControls({ ticket, source, language, onChanged }: {
  ticket: HqTicketDetail['ticket']; source: HqSource; language: Language; onChanged: () => Promise<void>;
}) {
  const { t } = useHqText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<'updated' | 'closed' | null>(null);
  const [closedFrom, setClosedFrom] = useState<TicketStatus | null>(null);

  async function change(next: { status?: TicketStatus; priority?: TicketPriority }, done: 'updated' | 'closed' = 'updated') {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await updateTicket(source, ticket.id, next);
      await onChanged();
      setSaved(done);
    } catch (cause) {
      setError(refusalMessage(cause, language));
    } finally {
      setBusy(false);
    }
  }

  const closed = ticket.status === 'closed';
  return (
    <section className={`${card} space-y-4 p-4`}>
      {!closed && (
        <>
          <Choices label={t('changePriority')} value={ticket.priority} disabled={busy} onChange={(priority) => { if (priority !== ticket.priority) void change({ priority }); }}
            options={(['urgent', 'high', 'normal', 'low'] as const).map((value) => ({ value, label: t(`priority.${value}`) }))} />
          <Choices label={t('changeStatus')} value={ticket.status} disabled={busy} onChange={(status) => { if (status !== ticket.status) void change({ status }); }}
            options={(['open', 'waiting_wassel', 'waiting_client'] as const).map((value) => ({ value, label: t(`ticketStatus.${value}`) }))} />
        </>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {saved === 'updated' && <Notice tone="success">{t('ticketUpdated')}</Notice>}
      {saved === 'closed' && closed && closedFrom && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2 text-base" style={successStyle}>
          <span>{t('ticketClosedDone')}</span>
          <button type="button" className={quietButton} disabled={busy} onClick={() => { const back = closedFrom; setClosedFrom(null); void change({ status: back }); }}>{t('undo')}</button>
        </div>
      )}
      {closed ? (
        <button type="button" className={outlineButton} disabled={busy} onClick={() => { setClosedFrom(null); void change({ status: 'waiting_wassel' }); }}><Busy busy={busy}>{t('reopen')}</Busy></button>
      ) : (
        <button type="button" className={outlineButton} disabled={busy} onClick={() => { setClosedFrom(ticket.status); void change({ status: 'closed' }, 'closed'); }}><Busy busy={busy}>{t('closeTicket')}</Busy></button>
      )}
    </section>
  );
}
