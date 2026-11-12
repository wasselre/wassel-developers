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
  vi.unstubAllGlobals();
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

  it('offers clear all with two filters and a no-results clear action through one callback', () => {
    const onClearFilters = vi.fn();
    const onSearchChange = vi.fn();
    const onActiveFiltersChange = vi.fn();
    const html = renderToStaticMarkup(<ListControls {...props} search="لا شيء" activeFilters={['late', 'visit']} resultCount={0} onClearFilters={onClearFilters} onSearchChange={onSearchChange} />);
    expect(html).toContain('مسح الكل');
    expect(html).toContain('لا نتائج');
    expect(html).toContain('مسح عوامل التصفية');
    act(() => { renderer = create(<ListControls {...props} activeFilters={['late', 'visit']} resultCount={0} onClearFilters={onClearFilters} onSearchChange={onSearchChange} onActiveFiltersChange={onActiveFiltersChange} />); });
    const clearAll = renderer!.root.findAll((node) => node.type === 'button' && node.props['data-tone'] === 'quiet' && !node.props['aria-label'])[0]!;
    act(() => clearAll.props.onClick({ preventDefault() {} }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
    expect(onSearchChange).not.toHaveBeenCalled();
    expect(onActiveFiltersChange).not.toHaveBeenCalled();
  });

  it('shows no results only while a search or filter is on (BW-5)', () => {
    const quiet = renderToStaticMarkup(<ListControls {...props} resultCount={0} />);
    expect(quiet).not.toContain('لا نتائج');
    expect(quiet).not.toContain('مسح عوامل التصفية');
  });

  it('shows filters chosen elsewhere as removable chips and opens more filters in a sheet (BW-6)', () => {
    const onRemove = vi.fn();
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    act(() => {
      renderer = create(<ListControls {...props} activeFilters={['late']} extraFilters={[{ key: 'person', label: 'عبدالله', onRemove }]} moreFilters={<p>اختر المستشار</p>} />);
    });
    const remove = renderer!.root.findByProps({ 'aria-label': 'إزالة تصفية عبدالله' });
    act(() => remove.props.onClick());
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAll((node) => node.type === 'button' && node.props['data-tone'] === 'quiet' && !node.props['aria-label'])).toHaveLength(1);
    const more = renderer!.root.findByProps({ className: 'standard-list-controls__more' });
    expect(more.props['aria-haspopup']).toBe('dialog');
    expect(JSON.stringify(renderer!.toJSON())).toContain('المزيد من التصفية');
  });

  it('replaces the browser clear button with its own when there is text', () => {
    const onSearchChange = vi.fn();
    act(() => { renderer = create(<ListControls {...props} search="سارة" onSearchChange={onSearchChange} />); });
    act(() => renderer!.root.findByProps({ 'aria-label': 'مسح البحث' }).props.onClick());
    expect(onSearchChange).toHaveBeenCalledWith('');
    expect(renderToStaticMarkup(<ListControls {...props} />)).not.toContain('مسح البحث');
  });

  it('closes the more-filters sheet with a button that carries the result count (UI-5)', async () => {
    const { Overlay } = await import('./Overlay');
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    act(() => { renderer = create(<ListControls {...props} moreFilters={<p>اختر المستشار</p>} />); });
    const overlay = renderer!.root.findByType(Overlay);
    expect(overlay.props.primary.label).toBe('عرض النتائج (12)');
    act(() => overlay.props.primary.onClick());
    expect(renderer!.root.findByType(Overlay).props.open).toBe(false);
  });
});
