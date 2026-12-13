/**
 * The steady order of the board's lists: most urgent first, then the oldest, then the item's own id, so two equal items
 * never change places after «عرض المزيد», an action or a refresh.
 */
import type { BoardAlarm, OverdueRow } from './client';
import { URGENCIES } from './labels';

const rank = (urgency: string) => { const at = URGENCIES.indexOf(urgency as BoardAlarm['urgency']); return at < 0 ? URGENCIES.length : at; };
const time = (iso: string | null | undefined) => { const at = iso ? Date.parse(iso) : NaN; return Number.isNaN(at) ? Infinity : at; };
const byTime = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
const byId = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);

export const sortAlarms = (alarms: readonly BoardAlarm[]): BoardAlarm[] => [...alarms].sort((a, b) => rank(a.urgency) - rank(b.urgency)
  || Number(b.is_deal) - Number(a.is_deal) || byTime(time(a.occurred_at ?? a.opened_at), time(b.occurred_at ?? b.opened_at)) || byId(a.id, b.id));
export const sortOverdue = (rows: readonly OverdueRow[]): OverdueRow[] => [...rows].sort((a, b) => byTime(time(a.due_at), time(b.due_at)) || byId(a.task_id, b.task_id));
