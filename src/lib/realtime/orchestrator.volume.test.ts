import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState, AppRecord } from '@/types';
const fake = vi.hoisted(() => ({ callbacks: new Map<string, (event: unknown) => void>() }));
vi.mock('../supabase', () => ({ supabase: {
  channel: (name: string) => {
    const c = { on: (_event: string, _filter: unknown, cb: (event: unknown) => void) => { fake.callbacks.set(name, cb); return c; }, subscribe: () => c }; return c;
  }, removeChannel: vi.fn(),
} }));
vi.mock('../isolation/storage', () => ({ appLocalStorage: { getItem: () => null } }));
vi.mock('../recordTranslation/store', () => ({ invalidateEntityTranslations: vi.fn() }));
import { startRealtimeOrchestrator, stopRealtimeOrchestrator, getStats } from './RealtimeOrchestrator';
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { stopRealtimeOrchestrator(); vi.useRealTimers(); });
function setup() {
  let state = { models: [{ id: 'clients', name: 'clients' }], records: { clients: [] }, recordsByModel: {} } as unknown as AppState;
  const set = vi.fn((patch: AppState | Partial<AppState> | ((s: AppState) => AppState | Partial<AppState>)) => { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; });
  startRealtimeOrchestrator(set);
  const receive = fake.callbacks.get('wassell-records')!;
  const insert = (id: string) => receive({ eventType: 'INSERT', new: { id, model_id: 'clients', data: { name: id } } as AppRecord });
  return { set, get: () => state, receive, insert };
}
describe('realtime record intake', () => {
  it('groups a burst into one commit after 50ms and preserves telemetry', () => {
    const h = setup(); for (let i = 0; i < 200; i++) h.insert(String(i));
    expect(h.set).not.toHaveBeenCalled(); vi.advanceTimersByTime(50);
    expect(h.get().records.clients).toHaveLength(200); expect(h.set).toHaveBeenCalledTimes(1);
    expect(getStats().records?.received).toBe(200); expect(getStats().records?.applied).toBe(200);
  });
  it('flushes at 500 rows instead of allowing an unbounded queue', () => {
    const h = setup(); for (let i = 0; i < 1000; i++) h.insert(String(i));
    expect(h.set).toHaveBeenCalledTimes(2); expect(h.get().records.clients).toHaveLength(1000);
  });
  it('flushes before DELETE and drains pending rows on shutdown without resurrection', () => {
    const h = setup(); h.insert('deleted');
    h.receive({ eventType: 'DELETE', old: { id: 'deleted' } });
    vi.advanceTimersByTime(100); expect(h.get().records.clients).toEqual([]);
    h.insert('remaining'); stopRealtimeOrchestrator();
    expect(h.get().records.clients?.map(r => r.id)).toEqual(['remaining']);
  });
});
