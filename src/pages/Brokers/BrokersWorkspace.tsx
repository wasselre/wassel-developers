/**
 * The Brokers workspace «الوسطاء» (owner, 2026-11-17: "brokers management should be in its own workspace";
 * docs/sales/brokers-and-collections.md, docs/sales/broker-portal.md): one route, /brokers-workspace/:section, one
 * section bar, each section opened by its own Brokers permission (PAGE_GRANTS brokers_*), the database deciding the
 * rest. The screens are the broker screens that lived in Sales (src/pages/Sales/Brokers); Collections, the buyer's
 * instalments, stays in Sales with the deal.
 */
import { lazy, Suspense } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { BROKERS_BASE } from '@/lib/brokers/navigation';
import { BROKERS_SECTIONS } from './sections';
// The workspace look (headings, buttons, colours) is the Sales workspace's, as HR's is.
import '../Sales/sales.css';
import '../Sales/salesNav.css';

const BrokersPage = lazy(() => import('@/pages/Sales/Brokers/BrokersPage'));
const CommissionsPage = lazy(() => import('@/pages/Sales/Brokers/CommissionsPage'));

/** Sections that draw their own standard page title (PageTop); the bar draws the others' (B2.4). */
const OWN_TITLE = new Set(['commissions']);
/** Rules draws its own section heading «قواعد الوسطاء والعمولات»; the frame's title stays for screen readers only. */
const HIDDEN_TITLE = new Set(['rules']);

export default function BrokersWorkspace() {
  const { section } = useParams();
  const { state } = useLocation();
  const isAr = useAppStore((s) => s.language) === 'ar';
  const access: Record<string, boolean> = {
    directory: useCanAccessPage('brokers_directory'),
    registrations: useCanAccessPage('brokers_registrations'),
    requests: useCanAccessPage('brokers_requests'),
    portal: useCanAccessPage('brokers_portal'),
    commissions: useCanAccessPage('brokers_commissions'),
    rules: useCanAccessPage('brokers_rules'),
  };
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const visible = BROKERS_SECTIONS.filter((s) => access[s.id]);
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.id;
  // UI-BW-3: a link to a section this person may not open says so above the first one they may.
  const refused = !waiting && section && !access[section] ? BROKERS_SECTIONS.find((s) => s.id === section) : undefined;
  if (!waiting && active && section !== active) return <Navigate to={`${BROKERS_BASE}/${active}`} replace state={refused ? { refused: refused.id } : undefined} />;
  const open = BROKERS_SECTIONS.find((s) => s.id === active);
  const refusedId = (state as { refused?: string } | null)?.refused;
  const notice = refusedId && refusedId !== active ? BROKERS_SECTIONS.find((s) => s.id === refusedId) : undefined;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <WorkspaceFrame
      label={isAr ? 'أقسام الوسطاء' : 'Brokers sections'}
      tabs={visible.map((s) => ({ key: s.id, label: isAr ? s.label_ar : s.label_en, href: `${BROKERS_BASE}/${s.id}`, icon: s.icon }))}
      active={active}
      title={active && OWN_TITLE.has(active) ? 'own' : active && HIDDEN_TITLE.has(active) ? 'hidden' : 'shown'}
    >
      <div className="min-w-0">
        {notice && <div className="shell-view-notice" role="status"><p>{isAr ? `لا تملك صلاحية «${notice.label_ar}».` : `You do not have access to “${notice.label_en}”.`}</p></div>}
        <Suspense fallback={null}>
          {open?.view && <BrokersPage key={open.id} only={open.view} />}
          {active === 'commissions' && <CommissionsPage />}
        </Suspense>
        {!active && !waiting && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب في الوسطاء.' : 'No Brokers sections are available for this account.'}</p>}
      </div>
    </WorkspaceFrame>
  </div>;
}
