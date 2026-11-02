// The flow builder with a sample flow and no database, to check how it draws and edits.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useAppStore } from '@/stores/appStore';
import { supabase } from '@/lib/supabase';
import { FlowBuilder } from '@/pages/WhatsAppCloud/flows/FlowsPage';
import type { CloudFlow } from '@/lib/whatsappCloud/data';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV || supabase) throw new Error('Synthetic preview requires DEV and an unconfigured database');

const sample: CloudFlow = {
  id: '00000000-0000-4000-8000-000000000301',
  name_ar: 'ترحيب العملاء الجدد',
  name_en: 'Welcome new customers',
  status: 'draft',
  sessions: [],
  triggers: [{ type: 'first_message' }, { type: 'keyword', keywords: ['السعر', 'price'], match: 'contains' }],
  graph: {
    version: 1,
    start: 'hello',
    nodes: [
      { id: 'hello', type: 'text', text: 'أهلاً {{first_name|بك}}، يسعدنا تواصلك', next: 'menu' },
      { id: 'menu', type: 'buttons', text: 'كيف نخدمك؟', buttons: [{ id: 'menu_1', title: 'الأسعار', next: 'prices' }, { id: 'menu_2', title: 'حجز زيارة', next: 'beds' }], otherwise: null, timeout: { minutes: 60, next: 'later' } },
      { id: 'prices', type: 'text', text: 'تبدأ الأسعار من ٩٠٠ ألف ريال', next: null },
      { id: 'beds', type: 'question', text: 'كم غرفة نوم تحتاج؟', saveAs: 'bedrooms', expect: 'number', next: 'person' },
      { id: 'person', type: 'handoff', note: 'يريد زيارة' },
      { id: 'later', type: 'text', text: 'نحن هنا متى احتجتنا', next: null },
    ],
  },
  published_version: null,
  published_at: null,
  position: 0,
  version: 1,
  updated_at: new Date().toISOString(),
};

function Preview() {
  const [ar, setAr] = useState(true);
  useAppStore.setState({ language: ar ? 'ar' : 'en' });
  return (
    <div className="min-h-screen bg-white p-4">
      <button type="button" className="mb-3 rounded-lg border px-3 py-1 text-sm" onClick={() => setAr((v) => !v)}>{ar ? 'English' : 'العربية'}</button>
      <FlowBuilder key={String(ar)} initial={sample} ar={ar} canManage onClose={() => undefined} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
