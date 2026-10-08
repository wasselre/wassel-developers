import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate, useSearchParams, useNavigate } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { SEED_MODELS } from '@/data/seedModels';
import SalesWorkspace, { SalesWhatsAppFrame } from '@/pages/Sales/SalesWorkspace';
import WhatsAppSourceTabs from '@/pages/Chats/components/WhatsAppSourceTabs';
import { Preview as SyntheticUnifiedInbox } from './manychatInboxPreview';
import { useAccessStore } from '@/lib/access/useAccess';
import type { AppRecord, ChatMessage, User, Profile } from '@/types';
import '@/index.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const records: Record<string, AppRecord[]> = Object.fromEntries(SEED_MODELS.map(m => [m.id, []]));
function row(model: string, n: number, data: Record<string, unknown>) {
  const modelId = SEED_MODELS.find(m => m.name === model)!.id;
  records[modelId]!.push({ id: id(n), model_id: modelId, data, created_at: stamp(-90), updated_at: stamp(-2), version: 1 });
}
row('all_projects', 101, { project_name: 'مساكن لافندر · نموذج', name_en: 'Lavender Residences · sample' });
const names = ['عبدالله · نموذج', 'نورة · نموذج', 'سارة · نموذج'];
names.forEach((name, n) => {
  const wid = `96650000000${n}@c.us`;
  row('clients', 201 + n, { client_name: name, phone_number: `+96650000000${n}`, client_owner: id(1), main_project_id: id(101), client_stage: 'تواصل واتساب', client_status: 'مهتم', preferred_unit_type: ['شقة'], preferred_bedrooms: { min: 3, max: 4 }, budget: { min: 1000000, max: 1500000 }, creation_source: 'whatsapp', original_campaign_id: 'synthetic-campaign' });
  row('chats', 301 + n, { wid, name, phone: `+96650000000${n}`, kind: 'user', status: 'active', client_link: id(201 + n), device_id: 'alkhoyool_sales', last_message_at: stamp(-n * 15), last_message_flow: n === 1 ? 'out' : 'in', last_message_preview: n === 1 ? 'بانتظار تأكيد الوقت المناسب' : 'أرغب بمعرفة تفاصيل المشروع وموعد الزيارة', unread_count: n === 1 ? 0 : 2 });
  row('followups', 401 + n, { client_id: id(201 + n), client_name: name, client_phone: `+96650000000${n}`, sales_rep: id(1), followup_type: ['whatsapp_follow_up'], followup_status: 'in_progress', scheduled_datetime: stamp(n === 1 ? 120 : -20), whatsapp_state: n === 1 ? 'message_sent_waiting_response' : 'replied', followup_number: 1 });
});
row('chats', 309, { wid: '966500000009@c.us', name: 'عميل جديد · نموذج', phone: '+966500000009', kind: 'user', status: 'active', device_id: 'alkhoyool_sales', last_message_at: stamp(-45), last_message_flow: 'in', last_message_preview: 'أرغب بالتواصل مع المبيعات', unread_count: 1 });
const messages: Record<string, ChatMessage[]> = {};
names.forEach((_, n) => {
  const wid = `96650000000${n}@c.us`;
  messages[wid] = ['السلام عليكم، هل توجد شقق بثلاث غرف؟', 'وعليكم السلام. يسعدنا مساعدتك في مشاريع الخيول العربية. ما الميزانية المناسبة لك؟', 'حوالي مليون ونصف. ممكن أشوف تفاصيل المشروع وأحجز زيارة؟'].map((body, i) => ({ id: `synthetic-${n}-${i}`, chat_wid: wid, device_id: 'alkhoyool_sales', flow: i === 1 ? 'out' : 'in', kind: 'text', body, from_phone: null, to_phone: null, ack: i === 1 ? 'read' : null, date: stamp(-8 + i * 2), media_file_id: null, media_mime: null, media_size: null, media_caption: null, reference: null, quoted: null }));
});
void i18n.changeLanguage('ar');
const user = { id: id(1), name_ar: 'سلمان · نموذج', name_en: 'Salman · sample', email: 'sample@example.invalid', profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp(-90), updated_at: stamp(-90) } as User;
const profile = { id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [], created_at: stamp(-90), updated_at: stamp(-90) } as Profile;
useAppStore.setState({
  initialized: true, currentUserId: user.id, language: 'ar', users: [user], profiles: [profile], models: SEED_MODELS, records,
  waDevices: [], waDevicesLive: [], waDevicesLoaded: true, chatMessages: messages,
  subscribeToAllChats: () => {}, unsubscribeFromAllChats: () => {}, markChatAsRead: () => {},
  loadChatsFromHaberchat: async () => {}, loadMessagesForChat: async () => ({ hasMore: false }),
  loadMessageProjects: async () => {}, loadLinkEngagement: async () => {},
  saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'Preview: writes disabled.' }),
});
useAccessStore.setState({ me: { user_id: user.id, is_owner: true, workspaces: [] }, status: 'ready', load: async () => {} });
function WorkspacePreview() {
  const [params] = useSearchParams(), navigate = useNavigate();
  const ar = useAppStore(s => s.language === 'ar');
  if (params.get('source') !== 'unified') return <SalesWorkspace/>;
  return <SalesWhatsAppFrame isAr={ar}><div className="chats-split h-[calc(var(--app-height)-8rem)] md:h-[calc(100vh-8rem)] shrink-0 min-h-0 flex flex-col overflow-hidden rounded-2xl border border-sand/20 bg-white"><WhatsAppSourceTabs unified isAr={ar} onChange={unified => navigate(unified ? '/sales-workspace/whatsapp?source=unified' : `/sales-workspace/whatsapp/${id(301)}`)}/><SyntheticUnifiedInbox bare/></div></SalesWhatsAppFrame>;
}
function Preview() {
  const ar = useAppStore(s => s.language === 'ar');
  React.useEffect(() => { document.documentElement.dir = ar ? 'rtl' : 'ltr'; }, [ar]);
  return <div><header className="h-[68px] flex gap-3 items-center p-3 bg-white border-b border-sand text-xs"><img src="/assets/alkhoyool-logo-full.png" alt="Alkhoyool" className="h-10 object-contain"/><span>LOCAL PREVIEW · SYNTHETIC DATA · NO LIVE ACTIONS</span><button className="ms-auto text-copper underline" onClick={() => { const language = ar ? 'en' : 'ar'; useAppStore.setState({ language }); void i18n.changeLanguage(language); }}>العربية / English</button></header><main className="px-4 md:px-8 py-6"><HashRouter><Routes><Route path="/sales-workspace/:section" element={<WorkspacePreview/>}/><Route path="/sales-workspace/whatsapp/:recordId" element={<WorkspacePreview/>}/><Route path="*" element={<Navigate to="/sales-workspace/whatsapp?source=unified" replace/>}/></Routes></HashRouter></main></div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview/></React.StrictMode>);
