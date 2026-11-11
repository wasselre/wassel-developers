import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FailureBanner } from './FailureBanner';

let renderer: ReactTestRenderer | null = null;

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
});

describe('FailureBanner', () => {
  it('announces the message and provides retry and close controls', () => {
    const html = renderToStaticMarkup(<FailureBanner message="لم يُحفظ" onRetry={() => {}} />);

    expect(html).toContain('role="alert"');
    expect(html).toContain('لم يُحفظ');
    expect(html).toContain('إعادة المحاولة');
    expect(html).toContain('aria-label="إغلاق"');
  });

  it('stays busy during retry, ignores another retry and closes on success', async () => {
    let succeed!: () => void;
    const onRetry = vi.fn(() => new Promise<void>((resolve) => { succeed = resolve; }));
    await act(async () => { renderer = create(<FailureBanner message="لم يُحفظ" onRetry={onRetry} />); });
    const retry = () => renderer!.root.findAllByType('button')[0];

    await act(async () => { retry().props.onClick({ preventDefault() {} }); });
    expect(retry().props.disabled).toBe(true);
    expect(retry().props['aria-busy']).toBe(true);
    await act(async () => { retry().props.onClick({ preventDefault() {} }); });
    expect(onRetry).toHaveBeenCalledTimes(1);

    await act(async () => { succeed(); await Promise.resolve(); });
    expect(renderer!.toJSON()).toBeNull();
  });

  it('stays visible and becomes retryable when retry fails', async () => {
    const onRetry = vi.fn(async () => { throw new Error('offline'); });
    await act(async () => { renderer = create(<FailureBanner message="لم يُحفظ" onRetry={onRetry} />); });

    await act(async () => {
      renderer!.root.findAllByType('button')[0].props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer!.toJSON()).not.toBeNull();
    expect(renderer!.root.findAllByType('button')[0].props.disabled).toBe(false);
  });

  it('stays closed after the close button is pressed', async () => {
    const onClose = vi.fn();
    await act(async () => { renderer = create(<FailureBanner message="لم يُحفظ" onRetry={() => {}} onClose={onClose} />); });

    await act(async () => { renderer!.root.findAllByType('button')[1].props.onClick(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(renderer!.toJSON()).toBeNull();
  });
});
