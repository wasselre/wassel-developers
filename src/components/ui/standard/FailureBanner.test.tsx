import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FailureBanner } from './FailureBanner';
import { UndoProvider } from './UndoProvider';
import { UserFacingError } from './UserFacingError';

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

describe('FailureBanner', () => {
  it('announces the message and provides retry and caller-controlled close controls', () => {
    const html = renderToStaticMarkup(withProvider(
      <FailureBanner message="لم يُحفظ" attempt={1} onRetry={() => {}} onClose={() => {}} />,
    ));

    expect(html).toContain('role="alert"');
    expect(html).toContain('لم يُحفظ');
    expect(html).toContain('إعادة المحاولة');
    expect(html).toContain('aria-label="إغلاق"');
  });

  it('stays busy during retry, ignores another retry and asks the caller to close on success', async () => {
    let succeed!: () => void;
    const onRetry = vi.fn(() => new Promise<void>((resolve) => { succeed = resolve; }));
    const onClose = vi.fn();
    const focus = vi.fn();
    const target = { focus, isConnected: true } as unknown as HTMLElement;
    await act(async () => {
      renderer = create(withProvider(
        <FailureBanner message="لم يُحفظ" attempt={1} onRetry={onRetry} onClose={onClose} returnFocusRef={{ current: target }} />,
      ));
    });
    const retry = () => renderer!.root.findAllByType('button')[0];

    await act(async () => { retry().props.onClick({ preventDefault() {} }); });
    expect(retry().props['aria-busy']).toBe(true);
    await act(async () => { retry().props.onClick({ preventDefault() {} }); });
    expect(onRetry).toHaveBeenCalledTimes(1);

    await act(async () => { succeed(); await Promise.resolve(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(renderer!.toJSON()).not.toBeNull();
    act(() => { vi.runOnlyPendingTimers(); });
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('re-announces a failed retry and focuses the retry button', async () => {
    const onRetry = vi.fn(async () => { throw new UserFacingError('لم تنجح إعادة المحاولة'); });
    const focus = vi.fn();
    await act(async () => {
      renderer = create(
        withProvider(<FailureBanner message="لم يُحفظ" attempt={1} onRetry={onRetry} onClose={() => {}} />),
        { createNodeMock: () => ({ focus }) },
      );
    });

    await act(async () => {
      renderer!.root.findAllByType('button')[0].props.onClick({ preventDefault() {} });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner__retry-failure' }).children)
      .toContain('لم تنجح إعادة المحاولة');
    expect(renderer!.root.findAllByType('button')[0].props['aria-busy']).toBeUndefined();
    expect(focus).toHaveBeenCalled();
  });

  it('hides technical errors and shows only explicit user-facing error text', async () => {
    const onRetry = vi.fn()
      .mockRejectedValueOnce(new Error('Failed to fetch: database credentials'))
      .mockRejectedValueOnce(new UserFacingError('تعذر الاتصال. بياناتك ما زالت هنا.'));
    await act(async () => {
      renderer = create(withProvider(
        <FailureBanner message="لم يُحفظ" attempt={1} onRetry={onRetry} onClose={() => {}} />,
      ));
    });

    await act(async () => {
      renderer!.root.findAllByType('button')[0].props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    const failure = () => renderer!.root.findByProps({ className: 'standard-failure-banner__retry-failure' });
    expect(failure().children).toContain('لم تنجح إعادة المحاولة. بياناتك ما زالت هنا.');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('Failed to fetch');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('database credentials');

    await act(async () => {
      renderer!.root.findAllByType('button')[0].props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    expect(failure().children).toContain('تعذر الاتصال. بياناتك ما زالت هنا.');
  });

  it('resets retry feedback for a new failure with the same message', async () => {
    const onRetry = vi.fn(async () => { throw new Error('failed'); });
    const banner = (attempt: number) => withProvider(
      <FailureBanner message="لم يُحفظ" attempt={attempt} onRetry={onRetry} onClose={() => {}} />,
    );
    await act(async () => { renderer = create(banner(1)); });
    await act(async () => {
      renderer!.root.findAllByType('button')[0].props.onClick({ preventDefault() {} });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer!.root.findAllByProps({ className: 'standard-failure-banner__retry-failure' })).toHaveLength(1);

    await act(async () => { renderer!.update(banner(2)); });
    expect(renderer!.root.findAllByProps({ className: 'standard-failure-banner__retry-failure' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
  });

  it('leaves visibility to the caller and restores focus after close', async () => {
    const onClose = vi.fn();
    const focus = vi.fn();
    const target = { focus, isConnected: true } as unknown as HTMLElement;
    await act(async () => {
      renderer = create(withProvider(
        <FailureBanner message="لم يُحفظ" attempt={1} onRetry={() => {}} onClose={onClose} returnFocusRef={{ current: target }} />,
      ));
    });

    await act(async () => { renderer!.root.findAllByType('button')[1].props.onClick(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(renderer!.toJSON()).not.toBeNull();
    act(() => { vi.runOnlyPendingTimers(); });
    expect(focus).toHaveBeenCalledTimes(1);
  });
  it('keeps onClose required for an ordinary banner', () => {
    // @ts-expect-error An ordinary banner must let the caller close it (D7).
    const banner = <FailureBanner message="لم يُحفظ" attempt={1} onRetry={() => {}} />;
    // @ts-expect-error The in-place banner has nothing to close to.
    const inPlace = <FailureBanner placement="in-place" message="لم يُحفظ" attempt={1} onClose={() => {}} />;
    expect(banner && inPlace).toBeTruthy();
  });

  it('in place, returns to idle after a resolved retry without moving focus, so it can be pressed again', async () => {
    const onRetry = vi.fn(async () => undefined);
    const focus = vi.fn();
    const target = { focus, isConnected: true } as unknown as HTMLElement;
    await act(async () => {
      renderer = create(withProvider(
        <FailureBanner placement="in-place" message="تعذّر التحميل." attempt={1} onRetry={onRetry} returnFocusRef={{ current: target }} />,
      ));
    });
    const retry = () => renderer!.root.findAllByType('button')[0];
    expect(renderer!.root.findAllByType('button')).toHaveLength(1);

    await act(async () => { retry().props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(retry().props['aria-busy']).toBeUndefined();
    await act(async () => { retry().props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(onRetry).toHaveBeenCalledTimes(2);
    act(() => { vi.runOnlyPendingTimers(); });
    expect(focus).not.toHaveBeenCalled();
  });

  it('in place, says when the retry failed and stays', async () => {
    const onRetry = vi.fn(async () => { throw new Error('offline'); });
    await act(async () => {
      renderer = create(withProvider(
        <FailureBanner placement="in-place" message="تعذّر التحميل." attempt={1} onRetry={onRetry} />,
      ));
    });
    await act(async () => {
      renderer!.root.findAllByType('button')[0].props.onClick({ preventDefault() {} });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner__retry-failure' }).children)
      .toContain('لم تنجح إعادة المحاولة. بياناتك ما زالت هنا.');
    expect(renderer!.root.findAllByType('button')[0].props['aria-busy']).toBeUndefined();
  });
});
