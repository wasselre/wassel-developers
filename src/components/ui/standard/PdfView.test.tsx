import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PdfView from './PdfView';
import { UserFacingError } from './UserFacingError';

const language = vi.hoisted(() => ({ value: 'ar' }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));

const pdf = vi.hoisted(() => ({ getDocument: vi.fn(), GlobalWorkerOptions: { workerSrc: '' } }));
vi.mock('pdfjs-dist', () => pdf);

let renderer: ReactTestRenderer | null = null;

type Node = ReactTestRenderer['root'];
const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));
const text = () => textOf(renderer!.root);
const json = () => JSON.stringify(renderer!.toJSON());

function loading(promise: Promise<unknown>) {
  return { promise, destroy: vi.fn(async () => undefined) };
}

function page(render = () => ({ promise: Promise.resolve(), cancel: vi.fn() })) {
  return {
    getViewport: ({ scale }: { scale: number }) => ({ width: 420 * scale, height: 297 * scale }),
    render: vi.fn(render),
  };
}

function documentWith(pages: number, proxy = page()) {
  return { numPages: pages, getPage: vi.fn(async () => proxy) };
}

const nodes = {
  createNodeMock: (element: { type: unknown }) => (element.type === 'canvas'
    ? { getContext: () => ({}), width: 0, height: 0 }
    : { clientWidth: 358, clientHeight: 600, scrollTop: 0, querySelectorAll: () => [] }),
};

async function mount() {
  await act(async () => { renderer = create(<PdfView url="blob:quote" name="عرض سعر.pdf" />, nodes); });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  language.value = 'ar';
  pdf.getDocument.mockReset();
  vi.useFakeTimers();
  vi.stubGlobal('window', Object.assign(globalThis, {
    matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PdfView', () => {
  it('shows loading shapes while the PDF opens, never a spinner', async () => {
    pdf.getDocument.mockReturnValue(loading(new Promise(() => undefined)));
    await mount();
    act(() => { vi.advanceTimersByTime(300); });
    expect(renderer!.root.findByProps({ 'aria-busy': 'true' })).toBeTruthy();
    expect(text()).toContain('جارٍ فتح عرض سعر.pdf');
    expect(json()).not.toMatch(/spin/);
    expect(pdf.getDocument).toHaveBeenCalledWith({ url: 'blob:quote' });
  });

  it('draws the pages with the standard toolbar and changes the view size', async () => {
    const proxy = page();
    pdf.getDocument.mockReturnValue(loading(Promise.resolve(documentWith(2, proxy))));
    await mount();
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('صفحة 1 من 2');
    expect(text()).toContain('100%');
    const zoomOut = renderer!.root.findByProps({ 'aria-label': 'تصغير' });
    const zoomIn = renderer!.root.findByProps({ 'aria-label': 'تكبير' });
    expect(zoomOut.props.className).toContain('standard-icon-button');
    expect(zoomIn.props.className).toContain('standard-icon-button');
    expect(proxy.render).toHaveBeenCalledTimes(2);
    expect(renderer!.root.findAll((node) => node.props['data-drawn'] === true)).toHaveLength(2);
    const canvas = renderer!.root.findByProps({ 'aria-label': 'الصفحة 2 من 2' });
    expect(canvas.type).toBe('canvas');
    // Canvas text follows the element's direction, so the page is drawn left to right inside the Arabic app.
    expect(canvas.props.dir).toBe('ltr');
    await act(async () => { zoomIn.props.onClick(); });
    expect(text()).toContain('125%');
    // The page fits the area at 100%: 358 px less the padding and border.
    expect(renderer!.root.findAll((node) => node.props['data-page'] === 1)[0]!.props.style.inlineSize).toBe(`${(358 - 34) * 1.25}px`);
  });

  it('shows the failed state with a plain message, never the technical one, and opens again on retry', async () => {
    pdf.getDocument.mockReturnValueOnce(loading(Promise.reject(new Error('Setting up fake worker failed: /Users/someone/node_modules'))));
    await mount();
    expect(text()).toContain('تعذّر عرض الملف هنا. الملف ما زال محفوظاً: أعد المحاولة أو نزّله.');
    expect(text()).not.toMatch(/worker|Users/);
    pdf.getDocument.mockReturnValueOnce(loading(Promise.resolve(documentWith(1))));
    const retry = renderer!.root.findAll((node) => node.type === 'button' && textOf(node).includes('إعادة المحاولة'))[0]!;
    await act(async () => { retry.props.onClick({ preventDefault() {} }); });
    await act(async () => { await Promise.resolve(); });
    expect(pdf.getDocument).toHaveBeenCalledTimes(2);
    expect(text()).toContain('صفحة 1 من 1');
  });

  it('shows a message the caller wrote for the person', async () => {
    pdf.getDocument.mockReturnValue(loading(Promise.reject(new UserFacingError('انتهت صلاحية الرابط. افتح الملف مرة أخرى.'))));
    await mount();
    expect(text()).toContain('انتهت صلاحية الرابط. افتح الملف مرة أخرى.');
  });

  it('shows the failed state when a page cannot be drawn', async () => {
    const proxy = page(() => ({ promise: Promise.reject(new Error('Invalid PDF structure')), cancel: vi.fn() }));
    pdf.getDocument.mockReturnValue(loading(Promise.resolve(documentWith(1, proxy))));
    await mount();
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('إعادة المحاولة');
    expect(text()).not.toContain('Invalid PDF structure');
  });

  it('follows English', async () => {
    language.value = 'en';
    pdf.getDocument.mockReturnValue(loading(Promise.resolve(documentWith(3))));
    await mount();
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Page 1 of 3');
    expect(renderer!.root.findByProps({ 'aria-label': 'Zoom in' })).toBeTruthy();
    expect(renderer!.root.findAll((node) => node.props.dir === 'ltr').length).toBeGreaterThan(0);
  });
});
