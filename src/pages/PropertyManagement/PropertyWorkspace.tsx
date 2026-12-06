import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {usePmAuthorityKey} from './designScope';
/**
 * The Property management workspace (docs/property-management.md): one section bar, each
 * section opened by its own permission (PAGE_GRANTS pm_*), the database deciding the rest.
 */
import { lazy, Suspense } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { useIsAr } from './parts';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { PM_SECTIONS } from './sections';
import { PmTabsToggle, usePmTabsMode } from './pmTabsMode';
// The workspace look (headings, buttons, colours) is the Sales workspace's, loaded here so a
// person who opens property management first gets it too.
import '../Sales/sales.css';
import '../Sales/salesNav.css';

const TodayPage = lazy(() => import('./TodayPage'));
const PropertiesPage = lazy(() => import('./PropertiesPage'));
const PeoplePage = lazy(() => import('./PeoplePage'));
const AgreementsPage = lazy(() => import('./AgreementsPage'));
const LeasingPage = lazy(() => import('./LeasingPage'));
const RentPage = lazy(() => import('./RentPage'));
const FinancePage = lazy(() => import('./FinancePage'));
const MaintenancePage = lazy(() => import('./MaintenancePage'));
const EjarPage = lazy(() => import('./EjarPage'));
const SettingsPage = lazy(() => import('./SettingsPage'));
const PapersPage = lazy(() => import('./PapersPage'));


/** Sections that draw their own standard page title (PageTop); the shared bar draws the others' (B2.4). */
const OWN_TITLE = new Set(['properties','settings','agreements','people','leasing','rent','papers','finance','maintenance','today','ejar','imports']);

export default function PropertyWorkspace(){const scope=usePmAuthorityKey();return <TaskPageBoundary key={scope}><PropertyForAuthority/></TaskPageBoundary>;}
function PropertyForAuthority() {
  const { section } = useParams();
  const isAr = useIsAr();
  const access: Record<string, boolean> = {
    today: useCanAccessPage('pm_today'), properties: useCanAccessPage('pm_properties'), people: useCanAccessPage('pm_people'),
    agreements: useCanAccessPage('pm_agreements'), leasing: useCanAccessPage('pm_leasing'), rent: useCanAccessPage('pm_rent'),
    finance: useCanAccessPage('pm_finance'), maintenance: useCanAccessPage('pm_maintenance'), ejar: useCanAccessPage('pm_ejar'),
    imports: useCanAccessPage('pm_imports'), settings: useCanAccessPage('pm_settings'), papers: useCanAccessPage('pm_papers'),
  };
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const visible = PM_SECTIONS.filter((s) => access[s.key]);
  // Show tabs / Hide tabs (owner brief 6 Dec 2026): hidden, the side menu lists the sections and no tab bar is drawn.
  const tabsMode = usePmTabsMode();
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.key;
  // The old Import tab's address opens Import inside Properties.
  if (section === 'imports' && access.properties) return <Navigate to="/property-management/properties?add=import" replace />;
  if (!waiting && active && section !== active) return <Navigate to={`/property-management/${active}`} replace />;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <WorkspaceFrame
      label={isAr ? 'أقسام إدارة الأملاك' : 'Property management sections'}
      tabs={visible.map((s) => ({ key: s.key, label: isAr ? s.ar : s.en, href: `/property-management/${s.key}`, icon: s.icon }))}
      active={active}
      title={active && OWN_TITLE.has(active) ? 'own' : 'shown'}
      bar={tabsMode === 'tabs'}
      tools={<PmTabsToggle isAr={isAr} mode={tabsMode} />}
    >
    <div>
      <Suspense fallback={null}>
        {active === 'today' && <TodayPage />}
        {active === 'properties' && <PropertiesPage />}
        {active === 'people' && <PeoplePage />}
        {active === 'agreements' && <AgreementsPage />}
        {active === 'leasing' && <LeasingPage />}
        {active === 'rent' && <RentPage />}
        {active === 'finance' && <FinancePage />}
        {active === 'maintenance' && <MaintenancePage />}
        {active === 'ejar' && <EjarPage />}
        {active === 'papers' && <PapersPage />}
        {active === 'settings' && <SettingsPage />}
      </Suspense>
      {!active && !waiting && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No property management sections are available for this account.'}</p>}
    </div>
    </WorkspaceFrame>
  </div>;
}
