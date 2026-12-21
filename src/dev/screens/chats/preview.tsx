import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { installSalesPreviewRpc } from '@/lib/appSales/client';
import type { LinkedTo } from '@/lib/appSales/linkedPeople';
import { useAccessStore } from '@/lib/access/useAccess';
import { whatsappCloudCapability } from '@/lib/isolation/whatsappCloud';
import { setPreviewBackend } from '@/lib/whatsappCloud/client';
import { setAssistantStatesSource } from '@/pages/Chats/lib/assistantStates';
import { useAppStore } from '@/stores/appStore';
import { buildClientPageFixture } from '../clientpage/fixture';
import i18n from '@/lib/i18n';
import ChatsSplitPage from '@/pages/Chats/ChatsSplitPage';
import { ChatsBasePathContext, SALES_CHATS_BASE } from '@/pages/Chats/chatsBasePath';
import Header from '@/components/layout/Header';
import Sidebar from '@/components/layout/Sidebar';
import { SalesWhatsAppFrame } from '@/pages/Sales/SalesWorkspace';
import ToastContainer from '@/components/ui/Toast';
import { openChatPopup } from '@/lib/chatPopup';
import GlobalChatComposer from '@/pages/Chats/components/GlobalChatComposer';
import ChatTemplateFormPage from '@/pages/Chats/ChatTemplateFormPage';
import LogInteractionModal from '@/pages/Chats/components/LogInteractionModal';
import ProjectMessageGeneratorModal from '@/pages/Chats/components/ProjectMessageGeneratorModal';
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
 *   ?screen=inbox|template|log|schedule|picker|generator          which screen (the inbox by default)
 *   ?open=<chat>          open a conversation (client, waiting, resolved, other, long)
 *   ?record=<template>    the template page for a template (contact, project, media) or new
 *   ?status=loading|empty|failed   the states (S1–S3)
 *   ?lang=en              English
 *   ?toast=sync           the app's own alert shows TEST's sync failure (DC-UI-1), to check where it sits
 *   ?rows=many           19 conversations, the oldest unread (the list longer than its pane)
 *   ?lines=both          a second, official (Meta) line with one chat, so rows show both kinds of line
 *   ?two=wassel|official  Sara writes on both our lines: her newest message is on this one, our newest answer is on the other
 *                         (window.__two.arrive() brings a message from her on the line that is not open; __two.sent is
 *                         what each answer left from; __two.off() switches the Wassel line off)
 *   ?window=closed        with ?two: her newest message is 30 hours old, so the official line's 24-hour window is closed
 *   ?popup=1              with ?two: the conversation opens in the app's chat pop-up, which names no line
 *   ?frame=sales          the inbox where the app puts it: the real side menu, top bar (Header) and Sales section bar
 *                         (SalesWhatsAppFrame) around the embedded inbox, so a laptop's height is measured as it is
 *   ?stop=1               the customer stopped automatic messages: the line above the message box (?stop=view: for a
 *                         person who may not send, so without «تراجع»); ?fail=undo refuses the undo; ?stop=marketing: the
 *                         customer turned off marketing messages in WhatsApp instead (Meta's 131050), with «تفعيل التسويق»
 *   ?late=1               the records and messages arrive a moment after the page, as on a slow connection
 *   ?linked=one|two      with ?open=: the open chat is a person's linked to one client, or to two
 *   ?fail=save            every save is refused by the sample server; ?fail=send fails every send
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused and every
 * store action that would call the server is answered from fixture.ts.
 */
const BASE = '/design-standard-chats-preview.html';
const params = new URLSearchParams(window.location.search);
const screens = ['inbox', 'template', 'log', 'schedule', 'picker', 'generator'] as const;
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

const two = params.get('two');
const officialLine = params.get('lines') === 'both' || !!two;
const fixture = buildChatsFixture({ status, origin: window.location.origin, many: params.get('rows') === 'many', official: officialLine, manyProjects: params.get('projects') === 'many' });
// Sara is at «موعد زيارة» with a late task (the client panel's stage shows its ticks and the red step). The assistant
// handed her to the team and is answering Noura (the list's groups); ?assistant=off: no feed.
{
  const all = Object.values(fixture.records).flat();
  const sara = all.find((r) => r.id === id(201));
  if (sara) sara.data = { ...sara.data, client_stage: 'موعد زيارة' };
  const widOf = (chatId: string) => String((all.find((r) => r.id === chatId)?.data as Record<string, unknown> | undefined)?.wid ?? '');
  const states = [
    { session: 'app_sales', chat_wid: widOf(CHAT_IDS.client), status: 'human' },
    { session: 'app_sales', chat_wid: widOf(CHAT_IDS.waiting), status: 'active' },
  ];
  setAssistantStatesSource(params.get('assistant') === 'off' ? async () => { throw new Error('no feed'); } : async () => states);
}
// A person linked to a client: their chat has no client of its own (20261216125000_client_people.sql).
if (params.has('linked') && openKey) {
  const chat = Object.values(fixture.records).flat().find((r) => r.id === CHAT_IDS[openKey]);
  if (chat) chat.data = { ...chat.data, client_link: null, name: 'منى · تجريبي' };
  const to: LinkedTo[] = [
    { person_id: 'a', name: 'منى · تجريبي', relationship: 'wife', client_id: 'a', client_name: 'أحمد · تجريبي', owner_name_ar: 'سارة · تجريبي', owner_name_en: 'Sara · sample', can_open: true, has_profile: false },
    { person_id: 'b', name: 'منى · تجريبي', relationship: 'sibling', client_id: 'b', client_name: null, owner_name_ar: 'فهد · تجريبي', owner_name_en: 'Fahad · sample', can_open: false, has_profile: false },
  ];
  installSalesPreviewRpc((name) => { if (name === 'app_linked_person') return to.slice(0, params.get('linked') === 'two' ? 2 : 1); throw new Error(`The design preview has no ${name}.`); });
}
// The client's page opened over a chat reads the person's access like the app does: the client page preview's
// sample access, as the company owner so every sample workspace (our projects for the generator) is visible, answered
// in the page.
const sampleAccess = buildClientPageFixture().access;
const access = params.get('stop') === 'view'
  ? { ...sampleAccess, workspaces: sampleAccess.workspaces.map((w) => ({ ...w, permissions: { ...w.permissions, 'conversations.view': 'all' as const } })) }
  : { ...sampleAccess, is_owner: true };
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: access, status: 'ready', error: '' });
// The stop list (?stop): every sample chat is on it, answered in the page; any other read here finds nothing.
if (params.has('stop')) {
  const marketing = params.get('stop') === 'marketing';
  const stopped = new Set(Object.values(fixture.records).flat().map((r) => String(r.data.wid ?? '')));
  const stoppedAt = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const read = (table: string) => {
    let wid = '';
    const query = {
      select: () => query,
      eq: (_column: string, value: string) => { wid = value; return query; },
      is: () => query,
      limit: async () => ({
        data: !stopped.has(wid) ? []
          : table === 'app_whatsapp_opt_outs' && !marketing ? [{ chat_wid: wid, source: 'keyword', opted_out_at: stoppedAt }]
            : table === 'app_whatsapp_marketing_off' && marketing ? [{ chat_wid: wid, off_at: stoppedAt }] : [],
        error: null,
      }),
    };
    return query;
  };
  const rpc = async (name: string, args: { p_chat_wid: string }) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (name !== (marketing ? 'app_wa_marketing_back' : 'app_wa_opt_back_staff') || fail === 'undo') return { data: null, error: { message: 'sample refusal' } };
    stopped.delete(args.p_chat_wid);
    return { data: { back: true, chat_count: 1 }, error: null };
  };
  setPreviewBackend({ capability: whatsappCloudCapability, database: { from: read, rpc } as never });
}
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
const sentFrom: { line: string | null; body: string | null }[] = [];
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
  waDevices: [{ device_id: 'app_sales', phone: '+966500000000', friendly_name_ar: 'المبيعات (تجريبي)', friendly_name_en: 'Sales (sample)', is_default: true, is_operations: false, is_active: true, provider: 'waha', session_name: 'app_sales', created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    ...(officialLine ? [{ device_id: 'app_official', phone: '+15550000000', friendly_name_ar: 'الخط الرسمي (تجريبي)', friendly_name_en: 'Official (sample)', is_default: false, is_operations: false, is_active: true, provider: 'meta_cloud' as const, session_name: 'app_official', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }] : [])],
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
  sendChatMessage: async (wid: string, input: { body?: string; projectId?: string; deviceId?: string }) => {
    sent += 1;
    sentFrom.push({ line: input.deviceId ?? null, body: input.body ?? null });
    const message: ChatMessage = {
      id: `sample-sent-${sent}`, chat_wid: wid, device_id: input.deviceId ?? 'app_sales', flow: 'out', kind: 'text', body: input.body ?? null,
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
if (two) {
  const wid = String(fixture.records[chatsModelId]!.find((r) => r.id === CHAT_IDS.client)!.data.wid);
  const other = two === 'official' ? 'app_sales' : 'app_official';
  const own = two === 'official' ? 'app_official' : 'app_sales';
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const words = (line: string) => (line === 'app_official' ? { ar: 'الخط الرسمي', en: 'the official line' } : { ar: 'خط المبيعات', en: 'the sales line' })[language];
  const say = (n: string, line: string, flow: 'in' | 'out', minutes: number, body: string) => ({ ...fixture.messages[wid]![0]!, id: `two-${n}`, device_id: line, flow, date: ago(minutes), body, kind: 'text', quoted: null, project_id: null, media_file_id: null, ack: flow === 'out' ? 'read' : null } as ChatMessage);
  const ar = language === 'ar';
  const messages = [
    say('1', other, 'in', 60 * 50, ar ? `سؤال قديم على ${words(other)} (تجريبي)` : `An older question on ${words(other)} (sample)`),
    say('2', own, 'in', params.get('window') === 'closed' ? 60 * 30 : 40, ar ? `أحدث سؤال على ${words(own)} (تجريبي)` : `The newest question, on ${words(own)} (sample)`),
    say('3', other, 'out', 12, ar ? `ردّنا على ${words(other)} (تجريبي)` : `Our answer on ${words(other)} (sample)`),
  ];
  const meta = (m: ChatMessage, unread = 0) => ({ last_message_at: m.date, last_message_preview: m.body, last_message_flow: m.flow, unread_count: unread });
  const state = { lines: ['app_sales', 'app_official'], device_id: 'app_sales', last_message_at: ago(12), last_message_flow: 'out', last_message_preview: messages[2]!.body, line_meta: { [own]: meta(messages[1]!), [other]: meta(messages[2]!) } };
  fixture.records[chatsModelId] = fixture.records[chatsModelId]!.map((r) => (r.data.wid === wid ? { ...r, data: { ...r.data, ...state } } : r));
  fixture.messages[wid] = messages;
  // Two numbers with two endings, as real lines have.
  const phones: Record<string, string> = { app_sales: '+12025550110', app_official: '+12025550144' };
  useAppStore.setState((s) => ({ records: fixture.records, chatMessages: fixture.messages, waDevices: s.waDevices.map((d) => ({ ...d, phone: phones[d.device_id] ?? d.phone })) }));
  const from = (table: string) => {
    const eq: Record<string, string> = {};
    const query = {
      select: () => query, order: () => query, eq: (column: string, value: string) => { eq[column] = value; return query; },
      // The official bar's tags and flows: none here.
      then: (done: (answer: object) => void) => { done({ data: [], error: null }); },
      limit: async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        const found = [...messages, ...(useAppStore.getState().chatMessages[wid] ?? [])].filter((m) => table === 'chat_messages' && eq.chat_wid === wid && m.flow === 'in' && (!eq.device_id || m.device_id === eq.device_id));
        return { data: found.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 1).map((m) => ({ date: m.date, device_id: m.device_id })), error: null };
      },
    };
    return query;
  };
  setPreviewBackend({ capability: whatsappCloudCapability, database: { from, rpc: async () => ({ data: [], error: null }) } as never });
  (window as unknown as { __two: unknown }).__two = {
    sent: sentFrom,
    arrive: () => {
      const open = new URLSearchParams(window.location.search).get('line') ?? own;
      const line = open === 'app_sales' ? 'app_official' : 'app_sales';
      const m = say('4', line, 'in', 0, ar ? `رسالة جديدة على ${words(line)} (تجريبي)` : `A new message on ${words(line)} (sample)`);
      useAppStore.setState((s) => ({
        chatMessages: { ...s.chatMessages, [wid]: [...(s.chatMessages[wid] ?? []), m] },
        records: { ...s.records, [chatsModelId]: (s.records[chatsModelId] ?? []).map((r) => (r.data.wid === wid ? { ...r, data: { ...r.data, last_message_at: m.date, last_message_flow: 'in', line_meta: { ...(r.data.line_meta as object), [line]: meta(m, 1) } } } : r)) },
      }));
    },
    off: () => useAppStore.setState((s) => ({ waDevices: s.waDevices.map((d) => (d.device_id === 'app_sales' ? { ...d, is_active: false } : d)) })),
  };
}
if (params.has('late')) {
  useAppStore.setState({ initialized: false, records: {}, chatMessages: {} });
  window.setTimeout(() => useAppStore.setState({ initialized: true, records: fixture.records }), 900);
  window.setTimeout(() => useAppStore.setState({ chatMessages: fixture.messages }), 1500);
}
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
  if (params.has('popup') && openKey) return <UndoProvider><BrowserRouter basename={BASE}><GlobalChatComposer /></BrowserRouter></UndoProvider>;
  const first = screen === 'inbox' ? <Inbox />
    : screen === 'template' ? <Navigate to={`/model/chat_templates/${recordKey && recordKey !== 'new' ? TEMPLATE_IDS[recordKey] ?? 'new' : 'new'}`} replace />
      : screen === 'log' ? <PopupHost title={isAr ? 'محادثة سارة' : 'Sara’s chat'} render={(close) => <LogInteractionModal clientId={id(201)} clientName="سارة القحطاني (تجريبي)" chatRecordId={CHAT_IDS.client} defaultDirection="whatsapp" proposedTaskId={id(401)} onClose={close} />} />
        : screen === 'schedule' ? <PopupHost title={isAr ? 'محادثة سارة' : 'Sara’s chat'} render={(close) => <SchedulePopover isAr={isAr} onClose={close} onConfirm={(iso) => { (window as unknown as { __scheduled?: string }).__scheduled = iso; close(); }} />} />
          : screen === 'picker' ? <PopupHost title={isAr ? 'محادثة سارة' : 'Sara’s chat'} render={(close) => <TemplatePickerModal currentLanguage={lang} onClose={close} onPick={(picked) => { (window as unknown as { __picked?: unknown }).__picked = picked; close(); }} />} />
            : <PopupHost title={isAr ? 'القوالب' : 'Templates'} render={(close) => <ProjectMessageGeneratorModal onClose={close} />} />;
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

if (params.has('popup') && openKey) openChatPopup(CHAT_IDS[openKey]);

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
