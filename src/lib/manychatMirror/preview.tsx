import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import ManyChatMirror from '@/pages/Chats/components/ManyChatMirror';
import WhatsAppSourceTabs from '@/pages/Chats/components/WhatsAppSourceTabs';
import type { MirrorContact, MirrorCursor, MirrorItem } from './client';
import '@/index.css';

if (!import.meta.env.DEV) throw new Error('ManyChat preview is development-only');
const contacts: MirrorContact[] = Array.from({ length: 123 }, (_, i) => ['عبدالله · نموذج', 'نورة · نموذج', 'عميل تجريبي'][i] || `عميل تجريبي ${i + 1}`).map((display_name, i) => ({
  account_id: '1569714', contact_id: String(100 + i), display_name, phone: null, whatsapp_id: `96650000000${i}`,
  last_activity_at: '2026-10-07T12:00:00Z', history_complete: true,
  profile: { tags: [{ tag_name: 'مهتم · نموذج' }], fields: [{ field: { caption: 'نوع الوحدة' }, value: 'شقة · نموذج' }, { field: { caption: 'ميزانية تجريبية' }, value: 1000000 }] },
}));
const messages: MirrorItem[] = Array.from({ length: 63 }, (_, i) => ({
  contact_id: '100', channel: 'whatsapp', source_key: String(i).padStart(64, '0'), item_kind: i === 5 ? 'system' : 'message',
  direction: i % 2 ? 'out' : 'in', sort_id: i + 1, part_index: 0, occurred_at: new Date(Date.UTC(2026, 9, 7, 8, i)).toISOString(),
  text_content: i % 2 ? 'يسعدنا مساعدتك. هذه رسالة تجريبية في السجل.' : 'أرغب بمعرفة تفاصيل المشروع وحجز موعد زيارة.',
  payload: { kind: 'text', sourceEventType: i === 5 ? 'tag_added' : 'msgin_whatsapp' },
}));
messages[61] = { ...messages[61]!, text_content: 'كتيّب المشروع · نموذج', payload: { kind: 'attachment', authorLabel: 'فريق المبيعات · نموذج',
  model: { content: { data: { file: 'https://manybot-files.manychat.io/synthetic-preview.pdf', mime: 'application/pdf', title: 'كتيّب تجريبي.pdf' } } } } };
messages[62] = { ...messages[62]!, text_content: 'اختر ما تحتاجه · نموذج', payload: { kind: 'wa_list_message', model: { sections: [{ options: [{ caption: 'تفاصيل المشروع' }, { caption: 'حجز زيارة' }] }] } } };
const api = {
  listMirrorContacts: async (offset = 0, search = '') => contacts.filter(c => `${c.display_name} ${c.whatsapp_id}`.toLowerCase().includes(search.toLowerCase())).slice(offset, offset + 60),
  readMirrorSync: async () => ({ state: 'ready' as const, last_successful_at: '2026-10-07T12:00:00Z', conversations_discovered: contacts.length, conversations_completed: contacts.length, unique_messages: messages.length }),
  readMirrorItems: async (id: string, cursor?: MirrorCursor) => {
    const rows = messages.filter(m => m.contact_id === id && (!cursor || m.sort_id < cursor.sortId)).sort((a, b) => b.sort_id - a.sort_id);
    const items = rows.slice(0, 60), last = items[items.length - 1];
    return { items, next: rows.length > 60 && last ? { sortId: last.sort_id, partIndex: last.part_index, sourceKey: last.source_key } : undefined };
  },
};
function Preview() {
  const [ar, setAr] = useState(true);
  const [unified, setUnified] = useState(true);
  return <div className="h-screen flex flex-col bg-white"><header className="p-3 border-b flex gap-4 items-center text-xs">
    <img src="/assets/alkhoyool-logo-full.png" className="h-9" alt="Alkhoyool" />
    <span>LOCAL PREVIEW · SYNTHETIC DATA</span><button onClick={() => setAr(v => !v)} className="ms-auto underline">العربية / English</button>
  </header><WhatsAppSourceTabs unified={unified} isAr={ar} onChange={setUnified} />
  {unified ? <ManyChatMirror isAr={ar} api={api} /> : <div className="m-auto text-gray-400">{ar ? 'محادثات الرقم الحالي · نموذج' : 'Current number conversations · Sample'}</div>}</div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
