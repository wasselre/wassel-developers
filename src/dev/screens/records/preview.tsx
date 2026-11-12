import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { setPreviewService } from '@/lib/services';
import RecordFormPage from '@/pages/Records/RecordFormPage';
import RecordListPage from '@/pages/Records/RecordListPage';
import ListingMessageModal from '@/pages/Records/components/ListingMessageModal';
import { installRecordFilesPreview } from '@/pages/Records/components/RecordFilesPanel';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord, ModelView } from '@/types';
import {
  buildRecordsFixture,
  sampleFiles,
  sampleMarketing,
  sampleRecordId,
  SAMPLE_DOCUMENT_TYPES,
  SAMPLE_MODEL,
  SAMPLE_MODEL_ID,
  type RecordsFixtureAccess,
  type RecordsFixtureStatus,
} from './fixture';
import '@/index.css';
import i18n from '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import '@/dev/designStandardScreensPreview.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The records preview is development-only.');

/*
 * The real generic Records screens on sample data («عقارات تجريبية», a record type the fixture makes up with one field
 * of each kind), for review without signing in.
 *   (path) /model/sample_listings            the list (RecordListPage); /model/sample_listings/<id> a record; /new
 *   ?start=record|new|message|message-new    open a record, the new-record form, or the listing message pop-up
 *   ?status=loading|empty|failed             the list's other states (S1–S3; the route guard owns no-access)
 *   ?access=view                             may view but not change (no save, no delete, no import or export)
 *   ?save=refuse|queued                      what every save answers
 *   ?lang=en                                 English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused, except
 * /api/marketing, which this page answers itself with sample rows (the request never leaves the page).
 * Saves are kept in window.recordsPreview.saves for the rendered check.
 */
const BASE = '/design-standard-records-preview.html';
const params = new URLSearchParams(window.location.search);
const statuses: RecordsFixtureStatus[] = ['loading', 'empty', 'failed'];
const status: RecordsFixtureStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const access: RecordsFixtureAccess = params.get('access') === 'view' ? 'view' : 'edit';
const saveMode = (['refuse', 'queued'] as const).find((value) => value === params.get('save')) ?? 'saved';
const start = params.get('start') ?? '';
const language = params.get('lang') === 'en' ? 'en' : 'ar';

const blocked = () => Promise.reject(new Error('The records preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // The marketing tab's reads are answered here, in the page, with sample rows.
  if (url.origin === window.location.origin && url.pathname === '/api/marketing') {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { action?: string };
    return new Response(JSON.stringify(sampleMarketing(body.action ?? '')), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The records preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

void i18n.changeLanguage(language);
const fixture = buildRecordsFixture({ status, access });
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The records preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
setPreviewService('/api/marketing', true);
installRecordFilesPreview({
  list: async (_modelId, recordId) => (recordId === sampleRecordId(1) ? sampleFiles() : []),
  types: async () => SAMPLE_DOCUMENT_TYPES,
});

const saves: unknown[] = [];
const refused = { status: 'conflict', kind: 'hard_stop', message: 'Permission required' } as const;
(window as unknown as { recordsPreview: unknown }).recordsPreview = {
  saves,
  record: (recordId: string) => useAppStore.getState().records[SAMPLE_MODEL_ID]?.find((r) => r.id === recordId),
};
useAppStore.setState({
  initialized: fixture.initialized,
  bootPendingModelIds: [],
  models: fixture.models,
  records: fixture.records,
  users: fixture.users,
  profiles: fixture.profiles,
  views: fixture.views,
  currentUserId: fixture.currentUserId,
  previewProfileId: null,
  language,
  // Saves, deletes and views change the sample data in memory only (never the network).
  saveRecord: async (record: AppRecord) => {
    await new Promise((resolve) => setTimeout(resolve, 120));
    saves.push(structuredClone(record));
    if (saveMode === 'refuse') return refused;
    useAppStore.setState((state) => {
      const list = state.records[record.model_id] ?? [];
      const exists = list.some((r) => r.id === record.id);
      const next = exists
        ? list.map((r) => (r.id === record.id ? { ...r, ...record, version: (r.version ?? 1) + 1 } : r))
        : [...list, { ...record, version: 1 }];
      return { records: { ...state.records, [record.model_id]: next } };
    });
    return saveMode === 'queued' ? { status: 'queued', reason: 'offline' } : { status: 'saved' };
  },
  deleteRecord: (modelId: string, recordId: string) => {
    useAppStore.setState((state) => ({ records: { ...state.records, [modelId]: (state.records[modelId] ?? []).filter((r) => r.id !== recordId) } }));
  },
  saveView: (view: ModelView) => {
    useAppStore.setState((state) => ({ views: [...state.views.filter((v) => v.id !== view.id), view] }));
  },
  deleteView: (viewId: string) => {
    useAppStore.setState((state) => ({ views: state.views.filter((v) => v.id !== viewId) }));
  },
  setDefaultView: (modelId: string, userId: string, viewId: string | null) => {
    useAppStore.setState((state) => ({
      views: state.views.map((v) => (v.model_id === modelId && v.user_id === userId ? { ...v, is_default: v.id === viewId } : v)),
    }));
  },
  saveModel: () => undefined,
  loadSummaryRecords: async () => undefined,
  loadChatsFromHaberchat: async () => undefined,
  refreshRecordById: async () => undefined,
} as never);

/** The listing message pop-up as a market listing's record opens it: an existing message, or a new one. */
function MessageHost() {
  const lang = useStandardLanguage();
  const [open, setOpen] = React.useState(true);
  const existing = start === 'message' ? {
    id: '77777777-0000-4000-8000-000000000951', model_id: '77777777-0000-4000-8000-000000000950', version: 1,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    data: { name: 'رسالة تجريبية', body_ar: 'نص عربي تجريبي للرسالة.', body_en: 'Sample English message text.', images: [], videos: [] },
  } as AppRecord : null;
  return (
    <section className="design-screens__destination" aria-labelledby="message-host-title">
      <h1 id="message-host-title">{lang === 'ar' ? 'إعلان تجريبي' : 'Sample listing'}</h1>
      <p>{lang === 'ar' ? 'صفحة بديلة تفتح «رسالة الإعلان» كما يفتحها السجل.' : 'A stand-in page that opens «Listing message» as the record does.'}</p>
      {open && (
        <ListingMessageModal
          listingId={sampleRecordId(1)}
          listingTitle="إعلان تجريبي"
          chatTemplatesModelId="77777777-0000-4000-8000-000000000950"
          existing={existing}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}

function Toasts() {
  const toasts = useAppStore((state) => state.toasts);
  return (
    <div role="status" aria-live="polite" className="records-preview__toasts">
      {toasts.map((toast) => <p key={toast.id} data-toast={toast.type}>{toast.message}</p>)}
    </div>
  );
}

const list = `/model/${SAMPLE_MODEL}`;
const startPath = start === 'record' ? `${list}/${sampleRecordId(1)}` : start === 'new' ? `${list}/new` : list;

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <BrowserRouter basename={BASE}>
      <UndoProvider>
        <div className={`design-screens design-screens--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-status={status}>
          <p className="design-screens__note">
            {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
          </p>
          <main className="design-screens__main">
            {start.startsWith('message') ? <MessageHost /> : (
              <Routes>
                <Route path="/model/:modelName" element={<RecordListPage />} />
                <Route path="/model/:modelName/new" element={<RecordFormPage />} />
                <Route path="/model/:modelName/:recordId" element={<RecordFormPage />} />
                <Route path="*" element={<Navigate to={`${startPath}${window.location.search}`} replace />} />
              </Routes>
            )}
            <Toasts />
          </main>
        </div>
      </UndoProvider>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
