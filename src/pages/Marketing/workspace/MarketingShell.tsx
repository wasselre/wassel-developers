import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { RefreshCw, Settings2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { DEFAULT_AD_SETTINGS } from '@/lib/metaConnection/adSettings';
import { paidAdsApi } from '@/lib/paidAds/client';
import { supabaseCostReportApi, CostReportApiContext, type CostReportApi } from '@/lib/campaignResults/client';
import { loadMetaConnection } from '@/lib/metaConnection/client';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { loadMarketing, marketingAction, type WorkspaceData } from '@/lib/marketingOS/app';
import { loadInstagram, type InstagramConnection } from '@/lib/marketingOS/instagram';
import { WorkspaceSectionBar } from '@/components/layout/WorkspaceFrame';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { Studio, ErrorNotice, type StudioShellApi } from '../StudioWorkspace';
import { settingsVisible } from '../sections';
import { liveWorkspaceApi, type Freshness, type WorkspaceApi } from './api';
import { Workspace } from './context';
import { linkOfPath, tabDestination, tabOfPath, visibleLinks, visibleTabs, WORKSPACE_TABS } from './nav';
import '../studio.css';
import '../sectionPages.css';
import './workspace.css';

const liveShell: StudioShellApi = { instagram: loadInstagram, marketing: loadMarketing, action: marketingAction, currency: async () => (await paidAdsApi.settings()).currency };

/**
 * The marketing workspace's frame: six sections in the order a developer works (MW-TABS: the phone's segmented track,
 * the computer's row of six), the open tab's sections in
 * the shared workspace section bar, one project filter, and the data every page shares. The pages
 * inside read the same Studio context as before, so nothing they do changes.
 */
export default function MarketingShell({ shell = liveShell, api = liveWorkspaceApi, costReport = supabaseCostReportApi, metaConnection = loadMetaConnection }: {
  shell?: StudioShellApi; api?: WorkspaceApi; costReport?: CostReportApi; metaConnection?: () => Promise<MetaConnectionStatus>;
}) {
  const ar = useAppStore((s) => s.language) === 'ar';
  const userId = useAppStore((s) => s.currentUserId);
  const location = useLocation();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [instagram, setInstagram] = useState<InstagramConnection>({ ready: false, connected: false, handle: '' });
  const [currency, setCurrency] = useState(DEFAULT_AD_SETTINGS.currency);
  const [error, setError] = useState<string | null>(null);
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
    setInstagram(await shell.instagram());
    setData(await shell.marketing());
    setError(null);
    await refreshFreshness();
  }
  useEffect(() => {
    let active = true;
    shell.currency().then((c) => { if (active) setCurrency(c); }).catch((e) => console.error('[marketing] paid ad settings', e));
    shell.instagram().then((connection) => { if (active) setInstagram(connection); return shell.marketing(); })
      .then((d) => { if (active) { setData(d); setError(null); } })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : String(e)); });
    void refreshFreshness();
    return () => { active = false; };
  }, [shell, refreshFreshness]);

  async function act<T = { id?: string }>(action: string, payload: Record<string, unknown>) {
    setBusy(true);
    try {
      const result = await shell.action<T>(action, payload);
      await reload();
      return result;
    } finally {
      setBusy(false);
    }
  }
  const href = (path: string) => (project && !/[?&]project=/.test(path) ? `${path}${path.includes('?') ? '&' : '?'}project=${project}` : path);

  // Until access has loaded every tab shows, so nothing flashes away.
  const me = useAccessStore((s) => s.me);
  const accessReady = useAccessStore((s) => s.status) === 'ready';
  useHas('marketing', 'overview.view'); // starts the access load
  const tabs = accessReady ? visibleTabs(me) : WORKSPACE_TABS;
  const tab = tabOfPath(location.pathname);
  const rulesRoute = location.pathname === '/m/rules' || location.pathname.startsWith('/m/rules/');
  const links = accessReady ? visibleLinks(tab, me) : tab?.links ?? [];
  const link = linkOfPath(tab, location.pathname);
  const shared = useMemo(() => ({ api, costReport, metaConnection, freshness, freshnessRead, refreshFreshness }), [api, costReport, metaConnection, freshness, freshnessRead, refreshFreshness]);

  return (
    <div className="app-marketing mw" dir={ar ? 'rtl' : 'ltr'}>
      <div className="mw-bar">
        {/* MW-TABS: the workspace's six sections. On a phone the shared section bar's segmented track (the items that fit,
            at most three, plus «المزيد» opening the rest in a sheet, the open one always in the track: P6.1, P6.3, A4);
            on a computer the row of all six with icons, wrapping, its open item an earth fill so it never reads as the
            sand-filled section strip under it. */}
        {narrow ? (
          <div className="mw-tabs-phone">
            <WorkspaceSectionBar label={text('أقسام التسويق', 'Marketing sections')} active={tab?.key}
              tabs={tabs.map((tabItem) => ({ key: tabItem.key, label: text(tabItem.ar, tabItem.en), href: href(tabDestination(tabItem, me)), icon: tabItem.Icon }))} />
          </div>
        ) : (
          <nav className="app-tabs mw-tabs tab-row" aria-label={text('أقسام التسويق', 'Marketing sections')}>
            {tabs.map((tabItem) => {
              const { key, ar: a, en, Icon } = tabItem;
              const current = tab?.key === key;
              // The open item follows the address's tab (tabOfPath), not the link's own address: Studio opens at
              // /m/content and stays open on /m/studio.
              return <Link key={key} to={href(tabDestination(tabItem, me))} aria-current={current ? 'page' : undefined}
                className={`app-tab${current ? ' active' : ''}`}>
                <Icon size={17} aria-hidden />
                {text(a, en)}
              </Link>;
            })}
          </nav>
        )}
        <div className="mw-bar-actions">
          {data && data.projects.length > 0 && !rulesRoute && (
            <label className="mw-project">
              <span>{text('المشروع', 'Project')}</span>
              <select value={project} onChange={(e) => setProject(e.target.value)}>
                <option value="">{text('كل المشاريع', 'All projects')}</option>
                {data.projects.map((p) => <option value={p.id} key={p.id}>{p.project_name}</option>)}
              </select>
            </label>
          )}
          <button className="app-btn icon" disabled={refreshing} aria-label={text('تحديث', 'Refresh')} title={text('تحديث', 'Refresh')}
            onClick={async () => {
              setRefreshing(true);
              try { await reload(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setRefreshing(false); }
            }}>
            <RefreshCw size={17} className={refreshing ? 'app-spin' : ''} aria-hidden />
          </button>
          {(!accessReady || settingsVisible(me)) && (
            <Link className="app-btn icon" to={href('/m/settings')} aria-label={text('إعدادات التسويق', 'Marketing settings')} title={text('إعدادات التسويق', 'Marketing settings')}>
              <Settings2 size={18} aria-hidden />
            </Link>
          )}
        </div>
      </div>
      {/* The open tab's sections: the shared workspace section bar (3 + «المزيد» on a phone, P6.1); on a computer the
          open section is a sand fill (workspace.css), so a page's own underline tabs read as secondary (P6.4). */}
      {links.length > 1 && (
        <div className="mw-links">
          <WorkspaceSectionBar label={tab ? text(tab.ar, tab.en) : text('الأقسام', 'Sections')} active={link?.to}
            tabs={links.map((l) => ({ key: l.to, label: text(l.ar, l.en), href: href(l.to) }))} />
        </div>
      )}
      <ErrorNotice error={error ? text('تعذّر تحميل مساحة التسويق. اضغط تحديث للمحاولة مرة أخرى.', 'The marketing workspace did not load. Press Refresh to try again.') : null} />
      {!data && !error ? (
        <div className="app-loading" role="status">{text('جارٍ تحميل مساحة التسويق…', 'Loading the marketing workspace…')}</div>
      ) : !data ? null : (
        <Studio.Provider value={{
          instagram, currency, data, ar, userId, project, setProject, reload, act, busy, text, href,
          projectName: (id) => data.projects.find((p) => p.id === id)?.project_name ?? text('مشروع غير متاح', 'Project unavailable'),
          personName: (id) => (id
            ? data.people.find((p) => p.id === id)?.[ar ? 'name_ar' : 'name_en'] || data.people.find((p) => p.id === id)?.email || text('مستخدم غير متاح', 'User unavailable')
            : text('غير مسند', 'Unassigned')),
        }}>
          <CostReportApiContext.Provider value={costReport}>
            <Workspace.Provider value={shared}>
              <Outlet />
            </Workspace.Provider>
          </CostReportApiContext.Provider>
        </Studio.Provider>
      )}
    </div>
  );
}
