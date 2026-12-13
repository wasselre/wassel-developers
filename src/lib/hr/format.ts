/**
 * How HR shows dates, days, hours and balances. The database does the arithmetic (days a leave
 * counts, the balance, the sick tiers, what a pack carries); this file only words what it sent,
 * in one place, so every screen says a balance or a pay split the same way. Dates are Riyadh's.
 */
import { money } from '@/components/ui/standard/format';
import { PAY, word } from './labels';
import type { Balance } from './api';

/** Today in Riyadh as YYYY-MM-DD, whatever the device's zone. */
export function riyadhToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** This month in Riyadh as YYYY-MM. */
export function riyadhMonth(now: Date = new Date()): string {
  return riyadhToday(now).slice(0, 7);
}

/** A day (YYYY-MM-DD) n days later. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** A calendar day as people read it; a stored day has no time zone, so it is never shifted. */
export function dayText(day: string | null | undefined, isAr: boolean): string {
  if (!day) return '—';
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, d)));
}

/** A moment, in Riyadh time. */
export function momentText(at: string | null | undefined, isAr: boolean): string {
  if (!at) return '—';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(d);
}

/** A month (YYYY-MM) by name. */
export function monthText(period: string, isAr: boolean): string {
  const [y, m] = period.split('-').map(Number);
  if (!y || !m) return period;
  return new Intl.DateTimeFormat(isAr ? 'ar-SA-u-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function rangeText(from: string, to: string, isAr: boolean): string {
  return from === to ? dayText(from, isAr) : `${dayText(from, isAr)} – ${dayText(to, isAr)}`;
}

export function numberText(n: number | string | null | undefined, isAr: boolean): string {
  if (n === null || n === undefined || n === '') return '—';
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return String(n);
  return new Intl.NumberFormat(isAr ? 'ar-SA' : 'en-GB', { maximumFractionDigits: 2 }).format(v);
}

export function daysText(n: number | string | null | undefined, isAr: boolean): string {
  const v = Number(n ?? 0);
  if (isAr) return v === 1 ? 'يوم واحد' : v === 2 ? 'يومان' : `${numberText(v, true)} ${v >= 3 && v <= 10 ? 'أيام' : 'يوماً'}`;
  return `${numberText(v, false)} ${Math.abs(v) === 1 ? 'day' : 'days'}`;
}

export function monthsText(n: number | string | null | undefined, isAr: boolean): string {
  const v = Number(n ?? 0);
  if (isAr) return v === 1 ? 'شهر واحد' : v === 2 ? 'شهران' : `${numberText(v, true)} ${v >= 3 && v <= 10 ? 'أشهر' : 'شهراً'}`;
  return `${numberText(v, false)} ${Math.abs(v) === 1 ? 'month' : 'months'}`;
}

/** An amount in riyals, grouped as people read it: «18,000.00 ر.س» / "18,000.00 SAR" (B6.2). */
export function moneyText(n: number | string | null | undefined, isAr: boolean): string {
  if (n === null || n === undefined || n === '') return '—';
  const v = Number(n);
  return Number.isFinite(v) ? money(v, isAr ? 'ar' : 'en') : String(n);
}

/** Minutes as hours and minutes: 450 → 7:30. */
export function minutesText(m: number | string | null | undefined, isAr: boolean): string {
  const v = Math.max(0, Math.round(Number(m ?? 0)));
  const h = Math.floor(v / 60);
  const rest = String(v % 60).padStart(2, '0');
  return isAr ? `${numberText(h, true)}:${rest.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)] ?? d)} ساعة` : `${h}:${rest} h`;
}

/** Hours typed as "7:30", "7.5" or "7" into minutes; null when it is not a time. */
export function parseHours(text: string): number | null {
  const t = text.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(',', '.');
  const hm = /^(\d{1,2}):([0-5]\d)$/.exec(t);
  if (hm) { const v = Number(hm[1]) * 60 + Number(hm[2]); return v <= 1440 ? v : null; }
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const v = Math.round(Number(t) * 60);
  return v <= 1440 ? v : null;
}

/** The annual balance as one line: «20 days left of 21 (1 waiting)». */
export function balanceText(b: Balance | null | undefined, isAr: boolean): string {
  if (!b) return '—';
  const left = Number(b.available);
  const of = Number(b.entitlement) + Number(b.adjustments);
  const pending = Number(b.pending);
  const head = isAr ? `متبقٍ ${daysText(left, true)} من ${numberText(of, true)}` : `${daysText(left, false)} left of ${numberText(of, false)}`;
  if (!pending) return head;
  return isAr ? `${head} (${daysText(pending, true)} بانتظار الاعتماد)` : `${head} (${daysText(pending, false)} waiting)`;
}

/** How a leave is paid, part by part: «10 days full pay · 10 days three-quarter pay». */
export function paySplitText(split: Record<string, unknown> | null | undefined, isAr: boolean): string {
  if (!split) return '—';
  const parts = (['full', 'three_quarters', 'none', 'conditional'] as const)
    .filter((k) => Number(split[k] ?? 0) > 0)
    .map((k) => `${daysText(Number(split[k]), isAr)} ${word(PAY, k, isAr)}`);
  return parts.length ? parts.join(' · ') : '—';
}

/** The pay-input month before this one, the usual month to freeze. */
export function previousMonth(period: string): string {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 2, 1));
  return d.toISOString().slice(0, 7);
}
