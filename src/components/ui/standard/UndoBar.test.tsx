import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UndoBar } from './UndoBar';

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

function bar() {
  return renderer!.root.find((node) => node.type === 'div' && node.props.className === 'standard-undo-bar');
}

describe('UndoBar', () => {
  it('calls undo exactly once and never expires afterwards', () => {
    const onUndo = vi.fn();
    const onExpire = vi.fn();
    act(() => { renderer = create(<UndoBar message="نقلنا سارة" onUndo={onUndo} onExpire={onExpire} />); });
    const undo = renderer!.root.findByType('button');

    expect(bar().props.role).toBe('status');
    act(() => {
      undo.props.onClick();
      undo.props.onClick();
      vi.advanceTimersByTime(5000);
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('expires exactly once after five seconds', () => {
    const onExpire = vi.fn();
    act(() => { renderer = create(<UndoBar message="نقلنا سارة" onUndo={() => {}} onExpire={onExpire} />); });

    act(() => { vi.advanceTimersByTime(4999); });
    expect(onExpire).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('pauses while hovered and resumes with the remaining time', () => {
    const onExpire = vi.fn();
    act(() => { renderer = create(<UndoBar message="نقلنا سارة" onUndo={() => {}} onExpire={onExpire} />); });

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
    act(() => { renderer = create(<UndoBar message="نقلنا سارة" onUndo={() => {}} onExpire={onExpire} />); });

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
});
