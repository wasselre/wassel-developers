// Wassel HQ frame: hash routes, the page menu, language and sign-out. Pages load their own data from the injected source.
import { useEffect, useRef, useState } from 'react';
import type { FleetSource } from '../../data/fleet';
import { loadWebsiteRequests, type HqSource } from '../../data/hq';
import { useHqText, type HqKey } from '../../hqI18n';
import { formatNumber } from '../../i18n';
import FleetPage from '../FleetPage';
import { useCan, useKeys } from './access';
import JobsPage from './JobsPage';
import DevSpace from './dev/DevSpace';
import AuditPage from './AuditPage';
import ClientPage from './ClientPage';
import ClientsPage from './ClientsPage';
import PricesPage from './PricesPage';
import RequestPage from './RequestPage';
import RequestsPage from './RequestsPage';
import TicketPage from './TicketPage';
import TicketsPage from './TicketsPage';
import UsersPage from './UsersPage';
import AccountPage from './AccountPage';
import { parseRoute, routeHref, type HqRoute, type Navigate } from './routes';
import { quietButton } from './ui';

const menu: { name: 'clients' | 'tickets' | 'requests' | 'jobs' | 'dev' | 'prices' | 'audit' | 'fleet' | 'users'; label: HqKey; key?: string }[] = [
  { name: 'clients', label: 'navClients', key: 'hq.clients.view' },
  { name: 'tickets', label: 'navTickets', key: 'hq.tickets.view' },
  { name: 'requests', label: 'navRequests', key: 'hq.requests.view' },
  { name: 'jobs', label: 'navJobs', key: 'hq.jobs.view' },
  { name: 'dev', label: 'navDev', key: 'hq.dev.use' },
  { name: 'prices', label: 'navPrices', key: 'hq.prices.view' },
  { name: 'audit', label: 'navAudit', key: 'hq.audit.view' },
  { name: 'fleet', label: 'navFleet', key: 'fleet.view' },
  { name: 'users', label: 'navUsers', key: 'hq.users.manage' },
];

function section(route: HqRoute): (typeof menu)[number]['name'] | 'account' {
  if (route.name === 'devProcess' || route.name === 'devSource' || route.name === 'devTicket') return 'dev';
  if (route.name === 'job' || route.name === 'applications') return 'jobs';
  if (route.name === 'client') return 'clients';
  if (route.name === 'ticket') return 'tickets';
  if (route.name === 'request') return 'requests';
  return route.name;
}

export default function HqShell({ hqSource, fleetSource, fakeMode, onSignOut, initialRoute }: {
  hqSource: HqSource; fleetSource: FleetSource; fakeMode: boolean; onSignOut?: () => void | Promise<void>; initialRoute?: HqRoute;
}) {
  const { t, language, setLanguage } = useHqText();
  const canViewJobs = useCan('hq.jobs.view');
  const canUseDev = useCan('hq.dev.use');
  const canViewClients = useCan('hq.clients.view');
  const canManageUsers = useCan('hq.users.manage');
  // Someone who may use only the development space (product owner, developer) opens on it, not on the clients page.
  const keys = useKeys();
  // An operator without the clients page (the product owner, a developer) sees only the sections they may open.
  const devOnly = !canViewClients && canUseDev;
  const home: HqRoute = devOnly ? { name: 'dev' } : { name: 'clients' };
  const [route, setRoute] = useState<HqRoute>(() => {
    if (initialRoute) return initialRoute;
    if (typeof window === 'undefined') return home;
    const hash = window.location.hash.replace(/^#\/?/, '');
    return hash ? parseRoute(window.location.hash) : home;
  });
  const [requestsVersion, setRequestsVersion] = useState(0);
  const [returnRequestId, setReturnRequestId] = useState<string | null>(null);
  const [requestDeleted, setRequestDeleted] = useState(false);
  const previousRoute = useRef(route);
  const newRequestCount = useNewRequestCount(hqSource, requestsVersion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const listener = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', listener);
    return () => window.removeEventListener('hashchange', listener);
  }, []);

  useEffect(() => {
    const previous = previousRoute.current;
    if (previous.name === 'request' && route.name === 'requests') setReturnRequestId(previous.id);
    if (route.name === 'request') {
      setReturnRequestId(null);
      setRequestDeleted(false);
    }
    previousRoute.current = route;
  }, [route]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = newRequestCount > 0
      ? `(${formatNumber(newRequestCount, language)}) ${t('hqName')}`
      : `${t(menu.find((item) => item.name === section(route))?.label ?? 'navAccount')} | ${t('hqName')}`;
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  }, [route, language, newRequestCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const navigate: Navigate = (next) => {
    setRoute(next);
    if (typeof window !== 'undefined' && window.location) window.location.hash = routeHref(next).slice(1);
  };
  const current = section(route);
  const requestsChanged = () => setRequestsVersion((value) => value + 1);

  return (
    <div className="min-h-screen text-brand-shade">
      <header className="border-b border-brand-earth/15 bg-white">
        <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <a href={routeHref(home)} onClick={(event) => { event.preventDefault(); navigate(home); }} className="min-h-11 py-2 text-xl font-bold leading-7 text-brand-shade focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth">
            {t('hqName')}
          </a>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={quietButton} onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>{language === 'ar' ? 'English' : 'العربية'}</button>
            <a href={routeHref({ name: 'account' })} aria-current={current === 'account' ? 'page' : undefined} className={quietButton}
              onClick={(event) => { event.preventDefault(); navigate({ name: 'account' }); }}>{t('navAccount')}</a>
            {!fakeMode && onSignOut && <button type="button" className={`${quietButton}`} onClick={onSignOut}>{t('signOut')}</button>}
          </div>
        </div>
        <nav aria-label={t('hqName')} className="mx-auto w-full max-w-[1440px] px-2 sm:px-6">
          <ul className="flex flex-wrap gap-x-1">
            {menu.filter(item => (item.name !== 'jobs' || canViewJobs) && (item.name !== 'dev' || canUseDev) && (item.name !== 'users' || canManageUsers) && (!devOnly || !item.key || keys.includes(item.key))).map((item) => {
              const active = item.name === current;
              return (
                <li key={item.name}>
                  <a
                    href={routeHref({ name: item.name })}
                    aria-current={active ? 'page' : undefined}
                    onClick={(event) => { event.preventDefault(); navigate({ name: item.name }); }}
                    className={`inline-flex min-h-11 items-center border-b-2 px-3 text-base font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-earth ${active ? 'border-brand-earth text-brand-shade' : 'border-transparent text-brand-earth'}`}
                  >
                    {t(item.label)}
                    {item.name === 'requests' && <RequestsNavBadge count={newRequestCount} />}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>

      {fakeMode && (
        <div className="mx-auto w-full max-w-[1440px] px-4 pt-4 sm:px-8">
          <p role="status" className="rounded-xl border border-brand-earth/20 bg-brand-sand px-4 py-3 text-base leading-6 text-brand-earth">{t('sampleBanner')}</p>
        </div>
      )}

      <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-8">
        {route.name === 'clients' && <ClientsPage source={hqSource} navigate={navigate} />}
        {route.name === 'client' && <ClientPage key={route.slug} source={hqSource} slug={route.slug} navigate={navigate} />}
        {route.name === 'tickets' && <TicketsPage source={hqSource} navigate={navigate} />}
        {route.name === 'ticket' && <TicketPage key={route.id} source={hqSource} id={route.id} navigate={navigate} />}
        {route.name === 'requests' && <RequestsPage source={hqSource} navigate={navigate} filter={route.status} focusRequestId={returnRequestId} deleted={requestDeleted} />}
        {route.name === 'request' && (
          <RequestPage
            key={route.id}
            source={hqSource}
            id={route.id}
            from={route.from}
            navigate={navigate}
            onChanged={requestsChanged}
            onDeleted={() => {
              setRequestDeleted(true);
              requestsChanged();
              navigate({ name: 'requests', status: route.from });
            }}
          />
        )}
        {(route.name === 'jobs' || route.name === 'job' || route.name === 'applications') && <JobsPage key={JSON.stringify(route)} source={hqSource} route={route} navigate={navigate} />}
        {(route.name === 'dev' || route.name === 'devProcess' || route.name === 'devSource' || route.name === 'devTicket') && <DevSpace source={hqSource} route={route} navigate={navigate} />}
        {route.name === 'prices' && <PricesPage source={hqSource} />}
        {route.name === 'audit' && <AuditPage source={hqSource} navigate={navigate} />}
        {route.name === 'fleet' && <FleetPage source={fleetSource} fakeMode={fakeMode} embedded />}
        {route.name === 'users' && <UsersPage source={hqSource} />}
        {route.name === 'account' && <AccountPage source={hqSource} />}
      </main>
    </div>
  );
}

function useNewRequestCount(source: HqSource, version: number): number {
  const canView = useCan('hq.requests.view');
  const [count, setCount] = useState(0);

  useEffect(() => {
    let active = true;
    if (!canView) {
      setCount(0);
      return () => { active = false; };
    }
    const refresh = () => {
      void loadWebsiteRequests(source, 'new').then((result) => {
        if (active) setCount(result.counts.new);
      }).catch(() => { if (active) setCount(0); });
    };
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    const timer = setInterval(refresh, 120_000);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('focus', refresh);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      clearInterval(timer);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('focus', refresh);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', visible);
    };
  }, [source, canView, version]);

  return count;
}

function RequestsNavBadge({ count }: { count: number }) {
  const { t, language } = useHqText();
  if (count === 0) return null;
  return (
    <span className="ms-1 inline-flex min-w-5 items-center justify-center rounded-full border border-brand-copper bg-brand-sand px-1.5 py-0.5 text-xs leading-5 text-brand-earth">
      <span aria-hidden="true">{formatNumber(count, language)}</span>
      <span className="sr-only">{`${t('requestStatus.new')}: ${formatNumber(count, language)}`}</span>
    </span>
  );
}
