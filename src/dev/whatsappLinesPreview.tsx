/**
 * Settings → WhatsApp → Lines with sample data and no database or network (owner UI rules, 10 Dec 2026).
 *   ?lang=en                         English (Arabic by default)
 *   ?lines=new|draft|pairing|working|two   the company's cloud-phone lines (two: one working, one waiting to link)
 *   ?alerts=none|some                who is told when a line drops
 *   ?tab=…&section=…                 the address inside the page
 * The line setup, the add-a-line panel and the line alerts are the real panels on in-memory stand-ins; the other
 * sections and tabs are sample cards. A step pressed here only moves the sample line.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { APP_FRAME_CLASS, APP_MAIN_CLASS } from '@/components/layout/appFrame';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import type { Profile, User } from '@/types';
import { isSupabaseConfigured } from '@/lib/supabase';
import SettingsTabsShell from '@/pages/Settings/components/SettingsTabsShell';
import WhatsAppSetupPanel, { type SetupServices } from '@/pages/Settings/components/WhatsAppSetupPanel';
import WhatsAppLineAlertsPanel from '@/pages/Settings/components/WhatsAppLineAlertsPanel';
import WhatsAppAddLinePanel from '@/pages/Settings/components/WhatsAppAddLinePanel';
import { WHATSAPP_TAB_ALIASES, WHATSAPP_TITLE, whatsappTabs, type WhatsAppAccess, type WhatsAppPanel } from '@/pages/Settings/WhatsAppSettingsPage';
import type { WhatsAppDraft } from '@/lib/whatsappSetup/config';
import type { LineAlertSettings, LineAlertsApi } from '@/lib/whatsappLine/client';
import type { LineOrderApi } from '@/lib/whatsappLineOrders/client';
import type { WhatsAppLineOrderList } from '@/lib/whatsappLineOrders/types';
import '@/index.css';
import i18n from '@/lib/i18n';
import '@/components/ui/standard/tokens.css';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');

const params = new URLSearchParams(location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const ar = language === 'ar';
const originalFetch = window.fetch.bind(window);
// A stand-in for the line gateway (/api/whatsapp/session): connected lines answer WORKING, others STOPPED; linking
// moves a line to SCAN_QR_CODE, gives a sample code and a drawn QR, and stopping returns it to STOPPED. Nothing leaves.
const gateway = new Map<string, string>();
const gatewayState = (session: string) => gateway.get(session) ?? (rows.find((r) => r.session_name === session)?.inbound_enabled ? 'WORKING' : 'STOPPED');
const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const sampleQr = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7 7" shape-rendering="crispEdges"><rect width="7" height="7" fill="#fff"/><path d="M0 0h3v3H0zM4 0h3v3H4zM0 4h3v3H0zM4 4h1v1H4zM6 5h1v2H6zM5 6h1v1H5z" fill="#302820"/></svg>';
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.origin === location.origin && url.pathname === '/api/whatsapp/session') {
    if ((init?.method ?? 'GET') === 'GET') {
      const session = url.searchParams.get('session') ?? '';
      if (url.searchParams.get('mode') === 'qr') return new Response(new Blob([sampleQr], { type: 'image/svg+xml' }));
      const status = gatewayState(session);
      return answer({ name: session, status, me: status === 'WORKING' ? { id: '966550001234@c.us', pushName: ar ? 'شركة نموذج' : 'Sample company' } : null });
    }
    const { session, action } = JSON.parse(String(init?.body ?? '{}')) as { session: string; action: string };
    if (action === 'request-code') return answer({ code: 'ABCD-1234' });
    if (action === 'activate') return answer(await setup.activate(session));
    gateway.set(session, action === 'stop-pairing' ? 'STOPPED' : 'SCAN_QR_CODE');
    return answer({ name: session, status: gatewayState(session), me: null });
  }
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) throw new Error('The preview makes no network requests.');
  return originalFetch(input, init);
};
document.documentElement.lang = language;
document.documentElement.dir = ar ? 'rtl' : 'ltr';
void i18n.changeLanguage(language);

const at = '2026-12-01T09:00:00Z';
const profile = { id: 'p1', label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [], created_at: at, updated_at: at } as unknown as Profile;
const user = { id: 'u1', name_ar: 'مالك الشركة · نموذج', name_en: 'Company owner · sample', email: 'sample@example.invalid', profile_id: 'p1', role_assignments: [], is_active: true, created_at: at, updated_at: at } as unknown as User;
useAppStore.setState({ language, initialized: true, currentUserId: user.id, users: [user], profiles: [profile], loadWhatsAppNumbers: async () => undefined } as never);
const owner: MyAccess = { user_id: 'u1', is_owner: true, kinds: [], model_grants: [], workspaces: [] } as unknown as MyAccess;
useAccessStore.setState({ me: owner, status: 'ready', error: '', load: async () => {} } as never);

// ---- The company's cloud-phone lines.
const base = (patch: Partial<WhatsAppDraft>): WhatsAppDraft => ({ session_name: 'app_sample_sales', expected_phone: '+966550001234', purpose: 'sales', label_ar: 'المبيعات', label_en: 'Sales',
  pairing_enabled: false, inbound_enabled: false, version: 2, provider: 'waha', owner_user_id: null, ...patch });
const LINES: Record<string, WhatsAppDraft[]> = {
  new: [],
  draft: [base({})],
  pairing: [base({ pairing_enabled: true })],
  working: [base({ pairing_enabled: true, inbound_enabled: true })],
  two: [base({ pairing_enabled: true, inbound_enabled: true }), base({ session_name: 'app_operations', purpose: 'operations', label_ar: 'العمليات', label_en: 'Operations', expected_phone: '+966550009876' })],
};
let rows: WhatsAppDraft[] = structuredClone(LINES[params.get('lines') ?? 'draft'] ?? LINES.draft ?? []);
const keep = (saved: WhatsAppDraft) => { rows = [...rows.filter((r) => r.session_name !== saved.session_name), saved]; return saved; };
const setup: SetupServices = {
  load: async () => structuredClone(rows),
  loadLines: async () => structuredClone(rows),
  save: async (d) => keep({ ...d, version: d.version + 1, pairing_enabled: false }),
  setPairing: async (d, enabled) => keep({ ...d, version: d.version + 1, pairing_enabled: enabled, inbound_enabled: false }),
  activate: async (session) => keep({ ...rows.find((r) => r.session_name === session)!, inbound_enabled: true }),
};

// ---- Who is told when a line drops.
const people = [
  { id: 'p-1', name_ar: 'مشرف المبيعات · نموذج', name_en: 'Sales supervisor · sample' },
  { id: 'p-2', name_ar: 'مدير التقنية · نموذج', name_en: 'Technical manager · sample' },
  { id: 'p-3', name_ar: 'موظف مبيعات أول · نموذج', name_en: 'Senior salesperson · sample' },
  { id: 'p-4', name_ar: 'موظف مبيعات ثانٍ · نموذج', name_en: 'Second salesperson · sample' },
  { id: 'p-5', name_ar: 'مدير العمليات · نموذج', name_en: 'Operations manager · sample' },
  { id: 'p-6', name_ar: 'مسؤول خدمة العملاء · نموذج', name_en: 'Customer care lead · sample' },
];
let alerts: LineAlertSettings = { recipient_user_ids: params.get('alerts') === 'none' ? [] : ['p-1', 'p-2'], grace_minutes: 3, version: 1, people };
const alertsApi: LineAlertsApi = {
  load: async () => structuredClone(alerts),
  save: async (ids, grace, version) => { alerts = { ...alerts, recipient_user_ids: ids, grace_minutes: grace, version: version + 1 }; return structuredClone(alerts); },
};

// ---- Add a line: ordering on, nothing ordered yet.
const orders: WhatsAppLineOrderList = {
  orders: [],
  settings: { ordering_enabled: true, new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5, project_sends_per_hour: 30, included_proxy_gb: 5, grace_days: 7, caps_version: 3, updated_at: at },
  prices: { wassel: 150, official: null }, line_caps: {}, wassel_module_on: true, line_service_available: true, line_service_automation: true,
} as unknown as WhatsAppLineOrderList;
const orderApi = { list: async () => structuredClone(orders) } as unknown as LineOrderApi;

const can: WhatsAppAccess = {
  connect: true, assignLines: true, alerts: true, assistant: true, orderLines: true, cancelLines: true, viewUsage: true, official: true,
  templates: true, tags: true, flows: true, broadcasts: true, lineOrderService: true,
};
const STAND_IN: Partial<Record<WhatsAppPanel, { ar: string; en: string }>> = {
  official: { ar: 'الخطوط الرسمية على منصة ميتا (لم تتغير)', en: "Official lines on Meta's platform (unchanged)" },
  templates: { ar: 'قوالب الرسائل', en: 'Message templates' }, tags: { ar: 'الوسوم', en: 'Tags' },
  broadcasts: { ar: 'الرسائل الجماعية', en: 'Broadcasts' }, flows: { ar: 'المسارات الآلية', en: 'Flows' }, ai: { ar: 'مساعد واتساب', en: 'WhatsApp assistant' },
};
function panel(id: WhatsAppPanel) {
  if (id === 'numbers') return <WhatsAppSetupPanel services={setup} />;
  if (id === 'alerts') return <WhatsAppLineAlertsPanel api={alertsApi} />;
  if (id === 'add-line') return <WhatsAppAddLinePanel api={orderApi} initialData={structuredClone(orders)} usage={null} />;
  const s = STAND_IN[id]!;
  return <div className="settings-std__empty" data-panel={id}><h3 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>{ar ? s.ar : s.en}</h3></div>;
}

const inner = new URLSearchParams();
for (const key of ['tab', 'section']) { const v = params.get(key); if (v) inner.set(key, v); }
const start = `/settings/whatsapp${inner.size ? `?${inner}` : ''}`;

createRoot(document.getElementById('root')!).render(<React.StrictMode>
  <MemoryRouter initialEntries={[start]}>
    <div className={APP_FRAME_CLASS} data-frame="app">
      <div className="main-content">
        <main className={APP_MAIN_CLASS}>
          <Routes>
            <Route path="/settings/whatsapp" element={<SettingsTabsShell titleAr={WHATSAPP_TITLE.ar} titleEn={WHATSAPP_TITLE.en} descAr={WHATSAPP_TITLE.descAr} descEn={WHATSAPP_TITLE.descEn}
              aliases={WHATSAPP_TAB_ALIASES} tabs={whatsappTabs(can, panel)} />} />
            <Route path="*" element={<p>{ar ? 'صفحة أخرى' : 'Another page'}</p>} />
          </Routes>
        </main>
      </div>
    </div>
  </MemoryRouter>
</React.StrictMode>);
