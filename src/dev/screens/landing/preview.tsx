import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Header from '@/components/layout/Header';
import Sidebar from '@/components/layout/Sidebar';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { installRoleFactsPreview, type MyRoleFacts } from '@/lib/access/fieldRep';
import type { MyAccess, MyWorkspace } from '@/lib/access/types';
import { useAccessStore } from '@/lib/access/useAccess';
import HomePage from '@/pages/Home/HomePage';
import { useAppStore } from '@/stores/appStore';
import '@/index.css';
import i18n from '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
import '@/dev/screens/shell/preview.css';

if (!import.meta.env.DEV) throw new Error('Landing design preview is development-only.');

/*
 * Where the app opens and what the side menu lists, for three synthetic people shaped like TEST's
 * reviewer accounts (8 Dec 2026), with the real Sidebar, Header and HomePage on the root address:
 *   ?who=officer   Property → Contracts officer only; every other workspace only through its default role
 *   ?who=service   Sales → Customer service and Brokers → Customer service (two workspaces, no dashboards)
 *   ?who=agent     Sales → Agent (covers «sales»: a field rep) and Brokers → Agent
 *   ?who=manager   Sales → Manager, who may open the dashboards
 *   ?who=reader    no role of their own anywhere: only the default roles (home page, «متابعة جديدة» only)
 *   ?who=bare      the contracts officer in a company whose default roles grant nothing: Sales is not in the
 *                  menu though the person counts as its member (Marketing still is: its assignee exception)
 *   ?who=nosales   a Sales role of their own that holds no Sales key, in that same company: the phone's simple
 *                  view would open a workspace they may not open, so the home page stays (no back-and-forth)
 *   ?lang=en       English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 */
const params = new URLSearchParams(window.location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
void i18n.changeLanguage(language);
const ME = 'sample-user';

const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) {
    return Promise.reject(new Error('The design preview makes no network requests.'));
  }
  return originalFetch(input, init);
};
window.WebSocket = class { constructor() { throw new Error('The design preview opens no sockets.'); } } as unknown as typeof WebSocket;

const ws = (kind: string, permissions: MyWorkspace['permissions'] = {}): MyWorkspace =>
  ({ id: `ws-${kind}`, kind, name_en: kind, name_ar: kind, member: true, can_configure: false, permissions });
// What every workspace's default role gives everyone on TEST.
const DEFAULTS: Record<string, MyWorkspace['permissions']> = {
  sales: { 'clients.view': 'own', 'followups.view': 'own', 'deals.view': 'own', 'conversations.view': 'own', 'sales_kit.view': 'all', 'chat_templates.view': 'all', 'board.attention.view': 'own', 'board.performance.view': 'own', 'board.alarms.view': 'own' },
  marketing: { 'content.view': 'own', 'overview.view': 'all', 'facts.view': 'all', 'studio.view': 'all', 'designer.view': 'all' },
  inventory: { 'projects.view': 'all', 'developers.view': 'all', 'geo.view': 'all', 'project_files.view': 'all' },
  legal: { 'legal.today.view': 'all', 'legal.requests.view': 'own', 'legal.requests.create': 'all' },
};
const KINDS = ['marketing', 'sales', 'brokers', 'inventory', 'property', 'procurement', 'finance', 'website', 'legal', 'hr', 'technical'];
const PEOPLE: Record<string, { own: Record<string, MyWorkspace['permissions']>; facts: MyRoleFacts; noDefaults?: boolean }> = {
  officer: {
    own: { property: { 'pm.properties.view': 'all', 'pm.parties.view': 'all', 'pm.agreements.view': 'all', 'pm.requests.view': 'all', 'pm.requests.manage': 'all', 'pm.history.view': 'all' } },
    facts: { fieldRep: false, salesRole: false, workspaces: ['ws-property'] },
  },
  service: {
    own: { sales: { 'clients.view': 'all', 'clients.edit': 'all', 'followups.view': 'all', 'conversations.view': 'all', 'deals.view': 'all' }, brokers: { 'brokerage.directory.view': 'all' } },
    facts: { fieldRep: false, salesRole: true, workspaces: ['ws-brokers', 'ws-sales'] },
  },
  agent: {
    own: { sales: { 'clients.view': 'own', 'clients.edit': 'own', 'followups.view': 'own', 'conversations.view': 'own' }, brokers: { 'brokerage.directory.view': 'own' } },
    facts: { fieldRep: true, salesRole: true, workspaces: ['ws-brokers', 'ws-sales'] },
  },
  manager: {
    own: { sales: { 'clients.view': 'all', 'clients.edit': 'all', 'followups.view': 'all', 'workspace.reports.view': 'all' } },
    facts: { fieldRep: false, salesRole: true, workspaces: ['ws-sales'] },
  },
  reader: { own: {}, facts: { fieldRep: false, salesRole: false, workspaces: [] } },
  bare: {
    own: { property: { 'pm.properties.view': 'all', 'pm.agreements.view': 'all' } },
    facts: { fieldRep: false, salesRole: false, workspaces: ['ws-property'] },
    noDefaults: true,
  },
  nosales: {
    own: { sales: {} },
    facts: { fieldRep: false, salesRole: true, workspaces: ['ws-sales'] },
    noDefaults: true,
  },
};
const who = PEOPLE[params.get('who') ?? ''] ? params.get('who')! : 'officer';
const person = PEOPLE[who]!;
const access: MyAccess = {
  user_id: ME, is_owner: false, kinds: [],
  model_grants: [
    { model: 'clients', kind: 'sales', view: 'clients.view', edit: 'clients.edit', delete: 'clients.delete', hidden: false, guarded: {} },
    { model: 'followups', kind: 'sales', view: 'followups.view', edit: 'followups.view', delete: 'followups.delete', hidden: false, guarded: {} },
  ],
  workspaces: KINDS.map((kind) => ws(kind, { ...(person.noDefaults ? {} : DEFAULTS[kind] ?? {}), ...(person.own[kind] ?? {}) })),
};

installRoleFactsPreview(person.facts);
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The design preview has no ${name}.`);
});
useAccessStore.setState({ me: access, status: 'ready', error: '' } as never);
useAppStore.setState({
  initialized: true, currentUserId: ME, authUid: ME, authEmail: 'sample.user@example.test', language,
  models: [
    { id: 'model-clients', name: 'clients', label_ar: 'العملاء', label_en: 'Clients', schema: { sections: [] } },
    { id: 'model-followups', name: 'followups', label_ar: 'المتابعات', label_en: 'Follow-ups', schema: { sections: [] } },
  ],
  records: {}, groups: [],
  users: [{ id: ME, name_ar: 'مستخدم تجريبي', name_en: 'Sample user', profile_id: 'sample-team', is_active: true }],
  profiles: [{ id: 'sample-team', name: 'Team member', label_ar: 'عضو الفريق', label_en: 'Team member', is_admin: false, permissions: {}, page_access: {}, model_permissions: [] }],
  previewProfileId: null,
  signOutAndClear: async () => { document.body.dataset.signedOut = 'true'; },
} as never);

/** Where the root sent the person: the address, shown and in data-landed for the check. */
function Landed() {
  const { pathname } = useLocation();
  const ar = useStandardLanguage() === 'ar';
  return <section data-landed={pathname}><h1>{ar ? 'فتح التطبيق على' : 'The app opened on'}</h1><p dir="ltr">{pathname}</p></section>;
}

function Shell() {
  const lang = useStandardLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <div className="design-shell min-h-screen bg-cream-light overflow-x-hidden" data-ready="true" data-who={who}>
      <Sidebar mobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />
      <div className="main-content">
        <p className="design-shell__note">{lang === 'ar' ? 'معاينة محلية · بيانات تجريبية · لا اتصال بالشبكة' : 'Local preview · sample data · no network'}</p>
        <Header onMenuClick={() => setMenuOpen(true)} authAvailable />
        <main className="safe-bottom px-4 md:px-8 py-6">
          <Routes>
            <Route path="/" element={<div data-landed="/"><HomePage /></div>} />
            <Route path="*" element={<Landed />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MemoryRouter initialEntries={['/']}>
      <Shell />
    </MemoryRouter>
  </React.StrictMode>,
);
