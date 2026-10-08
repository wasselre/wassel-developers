import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ fail: false, projections: [] as string[] }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => {
  let after = '', through = '', limit = 1000, model = '';
  const q = {
    select: (s: string) => { state.projections.push(s); return q; }, eq: (_: string, v: string) => { model = v; return q; }, order: () => q,
    limit: (n: number) => { limit = n; return q; }, gt: (_: string, v: string) => { after = v; return q; }, lte: (_: string, v: string) => { through = v; return q; },
    then: (resolve: (v: unknown) => unknown) => {
      if (state.fail && after) return Promise.resolve(resolve({ data: null, error: { message: 'page failed' } }));
      const rows = model === 'clients' ? Array.from({ length: 1105 }, (_, i) => ({ id: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`, client_name: `Client ${i}`, client_stage: 'جديد' })).filter(r => (!after || r.id > after) && (!through || r.id <= through)).slice(0, limit) : [];
      return Promise.resolve(resolve({ data: rows, error: null }));
    },
  }; return q;
} } }));
import { loadSalesData } from './load';
import { REPORT_MODELS } from './metrics';
import type { AppModel } from '@/types';
const models = REPORT_MODELS.map(name => ({ id: name, name })) as AppModel[];
beforeEach(() => { state.fail = false; state.projections = []; });
it('loads beyond 1000 and projects only report fields', async () => {
  const data = await loadSalesData(models); expect(data.clients).toHaveLength(1105); expect(data.clients[1104]?.data.client_name).toBe('Client 1104');
  expect(state.projections.every(p => !p.includes('source_import') && !p.includes('*'))).toBe(true);
});
it('rejects a failed later page rather than displaying incomplete counts', async () => {
  state.fail = true; await expect(loadSalesData(models)).rejects.toMatchObject({ message: 'page failed' });
});
