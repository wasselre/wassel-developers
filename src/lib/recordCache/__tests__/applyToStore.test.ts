import { describe, it, expect, vi } from 'vitest';

// session.ts imports the supabase client and the translation store; neither is
// needed to test the pure store merge.
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/recordTranslation/store', () => ({ invalidateEntityTranslations: vi.fn() }));
vi.mock('@/lib/perfMarkers', () => ({ markEvent: vi.fn() }));

import { applyToStore } from '../session';
import type { AppRecord, AppState } from '@/types';

const rec = (id: string, version: number, data: Record<string, unknown> = {}, model_id = 'm1'): AppRecord => ({
  id,
  model_id,
  data,
  created_at: '2026-01-01T00:00:00+00:00',
  updated_at: `2026-10-16T01:00:0${version}+00:00`,
  version,
});

function harness(records: Record<string, AppRecord[]>, recordsByModel: AppState['recordsByModel'] = {}) {
  let state = { models: [{ id: 'm1' }, { id: 'm2' }], records, recordsByModel } as unknown as AppState;
  const setState = (p: unknown) => {
    const next = typeof p === 'function' ? (p as (s: AppState) => Partial<AppState>)(state) : p;
    if (next !== state) state = { ...state, ...(next as Partial<AppState>) };
  };
  return { get: () => state, setState };
}

describe('applyToStore', () => {
  it('adds new rows, replaces newer versions, keeps equal ones', () => {
    const keep = rec('a', 2, { v: 'local' });
    const h = harness({ m1: [keep, rec('b', 1)] });
    applyToStore(h.setState, [rec('a', 2, { v: 'server' }), rec('b', 2), rec('c', 1)], new Map(), new Set());
    const list = h.get().records.m1!;
    expect(list.map((r) => [r.id, r.version])).toEqual([['a', 2], ['b', 2], ['c', 1]]);
    expect(list[0]).toBe(keep);
  });

  it('never touches rows with a local write in flight or queued', () => {
    const local = rec('a', 1, { v: 'typing' });
    const h = harness({ m1: [local, rec('b', 1)] });
    applyToStore(h.setState, [rec('a', 5)], new Map([['m1', new Set(['a', 'b'])]]), new Set(['a']));
    expect(h.get().records.m1).toEqual([local]);
  });

  it('removes rows that left the server, and replaces a forced repair even at an equal version', () => {
    const h = harness({ m1: [rec('a', 3, { v: 'optimistic' }), rec('gone', 1)] });
    applyToStore(h.setState, [rec('a', 3, { v: 'server' })], new Map([['m1', new Set(['gone'])]]), new Set(), new Set(['a']));
    expect(h.get().records.m1!.map((r) => r.data.v ?? r.id)).toEqual(['server']);
  });

  it('does not force rows outside the forced set (a fresher realtime copy stays)', () => {
    const fresh = rec('a', 4, { v: 'realtime' });
    const h = harness({ m1: [fresh] });
    applyToStore(h.setState, [rec('a', 3, { v: 'repair' })], new Map(), new Set(), new Set());
    expect(h.get().records.m1![0]).toBe(fresh);
  });

  it('keeps the paginated cache in step', () => {
    const page = { filterKey: 'k', rows: [rec('a', 1)], nextCursor: null, hasMore: false, loading: false, error: null };
    const h = harness({ m1: [rec('a', 1)] }, { m1: page } as unknown as AppState['recordsByModel']);
    applyToStore(h.setState, [rec('a', 2)], new Map(), new Set());
    expect(h.get().recordsByModel.m1!.rows[0]!.version).toBe(2);
  });

  it('leaves state untouched when nothing changes', () => {
    const h = harness({ m1: [rec('a', 2)] });
    const before = h.get();
    applyToStore(h.setState, [rec('a', 2)], new Map(), new Set());
    expect(h.get()).toBe(before);
  });
});
