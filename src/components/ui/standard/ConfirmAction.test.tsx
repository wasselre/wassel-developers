import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmAction } from './ConfirmAction';
import { Overlay } from './Overlay';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));
// The red button is the pop-up's own main action (Saad, 21 Dec 2026): the stand-in draws it as the real one does.
vi.mock('./Overlay', () => ({
  Overlay: ({ children, primary }: { children: React.ReactNode; primary?: { label: string; className?: string; onClick: () => unknown } }) => (
    <div>{children}{primary && <button className={primary.className} onClick={() => primary.onClick()}>{primary.label}</button>}</div>
  ),
}));

let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ConfirmAction', () => {
  it('blocks every close request while the irreversible action runs', async () => {
    let finish!: () => void;
    const onClose = vi.fn();
    await act(async () => {
      renderer = create(<ConfirmAction open onClose={onClose} title="حذف" consequence="سيُحذف الملف نهائياً" actionLabel="حذف الملف" onConfirm={() => new Promise<void>((resolve) => { finish = resolve; })} />);
    });
    const danger = () => renderer!.root.findByProps({ className: 'standard-confirm__action' });
    await act(async () => { danger().props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    const overlay = renderer!.root.findByType(Overlay);
    expect(overlay.props.closeBlocked).toBe(true);
    expect(overlay.props.closeDisabledReason).toBe('جارٍ التنفيذ…');
    expect(overlay.props.secondary.disabledReason).toBe('جارٍ التنفيذ…');
    await act(async () => { overlay.props.onClose(); overlay.props.secondary.onClick(); });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { finish(); await Promise.resolve(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps failure inside without a second retry button and retries only with danger', async () => {
    const onConfirm = vi.fn(async () => { throw new Error('private details'); });
    await act(async () => {
      renderer = create(<ConfirmAction open onClose={() => undefined} title="حذف" consequence="سيُحذف الملف نهائياً" actionLabel="حذف الملف" onConfirm={onConfirm} />);
    });
    const danger = () => renderer!.root.findByProps({ className: 'standard-confirm__action' });
    await act(async () => { danger().props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(renderer!.root.findByProps({ className: 'standard-failure-banner' }).props.role).toBe('alert');
    expect(renderer!.root.findAllByType('button')).toHaveLength(2);
    await act(async () => { danger().props.onClick({ preventDefault() {} }); await Promise.resolve(); });
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('opens on the typed name, otherwise on Cancel, and never on the danger button', async () => {
    await act(async () => {
      renderer = create(<ConfirmAction open onClose={() => undefined} title="حذف" consequence="سيُحذف الملف نهائياً" actionLabel="حذف الملف" onConfirm={() => undefined} />);
    });
    const overlay = () => renderer!.root.findByType(Overlay);
    expect(overlay().props.secondary.initialFocus).toBe(true);
    expect(overlay().props.primary.tone).toBe('danger');
    expect(overlay().props.primary.initialFocus).toBeUndefined();
    expect(renderer!.root.findByProps({ className: 'standard-confirm__action' }).props['data-overlay-initial-focus']).toBeUndefined();
    act(() => renderer!.unmount());

    await act(async () => {
      renderer = create(<ConfirmAction open onClose={() => undefined} title="حذف" consequence="سيُحذف الملف نهائياً" actionLabel="حذف الملف" typeToConfirm="نموذج الحجز" onConfirm={() => undefined} />);
    });
    expect(overlay().props.secondary.initialFocus).toBe(false);
    expect(renderer!.root.findByType('input').props['data-overlay-initial-focus']).toBe(true);
  });

  it('reports empty consequences and weak labels in development', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => {
      renderer = create(<ConfirmAction open onClose={() => undefined} title="تأكيد" consequence=" " actionLabel="موافق" onConfirm={() => undefined} />);
    });
    expect(error).toHaveBeenCalledWith('ConfirmAction requires a consequence. Undoable actions belong in UndoBar.');
    expect(error).toHaveBeenCalledWith('ConfirmAction actionLabel must name the irreversible action with a specific verb.');
  });
});
