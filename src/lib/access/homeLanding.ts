/**
 * Where the root address opens (coordinator decision, 2026-12-08; the owner may reverse it;
 * docs/sales/field-rep-view.md «Where the app opens»). The home page is the dashboards
 * (owner, 2026-10-20). Someone who cannot open the dashboards and holds roles of their own in
 * exactly one workspace opens that workspace instead: its first row in the menu they may open.
 * A workspace's default role reaches every active person, so it never counts here. Everyone
 * else stays on the home page. Nothing here grants or removes access: the row must already
 * open for the person, by the same page grants the menu and the route guard read.
 */
import { CUSTOM_PAGES, type CustomPageDef } from '@/lib/customPages';
import { isPortalAccount } from '@/lib/propertyManagement/portalAccount';
import { PAGE_GRANTS, workspacePageGrant } from './pages';
import type { MyAccess } from './types';
import { useAccessStore } from './useAccess';
import { useMyRoleFacts } from './fieldRep';

/** The page that opens the home page's dashboards. */
export const DASHBOARDS_PAGE = 'sw_dashboard';

/** Pure, for tests: the route the root opens for this person, or null for the home page. */
export function ownWorkspaceLanding(p: {
  me: MyAccess | null;
  /** Workspaces (ids) where the person holds a role of their own. */
  workspaces: readonly string[];
  /** Whether the person may open a page; defaults to the workspace page grants. */
  canPage?: (pageId: string) => boolean;
  pages?: readonly CustomPageDef[];
}): string | null {
  const { me } = p;
  if (!me || me.is_owner || p.workspaces.length !== 1) return null;
  const canPage = p.canPage ?? ((pageId: string) => workspacePageGrant(me, pageId));
  if (canPage(DASHBOARDS_PAGE)) return null;
  const kind = me.workspaces.find((w) => w.id === p.workspaces[0])?.kind;
  if (!kind) return null;
  // The menu's own rule (Sidebar.tsx): a listed row, «My portal» only for a portal account.
  const row = (p.pages ?? CUSTOM_PAGES).find((page) => !page.hidden_from_sidebar && !page.archived
    && PAGE_GRANTS[page.id]?.kind === kind
    && (page.id !== 'property_portal' || isPortalAccount(me))
    && canPage(page.id));
  return row?.route ?? null;
}

export interface HomeLanding {
  /** Where to go instead of the home page, or null. */
  path: string | null;
  /**
   * The person cannot open the dashboards and their own roles are still being read: the home
   * page waits instead of showing and then leaving. False while access itself is loading, so
   * nobody who sees the dashboards waits longer than today.
   */
  waiting: boolean;
}

export function useHomeLanding(): HomeLanding {
  const me = useAccessStore((s) => s.me);
  const { facts, known, exempt } = useMyRoleFacts();
  if (!me || exempt || me.is_owner || workspacePageGrant(me, DASHBOARDS_PAGE)) return { path: null, waiting: false };
  if (!known) return { path: null, waiting: true };
  return { path: ownWorkspaceLanding({ me, workspaces: facts.workspaces }), waiting: false };
}
