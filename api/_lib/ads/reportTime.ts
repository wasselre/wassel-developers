/** Provider DAY reports use account calendar dates, never the server timezone. */
export function reportDay(timestamp: number, timezone: string): string {
  if (!timezone || !Number.isFinite(timestamp)) throw new Error('account_timezone_unavailable');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(timestamp).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export const reportNextDay = (day: string, offset: number) => new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
/** Convert a local calendar midnight to its UTC instant, handling both sides of DST. */
export function reportMidnight(day: string, timezone: string): string {
  if (!timezone || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('account_timezone_unavailable');
  const target = Date.parse(`${day}T00:00:00Z`);
  let instant = target;
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  for (let n = 0; n < 4; n++) {
    const p = Object.fromEntries(format.formatToParts(instant).map(part => [part.type, part.value]));
    const observed = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
    const correction = target - observed;
    if (correction === 0) return new Date(instant).toISOString();
    instant += correction;
  }
  throw new Error('account_timezone_unavailable');
}
