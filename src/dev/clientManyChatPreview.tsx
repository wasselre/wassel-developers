import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import ClientManyChatModal from '@/pages/Clients/components/ClientManyChatModal';
import type { ClientConversation, ClientHistoryApi } from '@/lib/manychatClientHistory/client';
import type { MirrorItem } from '@/lib/manychatMirror/client';

if (!import.meta.env.DEV) throw new Error('Local preview only');

// Local preview with synthetic data only: one client with two linked
// conversations (one long enough to page), one with none, one that fails.
const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'];
const conversations: ClientConversation[] = [
  { account_id: '1569714', contact_id: '100', display_name: 'Sample contact A', phone: '+966500000001', whatsapp_id: '966500000001', last_activity_at: '2026-10-08T09:00:00Z', history_complete: true },
  { account_id: '1569714', contact_id: '101', display_name: 'Sample contact A (Instagram)', phone: null, whatsapp_id: null, last_activity_at: '2026-10-01T09:00:00Z', history_complete: true },
];
const items: MirrorItem[] = Array.from({ length: 75 }, (_, i) => ({ contact_id: '100', channel: 'whatsapp', source_key: i.toString(16).padStart(64, '0'), item_kind: 'message', direction: i % 3 ? 'out' : 'in', sort_id: i + 1, part_index: 0,
  occurred_at: new Date(Date.UTC(2026, 9, 6 + Math.floor(i / 30), 8, i)).toISOString(), text_content: i % 3 ? 'أهلاً بك، تم تأكيد موعد زيارتك للمشروع.' : 'مرحباً، أرغب بزيارة المشروع هذا الأسبوع', payload: { kind: 'text', authorLabel: i % 3 ? 'Sample agent' : undefined } }));
items.push({ ...items[0]!, contact_id: '101', channel: 'instagram', source_key: 'f'.repeat(64), text_content: 'Synthetic Instagram message' });
const api = (index: number): ClientHistoryApi => ({
  contacts: async () => { await new Promise(r => setTimeout(r, 300)); if (index === 2) throw new Error('x'); return index === 0 ? conversations : []; },
  items: async (_client, contact, cursor) => {
    await new Promise(r => setTimeout(r, 300));
    const rows = items.filter(m => m.contact_id === contact && (!cursor || m.sort_id < cursor.sortId)).sort((a, b) => b.sort_id - a.sort_id);
    const page = rows.slice(0, 60), last = page[page.length - 1];
    return { items: page, next: rows.length > 60 && last ? { sortId: last.sort_id, partIndex: last.part_index, sourceKey: last.source_key } : undefined };
  },
});
function Preview() {
  const [open, setOpen] = useState<number | null>(0), [ar, setAr] = useState(true);
  return <div className="min-h-screen bg-cream p-4 md:p-8" dir={ar ? 'rtl' : 'ltr'}>
    <header className="flex flex-wrap gap-4 items-center"><span className="text-xs">LOCAL PREVIEW · SYNTHETIC DATA</span><button className="ms-auto underline" onClick={() => setAr(v => !v)}>العربية / English</button></header>
    <div className="flex flex-wrap gap-3 mt-6">{['Linked client', 'No ManyChat history', 'Load failure'].map((label, i) => <button key={label} className="px-4 py-2 rounded-xl bg-white" onClick={() => setOpen(i)}>{label}</button>)}</div>
    {open !== null && <ClientManyChatModal key={open} clientId={ids[open]!} clientName={open === 0 ? 'نورة السبيعي' : 'Sample client'} isAr={ar} api={api(open)} onClose={() => setOpen(null)} />}
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
