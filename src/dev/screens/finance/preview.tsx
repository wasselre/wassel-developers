import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { FinApiContext } from '@/lib/finance/api';
import { useAccessStore } from '@/lib/access/useAccess';
import BillsPage from '@/pages/Finance/BillsPage';
import PaymentsPage from '@/pages/Finance/PaymentsPage';
import { useAppStore } from '@/stores/appStore';
import { ME, buildFinanceFixture, type FinanceRole, type FinanceStatus } from './fixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
// The look the two sections have inside the Finance workspace (FinanceWorkspace imports the same two files).
import '@/pages/Sales/sales.css';
import '@/pages/Sales/salesNav.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The Finance design-standard preview is development-only.');

/*
 * The real Finance «الفواتير» (BillsPage) and «المدفوعات» (PaymentsPage) sections on labelled sample data.
 *   ?screen=bills|payments                  which section (bills by default)
 *   ?status=loading|empty|failed|no-access  the other states (S1–S4)
 *   ?role=manager|ap|treasury               what the database lets the person do (manager by default)
 *   ?procurement=off                        Procurement switched off (manual bills)
 *   ?refuse=1                               every write is refused with the database's words
 *   ?fail=inbox                             only the inbox call fails
 *   ?many=1                                 the bills call returns the server's full 200 rows
 *   ?lang=en                                English
 *   ?bill=<id>, ?register=1                 the bill page and the register form, as the sections use them
 * Nothing reaches Supabase or any network: every request outside this dev server's module files is refused.
 * Each call is kept in window.__financePreviewCalls for the rendered check.
 */
const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') === 'payments' ? 'payments' : 'bills';
const status = (['loading', 'empty', 'failed', 'no-access'] as const).find((s) => s === params.get('status')) ?? 'ready' as FinanceStatus;
const role = (['manager', 'ap', 'treasury'] as const).find((r) => r === params.get('role')) ?? 'manager' as FinanceRole;

const blocked = () => Promise.reject(new Error('The design preview makes no network requests.'));
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return blocked();
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

const calls: Array<{ name: string; args: unknown[] }> = [];
(window as unknown as { __financePreviewCalls: typeof calls }).__financePreviewCalls = calls;
const { api } = buildFinanceFixture({ role, status, procurementLive: params.get('procurement') !== 'off', refuseWrites: params.get('refuse') === '1', manyBills: params.get('many') === '1', failInbox: params.get('fail') === 'inbox', calls });

useAccessStore.setState({ me: { user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [] } as never, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, language: params.get('lang') === 'en' ? 'en' : 'ar' } as never);

function Preview() {
  const language = useAppStore((s) => s.language) === 'en' ? 'en' : 'ar';
  const isAr = language === 'ar';
  return <div className="finance-preview" dir={isAr ? 'rtl' : 'ltr'}>
    <p className="finance-preview__note">{isAr ? 'معاينة على بيانات تجريبية · لا اتصال بالخادم' : 'Preview on sample data · no server'}</p>
    <main className="finance-preview__main"><div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
      <FinApiContext.Provider value={api}>
        <BrowserRouter>
          <Routes>
            <Route path="*" element={screen === 'payments' ? <PaymentsPage /> : <BillsPage />} />
          </Routes>
        </BrowserRouter>
      </FinApiContext.Provider>
    </div></main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
