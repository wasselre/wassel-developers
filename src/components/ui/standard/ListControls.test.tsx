import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListControls, phoneViewSplit, type ListControlsProps } from './ListControls';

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

  it('shows no Quick filters heading or chip row when the list has no filters, but keeps the count (W6, P8.2)', () => {
    const bare = renderToStaticMarkup(<ListControls {...props} quickFilters={[]} />);
    expect(bare).not.toContain('تصفية سريعة');
    expect(bare).not.toContain('standard-list-controls__quick-mask');
    expect(bare).toContain('النتائج:');
    expect(renderToStaticMarkup(<ListControls {...props} />)).toContain('تصفية سريعة');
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

  it('keeps every view on a computer and marks a zero count without hiding it', () => {
    const views = [{ key: 'late', label: 'متأخر', count: 3 }, { key: 'week', label: 'هذا الأسبوع', count: 0 }, { key: 'partial', label: 'جزئي', count: 1 }, { key: 'promise', label: 'وعد', count: 1 }, { key: 'all', label: 'الكل', count: 5 }];
    const html = renderToStaticMarkup(<ListControls {...props} views={views} activeView="late" />);
    for (const view of views) expect(html).toContain(view.label);
    expect(html).toContain('standard-list-controls__view--zero');
    expect(html).not.toContain('المزيد</span>');
  });

  it('splits views on a phone into three and "More" with the chosen view always in the row (P6.1)', () => {
    const views = ['a', 'b', 'c', 'd', 'e'].map((key, index) => ({ key, label: key, count: index }));
    expect(phoneViewSplit(views, 'a').row.map((view) => view.key)).toEqual(['a', 'b', 'c']);
    expect(phoneViewSplit(views, 'a').more.map((view) => view.key)).toEqual(['d', 'e']);
    expect(phoneViewSplit(views, 'e').row.map((view) => view.key)).toEqual(['a', 'b', 'e']);
    expect(phoneViewSplit(views, 'e').more.map((view) => view.key)).toEqual(['c', 'd']);
    // Four views fit: "More" would only hide one, so the row keeps them all.
    expect(phoneViewSplit(views.slice(0, 4), 'a').more).toEqual([]);
  });

  it('opens the other views in a sheet on a phone and closes it after choosing one (P6.1)', async () => {
    const { Overlay } = await import('./Overlay');
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const onViewChange = vi.fn();
    const views = ['a', 'b', 'c', 'd', 'e'].map((key, index) => ({ key, label: `view-${key}`, count: index }));
    act(() => { renderer = create(<ListControls {...props} views={views} activeView="a" onViewChange={onViewChange} />); });
    const labels = () => renderer!.root.findAll((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__view')).map((node) => node.findAllByType('span')[0]!.props.children);
    expect(labels()).toEqual(['view-a', 'view-b', 'view-c', 'المزيد']);
    const more = renderer!.root.find((node) => node.type === 'button' && String(node.props.className).includes('--more'));
    expect(more.props['aria-haspopup']).toBe('dialog');
    const sheet = renderer!.root.findByType(Overlay);
    expect(sheet.props.open).toBe(false);
    const inSheet = (sheet.props.children as { props: { children: Array<{ key: string; props: { onClick: () => void } }> } }).props.children;
    expect(inSheet.map((button) => button.key)).toEqual(['d', 'e']);
    act(() => inSheet[1]!.props.onClick());
    expect(onViewChange).toHaveBeenCalledWith('e');
    expect(renderer!.root.findByType(Overlay).props.open).toBe(false);
  });
});
