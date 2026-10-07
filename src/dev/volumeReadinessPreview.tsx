import React from 'react';
import { createRoot } from 'react-dom/client';
import { useAppStore } from '@/stores/appStore';
import { supabase } from '@/lib/supabase';
import CallHistoryPanel from '@/pages/Records/components/CallHistoryPanel';
import type { CallLog } from '@/types';
import type { CallHistoryCursor } from '@/lib/hatif/client';
import '@/index.css';

if (!import.meta.env.DEV || supabase) throw new Error('Synthetic QA requires development mode and no configured database.');
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return Promise.reject(new Error('Remote actions blocked in synthetic QA.'));
  return originalFetch(input, init);
};
useAppStore.setState({ initialized: true, language: 'en', currentUserId: null });
const rows = Array.from({ length: 1293 }, (_, i) => ({ id: String(1293 - i).padStart(5, '0'), creation_time: '2026-10-07T09:00:00Z', contact_phone: '+966501234567', status: 'completed', type: 'inbound', duration_seconds: 60,
  agent_name: `Synthetic call ${1293 - i}`, summary: `Synthetic summary ${1293 - i}`, transcription: null, recording_url: null } as unknown as CallLog));
const listeners = new Set<() => void>();
let reads = 0; let onRead = () => {};
const api = {
  async listCallsPage(phones: string[], before?: CallHistoryCursor) {
    reads++; onRead(); await new Promise(resolve => setTimeout(resolve, 120));
    const eligible = phones.includes('0501234568') ? [] : rows.filter(r => !before || r.creation_time < before.time || (r.creation_time === before.time && r.id < before.id));
    return { calls: eligible.slice(0, 50), hasMore: eligible.length > 50 };
  },
  subscribeToCallsForPhone(_phone: string | null | undefined, callback: () => void) {
    listeners.add(callback); return () => { listeners.delete(callback); };
  },
};
function Preview() {
  const language = useAppStore(s => s.language);
  const [requests, setRequests] = React.useState(0);
  const [phone, setPhone] = React.useState('0501234567');
  onRead = () => setRequests(reads);
  return <div className="min-h-screen bg-cream p-5" dir={language === 'ar' ? 'rtl' : 'ltr'}>
    <header className="mb-4 flex flex-wrap gap-4 items-center">
      <strong>LOCAL SYNTHETIC QA · 1,293 calls · writes blocked</strong>
      <button onClick={() => useAppStore.setState({ language: language === 'ar' ? 'en' : 'ar' })}>العربية / English</button>
      <button onClick={() => { for (let i = 0; i < 100; i++) for (const notify of listeners) notify(); }}>Simulate 100 realtime events</button>
      <button onClick={() => setPhone(p => p === '0501234567' ? '0501234568' : '0501234567')}>Switch client</button>
      <output>Requests: {requests}</output>
    </header>
    <CallHistoryPanel phones={[phone]} api={api} />
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
