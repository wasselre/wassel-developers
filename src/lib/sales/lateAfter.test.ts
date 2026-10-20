import { describe, expect, it } from 'vitest';
import { followupDayBucket } from '@/pages/Sales/lib/myWork';
import { setTaskLateAfterForTests } from './lateAfter';

// 2026-10-20 13:10 Riyadh. A task due 10:00 for someone on 08:00–16:00 is
// late from 16:00; a task from last evening's 16:00–22:00 shift is late now.
const now = Date.parse('2026-10-20T10:10:00Z');

describe('late after the shift ends', () => {
  setTaskLateAfterForTests({
    morning: '2026-10-20T13:00:00Z',
    lastEvening: '2026-10-19T19:00:00Z',
    afterHours: '2026-10-21T13:00:00Z',
  });

  it('keeps a task due earlier today as today until the shift ends', () => {
    expect(followupDayBucket('2026-10-20T07:00:00Z', now, 'morning')).toBe('today');
    expect(followupDayBucket('2026-10-20T07:00:00Z', Date.parse('2026-10-20T13:00:00Z'), 'morning')).toBe('late');
  });

  it('marks a task late once its shift has ended', () => {
    expect(followupDayBucket('2026-10-19T13:00:00Z', now, 'lastEvening')).toBe('late');
  });

  it('does not mark yesterday-evening work late before the next shift ends', () => {
    expect(followupDayBucket('2026-10-19T15:00:00Z', now, 'afterHours')).toBe('today');
  });

  it('falls back to the day rule for a task the server has not answered for', () => {
    expect(followupDayBucket('2026-10-19T15:00:00Z', now, 'unknown')).toBe('late');
    expect(followupDayBucket('2026-10-20T07:00:00Z', now, 'unknown')).toBe('today');
  });
});
