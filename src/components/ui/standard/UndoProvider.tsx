import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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

export function UndoProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<UndoItem | null>(null);
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null);
  const activeRef = useRef<UndoItem | null>(null);
  const queue = useRef<UndoItem[]>([]);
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

  const pump = useCallback(() => {
    if (activeRef.current || !queue.current.length || !mounted.current) return;
    const next = queue.current.shift()!;
    activeRef.current = next;
    setActive(next);
  }, []);

  const show = useCallback((request: UndoRequest) => {
    queue.current.push({
      ...request,
      id: ++nextId.current,
      returnFocus: focusedElement(),
    });
    pump();
  }, [pump]);

  const finish = useCallback((id: number) => {
    if (activeRef.current?.id !== id) return;
    const completed = activeRef.current;
    activeRef.current = null;
    restoreFocus(completed.returnFocus);
    if (mounted.current) setActive(null);
  }, []);

  useEffect(() => {
    if (!active) pump();
  }, [active, pump]);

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
      <div className="standard-live-region" role="status" aria-live="polite" aria-atomic="true">
        {announcement && <span key={announcement.id}>{announcement.text}</span>}
      </div>
      {active && (
        <UndoBar
          key={active.id}
          message={active.message}
          duration={active.duration}
          onUndo={undo}
          onExpire={() => finish(active.id)}
          onDismiss={() => finish(active.id)}
        />
      )}
    </UndoContext.Provider>
  );
}
