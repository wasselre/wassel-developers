import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import Header from '@/components/layout/Header';
import Sidebar from '@/components/layout/Sidebar';
import { WorkspaceFrame, type WorkspaceTab } from '@/components/layout/WorkspaceFrame';
import { PageTop } from '@/components/ui/standard/PageTop';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { FINANCE_SECTIONS } from '@/pages/Finance/sections';
import { HR_SECTIONS } from '@/pages/HR/sections';
import { LEGAL_SECTIONS } from '@/pages/Legal/sections';
import { PM_SECTIONS } from '@/pages/PropertyManagement/sections';
import { salesTabs } from '@/pages/Sales/components/SalesSectionBar';
import SalesToolsMenu from '@/pages/Sales/components/SalesToolsMenu';
import { SalesWhatsAppFrame, sections as SALES_SECTIONS, SimpleViewNotice } from '@/pages/Sales/SalesWorkspace';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import '@/pages/Sales/sales.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('Shell design preview is development-only.');

/*
 * The real app shell on the standard frame: the top bar (Header), the side menu (Sidebar, unchanged) and the shared
 * workspace section bar (WorkspaceFrame) with each workspace's real section list, on labelled sample data.
 *   ?screen=sales|simple|simple-hidden|hr|property|legal|finance|client|new-client|inventory|settings
 *            which place in the app (Sales clients by default); `simple` is the Sales simple view's three sections,
 *            `simple-hidden` a section the simple view leaves out (UI-SI-11)
 *   ?preview=1    a profile preview is on (the banner and the exit control)
 *   ?lang=en      English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const params = new URLSearchParams(window.location.search);
const SCREENS = ['sales', 'simple', 'simple-hidden', 'hr', 'property', 'legal', 'finance', 'client', 'new-client', 'inventory', 'settings', 'whatsapp'] as const;
type Screen = typeof SCREENS[number];
const screen: Screen = SCREENS.find((value) => value === params.get('screen')) ?? 'sales';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const ME = 'sample-user';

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

const PATHS: Record<Screen, string> = {
  sales: '/sales-workspace/clients',
  simple: '/sales-workspace/work-queue',
  'simple-hidden': '/sales-workspace/overview',
  hr: '/hr/today',
  property: '/property-management/properties',
  legal: '/legal/requests',
  finance: '/finance/bills',
  client: '/model/clients/sample-client?returnTo=%2Fsales-workspace%2Fclients',
  'new-client': '/model/clients/new?returnTo=%2Fsales-workspace%2Fclients',
  inventory: '/projects-inventory',
  settings: '/settings',
  whatsapp: '/sales-workspace/whatsapp',
};

function tabsFor(path: string, ar: boolean): { label: string; tabs: WorkspaceTab[]; tools?: React.ReactNode } | null {
  const section = path.split('/')[1];
  if (section === 'sales-workspace') {
    const simple = screen === 'simple' || screen === 'simple-hidden';
    const list = simple ? SALES_SECTIONS.filter((s) => ['work-queue', 'kit', 'whatsapp'].includes(s.key)) : SALES_SECTIONS;
    return { label: ar ? 'أقسام المبيعات' : 'Sales navigation', tabs: salesTabs(list, ar), tools: <SalesToolsMenu /> };
  }
  if (section === 'hr') return { label: ar ? 'أقسام الموارد البشرية' : 'HR sections', tabs: HR_SECTIONS.map((s) => ({ key: s.id, label: ar ? s.label_ar : s.label_en, href: `/hr/${s.id}`, icon: s.icon })) };
  if (section === 'property-management') return { label: ar ? 'أقسام إدارة الأملاك' : 'Property management sections', tabs: PM_SECTIONS.map((s) => ({ key: s.key, label: ar ? s.ar : s.en, href: `/property-management/${s.key}`, icon: s.icon })) };
  if (section === 'legal') return { label: ar ? 'أقسام الشؤون القانونية' : 'Legal sections', tabs: LEGAL_SECTIONS.map((s) => ({ key: s.id, label: ar ? s.label_ar : s.label_en, href: `/legal/${s.id}`, icon: s.icon })) };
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
  if (workspace) {
    const active = pathname.split('/')[2];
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
        <WorkspaceFrame label={workspace.label} tabs={workspace.tabs} active={active} tools={workspace.tools}>{sample}</WorkspaceFrame>
      </div>
    );
  }
  if (pathname.startsWith('/model/clients/new')) return <><PageTop title={ar ? 'عميل جديد' : 'New client'} phone={narrow} />{sample}</>;
  if (pathname.startsWith('/model/clients/')) return <><PageTop title={ar ? 'عميل تجريبي باسم طويل' : 'A sample client with a long name'} phone={narrow} />{sample}</>;
  if (pathname.startsWith('/projects-inventory')) return <><PageTop title={ar ? 'المشاريع والمخزون' : 'Projects & Inventory'} phone={narrow} />{sample}</>;
  // An older page that still has its title in the bar.
  return sample;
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
          {screen !== 'whatsapp' && ['sales-workspace', 'hr', 'property-management', 'legal', 'finance'].includes(PATHS[screen].split('/')[1]!)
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
