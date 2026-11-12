import type { LucideIcon } from 'lucide-react';
import { BarChart3, Building2, CalendarDays, House, Megaphone, PenLine } from 'lucide-react';
import { workspacePageGrant } from '@/lib/access/pages';
import type { MyAccess } from '@/lib/access/types';

/**
 * The workspace follows the developer's own path: a project's facts, what is made from
 * them, where it goes, and what it brings. Each tab and link is one PAGE_GRANTS page,
 * so a role sees exactly what it holds, and App.tsx guards the same pages.
 */
export interface WorkspaceLink { to: string; ar: string; en: string; page: string | null; owns: string[] }
export interface WorkspaceTab {
  key: 'home' | 'projects' | 'studio' | 'social' | 'ads' | 'results';
  to: string; ar: string; en: string; Icon: LucideIcon;
  /** The PAGE_GRANTS page that opens the tab. */
  page: string;
  /** The addresses that belong to it (Home owns only /m itself). */
  owns: string[];
  exact?: boolean;
  links: WorkspaceLink[];
}

export const WORKSPACE_TABS: WorkspaceTab[] = [
  { key: 'home', to: '/m', ar: 'الرئيسية', en: 'Home', Icon: House, page: 'marketing_home', owns: ['/m', '/m/readiness'], exact: true, links: [] },
  { key: 'projects', to: '/m/projects', ar: 'المشاريع', en: 'Projects', Icon: Building2, page: 'marketing_projects', owns: ['/m/projects'], links: [] },
  {
    key: 'studio', to: '/m/content', ar: 'الاستوديو', en: 'Studio', Icon: PenLine, page: 'marketing_make',
    owns: ['/m/content', '/m/my-work', '/m/studio', '/m/library'],
    links: [
      { to: '/m/content', ar: 'الطلبات', en: 'Requests', page: null, owns: ['/m/content', '/m/my-work'] },
      { to: '/m/studio', ar: 'الكاتب', en: 'Writer', page: 'marketing_studio', owns: ['/m/studio', '/m/studio/cards', '/m/studio/profiles', '/m/studio/learn'] },
      { to: '/m/studio/designer', ar: 'المصمم', en: 'Designer', page: 'marketing_designer', owns: ['/m/studio/designer'] },
      { to: '/m/studio/brochures', ar: 'البروشورات', en: 'Brochures', page: 'marketing_brochures', owns: ['/m/studio/brochures'] },
      { to: '/m/studio/brand', ar: 'الهوية', en: 'Brand', page: 'marketing_studio', owns: ['/m/studio/brand'] },
      { to: '/m/library', ar: 'مواد تسويقية', en: 'Marketing material', page: 'marketing_library', owns: ['/m/library'] },
    ],
  },
  {
    key: 'social', to: '/m/calendar', ar: 'السوشال', en: 'Social', Icon: CalendarDays, page: 'marketing_social',
    owns: ['/m/calendar', '/m/publishing', '/m/social'],
    links: [
      { to: '/m/calendar', ar: 'التقويم', en: 'Calendar', page: 'marketing_social', owns: ['/m/calendar'] },
      { to: '/m/publishing', ar: 'النشر', en: 'Publishing', page: 'marketing_social', owns: ['/m/publishing'] },
      { to: '/m/social', ar: 'الحسابات', en: 'Accounts', page: 'marketing_social', owns: ['/m/social'] },
      { to: '/m/social/results', ar: 'نتائج المنشورات', en: 'Post results', page: 'marketing_results', owns: ['/m/social/results'] },
    ],
  },
  {
    key: 'ads', to: '/m/campaigns', ar: 'الإعلانات', en: 'Ads', Icon: Megaphone, page: 'marketing_ads',
    owns: ['/m/campaigns', '/m/rules', '/m/spend', '/m/ad-reviews', '/m/connections'],
    links: [
      { to: '/m/campaigns', ar: 'الحملات', en: 'Campaigns', page: 'marketing_ads', owns: ['/m/campaigns'] },
      { to: '/m/rules', ar: 'القواعد', en: 'Rules', page: 'marketing_rules', owns: ['/m/rules'] },
      { to: '/m/spend', ar: 'الإنفاق', en: 'Spend', page: 'marketing_spend', owns: ['/m/spend'] },
      { to: '/m/ad-reviews', ar: 'مراجعة الإعلانات', en: 'Ad reviews', page: 'marketing_ad_reviews', owns: ['/m/ad-reviews'] },
      { to: '/m/connections', ar: 'الحسابات المتصلة', en: 'Connections', page: 'marketing_connections', owns: ['/m/connections'] },
    ],
  },
  { key: 'results', to: '/m/results', ar: 'النتائج', en: 'Results', Icon: BarChart3, page: 'marketing_results', owns: ['/m/results'], links: [] },
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** The tab an address belongs to. */
export function tabOfPath(path: string): WorkspaceTab | undefined {
  return WORKSPACE_TABS.find((t) => t.owns.some((p) => (t.exact && p === '/m' ? path === '/m' || path === '/m/' : under(path, p))));
}

/** The link an address belongs to: the longest prefix wins, so /m/social/results is not Accounts. */
export function linkOfPath(tab: WorkspaceTab | undefined, path: string): WorkspaceLink | undefined {
  let best: WorkspaceLink | undefined; let length = -1;
  for (const link of tab?.links ?? []) for (const p of link.owns) if (under(path, p) && p.length > length) { best = link; length = p.length; }
  return best;
}

/**
 * Whether this person's role opens an address, by the same pages App.tsx guards: a link they cannot
 * follow is shown as text, never as a way out of Marketing. Addresses outside the workspace pass.
 */
export function pathAllowed(me: MyAccess | null, to: string): boolean {
  const path = to.split(/[?#]/)[0] ?? to;
  const tab = tabOfPath(path);
  if (!tab) return true;
  const link = linkOfPath(tab, path);
  return workspacePageGrant(me, link?.page ?? tab.page);
}

export const visibleTabs = (me: MyAccess | null) => WORKSPACE_TABS.filter((t) =>
  workspacePageGrant(me, t.page) || t.links.some((l) => workspacePageGrant(me, l.page ?? t.page)));
export const visibleLinks = (tab: WorkspaceTab | undefined, me: MyAccess | null) =>
  (tab?.links ?? []).filter((l) => pathAllowed(me, l.to));
/** A section opens at its parent page, or its first permitted child when the parent is denied. */
export function tabDestination(tab: WorkspaceTab, me: MyAccess | null): string {
  return workspacePageGrant(me, tab.page) ? tab.to : visibleLinks(tab, me)[0]?.to ?? tab.to;
}
