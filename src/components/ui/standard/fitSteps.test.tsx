import { useRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { textIsCut, useFitSteps, useTextCut } from './fitSteps';

/** The room each step needs: the full row, one button as its icon, then two. */
const NEED = [300, 220, 150];

/** A row whose width the test sets; ResizeObserver tells the hook when it changes. */
const row = { room: 0, getBoundingClientRect() { return { width: row.room }; } };
let shown = -1;
let resized: (() => void)[] = [];
let renderer: ReactTestRenderer | null = null;

function Row({ words, steps = 2 }: { words: string; steps?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const step = useFitSteps(ref, steps, (element) => NEED[shown] > (element as unknown as typeof row).room, words);
  shown = step;
  return <div ref={ref} data-step={step}>{words}</div>;
}

const open = (room: number, words = 'سارة القحطاني', steps = 2) => {
  row.room = room;
  act(() => { renderer = create(<Row words={words} steps={steps} />, { createNodeMock: () => row }); });
};
const resize = (room: number) => { row.room = room; act(() => { for (const callback of resized) callback(); }); };

beforeEach(() => {
  shown = -1;
  resized = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resized.push(callback); }
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe('useFitSteps', () => {
  it('gives way one step at a time until the row fits, and no further than its steps', () => {
    open(400);
    expect(shown).toBe(0);
    act(() => renderer!.unmount());
    open(250);
    expect(shown).toBe(1);
    act(() => renderer!.unmount());
    open(100);
    expect(shown).toBe(2);
  });

  it('measures again from the full row when the row widens, and from where it is when it narrows', () => {
    open(250);
    expect(shown).toBe(1);
    resize(400);
    expect(shown).toBe(0);
    resize(200);
    expect(shown).toBe(2);
    resize(260);
    expect(shown).toBe(1);
  });

  it('measures again when its words change', () => {
    open(250);
    expect(shown).toBe(1);
    row.room = 400;
    act(() => renderer!.update(<Row words="نورة العتيبي" />));
    expect(shown).toBe(0);
  });

  it('with no step to give, keeps the full row', () => {
    open(100, 'سارة القحطاني', 0);
    expect(shown).toBe(0);
  });
});

describe('textIsCut', () => {
  it('is true only when the text runs past its box', () => {
    expect(textIsCut({ scrollWidth: 188, clientWidth: 137 } as Element)).toBe(true);
    expect(textIsCut({ scrollWidth: 188, clientWidth: 187.5 } as Element)).toBe(false);
    expect(textIsCut(null)).toBe(false);
  });
});

describe('useTextCut', () => {
  /** A name whose text needs `text` px in a box of `room` px. */
  const name = { text: 400, room: 300, get scrollWidth() { return name.text; }, get clientWidth() { return name.room; } };
  const head = { querySelector: () => name, getBoundingClientRect: () => ({ width: name.room }) };
  let cut: boolean | null = null;
  function Head({ words }: { words: string }) {
    const ref = useRef<HTMLDivElement>(null);
    cut = useTextCut(ref, (element) => (element as unknown as typeof head).querySelector());
    return <div ref={ref}>{words}</div>;
  }

  it('says whether the text is cut now: after a render, when the row resizes and never from an old measure', () => {
    act(() => { renderer = create(<Head words="سارة" />, { createNodeMock: () => head }); });
    expect(cut).toBe(true);
    // The row widens: the observer measures again.
    name.room = 500;
    act(() => { for (const callback of resized) callback(); });
    expect(cut).toBe(false);
    // Longer words: the render itself measures again.
    name.text = 600;
    act(() => renderer!.update(<Head words="سارة عبدالرحمن القحطاني" />));
    expect(cut).toBe(true);
  });
});
