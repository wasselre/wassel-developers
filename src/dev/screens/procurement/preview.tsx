import React from 'react';
import { settingsFixture } from './settingsFixture';
import { createRoot } from 'react-dom/client';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { ProcApiContext } from '@/lib/procurement/api';
import OrdersPage from '@/pages/Procurement/OrdersPage';
import ProcurementWorkspace from '@/pages/Procurement/ProcurementWorkspace';
import RequestsPage from '@/pages/Procurement/RequestsPage';
import { PROCUREMENT_SECTIONS } from '@/pages/Procurement/sections';
import { useAppStore } from '@/stores/appStore';
import { buildProcFixture, type ProcRole, type ProcStatus } from './fixture';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The Procurement design preview is development-only.');

/*
 * The real Procurement requests page (RequestsPage) and orders page (OrdersPage) on labelled sample data.
 *   ?screen=requests|orders                   which screen (requests by default)
 *   ?frame=today|requests|packages|orders|suppliers|approvals|settings
 *                                             the real workspace (ProcurementWorkspace) on that section: the shared
 *                                             section bar (WorkspaceFrame) in the workspace wrapper, as in the app
 *   ?status=loading|failed|empty              the other states (S1–S3); no access is the route guard's (S4)
 *   ?role=manager|buyer|approver|requester|inspector
 *   ?fail=1                                   every action is refused, to show the failure banners
 *   ?lang=en                                  English
 * Nothing here reaches Supabase or any network: every request outside this page's own files is refused.
 * Each action is kept in window.__procPreview.calls for the rendered check.
 */
const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') === 'orders' ? 'orders' : 'requests';
const statuses: ProcStatus[] = ['loading', 'failed', 'empty'];
const status: ProcStatus = statuses.find((value) => value === params.get('status')) ?? 'ready';
const roles: ProcRole[] = ['manager', 'buyer', 'approver', 'requester', 'inspector'];
const role: ProcRole = roles.find((value) => value === params.get('role')) ?? 'manager';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const frame = PROCUREMENT_SECTIONS.find((section) => section.id === params.get('frame'))?.id ?? null;

const blocked = () => Promise.reject(new Error('The Procurement preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  // Only this dev server's own module files load; the app's API and every other origin are refused.
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The Procurement preview opens no sockets.');
  }
} as unknown as typeof WebSocket;
window.open = () => null;

const fixture = buildProcFixture({ status, role, fail: params.get('fail') === '1' });
installAccessPreviewRpc(async (name) => {
  if (name === 'app_access_me') return fixture.access;
  if (name === 'app_modules_me') return [];
  throw new Error(`The Procurement preview has no ${name}.`);
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: fixture.me.id, authUid: fixture.me.id, language,
  users: [{ id: fixture.me.id, name_ar: fixture.me.name, name_en: fixture.me.name_en, profile_id: 'qa', is_active: true }],
  // The workspace's sections open by the role's workspace keys (PAGE_GRANTS), read through this profile.
  profiles: [{ id: 'qa', name: 'qa', is_admin: false, page_access: {} }] } as never);
const settingsDepth = frame === 'settings' ? settingsFixture(params, fixture.api, fixture.calls, fixture.me) : null;
(window as unknown as { __procPreview: unknown }).__procPreview = { calls: fixture.calls, settings: settingsDepth?.controls };
Object.assign(window, { procSettingsSetActor: (who: string) => {
  const users = useAppStore.getState().users;
  const template = users.find((user) => user.id === fixture.me.id);
  useAppStore.setState({ currentUserId: who, authUid: who, users: users.some((user) => user.id === who) || !template ? users : [...users, { ...template, id: who, name_ar: 'شخص تجريبي آخر', name_en: 'Another synthetic person' }] });
  useAccessStore.setState({ me: fixture.access ? { ...fixture.access, user_id: who } : null });
} });

function PreviewNavigation() {
  const navigate = useNavigate();
  React.useEffect(() => { Object.assign(window, { procPreviewNavigate: navigate }); }, [navigate]);
  return null;
}

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <div className={`proc-preview proc-preview--${narrow ? 'phone' : 'computer'}`} dir={standardDirection(lang)} lang={lang} data-screen={frame ?? screen} data-status={status}>
      <p className="proc-preview__note">
        {lang === 'ar' ? `معاينة محلية · بيانات تجريبية · الدور: ${role} · لا اتصال بالشبكة` : `Local preview · sample data · role: ${role} · no network`}
      </p>
      <main className="proc-preview__main">
        <ProcApiContext.Provider value={settingsDepth?.api ?? fixture.api}>
          {frame
            ? <MemoryRouter initialEntries={[`/procurement/${frame}`]}>
                <PreviewNavigation /><Routes><Route path="/procurement/:section" element={<ProcurementWorkspace />} /></Routes>
              </MemoryRouter>
            : screen === 'orders' ? <OrdersPage /> : <RequestsPage />}
        </ProcApiContext.Provider>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
