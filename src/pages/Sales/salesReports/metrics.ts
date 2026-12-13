import type { AppRecord } from '@/types';
import { computeNoNextAction } from '../lib/queueViews';
import { taskLateAfter } from '@/lib/sales/lateAfter';

export const REPORT_MODELS = ['clients', 'followups', 'appointments', 'visits', 'reservations'] as const;
export type ReportModel = typeof REPORT_MODELS[number];
export type SalesData = Record<ReportModel, AppRecord[]>;
export type Filters = { from: string; to: string; rep: string; source: string; project: string };
export const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');
export const valuesOf = (v: unknown): string[] => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map(String);
const time = (v: unknown) => typeof v === 'string' && v ? Date.parse(v) : NaN;
const terminal = new Set(['مغلق ناجح', 'خاسر', 'غير مؤهل', 'يريد إيجار']);
export const eventRep = (r: AppRecord) => idOf(r.data.sales_rep || r.data.sales_representative);
/** Who a deal's request, confirmation or sale counts for; empty means the deal's employee (as app_private.deal_credit, docs/sales/client-owner-move.md). */
export const dealRep = (r: AppRecord, what: 'request' | 'reservation' | 'sale') => idOf(r.data[`${what}_credit`] || r.data.sales_rep);
export const eventProject = (r: AppRecord) => idOf(r.data.project_id || r.data.main_project_id);
export function riyadhDate(ms: number) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms); }
export function dateInRange(value: unknown, f: Filters) {
  const ms = time(value);
  if (!Number.isFinite(ms)) return !f.from && !f.to;
  const day = riyadhDate(ms);
  return (!f.from || day >= f.from) && (!f.to || day <= f.to);
}
/** The same number of days just before the chosen range; null without both ends. */
export function previousRange(f: Filters): { from: string; to: string } | null {
  const from = Date.parse(`${f.from}T00:00:00Z`), to = Date.parse(`${f.to}T00:00:00Z`), day = 86_400_000;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return null;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(from - (to - from) - day), to: iso(from - day) };
}
export function computeSalesReport(data: SalesData, f: Filters, now = Date.now()) {
  const activeClients = data.clients.filter(r => !r.data.is_retired);
  const byClient = new Map(activeClients.map(r => [r.id, r]));
  const relatedProjectClients = new Set<string>();
  if (f.project) for (const name of REPORT_MODELS) for (const r of data[name]) {
    if (eventProject(r) === f.project) relatedProjectClients.add(name === 'clients' ? r.id : idOf(r.data.client_id));
  }
  const sourceMatches = (r: AppRecord | undefined) => !f.source || (f.source === '__unknown' ? !valuesOf(r?.data.client_sources).length : valuesOf(r?.data.client_sources).includes(f.source));
  const repMatches = (rep: string) => !f.rep || (f.rep === '__unknown' ? !rep : rep === f.rep);
  const clients = activeClients.filter(r => sourceMatches(r) && repMatches(idOf(r.data.client_owner)) && (!f.project || relatedProjectClients.has(r.id)));
  const events = (name: Exclude<ReportModel, 'clients'>, rep = eventRep) => data[name].filter(r => {
    const linked = byClient.get(idOf(r.data.client_id));
    if (idOf(r.data.client_id) && !linked) return false;
    return sourceMatches(linked) && repMatches(rep(r)) && (!f.project || eventProject(r) === f.project);
  });
  const followups = events('followups');
  const appointments = events('appointments');
  const visits = events('visits').filter(r => dateInRange(r.data.scheduled_datetime, f));
  // Each of the three counts for its own person (a client may have moved in between).
  const reservations = events('reservations', r => dealRep(r, 'request')), confirmations = events('reservations', r => dealRep(r, 'reservation')), sales = events('reservations', r => dealRep(r, 'sale'));
  const periodAppointments = appointments.filter(r => dateInRange(r.data.appointment_date, f));
  const open = followups.filter(r => !['completed', 'cancelled', 'skipped'].includes(String(r.data.followup_status)));
  // Late = past the end of the assignee's shift covering the due time (owner, 2026-10-20);
  // the due time itself when the server has not answered for this task.
  const lateNow = (r: AppRecord) => {
    const due = time(r.data.scheduled_datetime);
    if (!Number.isFinite(due) || due >= now) return false;
    const lateAt = taskLateAfter(r.id);
    return lateAt == null || now >= lateAt;
  };
  const overdue = open.filter(r => r.data.whatsapp_state !== 'message_sent_waiting_response' && lateNow(r));
  const overdueClientIds = new Set(data.followups.filter(r => !['completed', 'cancelled', 'skipped'].includes(String(r.data.followup_status)) && r.data.whatsapp_state !== 'message_sent_waiting_response' && lateNow(r)).map(r => idOf(r.data.client_id)));
  const overdueClients = clients.filter(c => overdueClientIds.has(c.id));
  // Next-action health uses ALL linked work, not the selected event period or
  // current task assignee. A valid task owned by another rep is still an action.
  const noActionIds = new Set(computeNoNextAction(clients, data.followups, data.appointments, riyadhDate(now)).map(r => r.clientId));
  const noAction = clients.filter(c => noActionIds.has(c.id));
  // A corrected outcome is one piece of work: the first one counts (docs/correct-outcome.md).
  const completed = followups.filter(r => r.data.followup_status === 'completed' && r.data.correction_kind !== 'mistake' && dateInRange(r.data.actual_datetime, f));
  const measured = completed.filter(r => Number.isFinite(time(r.data.actual_datetime)) && Number.isFinite(time(r.data.scheduled_datetime)));
  const onTime = measured.filter(r => time(r.data.actual_datetime) <= time(r.data.scheduled_datetime));
  const reservationPeriod = reservations.filter(r => dateInRange(r.data.reservation_date, f));
  const confirmed = confirmations.filter(r => r.data.reservation_status === 'confirmed' && (!r.data.expires_at || time(r.data.expires_at) > now) && dateInRange(r.data.confirmed_at, f));
  const expired = reservations.filter(r => r.data.reservation_status === 'expired' || (r.data.reservation_status === 'confirmed' && Number.isFinite(time(r.data.expires_at)) && time(r.data.expires_at) <= now)).filter(r => dateInRange(r.data.expires_at, f));
  const sold = sales.filter(r => r.data.reservation_status === 'sold' && Number.isFinite(time(r.data.sold_at)) && dateInRange(r.data.sold_at, f));
  const pricedSold = sold.filter(r => r.data.agreed_price !== '' && r.data.agreed_price != null && Number.isFinite(Number(r.data.agreed_price)) && Number(r.data.agreed_price) > 0);
  const groups = (rows: AppRecord[], field: string) => {
    const map = new Map<string, AppRecord[]>();
    for (const r of rows) { const key = idOf(r.data[field]) || '__unknown'; const group = map.get(key); if (group) group.push(r); else map.set(key, [r]); }
    return [...map].map(([key, rows]) => ({ key, rows })).sort((a, b) => b.rows.length - a.rows.length);
  };
  // A loss counts on the day the client was lost (lost_at, kept by the database from the follow-up that recorded the
  // reason). One client counts once, under the reason they hold now; a client who came back is no longer lost.
  const lost = clients.filter(c => c.data.client_stage === 'خاسر');
  const before = previousRange(f);
  const lostBefore = before ? groups(lost.filter(c => dateInRange(c.data.lost_at, { ...f, ...before })), 'lost_reason') : null;
  const lostNow = groups(lost.filter(c => dateInRange(c.data.lost_at, f)), 'lost_reason');
  const lostReasons = [...lostNow, ...(lostBefore ?? []).filter(b => !lostNow.some(g => g.key === b.key)).map(b => ({ key: b.key, rows: [] as AppRecord[] }))]
    .map(g => ({ ...g, previous: lostBefore ? lostBefore.find(b => b.key === g.key)?.rows ?? [] : null }));
  const repIds = new Set([...clients.map(c => idOf(c.data.client_owner)), ...visits.map(eventRep), ...confirmed.map(r => dealRep(r, 'reservation')), ...sold.map(r => dealRep(r, 'sale')), ...measured.map(eventRep)]);
  const reps = [...repIds].map(id => ({ id, clients: clients.filter(c => idOf(c.data.client_owner) === id), visits: visits.filter(r => eventRep(r) === id), confirmed: confirmed.filter(r => dealRep(r, 'reservation') === id), sold: sold.filter(r => dealRep(r, 'sale') === id), measured: measured.filter(r => eventRep(r) === id), onTime: onTime.filter(r => eventRep(r) === id) })).sort((a, b) => b.clients.length - a.clients.length);
  return { clients, active: clients.filter(c => !terminal.has(String(c.data.client_stage))), unassigned: clients.filter(c => !idOf(c.data.client_owner)), overdueClients, noAction, overdue, open, completed, measured, onTime, appointments: periodAppointments, visits, confirmed, expired, sold, pricedSold, soldValue: pricedSold.reduce((sum, r) => sum + Number(r.data.agreed_price), 0), drafts: reservationPeriod.filter(r => r.data.reservation_status === 'draft'), cancelled: reservationPeriod.filter(r => r.data.reservation_status === 'cancelled'), stages: groups(clients, 'client_stage'), visitResults: groups(visits, 'visit_result'), appointmentResults: groups(periodAppointments, 'appointment_status'), lostReasons, lostPeriod: before, lostUndated: lost.filter(c => !Number.isFinite(time(c.data.lost_at))), unqualifiedReasons: groups(clients.filter(c => c.data.client_stage === 'غير مؤهل'), 'client_status'), searching: clients.filter(c => c.data.client_stage === 'طلب غير مجاب'), reps,
    missingDates: { visits: events('visits').filter(r => !Number.isFinite(time(r.data.scheduled_datetime))).length, appointments: appointments.filter(r => !Number.isFinite(time(r.data.appointment_date))).length, completions: followups.filter(r => r.data.followup_status === 'completed' && !Number.isFinite(time(r.data.actual_datetime))).length } };
}
