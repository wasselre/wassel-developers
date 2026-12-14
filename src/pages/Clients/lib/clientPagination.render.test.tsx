import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { useState, type ComponentType } from 'react';
import { useClientPagination } from './clientPagination';
import { MemoryRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { clientPaginationFixture } from '@/dev/clientPaginationFixture';
import MyClientsPage from '@/pages/Sales/MyClientsPage';
import ClientsListPage from '../ClientsListPage';

// Zustand's SSR snapshot is its initial (empty) store. Feed these SPA pages the
// current synthetic snapshot while retaining the real store setters/helpers.
vi.mock('@/stores/appStore', async importOriginal => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
vi.mock('@/lib/recordTranslation/store', () => ({ useRecordTranslationVersion: () => 0, getEntityFieldText: () => null }));

describe('client page render budget', () => {
  it('does not resurrect the old last page when a search is cleared', () => {
    const items = Array.from({ length: 11_257 }, (_, i) => i);
    const observed = new Map<number, number>();
    function Harness() {
      const [stage, setStage] = useState(0);
      const key = stage === 2 ? 'search' : 'all';
      const result = useClientPagination(stage === 2 ? [11_256] : items, key);
      observed.set(stage, result.page);
      if (stage === 0) { result.onPageChange(226); setStage(1); }
      else if (stage < 3) setStage(stage + 1);
      return <span>{result.page}</span>;
    }
    renderToStaticMarkup(<Harness />);
    expect(observed.get(1)).toBe(226);
    expect(observed.get(2)).toBe(1);
    expect(observed.get(3)).toBe(1);
  });
  const renderWithFixture = (Page: ComponentType) => {
    const fixture = clientPaginationFixture();
    const original = useAppStore.getState();
    try {
      useAppStore.setState({ models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
        currentUserId: fixture.currentUserId, language: 'en', initialized: true });
      return renderToStaticMarkup(<MemoryRouter><Page /></MemoryRouter>);
    } finally {
      useAppStore.setState(original);
    }
  };
  it('client directory mounts only 50 cards for 11257 clients', () => {
    const html = renderWithFixture(ClientsListPage);
    expect((html.match(/role="button"/g) ?? []).length).toBe(50);
    expect(html).toContain('Showing 1–50 of 11257');
    expect(html).toContain('of 226');
    // Renders 11257 clients: about 2 s alone, over vitest's 5 s default under a loaded full run (review R15-R-2).
  }, 60_000);
  // The sales workspace list is the design standard's DataList (P10.5): 50 rows, then more as the end is reached.
  it('sales workspace mounts only 50 rows for 11257 clients', () => {
    const html = renderWithFixture(MyClientsPage);
    expect((html.match(/class="standard-data-list__row-open"/g) ?? []).length).toBe(50);
    // The «All clients» box holds the total (P13.S3.4); the list does not repeat it.
    expect(html).toMatch(/title="All clients">All clients<\/span><span[^>]*><bdi[^>]*>11257<\/bdi>/);
    expect(html).toMatch(/Showing <bdi[^>]*>50<\/bdi>/);
  }, 60_000);
});
