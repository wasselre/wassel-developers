import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import { useAppStore } from '@/stores/appStore';
import EvidenceDialog from '@/pages/Sales/whatsappReports/EvidenceDialog';
import GlobalManyChatPopup from '@/pages/Chats/components/GlobalManyChatPopup';
import ManyChatReplyComposer from '@/pages/Chats/components/ManyChatReplyComposer';
import type { ClientHistoryApi } from '@/lib/manychatClientHistory/client';
import type { MirrorItem } from '@/lib/manychatMirror/client';
import type { ReportApi } from '@/lib/whatsappReports/types';

if (!import.meta.env.DEV) throw new Error('Local preview only');
useAppStore.setState({ language: 'ar' });
const contacts = ['100', '101'].map((id, i) => ({ account_id: '1569714', contact_id: id,
  display_name: i ? 'عميل تجريبي ب' : 'عميل تجريبي أ', phone: null, whatsapp_id: null,
  last_activity_at: '2026-10-10T09:00:00Z', history_complete: true }));
const historyApi: ClientHistoryApi = {
  contacts: async () => contacts,
  items: async (_client, contact) => ({ items: Array.from({ length: 10 }, (_, i): MirrorItem => ({
    contact_id: contact, channel: 'whatsapp', source_key: String(i).padStart(64, '0'), item_kind: 'message',
    direction: i % 2 ? 'out' : 'in', sort_id: i, part_index: 0, occurred_at: '2026-10-10T09:00:00Z',
    text_content: `${contact} · ${i % 2 ? 'أهلاً بك، الموعد مناسب. هذه رسالة تجريبية.' : 'مرحباً، أرغب بزيارة المشروع. هذه رسالة تجريبية.'}`, payload: {},
  })) }),
};
const reportApi: ReportApi = {
  report: async () => { throw new Error('Not used in synthetic evidence preview'); },
  evidence: async () => ({ total: 2, rows: contacts.map(c => ({ contact_id: c.contact_id, display_name: c.display_name,
    phone: null, source_message_id: c.contact_id, occurred_at: '2026-10-10T09:00:00Z', direction: 'in',
    kind: 'text', author: null, text: 'مرحباً، أرغب بزيارة المشروع.', source_error: null })) }),
};
const selection = { title: 'عملاء من لوحة المؤشرات', filter: {}, expected: 2, query: { from: '2026-10-10', to: '2026-10-10' } };
function Preview() {
  const [evidence, setEvidence] = useState(false);
  const isAr = useAppStore(s => s.language === 'ar');
  return <main className="min-h-screen bg-cream p-4 md:p-8" dir={isAr ? 'rtl' : 'ltr'}>
    <p className="text-xs mb-6">LOCAL PREVIEW · SYNTHETIC DATA · NO SENDING</p>
    <button className="underline mb-6" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' })}>العربية / English</button>
    <section className="bg-white p-6 rounded-xl max-w-3xl"><h1 className="font-bold text-xl mb-4">{isAr ? 'لوحة المؤشرات' : 'Dashboard'}</h1>
      <button className="bg-copper text-white px-4 py-2 rounded-lg" onClick={() => setEvidence(true)}>{isAr ? 'عرض العملاء (٢)' : 'View clients (2)'}</button>
    </section>
    <section className="bg-white mt-6 rounded-xl max-w-3xl overflow-hidden"><p className="p-4">{isAr ? 'زر المحادثة داخل مساحة العمل' : 'Conversation action in the workspace'}</p><ManyChatReplyComposer accountId="1569714" contactId="100" isAr={isAr} /></section>
    {evidence && <EvidenceDialog selection={selection} isAr={isAr} api={reportApi} onClose={() => setEvidence(false)} />}
    <GlobalManyChatPopup api={historyApi} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
