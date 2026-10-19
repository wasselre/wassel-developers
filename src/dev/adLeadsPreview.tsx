import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AdLeadsPanel } from '../pages/Marketing/StudioAdLeads';
import type { AdAttributionApi, AdLeadRow, AdLink, AdLinkInput, FunnelStep } from '../lib/adAttribution/client';
import '../pages/Marketing/studio.css';
// A DEV-only exercise of the campaign «Ad leads» tab (docs/ad-attribution.md). Synthetic data; no requests.
if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const CAMPAIGN = '00000000-0000-4000-8000-000000000001';
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString();
const link = (n: string, tag: string, ad: string, contacts: number, fresh: number, inApp: boolean): AdLink => ({
  id: 'link-' + n, tag_id: tag, tag_name: `Samma-IG1-G1(${n}P)`, meta_ad_id: ad, label: `Samma Ad${n}`, active: true,
  project_id: 'p', project_name: 'سما الخيول العربية', campaign_id: CAMPAIGN, campaign_name: 'Samma - IG1',
  ad_row_id: inApp ? 'row-' + n : null, ad_name: inApp ? `Samma - IG1 - G1 - Ad${n}` : null, ad_set_name: inApp ? 'Samma - IG1 - G1' : null, in_app: inApp,
  updated_at: at(600), leads: contacts + 1, contacts, new_clients: fresh, tasks: contacts, last_at: contacts ? at(contacts * 7) : null,
});
let links: AdLink[] = [
  link('1', '70000001', '120252390372720732', 9, 7, true), link('3', '70000003', '120252392129360732', 6, 5, true),
  link('7', '70000007', '120252392132630732', 4, 4, false), link('8', '70000008', '120252392136440732', 0, 0, false),
];
const recent: AdLeadRow[] = [
  { id: 'r1', event_at: at(3), received_at: at(3), source: 'manychat_request', outcome: 'task_updated', detail: null, label: 'Samma Ad3', meta_ad_id: '120252392129360732',
    new_client: true, client_id: 'c1', client_name: 'عميل تجريبي', phone: '966551200001', task_id: 't1', task_status: 'open', task_result: null, task_rep: 'Ahmed' },
  { id: 'r2', event_at: at(40), received_at: at(25), source: 'mirror', outcome: 'task_created', detail: null, label: 'Samma Ad7', meta_ad_id: '120252392132630732',
    new_client: false, client_id: 'c2', client_name: null, phone: '966551200002', task_id: 't2', task_status: 'completed', task_result: 'appointment_booked', task_rep: 'Ahmed' },
  { id: 'r3', event_at: at(90), received_at: at(90), source: 'manychat_request', outcome: 'test_number', detail: null, label: 'Samma Ad1', meta_ad_id: '120252390372720732',
    new_client: false, client_id: null, client_name: null, phone: '966554107812', task_id: null, task_status: null, task_result: null, task_rep: null },
];
const funnel = (k: number): Record<FunnelStep, number> => ({ '1_in_group': k, '2_contacted': Math.round(k * 0.9), '3_reached': Math.round(k * 0.6),
  '4_interested': Math.round(k * 0.4), '5_booked': Math.round(k * 0.3), '6_visited': Math.round(k * 0.1), '7_reserved': 0 });
const api: AdAttributionApi = {
  links: async () => ({ can_manage: true, links }),
  recent: async () => recent,
  funnel: async (g) => funnel(g.campaign_ids ? links.reduce((a, x) => a + x.contacts, 0) : links.find((x) => g.ad_tag_ids?.includes(x.id))?.contacts ?? 0),
  save: async (l: AdLinkInput) => {
    await new Promise((r) => setTimeout(r, 150));
    if (links.some((x) => x.tag_id === l.tag_id && x.id !== l.id)) throw Error('This ManyChat tag is already linked to an ad');
    const n = l.label.replace(/\D/g, '') || '9';
    const next = { ...link(n, l.tag_id, l.meta_ad_id, 0, 0, false), id: l.id ?? 'link-new-' + n, label: l.label, tag_name: l.tag_name ?? null, active: l.active ?? true };
    links = l.id ? links.map((x) => (x.id === l.id ? { ...x, ...next, contacts: x.contacts } : x)) : [...links, next];
    return next;
  },
};

function Preview() {
  const [ar, setAr] = React.useState(true);
  return <main className="alk-marketing" dir={ar ? 'rtl' : 'ltr'} style={{ maxWidth: 1100, margin: '30px auto', padding: 24, fontFamily: 'Arial', background: '#f5f2ee' }}>
    <div className="alk-header"><div><span className="alk-eyebrow">ALKHOYOOL · DEV QA</span><h1>Samma - IG1</h1>
      <p>{ar ? 'بيانات تجريبية — لا اتصال بالحساب' : 'Synthetic data — no account requests'}</p></div>
      <button className="alk-btn" onClick={() => setAr(!ar)}>العربية / English</button></div>
    <MemoryRouter><AdLeadsPanel key={String(ar)} campaignId={CAMPAIGN} projectId="p" since={at(60 * 24 * 30)} ar={ar} api={api} /></MemoryRouter>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
