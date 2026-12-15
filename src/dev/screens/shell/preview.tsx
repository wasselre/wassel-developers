import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Header from '@/components/layout/Header';
import Sidebar from '@/components/layout/Sidebar';
import { WorkspaceFrame, type WorkspaceSectionChoice, type WorkspaceTab } from '@/components/layout/WorkspaceFrame';
import { linkOfPath, tabOfPath, WORKSPACE_TABS as MARKETING_TABS } from '@/pages/Marketing/workspace/nav';
import { PageTop } from '@/components/ui/standard/PageTop';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useShellPage } from '@/components/layout/shellTrail';
import { PmApiContext, type PmApi } from '@/lib/propertyManagement/api';
import { setPreviewService } from '@/lib/services';
import RecordFormPage from '@/pages/Records/RecordFormPage';
import RecordListPage from '@/pages/Records/RecordListPage';
import { installRecordFilesPreview } from '@/pages/Records/components/RecordFilesPanel';
import PmTodayPage from '@/pages/PropertyManagement/TodayPage';
import { buildRecordsFixture, sampleFiles, sampleMarketing, sampleRecordId, SAMPLE_DOCUMENT_TYPES, SAMPLE_MODEL, SAMPLE_MODEL_ID } from '@/dev/screens/records/fixture';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { FINANCE_SECTIONS } from '@/pages/Finance/sections';
import { PROCUREMENT_SECTIONS } from '@/pages/Procurement/sections';
import { HR_SECTIONS } from '@/pages/HR/sections';
import { BROKERS_SECTIONS } from '@/pages/Brokers/sections';
import { WHATSAPP_SECTIONS } from '@/pages/WhatsApp/sections';
import { LEGAL_SECTIONS } from '@/pages/Legal/sections';
import { PM_SECTIONS } from '@/pages/PropertyManagement/sections';
import { salesTabs } from '@/pages/Sales/components/SalesSectionBar';
import SalesToolsMenu from '@/pages/Sales/components/SalesToolsMenu';
import { SalesWhatsAppFrame, sections as SALES_SECTIONS, SimpleViewNotice } from '@/pages/Sales/SalesWorkspace';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import i18n from '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import '@/pages/Sales/sales.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('Shell design preview is development-only.');

/*
 * The real app shell on the standard frame: the top bar (Header), the side menu (Sidebar, unchanged) and the shared
 * workspace section bar (WorkspaceFrame) with each workspace's real section list, on labelled sample data.
 *   ?screen=sales|simple|simple-hidden|brokers|whatsapp-ws|hr|property|property-today|legal|finance|client|new-client|followup|records|
 *           record|record-new|inventory|settings
 *            which place in the app (Sales clients by default); `simple` is the Sales simple view's three sections,
 *            `simple-hidden` a section the simple view leaves out (UI-SI-11); `property-today` the real Property
 *            management Today page (DB-UI-1, DB-UI-6); `followup` a follow-up opened from My Work (a stand-in page that
 *            names its client the way the follow-up workspace does), `followup-elsewhere` the same opened from Projects &
 *            Inventory (its back is off the trail, so a computer shows it too); `records`, `record` and `record-new` the real
 *            records list and record form on the records preview's sample data (DB-UI-2); `project-new` and
 *            `project-edit` the same record form on a sample project, whose other pages are not on the frame (D1-BW-1);
 *            `sections` a workspace whose sections hold places (Marketing's real six and Studio's places, the Designer
 *            open): the open section as a picker at the start of the one row, its places after it (owner decision of
 *            14 Dec 2026, choice B)
 *   ?preview=1    a profile preview is on (the banner and the exit control)
 *   ?lang=en      English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const params = new URLSearchParams(window.location.search);
const SCREENS = ['sales', 'simple', 'simple-hidden', 'brokers', 'whatsapp-ws', 'hr', 'property', 'property-today', 'legal', 'finance', 'procurement', 'client', 'client-elsewhere', 'new-client', 'followup', 'followup-elsewhere', 'records', 'record', 'record-new', 'record-missing', 'record-pending', 'project-new', 'project-edit', 'project-long', 'inventory', 'settings', 'whatsapp', 'sections'] as const;
type Screen = typeof SCREENS[number];
const screen: Screen = SCREENS.find((value) => value === params.get('screen')) ?? 'sales';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const ME = 'sample-user';
// The app's own words (i18n) in the preview's language, as the app sets them on sign-in.
void i18n.changeLanguage(language);
const RECORD_SCREENS: readonly Screen[] = ['records', 'record', 'record-new', 'record-missing', 'record-pending', 'project-new', 'project-edit', 'project-long'];
const recordScreen = RECORD_SCREENS.includes(screen);

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // A sample record's marketing tab is answered here, in the page, as the records preview does.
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
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

installAccessPreviewRpc(async (name) => {
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: null, status: 'ready', error: '' } as never);
useAppStore.setState({
  initialized: true,
  currentUserId: ME,
  authUid: ME,
  authEmail: 'sample.user@example.test',
  language,
  models: [],
  records: {},
  users: [{ id: ME, name_ar: 'مستخدم تجريبي', name_en: 'Sample user', profile_id: 'sample-admin', is_active: true, can_preview_profiles: true }],
  profiles: [
    { id: 'sample-admin', name: 'Sample admin', label_ar: 'مدير تجريبي', label_en: 'Sample admin', is_admin: true, permissions: {}, page_access: {} },
    { id: 'sample-agent', name: 'Sample agent', label_ar: 'مندوب تجريبي', label_en: 'Sample agent', is_admin: false, permissions: {}, page_access: {} },
  ],
  previewProfileId: params.get('preview') === '1' ? 'sample-agent' : null,
  // Signing out in the preview only says so; nothing leaves the page.
  signOutAndClear: async () => { document.body.dataset.signedOut = 'true'; },
} as never);

/*
 * The records screens: the records preview's sample data («عقارات تجريبية») in memory, with the real list and form.
 * A save or delete changes only this page's memory; window.shellPreview.saves keeps what was saved.
 */
const saves: unknown[] = [];
(window as unknown as { shellPreview: unknown }).shellPreview = { saves };
const recordsFixture = buildRecordsFixture({ status: 'ready', access: 'edit' });
/** A sample project (all_projects): its «مشروع جديد» and full form are the generic record form (D1-BW-1). */
const projectsModel = recordsFixture.models.find((m) => m.name === 'all_projects')!;
const sampleProjectId = recordsFixture.records[projectsModel.id]![0]!.id;
/** DF-UI-1: a project with a long name (about 60 characters), opened from off its trail. */
const LONG_PROJECT_ID = '77777777-0000-4000-8000-00000000feed';
const LONG_PROJECT_NAME = 'مشروع تجريبي باسم طويل جدا للتحقق من شريط المسار - مرحلة 7';
recordsFixture.records[projectsModel.id]!.push({ ...recordsFixture.records[projectsModel.id]![0]!, id: LONG_PROJECT_ID, data: { project_name: LONG_PROJECT_NAME } });
if (recordScreen) {
  const fixture = recordsFixture;
  installAccessPreviewRpc(async (name) => {
    if (name === 'app_access_me') return fixture.access;
    if (name === 'app_modules_me') return [];
    throw new Error(`The design preview has no ${name}.`);
  });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' } as never);
  setPreviewService('/api/marketing', true);
  installRecordFilesPreview({
    list: async (_modelId, recordId) => (recordId === sampleRecordId(1) ? sampleFiles() : []),
    types: async () => SAMPLE_DOCUMENT_TYPES,
  });
  useAppStore.setState({
    initialized: fixture.initialized,
    bootPendingModelIds: [],
    models: fixture.models,
    records: fixture.records,
    users: fixture.users,
    profiles: fixture.profiles,
    views: fixture.views,
    currentUserId: fixture.currentUserId,
    ...(screen === 'record-pending' ? {
      bootPendingModelIds: [SAMPLE_MODEL_ID],
      records: { ...fixture.records, [SAMPLE_MODEL_ID]: [] },
    } : {}),
    saveRecord: async (record: { id: string; model_id: string }) => {
      saves.push(structuredClone(record));
      return { status: 'saved' };
    },
    loadSummaryRecords: async () => undefined,
    refreshRecordById: async () => undefined,
  } as never);
}

/** Property management's Today, answered in the page with labelled sample rows (no network). */
const PM_TODAY = {
  leases_ending: [{ id: 'l1', number: 'عقد تجريبي 1', unit: 'وحدة تجريبية 1', ends_on: '2026-12-01' }],
  move_outs_open: [],
  ejar: [{ lease_id: 'l2', number: 'عقد تجريبي 2', missing_number: true, status: { state: 'none' } }],
  repairs: [{ id: 'r1', title: 'تسريب تجريبي', unit: 'وحدة تجريبية 2', urgency: 'normal', status: 'new', assigned: false }],
  enquiries_due: [], viewings_today: [], agreements_ending: [], units_unassigned: 1, rent_enabled: false,
};
const pmApi = new Proxy({}, {
  get: (_target, name) => async () => {
    if (name === 'today') return PM_TODAY;
    if (name === 'maintenance') return { requests: [], contractors: [] };
    throw new Error(`The design preview has no Property management ${String(name)}.`);
  },
}) as PmApi;

const PATHS: Record<Screen, string> = {
  sales: '/sales-workspace/clients',
  simple: '/sales-workspace/work-queue',
  'simple-hidden': '/sales-workspace/overview',
  brokers: '/brokers-workspace/directory',
  'whatsapp-ws': '/whatsapp-workspace/campaigns',
  hr: '/hr/today',
  property: '/property-management/properties',
  'property-today': '/property-management/today',
  legal: '/legal/requests',
  finance: '/finance/bills',
  procurement: '/procurement/approvals',
  client: '/model/clients/sample-client?returnTo=%2Fsales-workspace%2Fclients',
  'new-client': '/model/clients/new?returnTo=%2Fsales-workspace%2Fclients',
  // A client opened from a follow-up (off its trail): the page's own «رجوع» is its only back on a computer (DF-RV-1).
  'client-elsewhere': '/model/clients/sample-client?returnTo=%2Fmodel%2Ffollowups%2Fsample-task',
  followup: '/model/followups/sample-task?returnTo=%2Fsales-workspace%2Fwork-queue',
  // Opened from somewhere off its trail (Sales › My Work): a computer shows the bar's back too (D1-BW-3).
  'followup-elsewhere': '/model/followups/sample-task?returnTo=%2Fprojects-inventory',
  records: `/model/${SAMPLE_MODEL}`,
  record: `/model/${SAMPLE_MODEL}/${sampleRecordId(1)}`,
  'record-new': `/model/${SAMPLE_MODEL}/new`,
  // A record this person cannot see (not in the store): not found, never «زيارة جديدة» over a blank form (DF-RV-3).
  'record-missing': `/model/${SAMPLE_MODEL}/77777777-0000-4000-8000-0000000fffff`,
  // The app is up but this model comes in the second boot wave (as units do) and has not landed: loading, never not
  // found (DFF-RV-1).
  'record-pending': `/model/${SAMPLE_MODEL}/${sampleRecordId(1)}`,
  'project-new': '/model/all_projects/new',
  'project-edit': `/model/all_projects/${sampleProjectId}?generic=1`,
  'project-long': `/model/all_projects/${LONG_PROJECT_ID}?generic=1&returnTo=%2Fprojects-inventory`,
  inventory: '/projects-inventory',
  settings: '/settings',
  whatsapp: '/sales-workspace/whatsapp',
  sections: '/m/studio/designer',
};

function tabsFor(path: string, ar: boolean): { label: string; tabs: WorkspaceTab[]; tools?: React.ReactNode; section?: WorkspaceSectionChoice; active?: string } | null {
  const section = path.split('/')[1];
  if (section === 'm') {
    // Marketing's real sections and the open one's places, as Marketing's bar will draw them in one row (choice B).
    // Choosing another section in the picker opens it here too, with its own places.
    const open = tabOfPath(path);
    return {
      label: open ? (ar ? open.ar : open.en) : ar ? 'التسويق' : 'Marketing',
      tabs: (open?.links ?? []).map((link) => ({ key: link.to, label: ar ? link.ar : link.en, href: link.to })),
      active: linkOfPath(open, path)?.to,
      section: {
        label: ar ? 'أقسام التسويق' : 'Marketing sections',
        tabs: MARKETING_TABS.map((tab) => ({ key: tab.key, label: ar ? tab.ar : tab.en, href: tab.to, icon: tab.Icon })),
        active: open?.key,
      },
    };
  }
  if (section === 'sales-workspace') {
    const simple = screen === 'simple' || screen === 'simple-hidden';
    const list = simple ? SALES_SECTIONS.filter((s) => ['work-queue', 'kit', 'whatsapp'].includes(s.key)) : SALES_SECTIONS;
    return { label: ar ? 'أقسام المبيعات' : 'Sales navigation', tabs: salesTabs(list, ar), tools: <SalesToolsMenu /> };
  }
  if (section === 'brokers-workspace') return { label: ar ? 'أقسام الوسطاء' : 'Brokers sections', tabs: BROKERS_SECTIONS.map((s) => ({ key: s.id, label: ar ? s.label_ar : s.label_en, href: `/brokers-workspace/${s.id}`, icon: s.icon })) };
  if (section === 'whatsapp-workspace') return { label: ar ? 'أقسام واتساب' : 'WhatsApp sections', tabs: WHATSAPP_SECTIONS.map((s) => ({ key: s.id, label: ar ? s.label_ar : s.label_en, href: `/whatsapp-workspace/${s.id}`, icon: s.icon })) };
  if (section === 'hr') return { label: ar ? 'أقسام الموارد البشرية' : 'HR sections', tabs: HR_SECTIONS.map((s) => ({ key: s.id, label: ar ? s.label_ar : s.label_en, href: `/hr/${s.id}`, icon: s.icon })) };
  if (section === 'property-management') return { label: ar ? 'أقسام إدارة الأملاك' : 'Property management sections', tabs: PM_SECTIONS.map((s) => ({ key: s.key, label: ar ? s.ar : s.en, href: `/property-management/${s.key}`, icon: s.icon })) };
  if (section === 'legal') return { label: ar ? 'أقسام الشؤون القانونية' : 'Legal sections', tabs: LEGAL_SECTIONS.map((s) => ({ key: s.id, label: ar ? s.label_ar : s.label_en, href: `/legal/${s.id}`, icon: s.icon })) };
  if (section === 'procurement') return { label: ar ? 'أقسام المشتريات' : 'Procurement sections', tabs: PROCUREMENT_SECTIONS.map((s) => ({ key: s.id, label: ar ? s.label_ar : s.label_en, href: `/procurement/${s.id}`, icon: s.icon })) };
  if (section === 'finance') return { label: ar ? 'أقسام المالية' : 'Finance sections', tabs: FINANCE_SECTIONS.map((s) => ({ key: s.id, label: ar ? s.label_ar : s.label_en, href: `/finance/${s.id}` })) };
  return null;
}

function Body() {
  const { pathname } = useLocation();
  const lang = useStandardLanguage();
  const ar = lang === 'ar';
  const narrow = useNarrowScreen();
  const workspace = tabsFor(pathname, ar);
  const sample = <p className="design-shell__sample">{ar ? 'محتوى القسم التجريبي' : 'Sample section content'}</p>;
  if (screen === 'whatsapp') {
    // A full-height screen: the WhatsApp inbox fills what is left of the viewport under the bars. The stand-in carries
    // the embedded ChatsSplitPage list's own classes, so the page must not scroll at all.
    return (
      <SalesWhatsAppFrame isAr={ar} visible={SALES_SECTIONS}>
        <div className="chats-split h-[calc(var(--app-height)-8rem)] rounded-2xl border border-sand/20 md:static md:z-auto md:h-[calc(100vh-8rem)] md:shrink-0 md:min-h-0 md:rounded-2xl md:border md:border-sand/20 flex flex-col overflow-hidden bg-white" data-full-height="true">
          {sample}
        </div>
      </SalesWhatsAppFrame>
    );
  }
  if (workspace && screen === 'property-today') {
    // Match PropertyWorkspace: Today owns its page title.
    return (
      <WorkspaceFrame label={workspace.label} tabs={workspace.tabs} active="today" title="own">
        <PmApiContext.Provider value={pmApi}><PmTodayPage /></PmApiContext.Provider>
      </WorkspaceFrame>
    );
  }
  if (workspace) {
    const active = workspace.active ?? pathname.split('/')[2];
    if (screen === 'simple-hidden' && active === 'overview') {
      return (
        <WorkspaceFrame label={workspace.label} tabs={workspace.tabs} active={undefined} tools={workspace.tools}>
          <PageTop title={ar ? 'لوحة المدير' : 'Manager board'} phone={narrow} />
          <SimpleViewNotice isAr={ar} section={SALES_SECTIONS.find((s) => s.key === 'overview')!} onFull={() => { document.body.dataset.fullView = 'true'; }} />
        </WorkspaceFrame>
      );
    }
    // Every section here draws no title of its own, so the frame draws it: one h1 under the bar.
    // data-tabs: the section names in order, so the rendered check can tell whether one more would have fit.
    return (
      <div data-tabs={JSON.stringify(workspace.tabs.map((tab) => tab.label))}>
        <WorkspaceFrame label={workspace.label} tabs={workspace.tabs} active={active} tools={workspace.tools} section={workspace.section}>{sample}</WorkspaceFrame>
      </div>
    );
  }
  if (recordScreen) {
    return (
      <UndoProvider>
        <Routes>
          <Route path="/model/:modelName" element={<RecordListPage />} />
          <Route path="/model/:modelName/new" element={<RecordFormPage />} />
          <Route path="/model/:modelName/:recordId" element={<RecordFormPage />} />
        </Routes>
      </UndoProvider>
    );
  }
  if (pathname.startsWith('/model/followups/')) return <FollowupStandIn />;
  if (pathname.startsWith('/model/clients/new')) return <><PageTop title={ar ? 'عميل جديد' : 'New client'} phone={narrow} />{sample}</>;
  if (pathname.startsWith('/model/clients/')) {
    // As ClientDetailPage: its own «رجوع» on a computer (the phone bar carries back there).
    return <>
      {!narrow && <div className="client-page__top-row"><button type="button" className="standard-button standard-button--quiet">{ar ? 'رجوع' : 'Back'}</button></div>}
      <PageTop title={ar ? 'عميل تجريبي باسم طويل' : 'A sample client with a long name'} phone={narrow} />{sample}
    </>;
  }
  if (pathname.startsWith('/projects-inventory')) return <><PageTop title={ar ? 'المشاريع والمخزون' : 'Projects & Inventory'} phone={narrow} />{sample}</>;
  // An older page that still has its title in the bar.
  return sample;
}

/** A follow-up opened from My Work: names its client for the bar, as FollowUpWorkspacePage does (useShellPage). */
function FollowupStandIn() {
  const { pathname } = useLocation();
  const ar = useStandardLanguage() === 'ar';
  const narrow = useNarrowScreen();
  const client = ar ? 'عميل تجريبي' : 'Sample client';
  useShellPage({ path: pathname, name: client });
  return <><PageTop title={`${ar ? 'مكالمة متابعة' : 'Follow-up call'} · ${client}`} phone={narrow} />{<p className="design-shell__sample">{ar ? 'محتوى المتابعة التجريبي' : 'Sample follow-up content'}</p>}</>;
}

function Shell() {
  const lang = useStandardLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <div className="design-shell min-h-screen bg-cream-light overflow-x-hidden" data-ready="true" data-screen={screen}>
      <Sidebar mobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />
      <div className="main-content">
        <p className="design-shell__note">
          {lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}
        </p>
        <Header onMenuClick={() => setMenuOpen(true)} authAvailable />
        <main className="safe-bottom px-4 md:px-8 py-6">
          {/* The workspaces sit in the Sales look's wrapper, as in the app; record pages and other pages do not. */}
          {screen !== 'whatsapp' && ['sales-workspace', 'brokers-workspace', 'whatsapp-workspace', 'hr', 'property-management', 'legal', 'finance', 'procurement', 'm'].includes(PATHS[screen].split('/')[1]!)
            ? <div className="app-sales app-sales-workspace" dir={standardDirection(lang)}><Body /></div>
            : <Body />}
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MemoryRouter initialEntries={[PATHS[screen]]}>
      <Shell />
    </MemoryRouter>
  </React.StrictMode>,
);
