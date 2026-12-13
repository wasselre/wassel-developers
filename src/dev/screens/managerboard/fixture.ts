/**
 * Sample data for the manager board's design-standard preview: labelled sample people, clients and
 * figures only (first copied from the old manager-board preview and the clients fixture), no real
 * contacts, no credentials. Answers the board's own preview seams; nothing reaches a network.
 */
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { LevelZeroReport, UserRef } from '@/lib/levelZero/report';
import type { AlarmBoard, Attention, BoardAlarm, BoardSettings, DrillPage, Performance } from '@/lib/salesBoard/client';
import type { SalesSettings } from '@/lib/appSales/client';
import type { Profile, User } from '@/types';

export type BoardRole = 'agent' | 'manager';
export type BoardStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const MANAGER_ID = uid(9);
export const AGENT_ID = uid(2);

const mona: UserRef = { id: uid(1), en: 'Mona · sample', ar: 'منى · نموذج' };
const fahad: UserRef = { id: AGENT_ID, en: 'Fahad · sample', ar: 'فهد · نموذج' };
const hind: UserRef = { id: uid(3), en: 'Hind · sample', ar: 'هند · نموذج' };
const team = Array.from({ length: 14 }, (_, i): UserRef => ({ id: uid(100 + i), en: `Agent ${i + 1} · sample`, ar: `موظف ${i + 1} · نموذج` }));
const everyone = [mona, fahad, hind, ...team];

export function buildBoardFixture({ role, status, now = Date.now(), many = false, technical = false }: { role: BoardRole; status: BoardStatus; now?: number; many?: boolean; /** May manage connections, so the server's own error is readable. */ technical?: boolean }) {
  const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
  const empty = status === 'empty';
  const alarm = (id: string, rule: string, urgency: BoardAlarm['urgency'], o: Partial<BoardAlarm> = {}): BoardAlarm => ({
    id, rule, status: 'open', urgency, is_deal: false, client_id: `c${id}`, client_name: `عميل نموذج ${id}`, phone: '0500000000', subject_type: 'task', subject_id: `t${id}`,
    owner: fahad, occurred_at: ago(30), opened_at: ago(26), last_seen_at: ago(0.1), detail: {}, escalated_at: null, escalation_reason: null, exception: null, dispute: null,
    closed_at: null, closed_kind: null, fix: null, ...o,
  });
  const active: BoardAlarm[] = [
    alarm('1', 'reservation_hold_ending', 'now', { is_deal: true, subject_type: 'reservation', subject_id: 'd1', escalated_at: ago(1), escalation_reason: 'time' }),
    alarm('2', 'customer_waiting', 'now', { subject_type: 'obligation', owner: hind, detail: { chat_record_id: 'chat-2' } }),
    alarm('3', 'task_overdue', 'today', { escalated_at: ago(3), escalation_reason: 'repeat_client', occurred_at: ago(5) }),
    alarm('4', 'visit_result_missing', 'today', { subject_type: 'appointment' }),
    alarm('5', 'no_next_step', 'today', { subject_type: 'client', owner: hind }),
    alarm('6', 'financing_stalled', 'today', { is_deal: true, subject_type: 'reservation', status: 'disputed', dispute: { reason: 'البنك طلب أسبوعاً إضافياً', by: fahad, at: ago(2), ruling: null, ruling_note: null } }),
    alarm('7', 'task_postponed', 'today', { status: 'snoozed', exception: { reason: 'customer_travelling', note: null, until: ago(-72), by: fahad, at: ago(5), ruling: null } }),
  ];
  // ?many=1: the 349 items of a board nobody cleared for a while, handed over in no order.
  const crowd = (count: number, make: (i: number) => BoardAlarm) => Array.from({ length: count }, (_, i) => make((i * 37) % count));
  const owners = [fahad, hind, mona];
  if (many) active.push(...crowd(120, (i) => alarm(`m${i}`, i % 2 ? 'customer_waiting' : 'task_overdue', i % 2 ? 'now' : 'today', { owner: owners[i % 3], occurred_at: ago(400 - i), escalated_at: ago(300 - i), escalation_reason: 'time' })));
  const lateTasks = many ? Array.from({ length: 221 }, (_, k) => (k * 37) % 221).map((i) => ({ task_id: `late${i}`, client_id: `cl${i}`, client_name: `عميل نموذج ${1000 + i}`, type: 'whatsapp_follow_up', due_at: ago(600 - i), age_minutes: (600 - i) * 60, assignee: owners[i % 3]! })) : [];
  const mine = (a: BoardAlarm) => role === 'manager' || a.owner?.id === fahad.id;
  const report = (measured: boolean): LevelZeroReport => ({
    from: ago(168), to: ago(0), now: ago(0), timezone: 'Asia/Riyadh', is_manager: role === 'manager',
    targets: { message_response_minutes: 5, first_call_minutes: 5, inbound_answer_rate_pct: 95, call_answer_coverages: ['sales'] }, escalation_mode: 'log_only',
    capture: { enabled_now: measured, since: null, status: measured ? 'full' : 'off', measured_minutes: 0, range_minutes: 0, windows: [] },
    calls: { measured, total: 40, human_answered: 37, missing_evidence: 1, missed: 2, abandoned: 0, callbacks_done: 2, callbacks_pending: 0, outside_coverage: 3, rate_pct: measured ? 92.5 : null, target_pct: 95, coverages: ['sales'],
      items: measured ? [{ id: 'k1', kind: 'missed', client_id: 'c11', client_name: 'عميل نموذج 11', customer_phone: '0500000011', arrived_at: ago(20), task_id: null, callback: null }] as unknown as LevelZeroReport['calls']['items'] : [] },
    messages: { measured, total: 80, on_time: 70, late_responded: 6, late_open: 2, open: 2, no_reply_needed: 3, pct_on_time: measured ? 89.7 : null, median_minutes: measured ? 4.2 : null, target_minutes: 5, items: [] },
    speed_to_lead: { measured, leads: 25, contacted: 24, median_minutes: measured ? 3.5 : null, within_target: 20, over_target: 5, target_minutes: 5, items: [] },
    outside_hours: { measured, backlog_total: 6, backlog_on_time: 5, backlog_late: 1, backlog_pending: 0, callbacks_total: 1, callbacks_on_time: 1, callbacks_late: 0, callbacks_pending: 0, items: [] },
    invariant: { count: empty ? 0 : 3, past_grace: empty ? 0 : 2, grace_minutes: 60, target: 0, items: [] },
    overdue: { count: empty ? 0 : 6, escalated: empty ? 0 : 2, assignee_notified: empty ? 0 : 4, recorded: 0, notify_minutes: 30, escalate_minutes: 240, by_assignee: [], items: [] },
    health: { channels: [{ channel_key: 'whatsapp', label_en: 'WhatsApp line', label_ar: 'خط واتساب', enabled: true, last_ok_at: ago(0.1), error: null, status: 'ok' }], alerts: empty ? [] : [{ id: 903, kind: 'level_zero_tick_failed', severity: 'error', created_at: ago(1), detail: {} }] as LevelZeroReport['health']['alerts'] },
    quality: { required: empty ? 0 : 8, done: empty ? 0 : 5, open_corrections: empty ? 0 : 1, pending: [], corrections: [] }, outbox: null, service_rules: [],
  });
  const none = { new_leads: 0, leads_called: 0, appointments: 0, appointments_cancelled: 0, visits: 0, attendance: { due: 0, attended: 0, no_show: 0, awaiting: 0, decided: 0, pct: null }, reservations_requested: 0, reservations: 0, sales: 0, tasks: { due: 0, on_time: 0, late: 0, not_done: 0, pending: 0, counted: 0, pct: null } };
  const some = { new_leads: 52, leads_called: 47, appointments: 18, appointments_cancelled: 2, visits: 14, attendance: { due: 16, attended: 13, no_show: 2, awaiting: 1, decided: 15, pct: 86.7 }, reservations_requested: 6, reservations: 4, sales: 2, tasks: { due: 210, on_time: 181, late: 15, not_done: 9, pending: 5, counted: 205, pct: 88.3 } };
  const stages: Performance['pipeline'] = empty
    ? (['new_leads', 'qualified', 'visit', 'reservation', 'sale'] as const).map((key) => ({ key, clients: 0, moved_on: 0, where_now: {} }))
    : [{ key: 'new_leads', clients: 52, moved_on: 21, where_now: { new: 19, interested: 12, no_answer: 9, visit_booked: 5, lost: 7 } },
      { key: 'qualified', clients: 21, moved_on: 11, where_now: { interested: 10, visited: 6, reservation: 3, lost: 2 } }, { key: 'visit', clients: 12, moved_on: 4, where_now: { visited: 8, reservation: 3, won: 1 } },
      { key: 'reservation', clients: 4, moved_on: 2, where_now: { reservation: 2, financing: 1, won: 1 } }, { key: 'sale', clients: 2, moved_on: 0, where_now: { won: 2 } }];
  const people = everyone.map((user, i): Performance['people'][number] => ({ user, new_leads: { value: 6 + i, target: null }, appointments: { value: 3 + (i % 4), target: i % 2 ? 4 : null }, visits: { value: 2 + (i % 3), target: null },
    reservations: { value: i % 3, target: 1 }, sales: { value: i % 2, target: null }, tasks_on_time: { value: i === 4 ? null : 80 + (i % 20), target: 95 }, service_misses: i % 5 === 1 ? 2 + i % 3 : 0 }));
  const performance = (person: string | null): Performance => ({
    from: ago(168), to: ago(0), now: ago(0), timezone: 'Asia/Riyadh', scope: role === 'manager' ? 'all' : 'own', previous: { from: ago(336), to: ago(168) },
    person: role === 'agent' ? fahad : person ? everyone.find((u) => u.id === person) ?? null : null, show_cohort: false, report: report(!empty), pipeline: stages,
    outcomes: empty ? none : some, previous_outcomes: empty ? none : { ...some, appointments: 15, visits: 11, reservations: 3, sales: 3 },
    targets: { appointments: empty ? null : 20, visits: empty ? null : 15, reservations: empty ? null : 5, sales: null, attendance: 80, tasks_on_time: 95 },
    open_work: { unassigned_tasks: empty ? 0 : 2, appointments_ahead: empty ? 0 : 9 }, people: role === 'manager' && !person && !empty ? people : [],
  });
  const attention = (): Attention => ({
    generated_at: ago(0), last_sweep_at: ago(0.05), answers_enabled: true, capture_enabled: !empty, escalation_mode: 'log_only', scope: role === 'manager' ? 'all' : 'own',
    rulings: empty || role !== 'manager' ? [] : active.filter((a) => a.status !== 'open'), escalations: empty ? [] : active.filter((a) => a.escalated_at && mine(a)),
    overdue: empty ? [] : [{ task_id: 't9', client_id: 'c9', client_name: 'عميل نموذج 9', type: 'whatsapp_follow_up', due_at: ago(7), age_minutes: 420, assignee: fahad }, ...lateTasks],
    faults: { channels: empty || role !== 'manager' ? [] : [{ channel_key: 'wa', label_en: 'WhatsApp line 2', label_ar: 'خط واتساب 2', status: 'error', last_ok_at: ago(4), error: 'session stopped' }],
      // UI-SI-07: a known kind and one the app has no words for; neither code may reach the screen.
      alerts: empty || role !== 'manager' ? [] : [
        { id: 901, kind: 'level_zero_tick_failed', severity: 'error', created_at: ago(1), detail: { step: 'health' } },
        { id: 902, kind: 'sample_unknown_job_failed', severity: 'error', created_at: ago(2), detail: {} },
        // BW-FS-4: a kind with its own next step and the client it names, to open.
        { id: 904, kind: 'assistant_handover_failed', severity: 'error', created_at: ago(3), detail: { client_id: '00000000-0000-4000-8000-000000000911', reason: 'sample' } },
      ] },
  });
  const alarms = (): AlarmBoard => ({ generated_at: ago(0), scope: role === 'manager' ? 'all' : 'own', last_sweep_at: ago(0.05), answers_enabled: true, exception_max_days: 31,
    active: empty ? [] : active.filter(mine), resolved: empty ? [] : [alarm('8', 'missed_call', 'now', { status: 'closed', closed_at: ago(2), closed_kind: 'cleared' })], resolved_total: empty ? 0 : 1, opened_in_period: 9, offset: 0 });
  const settings: BoardSettings = { answers_enabled: false, repeat_alarms: 3, repeat_days: 14, dispute_exclusion_days: 30, exception_max_days: 31,
    rules: (['customer_waiting', 'task_overdue', 'reservation_hold_ending', 'contact_unlinked'] as const).map((rule, i) => ({ rule, enabled: true, threshold: [0, 24, 3, 7][i]!, unit: (['minutes', 'hours', 'days', 'days'] as const)[i]!, urgency: i ? 'today' : 'now', escalate_after_minutes: i === 3 ? null : 60 })),
    metrics: [{ metric: 'appointments', kind: 'count', team_default: null }, { metric: 'tasks_on_time', kind: 'pct', team_default: 95 }],
    targets: [{ id: 't', metric: 'tasks_on_time', subject: 'team', role_id: null, user_id: null, value: 95 }], roles: [{ id: 'r1', en: 'Agent', ar: 'موظف مبيعات' }], people: [mona, fahad, hind] };
  /** The synthetic figure a list key stands for, from the same performance payload, so a list matches its figure. */
  const figureOf = (key: string, person: string | null, from: string): number => {
    const p = performance(person);
    const before = Date.parse(from) < Date.parse(p.from) - 60_000;
    const row = person ? performance(null).people.find((x) => x.user.id === person) : null;
    const [metric, a, b, c] = key.split(':');
    if (metric === 'stage') {
      const s = p.pipeline.find((x) => x.key === a);
      return !s ? 0 : b === 'moved' ? s.moved_on : b === 'now' ? s.where_now[c!] ?? 0 : s.clients;
    }
    const o = before ? p.previous_outcomes : p.outcomes;
    const byPerson: Record<string, number | null | undefined> = row ? { new_lead: row.new_leads.value, appointment: row.appointments.value, visit: row.visits.value, reservation: row.reservations.value, sale: row.sales.value, task_due: 12 } : {};
    if (row && metric! in byPerson) return Number(byPerson[metric!] ?? 0);
    const plain: Record<string, number> = { new_lead: o.new_leads, lead_called: o.leads_called, appointment: o.appointments, visit: o.visits, reservation_requested: o.reservations_requested,
      reservation: o.reservations, sale: o.sales, appointments_ahead: p.open_work.appointments_ahead, unassigned_tasks: p.open_work.unassigned_tasks };
    if (metric === 'appointment' && a === 'cancelled') return o.appointments_cancelled;
    if (metric === 'attendance') return a === 'decided' ? o.attendance.decided : a ? Number((o.attendance as Record<string, unknown>)[a] ?? 0) : o.attendance.due;
    if (metric === 'task_due') return a === 'counted' ? o.tasks.counted : a ? Number((o.tasks as Record<string, unknown>)[a] ?? 0) : o.tasks.due;
    return plain[metric!] ?? 0;
  };
  const boardRpc = (name: string, args: Record<string, unknown>): unknown => {
    switch (name) {
      case 'app_sales_board_people': return { timezone: 'Asia/Riyadh', people: role === 'manager' ? everyone : [fahad] };
      case 'app_sales_board_attention': return attention();
      case 'app_sales_board_performance': return performance((args.p_person as string | null) ?? null);
      case 'app_sales_alarm_board': return alarms();
      case 'app_sales_board_drill': {
        const total = figureOf(String(args.p_key), (args.p_person as string | null) ?? null, String(args.p_from));
        const parts = String(args.p_key).split(':');
        const state = parts[0] === 'stage' ? (parts[3] ?? 'new') : parts[1] ?? null;
        const offset = Number(args.p_offset ?? 0);
        const rows = Array.from({ length: Math.max(0, Math.min(total - offset, 50)) }, (_, k) => {
          const i = offset + k;
          return { metric: String(args.p_key), id: `r${i}`, client_id: `c${i}`, client_name: `عميل نموذج ${i + 1}`,
            at: ago(30 + i * 7), status: state === 'decided' ? (i % 3 ? 'attended' : 'no_show') : state === 'counted' ? (i % 4 ? 'on_time' : 'late') : state, person: i % 2 ? hind : fahad };
        });
        return { key: String(args.p_key), total, offset, page_size: 50, rows } satisfies DrillPage;
      }
      case 'app_sales_alarm_action': return active[0];
      case 'app_sales_board_settings': case 'app_sales_board_settings_save': return settings;
      default: throw new Error(`The preview has no ${name}.`);
    }
  };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
  const salesSettings: SalesSettings = {
    is_manager: role === 'manager', agents: [], mappings: [], working_day: today,
    allocations: empty ? [] : [
      { task_id: 'f1', agent_id: fahad.id, working_day: today, reason: 'owner' }, { task_id: 'f2', agent_id: fahad.id, working_day: today, reason: 'project' },
      { task_id: 'f3', agent_id: hind.id, working_day: today, reason: 'overflow' },
      // Someone who left: not in the user list any more.
      { task_id: 'f4', agent_id: uid(77), working_day: today, reason: 'owner' },
    ],
    workload_agents: [{ user_id: fahad.id, available: true, capacity_per_day: 10 }, { user_id: hind.id, available: false, capacity_per_day: null }, { user_id: uid(77), available: false, capacity_per_day: null }],
    policy: { hot_lead_minutes: 5, whatsapp_wait_hours: 24, whatsapp_escalation_days: 3, after_visit_attempt_cap: 3, no_show_hours: 2, unknown_project: 'any_available', cancelled_tasks_count: false },
  };
  const salesRpc = (name: string): unknown => {
    if (name === 'app_sales_settings') return salesSettings;
    if (name === 'app_sales_retry_unassigned') return null;
    throw new Error(`The preview has no ${name}.`);
  };

  const permissions: Record<string, GrantScope> = status === 'no-access' ? {}
    : role === 'manager'
      ? { 'board.attention.view': 'all', 'board.performance.view': 'all', 'board.alarms.view': 'all', 'board.alarms.answer': 'all', 'board.alarms.rule': 'all',
        'board.settings.manage': 'all', 'deals.view': 'all', 'workspace.reports.view': 'all' }
      : { 'board.attention.view': 'own', 'board.performance.view': 'own', 'board.alarms.view': 'own', 'board.alarms.answer': 'own' };
  const access: MyAccess = {
    user_id: role === 'manager' ? MANAGER_ID : AGENT_ID, is_owner: false, kinds: [], model_grants: [],
    workspaces: [{ id: uid(30), kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions },
      ...(technical ? [{ id: uid(31), kind: 'technical', name_en: 'Technical', name_ar: 'التقنية', member: true, can_configure: false, permissions: { 'connections.manage': 'all' } }] : [])],
  } as unknown as MyAccess;
  const stamp = ago(24 * 120);
  const users = [
    { id: MANAGER_ID, name_ar: 'مدير نموذج', name_en: 'Sample manager' }, { id: fahad.id, name_ar: fahad.ar, name_en: fahad.en }, { id: hind.id, name_ar: hind.ar, name_en: hind.en },
  ].map((user) => ({ ...user, email: `${user.id.slice(-2)}@example.invalid`, profile_id: uid(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp })) as User[];
  const profile = { id: uid(10), label_ar: 'عضو فريق', label_en: 'Team member', is_admin: false, is_system: false, model_permissions: [], created_at: stamp, updated_at: stamp } as Profile;
  return { boardRpc, salesRpc, access, users, profiles: [profile], currentUserId: role === 'manager' ? MANAGER_ID : AGENT_ID };
}
