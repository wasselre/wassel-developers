import { describe, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ rows: [] as Array<{ id: string; creation_time: string; contact_phone: string }>, queries: [] as Array<{ phones: string[]; limit: number; filter?: string }> }));
vi.mock('../supabase', () => ({ supabase: { from: () => {
  const query = { phones: [] as string[], limit: 0, filter: undefined as string | undefined };
  const q = {
    select() { return q; }, order() { return q; },
    in(_column: string, phones: string[]) { query.phones = phones; return q; },
    limit(limit: number) { query.limit = limit; return q; },
    or(filter: string) { query.filter = filter; return q; },
    then(resolve: (result: unknown) => unknown) {
      fixture.queries.push(query);
      const match = query.filter ? /creation_time\.lt\.(.*),and\(creation_time\.eq\..*,id\.lt\.(.*)\)/.exec(query.filter)! : null;
      const data = fixture.rows.filter(r => query.phones.includes(r.contact_phone) && (!match || r.creation_time < match[1]! || (r.creation_time === match[1] && r.id < match[2]!))).slice(0, query.limit);
      return Promise.resolve(resolve({ data, error: null }));
    },
  }; return q;
} } }));
import { listCallsPage } from './client';
describe('bounded client call history', () => {
  it('paginates 1293 calls with tied timestamps across two phones without duplication or missing rows', async () => {
    fixture.rows = Array.from({ length: 1293 }, (_, i) => ({ id: String(1293 - i).padStart(5, '0'), creation_time: '2026-10-07T09:00:00Z', contact_phone: i % 2 ? '+966501234567' : '+966501234568' }));
    const ids: string[] = []; let before;
    for (;;) {
      const page = await listCallsPage(['0501234567', '+966501234568', '+966501234567'], before);
      expect(page.calls.length).toBeLessThanOrEqual(50); ids.push(...page.calls.map(r => r.id));
      if (!page.hasMore) break;
      const last = page.calls.at(-1)!; before = { time: last.creation_time, id: last.id };
    }
    expect(ids).toEqual(fixture.rows.map(r => r.id));
    expect(new Set(ids).size).toBe(1293);
    expect(fixture.queries.every(q => q.limit === 51 && q.phones.length === 2)).toBe(true);
  });
});
