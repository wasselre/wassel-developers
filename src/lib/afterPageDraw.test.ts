import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The suite runs in node: `document` and requestAnimationFrame are stand-ins
// the tests trigger by hand. The module keeps whether the page has rendered,
// so each test imports a fresh copy.
type Mod = typeof import('./afterPageDraw');
let mod: Mod;
let frameCallbacks: Array<() => void>;

function settled(p: Promise<void>): () => boolean {
  let done = false;
  void p.then(() => { done = true; });
  return () => done;
}

/** Runs the pending frame callbacks (the frame is about to be drawn). */
function drawFrame(): void {
  frameCallbacks.splice(0).forEach((cb) => cb());
}

beforeEach(async () => {
  vi.useFakeTimers();
  frameCallbacks = [];
  vi.stubGlobal('document', { visibilityState: 'visible' });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frameCallbacks.push(cb));
  vi.resetModules();
  mod = await import('./afterPageDraw');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('afterPageDraw', () => {
  it('waits for the page to render, then for the frame that draws it', async () => {
    const isDone = settled(mod.afterPageDraw(1_000));
    await vi.advanceTimersByTimeAsync(300);
    expect(frameCallbacks).toHaveLength(0);
    expect(isDone()).toBe(false);

    mod.notePageRendered();
    expect(frameCallbacks).toHaveLength(1);
    drawFrame();
    // The frame callback runs before the frame is drawn: not yet.
    await Promise.resolve();
    expect(isDone()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(isDone()).toBe(true);
  });

  it('waits only for the next frame when the page rendered earlier', async () => {
    mod.notePageRendered();
    const isDone = settled(mod.afterPageDraw(1_000));
    await vi.advanceTimersByTimeAsync(50);
    expect(isDone()).toBe(false);
    drawFrame();
    await vi.advanceTimersByTimeAsync(0);
    expect(isDone()).toBe(true);
  });

  it('gives up waiting at the cap when the page never renders', async () => {
    const isDone = settled(mod.afterPageDraw(1_000));
    await vi.advanceTimersByTimeAsync(999);
    expect(isDone()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isDone()).toBe(true);
  });

  it('gives up waiting at the cap when no frame is drawn', async () => {
    mod.notePageRendered();
    const isDone = settled(mod.afterPageDraw(1_000));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(isDone()).toBe(true);
  });

  it('does not wait in a hidden tab, which draws nothing', async () => {
    vi.stubGlobal('document', { visibilityState: 'hidden' });
    const isDone = settled(mod.afterPageDraw(1_000));
    await Promise.resolve();
    expect(isDone()).toBe(true);
  });

  it('serves every waiter once the page renders', async () => {
    const first = settled(mod.afterPageDraw(1_000));
    const second = settled(mod.afterPageDraw(1_000));
    mod.notePageRendered();
    mod.notePageRendered();
    expect(frameCallbacks).toHaveLength(2);
    drawFrame();
    await vi.advanceTimersByTimeAsync(0);
    expect(first()).toBe(true);
    expect(second()).toBe(true);
  });
});
