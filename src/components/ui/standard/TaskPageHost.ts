import { createContext, createElement, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './TaskPage.css';
interface Host { register: () => () => void; target: HTMLElement | null }
/** A long child task renders into its owning screen's page slot; the parent stays mounted for return. */
export const TaskPageHostContext = createContext<Host | null>(null);
export function useTaskPageHost() {
  const parent = useContext(TaskPageHostContext);
  const tasks = useRef(new Set<symbol>()), [count, setCount] = useState(0), [target, setTarget] = useState<HTMLElement | null>(null);
  const register = useCallback(() => {
    const id = Symbol('task-page'); tasks.current.add(id); setCount(tasks.current.size);
    const releaseParent = parent?.register(); let released = false;
    return () => { if (released) return; released = true; tasks.current.delete(id); setCount(tasks.current.size); releaseParent?.(); };
  }, [parent?.register]);
  const value = useMemo(() => ({ register, target }), [register, target]);
  return { active: count > 0, value, setTarget };
}
/** A nested screen reuses its existing page host, preserving the nearest reference-window boundary. */
export function TaskPageBoundary({ children }: { children: ReactNode }) {
  const existing = useContext(TaskPageHostContext), host = useTaskPageHost();
  const content = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState<Element | null>(() => typeof document === 'undefined' ? null : document.fullscreenElement);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const sync = () => setFullscreen(document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  if (existing) return createElement(Fragment, null, children);
  // display:none on the native fullscreen ancestor also hides its portaled task. Keep the surface mounted,
  // hide the background through visibility, and render the page slot on that same top layer.
  const fullscreenWithin = !!fullscreen && !!content.current?.contains(fullscreen);
  const page = createElement('div', { className: 'standard-task-boundary__page', ref: host.setTarget, hidden: !host.active, 'data-task-fullscreen-page': fullscreenWithin || undefined });
  return createElement(TaskPageHostContext.Provider, { value: host.value },
    createElement('div', { className: 'standard-task-boundary' },
      createElement('div', { className: 'standard-task-boundary__content', ref: content, hidden: host.active && !fullscreenWithin, 'data-task-fullscreen': host.active && fullscreenWithin || undefined }, children),
      fullscreenWithin ? createPortal(page, fullscreen) : page,
    ),
  );
}
