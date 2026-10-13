/**
 * «كل المتابعات» — every follow-up the user can see, past, current and
 * upcoming, searchable by client and filtered by when, status, type, rep,
 * result and date. Pure functions; the list component only renders.
 */
import type { AppRecord } from '@/types';
import { riyadhDay } from '@/lib/alkhoyoolSales/routing';
import { isPhoneQuery, matchesNameOrPhone, normalizeName } from './salesClientFilters';

export type When = 'past' | 'current' | 'upcoming';
export interface FollowupRow {
  id: string; clientId: string | null; clientName: string; phone: string;
  typeKey: string | null; status: string; when: When;
  /** The date the row is about: when it was done for past work, else when it is due. */
  dateISO: string | null; scheduledISO: string | null; doneISO: string | null;
  repId: string | null; result: string | null; notes: string; badge: string | null;
}
export interface FollowupFilters {
  search: string; when: 'all' | When; status: 'all' | 'open' | 'completed' | 'cancelled';
  type: string; rep: string; result: string; from: string; to: string;
}
export const EMPTY_FILTERS: FollowupFilters = { search: '', when: 'all', status: 'all', type: '', rep: '', result: '', from: '', to: '' };

const DONE = new Set(['completed', 'cancelled', 'skipped']);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const idOf = (v: unknown): string | null => str(Array.isArray(v) ? v[0] : v && typeof v === 'object' ? (v as { id?: unknown }).id : v);
const ms = (iso: string | null) => { const t = iso ? Date.parse(iso) : NaN; return Number.isNaN(t) ? null : t; };

export function buildFollowupRows(followups: AppRecord[], clients: ReadonlyMap<string, AppRecord>, now: number): FollowupRow[] {
  const today = riyadhDay(now);
  return followups.map((r) => {
    const d = r.data ?? {};
    const clientId = idOf(d.client_id);
    const client = clientId ? clients.get(clientId)?.data : undefined;
    // Booking an appointment from a task closes the task as cancelled with
    // cancel_reason appointment_booked: it is done, and its result is the booking.
    const booked = d.cancel_reason === 'appointment_booked';
    const status = booked ? 'completed' : str(d.followup_status) ?? 'open';
    const scheduledISO = str(d.scheduled_datetime);
    const doneISO = str(d.actual_datetime) ?? str(d.cancelled_at) ?? (DONE.has(status) ? r.updated_at ?? null : null);
    const scheduledMs = ms(scheduledISO);
    const when: When = DONE.has(status) ? 'past' : scheduledMs != null && riyadhDay(scheduledMs) > today ? 'upcoming' : 'current';
    return {
      id: r.id, clientId,
      clientName: str(client?.client_name) ?? str(d.client_name) ?? '',
      phone: str(client?.phone_number) ?? str(d.client_phone) ?? '',
      typeKey: idOf(d.followup_type), status, when,
      dateISO: when === 'past' ? doneISO ?? scheduledISO : scheduledISO, scheduledISO, doneISO,
      repId: idOf(d.sales_rep), result: str(d.call_result) ?? str(d.outcome) ?? (booked ? 'appointment_booked' : null),
      notes: str(d.outcome_notes) ?? str(d.call_list_note) ?? str(d.notes) ?? '', badge: str(d.call_list_badge),
    };
  });
}

export function filterFollowupRows(rows: FollowupRow[], f: FollowupFilters): FollowupRow[] {
  const q = f.search.trim();
  const out = rows.filter((r) => {
    if (q) {
      // The Clients page rule (any phone format, Arabic digits, folded names); words also search the notes.
      const byNotes = !isPhoneQuery(q) && normalizeName(r.notes).includes(normalizeName(q));
      if (!matchesNameOrPhone(r.clientName, r.phone, q) && !byNotes) return false;
    }
    if (f.when !== 'all' && r.when !== f.when) return false;
    if (f.status === 'open' && DONE.has(r.status)) return false;
    if (f.status === 'completed' && r.status !== 'completed') return false;
    if (f.status === 'cancelled' && r.status !== 'cancelled' && r.status !== 'skipped') return false;
    if (f.type && r.typeKey !== f.type) return false;
    if (f.rep && (f.rep === '-' ? r.repId : r.repId !== f.rep)) return false;
    if (f.result && r.result !== f.result) return false;
    if (f.from || f.to) {
      const t = ms(r.dateISO);
      if (t == null) return false;
      const day = riyadhDay(t);
      if (f.from && day < f.from) return false;
      if (f.to && day > f.to) return false;
    }
    return true;
  });
  // Coming work soonest first; done work most recent first.
  const asc = f.when === 'current' || f.when === 'upcoming';
  return out.sort((a, b) => {
    const x = ms(a.dateISO) ?? 0, y = ms(b.dateISO) ?? 0;
    return asc ? x - y : y - x;
  });
}

export function countByWhen(rows: FollowupRow[]): Record<When, number> {
  const c: Record<When, number> = { past: 0, current: 0, upcoming: 0 };
  for (const r of rows) c[r.when] += 1;
  return c;
}
