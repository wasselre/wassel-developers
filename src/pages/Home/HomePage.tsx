/**
 * The home page is the dashboards (owner, 2026-10-20): the greeting and quick
 * actions, then the dashboard tabs (لوحاتي، المبيعات، البث، التسويق، خدمة
 * العملاء) that used to live in Sales → «لوحة المؤشرات». The control room is
 * the first dashboard of the Sales tab («ملخص اليوم»). People who may not see
 * the dashboards (`sw_dashboard`) see the greeting and quick actions only.
 */
import { Navigate } from 'react-router-dom';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useSalesView } from '@/lib/access/fieldRep';
import SalesReportingDashboard from '@/pages/Sales/SalesReportingDashboard';
import SetupBanner from '@/pages/Setup/SetupBanner';
import { HomeGreeting } from './HomeOverview';

export default function HomePage() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const canDashboards = useCanAccessPage('sw_dashboard');
  // The simple Sales view opens on My Work (owner, 2026-10-19; docs/sales/field-rep-view.md).
  // Until the answer is known the home page shows as usual, so nobody waits for it.
  const { simple, known } = useSalesView();
  if (known && simple) return <Navigate to="/sales-workspace/work-queue" replace />;
  return <div className="space-y-2"><TaskPageBoundary>
    <HomeGreeting />
    <SetupBanner />
    {canDashboards ? <SalesReportingDashboard />
      : <p className="home-reports-note">{isAr ? 'لوحات المؤشرات لمن لديهم صلاحية عرض التقارير. اطلب من مدير النظام إضافتها.' : 'Dashboards are for people allowed to view reports. Ask an administrator to add it.'}</p>}
  </TaskPageBoundary></div>;
}
