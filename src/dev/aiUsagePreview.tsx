/**
 * Local preview of Settings → AI use (src/pages/Settings/AiUsagePage.tsx) and an AI invoice: the
 * real pages on a synthetic company through their `api` seam. DEV only, no backend; nothing is
 * read or changed. Buttons switch language, an admin or a viewer, and a month in order or one
 * at the ceiling with a paused feature.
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

let atCeiling = false;
let admin = true;
const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;
const people = [
  { id: 'p1', name_ar: 'سارة المالكي', name_en: 'Sara Almalki' },
  { id: 'p2', name_ar: 'فهد العتيبي', name_en: 'Fahad Alotaibi' },
];

function usage(): AiUsage {
  const used = atCeiling ? 300.42 : 138.6;
  return {
    month: '2026-11-01', current_month: '2026-11-01', is_current: true, closed: false, time_zone: 'Asia/Riyadh',
    plan: { key: 'base', label_ar: 'الباقة الأساسية', label_en: 'Base plan' },
    allowance_sar: 300, ceiling_sar: 300, admin_ceiling_sar: 300, ceiling_is_allowance: true, prepaid_sar: 0,
    used_sar: used, held_sar: atCeiling ? 0 : 1.2, remaining_sar: atCeiling ? 0 : 300 - used - 1.2, over_sar: atCeiling ? 0.42 : 0,
    reached_at: atCeiling ? '2026-11-03T18:20:00Z' : null, vat_pct: 15,
    waiting: atCeiling ? { file_tagging: 4, client_summary: 2 } : {},
    calls: { billable: 1840, failed: 12, unknown: 0, free: 35, refused: atCeiling ? 9 : 0 },
    features: [
      { key: 'whatsapp_assistant', label_ar: 'مساعد واتساب', label_en: 'WhatsApp assistant', state: 'on', paused_reason: null, paused_at: null, retry_at: null, calls: 1210, sar: atCeiling ? 210.3 : 96.4, failed: 4 },
      { key: 'client_summary', label_ar: 'ملخص العميل', label_en: 'Client summary', state: 'on', paused_reason: null, paused_at: null, retry_at: null, calls: 402, sar: 31.9, failed: 0 },
      { key: 'file_tagging', label_ar: 'قراءة الملفات وتصنيفها', label_en: 'File reading and tagging',
        state: atCeiling ? 'paused' : 'on', paused_reason: atCeiling ? 'rejected_key' : null, paused_at: atCeiling ? '2026-11-03T17:00:00Z' : null,
        retry_at: atCeiling ? '2026-11-03T19:00:00Z' : null, calls: 228, sar: atCeiling ? 58.2 : 10.3, failed: 8 },
    ],
    people: [
      { user_id: 'p1', name_ar: people[0]!.name_ar, name_en: people[0]!.name_en, calls: 520, sar: 44.1 },
      { user_id: 'p2', name_ar: people[1]!.name_ar, name_en: people[1]!.name_en, calls: 380, sar: 31.7 },
      { user_id: null, name_ar: null, name_en: null, calls: 940, sar: atCeiling ? 224.6 : 62.8 },
    ],
    days: [1, 2, 3].map((n) => ({ day: day(n), calls: 600 + n * 10, sar: (atCeiling ? 100 : 46) + n })),
    months: [
      { month: '2026-11-01', used_sar: used, allowance_sar: 300, closed: false, invoice: null },
      { month: '2026-10-01', used_sar: 450, allowance_sar: 300, closed: true, invoice: { id: 'inv1', number: 'WD-TEST-202610', status: 'issued', total_sar: 172.5, due_on: '2026-11-17' } },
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
  lines: [{ description_ar: 'استخدام الذكاء الاصطناعي بعد رصيد الباقة الأساسية، 10/2026', description_en: 'AI use beyond the Base plan allowance, October 2026', quantity: 1, unit_sar: 150, net_sar: 150 }],
  issuer: { name_en: 'Sample issuer', name_ar: 'مُصدر تجريبي', address: 'Sample address' },
  buyer: { name_en: 'Test Developer', name_ar: 'شركة الاختبار' },
  connector_status: 'not_connected', connector_url: null, paid_at: null, paid_method: null,
  statement: { allowance_sar: 300, used_sar: 450, over_sar: 150, prepaid_sar: 0, extra_sar: 150,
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
        <button className="px-2 py-1 border border-sand rounded" onClick={() => flip(() => { atCeiling = !atCeiling; })}>{atCeiling ? 'Month in order' : 'At the ceiling'}</button>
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
