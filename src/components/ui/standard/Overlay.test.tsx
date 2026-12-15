import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextField } from './Field';
import { Overlay } from './Overlay';
import { PickerPanel } from './PickerPanel';
import { ListControls } from './ListControls';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

vi.mock('react-dom', async (original) => ({
  ...await original<typeof import('react-dom')>(),
  createPortal: (children: unknown) => children,
}));

/** A stand-in DOM node: enough of HTMLElement for the overlay's initial focus to read and focus. */
class FakeElement {
  attributes = new Map<string, string>();
  tabIndex = 0;
  isConnected = true;
  danger = false;
  constructor(public tag: string) {}
  focus = vi.fn();
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  getClientRects() { return [{}]; }
  matches(selector: string) { return this.danger && selector === '[data-tone="danger"]'; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest() { return null; }
  // What a filter row measures on a phone (ListControls).
  classList = { remove() {}, toggle() {}, add() {}, contains: () => false };
  scrollHeight = 0; scrollWidth = 0; clientWidth = 0; offsetHeight = 44;
}

let renderer: ReactTestRenderer | null = null;
let nodes: FakeElement[] = [];
/** The header's ✕, the first control in the sheet (createNodeMock only reaches elements with a ref). */
let closeButton = new FakeElement('button');
/** Controls the fake surface lists before the ✕ (a danger main action, say). */
let leadingControls: FakeElement[] = [];
const narrow = { value: true };
const listeners = new Map<string, (event: { key: string; defaultPrevented?: boolean; preventDefault: () => void; stopPropagation: () => void }) => void>();

function nodeFor(element: { type: unknown; props: Record<string, unknown> }) {
  const node = new FakeElement(String(element.type));
  if (element.props['data-overlay-initial-focus']) node.setAttribute('data-overlay-initial-focus', '');
  if (element.props.role === 'dialog') {
    // The surface finds the marked element among everything drawn, else the first control (the ✕ close button).
    Object.assign(node, {
      querySelector: (selector: string) => (selector === '[data-overlay-initial-focus]'
        ? nodes.find((candidate) => candidate.hasAttribute('data-overlay-initial-focus')) ?? null
        : null),
      querySelectorAll: () => [...leadingControls, closeButton, ...nodes.filter((candidate) => ['input', 'textarea'].includes(candidate.tag))],
      contains: () => true,
    });
  }
  nodes.push(node);
  return node;
}

beforeEach(() => {
  nodes = [];
  closeButton = new FakeElement('button');
  leadingControls = [];
  narrow.value = true;
  listeners.clear();
  vi.stubGlobal('window', Object.assign(globalThis, {
    matchMedia: () => ({ matches: narrow.value, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  }));
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('document', {
    activeElement: null,
    body: { style: { overflow: '' } },
    addEventListener: vi.fn((type: string, listener: never) => { listeners.set(type, listener); }),
    removeEventListener: vi.fn(),
  });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe('Overlay initial focus', () => {
  it('opens a long-text sheet on its multiline TextField, not on ✕ (UI-LEGAL-7)', async () => {
    const mark = (node: HTMLInputElement | HTMLTextAreaElement | null) => node?.setAttribute('data-overlay-initial-focus', '');
    await act(async () => {
      renderer = create(
        <Overlay open onClose={() => undefined} title="ملاحظة قانونية">
          <TextField label="نص الملاحظة" value="" onChange={() => undefined} textarea inputRef={mark} />
        </Overlay>,
        { createNodeMock: nodeFor },
      );
    });
    const textarea = nodes.find((node) => node.tag === 'textarea');
    expect(textarea).toBeDefined();
    expect(textarea!.hasAttribute('data-overlay-initial-focus')).toBe(true);
    expect(textarea!.focus).toHaveBeenCalledTimes(1);
    expect(closeButton.focus).not.toHaveBeenCalled();
  });

  it('passes the text area to an object ref as well', async () => {
    const ref: { current: HTMLInputElement | HTMLTextAreaElement | null } = { current: null };
    await act(async () => {
      renderer = create(<TextField label="نص الملاحظة" value="" onChange={() => undefined} textarea inputRef={ref} />, { createNodeMock: nodeFor });
    });
    expect((ref.current as unknown as FakeElement).tag).toBe('textarea');
  });
});

describe('Overlay size="wide"', () => {
  const surfaceClass = () => String(renderer!.root.findByProps({ role: 'dialog' }).props.className);

  it('is a wide centred card on a computer', async () => {
    narrow.value = false;
    await act(async () => {
      renderer = create(<Overlay open onClose={() => undefined} title="وحدات المشروع" size="wide"><p>الوحدات</p></Overlay>, { createNodeMock: nodeFor });
    });
    expect(surfaceClass()).toContain('standard-overlay__surface--dialog');
    expect(surfaceClass()).toContain('standard-overlay__surface--wide');
  });

  it('is full-screen on a phone, whatever phonePresentation says', async () => {
    await act(async () => {
      renderer = create(<Overlay open onClose={() => undefined} title="وحدات المشروع" size="wide" phonePresentation="sheet"><p>الوحدات</p></Overlay>, { createNodeMock: nodeFor });
    });
    expect(surfaceClass()).toContain('standard-overlay__surface--full-screen');
    expect(surfaceClass()).not.toContain('--wide');
  });

  it('leaves the default size unchanged', async () => {
    narrow.value = false;
    await act(async () => {
      renderer = create(<Overlay open onClose={() => undefined} title="ملاحظة"><p>نص</p></Overlay>, { createNodeMock: nodeFor });
    });
    expect(surfaceClass()).toBe('standard-overlay__surface standard-overlay__surface--dialog');
  });
});

describe('Overlay danger main action', () => {
  it('draws the main action in the danger tone and never starts focus on it', async () => {
    const danger = new FakeElement('button');
    danger.danger = true;
    leadingControls = [danger];
    await act(async () => {
      renderer = create(
        <Overlay open onClose={() => undefined} title="إنهاء اليوم" primary={{ label: 'إنهاء اليوم', tone: 'danger', initialFocus: true, onClick: () => undefined }}>
          <p>لا يمكن التراجع</p>
        </Overlay>,
        { createNodeMock: nodeFor },
      );
    });
    const button = renderer!.root.findAll((node) => node.type === 'button' && node.props['data-tone'] === 'danger')[0]!;
    expect(button.props['data-overlay-initial-focus']).toBeUndefined();
    expect(danger.focus).not.toHaveBeenCalled();
    expect(closeButton.focus).toHaveBeenCalledTimes(1);
  });

  it('shows the acknowledged primary save result for two seconds and reports when it ends', async () => {
    vi.useFakeTimers();
    const ended = vi.fn();
    try {
      await act(async () => { renderer = create(<Overlay open onClose={() => undefined} title="حفظ الشخص"
        primary={{ label: 'حفظ البيانات', onClick: () => undefined, result: 'saved', onResultEnd: ended }}><p>تمت الاستجابة من الخادم</p></Overlay>, { createNodeMock: nodeFor }); });
      expect(JSON.stringify(renderer!.toJSON())).toContain('تم الحفظ');
      await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
      expect(ended).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(ended).toHaveBeenCalledTimes(1);
      expect(renderer!.root.find((node) => node.type === 'button' && node.props['data-tone'] === 'main').props['data-result']).toBeUndefined();
      expect(renderer!.root.find((node) => node.type === 'span' && node.props.className === 'standard-button__result').props['aria-hidden']).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('keeps the main tone by default', async () => {
    await act(async () => {
      renderer = create(<Overlay open onClose={() => undefined} title="حفظ" primary={{ label: 'حفظ', onClick: () => undefined }}><p>نص</p></Overlay>, { createNodeMock: nodeFor });
    });
    expect(renderer!.root.findAll((node) => node.type === 'button' && node.props['data-tone'] === 'main')).toHaveLength(1);
  });
});

describe('Overlay suspend (an old dialog above it)', () => {
  const escape = () => {
    const event = { key: 'Escape', defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    listeners.get('keydown')!(event);
    return event;
  };
  const root = () => renderer!.root.find((node) => node.type === 'div' && String(node.props.className).startsWith('standard-overlay standard-overlay--'));

  it('hides itself, ignores Escape while the old dialog is open, then returns focus and Escape', async () => {
    const onClose = vi.fn();
    const sheet = (suspend: boolean) => (
      <Overlay open onClose={onClose} title="المشروع" suspend={suspend}>
        <TextField label="ملاحظة" value="" onChange={() => undefined} />
      </Overlay>
    );
    await act(async () => { renderer = create(sheet(false), { createNodeMock: nodeFor }); });
    expect(root().props['data-suspended']).toBeUndefined();
    const input = nodes.find((node) => node.tag === 'input')!;
    (document as unknown as { activeElement: unknown }).activeElement = input;

    await act(async () => { renderer!.update(sheet(true)); });
    expect(root().props['data-suspended']).toBe(true);
    expect(root().props['aria-hidden']).toBe(true);
    const ignored = escape();
    expect(ignored.preventDefault).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // The old dialog closes and hands focus to its own opener, outside the overlay.
    (document as unknown as { activeElement: unknown }).activeElement = null;
    input.focus.mockClear();
    await act(async () => { renderer!.update(sheet(false)); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(root().props['data-suspended']).toBeUndefined();
    expect(input.focus).toHaveBeenCalledTimes(1);
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Overlay layers: a picker opened inside a picker\'s sheet (RV6-2 at 390)', () => {
  const embedded = (name: string) => renderer!.root.find((node) => node.type === 'div'
    && String(node.props.className).startsWith('standard-picker-panel__embedded')
    && node.findAll((child) => child.props['data-name'] === name).length > 0
    && !node.findAll((child) => child !== node && child.type === 'div' && String(child.props.className).startsWith('standard-picker-panel__embedded')
      && child.findAll((inner) => inner.props['data-name'] === name).length > 0).length);
  const title = () => renderer!.root.find((node) => node.type === 'h2').props.children;
  const ref = { current: null };

  it('stacks the inner sheet on the outer one, keeps the outer one mounted, and returns to it when the inner one closes', async () => {
    const closeUnit = vi.fn();
    const closeBuilding = vi.fn();
    const sheet = (buildingOpen: boolean) => (
      <Overlay open onClose={() => undefined} title="استفسار جديد">
        <PickerPanel open onClose={closeUnit} title="الوحدة" containerRef={ref}>
          <span data-name="unit-form">وحدة جديدة</span>
          <PickerPanel open={buildingOpen} onClose={closeBuilding} title="المبنى" containerRef={ref}>
            <span data-name="buildings">برج تجريبي</span>
          </PickerPanel>
        </PickerPanel>
      </Overlay>
    );
    await act(async () => { renderer = create(sheet(false), { createNodeMock: nodeFor }); });
    expect(title()).toBe('الوحدة');
    expect(embedded('unit-form').props.hidden).toBe(false);

    await act(async () => { renderer!.update(sheet(true)); });
    expect(closeUnit).not.toHaveBeenCalled();
    expect(title()).toBe('المبنى');
    expect(embedded('buildings').props.hidden).toBe(false);
    expect(embedded('unit-form').props.hidden).toBe(true);

    await act(async () => { renderer!.update(sheet(false)); });
    expect(closeUnit).not.toHaveBeenCalled();
    expect(title()).toBe('الوحدة');
    expect(embedded('unit-form').props.hidden).toBe(false);
  });

  it('still replaces a picker that was not opened from inside it (one field at a time)', async () => {
    const closeFirst = vi.fn();
    const sheet = (secondOpen: boolean) => (
      <Overlay open onClose={() => undefined} title="استفسار جديد">
        <PickerPanel open onClose={closeFirst} title="الوحدة" containerRef={ref}><span data-name="first">١</span></PickerPanel>
        <PickerPanel open={secondOpen} onClose={() => undefined} title="المصدر" containerRef={ref}><span data-name="second">٢</span></PickerPanel>
      </Overlay>
    );
    await act(async () => { renderer = create(sheet(false), { createNodeMock: nodeFor }); });
    await act(async () => { renderer!.update(sheet(true)); });
    expect(closeFirst).toHaveBeenCalledTimes(1);
    expect(title()).toBe('المصدر');
  });
});

describe('a filter row inside a sheet', () => {
  const views = Array.from({ length: 6 }, (_, index) => ({ key: `v${index}`, label: `عرض ${index}`, count: index }));
  const sheet = (onViewChange: (key: string) => void) => (
    <Overlay open onClose={() => undefined} title="النتائج">
      <ListControls views={views} activeView="v0" onViewChange={onViewChange} search="" onSearchChange={() => undefined}
        quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} resultCount={6} onClearFilters={() => undefined} />
    </Overlay>
  );
  const title = () => renderer!.root.find((node) => node.type === 'h2').props.children;
  const more = () => renderer!.root.find((node) => node.type === 'button' && node.findAll((child) => child.children.includes('المزيد')).length > 0);

  it('opens «المزيد» as a layer of the open sheet, and a view picked there closes it back to the sheet', async () => {
    const onViewChange = vi.fn();
    await act(async () => { renderer = create(sheet(onViewChange), { createNodeMock: nodeFor }); });
    expect(title()).toBe('النتائج');
    await act(async () => { more().props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    expect(title()).toBe('العروض الأخرى');
    // The header's button goes back to the sheet, and says so (OWNER-UI-RULES 14, B5.4).
    expect(renderer!.root.findAll((node) => node.type === 'button' && node.props['aria-label'] === 'رجوع').length).toBeGreaterThan(0);
    const inLayer = renderer!.root.findAll((node) => node.type === 'button' && node.props['data-view-key'] === 'v5');
    expect(inLayer.length).toBeGreaterThan(0);
    await act(async () => { inLayer[inLayer.length - 1]!.props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    expect(onViewChange).toHaveBeenCalledWith('v5');
    expect(title()).toBe('النتائج');
  });
});
