import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@/index.css';
import { useAppStore } from '@/stores/appStore';
import DashboardTabs, { type Slots } from '@/pages/Sales/dashboards/DashboardsSection';
import { AdsDaily, AdsOverview, AdsPerAd } from '@/pages/Sales/dashboards/AdsBlocks';
import { KeyMarketing, KeySales, KeyService } from '@/pages/Sales/dashboards/KeyBlocks';
import { fewAtATime, type CardResult, type CardSpec, type Dashboard, type DashboardsApi, type DrillClient, type KeyNumbers, type MarketingAds, type TimelineEvent } from '@/lib/dashboards/client';
import { catalogItem, copyCards } from '@/lib/dashboards/catalog';
import { newBlocks } from '@/lib/dashboards/blocks';

if (!import.meta.env.DEV) throw new Error('Local preview only');

// Synthetic data only: shapes match the database, no customer data or writes.
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const hour = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const R = (key: string, value: number, clients = value, label: string | null = null) => ({ key, value, clients, label });
function result(card: CardSpec): CardResult {
  const base = { clients: 94, events: 820, from: hour(168), to: hour(0), measure: card.measure, breakdown: card.breakdown };
  if (card.measure === 'report') return { ...base, clients: 3645, rows: [R('0_all', 4515, 3645), R('task:none', 3432), R('tap:none', 3284), R('task:yes', 378, 213),
    R('tap:project_view', 366, 353), R('tapped_no_task', 196, 175), R('out:cancelled', 163, 145), R('tap:location', 69), R('out:done:no_answer', 62, 46), R('out:overdue', 50),
    R('tap:sales_request', 23, 22), R('out:done:callback_reached', 21), R('tap:visit_request', 16), R('out:open', 9), R('out:done:appointment_booked', 8), R('tap:register_interest', 7)] };
  if (card.measure === 'funnel') return { ...base, clients: 224, rows: [R('1_in_group', 224), R('2_contacted', 51), R('3_reached', 41), R('4_interested', 32), R('5_booked', 3)] };
  if (card.measure === 'journey') return { ...base, rows: [R('appointment_booking_call|done:no_answer', 39, 26), R('appointment_booking_call|done:not_interested', 16), R('appointment_booking_call|done:appointment_booked', 3),
    R('appointment_booking_call|open', 20, 18), R('whatsapp_follow_up|cancelled', 56, 50), R('whatsapp_follow_up|open', 9), R('sales_request|done:callback_reached', 12, 10), R('none|none', 28)] };
  if (card.measure === 'task_results') return card.breakdown === 'person'
    ? { ...base, rows: [R('u1', 120, 90, 'أحمد النعماني'), R('u2', 4, 4, 'ليلى العريفي')] }
    : { ...base, rows: [R('no_answer', 39, 26), R('not_interested', 16), R('callback_reached', 15, 12), R('recontact_later', 11, 10), R('interested', 5), R('appointment_booked', 3)] };
  if (card.breakdown === 'day') return { ...base, rows: [1, 2, 3, 4, 5, 6, 7].map((d) => R(`2026-10-${String(8 + d).padStart(2, '0')}`, [1, 49, 20, 10, 9, 5, 12][d - 1] ?? 0)) };
  if (card.breakdown === 'person') return { ...base, rows: [R('u1', 466, 253, 'أحمد النعماني'), R('—', 2, 2), R('u2', 1, 1, 'ليلى العريفي')] };
  if (card.breakdown === 'type') return { ...base, rows: [R('appointment_booking_call', 80, 60), R('whatsapp_follow_up', 26, 22), R('sales_request', 18, 15)] };
  if (card.breakdown === 'kind') return { ...base, rows: [R('broadcast', 3645), R('whatsapp_out', 2620, 504), R('bot_signal', 1396, 379), R('whatsapp_in', 770, 402), R('task_created', 469, 255), R('task_done', 192, 124), R('call_out', 23), R('appointment', 9)] };
  if (card.breakdown === 'stage') return { ...base, rows: [R('جديد', 60), R('مهتم', 25), R('موعد زيارة', 9)] };
  return { ...base, rows: [R('cancelled', 62, 58), R('completed', 29, 24), R('overdue', 9), R('open', 3)] };
}
const drill: DrillClient[] = Array.from({ length: 37 }, (_, i) => ({ client_id: `c${i}`, name: `عميل ${i + 1}`, phone: null, stage: i % 2 ? 'مهتم' : 'جديد', status: null, owner: 'أحمد النعماني', since: hour(30 + i), n: 1 + (i % 3) }));
const timeline: TimelineEvent[] = [
  { at: hour(1), kind: 'change', source: 'alk_record_history', source_id: '1', detail: { field: 'client_stage', before: 'جديد', after: 'مهتم' }, by: 'أحمد النعماني' },
  { at: hour(2), kind: 'task_done', source: 'records', source_id: 't', detail: { type: 'appointment_booking_call', result: 'interested' }, by: 'أحمد النعماني' },
  { at: hour(2.1), kind: 'call_out', source: 'records', source_id: 'c', detail: { connected: true, seconds: 95 }, by: 'أحمد النعماني' },
  { at: hour(20), kind: 'task_assigned', source: 'alk_sales_allocations', source_id: 't', detail: { type: 'appointment_booking_call', reason: 'owner' }, by: 'أحمد النعماني' },
  { at: hour(20), kind: 'task_created', source: 'records', source_id: 't', detail: { type: 'appointment_booking_call', automatic: true }, by: null },
  { at: hour(20.2), kind: 'bot_signal', source: 'alk_manychat_signal_events', source_id: 's', detail: { label: 'ضغط بيانات المشروع', campaign: 'Samma-General.2' }, by: null },
  { at: hour(20.3), kind: 'whatsapp_in', source: 'alkhoyool_manychat_items', source_id: 'm2', detail: { text: 'بيانات المشروع' }, by: null },
  { at: hour(20.5), kind: 'whatsapp_out', source: 'alkhoyool_manychat_items', source_id: 'm1', detail: { template: 'samma_general_2' }, by: null },
  { at: hour(23), kind: 'broadcast', source: 'alk_broadcasts', source_id: 'b', detail: { label: 'Samma-d4-g-1' }, by: 'مدير المبيعات' },
];
let store: Dashboard[] = [{ id: '00000000-0000-4000-8000-0000000000d1', name: 'لوحتي', shared: false, mine: true, cards: copyCards(catalogItem('sales-new-arrivals')!.cards!).slice(0, 2) },
  { id: '00000000-0000-4000-8000-0000000000d3', name: 'لوحة التسويق', shared: false, mine: true, settings: { type: 'marketing', period: '7d', campaign: null }, cards: newBlocks(['mk_ads_overview', 'mk_ad_funnel', 'mk_ads_per_ad']) },
  { id: '00000000-0000-4000-8000-0000000000d2', name: 'متابعة أحمد', shared: true, mine: false, owner: 'مدير المبيعات', cards: copyCards(catalogItem('sales-team')!.cards!).slice(0, 2) }];
let pins: string[] = new URLSearchParams(location.search).has('empty') ? [] : ['dash:00000000-0000-4000-8000-0000000000d3', 'std:sales-pipeline', 'dash:00000000-0000-4000-8000-0000000000d1'];
const api: DashboardsApi = {
  list: async () => { await wait(); return store; },
  save: async (d) => { await wait(100); store = [{ ...d, mine: true }, ...store.filter((x) => x.id !== d.id)]; return { ...d, mine: true }; },
  remove: async (id) => { store = store.filter((x) => x.id !== id); },
  card: (c, ticket) => fewAtATime(async () => { await wait(); return result(c); }, ticket),
  drill: async (c, _k, page) => {
    await wait();
    const rows = c.measure !== 'report' ? drill : drill.map((d, i) => ({ ...d,
      taps: i % 3 === 2 ? [] : [{ tap: 'project_view', label: 'Bcast58(3)1- بيانات المشروع', at: hour(40) }, { tap: 'project_view', label: 'ضغط بيانات المشروع', at: hour(39) },
        ...(i % 2 ? [{ tap: 'visit_request', label: 'Bcast58(3)1- حجز موعد زيارة', at: hour(38) }] : [])],
      tasks: i % 4 === 3 ? [] : [{ id: `t${i}`, type: 'whatsapp_follow_up', outcome: 'cancelled', at: hour(38), rep: 'أحمد النعماني' },
        ...(i % 2 ? [{ id: `u${i}`, type: 'appointment_booking_call', outcome: i % 3 ? 'done:no_answer' : 'overdue', at: hour(30), rep: 'أحمد النعماني' }] : [])] }));
    return { total: rows.length, offset: (page - 1) * 10, clients: rows.slice((page - 1) * 10, page * 10) };
  },
  options: async () => ({ broadcasts: [{ id: 'b1', label: 'Samma-d4-g-1', tag: 'BC-2026-10-14-Samma-d4-g-1', at: hour(30) }],
    campaigns: [{ name: 'Samma-General.2', clients: 224, last: hour(5) }, { name: 'Samma-OldCst-2', clients: 122, last: hour(80) }],
    owners: [{ id: 'u1', name: 'أحمد النعماني' }, { id: 'u2', name: 'ليلى العريفي' }] }),
  timeline: async () => { await wait(); return timeline; },
  adCampaigns: async () => { await wait(); return [{ meta_id: 'c1', name: 'Samma - IG1', status: 'ACTIVE', ad_tag_ids: ['t1', 't2'] }, { meta_id: 'c2', name: 'Samma - Old', status: 'PAUSED', ad_tag_ids: [] }]; },
  pins: async () => { await wait(); return pins; },
  pin: async (item, on) => { await wait(80); pins = on ? [...pins.filter((x) => x !== item), item] : pins.filter((x) => x !== item); return pins; },
  pinOrder: async (items) => { pins = items; return pins; },
  ads: async () => { await wait(); return { ...ads, campaign_options: [{ meta_id: 'c1', name: 'Samma - IG1', status: 'ACTIVE' }] }; },
  keyDrill: async (key, _f, _t, offset) => { await wait(); const total = key === 'wa_unreplied' ? 0 : 14; return { key, total, offset, rows: Array.from({ length: Math.max(0, Math.min(10, total - offset)) }, (_, i) => ({
    kind: key.startsWith('calls') ? 'call' as const : key.startsWith('wa') ? 'chat' as const : key.startsWith('tasks') ? 'task' as const : key === 'leads' ? 'lead' as const : key === 'booked' ? 'appointment' as const : key === 'visited' ? 'visit' as const : 'client' as const,
    id: `${key}-${offset + i}`, client_id: `c${i}`, name: `عميل ${offset + i + 1}`, at: hour(3 + i * 5), answered: i % 3 !== 0, seconds: 30 + i * 20, agent: 'أحمد النعماني',
    line: i % 2 ? 'rep' as const : 'main' as const, minutes: i % 4 ? i * 7 : null, contact_id: '1553699052', chat_record_id: null, type: 'appointment_booking_call', status: i % 3 ? 'completed' : 'open',
    result: 'no_answer', done_at: hour(2 + i * 5), rep: 'أحمد النعماني', stage: 'مهتم', by: 'أحمد النعماني', ad: 'Samma G1 Ad3', new_client: i % 2 === 0 })) }; },
  keyNumbers: async (_f, _t, seed) => { await wait(); return keyNumbers(seed ?? 0); },
  interested: async (offset) => { await wait(); return { total: 37, all: 777, offset, project_options: [{ id: 'p1', name: 'الخيول 58', clients: 479 }, { id: 'p2', name: 'سكينة', clients: 244 }], clients: Array.from({ length: Math.min(10, 37 - offset) }, (_, i) => ({ client_id: `i${offset + i}`, name: `مهتم ${offset + i + 1}`, phone: null, owner: 'يوسف صالح',
    last_action: i % 3 ? { type: 'appointment_booking_call', result: i % 2 ? 'interested' : 'no_answer', at: hour(5 + i) } : null, last_activity_at: hour(5 + i),
    next_action: i % 4 ? 'appointment_booking_call' : null, next_action_due_at: i % 4 ? hour(i % 2 ? -20 : 3) : null, updated_at: hour(2 + i) })) }; },
};
const adRow = (i: number, name: string, adset: string, spend: number, conv: number, leads: number, booked = 0) => ({ meta_id: `ad${i}`, name, adset, status: 'ACTIVE', spend, impressions: Math.round(spend * 12), link_clicks: Math.round(spend / 8), conversations: conv, first_replies: conv, leads, new_clients: Math.max(0, leads - 1), booked, visited: 0 });
const ads: MarketingAds = {
  currency: 'SAR', updated_at: hour(0.2), from: '2026-10-14', to: '2026-10-20', before_from: '2026-10-07', before_to: '2026-10-13',
  totals: { now: { spend: 413.89, impressions: 5609, reach: 3991, link_clicks: 47, conversations: 15, first_replies: 14, leads: 10, new_clients: 8, booked: 1, visited: 0, reserved: 0 },
    before: { spend: 280, impressions: 4100, reach: 3000, link_clicks: 30, conversations: 9, first_replies: 9, leads: 5, new_clients: 4, booked: 0, visited: 0, reserved: 0 } },
  campaigns: [{ meta_id: 'c1', name: 'Samma - IG1', status: 'ACTIVE', spend: 413.89, impressions: 5609, link_clicks: 47, conversations: 15, first_replies: 14, leads: 10, new_clients: 8, booked: 1, visited: 0 }],
  ads: [adRow(1, 'Samma - IG1 - G1 - Ad1', 'Samma - IG1 - G1', 111.87, 2, 2), adRow(2, 'Samma - IG1 - Option1 - Ad1', 'Samma - IG1 - Option1', 104.3, 6, 2),
    adRow(3, 'Samma - IG1 - Option1 - Ad3', 'Samma - IG1 - Option1', 91.12, 0, 0), adRow(4, 'Samma - IG1 - G1 - Ad3', 'Samma - IG1 - G1', 25.81, 3, 3, 1)],
  daily: [{ day: '2026-10-18', spend: 0, conversations: 0, leads: 0 }, { day: '2026-10-19', spend: 335.33, conversations: 11, leads: 8 }, { day: '2026-10-20', spend: 78.56, conversations: 4, leads: 2 }],
};
const win = (k: number) => ({ calls_in_hours: 40 + k, calls_answered: 33 + k, calls_outside: 6, calls_outside_answered: 1, wa_conversations: 46, wa_replied: 46 - k, wa_within_hour: 42 - k, wa_avg_minutes: 27 + k,
  tasks_due: 332, tasks_done: 324 - k * 9, tasks_same_day: 285, became_interested: 13, closed: 1, booked: 17 - k * 5, visited: 15 - k * 4, reserved: 1 });
const keyNumbers = (seed: number): KeyNumbers => ({ from: hour(168), to: hour(0), before_from: hour(336), now: win(0), before: win(2), interested_now: 37,
  chats: [1, 2, 3, 4, 5].map((i) => ({ id: `ch${seed}-${i}`, client_id: `c${i}`, name: `عميل ${seed * 5 + i}`, line: i % 2 ? 'main' as const : 'rep' as const, at: hour(i * 7), replied_at: i === 4 ? null : hour(i * 7 - 0.3), minutes: i === 4 ? null : i * 6, status: 'responded' })),
  calls_sample: [1, 2, 3, 4, 5].map((i) => ({ id: `cl${seed}-${i}`, client_id: `c${i}`, name: i === 3 ? null : `متصل ${seed * 5 + i}`, direction: i % 2 ? 'inbound' : 'outbound', at: hour(i * 9), seconds: 40 + i * 31, agent: 'أحمد النعماني', recorded: i !== 5 })) });
const fake = (label: string) => () => <div className="rounded-xl border border-dashed border-sand p-6 text-center text-sm text-charcoal/50">{label} · synthetic placeholder</div>;
const slots: Slots = { sales_results: fake('نتائج المبيعات'), calls: fake('تقرير المكالمات'), whatsapp: fake('تقرير واتساب'), waiting: fake('ينتظر رداً'), recent_broadcasts: fake('آخر البثوث'), key_service: (p) => <KeyService period={p} api={api} />, key_sales: (p) => <KeySales period={p} api={api} />, key_marketing: (p) => <KeyMarketing period={p} api={api} />, ads_overview: (p, o) => <AdsOverview period={p} api={api} campaign={o?.campaign ?? null} />, ads_per_ad: (p, o) => <AdsPerAd period={p} api={api} campaign={o?.campaign ?? null} />, ads_daily: (p, o) => <AdsDaily period={p} api={api} campaign={o?.campaign ?? null} />, paid_ads: fake('الإعلانات المدفوعة'), organic: fake('نبض المنصات') };

function Preview() {
  const [ar, setAr] = useState(true);
  useAppStore.setState({ language: ar ? 'ar' : 'en' } as never);
  return <MemoryRouter><main dir={ar ? 'rtl' : 'ltr'} className="max-w-[1400px] mx-auto p-4 space-y-3">
    <div className="flex gap-3 items-center text-sm bg-amber-50 rounded-xl p-2"><b>Synthetic preview · no customer data or writes</b>
      <button type="button" className="border rounded px-2" onClick={() => setAr((v) => !v)}>{ar ? 'English' : 'العربية'}</button></div>
    <DashboardTabs api={api} slots={slots} />
  </main></MemoryRouter>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
