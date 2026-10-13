/**
 * Booking an appointment: picking a day without choosing a time gave midnight
 * (the date picker fills 00:00). The visit time then defaults to 7:00 PM
 * (owner, 2026-10-13); the person can still change it.
 */
export const DEFAULT_VISIT_TIME = '19:00';

/** The appointment date after a change: a first pick at 00:00 becomes 7:00 PM. */
export function withDefaultVisitTime(previous: unknown, next: unknown): unknown {
  const hadValue = typeof previous === 'string' && previous.trim() !== '';
  if (hadValue || typeof next !== 'string') return next;
  const m = /^(\d{4}-\d{2}-\d{2})T00:00(?::00)?$/.exec(next);
  return m ? `${m[1]}T${DEFAULT_VISIT_TIME}` : next;
}
