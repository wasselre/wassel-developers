import {TaskPageBoundary} from '@/components/ui/standard/TaskPageHost';
/**
 * The Legal workspace (docs/legal.md): one section bar, each section opened by its own
 * permission (PAGE_GRANTS legal_*), the database deciding every row and action inside.
 */
import {useLegalAuthorityKey} from './designScope';
import { lazy, Suspense } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { Notice, useIsAr, useLegalLoad, useT } from './parts';
import { WorkspaceFrame } from '@/components/layout/WorkspaceFrame';
import { LEGAL_SECTIONS } from './sections';
// The workspace look (headings, buttons, colours) is the Sales workspace's, as Property
// management's is, loaded here so a person who opens Legal first gets it too.
import '../Sales/sales.css';
import '../Sales/salesNav.css';

const TodayPage = lazy(() => import('./TodayPage'));
const RequestsPage = lazy(() => import('./RequestsPage'));
const AgreementsPage = lazy(() => import('./AgreementsPage'));
const ReviewQueuePage = lazy(() => import('./ReviewQueuePage'));
const ObligationsPage = lazy(() => import('./ObligationsPage'));
const MattersPage = lazy(() => import('./MattersPage'));
const StandardTermsPage = lazy(() => import('./StandardTermsPage'));
const SettingsPage = lazy(() => import('./SettingsPage'));

/** Sections that draw their own standard page title (PageTop); the shared bar draws the others' (B2.4). */
const OWN_TITLE = new Set(['today','requests', 'review','settings','obligations','terms','matters','agreements']);

export default function LegalWorkspace(){const scope=useLegalAuthorityKey();return <TaskPageBoundary><LegalForAuthority key={scope}/></TaskPageBoundary>;}
function LegalForAuthority() {
  const { section } = useParams();
  const isAr = useIsAr();
  const t = useT();
  const access: Record<string, boolean> = {
    today: useCanAccessPage('legal_today'), requests: useCanAccessPage('legal_requests'), agreements: useCanAccessPage('legal_agreements'),
    review: useCanAccessPage('legal_review'), obligations: useCanAccessPage('legal_obligations'), matters: useCanAccessPage('legal_matters'),
    terms: useCanAccessPage('legal_terms'), settings: useCanAccessPage('legal_settings'),
  };
  const switches = useLegalLoad((api) => api.switches(), [section]);
  const legalOff = switches.data?.find((s) => s.kind === 'legal')?.enabled === false;
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const visible = LEGAL_SECTIONS.filter((s) => access[s.id]);
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.id;
  if (!waiting && active && section !== active) return <Navigate to={`/legal/${active}`} replace />;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <WorkspaceFrame
      label={isAr ? 'أقسام الشؤون القانونية' : 'Legal sections'}
      tabs={visible.map((s) => ({ key: s.id, label: isAr ? s.label_ar : s.label_en, href: `/legal/${s.id}`, icon: s.icon }))}
      active={active}
      title={active && OWN_TITLE.has(active) ? 'own' : 'shown'}
    >
    {/* Ruling 6: the app's own wording promises no legal privilege. 14 px meta text (B2.2, UI-SI-10). */}
    <p className="mb-2 text-sm leading-6 text-brand-earth">{t('ملفات الشؤون القانونية وملاحظاتها لا تظهر إلا لمن يحق له، ومالكو النظام يستطيعون فتح كل شيء في التطبيق؛ لا يضمن التطبيق سرية المراسلات القانونية.',
      'Legal\'s files and notes open only to the people they are for, and system owners can open everything in the app; the app does not guarantee legal privilege.')}</p>
    {legalOff && <div className="mt-2"><Notice tone="warn">{t('الشؤون القانونية متوقفة من إعداداتها، فلا يتغير فيها شيء الآن؛ ما يصلها من مساحات العمل الأخرى يُسجَّل بإثبات مؤرخ لدى الجهة المرسِلة.',
      'Legal is switched off in its settings, so nothing changes in it now; what other workspaces send it is settled by dated evidence on the sending side.')}</Notice></div>}
    <div className="mt-3">
      <Suspense fallback={null}>
        {active === 'today' && <TodayPage />}
        {active === 'requests' && <RequestsPage />}
        {active === 'agreements' && <AgreementsPage />}
        {active === 'review' && <ReviewQueuePage />}
        {active === 'obligations' && <ObligationsPage />}
        {active === 'matters' && <MattersPage />}
        {active === 'terms' && <StandardTermsPage />}
        {active === 'settings' && <SettingsPage />}
      </Suspense>
      {!active && !waiting && <p>{t('لا توجد أقسام متاحة لهذا الحساب.', 'No Legal sections are available for this account.')}</p>}
    </div>
    </WorkspaceFrame>
  </div>;
}
