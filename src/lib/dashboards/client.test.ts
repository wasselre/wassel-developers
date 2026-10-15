import { describe, expect, it } from 'vitest';
import { cardRequest, periodRange, type CardSpec } from './client';
import { BREAKDOWNS_FOR, VIEWS_FOR, outcomeLabel, resultLabel, rowLabel } from './labels';
import { TEMPLATES } from './templates';

const now = new Date('2026-10-15T12:00:00Z');
const card: CardSpec = { id: 'c', title: 't', group: { kind: 'new_arrivals', channel: 'any' }, period: { preset: '7d' }, measure: 'tasks', breakdown: 'status', view: 'bars' };

describe('dashboard cards', () => {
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
  it('names a report’s lines: buttons, tasks and how they ended', () => {
    const report = { measure: 'report', breakdown: 'none' } as const;
    expect(rowLabel(report, 'tap:visit_request', null, true)).toBe('حجز موعد زيارة');
    expect(rowLabel(report, 'tapped_no_task', null, false)).toBe('Tapped, but no task');
    expect(rowLabel(report, 'out:overdue', null, true)).toBe('متأخرة');
    expect(outcomeLabel('done:no_answer', false)).toBe('Done · No Answer');
  });
  it('every template card uses a breakdown and view its measure allows', () => {
    for (const tp of TEMPLATES) for (const c of tp.cards()) {
      expect(BREAKDOWNS_FOR[c.measure]).toContain(c.breakdown);
      expect(VIEWS_FOR[c.measure]).toContain(c.view);
    }
  });
});
