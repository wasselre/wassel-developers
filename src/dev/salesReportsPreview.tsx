import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ReportingSections } from '@/pages/Sales/SalesReportingDashboard';
import { SalesReportPanel } from '@/pages/Sales/salesReports/SalesReports';
import type { SalesData } from '@/pages/Sales/salesReports/metrics';
import type { AppRecord } from '@/types';
import '@/index.css';
if (!import.meta.env.DEV) throw new Error('Development-only synthetic preview');
const row = (id: string, data: AppRecord['data']): AppRecord => ({ id, model_id: 'sample', created_at: '', updated_at: '', data });
const data: SalesData = {
  clients: Array.from({ length: 1105 }, (_, i) => row(`c${i}`, { client_name: `Sample client ${i}`, client_stage: i % 3 ? 'جديد' : 'زيارة', client_sources: ['WhatsApp'], client_owner: i % 2 ? 'alice' : 'bob' })),
  followups: [row('f', { client_id: 'c0', sales_rep: 'alice', followup_status: 'completed', scheduled_datetime: '2026-10-01', actual_datetime: '2026-10-02' })],
  appointments: [row('a', { client_id: 'c0', appointment_status: 'confirmed', appointment_date: '2026-10-09', project_id: 'p' })],
  visits: [row('v', { client_id: 'c0', scheduled_datetime: '2026-10-02', sales_representative: 'bob', visit_result: 'interested', project_id: 'p' })],
  reservations: [row('r', { client_id: 'c0', reservation_status: 'sold', sold_at: '2026-10-02', agreed_price: 850000, sales_rep: 'alice', project_id: 'p' })],
};
function Preview() { const [ar, setAr] = useState(false); return <BrowserRouter><main className="max-w-[1400px] mx-auto p-4" dir={ar ? 'rtl' : 'ltr'}><button onClick={() => setAr(v => !v)} className="border rounded p-3">{ar ? 'English' : 'العربية'}</button><span className="px-3 text-sm">Synthetic data · no database writes</span><ReportingSections isAr={ar} calls={<p>Calls placeholder</p>} whatsapp={<p>WhatsApp placeholder</p>} sales={<SalesReportPanel data={data} isAr={ar} names={{ alice: 'Alice', bob: 'Bob' }} projects={{ p: 'Sample project' }} now={Date.parse('2026-10-08T12:00:00Z')}/>}/></main></BrowserRouter>; }
createRoot(document.getElementById('root')!).render(<Preview/>);
