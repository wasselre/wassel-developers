import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
/**
 * The Finance workspace (docs/finance.md): one section bar, each section opened by its own page in
 * PAGE_GRANTS (finance_*), the database deciding the rest. Separate from Property Management's own
 * Finance tab, which keeps owners' and tenants' money.
 */
import { lazy, Suspense } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { BookUser, CalendarCheck, FileSpreadsheet, Landmark, ReceiptText, Settings2, Wallet, type LucideIcon } from 'lucide-react';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { FINANCE_SECTIONS } from './sections';
import { useIsAr } from './parts';
// The workspace look (headings, buttons, colours) is the Sales workspace's, as Property Management's is.
import '../Sales/sales.css';
import '../Sales/salesNav.css';

const TodayPage = lazy(() => import('./TodayPage'));
const CostsPage = lazy(() => import('./CostsPage'));
const BillsPage = lazy(() => import('./BillsPage'));
const PaymentsPage = lazy(() => import('./PaymentsPage'));
const ExportsPage = lazy(() => import('./ExportsPage'));
const PayeesPage = lazy(() => import('./PayeesPage'));
const ControlsPage = lazy(() => import('./ControlsPage'));

/** Sections that draw their own standard page title (PageTop); the shared bar draws the others' (B2.4). */
const OWN_TITLE = new Set(['bills', 'payments', 'today', 'costs', 'exports', 'payees']);

const ICONS: Record<string, LucideIcon> = {
  today: CalendarCheck, costs: Landmark, bills: ReceiptText, payments: Wallet, exports: FileSpreadsheet, payees: BookUser, controls: Settings2,
};

export default function FinanceWorkspace() {
  const { section } = useParams();
  const isAr = useIsAr();
  const access: Record<string, boolean> = {
    today: useCanAccessPage('finance_today'), costs: useCanAccessPage('finance_costs'), bills: useCanAccessPage('finance_bills'),
    payments: useCanAccessPage('finance_payments'), exports: useCanAccessPage('finance_exports'), payees: useCanAccessPage('finance_payees'),
    controls: useCanAccessPage('finance_controls'),
  };
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const visible = FINANCE_SECTIONS.filter((s) => access[s.id]);
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.id;
  if (!waiting && active && section !== active) return <Navigate to={`/finance/${active}`} replace />;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <TaskPageBoundary><WorkspaceFrame
      label={isAr ? 'أقسام المالية' : 'Finance sections'}
      tabs={visible.map((s) => ({ key: s.id, label: isAr ? s.label_ar : s.label_en, href: `/finance/${s.id}`, icon: ICONS[s.id] ?? Landmark }))}
      active={active}
      title={active && OWN_TITLE.has(active) ? 'own' : 'shown'}
    >
    <div>
      <Suspense fallback={null}>
        {active === 'today' && <TodayPage />}
        {active === 'costs' && <CostsPage />}
        {active === 'bills' && <BillsPage />}
        {active === 'payments' && <PaymentsPage />}
        {active === 'exports' && <ExportsPage />}
        {active === 'payees' && <PayeesPage />}
        {active === 'controls' && <ControlsPage />}
      </Suspense>
      {!active && !waiting && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب في المالية.' : 'No Finance sections are available for this account.'}</p>}
    </div>
    </WorkspaceFrame></TaskPageBoundary>
  </div>;
}
