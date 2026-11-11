import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UndoBar } from './UndoBar';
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

function bar() {
  return renderer!.root.find((node) => node.type === 'div' && node.props.className === 'standard-undo-bar');
}

describe('UndoBar', () => {
  it('calls undo exactly once and never expires afterwards', async () => {
    const onUndo = vi.fn();
    const onExpire = vi.fn();
    act(() => { renderer = create(withProvider(<UndoBar message="نقلنا سارة" onUndo={onUndo} onExpire={onExpire} />)); });
    const undo = renderer!.root.findByType('button');

    expect(bar().props.role).toBeUndefined();
    await act(async () => {
      undo.props.onClick({ preventDefault() {} });
      undo.props.onClick({ preventDefault() {} });
      await Promise.resolve();
      vi.advanceTimersByTime(5000);
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('expires exactly once after five seconds', () => {
    const onExpire = vi.fn();
    act(() => { renderer = create(withProvider(<UndoBar message="نقلنا سارة" onUndo={() => {}} onExpire={onExpire} />)); });

    act(() => { vi.advanceTimersByTime(4999); });
    expect(onExpire).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('pauses while hovered and resumes with the remaining time', () => {
    const onExpire = vi.fn();
    act(() => { renderer = create(withProvider(<UndoBar message="نقلنا سارة" onUndo={() => {}} onExpire={onExpire} />)); });

    act(() => { vi.advanceTimersByTime(2000); });
    act(() => { bar().props.onMouseEnter(); });
    act(() => { vi.advanceTimersByTime(10000); });
    expect(onExpire).not.toHaveBeenCalled();
    expect(bar().findByProps({ className: 'standard-undo-bar__time standard-undo-bar__time--paused' })).toBeTruthy();

    act(() => { bar().props.onMouseLeave(); });
    act(() => { vi.advanceTimersByTime(2999); });
    expect(onExpire).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('stays paused when the pointer leaves while focus is inside', () => {
    const onExpire = vi.fn();
    act(() => { renderer = create(withProvider(<UndoBar message="نقلنا سارة" onUndo={() => {}} onExpire={onExpire} />)); });

    act(() => {
      bar().props.onFocusCapture();
      bar().props.onMouseEnter();
      bar().props.onMouseLeave();
    });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpire).not.toHaveBeenCalled();
    act(() => { bar().props.onBlurCapture({ relatedTarget: null }); });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('hides technical undo errors and permits explicit user-facing text', async () => {
    const onUndo = vi.fn()
      .mockRejectedValueOnce(new Error('NetworkError: failed to fetch'))
      .mockRejectedValueOnce(new UserFacingError('تعذر التراجع. بياناتك ما زالت هنا.'));
    act(() => {
      renderer = create(withProvider(
        <UndoBar message="نقلنا سارة" onUndo={onUndo} onExpire={() => {}} />,
      ));
    });

    await act(async () => {
      renderer!.root.findByType('button').props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    const failure = () => renderer!.root.findByProps({ className: 'standard-undo-bar__failure' });
    expect(failure().children).toContain('لم نتمكن من التراجع. بياناتك ما زالت هنا.');
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('NetworkError');

    await act(async () => {
      renderer!.root.findByType('button').props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    expect(failure().children).toContain('تعذر التراجع. بياناتك ما زالت هنا.');
  });

  it('stays visible and busy during undo, then shows a failure and allows retry', async () => {
    const focus = vi.fn();
    const onUndo = vi.fn()
      .mockRejectedValueOnce(new UserFacingError('لم نتمكن من التراجع'))
      .mockResolvedValueOnce(undefined);
    const onExpire = vi.fn();
    act(() => {
      renderer = create(
        withProvider(<UndoBar message="نقلنا سارة" onUndo={onUndo} onExpire={onExpire} onDismiss={() => {}} />),
        { createNodeMock: () => ({ focus }) },
      );
    });

    await act(async () => {
      renderer!.root.findByType('button').props.onClick({ preventDefault() {} });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer!.root.findByProps({ className: 'standard-undo-bar__failure' }).children).toContain('لم نتمكن من التراجع');
    expect(focus).toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(10000); });
    expect(onExpire).not.toHaveBeenCalled();
    await act(async () => {
      renderer!.root.findAllByType('button')[0].props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    expect(onUndo).toHaveBeenCalledTimes(2);
    expect(renderer!.root.findAllByProps({ className: 'standard-undo-bar__failure' })).toHaveLength(0);
  });
});
