import { describe, expect, it, vi } from 'vitest';
import { riyadhDay } from './routing';
import { followupDayBucket, indexClientFollowups } from '@/pages/Sales/lib/myWork';
import { clientPaginationFixture } from '@/dev/clientPaginationFixture';

describe('Riyadh dates at client-list scale', () => {
  it('preserves the Riyadh midnight boundary for scheduling and late flags', () => {
    expect(riyadhDay('2026-10-07T20:59:59Z')).toBe('2026-10-07');
    expect(riyadhDay('2026-10-07T21:00:00Z')).toBe('2026-10-08');
    const now = Date.parse('2026-10-07T21:00:00Z');
    expect(followupDayBucket('2026-10-07T20:59:59Z', now)).toBe('late');
    expect(followupDayBucket('2026-10-07T21:00:00Z', now)).toBe('today');
    expect(followupDayBucket('2026-10-08T21:00:00Z', now)).toBe('future');
    expect(followupDayBucket('invalid', now)).toBe('none');
  });
  it('indexes 11257 follow-ups without allocating an Intl formatter per date', () => {
    const fixture = clientPaginationFixture();
    const constructor = vi.spyOn(Intl, 'DateTimeFormat');
    try {
      const index = indexClientFollowups(fixture.records[fixture.model('followups').id]!, Date.parse('2026-10-07T06:00:00Z'));
      expect(index.size).toBe(11_257);
      expect([...index.values()].filter(value => value.late)).toHaveLength(113);
      expect(constructor).not.toHaveBeenCalled();
    } finally { constructor.mockRestore(); }
  });
});
