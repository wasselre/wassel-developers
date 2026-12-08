import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, useNavigate } from 'react-router-dom';
import DashboardTabs, { type Slots } from '@/pages/Sales/dashboards/DashboardsSection';
import { KeyMarketing, KeySales, KeyService } from '@/pages/Sales/dashboards/KeyBlocks';
import { AdsDaily, AdsOverview, AdsPerAd } from '@/pages/Sales/dashboards/AdsBlocks';
import { newBlocks, defaultSettings } from '@/lib/dashboards/blocks';
import type { Dashboard, DashboardsApi } from '@/lib/dashboards/client';
import { DASHBOARD_READERS, DashboardReadersContext } from '@/pages/Sales/dashboards/dashboardReaders';
import { recordingDashboardsApi } from '@/dev/screens/salesreports/dashboardsFixture';
import { previewAccess, sampleClientsStore, ME } from '@/dev/screens/salesreports/fixture';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { HomeGreeting } from '@/pages/Home/HomeOverview';
import { CREATE_MODELS, withCreateKeys } from '@/dev/screens/home/createKeys';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Local design preview only.');
const params = new URLSearchParams(location.search), language = params.get('lang') === 'en' ? 'en' : 'ar';
document.documentElement.lang = language; document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
// The manager may create clients and follow-ups, so the greeting keeps both quick actions (createKeys.ts).
useAccessStore.setState({ me: withCreateKeys(previewAccess('manager')), status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, authUid: ME, language,
  users: [{ id: ME, name_ar: 'شخص تجريبي', name_en: 'Synthetic person', profile_id: 'dashboard-preview-profile', is_active: true }],
  ...sampleClientsStore(), models: [...sampleClientsStore().models, CREATE_MODELS[1]!], profiles: [{ id: 'dashboard-preview-profile', name: 'Synthetic profile', is_admin: false, permissions: {}, page_access: {} }],
} as never);
const calls: Array<{ name: string; args: unknown[] }> = [];
const original = recordingDashboardsApi(calls);
const sharedCards = newBlocks(['sales_funnel']), sharedSettings = defaultSettings('sales');
const control = { pendingReads: 0, failReads: params.get('status') === 'failed', nextWrite: '', nextRead: params.get('status') === 'denied' ? 'denied' : '', freshNames: false, omitClient: '' as string, cardGate: null as Promise<void> | null, holdWrite: false, release: () => undefined as void };
const writes = new Set(['save', 'remove', 'pin', 'pinOrder']);
const api = new Proxy(original, { get(target, key) {
  const fn = target[key as keyof DashboardsApi];
  return async (...args: unknown[]) => {
    const method = String(key), write = writes.has(method);
    if (write) {
      const mode = control.nextWrite; control.nextWrite = '';
      calls.push({ name: `attempt.${method}`, args: JSON.parse(JSON.stringify(args)) });
      if (control.holdWrite) { control.holdWrite = false; await new Promise<void>((resolve) => { control.release = resolve; }); }
      if (mode === 'before') throw new Error('Synthetic missing response');
      if (mode === 'refused') throw new Error('WS422 invalid_dashboard');
      if (mode === 'denied') throw new Error('permission_required');
      const ack = await (fn as (...values: unknown[]) => Promise<unknown>)(...args);
      if (mode === 'after') throw new Error('Synthetic missing response');
      return ack;
    }
    if (useAppStore.getState().currentUserId !== ME && ['list', 'pins'].includes(method)) return [];
    if (control.failReads && ['list', 'pins', 'options'].includes(method)) throw new Error('Synthetic failed read');
    if (control.nextRead && ['list', 'pins', 'options'].includes(method)) {
      const mode = control.nextRead; control.nextRead = ''; throw new Error(mode === 'denied' ? 'permission_required' : 'Synthetic failed read');
    }
    if (params.get('status') === 'loading') return new Promise(() => undefined);
    if (params.get('status') === 'empty' && (method === 'list' || method === 'pins')) return [];
    control.pendingReads++;
    let result: unknown;
    try { if (method === 'card' && control.cardGate) await control.cardGate; result = await (fn as (...values: unknown[]) => Promise<unknown>)(...args); } finally { control.pendingReads--; }
    if (method === 'drill' && control.omitClient) { const page = result as { total: number; clients: Array<{ client_id: string }> }; result = { ...page, total: page.total - 1, clients: page.clients.filter(client => client.client_id !== control.omitClient) }; }
    if (method === 'drill' && control.freshNames) { const page = result as { clients: Array<{ name: string | null }> }; result = { ...page, clients: page.clients.map(client => ({ ...client, name: `Fresh ${client.name}` })) }; }
    if (method === 'list') return (result as Dashboard[]).map((row) => row.mine ? row : { ...row, cards: sharedCards, settings: sharedSettings });
    return result;
  };
} }) as DashboardsApi;
const readers = { ...DASHBOARD_READERS,
  links: async () => ({ can_manage: false, links: Array.from({ length: 12 }, (_, index) => ({
    id: `synthetic-ad-${index}`, meta_ad_id: `synthetic-meta-${index}`, label: `Synthetic linked ad ${index + 1}`, active: true,
    project_id: null, project_name: null, campaign_id: index < 6 ? 'c1' : 'c2', campaign_name: index < 6 ? 'Synthetic campaign 1' : 'Synthetic campaign 2',
    ad_row_id: null, ad_name: null, ad_set_name: null, in_app: false, updated_at: new Date().toISOString(), leads: index, contacts: index + 1, new_clients: 0, tasks: 0, last_at: null,
  })) }),
  spend: async () => ({ spend: 450, days: 7, currency: 'SAR', updated_at: new Date().toISOString(), covered: true, scope: 'chosen' as const }),
};
Object.assign(window, { dashboardCalls: calls, dashboardControl: control, dashboardInitialActor: ME, dashboardActor: (id: string) => {
  useAppStore.setState({ currentUserId: id, authUid: id } as never);
  useAccessStore.setState({ me: withCreateKeys({ ...previewAccess('manager'), user_id: id }), status: 'ready' });
} });
const placeholder = () => <p>{language === 'ar' ? 'تقرير تجريبي فقط' : 'Synthetic report only'}</p>;
const slots: Slots = {
  sales_results: placeholder, calls: placeholder, whatsapp: placeholder, waiting: placeholder,
  key_service: (period) => <KeyService period={period} api={api} />, key_sales: (period) => <KeySales period={period} api={api} />, key_marketing: (period) => <KeyMarketing period={period} api={api} />,
  ads_overview: (period, options) => <AdsOverview period={period} api={api} campaign={options?.campaign ?? null} />,
  ads_per_ad: (period, options) => <AdsPerAd period={period} api={api} campaign={options?.campaign ?? null} />,
  ads_daily: (period, options) => <AdsDaily period={period} api={api} campaign={options?.campaign ?? null} />,
};
function RoutedRecord() { const navigate = useNavigate(); return <section data-dashboard-record><h1>Synthetic client record</h1><button type="button" onClick={() => navigate(-1)}>Back to dashboards</button></section>; }
function DashboardHome() { return <TaskPageBoundary><HomeGreeting /><DashboardTabs api={api} slots={slots} /></TaskPageBoundary>; }
createRoot(document.getElementById('root')!).render(<React.StrictMode><BrowserRouter><main style={{ padding: 16 }} dir={language === 'ar' ? 'rtl' : 'ltr'}>
  <DashboardReadersContext.Provider value={readers}><Routes><Route path="/model/:model/:id" element={<RoutedRecord />} /><Route path="*" element={<DashboardHome />} /></Routes></DashboardReadersContext.Provider>
</main></BrowserRouter></React.StrictMode>);
