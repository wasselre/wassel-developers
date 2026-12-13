import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { CollectionsApiContext } from '@/lib/commerce/collections';
import { useAccessStore } from '@/lib/access/useAccess';
import CollectionsPage from '@/pages/Sales/Collections/CollectionsPage';
import LogRequestFlow from '@/pages/Sales/requests/LogRequestFlow';
import DashboardTabs, { type Slots } from '@/pages/Sales/dashboards/DashboardsSection';
import { AdsDaily, AdsOverview, AdsPerAd } from '@/pages/Sales/dashboards/AdsBlocks';
import { KeyMarketing, KeySales, KeyService } from '@/pages/Sales/dashboards/KeyBlocks';
import { recordingDashboardsApi } from './dashboardsFixture';
import { SalesReportPanel } from '@/pages/Sales/salesReports/SalesReports';
import type { SalesData } from '@/pages/Sales/salesReports/metrics';
import { PreviewMenuFrame } from '@/dev/PreviewMenuFrame';
import { useAppStore } from '@/stores/appStore';
import { ME, buildCollectionsFixture, sampleClientsStore, sampleSalesData, previewAccess, type CollectionsRole, type CollectionsStatus, type ReminderCase } from './fixture';
import '@/index.css';
import '@/lib/i18n';
import '@/components/ui/standard/tokens.css';
// The look the section has inside the Sales workspace (SalesWorkspace imports the same file).
import '@/pages/Sales/sales.css';
import './preview.css';

if (!import.meta.env.DEV) throw new Error('The Sales collections and reports design-standard preview is development-only.');

/*
 * The real Sales «التحصيل» (CollectionsPage) on labelled sample data.
 *   ?screen=collections|log-request              «التحصيل» (default), the Sales tools «تسجيل طلب غير مجاب» client step,
 *                                                sales-results = the home page's «نتائج المبيعات» (SalesReportPanel),
 *                                                dashboards = the home page's dashboard tabs (DashboardTabs) with sample blocks
 *   ?status=loading|empty|failed|no-access       the other states (S1–S4)
 *   ?role=manager|agent|viewer|rules             what the person may do (manager by default):
 *                                                agent = own instalments, records payments, no deals;
 *                                                viewer = sees all, records nothing; rules = only the rules
 *   ?refuse=stale|unknown                        every write is refused (worded code / code with no words)
 *   ?many=1                                      230 more instalments, so the server returns 200 and «عرض المزيد» the rest
 *   ?reminders=running|tick_off|failing          the reminders line
 *   ?methods=none                                the collection rules have no payment methods
 *   ?lang=en                                     English
 * Nothing reaches Supabase or any network: every request outside this dev server's module files is refused.
 * Each call is kept in window.__salesreportsPreviewCalls for the rendered check.
 */
const params = new URLSearchParams(window.location.search);
const screen = params.get('screen') ?? 'collections';
const status = (['loading', 'empty', 'failed', 'no-access'] as const).find((s) => s === params.get('status')) ?? 'ready' as CollectionsStatus;
const role = (['manager', 'agent', 'viewer', 'rules'] as const).find((r) => r === params.get('role')) ?? 'manager' as CollectionsRole;
const refuse = (['stale', 'unknown'] as const).find((r) => r === params.get('refuse')) ?? null;
const reminders = (['running', 'tick_off', 'failing'] as const).find((r) => r === params.get('reminders')) ?? 'running' as ReminderCase;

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
(window as unknown as { __salesreportsPreviewCalls: typeof calls }).__salesreportsPreviewCalls = calls;
const { api } = buildCollectionsFixture({ role, status, refuse, many: params.get('many') === '1', reminders, noMethods: params.get('methods') === 'none', calls });

useAccessStore.setState({ me: previewAccess(role), status: 'ready', error: '' });
// «فتح الصفقة» follows the deals page grant (sw_deals): the manager holds it, the others do not.
useAppStore.setState({
  initialized: true, currentUserId: ME, authUid: ME, language: params.get('lang') === 'en' ? 'en' : 'ar',
  users: [{ id: ME, name_ar: 'يوسف (تجربة)', name_en: 'Yousef (sample)', profile_id: 'preview-profile', is_active: true }],
  ...sampleClientsStore(),
  profiles: [{ id: 'preview-profile', name: 'Preview', is_admin: false, permissions: {}, page_access: { sw_deals: role === 'manager' } }],
} as never);

const sales = sampleSalesData();
const dashApi = recordingDashboardsApi(calls);
const placeholder = (label: string) => () => <p className="salesreports-preview__note">{label} · {'بيانات تجريبية'}</p>;
const slots: Slots = {
  sales_results: () => <SalesResults isAr={params.get('lang') !== 'en'} />, calls: placeholder('تقرير المكالمات'), whatsapp: placeholder('تقرير واتساب'), waiting: placeholder('ينتظر رداً'),
  key_service: (p) => <KeyService period={p} api={dashApi} />, key_sales: (p) => <KeySales period={p} api={dashApi} />, key_marketing: (p) => <KeyMarketing period={p} api={dashApi} />,
  ads_overview: (p, o) => <AdsOverview period={p} api={dashApi} campaign={o?.campaign ?? null} />, ads_per_ad: (p, o) => <AdsPerAd period={p} api={dashApi} campaign={o?.campaign ?? null} />,
  ads_daily: (p, o) => <AdsDaily period={p} api={dashApi} campaign={o?.campaign ?? null} />,
};
function SalesResults({ isAr }: { isAr: boolean }) {
  return <SalesReportPanel data={sales.data as unknown as SalesData} isAr={isAr} names={sales.names} projects={sales.projects} reasons={Object.fromEntries(Object.entries(sales.reasons).map(([key, name]) => [key, name[isAr ? 0 : 1]]))} />;
}

function Preview() {
  const language = useAppStore((s) => s.language) === 'en' ? 'en' : 'ar';
  const isAr = language === 'ar';
  return <div className="salesreports-preview" dir={isAr ? 'rtl' : 'ltr'}>
    <p className="salesreports-preview__note">{isAr ? 'معاينة على بيانات تجريبية · لا اتصال بالخادم' : 'Preview on sample data · no server'}</p>
    <BrowserRouter><PreviewMenuFrame className="salesreports-preview__main"><div className="app-sales app-sales-workspace" dir={isAr ? 'rtl' : 'ltr'}>
      <CollectionsApiContext.Provider value={api}>
          <Routes>
            <Route path="*" element={screen === 'log-request'
              ? <LogRequestFlow onClose={() => calls.push({ name: 'close', args: [] })} />
              : screen === 'sales-results' ? <SalesResults isAr={isAr} />
                : screen === 'dashboards' ? <DashboardTabs api={dashApi} slots={slots} />
                : <CollectionsPage />} />
          </Routes>
      </CollectionsApiContext.Provider>
    </div></PreviewMenuFrame></BrowserRouter>
  </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
