import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installSalesPreviewRpc } from '@/lib/appSales/client';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { installCallTapPreviewRpc } from '@/lib/levelZero/callTap';
import { installDutyPreviewRpc } from '@/lib/levelZero/duties';
import { installLevelZeroPreviewRpc } from '@/lib/levelZero/report';
import { installResponsePreviewRpc } from '@/lib/levelZero/responses';
import AppMyWork from '@/pages/Sales/AppMyWork';
import { useAppStore } from '@/stores/appStore';
import { buildWorkFixture, type WorkFixtureStatus, type WorkRole } from './myWorkFixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './myWorkPreview.css';

if (!import.meta.env.DEV) throw new Error('My Work design preview is development-only.');

/*
 * The real My Work (AppMyWork) on sample data, for review without signing in.
 *   ?role=agent|manager                      who is looking (the manager has the team switch)
 *   ?mode=simple                             the field rep's simple view (no team switch, no «عميل جديد»)
 *   ?status=loading|empty|failed|no-access   the five states (S1–S4), set up through the store the screen reads
 *   ?lang=en                                 English
 *   ?fail=save|board                         a refused save in the message sheets, or a waiting-messages load failure
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused, and every
 * backend call the screen makes is answered by the sample data below.
 */
const BASE = '/design-standard-mywork-preview.html';
const params = new URLSearchParams(window.location.search);
const role: WorkRole = params.get('role') === 'manager' ? 'manager' : 'agent';
const simple = params.get('mode') === 'simple';
const statuses: WorkFixtureStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: WorkFixtureStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const fail = params.get('fail');

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const fixture = buildWorkFixture({ role, status });
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
installSalesPreviewRpc(async (name) => {
  if (name === 'app_sales_policy_read') return fixture.policy;
  throw new Error(`The design preview has no ${name}.`);
});
installDutyPreviewRpc(async (name) => {
  if (name === 'app_my_duty') return fixture.duty;
  throw new Error(`The design preview has no ${name}.`);
});
let reviews = fixture.reviews;
installLevelZeroPreviewRpc(async (name, args) => {
  if (name === 'app_quality_my_reviews') return reviews;
  if (name === 'app_quality_review_acknowledge') {
    reviews = reviews.map((review) => (review.id === args.p_review ? { ...review, status: 'acknowledged' as const } : review));
    return reviews.find((review) => review.id === args.p_review);
  }
  throw new Error(`The design preview has no ${name}.`);
});
let board = fixture.board;
installResponsePreviewRpc(async (name, args) => {
  if (name === 'app_response_board') {
    if (fail === 'board') throw new Error('The sample board is switched off.');
    return board;
  }
  if ((name === 'app_obligation_no_reply_needed' || name === 'app_obligation_promise') && fail === 'save') {
    // As when a colleague closed the message meanwhile: the save is refused and the message leaves the board.
    board = { ...board, obligations: board.obligations.filter((o) => o.id !== args.p_id) };
    throw new Error('This message was already answered.');
  }
  if (name === 'app_obligation_no_reply_needed' || name === 'app_obligation_promise') {
    board = { ...board, obligations: board.obligations.filter((o) => o.id !== args.p_id) };
    return null;
  }
  throw new Error(`The design preview has no ${name}.`);
});
// The call tap is recorded and the dialler is not opened: the preview stays on the page.
installCallTapPreviewRpc(async () => ({ logged: true, call_started_at: new Date().toISOString(), taps: 1 }));
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
useAppStore.setState({
  initialized: fixture.initialized,
  models: fixture.models,
  records: fixture.records,
  users: fixture.users,
  profiles: fixture.profiles,
  currentUserId: fixture.currentUserId,
  previewProfileId: null,
  language,
  saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'The design preview saves nothing.' }),
  openChatComposer: () => undefined,
} as never);

/** Stands in for a follow-up, a client, an appointment and the new-client form; back returns to My Work (F5). */
function Destination({ kind }: { kind: 'followup' | 'client' | 'appointment' | 'new' }) {
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const Back = backIcon(standardDirection(lang));
  const returnTo = new URLSearchParams(window.location.search).get('returnTo');
  const title = kind === 'new' ? (isAr ? 'عميل جديد' : 'New client')
    : kind === 'followup' ? (isAr ? 'تسجيل نتيجة المتابعة' : 'Record the follow-up result')
      : kind === 'appointment' ? (isAr ? 'الموعد' : 'Appointment')
        : (isAr ? 'العميل' : 'Client');
  return (
    <section className="design-mywork__destination" aria-labelledby="destination-title" data-record={id}>
      <h1 id="destination-title">{title}</h1>
      <p>{isAr ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      {returnTo && <p data-return-to={returnTo}>{isAr ? 'العودة بعد التسجيل إلى عملي كما كان.' : 'Returns to My Work as it was after recording.'}</p>}
      <Button icon={<Back />} onClick={() => navigate(-1)}>{isAr ? 'رجوع إلى عملي' : 'Back to My Work'}</Button>
    </section>
  );
}

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  const screen = <AppMyWork simple={simple} />;
  return (
    <BrowserRouter basename={BASE}>
      <div className={`design-mywork design-mywork--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-role={role} data-status={status}>
        <p className="design-mywork__note">
          {lang === 'ar'
            ? `معاينة محلية · بيانات تجريبية · ${role === 'manager' ? 'مدير' : 'مستشار'}${simple ? ' · العرض المبسط' : ''} · لا اتصال بالشبكة`
            : `Local preview · sample data · ${role === 'manager' ? 'manager' : 'sales rep'}${simple ? ' · simple view' : ''} · no network`}
        </p>
        <main className="design-mywork__main">
          <Routes>
            <Route path="/" element={screen} />
            <Route path="/model/followups/:id" element={<Destination kind="followup" />} />
            <Route path="/model/clients/new" element={<Destination kind="new" />} />
            <Route path="/model/clients/:id" element={<Destination kind="client" />} />
            <Route path="/model/appointments/:id" element={<Destination kind="appointment" />} />
            <Route path="*" element={screen} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
