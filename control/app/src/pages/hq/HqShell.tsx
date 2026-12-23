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
import SalesSection from './sales/SalesSection';
import AccountPage from './AccountPage';
import { ProductsPages, useProductsArea } from './products/ProductsSection';
import { AreaProvider } from './products/parts';
import { QuickAction, quickKeys } from './products/QuickAction';
import { forgetDevice, listenForNotices, openPlace, renewPush, showBadge } from '../../data/push';
import { pr } from '../../data/products';
import { parseRoute, routeHref, type HqRoute, type Navigate } from './routes';
import { Briefcase, Building2, CircleUserRound, Handshake, History, Inbox, Languages, LifeBuoy, LayoutDashboard, ListChecks, LogOut, Package, Plus, Server, Tag, UserCog, Workflow, type LucideIcon } from 'lucide-react';
import type { FrameLink } from '@/components/ui/standard/frameLinks';
import { Button, IconButton } from '@/components/ui/standard/Button';
import type { StandardIcon } from '@/components/ui/standard/icons';
import { StandardFrame } from '@/components/ui/standard/StandardFrame';
import { StandardLanguageProvider } from '@/components/ui/standard/language';

const menu: { name: 'clients' | 'sales' | 'tickets' | 'requests' | 'jobs' | 'dev' | 'turn' | 'products' | 'dashboard' | 'prices' | 'audit' | 'fleet' | 'users'; label: HqKey; key?: string }[] = [
  { name: 'turn', label: 'navTurn', key: 'hq.products.view' },
  { name: 'products', label: 'navProducts', key: 'hq.products.view' },
  { name: 'dashboard', label: 'navDashboard', key: 'hq.products.dashboard' },
  { name: 'clients', label: 'navClients', key: 'hq.clients.view' },
  { name: 'sales', label: 'navSales', key: 'hq.sales.view' },
  { name: 'tickets', label: 'navTickets', key: 'hq.tickets.view' },
  { name: 'requests', label: 'navRequests', key: 'hq.requests.view' },
  { name: 'jobs', label: 'navJobs', key: 'hq.jobs.view' },
  { name: 'dev', label: 'navDev', key: 'hq.dev.use' },
  { name: 'prices', label: 'navPrices', key: 'hq.prices.view' },
  { name: 'audit', label: 'navAudit', key: 'hq.audit.view' },
  { name: 'fleet', label: 'navFleet', key: 'fleet.view' },
  { name: 'users', label: 'navUsers', key: 'hq.users.manage' },
];

// B5: the menu's stroke icons, 20 px and hidden from screen readers.
function hqIcon(Source: LucideIcon): StandardIcon {
  const Icon: StandardIcon = (props) => <Source size={20} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props} />;
  return Icon;
}

const menuIcons: Record<(typeof menu)[number]['name'], StandardIcon> = {
  clients: hqIcon(Building2), sales: hqIcon(Handshake), tickets: hqIcon(LifeBuoy), requests: hqIcon(Inbox), jobs: hqIcon(Briefcase), dev: hqIcon(Workflow),
  turn: hqIcon(ListChecks), products: hqIcon(Package), dashboard: hqIcon(LayoutDashboard),
  prices: hqIcon(Tag), audit: hqIcon(History), fleet: hqIcon(Server), users: hqIcon(UserCog),
};
const accountIcon = hqIcon(CircleUserRound);

// The computer side menu starts folded to its icons (owner, 2026-11-30); each device remembers the person's choice.
const MENU_OPEN = 'wassel-hq:menu-open';
function readMenuOpen(): boolean {
  try { return typeof window !== 'undefined' && window.localStorage?.getItem(MENU_OPEN) === '1'; } catch { return false; }
}

function section(route: HqRoute): (typeof menu)[number]['name'] | 'account' {
  if (route.name === 'devProcess' || route.name === 'devFlow' || route.name === 'devOverview' || route.name === 'devSource' || route.name === 'devTicket') return 'dev';
  if (route.name === 'product' || route.name === 'goal' || route.name === 'discussion' || route.name === 'doc') return 'products';
  if (route.name === 'job' || route.name === 'applications') return 'jobs';
  if (route.name === 'client') return 'clients';
  if (route.name === 'salesCompany' || route.name === 'salesBroker') return 'sales';
  if (route.name === 'ticket') return 'tickets';
  if (route.name === 'request') return 'requests';
  return route.name;
}

export default function HqShell({ hqSource, fleetSource, fakeMode, onSignOut, initialRoute }: {
  hqSource: HqSource; fleetSource: FleetSource; fakeMode: boolean; onSignOut?: () => void | Promise<void>; initialRoute?: HqRoute;
}) {
  const { t, language, setLanguage } = useHqText();
  const keys = useKeys();
  // Everyone sees only the sections they may open, and starts on the first of them (My password when there is none).
  const visible = menu.filter((item) => !item.key || keys.includes(item.key));
  const home: HqRoute = visible[0] ? { name: visible[0].name } : { name: 'account' };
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
  const [menuOpen, setMenuOpen] = useState(readMenuOpen);
  const toggleMenu = () => setMenuOpen((open) => {
    try { window.localStorage?.setItem(MENU_OPEN, open ? '0' : '1'); } catch { /* private mode: this visit only */ }
    return !open;
  });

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
  const products = useProductsArea(hqSource, navigate, keys.includes('hq.products.view'));
  const [adding, setAdding] = useState(false);
  // Phone notices: a tap opens its place with My turn behind it, this device stays registered, the icon shows how many
  // things wait, and opening a page counts its notices as seen.
  const working = products.area !== null;
  const { refreshTurn } = products;
  useEffect(() => {
    if (!working || typeof window === 'undefined' || !window.location) return;
    if (new URLSearchParams(window.location.search).has('open')) openPlace(window.location.hash);
    if (!fakeMode) void renewPush(hqSource).catch(() => undefined); // tried again on the next opening
    return listenForNotices(refreshTurn);
  }, [working, fakeMode, hqSource, refreshTurn]);
  useEffect(() => { if (working && !fakeMode) showBadge(products.count); }, [working, fakeMode, products.count]);
  const place = routeHref(route);
  useEffect(() => {
    if (working && /^#\/(goal|product|discussion|doc)\//.test(place)) void pr(hqSource, 'notice.open', { place }).catch(() => undefined); // seen later instead
  }, [working, hqSource, place]);
  const leave = onSignOut && (async () => {
    if (!fakeMode && working) await forgetDevice(hqSource).catch(() => undefined); // signing out never waits on it
    await onSignOut();
  });
  const canAdd = products.area !== null && quickKeys.some((key) => keys.includes(key));
  const requestsChanged = () => setRequestsVersion((value) => value + 1);

  const links: FrameLink[] = visible.map((item) => ({
    key: item.name,
    label: t(item.label),
    phoneLabel: item.name === 'requests' ? t('navRequestsShort') : undefined,
    badge: item.name === 'requests' && newRequestCount > 0
      ? { text: formatNumber(newRequestCount, language), label: `${t('requestStatus.new')}: ${formatNumber(newRequestCount, language)}` }
      : item.name === 'turn' && products.count > 0 ? { text: formatNumber(products.count, language), label: `${t('navTurn')}: ${formatNumber(products.count, language)}` } : undefined,
    href: routeHref({ name: item.name }),
    icon: menuIcons[item.name],
  }));
  const languageLabel = language === 'ar' ? 'English' : 'العربية';
  const add = canAdd && (menuOpen
    ? <Button tone="main" className="w-full" icon={<Plus aria-hidden size={20} />} onClick={() => setAdding(true)}>{t('navAdd')}</Button>
    : <IconButton label={t('navAdd')} title={t('navAdd')} icon={<Plus aria-hidden size={22} />} onClick={() => setAdding(true)} />);
  const account = !menuOpen ? (
    <div className="flex flex-col items-center gap-1">
      {add}
      <IconButton tone="quiet" label={languageLabel} title={languageLabel} icon={<Languages aria-hidden size={20} />} onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')} />
      {!fakeMode && leave && <IconButton tone="quiet" label={t('signOut')} title={t('signOut')} icon={<LogOut aria-hidden size={20} />} onClick={() => { void leave(); }} />}
    </div>
  ) : (
    <div className="flex flex-col items-stretch gap-1">
      {add}
      <Button tone="quiet" className="w-full !justify-start" icon={<Languages aria-hidden size={20} />} onClick={() => setLanguage(language === 'ar' ? 'en' : 'ar')}>{language === 'ar' ? 'English' : 'العربية'}</Button>
      {!fakeMode && leave && <Button tone="quiet" className="w-full !justify-start" icon={<LogOut aria-hidden size={20} />} onClick={() => { void leave(); }}>{t('signOut')}</Button>}
    </div>
  );
  const logo = (
    <a href={routeHref(home)} onClick={(event) => { event.preventDefault(); navigate(home); }} aria-label={t('hqName')} className="flex flex-col items-start gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-copper">
      <img src="/brand/wassel-logo-earth.svg" alt="" className="h-auto w-28" />
      <span className="rounded-full bg-brand-sand px-2.5 py-0.5 text-xs font-bold leading-5 text-brand-earth">{t('hqTagline')}</span>
    </a>
  );
  const foldedLogo = (
    <a href={routeHref(home)} onClick={(event) => { event.preventDefault(); navigate(home); }} aria-label={t('hqName')} className="flex size-11 items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-copper">
      <img src="/brand/wassel-symbol-earth.svg" alt="" className="size-8 object-contain" />
    </a>
  );

  const phoneLogo = (
    <a href={routeHref(home)} onClick={(event) => { event.preventDefault(); navigate(home); }} aria-label={t('hqName')} className="flex min-h-11 items-center gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-copper">
      <img src="/brand/wassel-logo-earth.svg" alt="" className="h-8 w-auto" />
      <span className="rounded-full bg-brand-sand px-2.5 py-0.5 text-sm font-bold leading-6 text-brand-earth">{t('hqTagline')}</span>
    </a>
  );

  return (
    <StandardLanguageProvider language={language}>
      <StandardFrame
        menu={links}
        currentKey={current}
        menuFooter={[{ key: 'account', label: t('navAccount'), href: routeHref({ name: 'account' }), icon: accountIcon }]}
        account={account}
        logo={logo}
        menuFolded={!menuOpen}
        onToggleMenuFolded={toggleMenu}
        foldedLogo={foldedLogo}
        phoneTop={{ brand: phoneLogo, actions: canAdd ? [{ key: 'add', label: t('navAdd'), icon: <Plus aria-hidden size={24} />, onClick: () => setAdding(true), opensDialog: true }] : undefined }}
        onNavigate={(href) => navigate(parseRoute(href))}
      >
        {fakeMode && <p role="status" className="mb-6 rounded-xl border border-brand-earth/15 bg-white px-4 py-2 text-sm leading-6 text-brand-earth">{t('sampleBanner')}</p>}
        {route.name === 'clients' && <ClientsPage source={hqSource} navigate={navigate} />}
        {route.name === 'client' && <ClientPage key={route.slug} source={hqSource} slug={route.slug} navigate={navigate} />}
        {(route.name === 'sales' || route.name === 'salesCompany' || route.name === 'salesBroker') && <SalesSection source={hqSource} route={route} navigate={navigate} />}
        {route.name === 'tickets' && <TicketsPage source={hqSource} navigate={navigate} />}
        {route.name === 'ticket' && <TicketPage key={route.id} source={hqSource} id={route.id} navigate={navigate} products={products.area} />}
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
        <ProductsPages route={route} products={products} />
        {(route.name === 'dev' || route.name === 'devProcess' || route.name === 'devFlow' || route.name === 'devOverview' || route.name === 'devSource' || route.name === 'devTicket') && <DevSpace source={hqSource} route={route} navigate={navigate} />}
        {route.name === 'prices' && <PricesPage source={hqSource} />}
        {route.name === 'audit' && <AuditPage source={hqSource} navigate={navigate} />}
        {route.name === 'fleet' && <FleetPage source={fleetSource} fakeMode={fakeMode} embedded />}
        {route.name === 'users' && <UsersPage source={hqSource} />}
        {route.name === 'account' && <AccountPage source={hqSource} tab={route.tab} navigate={navigate} onSignOut={fakeMode ? undefined : leave} />}
      </StandardFrame>
      {adding && products.area && <AreaProvider value={products.area}><QuickAction route={route} onClose={() => setAdding(false)} /></AreaProvider>}
    </StandardLanguageProvider>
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
