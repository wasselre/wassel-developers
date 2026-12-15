import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tabs, moreLabel, type TabItem } from './Tabs';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
const items: TabItem[] = [
  { key: 'details', label: 'التفاصيل', count: 4, content: <p>محتوى التفاصيل</p> },
  { key: 'activity', label: 'النشاط', count: 8, content: <p>محتوى النشاط</p> },
  { key: 'files', label: 'الملفات', count: 2, content: <p>محتوى الملفات</p> },
  { key: 'notes', label: 'الملاحظات', content: <p>محتوى الملاحظات</p> },
];

beforeEach(() => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe('Tabs', () => {
  it('uses tab roles, counts and the selected panel on computers', () => {
    const html = renderToStaticMarkup(<Tabs label="أقسام العميل" items={items} selectedKey="details" onChange={() => undefined} />);
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(4);
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('محتوى التفاصيل');
  });

  it('keeps a pending count\'s place with an empty pill and no figure', () => {
    const pending = items.map((item) => ({ ...item, count: undefined, countPending: true }));
    const html = renderToStaticMarkup(<Tabs label="أقسام العميل" items={pending} selectedKey="details" onChange={() => undefined} />);
    expect(html.match(/standard-tabs__count--pending/g)?.length).toBeGreaterThan(0);
    expect(html).not.toMatch(/standard-tabs__count">\d/);
  });

  it('moves with arrow keys', () => {
    const onChange = vi.fn();
    act(() => { renderer = create(<Tabs label="أقسام العميل" items={items.slice(0, 3)} selectedKey="details" onChange={onChange} />); });
    const first = renderer!.root.findAllByProps({ role: 'tab' })[0]!;
    act(() => first.props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} }));
    expect(onChange).toHaveBeenCalledWith('activity');
  });

  it('limits phones to three tabs plus More', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    const html = renderToStaticMarkup(<Tabs label="أقسام العميل" items={items} selectedKey="details" onChange={() => undefined} />);
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toContain('المزيد');
    expect(html).toContain('aria-haspopup="dialog"');
    // One section in More is «قسم واحد», never «1 أقسام» (RV-D2).
    expect(html).toContain('aria-label="المزيد: قسم واحد"');
  });

  it('names how many sections More holds in the right number form (RV-D2)', () => {
    expect(moreLabel('ar', 1)).toBe('المزيد: قسم واحد');
    expect(moreLabel('ar', 2)).toBe('المزيد: قسمان');
    expect(moreLabel('ar', 3)).toBe('المزيد: 3 أقسام');
    expect(moreLabel('ar', 10)).toBe('المزيد: 10 أقسام');
    expect(moreLabel('ar', 11)).toBe('المزيد: 11 قسماً');
    expect(moreLabel('en', 1)).toBe('More: 1 section');
    expect(moreLabel('en', 4)).toBe('More: 4 sections');
  });

  it('steps back down when a widened phone bar narrows again (BW-POL-1, RV-POL-2)', () => {
    const listeners: Record<string, () => void> = {};
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
      addEventListener: (type: string, listener: () => void) => { listeners[type] = listener; },
      removeEventListener: vi.fn(),
    });
    // The tab list overflows for as many measures as `tooWide` says, then fits.
    let tooWide = 0;
    const createNodeMock = () => ({
      get scrollWidth() { return tooWide > 0 ? (tooWide -= 1, 300) : 100; },
      clientWidth: 200,
      getBoundingClientRect: () => ({ width: 200 }),
    });
    act(() => { renderer = create(<Tabs label="أقسام العميل" items={items} selectedKey="details" onChange={() => undefined} />, { createNodeMock }); });
    const shown = () => renderer!.root.findAll((node) => typeof node.type === 'string' && node.props.role === 'tab').length;
    expect(shown()).toBe(3);
    // Narrower again while three tabs show: the bar is measured once more and gives the third tab to More.
    tooWide = 1;
    act(() => listeners.resize?.());
    expect(shown()).toBe(2);
    expect(renderer!.root.findAll((node) => typeof node.type === 'string' && node.props['aria-label'] === 'المزيد: قسمان')).toHaveLength(1);
    // Wider again: the third tab comes back.
    act(() => listeners.resize?.());
    expect(shown()).toBe(3);
  });

  it('restores a selected tab from the URL query', () => {
    const onChange = vi.fn();
    vi.stubGlobal('window', {
      location: { search: '?section=files', href: 'https://app.invalid/?section=files', pathname: '/', hash: '' },
      history: { replaceState: vi.fn(), state: null },
      matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    act(() => { renderer = create(<Tabs label="أقسام العميل" items={items} selectedKey="details" onChange={onChange} urlKey="section" />); });
    expect(onChange).toHaveBeenCalledWith('files');
  });
});
