/**
 * When an open sales task becomes late (owner, 2026-10-20): at the end of the
 * assignee's shift that covers its due time, not at the due time itself. The
 * database works it out (`alk_task_late_after`, migration
 * 20261020130000_alkhoyool_shift_late_tasks.sql), so the app and the home
 * page count the same tasks.
 *
 * The moments are kept in memory and refreshed in the background at most once
 * a minute, when a screen asks. Screens re-read them on their own clock tick.
 * A task the server has not answered for yet (just created, or the call
 * failed) keeps the old day rule: late once its day has passed.
 */
import { supabase } from '@/lib/supabase';

const REFRESH_MS = 60_000;

let lateAfter = new Map<string, number>();
let fetchedAt = 0;
let inFlight: Promise<void> | null = null;

function refresh(): void {
  if (inFlight || !supabase || Date.now() - fetchedAt < REFRESH_MS) return;
  fetchedAt = Date.now();
  inFlight = (async () => {
    try {
      const { data, error } = await supabase.rpc('alk_task_late_after', {});
      if (error || !data || typeof data !== 'object') return;
      const next = new Map<string, number>();
      for (const [id, at] of Object.entries(data as Record<string, unknown>)) {
        const ms = typeof at === 'string' ? Date.parse(at) : NaN;
        if (Number.isFinite(ms)) next.set(id, ms);
      }
      lateAfter = next;
    } catch {
      // Keep the previous answer; the day rule covers anything unknown.
    } finally {
      inFlight = null;
    }
  })();
}

/** The moment this open task becomes late, or null when not known yet. */
export function taskLateAfter(taskId: string | null | undefined): number | null {
  refresh();
  if (!taskId) return null;
  return lateAfter.get(taskId) ?? null;
}

/** Tests only: set the known moments directly. */
export function setTaskLateAfterForTests(entries: Record<string, string>): void {
  lateAfter = new Map(Object.entries(entries).map(([id, at]) => [id, Date.parse(at)]));
  fetchedAt = Date.now();
}
