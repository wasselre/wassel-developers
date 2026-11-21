import { useEffect, useRef } from 'react';
import { captureTaskPageReturn, restoreTaskPageReturn, type TaskPageReturn } from '@/components/ui/standard/TaskPage';
import { dashboardAuthoritySnapshot } from './dashboardPrivate';

/** Current-page edits return to their precise card and scroll, after the page slot is visible again. */
export function useDashboardReturn() {
  const position = useRef<{ scope: string; value: TaskPageReturn } | null>(null), frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const capture = () => { position.current = { scope: dashboardAuthoritySnapshot(), value: captureTaskPageReturn() }; };
  const restore = () => {
    cancelAnimationFrame(frame.current); const saved = position.current, deadline = Date.now() + 2000;
    let ours: Element | null = null;
    const attempt = () => {
      if (!saved || dashboardAuthoritySnapshot() !== saved.scope || Date.now() > deadline) return;
      const active = document.activeElement;
      // A person who has already tapped a field keeps focus; a new task's automatic title may yield to its card.
      if (active instanceof HTMLElement && active !== document.body && !/^H[1-6]$/.test(active.tagName) && active.getClientRects().length
        && active !== saved.value.opener && active !== ours && !active.closest('[hidden],[inert],[aria-hidden="true"]')) return;
      const root = document.querySelector('[data-task-page]') ?? document;
      const restored = restoreTaskPageReturn(saved.value, root);
      if (restored) ours = document.activeElement;
      if (!restored || document.documentElement.scrollHeight - innerHeight + 1 < saved.value.top) frame.current = requestAnimationFrame(attempt);
    };
    frame.current = requestAnimationFrame(attempt);
  };
  return { capture, restore };
}
