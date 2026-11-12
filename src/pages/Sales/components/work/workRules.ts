/**
 * My Work's pure pieces: how a lane is grouped (L6.1), when a date is written in full (B6.3) and how a phone number
 * reads (B6.7). No React and no store, so they are tested on their own.
 */
import { formatFull, RIYADH_TIME_ZONE } from '@/components/ui/standard/dates';
import { latinDigits } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { isWaitingForCustomer, priorityTier, type FollowupTask } from '../../lib/myWork';

export type WorkLane = 'calls' | 'whatsapp' | 'appointments' | 'all';
export const WORK_LANES: WorkLane[] = ['calls', 'whatsapp', 'appointments', 'all'];

export type WorkGroup = 'now' | 'late' | 'today' | 'waiting';
export const WORK_GROUPS: WorkGroup[] = ['now', 'late', 'today', 'waiting'];

/**
 * L6.1 with the owner's priority order kept (lib/myWork.ts byPriority): a lane is already sorted hot leads and the
 * client's turn first (tier 1–2, «الآن»), then overdue (tier 3, «متأخرة»), then today's and undated work (tier 4–5,
 * «اليوم»); WhatsApp messages parked with the client come last («بانتظار رد العميل»), as the old lane appended them.
 */
export function workGroupOf(task: FollowupTask, now: number): WorkGroup {
  if (isWaitingForCustomer(task)) return 'waiting';
  const tier = priorityTier(task, now);
  if (tier <= 2) return 'now';
  return tier === 3 ? 'late' : 'today';
}

/** Splits an ordered list into its groups, keeping the order inside each group. */
export function groupWork(tasks: FollowupTask[], now: number): Array<{ group: WorkGroup; tasks: FollowupTask[] }> {
  const byGroup = new Map<WorkGroup, FollowupTask[]>(WORK_GROUPS.map((group) => [group, []]));
  for (const task of tasks) byGroup.get(workGroupOf(task, now))!.push(task);
  return WORK_GROUPS.map((group) => ({ group, tasks: byGroup.get(group)! })).filter((entry) => entry.tasks.length > 0);
}

/** How many tasks in a list are late (the red line under a counter, P11.2). */
export function lateCount(tasks: FollowupTask[]): number {
  return tasks.filter((task) => task.bucket === 'late').length;
}

/**
 * "الاثنين 16 نوفمبر · 4:30 م" (B6.3). In another time zone than Riyadh the time is written in that zone with Latin
 * digits; an empty or broken value gives null.
 */
export function fullWhen(iso: string | null | undefined, now: number, language: StandardLanguage, timeZone = RIYADH_TIME_ZONE): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return null;
  if (timeZone === RIYADH_TIME_ZONE) return formatFull(at, new Date(now), language);
  try {
    return latinDigits(new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', {
      timeZone, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
    }).format(at));
  } catch {
    return formatFull(at, new Date(now), language);
  }
}
