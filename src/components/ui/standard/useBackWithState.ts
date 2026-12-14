import { useCallback, useEffect, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';

/**
 * F5: back returns to where the person came from, with their filters and scroll kept.
 *
 * Each history entry carries its own scroll position and kept values in `history.state`, beside whatever the router
 * stores there, so a fresh visit starts clean and going back finds the place exactly as it was left.
 */

const SCROLL_KEY = 'standardScrollY';
const KEPT_KEY = 'standardKept';
const RETURN_KEY = 'standardCanReturn';
const ENTRY_KEY = 'standardEntry';
const BOX_KEY = 'standardBoxScroll';

type EntryState = Record<string, unknown>;

function entryState(): EntryState {
  if (typeof window === 'undefined') return {};
  const state = window.history.state as unknown;
  return state && typeof state === 'object' ? state as EntryState : {};
}

function patchEntry(patch: EntryState) {
  if (typeof window === 'undefined') return;
  window.history.replaceState({ ...entryState(), ...patch }, '');
}

function keptValues(): Record<string, unknown> {
  const kept = entryState()[KEPT_KEY];
  return kept && typeof kept === 'object' ? kept as Record<string, unknown> : {};
}

/**
 * Which history entry is current: React Router's index (kept when the router replaces an entry, new on each push), or
 * an id of our own on an entry the router did not make. Null when the entry carries neither.
 */
function entryId(): string | null {
  const state = entryState();
  if (typeof state.idx === 'number') return `idx:${state.idx}`;
  return typeof state[ENTRY_KEY] === 'string' ? state[ENTRY_KEY] as string : null;
}

/** The current entry's id, writing one of our own when the entry carries none. */
function ownEntryId(): string {
  const id = entryId();
  if (id) return id;
  const own = `entry-${Math.random().toString(36).slice(2)}`;
  patchEntry({ [ENTRY_KEY]: own });
  return own;
}

/** Whether this entry was reached from inside the app, so history.back() stays in the app. */
export function canReturn() {
  const state = entryState();
  if (state[RETURN_KEY] === true) return true;
  // React Router numbers its entries; an index above 0 means an app page is behind this one.
  return typeof state.idx === 'number' && state.idx > 0;
}

export type Navigate = (href: string) => void;

function pushHref(href: string) {
  window.history.pushState({}, '', href);
  window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
}

/**
 * Opens another page and remembers this one: the scroll is saved on the current entry and the new entry is marked
 * as reachable by "back". Pass the router's navigate function; without one the history API is used directly.
 */
export function openKeepingPlace(href: string, navigate?: Navigate) {
  if (typeof window === 'undefined') return;
  patchEntry({ [SCROLL_KEY]: window.scrollY });
  if (navigate) navigate(href);
  else pushHref(href);
  patchEntry({ [RETURN_KEY]: true });
}

/**
 * A value kept on this history entry (filters, the chosen counter, a search). Coming back restores it; opening the
 * page fresh starts from `initial`. The value must survive structured cloning (plain data).
 */
export function useKeptState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (key in keptValues() ? keptValues()[key] as T : initial));
  const update = useCallback((next: SetStateAction<T>) => {
    setValue((current) => {
      const resolved = typeof next === 'function' ? (next as (previous: T) => T)(current) : next;
      patchEntry({ [KEPT_KEY]: { ...keptValues(), [key]: resolved } });
      return resolved;
    });
  }, [key]);
  return [value, update] as const;
}

export interface BackWithStateOptions {
  /** Where back goes when the person arrived from outside the app (a shared link). */
  fallbackHref: string;
  navigate?: Navigate;
  /** False while the content is still loading; the scroll is restored once it is true. */
  ready?: boolean;
}

/**
 * Saves this page's scroll as the person moves, restores it when they come back, and gives the back action:
 * history.back() when they came from inside the app (their filters and scroll come back with it), otherwise the
 * fallback page.
 */
export function useBackWithState({ fallbackHref, navigate, ready = true }: BackWithStateOptions) {
  const savedScroll = useRef<number | null>(null);
  const restored = useRef(false);
  const entry = useRef<string | null>(null);
  const [returnable] = useState(canReturn);

  useLayoutEffect(() => {
    const saved = entryState()[SCROLL_KEY];
    savedScroll.current = typeof saved === 'number' ? saved : null;
    entry.current = ownEntryId();
  }, []);

  // A page reads, restores and saves only the history entry it was opened on. After back (or forward) the page that is
  // left can stay on screen for a moment, while its data still arrives: its own first scroll to the top, and the save
  // that follows, must not land on the entry the person came back to (run 49333202686: a building still loading
  // scrolled to 0 after back and saved 0 over the list's 1501).
  const ours = () => {
    const id = entryId();
    return id === null || id === entry.current;
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    let frame = 0;
    const save = () => {
      if (!restored.current || !ours()) return;
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (ours()) patchEntry({ [SCROLL_KEY]: window.scrollY });
      });
    };
    const leave = () => {
      if (restored.current && ours()) patchEntry({ [SCROLL_KEY]: window.scrollY });
    };
    window.addEventListener('scroll', save, { passive: true });
    window.addEventListener('pagehide', leave);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', save);
      window.removeEventListener('pagehide', leave);
      window.history.scrollRestoration = previous;
    };
  }, []);

  useEffect(() => {
    if (!ready || restored.current || typeof window === 'undefined' || !ours()) return;
    const target = savedScroll.current;
    if (target === null) {
      window.scrollTo(0, 0);
      restored.current = true;
      return;
    }
    let frame = 0;
    const deadline = Date.now() + 1500;
    const attempt = () => {
      if (!ours()) return;
      const reachable = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo(0, Math.min(target, Math.max(0, reachable)));
      if (reachable >= target || Date.now() > deadline) {
        window.scrollTo(0, target);
        restored.current = true;
        return;
      }
      frame = window.requestAnimationFrame(attempt);
    };
    attempt();
    return () => window.cancelAnimationFrame(frame);
  }, [ready]);

  const back = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (canReturn()) {
      window.history.back();
      return;
    }
    if (navigate) navigate(fallbackHref);
    else window.location.assign(fallbackHref);
  }, [fallbackHref, navigate]);

  return { back, cameFromApp: returnable };
}

/**
 * F5 for a box that scrolls on its own (a computer table's scroll area, RV-D87-1): its scroll is kept on the history
 * entry under `key` and comes back with it once `ready`, like the page's in useBackWithState and bound the same way to
 * the entry the box was opened on. Returns the ref for the box; with no key it does nothing.
 */
export function useKeptBoxScroll(key: string | undefined, ready: boolean) {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const entry = useRef<string | null>(null);
  const saved = useRef<number | null>(null);
  const restored = useRef(false);
  const ours = () => {
    const id = entryId();
    return id === null || id === entry.current;
  };

  useLayoutEffect(() => {
    if (!key || typeof window === 'undefined') return;
    entry.current = ownEntryId();
    const all = entryState()[BOX_KEY];
    const value = all && typeof all === 'object' ? (all as Record<string, unknown>)[key] : undefined;
    saved.current = typeof value === 'number' ? value : null;
  }, [key]);

  useEffect(() => {
    if (!key || !box || typeof window === 'undefined') return;
    let frame = 0;
    const write = () => {
      if (!ours()) return;
      const all = entryState()[BOX_KEY];
      patchEntry({ [BOX_KEY]: { ...(all && typeof all === 'object' ? all as Record<string, unknown> : {}), [key]: box.scrollTop } });
    };
    const save = () => {
      if (!restored.current || !ours() || frame) return;
      frame = window.requestAnimationFrame(() => { frame = 0; write(); });
    };
    box.addEventListener('scroll', save, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      box.removeEventListener('scroll', save);
    };
  }, [key, box]);

  useEffect(() => {
    if (!key || !box || !ready || restored.current || typeof window === 'undefined' || !ours()) return;
    const target = saved.current;
    if (target === null) {
      restored.current = true;
      return;
    }
    let frame = 0;
    const deadline = Date.now() + 1500;
    const attempt = () => {
      if (!ours()) return;
      const reachable = box.scrollHeight - box.clientHeight;
      box.scrollTop = Math.min(target, Math.max(0, reachable));
      if (reachable >= target || Date.now() > deadline) {
        restored.current = true;
        return;
      }
      frame = window.requestAnimationFrame(attempt);
    };
    attempt();
    return () => window.cancelAnimationFrame(frame);
  }, [key, box, ready]);

  return setBox;
}
