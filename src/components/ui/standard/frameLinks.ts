import type { MouseEvent } from 'react';
import type { StandardIcon } from './icons';
import type { Navigate } from './useBackWithState';

export interface FrameLink {
  key: string;
  label: string;
  href: string;
  icon?: StandardIcon;
}

/**
 * Lets a real link (A2) move inside the app through the router while keeping open-in-new-tab and modified clicks.
 */
export function navigateOnClick(href: string, onNavigate?: Navigate) {
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onNavigate || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(href);
  };
}

export function warnOnce(condition: boolean, message: string) {
  if (condition && import.meta.env.DEV) console.warn(message);
}
