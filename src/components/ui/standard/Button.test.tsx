import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from './Button';

let renderer: ReactTestRenderer | null = null;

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
    const html = renderToStaticMarkup(
      <Button icon={<svg />} disabledReason="اختر وحدة" aria-describedby="extra">إرسال</Button>,
    );

    expect(html).toContain('type="button"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('standard-button__icon" aria-hidden="true"');
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1].split(' ');
    expect(describedBy?.[0]).toBe('extra');
    expect(html).toContain(`id="${describedBy?.[1]}"`);
    expect(html).toContain('اختر وحدة');
  });

  it('marks a busy button disabled and ignores repeated clicks', () => {
    const onClick = vi.fn();
    act(() => { renderer = create(<Button busy onClick={onClick}>حفظ</Button>); });
    const button = renderer!.root.findByType('button');

    expect(button.props.disabled).toBe(true);
    expect(button.props['aria-busy']).toBe(true);
    act(() => {
      button.props.onClick({ preventDefault() {} });
      button.props.onClick({ preventDefault() {} });
    });
    expect(onClick).not.toHaveBeenCalled();
  });

  it('shows the saved result for two seconds and calls onResultEnd once', () => {
    const onResultEnd = vi.fn();
    act(() => { renderer = create(<Button result="saved" onResultEnd={onResultEnd}>حفظ</Button>); });

    expect(renderer!.root.findByType('button').props['data-result']).toBe('saved');
    expect(renderer!.root.findByProps({ className: 'standard-button__result' }).props['aria-hidden']).toBe(false);
    act(() => { vi.advanceTimersByTime(1999); });
    expect(renderer!.root.findByType('button').props['data-result']).toBe('saved');
    expect(onResultEnd).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(1); });
    expect(renderer!.root.findByType('button').props['data-result']).toBeUndefined();
    expect(onResultEnd).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onResultEnd).toHaveBeenCalledTimes(1);
  });

  it('does not restart a completed result while the prop remains saved', () => {
    act(() => { renderer = create(<Button result="saved">حفظ</Button>); });
    act(() => { vi.advanceTimersByTime(2000); });
    act(() => { renderer!.update(<Button result="saved">حفظ</Button>); });

    expect(renderer!.root.findByType('button').props['data-result']).toBeUndefined();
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
