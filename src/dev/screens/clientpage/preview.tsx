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
import { installSalesPreviewRpc } from '@/lib/appSales/client';
import ClientDetailPage from '@/pages/Clients/ClientDetailPage';
import ClientDetailModal from '@/pages/Followups/components/ClientDetailModal';
import { installCoveragePreview } from '@/pages/Followups/components/QuickFollowupModal';
import { PreviewMenuFrame } from '@/dev/PreviewMenuFrame';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord, RetireDetails } from '@/types';
import type { Retirement } from '@/pages/Clients/lib/retirements';
import {
  buildClientPageFixture,
  ownerMoveAnswers,
  CLIENT_LATE_CALL,
  CLIENT_MISSING,
  CLIENT_NO_NEXT,
  CLIENT_RETIRED,
  CLIENT_COLLEAGUE,
  CLIENT_WANTS,
  CLIENT_FINANCING,
  CLIENT_WHATSAPP,
  CLIENT_PAGE_REP_ID,
  type ClientPageStatus,
} from './fixture';
import { installCorrectOutcomePreview, isCorrectCase } from './correctOutcome';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The client page preview is development-only.');

/*
 * The real client page (ClientDetailPage) on sample data, for review without signing in.
 *   ?client=late|new|whatsapp                a late call with options sent, a new client, a WhatsApp step with no phone
 *   ?status=loading|empty|failed|no-access   the five states (S1–S4), set up through the store the page reads
 *   ?client=retired                          a client the call result retired (un-retire, then «تراجع»)
 *   ?client=wants|financing                  lost clients who still want to buy (the price, a financing problem)
 *   ?access=view                             may view but not edit the client
 *   ?access=team&client=colleague            views every client, edits only their own: a colleague's client (BW-FS-2)
 *   ?access=manager                         may change a client's owner; &move=changed|failed|unavailable refuses the move once;
 *                                            &people=many has more than seven employees
 *   ?save=fail                               every save is refused, to show the failure messages
 *   ?host=modal                              the page inside the follow-up's «عرض العميل» pop-up (the old Modal),
 *                                            so a standard pop-up opens above an old one (wave rule 9, D2-UI-1)
 *   ?client=retired&why=1                    a client somebody retired, with the reason and the day they return
 *   ?history=1                               the client was retired once before and returned on the agreed day
 *   ?menu=open|closed                        beside the app's side menu, open or closed
 *   ?client=financing&tab=activity&correct=today|request|…   «تصحيح النتيجة» with sample answers (correctOutcome.ts);
 *                                            &closed=1 leaves the window closed, as a person finds the page
 *   ?lang=en                                 English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const BASE = '/design-standard-clientpage-preview.html';
// «متابعة جديدة» reads the Sales coverage: here, 16:00–22:00 Riyadh every day, answered in the page.
installCoveragePreview(async (from, to) => {
  const windows = [];
  const first = Date.parse(`${new Date(from.getTime() + 3 * 3600_000).toISOString().slice(0, 10)}T00:00:00+03:00`);
  for (let day = first; day < to.getTime(); day += 86_400_000) windows.push({ start: day + 16 * 3600_000, end: day + 22 * 3600_000 });
  return windows;
});
const params = new URLSearchParams(window.location.search);
const statuses: ClientPageStatus[] = ['loading', 'empty', 'failed', 'no-access'];
const status: ClientPageStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const clients: Record<string, string> = { late: CLIENT_LATE_CALL, new: CLIENT_NO_NEXT, whatsapp: CLIENT_WHATSAPP, retired: CLIENT_RETIRED, colleague: CLIENT_COLLEAGUE, wants: CLIENT_WANTS, financing: CLIENT_FINANCING };
const saveFails = params.get('save') === 'fail';
const refused = { status: 'conflict', kind: 'hard_stop', message: 'The preview refused this save.' } as const;
const startClient = status === 'empty' ? CLIENT_MISSING : clients[params.get('client') ?? ''] ?? CLIENT_LATE_CALL;

const blocked = () => Promise.reject(new Error('The client page preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The client page preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const levels = ['view', 'team', 'manager'] as const;
const fixture = buildClientPageFixture({ status, access: levels.find((level) => level === params.get('access')) ?? 'edit' });
if (params.get('why') === '1') {
  const row = Object.values(fixture.records).flat().find((r) => r.id === CLIENT_RETIRED);
  if (row) Object.assign(row.data, { client_name: language === 'ar' ? 'سارة · عميلة تجريبية' : 'Sara · sample client', retired_reason: 'manual', retired_note: language === 'ar' ? 'يشتري بعد انتهاء العام الدراسي' : 'Buying after the school year', retired_return_on: `${new Date().getFullYear() + 1}-06-01` });
}
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The client page preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
// «تغيير المسؤول»: the server's answers, and what the window sent it.
const ownerMove = ownerMoveAnswers(params.get('people') === 'many');
const moves: unknown[] = [];
const refusals: Record<string, string> = { changed: 'client_changed: This client changed, look again', unavailable: 'owner_unavailable: Choose an active sales employee', failed: 'network' };
let refuseMove = refusals[params.get('move') ?? ''];
// «الأشخاص المرتبطون»: nobody, or with ?people=some two, one of them with a profile of their own.
const samplePhone = (last: string) => ['966', '50', '000', last].join('');
const linkedPeople = params.get('people') === 'some' ? [
  { id: 'p1', name: 'منى · تجريبي', phone: samplePhone('1101'), relationship: 'wife', version: 1, has_profile: false, own_client_id: null },
  { id: 'p2', name: 'خالد · تجريبي', phone: samplePhone('1102'), relationship: 'sibling', version: 1, has_profile: true, own_client_id: CLIENT_NO_NEXT },
] : [];
installSalesPreviewRpc(async (name, args) => {
  if (name === 'app_client_people') return linkedPeople;
  if (name === 'app_client_retirements') return retirements;
  // «حُوّل لفريق التأجير» (?leasing=1): a first send with a long note, then a repeat with none.
  if (name === 'app_client_leasing_handoffs') return params.get('leasing') === '1' ? [
    { id: 2, at: new Date(Date.now() - 2 * 86_400_000).toISOString(), by: CLIENT_PAGE_REP_ID, source: 'chat', note: null, reused: true },
    { id: 1, at: new Date(Date.now() - 9 * 86_400_000).toISOString(), by: CLIENT_PAGE_REP_ID, source: 'client', note: language === 'ar' ? 'يبحث عن شقة بثلاث غرف قرب محطة المترو، وميزانيته السنوية خمسون ألفاً، وموعد انتقاله بعد نهاية العام الدراسي · 3BR-near-metro-line-2' : 'Wants a three-bedroom flat near the metro, a yearly budget of fifty thousand, moving after the school year · شقة', reused: false },
  ] : [];
  if (name === 'app_sales_owner_move_people') return ownerMove.people;
  if (name === 'app_sales_owner_move_summary') return ownerMove.summary((args.p_clients as string[])[0]!, args.p_to as string | null);
  if (name === 'app_sales_owner_move') {
    moves.push(structuredClone(args));
    if (refuseMove) { const message = refuseMove; refuseMove = undefined; throw new Error(message); }
    // The page shows the new owner, as after the store reads the client again.
    const sent = (args.p_moves as { client_id: string; to: string }[])[0]!, person = ownerMove.people.find((x) => x.user_id === sent.to);
    useAppStore.setState((state) => ({
      users: state.users.some((u) => u.id === sent.to) ? state.users : [...state.users, { ...state.users[0]!, id: sent.to, name_ar: person?.name_ar ?? '', name_en: person?.name_en ?? '' }],
      records: Object.fromEntries(Object.entries(state.records).map(([model, list]) => [model, list.map((r) => (r.id === sent.client_id ? { ...r, data: { ...r.data, client_owner: sent.to } } : r))])),
    }));
    return { clients: 1, again: false };
  }
  throw new Error(`The client page preview has no ${name}.`);
});
/** What the page asked the store for, so the rendered check can see the action without a chat window. */
const asked: { composer: unknown[]; popup: unknown[]; retire: string[]; unretire: string[]; saves: unknown[] } = { composer: [], popup: [], retire: [], unretire: [], saves: [] };
useAppStore.setState({
  initialized: fixture.initialized,
  models: fixture.models,
  records: fixture.records,
  users: fixture.users,
  profiles: fixture.profiles,
  currentUserId: fixture.currentUserId,
  previewProfileId: null,
  language,
  // Saves change the sample data in memory only (never the network), so undo can be seen putting a record back.
  saveRecord: async (record: AppRecord) => {
    asked.saves.push(structuredClone(record.data));
    if (saveFails) return refused;
    useAppStore.setState((state) => {
      const list = state.records[record.model_id] ?? [];
      if (list.some((r) => r.id === record.id)) {
        return { records: { ...state.records, [record.model_id]: list.map((r) => (r.id === record.id ? { ...record, version: (r.version ?? 1) + 1 } : r)) } };
      }
      // A new follow-up gets its rep from sales routing, as on the server (DG-BW-1): another sample person.
      const routed = state.models.find((m) => m.name === 'followups')?.id === record.model_id
        ? { ...record, version: 1, data: { ...record.data, sales_rep: state.users.find((u) => u.id !== state.currentUserId && u.is_active)?.id } }
        : { ...record, version: 1 };
      return { records: { ...state.records, [record.model_id]: [...list, routed] } };
    });
    return { status: 'saved' };
  },
  openChatComposer: (request: unknown) => { asked.composer.push(request); },
  // Retire and un-retire change the sample client in memory only, as the store would after a save.
  retireClient: async (recordId: string, why: RetireDetails) => {
    asked.retire.push(recordId);
    if (saveFails) return refused;
    setRetired(recordId, why);
    return { status: 'saved' };
  },
  unretireClient: async (recordId: string) => {
    asked.unretire.push(recordId);
    if (saveFails) return refused;
    setRetired(recordId, null);
    return { status: 'saved' };
  },
} as never);

/** The change history of this page's sample: what was retired and brought back here, and one earlier time. */
const retirements: Retirement[] = params.get('history') === '1' ? [{ id: 1, at: new Date(Date.now() - 200 * 86_400_000).toISOString(), reason: 'manual', note: language === 'ar' ? 'يشتري بعد انتهاء العام الدراسي' : 'Buying after the school year', return_on: new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10), by: CLIENT_PAGE_REP_ID, back_at: new Date(Date.now() - 20 * 86_400_000).toISOString(), back_by: null, back_source: 'return_date' }] : [];
function setRetired(recordId: string, why: RetireDetails | null) {
  const retired = why !== null, by = useAppStore.getState().currentUserId;
  if (why) retirements.unshift({ id: retirements.length + 1, at: new Date().toISOString(), reason: 'manual', note: why.note, return_on: why.returnOn, by, back_at: null, back_by: null, back_source: null });
  else if (retirements[0] && !retirements[0].back_at) Object.assign(retirements[0], { back_at: new Date().toISOString(), back_by: by });
  useAppStore.setState((state) => {
    const clientsModel = state.models.find((m) => m.name === 'clients');
    if (!clientsModel) return {};
    return {
      records: {
        ...state.records,
        [clientsModel.id]: (state.records[clientsModel.id] ?? []).map((record) => (record.id === recordId
          ? { ...record, version: (record.version ?? 1) + 1, data: { ...record.data, is_retired: retired, retired_at: retired ? new Date().toISOString() : null, retired_reason: retired ? 'manual' : null, ...(why ? { retired_note: why.note, retired_return_on: why.returnOn, retired_by: by } : {}) } }
          : record)),
      },
    };
  });
}

// «تصحيح النتيجة»: the client's closed call, and the database's answers from the sample.
const correctCase = params.get('correct');
const closedCall = Object.values(fixture.records).flat().find((r) => r.data.client_id === startClient && r.data.call_result === 'not_interested');
const corrections = isCorrectCase(correctCase) && closedCall ? installCorrectOutcomePreview(correctCase, {
  followup: closedCall.id, client: startClient, rep: fixture.currentUserId, colleague: fixture.users.find((u) => u.id !== fixture.currentUserId)?.id ?? fixture.currentUserId,
  project: fixture.records[fixture.models.find((m) => m.name === 'our_projects')?.id ?? '']?.[0]?.id ?? null,
}) : [];
if (isCorrectCase(correctCase) && closedCall && params.get('closed') !== '1' && !params.get('outcome')) {
  params.set('outcome', closedCall.id);
  window.history.replaceState(null, '', `${window.location.pathname}?${params}`);
}

(window as typeof window & { clientPagePreview?: unknown }).clientPagePreview = {
  asked,
  corrections,
  moves,
  client: (recordId: string) => {
    const state = useAppStore.getState();
    const clientsModel = state.models.find((m) => m.name === 'clients');
    return clientsModel ? state.records[clientsModel.id]?.find((record) => record.id === recordId) : undefined;
  },
};

/** Stands in for the pages the client page opens (a follow-up, financing, the project finder, an option); back returns. */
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

/** The follow-up workspace's «عرض العميل»: the real ClientDetailModal (old Modal) over a stand-in follow-up page. */
function ModalHost() {
  const [open, setOpen] = React.useState(true);
  const lang = useStandardLanguage();
  return (
    <section data-modal-host>
      <h1>{lang === 'ar' ? 'متابعة تجريبية' : 'Sample follow-up'}</h1>
      <button type="button" onClick={() => setOpen(true)}>{lang === 'ar' ? 'عرض العميل' : 'View client'}</button>
      {open && <ClientDetailModal clientId={startClient} onClose={() => setOpen(false)} />}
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
      <div className={`client-preview client-preview--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-status={status}>
        <p className="client-preview__note">
          {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
        </p>
        <PreviewMenuFrame className="client-preview__main">
          {params.get('host') === 'modal' ? <ModalHost /> : <Routes>
            <Route path="/model/clients/:recordId" element={<ClientDetailPage />} />
            <Route path="/" element={<Navigate to={`/model/clients/${startClient}${window.location.search}`} replace />} />
            <Route path="*" element={<Destination />} />
          </Routes>}
        </PreviewMenuFrame>
      </div>
      <ToastContainer />
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><UndoProvider><Preview /></UndoProvider></React.StrictMode>);
