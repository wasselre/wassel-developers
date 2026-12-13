import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { installSalesPreviewRpc } from '@/lib/appSales/client';
import { useAccessStore } from '@/lib/access/useAccess';
import QuickFollowupModal, { installCoveragePreview, type CoverageWindow, type LoadCoverage } from '@/pages/Followups/components/QuickFollowupModal';
import QuickVisitModal from '@/pages/Followups/components/QuickVisitModal';
import CallResultPanel from '@/pages/Followups/components/CallResultPanel';
import LinkedPeople from '@/pages/Clients/components/LinkedPeople';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import '@/pages/Followups/followups.css';
import LeadIntakeModal from '@/pages/Chats/components/LeadIntakeModal';
import ManualClientPage from '@/pages/Sales/ManualClientPage';
import { PreviewMenuFrame } from '@/dev/PreviewMenuFrame';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import type { LinkedPerson, LinkedTo } from '@/lib/appSales/linkedPeople';
import { buildFormsFixture, type FormsFixtureStatus } from './formsFixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import '@/dev/designStandardScreensPreview.css';

if (!import.meta.env.DEV) throw new Error('Design standard forms preview is development-only.');

/*
 * The real «عميل جديد» page (ManualClientPage), «تسجيل زيارة» pop-up (QuickVisitModal) and the client page's
 * «متابعة جديدة» pop-up (QuickFollowupModal) on sample data.
 *   ?screen=client|visit|followup|intake   which screen (client by default); intake is «إنشاء عميل من هذه المحادثة»
 *   ?types=many                            more than seven follow-up types, so the type is a search picker
 *   ?coverage=none                         no Sales coverage configured (the form's fallback hours apply);
 *                                          otherwise Sales covers 21:30–23:30 Riyadh every day: hours the
 *                                          fallback rule (10:00–21:00) can never give, so the check proves the
 *                                          time follows the coverage at any hour it runs
 *   ?status=loading|failed|no-access       the client page's other states (a form has no empty state)
 *   ?screen=people|call                    «الأشخاص المرتبطون» of a client, and «من المتصل؟» for a linked number
 *   ?people=none, ?edit=no                 the section empty; for a person who may only look
 *   ?linked=one|two|colleague              what a typed or calling number is linked to
 *   ?from=tools|followup|chat              who opens the visit pop-up (Sales tools, a follow-up, a chat)
 *   ?save=saved|queued|refuse              what the save answers
 *   ?with=colleague|no_owner|retired|limit|yours what the server says about the number 050 123 4567 (free otherwise); with it
 *                                          the sample owner of a new client shows too
 *   ?role=manager                          may choose a new client's owner, the system's choice filled in
 *   ?projects=many                         more than seven projects, so the project is a search picker
 *   ?menu=1                                a stand-in side-menu link beside the new-client page (DHI-BW-2: leaving
 *                                          a typed form through it asks first)
 *   ?lang=en                               English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 * Each save is kept in window.__formsPreviewSaves for the rendered check.
 */
const BASE = '/design-standard-forms-preview.html';
const params = new URLSearchParams(window.location.search);
const screen = (['visit', 'followup', 'intake', 'people', 'call'] as const).find((value) => value === params.get('screen')) ?? 'client';
const statuses: FormsFixtureStatus[] = ['loading', 'failed', 'no-access'];
const status: FormsFixtureStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const from = (['tools', 'followup', 'chat'] as const).find((value) => value === params.get('from')) ?? 'tools';
const saveMode = (['saved', 'queued', 'refuse'] as const).find((value) => value === params.get('save')) ?? 'saved';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const sideMenu = params.get('menu') === '1';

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

const fixture = buildFormsFixture({ status, manyProjects: params.get('projects') === 'many' });
// The follow-ups record type as the seed has it; ?types=many gives it the sales process's many types.
const followupsModel = fixture.models.find((m) => m.name === 'followups');
const followupsBasic = followupsModel?.schema.sections.find((section) => section.fields.some((f) => f.name === 'followup_type'));
const typeField = followupsBasic?.fields.find((f) => f.name === 'followup_type');
if (typeField && params.get('types') === 'many') {
  typeField.options = ['مكالمة أولى', 'تأكيد موعد', 'بعد الزيارة', 'واتساب', 'استعادة بعد عدم الحضور', 'تذكير بالدفعة', 'عرض جديد', 'إعادة تواصل', 'متابعة الحجز']
    .map((label, index) => ({ id: `66666666-0000-4000-8000-0000000001${index}0`, value: `sample_type_${index + 1}`, label_ar: label, label_en: `Sample type ${index + 1}`, color: '#6B4226' }));
}
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });

// What the server says about a typed number and about a new client's owner. Names are samples.
const withWhom = params.get('with');
const manager = params.get('role') === 'manager';
const employees = [
  { user_id: '00000000-0000-4000-8000-000000000901', name_ar: 'سارة · تجريبي', name_en: 'Sara · sample' },
  { user_id: '00000000-0000-4000-8000-000000000902', name_ar: 'فهد · تجريبي', name_en: 'Fahad · sample' },
  { user_id: '00000000-0000-4000-8000-000000000903', name_ar: 'ريم · تجريبي', name_en: 'Reem · sample' },
];
const sample = (last: string) => ['966', '50', '000', last].join('');
let people: LinkedPerson[] = params.get('people') === 'none' ? [] : [
  { id: '00000000-0000-4000-8000-000000000911', name: 'منى · تجريبي', phone: sample('1101'), relationship: 'wife', version: 1, has_profile: false, own_client_id: null },
  { id: '00000000-0000-4000-8000-000000000912', name: 'خالد · تجريبي', phone: sample('1102'), relationship: 'sibling', version: 1, has_profile: true, own_client_id: '00000000-0000-4000-8000-000000000201' },
];
const linkedTo: LinkedTo[] = ([
  { person_id: 'a', name: 'منى · تجريبي', relationship: 'wife', client_id: '00000000-0000-4000-8000-000000000201', client_name: 'عميل تجريبي أ', owner_name_ar: 'سارة · تجريبي', owner_name_en: 'Sara · sample', can_open: true, has_profile: false },
  { person_id: 'b', name: 'منى · تجريبي', relationship: 'sibling', client_id: '00000000-0000-4000-8000-000000000202', client_name: null, owner_name_ar: 'سارة · تجريبي', owner_name_en: 'Sara · sample', can_open: false, has_profile: false },
] satisfies LinkedTo[]).slice(0, params.get('linked') === 'two' ? 2 : 1);
const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
(window as unknown as { __formsPreviewCalls: typeof calls }).__formsPreviewCalls = calls;
installSalesPreviewRpc((name, args) => {
  calls.push({ name, args });
  if (name === 'app_sales_client_with_colleague') {
    // «yours» is one of the sample clients, so the page can open it.
    const state = withWhom && String(args.p_phone).endsWith(withWhom === 'yours' ? '500000003' : '501234567') ? withWhom : 'free';
    if (state === 'free' && params.get('linked')) return { state, linked: true, linked_to: params.get('linked') === 'colleague' ? [] : linkedTo };
    return state === 'colleague' ? { state, owner_name_ar: employees[0]!.name_ar, owner_name_en: employees[0]!.name_en } : { state };
  }
  if (name === 'app_client_people') return people;
  if (name === 'app_client_person_save') {
    const data = args.p_data as Pick<LinkedPerson, 'name' | 'phone' | 'relationship'>;
    const old = people.find((person) => person.id === args.p_id);
    if (people.some((person) => person.id !== args.p_id && `+${person.phone}` === data.phone)) throw new Error('This number is already linked to the client');
    if (old) people = people.map((person) => (person === old ? { ...old, ...data, phone: data.phone.slice(1), version: old.version + 1 } : person));
    else people = [...people, { id: String(args.p_id), ...data, phone: data.phone.slice(1), version: 1, has_profile: false, own_client_id: null }];
    return { id: args.p_id, version: 1 };
  }
  if (name === 'app_client_person_remove') { people = people.filter((person) => person.id !== args.p_id); return null; }
  if (name === 'app_linked_person') return linkedTo;
  if (name === 'app_call_result_save') return { status: 'completed', call_result: 'caller_other', client_id: null, client_created: false };
  if (name === 'app_sales_colleague_visit') {
    if (saveMode === 'refuse') throw new Error("This client's visit to this project is already recorded for that day");
    return { status: 'saved', visit_id: args.p_visit, told: withWhom === 'no_owner' ? 'manager' : 'owner' };
  }
  if (name === 'app_sales_owner_choices') return manager ? employees : [];
  if (name === 'app_sales_new_client_owner' && (manager || withWhom)) {
    return { rule: 'routing', is_me: false, me_can_own: false, ...employees[1], first_call_user_id: employees[1]!.user_id, first_call_is_me: false, first_call_name_ar: employees[1]!.name_ar, first_call_name_en: employees[1]!.name_en };
  }
  throw new Error(`The design preview has no ${name}.`);
});

const saves: AppRecord[] = [];
(window as unknown as { __formsPreviewSaves: AppRecord[] }).__formsPreviewSaves = saves;
useAppStore.setState({
  initialized: fixture.initialized,
  models: fixture.models,
  records: fixture.records,
  users: fixture.users,
  profiles: fixture.profiles,
  currentUserId: fixture.currentUserId,
  previewProfileId: null,
  language,
  // The save answers as asked; a saved record joins the store the way the real one does.
  saveRecord: async (record: AppRecord) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    saves.push(record);
    if (saveMode === 'refuse') return { status: 'conflict', kind: 'hard_stop', message: 'Permission required' };
    if (saveMode === 'queued') return { status: 'queued' };
    // Like the server's sales routing, a new follow-up gets a rep the form did not send (DG-BW-1).
    const state0 = useAppStore.getState();
    const routed = state0.models.find((m) => m.name === 'followups')?.id === record.model_id
      ? { ...record, data: { ...record.data, sales_rep: state0.users.find((u) => u.id !== state0.currentUserId && u.is_active)?.id } }
      : record;
    useAppStore.setState((state) => ({ records: { ...state.records, [record.model_id]: [...(state.records[record.model_id] ?? []), routed] } }));
    return { status: 'saved', record };
  },
} as never);

/** Stands in for the client page and the work queue the save opens, and the list «رجوع» returns to (F5). */
function Destination({ kind }: { kind: 'client' | 'queue' | 'list' }) {
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const Back = backIcon(standardDirection(lang));
  const client = useAppStore((state) => {
    const clients = state.models.find((model) => model.name === 'clients');
    return clients ? state.records[clients.id]?.find((record) => record.id === id) : undefined;
  });
  const title = kind === 'queue' ? (isAr ? 'قائمة العمل' : 'Work queue')
    : kind === 'list' ? (isAr ? 'عملائي' : 'My Clients')
      : String(client?.data.client_name ?? (isAr ? 'عميل' : 'Client'));
  return (
    <section className="design-screens__destination" aria-labelledby="destination-title" data-destination={kind}>
      <h1 id="destination-title">{title}</h1>
      <p>{isAr ? 'هذه الصفحة بديلة في المعاينة فقط.' : 'This page stands in for the real one in the preview.'}</p>
      <Button icon={<Back />} onClick={() => navigate('/model/clients/new')}>{isAr ? 'عميل جديد آخر' : 'Another new client'}</Button>
    </section>
  );
}

/** Opens the pop-up as its caller does: Sales tools (pick a client), a follow-up (project required) or a chat. */
function VisitHost() {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const [open, setOpen] = React.useState(true);
  const [savedId, setSavedId] = React.useState('');
  const currentUserId = useAppStore((state) => state.currentUserId);
  const clients = useAppStore((state) => state.records[state.models.find((m) => m.name === 'clients')?.id ?? ''] ?? []);
  const followups = useAppStore((state) => state.records[state.models.find((m) => m.name === 'followups')?.id ?? ''] ?? []);
  const client = clients[0];
  const followup = followups.find((f) => f.data.client_id === client?.id) ?? followups[0];
  const props = from === 'tools'
    ? { pickClient: true, clientId: null, clientName: null, phone: null, salesRep: currentUserId, followupId: null }
    : from === 'followup'
      ? { requireProject: true, clientId: client?.id ?? null, clientName: String(client?.data.client_name ?? ''), phone: String(client?.data.phone_number ?? ''), salesRep: currentUserId, followupId: followup?.id ?? null }
      : { clientId: client?.id ?? null, clientName: String(client?.data.client_name ?? ''), phone: String(client?.data.phone_number ?? ''), salesRep: currentUserId, followupId: null };
  const where = { tools: isAr ? 'أدوات المبيعات' : 'Sales tools', followup: isAr ? 'متابعة حجز موعد' : 'Booking follow-up', chat: isAr ? 'محادثة' : 'Chat' }[from];
  return (
    <section className="design-screens__destination" aria-labelledby="visit-host-title" data-from={from}>
      <h1 id="visit-host-title">{where}</h1>
      <p>{isAr ? 'صفحة بديلة تفتح نافذة «تسجيل زيارة» كما تفتحها الشاشة الحقيقية.' : 'A stand-in page that opens «Record a visit» as the real screen does.'}</p>
      <Button tone="secondary" onClick={() => setOpen(true)}>{isAr ? 'تسجيل زيارة' : 'Record a visit'}</Button>
      {savedId && <p data-saved-visit={savedId}>{isAr ? 'سُجّلت الزيارة.' : 'The visit was recorded.'}</p>}
      {open && <QuickVisitModal {...props} onClose={() => setOpen(false)} onSaved={setSavedId} />}
    </section>
  );
}

/** Sample Sales coverage: 21:30–23:30 Riyadh every day (or none with ?coverage=none). Answered in the page. */
const sampleCoverage: LoadCoverage = async (from, to) => {
  if (params.get('coverage') === 'none') return null;
  const windows: CoverageWindow[] = [];
  const first = Date.parse(`${new Date(from.getTime() + 3 * 3600_000).toISOString().slice(0, 10)}T00:00:00+03:00`);
  for (let day = first; day < to.getTime(); day += 86_400_000) windows.push({ start: day + 21.5 * 3600_000, end: day + 23.5 * 3600_000 });
  return windows;
};
installCoveragePreview(sampleCoverage);

/** The client page's «متابعة جديدة», opened as the client page opens it (the client, its phone and its owner). */
function FollowupHost() {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const [open, setOpen] = React.useState(true);
  const [saved, setSaved] = React.useState('');
  const models = useAppStore((state) => state.models);
  const clients = useAppStore((state) => state.records[state.models.find((m) => m.name === 'clients')?.id ?? ''] ?? []);
  const client = clients[0];
  const followups = models.find((m) => m.name === 'followups');
  const clientSlug = followups?.schema.sections.flatMap((section) => section.fields).find((f) => f.type === 'lookup' && f.name === 'client_id')?.name ?? null;
  if (!client) return null;
  return (
    <section className="design-screens__destination" aria-labelledby="followup-host-title">
      <h1 id="followup-host-title">{String(client.data.client_name ?? '')}</h1>
      <p>{isAr ? 'صفحة بديلة تفتح «متابعة جديدة» كما تفتحها صفحة العميل.' : 'A stand-in page that opens «New follow-up» as the client page does.'}</p>
      <Button tone="secondary" onClick={() => setOpen(true)}>{isAr ? 'متابعة جديدة' : 'New follow-up'}</Button>
      {saved && <p data-saved-followup={saved}>{isAr ? 'أُنشئت المتابعة.' : 'The follow-up was created.'}</p>}
      {open && (
        <QuickFollowupModal
          clientSlug={clientSlug}
          clientId={client.id}
          clientName={String(client.data.client_name ?? '')}
          phone={String(client.data.phone_number ?? '') || null}
          onClose={() => setOpen(false)}
          onSaved={(savedId, how) => { setOpen(false); setSaved(`${savedId}:${how}`); }}
        />
      )}
    </section>
  );
}

/** A chat's «إنشاء عميل من هذه المحادثة», opened as the chat opens it. */
function IntakeHost() {
  const isAr = useStandardLanguage() === 'ar';
  const [open, setOpen] = React.useState(true);
  return (
    <section className="design-screens__destination" aria-labelledby="intake-host-title">
      <h1 id="intake-host-title">{isAr ? 'محادثة' : 'Chat'}</h1>
      <Button tone="secondary" onClick={() => setOpen(true)}>{isAr ? 'إنشاء عميل' : 'Create a client'}</Button>
      {open && <LeadIntakeModal phone={['+966', '50', '765', '4321'].join('')} suggestedName={isAr ? 'هدى · تجريبي' : 'Huda · sample'} lastInboundAt={null} onClose={() => setOpen(false)} />}
    </section>
  );
}

function PeopleHost() {
  const isAr = useStandardLanguage() === 'ar';
  return <section className="design-screens__destination" style={{ alignItems: 'stretch' }}><LinkedPeople clientId="00000000-0000-4000-8000-000000000201" isAr={isAr} canEdit={params.get('edit') !== 'no'} /></section>;
}

function CallHost() {
  const models = useAppStore((state) => state.models);
  const [saved, setSaved] = React.useState('');
  const record = React.useMemo(() => ({ id: '00000000-0000-4000-8000-000000000930', model_id: models.find((m) => m.name === 'followups')?.id ?? '', created_at: '', updated_at: '', version: 1,
    data: { caller_phone: `+${sample('1101')}`, call_at: new Date().toISOString(), followup_status: 'open' } }) as AppRecord, [models]);
  return <section className="design-screens__destination" style={{ alignItems: 'stretch' }}><CallResultPanel record={record} readOnly={false} onSaved={(result) => setSaved(result.status)} />{saved && <p data-saved-call={saved}>{saved}</p>}</section>;
}

function Toasts() {
  const toasts = useAppStore((state) => state.toasts);
  return (
    <div role="status" aria-live="polite" className="design-forms__toasts">
      {toasts.map((toast) => <p key={toast.id} data-toast={toast.type}>{toast.message}</p>)}
    </div>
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
      <div className={`design-screens design-screens--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-screen={screen} data-status={status}>
        <p className="design-screens__note">
          {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · مستشار · لا اتصال بالشبكة' : 'Local preview · sample data · sales rep · no network'}
        </p>
        <PreviewMenuFrame className="design-screens__main">
          {screen === 'followup' ? <><FollowupHost /><Toasts /></> : screen === 'intake' ? <><IntakeHost /><Toasts /></> : screen === 'people' ? <UndoProvider><PeopleHost /></UndoProvider> : screen === 'call' ? <CallHost /> : screen === 'visit' ? <><VisitHost /><Toasts /></> : (
            <>
              {/* The app's side menu is a router link outside the page, as Sidebar.tsx draws it. */}
              {sideMenu && (
                <nav aria-label={lang === 'ar' ? 'القائمة الجانبية' : 'Side menu'} data-side-menu>
                  <Link to="/sales-workspace/work-queue">{lang === 'ar' ? 'قائمة المهام' : 'Work queue'}</Link>
                </nav>
              )}
              <Routes>
                <Route path="/model/clients/new" element={<ManualClientPage />} />
                <Route path="/model/clients/:id" element={<Destination kind="client" />} />
                <Route path="/sales-workspace/work-queue" element={<Destination kind="queue" />} />
                <Route path="/sales-workspace/clients" element={<Destination kind="list" />} />
                <Route path="/model/clients" element={<Destination kind="list" />} />
                <Route path="*" element={<ManualClientPage />} />
              </Routes>
              <Toasts />
            </>
          )}
        </PreviewMenuFrame>
      </div>
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
