import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UndoProvider, useUndo } from './UndoProvider';
import { useUndoableAction } from './useUndoableAction';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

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

function Host({ action, undo }: { action: () => void | Promise<void>; undo: () => void | Promise<void> }) {
  const { run } = useUndoableAction();
  return <button id="run" onClick={() => { void run({ action, undo, message: 'نقلنا سارة إلى موعد' }).catch(() => {}); }}>نقل</button>;
}

function ReplacementHost({ secondUndo }: { secondUndo: () => void }) {
  const { show } = useUndo();
  return (
    <>
      <button id="first" onClick={() => show({ message: 'أول إجراء', undo: () => {} })}>أول</button>
      <button id="second" onClick={() => show({ message: 'ثاني إجراء', undo: secondUndo })}>ثاني</button>
    </>
  );
}

describe('useUndoableAction', () => {
  it('shows the bar only after its own async write succeeds', async () => {
    let finish!: () => void;
    const action = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const undo = vi.fn();
    act(() => { renderer = create(<UndoProvider><Host action={action} undo={undo} /></UndoProvider>); });

    act(() => { renderer!.root.findByProps({ id: 'run' }).props.onClick(); });
    expect(action).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAllByProps({ className: 'standard-undo-bar' })).toHaveLength(0);

    await act(async () => { finish(); await Promise.resolve(); });
    expect(renderer!.root.findByProps({ className: 'standard-undo-bar' })).toBeTruthy();
    expect(undo).not.toHaveBeenCalled();
  });

  it('does not show success when the action fails', async () => {
    const action = vi.fn(async () => { throw new Error('failed'); });
    act(() => { renderer = create(<UndoProvider><Host action={action} undo={() => {}} /></UndoProvider>); });

    await act(async () => {
      renderer!.root.findByProps({ id: 'run' }).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(renderer!.root.findAllByProps({ className: 'standard-undo-bar' })).toHaveLength(0);
  });

  it('runs the undo callback and expires the bar exactly once', async () => {
    const undo = vi.fn();
    act(() => { renderer = create(<UndoProvider><Host action={() => {}} undo={undo} /></UndoProvider>); });
    await act(async () => {
      renderer!.root.findByProps({ id: 'run' }).props.onClick();
      await Promise.resolve();
    });

    act(() => { vi.advanceTimersByTime(4999); });
    await act(async () => {
      renderer!.root.findAllByType('button')[1].props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    expect(undo).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(renderer!.root.findAllByType('button')).toHaveLength(1);
  });
});

function FocusHost() {
  const { show } = useUndo();
  return <button id="focus-trigger" onClick={() => show({ message: 'نقلنا السجل', undo: () => {} })}>نقل</button>;
}

describe('UndoProvider', () => {
  it('replaces the current bar and offers only the newest undo immediately', async () => {
    const secondUndo = vi.fn();
    act(() => { renderer = create(<UndoProvider><ReplacementHost secondUndo={secondUndo} /></UndoProvider>); });
    act(() => {
      renderer!.root.findByProps({ id: 'first' }).props.onClick();
      renderer!.root.findByProps({ id: 'second' }).props.onClick();
    });

    expect(renderer!.root.findAllByProps({ className: 'standard-undo-bar' })).toHaveLength(1);
    expect(renderer!.root.findByProps({ className: 'standard-undo-bar' }).findByType('p').children).toContain('ثاني إجراء');
    await act(async () => {
      renderer!.root.findByProps({ className: 'standard-undo-bar' }).findByType('button').props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    expect(secondUndo).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAllByProps({ className: 'standard-undo-bar' })).toHaveLength(0);

    act(() => { vi.advanceTimersByTime(5000); });
    expect(renderer!.root.findAllByType('button')).toHaveLength(2);
  });

  it('keeps the app-wide bar when its caller unmounts and restores trigger focus', async () => {
    const focus = vi.fn();
    const trigger = { focus, isConnected: true };
    vi.stubGlobal('document', { activeElement: trigger, querySelector: () => null });
    let hideCaller = () => {};
    function Caller() {
      const { show } = useUndo();
      return <button id="trigger" onClick={() => show({ message: 'حذفنا السجل', undo: () => {} })}>حذف</button>;
    }
    function Harness() {
      const [visible, setVisible] = useState(true);
      hideCaller = () => setVisible(false);
      return <UndoProvider>{visible && <Caller />}</UndoProvider>;
    }
    act(() => { renderer = create(<Harness />); });
    act(() => { renderer!.root.findByProps({ id: 'trigger' }).props.onClick(); });
    act(() => { hideCaller(); });

    expect(renderer!.root.findByProps({ className: 'standard-undo-bar' })).toBeTruthy();
    await act(async () => {
      renderer!.root.findByProps({ className: 'standard-undo-bar' }).findByType('button').props.onClick({ preventDefault() {} });
      await Promise.resolve();
    });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAllByProps({ className: 'standard-undo-bar' })).toHaveLength(0);
  });

  it('does not move focus from another input when the bar expires', () => {
    const triggerFocus = vi.fn();
    const outsideFocus = vi.fn();
    const trigger = { focus: triggerFocus, isConnected: true };
    const outside = { focus: outsideFocus, isConnected: true };
    let activeElement: object | null = trigger;
    vi.stubGlobal('document', {
      body: {},
      get activeElement() { return activeElement; },
      querySelector: () => null,
    });
    act(() => {
      renderer = create(<UndoProvider><FocusHost /></UndoProvider>, {
        createNodeMock: (element) => element.props['data-undo-root']
          ? { contains: () => false }
          : { focus: vi.fn() },
      });
    });
    act(() => { renderer!.root.findByProps({ id: 'focus-trigger' }).props.onClick(); });
    activeElement = outside;

    act(() => { vi.advanceTimersByTime(5000); });
    expect(activeElement).toBe(outside);
    expect(outsideFocus).not.toHaveBeenCalled();
    expect(triggerFocus).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ className: 'standard-undo-bar' })).toHaveLength(0);
  });

  it.each(['inside', 'body', 'null'])('restores focus on expiry when focus is %s', (position) => {
    const triggerFocus = vi.fn();
    const trigger = { focus: triggerFocus, isConnected: true };
    const inside = { focus: vi.fn() };
    const body = {};
    let activeElement: object | null = trigger;
    vi.stubGlobal('document', {
      body,
      get activeElement() { return activeElement; },
      querySelector: () => null,
    });
    act(() => {
      renderer = create(<UndoProvider><FocusHost /></UndoProvider>, {
        createNodeMock: (element) => element.props['data-undo-root']
          ? { contains: (target: unknown) => target === inside }
          : { focus: vi.fn() },
      });
    });
    act(() => { renderer!.root.findByProps({ id: 'focus-trigger' }).props.onClick(); });
    activeElement = position === 'inside' ? inside : position === 'body' ? body : null;

    act(() => { vi.advanceTimersByTime(5000); });
    expect(triggerFocus).toHaveBeenCalledTimes(1);
  });
});
