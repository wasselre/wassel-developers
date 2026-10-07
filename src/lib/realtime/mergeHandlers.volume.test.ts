import { describe, expect, it, vi } from 'vitest';
import type { AppRecord, AppState, WorkflowRun } from '@/types';
vi.mock('../recordTranslation/store', () => ({ invalidateEntityTranslations: vi.fn() }));
import { mergeRecord, mergeRecordBatch, mergeWorkflowRun } from './mergeHandlers';
import { emptyCache } from '../recordsCache';

const row = (id: string, updated_at = '2026-10-07T00:00:00Z', model_id = 'clients') => ({ id, model_id, updated_at, data: { name: id } } as AppRecord);
function harness() {
  let state = { models: [{ id: 'clients', name: 'clients' }, { id: 'projects', name: 'all_projects' }, { id: 'summary', name: 'market_listings' }], records: { clients: [], projects: [] }, recordsByModel: {}, workflowRuns: [] } as unknown as AppState;
  let commits = 0;
  const set = (patch: AppState | Partial<AppState> | ((s: AppState) => AppState | Partial<AppState>)) => { commits++; state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; };
  return { set, get: () => state, commits: () => commits };
}
describe('record import batching', () => {
  it('lands 24692 records with one store notification and preserves untouched buckets', () => {
    const h = harness(); const projects = h.get().records.projects;
    const events = Array.from({ length: 24692 }, (_, i) => ({ event: 'INSERT' as const, row: row(String(i)) }));
    const start = performance.now(); const outcomes = mergeRecordBatch(events, h.set);
    console.info(`Synthetic 24692-row batch: ${Math.round(performance.now() - start)}ms; commits=${h.commits()}`);
    expect(outcomes.filter(x => x === 'applied')).toHaveLength(24692);
    expect(h.get().records.clients).toHaveLength(24692);
    expect(h.get().records.projects).toBe(projects);
    expect(h.commits()).toBe(1);
  });
  it('matches sequential merge semantics for stale, repeated, missing and mixed-model events', () => {
    const a = harness(); const b = harness();
    const events = [row('a'), row('b'), row('a', '2026-10-08T00:00:00Z'), row('a'), row('p', undefined, 'projects'), row('u', undefined, 'unknown'), row('s', undefined, 'summary')].map(row => ({ event: 'UPDATE' as const, row }));
    for (const h of [a, b]) h.set({ recordsByModel: { clients: emptyCache('test') } });
    for (const e of events) mergeRecord(e.event, { new: e.row }, a.set);
    const outcomes = mergeRecordBatch(events, b.set);
    expect(outcomes).toContain('skipped_stale'); expect(outcomes).toContain('skipped_unknown_model');
    expect(b.get().records).toEqual(a.get().records);
    expect(b.get().recordsByModel).toEqual(a.get().recordsByModel);
  });
  it('caps realtime workflow history at the newest 500 while permitting updates', () => {
    const h = harness();
    for (let i = 0; i < 1500; i++) mergeWorkflowRun('INSERT', { new: { id: String(i), started_at: new Date(i * 1000).toISOString() } as WorkflowRun }, h.set);
    expect(h.get().workflowRuns).toHaveLength(500);
    expect(h.get().workflowRuns[0]?.id).toBe('1499');
    expect(h.get().workflowRuns.some(r => r.id === '0')).toBe(false);
  });
});
