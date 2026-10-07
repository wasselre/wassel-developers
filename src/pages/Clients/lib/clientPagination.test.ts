import { describe, expect, it } from 'vitest';
import { clientPage } from './clientPagination';
import { clientMatchesFilters, EMPTY_FILTERS } from './clientFilters';
import { resolveClientView } from './clientView';
import { clientPaginationFixture } from '@/dev/clientPaginationFixture';

describe('client pagination at import scale', () => {
  const all = Array.from({ length: 11_257 }, (_, i) => i);
  it('keeps every client reachable exactly once, including the partial last page', () => {
    const pages = Array.from({ length: 226 }, (_, i) => clientPage(all, i + 1, 50));
    expect(pages.flatMap(p => p.items)).toEqual(all);
    expect(pages.every(p => p.items.length <= 50)).toBe(true);
    expect(pages[225]).toMatchObject({ start: 11_251, end: 11_257, pageCount: 226, total: 11_257 });
  });
  it('clamps after data shrinks and handles zero matches and invalid sizes', () => {
    expect(clientPage([1, 2], 226, 50)).toMatchObject({ page: 1, items: [1, 2] });
    expect(clientPage([], 0, 50)).toMatchObject({ page: 1, pageCount: 1, start: 0, end: 0, items: [] });
    expect(clientPage(all, NaN, 11_257)).toMatchObject({ page: 1, pageSize: 50 });
    expect(clientPage(all, 2, 100)).toMatchObject({ start: 101, end: 200 });
  });
  it('searches and filters beyond the first page without losing preferred projects', () => {
    const fixture = clientPaginationFixture();
    const ctx = { ...fixture, language: 'ar' as const };
    const views = fixture.records[fixture.model('clients').id]!.map(r => resolveClientView(r, ctx));
    const matches = views.filter(v => clientMatchesFilters(v, { ...EMPTY_FILTERS, search: '11257' }, Date.now()));
    const page = clientPage(matches, 1, 50);
    expect(page.total).toBe(1);
    expect(page.items[0]?.clientId).toBe('TEST-11257');
    expect(page.items[0]?.preferredProjects).toEqual([{ id: fixture.id(101), name: 'مشروع تجريبي 1' }]);
    const projectMatches = views.filter(v => clientMatchesFilters(v, { ...EMPTY_FILTERS, preferredProjectId: fixture.id(101) }, Date.now()));
    expect(projectMatches.length).toBeGreaterThan(1_600);
    expect(clientPage(projectMatches, 1, 50).items).toHaveLength(50);
  });
});
