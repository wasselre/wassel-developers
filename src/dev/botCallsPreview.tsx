import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@/index.css';
import { useAppStore } from '@/stores/appStore';
import BotCallsSection from '@/pages/Settings/Workspaces/BotCallsSection';
import type { BotCalls, BotCallsApi, BotCallRow } from '@/lib/botCalls/client';
import type { WorkspaceConfig } from '@/lib/access/types';

if (!import.meta.env.DEV) throw new Error('Local preview only');

// Synthetic data only: no ManyChat, Supabase or customer data.
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const row = (i: number, x: Partial<BotCallRow>): BotCallRow => ({
  id: `r${i}`, received_at: ago(i * 7), event_at: ago(i * 7), event: 'location', source: 'manychat_request', outcome: 'task_created', detail: null,
  contact_id: String(5000 + i), client_id: `c${i}`, client_name: `عميل ${i + 1}`, phone: '966550000000', project_name: 'سما الخيول العربية',
  broadcast_label: i % 2 ? 'Samma-d2-g-1' : null, task_id: `t${i}`, task_status: 'open', task_rep: 'أحمد النعماني', ...x,
});
let state: BotCalls = {
  settings: { enabled: false, events: { location: true, register_interest: true, visit_request: true, call_request: true }, handled_hours: 24, call_request_tag_id: null },
  capture_on: true,
  test_numbers: [{ phone: '966554107812', label: 'Abdulrahman (test)', created_at: ago(30) }],
  last_7_days: { task_created: 21, task_updated: 6, recently_called: 4, has_appointment: 1, disabled: 3, no_client: 1 },
  recent: [
    row(0, { event: 'register_interest', outcome: 'task_updated' }),
    row(1, {}),
    row(2, { event: 'visit_request', source: 'mirror', outcome: 'recently_called', task_id: null, task_status: null, task_rep: null }),
    row(3, { event: 'call_request', project_name: null, task_status: 'completed' }),
    row(4, { outcome: 'no_evidence', client_id: null, client_name: null, task_id: null, task_status: null, task_rep: null, project_name: null }),
    row(5, { outcome: 'no_client', detail: 'Multiple clients match this phone; manager review required', client_id: null, task_id: null, task_status: null, task_rep: null }),
  ],
};
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const api: BotCallsApi = {
  load: async () => { await wait(); return state; },
  save: async (_id, payload) => { await wait(); state = { ...state, settings: { ...state.settings, ...payload } }; return state; },
  testNumber: async (_id, action, phone, label) => {
    await wait();
    const p = phone.replace(/\D/g, '').replace(/^0/, '966');
    state = { ...state, test_numbers: action === 'add' ? [...state.test_numbers, { phone: p, label: label || null, created_at: ago(0) }] : state.test_numbers.filter((x) => x.phone !== phone) };
    return { ...state, cancelled: action === 'add' ? 1 : 0 };
  },
};
const config = { workspace: { id: 'ws-sales', kind: 'sales' }, my_permissions: { 'workspace.settings.manage': 'all' }, members: [] } as unknown as WorkspaceConfig;

function Preview() {
  const [ar, setAr] = useState(true);
  return <MemoryRouter><div className="min-h-screen bg-cream p-4 md:p-8" dir={ar ? 'rtl' : 'ltr'}>
    <header className="flex flex-wrap gap-3 items-center mb-5 text-xs"><span>LOCAL PREVIEW · SYNTHETIC DATA</span>
      <button type="button" className="ms-auto underline" onClick={() => { setAr(!ar); useAppStore.setState({ language: ar ? 'en' : 'ar' }); }}>العربية / English</button></header>
    <div className="max-w-4xl"><BotCallsSection key={String(ar)} config={config} save={async () => true} busy={false} api={api} /></div>
  </div></MemoryRouter>;
}
useAppStore.setState({ language: 'ar' });
createRoot(document.getElementById('root')!).render(<Preview />);
