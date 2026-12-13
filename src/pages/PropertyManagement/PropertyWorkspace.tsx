import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
import {usePmAuthorityKey} from './designScope';
/**
 * The Property management workspace (docs/property-management.md): one bar of eight places (owner decision 2026-12-06,
 * «Places»), each opened by its own permission (PAGE_GRANTS pm_*), the database deciding the rest. The four sections that
 * left the bar (agreements, ejar, papers, imports) keep their page grants: their old addresses move to the new homes
 * (places.tsx), and their records open over whichever place is showing, each by its own grant.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { VacantLeaseTask } from './lease/VacantLeaseTask';
import { CreateLeaseTask } from './lease/CreateLeaseTask';
import { leaseHref } from './lease/links';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore, useHas } from '@/lib/access/useAccess';
import { useIsAr } from './parts';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { PM_SECTIONS } from './sections';
import { PmRoom } from './pmRoom';
import { MOVED_SECTIONS, PlaceTasks, movedAddress, placeTaskSearch, useSettingsPlace, useTodayPlace } from './places';
// The workspace look (headings, buttons, colours) is the Sales workspace's, loaded here so a
// person who opens property management first gets it too.
import '../Sales/sales.css';
import '../Sales/salesNav.css';

const DashboardPage = lazy(() => import('./dashboard/DashboardPage'));
const TodayPage = lazy(() => import('./TodayPage'));
const PropertiesPage = lazy(() => import('./PropertiesPage'));
const PeoplePage = lazy(() => import('./PeoplePage'));
const LeasingPage = lazy(() => import('./LeasingPage'));
const RentPage = lazy(() => import('./RentPage'));
const FinancePage = lazy(() => import('./FinancePage'));
const MaintenancePage = lazy(() => import('./MaintenancePage'));
const SettingsPage = lazy(() => import('./SettingsPage'));


/** Sections that draw their own standard page title (PageTop); the shared bar draws the others' (B2.4). */
const OWN_TITLE = new Set(['dashboard','properties','settings','people','leasing','rent','finance','maintenance','today']);

export default function PropertyWorkspace(){const scope=usePmAuthorityKey();return <PmRoom><TaskPageBoundary key={scope}><PropertyForAuthority/></TaskPageBoundary></PmRoom>;}
function PropertyForAuthority() {
  const { section } = useParams();
  const location = useLocation();
  const isAr = useIsAr();
  // Today and Settings open for anyone holding one of their cards' keys (coordinator, 6 Dec 2026); each card checks its own.
  const access: Record<string, boolean> = {
    dashboard: useCanAccessPage('pm_dashboard'), today: useTodayPlace(), properties: useCanAccessPage('pm_properties'), people: useCanAccessPage('pm_people'),
    leasing: useCanAccessPage('pm_leasing'), rent: useCanAccessPage('pm_rent'), finance: useCanAccessPage('pm_finance'),
    maintenance: useCanAccessPage('pm_maintenance'), settings: useSettingsPlace(),
  };
  // Change 7: the unit page's "lease this unit" link opens the short leasing-request form over the leasing section.
  // The address is read once and the parameter removed (replace), so Back returns to the unit page and a reload does
  // not reopen the form. Without the permission the parameter is dropped and Leasing shows with a note saying why.
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const fromUnitParam = params.get('pm-leasing-x-from_unit');
  // Its own key and, as the database requires, leasing management.
  const canFromUnitPage = useCanAccessPage('pm_lease_from_unit');
  const canManageLeasing = useHas('property', 'pm.leasing.manage');
  // The one-task lease creation (owner, 6 Dec 2026) takes over the unit's button for those who may create leases; the
  // leasing-request form stays for those who hold only the request key.
  const canCreateLease = useHas('property', 'pm.leasing.create_lease');
  const canFromUnit = canCreateLease || (canFromUnitPage && canManageLeasing);
  const [fromUnit, setFromUnit] = useState<string | null>(null);
  const [fromUnitDenied, setFromUnitDenied] = useState(false);
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  useEffect(() => {
    if (fromUnitParam === null || !me) return;
    if (canFromUnit) setFromUnit(fromUnitParam.trim()); else setFromUnitDenied(true);
    const next = new URLSearchParams(params);
    next.delete('pm-leasing-x-from_unit');
    setParams(next, { replace: true });
  }, [fromUnitParam, me, canFromUnit, params, setParams]);
  // An old address of a section that left the bar goes to its new home, keeping the open record and the return address.
  const visible = PM_SECTIONS.filter((s) => access[s.key]);
  const waiting = !me && (status === 'idle' || status === 'loading');
  // An old paper link goes to its record only when the person may open that record's place, so it waits for access.
  const moved = section && MOVED_SECTIONS.includes(section) && !(section === 'papers' && waiting) ? movedAddress(section, location.search, (place) => !!access[place]) : null;
  // The Dashboard comes first in the bar, but the workspace still opens on Today (coordinator, 8 Dec 2026): the landing
  // place is the first visible one after the Dashboard, and the Dashboard only when it is all the person may open.
  const landing = visible.find((s) => s.key !== 'dashboard')?.key ?? visible[0]?.key;
  const active = section && access[section] ? section : landing;
  if (moved) return <Navigate to={moved} replace state={location.state} />;
  if (!waiting && active && section !== active) return <Navigate to={`/property-management/${active}${placeTaskSearch(location.search)}`} replace state={location.state} />;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <WorkspaceFrame
      label={isAr ? 'أقسام إدارة الأملاك' : 'Property management sections'}
      tabs={visible.map((s) => ({ key: s.key, label: isAr ? s.ar : s.en, href: `/property-management/${s.key}`, icon: s.icon }))}
      active={active}
      title={active && OWN_TITLE.has(active) ? 'own' : 'shown'}
    >
    <div>
      <Suspense fallback={null}>
        {active === 'dashboard' && <DashboardPage />}
        {active === 'today' && <TodayPage />}
        {active === 'properties' && <PropertiesPage />}
        {active === 'people' && <PeoplePage />}
        {active === 'leasing' && (fromUnit !== null && canFromUnit ? (canCreateLease ? <CreateLeaseTask key={fromUnit} unit={fromUnit} onClose={() => setFromUnit(null)} onOpenLease={(id) => { setFromUnit(null); navigate(leaseHref(id)); }} /> : <VacantLeaseTask key={fromUnit} unit={fromUnit} onClose={() => setFromUnit(null)} />) : <>{fromUnitDenied && <p className="pm-standard__note" role="status">{isAr ? 'إنشاء عقد من وحدة شاغرة يحتاج صلاحية «إنشاء عقد مباشرة» أو «بدء طلب تأجير من وحدة شاغرة»، ويمنحها مسؤول مساحة العمل من إعدادات الأدوار.' : 'Creating a lease from a vacant unit needs the “Create a lease directly” or the “Start a leasing request from a vacant unit” permission, which a workspace administrator grants in Roles settings.'}</p>}<LeasingPage /></>)}
        {active === 'rent' && <RentPage />}
        {active === 'finance' && <FinancePage />}
        {active === 'maintenance' && <MaintenancePage />}
        {active === 'settings' && <SettingsPage />}
      </Suspense>
      <PlaceTasks waiting={waiting} />
      {!active && !waiting && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No property management sections are available for this account.'}</p>}
    </div>
    </WorkspaceFrame>
  </div>;
}
