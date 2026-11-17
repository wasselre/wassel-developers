// One HQ client: details, switches for workspaces, AI features and products, the wallet read-back and the client's tickets.
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  loadClient, openTicket, setSwitch, type HqClientDetail, type HqSource, type HqSwitch, type HqWalletSummary,
  type TicketChannel, type TicketPriority,
} from '../../data/hq';
import { formatSar, useHqText } from '../../hqI18n';
import { formatFleetDate, formatNumber, type Language } from '../../i18n';
import { useCan } from './access';
import { HqLink, type Navigate } from './routes';
import { TicketList } from './TicketsPage';
import {
  Busy, Chip, Choices, Empty, Loaded, Notice, TextField, card, clientName, mainButton, outlineButton, quietButton,
  quietTextStyle, refusalMessage, useLoad,
} from './ui';

export default function ClientPage({ source, slug, navigate }: { source: HqSource; slug: string; navigate: Navigate }) {
  const { t, language } = useHqText();
  const [state, reload, replace] = useLoad(() => loadClient(source, slug), [source, slug]);
  const BackIcon = language === 'ar' ? ArrowRight : ArrowLeft;
  const refreshQuietly = async () => replace(await loadClient(source, slug));

  return (
    <>
      <HqLink to={{ name: 'clients' }} navigate={navigate} className={`${quietButton} -ms-4`}>
        <BackIcon aria-hidden="true" size={20} strokeWidth={2} />{t('navClients')}
      </HqLink>
      <div className="mt-2" aria-live="polite">
        <Loaded state={state} onRetry={reload} missing={<Empty heading="h1" title={t('clientNotFound')} hint={t('clientNotFoundHint')} action={<HqLink to={{ name: 'clients' }} navigate={navigate} className={mainButton}>{t('navClients')}</HqLink>} />}>
          {(detail) => <ClientDetail detail={detail} source={source} language={language} navigate={navigate} onChanged={refreshQuietly} />}
        </Loaded>
      </div>
    </>
  );
}

function ClientDetail({ detail, source, language, navigate, onChanged }: {
  detail: HqClientDetail; source: HqSource; language: Language; navigate: Navigate; onChanged: () => Promise<void>;
}) {
  const { t, maybe } = useHqText();
  const { client } = detail;
  return (
    <div className="space-y-8">
      <section>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold leading-9 sm:text-[28px]">{clientName(client, language)}</h1>
          <Chip tone={client.status === 'active' ? 'success' : 'neutral'}>{maybe(`status.${client.status}`, client.status)}</Chip>
        </div>
        <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-base">
          <div className="flex gap-2"><dt className="text-brand-earth">{t('address')}:</dt><dd dir="ltr"><bdi>{client.origin.replace(/^https?:\/\//, '')}</bdi></dd></div>
          <div className="flex gap-2"><dt className="text-brand-earth">{t('edition')}:</dt><dd>{maybe(`edition.${client.edition}`, client.edition)}</dd></div>
          <div className="flex gap-2"><dd>{maybe(`ring.${client.ring}`, client.ring)}</dd></div>
        </dl>
      </section>
      <Glance detail={detail} language={language} />
      <ClientTickets detail={detail} source={source} language={language} navigate={navigate} />
      <Wallet detail={detail} language={language} />
      <Switches detail={detail} source={source} language={language} onChanged={onChanged} />
    </div>
  );
}

/** What needs attention first, with links down the page (the switches list is long on a phone). */
function Glance({ detail, language }: { detail: HqClientDetail; language: Language }) {
  const { t } = useHqText();
  const open = detail.tickets?.filter((ticket) => ticket.status !== 'closed') ?? [];
  const urgent = open.filter((ticket) => ticket.priority === 'urgent').length;
  const owed = Number(detail.wallet?.summary?.owed_sar ?? 0);
  const waiting = detail.switches.filter((item) => item.pending).length;
  const differ = detail.switches.filter(differs).length;
  const link = 'inline-flex min-h-11 flex-wrap items-center gap-2 whitespace-nowrap rounded-xl border border-brand-earth/20 bg-white px-4 text-base font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-earth';
  return (
    <nav aria-label={t('summaryTitle')} className="flex flex-wrap gap-2">
      {detail.tickets !== null && (
        <a href="#hq-tickets-section" className={link} onClick={(event) => { event.preventDefault(); document.getElementById('hq-tickets-section')?.scrollIntoView(); }}>
          {t('goTickets')}: <bdi>{formatNumber(open.length, language)}</bdi> {t('ticketsOpenCount')}
          {urgent > 0 && <Chip tone="danger"><bdi>{formatNumber(urgent, language)}</bdi>&nbsp;{t('ticketsUrgentCount')}</Chip>}
        </a>
      )}
      {detail.walletAllowed && detail.wallet && (
        <a href="#hq-wallet-section" className={link} onClick={(event) => { event.preventDefault(); document.getElementById('hq-wallet-section')?.scrollIntoView(); }}>
          {t('goWallet')}: {owed > 0 ? <Chip tone="danger">{t('walletOwed')}&nbsp;<bdi>{formatSar(owed, language)}</bdi></Chip> : <bdi>{formatSar(detail.wallet.summary?.available_sar, language)}</bdi>}
        </a>
      )}
      <a href="#hq-switches-section" className={link} onClick={(event) => { event.preventDefault(); document.getElementById('hq-switches-section')?.scrollIntoView(); }}>
        {t('goSwitches')}:
        {waiting === 0 && differ === 0 && <span>{t('switchesSynced')}</span>}
        {waiting > 0 && <Chip><bdi>{formatNumber(waiting, language)}</bdi>&nbsp;{t('switchesWaiting')}</Chip>}
        {differ > 0 && <Chip tone="danger"><bdi>{formatNumber(differ, language)}</bdi>&nbsp;{t('switchesDifferCount')}</Chip>}
      </a>
    </nav>
  );
}

/** HQ's pushed choice and the company's read-back disagree (nothing is waiting to be pushed). */
export function differs(item: HqSwitch): boolean {
  return !item.pending && item.enabled !== null && item.companyOn !== null && item.enabled !== item.companyOn;
}

function SectionTitle({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="max-w-3xl">
        <h2 className="text-xl font-bold leading-8">{title}</h2>
        {hint && <p className="mt-1 text-base leading-7 text-brand-earth">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Switches({ detail, source, language, onChanged }: { detail: HqClientDetail; source: HqSource; language: Language; onChanged: () => Promise<void> }) {
  const { t } = useHqText();
  const workspaces = detail.switches.filter((item) => item.kind === 'workspace');
  const features = detail.switches.filter((item) => item.kind === 'ai_feature');
  const products = detail.switches.filter((item) => item.kind === 'product');
  const orphanFeatures = features.filter((feature) => !workspaces.some((workspace) => workspace.item === feature.workspace));
  return (
    <section id="hq-switches-section" aria-labelledby="hq-switches">
      <SectionTitle title={t('switchesTitle')} hint={t('switchesHint')}>
        <p className="text-sm" style={quietTextStyle}>
          {detail.modulesAt ? <>{t('switchesReadAt')}: <bdi>{formatFleetDate(detail.modulesAt, language)}</bdi></> : t('switchesNeverRead')}
        </p>
      </SectionTitle>
      <h3 id="hq-switches" className="mb-3 text-lg font-bold">{t('workspaces')}</h3>
      <div className="space-y-4">
        {workspaces.map((workspace) => {
          const own = features.filter((feature) => feature.workspace === workspace.item);
          return (
            <article key={workspace.item} className={card}>
              <SwitchRow item={workspace} slug={detail.client.slug} source={source} language={language} onChanged={onChanged} />
              {own.length > 0 && (
                <div className="border-t border-brand-earth/10 bg-brand-cream/60 px-4 pb-2 pt-3 sm:ps-10">
                  <p className="text-sm font-bold text-brand-earth">{t('aiFeaturesIn')}</p>
                  <ul>{own.map((feature) => <li key={feature.item} className="border-t border-brand-earth/10 first:border-t-0"><SwitchRow item={feature} slug={detail.client.slug} source={source} language={language} onChanged={onChanged} nested /></li>)}</ul>
                </div>
              )}
            </article>
          );
        })}
        {orphanFeatures.length > 0 && (
          <article className={card}>
            <ul>{orphanFeatures.map((feature) => <li key={feature.item} className="border-t border-brand-earth/10 first:border-t-0"><SwitchRow item={feature} slug={detail.client.slug} source={source} language={language} onChanged={onChanged} /></li>)}</ul>
          </article>
        )}
      </div>
      {products.length > 0 && (
        <>
          <h3 className="mb-3 mt-6 text-lg font-bold">{t('products')}</h3>
          <article className={card}>
            <ul>{products.map((product) => <li key={product.item} className="border-t border-brand-earth/10 first:border-t-0"><SwitchRow item={product} slug={detail.client.slug} source={source} language={language} onChanged={onChanged} /></li>)}</ul>
          </article>
        </>
      )}
    </section>
  );
}

function SwitchRow({ item, slug, source, language, onChanged, nested }: {
  item: HqSwitch; slug: string; source: HqSource; language: Language; onChanged: () => Promise<void>; nested?: boolean;
}) {
  const { t } = useHqText();
  const canManage = useCan('hq.switches.manage');
  const [target, setTarget] = useState<boolean | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const name = language === 'ar' ? item.nameAr : item.nameEn;
  const fieldId = `reason-${item.item}`;

  async function save() {
    if (target === null) return;
    if (reason.trim().length < 3) { setError(t('refusal.reason_required')); return; }
    setBusy(true);
    setError(null);
    try {
      await setSwitch(source, slug, item.item, target, reason.trim());
      await onChanged();
      setTarget(null);
      setReason('');
      setSaved(true);
    } catch (cause) {
      setError(refusalMessage(cause, language));
    } finally {
      setBusy(false);
    }
  }

  const current = item.enabled === null ? null : item.enabled;
  return (
    <div className={nested ? 'py-3' : 'p-4'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className={`${nested ? 'text-base' : 'text-lg'} font-bold leading-7`}>{name}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <Chip>{t(`sale.${item.sale}` as const)}</Chip>
            {item.pending && <Chip>{t('pending')}</Chip>}
            {differs(item) && <Chip tone="danger">{t('differs')}</Chip>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-base">
            <div className="flex gap-2"><dt className="text-brand-earth">{t('hqChoice')}:</dt><dd><StateWord value={current} unsetKey="notChosen" /></dd></div>
            <div className="flex gap-2"><dt className="text-brand-earth">{t('inCompany')}:</dt><dd><StateWord value={item.companyOn} unsetKey="unknown" /></dd></div>
          </dl>
          {canManage && target === null && (
            <button type="button" className={outlineButton} onClick={() => { setTarget(!(current ?? item.companyOn ?? false)); setSaved(false); setError(null); }}>
              {t((current ?? item.companyOn ?? false) ? 'turnOff' : 'turnOn')}
            </button>
          )}
        </div>
      </div>
      {item.pending && target === null && <p className="mt-2 text-sm leading-6 text-brand-earth">{t('syncHint')}</p>}
      {differs(item) && target === null && <p className="mt-2 text-sm leading-6 text-brand-earth">{t('differsHint')}</p>}
      {item.reason && target === null && <p className="mt-2 text-sm leading-6" style={quietTextStyle}>{item.reason}{item.updatedAt && <> · <bdi>{formatFleetDate(item.updatedAt, language)}</bdi></>}</p>}
      {saved && target === null && <div className="mt-3"><Notice tone="success">{t('switchSaved')}</Notice></div>}
      {target !== null && (
        <form className="mt-4 space-y-3 rounded-xl border border-brand-earth/20 bg-brand-cream p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <TextField id={fieldId} label={t('reasonLabel')} hint={t('reasonHint')} value={reason} onChange={setReason} disabled={busy} invalid={Boolean(error)} />
          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{busy ? t('saving') : t(target ? 'saveSwitchOn' : 'saveSwitchOff')}</Busy></button>
            <button type="button" className={quietButton} disabled={busy} onClick={() => { setTarget(null); setError(null); }}>{t('cancel')}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function StateWord({ value, unsetKey }: { value: boolean | null; unsetKey: 'notChosen' | 'unknown' }) {
  const { t } = useHqText();
  if (value === null) return <span style={quietTextStyle}>{t(unsetKey)}</span>;
  return <strong className={value ? 'text-[#2F5634]' : 'text-brand-earth'}>{t(value ? 'on' : 'off')}</strong>;
}

function Wallet({ detail, language }: { detail: HqClientDetail; language: Language }) {
  const { t, maybe } = useHqText();
  if (!detail.walletAllowed) {
    return <section id="hq-wallet-section"><SectionTitle title={t('walletTitle')} /><p className={`${card} p-4 text-base text-brand-earth`}>{t('walletNoAccess')}</p></section>;
  }
  if (!detail.wallet) {
    return <section id="hq-wallet-section"><SectionTitle title={t('walletTitle')} hint={t('walletHint')} /><p className={`${card} p-4 text-base text-brand-earth`}>{t('walletNone')}</p></section>;
  }
  const summary: HqWalletSummary = detail.wallet.summary ?? {};
  const owed = Number(summary.owed_sar ?? 0);
  const facts: [string, ReactNode][] = [
    [t('walletAvailable'), <bdi key="a">{formatSar(summary.available_sar, language)}</bdi>],
    [t('walletBalance'), <bdi key="b">{formatSar(summary.balance_sar, language)}</bdi>],
    [t('walletHeld'), <bdi key="h">{formatSar(summary.held_sar, language)}</bdi>],
    [t('walletFloor'), <bdi key="f">{formatSar(summary.floor_sar, language)}</bdi>],
    [t('walletIncluded'), <bdi key="i">{formatSar(summary.included_sar, language)}</bdi>],
  ];
  if (summary.grace_until) facts.push([t('walletGraceUntil'), <bdi key="g">{formatFleetDate(summary.grace_until, language)}</bdi>]);
  if (summary.read_only_on) facts.push([t('walletReadOnlyOn'), <bdi key="r">{formatFleetDate(summary.read_only_on, language)}</bdi>]);
  const topups = summary.recent_topups ?? [];
  return (
    <section id="hq-wallet-section">
      <SectionTitle title={t('walletTitle')} hint={t('walletHint')}>
        <p className="text-sm" style={quietTextStyle}>{t('walletReadAt')}: <bdi>{formatFleetDate(detail.wallet.at, language)}</bdi></p>
      </SectionTitle>
      <div className={`${card} p-4`}>
        <div className="flex flex-wrap items-center gap-2">
          {summary.mode && <Chip>{maybe(`walletMode.${summary.mode}`, t('unknown'))}</Chip>}
          {summary.state && <Chip tone={summary.state === 'active' ? 'success' : summary.state === 'read_only' ? 'danger' : 'neutral'}>{maybe(`walletStateName.${summary.state}`, t('unknown'))}</Chip>}
          {owed > 0 && <Chip tone="danger">{t('walletOwed')}:&nbsp;<bdi>{formatSar(owed, language)}</bdi></Chip>}
        </div>
        <dl className="mt-4 grid gap-x-8 gap-y-3 text-base sm:grid-cols-2 lg:grid-cols-3">
          {facts.map(([label, value]) => <div key={label} className="flex justify-between gap-4 border-t border-brand-earth/10 pt-3"><dt className="text-brand-earth">{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <h3 className="mt-6 text-lg font-bold">{t('recentTopups')}</h3>
        {topups.length === 0 ? <p className="mt-2 text-base text-brand-earth">{t('topupNone')}</p> : (
          <ul className="mt-2">
            {topups.map((topup, index) => (
              <li key={index} className="flex flex-wrap items-center justify-between gap-3 border-t border-brand-earth/10 py-3 text-base first:border-t-0">
                <span>{maybe(`topupMethod.${topup.method}`, t('unknown'))}{topup.paid_at && <> · <bdi>{formatFleetDate(topup.paid_at, language)}</bdi></>}</span>
                <span className="flex flex-wrap items-center gap-3">
                  <span>{t('topupNet')}: <bdi>{formatSar(topup.net_sar, language)}</bdi></span>
                  <span style={quietTextStyle}>{t('topupGross')}: <bdi>{formatSar(topup.gross_sar, language)}</bdi></span>
                  <Chip tone={topup.status === 'paid' ? 'success' : topup.status === 'failed' ? 'danger' : 'neutral'}>{maybe(`topupStatus.${topup.status}`, t('unknown'))}</Chip>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function ClientTickets({ detail, source, language, navigate }: {
  detail: HqClientDetail; source: HqSource; language: Language; navigate: Navigate;
}) {
  const { t } = useHqText();
  const canManage = useCan('hq.tickets.manage');
  const [formOpen, setFormOpen] = useState(false);
  if (detail.tickets === null) {
    return <section id="hq-tickets-section"><SectionTitle title={t('clientTicketsTitle')} /><p className={`${card} p-4 text-base text-brand-earth`}>{t('clientTicketsNoAccess')}</p></section>;
  }
  return (
    <section id="hq-tickets-section">
      <SectionTitle title={t('clientTicketsTitle')}>
        {canManage && !formOpen && <button type="button" className={outlineButton} onClick={() => setFormOpen(true)}><Plus aria-hidden="true" size={20} strokeWidth={2} />{t('newTicket')}</button>}
      </SectionTitle>
      {formOpen && (
        <NewTicketForm
          source={source}
          slug={detail.client.slug}
          language={language}
          onCancel={() => setFormOpen(false)}
          onOpened={async (id) => { setFormOpen(false); navigate({ name: 'ticket', id }); }}
        />
      )}
      {detail.tickets.length === 0 ? <p className={`${card} p-4 text-base text-brand-earth`}>{t('clientTicketsNone')}</p> : <TicketList tickets={detail.tickets} language={language} navigate={navigate} showClient={false} />}
    </section>
  );
}

function NewTicketForm({ source, slug, language, onCancel, onOpened }: {
  source: HqSource; slug: string; language: Language; onCancel: () => void; onOpened: (id: string) => Promise<void>;
}) {
  const { t } = useHqText();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState<TicketPriority>('normal');
  const [channel, setChannel] = useState<TicketChannel>('phone');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (title.trim().length < 3) { setError(t('refusal.title_required')); return; }
    if (!body.trim()) { setError(t('refusal.body_required')); return; }
    setBusy(true);
    setError(null);
    try {
      const id = await openTicket(source, { slug, title: title.trim(), body: body.trim(), priority, channel, requesterName: name.trim() || null, requesterContact: contact.trim() || null });
      await onOpened(id);
    } catch (cause) {
      setError(refusalMessage(cause, language));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`${card} mb-4 space-y-4 p-4`} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <h3 className="text-lg font-bold">{t('newTicketTitle')}</h3>
      <TextField id="new-ticket-title" label={t('ticketTitleLabel')} value={title} onChange={setTitle} disabled={busy} />
      <TextField id="new-ticket-body" label={t('ticketBodyLabel')} value={body} onChange={setBody} multiline disabled={busy} />
      <Choices label={t('priority')} value={priority} onChange={(value) => setPriority(value as TicketPriority)} disabled={busy} options={(['urgent', 'high', 'normal', 'low'] as const).map((value) => ({ value, label: t(`priority.${value}`) }))} />
      <Choices label={t('channel')} value={channel} onChange={(value) => setChannel(value as TicketChannel)} disabled={busy} options={(['phone', 'whatsapp', 'email', 'in_app', 'wassel'] as const).map((value) => ({ value, label: t(`channel.${value}`) }))} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField id="new-ticket-name" label={t('requesterName')} value={name} onChange={setName} disabled={busy} />
        <TextField id="new-ticket-contact" label={t('requesterContact')} value={contact} onChange={setContact} dir="ltr" disabled={busy} />
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{busy ? t('saving') : t('openTicketSave')}</Busy></button>
        <button type="button" className={quietButton} disabled={busy} onClick={onCancel}>{t('cancel')}</button>
      </div>
    </form>
  );
}

