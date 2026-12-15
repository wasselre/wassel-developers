import { useLayoutEffect, type RefObject } from 'react';

/**
 * Where the chats section starts on the page and how tall the section bar is, so the inbox fills exactly the rest of
 * the screen (src/pages/Sales/salesNav.css, `.app-sales-whatsapp`). The same measure as the Sales WhatsApp section
 * (SalesWhatsAppFrame): the bar wraps or changes height with the width and the language, and anything above it may
 * change height after the first paint, so it is measured again then.
 */
export function useInboxPlacement(frameRef: RefObject<HTMLDivElement | null>, key: string): void {
  useLayoutEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const place = () => {
      el.style.setProperty('--app-wa-top', `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`);
      const bar = el.querySelector<HTMLElement>('.shell-tabs');
      if (bar) {
        const gap = parseFloat(getComputedStyle(bar).marginBottom) || 0;
        // A notice above the chats (a refused section) takes its height from the inbox too.
        const notice = el.querySelector<HTMLElement>('.wa-inbox-notice');
        const noticeHeight = notice ? notice.getBoundingClientRect().height + (parseFloat(getComputedStyle(notice).marginBottom) || 0) : 0;
        el.style.setProperty('--app-wa-bar', `${Math.round(bar.getBoundingClientRect().height + gap + noticeHeight)}px`);
      }
    };
    place();
    const bar = el.querySelector<HTMLElement>('.shell-tabs');
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (bar) observer?.observe(bar);
    const notice = el.querySelector<HTMLElement>('.wa-inbox-notice');
    if (notice) observer?.observe(notice);
    observer?.observe(document.body);
    const header = document.querySelector<HTMLElement>('header.shell-bar');
    if (header) observer?.observe(header);
    let live = true;
    void document.fonts?.ready.then(() => { if (live) place(); });
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    return () => { live = false; observer?.disconnect(); window.removeEventListener('resize', place); window.visualViewport?.removeEventListener('resize', place); };
  }, [frameRef, key]);
}
