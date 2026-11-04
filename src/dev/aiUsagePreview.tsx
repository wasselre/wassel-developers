/**
 * Local preview of Settings → AI use (src/pages/Settings/AiUsagePage.tsx) and an AI invoice: the
 * real pages on a synthetic company through their `api` seam. DEV only, no backend; nothing is
 * read or changed. Buttons switch language, an admin or a viewer, and a month in order, one
 * close to the ceiling (larger tasks wait), or one at the ceiling with a feature Wassel must fix.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import AiUsagePage from '@/pages/Settings/AiUsagePage';
import AiInvoicePage from '@/pages/Settings/AiInvoicePage';
import type { AiAction, AiInvoice, AiUsage, AiUsageApi } from '@/lib/aiUsage/client';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');

type Mode = 'open' | 'tight' | 'closed';
const MODES: Mode[] = ['open', 'tight', 'closed'];
const MODE_LABEL: Record<Mode, string> = { open: 'Month in order', tight: 'Close to the ceiling', closed: 'At the ceiling' };
let mode: Mode = 'open';
let admin = true;
const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;
const people = [
  { id: 'p1', name_ar: 'سارة المالكي', name_en: 'Sara Almalki' },
  { id: 'p2', name_ar: 'فهد العتيبي', name_en: 'Fahad Alotaibi' },
];

function usage(): AiUsage {
  const closed = mode === 'closed';
  const used = closed ? 300.42 : mode === 'tight' ? 299.7 : 138.6;
  const held = mode === 'open' ? 1.2 : 0;
  // Close to the ceiling (SAR 0.30 left), the WhatsApp assistant's usual reply (about SAR 0.49) no
  // longer fits while smaller tasks still do; at the ceiling, nothing does.
  const assistantBlocked = mode === 'tight' ? 'budget_tight' : closed ? 'budget_reached' : null;
  const bigBlocked = closed ? 'budget_reached' : null;
  return {
    month: '2026-11-01', current_month: '2026-11-01', is_current: true, closed: false, time_zone: 'Asia/Riyadh',
    plan: { key: 'base', label_ar: 'الباقة الأساسية', label_en: 'Base plan' },
    allowance_sar: 300, ceiling_sar: 300, admin_ceiling_sar: 300, ceiling_is_allowance: true, prepaid_sar: 0,
    used_sar: used, held_sar: held, remaining_sar: Math.max(0, 300 - used - held), budget_state: mode,
    over_sar: closed ? 0.42 : 0, from_credit_sar: 0, extra_sar: 0, absorbed_sar: closed ? 0.42 : 0, max_extra_sar: 0,
    reached_at: mode === 'open' ? null : '2026-11-03T18:20:00Z', vat_pct: 15,
    waiting: closed ? { file_tagging: 4, client_summary: 2 } : {},
    calls: { billable: 1840, failed: 12, unknown: 0, free: 35, refused: mode === 'open' ? 0 : 9, priced_late: 1 },
    push_on: false,
    provider_ceiling_sar: 360.75,
    admins: [{ name_ar: people[0]!.name_ar, name_en: people[0]!.name_en }],
    support: { email: 'support@example.test' },
    features: [
      { key: 'whatsapp_assistant', label_ar: 'مساعد واتساب', label_en: 'WhatsApp assistant', state: 'on', paused_reason: null, paused_at: null, retry_at: null,
        blocked: assistantBlocked, waiting: 0, calls: 1210, sar: closed ? 210.3 : 96.4, failed: 4 },
      { key: 'client_summary', label_ar: 'ملخص العميل', label_en: 'Client summary', state: 'on', paused_reason: null, paused_at: null, retry_at: null,
        blocked: bigBlocked, waiting: closed ? 2 : 0, calls: 402, sar: 31.9, failed: 0 },
      { key: 'file_tagging', label_ar: 'قراءة الملفات وتصنيفها', label_en: 'File reading and tagging',
        state: closed ? 'paused' : 'on', paused_reason: closed ? 'rejected_key' : null, paused_at: closed ? '2026-11-03T17:00:00Z' : null,
        retry_at: closed ? '2026-11-03T19:00:00Z' : null, blocked: closed ? 'feature_paused' : bigBlocked, waiting: closed ? 4 : 0,
        calls: 228, sar: closed ? 58.2 : 10.3, failed: 8 },
      { key: 'translation', label_ar: 'الترجمة', label_en: 'Translation', state: 'on', paused_reason: null, paused_at: null, retry_at: null,
        blocked: closed ? 'budget_reached' : null, waiting: 0, calls: 3, sar: 0.003, failed: 0 },
    ],
    people: [
      { user_id: 'p1', name_ar: people[0]!.name_ar, name_en: people[0]!.name_en, calls: 520, sar: 44.1 },
      { user_id: 'p2', name_ar: people[1]!.name_ar, name_en: people[1]!.name_en, calls: 380, sar: 31.7 },
      { user_id: null, name_ar: null, name_en: null, calls: 1240, sar: closed ? 224.6 : 62.8 },
    ],
    days: [1, 2, 3].map((n) => ({ day: day(n), calls: 600 + n * 10, sar: (closed ? 100 : 46) + n })),
    months: [
      { month: '2026-11-01', used_sar: used, allowance_sar: 300, closed: false, from_credit_sar: 0, extra_sar: 0, absorbed_sar: 0, invoice: null },
      { month: '2026-10-01', used_sar: 450, allowance_sar: 300, closed: true, from_credit_sar: 0, extra_sar: 150, absorbed_sar: 0,
        invoice: { id: 'inv1', number: 'WD-TEST-202610', status: 'issued', total_sar: 172.5, due_on: '2026-11-17' } },
      { month: '2026-09-01', used_sar: 380, allowance_sar: 300, closed: true, from_credit_sar: 80, extra_sar: 0, absorbed_sar: 0, invoice: null },
    ],
    invoice: null,
    open_invoices: [{ id: 'inv1', number: 'WD-TEST-202610', status: 'issued', total_sar: 172.5, due_on: '2026-11-17', month: '2026-10-01' }],
    can_manage: admin, can_pay: admin, topup: { min_sar: 50, max_sar: 20000 },
    settings: admin ? { ceiling_sar: null, alert_pcts: [50, 80, 100], alert_user_ids: [], version: 3, people } : null,
  };
}

const actions: AiAction[] = Array.from({ length: 6 }, (_, i) => ({
  id: `a${i}`, at: `2026-11-03T1${i}:0${i}:00Z`, feature: i % 2 ? 'client_summary' : 'whatsapp_assistant',
  feature_ar: i % 2 ? 'ملخص العميل' : 'مساعد واتساب', feature_en: i % 2 ? 'Client summary' : 'WhatsApp assistant',
  user_id: i % 3 ? 'p1' : null, name_ar: i % 3 ? people[0]!.name_ar : null, name_en: i % 3 ? people[0]!.name_en : null,
  operation: null, class: i === 4 ? 'failed' : 'billable', sar: i === 4 ? null : 0.07 + i / 100,
}));

const invoice: AiInvoice = {
  id: 'inv1', number: 'WD-TEST-202610', month: '2026-10-01', status: 'issued', issued_at: '2026-11-03T08:00:00Z', due_on: '2026-11-17', currency: 'SAR',
  net_sar: 150, vat_pct: 15, vat_sar: 22.5, total_sar: 172.5,
  lines: [{ description_ar: 'استخدام الذكاء الاصطناعي بعد المشمول في الباقة الأساسية، أكتوبر 2026', description_en: 'AI use beyond the Base plan allowance, October 2026', quantity: 1, unit_sar: 150, net_sar: 150 }],
  issuer: { name_en: 'Sample issuer', name_ar: 'مُصدر تجريبي', address: 'Sample address' },
  buyer: { name_en: 'Test Developer', name_ar: 'شركة الاختبار' },
  connector_status: 'not_connected', connector_url: null, paid_at: null, paid_method: null,
  statement: { month: '2026-10-01', allowance_sar: 300, approved_ceiling_sar: 600, used_sar: 450, over_sar: 150, prepaid_sar: 0, extra_sar: 150, absorbed_sar: 0,
    vat_pct: 15, vat_sar: 22.5, total_sar: 172.5, closed: true,
    by_feature: [{ feature: 'whatsapp_assistant', label_ar: 'مساعد واتساب', label_en: 'WhatsApp assistant', calls: 2100, sar: 390 },
      { feature: 'client_summary', label_ar: 'ملخص العميل', label_en: 'Client summary', calls: 600, sar: 60 }] },
  can_pay: true,
};

const api: AiUsageApi = {
  load: async () => usage(),
  actions: async (_m, feature, _u, before) => (before ? [] : actions.filter((a) => !feature || a.feature === feature)),
  saveSettings: async () => usage(),
  setFeature: async () => usage(),
  invoice: async () => invoice,
  statement: async () => invoice.statement!,
  estimate: async () => { throw new Error('not in the preview'); },
  paymentStatus: async () => { throw new Error('not in the preview'); },
  startTopup: async () => { throw new Error('Card payments are switched off in the preview.'); },
  payInvoice: async () => { throw new Error('Card payments are switched off in the preview.'); },
  confirmPayment: async () => { throw new Error('not in the preview'); },
};

function Preview() {
  const language = useAppStore((s) => s.language);
  const [key, setKey] = useState(0);
  const flip = (fn: () => void) => { fn(); setKey((k) => k + 1); };
  return (
    <div className="min-h-screen bg-cream">
      <div className="flex flex-wrap gap-2 p-2 text-xs border-b border-sand bg-white">
        <button className="px-2 py-1 border border-sand rounded" onClick={() => flip(() => useAppStore.setState({ language: language === 'ar' ? 'en' : 'ar' }))}>{language === 'ar' ? 'English' : 'العربية'}</button>
        {MODES.filter((m) => m !== mode).map((m) => <button key={m} className="px-2 py-1 border border-sand rounded" onClick={() => flip(() => { mode = m; })}>{MODE_LABEL[m]}</button>)}
        <button className="px-2 py-1 border border-sand rounded" onClick={() => flip(() => { admin = !admin; })}>{admin ? 'As a viewer' : 'As an admin'}</button>
        <a className="px-2 py-1 border border-sand rounded" href="#invoice" onClick={() => flip(() => undefined)}>Invoice</a>
      </div>
      <MemoryRouter initialEntries={[window.location.hash === '#invoice' ? '/settings/ai-usage/invoice/inv1' : '/settings/ai-usage']} key={`${key}${window.location.hash}`}>
        <Routes>
          <Route path="/settings/ai-usage" element={<AiUsagePage api={api} />} />
          <Route path="/settings/ai-usage/invoice/:id" element={<AiInvoicePage api={api} />} />
        </Routes>
      </MemoryRouter>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
