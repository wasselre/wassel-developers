import { createContext, createElement, useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { openKeepingPlace } from '@/components/ui/standard/useBackWithState';
import { captureTaskPageReturn, restoreTaskPageReturn, type TaskPageReturn } from '@/components/ui/standard/TaskPage';
import { dashboardAuthoritySnapshot, useDashboardPrivate } from './dashboardPrivate';

const PlaceContext = createContext('dashboards');
/** Distinguish identical report blocks in different dashboards without changing their API payloads. */
export function DashboardPlace({ name, children }: { name: string; children: ReactNode }) {
  const parent = useContext(PlaceContext);
  return createElement(PlaceContext.Provider, { value: `${parent}/${name}` }, children);
}
/** Same-tab entry state contains UI selectors only. Rows are always read again after a route remount. */
export function useDashboardPlace<T>(key: string, initial: () => T) {
  const entry = useLocation().key, placement = useContext(PlaceContext);
  return useDashboardPrivate(`place:${entry}:${placement}:${key}`, initial);
}

/** A record route saves its opener; restore only after the current scope's reader has finished. */
export function useDashboardOpen(key: string, ready: boolean, surface?: () => ParentNode) {
  const navigate = useNavigate(), returning = useDashboardReturn(`record:${key}`, surface);
  useEffect(() => { if (ready) returning.restore(); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return (href: string) => { returning.capture(); openKeepingPlace(href, navigate); };
}

/** Current-page edits return to their precise card and scroll, after the page slot is visible again. */
export function useDashboardReturn(key?: string, surface?: () => ParentNode) {
  const local = useId();
  const [savedPosition, setPosition] = useDashboardPlace<{ scope: string; value: TaskPageReturn } | null>(`focus:${key ?? local}`, () => null);
  const position = useRef(savedPosition), frame = useRef(0);
  if (key) position.current = savedPosition;
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const capture = () => { position.current = { scope: dashboardAuthoritySnapshot(), value: captureTaskPageReturn() }; if (key) setPosition(position.current); };
  const restore = () => {
    cancelAnimationFrame(frame.current); const saved = position.current, deadline = Date.now() + 2000;
    let ours: Element | null = null;
    const attempt = () => {
      if (!saved || dashboardAuthoritySnapshot() !== saved.scope || Date.now() > deadline) return;
      const active = document.activeElement;
      // A person who has already tapped a field keeps focus; a new task's automatic title may yield to its card.
      if (active instanceof HTMLElement && active !== document.body && !/^H[1-6]$/.test(active.tagName) && active.getClientRects().length
        && active !== saved.value.opener && active !== ours && !active.closest('[hidden],[inert],[aria-hidden="true"]')) return;
      const root = document.querySelector('[data-task-page]') ?? surface?.() ?? document;
      // Names and facts may legitimately change while the record is open. Match the freshly read
      // row's explicit open control by its stable key, within this caller-owned report surface.
      const rowKey = saved.value.opener?.getAttribute('data-row-key');
      const fresh = rowKey && surface ? Array.from(root.querySelectorAll<HTMLElement>('[data-row-key]')).find(node => node.getAttribute('data-row-key') === rowKey) : null;
      const value = fresh ? { ...saved.value, opener: fresh, label: fresh.getAttribute('aria-label'), text: fresh.textContent ?? '', tag: fresh.tagName } : saved.value;
      const restored = restoreTaskPageReturn(value, root);
      if (restored) ours = document.activeElement;
      if (!restored || document.documentElement.scrollHeight - innerHeight + 1 < saved.value.top) frame.current = requestAnimationFrame(attempt);
    };
    frame.current = requestAnimationFrame(attempt);
  };
  return { capture, restore };
}
