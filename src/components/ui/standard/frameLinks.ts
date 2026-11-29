import type { MouseEvent } from 'react';
import type { StandardIcon } from './icons';
import type { Navigate } from './useBackWithState';

export interface FrameLink {
  key: string;
  label: string;
  href: string;
  icon?: StandardIcon;
  /**
   * A path prefix ("/sales") that makes this item current on any page under it, so the marked item follows the
   * route (nested pages included) without the caller working out the key. "/" matches only the home page itself,
   * so a page that belongs to no workspace marks nothing.
   */
  match?: string;
  /** A small count beside the label ("2" new requests): `text` is shown, `label` is read out ("New: 2"). */
  badge?: FrameBadge;
  /** A shorter name for the phone bottom bar, where long labels are cut off. */
  phoneLabel?: string;
}

export interface FrameBadge {
  text: string;
  label: string;
}

function underPrefix(path: string, prefix: string) {
  const clean = prefix.replace(/\/+$/, '') || '/';
  if (clean === '/') return path === '/';
  return path === clean || path.startsWith(`${clean}/`);
}

/**
 * The current item's key: `currentKey` when it names an item, otherwise the item whose `match` is the longest prefix
 * of `currentPath`, so exactly one item is marked.
 */
export function currentLinkKey(items: FrameLink[], currentKey?: string, currentPath?: string) {
  if (currentKey && items.some((item) => item.key === currentKey)) return currentKey;
  if (!currentPath) return undefined;
  const path = currentPath.split(/[?#]/)[0] || '/';
  let best: FrameLink | undefined;
  for (const item of items) {
    if (!item.match || !underPrefix(path, item.match)) continue;
    if (!best || item.match.length > (best.match?.length ?? 0)) best = item;
  }
  return best?.key;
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
