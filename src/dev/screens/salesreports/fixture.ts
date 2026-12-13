/**
 * Sample data for Sales «التحصيل» on the design standard (dev only, no network). Every name, number and amount here
 * is made up. Built from src/dev/brokersCollectionsPreview.tsx's in-memory schedules: the sums below are this
 * stand-in's only; the product takes every total and status from SQL (app_collection_list).
 */
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type {
  CollectionList, CollectionRow, CollectionRules, CollectionsApi, CollectionTotals, InstalmentLine, InstalmentPayment, InstalmentStatus, ReminderStatus,
} from '@/lib/commerce/collections';
import { addDays, toDateValue } from '@/components/ui/standard/dates';

export type CollectionsRole = 'manager' | 'agent' | 'viewer' | 'rules';
export type CollectionsStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';
export type ReminderCase = 'running' | 'tick_off' | 'failing';

export interface CollectionsFixtureOptions {
  role?: CollectionsRole;
  status?: CollectionsStatus;
  /** Every write is refused with the database's words (`stale`), or with a code that has no words (`unknown`). */
  refuse?: 'stale' | 'unknown' | null;
  /** 230 open instalments, so the first read returns the server's 200 and «عرض المزيد» reads the rest. */
  many?: boolean;
  reminders?: ReminderCase;
  /** The collection rules have no payment methods. */
  noMethods?: boolean;
  calls?: Array<{ name: string; args: unknown[] }>;
  now?: Date;
}

export const ME = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

const ALL_KEYS = ['collections.view', 'collections.schedule', 'collections.record', 'collections.void', 'collections.waive', 'collections.settings', 'deals.view', 'clients.view'];
const GRANTS: Record<CollectionsRole, Record<string, GrantScope>> = {
  manager: Object.fromEntries(ALL_KEYS.map((k) => [k, 'all' as GrantScope])),
  agent: { 'collections.view': 'own', 'collections.record': 'own', 'clients.view': 'own' },
  viewer: { 'collections.view': 'all' },
  rules: { 'collections.settings': 'all' },
};

export function previewAccess(role: CollectionsRole): MyAccess {
  return { user_id: ME, is_owner: false, kinds: [], model_grants: [], workspaces: [{ id: 'sales-preview', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions: GRANTS[role] }] } as unknown as MyAccess;
}

export const RULES: CollectionRules = {
  grace_days: 0, deduct_reservation_fee: true, schedule_must_match_deal: true, default_interval_months: 3, reminders_enabled: true,
  reminder_days_before: [3], reminder_days_after: [1, 7, 14],
  payment_methods: [
    { value: 'bank_transfer', label_ar: 'تحويل بنكي', label_en: 'Bank transfer', needs_reference: true },
    { value: 'cheque', label_ar: 'شيك', label_en: 'Cheque', needs_reference: true },
    { value: 'card', label_ar: 'بطاقة', label_en: 'Card', needs_reference: false },
    { value: 'cash', label_ar: 'نقداً', label_en: 'Cash', needs_reference: false },
  ],
};

type Line = Omit<InstalmentLine, 'paid' | 'outstanding' | 'status' | 'days_late'>;
interface Deal { id: string; number: string; client: { id: string; name: string; phone: string }; project: number; unit: string; owner: string; lines: Line[] }

export function buildCollectionsFixture(options: CollectionsFixtureOptions = {}) {
  const role = options.role ?? 'manager';
  const status = options.status ?? 'ready';
  const calls = options.calls ?? [];
  const nowDate = options.now ?? new Date();
  const today = toDateValue(nowDate);
  const day = (n: number) => addDays(today, n);
  const iso = (minutes: number) => new Date(nowDate.getTime() + minutes * 60_000).toISOString();
  const projects = [{ id: 'p1', name: 'مشروع تجريبي الأول' }, { id: 'p2', name: 'مشروع تجريبي الثاني' }];
  const people: Record<string, { id: string; name_ar: string; name_en: string }> = {
    [ME]: { id: ME, name_ar: 'يوسف (تجربة)', name_en: 'Yousef (sample)' },
    [OTHER]: { id: OTHER, name_ar: 'أحمد (تجربة)', name_en: 'Ahmed (sample)' },
  };
  let seq = 0;
  const line = (label_ar: string, label_en: string, offset: number, amount: number, paid: number[] = []): Line => ({
    id: `l${++seq}`, kind: 'custom', label_ar, label_en, due_date: day(offset), amount, waive_reason: null,
    payments: paid.map((a, i): InstalmentPayment => ({ id: `pay${seq}-${i}`, amount: a, paid_on: day(-1), method: 'bank_transfer', reference: 'T-1001', receipt_file_id: null,
      recorded_at: iso(-60), voided_at: null, void_reason: null, by_ar: 'أمين الصندوق (تجربة)', by_en: 'Cashier (sample)' })),
  });
  const deals: Deal[] = status === 'empty' ? [] : [
    { id: 'tx1', number: '2026-11-0001', client: { id: 'c1', name: 'سارة القحطاني (تجربة)', phone: '966550000201' }, project: 0, unit: 'A-12', owner: ME, lines: [
      line('الدفعة المقدمة', 'Down payment', -60, 250_000, [250_000]),
      line('دفعة أثناء الإنشاء 1', 'Construction instalment 1', -15, 300_000, [100_000]),
      line('دفعة أثناء الإنشاء 2', 'Construction instalment 2', 5, 300_000),
      line('عند التسليم', 'On handover', 180, 380_000)] },
    { id: 'tx2', number: '2026-11-0002', client: { id: 'c3', name: 'نورة الشهري (تجربة)', phone: '966550000203' }, project: 1, unit: 'B-07', owner: OTHER, lines: [
      line('دفعة 1', 'Instalment 1', -2, 500_000.5),
      line('دفعة 2', 'Instalment 2', 25, 730_000)] },
    { id: 'tx4', number: '2026-11-0004', client: { id: 'c4', name: 'خالد الدوسري (تجربة)', phone: '966550000204' }, project: 0, unit: 'C-21', owner: ME, lines: [
      line('الدفعة المقدمة', 'Down payment', 12, 120_000)] },
  ];
  if (options.many) {
    const many: Deal = { id: 'tx9', number: '2026-11-0009', client: { id: 'c9', name: 'عميل الدفعات الكثيرة (تجربة)', phone: '966550000209' }, project: 1, unit: 'D-01', owner: OTHER, lines: [] };
    for (let i = 1; i <= 230; i += 1) many.lines.push(line(`دفعة شهرية ${i}`, `Monthly instalment ${i}`, 40 + i, 5_000));
    deals.push(many);
  }

  const paidOf = (l: Line) => l.payments.filter((p) => !p.voided_at).reduce((sum, p) => sum + Number(p.amount), 0);
  const view = (l: Line): InstalmentLine => {
    const paid = paidOf(l);
    const st: InstalmentStatus = paid >= Number(l.amount) ? 'paid' : l.due_date < today ? 'overdue' : paid > 0 ? 'partly_paid' : 'due';
    const days = st === 'overdue' ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${l.due_date}T00:00:00Z`)) / 86_400_000) : 0;
    return { ...l, paid, status: st, outstanding: st === 'paid' ? 0 : Math.round((Number(l.amount) - paid) * 100) / 100, days_late: days };
  };
  const totalsOf = (ls: InstalmentLine[]): CollectionTotals => {
    const sum = (pick: (l: InstalmentLine) => number, keep: (l: InstalmentLine) => boolean = () => true) => ls.filter(keep).reduce((n, l) => n + pick(l), 0);
    const open = (l: InstalmentLine) => l.status === 'due' || l.status === 'partly_paid';
    return { instalments: ls.length, scheduled: sum((l) => Number(l.amount)), paid: sum((l) => Number(l.paid)), waived: 0,
      outstanding: sum((l) => Number(l.outstanding)), due_count: ls.filter(open).length, due_amount: sum((l) => Number(l.outstanding), open),
      overdue_count: ls.filter((l) => l.status === 'overdue').length, overdue_amount: sum((l) => Number(l.outstanding), (l) => l.status === 'overdue'),
      next_due_date: ls.filter((l) => open(l) || l.status === 'overdue').map((l) => l.due_date).sort()[0] ?? null };
  };
  const scope = role === 'agent' ? 'own' as const : 'all' as const;
  const rules: CollectionRules = options.noMethods ? { ...RULES, payment_methods: [] } : RULES;
  const inScope = () => deals.filter((d) => scope !== 'own' || d.owner === ME);

  const reminder = (): ReminderStatus => {
    const base: ReminderStatus = {
      now: nowDate.toISOString(), reminders_enabled: true, type_in_catalog: true,
      tick: { pg_cron_installed: true, scheduled: true, schedule: '* * * * *', error: null, last_job: null },
      step: { last_run_at: iso(-1), runs: 840, last_result: { created: 2 }, last_created_at: iso(-1), last_error: null, last_error_at: null, freshness: 'fresh' },
      waiting: 0, source: { schedules_changed_at: iso(-90), payments_changed_at: iso(-30) },
    };
    if (options.reminders === 'tick_off') return { ...base, tick: { ...base.tick, scheduled: false, schedule: null }, step: { ...base.step, last_run_at: null, runs: 0, last_result: null, freshness: 'never' }, waiting: 2 };
    if (options.reminders === 'failing') return { ...base, step: { ...base.step, last_error: 'step failed', last_error_at: iso(-5), last_run_at: iso(-50), freshness: 'stale' }, waiting: 13 };
    return base;
  };

  const never = () => new Promise<never>(() => {});
  const record = (name: string, args: unknown[]) => { calls.push({ name, args: structuredClone(args) }); };

  const api: CollectionsApi = {
    list: async (f, offset = 0) => {
      record('list', [f, offset]);
      if (status === 'loading') return never();
      if (status === 'failed') throw new Error('TypeError: Failed to fetch');
      if (status === 'no-access') throw new Error('permission_required: collections.view');
      const seen = inScope().flatMap((d) => d.lines.map((l) => ({ d, l: view(l) })));
      const filtered = seen.filter(({ d }) => (!f.project || projects[d.project]!.id === f.project) && (!f.owner || d.owner === f.owner));
      const picked = filtered.filter(({ l }) => ['due', 'partly_paid', 'overdue'].includes(l.status))
        .filter(({ l }) => f.window === 'open' || (f.window === 'overdue' ? l.status === 'overdue' : l.due_date <= day(30)))
        .sort((a, b) => a.l.due_date.localeCompare(b.l.due_date) || a.l.id.localeCompare(b.l.id));
      const rows: CollectionRow[] = picked.slice(offset, offset + 200).map(({ d, l }) => ({
        id: l.id, reservation_id: d.id, kind: l.kind, label_ar: l.label_ar, label_en: l.label_en, due_date: l.due_date, amount: l.amount, paid: l.paid,
        outstanding: l.outstanding, status: l.status, days_late: l.days_late, reservation_number: d.number, client: d.client, project: projects[d.project]!,
        unit: { id: `u-${d.unit}`, number: d.unit }, owner: people[d.owner]!,
      }));
      const out: CollectionList = { total: picked.length, rows, totals: totalsOf(filtered.map((x) => x.l)), scope, rules, projects,
        owners: Object.values(people) };
      return structuredClone(out);
    },
    schedule: async () => { throw new Error('deal_not_found: not in this preview'); },
    preview: async () => { throw new Error('deal_not_found: not in this preview'); },
    action: async (action, reservation, payload) => {
      record('action', [action, reservation, payload]);
      if (options.refuse === 'stale') throw new Error('stale: changed by someone else');
      if (options.refuse === 'unknown') throw new Error('instalment_lock_timeout: could not lock');
      if (action !== 'payment_record') return;
      const d = deals.find((x) => x.id === reservation);
      const l = d?.lines.find((x) => x.id === payload.instalment_id);
      if (!d || !l) throw new Error('instalment_not_found: x');
      const left = Number(view(l).outstanding);
      if (Number(payload.amount) > left) throw new Error(`payment_over: The payment is more than what is left on this instalment (${left})`);
      l.payments.push({ id: `pay-${calls.length}`, amount: Number(payload.amount), paid_on: String(payload.paid_on), method: String(payload.method),
        reference: (payload.reference as string) || null, receipt_file_id: (payload.receipt_file_id as string) || null, recorded_at: nowDate.toISOString(),
        voided_at: null, void_reason: null, by_ar: 'يوسف (تجربة)', by_en: 'Yousef (sample)' });
    },
    rules: async () => { record('rules', []); return structuredClone(RULES); },
    saveRules: async (rules) => { record('saveRules', [rules]); return structuredClone(rules); },
    reminderStatus: async () => {
      record('reminderStatus', []);
      if (status === 'loading') return never();
      return reminder();
    },
    uploadReceipt: async (file, reservation) => { record('uploadReceipt', [file.name, reservation]); return `sample-file-${file.name}`; },
    openReceipt: async (fileId) => { record('openReceipt', [fileId]); },
  };
  return { api, calls, people };
}

/** The clients the Sales tools «تسجيل طلب غير مجاب» picks from (sample names and numbers only). */
export function sampleClientsStore() {
  const model = {
    id: 'model-clients', name: 'clients', label_ar: 'العملاء', label_en: 'Clients',
    schema: { sections: [{ id: 's1', title_ar: 'العميل', title_en: 'Client', fields: [
      { id: 'f1', name: 'client_name', type: 'text', label_ar: 'الاسم', label_en: 'Name' },
      { id: 'f2', name: 'phone_number', type: 'phone', label_ar: 'الجوال', label_en: 'Phone' },
    ] }] },
  };
  const client = (id: string, name: string, phone: string) => ({ id, model_id: model.id, created_at: '2026-11-01T09:00:00Z', updated_at: '2026-11-01T09:00:00Z', version: 1,
    data: { client_name: name, phone_number: phone } });
  return {
    models: [model],
    records: { [model.id]: [
      client('c1', 'سارة القحطاني (تجربة)', '+966550000201'),
      client('c3', 'نورة الشهري (تجربة)', '+966550000203'),
      client('c4', 'خالد الدوسري (تجربة)', '+966550000204'),
    ] },
  };
}

/** Sample records for «نتائج المبيعات» (SalesReportPanel): made-up clients, follow-ups, appointments, visits, sales. */
export function sampleSalesData(now = new Date()) {
  const at = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();
  const row = (id: string, data: Record<string, unknown>) => ({ id, model_id: 'sample', created_at: '', updated_at: '', data });
  const stages = ['جديد', 'مهتم', 'موعد', 'زيارة', 'خاسر', 'غير مؤهل', 'طلب غير مجاب'];
  const clients = Array.from({ length: 140 }, (_, i) => row(`c${i}`, {
    client_name: `عميل تجريبي ${i + 1}`, client_stage: stages[i % stages.length], client_sources: [i % 2 ? 'واتساب' : 'إعلان'],
    client_owner: i % 5 === 0 ? null : i % 2 ? 'rep-a' : 'rep-b', lost_reason: i % 7 === 4 && i % 5 ? ['price', 'location', 'price', 'no_response'][i % 4] : null, lost_at: i % 7 === 4 && i % 6 ? at(-(i % 40)) : null, client_status: i % 7 === 5 ? 'لا يملك ميزانية' : null,
  }));
  return {
    names: { 'rep-a': 'منى (تجربة)', 'rep-b': 'فيصل (تجربة)' } as Record<string, string>,
    reasons: { 'لا يملك ميزانية': ['لا يملك ميزانية', 'No budget'], price: ['السعر', 'Price'], location: ['الموقع', 'Location'], no_response: ['توقف عن الرد', 'Stopped responding'] } as Record<string, [string, string]>,
    projects: { p1: 'مشروع تجريبي الأول', p2: 'مشروع تجريبي الثاني' } as Record<string, string>,
    data: {
      clients,
      followups: [
        row('f1', { client_id: 'c1', sales_rep: 'rep-a', followup_status: 'completed', scheduled_datetime: at(-6), actual_datetime: at(-6.5) }),
        row('f2', { client_id: 'c2', sales_rep: 'rep-b', followup_status: 'completed', scheduled_datetime: at(-5), actual_datetime: at(-3) }),
        row('f3', { client_id: 'c3', sales_rep: 'rep-a', followup_status: 'pending', scheduled_datetime: at(-2) }),
      ],
      appointments: [row('a1', { client_id: 'c2', appointment_status: 'confirmed', appointment_date: at(2), project_id: 'p1', sales_rep: 'rep-b' })],
      visits: [
        row('v1', { client_id: 'c3', scheduled_datetime: at(-4), sales_representative: 'rep-a', visit_result: 'interested', project_id: 'p1' }),
        row('v2', { client_id: 'c4', scheduled_datetime: at(-1), sales_representative: 'rep-b', visit_result: 'considering', project_id: 'p2' }),
      ],
      reservations: [
        row('r1', { client_id: 'c3', reservation_status: 'sold', sold_at: at(-3), agreed_price: 1_340_000, sales_rep: 'rep-a', project_id: 'p1' }),
        row('r2', { client_id: 'c4', reservation_status: 'confirmed', confirmed_at: at(-1), expires_at: at(10), sales_rep: 'rep-b', project_id: 'p2' }),
      ],
    },
  };
}
