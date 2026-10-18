/**
 * Appointment times are saved with the Riyadh offset, "2026-10-15T19:00:00+03:00".
 * The date picker gives a wall-clock time without one ("2026-10-15T19:00"),
 * which the browser shows as Riyadh time but the database read as UTC, so the
 * engine put the appointment three hours later (2026-10-18). The wall clock
 * stays first in the text, so the picker and date slices read it as before.
 */
import { RIYADH_TZ_OFFSET_HOURS } from '@/lib/dateFormat';

const OFFSET = `+${String(RIYADH_TZ_OFFSET_HOURS).padStart(2, '0')}:00`;
const NAIVE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?$/;
const WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/** The appointment time to save: a time without an offset is Riyadh time; a
 *  time with one is the same moment in Riyadh time. Anything else (empty, a
 *  date only, not a time) is returned unchanged for the form to reject. */
export function appointmentTimeWithOffset(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const v = value.trim();
  const naive = NAIVE.exec(v);
  if (naive) return `${naive[1]}T${naive[2]}:${naive[3]}:${naive[4] ?? '00'}${naive[5] ?? ''}${OFFSET}`;
  if (!WITH_OFFSET.test(v)) return value;
  const ms = Date.parse(v);
  if (Number.isNaN(ms)) return value;
  const wall = new Date(ms + RIYADH_TZ_OFFSET_HOURS * 3600_000).toISOString();
  const fraction = wall.slice(19, 23) === '.000' ? '' : wall.slice(19, 23);
  return `${wall.slice(0, 19)}${fraction}${OFFSET}`;
}
