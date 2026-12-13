/** The row is written in the order it is read, so Tab passes it as the eye does, and no style moves a part away from it. */
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: { language: 'ar', users: [], models: [], records: {}, authUid: null } }));
vi.mock('@/stores/appStore', () => {
  const useAppStore = (selector: (s: typeof store) => unknown) => selector(store);
  useAppStore.getState = () => store;
  return { useAppStore };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { MaterialBar } from './MaterialBar';

const PARTS = ['type="search"', 'data-filter="document_type"', 'data-filter="reach"', 'data-filter="sort"', 'standard-list-controls__more"', 'standard-list-controls__active-chip"', 'standard-list-controls__clear-all'];

describe('the order of the filter row', () => {
  it.each(['ar', 'en'])('search, type, who can see it, sort, More filters, chips, Clear all (%s)', (language) => {
    store.language = language;
    const html = renderToStaticMarkup(<MaterialBar searchInput="" onSearchInput={() => undefined} q="" filters={{ kind: ['image', 'video'] }} onFilters={() => undefined} facets={null} counted={null}
      types={[]} vocab={[]} sort="created_desc" onSort={() => undefined} grouping="document_type" onGrouping={() => undefined} total={3} unanswered={false} onClear={() => undefined} />);
    const places = PARTS.map((part) => html.indexOf(part));
    expect(places.every((place) => place >= 0), places.join()).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('no style of this page reorders anything', () => {
    expect(readFileSync('src/pages/Files/library/material.css', 'utf8')).not.toMatch(/(^|[\s;{])order\s*:/);
  });
});
