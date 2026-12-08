/**
 * The home page is the dashboards (owner, 2026-10-20): the greeting and quick
 * actions, then the dashboard tabs (لوحاتي، المبيعات، البث، التسويق، خدمة
 * العملاء) that used to live in Sales → «لوحة المؤشرات». The control room is
 * the first dashboard of the Sales tab («ملخص اليوم»). People who may not see
 * the dashboards (`sw_dashboard`) see the greeting and quick actions only, unless
 * they hold roles of their own in exactly one workspace: then the app opens on that
 * workspace (coordinator, 2026-12-08; src/lib/access/homeLanding.ts).
 */
import { Navigate } from 'react-router-dom';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useSalesView } from '@/lib/access/fieldRep';
import { useHomeLanding } from '@/lib/access/homeLanding';
import SalesReportingDashboard from '@/pages/Sales/SalesReportingDashboard';
import SetupBanner from '@/pages/Setup/SetupBanner';
import { HomeGreeting } from './HomeOverview';

export default function HomePage() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const canDashboards = useCanAccessPage('sw_dashboard');
  // The simple Sales view opens on My Work (owner, 2026-10-19; docs/sales/field-rep-view.md).
  // Until the answer is known the home page shows as usual, so nobody waits for it.
  const { simple, known } = useSalesView();
  const landing = useHomeLanding();
  if (known && simple) return <Navigate to="/sales-workspace/work-queue" replace />;
  if (landing.path) return <Navigate to={landing.path} replace />;
  if (landing.waiting) return <LoadingShapes variant="cards" label={isAr ? 'جارٍ فتح مساحة عملك' : 'Opening your workspace'} />;
  return <div className="space-y-2"><TaskPageBoundary>
    <HomeGreeting />
    <SetupBanner />
    {canDashboards ? <SalesReportingDashboard />
      : <p className="home-reports-note">{isAr ? 'لوحات المؤشرات لمن لديهم صلاحية عرض التقارير. اطلب من مدير النظام إضافتها.' : 'Dashboards are for people allowed to view reports. Ask an administrator to add it.'}</p>}
  </TaskPageBoundary></div>;
}
