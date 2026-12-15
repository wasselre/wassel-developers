import { MarketingPageTitle } from '../StandardControls';
import { useMarketingApi, useMarketingRead, MarketingReadFeedback } from '../MarketingFeedback';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { RefreshCw, Settings2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { DEFAULT_AD_SETTINGS } from '@/lib/metaConnection/adSettings';
import { paidAdsApi } from '@/lib/paidAds/client';
import { supabaseCostReportApi, CostReportApiContext, type CostReportApi } from '@/lib/campaignResults/client';
import { loadMetaConnection } from '@/lib/metaConnection/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { loadMarketing, marketingAction } from '@/lib/marketingOS/app';
import { loadInstagram } from '@/lib/marketingOS/instagram';
import { useMarketingClient } from '@/lib/marketingClients';
import { clientView } from '@/lib/marketingContent/clientView';
import { WorkspaceSectionBar } from '@/components/layout/WorkspaceFrame';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { IconButton } from '@/components/ui/standard/Button';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { Studio, type StudioShellApi } from '../StudioWorkspace';
import { settingsVisible } from '../sections';
import { ClientPickerSlot } from '../frame/ClientPickerSlot';
import { liveWorkspaceApi, type Freshness, type WorkspaceApi } from './api';
import { Workspace } from './context';
import { linkOfPath, servedLinks, tabDestination, tabOfPath, visibleLinks, visibleTabs, WORKSPACE_TABS } from './nav';
import '../studio.css';
import '../sectionPages.css';
import './workspace.css';
import '../frame/frame.css';

/**
 * Whether the workspace has room for its tools beside the bar's picker and views (or in the app's top bar, when the
 * sections are in the side menu): measured on the workspace itself, since the side menu takes 280 px of the screen. A
 * tablet beside the menu (768 and 820 measured) has not; there the tools take the line under the bar, as on a phone.
 */
const ROOM_FOR_TOOLS = 700;
function useRoomForTools(): [(node: HTMLDivElement | null) => void, boolean] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState(true);
  useLayoutEffect(() => {
    if (!node) return undefined;
    const look = () => setRoom(node.clientWidth >= ROOM_FOR_TOOLS);
    look();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(look);
    watch.observe(node);
    return () => watch.disconnect();
  }, [node]);
  return [setNode, room];
}

const liveShell: StudioShellApi = { instagram: loadInstagram, marketing: loadMarketing, action: marketingAction, currency: async () => (await paidAdsApi.settings()).currency };

/**
 * The marketing workspace's frame (owner, 15 December 2026; design choice B, P13.F2): ONE bar, the shared workspace
 * section bar, with the open section as a picker at its start (it lists the seven sections), that section's views after
 * it («المزيد» for those that do not fit), and the tools at its end: the client picker's place (mkt-clients), one project
 * filter, refresh and the settings gear. Below it, the data every page shares. The pages inside read the same Studio
 * context as before, so nothing they do changes.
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
  const [frameRef, roomForTools] = useRoomForTools();
  const toolsBelow = narrow || !roomForTools;
  const loaded = useMarketingRead(async () => ({ instagram: await shell.instagram(), data: await shell.marketing() }));
  const all = loaded.data?.data ?? null;
  // The client chosen in the bar narrows what every page reads from here (docs/marketing/content.md).
  const { clientId } = useMarketingClient();
  const data = useMemo(() => (all ? clientView(all, clientId) : null), [all, clientId]);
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
  // The seven sections are the bar's picker; a person who lists sections in the side menu finds them under «التسويق»
  // there instead, and the bar keeps the open section's views with the tools moved up into the top bar (sectionPlacement.ts).
  const sections = {
    label: text('أقسام التسويق', 'Marketing sections'),
    tabs: tabs.map((tabItem) => ({ key: tabItem.key, label: text(tabItem.ar, tabItem.en), href: href(tabDestination(tabItem, me)), icon: tabItem.Icon })),
    active: tab?.key,
  };
  // A section with one view or none shows no views: the picker already names it.
  const places = links.length > 1 ? links.map((l) => ({ key: l.to, label: text(l.ar, l.en), href: href(l.to) })) : [];
  const shared = useMemo(() => ({ api, costReport, metaConnection, freshness, freshnessRead, refreshFreshness }), [api, costReport, metaConnection, freshness, freshnessRead, refreshFreshness]);

  // The client, project, refresh and settings at the end of the one bar; with the sections in the side menu they sit in the
  // top bar's place for a workspace's tools, as Sales' do, so no row is left with three lone controls (P13.S1.3).
  const projects = data?.projects ?? [];
  const reread = async () => {
    setRefreshing(true);
    try { await reload(); } catch { /* loaded keeps a truthful read failure with its awaited retry. */ } finally { setRefreshing(false); }
  };
  const settingsShown = !accessReady || settingsVisible(me);
  // The client and the project choose what every page shows. On a computer they sit with the tools at the end of the bar;
  // a phone's bar, or a tablet's beside the side menu, has room only for the section and its views (at 320 px a ⋯ beside
  // them cut a view's name), so the filters and the tools take a line of their own under it, which is a tool line, not a second row of places (P13.F2;
  // coordinator decision, owner may reverse).
  const filters = (
    <>
      <ClientPickerSlot />
      {projects.length > 0 && !rulesRoute && (
        <div className="mw-project">
          <SearchPicker label={text('المشروع', 'Project')} hideLabel noRecent value={project || ALL_PROJECTS} onChange={(id) => setProject(id === ALL_PROJECTS ? '' : id)}
            searchPlaceholder={text('اسم المشروع', 'Project name')}
            options={[{ value: ALL_PROJECTS, label: text('كل المشاريع', 'All projects') }, ...projects.map((p) => ({ value: p.id, label: p.project_name }))]} />
        </div>
      )}
    </>
  );
  const tools = (
    <div className="mw-bar-actions" dir={ar ? 'rtl' : 'ltr'}>
      {filters}
      {narrow
        // On a phone refresh and settings share one ⋯.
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
    <div ref={frameRef} className="app-marketing mw" dir={ar ? 'rtl' : 'ltr'}>
      <div className="mf-bar">
        <WorkspaceSectionBar label={tab ? text(tab.ar, tab.en) : text('الأقسام', 'Sections')} active={link?.to}
          tabs={places} section={sections} tools={toolsBelow ? undefined : tools} />
      </div>
      {toolsBelow && <div className="mf-filters">{tools}</div>}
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

/** The picker's own value for no project filter; the address then has no ?project=. */
const ALL_PROJECTS = 'all';

export default function MarketingShell(props: Parameters<typeof MarketingShellForActor>[0]) {
  const actor = useAppStore((state) => state.authUid);
  return <MarketingShellForActor key={actor ?? 'signed-out'} {...props} />;
}
