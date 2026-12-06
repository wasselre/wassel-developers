import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {usePmAuthorityKey} from './designScope';
/**
 * The Property management workspace (docs/property-management.md): one section bar, each
 * section opened by its own permission (PAGE_GRANTS pm_*), the database deciding the rest.
 */
import { lazy, Suspense } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { VacantLeaseTask } from './lease/VacantLeaseTask';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { useIsAr } from './parts';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { PM_SECTIONS } from './sections';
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
const ImportPage = lazy(() => import('./ImportPage'));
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
  // Change 7: the unit page's "lease this unit" link opens the short leasing-request form over the leasing section.
  const [params, setParams] = useSearchParams();
  const fromUnit = params.get('pm-leasing-x-from_unit') ?? '';
  const canFromUnit = useCanAccessPage('pm_lease_from_unit');
  const closeFromUnit = () => { const next = new URLSearchParams(params); next.delete('pm-leasing-x-from_unit'); setParams(next, { replace: true }); };
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const visible = PM_SECTIONS.filter((s) => access[s.key]);
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.key;
  if (!waiting && active && section !== active) return <Navigate to={`/property-management/${active}`} replace />;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <WorkspaceFrame
      label={isAr ? 'أقسام إدارة الأملاك' : 'Property management sections'}
      tabs={visible.map((s) => ({ key: s.key, label: isAr ? s.ar : s.en, href: `/property-management/${s.key}`, icon: s.icon }))}
      active={active}
      title={active && OWN_TITLE.has(active) ? 'own' : 'shown'}
    >
    <div>
      <Suspense fallback={null}>
        {active === 'today' && <TodayPage />}
        {active === 'properties' && <PropertiesPage />}
        {active === 'people' && <PeoplePage />}
        {active === 'agreements' && <AgreementsPage />}
        {active === 'leasing' && (fromUnit && canFromUnit ? <VacantLeaseTask key={fromUnit} unit={fromUnit} onClose={closeFromUnit} /> : <LeasingPage />)}
        {active === 'rent' && <RentPage />}
        {active === 'finance' && <FinancePage />}
        {active === 'maintenance' && <MaintenancePage />}
        {active === 'ejar' && <EjarPage />}
        {active === 'papers' && <PapersPage />}
        {active === 'imports' && <ImportPage />}
        {active === 'settings' && <SettingsPage />}
      </Suspense>
      {!active && !waiting && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No property management sections are available for this account.'}</p>}
    </div>
    </WorkspaceFrame>
  </div>;
}
