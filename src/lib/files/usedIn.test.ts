import { beforeEach, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => ({ results: {} as Record<string, { data: unknown[]; error: Error | null }> }));
vi.mock('@/lib/supabase', () => ({ supabase: {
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
  };
});

it('excludes a target absent from the caller view even when its UUID matches another model', async () => {
  const result = await fetchUsedIn('file');
  expect(result.links).toHaveLength(1);
  expect(result.links[0]).toMatchObject({ link_id: 'link1', title: 'Allowed title' });
  expect(result.hiddenCount).toBe(0);
});

it('surfaces a record permission error instead of presenting a misleading empty result', async () => {
  query.results.unified_records = { data: [], error: new Error('Record read denied') };
  await expect(fetchUsedIn('file')).rejects.toThrow('Record read denied');
});
