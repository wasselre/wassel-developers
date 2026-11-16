/**
 * The Procurement workspace (docs/procurement.md): the shared section bar (WorkspaceFrame), each section opened by its
 * own page in PAGE_GRANTS (procurement_*), the database deciding the rest. One h1 per section (B2.4): a section on
 * the standard draws its own (PageTop), the frame draws the others'; the shell's breadcrumb names the open section (F2).
 */
import { lazy, Suspense } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { useProcWords } from './standardParts';
import { PROCUREMENT_SECTIONS } from './sections';
// The workspace wrapper (its spacing on a computer and a phone) is the Sales look's, as HR's, Finance's, Legal's and
// Property management's are, so Procurement sits in the same place under the same bar.
import '../Sales/sales.css';
import '../Sales/salesNav.css';

const TodayPage = lazy(() => import('./TodayPage'));
const RequestsPage = lazy(() => import('./RequestsPage'));
const PackagesPage = lazy(() => import('./PackagesPage'));
const OrdersPage = lazy(() => import('./OrdersPage'));
const SuppliersPage = lazy(() => import('./SuppliersPage'));
const ApprovalsPage = lazy(() => import('./ApprovalsPage'));
const SettingsPage = lazy(() => import('./SettingsPage'));

/** Sections that draw their own standard page title (PageTop); the shared bar draws the others' (B2.4). */
const OWN_TITLE = new Set(['today', 'requests', 'packages', 'orders', 'suppliers', 'approvals', 'settings']);

export default function ProcurementWorkspace() {
  const { section } = useParams();
  const { t, dir } = useProcWords();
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

  return <div className="app-sales app-sales-workspace proc-workspace" dir={dir}>
    <WorkspaceFrame
      label={t('أقسام المشتريات', 'Procurement sections')}
      tabs={visible.map((s) => ({ key: s.id, label: t(s.label_ar, s.label_en), href: `/procurement/${s.id}`, icon: s.icon }))}
      active={active}
      title={active && OWN_TITLE.has(active) ? 'own' : 'shown'}
    >
    <div className="min-w-0">
      <Suspense fallback={null}>
        {active === 'today' && <TodayPage />}
        {active === 'requests' && <RequestsPage />}
        {active === 'packages' && <PackagesPage />}
        {active === 'orders' && <OrdersPage />}
        {active === 'suppliers' && <SuppliersPage />}
        {active === 'approvals' && <ApprovalsPage />}
        {active === 'settings' && <SettingsPage />}
      </Suspense>
      {!active && !waiting && <p className="proc-std-quiet">{t('لا توجد أقسام متاحة لهذا الحساب في المشتريات.', 'No Procurement sections are available for this account.')}</p>}
    </div>
    </WorkspaceFrame>
  </div>;
}
