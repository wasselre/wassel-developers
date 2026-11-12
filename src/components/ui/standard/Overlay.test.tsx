import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextField } from './Field';
import { Overlay } from './Overlay';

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
  constructor(public tag: string) {}
  focus = vi.fn();
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  getClientRects() { return [{}]; }
  matches() { return false; }
}

let renderer: ReactTestRenderer | null = null;
let nodes: FakeElement[] = [];
/** The header's ✕, the first control in the sheet (createNodeMock only reaches elements with a ref). */
let closeButton = new FakeElement('button');

function nodeFor(element: { type: unknown; props: Record<string, unknown> }) {
  const node = new FakeElement(String(element.type));
  if (element.props['data-overlay-initial-focus']) node.setAttribute('data-overlay-initial-focus', '');
  if (element.props.role === 'dialog') {
    // The surface finds the marked element among everything drawn, else the first control (the ✕ close button).
    Object.assign(node, {
      querySelector: (selector: string) => (selector === '[data-overlay-initial-focus]'
        ? nodes.find((candidate) => candidate.hasAttribute('data-overlay-initial-focus')) ?? null
        : null),
      querySelectorAll: () => [closeButton, ...nodes.filter((candidate) => ['input', 'textarea'].includes(candidate.tag))],
      contains: () => true,
    });
  }
  nodes.push(node);
  return node;
}

beforeEach(() => {
  nodes = [];
  closeButton = new FakeElement('button');
  vi.stubGlobal('window', Object.assign(globalThis, {
    matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  }));
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('document', {
    activeElement: null,
    body: { style: { overflow: '' } },
    addEventListener: vi.fn(),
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
