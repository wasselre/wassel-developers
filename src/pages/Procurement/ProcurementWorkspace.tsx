/**
 * The Procurement workspace (docs/procurement.md): one section bar, each section opened by its
 * own page in PAGE_GRANTS (procurement_*), the database deciding the rest.
 */
import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { useIsAr } from './parts';
import { PROCUREMENT_SECTIONS, type ProcurementSection } from './sections';
// The workspace look (headings, buttons, colours) is the Sales workspace's, loaded here so a
// person who opens Procurement first gets it too.
import '../Sales/sales.css';
import '../Sales/salesNav.css';

const TodayPage = lazy(() => import('./TodayPage'));
const RequestsPage = lazy(() => import('./RequestsPage'));
const PackagesPage = lazy(() => import('./PackagesPage'));
const OrdersPage = lazy(() => import('./OrdersPage'));
const SuppliersPage = lazy(() => import('./SuppliersPage'));
const ApprovalsPage = lazy(() => import('./ApprovalsPage'));
const SettingsPage = lazy(() => import('./SettingsPage'));

function SectionBar({ sections, active, onPick, isAr }: { sections: ProcurementSection[]; active: string | undefined; onPick: (k: string) => void; isAr: boolean }) {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return <div className="app-section-bar shrink-0" dir={isAr ? 'rtl' : 'ltr'}>
    <nav ref={navRef} aria-label={isAr ? 'أقسام المشتريات' : 'Procurement sections'}>
      {sections.map((s) => <button type="button" key={s.id} aria-current={active === s.id ? 'page' : undefined} className={active === s.id ? 'active' : ''} onClick={() => onPick(s.id)}>
        <s.icon size={17} aria-hidden="true" /><span>{isAr ? s.label_ar : s.label_en}</span>
      </button>)}
    </nav>
  </div>;
}

export default function ProcurementWorkspace() {
  const { section } = useParams();
  const navigate = useNavigate();
  const isAr = useIsAr();
  const access: Record<string, boolean> = {
    today: useCanAccessPage('procurement_today'), requests: useCanAccessPage('procurement_requests'),
    packages: useCanAccessPage('procurement_packages'), orders: useCanAccessPage('procurement_orders'),
    suppliers: useCanAccessPage('procurement_suppliers'), approvals: useCanAccessPage('procurement_approvals'),
    settings: useCanAccessPage('procurement_settings'),
  };
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const visible = PROCUREMENT_SECTIONS.filter((s) => access[s.id]);
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.id;
  if (!waiting && active && section !== active) return <Navigate to={`/procurement/${active}`} replace />;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="app-sales-head shrink-0"><div className="app-sales-brand"><img src="/brand/wassel-symbol-earth.svg" alt="" /><div>
      <p className="app-eyebrow">{isAr ? 'وصل' : 'WASSEL'}</p><h1>{isAr ? 'المشتريات' : 'Procurement'}</h1></div></div></div>
    <SectionBar sections={visible} active={active} isAr={isAr} onPick={(k) => navigate(`/procurement/${k}`)} />
    <div className="mt-3">
      <Suspense fallback={null}>
        {active === 'today' && <TodayPage />}
        {active === 'requests' && <RequestsPage />}
        {active === 'packages' && <PackagesPage />}
        {active === 'orders' && <OrdersPage />}
        {active === 'suppliers' && <SuppliersPage />}
        {active === 'approvals' && <ApprovalsPage />}
        {active === 'settings' && <SettingsPage />}
      </Suspense>
      {!active && !waiting && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب في المشتريات.' : 'No Procurement sections are available for this account.'}</p>}
    </div>
  </div>;
}
