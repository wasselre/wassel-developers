import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewSwitch, viewSwitchKeyTarget, viewSwitchTabId, type ViewSwitchItem } from './ViewSwitch';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

const items: ViewSwitchItem[] = [{ key: 'buildings', label: 'المباني', count: 2 }, { key: 'units', label: 'كل الوحدات', count: 5 }, { key: 'map', label: 'الخريطة' }];

describe('ViewSwitch (P13.S1.6)', () => {
  it('is a named tab list whose tabs control the page’s view panel', () => {
    const html = renderToStaticMarkup(<ViewSwitch label="عرض الأملاك" items={items} value="units" onChange={() => undefined} id="props" panelId="props-panel" />);
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="عرض الأملاك"');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html.match(/aria-controls="props-panel"/g)).toHaveLength(3);
    expect(html).toContain(`id="${viewSwitchTabId('props', 'units')}" type="button" role="tab" aria-selected="true"`);
    // A count shows only when known: never a false zero.
    expect(html.match(/standard-view-switch__count/g)).toHaveLength(2);
  });

  it('keeps one tab in the Tab order (the chosen one), and falls back to the first for an unknown value', () => {
    act(() => { renderer = create(<ViewSwitch label="عرض" items={items} value="nope" onChange={() => undefined} id="v" panelId="p" />); });
    const tabs = renderer!.root.findAllByProps({ role: 'tab' });
    expect(tabs.map((tab) => tab.props.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs.map((tab) => tab.props['aria-selected'])).toEqual([true, false, false]);
  });

  it('moves with the arrows in reading direction, and Home and End jump', () => {
    // Arabic: the next tab is to the left.
    expect(viewSwitchKeyTarget('ArrowLeft', 0, 3, true)).toBe(1);
    expect(viewSwitchKeyTarget('ArrowRight', 0, 3, true)).toBe(2);
    expect(viewSwitchKeyTarget('ArrowRight', 0, 3, false)).toBe(1);
    expect(viewSwitchKeyTarget('ArrowDown', 2, 3, true)).toBe(0);
    expect(viewSwitchKeyTarget('Home', 2, 3, true)).toBe(0);
    expect(viewSwitchKeyTarget('End', 0, 3, true)).toBe(2);
    expect(viewSwitchKeyTarget('Enter', 0, 3, true)).toBeNull();
  });

  it('chooses a view on click and on an arrow key', () => {
    const onChange = vi.fn();
    act(() => { renderer = create(<ViewSwitch label="عرض" items={items} value="buildings" onChange={onChange} id="v" panelId="p" />); });
    const tabs = renderer!.root.findAllByProps({ role: 'tab' });
    act(() => tabs[1]!.props.onClick());
    expect(onChange).toHaveBeenLastCalledWith('units');
    const preventDefault = vi.fn();
    act(() => tabs[0]!.props.onKeyDown({ key: 'ArrowLeft', preventDefault }));
    expect(preventDefault).toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith('units');
  });

  it('draws nothing without views', () => {
    expect(renderToStaticMarkup(<ViewSwitch label="عرض" items={[]} value="" onChange={() => undefined} id="v" panelId="p" />)).toBe('');
  });
});
