/**
 * Development-only preview of the Settings home and the regrouped settings pages (owner, 17 Nov 2026), on sample data.
 *   ?lang=en                  English
 *   ?screen=home|whatsapp     which screen (home by default)
 *   ?access=owner|limited|none|advanced   who is looking at the home: everything, two rows, nothing, only «متقدم»
 *   ?wa=all|sales|alerts      who is looking at WhatsApp: everything; templates, tags, broadcasts and the assistant;
 *                             line alerts only
 *   ?tab=…&section=…          the address inside the WhatsApp page (old ids such as ?tab=add-line are rewritten)
 *   ?screen=team[&workspace=sales&group=roles]   Team & access → Workspaces (the list, or one workspace's page)
 *                            : Sales, Marketing and Technical, each answered in memory
 *                             (sections that read other services show their own failure; the groups are what is checked)
 * The screens sit in the app's frame classes. WhatsApp's panels are stand-ins; the tab list, sections, permissions
 * and old-link rewriting are the page's own (whatsappTabs, WHATSAPP_TAB_ALIASES). Nothing reaches any network.
 * The current address is kept in window.__settingsLocation for the rendered check.
 */
import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { Profile, User } from '@/types';
import SettingsPage from '@/pages/Settings/SettingsPage';
import SettingsTabsShell from '@/pages/Settings/components/SettingsTabsShell';
import TeamAccessPage from '@/pages/Settings/TeamAccessPage';
import { installAccessPreviewRpc } from '@/lib/access/client';
import type { MyAccess, WorkspaceConfig, WorkspaceKind } from '@/lib/access/types';
import { WHATSAPP_TAB_ALIASES, WHATSAPP_TITLE, whatsappTabs, type WhatsAppAccess, type WhatsAppPanel } from '@/pages/Settings/WhatsAppSettingsPage';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';

if (!import.meta.env.DEV) throw new Error('The settings preview is development-only.');

const params = new URLSearchParams(window.location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const ar = language === 'ar';

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
document.documentElement.lang = language;
document.documentElement.dir = ar ? 'rtl' : 'ltr';

const at = '2026-11-01T09:00:00Z';
const access = params.get('access') ?? 'owner';
const pageAccess: Record<string, boolean> | undefined = access === 'limited' ? { settings_whatsapp: true, company_files: true }
  : access === 'none' ? {} : access === 'advanced' ? { settings_health: true } : undefined;
const profile = { id: 'p1', label_ar: 'معاينة', label_en: 'Preview', is_admin: access === 'owner', is_system: false, model_permissions: [],
  page_access: pageAccess, created_at: at, updated_at: at } as unknown as Profile;
const user = { id: 'u1', name_ar: 'مالك الشركة · نموذج', name_en: 'Company owner · sample', email: 'sample@example.invalid', profile_id: 'p1',
  role_assignments: [], is_active: true, created_at: at, updated_at: at } as unknown as User;
useAppStore.setState({ language, initialized: true, currentUserId: user.id, users: [user], profiles: [profile] } as never);
// A non-owner's pages come from the account profile's page_access here (workspace access left unloaded), which
// canAccessPage reads the same way it reads the workspace-built profile.
const WORKSPACES: Array<{ id: string; kind: WorkspaceKind; name_ar: string; name_en: string }> = [
  { id: 'w-sales', kind: 'sales', name_ar: 'المبيعات', name_en: 'Sales' },
  { id: 'w-marketing', kind: 'marketing', name_ar: 'التسويق', name_en: 'Marketing' },
  { id: 'w-technical', kind: 'technical', name_ar: 'التقنية', name_en: 'Technical' },
];
const owner: MyAccess = { user_id: 'u1', is_owner: true, kinds: [], model_grants: [],
  workspaces: WORKSPACES.map((w) => ({ ...w, member: true, can_configure: true, permissions: {} })) };
installAccessPreviewRpc((name, args) => {
  const w = WORKSPACES.find((x) => x.id === args.p_workspace);
  if (name === 'app_access_workspace' && w) {
    const config: WorkspaceConfig = { workspace: { ...w, default_role_id: null }, my_permissions: {}, is_owner: true, catalog: [], roles: [], members: [],
      teams: [], task_types: [], workflows: [], capacity: [], owners: ['u1'], directory: [], audit: [] };
    return config;
  }
  throw new Error(ar ? 'غير متاح في المعاينة' : 'Not available in the preview');
});
useAccessStore.setState({ me: access === 'owner' ? owner : null,
  status: 'ready', error: '', load: async () => {} } as never);

const wa = params.get('wa') ?? 'all';
const all = wa === 'all';
const can: WhatsAppAccess = {
  connect: all, assignLines: all, alerts: all || wa === 'alerts', assistant: all || wa === 'sales', orderLines: all, cancelLines: all,
  viewUsage: all, official: all, templates: all || wa === 'sales', tags: all || wa === 'sales', flows: all, broadcasts: all || wa === 'sales',
  lineOrderService: true,
};

const STAND_IN: Record<WhatsAppPanel, { ar: string; en: string; rows: number }> = {
  numbers: { ar: 'اتصال واتساب للشركة', en: 'Company WhatsApp connection', rows: 2 },
  'add-line': { ar: 'طلب خط وصل', en: 'Order a Wassel line', rows: 2 },
  'add-official': { ar: 'ربط خط رسمي', en: 'Connect an official line', rows: 1 },
  'official-readiness': { ar: 'جاهزية التسجيل الرسمي', en: 'Official sign-up readiness', rows: 1 },
  official: { ar: 'الخطوط الرسمية على منصة ميتا', en: "Official lines on Meta's platform", rows: 1 },
  alerts: { ar: 'من يُبلَّغ عند انقطاع خط واتساب', en: 'Who is told when a WhatsApp line drops', rows: 3 },
  templates: { ar: 'قوالب الرسائل', en: 'Message templates', rows: 4 },
  tags: { ar: 'وسوم المحادثات', en: 'Conversation tags', rows: 3 },
  broadcasts: { ar: 'الرسائل الجماعية', en: 'Broadcasts', rows: 3 },
  flows: { ar: 'المسارات الآلية', en: 'Flows', rows: 3 },
  ai: { ar: 'مساعد واتساب', en: 'WhatsApp assistant', rows: 2 },
};
function StandIn({ id }: { id: WhatsAppPanel }) {
  const s = STAND_IN[id];
  return (
    <div className="settings-std__empty" data-panel={id}>
      <h3 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>{ar ? s.ar : s.en}</h3>
      {Array.from({ length: s.rows }, (_, i) => (
        <p key={i} style={{ margin: '12px 0 0', fontSize: 16, color: 'var(--standard-earth)' }}>
          {ar ? `سطر نموذجي ${i + 1} في هذا القسم.` : `Sample line ${i + 1} in this section.`}
        </p>
      ))}
    </div>
  );
}

function Where() {
  const location = useLocation();
  useEffect(() => { (window as unknown as { __settingsLocation: string }).__settingsLocation = `${location.pathname}${location.search}`; }, [location]);
  return null;
}

const screen = params.get('screen') ?? 'home';
const inner = new URLSearchParams();
for (const key of ['tab', 'section', 'workspace', 'group']) { const v = params.get(key); if (v) inner.set(key, v); }
const start = screen === 'whatsapp' ? `/settings/whatsapp${inner.size ? `?${inner}` : ''}` : screen === 'team' ? `/settings/team${inner.size ? `?${inner}` : ''}` : '/settings';

function Preview() {
  return (
    <MemoryRouter initialEntries={[start]}>
      <Where />
      <div className={APP_FRAME_CLASS} data-frame="app">
        <div className="main-content">
          <main className={APP_MAIN_CLASS}>
            <Routes>
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/settings/whatsapp" element={
                <SettingsTabsShell titleAr={WHATSAPP_TITLE.ar} titleEn={WHATSAPP_TITLE.en} descAr={WHATSAPP_TITLE.descAr} descEn={WHATSAPP_TITLE.descEn}
                  aliases={WHATSAPP_TAB_ALIASES} tabs={whatsappTabs(can, (id) => <StandIn id={id} />)} />
              } />
              <Route path="/settings/team" element={<TeamAccessPage />} />
              <Route path="*" element={<p>{ar ? 'صفحة أخرى' : 'Another page'}</p>} />
            </Routes>
          </main>
        </div>
      </div>
    </MemoryRouter>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
