import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@/index.css';
import '@/lib/i18n';
import { useAppStore } from '@/stores/appStore';
import { HomeView } from '@/pages/Home/HomeOverview';
import type { HomeApi, HomeNow, HomePeriod } from '@/lib/home/client';

if (!import.meta.env.DEV) throw new Error('Local preview only');

// Synthetic data only: shapes match the database, no customer data or writes.
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const hour = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const ahead = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const rows = (n: number, f: (i: number) => Record<string, unknown>) => Array.from({ length: n }, (_, i) => ({ client_id: `c${i}`, name: `عميل ${i + 1}`, at: hour(2 + i), ...f(i) }));
const now: HomeNow = {
  at: hour(0),
  overdue: { count: 86, rows: rows(12, (i) => ({ task_id: `t${i}`, type: i % 2 ? 'appointment_booking_call' : 'whatsapp_follow_up', rep: 'أحمد النعماني', at: hour(30 + i) })) },
  waiting: { count: 22, rows: rows(6, (i) => ({ text: i % 2 ? 'كم سعر الفيلا؟' : 'سما الخيول ٣' })) },
  missed_calls: { count: 1, rows: rows(1, () => ({ task_id: 'm1', rep: 'أحمد النعماني' })) },
  no_task: { count: 5, rows: rows(5, (i) => ({ what: i % 2 ? 'message' : 'ضغط بيانات المشروع' })) },
  hot: rows(4, (i) => ({ why: ['visit_request', 'result:interested', 'sales_request', 'register_interest'][i] })), hot_count: 4,
  visits: [{ id: 'a1', client_id: 'c1', name: 'فهد', at: ahead(3), status: 'confirmed', project: 'سما الخيول العربية', rep: 'أحمد النعماني' },
    { id: 'a2', client_id: 'c2', name: 'سعد', at: ahead(26), status: 'scheduled', project: 'الخيول 58', rep: 'طارق بن عمير' }],
};
const period = (range: 'today' | 'week'): HomePeriod => ({
  range, from: hour(range === 'week' ? 168 : 9), to: hour(0),
  now: range === 'week' ? { new_clients: 106, reached: 128, booked: 12, visits: 8, reserved: 0 } : { new_clients: 9, reached: 14, booked: 2, visits: 1, reserved: 0 },
  before: range === 'week' ? { new_clients: 14, reached: 8, booked: 0, visits: 0, reserved: 3 } : { new_clients: 12, reached: 10, booked: 2, visits: 0, reserved: 0 },
  sources: [{ source: 'broadcast', clients: 72, contacted: 11 }, { source: 'whatsapp', clients: 14, contacted: 9 }, { source: 'manual', clients: 14, contacted: 4 }, { source: 'call', clients: 6, contacted: 6 }],
  team: [{ user_id: 'u1', name: 'أحمد النعماني', done: 46, due: 6, overdue: 84, calls: 14, connected: 9, booked: 12 },
    { user_id: 'u2', name: 'طارق بن عمير', done: 5, due: 3, overdue: 2, calls: 6, connected: 4, booked: 1 },
    { user_id: null, name: null, done: 0, due: 2, overdue: 0, calls: 0, connected: 0, booked: 0 }],
  projects: [{ id: 'p1', name: 'سما الخيول العربية', interest: 426, booked: 12, visits: 8, reserved: 0, units: 17 },
    { id: 'p2', name: 'الخيول 58', interest: 11, booked: 0, visits: 0, reserved: 0, units: 24 }],
});
const api: HomeApi = { now: async () => { await wait(); return now; }, period: async (r) => { await wait(500); return period(r); } };

function Preview() {
  const [ar, setAr] = useState(true);
  useAppStore.setState({ language: ar ? 'ar' : 'en' } as never);
  return <MemoryRouter><main dir={ar ? 'rtl' : 'ltr'} className="mx-auto p-4 space-y-3">
    <div className="flex gap-3 items-center text-sm bg-amber-50 rounded-xl p-2"><b>Synthetic preview · no customer data or writes</b>
      <button type="button" className="border rounded px-2" onClick={() => setAr((v) => !v)}>{ar ? 'English' : 'العربية'}</button></div>
    <HomeView api={api} />
  </main></MemoryRouter>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
