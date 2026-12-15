/**
 * The arithmetic of the plans' timeline and of a month's weeks. Dates are plain YYYY-MM-DD days (Riyadh); nothing here
 * reads the clock except `todayRiyadh`.
 */
import type { PlanKind, PlanSummary } from './api';

const DAY = 86_400_000;
const toTime = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / DAY);
export function addDays(day: string, n: number): string {
  return new Date(toTime(day) + n * DAY).toISOString().slice(0, 10);
}
export function monthStart(day: string): string { return `${day.slice(0, 7)}-01`; }
export function monthEnd(day: string): string {
  const d = new Date(toTime(monthStart(day)));
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}
export function addMonths(day: string, n: number): string {
  const d = new Date(toTime(monthStart(day)));
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10);
}
export function todayRiyadh(now = new Date()): string {
  return new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
}

/** The months a period covers, each with its first day and its share of the period's width. */
export function monthsOf(from: string, to: string): { start: string; days: number; offset: number }[] {
  const total = daysBetween(from, to) + 1;
  const out: { start: string; days: number; offset: number }[] = [];
  for (let m = monthStart(from); m <= to; m = addMonths(m, 1)) {
    const a = m < from ? from : m;
    const b = monthEnd(m) > to ? to : monthEnd(m);
    out.push({ start: m, days: daysBetween(a, b) + 1, offset: daysBetween(from, a) / total });
  }
  return out;
}

/** Where a plan sits on a period, as fractions of its width; cut at either end, and null when it is outside. */
export function barOf(plan: { starts_on: string; ends_on: string }, from: string, to: string): { start: number; size: number; cutStart: boolean; cutEnd: boolean } | null {
  if (plan.ends_on < from || plan.starts_on > to) return null;
  const total = daysBetween(from, to) + 1;
  const a = plan.starts_on < from ? from : plan.starts_on;
  const b = plan.ends_on > to ? to : plan.ends_on;
  return { start: daysBetween(from, a) / total, size: (daysBetween(a, b) + 1) / total, cutStart: plan.starts_on < from, cutEnd: plan.ends_on > to };
}

export const KIND_ORDER: PlanKind[] = ['annual', 'launch', 'seasonal', 'monthly'];

/** Plans in rows: each kind in order, and inside a kind as few rows as possible so no two bars overlap. */
export function lanes(plans: PlanSummary[]): { kind: PlanKind; rows: PlanSummary[][] }[] {
  return KIND_ORDER.map((kind) => {
    const rows: PlanSummary[][] = [];
    for (const p of plans.filter((x) => x.kind === kind).sort((a, b) => a.starts_on.localeCompare(b.starts_on))) {
      const row = rows.find((r) => r[r.length - 1]!.ends_on < p.starts_on);
      if (row) row.push(p); else rows.push([p]);
    }
    return { kind, rows };
  }).filter((x) => x.rows.length > 0);
}

/** A month's weeks, Sunday first (B6.5): each a list of seven days, null outside the month. */
export function monthWeeks(month: string): (string | null)[][] {
  const first = monthStart(month), last = monthEnd(month);
  const lead = new Date(toTime(first)).getUTCDay();
  const days: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  while (days.length % 7) days.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

/** Whether a plan is running on a day. */
export const runningOn = (p: { starts_on: string; ends_on: string }, day: string) => p.starts_on <= day && day <= p.ends_on;

/** The money that counts for a set of plans: a plan under an annual plan in the set is already in its budget. */
export function plannedBudget(plans: PlanSummary[]): number | null {
  const ids = new Set(plans.map((p) => p.id));
  const top = plans.filter((p) => p.budget != null && !(p.parent_id && ids.has(p.parent_id)));
  return top.length ? top.reduce((t, p) => t + Number(p.budget), 0) : null;
}

/** The stage a launch is in today: the running one, else the next, else the last. */
export function currentStage<S extends { starts_on: string; ends_on: string }>(stages: S[], today: string): S | undefined {
  return stages.find((s) => runningOn(s, today)) ?? stages.find((s) => s.starts_on > today) ?? stages[stages.length - 1];
}
