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
const hour = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const CAPTIONS = ['بيانات المشروع', 'حجز موعد زيارة', 'تحدث مع المبيعات'];
// Synthetic recipients covering every state: several taps, typed replies, not sent / not delivered / pending / unknown, calls, bookings, visits.
const recipients: BroadcastRecipient[] = Array.from({ length: 180 }, (_, i) => {
  const taps = i % 4 === 0 ? [{ caption: CAPTIONS[0]!, at: hour(20) }, ...(i % 8 === 0 ? [{ caption: CAPTIONS[1]!, at: hour(19.9) }] : [])]
    : i % 9 === 0 ? [{ caption: CAPTIONS[2]!, at: hour(18) }] : [];
  const sent = i % 30 !== 5, delivered = sent && i % 7 !== 3;
  const typed = i % 11 === 0 ? 1 : 0, responded = taps.length > 0 || typed > 0;
  const pending = !responded && i % 37 === 2;
  const booked = i % 26 === 0 ? [{ id: `a${i}`, created_at: hour(10), date: hour(i % 52 === 0 ? 2 : -30), status: 'scheduled', linked: i % 52 === 0 }] : [];
  return {
    contact_id: String(1000 + i), client_id: CLIENTS[i]!.id, in_app_list: true, name: CLIENTS[i]!.name, phone: CLIENTS[i]!.phone, tag_status: i === 179 ? 'failed' : 'tagged',
    response: i === 179 ? 'not_tagged' : responded ? 'responded' : pending ? 'pending' : !sent ? 'not_sent' : !delivered ? 'not_delivered' : 'no_response',
    groups: [...(i % 9 === 0 && i % 17 !== 0 ? ['requested_no_attempt' as const] : []), ...(taps.length && i % 17 !== 0 && !booked.length ? ['tapped_not_contacted' as const] : []),
      ...(typed ? ['wrote_no_staff_reply' as const] : []), ...(booked.length && i % 52 === 0 ? ['booked_outcome_missing' as const] : []), ...(pending ? ['data_pending' as const] : [])],
    mc: { known: true, sent, delivered, read: delivered && i % 2 === 0, clicked: taps.length > 0, last_interaction_at: responded ? hour(18) : null },
    message_at: responded ? hour(20.5) : null, message_error: !delivered && i % 3 === 0 ? 2 : null, anchor_at: hour(20.5), anchor_source: responded ? 'recipient_message' : 'manychat_send', window_end: hour(-147.5),
    taps, tap_count: taps.length, first_tap_at: taps[0]?.at ?? null, typed, bot_replies: i % 4 === 0 ? 2 : 0, first_reply_at: responded ? hour(19) : null, staff_reply_after_typed: false,
    bot_events: i % 4 === 0 ? [{ event: 'location', at: hour(19.5) }] : [], linked_requests: i % 13 === 0 ? [{ event: 'visit_request', at: hour(19), task_id: `t${i}` }] : [],
    first_request_at: i % 9 === 0 ? hour(18) : null, sales_request: i % 9 === 0, interest: i % 13 === 0,
    calls: { inbound: i % 23 === 0 ? 1 : 0, inbound_connected: i % 23 === 0 ? 1 : 0, outbound: i % 17 === 0 ? 2 : 0, outbound_connected: i % 34 === 0 ? 1 : 0, after_request: i % 17 === 0 ? 2 : 0, last_at: null },
    booked, visits: i % 52 === 26 ? [{ id: `v${i}`, at: hour(5), result: 'interested' }] : [], reservations: [],
    prior: { open_appointment: i % 40 === 1, visit: false, reservation: false }, linked_tasks: [], open_tasks: i % 5 === 0 ? 1 : 0,
    checked_at: hour(1), pending_check: pending,
    client: { stage: 'مهتم', status: 'مهتم', owner: 'أحمد النعماني', last_activity_at: hour(3), next_action_due_at: null, next: i % 5 === 0 ? { id: `n${i}`, type: 'appointment_booking_call', at: hour(-2), status: 'open', rep: 'أحمد النعماني' } : null },
  };
});
const totals = (rs: BroadcastRecipient[]): BroadcastTotals => {
  const count = (f: (r: BroadcastRecipient) => boolean) => rs.filter(f).length;
  const groups: Record<string, number> = {};
  rs.forEach((r) => r.groups.forEach((g) => { groups[g] = (groups[g] ?? 0) + 1; }));
  return { window_days: 7, recipients: rs.length, tagged: count((r) => r.tag_status === 'tagged'), failed: count((r) => r.tag_status === 'failed'), status_known: true, manychat_extra: 4,
    sent: count((r) => r.mc.sent), delivered: count((r) => r.mc.delivered), read: count((r) => r.mc.read), clicked: count((r) => r.mc.clicked),
    not_sent: count((r) => r.response === 'not_sent'), not_delivered: count((r) => r.response === 'not_delivered'), responded: count((r) => r.response === 'responded'),
    no_response: count((r) => r.response === 'no_response'), pending: count((r) => r.response === 'pending'), unknown: 0,
    tapped: count((r) => r.tap_count > 0), tap_events: rs.reduce((n, r) => n + r.tap_count, 0), multi_button: count((r) => r.tap_count > 1), typed: count((r) => r.typed > 0),
    sales_requests: count((r) => r.sales_request), interest: count((r) => r.interest), reached: count((r) => r.calls.outbound_connected > 0 || r.calls.inbound_connected > 0),
    booked: count((r) => r.booked.length > 0), anchors: { recipient_message: count((r) => r.anchor_source === 'recipient_message'), manychat_send: count((r) => r.anchor_source === 'manychat_send') },
    groups, buttons: [], button_options: CAPTIONS, templates: ['samma_general_2'], not_read: 20, no_reply: count((r) => r.response !== 'responded'),
    manychat_totals: { sent: count((r) => r.mc.sent), delivered: count((r) => r.mc.delivered), read: count((r) => r.mc.read), clicked: count((r) => r.mc.clicked), source: 'manychat', at: hour(0.3) },
    seen_sent: count((r) => !!r.message_at), reacted: count((r) => r.response === 'responded'), called: count((r) => r.calls.inbound > 0), appointments: count((r) => r.booked.length > 0),
    nothing: count((r) => r.response === 'no_response') };
};
const base = (id: string, label: string, n: number, p: BroadcastProgress): Broadcast => ({
  id, tag_name: `BC-2026-10-10-${label}`, label, project_id: 'p1', project_name: 'سما الخيول العربية', note: 'قالب samma_oldcst_2', status: p.status,
  client_count: n + 12, recipient_count: n, unreachable_count: 12, skipped_recent: 0, skip_recent_days: 0, created_at: now, tagged_at: now, created_by_name: 'مدير المبيعات', last_error: null, progress: p });
let list: Broadcast[] = [{ ...base('b1', 'سما-قدامى', 180, progress(180, 179, 1)), totals: totals(recipients) }];
const api = (fail: boolean): BroadcastsApi => ({
  list: async () => { await wait(); return list; },
  report: async (id) => {
    await wait();
    return { ...list.find((b) => b.id === id)!, totals: totals(recipients), recipients, generated_at: new Date().toISOString(),
      manychat: { checked_at: hour(0.5), posts: [{ post_id: 1, name: 'Samma-General.2 - BC-2026-10-14-سما', sent_at: hour(20.5), stats: null, synced_at: hour(0.2), syncing: null, last_error: null }] },
      collector: { state: 'ok', heartbeat_at: hour(0.01), last_cycle_at: hour(0.02), last_source_read_at: hour(0.02), error_code: null, backlog: 3, scanning: true },
      coverage: { recipients: 180, checked_since_send: 120, never_checked: 0, pending: 4, oldest_check: hour(20), newest_check: hour(0.1) } } as BroadcastReport;
  },
  setWindow: async (id) => { await wait(); return list.find((b) => b.id === id)!; },
  setStats: async (id) => { await wait(); return list.find((b) => b.id === id)!; },
  requestRefresh: async (id) => { await wait(); return list.find((b) => b.id === id)!; },
  followup: async (id) => {
    await wait();
    const reps = ['أحمد النعماني', 'أحمد النعماني', 'نورة'];
    const rows = recipients.filter((r) => r.tap_count > 0 || r.sales_request).slice(0, 40).map((r, i) => {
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
