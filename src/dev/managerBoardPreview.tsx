/**
 * Local preview of the manager board (docs/sales/manager-board.md): the real screens on synthetic
 * figures, through the board's preview seam. DEV only, no backend; nothing is saved or sent.
 * Buttons on the page switch language, the view (a manager's all, an agent's own) and between a
 * busy day, a quiet one and a company with nothing measured yet.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import type { LevelZeroReport, UserRef } from '@/lib/levelZero/report';
import { installBoardPreviewRpc, type AlarmBoard, type Attention, type BoardAlarm, type BoardSettings, type DrillPage, type Performance } from '@/lib/salesBoard/client';
import { DealsApiContext, type DealsApi } from '@/lib/deals/deals';
import ManagerBoard from '@/pages/Sales/board/ManagerBoard';
import '@/index.css';
import '@/lib/i18n';
import '@/pages/Sales/sales.css';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');
type Mode = 'busy' | 'quiet' | 'empty';
let mode: Mode = 'busy';
let role: 'manager' | 'agent' = 'manager';
const mona: UserRef = { id: 'u1', en: 'Mona · sample', ar: 'منى · نموذج' };
const fahad: UserRef = { id: 'u2', en: 'Fahad · sample', ar: 'فهد · نموذج' };
const hind: UserRef = { id: 'u3', en: 'Hind · sample', ar: 'هند · نموذج' };
const team = Array.from({ length: 14 }, (_, i): UserRef => ({ id: `s${i}`, en: `Agent ${i + 1} · sample`, ar: `موظف ${i + 1} · نموذج` }));
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const alarm = (id: string, rule: string, urgency: BoardAlarm['urgency'], o: Partial<BoardAlarm> = {}): BoardAlarm => ({
  id, rule, status: 'open', urgency, is_deal: false, client_id: `c${id}`, client_name: `عميل نموذج ${id}`, phone: '0500000000', subject_type: 'task', subject_id: `t${id}`,
  owner: fahad, occurred_at: ago(30), opened_at: ago(26), last_seen_at: ago(0.1), detail: {}, escalated_at: null, escalation_reason: null, exception: null, dispute: null,
  closed_at: null, closed_kind: null, fix: null, ...o,
});
const active: BoardAlarm[] = [
  alarm('1', 'reservation_hold_ending', 'now', { is_deal: true, subject_type: 'reservation', escalated_at: ago(1), escalation_reason: 'time' }),
  alarm('2', 'customer_waiting', 'now', { subject_type: 'obligation', owner: hind }),
  alarm('3', 'task_overdue', 'today', { escalated_at: ago(3), escalation_reason: 'repeat_client' }),
  alarm('4', 'visit_result_missing', 'today', { subject_type: 'appointment' }),
  alarm('5', 'no_next_step', 'today', { subject_type: 'client', owner: hind }),
  alarm('6', 'financing_stalled', 'today', { is_deal: true, subject_type: 'reservation', status: 'disputed', dispute: { reason: 'البنك طلب أسبوعاً إضافياً', by: fahad, at: ago(2), ruling: null, ruling_note: null } }),
  alarm('7', 'task_postponed', 'today', { status: 'snoozed', exception: { reason: 'customer_travelling', note: null, until: ago(-72), by: fahad, at: ago(5), ruling: null } }),
];
const mine = (a: BoardAlarm) => role === 'manager' || a.owner?.id === fahad.id;
const stat = (o: Partial<LevelZeroReport['calls']> = {}) => o;
const report = (measured: boolean): LevelZeroReport => ({
  from: ago(168), to: ago(0), now: ago(0), timezone: 'Asia/Riyadh', is_manager: role === 'manager',
  targets: { message_response_minutes: 5, first_call_minutes: 5, inbound_answer_rate_pct: 95, call_answer_coverages: ['sales'] }, escalation_mode: 'log_only',
  capture: { enabled_now: measured, since: null, status: measured ? 'full' : 'off', measured_minutes: 0, range_minutes: 0, windows: [] },
  calls: { measured, total: 40, human_answered: 37, missing_evidence: 1, missed: 2, abandoned: 0, callbacks_done: 2, callbacks_pending: 0, outside_coverage: 3, rate_pct: measured ? 92.5 : null, target_pct: 95, coverages: ['sales'], items: [], ...stat() },
  messages: { measured, total: 80, on_time: 70, late_responded: 6, late_open: 2, open: 2, no_reply_needed: 3, pct_on_time: measured ? 89.7 : null, median_minutes: measured ? 4.2 : null, target_minutes: 5, items: [] },
  speed_to_lead: { measured, leads: 25, contacted: 24, median_minutes: measured ? 3.5 : null, within_target: 20, over_target: 5, target_minutes: 5, items: [] },
  outside_hours: { measured, backlog_total: 6, backlog_on_time: 5, backlog_late: 1, backlog_pending: 0, callbacks_total: 1, callbacks_on_time: 1, callbacks_late: 0, callbacks_pending: 0, items: [] },
  invariant: { count: 3, past_grace: 2, grace_minutes: 60, target: 0, items: [] },
  overdue: { count: 6, escalated: 2, assignee_notified: 4, recorded: 0, notify_minutes: 30, escalate_minutes: 240, by_assignee: [], items: [] },
  health: { channels: [{ channel_key: 'whatsapp', label_en: 'WhatsApp line', label_ar: 'خط واتساب', enabled: true, last_ok_at: ago(0.1), error: null, status: 'ok' }], alerts: [] },
  quality: { required: 8, done: 5, open_corrections: 1, pending: [], corrections: [] }, outbox: null, service_rules: [],
});
const none = { new_leads: 0, leads_called: 0, appointments: 0, appointments_cancelled: 0, visits: 0, attendance: { due: 0, attended: 0, no_show: 0, awaiting: 0, decided: 0, pct: null }, reservations_requested: 0, reservations: 0, sales: 0, tasks: { due: 0, on_time: 0, late: 0, not_done: 0, pending: 0, counted: 0, pct: null } };
const some = { new_leads: 52, leads_called: 47, appointments: 18, appointments_cancelled: 2, visits: 14, attendance: { due: 16, attended: 13, no_show: 2, awaiting: 1, decided: 15, pct: 86.7 }, reservations_requested: 6, reservations: 4, sales: 2, tasks: { due: 210, on_time: 181, late: 15, not_done: 9, pending: 5, counted: 205, pct: 88.3 } };
const stages = (m: Mode): Performance['pipeline'] => (m === 'empty'
  ? (['new_leads', 'qualified', 'visit', 'reservation', 'sale'] as const).map((key) => ({ key, clients: 0, moved_on: 0, where_now: {} }))
  : [{ key: 'new_leads', clients: 52, moved_on: 21, where_now: { new: 19, interested: 12, no_answer: 9, visit_booked: 5, lost: 7 } },
    { key: 'qualified', clients: 21, moved_on: 11, where_now: { interested: 10, visited: 6, reservation: 3, lost: 2 } }, { key: 'visit', clients: 12, moved_on: 4, where_now: { visited: 8, reservation: 3, won: 1 } },
    { key: 'reservation', clients: 4, moved_on: 2, where_now: { reservation: 2, financing: 1, won: 1 } }, { key: 'sale', clients: 2, moved_on: 0, where_now: { won: 2 } }]);
const people = [mona, fahad, hind, ...team].map((user, i): Performance['people'][number] => ({ user, new_leads: { value: 6 + i, target: null }, appointments: { value: 3 + (i % 4), target: i % 2 ? 4 : null }, visits: { value: 2 + (i % 3), target: null },
  reservations: { value: i % 3, target: 1 }, sales: { value: i % 2, target: null }, tasks_on_time: { value: 80 + (i % 20), target: 95 }, service_misses: i % 5 }));
const performance = (person: string | null): Performance => {
  const empty = mode === 'empty';
  return { from: ago(168), to: ago(0), now: ago(0), timezone: 'Asia/Riyadh', scope: role === 'manager' ? 'all' : 'own', previous: { from: ago(336), to: ago(168) },
    person: role === 'agent' ? fahad : person ? [mona, fahad, hind, ...team].find((u) => u.id === person) ?? null : null, show_cohort: false, report: report(!empty), pipeline: stages(mode),
    outcomes: empty ? none : some, previous_outcomes: empty ? none : { ...some, appointments: 15, visits: 11, reservations: 3, sales: 3 },
    targets: { appointments: empty ? null : 20, visits: empty ? null : 15, reservations: empty ? null : 5, sales: null, attendance: 80, tasks_on_time: 95 },
    open_work: { unassigned_tasks: empty ? 0 : 2, appointments_ahead: empty ? 0 : 9 }, people: role === 'manager' && !person && !empty ? people : [] };
};
const attention = (): Attention => {
  const quiet = mode !== 'busy';
  return { generated_at: ago(0), last_sweep_at: mode === 'empty' ? null : ago(0.05), answers_enabled: true, capture_enabled: mode !== 'empty', escalation_mode: 'log_only', scope: role === 'manager' ? 'all' : 'own',
    rulings: quiet || role !== 'manager' ? [] : active.filter((a) => a.status !== 'open'), escalations: quiet ? [] : active.filter((a) => a.escalated_at && mine(a)),
    overdue: quiet ? [] : [{ task_id: 't9', client_id: 'c9', client_name: 'عميل نموذج ٩', type: 'whatsapp_follow_up', due_at: ago(7), age_minutes: 420, assignee: fahad }],
    faults: { channels: quiet || role !== 'manager' ? [] : [{ channel_key: 'wa', label_en: 'WhatsApp line 2', label_ar: 'خط واتساب ٢', status: 'error', last_ok_at: ago(4), error: 'session stopped' }], alerts: [] } };
};
const alarms = (): AlarmBoard => ({ generated_at: ago(0), scope: role === 'manager' ? 'all' : 'own', last_sweep_at: mode === 'empty' ? null : ago(0.05), answers_enabled: true, exception_max_days: 31,
  active: mode === 'busy' ? active.filter(mine) : [], resolved: mode === 'busy' ? [alarm('8', 'missed_call', 'now', { status: 'closed', closed_at: ago(2), closed_kind: 'cleared' })] : [], resolved_total: mode === 'busy' ? 1 : 0, opened_in_period: 9, offset: 0 });
const settings: BoardSettings = { answers_enabled: false, repeat_alarms: 3, repeat_days: 14, dispute_exclusion_days: 30, exception_max_days: 31,
  rules: (['customer_waiting', 'task_overdue', 'reservation_hold_ending', 'contact_unlinked'] as const).map((rule, i) => ({ rule, enabled: true, threshold: [0, 24, 3, 7][i]!, unit: (['minutes', 'hours', 'days', 'days'] as const)[i]!, urgency: i ? 'today' : 'now', escalate_after_minutes: i === 3 ? null : 60 })),
  metrics: [{ metric: 'appointments', kind: 'count', team_default: null }, { metric: 'sales', kind: 'count', team_default: null }, { metric: 'tasks_on_time', kind: 'pct', team_default: 95 }, { metric: 'message_reply', kind: 'pct', team_default: 95 }],
  targets: [{ id: 't', metric: 'tasks_on_time', subject: 'team', role_id: null, user_id: null, value: 95 }], roles: [{ id: 'r1', en: 'Agent', ar: 'موظف مبيعات' }], people: [mona, fahad, hind] };
installBoardPreviewRpc((name, args) => {
  switch (name) {
    case 'app_sales_board_people': return { timezone: 'Asia/Riyadh', people: role === 'manager' ? [mona, fahad, hind, ...team] : [fahad] };
    case 'app_sales_board_attention': return attention();
    case 'app_sales_board_performance': return performance((args.p_person as string | null) ?? null);
    case 'app_sales_alarm_board': return alarms();
    case 'app_sales_board_drill': {
      // As many synthetic rows as the figure the list was opened from, as the database answers.
      const total = figureOf(String(args.p_key), (args.p_person as string | null) ?? null, String(args.p_from));
      const parts = String(args.p_key).split(':');
      const status = parts[0] === 'stage' ? (parts[3] ?? 'new') : parts[1] ?? null;
      const rows = Array.from({ length: Math.min(total, 50) }, (_, i) => ({ metric: String(args.p_key), id: `r${i}`, client_id: `c${i}`, client_name: `عميل نموذج ${i + 1}`,
        at: ago(30 + i * 7), status: status === 'decided' ? (i % 3 ? 'attended' : 'no_show') : status === 'counted' ? (i % 4 ? 'on_time' : 'late') : status, person: i % 2 ? hind : fahad }));
      return { key: String(args.p_key), total, offset: 0, page_size: 50, rows } satisfies DrillPage;
    }
    case 'app_sales_board_settings': case 'app_sales_board_settings_save': return settings;
    default: return alarm('1', 'task_overdue', 'today');
  }
});
/** The synthetic figure a list key stands for, from the same performance payload. */
function figureOf(key: string, person: string | null, from: string): number {
  const p = performance(person);
  // The stand-in's dates are made at each call: the previous period is the one that starts before this one.
  const before = Date.parse(from) < Date.parse(p.from) - 60_000;
  const row = person ? performance(null).people.find((x) => x.user.id === person) : null;
  const [metric, a, b, c] = key.split(':');
  if (metric === 'stage') {
    const s = p.pipeline.find((x) => x.key === a);
    return !s ? 0 : b === 'moved' ? s.moved_on : b === 'now' ? s.where_now[c!] ?? 0 : s.clients;
  }
  const o = before ? p.previous_outcomes : p.outcomes;
  const byPerson: Record<string, number | null | undefined> = row ? { new_lead: row.new_leads.value, appointment: row.appointments.value, visit: row.visits.value,
    reservation: row.reservations.value, sale: row.sales.value } : {};
  if (row && metric! in byPerson) return Number(byPerson[metric!] ?? 0);
  const plain: Record<string, number> = { new_lead: o.new_leads, lead_called: o.leads_called, appointment: o.appointments, visit: o.visits, reservation_requested: o.reservations_requested,
    reservation: o.reservations, sale: o.sales, appointments_ahead: p.open_work.appointments_ahead, unassigned_tasks: p.open_work.unassigned_tasks };
  if (metric === 'appointment' && a === 'cancelled') return o.appointments_cancelled;
  if (metric === 'attendance') return a === 'decided' ? o.attendance.decided : a ? Number((o.attendance as Record<string, unknown>)[a] ?? 0) : o.attendance.due;
  if (metric === 'task_due') return a === 'counted' ? o.tasks.counted : a ? Number((o.tasks as Record<string, unknown>)[a] ?? 0) : o.tasks.due;
  return plain[metric!] ?? 0;
}
const dealsApi: DealsApi = { list: async () => ({ can_manage: true, can_extend: true, deals: [] }), state: async () => { throw new Error('No deals in this preview'); }, action: async () => undefined };

function Preview() {
  const [lang, setLangState] = useState<'ar' | 'en'>('ar');
  const [, redraw] = useState(0);
  const [key, setKey] = useState(0);
  const setLang = (l: 'ar' | 'en') => { useAppStore.setState({ language: l }); setLangState(l); };
  const apply = () => {
    useAccessStore.setState({ status: 'ready', load: async () => {}, me: { user_id: 'u2', is_owner: role === 'manager', workspaces: role === 'manager' ? [] : [{ id: 'w', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions: { 'board.attention.view': 'own', 'board.performance.view': 'own', 'board.alarms.view': 'own', 'board.alarms.answer': 'own' } }] } as unknown as MyAccess });
    setKey((k) => k + 1); redraw((v) => v + 1);
  };
  return <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="app-sales app-sales-workspace" style={{ padding: 16 }}>
    <div className="lz-ranges mb-4">
      <button type="button" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button>
      {(['busy', 'quiet', 'empty'] as const).map((m) => <button key={m} type="button" aria-pressed={mode === m} onClick={() => { mode = m; apply(); }}>{m}</button>)}
      {(['manager', 'agent'] as const).map((r) => <button key={r} type="button" aria-pressed={role === r} onClick={() => { role = r; apply(); }}>{r}</button>)}
    </div>
    <DealsApiContext.Provider value={dealsApi}><ManagerBoard key={key} /></DealsApiContext.Provider>
  </div>;
}
useAccessStore.setState({ status: 'ready', load: async () => {}, me: { user_id: 'u1', is_owner: true, workspaces: [] } as unknown as MyAccess });
useAppStore.setState({ language: 'ar' });
createRoot(document.getElementById('root')!).render(<MemoryRouter><Preview /></MemoryRouter>);
