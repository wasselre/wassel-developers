/**
 * Wall-clock time in a workspace timezone (not the browser's), for coverage
 * settings: absences are entered as local date-times of the workspace.
 */

/** Offset of `tz` from UTC at instant `ms`, in milliseconds. */
export function tzOffsetMs(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(ms / 1000) * 1000;
}

/** "2026-10-13T08:00" in `tz` → ISO instant. Returns null for invalid input. */
export function zonedToIso(local: string, tz: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const guess = Date.parse(local + ':00Z');
  if (Number.isNaN(guess)) return null;
  let ms = guess - tzOffsetMs(guess, tz);
  ms = guess - tzOffsetMs(ms, tz); // second pass settles DST edges
  return new Date(ms).toISOString();
}

/** ISO instant → "YYYY-MM-DDTHH:mm" wall clock in `tz` (for datetime-local inputs). */
export function isoToZoned(iso: string, tz: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms + tzOffsetMs(ms, tz)).toISOString().slice(0, 16);
}

/** "HH:mm:ss" from the database → "HH:mm"; 24:00 is shown as 00:00 (midnight end). */
export const timeIn = (t: string | null | undefined) => (!t ? '' : t.startsWith('24:') ? '00:00' : t.slice(0, 5));
/** An end time of 00:00 means midnight at the end of the day. */
export const endTimeOut = (t: string) => (t === '00:00' ? '24:00' : t);
