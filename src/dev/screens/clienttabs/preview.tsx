import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import ToastContainer from '@/components/ui/Toast';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { setPreviewService } from '@/lib/services';
import ClientDetailPage from '@/pages/Clients/ClientDetailPage';
import FilesAiReviewPage from '@/pages/Files/FilesAiReviewPage';
import { buildAiReviewApi } from './aiReviewSample';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import type { ClientPageStatus } from '../clientpage/fixture';
import { aiActivitySample, buildClientTabsFixture, CLIENT_LATE_CALL, CLIENT_NO_NEXT, portalSample } from './fixture';
import '@/index.css';
import i18n from '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import '../clientpage/preview.css';

if (!import.meta.env.DEV) throw new Error('The client tabs preview is development-only.');

/*
 * The real client page (ClientDetailPage) opened on its other tabs, on sample data, for review without signing in.
 *   ?tab=profile|activity|linked|options|preferences|portals|ai|calls   which tab (and section) opens; default profile
 *   ?client=new                 a new client: no options, no preferences
 *   ?access=view                may view but not edit the client
 *   ?save=fail                  every save is refused, to show the refusal wording
 *   ?portals=refused|offline    the portal registrations read is refused by the server, or the network fails
 *   ?status=loading|empty|failed|no-access   the client page's own states
 *   ?screen=ai-review           the Files «AI review» page (FilesAiReviewPage) on sample files;
 *                               with ?review=refused|offline its queue read fails; ?access=view has no files.ai_review
 *   ?lang=en                    English
 * Nothing here reaches Supabase or any network: the two /api reads this page makes are answered here, in memory, and
 * every other request outside this page's own files is refused.
 */
const BASE = '/design-standard-clienttabs-preview.html';
const params = new URLSearchParams(window.location.search);
const statuses: ClientPageStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: ClientPageStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const saveFails = params.get('save') === 'fail';
const portalsMode = params.get('portals');
const refused = { status: 'conflict', kind: 'hard_stop', message: 'The preview refused this save.' } as const;
const startClient = params.get('client') === 'new' ? CLIENT_NO_NEXT : CLIENT_LATE_CALL;
const startTab = params.get('tab') ?? 'profile';

void i18n.changeLanguage(language);
setPreviewService('/api/portal-registration', true);
setPreviewService('/api/chat-ai-activity', true);

/** What the page asked for, so the rendered check can see each action. */
const asked: { saves: unknown[]; deletes: string[]; portal: unknown[] } = { saves: [], deletes: [], portal: [] };
let portals = portalSample();

const json = (body: unknown, statusCode = 200) => Promise.resolve(new Response(JSON.stringify(body), { status: statusCode, headers: { 'Content-Type': 'application/json' } }));
const blocked = () => Promise.reject(new Error('The client tabs preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin === window.location.origin && url.pathname === '/api/portal-registration') {
    if (portalsMode === 'offline') return Promise.reject(new TypeError('Failed to fetch'));
    if (portalsMode === 'refused') return json({ error: 'not_allowed: sample refusal' }, 403);
    if (!init?.method || init.method === 'GET') return json(portals);
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
    asked.portal.push(body);
    if (saveFails) return json({ error: 'stale_version: sample refusal' }, 409);
    if (body.action === 'registration_update') {
      portals = { ...portals, registrations: portals.registrations.map((r) => (r.id === body.registration_id ? { ...r, our_status: body.our_status as typeof r.our_status, portal_status: String(body.portal_status ?? '') || null, portal_ref: String(body.portal_ref ?? '') || null, notes: String(body.notes ?? '') || null } : r)) };
    }
    return json({ ok: true, job_id: 'sample' });
  }
  if (url.origin === window.location.origin && url.pathname === '/api/chat-ai-activity') return json(aiActivitySample());
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The client tabs preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const fixture = buildClientTabsFixture({ status, access: params.get('access') === 'view' ? 'view' : 'edit' });
// The Files AI review page opens with files.ai_review (AI-21); a view-only person has only files.search.
fixture.access.workspaces.push({
  id: '00000000-0000-4000-8000-000000000031', kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false,
  permissions: params.get('access') === 'view' ? { 'files.search': 'all' } : { 'files.search': 'all', 'files.ai_review': 'all' },
} as (typeof fixture.access.workspaces)[number]);
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The client tabs preview has no ${name}.`);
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
  bootPendingModelIds: [],
  // Saves change the sample data in memory only (never the network).
  saveRecord: async (record: AppRecord) => {
    asked.saves.push(structuredClone({ id: record.id, data: record.data }));
    if (saveFails) return refused;
    useAppStore.setState((state) => ({
      records: { ...state.records, [record.model_id]: (state.records[record.model_id] ?? []).map((r) => (r.id === record.id ? { ...record, version: (r.version ?? 1) + 1 } : r)) },
    }));
    return { status: 'saved' };
  },
  deleteRecord: (modelId: string, recordId: string) => {
    asked.deletes.push(recordId);
    useAppStore.setState((state) => ({ records: { ...state.records, [modelId]: (state.records[modelId] ?? []).filter((r) => r.id !== recordId) } }));
  },
  loadClientProjectInterest: async () => [],
  openChatComposer: () => undefined,
} as never);

const review = buildAiReviewApi({
  fail: params.get('review') === 'refused' ? 'refused' : params.get('review') === 'offline' ? 'offline' : 'none',
  refuseDecisions: params.get('save') === 'fail',
  projectModelId: fixture.models.find((m) => m.name === 'all_projects')!.id,
  projectId: '00000000-0000-4000-8000-000000000101',
});

(window as typeof window & { clientTabsPreview?: unknown }).clientTabsPreview = {
  asked,
  review: review.asked,
  option: (optionId: string) => {
    const state = useAppStore.getState();
    const optionsModel = state.models.find((m) => m.name === 'client_property_options');
    return optionsModel ? state.records[optionsModel.id]?.find((record) => record.id === optionId) : undefined;
  },
};

/** Stands in for the pages the tabs open (a record, a follow-up); back returns. */
function Destination() {
  const navigate = useNavigate();
  const location = useLocation();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const Back = backIcon(standardDirection(lang));
  return (
    <section className="client-preview__destination" aria-labelledby="destination-title" data-destination={location.pathname}>
      <h1 id="destination-title">{isAr ? 'صفحة بديلة' : 'Stand-in page'}</h1>
      <p>{isAr ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      <Button icon={<Back />} onClick={() => navigate(-1)}>{isAr ? 'رجوع إلى العميل' : 'Back to the client'}</Button>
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
  const query = new URLSearchParams(window.location.search);
  query.set('tab', startTab);
  return (
    <BrowserRouter basename={BASE}>
      <div className={`client-preview client-preview--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-status={status}>
        <p className="client-preview__note">
          {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
        </p>
        <main className="client-preview__main">
          <Routes>
            <Route path="/model/clients/:recordId" element={<ClientDetailPage />} />
            <Route path="/files/ai-review" element={<FilesAiReviewPage api={review.api} />} />
            <Route path="/" element={<Navigate to={params.get('screen') === 'ai-review' ? `/files/ai-review${window.location.search}` : `/model/clients/${startClient}?${query.toString()}`} replace />} />
            <Route path="*" element={<Destination />} />
          </Routes>
        </main>
      </div>
      <ToastContainer />
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><UndoProvider><Preview /></UndoProvider></React.StrictMode>);
