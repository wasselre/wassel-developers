import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ rows: [] as Array<{ id: string; updated_at: string }>, reads: 0, failAt: -1, applied: [] as string[] }));
vi.mock('../supabase', () => ({ supabase: { from: () => {
  let since = ''; let cutoff = ''; let after = ''; let limit = 0;
  const q = {
    select() { return q; }, order() { return q; },
    gte(_column: string, value: string) { since = value; return q; },
    lte(_column: string, value: string) { cutoff = value; return q; },
    limit(value: number) { limit = value; return q; },
    or(filter: string) {
      const match = /updated_at\.gt\.(.*),and\(updated_at\.eq\..*,id\.gt\.(.*)\)/.exec(filter)!;
      since = match[1]!; after = match[2]!; return q;
    },
    then(resolve: (value: unknown) => unknown) {
      fixture.reads++;
      if (fixture.reads === fixture.failAt) return Promise.resolve(resolve({ data: null, error: { message: 'offline' } }));
      const data = fixture.rows.filter(row => row.updated_at <= cutoff &&
        (after ? row.updated_at > since || (row.updated_at === since && row.id > after) : row.updated_at >= since)).slice(0, limit);
      return Promise.resolve(resolve({ data, error: null }));
    },
  };
  return q;
} } }));
vi.mock('./mergeHandlers', () => ({
  mergeRecord: vi.fn(), mergeModel: vi.fn(), mergeProfile: vi.fn(), mergeRole: vi.fn(), mergeUser: vi.fn(), mergeModelView: vi.fn(), mergeWorkflow: vi.fn(),
  mergeRecordBatch: (events: Array<{ row: { id: string } }>) => { fixture.applied.push(...events.map(e => e.row.id)); },
}));
beforeEach(() => {
  vi.resetModules(); vi.useFakeTimers({ shouldAdvanceTime: true }); vi.setSystemTime(new Date('2026-10-07T10:00:00Z'));
  fixture.rows = Array.from({ length: 2501 }, (_, i) => ({ id: String(i).padStart(5, '0'), updated_at: '2026-10-07T09:00:00Z' }));
  fixture.reads = 0; fixture.failAt = -1; fixture.applied = [];
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });
describe('bulk-import catch-up cursor', () => {
  it('makes progress beyond 500 equal timestamps, coalesces focus, and drains its backlog', async () => {
    const { markLoaded, refreshSinceLastLoad } = await import('./staleWhileRevalidate');
    markLoaded('records', '2026-10-07T08:00:00Z');
    const first = refreshSinceLastLoad(vi.fn());
    expect(refreshSinceLastLoad(vi.fn())).toBe(first);
    await first;
    expect(fixture.applied).toHaveLength(2000);
    await vi.advanceTimersByTimeAsync(5100);
    expect(fixture.applied).toHaveLength(2501);
    expect(new Set(fixture.applied).size).toBe(2501);
    fixture.rows.push({ id: 'new', updated_at: '2026-10-07T10:01:00Z' });
    vi.setSystemTime(new Date('2026-10-07T10:02:00Z'));
    await refreshSinceLastLoad(vi.fn());
    expect(fixture.applied.at(-1)).toBe('new');
  });
  it('keeps its last successful cursor on page failure and retries without losing later rows', async () => {
    const { markLoaded, refreshSinceLastLoad } = await import('./staleWhileRevalidate');
    markLoaded('records', '2026-10-07T08:00:00Z'); fixture.failAt = 2;
    expect((await refreshSinceLastLoad(vi.fn())).errors).toBe(1);
    expect(fixture.applied).toHaveLength(500);
    fixture.failAt = -1; await vi.advanceTimersByTimeAsync(5100);
    await refreshSinceLastLoad(vi.fn()); await vi.advanceTimersByTimeAsync(5100);
    expect(fixture.applied).toHaveLength(2501);
    expect(new Set(fixture.applied).size).toBe(2501);
  });
});
