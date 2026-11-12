// AI-21 r1 (BW-2 / UI-1, decision D-r6-1): the post-upload dialog never spins forever, and says
// "review tab" only to people who can open it.
import { describe, expect, it } from 'vitest';
import { bannerKind, enrichmentProgress, notInPlanLine, pollingFinished, POLLS_WITHOUT_ROW } from './enrichmentProgress';
import type { EnrichmentPeek } from './library';

const row = (file_id: string, status: EnrichmentPeek['status']) => ({ file_id, status } as EnrichmentPeek);

describe('the post-upload AI progress', () => {
  it('waits a few polls for a file with no row, then counts it finished', () => {
    const ids = ['a', 'b'];
    const rows = { a: row('a', 'completed') };
    expect(enrichmentProgress(ids, rows, 1)).toMatchObject({ pending: 1, done: 1, unseen: 0 });
    expect(enrichmentProgress(ids, rows, 1).analyzing('b')).toBe(true);
    const later = enrichmentProgress(ids, rows, POLLS_WITHOUT_ROW);
    expect(later).toMatchObject({ pending: 0, done: 2, unseen: 1 });
    expect(later.analyzing('b')).toBe(false);
    expect(pollingFinished(ids, rows, POLLS_WITHOUT_ROW, 40)).toBe(true);
    expect(pollingFinished(ids, rows, 1, 40)).toBe(false);
  });

  it('keeps polling while a job is queued or running, until the limit', () => {
    const ids = ['a'];
    expect(pollingFinished(ids, { a: row('a', 'running') }, 10, 40)).toBe(false);
    expect(pollingFinished(ids, { a: row('a', 'queued') }, 40, 40)).toBe(true);
    expect(enrichmentProgress(ids, { a: row('a', 'queued') }, 10).analyzing('a')).toBe(true);
  });

  it('the banner: quiet line for unseen files, review wording only for reviewers, plan refusal', () => {
    const ids = ['a', 'b'];
    const done = { a: row('a', 'completed'), b: row('b', 'failed') };
    expect(bannerKind(enrichmentProgress(ids, done, 1), 2, true)).toBe('done_review');
    expect(bannerKind(enrichmentProgress(ids, done, 1), 2, false)).toBe('done');
    expect(bannerKind(enrichmentProgress(ids, { a: row('a', 'completed') }, POLLS_WITHOUT_ROW), 2, true)).toBe('quiet');
    expect(bannerKind(enrichmentProgress(ids, {}, 0), 2, true)).toBe('analyzing');
    const outside = { a: row('a', 'not_in_plan'), b: row('b', 'not_in_plan') };
    expect(bannerKind(enrichmentProgress(ids, outside, 1), 2, true)).toBe('not_in_plan');
    expect(enrichmentProgress(ids, outside, 1).analyzing('a')).toBe(false);
  });
});

describe('the post-upload not-in-plan line (AI-21 r2, UI-3)', () => {
  it('names file AI and sends people without ai.manage to an admin', () => {
    expect(notInPlanLine(false, false)).toBe('File AI suggestions: Not in your plan. Ask an admin.');
    expect(notInPlanLine(true, false)).toBe('اقتراحات الذكاء الاصطناعي للملفات: ليست ضمن باقتك. اطلب من أحد المشرفين.');
  });
  it('sends ai.manage holders to Wassel', () => {
    expect(notInPlanLine(false, true)).toBe('File AI suggestions: Not in your plan. Ask Wassel.');
    expect(notInPlanLine(true, true)).toBe('اقتراحات الذكاء الاصطناعي للملفات: ليست ضمن باقتك. تواصل مع وصل.');
  });
});
