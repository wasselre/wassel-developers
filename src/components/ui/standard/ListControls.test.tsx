import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListControls, computerViewSplit, computerViewStep, filtersOn, forgetOpenedViews, openedView, phoneViewSplit, type ListControlsProps } from './ListControls';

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
  forgetOpenedViews();
});

describe('ListControls', () => {
  it('renders a labelled search, then one «تصفية» row with the views, the quick chips and one count (owner rule 12)', () => {
    const html = renderToStaticMarkup(<ListControls {...props} />);
    expect(html).toContain('type="search"');
    expect(html).toContain('بحث في القائمة');
    expect(html.indexOf('type="search"')).toBeLessThan(html.indexOf('standard-list-controls__filters'));
    const row = html.slice(html.indexOf('standard-list-controls__filters"'));
    expect(row).toContain('>تصفية<');
    expect(row).toContain('عملائي اليوم');
    expect(row).toContain('aria-pressed="true"');
    expect(row).toContain('standard-list-controls__separator');
    expect(row).toContain('لديه زيارة');
    expect(row).toContain('النتائج:');
    // P13.S5.6 (7 Dec 2026): unfiltered, the one count also carries its quiet class, so it is matched with or without it.
    expect(html.match(/class="standard-list-controls__count[ "]/g)).toHaveLength(1);
    expect(html.match(/standard-list-controls__filters"/g)).toHaveLength(1);
  });

  it('has no row and no separator for a list without views or filters, and keeps the count (W6, P8.2)', () => {
    const bare = renderToStaticMarkup(<ListControls {...props} views={[]} quickFilters={[]} />);
    expect(bare).not.toContain('standard-list-controls__filters"');
    expect(bare).not.toContain('تصفية');
    expect(bare).toContain('standard-list-controls__count-line');
    expect(bare).toContain('النتائج:');
    const viewsOnly = renderToStaticMarkup(<ListControls {...props} quickFilters={[]} />);
    expect(viewsOnly).toContain('standard-list-controls__filters"');
    expect(viewsOnly).not.toContain('standard-list-controls__separator');
  });

  it('toggles quick chips, and a pressed chip is not repeated as a second removable chip (owner rule 12)', () => {
    const onActiveFiltersChange = vi.fn();
    act(() => { renderer = create(<ListControls {...props} activeFilters={['late']} onActiveFiltersChange={onActiveFiltersChange} />); });
    const root = renderer!.root;
    const quick = root.findAllByProps({ className: 'standard-filter-chip' });
    expect(quick).toHaveLength(2);
    expect(quick[0]!.props['aria-pressed']).toBe(true);
    act(() => quick[1]!.props.onClick());
    expect(onActiveFiltersChange).toHaveBeenCalledWith(['late', 'visit']);
    act(() => quick[0]!.props.onClick());
    expect(onActiveFiltersChange).toHaveBeenCalledWith([]);
    expect(root.findAllByProps({ 'aria-label': 'إزالة تصفية متأخر' })).toHaveLength(0);
    expect(root.findAllByProps({ className: 'standard-list-controls__active' })).toHaveLength(0);
  });

  it('views look like chips and show a text count as it is', () => {
    const html = renderToStaticMarkup(<ListControls {...props} views={[{ key: 'mine', label: 'أُسندت إليّ', count: '+50' }, { key: 'all', label: 'الكل' }]} activeView="mine" />);
    expect(html).toContain('+50');
    expect(html).toContain('standard-list-controls__view-count');
    // A view with no known count shows no number, never a false zero.
    expect(html.match(/standard-list-controls__view-count/g)).toHaveLength(1);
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
    const clearAll = renderer!.root.find((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__clear-all'));
    expect(clearAll.props['data-tone']).toBe('secondary');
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
    // A pressed quick chip and a filter from the sheet are two filters: «مسح الكل» is offered once.
    expect(renderer!.root.findAll((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__clear-all'))).toHaveLength(1);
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

  // UI-P13M-7 (8 Dec 2026): a computer keeps every view while its row fits on one line; the step-down when it would wrap
  // is the next two tests. The first, measure-free render still draws them all.
  it('keeps every view on a computer while the row fits, and marks a zero count without hiding it', () => {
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

  it('steps views down on a computer while the row would wrap: all, all but two, then one fewer (UI-P13M-7)', () => {
    expect(computerViewStep(5, 5)).toBe(3);
    expect(computerViewStep(5, 4)).toBe(3);
    expect(computerViewStep(5, 3)).toBe(2);
    expect(computerViewStep(5, 2)).toBe(1);
    expect(computerViewStep(5, 1)).toBeNull();
    expect(computerViewStep(3, 3)).toBe(1);
    // Two views: «المزيد» would hold one, so they stay.
    expect(computerViewStep(2, 2)).toBeNull();
    // Never below the views the row always holds (the chosen and the home view).
    expect(computerViewStep(5, 2, 2)).toBeNull();
    expect(computerViewStep(5, 3, 2)).toBe(2);
    expect(computerViewStep(3, 3, 2)).toBeNull();
  });

  it('moves views into «المزيد» on a computer when the row wraps, the chosen one kept in the row (UI-P13M-7)', async () => {
    const { Overlay } = await import('./Overlay');
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    // The row wraps for as many measures as `wraps` says, then fits on one line.
    let wraps = 2;
    const item = (top: number) => ({ getBoundingClientRect: () => ({ top, height: 40, width: 80 }) });
    const createNodeMock = () => ({
      querySelectorAll: () => [item(0), item(wraps > 0 ? (wraps -= 1, 48) : 0)],
      getBoundingClientRect: () => ({ top: 0, height: 40, width: 600 }),
      parentElement: null,
      classList: { add() {}, remove() {}, toggle() {} },
    });
    const views = ['a', 'b', 'c', 'd', 'e'].map((key, index) => ({ key, label: `view-${key}`, count: index }));
    act(() => { renderer = create(<ListControls {...props} fitViews views={views} activeView="e" />, { createNodeMock }); });
    const labels = () => renderer!.root.findAll((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__view')).map((node) => node.findAllByType('span')[0]!.props.children);
    // Two steps: three views, then two; the chosen «e» keeps the row's last place.
    expect(labels()).toEqual(['view-a', 'view-e', 'المزيد']);
    const inSheet = (renderer!.root.findByType(Overlay).props.children as { props: { children: Array<{ key: string }> } }).props.children;
    expect(inSheet.map((button) => button.key)).toEqual(['b', 'c', 'd']);
  });

  it('keeps the chosen view and the home view in a computer row (UI-P13M-7, BW-3, UI-PROP-3)', () => {
    const views = ['a', 'b', 'c', 'd', 'e'].map((key, index) => ({ key, label: key, count: index }));
    const keys = (split: { row: Array<{ key: string }>; more: Array<{ key: string }> }) => [split.row.map((view) => view.key), split.more.map((view) => view.key)];
    expect(keys(computerViewSplit(views, 'a', 'a', 2))).toEqual([['a', 'b'], ['c', 'd', 'e']]);
    expect(keys(computerViewSplit(views, 'e', 'a', 2))).toEqual([['a', 'e'], ['b', 'c', 'd']]);
    expect(keys(computerViewSplit(views, 'e', 'c', 2))).toEqual([['c', 'e'], ['a', 'b', 'd']]);
    // The last fold still holds the home view beside the chosen one: its count is the whole list while it is
    // filtered (UI-PROP-3; the units list at 1366 hid «كل الوحدات» in «المزيد», GitHub run 48103334750).
    expect(keys(computerViewSplit(views, 'e', 'c', 1))).toEqual([['c', 'e'], ['a', 'b', 'd']]);
    expect(keys(computerViewSplit(views, 'b', 'a', 1))).toEqual([['a', 'b'], ['c', 'd', 'e']]);
    // The home view chosen: it alone.
    expect(keys(computerViewSplit(views, 'c', 'c', 1))).toEqual([['c'], ['a', 'b', 'd', 'e']]);
    // More never holds a single view, even when the kept views ask for more places than `shown`.
    expect(keys(computerViewSplit(views.slice(0, 3), 'c', 'a', 1))).toEqual([['a', 'b', 'c'], []]);
    expect(keys(computerViewSplit(views, 'b', 'a', Number.POSITIVE_INFINITY))).toEqual([['a', 'b', 'c', 'd', 'e'], []]);
  });

  // The row wraps for as many measures as `layout.wraps` says, then fits on one line. A commit that asks for a refit
  // also measures the fold it replaces once; that measure is dropped.
  const foldingRow = (layout: { wraps: number }) => () => ({
    querySelectorAll: () => {
      const item = (top: number) => ({ getBoundingClientRect: () => ({ top, height: 40, width: 80 }) });
      return [item(0), item(layout.wraps > 0 ? (layout.wraps -= 1, 48) : 0)];
    },
    getBoundingClientRect: () => ({ top: 0, height: 40, width: 600 }),
    parentElement: null,
    classList: { add() {}, remove() {}, toggle() {} },
  });
  const rowLabels = () => renderer!.root.findAll((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__view')).map((node) => node.findAllByType('span')[0]!.props.children);
  const fiveViews = ['a', 'b', 'c', 'd', 'e'].map((key, index) => ({ key, label: `view-${key}`, count: index }));
  const barClass = () => String(renderer!.root.findAll((node) => node.type === 'div' && String(node.props.className).includes('standard-list-controls__bar'))[0]!.props.className);

  it('puts the filters under the search, at any window width, only when the page asks (stacked)', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const root = (stacked?: boolean) => { act(() => { renderer = create(<ListControls {...props} stacked={stacked} views={fiveViews} activeView="a" />, { createNodeMock: foldingRow({ wraps: 0 }) }); }); return String(renderer!.root.findAllByType('div')[0]!.props.className); };
    expect(root()).toBe('standard-list-controls');
    expect(root(true)).toBe('standard-list-controls standard-list-controls--stacked');
  });

  it('keeps every view in a wrapping computer row unless the page asks to fold them (fitViews, coordinator 8 Dec 2026)', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const layout = { wraps: 99 };
    act(() => { renderer = create(<ListControls {...props} views={fiveViews} activeView="b" />, { createNodeMock: foldingRow(layout) }); });
    expect(rowLabels()).toEqual(['view-a', 'view-b', 'view-c', 'view-d', 'view-e']);
    expect(layout.wraps).toBe(99);
  });

  it('measures the computer row again when another view is chosen, so a shorter one gets the views back (BW-1)', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const layout = { wraps: 2 };
    act(() => { renderer = create(<ListControls {...props} fitViews views={fiveViews} activeView="a" />, { createNodeMock: foldingRow(layout) }); });
    expect(rowLabels()).toEqual(['view-a', 'view-b', 'المزيد']);
    // A longer view: the row needs its last fold, the home view and the chosen one.
    layout.wraps = 3;
    act(() => renderer!.update(<ListControls {...props} fitViews views={fiveViews} activeView="e" />));
    expect(rowLabels()).toEqual(['view-a', 'view-e', 'المزيد']);
    // Back to the first view: as many views as at the start, not the one the longer view left.
    layout.wraps = 3;
    act(() => renderer!.update(<ListControls {...props} fitViews views={fiveViews} activeView="a" />));
    expect(rowLabels()).toEqual(['view-a', 'view-b', 'المزيد']);
    // When even the home and chosen views wrap, the search narrows to its least width (RV-QC19-1) and the fold holds.
    layout.wraps = 4;
    act(() => renderer!.update(<ListControls {...props} fitViews views={fiveViews} activeView="d" />));
    expect(rowLabels()).toEqual(['view-a', 'view-d', 'المزيد']);
    expect(barClass()).toContain('standard-list-controls__bar--narrow-search');
    // Back to the home view: measured again with the full search.
    layout.wraps = 3;
    act(() => renderer!.update(<ListControls {...props} fitViews views={fiveViews} activeView="a" />));
    expect(rowLabels()).toEqual(['view-a', 'view-b', 'المزيد']);
    expect(barClass()).not.toContain('standard-list-controls__bar--narrow-search');
    // When even the narrow search leaves them wrapping, no fold is left: the row keeps the most views at its fewest
    // lines, with the full search (one measure more than before RV-QC19-1, for the narrow search's step).
    layout.wraps = 5;
    act(() => renderer!.update(<ListControls {...props} fitViews views={fiveViews} activeView="d" />));
    expect(rowLabels()).toEqual(['view-a', 'view-b', 'view-c', 'view-d', 'view-e']);
    expect(barClass()).not.toContain('standard-list-controls__bar--narrow-search');
  });

  it('never narrows the search of a list whose filters stand under it (stacked)', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const layout = { wraps: 4 };
    act(() => { renderer = create(<ListControls {...props} stacked fitViews views={fiveViews} activeView="d" />, { createNodeMock: foldingRow(layout) }); });
    expect(barClass()).not.toContain('standard-list-controls__bar--narrow-search');
    expect(rowLabels()).toEqual(['view-a', 'view-b', 'view-c', 'view-d', 'view-e']);
  });

  it('never brings views back while filtering on a computer, and measures again once the filters clear (UI-LVF-1, RV-LVF-1, BW-2)', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const layout = { wraps: 2 };
    const draw = (search: string, activeFilters: string[]) => <ListControls {...props} fitViews views={fiveViews} activeView="a" search={search} activeFilters={activeFilters} />;
    act(() => { renderer = create(draw('', []), { createNodeMock: foldingRow(layout) }); });
    expect(rowLabels()).toEqual(['view-a', 'view-b', 'المزيد']);
    // The first letter makes the row wrap: one view steps down.
    layout.wraps = 1;
    act(() => renderer!.update(draw('x', [])));
    expect(rowLabels()).toEqual(['view-a', 'المزيد']);
    // Two chips and «مسح الكل» wrap the row at its last step: it keeps its one view, never every view.
    layout.wraps = 100;
    act(() => renderer!.update(draw('x', ['late', 'visit'])));
    expect(rowLabels()).toEqual(['view-a', 'المزيد']);
    // Every filter cleared: measured from every view again, as at the start.
    layout.wraps = 2;
    act(() => renderer!.update(draw('', [])));
    expect(rowLabels()).toEqual(['view-a', 'view-b', 'المزيد']);
  });

  it('keeps every view on a computer when even one view leaves the row wrapping (UI-P13M-7)', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const item = (top: number) => ({ getBoundingClientRect: () => ({ top, height: 40, width: 80 }) });
    // Too many quick chips: the row wraps whatever the views do.
    const createNodeMock = () => ({
      querySelectorAll: () => [item(0), item(48)],
      getBoundingClientRect: () => ({ top: 0, height: 88, width: 600 }),
      parentElement: null,
      classList: { add() {}, remove() {}, toggle() {} },
    });
    const views = ['a', 'b', 'c', 'd', 'e'].map((key, index) => ({ key, label: `view-${key}`, count: index }));
    act(() => { renderer = create(<ListControls {...props} views={views} activeView="a" />, { createNodeMock }); });
    const labels = renderer!.root.findAll((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__view')).map((node) => node.findAllByType('span')[0]!.props.children);
    expect(labels).toEqual(['view-a', 'view-b', 'view-c', 'view-d', 'view-e']);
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

  it('keeps «مسح الكل» and the count on their own line under the row on a phone, so neither scrolls away', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    act(() => { renderer = create(<ListControls {...props} activeFilters={['late', 'visit']} />); });
    const row = renderer!.root.findByProps({ className: 'standard-list-controls__filters' });
    const summary = renderer!.root.findByProps({ className: 'standard-list-controls__summary' });
    const inside = (node: typeof row, className: string) => node.findAll((child) => String(child.props.className ?? '').includes(className)).length;
    expect(inside(row, 'standard-list-controls__count')).toBe(0);
    expect(inside(row, 'standard-list-controls__clear-all')).toBe(0);
    expect(inside(summary, 'standard-list-controls__count')).toBeGreaterThan(0);
    expect(inside(summary, 'standard-list-controls__clear-all')).toBeGreaterThan(0);
    // On a computer they close the row itself.
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    const computer = renderToStaticMarkup(<ListControls {...props} activeFilters={['late', 'visit']} />);
    expect(computer).not.toContain('standard-list-controls__summary');
    expect(computer.indexOf('standard-list-controls__count')).toBeGreaterThan(computer.indexOf('standard-list-controls__filters'));
  });

  it('«مسح الكل» counts a view other than the default and returns to it (owner decision 2026-12-06)', () => {
    const onClearFilters = vi.fn();
    const onViewChange = vi.fn();
    act(() => { renderer = create(<ListControls {...props} onClearFilters={onClearFilters} onViewChange={onViewChange} />); });
    act(() => renderer!.update(<ListControls {...props} activeView="late" activeFilters={['visit']} onClearFilters={onClearFilters} onViewChange={onViewChange} />));
    const clearAll = renderer!.root.find((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__clear-all'));
    act(() => clearAll.props.onClick({ preventDefault() {} }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
    expect(onViewChange).toHaveBeenCalledWith('today');
    // On the default view one chip is one filter: no «مسح الكل».
    expect(renderToStaticMarkup(<ListControls {...props} activeFilters={['visit']} />)).not.toContain('مسح الكل');
  });

  it('returns to a named default view, and the no-results action keeps the view', () => {
    const onViewChange = vi.fn();
    const onClearFilters = vi.fn();
    act(() => { renderer = create(<ListControls {...props} defaultView="late" activeView="today" activeFilters={['visit']} search="x" resultCount={0} onViewChange={onViewChange} onClearFilters={onClearFilters} />); });
    const empty = renderer!.root.findByProps({ className: 'standard-list-controls__empty' });
    act(() => empty.findByType('button').props.onClick({ preventDefault() {} }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
    expect(onViewChange).not.toHaveBeenCalled();
    const clearAll = renderer!.root.find((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__clear-all'));
    act(() => clearAll.props.onClick({ preventDefault() {} }));
    expect(onViewChange).toHaveBeenCalledWith('late');
  });

  it('without a named default, returns to the view the list opened with, even when it is the last one', () => {
    const views = [{ key: 'late', label: 'متأخرة', count: 2 }, { key: 'due', label: 'مستحقة', count: 3 }, { key: 'all', label: 'الكل', count: 9 }];
    const onViewChange = vi.fn();
    const at = (activeView: string, activeFilters: string[]) => <ListControls {...props} views={views} activeView={activeView} activeFilters={activeFilters} onViewChange={onViewChange} />;
    const clearAllButton = () => renderer!.root.findAll((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__clear-all'));
    act(() => { renderer = create(at('all', [])); });
    // Opened on «الكل»: one chip there is one filter, so no «مسح الكل»; it does not count «الكل» as a view filter.
    act(() => renderer!.update(at('all', ['visit'])));
    expect(clearAllButton()).toHaveLength(0);
    // On «متأخرة» with a chip, two filters: «مسح الكل» goes back to «الكل», not to the first view.
    act(() => renderer!.update(at('late', ['visit'])));
    act(() => clearAllButton()[0]!.props.onClick({ preventDefault() {} }));
    expect(onViewChange).toHaveBeenCalledWith('all');
  });

  it('keeps the start it opened with when the list is drawn again with the chosen view in the address (BW-1)', () => {
    const views = [{ key: 'late', label: 'متأخرة', count: 2 }, { key: 'due', label: 'مستحقة', count: 3 }, { key: 'all', label: 'الكل', count: 9 }];
    const onViewChange = vi.fn();
    const at = (activeView: string, activeFilters: string[]) => <ListControls {...props} views={views} activeView={activeView} activeFilters={activeFilters} onViewChange={onViewChange} />;
    const page = (search: string) => vi.stubGlobal('window', { location: { pathname: '/pm/rent', search }, matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    page('');
    act(() => { renderer = create(at('all', [])); });
    act(() => renderer!.unmount());
    // A record opened over the list and closed: the list comes back on «متأخرة», which the address now holds.
    page('?pm-rent-x-status=late');
    act(() => { renderer = create(at('late', ['visit'])); });
    const clearAll = renderer!.root.find((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__clear-all'));
    act(() => clearAll.props.onClick({ preventDefault() {} }));
    expect(onViewChange).toHaveBeenCalledWith('all');
    // Another page with the same views does not share that start: opened from a link, its first view stands in.
    act(() => renderer!.unmount());
    vi.stubGlobal('window', { location: { pathname: '/other', search: '?x-view=due' }, matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    onViewChange.mockClear();
    act(() => { renderer = create(at('due', ['visit'])); });
    const second = renderer!.root.find((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__clear-all'));
    act(() => second.props.onClick({ preventDefault() {} }));
    expect(onViewChange).toHaveBeenCalledWith('late');
  });

  it('openedView: the chosen view once the views have it; the first view when a link chose it', () => {
    const views = props.views;
    expect(openedView([], 'late', '')).toBeNull();
    expect(openedView(views, '', '')).toBeNull();
    expect(openedView(views, 'late', '')).toBe('late');
    expect(openedView(views, 'late', '?clients-view=late')).toBe('today');
    expect(openedView(views, 'late', '?other=1')).toBe('late');
  });

  it('a named default view wins over the view the list opened with', () => {
    const onViewChange = vi.fn();
    act(() => { renderer = create(<ListControls {...props} defaultView="today" activeView="late" activeFilters={['visit']} onViewChange={onViewChange} />); });
    const clearAll = renderer!.root.find((node) => node.type === 'button' && String(node.props.className).includes('standard-list-controls__clear-all'));
    act(() => clearAll.props.onClick({ preventDefault() {} }));
    expect(onViewChange).toHaveBeenCalledWith('today');
  });

  it('filtersOn counts pressed chips, sheet filters and a non-default view only', () => {
    const base = { views: props.views, activeView: 'today', activeFilters: [] as string[], quickFilters: props.quickFilters };
    expect(filtersOn(base)).toBe(0);
    expect(filtersOn({ ...base, activeFilters: ['late', 'gone'] })).toBe(1);
    expect(filtersOn({ ...base, activeView: 'late' })).toBe(1);
    expect(filtersOn({ ...base, activeView: 'unknown' })).toBe(0);
    expect(filtersOn({ ...base, extraFilters: [{ key: 'p', label: 'p', onRemove: () => undefined }] })).toBe(1);
    expect(filtersOn({ ...base, views: [], activeView: 'late' })).toBe(0);
  });
});

describe('ListControls under P13 (owner approved 7 Dec 2026)', () => {
  it('keeps search, the filter row and the count in one bar, search first (P13.S5.6)', () => {
    const html = renderToStaticMarkup(<ListControls {...props} search="أحمد" />);
    const bar = html.indexOf('standard-list-controls__bar');
    expect(bar).toBeGreaterThan(-1);
    expect(html.match(/standard-list-controls__bar"/g)).toHaveLength(1);
    expect(bar).toBeLessThan(html.indexOf('standard-list-controls__search'));
    expect(html.indexOf('standard-list-controls__search')).toBeLessThan(html.indexOf('standard-list-controls__filters"'));
    // The search keeps its label as its accessible name; only its look is hidden (the placeholder shows what to type).
    expect(html).toMatch(/<label[^>]*class="standard-field__label standard-visually-hidden">بحث في القائمة<\/label>/);
    expect(html).toContain('placeholder="الاسم أو الرقم"');
  });

  it('keeps the count in view on a list whose total shows nowhere else (P13.S8.1, BW A-1)', () => {
    const quiet = (html: string) => /standard-list-controls__count standard-list-controls__count--quiet"/.test(html);
    expect(quiet(renderToStaticMarkup(<ListControls {...props} />))).toBe(false);
    expect(quiet(renderToStaticMarkup(<ListControls {...props} activeView="late" />))).toBe(false);
    expect(renderToStaticMarkup(<ListControls {...props} views={[]} quickFilters={[]} />)).not.toContain('standard-list-controls__count-line--quiet');
  });

  it('with the total shown elsewhere, shows the count only while a search or filter is on, and keeps it for screen readers otherwise (P13.S5.6)', () => {
    const quiet = (html: string) => /standard-list-controls__count standard-list-controls__count--quiet"/.test(html);
    const total = { ...props, totalShownElsewhere: true };
    expect(quiet(renderToStaticMarkup(<ListControls {...total} />))).toBe(true);
    // A view alone is not a search or filter: its own chip carries its number.
    expect(quiet(renderToStaticMarkup(<ListControls {...total} activeView="late" />))).toBe(true);
    expect(quiet(renderToStaticMarkup(<ListControls {...total} search="أحمد" />))).toBe(false);
    expect(quiet(renderToStaticMarkup(<ListControls {...total} activeFilters={['late']} />))).toBe(false);
    expect(quiet(renderToStaticMarkup(<ListControls {...total} extraFilters={[{ key: 'p', label: 'مشروع', onRemove: () => undefined }]} />))).toBe(false);
    for (const html of [renderToStaticMarkup(<ListControls {...total} />), renderToStaticMarkup(<ListControls {...total} search="أحمد" />)]) {
      expect(html).toContain('role="status"');
      expect(html).toMatch(/النتائج: <bdi[^>]*>12<\/bdi>/);
    }
    // A list with no filter row: the count's own line is quiet too until a search is typed.
    expect(renderToStaticMarkup(<ListControls {...total} views={[]} quickFilters={[]} />)).toContain('standard-list-controls__count-line--quiet');
    const searched = renderToStaticMarkup(<ListControls {...total} views={[]} quickFilters={[]} search="أ" />);
    expect(searched).not.toContain('standard-list-controls__count-line--quiet');
    expect(searched).not.toContain('standard-list-controls__count--quiet');
  });

  it('keeps a quiet phone summary line out of sight while nothing is filtered', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    act(() => { renderer = create(<ListControls {...props} totalShownElsewhere />); });
    expect(renderer!.root.findAll((node) => node.props.className === 'standard-list-controls__summary standard-list-controls__summary--quiet')).toHaveLength(1);
    act(() => renderer!.update(<ListControls {...props} totalShownElsewhere activeFilters={['late']} />));
    expect(renderer!.root.findAll((node) => node.props.className === 'standard-list-controls__summary')).toHaveLength(1);
  });

  it('takes a pressed key-figure box as a filter without drawing it again as a chip (P13.S3.4)', () => {
    const { views: _views, activeView: _active, onViewChange: _change, ...noViews } = props;
    const quiet = (html: string) => /standard-list-controls__count standard-list-controls__count--quiet"/.test(html);
    // A list whose boxes are its filter has no views: no view group, no separator.
    const bare = renderToStaticMarkup(<ListControls {...noViews} />);
    expect(bare).not.toContain('standard-list-controls__views');
    expect(bare).not.toContain('standard-list-controls__separator');
    expect(quiet(bare)).toBe(false);
    expect(quiet(renderToStaticMarkup(<ListControls {...noViews} totalShownElsewhere />))).toBe(true);
    // The pressed box already says how many: the count waits for a narrower filter (P13.S2.2, BW A-2), and the
    // no-results message names the choice, not a search nobody typed (BW A-5).
    for (const boxed of [
      renderToStaticMarkup(<ListControls {...noViews} outsideFiltersOn={1} resultCount={0} />),
      renderToStaticMarkup(<ListControls {...noViews} totalShownElsewhere outsideFiltersOn={1} resultCount={0} />),
    ]) {
      expect(quiet(boxed)).toBe(true);
      expect(boxed).toContain('لا نتائج لهذا الاختيار.');
      expect(boxed).not.toContain('بحثاً آخر');
      expect(boxed).toContain('مسح عوامل التصفية');
      expect(boxed).not.toContain('standard-list-controls__active');
      expect(boxed).not.toContain('مسح الكل');
    }
    // A pressed box whose figure is an amount, not the row count: nothing else says how many rows match (BW B-1).
    expect(quiet(renderToStaticMarkup(<ListControls {...noViews} totalShownElsewhere outsideFiltersOn={1} outsideFigureIsCount={false} />))).toBe(false);
    // The box and one chip are two filters: the count shows, «مسح الكل» shows, and its one callback clears both.
    const both = renderToStaticMarkup(<ListControls {...noViews} totalShownElsewhere outsideFiltersOn={1} activeFilters={['late']} />);
    expect(both).toContain('مسح الكل');
    expect(quiet(both)).toBe(false);
    expect(renderToStaticMarkup(<ListControls {...noViews} outsideFiltersOn={1} search="أ" resultCount={0} />)).toContain('جرّب بحثاً آخر');
  });
});
