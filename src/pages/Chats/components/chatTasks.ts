import type { AppRecord } from '@/types';

/**
 * The client's open follow-ups as the conversation reads them: the task bar's own task, the others most overdue
 * first (BW-W3A-9), and which task an appointment booked from the chat belongs to (BW-FCL-2).
 */

/** First id from a scalar or array id field. */
function firstId(v: unknown): string | null {
  if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0] : null;
  return typeof v === 'string' && v ? v : null;
}

/** A task's due moment in ms; a task without one sorts last. */
export function dueTime(task: AppRecord): number {
  const v = (task.data as Record<string, unknown>).scheduled_datetime;
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : Infinity;
}

/** Open or in progress (a task without a status is open). */
export function isOpenTask(task: AppRecord): boolean {
  const d = task.data as Record<string, unknown>;
  const st = (typeof d.followup_status === 'string' && d.followup_status) ? d.followup_status : 'open';
  return st === 'open' || st === 'in_progress';
}

/** The client's open tasks other than `exceptId`, most overdue first. */
export function otherOpenTasks(rows: readonly AppRecord[], clientId: string | null, exceptId: string | null): AppRecord[] {
  if (!clientId || !exceptId) return [];
  return rows
    .filter((r) => r.id !== exceptId && firstId((r.data as Record<string, unknown>).client_id) === clientId && isOpenTask(r))
    .sort((a, b) => dueTime(a) - dueTime(b));
}

/**
 * The follow-up an appointment booked from the chat is linked to (source_followup_id). Booking from the outcome of a
 * task chosen in the open tasks' list belongs to that task, so the server completes the task the person recorded;
 * any other booking keeps the conversation's WhatsApp task, as before.
 */
export function appointmentFollowupId(bookingTaskId: string | null, activeWaFollowupId: string | null): string | null {
  return bookingTaskId ?? activeWaFollowupId ?? null;
}
