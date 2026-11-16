import { useCallback, useEffect, useRef } from 'react';

/**
 * The app's top bar is sticky (Header.tsx), so anything else sticky on a page must stop below it. The bar's
 * drawn height (its banners and notices included; 0 when the phone hides it) is published as the CSS variable
 * `--shell-bar-h` on the root element. In-page sticky parts use `top: calc(var(--shell-bar-h, 0px) + …)`.
 */
export const SHELL_BAR_VAR = '--shell-bar-h';

export function useShellBarHeight(): (el: HTMLElement | null) => void {
  const observer = useRef<ResizeObserver | null>(null);
  const publish = (el: HTMLElement | null) => {
    if (typeof document === 'undefined') return;
    const h = el ? Math.round(el.getBoundingClientRect().height) : 0;
    document.documentElement.style.setProperty(SHELL_BAR_VAR, `${h}px`);
  };
  useEffect(() => () => {
    observer.current?.disconnect();
    if (typeof document !== 'undefined') document.documentElement.style.setProperty(SHELL_BAR_VAR, '0px');
  }, []);
  return useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    publish(el);
    if (el && typeof ResizeObserver !== 'undefined') {
      observer.current = new ResizeObserver(() => publish(el));
      observer.current.observe(el);
    }
  }, []);
}
