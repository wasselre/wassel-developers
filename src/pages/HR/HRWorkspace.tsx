/**
 * The HR workspace (docs/hr.md): one route, /hr/:section, one section bar, each section opened by
 * its own permission (PAGE_GRANTS hr_*), the database deciding the rest. My HR is what an employee
 * with a sign-in sees; Access requests is for Team & Access (Technical's users.invite).
 */
import { lazy, Suspense } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { useIsAr } from './parts';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { HR_SECTIONS } from './sections';
// The workspace look (headings, buttons, colours) is the Sales workspace's.
import '../Sales/sales.css';
import '../Sales/salesNav.css';

const TodayPage = lazy(() => import('./TodayPage'));
const PeoplePage = lazy(() => import('./PeoplePage'));
const JobsPage = lazy(() => import('./JobsPage'));
const MyHrPage = lazy(() => import('./MyHrPage'));
const AvailabilityPage = lazy(() => import('./AvailabilityPage'));
const TimeLeavePage = lazy(() => import('./TimeLeavePage'));
const PayPage = lazy(() => import('./PayPage'));
const AccessPage = lazy(() => import('./AccessPage'));
const SettingsPage = lazy(() => import('./SettingsPage'));

/** Sections that draw their own standard page title (PageTop); the shared bar draws the others' (B2.4). */
const OWN_TITLE = new Set(['my', 'people', 'jobs', 'availability', 'time-leave', 'today', 'access', 'pay', 'settings']);

export default function HRWorkspace() {
  const { section } = useParams();
  const navigate = useNavigate();
  const isAr = useIsAr();
  const access: Record<string, boolean> = {
    today: useCanAccessPage('hr_today'), people: useCanAccessPage('hr_people'), jobs: useCanAccessPage('hr_jobs'), my: useCanAccessPage('hr_my'),
    availability: useCanAccessPage('hr_availability'), 'time-leave': useCanAccessPage('hr_time_leave'), pay: useCanAccessPage('hr_pay'),
    access: useCanAccessPage('hr_access_requests'), settings: useCanAccessPage('hr_settings'),
  };
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const visible = HR_SECTIONS.filter((s) => access[s.id]);
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.id;
  if (!waiting && active && section !== active) return <Navigate to={`/hr/${active}`} replace />;

  return <TaskPageBoundary><div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <WorkspaceFrame
      label={isAr ? 'أقسام الموارد البشرية' : 'HR sections'}
      tabs={visible.map((s) => ({ key: s.id, label: isAr ? s.label_ar : s.label_en, href: `/hr/${s.id}`, icon: s.icon }))}
      active={active}
      title={active && OWN_TITLE.has(active) ? 'own' : 'shown'}
    >
    <div className="min-w-0">
      <Suspense fallback={null}>
        {active === 'today' && <TodayPage onOpen={(k) => navigate(`/hr/${k}`)} />}
        {active === 'people' && <PeoplePage />}
        {active === 'jobs' && <JobsPage />}
        {active === 'my' && <MyHrPage />}
        {active === 'availability' && <AvailabilityPage />}
        {active === 'time-leave' && <TimeLeavePage />}
        {active === 'pay' && <PayPage />}
        {active === 'access' && <AccessPage />}
        {active === 'settings' && <SettingsPage />}
      </Suspense>
      {!active && !waiting && <p>{isAr ? 'لا توجد أقسام متاحة لهذا الحساب في الموارد البشرية.' : 'No HR sections are available for this account.'}</p>}
    </div>
    </WorkspaceFrame>
  </div></TaskPageBoundary>;
}
