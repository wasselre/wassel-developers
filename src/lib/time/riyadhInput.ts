/**
 * Times people pick in the sales screens are Riyadh wall-clock time, whatever
 * timezone the browser is in (2026-10-18). A browser `new Date(local)` read
 * the picked time in the computer's timezone, and a UTC `toISOString()` shown
 * in the date picker displayed the UTC wall clock, three hours early.
 */
import { isoToZoned, zonedToIso } from '@/lib/access/zonedTime';
import { appointmentTimeWithOffset } from '@/lib/appointments/appointmentTime';

export const RIYADH_TZ = 'Asia/Riyadh';

/** A time to save, with the Riyadh offset (a time without one is Riyadh time). */
export const withRiyadhOffset = appointmentTimeWithOffset;

const NAIVE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/;

/** A saved time → the `datetime-local` value in Riyadh time ('' when empty or invalid). */
export function riyadhInputValue(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  const naive = NAIVE.exec(value.trim());
  if (naive) return naive[1]!;
  return isoToZoned(value, RIYADH_TZ);
}

/** A `datetime-local` value picked in Riyadh time → ISO instant ('' when empty or invalid). */
export function fromRiyadhInput(local: string): string {
  if (!local) return '';
  return zonedToIso(local.slice(0, 16), RIYADH_TZ) ?? '';
}

/** Now as Riyadh wall clock with its offset, to the second ("2026-10-18T08:40:12+03:00"):
 *  the date picker shows its wall clock as written. */
export function riyadhNowWithOffset(now: number = Date.now()): string {
  return withRiyadhOffset(new Date(Math.floor(now / 1000) * 1000).toISOString()) as string;
}
