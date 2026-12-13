/**
 * Test stand-ins for two shared pieces that need a browser (their pop-up and menu are drawn in the page's body). Each
 * draws what the person sees once it is open, so a test still finds the words and presses the same action.
 */
import type { ReactNode } from 'react';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';

export const helpMock = { HelpButton: ({ children }: { children: ReactNode }) => <aside>{children}</aside> };
export const menuMock = {
  ActionsMenu: ({ items, ariaLabel }: { items: ActionsMenuItem[]; ariaLabel?: string }) => items.length
    ? <div role="menu" aria-label={ariaLabel}>{items.map((item) => <button key={item.key} type="button" role="menuitem" disabled={Boolean(item.disabledReason)} onClick={item.onClick}>{item.label}</button>)}</div> : null,
};
