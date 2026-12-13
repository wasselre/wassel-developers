import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import MyClientsPage from '@/pages/Sales/MyClientsPage';
import ClientsListPage from '@/pages/Clients/ClientsListPage';
import ClientDetailPage from '@/pages/Clients/ClientDetailPage';
import { PreviewMenuFrame } from './PreviewMenuFrame';
import { clientPaginationFixture } from './clientPaginationFixture';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');
// ?retired=1 (&lang=en, &menu=open): thirty clients, four of them retired: one with a day soon, one far away, two with none.
const params = new URLSearchParams(location.search);
const retiredSample = params.get('retired') === '1';
const fixture = clientPaginationFixture(retiredSample ? 30 : undefined);
if (retiredSample) {
  const year = new Date().getFullYear();
  const days = [`${year + 1}-06-01`, null, `${year + 3}-01-15`, undefined];
  fixture.records[fixture.model('clients').id]!.slice(0, days.length).forEach((client, i) => Object.assign(client.data, { is_retired: true, retired_at: '2026-10-07T06:00:00Z',
    retired_reason: 'manual', ...(days[i] === undefined ? {} : { retired_note: 'Synthetic', retired_by: client.data.client_owner }), ...(days[i] ? { retired_return_on: days[i] } : {}) }));
}
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname.startsWith('/api/')) return Promise.resolve(new Response(JSON.stringify({ changes: [], registrations: [], events: [], messages: [] }), { headers: { 'Content-Type': 'application/json' } }));
  if (url.origin !== location.origin) return Promise.reject(new Error('Synthetic preview blocks remote requests.'));
  return originalFetch(input, init);
};
useAppStore.setState({ initialized: true, models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
  currentUserId: fixture.currentUserId, language: params.get('lang') === 'en' ? 'en' : 'ar',
  saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'Synthetic preview: writes disabled.' }),
  loadChatsFromHaberchat: async () => {}, subscribeToAllChats: () => {}, unsubscribeFromAllChats: () => {} });

function Preview() {
  const language = useAppStore(s => s.language);
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, [language]);
  return <HashRouter>
    <div className="flex flex-wrap items-center justify-between gap-3 bg-chocolate px-4 py-3 text-sm text-white">
      <span>LOCAL PREVIEW · 11,257 SYNTHETIC CLIENTS · NO LIVE ACTIONS</span>
      <div className="flex gap-4"><Link to="/sales-workspace/clients">Sales clients</Link><Link to="/model/clients">Client directory</Link>
        <button onClick={() => useAppStore.setState(s => ({ language: s.language === 'ar' ? 'en' : 'ar' }))}>العربية / English</button></div>
    </div>
    <Routes><Route path="/sales-workspace/clients" element={<MyClientsPage />} /><Route path="/model/clients" element={<PreviewMenuFrame className=""><ClientsListPage /></PreviewMenuFrame>} />
      <Route path="/model/clients/:recordId" element={<ClientDetailPage />} /><Route path="*" element={<Navigate to="/sales-workspace/clients" replace />} /></Routes>
  </HashRouter>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
