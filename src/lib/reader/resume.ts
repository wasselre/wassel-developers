/**
 * Which files of a kept reading continue, and when (owner, 17 Nov): a file a refresh cut off continues at once;
 * a file the hourly limit left with pages pending continues by itself at the server's retry time; a file left
 * partly read or failed for any other reason (switch off, access, plan, a reading from before this change)
 * waits for the person's «Continue», so nothing retries on its own without a known time.
 */
import type { ReaderFileState, ReaderRow } from './rows';

export interface ResumePlan { now: string[]; later: { name: string; at: number }[]; manual: string[] }

/** A little after the limit lifts, so the first step is not refused again by a clock a few seconds apart. */
export const RETRY_MARGIN_MS = 5_000;

export function resumePlan(files: ReaderFileState[], nowMs: number): ResumePlan {
  const plan: ResumePlan = { now: [], later: [], manual: [] };
  for (const f of files) {
    if (f.kind === 'unread') continue;
    if (f.status === 'reading' || f.status === 'waiting' || f.status === 'stopped') { plan.now.push(f.name); continue; }
    if (f.status !== 'partial' && f.status !== 'failed') continue;
    const at = f.pending && f.retryAt ? Date.parse(f.retryAt) : NaN;
    if (!Number.isNaN(at)) {
      if (at + RETRY_MARGIN_MS <= nowMs) plan.now.push(f.name);
      else plan.later.push({ name: f.name, at: at + RETRY_MARGIN_MS });
    } else if (!f.saved) plan.manual.push(f.name);
  }
  return plan;
}

/** The file names a review row was read from. */
export const rowFiles = (row: ReaderRow): string[] =>
  Object.values(row.sources).map((s) => s?.fileName).filter((n): n is string => !!n);

/** Rows read again keep the person's corrections and include choice for the same unit. */
export function keepReview(previous: ReaderRow[], next: ReaderRow[]): ReaderRow[] {
  const byKey = new Map(previous.map((r) => [r.key, r]));
  return next.map((r) => {
    const old = byKey.get(r.key);
    return old ? { ...r, edits: old.edits, include: old.include } : r;
  });
}
