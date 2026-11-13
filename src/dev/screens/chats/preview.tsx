import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { buildClientPageFixture } from '../clientpage/fixture';
import i18n from '@/lib/i18n';
import ChatsSplitPage from '@/pages/Chats/ChatsSplitPage';
import { ChatsBasePathContext, SALES_CHATS_BASE } from '@/pages/Chats/chatsBasePath';
import Header from '@/components/layout/Header';
import Sidebar from '@/components/layout/Sidebar';
import { SalesWhatsAppFrame } from '@/pages/Sales/SalesWorkspace';
import ToastContainer from '@/components/ui/Toast';
import ChatTemplateFormPage from '@/pages/Chats/ChatTemplateFormPage';
import LogInteractionModal from '@/pages/Chats/components/LogInteractionModal';
import ProjectMessageGeneratorModal from '@/pages/Chats/components/ProjectMessageGeneratorModal';
import RegisterLeadPortalModal from '@/pages/Chats/components/RegisterLeadPortalModal';
import SchedulePopover from '@/pages/Chats/components/SchedulePopover';
import TemplatePickerModal from '@/pages/Chats/components/TemplatePickerModal';
import type { AppRecord, ChatMessage, SaveResult } from '@/types';
import { buildChatsFixture, CHAT_IDS, id, TEMPLATE_IDS, type ChatsStatus } from './fixture';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The Chats design preview is development-only.');

/*
 * The real WhatsApp inbox and its pop-ups on sample data, for review without signing in.
 *   ?screen=inbox|template|log|schedule|picker|generator|portal   which screen (the inbox by default)
 *   ?open=<chat>          open a conversation (client, waiting, resolved, other, long)
 *   ?record=<template>    the template page for a template (contact, project, media) or new
 *   ?status=loading|empty|failed   the states (S1–S3)
 *   ?lang=en              English
 *   ?toast=sync           the app's own alert shows TEST's sync failure (DC-UI-1), to check where it sits
 *   ?rows=many           19 conversations, the oldest unread (the list longer than its pane)
 *   ?frame=sales          the inbox where the app puts it: the real side menu, top bar (Header) and Sales section bar
 *                         (SalesWhatsAppFrame) around the embedded inbox, so a laptop's height is measured as it is
 *   ?fail=save            every save is refused by the sample server; ?fail=send fails every send; ?fail=act refuses
 *                         the portal server's answers
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused and every
 * store action that would call the server is answered from fixture.ts.
 */
const BASE = '/design-standard-chats-preview.html';
const params = new URLSearchParams(window.location.search);
const screens = ['inbox', 'template', 'log', 'schedule', 'picker', 'generator', 'portal'] as const;
type Screen = (typeof screens)[number];
const screen: Screen = screens.find((value) => value === params.get('screen')) ?? 'inbox';
const statuses: ChatsStatus[] = ['loading', 'empty', 'failed'];
const status: ChatsStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const fail = params.get('fail') ?? '';
const openKey = params.get('open') as keyof typeof CHAT_IDS | null;
const recordKey = params.get('record') as keyof typeof TEMPLATE_IDS | 'new' | null;
const salesFrame = params.get('frame') === 'sales';

const blocked = () => Promise.reject(new TypeError('Failed to fetch: the design preview makes no network requests.'));
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The register-in-portal server, answered in the page from sample data (never sent): portals, a run that asks for a code, then done. */
const portalServer = (() => {
  const portals = [
    {
      id: 'portal-1', name: 'بوابة المطور (تجريبي)', login_url: 'https://portal.example.invalid/login', login_phone: '+966500000077', otp_channel: 'sms',
      coverage: 'developer', recipe_ok: true, recipe_error: null,
      prefill: { full_name: 'سارة القحطاني (تجريبي)', mobile: '0500000001', interest: 'apartment', id_number: '1000000001' },
      fields: [
        { key: 'full_name', label_ar: 'اسم العميل', label_en: 'Client name', type: 'text', required: true },
        { key: 'mobile', label_ar: 'جوال العميل', label_en: 'Client mobile', type: 'phone', required: true },
        { key: 'interest', label_ar: 'نوع الوحدة', label_en: 'Unit type', type: 'select', required: true, options: [
          { value: 'apartment', label_ar: 'شقة', label_en: 'Apartment' }, { value: 'villa', label_ar: 'فيلا', label_en: 'Villa' },
        ] },
        { key: 'notes', label_ar: 'ملاحظات', label_en: 'Notes', type: 'textarea', required: false },
        { key: 'id_number', label_ar: 'رقم الهوية', label_en: 'ID number', type: 'text', required: true, hidden: true },
      ],
    },
    { id: 'portal-2', name: 'بوابة المسوّق (تجريبي)', login_url: 'https://marketer.example.invalid', login_phone: null, otp_channel: null, coverage: 'marketer', recipe_ok: false, recipe_error: 'no steps yet (sample)', prefill: {}, fields: [] },
  ];
  const history = [{ id: 'h1', portal_record_id: 'portal-2', portal_name: 'بوابة المسوّق (تجريبي)', project_record_id: id(101), status: 'failed', error_message: null, created_at: new Date(Date.now() - 86_400_000 * 3).toISOString(), finished_at: new Date(Date.now() - 86_400_000 * 3).toISOString(), origin: 'manual' }];
  let polls = 0;
  let codeSent = false;
  const job = () => {
    polls += 1;
    const awaiting = !codeSent && polls >= 2;
    const status = codeSent ? 'done' : awaiting ? 'awaiting_input' : 'running';
    return {
      id: 'job-1', portal_record_id: 'portal-1', client_record_id: id(201), project_record_id: id(101), status,
      phase: null, phase_ar: 'تعبئة بيانات العميل (تجريبي)', phase_en: 'Filling in the client (sample)',
      input_request: awaiting ? { key: 'otp', kind: 'otp', prompt_ar: 'اكتب رمز التحقق الذي وصل إلى رقم الدخول', prompt_en: 'Type the code sent to the sign-in number', length: 4, otp_channel: 'sms' } : null,
      input_requested_at: null, live_view_url: null, screenshots: [], screenshot_urls: [], result: null, error_message: null,
      created_at: new Date().toISOString(), started_at: new Date().toISOString(), finished_at: codeSent ? new Date().toISOString() : null,
    };
  };
  return async (url: URL, init?: RequestInit) => {
    if (fail === 'act') return json({ error: 'permission_required: sample refusal' }, 403);
    if ((init?.method ?? 'GET') === 'GET') {
      if (url.searchParams.get('job_id')) return json({ job: job() });
      return json({ portals, history, registrations: [] });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as { action?: string };
    if (body.action === 'start') { polls = 0; codeSent = false; return json({ job_id: 'job-1' }); }
    if (body.action === 'input') { codeSent = true; return json({ ok: true }); }
    return json({ ok: true });
  };
})();

const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin === window.location.origin && url.pathname === '/api/portal-registration') return portalServer(url, init);
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const fixture = buildChatsFixture({ status, origin: window.location.origin, many: params.get('rows') === 'many' });
// The client's page opened over a chat reads the person's access like the app does: the client page preview's
// sample access, as the company owner so every sample workspace (our projects for the generator) is visible, answered
// in the page.
const access = { ...buildClientPageFixture().access, is_owner: true };
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: access, status: 'ready', error: '' });
const refused: SaveResult = { status: 'conflict', kind: 'hard_stop', message: 'invalid_fields: sample refusal' } as SaveResult;
const chatsModelId = fixture.models.find((m) => m.name === 'chats')!.id;

function patchChatRecord(wid: string, patch: Record<string, unknown>) {
  useAppStore.setState((s) => ({
    records: {
      ...s.records,
      [chatsModelId]: (s.records[chatsModelId] ?? []).map((r) => (r.data.wid === wid ? { ...r, data: { ...r.data, ...patch } } : r)),
    },
  }));
}

let sent = 0;
useAppStore.setState({
  initialized: status !== 'loading',
  currentUserId: fixture.user.id,
  authUid: fixture.user.id,
  language,
  users: [fixture.user],
  profiles: [fixture.profile],
  previewProfileId: null,
  models: fixture.models,
  records: fixture.records,
  waDevices: [{ device_id: 'app_sales', phone: '+966500000000', friendly_name_ar: 'المبيعات (تجريبي)', friendly_name_en: 'Sales (sample)', is_default: true, is_operations: false, is_active: true, provider: 'waha', session_name: 'app_sales', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }],
  waDevicesLive: [],
  waDevicesLoaded: true,
  chatMessages: fixture.messages,
  messageProjects: {},
  linkEngagement: {},
  subscribeToAllChats: () => {},
  unsubscribeFromAllChats: () => {},
  subscribeToChat: () => {},
  unsubscribeFromChat: () => {},
  markChatAsRead: (wid: string) => patchChatRecord(wid, { unread_count: 0 }),
  loadChatsFromHaberchat: async () => {},
  loadMessagesForChat: async () => {
    if (status === 'failed') throw new TypeError('Failed to fetch');
    return { hasMore: true };
  },
  loadMessageProjects: async () => {},
  loadLinkEngagement: async () => {},
  // TEST's refusal (BW-W3A-2): the client page's interest says it in words with a retry, never this text.
  loadTrackedInterest: async () => { throw new Error('permission denied for function tracked_interest_score'); },
  patchChat: async (wid: string, patch: Record<string, unknown>) => { patchChatRecord(wid, patch); },
  sendChatMessage: async (wid: string, input: { body?: string; projectId?: string }) => {
    sent += 1;
    const message: ChatMessage = {
      id: `sample-sent-${sent}`, chat_wid: wid, device_id: 'app_sales', flow: 'out', kind: 'text', body: input.body ?? null,
      from_phone: null, to_phone: null, ack: fail === 'send' ? 'failed' : 'sent', date: new Date().toISOString(), media_file_id: null,
      media_mime: null, media_size: null, media_caption: null, reference: null, quoted: null, project_id: input.projectId ?? null,
    } as ChatMessage;
    useAppStore.setState((s) => ({ chatMessages: { ...s.chatMessages, [wid]: [...(s.chatMessages[wid] ?? []), message] } }));
  },
  retryChatMessage: async (wid: string, messageId: string) => {
    useAppStore.setState((s) => ({ chatMessages: { ...s.chatMessages, [wid]: (s.chatMessages[wid] ?? []).map((m) => (m.id === messageId ? { ...m, ack: 'sent', send_error: null } : m)) } }));
  },
  saveRecord: async (record: AppRecord) => {
    if (fail === 'save') return refused;
    useAppStore.setState((s) => {
      const list = s.records[record.model_id] ?? [];
      const known = list.find((r) => r.id === record.id);
      const next = { ...record, version: (known?.version ?? 0) + 1 };
      return { records: { ...s.records, [record.model_id]: known ? list.map((r) => (r.id === record.id ? next : r)) : [...list, next] } };
    });
    return { status: 'saved' } as SaveResult;
  },
  deleteRecord: (modelId: string, recordId: string) => {
    useAppStore.setState((s) => ({ records: { ...s.records, [modelId]: (s.records[modelId] ?? []).filter((r) => r.id !== recordId) } }));
  },
  addToast: (message: string) => { (window as unknown as { __previewToasts: string[] }).__previewToasts.push(message); },
} as never);
(window as unknown as { __previewToasts: string[] }).__previewToasts = [];
const showToasts = params.get('toast') === 'sync';
// DC-UI-1: the message appStore's sync reporter shows on TEST when clearing the unread count is refused.
if (showToasts) useAppStore.setState({ toasts: [{ id: 'sample-sync', type: 'error', message: 'Server sync failed (records): new row violates row-level security policy for table "records" (sample)' }] } as never);
void i18n.changeLanguage(language);

/** Stands in for a page the screen opens (a client, the templates list); back returns to where the person was (F5). */
function Destination() {
  const navigate = useNavigate();
  const lang = useStandardLanguage();
  const Back = backIcon(standardDirection(lang));
  const { model = '' } = useParams();
  return (
    <section className="design-chats__destination" aria-labelledby="destination-title" data-model={model}>
      <h1 id="destination-title">{lang === 'ar' ? 'صفحة أخرى' : 'Another page'}</h1>
      <p>{lang === 'ar' ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      <Button icon={<Back />} onClick={() => navigate(-1)}>{lang === 'ar' ? 'رجوع' : 'Back'}</Button>
    </section>
  );
}

/** A pop-up's host: the page under the pop-up, with a button that opens it again after it closes. */
function PopupHost({ title, render }: { title: string; render: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(true);
  const lang = useStandardLanguage();
  return (
    <section className="design-chats__host" aria-labelledby="host-title">
      <h1 id="host-title">{title}</h1>
      <Button tone="secondary" onClick={() => setOpen(true)}>{lang === 'ar' ? 'فتح مرة أخرى' : 'Open again'}</Button>
      {open && render(() => setOpen(false))}
    </section>
  );
}

/** The inbox lives at its real address, so a conversation opened from it is one step after it in the history. */
function Inbox() {
  const base = salesFrame ? SALES_CHATS_BASE : '/model/chats';
  if (openKey && CHAT_IDS[openKey]) return <Navigate to={`${base}/${CHAT_IDS[openKey]}`} replace />;
  return <Navigate to={base} replace />;
}

/** BW-W3A-1: the app's own shell around the Sales WhatsApp section (AppLayout's side menu, top bar and padding). */
function SalesShell() {
  const lang = useStandardLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="min-h-screen bg-cream-light overflow-x-hidden" data-frame="sales">
      <Sidebar mobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />
      <div className="main-content">
        <Header onMenuClick={() => setMenuOpen(true)} />
        {showToasts && <ToastContainer />}
        <main className="safe-bottom px-4 md:px-8 py-6">
          <SalesWhatsAppFrame isAr={lang === 'ar'}>
            <ChatsBasePathContext.Provider value={SALES_CHATS_BASE}><ChatsSplitPage embedded /></ChatsBasePathContext.Provider>
          </SalesWhatsAppFrame>
        </main>
      </div>
    </div>
  );
}

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  const isAr = lang === 'ar';
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  const first = screen === 'inbox' ? <Inbox />
    : screen === 'template' ? <Navigate to={`/model/chat_templates/${recordKey && recordKey !== 'new' ? TEMPLATE_IDS[recordKey] ?? 'new' : 'new'}`} replace />
      : screen === 'log' ? <PopupHost title={isAr ? 'محادثة سارة' : 'Sara’s chat'} render={(close) => <LogInteractionModal clientId={id(201)} clientName="سارة القحطاني (تجريبي)" chatRecordId={CHAT_IDS.client} defaultDirection="whatsapp" proposedTaskId={id(401)} onClose={close} />} />
        : screen === 'schedule' ? <PopupHost title={isAr ? 'محادثة سارة' : 'Sara’s chat'} render={(close) => <SchedulePopover isAr={isAr} onClose={close} onConfirm={(iso) => { (window as unknown as { __scheduled?: string }).__scheduled = iso; close(); }} />} />
          : screen === 'picker' ? <PopupHost title={isAr ? 'محادثة سارة' : 'Sara’s chat'} render={(close) => <TemplatePickerModal currentLanguage={lang} onClose={close} onPick={(picked) => { (window as unknown as { __picked?: unknown }).__picked = picked; close(); }} />} />
            : screen === 'generator' ? <PopupHost title={isAr ? 'القوالب' : 'Templates'} render={(close) => <ProjectMessageGeneratorModal onClose={close} />} />
              : <PopupHost title={isAr ? 'محادثة سارة' : 'Sara’s chat'} render={(close) => <RegisterLeadPortalModal clientId={id(201)} clientName="سارة القحطاني (تجريبي)" preferredProjectIds={[id(101)]} onClose={close} />} />;
  if (salesFrame) {
    return (
      <UndoProvider>
      <BrowserRouter basename={BASE}>
        <Routes>
          <Route path={`${SALES_CHATS_BASE}`} element={<SalesShell />} />
          <Route path={`${SALES_CHATS_BASE}/:recordId`} element={<SalesShell />} />
          <Route path="/model/:model" element={<Destination />} />
          <Route path="/model/:model/:recordId" element={<Destination />} />
          <Route path="*" element={<Inbox />} />
        </Routes>
      </BrowserRouter>
      </UndoProvider>
    );
  }
  return (
    <UndoProvider>
    <BrowserRouter basename={BASE}>
      <div className={`design-chats design-chats--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-status={status} data-screen={screen}>
        <p className="design-chats__note">
          {isAr ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
        </p>
        {showToasts && <ToastContainer />}
        <main className="design-chats__main" style={{ '--app-height': 'calc(100dvh - 44px)' } as React.CSSProperties}>
          <Routes>
            <Route path="/" element={first} />
            <Route path="/model/chats" element={<ChatsSplitPage />} />
            <Route path="/model/chats/:recordId" element={<ChatsSplitPage />} />
            <Route path="/model/chat_templates/:recordId" element={<TemplateRoute />} />
            <Route path="/model/:model" element={<Destination />} />
            <Route path="/model/:model/:recordId" element={<Destination />} />
            <Route path="*" element={first} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
    </UndoProvider>
  );
}

function TemplateRoute() {
  const { recordId } = useParams();
  return <ChatTemplateFormPage key={recordId ?? 'new'} />;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
