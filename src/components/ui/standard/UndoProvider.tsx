import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { standardDirection, useStandardLanguage } from './language';
import { UndoBar } from './UndoBar';

export interface UndoRequest {
  message: string;
  undo: () => void | Promise<void>;
  duration?: number;
}

interface UndoItem extends UndoRequest {
  id: number;
  returnFocus: { focus: () => void; isConnected?: boolean } | null;
}

interface UndoContextValue {
  show: (request: UndoRequest) => void;
  announce: (message: string) => void;
}

const UndoContext = createContext<UndoContextValue | null>(null);

function focusedElement() {
  if (typeof document === 'undefined') return null;
  const element = document.activeElement as unknown;
  if (!element || typeof (element as { focus?: unknown }).focus !== 'function') return null;
  return element as { focus: () => void; isConnected?: boolean };
}

function restoreFocus(element: UndoItem['returnFocus']) {
  if (typeof document === 'undefined') return;
  const target = element?.isConnected === false ? null : element;
  if (target) {
    target.focus();
    return;
  }
  // What was removed is gone, and a window is open: focus stays in the window, not on the page behind it.
  const windows = document.querySelectorAll?.<HTMLElement>('.standard-overlay:not([data-suspended]) > [role="dialog"]');
  const open = windows?.[windows.length - 1];
  if (open) {
    open.focus({ preventScroll: true });
    return;
  }
  const main = document.querySelector?.('main');
  if (main instanceof HTMLElement) {
    main.tabIndex = -1;
    main.focus({ preventScroll: true });
  }
}

export function useUndo() {
  const context = useContext(UndoContext);
  if (!context) throw new Error('useUndo must be used inside UndoProvider.');
  return context;
}

export function useOptionalUndo() {
  return useContext(UndoContext);
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const language = useStandardLanguage();
  const direction = standardDirection(language);
  const [active, setActive] = useState<UndoItem | null>(null);
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null);
  const activeRef = useRef<UndoItem | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);
  const nextAnnouncement = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const announce = useCallback((message: string) => {
    setAnnouncement({ id: ++nextAnnouncement.current, text: message });
  }, []);

  const show = useCallback((request: UndoRequest) => {
    if (!mounted.current) return;
    const next = {
      ...request,
      id: ++nextId.current,
      returnFocus: focusedElement(),
    };
    activeRef.current = next;
    setActive(next);
  }, []);

  const finish = useCallback((id: number, expired = false) => {
    if (activeRef.current?.id !== id) return;
    const completed = activeRef.current;
    const focused = typeof document === 'undefined' ? null : document.activeElement;
    const shouldRestore = !expired || focused === null || focused === document.body
      || Boolean(bar.current?.contains(focused));
    activeRef.current = null;
    if (shouldRestore) restoreFocus(completed.returnFocus);
    if (mounted.current) setActive(null);
  }, []);

  useEffect(() => {
    if (active) announce(active.message);
  }, [active, announce]);

  const undo = useCallback(async () => {
    const current = activeRef.current;
    if (!current) return;
    await current.undo();
    finish(current.id);
  }, [finish]);

  const value = useMemo(() => ({ show, announce }), [show, announce]);

  return (
    <UndoContext.Provider value={value}>
      {children}
      <div className="standard-live-region" dir={direction} role="status" aria-live="polite" aria-atomic="true">
        {announcement && <span key={announcement.id}>{announcement.text}</span>}
      </div>
      {active && (
        <div ref={bar} dir={direction} data-undo-root>
          <UndoBar
            key={active.id}
            message={active.message}
            duration={active.duration}
            onUndo={undo}
            onExpire={() => finish(active.id, true)}
            onDismiss={() => finish(active.id)}
          />
        </div>
      )}
    </UndoContext.Provider>
  );
}
