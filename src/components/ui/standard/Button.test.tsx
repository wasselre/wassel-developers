import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from './Button';
import { UndoProvider } from './UndoProvider';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

let renderer: ReactTestRenderer | null = null;
const withProvider = (children: ReactElement) => <UndoProvider>{children}</UndoProvider>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Button', () => {
  it('uses a button type, hides its icon and links the disabled reason', () => {
    const html = renderToStaticMarkup(withProvider(
      <Button icon={<svg />} disabledReason="اختر وحدة" aria-describedby="extra">إرسال</Button>,
    ));

    expect(html).toContain('type="button"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('standard-button__icon" aria-hidden="true"');
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1].split(' ');
    expect(describedBy?.[0]).toBe('extra');
    expect(html).toContain(`id="${describedBy?.[1]}"`);
    expect(html).toContain('اختر وحدة');
  });

  it('keeps its accessible name while busy and ignores repeated clicks', () => {
    const onClick = vi.fn();
    act(() => { renderer = create(withProvider(<Button busy onClick={onClick}>حفظ</Button>)); });
    const button = renderer!.root.findByType('button');

    expect(button.props['aria-disabled']).toBe(true);
    expect(button.props['aria-busy']).toBe(true);
    expect(button.props['aria-live']).toBeUndefined();
    expect(renderer!.root.findByProps({ className: 'standard-button__content' }).props['aria-hidden']).toBeUndefined();
    act(() => {
      button.props.onClick({ preventDefault() {} });
      button.props.onClick({ preventDefault() {} });
    });
    expect(onClick).not.toHaveBeenCalled();
  });

  it('compact shows its icon alone and keeps its words as its name and tooltip', () => {
    const compact = renderToStaticMarkup(withProvider(<Button tone="secondary" icon={<svg />} compact>إنهاء المحادثة</Button>));
    expect(compact).toContain('standard-icon-button');
    expect(compact).toContain('title="إنهاء المحادثة"');
    expect(compact).toContain('<span class="standard-visually-hidden">إنهاء المحادثة</span>');

    // A title that says more stays; without an icon there is nothing to show alone, so the words stay.
    const titled = renderToStaticMarkup(withProvider(<Button icon={<svg />} compact title="إنهاء المحادثة — تظهر ضمن «مغلقة»">إنهاء المحادثة</Button>));
    expect(titled).toContain('title="إنهاء المحادثة — تظهر ضمن «مغلقة»"');
    const noIcon = renderToStaticMarkup(withProvider(<Button compact>إنهاء المحادثة</Button>));
    expect(noIcon).not.toContain('standard-icon-button');
    expect(noIcon).not.toContain('standard-visually-hidden');
    expect(noIcon).not.toContain('title=');

    // Back to its words, it is the same button with no tooltip of its own.
    const full = renderToStaticMarkup(withProvider(<Button icon={<svg />}>إنهاء المحادثة</Button>));
    expect(full).not.toContain('standard-icon-button');
    expect(full).not.toContain('title=');
  });

  it('reserves saved-result width only for result-capable buttons', () => {
    const ordinary = renderToStaticMarkup(withProvider(<Button tone="quiet">تراجع</Button>));
    const saving = renderToStaticMarkup(withProvider(<Button savable>حفظ</Button>));

    expect(ordinary).not.toContain('standard-button__result');
    expect(saving).toContain('standard-button__result');
  });

  it('shows a controlled saved result for two seconds and blocks clicks during it', () => {
    const onResultEnd = vi.fn();
    const onClick = vi.fn();
    act(() => { renderer = create(withProvider(<Button result="saved" onResultEnd={onResultEnd} onClick={onClick}>حفظ</Button>)); });
    const button = () => renderer!.root.findByType('button');

    expect(button().props['data-result']).toBe('saved');
    act(() => { button().props.onClick({ preventDefault() {} }); });
    expect(onClick).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1999); });
    expect(button().props['data-result']).toBe('saved');
    expect(onResultEnd).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(1); });
    expect(button().props['data-result']).toBeUndefined();
    expect(onResultEnd).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(renderer!.toJSON())).toContain('تم الحفظ');
  });

  it('automatically shows busy then saved when onClick returns a promise', async () => {
    let finish!: () => void;
    const onClick = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    act(() => { renderer = create(withProvider(<Button savable onClick={onClick}>حفظ</Button>)); });
    const button = () => renderer!.root.findByType('button');

    act(() => { button().props.onClick({ preventDefault() {} }); });
    expect(button().props['aria-busy']).toBe(true);
    expect(renderer!.root.findByProps({ className: 'standard-button__content' }).props['aria-hidden']).toBeUndefined();
    act(() => { button().props.onClick({ preventDefault() {} }); });
    expect(onClick).toHaveBeenCalledTimes(1);

    await act(async () => { finish(); await Promise.resolve(); });
    expect(button().props['aria-busy']).toBeUndefined();
    expect(button().props['data-result']).toBe('saved');
    act(() => { button().props.onClick({ preventDefault() {} }); });
    expect(onClick).toHaveBeenCalledTimes(1);

    act(() => { vi.advanceTimersByTime(2000); });
    expect(button().props['data-result']).toBeUndefined();
    expect(button().props['aria-disabled']).toBeUndefined();
  });

  it('shows busy without a saved tick for a non-savable async click', async () => {
    let finish!: () => void;
    const onClick = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    act(() => { renderer = create(withProvider(<Button onClick={onClick}>إرسال</Button>)); });
    const button = () => renderer!.root.findByType('button');

    act(() => { button().props.onClick({ preventDefault() {} }); });
    expect(button().props['aria-busy']).toBe(true);
    expect(renderer!.root.findAllByProps({ className: 'standard-button__result' })).toHaveLength(0);

    await act(async () => { finish(); await Promise.resolve(); });
    expect(button().props['aria-busy']).toBeUndefined();
    expect(button().props['data-result']).toBeUndefined();
    expect(button().props['aria-disabled']).toBeUndefined();
    act(() => { vi.advanceTimersByTime(2000); });
    expect(button().props['data-result']).toBeUndefined();
  });

  it('announces saved through its own live region without an UndoProvider', async () => {
    act(() => { renderer = create(<Button savable onClick={async () => {}}>حفظ</Button>); });
    const button = () => renderer!.root.findByType('button');

    await act(async () => {
      button().props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    expect(button().props['data-result']).toBe('saved');
    const region = renderer!.root.findByProps({ className: 'standard-live-region' });
    expect(region.props['aria-live']).toBe('polite');
    expect(region.findByType('span').children).toContain('تم الحفظ');
  });

  it('leaves a rejected click retryable without showing a saved result', async () => {
    const onClick = vi.fn(async () => { throw new Error('failed'); });
    act(() => { renderer = create(withProvider(<Button savable onClick={onClick}>حفظ</Button>)); });
    const button = () => renderer!.root.findByType('button');

    await act(async () => {
      button().props.onClick({ preventDefault() {} });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(button().props['aria-busy']).toBeUndefined();
    expect(button().props['data-result']).toBeUndefined();
    expect(button().props['aria-disabled']).toBeUndefined();
  });
});

describe('IconButton', () => {
  it('requires an accessible label and keeps the icon hidden', () => {
    const html = renderToStaticMarkup(<IconButton label="تعديل" icon={<svg />} tone="danger" />);

    expect(html).toContain('aria-label="تعديل"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('data-tone="danger"');
    expect(html).toContain('type="button"');
  });
});
