/**
 * The Legal workspace (docs/legal.md): one section bar, each section opened by its own
 * permission (PAGE_GRANTS legal_*), the database deciding every row and action inside.
 */
import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { Notice, useIsAr, useLegalLoad, useT } from './parts';
import { LEGAL_SECTIONS, type LegalSection } from './sections';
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

function SectionBar({ sections, active, onPick, isAr }: { sections: readonly LegalSection[]; active: string | undefined; onPick: (k: string) => void; isAr: boolean }) {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return <div className="app-section-bar shrink-0" dir={isAr ? 'rtl' : 'ltr'}>
    <nav ref={navRef} aria-label={isAr ? 'أقسام الشؤون القانونية' : 'Legal sections'}>
      {sections.map((s) => <button type="button" key={s.id} aria-current={active === s.id ? 'page' : undefined} className={active === s.id ? 'active' : ''} onClick={() => onPick(s.id)}>
        <s.icon size={17} aria-hidden="true" /><span>{isAr ? s.label_ar : s.label_en}</span>
      </button>)}
    </nav>
  </div>;
}

export default function LegalWorkspace() {
  const { section } = useParams();
  const navigate = useNavigate();
  const isAr = useIsAr();
  const t = useT();
  const access: Record<string, boolean> = {
    today: useCanAccessPage('legal_today'), requests: useCanAccessPage('legal_requests'), agreements: useCanAccessPage('legal_agreements'),
    review: useCanAccessPage('legal_review'), obligations: useCanAccessPage('legal_obligations'), matters: useCanAccessPage('legal_matters'),
    terms: useCanAccessPage('legal_terms'), settings: useCanAccessPage('legal_settings'),
  };
  const switches = useLegalLoad((api) => api.switches(), []);
  const legalOff = switches.data?.find((s) => s.kind === 'legal')?.enabled === false;
  const me = useAccessStore((s) => s.me);
  const status = useAccessStore((s) => s.status);
  const visible = LEGAL_SECTIONS.filter((s) => access[s.id]);
  const waiting = !me && (status === 'idle' || status === 'loading');
  const active = section && access[section] ? section : visible[0]?.id;
  if (!waiting && active && section !== active) return <Navigate to={`/legal/${active}`} replace />;

  return <div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="app-sales-head shrink-0"><div className="app-sales-brand"><img src="/brand/wassel-symbol-earth.svg" alt="" /><div>
      <p className="app-eyebrow">{isAr ? 'وصل' : 'WASSEL'}</p><h1>{t('الشؤون القانونية', 'Legal')}</h1></div></div></div>
    <SectionBar sections={visible} active={active} isAr={isAr} onPick={(k) => navigate(`/legal/${k}`)} />
    {/* Ruling 6: the app's own wording promises no legal privilege. */}
    <p className="mt-2 text-[11px] text-charcoal/60">{t('ملفات الشؤون القانونية وملاحظاتها لا تظهر إلا لمن يحق له، ومالكو النظام يستطيعون فتح كل شيء في التطبيق؛ لا يضمن التطبيق سرية المراسلات القانونية.',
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
  </div>;
}
