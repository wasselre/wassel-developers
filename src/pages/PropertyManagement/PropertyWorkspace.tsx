/**
 * The Property management workspace (docs/property-management.md): one section bar, each
 * section opened by its own permission (PAGE_GRANTS pm_*), the database deciding the rest.
 */
import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { useIsAr } from './parts';
import { PM_SECTIONS, type PmSection } from './sections';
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


function SectionBar({ sections, active, onPick, isAr }: { sections: readonly PmSection[]; active: string | undefined; onPick: (k: string) => void; isAr: boolean }) {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return <div className="app-section-bar shrink-0" dir={isAr ? 'rtl' : 'ltr'}>
    <nav ref={navRef} aria-label={isAr ? 'أقسام إدارة الأملاك' : 'Property management sections'}>
      {sections.map((s) => <button type="button" key={s.key} aria-current={active === s.key ? 'page' : undefined} className={active === s.key ? 'active' : ''} onClick={() => onPick(s.key)}>
        <s.icon size={17} aria-hidden="true" /><span>{isAr ? s.ar : s.en}</span>
      </button>)}
    </nav>
  </div>;
}

export default function PropertyWorkspace() {
  const { section } = useParams();
  const navigate = useNavigate();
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
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.key;
  if (!waiting && active && section !== active) return <Navigate to={`/property-management/${active}`} replace />;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="app-sales-head shrink-0"><div className="app-sales-brand"><img src="/brand/wassel-symbol-earth.svg" alt="" /><div>
      <p className="app-eyebrow">{isAr ? 'وصل' : 'WASSEL'}</p><h1>{isAr ? 'إدارة الأملاك' : 'Property management'}</h1></div></div></div>
    <SectionBar sections={visible} active={active} isAr={isAr} onPick={(k) => navigate(`/property-management/${k}`)} />
    <div className="mt-3">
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
        {active === 'imports' && <ImportPage />}
        {active === 'settings' && <SettingsPage />}
      </Suspense>
      {!active && !waiting && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب.' : 'No property management sections are available for this account.'}</p>}
    </div>
  </div>;
}
