// WhatsApp workspace → Templates on sample data, with no database and no network. ?lang=en. Writing, editing and
// copying a template are answered here in memory; nothing reaches Meta.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { isSupabaseConfigured } from '@/lib/supabase';
import { whatsappCloudCapability } from '@/lib/isolation/whatsappCloud';
import { setPreviewBackend } from '@/lib/whatsappCloud/client';
import TemplatesPanel from '@/pages/WhatsAppCloud/TemplatesPanel';
import '@/index.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');

type Row = Record<string, unknown>;
const params = new URLSearchParams(location.search);
const language = params.get('lang') === 'en' ? 'en' : 'ar';
const WABA = '200000000000001';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = new Date().toISOString();

const tables: Record<string, Row[]> = {
  app_whatsapp_cloud_lines: [{ session_name: 'official_sales', waba_id: WABA, verified_name: 'Sample Homes', name_status: 'APPROVED' }],
  app_whatsapp_templates: [
    { template_id: '900000000000001', waba_id: WABA, name: 'open_house_invite', language: 'ar', category: 'MARKETING', status: 'APPROVED', quality_score: 'GREEN', rejected_reason: null, synced_at: now, header_file: '900000000000001/header.jpg',
      components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'أهلاً {{1}}، يسعدنا دعوتك لزيارة المعرض هذا الأسبوع.', example: { body_text: [['سارة']] } },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'تفاصيل الوحدة', url: 'https://example.invalid/u/{{1}}', example: ['https://example.invalid/u/a-12'] }, { type: 'PHONE_NUMBER', text: 'اتصل بنا', phone_number: '+966500000000' }] }] },
    { template_id: '900000000000002', waba_id: WABA, name: 'visit_reminder', language: 'en_US', category: 'UTILITY', status: 'APPROVED', quality_score: null, rejected_reason: null, synced_at: now, header_file: null,
      components: [{ type: 'HEADER', format: 'VIDEO' }, { type: 'BODY', text: 'Hello {{1}}, see you tomorrow at {{2}}.', example: { body_text: [['Sara', '5 pm']] } }] },
    { template_id: '900000000000003', waba_id: WABA, name: 'new_phase_offer', language: 'ar', category: 'MARKETING', status: 'PENDING', quality_score: null, rejected_reason: null, synced_at: now,
      components: [{ type: 'BODY', text: 'أطلقنا المرحلة الجديدة بأسعار الإطلاق لفترة محدودة.' }] },
    { template_id: '900000000000004', waba_id: WABA, name: 'weekend_discount', language: 'en', category: 'MARKETING', status: 'REJECTED', quality_score: null, rejected_reason: 'PROMOTIONAL', synced_at: now,
      components: [{ type: 'BODY', text: 'Big weekend discount on every unit.' }] },
  ],
};
function query(table: string) {
  const builder = {
    select: () => builder, order: () => builder, limit: () => builder, eq: () => builder, in: () => builder,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: structuredClone(tables[table] ?? []), error: null }).then(resolve),
  };
  return builder;
}
const database = {
  from: (table: string) => query(table),
  rpc: () => Promise.resolve({ data: null, error: { message: 'The preview does not simulate this.' } }),
  auth: { getSession: async () => ({ data: { session: { access_token: 'preview' } }, error: null }) },
  // A header file "uploads" here and nowhere else.
  storage: { from: () => ({ uploadToSignedUrl: async (path: string) => ({ data: { path }, error: null }) }) },
} as unknown as SupabaseClient;
setPreviewBackend({ database, capability: { ...whatsappCloudCapability, templateManagementEnabled: true, templateSendingEnabled: true } });

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.origin === location.origin && url.pathname === '/api/whatsapp/cloud-templates') {
    const body = JSON.parse(String(init?.body ?? '{}')) as { action: string; template_id?: string; waba_id?: string; draft?: Row; header_upload?: unknown; type?: string; size?: number };
    const rows = tables.app_whatsapp_templates!;
    if (body.action === 'create') {
      const row = { template_id: String(900000000000100 + rows.length), waba_id: body.waba_id, ...body.draft, status: 'PENDING', quality_score: null, rejected_reason: null, synced_at: new Date().toISOString(), header_file: body.header_upload ? 'x/header.jpg' : null };
      rows.push(row);
      return answer(row);
    }
    if (body.action === 'edit') {
      const row = rows.find((r) => r.template_id === body.template_id)!;
      Object.assign(row, { components: body.draft?.components, status: 'PENDING', ...(body.header_upload ? { header_file: `${row.template_id}/header.mp4` } : {}) });
      return answer(row);
    }
    if (body.action === 'upload_slot') return answer({ path: `staging/00000000-0000-4000-8000-000000000000.${body.type === 'video/mp4' ? 'mp4' : body.type === 'application/pdf' ? 'pdf' : 'jpg'}`, token: 'preview' });
    if (body.action === 'uses') {
      // The fileless video template is sent by a scheduled broadcast and a running flow; the others by nothing.
      return answer(body.template_id === '900000000000002'
        ? { broadcasts: [{ id: id(40), name: 'Weekend visits', status: 'scheduled', scheduled_at: new Date(Date.now() + 86_400_000).toISOString() }],
            flows: [{ id: id(41), name_ar: 'متابعة الزيارة', name_en: 'Visit follow-up', status: 'active', steps: 1, live: true }] }
        : { broadcasts: [], flows: [] });
    }
    if (body.action === 'keep_file') {
      const row = rows.find((r) => r.template_id === body.template_id)!;
      row.header_file = `${row.template_id}/header.mp4`;
      return answer({ template_id: row.template_id, header_file: row.header_file });
    }
    return answer({ count: rows.length });
  }
  if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'The preview does not simulate this route.' }), { status: 404 });
  if (url.origin !== location.origin) throw new Error('Synthetic preview blocks remote requests.');
  return originalFetch(input, init);
};

const me: MyAccess = {
  user_id: id(1), is_owner: false, kinds: [], model_grants: [],
  workspaces: [{ id: id(20), kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false,
    permissions: { 'templates.manage': 'all', 'broadcasts.send': 'all', 'conversations.send': 'all' } }],
} as unknown as MyAccess;
useAccessStore.setState({ me, status: 'ready', error: '' });
void i18n.changeLanguage(language);
useAppStore.setState({ initialized: true, language });
document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
document.documentElement.lang = language;

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MemoryRouter>
      <div className="min-h-screen" style={{ background: '#F8F5E9' }}>
        <p className="px-4 py-2 text-sm font-bold" style={{ background: '#302820', color: '#F8F5E9' }}>LOCAL PREVIEW · SAMPLE DATA · NO LIVE ACTIONS</p>
        <main className="px-4 pt-6 md:px-8"><TemplatesPanel /></main>
      </div>
    </MemoryRouter>
  </React.StrictMode>,
);
