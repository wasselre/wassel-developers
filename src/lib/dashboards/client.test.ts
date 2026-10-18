import { describe, expect, it } from 'vitest';
import { STALE, cardRequest, fewAtATime, periodRange, type CardSpec } from './client';
import { BREAKDOWNS_FOR, VIEWS_FOR, groupMembersLabel, outcomeLabel, resultLabel, rowLabel } from './labels';
import { STANDARD_DASHBOARDS, copyCards } from './templates';

const now = new Date('2026-10-15T12:00:00Z');
const card: CardSpec = { id: 'c', title: 't', group: { kind: 'new_arrivals', channel: 'any' }, period: { preset: '7d' }, measure: 'tasks', breakdown: 'status', view: 'bars' };

describe('dashboard cards', () => {
  it('counts up to three cards at once and skips a waiting card no longer on screen', async () => {
    const log: string[] = [];
    let now = 0, peak = 0;
    const job = (name: string, ms: number) => async () => {
      log.push(`start ${name}`); peak = Math.max(peak, ++now);
      await new Promise((r) => setTimeout(r, ms));
      now--; log.push(`end ${name}`); return name;
    };
    const gone = { cancelled: false };
    const a = fewAtATime(job('a', 5)), b = fewAtATime(job('b', 30)), c = fewAtATime(job('c', 30));
    const d = fewAtATime(job('d', 5), gone), e = fewAtATime(job('e', 5));
    const f = fewAtATime(() => Promise.reject(new Error('boom')));
    gone.cancelled = true;
    await expect(a).resolves.toBe('a');
    await expect(d).rejects.toThrow(STALE);
    await expect(f).rejects.toThrow('boom');
    await expect(Promise.all([b, c, e])).resolves.toEqual(['b', 'c', 'e']);
    expect(peak).toBe(3);
    expect(log.slice(0, 5)).toEqual(['start a', 'start b', 'start c', 'end a', 'start e']);
    await expect(fewAtATime(async () => 'next')).resolves.toBe('next'); // a failed card frees its place
  });
  it('turns a period preset into dates', () => {
    expect(periodRange({ preset: '7d' }, now)).toEqual({ from: '2026-10-08T12:00:00.000Z', to: '2026-10-15T12:00:00.000Z' });
    expect(periodRange({ preset: 'custom', from: '2026-10-01T00:00:00+03:00' }, now).from).toBe('2026-10-01T00:00:00+03:00');
  });
  it('sends only what the database reads', () => {
    expect(cardRequest(card, now)).toEqual({ group: card.group, filters: {}, period: periodRange(card.period, now), measure: 'tasks', breakdown: 'status' });
  });
  it('names rows in the reader’s language', () => {
    expect(rowLabel(card, 'overdue', null, true)).toBe('متأخرة');
    expect(resultLabel('no_answer', false)).toBe('No Answer');
    expect(rowLabel({ measure: 'funnel', breakdown: 'none' }, '5_booked', null, false)).toBe('Booked');
    expect(rowLabel({ measure: 'journey', breakdown: 'none' }, 'none|none', null, false)).toBe('No task');
    expect(rowLabel({ measure: 'tasks', breakdown: 'person' }, 'u1', 'أحمد', true)).toBe('أحمد');
  });
  it('names the funnel’s first step after the group, not “in the group”', () => {
    expect(groupMembersLabel({ kind: 'all', active: true }, true)).toBe('العملاء النشطون في الفترة');
    expect(groupMembersLabel({ kind: 'broadcasts', in_period: true }, true)).toBe('عملاء البث في الفترة');
    expect(groupMembersLabel({ kind: 'campaigns', campaigns: ['x'] }, false)).toBe('Campaign clients');
  });
  it('names a report’s lines: buttons, tasks and how they ended', () => {
    const report = { measure: 'report', breakdown: 'none' } as const;
    expect(rowLabel(report, 'tap:visit_request', null, true)).toBe('حجز موعد زيارة');
    expect(rowLabel(report, 'tapped_no_task', null, false)).toBe('Tapped, but no task');
    expect(rowLabel(report, 'out:overdue', null, true)).toBe('متأخرة');
    expect(outcomeLabel('done:no_answer', false)).toBe('Done · No Answer');
  });
  it('every standard card uses a breakdown and view its measure allows, with ids that never change', () => {
    const ids = STANDARD_DASHBOARDS.flatMap((d) => [d.id, ...d.cards.map((c) => c.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(STANDARD_DASHBOARDS.map((d) => d.ar)).toEqual(['متابعة العملاء الجدد', 'تقرير البث', 'نتائج الحملات', 'أداء الفريق', 'مسار المبيعات']);
    for (const d of STANDARD_DASHBOARDS) for (const c of d.cards) {
      expect(BREAKDOWNS_FOR[c.measure]).toContain(c.breakdown);
      expect(VIEWS_FOR[c.measure]).toContain(c.view);
      if (c.group.kind === 'broadcasts' || c.group.kind === 'campaigns') expect(c.group.in_period).toBe(true); // stays current without edits
    }
  });
  it('a copy gets its own card ids, leaving the standard dashboard untouched', () => {
    const source = STANDARD_DASHBOARDS[1]!.cards;
    const copy = copyCards(source);
    expect(copy.map((c) => c.id)).not.toContain(source[0]!.id);
    copy[0]!.group.in_period = false;
    expect(source[0]!.group.in_period).toBe(true);
  });
});
