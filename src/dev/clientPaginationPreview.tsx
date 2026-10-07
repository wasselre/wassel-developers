import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import MyClientsPage from '@/pages/Sales/MyClientsPage';
import ClientsListPage from '@/pages/Clients/ClientsListPage';
import ClientDetailPage from '@/pages/Clients/ClientDetailPage';
import { clientPaginationFixture } from './clientPaginationFixture';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');
const fixture = clientPaginationFixture();
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname.startsWith('/api/')) return Promise.resolve(new Response(JSON.stringify({ changes: [], registrations: [], events: [], messages: [] }), { headers: { 'Content-Type': 'application/json' } }));
  if (url.origin !== location.origin) return Promise.reject(new Error('Synthetic preview blocks remote requests.'));
  return originalFetch(input, init);
};
useAppStore.setState({ initialized: true, models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
  currentUserId: fixture.currentUserId, language: 'ar',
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
    <Routes><Route path="/sales-workspace/clients" element={<MyClientsPage />} /><Route path="/model/clients" element={<ClientsListPage />} />
      <Route path="/model/clients/:recordId" element={<ClientDetailPage />} /><Route path="*" element={<Navigate to="/sales-workspace/clients" replace />} /></Routes>
  </HashRouter>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
