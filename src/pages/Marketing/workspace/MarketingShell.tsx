import { MarketingPageTitle } from '../StandardControls';
import { useMarketingApi, useMarketingRead, MarketingReadFeedback } from '../MarketingFeedback';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, LayoutGrid, RefreshCw, Settings2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { DEFAULT_AD_SETTINGS } from '@/lib/metaConnection/adSettings';
import { paidAdsApi } from '@/lib/paidAds/client';
import { supabaseCostReportApi, CostReportApiContext, type CostReportApi } from '@/lib/campaignResults/client';
import { loadMetaConnection } from '@/lib/metaConnection/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { loadMarketing, marketingAction } from '@/lib/marketingOS/app';
import { loadInstagram } from '@/lib/marketingOS/instagram';
import { useSectionsInSidebar, WorkspaceSectionBar } from '@/components/layout/WorkspaceFrame';
import { useSectionPlacement } from '@/components/layout/sectionPlacement';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { IconButton } from '@/components/ui/standard/Button';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import type { MyAccess } from '@/lib/access/types';
import { Studio, type StudioShellApi } from '../StudioWorkspace';
import { settingsVisible } from '../sections';
import { ClientPickerSlot } from '../frame/ClientPickerSlot';
import { liveWorkspaceApi, type Freshness, type WorkspaceApi } from './api';
import { Workspace } from './context';
import { linkOfPath, servedLinks, tabDestination, tabOfPath, visibleLinks, visibleTabs, WORKSPACE_TABS, type WorkspaceLink, type WorkspaceTab } from './nav';
import '../studio.css';
import '../sectionPages.css';
import './workspace.css';

/**
 * Whether the top bar has room for the project, refresh and settings beside its own title and buttons. Measured on the
 * bar itself, since the side menu's width changes it; with less, they stay on a line of their own in the page.
 */
const ROOM_ON_TOP = 820;
function useRoomOnTop(host: HTMLElement | null): boolean {
  const [room, setRoom] = useState(false);
  useLayoutEffect(() => {
    const bar = host?.parentElement?.parentElement;
    if (!bar) { setRoom(false); return undefined; }
    const look = () => setRoom(bar.clientWidth >= ROOM_ON_TOP);
    look();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(look);
    watch.observe(bar);
    return () => watch.disconnect();
  }, [host]);
  return room;
}

const liveShell: StudioShellApi = { instagram: loadInstagram, marketing: loadMarketing, action: marketingAction, currency: async () => (await paidAdsApi.settings()).currency };

/**
 * The marketing workspace's frame: one bar of seven sections and the settings gear (owner, 15 December 2026; design
 * choice B): on a phone one section picker, on a computer all seven in one row. The open section's views sit in the
 * shared workspace section bar; above the pages, the client picker's place (mkt-clients), one project filter, and the
 * data every page shares. The pages
 * inside read the same Studio context as before, so nothing they do changes.
 */
function MarketingShellForActor({ shell = liveShell, api = liveWorkspaceApi, costReport = supabaseCostReportApi, metaConnection = loadMetaConnection }: {
  shell?: StudioShellApi; api?: WorkspaceApi; costReport?: CostReportApi; metaConnection?: () => Promise<MetaConnectionStatus>;
}) {
  shell = useMarketingApi(shell);
  api = useMarketingApi(api);
  const ar = useAppStore((s) => s.language) === 'ar';
  const userId = useAppStore((s) => s.currentUserId);
  const location = useLocation();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const loaded = useMarketingRead(async () => ({ instagram: await shell.instagram(), data: await shell.marketing() }));
  const data = loaded.data?.data ?? null;
  const instagram = loaded.data?.instagram ?? { ready: false, connected: false, handle: '' };
  const operation = useRef(false);
  const [currency, setCurrency] = useState(DEFAULT_AD_SETTINGS.currency);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [freshness, setFreshness] = useState<Record<string, Freshness>>({});
  const [freshnessRead, setFreshnessRead] = useState(false);
  // The project filter is the address's ?project=, read on every navigation, so a link to one project shows that project.
  const project = new URLSearchParams(location.search).get('project') ?? '';
  const setProject = useCallback((id: string) => {
    const params = new URLSearchParams(location.search);
    if (id) params.set('project', id); else params.delete('project');
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
  }, [location.pathname, location.search, navigate]);
  const text = (a: string, e: string) => (ar ? a : e);

  const refreshFreshness = useCallback(async () => {
    try {
      setFreshness(await api.view<Record<string, Freshness>>('freshness'));
      setFreshnessRead(true);
    } catch (e) {
      // A role without any marketing view key reads no badges; the pages say "not checked".
      console.error('[marketing] freshness', e);
      setFreshnessRead(false);
    }
  }, [api]);

  async function reload() {
    const ok = await loaded.reload();
    await refreshFreshness();
    if (!ok) throw new Error('marketing_read_refused');
  }
  useEffect(() => {
    let active = true;
    shell.currency().then((c) => { if (active) setCurrency(c); }).catch((e) => console.error('[marketing] paid ad settings', e));
    void refreshFreshness();
    return () => { active = false; };
  }, [shell, refreshFreshness]);

  async function act<T = { id?: string }>(action: string, payload: Record<string, unknown>) {
    if (operation.current) throw new Error('marketing_action_pending');
    operation.current = true;
    setBusy(true);
    try {
      const result = await shell.action<T>(action, payload);
      await reload().catch(() => {});
      return result;
    } finally {
      operation.current = false; setBusy(false);
    }
  }
  // The chosen client (?client=, the client layer's picker) and project follow the person to every section.
  const client = new URLSearchParams(location.search).get('client') ?? '';
  const href = (path: string) => {
    let to = path;
    for (const [name, value] of [['client', client], ['project', project]] as const) {
      if (value && !new RegExp(`[?&]${name}=`).test(to)) to = `${to}${to.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(value)}`;
    }
    return to;
  };

  // Until access has loaded every tab shows, so nothing flashes away.
  const me = useAccessStore((s) => s.me);
  const accessReady = useAccessStore((s) => s.status) === 'ready';
  useHas('marketing', 'overview.view'); // starts the access load
  const tabs = accessReady ? visibleTabs(me) : WORKSPACE_TABS;
  const tab = tabOfPath(location.pathname);
  const rulesRoute = location.pathname === '/m/rules' || location.pathname.startsWith('/m/rules/');
  const links = accessReady ? visibleLinks(tab, me) : servedLinks(tab);
  const link = linkOfPath(tab, location.pathname);
  // Sections listed in the side menu (sectionPlacement.ts): the seven sections go under «التسويق» there, and the strip
  // below stays on the page as the open tab's own views (P6.4).
  const sectionsInMenu = useSectionsInSidebar({
    label: text('أقسام التسويق', 'Marketing sections'),
    tabs: tabs.map((tabItem) => ({ key: tabItem.key, label: text(tabItem.ar, tabItem.en), href: href(tabDestination(tabItem, me)), icon: tabItem.Icon })),
    active: tab?.key,
    allowed: true,
  });
  const toolsHost = useSectionPlacement((placement) => placement.toolsHost);
  const toolsOnTop = useRoomOnTop(toolsHost) && sectionsInMenu;
  const shared = useMemo(() => ({ api, costReport, metaConnection, freshness, freshnessRead, refreshFreshness }), [api, costReport, metaConnection, freshness, freshnessRead, refreshFreshness]);

  // The client, project, refresh and settings: one 40 px row with the seven sections; with the sections in the side menu they sit in
  // the top bar's place for a workspace's tools, as Sales' do, so no row is left with three lone controls (P13.S1.3).
  const projects = data?.projects ?? [];
  const reread = async () => {
    setRefreshing(true);
    try { await reload(); } catch { /* loaded keeps a truthful read failure with its awaited retry. */ } finally { setRefreshing(false); }
  };
  const settingsShown = !accessReady || settingsVisible(me);
  const tools = (
    <div className="mw-bar-actions" dir={ar ? 'rtl' : 'ltr'}>
      <ClientPickerSlot />
      {projects.length > 0 && !rulesRoute && (
        <div className="mw-project">
          <SearchPicker label={text('المشروع', 'Project')} hideLabel noRecent value={project || ALL_PROJECTS} onChange={(id) => setProject(id === ALL_PROJECTS ? '' : id)}
            searchPlaceholder={text('اسم المشروع', 'Project name')}
            options={[{ value: ALL_PROJECTS, label: narrow ? text('الكل', 'All projects') : text('كل المشاريع', 'All projects') }, ...projects.map((p) => ({ value: p.id, label: p.project_name }))]} />
        </div>
      )}
      {narrow
        // On a phone the two share one ⋯, so the chosen project keeps its name.
        ? <span className="mw-tools" data-busy={refreshing || undefined}>
          {refreshing && <span className="mw-tools__busy" role="status"><RefreshCw className="app-spin" aria-hidden="true" /><span className="standard-visually-hidden">{text('جارٍ التحديث', 'Refreshing')}</span></span>}
          <ActionsMenu compact label={text('أدوات التسويق', 'Marketing tools')} items={[
          { key: 'refresh', label: text('تحديث', 'Refresh'), onClick: () => { void reread(); }, ...(refreshing ? { disabledReason: text('جارٍ التحديث.', 'Refreshing now.') } : {}) },
          ...(settingsShown ? [{ key: 'settings', label: text('إعدادات التسويق', 'Marketing settings'), onClick: () => navigate(href('/m/settings')) }] : []),
        ]} /></span>
        : <>
          <IconButton className="mw-tool" label={text('تحديث', 'Refresh')} title={text('تحديث', 'Refresh')} disabled={refreshing} icon={<RefreshCw className={refreshing ? 'app-spin' : ''} />} onClick={reread} />
          {settingsShown && (
            <Link className="mw-tool mw-tool--link" to={href('/m/settings')} aria-label={text('إعدادات التسويق', 'Marketing settings')} title={text('إعدادات التسويق', 'Marketing settings')}>
              <Settings2 aria-hidden />
            </Link>
          )}
        </>}
    </div>
  );

  return (
    <div className="app-marketing mw" dir={ar ? 'rtl' : 'ltr'}>
      {toolsOnTop && toolsHost && createPortal(tools, toolsHost)}
      {!toolsOnTop && <div className="mw-bar-room"><div className="mw-bar">
        {/* MW-TABS: the workspace's seven sections. On a phone one section picker (the open section and ▾) that opens them
            in a sheet, so the section strip under it is the only segmented row on the screen (MB-UI-2, MB-BW-1, P6.4).
            On a computer all seven in a white track, the open one sand with an earth ring; the strip under it is a bare
            row with plain sand, and neither is an earth fill, which is the main button's alone (MB-UI-1, P1.2, B1.3). */}
        {sectionsInMenu ? null : narrow ? (
          <SectionPicker tabs={tabs} open={tab} openLink={link} me={me} accessReady={accessReady} text={text} href={href} />
        ) : (
          <nav className="app-tabs mw-tabs tab-row" aria-label={text('أقسام التسويق', 'Marketing sections')}>
            {tabs.map((tabItem) => {
              const { key, ar: a, en, Icon } = tabItem;
              const current = tab?.key === key;
              // The open item follows the address's tab (tabOfPath), not the link's own address: Content opens at
              // /m/content and stays open on /m/studio.
              return <Link key={key} to={href(tabDestination(tabItem, me))} aria-current={current ? 'page' : undefined}
                className={`app-tab${current ? ' active' : ''}`}>
                <Icon size={20} aria-hidden />
                {text(a, en)}
              </Link>;
            })}
          </nav>
        )}
        {tools}
      </div></div>}
      {/* This strip stays on the page when sections are listed in the side menu: it switches views inside the open tab
          (P6.4), while the seven sections above are the workspace's sections and move to the menu. */}
      {/* The open tab's sections: the shared workspace section bar (3 + «المزيد» on a phone, P6.1); on a computer the
          open section is a sand fill (workspace.css), so a page's own underline tabs read as secondary (P6.4). */}
      {links.length > 1 && (
        <div className="mw-links">
          <WorkspaceSectionBar sidebar={false} label={tab ? text(tab.ar, tab.en) : text('الأقسام', 'Sections')} active={link?.to}
            tabs={links.map((l) => ({ key: l.to, label: text(l.ar, l.en), href: href(l.to) }))} />
        </div>
      )}
      {!data && <MarketingPageTitle>{text('التسويق', 'Marketing')}</MarketingPageTitle>}
      <MarketingReadFeedback reads={[loaded]} />
      {!data ? null : (
        <Studio.Provider value={{
          instagram, currency, data, ar, userId, project, setProject, reload, act, busy, text, href,
          projectName: (id) => data.projects.find((p) => p.id === id)?.project_name ?? text('مشروع غير متاح', 'Project unavailable'),
          personName: (id) => (id
            ? data.people.find((p) => p.id === id)?.[ar ? 'name_ar' : 'name_en'] || data.people.find((p) => p.id === id)?.email || text('مستخدم غير متاح', 'User unavailable')
            : text('غير مسند', 'Unassigned')),
        }}>
          <CostReportApiContext.Provider value={costReport}>
            <Workspace.Provider value={shared}>
              <fieldset className="marketing-form-fields" disabled={busy}><Outlet /></fieldset>
            </Workspace.Provider>
          </CostReportApiContext.Provider>
        </Studio.Provider>
      )}
    </div>
  );
}

const LIBRARY = '/m/library';
/** The picker's own value for no project filter; the address then has no ?project=. */
const ALL_PROJECTS = 'all';

/**
 * The phone's section picker (MB-UI-2, MB-BW-1): one 44 px button with the open section's icon, its name and ▾, named
 * «القسم: المحتوى» for screen readers. It opens the standard sheet (Escape closes it and focus returns to the button)
 * listing the seven sections with their icons and the open one marked, and «مواد تسويقية» under المحتوى, so the
 * library is two taps from anywhere (MB-BW-2).
 */
function SectionPicker({ tabs, open, openLink, me, accessReady, text, href }: {
  tabs: WorkspaceTab[];
  open: WorkspaceTab | undefined;
  openLink: WorkspaceLink | undefined;
  me: MyAccess | null;
  accessReady: boolean;
  text: (a: string, e: string) => string;
  href: (path: string) => string;
}) {
  const [sheet, setSheet] = useState(false);
  const name = open ? text(open.ar, open.en) : text('الأقسام', 'Sections');
  const Icon = open?.Icon ?? LayoutGrid;
  const onLibrary = openLink?.to === LIBRARY;
  return (
    <div className="mw-picker-row">
      <button type="button" className="mw-picker" aria-haspopup="dialog" aria-expanded={sheet}
        aria-label={text(`القسم: ${name}`, `Section: ${name}`)} onClick={() => setSheet(true)}>
        <Icon size={20} className="mw-picker__icon" aria-hidden="true" />
        <span>{name}</span>
        <ChevronDown size={20} className="mw-picker__chevron" aria-hidden="true" />
      </button>
      <Overlay open={sheet} onClose={() => setSheet(false)} title={text('أقسام التسويق', 'Marketing sections')} phonePresentation="sheet">
        <ul className="shell-tabs__sheet mw-picker__sheet" aria-label={text('أقسام التسويق', 'Marketing sections')}>
          {tabs.map((item) => {
            const current = open?.key === item.key && !onLibrary;
            const library = item.key === 'content'
              ? (accessReady ? visibleLinks(item, me) : servedLinks(item)).find((l) => l.to === LIBRARY)
              : undefined;
            return (
              <li key={item.key}>
                <Link className={`shell-tabs__sheet-item${current ? ' shell-tabs__sheet-item--current' : ''}`}
                  to={href(tabDestination(item, me))} aria-current={current ? 'page' : undefined} onClick={() => setSheet(false)}>
                  <item.Icon size={20} className="shell-tabs__icon" aria-hidden="true" />
                  <span>{text(item.ar, item.en)}</span>
                </Link>
                {library && (
                  <Link className={`shell-tabs__sheet-item mw-picker__sub${onLibrary ? ' shell-tabs__sheet-item--current' : ''}`}
                    to={href(library.to)} aria-current={onLibrary ? 'page' : undefined} onClick={() => setSheet(false)}>
                    <span>{text(library.ar, library.en)}</span>
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </Overlay>
    </div>
  );
}

export default function MarketingShell(props: Parameters<typeof MarketingShellForActor>[0]) {
  const actor = useAppStore((state) => state.authUid);
  return <MarketingShellForActor key={actor ?? 'signed-out'} {...props} />;
}
