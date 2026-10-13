import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@/index.css';
import { useAppStore } from '@/stores/appStore';
import SendProjectPanel from '@/pages/Followups/components/SendProjectPanel';
import ProjectMessagesSection from '@/pages/Settings/Workspaces/ProjectMessagesSection';
import type { WorkspaceConfig } from '@/lib/access/types';
import type { ProjectMessage, ProjectSendApi, SendContext } from '@/lib/projectSend/client';

if (!import.meta.env.DEV) throw new Error('Local preview only');

// Local preview with synthetic data only (no backend, nothing is sent).
let messages: ProjectMessage[] = [
  { project_id: 'p-sama', name: 'سما الخيول العربية', source: 'manychat', updated_at: null, file_ids: ['f1', 'f2'],
    body_ar: 'مشروع سما الخيول العربية - أدوار\n- حي العليا\n- عدد الوحدات 31\n- تبدأ المساحات من 151 الى 343 متر مربع\n- غرف النوم :2-3 بالإضافة الى غرفة خادمة',
    body_en: "Samma Alkhoyool Project - Floors:\n- Al Olaya\n- 31 Units.\n- Average unit area: 172 - 258 sqm.\n- Bedrooms: 2 to 3 + Maid's room.",
    files: [{ id: 'f1', name: 'Samma brochure.pdf', mime: 'application/pdf', category: 'brochure', size_bytes: 2700000 },
      { id: 'f2', name: 'Samma hero.png', mime: 'image/png', category: 'hero_image', size_bytes: 8300000 },
      { id: 'f3', name: 'Samma render.png', mime: 'image/png', category: 'design', size_bytes: 6700000 }] },
  { project_id: 'p-58', name: 'الخيول 58', source: 'manychat', updated_at: null, file_ids: [],
    body_ar: 'مشروع الخيول 58 - فلل\nالمساحات: 250 - 400 متر مربع\nالموقع: https://mc.ht/s/UWEgouS\nالأسعار: تبدأ من 3,189,000',
    body_en: 'Al Khoyool 58 - Villas:\n- Land areas: 250 - 400 sqm.\n- Prices start from: 3,189,000 SAR', files: [] },
  { project_id: 'p-70', name: 'الخيول 70', source: null, updated_at: null, file_ids: [], body_ar: '', body_en: '', files: [] },
];
const wait = () => new Promise((r) => setTimeout(r, 400));
const ctx = (ready: boolean | null): SendContext => ({
  line: ready === null ? null : { session: 'alkhoyool_rep_ahmed', phone: '+966511112222', label_ar: 'أحمد النعماني', label_en: 'Ahmed', ready },
  client: { id: 'c1', name: 'محمد العتيبي', phone: '0551112233', main_project_id: null, interest_project_id: 'p-sama' },
  projects: messages,
  sends: [{ id: 's1', project_id: 'p-58', project_name: 'الخيول 58', lang: 'ar', status: 'sent', files: 0, created_at: '2026-10-10T10:00:00Z', sent_by: 'u', error: null }],
});
const api = (ready: boolean | null): ProjectSendApi => ({
  context: async () => { await wait(); return ctx(ready); },
  contextForTask: async () => { await wait(); return { ...ctx(ready), client: { id: null, name: null, phone: '966551112233', main_project_id: null, interest_project_id: null }, sends: [] }; },
  messages: async () => { await wait(); return messages; },
  saveMessage: async (id, p) => { await wait(); messages = messages.map((m) => (m.project_id === id ? { ...m, ...p, source: 'manual' } : m)); return messages; },
  send: async (input) => { await new Promise((r) => setTimeout(r, 1500)); return { send: { id: 'x', status: 'sent' }, results: [{ part: 'text', outcome: 'accepted' }, ...input.fileIds.map(() => ({ part: 'file' as const, outcome: 'accepted' as const }))] }; },
});
const config = { workspace: { id: 'ws', kind: 'sales' }, members: [], my_permissions: { 'workspace.settings.manage': 'all' }, roles: [] } as unknown as WorkspaceConfig;

function Preview() {
  const [ar, setAr] = useState(true);
  const [tab, setTab] = useState<'ready' | 'unlinked' | 'none' | 'settings'>('ready');
  return <MemoryRouter><div className="min-h-screen bg-cream p-4 md:p-8" dir={ar ? 'rtl' : 'ltr'}>
    <header className="flex flex-wrap gap-2 items-center mb-5"><span className="text-xs">LOCAL PREVIEW · SYNTHETIC DATA</span>
      {(['ready', 'unlinked', 'none', 'settings'] as const).map((k) => <button key={k} type="button" className={`px-3 py-1.5 rounded-xl ${tab === k ? 'bg-copper text-white' : 'bg-white'}`} onClick={() => setTab(k)}>{k}</button>)}
      <button type="button" className="ms-auto underline" onClick={() => { setAr(!ar); useAppStore.setState({ language: ar ? 'en' : 'ar' }); }}>العربية / English</button></header>
    <div className="max-w-3xl">
      {tab === 'settings' ? <ProjectMessagesSection config={config} save={async () => true} busy={false} api={api(true)} />
        : <SendProjectPanel key={tab + ar} taskId="t1" clientId="c1" isAr={ar} api={api(tab === 'ready' ? true : tab === 'unlinked' ? false : null)} />}
    </div>
  </div></MemoryRouter>;
}
useAppStore.setState({ language: 'ar' });
createRoot(document.getElementById('root')!).render(<Preview />);
