// Disposable local QA for brokers, commissions and collections
// (docs/sales/brokers-and-collections.md): the three Sales tabs, the schedule in the
// deal panel and the rules, driven by in-memory stand-ins that follow the database's
// rules. The sums below are this stand-in's only: the product takes every total from SQL.
// DEV only, no backend, synthetic people; nothing is saved or sent.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { supabase } from '@/lib/supabase';
import { useAccessStore } from '@/lib/access/useAccess';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import {
  BrokersApiContext, type Broker, type BrokerRules, type BrokersApi, type Commission, type CommissionStatus, type Registration,
} from '@/lib/commerce/brokers';
import {
  CollectionsApiContext, type CollectionRow, type CollectionRules, type CollectionsApi, type CollectionTotals, type DealSchedule as Schedule,
  type InstalmentLine, type InstalmentPayment, type InstalmentStatus, type ScheduleRow,
} from '@/lib/commerce/collections';
import { riyadhDay } from '@/lib/deals/deals';
import BrokersPage from '@/pages/Sales/Brokers/BrokersPage';
import CommissionsPage from '@/pages/Sales/Brokers/CommissionsPage';
import CollectionsPage from '@/pages/Sales/Collections/CollectionsPage';
import DealSchedule from '@/pages/Sales/Collections/DealSchedule';
import { BrokerRulesPanel } from '@/pages/Sales/Brokers/RulesPanels';
import '@/index.css';
import '@/pages/Sales/sales.css';
if (!import.meta.env.DEV || supabase) throw Error('Synthetic brokers and collections QA requires DEV with no database configured');

const ME = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const day = (offset: number) => riyadhDay(new Date(Date.now() + offset * 86_400_000));
const now = () => new Date().toISOString();
const projects = [{ id: 'p1', name: 'مشروع تجريبي ١' }, { id: 'p2', name: 'مشروع تجريبي ٢' }];
const people: Record<string, { id: string; name_ar: string; name_en: string }> = { [ME]: { id: ME, name_ar: 'يوسف (تجربة)', name_en: 'Yousef (QA)' }, [OTHER]: { id: OTHER, name_ar: 'أحمد (تجربة)', name_en: 'Ahmed (QA)' } };

let brokerRules: BrokerRules = { registration_valid_days: 90, multiple_brokers: false, default_commission_percent: 2.5 };
let collectionRules: CollectionRules = {
  grace_days: 0, deduct_reservation_fee: true, schedule_must_match_deal: true, default_interval_months: 3, reminders_enabled: true, reminder_days_before: [3], reminder_days_after: [1, 7, 14],
  payment_methods: [
    { value: 'bank_transfer', label_ar: 'تحويل بنكي', label_en: 'Bank transfer', needs_reference: true },
    { value: 'cheque', label_ar: 'شيك', label_en: 'Cheque', needs_reference: true },
    { value: 'card', label_ar: 'بطاقة', label_en: 'Card', needs_reference: false },
    { value: 'cash', label_ar: 'نقداً', label_en: 'Cash', needs_reference: false }],
};

const brokers: Broker[] = [
  { id: 'b1', name: 'مكتب الوسيط الأول (تجربة)', company: 'شركة تجريبية للعقار', phone: '966500000101', fal_licence: 'FAL-1200001', status: 'active', commission_percent: 3, version: 1, updated_at: now(), live_registrations: 2 },
  { id: 'b2', name: 'سلمان الوسيط (تجربة)', company: null, phone: '966500000102', fal_licence: 'FAL-1200002', status: 'active', commission_percent: null, version: 1, updated_at: now(), live_registrations: 1 },
  { id: 'b3', name: 'نوف الوسيطة (تجربة)', company: 'مكتب تجريبي', phone: '966500000103', fal_licence: null, status: 'suspended', commission_percent: 2, version: 1, updated_at: now(), live_registrations: 0 },
];
const clients = [
  { id: 'c1', name: 'سارة القحطاني (تجربة)', phone: '966550000201' }, { id: 'c2', name: 'فهد العتيبي (تجربة)', phone: '966550000202' },
  { id: 'c3', name: 'نورة الشهري (تجربة)', phone: '966550000203' }, { id: 'c4', name: 'خالد الدوسري (تجربة)', phone: '966550000204' },
];
const brief = (b: Broker) => ({ id: b.id, name: b.name, company: b.company });
const reg = (id: string, b: Broker, c: (typeof clients)[number], p: number, state: Registration['state'], from: number, to: number, extra: Partial<Registration> = {}): Registration => ({
  id, state, registered_at: new Date(Date.now() + from * 86_400_000).toISOString(), expires_at: new Date(Date.now() + to * 86_400_000).toISOString(), note: null, ended_at: null, end_reason: null,
  broker: brief(b), client: c, project: projects[p]!, commission_status: null, ...extra });
const registrations: Registration[] = [
  reg('r1', brokers[0]!, clients[0]!, 0, 'active', -12, 78, { commission_status: 'pending' }),
  reg('r2', brokers[0]!, clients[1]!, 1, 'active', -40, 50),
  reg('r3', brokers[1]!, clients[2]!, 0, 'active', -5, 85, { commission_status: 'approved' }),
  reg('r4', brokers[2]!, clients[3]!, 1, 'expired', -120, -30),
  reg('r5', brokers[1]!, clients[3]!, 0, 'ended', -100, -10, { end_reason: 'انسحب الوسيط' }),
];
const commission = (id: string, b: Broker, c: (typeof clients)[number], p: number, status: CommissionStatus, percent: number, extra: Partial<Commission> = {}): Commission => ({
  id, status, created_at: now(), reservation_id: `tx-${id}`, deal_value: 1_250_000, percent, amount: 1_250_000 * percent / 100, approved_at: null, paid_at: null, paid_on: null, payment_reference: null,
  cancelled_at: null, cancel_reason: null, reservation_status: 'confirmed', reservation_number: `2026-11-QA${id}`, broker: brief(b), client: c, project: projects[p]!, unit: { id: `u-${id}`, number: `A-${id}` }, ...extra });
const commissions: Commission[] = [
  commission('1', brokers[0]!, clients[0]!, 0, 'pending', 3),
  commission('2', brokers[1]!, clients[2]!, 0, 'approved', 2.5),
  commission('3', brokers[0]!, clients[1]!, 1, 'paid', 3, { paid_on: day(-3), payment_reference: 'TRX-7741' }),
  commission('4', brokers[1]!, clients[3]!, 1, 'paid', 2.5, { paid_on: day(-20), reservation_status: 'cancelled' }),
  commission('5', brokers[2]!, clients[3]!, 0, 'cancelled', 2, { cancel_reason: 'reservation_cancelled' }),
];

// ---------------------------------------------------------------- in-memory schedules
type Deal = { id: string; client: (typeof clients)[number]; project: number; unit: string; owner: string; status: string; schedule: Schedule['schedule']; lines: Omit<InstalmentLine, 'paid' | 'outstanding' | 'status' | 'days_late'>[]; waived: Set<string> };
let seq = 0;
const line = (label_ar: string, label_en: string, offset: number, amount: number, payments: Partial<InstalmentPayment>[] = []): Deal['lines'][number] => ({
  id: `l${++seq}`, kind: 'custom', label_ar, label_en, due_date: day(offset), amount, waive_reason: null,
  payments: payments.map((p, i) => ({ id: `pay${seq}-${i}`, amount: 0, paid_on: day(-1), method: 'bank_transfer', reference: 'T-1001', receipt_file_id: null, recorded_at: now(), voided_at: null, void_reason: null, by_ar: 'أمين الصندوق (تجربة)', by_en: 'Cashier (QA)', ...p })),
});
const deals: Deal[] = [
  { id: 'tx1', client: clients[0]!, project: 0, unit: 'A-12', owner: ME, status: 'confirmed', schedule: { id: 's1', source: 'plan', version: 1, updated_at: now() }, waived: new Set(), lines: [
    line('الدفعة المقدمة', 'Down payment', -60, 250_000, [{ amount: 250_000 }]),
    line('دفعة أثناء الإنشاء 1', 'Construction instalment 1', -15, 300_000, [{ amount: 100_000 }]),
    line('دفعة أثناء الإنشاء 2', 'Construction instalment 2', 5, 300_000),
    line('عند التسليم', 'On handover', 180, 380_000)] },
  { id: 'tx2', client: clients[2]!, project: 1, unit: 'B-07', owner: OTHER, status: 'confirmed', schedule: { id: 's2', source: 'manual', version: 1, updated_at: now() }, waived: new Set(), lines: [
    line('دفعة 1', 'Instalment 1', -2, 500_000),
    line('دفعة 2', 'Instalment 2', 25, 730_000)] },
  { id: 'tx3', client: clients[1]!, project: 0, unit: 'C-03', owner: ME, status: 'confirmed', schedule: null, waived: new Set(), lines: [] },
];
const findDeal = (id: string) => { const d = deals.find((x) => x.id === id); if (!d) throw Error('deal_not_found: x'); return d; };
const paidOf = (l: Deal['lines'][number]) => l.payments.filter((p) => !p.voided_at).reduce((sum, p) => sum + Number(p.amount), 0);
const statusOf = (d: Deal, l: Deal['lines'][number]): InstalmentStatus => {
  const paid = paidOf(l); const today = day(0);
  if (d.waived.has(l.id)) return 'waived';
  if (paid >= Number(l.amount)) return 'paid';
  if (l.due_date < today) return 'overdue';
  return paid > 0 ? 'partly_paid' : 'due';
};
const view = (d: Deal, l: Deal['lines'][number]): InstalmentLine => {
  const status = statusOf(d, l); const paid = paidOf(l);
  return { ...l, paid, status, outstanding: ['due', 'partly_paid', 'overdue'].includes(status) ? Number(l.amount) - paid : 0,
    days_late: status === 'overdue' ? Math.round((new Date(day(0)).getTime() - new Date(l.due_date).getTime()) / 86_400_000) : 0 };
};
const totalsOf = (ls: InstalmentLine[]): CollectionTotals => {
  const sum = (pick: (l: InstalmentLine) => number, keep: (l: InstalmentLine) => boolean = () => true) => ls.filter(keep).reduce((n, l) => n + pick(l), 0);
  const open = (l: InstalmentLine) => l.status === 'due' || l.status === 'partly_paid';
  return { instalments: ls.length, scheduled: sum((l) => Number(l.amount)), paid: sum((l) => Number(l.paid)), waived: sum((l) => Number(l.amount) - Number(l.paid), (l) => l.status === 'waived'),
    outstanding: sum((l) => Number(l.outstanding)), due_count: ls.filter(open).length, due_amount: sum((l) => Number(l.outstanding), open),
    overdue_count: ls.filter((l) => l.status === 'overdue').length, overdue_amount: sum((l) => Number(l.outstanding), (l) => l.status === 'overdue'),
    next_due_date: ls.filter((l) => open(l) || l.status === 'overdue').map((l) => l.due_date).sort()[0] ?? null };
};
let role: Role = 'manager';
const allDeals = () => deals.filter((d) => role !== 'agent' || d.owner === ME);

const brokersApi: BrokersApi = {
  uploadReceipt: async () => 'receipt',
  openReceipt: async () => undefined,
  directory: async () => structuredClone({ rules: brokerRules, brokers }),
  saveBroker: async (input) => {
    if (input.name.trim().length < 2) throw Error('broker_name: x');
    if (input.id) Object.assign(brokers.find((b) => b.id === input.id)!, { ...input, commission_percent: input.commission_percent === '' ? null : Number(input.commission_percent), company: input.company || null, fal_licence: input.fal_licence || null });
    else brokers.push({ id: `b${brokers.length + 1}`, name: input.name, company: input.company || null, phone: input.phone.replace(/\D/g, ''), fal_licence: input.fal_licence || null, status: input.status, commission_percent: input.commission_percent === '' ? null : Number(input.commission_percent), version: 1, updated_at: now(), live_registrations: 0 });
  },
  registrations: async (f) => {
    const rows = registrations.filter((r) => (!f.broker || r.broker.id === f.broker) && (!f.project || r.project.id === f.project) && (!f.state || r.state === f.state));
    return structuredClone({ total: rows.length, registrations: rows, rules: brokerRules, brokers: brokers.filter((b) => b.status === 'active').map(brief), projects, can_manage: true });
  },
  searchClients: async (query) => clients.filter((c) => c.name.includes(query) || c.phone.includes(query)),
  register: async (i) => {
    const b = brokers.find((x) => x.id === i.broker_id)!; const c = clients.find((x) => x.id === i.client_id)!;
    if (!brokerRules.multiple_brokers && registrations.some((r) => r.client.id === c.id && r.broker.id !== b.id && r.state === 'active')) throw Error('client_has_broker: x');
    registrations.unshift(reg(`r${registrations.length + 1}`, b, c, projects.findIndex((p) => p.id === i.project_id), 'active', 0, brokerRules.registration_valid_days));
  },
  endRegistration: async (id, reason) => { Object.assign(registrations.find((r) => r.id === id)!, { state: 'ended', end_reason: reason }); },
  rules: async () => structuredClone(brokerRules),
  saveRules: async (rules) => { brokerRules = structuredClone(rules); return structuredClone(rules); },
  commissions: async (f) => {
    const scoped = commissions.filter((c) => (!f.project || c.project.id === f.project) && (!f.broker || c.broker.id === f.broker));
    const totals = Object.fromEntries((['pending', 'approved', 'paid', 'cancelled'] as const).map((s) => { const rows = scoped.filter((c) => c.status === s); return [s, { count: rows.length, amount: rows.reduce((n, c) => n + Number(c.amount), 0) }]; }));
    return structuredClone({ totals, projects, brokers: brokers.map((b) => ({ id: b.id, name: b.name })), commissions: scoped.filter((c) => !f.status || c.status === f.status) }) as never;
  },
  commissionAction: async (action, id, p = {}) => {
    const c = commissions.find((x) => x.id === id)!;
    if (action === 'approve') Object.assign(c, { status: 'approved', approved_at: now() });
    else if (action === 'pay') Object.assign(c, { status: 'paid', paid_at: now(), paid_on: p.paid_on, payment_reference: p.reference || null });
    else Object.assign(c, { status: 'cancelled', cancel_reason: p.reason });
  },
};

const scheduleOf = (d: Deal): Schedule => {
  const lines = d.lines.map((l) => view(d, l));
  return structuredClone({ reservation: { id: d.id, status: d.status, handover_planned_date: null }, deal_value: 1_250_000, fee_deducted: 20_000, target: 1_230_000, schedule: d.schedule, totals: totalsOf(lines), lines,
    plans: d.id === 'tx3' ? [{ plan: 'نموذج ١', down: 10, before_handover: 60, on_handover: 30, after_handover: 0 }, { down: 100 }] : [], rules: collectionRules });
};
const collectionsApi: CollectionsApi = {
  list: async (f) => {
    const seen = allDeals().flatMap((d) => d.lines.map((l) => ({ d, l: view(d, l) })));
    const filtered = seen.filter(({ d }) => (!f.project || projects[d.project]!.id === f.project) && (!f.owner || d.owner === f.owner));
    const rows: CollectionRow[] = filtered.filter(({ l }) => ['due', 'partly_paid', 'overdue'].includes(l.status))
      .filter(({ l }) => f.window === 'open' || (f.window === 'overdue' ? l.status === 'overdue' : l.due_date <= day(30)))
      .sort((a, b) => a.l.due_date.localeCompare(b.l.due_date))
      .map(({ d, l }) => ({ ...l, reservation_id: d.id, reservation_number: `2026-11-${d.id}`, client: d.client, project: projects[d.project]!, unit: { id: d.unit, number: d.unit }, owner: people[d.owner]! }));
    return structuredClone({ total: rows.length, rows, totals: totalsOf(filtered.map((x) => x.l)), scope: role === 'agent' ? 'own' as const : 'all' as const, rules: collectionRules, projects, owners: Object.values(people) });
  },
  schedule: async (id) => scheduleOf(findDeal(id)),
  preview: async (_id, p) => {
    const rows: ScheduleRow[] = [
      { kind: 'down', label_ar: 'الدفعة المقدمة', label_en: 'Down payment', due_date: String(p.start_date), amount: 105_000 },
      ...Array.from({ length: Number(p.during_count) || 4 }, (_, i) => ({ kind: 'during' as const, label_ar: `دفعة أثناء الإنشاء ${i + 1}`, label_en: `Construction instalment ${i + 1}`, due_date: day((i + 1) * 90), amount: Math.round(750_000 / (Number(p.during_count) || 4)) })),
      { kind: 'handover', label_ar: 'عند التسليم', label_en: 'On handover', due_date: String(p.handover_date || day(400)), amount: 375_000 }];
    return { rows, deal_value: 1_250_000, fee_deducted: 20_000, target: 1_230_000, plan: { index: 0 } };
  },
  action: async (action, id, p) => {
    const d = findDeal(id);
    if (action === 'schedule_save') {
      d.schedule = { id: `s-${id}`, source: (p.source as 'plan' | 'manual') ?? 'manual', version: (d.schedule?.version ?? 0) + 1, updated_at: now() };
      d.lines = (p.rows as ScheduleRow[]).map((r, i) => ({ ...line(r.label_ar || `دفعة ${i + 1}`, r.label_en || `Instalment ${i + 1}`, 0, Number(r.amount)), due_date: r.due_date, ...(r.id ? { id: r.id } : {}) }));
      return;
    }
    const target = d.lines.find((l) => l.id === p.instalment_id || l.payments.some((x) => x.id === p.payment_id))!;
    if (action === 'payment_record') {
      const left = Number(view(d, target).outstanding);
      if (Number(p.amount) > left) throw Error(`payment_over: The payment is more than what is left on this instalment (${left})`);
      target.payments.push({ id: `pay-${Date.now()}`, amount: Number(p.amount), paid_on: String(p.paid_on), method: String(p.method), reference: (p.reference as string) || null, receipt_file_id: (p.receipt_file_id as string) || null, recorded_at: now(), voided_at: null, void_reason: null, by_ar: 'يوسف (تجربة)', by_en: 'Yousef (QA)' });
    } else if (action === 'payment_void') Object.assign(target.payments.find((x) => x.id === p.payment_id)!, { voided_at: now(), void_reason: p.reason });
    else if (action === 'waive') { d.waived.add(target.id); target.waive_reason = String(p.reason); }
    else { d.waived.delete(target.id); target.waive_reason = null; }
  },
  rules: async () => structuredClone(collectionRules),
  saveRules: async (rules) => { collectionRules = structuredClone(rules); return structuredClone(rules); },
  // The stand-in's tick is not switched on: two reminders wait for it.
  reminderStatus: async () => ({
    now: new Date().toISOString(), reminders_enabled: true, type_in_catalog: true,
    tick: { pg_cron_installed: true, scheduled: false, schedule: null, error: null, last_job: null },
    step: { last_run_at: null, runs: 0, last_result: null, last_created_at: null, last_error: null, last_error_at: null, freshness: 'never' },
    waiting: 2, source: { schedules_changed_at: new Date(Date.now() - 3_600_000).toISOString(), payments_changed_at: null },
  }),
  uploadReceipt: async (file) => `qa-file-${file.name}`,
  openReceipt: async () => { window.alert('Synthetic receipt'); },
};

// ---------------------------------------------------------------- roles
type Role = 'manager' | 'agent' | 'approver' | 'payer';
const ROLE_LABEL: Record<Role, [string, string]> = { manager: ['مدير المبيعات', 'Sales manager'], agent: ['موظف مبيعات', 'Agent'], approver: ['معتمد العمولات', 'Commission approver'], payer: ['صارف العمولات', 'Commission payer'] };
const ALL: Record<string, GrantScope> = Object.fromEntries(['brokers.view', 'brokers.manage', 'brokers.registrations.view', 'brokers.registrations.manage', 'brokers.settings', 'commissions.view', 'commissions.approve', 'commissions.pay', 'commissions.cancel',
  'collections.view', 'collections.schedule', 'collections.record', 'collections.void', 'collections.waive', 'collections.settings', 'clients.view'].map((k) => [k, 'all' as GrantScope]));
const GRANTS: Record<Role, Record<string, GrantScope>> = {
  manager: ALL,
  agent: { 'brokers.view': 'all', 'brokers.registrations.view': 'own', 'brokers.registrations.manage': 'all', 'collections.view': 'own', 'clients.view': 'own' },
  approver: { 'commissions.view': 'all', 'commissions.approve': 'all', 'collections.view': 'all' },
  payer: { 'commissions.view': 'all', 'commissions.pay': 'all' },
};
const access = (r: Role): MyAccess => ({ user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: 's', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions: GRANTS[r] }] });
useAccessStore.setState({ me: access('manager'), status: 'ready', error: '' });
useAppStore.setState({ initialized: true, currentUserId: ME, language: 'ar', users: [{ id: ME, name_ar: 'يوسف (تجربة)', name_en: 'Yousef (QA)', profile_id: 'qa', is_active: true }],
  profiles: [{ id: 'qa', name: 'QA', is_admin: true, permissions: {} }] } as never);

const TABS = [
  { key: 'brokers', ar: 'الوسطاء', en: 'Brokers' }, { key: 'commissions', ar: 'العمولات', en: 'Commissions' }, { key: 'collections', ar: 'التحصيل', en: 'Collections' },
  { key: 'deal', ar: 'جدول في لوحة الصفقة', en: 'Schedule in the deal panel' }, { key: 'empty', ar: 'صفقة بلا جدول', en: 'Deal with no schedule' }, { key: 'rules', ar: 'الإعدادات', en: 'Settings' },
] as const;

function Preview() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const initial = new URLSearchParams(window.location.search).get('tab') as (typeof TABS)[number]['key'] | null;
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>(initial ?? 'collections');
  const [who, setWho] = useState<Role>('manager');
  const [key, setKey] = useState(0);
  const pick = (r: Role) => { role = r; useAccessStore.setState({ me: access(r) }); setWho(r); setKey((k) => k + 1); };
  return <div className="app-sales" dir={isAr ? 'rtl' : 'ltr'}>
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-charcoal/60">
      <span>Disposable local QA · synthetic data · no backend</span>
      <button className="app-secondary" onClick={() => useAppStore.setState({ language: isAr ? 'en' : 'ar' } as never)}>{isAr ? 'English' : 'العربية'}</button>
      <select value={who} onChange={(e) => pick(e.target.value as Role)} aria-label="Role">
        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r][isAr ? 0 : 1]}</option>)}
      </select>
    </div>
    <nav className="mb-4 flex flex-wrap gap-2" aria-label="Preview tabs">
      {TABS.map((t) => <button key={t.key} type="button" aria-current={tab === t.key ? 'page' : undefined} onClick={() => setTab(t.key)}
        className={`rounded-xl border px-3 py-2 text-xs ${tab === t.key ? 'border-[#6B4226] bg-[#6B4226] text-white' : 'border-[#e3ccb8aa] bg-white text-charcoal'}`}>{isAr ? t.ar : t.en}</button>)}
    </nav>
    <MemoryRouter initialEntries={['/sales-workspace/collections']}>
      <BrokersApiContext.Provider value={brokersApi}>
        <CollectionsApiContext.Provider value={collectionsApi}>
          <div key={key}>
            {tab === 'brokers' && <BrokersPage />}
            {tab === 'commissions' && <CommissionsPage />}
            {tab === 'collections' && <CollectionsPage />}
            {tab === 'deal' && <div className="mx-auto max-w-xl text-xs"><DealSchedule reservationId="tx1" isAr={isAr} onChanged={() => {}} /></div>}
            {tab === 'empty' && <div className="mx-auto max-w-xl text-xs"><DealSchedule reservationId="tx3" isAr={isAr} onChanged={() => {}} /></div>}
            {tab === 'rules' && <BrokerRulesPanel />}
          </div>
        </CollectionsApiContext.Provider>
      </BrokersApiContext.Provider>
    </MemoryRouter>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
