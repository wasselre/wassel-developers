// Fleet overview with server-enforced access, responsive company lists, and explicit operating states.
import { Building2, RefreshCw, ShieldX } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { fakeFleetSource } from '../data/fake';
import { FleetAccessError, loadFleet, type FleetCompany, type FleetData, type FleetSource } from '../data/fleet';
import { formatFleetDate, formatFleetTime, formatNumber, formatSummaryLabel, formatUsd, useControlI18n, type Language, type MessageKey } from '../i18n';

type FleetPageProps = {
  source?: FleetSource;
  fakeMode?: boolean;
  onSignOut?: () => void | Promise<void>;
  /** Inside Wassel HQ: the HQ frame supplies the menu, language, sign-out and sample-data banner. */
  embedded?: boolean;
};

type LoadState = 'loading' | 'ready' | 'error' | 'denied';
type CompanyState = 'running' | 'needsAttention' | 'down' | 'suspended' | 'offboarding';
type ResultTone = 'success' | 'danger' | 'neutral';

const stateOrder: Record<CompanyState, number> = {
  down: 0,
  needsAttention: 1,
  running: 2,
  suspended: 3,
  offboarding: 4,
};

const runningStyle: CSSProperties = { backgroundColor: '#E2ECDF', color: '#2F5634' };
const downStyle: CSSProperties = { backgroundColor: '#F6DED8', color: '#8E2F22' };
const neutralStyle: CSSProperties = { backgroundColor: '#E8D9C0', color: '#6B4226' };
const mainButtonClass = 'min-h-12 rounded-xl bg-brand-earth px-5 py-2 text-base font-bold text-brand-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth disabled:cursor-not-allowed sm:min-h-10';
const quietButtonClass = 'min-h-11 rounded-xl px-4 py-2 text-base font-bold text-brand-earth focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth sm:min-h-10';

export function fleetCompanyState(company: FleetCompany): CompanyState {
  if (company.status === 'suspended') return 'suspended';
  if (company.status === 'offboarding') return 'offboarding';
  if (company.latest_health_ok === false) return 'down';
  if (company.latest_health_ok === null || company.open_alert_count > 0) return 'needsAttention';
  return 'running';
}

export default function FleetPage({ source = fakeFleetSource, fakeMode = true, onSignOut, embedded = false }: FleetPageProps) {
  const { language, setLanguage, t } = useControlI18n();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>('loading');
  const [data, setData] = useState<FleetData | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [showLoading, setShowLoading] = useState(false);

  useEffect(() => {
    let current = true;
    setState('loading');
    setData(null);
    loadFleet(source).then((result) => {
      if (!current) return;
      setData(result);
      setLastUpdated(new Date());
      setState('ready');
    }).catch((error: unknown) => {
      if (!current) return;
      setState(error instanceof FleetAccessError ? 'denied' : 'error');
    });
    return () => { current = false; };
  }, [source, attempt]);

  useEffect(() => {
    if (state !== 'loading') {
      setShowLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowLoading(true), 300);
    return () => clearTimeout(timer);
  }, [state]);

  const companies = useMemo(() => [...(data?.companies ?? [])].sort((a, b) => {
    const difference = stateOrder[fleetCompanyState(a)] - stateOrder[fleetCompanyState(b)];
    return difference || a.slug.localeCompare(b.slug);
  }), [data]);
  const showCosts = companies.some((company) => company.month_cost_usd !== null);
  const attentionCount = companies.filter((company) => ['down', 'needsAttention'].includes(fleetCompanyState(company))).length;
  const urgentCount = data?.alerts.filter((alert) => alert.state === 'open' && alert.level === 'urgent').length ?? 0;
  const refresh = () => setAttempt((value) => value + 1);

  const Frame = embedded ? 'section' : 'main';
  return (
    <Frame className={embedded ? 'text-brand-shade' : 'mx-auto min-h-screen w-full max-w-[1440px] px-4 py-4 text-brand-shade sm:px-8 sm:py-6'}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {!embedded && <p className="text-sm leading-6 text-brand-earth">{t('operations')}</p>}
          <h1 className="mt-1 text-2xl font-bold leading-9 sm:text-[28px]">{t('fleetTitle')}</h1>
        </div>
        {!embedded && <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={quietButtonClass} onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>
            {t('switchLanguage')}
          </button>
          {!fakeMode && onSignOut && state !== 'denied' && (
            <button type="button" className={quietButtonClass} onClick={onSignOut}>{t('signOut')}</button>
          )}
        </div>}
      </header>

      {fakeMode && !embedded && (
        <p role="status" className="mt-4 rounded-xl border border-brand-earth/20 bg-brand-sand px-4 py-3 text-base leading-6 text-brand-earth">
          {t('sampleBanner')}
        </p>
      )}

      {state === 'ready' && data && companies.length > 0 && (
        <>
          <section aria-label={t('fleetTitle')} className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-base leading-6 text-brand-earth">
            <p><strong className="me-1 text-xl text-brand-shade"><bdi>{formatNumber(companies.length, language)}</bdi></strong>{formatSummaryLabel('companies', companies.length, language)}</p>
            <p><strong className="me-1 text-xl text-brand-shade"><bdi>{formatNumber(attentionCount, language)}</bdi></strong>{formatSummaryLabel('attention', attentionCount, language)}</p>
            <p><strong className="me-1 text-xl text-brand-shade"><bdi>{formatNumber(urgentCount, language)}</bdi></strong>{formatSummaryLabel('urgentAlerts', urgentCount, language)}</p>
          </section>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" className={`${quietButtonClass} inline-flex items-center gap-2`} onClick={refresh}>
              <RefreshCw aria-hidden="true" className="text-brand-copper" size={20} strokeWidth={2} />
              {t('refresh')}
            </button>
            {lastUpdated && (
              <p className="text-base text-brand-earth">{`${t('lastUpdated')}${language === 'ar' ? ': ' : ' '}`}<bdi>{formatFleetTime(lastUpdated, language)}</bdi></p>
            )}
          </div>
        </>
      )}

      <div className="mt-6" aria-live="polite">
        {state === 'loading' && (
          <section aria-busy="true" aria-label={t('loading')}>
            <p className={showLoading ? 'mb-4 text-base text-brand-earth' : 'sr-only'}>{t('loading')}</p>
            {showLoading && <LoadingFleet />}
          </section>
        )}

        {state === 'error' && (
          <section role="alert" className="rounded-2xl px-6 py-8 text-center" style={downStyle}>
            <h2 className="text-xl font-bold">{t('loadError')}</h2>
            <button type="button" className={`${mainButtonClass} mt-6`} onClick={refresh}>{t('retry')}</button>
          </section>
        )}

        {state === 'denied' && (
          <section className="rounded-2xl border border-brand-earth/20 bg-white px-6 py-8 text-center">
            <ShieldX aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />
            <h2 className="mt-3 text-xl font-bold">{t('noAccess')}</h2>
            <p className="mt-3 text-base leading-7 text-brand-earth">{t('requiredPermission')}: <strong>{t('fleetViewPermission')}</strong></p>
            <p className="mt-2 text-base leading-7 text-brand-earth">{t('noAccessHint')}</p>
            {!fakeMode && onSignOut && <button type="button" className={`${quietButtonClass} mt-4 border border-brand-earth/30`} onClick={onSignOut}>{t('signOut')}</button>}
          </section>
        )}

        {state === 'ready' && companies.length === 0 && (
          <section className="rounded-2xl border border-brand-earth/20 bg-white px-6 py-8 text-center">
            <Building2 aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />
            <h2 className="mt-3 text-xl font-bold">{t('noCompanies')}</h2>
            <p className="mt-2 text-base leading-7 text-brand-earth">{t('noCompaniesHint')}</p>
            <button type="button" className={`${mainButtonClass} mt-6`} onClick={refresh}>{t('refresh')}</button>
          </section>
        )}

        {state === 'ready' && companies.length > 0 && (
          <>
            <FleetTable companies={companies} language={language} showCosts={showCosts} />
            <FleetCards companies={companies} language={language} showCosts={showCosts} />
          </>
        )}
      </div>
    </Frame>
  );
}

function LoadingFleet() {
  return (
    <div className="space-y-3" data-testid="fleet-loading">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="grid grid-cols-3 gap-4 rounded-2xl border border-brand-earth/20 bg-white p-4">
          <div className="h-6 rounded-xl bg-brand-sand" />
          <div className="h-6 rounded-xl bg-brand-sand" />
          <div className="h-6 rounded-xl bg-brand-sand" />
        </div>
      ))}
    </div>
  );
}

function FleetTable({ companies, language, showCosts }: { companies: FleetCompany[]; language: Language; showCosts: boolean }) {
  const { t } = useControlI18n();
  return (
    <div className="overflow-x-auto rounded-2xl border border-brand-earth/20 bg-white max-[640px]:hidden">
      <table className="w-full min-w-[860px] border-collapse text-start">
        <thead className="bg-brand-sand text-sm text-brand-earth">
          <tr>
            <HeaderCell className="sticky start-0 z-10 bg-brand-sand">{t('company')}</HeaderCell>
            <HeaderCell>{t('state')}</HeaderCell>
            <HeaderCell>{t('openAlerts')}</HeaderCell>
            <HeaderCell>{t('lastRelease')}</HeaderCell>
            <HeaderCell>{t('lastBackup')}</HeaderCell>
            {showCosts && <HeaderCell>{t('monthCost')}</HeaderCell>}
          </tr>
        </thead>
        <tbody>
          {companies.map((company) => (
            <tr key={company.slug} className="border-t border-brand-earth/10 text-base">
              <td className="sticky start-0 bg-white px-4 py-4 font-bold"><CompanyName company={company} language={language} /></td>
              <td className="px-4 py-4"><StateChip company={company} /></td>
              <td className="px-4 py-4"><AlertValue company={company} language={language} /></td>
              <td className="px-4 py-4"><ReleaseValue company={company} language={language} /></td>
              <td className="px-4 py-4"><BackupValue company={company} language={language} /></td>
              {showCosts && <td className="px-4 py-4"><CostValue company={company} language={language} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HeaderCell({ children, className = '' }: { children: string; className?: string }) {
  return <th scope="col" className={`px-4 py-3 text-start font-bold ${className}`}>{children}</th>;
}

function FleetCards({ companies, language, showCosts }: { companies: FleetCompany[]; language: Language; showCosts: boolean }) {
  const { t } = useControlI18n();
  return (
    <div className="space-y-4 min-[641px]:hidden">
      {companies.map((company) => (
        <article key={company.slug} className="rounded-2xl border border-brand-earth/20 bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h3 className="text-lg font-bold leading-7"><CompanyName company={company} language={language} /></h3>
            <StateChip company={company} />
          </div>
          <dl className="mt-4 space-y-4 text-base">
            <CardFact label={t('openAlerts')}><AlertValue company={company} language={language} /></CardFact>
            <CardFact label={t('lastRelease')}><ReleaseValue company={company} language={language} /></CardFact>
            <CardFact label={t('lastBackup')}><BackupValue company={company} language={language} /></CardFact>
            {showCosts && <CardFact label={t('monthCost')}><CostValue company={company} language={language} /></CardFact>}
          </dl>
        </article>
      ))}
    </div>
  );
}

function CardFact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-brand-earth/10 pt-3">
      <dt className="shrink-0 text-brand-earth">{label}</dt>
      <dd className="text-end">{children}</dd>
    </div>
  );
}

function CompanyName({ company, language }: { company: FleetCompany; language: Language }) {
  return <>{(language === 'ar' ? company.name_ar || company.name_en : company.name_en || company.name_ar) || '—'}</>;
}

function StateChip({ company }: { company: FleetCompany }) {
  const { t } = useControlI18n();
  const state = fleetCompanyState(company);
  const style = state === 'running' ? runningStyle : state === 'down' ? downStyle : neutralStyle;
  return <span className="inline-flex min-h-7 items-center rounded-full px-3 text-sm font-bold" style={style}>{t(state)}</span>;
}

function AlertValue({ company, language }: { company: FleetCompany; language: Language }) {
  const { t } = useControlI18n();
  if (company.open_alert_count === 0) return <span>{t('noOpenAlerts')}</span>;
  return (
    <span>
      <bdi>{formatNumber(company.open_alert_count, language)}</bdi>{` · ${t('worstPrefix')}: ${t(alertMessage(company.worst_alert_level))}`}
    </span>
  );
}

function ReleaseValue({ company, language }: { company: FleetCompany; language: Language }) {
  const { t } = useControlI18n();
  if (!company.last_release_id && !company.last_release_result) return <>—</>;
  const releasedAt = company.last_release_id ? releaseTimeFromId(company.last_release_id) : null;
  const message = releaseMessage(company.last_release_result);
  const tone: ResultTone = message === 'releaseFailed' ? 'danger' : message === 'releaseSucceeded' ? 'success' : 'neutral';
  return (
    <span className="inline-flex flex-col items-start gap-1" title={company.last_release_id ?? undefined}>
      {releasedAt ? <time dateTime={releasedAt}><bdi>{formatFleetDate(releasedAt, language)}</bdi></time> : <span>—</span>}
      <ResultChip tone={tone}>{t(message)}</ResultChip>
    </span>
  );
}

function BackupValue({ company, language }: { company: FleetCompany; language: Language }) {
  const { t } = useControlI18n();
  if (!company.last_nightly_backup_at) return <>—</>;
  const result = company.last_nightly_backup_ok === null ? 'backupPending' : company.last_nightly_backup_ok ? 'backupOk' : 'backupFailed';
  const tone: ResultTone = result === 'backupFailed' ? 'danger' : result === 'backupOk' ? 'success' : 'neutral';
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <time dateTime={company.last_nightly_backup_at}><bdi>{formatFleetDate(company.last_nightly_backup_at, language)}</bdi></time>
      <ResultChip tone={tone}>{t(result)}</ResultChip>
    </span>
  );
}

function ResultChip({ tone, children }: { tone: ResultTone; children: string }) {
  const style = tone === 'danger' ? downStyle : tone === 'success' ? runningStyle : neutralStyle;
  return <span className="inline-flex min-h-7 items-center rounded-full px-3 text-sm font-bold" style={style}>{children}</span>;
}

function CostValue({ company, language }: { company: FleetCompany; language: Language }) {
  if (company.month_cost_usd === null) return <>—</>;
  return <bdi>{formatUsd(Number(company.month_cost_usd), language)}</bdi>;
}

function releaseTimeFromId(id: string): string | null {
  const value = id.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-|$).*$/, '$1-$2-$3T$4:$5:$6Z');
  return value !== id && !Number.isNaN(Date.parse(value)) ? value : null;
}

function alertMessage(level: FleetCompany['worst_alert_level']): MessageKey {
  if (level === 'urgent') return 'alertUrgent';
  if (level === 'today') return 'alertToday';
  if (level === 'weekly') return 'alertWeekly';
  return 'alertUnknown';
}

function releaseMessage(result: string | null): MessageKey {
  const value = result?.toLowerCase();
  if (value && ['ok', 'success', 'succeeded', 'released'].includes(value)) return 'releaseSucceeded';
  if (value && ['failed', 'failure', 'error'].includes(value)) return 'releaseFailed';
  if (value && ['pending', 'running', 'in_progress'].includes(value)) return 'releaseRunning';
  if (value === 'paused') return 'releasePaused';
  if (value && ['stopped', 'cancelled', 'canceled', 'skipped'].includes(value)) return 'releaseStopped';
  return 'releaseUnknown';
}
