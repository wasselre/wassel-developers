/**
 * What the post-upload dialog says about file AI (AI-21 r1, decision D-r6-1). The peek answers
 * only for files the person may view and either uploaded or reviews, so a file can come back
 * with no row at all: after a few polls that file counts as finished, and the dialog shows a
 * quiet line instead of a spinner that never ends.
 */
import { featurePlanText } from '@/lib/aiUsage/client';
import type { EnrichmentPeek } from './library';

/** Polls without a row before a file counts as finished. */
export const POLLS_WITHOUT_ROW = 3;

const FINISHED = new Set<EnrichmentPeek['status']>(['completed', 'failed', 'none', 'not_in_plan']);

export interface EnrichmentProgress {
  done: number;
  pending: number;
  /** Files the peek never answered for (another person's upload, an older database). */
  unseen: number;
  /** Files the plan does not read. */
  notInPlan: number;
  /** The per-file spinner. */
  analyzing: (fileId: string) => boolean;
}

export function enrichmentProgress(fileIds: readonly string[], rows: Readonly<Record<string, EnrichmentPeek>>, polls: number): EnrichmentProgress {
  const given = polls >= POLLS_WITHOUT_ROW;
  const analyzing = (id: string) => {
    const r = rows[id];
    if (!r) return !given;
    return !FINISHED.has(r.status);
  };
  let pending = 0, unseen = 0, notInPlan = 0;
  for (const id of fileIds) {
    if (analyzing(id)) pending++;
    else if (!rows[id]) unseen++;
    else if (rows[id]!.status === 'not_in_plan') notInPlan++;
  }
  return { done: fileIds.length - pending, pending, unseen, notInPlan, analyzing };
}

/** Whether polling may stop: every file finished, or the poll limit was reached. */
export function pollingFinished(fileIds: readonly string[], rows: Readonly<Record<string, EnrichmentPeek>>, polls: number, maxPolls: number): boolean {
  return polls >= maxPolls || enrichmentProgress(fileIds, rows, polls).pending === 0;
}

export type BannerKind = 'analyzing' | 'not_in_plan' | 'quiet' | 'done_review' | 'done';

/**
 * The one line above the form. "Review tab" wording only for people who can open that tab;
 * a file the peek never answered for gets the quiet line.
 */
export function bannerKind(p: EnrichmentProgress, total: number, canOpenReview: boolean): BannerKind {
  if (p.pending > 0) return 'analyzing';
  if (p.notInPlan === total) return 'not_in_plan';
  if (p.unseen > 0) return 'quiet';
  return canOpenReview ? 'done_review' : 'done';
}

/**
 * The post-upload line when the plan has no file AI (AI-21 r2, UI-3): it names what is missing,
 * then who can help, with the designer card's wording. Only ai.manage holders are sent to Wassel.
 */
export function notInPlanLine(isAr: boolean, canManageAi: boolean): string {
  const subject = isAr ? 'اقتراحات الذكاء الاصطناعي للملفات:' : 'File AI suggestions:';
  return `${subject} ${featurePlanText(false, isAr, canManageAi)}`;
}
