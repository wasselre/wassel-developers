import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppRecord } from '@/types';

const merged = vi.hoisted(() => ({ rows: [] as string[] }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/stores/appStore', () => ({ useAppStore: { getState: () => ({ records: {}, language: 'ar' }), setState: vi.fn() } }));
vi.mock('@/lib/realtime/mergeHandlers', () => ({ mergeRecordBatch: (events: Array<{ row: AppRecord }>) => { merged.rows.push(...events.map((e) => e.row.id)); return []; } }));
import { installUnitReadPreview, unitsSoldNow } from './soldCheck';

const unit = (id: string, status: string) => ({ id, model_id: 'units', data: { unit_status: status, unit_number: id.toUpperCase() } }) as unknown as AppRecord;
beforeEach(() => { merged.rows = []; vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => { installUnitReadPreview(null); vi.useRealTimers(); vi.restoreAllMocks(); });

it('names the sold units and tells the open lists', async () => {
  installUnitReadPreview(async () => [unit('a', 'sold'), unit('b', 'available')]);
  expect(await unitsSoldNow(['a', 'b'])).toEqual([{ id: 'a', label: 'وحدة A' }]);
  expect(merged.rows).toEqual(['a']);
});

it('asks nothing when no unit is chosen, and stops nothing when none is sold', async () => {
  const read = vi.fn(async () => [unit('b', 'reserved')]);
  installUnitReadPreview(read);
  expect(await unitsSoldNow([])).toEqual([]);
  expect(read).not.toHaveBeenCalled();
  expect(await unitsSoldNow(['b'])).toEqual([]);
});

it('lets the save go on when the status cannot be read, or not in time', async () => {
  installUnitReadPreview(async () => { throw new Error('offline'); });
  expect(await unitsSoldNow(['a'])).toEqual([]);
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  installUnitReadPreview((_ids, s) => { signal = s; return new Promise(() => undefined); });
  const answer = unitsSoldNow(['a']);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(await answer).toEqual([]);
  expect(signal?.aborted).toBe(true);
});
