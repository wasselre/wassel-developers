/**
 * DF-BW-3: leaving a changed record by any link in the app (the side menu, a link inside the page) asks first, as the
 * form's own back and the bar's back and breadcrumb do. The app uses BrowserRouter, which has no router-level blocker,
 * so the guard listens for link clicks before React Router does (capture phase on the document) while the form is
 * changed. The bar's own links already go through the page's guard (Header → useShellPage leave), so they are left
 * alone; links that open another tab, download, or leave the app are never stopped.
 */
import { useContext, useEffect, useRef } from 'react';
import { UNSAFE_NavigationContext, useNavigate } from 'react-router-dom';

/** The in-app address a click on a link would open, or null when the click is not one to stop. */
export function guardedLinkTarget(event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented' | 'target'>, here: { origin: string; href: string; basename?: string }): string | null {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const start = event.target as Element | null;
  const link = start && typeof start.closest === 'function' ? start.closest('a[href]') : null;
  // The bar's links and the page's own breadcrumb already ask through the form's guard.
  if (!link || link.closest('.shell-bar, .standard-page-top__breadcrumb')) return null;
  if (link.getAttribute('target') && link.getAttribute('target') !== '_self') return null;
  if (link.hasAttribute('download')) return null;
  let url: URL;
  try { url = new URL(link.getAttribute('href') ?? '', here.href); } catch { return null; }
  if (url.origin !== here.origin) return null;
  const current = new URL(here.href);
  if (url.pathname + url.search + url.hash === current.pathname + current.search + current.hash) return null;
  // The router's own address: without its basename (a design preview's), which navigate() adds back.
  const base = (here.basename ?? '/').replace(/\/+$/, '');
  if (base && !url.pathname.startsWith(`${base}/`) && url.pathname !== base) return null;
  return (base ? url.pathname.slice(base.length) || '/' : url.pathname) + url.search + url.hash;
}

/** Renders nothing; while `active`, an in-app link click runs through `ask(go)` (the form's unsaved-changes question). */
export function UnsavedLinkGuard({ active, ask }: { active: boolean; ask: (go: () => void) => void }): null {
  const navigate = useNavigate();
  const { basename } = useContext(UNSAFE_NavigationContext);
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined;
    const onClick = (event: MouseEvent) => {
      const target = guardedLinkTarget(event, { origin: window.location.origin, href: window.location.href, basename });
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current(() => navigate(target));
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [active, navigate, basename]);
  return null;
}
