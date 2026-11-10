/**
 * The HR workspace (docs/hr.md): one route, /hr/:section, one section bar, each section opened by
 * its own permission (PAGE_GRANTS hr_*), the database deciding the rest. My HR is what an employee
 * with a sign-in sees; Access requests is for Team & Access (Technical's users.invite).
 */
import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { useIsAr } from './parts';
import { HR_SECTIONS, type HrSection } from './sections';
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

function SectionBar({ sections, active, onPick, isAr }: { sections: readonly HrSection[]; active: string | undefined; onPick: (k: string) => void; isAr: boolean }) {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return <div className="app-section-bar shrink-0" dir={isAr ? 'rtl' : 'ltr'}>
    <nav ref={navRef} aria-label={isAr ? 'أقسام الموارد البشرية' : 'HR sections'}>
      {sections.map((s) => <button type="button" key={s.id} aria-current={active === s.id ? 'page' : undefined} className={active === s.id ? 'active' : ''} onClick={() => onPick(s.id)}>
        <s.icon size={17} aria-hidden="true" /><span>{isAr ? s.label_ar : s.label_en}</span>
      </button>)}
    </nav>
  </div>;
}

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

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="app-sales-head shrink-0"><div className="app-sales-brand"><img src="/brand/wassel-symbol-earth.svg" alt="" /><div>
      <p className="app-eyebrow">{isAr ? 'وصل' : 'WASSEL'}</p><h1>{isAr ? 'الموارد البشرية' : 'HR'}</h1></div></div></div>
    <SectionBar sections={visible} active={active} isAr={isAr} onPick={(k) => navigate(`/hr/${k}`)} />
    <div className="mt-3 min-w-0">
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
  </div>;
}
