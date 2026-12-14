import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SEED_MODELS } from '@/data/seedModels';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { installSalesPreviewRpc } from '@/lib/appSales/client';
import { DealsApiContext, type DealsApi } from '@/lib/deals/deals';
import { buildBrokersFixture } from '../brokers/fixture';
import { installBoardPreviewRpc } from '@/lib/salesBoard/client';
import ManagerBoard from '@/pages/Sales/board/ManagerBoard';
import { PreviewMenuFrame } from '@/dev/PreviewMenuFrame';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import { buildBoardFixture, type BoardRole, type BoardStatus } from './fixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The manager board preview is development-only.');

/*
 * The real Sales manager board (ManagerBoard and its zones) on sample data, for review without signing in.
 *   ?role=agent|manager                      who is looking (the manager sees everyone, rulings, tools and settings)
 *   ?status=loading|empty|failed|no-access   the five states, through the board's own preview seams
 *   ?lang=en                                 English
 *   ?menu=open|closed                        beside the app's real side menu
 *   ?many=1                                  349 items that need the manager, for the groups' «عرض المزيد»
 *   ?technical=1                             the manager also looks after the connections
 *   ?view=performance|deals|alarms&deal=     the board's own view and deal link
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const BASE = '/design-standard-managerboard-preview.html';
const params = new URLSearchParams(window.location.search);
const role: BoardRole = params.get('role') === 'agent' ? 'agent' : 'manager';
const statuses: BoardStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: BoardStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
/** ?frame=app: the room the app's side menu and workspace margins leave at this width (UI-SI-06). */
const appFrame = params.get('frame') === 'app';

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const fixture = buildBoardFixture({ role, status, many: params.get('many') === '1', technical: params.get('technical') === '1' });
const wait = <T,>(answer: () => T): Promise<T> => (status === 'loading'
  ? new Promise<T>(() => undefined)
  : status === 'failed'
    ? Promise.reject(new Error(language === 'ar' ? 'لا يوجد اتصال' : 'no connection'))
    : new Promise<T>((resolve) => { window.setTimeout(() => resolve(answer()), 60); }));
installBoardPreviewRpc((name, args) => wait(() => fixture.boardRpc(name, args)));
installSalesPreviewRpc((name) => wait(() => fixture.salesRpc(name)));
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });

const models = structuredClone(SEED_MODELS);
const followups = models.find((m) => m.name === 'followups');
const records: Record<string, AppRecord[]> = Object.fromEntries(models.map((m) => [m.id, []]));
if (followups) {
  records[followups.id] = ['f1', 'f2', 'f3'].map((id, i) => ({
    id, model_id: followups.id, version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    data: { client_name: `عميل نموذج ${20 + i}`, followup_status: 'open', scheduled_datetime: new Date(Date.now() + (i + 1) * 3_600_000).toISOString() },
  }) as AppRecord);
}
useAppStore.setState({
  initialized: true, models, records, users: fixture.users, profiles: fixture.profiles, currentUserId: fixture.currentUserId, previewProfileId: null, language,
  saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'The design preview saves nothing.' }),
} as never);

// The Deals tab lists the brokers preview's sample deals, in the board's own role and state (UI-DL-4), so its stages, counts and filter row are seen in the board.
const dealsApi: DealsApi = buildBrokersFixture({ role, status, fail: '', many: false }).dealsApi;

/** Stands in for the task and client pages a board item opens; back returns to the board as it was (F5). */
function Destination({ kind }: { kind: 'client' | 'followup' }) {
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const Back = backIcon(standardDirection(lang));
  const title = kind === 'followup' ? (isAr ? `المهمة ${id}` : `Task ${id}`) : (isAr ? `العميل ${id}` : `Client ${id}`);
  return (
    <section className="board-preview__destination" aria-labelledby="destination-title">
      <h1 id="destination-title" data-kind={kind} data-id={id}>{title}</h1>
      <p>{isAr ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      <Button icon={<Back />} onClick={() => navigate(-1)}>{isAr ? 'رجوع إلى لوحة المدير' : 'Back to the manager board'}</Button>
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
      <DealsApiContext.Provider value={dealsApi}>
        <div className={`board-preview board-preview--${narrow ? 'phone' : 'computer'}${appFrame ? ' board-preview--app' : ''}`} dir={standardDirection(lang)} lang={lang} data-role={role} data-status={status}>
          <p className="board-preview__note">
            {lang === 'ar'
              ? `معاينة محلية · بيانات نموذجية · ${role === 'manager' ? 'مدير' : 'موظف مبيعات'} · لا اتصال بالشبكة`
              : `Local preview · sample data · ${role === 'manager' ? 'manager' : 'salesperson'} · no network`}
          </p>
          <PreviewMenuFrame className="board-preview__main" workspace>
            <Routes>
              <Route path="/model/clients/:id" element={<Destination kind="client" />} />
              <Route path="/model/followups/:id" element={<Destination kind="followup" />} />
              <Route path="*" element={<ManagerBoard />} />
            </Routes>
          </PreviewMenuFrame>
        </div>
      </DealsApiContext.Provider>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
