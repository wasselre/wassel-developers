import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUndoableAction } from './useUndoableAction';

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

function Host({ action, onUndo }: { action: () => void; onUndo: () => void }) {
  const { run, undoBar } = useUndoableAction({ action, onUndo, message: 'نقلنا سارة إلى موعد' });
  return <><button id="run" onClick={run}>نقل</button>{undoBar}</>;
}

describe('useUndoableAction', () => {
  it('runs immediately and undoes only when pressed within five seconds', () => {
    const action = vi.fn();
    const onUndo = vi.fn();
    act(() => { renderer = create(<Host action={action} onUndo={onUndo} />); });

    act(() => { renderer!.root.findByProps({ id: 'run' }).props.onClick(); });
    expect(action).toHaveBeenCalledTimes(1);
    expect(onUndo).not.toHaveBeenCalled();
    const undo = renderer!.root.findAllByType('button')[1];

    act(() => { vi.advanceTimersByTime(4999); });
    act(() => {
      undo.props.onClick();
      undo.props.onClick();
      vi.advanceTimersByTime(1);
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAllByType('button')).toHaveLength(1);
  });

  it('hides the bar without undoing after expiry', () => {
    const action = vi.fn();
    const onUndo = vi.fn();
    act(() => { renderer = create(<Host action={action} onUndo={onUndo} />); });

    act(() => { renderer!.root.findByProps({ id: 'run' }).props.onClick(); });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onUndo).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByType('button')).toHaveLength(1);
  });
});
