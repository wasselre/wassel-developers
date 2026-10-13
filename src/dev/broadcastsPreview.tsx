import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@/index.css';
import { useAppStore } from '@/stores/appStore';
import BroadcastsPage from '@/pages/Broadcasts/BroadcastsPage';
import type { AudienceFiltersProps } from '@/pages/Broadcasts/AudienceFilters';
import type { Broadcast, BroadcastProgress, BroadcastRecipient, BroadcastReport, BroadcastsApi, BroadcastTotals } from '@/lib/broadcasts/client';
import { previewTagName } from '@/lib/broadcasts/client';
import SalesClientsFilterBar, { type SalesFilterOptions } from '@/pages/Sales/components/SalesClientsFilterBar';
import { EMPTY_SALES_FILTERS, MAIN_FIELDS, conditionIsActive, evaluateCondition, matchesNameOrPhone, salesFiltersAreEmpty, type FieldKey, type SalesClientFilters } from '@/pages/Sales/lib/salesClientFilters';

if (!import.meta.env.DEV) throw new Error('Local preview only');

// Synthetic data only: no ManyChat, Supabase or customer data.
const STAGES = ['جديد', 'مهتم', 'زار'];
const CLIENTS = Array.from({ length: 240 }, (_, i) => ({
  id: `50000000-0000-4000-8000-${String(i).padStart(12, '0')}`, name: `عميل ${i + 1}`, phone: `9665000${String(i).padStart(5, '0')}`,
  values: { stage: [STAGES[i % 3]], projects: [i % 2 ? 'p1' : 'p2'] } as Partial<Record<FieldKey, string[]>>,
}));
const opts = (v: string[]) => v.map((x) => ({ value: x, label: x }));
const OPTIONS: SalesFilterOptions = { stage: opts(STAGES), status: [], nextAction: [], projects: [{ value: 'p1', label: 'سما (120)' }, { value: 'p2', label: 'الخيول 58 (120)' }], units: [], tags: [], unitType: [], readiness: [], city: [], district: [] };
function FakeFilters({ isAr, onChange }: AudienceFiltersProps) {
  const [filters, setFilters] = useState<SalesClientFilters>(EMPTY_SALES_FILTERS);
  const active = !salesFiltersAreEmpty(filters);
  const clientIds = useMemo(() => (active ? CLIENTS.filter((c) => matchesNameOrPhone(c.name, c.phone, filters.search)
    && MAIN_FIELDS.filter((k) => conditionIsActive(filters.fields[k])).every((k) => evaluateCondition(filters.fields[k], c.values[k] ?? []))).map((c) => c.id) : []), [active, filters]);
  useEffect(() => { onChange({ ready: true, active, filter: filters, clientIds, allIds: CLIENTS.map((c) => c.id), total: CLIENTS.length }); }, [active, filters, clientIds, onChange]);
  return <SalesClientsFilterBar filters={filters} onChange={setFilters} options={OPTIONS} isAr={isAr} />;
}

const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const now = new Date().toISOString();
const progress = (total: number, tagged: number, failed = 0): BroadcastProgress => ({ status: tagged + failed >= total ? 'tagged' : tagged ? 'tagging' : 'ready', total, tagged, failed, remaining: total - tagged - failed });
const recipients: BroadcastRecipient[] = Array.from({ length: 180 }, (_, i) => ({
  contact_id: String(1000 + i), client_id: CLIENTS[i]!.id, name: CLIENTS[i]!.name, phone: CLIENTS[i]!.phone, tag_status: i === 179 ? 'failed' : 'tagged',
  sent_at: i < 150 ? now : null, tapped: i % 4 === 0 ? 'بيانات المشروع' : i % 9 === 0 ? 'تحدث مع المبيعات' : i % 13 === 0 ? 'حجز موعد زيارة' : null, tapped_at: null,
  bot_replies: i % 4 === 0 ? 2 : 0, typed: i % 11 === 0 ? 1 : 0, first_reply_at: i % 4 === 0 || i % 9 === 0 ? now : null,
  sales_request: i % 9 === 0, interest: i % 13 === 0, called: i % 17 === 0, appointment: i % 26 === 0,
}));
const totals = (rs: BroadcastRecipient[]): BroadcastTotals => {
  const tagged = rs.filter((r) => r.tag_status === 'tagged');
  const count = (f: (r: BroadcastRecipient) => boolean) => rs.filter(f).length;
  const buttons = new Map<string, number>();
  rs.forEach((r) => r.tapped && buttons.set(r.tapped, (buttons.get(r.tapped) ?? 0) + 1));
  return { recipients: rs.length, tagged: tagged.length, failed: count((r) => r.tag_status === 'failed'), seen_sent: count((r) => !!r.sent_at),
    reacted: count((r) => !!r.tapped || r.typed > 0 || r.bot_replies > 0), tapped: count((r) => !!r.tapped), typed: count((r) => r.typed > 0),
    sales_requests: count((r) => r.sales_request), interest: count((r) => r.interest), called: count((r) => r.called), appointments: count((r) => r.appointment),
    nothing: count((r) => r.tag_status === 'tagged' && !r.tapped && !r.typed && !r.bot_replies && !r.sales_request && !r.called && !r.appointment && !r.interest),
    buttons: [...buttons].map(([caption, n]) => ({ caption, count: n })).sort((a, b) => b.count - a.count), templates: ['samma_oldcst_2'] };
};
const base = (id: string, label: string, n: number, p: BroadcastProgress): Broadcast => ({
  id, tag_name: `BC-2026-10-10-${label}`, label, project_id: 'p1', project_name: 'سما الخيول العربية', note: 'قالب samma_oldcst_2', status: p.status,
  client_count: n + 12, recipient_count: n, unreachable_count: 12, skipped_recent: 0, skip_recent_days: 0, created_at: now, tagged_at: now, created_by_name: 'مدير المبيعات', last_error: null, progress: p });
let list: Broadcast[] = [{ ...base('b1', 'سما-قدامى', 180, progress(180, 179, 1)), totals: totals(recipients) }];
const api = (fail: boolean): BroadcastsApi => ({
  list: async () => { await wait(); return list; },
  report: async (id) => { await wait(); return { ...list.find((b) => b.id === id)!, totals: totals(recipients), recipients } as BroadcastReport; },
  followup: async (id) => {
    await wait();
    const hour = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    const reps = ['أحمد النعماني', 'أحمد النعماني', 'نورة'];
    const rows = recipients.filter((r) => r.tapped || r.sales_request).slice(0, 40).map((r, i) => {
      const events = r.sales_request ? [{ event: 'sales_request' as const, at: hour(5) }]
        : i % 3 === 0 ? [{ event: 'location' as const, at: hour(6) }, { event: 'register_interest' as const, at: hour(5.9) }]
          : i % 3 === 1 ? [{ event: 'location' as const, at: hour(4) }] : [];
      const status = i % 4 === 0 ? 'completed' : 'open';
      const tasks = events.length ? [{ id: `t${i}`, type: r.sales_request ? 'sales_request' : 'appointment_booking_call', status, created_at: hour(5),
        scheduled_at: i % 5 === 1 ? hour(1) : new Date(Date.now() + 1800_000).toISOString(), result: status === 'completed' ? 'interested' : null,
        reason: r.sales_request ? null : 'سجّل اهتمامه · سما الخيول العربية', rep: reps[i % 3]! }] : [];
      return { contact_id: r.contact_id, client_id: r.client_id, name: r.name, phone: r.phone, events, location: events.some((e) => e.event === 'location'), tasks };
    });
    return { id, rows };
  },
  create: async (b) => {
    await wait(600);
    const created = { ...base(b.id, b.label, Math.round(b.clientIds.length * 0.93), progress(Math.round(b.clientIds.length * 0.93), 0)), tag_name: previewTagName(b.label), unreachable_count: b.clientIds.length - Math.round(b.clientIds.length * 0.93), tagged_at: null };
    list = [created, ...list]; return created;
  },
  split: async (id, size) => {
    await wait();
    const b = list.find((x) => x.id === id)!;
    const n = Math.ceil(b.recipient_count / size);
    const groups = Array.from({ length: n }, (_, i) => ({ ...b, id: i ? `${id}-${i + 1}` : id, tag_name: `${b.tag_name}-${i + 1}`, label: `${b.label}-${i + 1}`,
      recipient_count: Math.min(size, b.recipient_count - i * size), series_id: id, series_index: i + 1, series_count: n,
      progress: progress(Math.min(size, b.recipient_count - i * size), 0) }));
    list = [...groups, ...list.filter((x) => x.id !== id)]; // group 1 first, as in the database
    return groups;
  },
  remove: async (id) => { await wait(); list = list.filter((b) => b.id !== id); },
  recordMissing: async (id) => {
    await wait();
    list = list.map((b) => (b.id === id ? { ...b, missing: { recorded: b.unreachable_count, pending: b.unreachable_count - 1, created: 0, failed: 0, no_phone: 1, last_error: null } } : b));
    return list.find((b) => b.id === id)!;
  },
  missingList: async () => { await wait(); return [
    { client_id: CLIENTS[3]!.id, name: 'عميل 4', phone: '+9665500000099', status: 'failed', attempts: 1, reason: 'Validation error' },
    { client_id: CLIENTS[5]!.id, name: 'عميل 6', phone: null, status: 'no_phone', attempts: 0, reason: 'No phone number on the client.' },
  ]; },
  retryMissing: async (id) => { await wait(); return list.find((b) => b.id === id)!; },
  createContacts: async (id) => {
    await wait(1200);
    const b = list.find((x) => x.id === id)!;
    const n = b.missing?.pending ?? 0;
    const p = progress(b.recipient_count + n, b.progress.tagged);
    const next = { ...b, recipient_count: b.recipient_count + n, unreachable_count: b.unreachable_count - n, status: p.status, progress: p,
      missing: { ...b.missing!, pending: 0, created: n - 1, failed: 1 } };
    list = list.map((x) => (x.id === id ? next : x));
    return { created: n, failed: 0, stopped: null, broadcast: next };
  },
  tag: async (id) => {
    await wait(900);
    const b = list.find((x) => x.id === id)!;
    if (fail && b.progress.tagged > 40) throw Object.assign(new Error('ManyChat rate limit reached.'), {});
    const p = progress(b.progress.total, Math.min(b.progress.total, b.progress.tagged + 45));
    list = list.map((x) => (x.id === id ? { ...x, status: p.status, progress: p, ...(p.status === 'tagged' ? { totals: totals([]), tagged_at: new Date().toISOString() } : {}) } : x));
    return p;
  },
});

function Preview() {
  const [ar, setAr] = useState(true);
  const [fail, setFail] = useState(false);
  return <MemoryRouter><div className="min-h-screen bg-cream p-4 md:p-8" dir={ar ? 'rtl' : 'ltr'}>
    <header className="flex flex-wrap gap-3 items-center mb-5 text-xs"><span>LOCAL PREVIEW · SYNTHETIC DATA</span>
      <label className="flex items-center gap-1"><input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />ManyChat rate limit</label>
      <button type="button" className="ms-auto underline" onClick={() => { setAr(!ar); useAppStore.setState({ language: ar ? 'en' : 'ar' }); }}>العربية / English</button></header>
    <div className="max-w-5xl"><BroadcastsPage key={String(ar) + fail} api={api(fail)} Filters={FakeFilters} /></div>
  </div></MemoryRouter>;
}
useAppStore.setState({ language: 'ar',
  // Synthetic clients with tags, for the tag rules.
  models: [{ id: 'm-clients', name: 'clients' }] as never,
  records: { 'm-clients': CLIENTS.map((c, i) => ({ id: c.id, data: { tags: i % 3 === 0 ? ['بنك الأرقام'] : i % 3 === 1 ? ['بنك الأرقام', 'متابعة المبيعات'] : ['زوهو'] } })) } as never });
createRoot(document.getElementById('root')!).render(<Preview />);
