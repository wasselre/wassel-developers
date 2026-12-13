import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { SEED_MODELS } from '@/data/seedModels';
import { useAppStore } from '@/stores/appStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import ClientDetailPage from '@/pages/Clients/ClientDetailPage';
import ToastContainer from '@/components/ui/Toast';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import i18n from '@/lib/i18n';
import type { AppRecord, Profile, User } from '@/types';
import '@/index.css';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('This synthetic preview requires development mode and no configured database.');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
const models = structuredClone(SEED_MODELS);
const model = (name: string) => models.find(m => m.name === name)!;
const records: Record<string, AppRecord[]> = Object.fromEntries(models.map(m => [m.id, []]));
function row(name: string, n: number, data: Record<string, unknown>) {
  const record = { id: id(n), model_id: model(name).id, data, created_at: stamp(-48), updated_at: stamp(-1), version: 1 } as AppRecord;
  records[record.model_id]!.push(record); return record;
}
row('all_projects', 101, { project_name: 'مساكن النخيل · نموذج', project_status: 'متاح' });
row('all_projects', 102, { project_name: 'مساكن الروضة · نموذج', project_status: 'متاح' });
row('clients', 201, {
  client_name: 'عبدالله · عميل تجريبي', phone_number: '+966500000001', client_owner: id(1), client_stage: 'الاتصال لحجز موعد', client_status: 'مهتم',
  main_project_id: id(101), project_interest_state: 'explicit', preferred_unit_type: ['شقة'], budget: { min: 1000000, max: 1500000 },
  preferred_bedrooms: { min: 3, max: 4 }, preferred_area: { min: 150, max: 220 }, preference_notes: 'دور منخفض، مع مصعد.',
  notes: [{ id: id(801), text: 'يشتري لوالديه؛ يحتاج مناقشة الخيارات مع أخيه.', author_id: id(1), created_at: stamp(-3) }],
  next_action_type: 'appointment_booking_call', next_action_due_at: stamp(3), next_followup_id: id(301), last_activity_at: stamp(-2),
  location_items: [], preference_constraints: { budget: { strictness: 'soft' } }, untouched_marker: 'preserve-me',
});
row('clients', 202, { client_name: 'عميل جديد · نموذج', phone_number: '+966500000002', client_stage: 'جديد', client_status: 'جديد' });
row('followups', 301, { client_id: id(201), followup_type: ['appointment_booking_call'], followup_status: 'open', scheduled_datetime: stamp(3), sales_rep: id(1), notes: 'الاتصال لترتيب زيارة.' });
row('appointments', 401, { client_id: id(201), appointment_date: stamp(24), appointment_status: 'confirmed', sales_rep: id(1) });
row('client_property_options', 501, { client_id: id(201), source_type: 'project', source_id: id(101), source_name: 'مساكن النخيل · نموذج', status: 'interested', added_from: 'manual' });
row('client_property_options', 502, { client_id: id(201), source_type: 'project', source_id: id(102), source_name: 'مساكن الروضة · نموذج', status: 'presented', added_from: 'manual' });
const users = [1, 2].map(n => ({ id: id(n), name_ar: n === 1 ? 'سلمان · نموذج' : 'هند · نموذج', name_en: n === 1 ? 'Salman · sample' : 'Hind · sample', email: `sample${n}@example.invalid`, is_active: true, profile_id: id(10), role_assignments: [], created_at: stamp(-48), updated_at: stamp(-1) })) as User[];
const query = new URLSearchParams(location.search);
const readOnly = query.get('readonly') === '1';
const denied = query.get('denied') === '1';
const profile = { id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: !(readOnly || denied), is_system: false,
  model_permissions: denied ? [] : models.map(m => ({ model_id: m.id, permissions: readOnly ? ['view'] : ['view', 'edit', 'create'] })), created_at: stamp(-48), updated_at: stamp(-1) } as Profile;

// API annotations never leave this tab. No auth, initialization or integrations.
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname.startsWith('/api/')) return Promise.resolve(new Response(JSON.stringify({ changes: [], registrations: [], events: [], messages: [] }), { headers: { 'Content-Type': 'application/json' } }));
  if (url.origin !== location.origin) return Promise.reject(new Error('Synthetic preview blocks remote requests.'));
  return originalFetch(input, init);
};
const saves: { id: string; expectedVersion: number | null | undefined; data: Record<string, unknown> }[] = [];
useAppStore.setState({ initialized: true, currentUserId: id(1), language: query.get('lang') === 'en' ? 'en' : 'ar', models, records, users, profiles: [profile],
  saveRecord: async (record, opts) => {
    saves.push({ id: record.id, expectedVersion: opts?.expectedVersion, data: structuredClone(record.data) });
    if (query.get('conflict') === '1') return { status: 'conflict', kind: 'version_mismatch', message: 'Synthetic concurrent edit.' };
    const existing = useAppStore.getState().records[record.model_id]?.find(r => r.id === record.id);
    if (existing && opts?.expectedVersion != null && existing.version !== opts.expectedVersion) return { status: 'conflict', kind: 'version_mismatch', message: 'Synthetic version mismatch.' };
    const queued = query.get('queued') === '1';
    const next = { ...record, version: queued ? existing?.version ?? record.version : (existing?.version ?? 0) + 1 };
    useAppStore.setState(s => ({ records: { ...s.records, [record.model_id]: [...(s.records[record.model_id] ?? []).filter(r => r.id !== record.id), next] } }));
    return queued ? { status: 'queued', reason: 'Synthetic offline save.' } : { status: 'saved' };
  },
});
(window as typeof window & { clientProfilePreview: unknown }).clientProfilePreview = { saves, getClient: () => useAppStore.getState().records[model('clients').id]?.find(r => r.id === id(201)),
  externalEdit: () => useAppStore.setState(s => ({ records: { ...s.records, [model('clients').id]: (s.records[model('clients').id] ?? []).map(r => r.id === id(201) ? { ...r, version: (r.version ?? 0) + 1, data: { ...r.data, untouched_marker: 'external-edit' } } : r) } })) };

function Preview() {
  const language = useAppStore(s => s.language);
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = language; void i18n.changeLanguage(language); }, [language]);
  return <HashRouter><header className="flex flex-wrap items-center gap-3 border-b border-sand bg-white p-3 text-xs">
    <img src="/assets/app-logo-full.png" alt="Alkhoyool" className="h-9" /><span>LOCAL PREVIEW · SYNTHETIC DATA</span>
    <Link className="text-copper" to={`/model/clients/${id(201)}`}>{language === 'ar' ? 'عميل بتفضيلات' : 'Known preferences'}</Link>
    <Link className="text-copper" to={`/model/clients/${id(202)}`}>{language === 'ar' ? 'عميل جديد' : 'New client'}</Link>
    <button className="ms-auto text-copper standard-link" onClick={() => useAppStore.setState({ language: language === 'ar' ? 'en' : 'ar' })}>العربية / English</button>
  </header><Routes>
    <Route path="/model/:modelName/:recordId" element={<ClientDetailPage />} />
    <Route path="*" element={<Navigate to={`/model/clients/${id(201)}`} replace />} />
  </Routes><ToastContainer /></HashRouter>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><UndoProvider><Preview /></UndoProvider></React.StrictMode>);
