/**
 * Where a workspace's sections are drawn on a computer (owner request, 2026-12-06):
 *
 * - 'page' (the default): the section bar at the top of every workspace page (WorkspaceFrame.tsx, P6).
 * - 'sidebar': the sections are listed in the side menu under the open workspace's name, and every section is a full
 *   page with no bar above it.
 *
 * The choice is kept in this browser (like the folded side menu), for this company's app. A phone always keeps the page bar: its side menu is a drawer, so
 * sections hidden there would be one tap further away. A folded side menu (icon rail) keeps it too.
 *
 * The open workspace's bar hands its sections here while 'sidebar' is chosen, and the side menu draws them.
 */
import { create } from 'zustand';
import { appLocalStorage } from '@/lib/isolation/storage';
import type { WorkspaceTab } from './WorkspaceFrame';

export type SectionPlacement = 'page' | 'sidebar';

const KEY = 'workspace_sections_placement';

function readPlacement(): SectionPlacement {
  try {
    return appLocalStorage.getItem(KEY) === 'sidebar' ? 'sidebar' : 'page';
  } catch {
    return 'page';
  }
}

export interface SidebarSections {
  /** Identifies the bar that handed these in, so an older bar unmounting late never clears a newer one. */
  owner: symbol;
  label: string;
  tabs: readonly WorkspaceTab[];
  active: string | undefined;
}

interface SectionPlacementState {
  placement: SectionPlacement;
  /**
   * The side menu is folded to its icon rail. Sections then stay in the page bar: a rail has room only for icons, and
   * a section without one (Finance) or beside the workspace icons could not be read or told apart (A4, B5.2).
   */
  railCollapsed: boolean;
  sections: SidebarSections | null;
  /**
   * The top bar's slot for the open workspace's tools (Sales: «أدوات») while its sections are in the side menu. Owner,
   * 8 Dec 2026: that mode leaves no row on the page, so the tools go up into the top bar and the page moves up.
   */
  toolsHost: HTMLElement | null;
  setToolsHost: (host: HTMLElement | null) => void;
  setPlacement: (placement: SectionPlacement) => void;
  setRailCollapsed: (railCollapsed: boolean) => void;
  showSections: (sections: SidebarSections) => void;
  clearSections: (owner: symbol) => void;
}

export const useSectionPlacement = create<SectionPlacementState>((set, get) => ({
  placement: typeof window === 'undefined' ? 'page' : readPlacement(),
  railCollapsed: false,
  sections: null,
  toolsHost: null,
  setToolsHost: (toolsHost) => set({ toolsHost }),
  setRailCollapsed: (railCollapsed) => set({ railCollapsed }),
  setPlacement: (placement) => {
    try {
      appLocalStorage.setItem(KEY, placement);
    } catch {
      // Private windows may refuse storage; the choice then lasts until the page reloads.
    }
    set({ placement });
  },
  showSections: (sections) => set({ sections }),
  clearSections: (owner) => {
    if (get().sections?.owner === owner) set({ sections: null });
  },
}));

/**
 * The sidebar sections that belong under a side-menu row whose route is `route`: the open workspace's sections when
 * every one of them lives under that route. A workspace whose sections live elsewhere gets none.
 */
export function sectionsUnder(sections: SidebarSections | null, route: string): SidebarSections | null {
  if (!sections || sections.tabs.length === 0 || route === '/') return null;
  const base = route.replace(/\/+$/, '');
  const inside = (href: string) => {
    const path = href.split(/[?#]/)[0]!;
    return path === base || path.startsWith(`${base}/`);
  };
  return sections.tabs.every((tab) => inside(tab.href)) ? sections : null;
}

/**
 * The side menu's workspace folds (owner, 2026-12-06): with sections in the menu, each workspace row opens and closes
 * its own list. Several can be open at once, and one closes only when its row is clicked again.
 *
 * A workspace's list is the one its own bar handed in the last time it was opened (already filtered by that person's
 * permissions), so a fold can show sections of a workspace the person is not in. It is kept per person in this browser,
 * without icons (they come back on the next visit), and refreshed each time the workspace is opened. A section that
 * stopped being allowed since is still refused by its page.
 */
export interface MenuFold {
  label: string;
  tabs: readonly WorkspaceTab[];
}

interface SidebarMenusState {
  /** The person the folds below belong to; another person on this browser starts from their own. */
  person: string | null;
  open: readonly string[];
  remembered: Readonly<Record<string, MenuFold>>;
  loadFor: (person: string | null) => void;
  toggle: (row: string, open?: boolean) => void;
  remember: (row: string, fold: MenuFold) => void;
}

const MENUS_KEY = 'workspace_sections_menus';

interface StoredMenus {
  open?: unknown;
  remembered?: Record<string, { label?: unknown; tabs?: Array<{ key?: unknown; label?: unknown; href?: unknown }> }>;
}

function readMenus(person: string): { open: string[]; remembered: Record<string, MenuFold> } {
  try {
    const raw = appLocalStorage.getItem(`${MENUS_KEY}:${person}`);
    if (!raw) return { open: [], remembered: {} };
    const stored = JSON.parse(raw) as StoredMenus;
    const open = Array.isArray(stored.open) ? stored.open.filter((value): value is string => typeof value === 'string') : [];
    const remembered: Record<string, MenuFold> = {};
    for (const [row, fold] of Object.entries(stored.remembered ?? {})) {
      if (typeof fold?.label !== 'string' || !Array.isArray(fold.tabs)) continue;
      const tabs = fold.tabs
        .filter((tab) => typeof tab?.key === 'string' && typeof tab.label === 'string' && typeof tab.href === 'string' && /^\/(?!\/)/.test(tab.href))
        .map((tab) => ({ key: tab.key as string, label: tab.label as string, href: tab.href as string }));
      if (tabs.length) remembered[row] = { label: fold.label, tabs };
    }
    return { open, remembered };
  } catch {
    return { open: [], remembered: {} };
  }
}

function writeMenus(person: string | null, open: readonly string[], remembered: Readonly<Record<string, MenuFold>>) {
  if (!person) return;
  try {
    const plain = Object.fromEntries(Object.entries(remembered).map(([row, fold]) => [row, {
      label: fold.label,
      tabs: fold.tabs.map(({ key, label, href }) => ({ key, label, href })),
    }]));
    appLocalStorage.setItem(`${MENUS_KEY}:${person}`, JSON.stringify({ open, remembered: plain }));
  } catch {
    // Storage refused: the folds last until the page reloads.
  }
}

const sameFold = (a: MenuFold | undefined, b: MenuFold) => Boolean(a) && a!.label === b.label && a!.tabs.length === b.tabs.length
  && a!.tabs.every((tab, i) => tab.key === b.tabs[i]!.key && tab.label === b.tabs[i]!.label && tab.href === b.tabs[i]!.href
    && tab.icon === b.tabs[i]!.icon);

export const useSidebarMenus = create<SidebarMenusState>((set, get) => ({
  person: null,
  open: [],
  remembered: {},
  loadFor: (person) => {
    if (get().person === person) return;
    set(person ? { person, ...readMenus(person) } : { person: null, open: [], remembered: {} });
  },
  toggle: (row, open) => {
    const { person, open: current, remembered } = get();
    const isOpen = current.includes(row);
    const next = open ?? !isOpen;
    if (next === isOpen) return;
    const list = next ? [...current, row] : current.filter((value) => value !== row);
    set({ open: list });
    writeMenus(person, list, remembered);
  },
  remember: (row, fold) => {
    const { person, open, remembered } = get();
    if (sameFold(remembered[row], fold)) return;
    const next = { ...remembered, [row]: { label: fold.label, tabs: fold.tabs } };
    set({ remembered: next });
    writeMenus(person, open, next);
  },
}));
