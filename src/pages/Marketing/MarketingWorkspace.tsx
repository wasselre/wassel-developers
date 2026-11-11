/**
 * The Marketing workspace's gate and its plain shell.
 *
 * Marketing is three sections and a settings gear (./sections). The sections render
 * inside StudioWorkspace; this shell carries the same navigation for the two pages
 * that read no marketing data, the asset library and competitors.
 *
 * The older pages (month, performance desk, settings...) have no routes any more:
 * their API was removed with the source company's system. They still compile against
 * the context below, and nothing provides it.
 */
import { createContext, Suspense, useContext, useEffect, useRef, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Settings2 } from 'lucide-react';
import { useGuardReady } from '@/components/guards/useGuardReady';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { moduleClosed } from '@/lib/modules/state';
import { moduleForPage } from '@/lib/modules/manifest';
import NotInPlanPage from '@/pages/NotInPlan/NotInPlanPage';
import type { MosContentType, MosProject, MosRole, RolePerson, SurfaceKey, SurfaceLevel } from '@/lib/marketingOS/client';
import { MARKETING_SECTIONS, settingsVisible, visibleSections } from './sections';
import './mos.css';
import './styles/mosInApp.css';

/* ------------------------------------------------------------------ */
/* context                                                            */
/* ------------------------------------------------------------------ */

/**
 * The rail's numeric badges, exactly the three the approved mock pins
 * (rail-tpl in marketing-os-ar.html): مهامي = the caller's open-task count
 * («٤» — s02's «٤ مفتوحة»), المحتوى = library size («٦١» — s03's «٦١
 * عنصرًا»), الحملات = campaign count («٦»). Values COMPUTE from live data,
 * never from the mock's static numbers.
 */
type BadgeKey = 'mywork' | 'content' | 'campaigns';

interface WorkspaceCtx {
  /** The role the person is working AS right now (display; never authorization). */
  role: MosRole;
  activeRole: MosRole;
  setActiveRole: (role: MosRole) => void;
  /** Every mos role the caller holds — capability truth is the UNION of these. */
  roles: MosRole[];
  /** Per-surface visibility from the server's surface matrix. */
  surfaces: Record<SurfaceKey, SurfaceLevel>;
  appUserId: string | null;
  contentTypes: MosContentType[];
  projects: MosProject[];
  people: RolePerson[];
  /** Re-read role assignments after the Roles screen changes them. */
  reloadGrants: () => Promise<void>;
  /** A project's display name, or a short id when the project is gone. */
  projectName: (id: string | null | undefined) => string;
  typeLabel: (key: string) => string;
  isAr: boolean;
  ready: boolean;
  /** Rail badge counts — seeded at bootstrap, refreshed by the screens that know better. */
  setBadge: (key: BadgeKey, value: number | null) => void;
  can: (capability: Capability) => boolean;
}

/**
 * The known marketing capabilities. This is a TYPE only — the actual grant set
 * per user is DATA (`role_capabilities`), resolved server-side and shipped in
 * the bootstrap `me.capabilities`. `can()` (below) reads that; there is no
 * hand-maintained capability→role matrix in the client anymore.
 *
 * `wassell_mos_can(capability)` in the DB is the RLS gate; this list is what
 * the UI checks so a writer isn't shown an approve button that would only 403.
 * Keep the members in sync with the capabilities seeded in
 * `role_capabilities` (migration 2026-08-06_01_role_capabilities.sql).
 */
export type Capability =
  | 'read' | 'comment' | 'write_content' | 'assign' | 'assign_task' | 'schedule' | 'publish'
  | 'approve_creative' | 'approve_process' | 'approve_budget'
  | 'manage_assets' | 'enter_metrics' | 'review_performance'
  // Deleting any marketing record (content, scenes, campaigns, executions, ads,
  // assets, manual tasks) — its own gate, separate from the edit capabilities.
  | 'delete_records'
  | 'manage_settings' | 'manage_roles'
  // Sync + create/manage OUR Meta campaigns via the Marketing API (live spend).
  | 'manage_paid_ads'
  // Fine-grained view gates (replace the old hardcoded `role === 'ceo'` checks).
  | 'view_content_body' | 'view_activity' | 'compare_versions'
  // Performance & load system (2026-08-28): rate finished creatives, and run
  // the manager desk (discipline/leave/reward decisions, KPI goals, toggles).
  | 'rate_creative' | 'manage_performance'
  // Campaign planning (2026-09-14): preview a plan against the live workload,
  // commit it (which reserves people's days), settle a weekly creative refresh,
  // reopen an approved package, and edit capacity / holidays / step effort.
  | 'plan_campaign' | 'approve_plan' | 'decide_refresh'
  | 'revise_approved_content' | 'manage_capacity'
  // Team KPIs (2026-09-27): see the team's numbers on «مهامي» › «الفريق».
  | 'view_team_kpis';

const Ctx = createContext<WorkspaceCtx | null>(null);

export function useWorkspace(): WorkspaceCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWorkspace must be used inside the Marketing workspace');
  return v;
}

/* ------------------------------------------------------------------ */
/* gate                                                               */
/* ------------------------------------------------------------------ */

/**
 * The workspace's own access gate.
 *
 * It exists instead of the shared `RequirePageAccess` for one reason: that
 * guard renders NOTHING while the store boots, which on a route with no
 * surrounding layout means a blank white page for as long as the boot takes.
 * The authorization decision is identical — same `page_access` id, same
 * redirect, same toast — but the waiting state is a shell rather than a void.
 */
export function RequireMarketingWorkspace({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const initialized = useGuardReady();
  // A denial waits for the server's profiles and access when a reload is
  // still showing the device's saved config copy (same rule as RequirePageAccess).
  const configFromDevice = useAppStore((s) => s.configFromDevice);
  const addToast = useAppStore((s) => s.addToast);
  const isAr = useAppStore((s) => s.language) === 'ar';
  const allowed = useCanAccessPage('marketing_management');
  const closed = moduleClosed('marketing_management');
  const toasted = useRef(false);

  useEffect(() => {
    if (closed || !initialized || configFromDevice || allowed || toasted.current) return;
    toasted.current = true;
    addToast(t('access.access_denied'), 'error');
  }, [closed, initialized, configFromDevice, allowed, addToast, t]);

  if (closed) return <NotInPlanPage moduleKey={moduleForPage('marketing_management')} />;
  if (!initialized) return <BootShell isAr={isAr} />;
  if (!allowed) return configFromDevice ? <BootShell isAr={isAr} /> : <Navigate to="/" replace />;
  return <>{children}</>;
}

/** A page-shaped skeleton inside the app layout, so booting looks like loading. */
function BootShell({ isAr }: { isAr: boolean }) {
  return (
    <div className="mos-root mos-embed-light mos-in-app">
      <div className="body" aria-label={isAr ? 'جارٍ تجهيز التسويق' : 'Loading Marketing'}>
        <div className="sk" style={{ height: 24, width: 180, marginBottom: 16 }} />
        <div className="grid g4" style={{ marginBottom: 18 }}>
          {[0, 1, 2, 3].map((i) => <div key={i} className="sk" style={{ height: 96 }} />)}
        </div>
        <div className="sk" style={{ height: 220 }} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* shell                                                              */
/* ------------------------------------------------------------------ */

export default function MarketingWorkspace() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const location = useLocation();
  const me = useAccessStore((s) => s.me);
  const accessReady = useAccessStore((s) => s.status) === 'ready';
  useHas('marketing', 'studio.view'); // starts the access load
  // Until access has loaded every section shows, so nothing flashes away.
  const sections = accessReady ? visibleSections(me) : MARKETING_SECTIONS;
  // Competitor Watch brings its own design system; the library sits in Marketing's.
  const ownDesign = location.pathname.startsWith('/m/competitors');
  const loading = <div className="py-16 text-center text-charcoal/40 text-sm">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</div>;

  return (
    <div className="max-w-[1500px]" data-workspace="marketing">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
        <h1 className="text-2xl font-bold text-chocolate">{isAr ? 'التسويق' : 'Marketing'}</h1>
        {(!accessReady || settingsVisible(me)) && (
          <Link
            to="/m/settings"
            aria-label={isAr ? 'إعدادات التسويق' : 'Marketing settings'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-9 rounded-lg text-xs font-bold text-charcoal/70 bg-white border border-sand/50 hover:text-copper hover:border-copper/40 transition-colors"
          >
            <Settings2 size={14} /> {isAr ? 'الإعدادات' : 'Settings'}
          </Link>
        )}
      </div>
      <nav aria-label={isAr ? 'التسويق' : 'Marketing'} className="tab-row gap-1 border-b border-sand/50">
        {sections.map(({ key, to, ar, en, Icon }) => (
          <NavLink
            key={key}
            to={to}
            className="inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors border-transparent text-charcoal/55 hover:text-charcoal"
          >
            <Icon size={16} />
            {isAr ? ar : en}
          </NavLink>
        ))}
      </nav>
      <div className="mt-4">
        {ownDesign ? (
          <Suspense fallback={loading}><Outlet /></Suspense>
        ) : (
          <div className="mos-root mos-embed-light mos-in-app rounded-2xl overflow-hidden">
            <div className="mos-main"><Suspense fallback={loading}><Outlet /></Suspense></div>
          </div>
        )}
      </div>
    </div>
  );
}
