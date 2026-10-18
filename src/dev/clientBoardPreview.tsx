import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import { SEED_MODELS } from '@/data/seedModels';
import MyClientsPage from '@/pages/Sales/MyClientsPage';
import type { AppRecord, Profile, User } from '@/types';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');

// Synthetic clients spread over every stage, source, budget band, age and
// follow-up state the board groups by. Never contains real contacts.
const models = structuredClone(SEED_MODELS);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const model = (name: string) => models.find((m) => m.name === name)!;
const records: Record<string, AppRecord[]> = Object.fromEntries(models.map((m) => [m.id, []]));
const now = Date.now();
const at = (days: number) => new Date(now + days * 86_400_000).toISOString();
function row(name: string, n: number, data: Record<string, unknown>, createdDaysAgo = 40) {
  const r = { id: id(n), model_id: model(name).id, data, created_at: at(-createdDaysAgo), updated_at: at(-1), version: 1 } as AppRecord;
  records[r.model_id]!.push(r);
  return r;
}

const projects = ['مساكن لافندر · نموذج', 'حي حصاد · نموذج', 'أبراج الندى · نموذج'];
projects.forEach((p, i) => row('all_projects', 101 + i, { project_name: p }));
const stages = ['جديد', 'جديد', 'مهتم', 'مهتم', 'مهتم', 'موعد زيارة', 'زيارة', 'طلب حجز', 'حجز', 'تمويل', 'مغلق ناجح', 'غير مؤهل', 'خاسر', 'طلب غير مجاب', null];
const sources = [['ترويج'], ['واتساب وارد'], ['اتصال وارد', 'ترويج'], ['زيارة مشروع'], []];
const budgets = [null, { min: 700_000, max: 900_000 }, { min: 1_000_000, max: 1_600_000 }, { min: 2_000_000, max: 2_800_000 }, { min: null, max: 4_000_000 }, { min: 5_000_000, max: 7_000_000 }];
const ages = [0, 3, 12, 60, 0, 5];
const followupAt = [-3, 0, 4, null, -1, 10, null];

for (let i = 0; i < 90; i++) {
  const n = 1000 + i;
  row('clients', n, {
    client_name: `عميل تجريبي ${i + 1}`, client_id: `TEST-${i + 1}`, phone_number: `TEST-${i + 1}`,
    client_owner: id(1 + (i % 3)), client_stage: stages[i % stages.length], client_status: 'مهتم',
    client_sources: sources[i % sources.length], budget: budgets[i % budgets.length],
    main_project_id: i % 4 === 3 ? null : id(101 + (i % 3)),
    last_activity_at: i % 5 === 4 ? null : at(-(i % 9)),
  }, ages[i % ages.length]);
  if (i % 6 === 0) row('client_property_options', 50_000 + i, { client_id: id(n), source_type: 'project', source_id: id(101 + ((i + 1) % 3)), source_name: projects[(i + 1) % 3], status: 'interested' });
  const due = followupAt[i % followupAt.length];
  if (due != null) {
    row('followups', 20_000 + i, { client_id: id(n), followup_type: [i % 2 ? 'appointment_booking_call' : 'whatsapp_follow_up'], followup_status: 'open', sales_rep: id(1 + (i % 3)), scheduled_datetime: at(due) });
  }
}

const stamp = at(-90);
const users = [1, 2, 3].map((n) => ({ id: id(n), name_ar: `مستشار تجريبي ${n}`, name_en: `Sample rep ${n}`, email: `sample${n}@example.invalid`, profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp })) as User[];
const profile = { id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [], created_at: stamp, updated_at: stamp } as Profile;

const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname.startsWith('/api/')) return Promise.resolve(new Response(JSON.stringify({ changes: [], registrations: [], events: [], messages: [] }), { headers: { 'Content-Type': 'application/json' } }));
  if (url.origin !== location.origin) return Promise.reject(new Error('Synthetic preview blocks remote requests.'));
  return originalFetch(input, init);
};
useAppStore.setState({ initialized: true, models, records, users, profiles: [profile], currentUserId: id(1), language: 'ar',
  saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'Synthetic preview: writes disabled.' }),
  loadChatsFromHaberchat: async () => {}, subscribeToAllChats: () => {}, unsubscribeFromAllChats: () => {} });

function Preview() {
  const language = useAppStore((s) => s.language);
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, [language]);
  return <HashRouter>
    <div className="flex flex-wrap items-center justify-between gap-3 bg-chocolate px-4 py-3 text-sm text-white">
      <span>LOCAL PREVIEW · 90 SYNTHETIC CLIENTS · NO LIVE ACTIONS</span>
      <button onClick={() => useAppStore.setState((s) => ({ language: s.language === 'ar' ? 'en' : 'ar' }))}>العربية / English</button>
    </div>
    <Routes><Route path="/sales-workspace/clients" element={<MyClientsPage />} /><Route path="*" element={<Navigate to="/sales-workspace/clients" replace />} /></Routes>
  </HashRouter>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
