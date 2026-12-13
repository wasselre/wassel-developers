/** The filter row's own promises: what is on in the sheet shows as chips that take one value off, and nothing is lost. */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryFilters } from '@/types';

vi.mock('@/stores/appStore', () => {
  const store = { language: 'en', users: [], models: [{ id: 'm-units', name: 'units', label_ar: 'الوحدات', label_en: 'Units' }], records: {} };
  const useAppStore = (selector: (s: typeof store) => unknown) => selector(store);
  useAppStore.getState = () => store;
  return { useAppStore };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./TickFilter', () => ({ TickFilter: () => null }));
vi.mock('@/components/ui/standard/ListControls', () => ({ ListControls: () => null }));
vi.mock('@/pages/Marketing/MarketingFilterRow', () => ({ CompactFilter: () => null }));

import { ListControls, type ListControlsProps } from '@/components/ui/standard/ListControls';
import { MaterialBar } from './MaterialBar';

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));
const draw = (filters: LibraryFilters, grouping: 'document_type' | 'none' = 'document_type') => {
  const onFilters = vi.fn(), onGrouping = vi.fn(), onClear = vi.fn();
  act(() => {
    renderer = create(<MaterialBar searchInput="" onSearchInput={() => undefined} q="" filters={filters} onFilters={onFilters} facets={null} counted={null} types={[]} vocab={[]}
      sort="created_desc" onSort={() => undefined} grouping={grouping} onGrouping={onGrouping} total={3} unanswered={false} onClear={onClear} />);
  });
  return { row: renderer.root.findByType(ListControls).props as ListControlsProps, onFilters, onGrouping, onClear };
};

describe('the filter row of Marketing material', () => {
  it('shows one chip for each value of the sheet, and each takes off only itself', () => {
    const filters: LibraryFilters = { kind: ['image', 'video'], aspect_family: ['portrait'], document_type: ['design', 'logo'], unlinked: true };
    const { row, onFilters } = draw(filters);
    expect(row.extraFilters?.map((chip) => chip.key)).toEqual(['kind:image', 'kind:video', 'aspect_family:portrait', 'unlinked']);
    row.extraFilters![0]!.onRemove();
    expect(onFilters).toHaveBeenLastCalledWith({ ...filters, kind: ['video'] });
    row.extraFilters![2]!.onRemove();
    expect(onFilters.mock.lastCall![0]).not.toHaveProperty('aspect_family');
    // The two filters in the row say their own choice, so they count for Clear all and draw no chip.
    expect(row.outsideFiltersOn).toBe(1);
  });

  it('brings the grouping back, and takes a record off with its model id', () => {
    const { row, onGrouping, onFilters, onClear } = draw({ linked_model: 'units', model_id: 'm-units', record_id: 'unit-12345' }, 'none');
    expect(row.extraFilters?.map((chip) => chip.key)).toEqual(['group', 'linked_model', 'record']);
    row.extraFilters![0]!.onRemove();
    expect(onGrouping).toHaveBeenCalledWith('document_type');
    row.extraFilters![2]!.onRemove();
    expect(onFilters).toHaveBeenLastCalledWith({ linked_model: 'units' });
    row.onClearFilters();
    expect(onClear).toHaveBeenCalled();
  });

  it('shows nothing as on when nothing is', () => {
    const { row } = draw({});
    expect(row.extraFilters).toEqual([]);
    expect(row.outsideFiltersOn).toBe(0);
  });
});
