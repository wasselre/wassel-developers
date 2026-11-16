// Sales V1 S3 local preview: Settings → WhatsApp → Add a line, with the automatic Wassel-line setup, on sample
// data with no database and no network. ?lang=en, ?state=new|waiting|wrongcode|checking|pin|wrongpin|wrong|expired|help|live.
// A code or PIN typed here goes nowhere: the stand-in API only moves the sample order to its next state.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { isSupabaseConfigured } from '@/lib/supabase';
import type { LineOrderApi } from '@/lib/whatsappLineOrders/client';
import type { WhatsAppLineOrder, WhatsAppLineOrderList, WhatsAppLineOrderState } from '@/lib/whatsappLineOrders/types';
import WhatsAppAddLinePanel from '@/pages/Settings/components/WhatsAppAddLinePanel';
import '@/index.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');

const params = new URLSearchParams(location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const state = params.get('state') ?? 'waiting';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STATES: Record<string, { state: WhatsAppLineOrderState; attempts?: number; pins?: number; reason?: string; entry?: 'app' | 'person' }> = {
  waiting: { state: 'waiting_for_code' },
  wrongcode: { state: 'waiting_for_code', attempts: 1, reason: 'wrong_code' },
  wrongpin: { state: 'pin_needed', pins: 1 },
  checking: { state: 'code_checking' },
  pin: { state: 'pin_needed' },
  wrong: { state: 'wrong_code', attempts: 1, reason: 'wrong_code' },
  expired: { state: 'code_expired', reason: 'code_expired' },
  help: { state: 'needs_help', reason: 'automation:enter_number:unexpected_screen', entry: 'person' },
  live: { state: 'live' },
};
const pick = STATES[state];
const order: WhatsAppLineOrder | null = pick ? {
  id: id(301), kind: 'wassel', state: pick.state, phone_e164: '+966555000111', connection_session: null,
  code_entry: pick.entry ?? 'app', wallet_subscription_ref: null, requested_by: id(1),
  risk_notice_accepted_at: '2026-11-16T07:00:00Z', attempts: pick.attempts ?? 0, wrong_pins: pick.pins ?? 0, failure_reason: pick.reason ?? null,
  last_event_id: null, created_at: '2026-11-16T07:00:00Z', updated_at: '2026-11-16T07:05:00Z',
} : null;
let list: WhatsAppLineOrderList = {
  orders: order ? [order] : [],
  settings: {
    ordering_enabled: true, new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5,
    project_sends_per_hour: 30, included_proxy_gb: 5, grace_days: 7, caps_version: 3, updated_at: '2026-11-16T07:00:00Z',
  },
  prices: { wassel: 150, official: null },
  line_caps: state === 'live' ? { '+966555000111': { new_contact_daily_cap: 12, gentle_period_days: 14, gentle_new_contact_daily_cap: 4, project_sends_per_hour: 10, included_proxy_gb: 5, grace_days: 7 } } : {},
  wassel_module_on: true, line_service_available: true, line_service_automation: true,
};
const move = (next: WhatsAppLineOrderState) => {
  const current = list.orders[0]!;
  const updated = { ...current, state: next, updated_at: new Date().toISOString() };
  list = { ...list, orders: [updated] };
  return { order: updated };
};
const api: LineOrderApi = {
  list: async () => structuredClone(list),
  get: async () => structuredClone(list.orders[0]!),
  create: async (_kind, phone) => {
    const created: WhatsAppLineOrder = { ...(order ?? STATIC_ORDER), id: id(302), state: 'ordered', phone_e164: phone.startsWith('+') ? phone : '+966555000222', failure_reason: null };
    list = { ...list, orders: [created, ...list.orders] };
    return { order: created };
  },
  cancel: async () => move('cancelled'),
  sendCode: async () => move('code_checking'),
  sendPin: async () => move('code_checking'),
  pinForgotten: async () => ({ order: { ...move('needs_help').order, code_entry: 'person', failure_reason: 'automation:type_pin:pin_forgotten' } }),
};
const STATIC_ORDER: WhatsAppLineOrder = {
  id: id(302), kind: 'wassel', state: 'ordered', phone_e164: '+966555000222', connection_session: null, code_entry: 'app',
  wallet_subscription_ref: null, requested_by: id(1), risk_notice_accepted_at: null, attempts: 0, failure_reason: null,
  last_event_id: null, created_at: '2026-11-16T07:00:00Z', updated_at: '2026-11-16T07:00:00Z',
};

const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'The preview does not simulate this route.' }), { status: 404 });
  if (url.origin !== location.origin) throw new Error('Synthetic preview blocks remote requests.');
  return originalFetch(input, init);
};

const me: MyAccess = {
  user_id: id(1), is_owner: false, kinds: [], model_grants: [],
  workspaces: [{ id: id(21), kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false,
    permissions: { 'whatsapp.lines.order': 'all', 'whatsapp.lines.cancel': 'all' } }],
} as unknown as MyAccess;
useAccessStore.setState({ me, status: 'ready', error: '' });
void i18n.changeLanguage(language);
useAppStore.setState({ initialized: true, language });
document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
document.documentElement.lang = language;

function Preview() {
  return (
    <div className="min-h-screen" style={{ background: '#F8F5E9' }}>
      <p className="px-4 py-2 text-sm font-bold" style={{ background: '#302820', color: '#F8F5E9' }}>LOCAL PREVIEW · SAMPLE DATA · NO LIVE ACTIONS</p>
      <main className="px-4 pt-6 pb-10 md:px-8">
        <WhatsAppAddLinePanel api={api} initialData={structuredClone(list)} usage={null} />
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
