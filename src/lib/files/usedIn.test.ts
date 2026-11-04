import { beforeEach, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => ({ results: {} as Record<string, { data: unknown; error: Error | null }> }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  rpc: async (fn: string) => query.results[`rpc:${fn}`],
  from: (table: string) => ({ select: () => ({
    eq: () => ({ limit: async () => query.results[table] }),
    in: async () => query.results[table],
  }) }),
} }));
import { fetchUsedIn } from './usedIn';

beforeEach(() => {
  query.results = {
    file_links: { data: [
      { id: 'link1', role: 'attachment', model_id: 'visible-model', record_id: 'same-id' },
      { id: 'link2', role: 'attachment', model_id: 'hidden-model', record_id: 'same-id' },
    ], error: null },
    unified_records: { data: [{ id: 'same-id', model_id: 'visible-model', data: { title: 'Allowed title' } }], error: null },
    models: { data: [{ id: 'visible-model', name: 'projects', label_ar: 'مشاريع', label_en: 'Projects' }], error: null },
    // app_file_uses: the visible record link, a broker approval, and three uses in all.
    'rpc:app_file_uses': { data: { uses: [
      { kind: 'record', model: 'projects', id: 'same-id', role: 'attachment' },
      { kind: 'brokers', id: 'project-1', role: 'photos' },
    ], total: 3 }, error: null },
  };
});

it('excludes a target absent from the caller view even when its UUID matches another model', async () => {
  const result = await fetchUsedIn('file');
  expect(result.links).toHaveLength(1);
  expect(result.links[0]).toMatchObject({ link_id: 'link1', title: 'Allowed title' });
  // The other kinds of use are listed; the use the caller cannot see is only counted.
  expect(result.others).toEqual([{ kind: 'brokers', id: 'project-1', role: 'photos' }]);
  expect(result.hiddenCount).toBe(1);
});

it('surfaces a record permission error instead of presenting a misleading empty result', async () => {
  query.results.unified_records = { data: [], error: new Error('Record read denied') };
  await expect(fetchUsedIn('file')).rejects.toThrow('Record read denied');
});
