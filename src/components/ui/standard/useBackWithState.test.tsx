import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { canReturn, openKeepingPlace, useBackWithState, useKeptBoxScroll, useKeptState } from './useBackWithState';

let renderer: ReactTestRenderer | null = null;

interface Entry { state: unknown; href: string }

function fakeWindow(initial: Entry) {
  const entries: Entry[] = [initial];
  let index = 0;
  const listeners = new Map<string, Set<() => void>>();
  const history = {
    scrollRestoration: 'auto',
    get state() { return entries[index]!.state; },
    get length() { return entries.length; },
    replaceState: vi.fn((state: unknown) => { entries[index] = { ...entries[index]!, state }; }),
    pushState: vi.fn((state: unknown, _title: string, href: string) => {
      entries.splice(index + 1);
      entries.push({ state, href });
      index += 1;
    }),
    back: vi.fn(() => { index = Math.max(0, index - 1); }),
  };
  const win = {
    history,
    scrollY: 0,
    innerHeight: 800,
    location: { assign: vi.fn() },
    scrollTo: vi.fn((_x: number, y: number) => { win.scrollY = y; }),
    requestAnimationFrame: (callback: () => void) => { callback(); return 1; },
    cancelAnimationFrame: vi.fn(),
    addEventListener: (type: string, listener: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener: (type: string, listener: () => void) => listeners.get(type)?.delete(listener),
    dispatchEvent: vi.fn(),
    emit: (type: string) => listeners.get(type)?.forEach((listener) => listener()),
    entries,
    current: () => entries[index]!,
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', { documentElement: { scrollHeight: 5000 } });
  vi.stubGlobal('PopStateEvent', class { constructor(public type: string) {} });
  return win;
}

let view: { back: () => void; cameFromApp: boolean } | null = null;
let filter: [string, (value: string) => void] | null = null;

function Page({ ready = true, navigate }: { ready?: boolean; navigate?: (href: string) => void }) {
  view = useBackWithState({ fallbackHref: '/home', ready, navigate });
  filter = useKeptState('filter', 'all') as unknown as [string, (value: string) => void];
  return null;
}

beforeEach(() => {
  view = null;
  filter = null;
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe('useBackWithState', () => {
  it('starts a fresh visit at the top with the initial filter', () => {
    const win = fakeWindow({ state: null, href: '/clients' });
    win.scrollY = 300;
    act(() => { renderer = create(<Page />); });
    expect(win.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(filter![0]).toBe('all');
    expect(win.history.scrollRestoration).toBe('manual');
  });

  it('keeps the filter and the scroll on the entry and restores both when the person comes back', () => {
    const win = fakeWindow({ state: { idx: 0 }, href: '/clients' });
    act(() => { renderer = create(<Page />); });
    act(() => filter![1]('late'));
    win.scrollY = 640;
    act(() => win.emit('scroll'));
    expect(win.current().state).toMatchObject({ idx: 0, standardKept: { filter: 'late' }, standardScrollY: 640 });

    act(() => openKeepingPlace('/clients/sara'));
    expect(win.current().href).toBe('/clients/sara');
    expect(canReturn()).toBe(true);
    act(() => renderer!.unmount());
    renderer = null;

    act(() => { renderer = create(<Page />); });
    expect(view!.cameFromApp).toBe(true);
    act(() => view!.back());
    expect(win.history.back).toHaveBeenCalledTimes(1);
    act(() => renderer!.unmount());
    win.scrollY = 0;
    act(() => { renderer = create(<Page />); });
    expect(filter![0]).toBe('late');
    expect(win.scrollY).toBe(640);
  });

  it('waits for the content before restoring the scroll', () => {
    const win = fakeWindow({ state: { standardScrollY: 900 }, href: '/clients' });
    act(() => { renderer = create(<Page ready={false} />); });
    expect(win.scrollTo).not.toHaveBeenCalled();
    act(() => renderer!.update(<Page ready />));
    expect(win.scrollY).toBe(900);
  });

  it('a page left by back neither scrolls nor saves onto the entry the person came back to (run 49333202686)', () => {
    const win = fakeWindow({ state: { idx: 0, standardScrollY: 1501 }, href: '/properties' });
    win.history.pushState({ idx: 1 }, '', '/properties?building=b7');
    win.scrollY = 1501;
    // The building is still loading when the person goes back: its page stays on screen a moment longer.
    act(() => { renderer = create(<Page ready={false} />); });
    act(() => win.history.back());
    act(() => renderer!.update(<Page ready />));
    expect(win.scrollTo).not.toHaveBeenCalled();
    win.scrollY = 0;
    act(() => win.emit('scroll'));
    act(() => win.emit('pagehide'));
    expect(win.current().state).toMatchObject({ idx: 0, standardScrollY: 1501 });
    act(() => renderer!.unmount());
    // The list then mounts on its own entry and finds its place.
    win.scrollY = 0;
    act(() => { renderer = create(<Page />); });
    expect(win.scrollY).toBe(1501);
  });

  it('keeps saving after the router replaces its own entry (a filter written to the address)', () => {
    const win = fakeWindow({ state: { idx: 2 }, href: '/clients' });
    act(() => { renderer = create(<Page />); });
    win.history.replaceState({ idx: 2, key: 'b' }, '');
    win.scrollY = 420;
    act(() => win.emit('scroll'));
    expect(win.current().state).toMatchObject({ idx: 2, standardScrollY: 420 });
  });

  it('goes to the fallback page when the person arrived from outside the app', () => {
    const win = fakeWindow({ state: null, href: '/clients/sara' });
    const navigate = vi.fn();
    act(() => { renderer = create(<Page navigate={navigate} />); });
    expect(view!.cameFromApp).toBe(false);
    act(() => view!.back());
    expect(win.history.back).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/home');
  });

  it('treats a React Router entry after the first as returnable', () => {
    fakeWindow({ state: { idx: 3, key: 'a' }, href: '/clients/sara' });
    expect(canReturn()).toBe(true);
  });

  it('uses the router to move forward and still marks the new entry', () => {
    const win = fakeWindow({ state: { idx: 0 }, href: '/clients' });
    const navigate = vi.fn((href: string) => win.history.pushState({ idx: 1 }, '', href));
    openKeepingPlace('/clients/sara', navigate);
    expect(navigate).toHaveBeenCalledWith('/clients/sara');
    expect(win.current().state).toMatchObject({ idx: 1, standardCanReturn: true });
    expect(win.entries[0]!.state).toMatchObject({ idx: 0, standardScrollY: 0 });
  });
});

function fakeBox(scrollTop = 0) {
  const listeners = new Set<() => void>();
  return {
    scrollTop, scrollHeight: 3000, clientHeight: 500,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    emit: () => listeners.forEach((listener) => listener()),
  };
}

function Box({ box, ready = true }: { box: ReturnType<typeof fakeBox>; ready?: boolean }) {
  const set = useKeptBoxScroll('list', ready);
  useEffect(() => { set(box as unknown as HTMLElement); }, [box, set]);
  return null;
}

describe('useKeptBoxScroll (RV-D87-1)', () => {
  it('keeps a table box\'s own scroll on the entry and brings it back with Back', () => {
    const win = fakeWindow({ state: { idx: 0 }, href: '/properties' });
    const first = fakeBox();
    act(() => { renderer = create(<Box box={first} />); });
    first.scrollTop = 900;
    act(() => first.emit());
    expect(win.current().state).toMatchObject({ idx: 0, standardBoxScroll: { list: 900 } });
    win.history.pushState({ idx: 1 }, '', '/properties?building=b7');
    act(() => renderer!.unmount());
    act(() => win.history.back());
    const again = fakeBox();
    act(() => { renderer = create(<Box box={again} ready={false} />); });
    expect(again.scrollTop).toBe(0);
    act(() => renderer!.update(<Box box={again} />));
    expect(again.scrollTop).toBe(900);
  });

  it('a box left by back does not save onto the entry the person came back to', () => {
    const win = fakeWindow({ state: { idx: 0, standardBoxScroll: { list: 900 } }, href: '/properties' });
    win.history.pushState({ idx: 1 }, '', '/properties?building=b7');
    const left = fakeBox();
    act(() => { renderer = create(<Box box={left} />); });
    act(() => win.history.back());
    left.scrollTop = 0;
    act(() => left.emit());
    expect(win.current().state).toMatchObject({ idx: 0, standardBoxScroll: { list: 900 } });
  });
});
