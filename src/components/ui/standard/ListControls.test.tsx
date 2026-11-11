import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListControls, type ListControlsProps } from './ListControls';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
const props: ListControlsProps = {
  views: [{ key: 'today', label: 'عملائي اليوم', count: 12 }, { key: 'late', label: 'المتأخرون', count: 2 }],
  activeView: 'today',
  onViewChange: () => undefined,
  search: '',
  onSearchChange: () => undefined,
  quickFilters: [{ key: 'late', label: 'متأخر' }, { key: 'visit', label: 'لديه زيارة' }],
  activeFilters: [],
  onActiveFiltersChange: () => undefined,
  resultCount: 12,
  onClearFilters: () => undefined,
};

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

describe('ListControls', () => {
  it('renders saved views, a labelled search and result count', () => {
    const html = renderToStaticMarkup(<ListControls {...props} />);
    expect(html).toContain('عملائي اليوم');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('type="search"');
    expect(html).toContain('بحث في القائمة');
    expect(html).toContain('النتائج:');
  });

  it('toggles quick filters and removes active filters individually', () => {
    const onActiveFiltersChange = vi.fn();
    act(() => { renderer = create(<ListControls {...props} activeFilters={['late']} onActiveFiltersChange={onActiveFiltersChange} />); });
    const root = renderer!.root;
    const quick = root.findAllByProps({ className: 'standard-filter-chip' });
    expect(quick).toHaveLength(2);
    act(() => quick[1]!.props.onClick());
    expect(onActiveFiltersChange).toHaveBeenCalledWith(['late', 'visit']);
    const remove = root.findByProps({ 'aria-label': 'إزالة تصفية متأخر' });
    act(() => remove.props.onClick());
    expect(onActiveFiltersChange).toHaveBeenCalledWith([]);
  });

  it('offers clear all with two filters and a no-results clear action', () => {
    const onClearFilters = vi.fn();
    const onSearchChange = vi.fn();
    const html = renderToStaticMarkup(<ListControls {...props} search="لا شيء" activeFilters={['late', 'visit']} resultCount={0} onClearFilters={onClearFilters} onSearchChange={onSearchChange} />);
    expect(html).toContain('مسح الكل');
    expect(html).toContain('لا نتائج');
    expect(html).toContain('مسح عوامل التصفية');
  });
});
