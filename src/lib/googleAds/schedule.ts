/**
 * Google's dates for a Search campaign with a total budget (budget period CUSTOM_PERIOD), checked in the form and again
 * by the create route (api/_lib/googleAds/http.ts, from 7 Dec 2026) before anything is sent:
 * - Whole days in the customer's time zone: start 00:00:00, end 23:59:59 (Google refused other times live on
 *   2 Dec 2026). Wassel narrows the chosen times to the whole days inside them, as the server does
 *   (api/_lib/ads/adapters/google.ts `schedule`): a start after midnight moves to the next day, an end before
 *   23:59:59 moves back to the day before.
 * - 4 to 90 whole days. Google's help says "between 3 and 90 days" (https://support.google.com/google-ads/answer/10486938),
 *   but it counts full days of 24 hours: on TEST on 7 Dec 2026 the same campaign was refused with 2 and with 3 whole
 *   days (00:00:00 to 23:59:59 is one second short of 72 hours; v26 names the error only "UNKNOWN") and created with 4.
 *   CampaignError.DURATION_TOO_LONG_FOR_TOTAL_BUDGET past the maximum (90 whole days stay under 90 full days).
 * - No day in the past: DateRangeError.CANNOT_SET_DATE_TO_PAST.
 */
export const GOOGLE_TOTAL_BUDGET_DAYS = Object.freeze({ min: 4, max: 90 });

const DAY_MS = 86_400_000;

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The whole days Google runs for a start and end in "yyyy-MM-dd HH:mm:ss" (Riyadh time); days is 0 when none fit. */
export function googleWholeDays(start: string, end: string): { first: string; last: string; days: number } {
  const [startDay, startClock] = start.split(' ') as [string, string];
  const [endDay, endClock] = end.split(' ') as [string, string];
  const first = startClock === '00:00:00' ? startDay : shiftDay(startDay, 1);
  const last = endClock === '23:59:59' ? endDay : shiftDay(endDay, -1);
  const days = Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY_MS) + 1;
  return { first, last, days: Math.max(0, days) };
}

/** Today's date in Riyadh (UTC+3, no daylight saving), "yyyy-MM-dd". */
export function riyadhToday(now: number = Date.now()): string {
  return new Date(now + 3 * 3_600_000).toISOString().slice(0, 10);
}
