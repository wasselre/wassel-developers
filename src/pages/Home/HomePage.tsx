/**
 * The home page is the dashboards (owner, 2026-10-20): the greeting and quick
 * actions, then the dashboard tabs (لوحاتي، المبيعات، البث، التسويق، خدمة
 * العملاء) that used to live in Sales → «لوحة المؤشرات». The control room is
 * the first dashboard of the Sales tab («ملخص اليوم»). People who may not see
 * the dashboards (`sw_dashboard`) see the greeting and quick actions only, unless
 * they hold roles of their own in exactly one workspace: then the app opens on that
 * workspace (coordinator, 2026-12-08; src/lib/access/homeLanding.ts).
 */
import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useIsPhone, useSalesView } from '@/lib/access/fieldRep';
import { useHomeLanding } from '@/lib/access/homeLanding';
import SalesReportingDashboard from '@/pages/Sales/SalesReportingDashboard';
import SetupBanner from '@/pages/Setup/SetupBanner';
import { HomeGreeting } from './HomeOverview';

/** The longest the home page waits for where to open before it shows itself (a slow or hung read). */
const LANDING_WAIT_MS = 5000;

/** True while `waiting` holds and the limit has not passed; once passed, false for this visit. */
function useWaitLimit(waiting: boolean, ms = LANDING_WAIT_MS): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!waiting || over) return;
    const timer = setTimeout(() => setOver(true), ms);
    return () => clearTimeout(timer);
  }, [waiting, over, ms]);
  return waiting && !over;
}

export default function HomePage() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const canDashboards = useCanAccessPage('sw_dashboard');
  // The simple Sales view opens on My Work (owner, 2026-10-19; docs/sales/field-rep-view.md).
  // On a phone, where it applies to everyone in Sales, the home page waits for the answer instead of
  // showing the dashboards and then leaving; on a computer it shows as usual (only field reps move).
  const { simple, known } = useSalesView();
  const phone = useIsPhone();
  const landing = useHomeLanding();
  const waiting = useWaitLimit((phone && !known) || landing.waiting);
  if (known && simple) return <Navigate to="/sales-workspace/work-queue" replace />;
  if (landing.path) return <Navigate to={landing.path} replace />;
  if (waiting) return <LoadingShapes variant="cards" label={isAr ? 'جارٍ فتح مساحة عملك' : 'Opening your workspace'} />;
  return <div className="space-y-2"><TaskPageBoundary>
    <HomeGreeting />
    <SetupBanner />
    {canDashboards ? <SalesReportingDashboard />
      : <p className="home-reports-note">{isAr ? 'لوحات المؤشرات لمن لديهم صلاحية عرض التقارير. اطلب من مدير النظام إضافتها.' : 'Dashboards are for people allowed to view reports. Ask an administrator to add it.'}</p>}
  </TaskPageBoundary></div>;
}
