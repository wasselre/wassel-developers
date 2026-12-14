import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import MyClientsPage from '@/pages/Sales/MyClientsPage';
import { useAppStore } from '@/stores/appStore';
import type { ScreenFixtureStatus, ScreenRole } from '@/dev/designStandardScreensFixture';
import { buildClientBoardFixture } from './clientBoardFixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './clientBoardScreenPreview.css';

if (!import.meta.env.DEV) throw new Error('Clients board preview is development-only.');

/*
 * The real Sales clients page (MyClientsPage) with its «لوحة» layout chosen, so the real ClientBoard renders on
 * sample data, for review without signing in. A phone gets the list, as the app does (L3.2).
 *   ?role=agent|manager                      who is looking (the manager sees everyone's clients and the owner)
 *   ?group=action|stage|project|rep|source|budget|age   the board's grouping (rep: managers only)
 *   ?status=loading|empty|failed|no-access   the page's other states (S1–S4)
 *   ?lang=en                                 English
 *   ?client-page=real                        a client opens the real client page (ClientDetailPage), for back (F5)
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const BASE = '/design-standard-clientboard-preview.html';
const params = new URLSearchParams(window.location.search);
const role: ScreenRole = params.get('role') === 'manager' ? 'manager' : 'agent';
const statuses: ScreenFixtureStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: ScreenFixtureStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
/** ?layout=list: the list layout instead of the board; ?frame=app: the room the app's side menu leaves (UI-SI-05). */
const layout = params.get('layout') === 'list' ? 'list' : 'board';
const appFrame = params.get('frame') === 'app';
const groups = ['action', 'stage', 'project', 'rep', 'source', 'budget', 'age'];
const group = groups.find((value) => value === params.get('group')) ?? 'action';
const realClientPage = params.get('client-page') === 'real';
const ClientDetailPage = React.lazy(() => import('@/pages/Clients/ClientDetailPage'));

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

// The page's own remembered choices (MyClientsPage LAYOUT_KEY, GROUPING_KEY): the board, grouped as asked.
try {
  window.localStorage.setItem('sales_clients_layout', layout);
  window.localStorage.setItem('sales_clients_board_grouping', group);
} catch {
  /* storage blocked: the page falls back to the list */
}

const fixture = buildClientBoardFixture({ role, status });
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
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
  // WhatsApp opens the app's chat composer; here it only records which client and number it was asked for.
  openChatComposer: (args: { phone?: string; clientRecordId?: string }) => {
    document.body.dataset.whatsappClient = args.clientRecordId ?? '';
    document.body.dataset.whatsappPhone = args.phone ?? '';
  },
} as never);

/**
 * Stands in for the client page, a follow-up and the financing calculator: the page opened, and back returns to
 * the board (F5). A follow-up shows the return address it was given (BW-7).
 */
function Destination({ kind }: { kind: 'client' | 'new' | 'followup' | 'financing' }) {
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const Back = backIcon(standardDirection(lang));
  const client = useAppStore((state) => {
    const clients = state.models.find((model) => model.name === 'clients');
    return clients ? state.records[clients.id]?.find((record) => record.id === id) : undefined;
  });
  const search = new URLSearchParams(window.location.search);
  const returnTo = search.get('returnTo');
  const title = kind === 'new' ? (isAr ? 'عميل جديد' : 'New client')
    : kind === 'followup' ? (isAr ? 'تسجيل نتيجة المتابعة' : 'Record the follow-up result')
      : kind === 'financing' ? (isAr ? 'حاسبة التمويل' : 'Financing calculator')
        : String(client?.data.client_name ?? (isAr ? 'عميل' : 'Client'));
  return (
    <section className="design-board__destination" aria-labelledby="destination-title">
      <h1 id="destination-title">{title}</h1>
      <p>{isAr ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      {returnTo && <p data-return-to={returnTo}>{isAr ? 'العودة بعد التسجيل إلى القائمة كما كانت.' : 'Returns to the list as it was after recording.'}</p>}
      {kind === 'financing' && <p data-financing-client={search.get('client') ?? ''}>{search.get('client')}</p>}
      <Button icon={<Back />} onClick={() => navigate(-1)}>{isAr ? 'رجوع إلى عملائي' : 'Back to My Clients'}</Button>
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
  return (
    <BrowserRouter basename={BASE}>
      <div className={`design-board design-board--${narrow ? 'phone' : 'computer'}${appFrame ? ' design-board--app' : ''}`} dir={standardDirection(lang)} lang={lang} data-role={role} data-status={status}>
        <p className="design-board__note">
          {lang === 'ar'
            ? `معاينة محلية · بيانات تجريبية · ${role === 'manager' ? 'مدير' : 'مستشار'} · لا اتصال بالشبكة`
            : `Local preview · sample data · ${role === 'manager' ? 'manager' : 'sales rep'} · no network`}
        </p>
        <main className="design-board__main">
          <Routes>
            <Route path="/" element={<MyClientsPage />} />
            <Route path="/model/clients/new" element={<Destination kind="new" />} />
            {realClientPage
              ? <Route path="/model/clients/:recordId" element={<React.Suspense fallback={null}><ClientDetailPage /></React.Suspense>} />
              : <Route path="/model/clients/:id" element={<Destination kind="client" />} />}
            <Route path="/model/followups/:id" element={<Destination kind="followup" />} />
            <Route path="/financing" element={<Destination kind="financing" />} />
            <Route path="*" element={<MyClientsPage />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><UndoProvider><Preview /></UndoProvider></React.StrictMode>);
