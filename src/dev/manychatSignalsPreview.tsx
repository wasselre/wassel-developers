import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@/index.css';
import '@/pages/Sales/levelZero.css';
import { useAppStore } from '@/stores/appStore';
import ManyChatSection, { MemberManyChatEmail } from '@/pages/Settings/Workspaces/ManyChatSection';
import ClientManyChatSummary from '@/pages/Clients/components/ClientManyChatSummary';
import SalesRequestsCard from '@/pages/Sales/SalesRequestsCard';
import type { WorkspaceConfig } from '@/lib/access/types';
import type { ClientManyChat, ManyChatSettings, ManyChatSignalsApi, SalesRequestsReport, Signal } from '@/lib/manychatSignals/client';

if (!import.meta.env.DEV) throw new Error('Local preview only');

// Local preview with synthetic data only (no backend): Settings → ManyChat,
// a member's ManyChat email, the client profile summary and the board card.
const P = { sama: 'p-sama', p58: 'p-58', sak: 'p-sak' };
const sig = (id: string, label: string, meaning: Signal['meaning'], project: string | null, events: number, extra: Partial<Signal> = {}): Signal => ({
  id: 's' + id, source_kind: 'tag', source_id: id, field_value: '', label, meaning, project_id: project, model: null, campaign: null, active: true, events,
  updated_at: '2026-10-11T09:00:00Z', ...extra,
});
let settings: ManyChatSettings = {
  signals: [
    sig('89349520', 'سما الخيول', 'project_view', P.sama, 96), sig('98482493', 'ضغط موقع المشروع - سما الخيول', 'location', P.sama, 1),
    sig('98092221', 'سما الخيول - مهتم - النموذج A', 'register_interest', null, 2, { model: 'A' }),
    sig('96578433', 'سما الخيول - مهتم («التحدث مع المبيعات»)', 'sales_request', P.sama, 8),
    sig('53222191', 'الخيول 58 - بيانات المشروع - مبيعات -', 'sales_request', P.p58, 366), sig('53222218', 'الخيول 58 - بيانات المشروع - موقع المشروع', 'location', P.p58, 1480),
    sig('51347265', 'صيانة - عام', 'maintenance', null, 95), sig('98469997', 'Samma-Priv-2', 'campaign', P.sama, 3, { campaign: 'Samma-Priv-2' }),
    { ...sig('15018444', 'تسجيل اهتمام - الاسم', 'registration_name', null, 10), source_kind: 'field' },
    sig('89349521', 'سما الخيول - بيانات المشروع - مبيعات (يُضاف عند «العودة» و«لا شكرا»)', 'ignore', null, 30),
  ],
  unmapped_tags: [{ tag_id: '55866460', name: 'INS Ad - (58 - C1 - S1 - V1)', contacts: 101 }, { tag_id: '65084098', name: 'G3', contacts: 249 }],
  fields: [], projects: [{ id: P.sama, name: 'سما الخيول العربية' }, { id: P.p58, name: 'الخيول 58' }, { id: P.sak, name: 'سكينة' }],
  agents: [
    { manychat_user_id: '11086315', name: 'عبدالرحمن الأنصاري', email: 'abdulrahman@example.test', last_seen_at: '2026-10-08T12:25:37Z', user_id: 'u1' },
    { manychat_user_id: '6159586', name: 'Ahmed Alnomani', email: null, last_seen_at: '2026-10-08T09:12:26Z', user_id: null },
  ],
  members: [{ user_id: 'u1', manychat_email: 'abdulrahman@example.test', manychat_user_id: '11086315' }, { user_id: 'u2', manychat_email: null, manychat_user_id: null }],
  duplicates: { registration: [{ id: 'd1', client_id: 'c1', client_name: 'محمد العتيبي', other_client_id: 'c2', other_client_name: 'خالد العتيبي', phone: '966551112233', detected_at: '2026-10-10T10:04:00Z' }],
    shared_phone: [{ phone: '966500000009', clients: [{ id: 'c3', name: 'سارة' }, { id: 'c4', name: 'Sara' }] }] },
  team_list_at: '2026-10-11T09:30:00Z',
};
const client: ClientManyChat = {
  interest: [
    { client_id: 'c1', project_id: P.sama, project_name: 'سما الخيول العربية', level: 5, level_at: { 1: '2026-10-10T07:01:00Z', 5: '2026-10-10T07:02:00Z' }, first_at: '2026-10-10T07:01:00Z', last_at: '2026-10-10T07:03:00Z', model: 'AC', campaign: 'Samma-Priv-2', sales_requests: 2, signals: 5 },
    { client_id: 'c1', project_id: P.p58, project_name: 'الخيول 58', level: 2, level_at: { 2: '2026-10-09T15:00:00Z' }, first_at: '2026-10-09T15:00:00Z', last_at: '2026-10-09T15:00:00Z', model: null, campaign: null, sales_requests: 0, signals: 1 },
  ],
  requests: [
    { id: 'r2', requested_at: '2026-10-10T19:30:00Z', repeats: 0, project_name: 'سما الخيول العربية', signal_label: 'سما الخيول - مهتم', due_at: '2026-10-11T05:15:00Z', inside_hours: false, first_reply_at: null, reply_via: null, replied_by: null, replier_label: null, assigned_user_id: 'u1', task_id: 't2', task_status: 'open', task_result: null },
    { id: 'r1', requested_at: '2026-10-10T07:02:00Z', repeats: 1, project_name: 'سما الخيول العربية', signal_label: 'سما الخيول - مهتم', due_at: '2026-10-10T07:07:00Z', inside_hours: true, first_reply_at: '2026-10-10T07:05:00Z', reply_via: 'manychat', replied_by: 'u1', replier_label: 'عبدالرحمن الأنصاري', assigned_user_id: 'u1', task_id: 't1', task_status: 'completed', task_result: 'callback_reached' },
  ],
  timeline: [
    { at: '2026-10-10T19:30:00Z', kind: 'sales_request', project_name: 'سما الخيول العربية' },
    { at: '2026-10-10T07:05:00Z', kind: 'reply', label: 'عبدالرحمن الأنصاري', value: 'manychat', minutes: 3 },
    { at: '2026-10-10T07:03:00Z', kind: 'sales_request', project_name: 'سما الخيول العربية' },
    { at: '2026-10-10T07:02:00Z', kind: 'register_interest', project_name: 'سما الخيول العربية', model: 'AC' },
    { at: '2026-10-10T07:01:30Z', kind: 'location', project_name: 'سما الخيول العربية' },
    { at: '2026-10-10T07:01:00Z', kind: 'project_view', project_name: 'سما الخيول العربية' },
    { at: '2026-10-10T07:00:00Z', kind: 'campaign', campaign: 'Samma-Priv-2' },
    { at: '2026-10-09T15:00:00Z', kind: 'location', project_name: 'الخيول 58' },
    { at: '2026-10-09T14:59:00Z', kind: 'registration_name', value: 'محمد العتيبي' },
  ],
  fields: [], tags: [],
};
const report: SalesRequestsReport = {
  target_pct: 95, count: 14, replied: 12, on_time: 11, measured: 13, median_minutes: 3.5, waiting: 2,
  by_person: [{ user_id: 'u1', name: 'عبدالرحمن الأنصاري', count: 9, on_time: 8, median_minutes: 3 }, { user_id: 'u2', name: 'Ahmed', count: 5, on_time: 3, median_minutes: 6.5 }],
  by_project: [{ project_id: P.sama, name: 'سما الخيول العربية', count: 8, on_time: 7 }, { project_id: P.p58, name: 'الخيول 58', count: 6, on_time: 4 }],
  late: [{ id: 'r2', client_id: 'c1', client_name: 'محمد العتيبي', requested_at: '2026-10-10T19:30:00Z', due_at: '2026-10-11T05:15:00Z', first_reply_at: null, task_id: 't2', person: 'عبدالرحمن الأنصاري' }],
};
const wait = () => new Promise((r) => setTimeout(r, 250));
const api: ManyChatSignalsApi = {
  settings: async () => { await wait(); return settings; },
  save: async (_ws, action, payload) => {
    await wait();
    if (action === 'signal_save') {
      const p = payload as unknown as Signal;
      if (!/^[0-9]+$/.test(String(p.source_id))) throw new Error('Use the ManyChat tag or field ID (digits)');
      const row = { ...sig(p.source_id, p.label ?? '', p.meaning, p.project_id ?? null, 0), ...p, id: p.id ?? 's' + p.source_id } as Signal;
      settings = { ...settings, signals: [...settings.signals.filter((s) => s.id !== row.id), row], unmapped_tags: settings.unmapped_tags.filter((t) => t.tag_id !== row.source_id) };
    } else if (action === 'signal_delete') settings = { ...settings, signals: settings.signals.filter((s) => s.id !== payload.id) };
    else if (action === 'member_email_save') settings = { ...settings, members: settings.members.map((m) => (m.user_id === payload.user_id ? { ...m, manychat_email: payload.manychat_email as string | null } : m)) };
    else if (action === 'duplicate_dismiss') settings = { ...settings, duplicates: { ...settings.duplicates, registration: settings.duplicates.registration.filter((d) => d.id !== payload.id) } };
    return settings;
  },
  client: async () => { await wait(); return client; },
  report: async () => { await wait(); return report; },
};
const config = {
  workspace: { id: 'ws', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات' },
  members: [{ user_id: 'u1', name_en: 'Abdulrahman', name_ar: 'عبدالرحمن', role_ids: [] }, { user_id: 'u2', name_en: 'Ahmed', name_ar: 'أحمد', role_ids: [] }],
  my_permissions: { 'workspace.settings.manage': 'all', 'workspace.members.manage': 'all' }, roles: [],
} as unknown as WorkspaceConfig;

function Preview() {
  const [ar, setAr] = useState(true);
  const [tab, setTab] = useState<'settings' | 'client' | 'board'>('settings');
  const toggle = () => { const next = !ar; setAr(next); useAppStore.setState({ language: next ? 'ar' : 'en' }); };
  return <MemoryRouter><div className="min-h-screen bg-cream p-4 md:p-8" dir={ar ? 'rtl' : 'ltr'}>
    <header className="flex flex-wrap gap-3 items-center mb-5"><span className="text-xs">LOCAL PREVIEW · SYNTHETIC DATA</span>
      {(['settings', 'client', 'board'] as const).map((k) => <button key={k} type="button" className={`px-3 py-1.5 rounded-xl ${tab === k ? 'bg-copper text-white' : 'bg-white'}`} onClick={() => setTab(k)}>{k}</button>)}
      <button type="button" className="ms-auto underline" onClick={toggle}>العربية / English</button></header>
    {tab === 'settings' && <><ManyChatSection config={config} save={async () => true} busy={false} api={api} />
      <div className="bg-white border border-sand/60 rounded-2xl p-5"><MemberManyChatEmail workspaceId="ws" userId="u2" canEdit api={api} /></div></>}
    {tab === 'client' && <div className="max-w-3xl"><ClientManyChatSummary clientId="c1" isAr={ar} api={api} /></div>}
    {tab === 'board' && <div className="lz-board"><div className="lz-cards"><SalesRequestsCard from="2026-10-10T00:00:00Z" to="2026-10-12T00:00:00Z" isAr={ar} timeZone="Asia/Riyadh" api={api} /></div></div>}
  </div></MemoryRouter>;
}
useAppStore.setState({ language: 'ar' });
createRoot(document.getElementById('root')!).render(<Preview />);
