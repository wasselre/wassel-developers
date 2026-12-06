import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskPage } from './TaskPage';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }),
}));
vi.mock('./responsive', () => ({ useNarrowScreen: () => false }));

let renderer: ReactTestRenderer | null = null;
const back = () => renderer!.root.find((node) => node.type === 'button' && node.props['data-task-back'] !== undefined);
const press = () => act(async () => { back().props.onClick({ preventDefault: () => undefined, currentTarget: {} }); await Promise.resolve(); });

beforeEach(() => {
  vi.stubGlobal('document', { activeElement: null, querySelector: () => null });
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('window', { setTimeout: (run: () => void) => setTimeout(run, 0), clearTimeout });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(async () => {
  act(() => renderer?.unmount());
  renderer = null;
  // Let the focus return scheduled on close run while the stand-in document still exists.
  await new Promise((done) => setTimeout(done, 5));
  vi.unstubAllGlobals();
});

const focused = vi.fn();

async function show(props: Partial<Parameters<typeof TaskPage>[0]> & { onClose: () => void }) {
  await act(async () => { renderer = create(<TaskPage title="Task" {...props}><p>Body</p></TaskPage>, { createNodeMock: () => ({ focus: focused, scrollIntoView: () => undefined, closest: () => null }) }); });
}

describe('TaskPage header button', () => {
  it('runs the caller’s own Back (a step back) and keeps the task open', async () => {
    const onClose = vi.fn(), stepBack = vi.fn();
    await show({ onClose, secondary: { label: 'Back', onClick: stepBack } });
    focused.mockClear();
    await press();
    expect(stepBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    // Focus leaves the button, so pressing again cannot close the task once the button reads Close (UI-1).
    expect(focused).toHaveBeenCalled();
  });

  it('closes the task when no Back is given, labelled Close', async () => {
    const onClose = vi.fn();
    await show({ onClose });
    await press();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does nothing while saving, or while the caller’s Back gives a reason', async () => {
    const onClose = vi.fn(), stepBack = vi.fn();
    await show({ onClose, closeBlocked: true, secondary: { label: 'Back', onClick: stepBack } });
    await press();
    act(() => renderer?.unmount());
    await new Promise((done) => setTimeout(done, 5));
    await show({ onClose, secondary: { label: 'Back', onClick: stepBack, disabledReason: 'Wait for the file.' } });
    await press();
    expect(stepBack).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
