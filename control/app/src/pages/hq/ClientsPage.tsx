// HQ clients list: registry companies with health, tickets, switches waiting to reach the company, and the wallet read-back.
import { Building2, RefreshCw, Search } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { loadClients, type HqClientRow, type HqSource } from '../../data/hq';
import { formatSar, useHqText } from '../../hqI18n';
import { formatFleetDate, formatNumber, type Language } from '../../i18n';
import { HqLink, type Navigate } from './routes';
import { Chip, Empty, Loaded, PageTitle, card, clientName, quietButton, quietTextStyle, useLoad, type Tone } from './ui';

export default function ClientsPage({ source, navigate }: { source: HqSource; navigate: Navigate }) {
  const { t, language } = useHqText();
  const [state, reload] = useLoad(() => loadClients(source), [source]);
  const [query, setQuery] = useState('');

  return (
    <>
      <PageTitle
        title={t('clientsTitle')}
        actions={state.kind === 'ready' && state.data.length > 0 ? (
          <button type="button" className={quietButton} onClick={reload}>
            <RefreshCw aria-hidden="true" className="text-brand-copper" size={20} strokeWidth={2} />{t('refresh')}
          </button>
        ) : undefined}
      />
      <div className="mt-6" aria-live="polite">
        <Loaded state={state} onRetry={reload}>
          {(clients) => clients.length === 0 ? (
            <Empty title={t('clientsNone')} hint={t('clientsNoneHint')} icon={<Building2 aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />} />
          ) : (
            <ClientList clients={clients} query={query} setQuery={setQuery} language={language} navigate={navigate} />
          )}
        </Loaded>
      </div>
    </>
  );
}

function ClientList({ clients, query, setQuery, language, navigate }: {
  clients: HqClientRow[]; query: string; setQuery: (value: string) => void; language: Language; navigate: Navigate;
}) {
  const { t } = useHqText();
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const sorted = [...clients].sort((a, b) => b.urgentTickets - a.urgentTickets || Number(a.healthOk !== false) - Number(b.healthOk !== false) || clientName(a, language).localeCompare(clientName(b, language), language));
    if (!needle) return sorted;
    return sorted.filter((client) => [client.slug, client.nameAr, client.nameEn].some((value) => value?.toLowerCase().includes(needle)));
  }, [clients, query, language]);

  return (
    <>
      <div className="mb-4 flex min-h-12 max-w-md items-center gap-2 rounded-xl border border-brand-earth/30 bg-white px-4 focus-within:outline-2 focus-within:outline-brand-earth">
        <Search aria-hidden="true" className="shrink-0 text-brand-copper" size={20} strokeWidth={2} />
        <label htmlFor="hq-client-search" className="sr-only">{t('clientsSearch')}</label>
        <input id="hq-client-search" type="search" placeholder={t('clientsSearch')} className="min-h-11 w-full bg-transparent text-base text-brand-shade outline-none" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      {shown.length === 0 ? (
        <Empty title={t('clientsNoMatch')} action={<button type="button" className={quietButton} onClick={() => setQuery('')}>{t('clientsClearSearch')}</button>} />
      ) : (
        <>
          <div className={`${card} overflow-x-auto max-[640px]:hidden`}>
            <table className="w-full min-w-[760px] border-collapse text-start">
              <thead className="bg-brand-sand text-sm text-brand-earth">
                <tr>
                  {[t('client'), t('status'), t('health'), t('tickets'), t('switches'), t('wallet')].map((label) => (
                    <th key={label} scope="col" className="px-4 py-3 text-start font-bold">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((client) => (
                  <tr key={client.slug} className="border-t border-brand-earth/10 text-base">
                    <td className="min-w-[180px] px-4 py-4">
                      <HqLink to={{ name: 'client', slug: client.slug }} navigate={navigate} className="font-bold text-brand-shade underline decoration-brand-copper underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-earth">{clientName(client, language)}</HqLink>
                      <p className="mt-1 text-sm" style={quietTextStyle}>{t(`ring.${client.ring}` as const)}</p>
                    </td>
                    <td className="px-4 py-4"><StatusChip client={client} /></td>
                    <td className="px-4 py-4"><HealthValue client={client} language={language} /></td>
                    <td className="px-4 py-4"><TicketsValue client={client} language={language} /></td>
                    <td className="px-4 py-4"><SwitchesValue client={client} language={language} short /></td>
                    <td className="px-4 py-4"><WalletValue client={client} language={language} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-4 min-[641px]:hidden">
            {shown.map((client) => (
              <li key={client.slug} className={`${card} p-4`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <HqLink to={{ name: 'client', slug: client.slug }} navigate={navigate} className="inline-flex min-h-11 items-center text-lg font-bold text-brand-shade underline decoration-brand-copper underline-offset-4">{clientName(client, language)}</HqLink>
                    <p className="text-sm" style={quietTextStyle}>{t(`ring.${client.ring}` as const)}</p>
                  </div>
                  <StatusChip client={client} />
                </div>
                <dl className="mt-3 space-y-3 text-base">
                  <Fact label={t('health')}><HealthValue client={client} language={language} /></Fact>
                  <Fact label={t('tickets')}><TicketsValue client={client} language={language} /></Fact>
                  <Fact label={t('switches')}><SwitchesValue client={client} language={language} /></Fact>
                  <Fact label={t('wallet')}><WalletValue client={client} language={language} /></Fact>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-brand-earth/10 pt-3">
      <dt className="shrink-0 text-brand-earth">{label}</dt>
      <dd className="text-end">{children}</dd>
    </div>
  );
}

function StatusChip({ client }: { client: HqClientRow }) {
  const { t } = useHqText();
  const tone: Tone = client.status === 'active' ? 'success' : 'neutral';
  return <Chip tone={tone}>{t(`status.${client.status}` as const)}</Chip>;
}

function HealthValue({ client, language }: { client: HqClientRow; language: Language }) {
  const { t } = useHqText();
  if (client.healthOk === null) return <span style={quietTextStyle}>{t('healthUnknown')}</span>;
  return (
    <span className="inline-flex flex-col items-start gap-1 max-[640px]:items-end">
      <Chip tone={client.healthOk ? 'success' : 'danger'}>{t(client.healthOk ? 'healthOk' : 'healthDown')}</Chip>
      {client.healthAt && <time dateTime={client.healthAt} className="text-sm" style={quietTextStyle}><bdi>{formatFleetDate(client.healthAt, language)}</bdi></time>}
    </span>
  );
}

function TicketsValue({ client, language }: { client: HqClientRow; language: Language }) {
  const { t } = useHqText();
  if (client.openTickets === 0) return <span>{t('ticketsNone')}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 max-[640px]:justify-end">
      <span><bdi>{formatNumber(client.openTickets, language)}</bdi> {t('ticketsOpenCount')}</span>
      {client.urgentTickets > 0 && <Chip tone="danger"><bdi>{formatNumber(client.urgentTickets, language)}</bdi>&nbsp;{t('ticketsUrgentCount')}</Chip>}
    </span>
  );
}

/** In the table the chips use the short words, with the long wording as a tooltip; the phone cards keep the long words. */
function SwitchesValue({ client, language, short = false }: { client: HqClientRow; language: Language; short?: boolean }) {
  const { t } = useHqText();
  const differ = client.switchesDiffer ?? 0;
  if (client.switchesPending === 0 && differ === 0) return <span>{t('switchesSynced')}</span>;
  return (
    <span className="inline-flex flex-wrap gap-2 max-[640px]:justify-end">
      {client.switchesPending > 0 && <Chip title={short ? t('switchesWaitingLong') : undefined}><bdi>{formatNumber(client.switchesPending, language)}</bdi>&nbsp;{t(short ? 'switchesWaiting' : 'switchesWaitingLong')}</Chip>}
      {differ > 0 && <Chip tone="danger" title={short ? t('switchesDifferLong') : undefined}><bdi>{formatNumber(differ, language)}</bdi>&nbsp;{t(short ? 'switchesDifferCount' : 'switchesDifferLong')}</Chip>}
    </span>
  );
}

function WalletValue({ client, language }: { client: HqClientRow; language: Language }) {
  const { t } = useHqText();
  if (!client.wallet) return <span style={quietTextStyle}>{t('walletNotRead')}</span>;
  const owed = Number(client.wallet.owedSar ?? 0);
  return (
    <span className="inline-flex flex-col items-start gap-1 max-[640px]:items-end">
      <span>{t('walletAvailable')}: <bdi>{formatSar(client.wallet.availableSar, language)}</bdi></span>
      {owed > 0 && <Chip tone="danger">{t('walletOwed')}:&nbsp;<bdi>{formatSar(owed, language)}</bdi></Chip>}
    </span>
  );
}
