import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionsMenu, menuKeyTarget, menuPlacement, type ActionsMenuItem } from './ActionsMenu';

const language = { value: 'ar' };
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));

vi.mock('react-dom', async (original) => ({
  ...await original<typeof import('react-dom')>(),
  createPortal: (children: unknown) => children,
}));

/** Enough of an element for focus, placement and the outside-press check. */
class FakeElement {
  attributes = new Map<string, string>();
  tabIndex = 0;
  isConnected = true;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  offsetWidth = 240;
  offsetHeight = 120;
  constructor(public tag: string, public props: Record<string, unknown>) {}
  focus = vi.fn();
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  getClientRects() { return [{}]; }
  getBoundingClientRect() { return { top: 100, bottom: 140, left: 600, right: 760, width: 160, height: 40 }; }
  matches() { return false; }
  contains() { return false; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}

let renderer: ReactTestRenderer | null = null;
let nodes: FakeElement[] = [];
const narrow = { value: false };
const listeners = new Map<string, (event: unknown) => void>();

function nodeFor(element: { type: unknown; props: Record<string, unknown> }) {
  const node = new FakeElement(String(element.type), element.props);
  if (element.props['data-overlay-initial-focus']) node.setAttribute('data-overlay-initial-focus', '');
  if (element.props.role === 'dialog') {
    Object.assign(node, {
      querySelector: (selector: string) => (selector === '[data-overlay-initial-focus]'
        ? nodes.find((candidate) => candidate.hasAttribute('data-overlay-initial-focus')) ?? null
        : null),
      contains: () => true,
    });
  }
  nodes.push(node);
  return node;
}

const items: ActionsMenuItem[] = [
  { key: 'statement', label: 'كشف حساب', onClick: vi.fn() },
  { key: 'end', label: 'إنهاء العقد', onClick: vi.fn(), disabledReason: 'يُنهى العقد بعد تسوية الدفعات المتأخرة' },
  { key: 'renew', label: 'تجديد', onClick: vi.fn() },
];

beforeEach(() => {
  nodes = [];
  narrow.value = false;
  language.value = 'ar';
  listeners.clear();
  for (const item of items) (item.onClick as ReturnType<typeof vi.fn>).mockClear();
  vi.useFakeTimers();
  vi.stubGlobal('window', Object.assign(globalThis, {
    matchMedia: () => ({ matches: narrow.value, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    innerWidth: 1366,
    innerHeight: 900,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('Node', FakeElement);
  vi.stubGlobal('document', {
    activeElement: null,
    body: { style: { overflow: '' } },
    documentElement: { clientWidth: 1366, style: { setProperty: vi.fn(), removeProperty: vi.fn() } },
    addEventListener: vi.fn((type: string, listener: (event: unknown) => void) => { listeners.set(type, listener); }),
    removeEventListener: vi.fn(),
  });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(element: React.ReactElement) {
  act(() => { renderer = create(element, { createNodeMock: nodeFor }); });
  return renderer!.root;
}
const trigger = (root: ReactTestInstance) => root.findByProps({ className: 'standard-button standard-button--secondary standard-actions-menu__trigger' });
const menuItems = (root: ReactTestInstance) => root.findAll((node) => node.type === 'button' && node.props.role === 'menuitem');
const key = (name: string) => ({ key: name, preventDefault: vi.fn(), stopPropagation: vi.fn() });
const itemNodes = () => nodes.filter((node) => node.props.role === 'menuitem');

describe('ActionsMenu', () => {
  it('is one real secondary button «إجراءات أخرى» and draws nothing for no items', () => {
    const html = renderToStaticMarkup(<ActionsMenu items={items} />);
    expect(html).toContain('<button');
    expect(html).toContain('إجراءات أخرى');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('standard-button--secondary');
    expect(html).not.toContain('role="menu"');
    expect(renderToStaticMarkup(<ActionsMenu items={[]} />)).toBe('');
  });

  it('says "More actions" in English and takes a row-specific accessible name', () => {
    language.value = 'en';
    const html = renderToStaticMarkup(<ActionsMenu items={items} ariaLabel="More actions for lease 1042" />);
    expect(html).toContain('More actions');
    expect(html).toContain('aria-label="More actions for lease 1042"');
    expect(html).toContain('dir="ltr"');
  });

  it('compact (PageTop on a row that would wrap, UI-P13R8-3) shows the ⋯ icon alone and keeps its words as name and tooltip', () => {
    language.value = 'en';
    const html = renderToStaticMarkup(<ActionsMenu items={items} compact />);
    expect(html).toContain('standard-icon-button');
    expect(html).toContain('title="More actions"');
    expect(html).toContain('<span class="standard-visually-hidden">More actions</span>');
    expect(html).toContain('aria-haspopup="menu"');
    const full = renderToStaticMarkup(<ActionsMenu items={items} />);
    expect(full).not.toContain('standard-icon-button');
    expect(full).not.toContain('title=');
  });

  it('opens a menu listing every item, a greyed one with its reason (owner decision 2026-12-06 on P1.5)', () => {
    const root = render(<ActionsMenu items={items} />);
    act(() => trigger(root).props.onClick());
    const menu = root.findByProps({ role: 'menu' });
    expect(menu.props['aria-label']).toBe('إجراءات أخرى');
    expect(trigger(root).props['aria-expanded']).toBe(true);
    expect(trigger(root).props['aria-controls']).toBe(menu.props.id);
    const listed = menuItems(root);
    expect(listed).toHaveLength(3);
    const greyed = listed[1]!;
    expect(greyed.props['aria-disabled']).toBe(true);
    expect(greyed.props.disabled).toBeUndefined();
    const reason = greyed.findByProps({ className: 'standard-actions-menu__reason' });
    expect(reason.props.children).toBe('يُنهى العقد بعد تسوية الدفعات المتأخرة');
    expect(greyed.props['aria-describedby']).toBe(reason.props.id);
    expect(listed[0]!.props['aria-describedby']).toBeUndefined();
    // Focus starts on the first item, and only it is in the Tab order.
    expect(itemNodes()[0]!.focus).toHaveBeenCalled();
    expect(itemNodes()[1]!.focus).not.toHaveBeenCalled();
    expect(listed.map((item) => item.props.tabIndex)).toEqual([0, -1, -1]);
  });

  it('runs an item, closes and gives focus back to the button; a greyed item does nothing', () => {
    const root = render(<ActionsMenu items={items} />);
    act(() => trigger(root).props.onClick());
    act(() => menuItems(root)[1]!.props.onClick());
    expect(items[1]!.onClick).not.toHaveBeenCalled();
    expect(root.findAllByProps({ role: 'menu' })).toHaveLength(1);
    act(() => menuItems(root)[2]!.props.onClick());
    expect(items[2]!.onClick).toHaveBeenCalledTimes(1);
    expect(root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    const button = nodes.find((node) => node.tag === 'button' && node.props['aria-haspopup'] === 'menu')!;
    expect(button.focus).toHaveBeenCalled();
  });

  it('moves with the arrows (wrapping), Home and End, and visits greyed items so their reason can be read', () => {
    const root = render(<ActionsMenu items={items} />);
    act(() => trigger(root).props.onClick());
    const menu = () => root.findByProps({ role: 'menu' });
    act(() => menu().props.onKeyDown(key('ArrowDown')));
    expect(menuItems(root).map((item) => item.props.tabIndex)).toEqual([-1, 0, -1]);
    act(() => menu().props.onKeyDown(key('End')));
    expect(menuItems(root)[2]!.props.tabIndex).toBe(0);
    act(() => menu().props.onKeyDown(key('ArrowDown')));
    expect(menuItems(root)[0]!.props.tabIndex).toBe(0);
    act(() => menu().props.onKeyDown(key('ArrowUp')));
    expect(menuItems(root)[2]!.props.tabIndex).toBe(0);
    act(() => menu().props.onKeyDown(key('Home')));
    expect(menuItems(root)[0]!.props.tabIndex).toBe(0);
  });

  it('closes on Escape with focus back on the button, and on Tab', () => {
    const root = render(<ActionsMenu items={items} />);
    const button = () => nodes.find((node) => node.tag === 'button' && node.props['aria-haspopup'] === 'menu')!;
    act(() => trigger(root).props.onClick());
    const escape = key('Escape');
    act(() => root.findByProps({ role: 'menu' }).props.onKeyDown(escape));
    expect(escape.preventDefault).toHaveBeenCalled();
    expect(root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    expect(button().focus).toHaveBeenCalledTimes(1);
    act(() => trigger(root).props.onClick());
    const tab = key('Tab');
    act(() => root.findByProps({ role: 'menu' }).props.onKeyDown(tab));
    expect(tab.preventDefault).not.toHaveBeenCalled();
    expect(root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    expect(button().focus).toHaveBeenCalledTimes(2);
  });

  it('opens from the keyboard: ArrowDown on the first item, ArrowUp on the last', () => {
    const root = render(<ActionsMenu items={items} />);
    act(() => trigger(root).props.onKeyDown(key('ArrowUp')));
    expect(menuItems(root)[2]!.props.tabIndex).toBe(0);
    act(() => root.findByProps({ role: 'menu' }).props.onKeyDown(key('Escape')));
    act(() => trigger(root).props.onKeyDown(key('ArrowDown')));
    expect(menuItems(root)[0]!.props.tabIndex).toBe(0);
  });

  it('closes when the person presses outside it', () => {
    const root = render(<ActionsMenu items={items} />);
    act(() => trigger(root).props.onClick());
    const outside = new FakeElement('main', {});
    act(() => listeners.get('pointerdown')!({ target: outside }));
    expect(root.findAllByProps({ role: 'menu' })).toHaveLength(0);
  });

  it('is a bottom sheet on a phone, opening on the first item and running the action after the sheet closes', () => {
    narrow.value = true;
    const root = render(<ActionsMenu items={items} />);
    expect(trigger(root).props['aria-haspopup']).toBe('dialog');
    act(() => trigger(root).props.onClick());
    const dialog = root.findByProps({ role: 'dialog' });
    expect(String(dialog.props.className)).toContain('standard-overlay__surface--sheet');
    const sheet = root.findByProps({ role: 'menu' });
    expect(sheet.props.className).toBe('standard-actions-menu__sheet');
    expect(menuItems(root)[0]!.props['data-overlay-initial-focus']).toBe(true);
    expect(menuItems(root)[1]!.props['aria-disabled']).toBe(true);
    act(() => menuItems(root)[0]!.props.onClick());
    expect(root.findAllByProps({ role: 'menu' })).toHaveLength(0);
    expect(items[0]!.onClick).not.toHaveBeenCalled();
    act(() => { vi.runAllTimers(); });
    expect(items[0]!.onClick).toHaveBeenCalledTimes(1);
  });
});

describe('menuKeyTarget', () => {
  it('wraps the arrows and jumps with Home and End', () => {
    expect(menuKeyTarget('ArrowDown', 2, 3)).toBe(0);
    expect(menuKeyTarget('ArrowUp', 0, 3)).toBe(2);
    expect(menuKeyTarget('Home', 2, 3)).toBe(0);
    expect(menuKeyTarget('End', 0, 3)).toBe(2);
    expect(menuKeyTarget('a', 0, 3)).toBeNull();
    expect(menuKeyTarget('ArrowDown', 0, 0)).toBeNull();
  });
});

describe('menuPlacement', () => {
  const screen = { width: 1366, height: 900 };
  it('sits under the button with its inline-end edge on the button’s (left in Arabic, right in English)', () => {
    const button = { top: 100, bottom: 140, left: 600, right: 760 };
    expect(menuPlacement(button, { width: 240, height: 120 }, screen, true)).toEqual({ top: 144, left: 600 });
    expect(menuPlacement(button, { width: 240, height: 120 }, screen, false)).toEqual({ top: 144, left: 520 });
  });

  it('stays 8 px inside the screen and opens upwards when there is no room below', () => {
    expect(menuPlacement({ top: 100, bottom: 140, left: 1300, right: 1360 }, { width: 240, height: 120 }, screen, true).left).toBe(1118);
    expect(menuPlacement({ top: 100, bottom: 140, left: 0, right: 60 }, { width: 240, height: 120 }, screen, false).left).toBe(8);
    expect(menuPlacement({ top: 820, bottom: 860, left: 600, right: 760 }, { width: 240, height: 120 }, screen, true).top).toBe(696);
  });
});
