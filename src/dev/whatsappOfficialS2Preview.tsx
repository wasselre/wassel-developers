// Sales V1 S2 local preview: the official sign-up readiness card and Broadcasts with Meta spend
// (route 3), on sample data with no database and no network. ?lang=en, ?state=waiting|ready|failed,
// ?spend=failed, ?results=failed, ?screen=readiness|broadcasts.
import React from 'react';
import { createRoot } from 'react-dom/client';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { isSupabaseConfigured } from '@/lib/supabase';
import { whatsappCloudCapability } from '@/lib/isolation/whatsappCloud';
import { setPreviewBackend } from '@/lib/whatsappCloud/client';
import type { Readiness } from '@/lib/whatsappCloud/readiness';
import { isRetryable, type BroadcastRecipient } from '@/lib/whatsappCloud/broadcastResults';
import OfficialReadinessCard from '@/pages/WhatsAppCloud/OfficialReadinessCard';
import BroadcastsPage from '@/pages/WhatsAppCloud/BroadcastsPage';
import '@/index.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');

type Row = Record<string, unknown>;
const params = new URLSearchParams(location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const state = params.get('state') ?? 'waiting';
const screen = params.get('screen') ?? 'readiness';
const WABA = '200000000000001';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const READINESS: Record<string, Readiness> = {
  waiting: {
    checked_at: new Date().toISOString(), ready_to_switch_on: false, signup_on: false,
    items: [
      { key: 'secrets', state: 'missing', missing: ['APP_WHATSAPP_LINE_SERVICE_KEY'] },
      { key: 'settings', state: 'missing', missing: ['VITE_WA_CLOUD_CONFIG_ID', 'APP_WHATSAPP_CONTROL_URL'] },
      { key: 'exchange', state: 'waiting', detail: { needs_settings: true } },
      { key: 'webhook', state: 'ready', detail: { verify_answers: true, inbound_on: true, callback_fits: true } },
      { key: 'migrations', state: 'ready', detail: { files: [{ file: '20261112700600_whatsapp_cloud_signup.sql', applied: true }, { file: '20261112700700_whatsapp_cloud_bsuid_threads.sql', applied: true }] } },
      { key: 'switches', state: 'waiting', detail: { signup: false, service_signup: false } },
    ],
  },
  ready: {
    checked_at: new Date().toISOString(), ready_to_switch_on: true, signup_on: false,
    items: [
      { key: 'secrets', state: 'ready', missing: [] },
      { key: 'settings', state: 'ready', missing: [] },
      { key: 'exchange', state: 'ready', detail: { reachable: true, key: 'verified', exchange_enabled: true } },
      { key: 'webhook', state: 'ready', detail: { verify_answers: true, inbound_on: true, callback_fits: true } },
      { key: 'migrations', state: 'ready', detail: { files: [{ applied: true }, { applied: true }] } },
      { key: 'switches', state: 'waiting', detail: { signup: false } },
    ],
  },
};
const loadReadiness = async (): Promise<Readiness> => {
  await new Promise((resolve) => setTimeout(resolve, 150));
  if (state === 'failed') throw new Error('Preview: the check is set to fail.');
  return structuredClone(READINESS[state] ?? READINESS.waiting!);
};

// ---------------------------------------------------------------- an in-memory stand-in for Broadcasts

// 212 sample recipients of the open-house broadcast: most delivered or read, some answered, a few not reached.
const NAMES = ['أحمد العتيبي', 'سارة القحطاني', 'فهد الشمري', 'نورة الدوسري', 'خالد الزهراني', 'Maria Santos', 'ريم الحربي', 'عبدالله المطيري'];
const ERRORS: Array<Record<string, unknown>> = [{ code: 131049 }, { code: 131026 }, { code: 131050 }, { code: 'LINE_NOT_ACTIVE' }];
function recipientsOf(broadcastId: string): Row[] {
  const sent = Date.now() - 86_400_000 * 3;
  const time = (minutes: number) => new Date(sent + minutes * 60_000).toISOString();
  return Array.from({ length: 212 }, (_, index) => {
    // ?results=sending: a few still wait, so a phone's filter row folds a group into «المزيد».
    const status = index < 6 ? 'failed' : index < 8 ? 'skipped' : params.get('results') === 'sending' && index < 12 ? 'pending'
      : index < 150 ? 'read' : index < 205 ? 'delivered' : 'sent';
    const reached = ['sent', 'delivered', 'read'].includes(status);
    return {
      broadcast_id: broadcastId, chat_wid: `9665${String(10_000_000 + index * 7919)}@c.us`, chat_record_id: id(3000 + index),
      name: index % 9 === 4 ? null : `${NAMES[index % NAMES.length]}${index >= NAMES.length ? ` ${index}` : ''}`, status,
      error: status === 'failed' ? ERRORS[index % ERRORS.length] : status === 'skipped' ? { reason: 'opted_out' } : null,
      sent_at: reached ? time(0) : null, delivered_at: status === 'read' || status === 'delivered' ? time(1) : null,
      read_at: status === 'read' ? time(5 + index) : null, failed_at: status === 'failed' ? time(2) : null,
      replied_at: reached && index % 5 === 0 ? time(30 + index) : null, updated_at: time(400 - index),
    };
  });
}
const resultsFail = () => { if (params.get('results') === 'failed') throw new Error('Preview: set to fail.'); };
const groupOf: Record<string, (row: Row) => boolean> = {
  all: () => true, waiting: (r) => r.status === 'pending' || r.status === 'sending', reached: (r) => ['sent', 'delivered', 'read'].includes(String(r.status)),
  delivered: (r) => r.status === 'delivered' || r.status === 'read', read: (r) => r.status === 'read', replied: (r) => !!r.replied_at,
  failed: (r) => r.status === 'failed', skipped: (r) => r.status === 'skipped',
  retryable: (r) => isRetryable(r as unknown as BroadcastRecipient),
};

const tables: Record<string, Row[]> = {
  app_whatsapp_cloud_lines: [{ session_name: 'official_sales', waba_id: WABA, verified_name: 'Sample Homes' }],
  app_whatsapp_tags: [{ id: id(501), key: 'wants_visit', label_ar: 'يريد زيارة', label_en: 'Wants a visit', color: '#6B4226', version: 1 }],
  // Approved templates can be picked; the waiting and rejected ones show greyed with Meta's state.
  app_whatsapp_templates: [
    { template_id: '900000000000001', waba_id: WABA, name: 'open_house_invite', language: 'ar', category: 'MARKETING', status: 'APPROVED', components: [{ type: 'BODY', text: 'يسعدنا دعوتك لزيارة المعرض هذا الأسبوع.' }] },
    { template_id: '900000000000002', waba_id: WABA, name: 'visit_reminder', language: 'en_US', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'Hello {{1}}, this is a reminder of your visit to the show villa tomorrow at {{2}}. Reply here to change the time.' }] },
    { template_id: '900000000000003', waba_id: WABA, name: 'new_phase_offer', language: 'ar', category: 'MARKETING', status: 'PENDING', components: [{ type: 'BODY', text: 'أطلقنا المرحلة الجديدة بأسعار الإطلاق لفترة محدودة.' }] },
    { template_id: '900000000000004', waba_id: WABA, name: 'weekend_discount', language: 'en', category: 'MARKETING', status: 'REJECTED', components: [{ type: 'BODY', text: 'Big weekend discount on every unit.' }] },
  ],
  app_whatsapp_broadcast_recipients: recipientsOf(id(701)),
  app_whatsapp_broadcasts: [
    { id: id(701), name: 'دعوة المعرض', session_name: 'official_sales', template_name: 'open_house_invite', template_language: 'ar', params: [], audience: { include_tags: [id(501)], exclude_tags: [], wrote_within_days: null }, status: 'done', total: 212, scheduled_at: new Date(Date.now() - 86_400_000 * 3).toISOString(), version: 2, created_at: new Date().toISOString() },
    { id: id(702), name: 'إطلاق المرحلة الثانية', session_name: 'official_sales', template_name: 'open_house_invite', template_language: 'ar', params: [], audience: { include_tags: [id(501)], exclude_tags: [], wrote_within_days: null }, status: 'scheduled', total: 40, scheduled_at: new Date(Date.now() + 86_400_000).toISOString(), version: 3, created_at: new Date().toISOString() },
  ],
};
function query(table: string) {
  const builder = {
    select: () => builder, order: () => builder, limit: () => builder, eq: () => builder, in: () => builder, range: () => builder,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: structuredClone(tables[table] ?? []), error: null }).then(resolve),
  };
  return builder;
}
const RPC: Record<string, (args: Row) => unknown> = {
  // Sending again counts those the earlier broadcast did not reach for a reason that can pass.
  app_whatsapp_broadcast_audience: ({ p_audience }) => {
    const resendOf = (p_audience as { resend_of?: string } | null)?.resend_of;
    const count = resendOf ? tables.app_whatsapp_broadcast_recipients!.filter((r) => r.broadcast_id === resendOf && groupOf.retryable!(r)).length : 40;
    return { count, opted_out: 3 };
  },
  app_whatsapp_broadcast_report: ({ p_broadcast }) => {
    resultsFail();
    const rows = tables.app_whatsapp_broadcast_recipients!.filter((r) => r.broadcast_id === p_broadcast);
    return Object.fromEntries(Object.entries({ total: groupOf.all, ...groupOf }).map(([key, keep]) => [key, rows.filter(keep!).length]).filter(([key]) => key !== 'all'));
  },
  app_whatsapp_broadcast_recipient_list: ({ p_broadcast, p_filter, p_search, p_limit, p_offset }) => {
    resultsFail();
    const words = String(p_search ?? '').trim().toLowerCase();
    const digits = words.replace(/\D/g, '');
    const rows = tables.app_whatsapp_broadcast_recipients!
      .filter((r) => r.broadcast_id === p_broadcast && (groupOf[String(p_filter)] ?? groupOf.all!)(r))
      .filter((r) => !words || String(r.name ?? '').toLowerCase().includes(words) || (!!digits && String(r.chat_wid).includes(digits)))
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    return rows.slice(Number(p_offset ?? 0), Number(p_offset ?? 0) + Number(p_limit ?? 50)).map((r) => ({ ...r, total: rows.length }));
  },
  app_whatsapp_broadcast_spend_month: ({ p_month }) => params.get('spend') === 'failed' ? (() => { throw new Error('Preview: set to fail.'); })() : ({ month: p_month, paid: { marketing: 212, utility: 41, authentication: 0, other: 0 }, paid_total: 253, free_total: 380, unknown_total: 0 }),
};
const database = {
  from: (table: string) => query(table),
  rpc: (name: string, args: Row = {}) => {
    try { return Promise.resolve(RPC[name] ? { data: structuredClone(RPC[name]!(args)), error: null } : { data: null, error: { message: `The preview does not simulate ${name}.` } }); }
    catch (error) { return Promise.resolve({ data: null, error: { message: error instanceof Error ? error.message : String(error) } }); }
  },
  auth: { getSession: async () => ({ data: { session: { access_token: 'preview' } }, error: null }) },
} as unknown as SupabaseClient;
setPreviewBackend({ database, capability: { ...whatsappCloudCapability, inboundEnabled: true, sendingEnabled: true, templateSendingEnabled: true, broadcastsEnabled: true } });

const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname === '/api/whatsapp/cloud-broadcast') {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Row : {};
    const row = tables.app_whatsapp_broadcasts!.find((b) => b.id === body.id);
    if (body.action === 'unschedule' && row?.status === 'scheduled') {
      Object.assign(row, { status: 'draft', scheduled_at: null, total: 0, version: Number(row.version) + 1 });
      return new Response(JSON.stringify({ broadcast: row }), { status: 200 });
    }
  }
  if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'The preview does not simulate this route.' }), { status: 404 });
  if (url.origin !== location.origin) throw new Error('Synthetic preview blocks remote requests.');
  return originalFetch(input, init);
};

const permissions: Record<string, 'all'> = { 'broadcasts.view': 'all', 'broadcasts.send': 'all' };
const me: MyAccess = {
  user_id: id(1), is_owner: false, kinds: [], model_grants: [],
  workspaces: [
    { id: id(20), kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions },
    // Sending again is a WhatsApp key; ?resend=off previews a person without it.
    { id: id(22), kind: 'whatsapp', name_en: 'WhatsApp', name_ar: 'واتساب', member: true, can_configure: false,
      permissions: params.get('resend') === 'off' ? {} : { 'whatsapp.broadcasts.resend': 'all' } },
    { id: id(21), kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false, permissions: { 'whatsapp.official.connect': 'all' } },
  ],
} as unknown as MyAccess;
useAccessStore.setState({ me, status: 'ready', error: '' });
void i18n.changeLanguage(language);
useAppStore.setState({ initialized: true, language });
document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
document.documentElement.lang = language;

function Preview() {
  const ar = language === 'ar';
  return (
    <div className="min-h-screen" style={{ background: '#F8F5E9' }}>
      <p className="px-4 py-2 text-sm font-bold" style={{ background: '#302820', color: '#F8F5E9' }}>LOCAL PREVIEW · SAMPLE DATA · NO LIVE ACTIONS</p>
      <main className="px-4 pt-6 md:px-8">
        <h1 className="mb-4 text-2xl font-bold" style={{ color: '#302820' }}>{screen === 'broadcasts' ? (ar ? 'الرسائل الجماعية' : 'Broadcasts') : (ar ? 'الخطوط الرسمية' : 'Official lines')}</h1>
        {screen === 'broadcasts' ? <BroadcastsPage /> : <div className="max-w-5xl"><OfficialReadinessCard ar={ar} load={loadReadiness} /></div>}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
