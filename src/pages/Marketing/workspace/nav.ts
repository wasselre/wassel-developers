import type { LucideIcon } from 'lucide-react';
import { BarChart3, Binoculars, ClipboardList, House, Megaphone, MessagesSquare, PenLine } from 'lucide-react';
import { workspacePageGrant } from '@/lib/access/pages';
import type { MyAccess } from '@/lib/access/types';
import { serviceOn } from '@/lib/services';

/**
 * The Marketing workspace is one bar of seven sections and a settings gear (owner, 15 December 2026,
 * research/marketing-product/APPROVED-STRUCTURE.md; design-standard choice B). Each section and each view inside it is
 * one PAGE_GRANTS page with its own permission, so a role sees exactly what it holds, and App.tsx guards the same pages.
 *
 * The addresses of the pages that already existed did not change when they moved into a section: a bookmark to
 * /m/calendar still opens the calendar, now under «المحتوى».
 */
export interface WorkspaceLink {
  to: string; ar: string; en: string;
  /** The PAGE_GRANTS page that opens the view; null for the content requests every marketing member works from. */
  page: string | null;
  owns: string[];
  /** An /api path the view needs: without it the view is not offered (AGENTS.md rule 10). */
  service?: string;
}
export type SectionKey = 'home' | 'plans' | 'campaigns' | 'content' | 'engagement' | 'market' | 'results';
export interface WorkspaceTab {
  key: SectionKey;
  to: string; ar: string; en: string; Icon: LucideIcon;
  /** The PAGE_GRANTS page that opens the section. */
  page: string;
  /** The addresses that belong to it (Home owns only /m itself and the readiness page). */
  owns: string[];
  exact?: boolean;
  /** A section whose own page is still an empty state (SectionPending): it opens at its first view with content. */
  pending?: true;
  links: WorkspaceLink[];
}

export const WORKSPACE_TABS: WorkspaceTab[] = [
  { key: 'home', to: '/m', ar: 'الرئيسية', en: 'Home', Icon: House, page: 'marketing_home', owns: ['/m', '/m/readiness'], exact: true, links: [] },
  {
    // Coordinator decision (owner may reverse): the projects' marketing facts sit with the plans until the project page's
    // Marketing tab in Projects & Inventory replaces them; there is no second project page.
    key: 'plans', to: '/m/plans', ar: 'الخطط', en: 'Plans', Icon: ClipboardList, page: 'marketing_plans', pending: true,
    owns: ['/m/plans', '/m/projects', '/m/clients'],
    links: [
      { to: '/m/plans', ar: 'الخطط', en: 'Plans', page: 'marketing_plans', owns: ['/m/plans'] },
      { to: '/m/projects', ar: 'المشاريع', en: 'Projects', page: 'marketing_projects', owns: ['/m/projects'] },
      { to: '/m/clients', ar: 'العملاء', en: 'Clients', page: 'marketing_clients', owns: ['/m/clients'] },
    ],
  },
  {
    key: 'campaigns', to: '/m/campaigns', ar: 'الحملات', en: 'Campaigns', Icon: Megaphone, page: 'marketing_ads',
    owns: ['/m/campaigns', '/m/rules', '/m/spend', '/m/connections'],
    links: [
      { to: '/m/campaigns', ar: 'الحملات', en: 'Campaigns', page: 'marketing_ads', owns: ['/m/campaigns'] },
      { to: '/m/rules', ar: 'القواعد', en: 'Rules', page: 'marketing_rules', owns: ['/m/rules'] },
      { to: '/m/spend', ar: 'الإنفاق', en: 'Spend', page: 'marketing_spend', owns: ['/m/spend'] },
      { to: '/m/connections', ar: 'الحسابات المتصلة', en: 'Connections', page: 'marketing_connections', owns: ['/m/connections'] },
    ],
  },
  {
    key: 'content', to: '/m/content', ar: 'المحتوى', en: 'Content', Icon: PenLine, page: 'marketing_make',
    owns: ['/m/content', '/m/my-work', '/m/packages', '/m/outdated', '/m/styles', '/m/studio', '/m/library', '/m/calendar', '/m/publishing', '/m/social'],
    links: [
      { to: '/m/content', ar: 'الطلبات', en: 'Requests', page: null, owns: ['/m/content', '/m/my-work'] },
      // The library comes second, so it stays in the row beside the requests on a phone (MB-BW-2).
      { to: '/m/library', ar: 'مواد تسويقية', en: 'Marketing material', page: 'marketing_library', owns: ['/m/library'] },
      { to: '/m/packages', ar: 'الحزم', en: 'Packages', page: 'marketing_packages', owns: ['/m/packages'] },
      { to: '/m/outdated', ar: 'تحتاج تحديثًا', en: 'Outdated', page: 'marketing_outdated', owns: ['/m/outdated'] },
      { to: '/m/studio', ar: 'الكاتب', en: 'Writer', page: 'marketing_studio', owns: ['/m/studio', '/m/studio/cards', '/m/studio/profiles', '/m/studio/learn'] },
      { to: '/m/studio/designer', ar: 'المصمم', en: 'Designer', page: 'marketing_designer', owns: ['/m/studio/designer'] },
      { to: '/m/studio/brochures', ar: 'البروشورات', en: 'Brochures', page: 'marketing_brochures', owns: ['/m/studio/brochures'] },
      { to: '/m/studio/brand', ar: 'الهوية', en: 'Brand', page: 'marketing_brand', owns: ['/m/studio/brand'] },
      { to: '/m/styles', ar: 'الأنماط', en: 'Styles', page: 'marketing_styles', owns: ['/m/styles'] },
      { to: '/m/calendar', ar: 'التقويم', en: 'Calendar', page: 'marketing_calendar', owns: ['/m/calendar'] },
      { to: '/m/publishing', ar: 'النشر', en: 'Publishing', page: 'marketing_publishing', owns: ['/m/publishing'] },
      { to: '/m/social', ar: 'حسابات النشر', en: 'Publishing accounts', page: 'marketing_accounts', owns: ['/m/social'] },
    ],
  },
  {
    key: 'engagement', to: '/m/engagement', ar: 'التفاعل', en: 'Engagement', Icon: MessagesSquare, page: 'marketing_engagement',
    owns: ['/m/engagement'],
    links: [
      { to: '/m/engagement', ar: 'الوارد', en: 'Inbox', page: 'marketing_engagement', owns: ['/m/engagement'] },
      { to: '/m/engagement/analysis', ar: 'تحليل الآراء', en: 'Opinion analysis', page: 'marketing_engagement_analysis', owns: ['/m/engagement/analysis'] },
    ],
  },
  {
    // docs/marketing/market.md: competitors and each one's file, opportunities, district figures; the sources page
    // opens from the competitors' menu.
    key: 'market', to: '/m/market', ar: 'السوق', en: 'Market', Icon: Binoculars, page: 'marketing_market',
    owns: ['/m/market', '/m/competitors'],
    links: [
      { to: '/m/market', ar: 'المنافسون', en: 'Competitors', page: 'marketing_market_competitors', owns: ['/m/market', '/m/market/competitors'] },
      { to: '/m/market/opportunities', ar: 'الفرص', en: 'Opportunities', page: 'marketing_market_opportunities', owns: ['/m/market/opportunities'] },
      { to: '/m/market/indicators', ar: 'مؤشرات الأحياء', en: 'District figures', page: 'marketing_market_indicators', owns: ['/m/market/indicators'] },
      { to: '/m/market/sources', ar: 'المصادر المعتمدة', en: 'Approved sources', page: 'marketing_market_sources', owns: ['/m/market/sources'] },
      { to: '/m/competitors', ar: 'رصد المنافسين', en: 'Competitor watch', page: 'competitor_watch', owns: ['/m/competitors'], service: '/api/marketing' },
    ],
  },
  {
    key: 'results', to: '/m/results', ar: 'النتائج', en: 'Results', Icon: BarChart3, page: 'marketing_results',
    owns: ['/m/results', '/m/social/results'],
    links: [
      { to: '/m/results', ar: 'النتائج والعائد', en: 'Results and return', page: 'marketing_results', owns: ['/m/results'] },
      { to: '/m/results/sources', ar: 'المصادر', en: 'Sources', page: 'marketing_results_sources', owns: ['/m/results/sources'] },
      { to: '/m/results/journeys', ar: 'رحلة العميل', en: 'Client journey', page: 'marketing_results_journeys', owns: ['/m/results/journeys'] },
      { to: '/m/results/reports', ar: 'التقارير', en: 'Reports', page: 'marketing_results_reports', owns: ['/m/results/reports'] },
      { to: '/m/social/results', ar: 'نتائج المنشورات', en: 'Post results', page: 'marketing_post_results', owns: ['/m/social/results'] },
    ],
  },
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** The tab an address belongs to: the longest owning prefix wins, so /m/social/results is Results, not Content. */
export function tabOfPath(path: string): WorkspaceTab | undefined {
  if (path === '/m' || path === '/m/') return WORKSPACE_TABS[0];
  let best: WorkspaceTab | undefined; let length = -1;
  for (const tab of WORKSPACE_TABS) {
    for (const p of tab.owns) {
      if (tab.exact && p === '/m') continue;
      if (under(path, p) && p.length > length) { best = tab; length = p.length; }
    }
  }
  return best;
}

/** The link an address belongs to: the longest prefix wins, so /m/studio/brand is Brand, not the Writer. */
export function linkOfPath(tab: WorkspaceTab | undefined, path: string): WorkspaceLink | undefined {
  let best: WorkspaceLink | undefined; let length = -1;
  for (const link of tab?.links ?? []) for (const p of link.owns) if (under(path, p) && p.length > length) { best = link; length = p.length; }
  return best;
}

const linkServed = (link: WorkspaceLink) => !link.service || serviceOn(link.service);

/**
 * Whether this person's role opens an address, by the same pages App.tsx guards: a link they cannot
 * follow is shown as text, never as a way out of Marketing. Addresses outside the workspace pass.
 */
export function pathAllowed(me: MyAccess | null, to: string): boolean {
  const path = to.split(/[?#]/)[0] ?? to;
  const tab = tabOfPath(path);
  if (!tab) return true;
  const link = linkOfPath(tab, path);
  if (link && !linkServed(link)) return false;
  return workspacePageGrant(me, link?.page ?? tab.page);
}

export const visibleTabs = (me: MyAccess | null) => WORKSPACE_TABS.filter((t) =>
  workspacePageGrant(me, t.page) || t.links.some((l) => linkServed(l) && workspacePageGrant(me, l.page ?? t.page)));
export const visibleLinks = (tab: WorkspaceTab | undefined, me: MyAccess | null) =>
  (tab?.links ?? []).filter((l) => pathAllowed(me, l.to));
/** Every link the frame may show before access has loaded: the served ones. */
export const servedLinks = (tab: WorkspaceTab | undefined) => (tab?.links ?? []).filter(linkServed);
/**
 * A section opens at its parent page, or its first permitted child when the parent is denied. A section whose own page is
 * still empty opens at its first permitted view with content (Plans at Projects), and at its own page only without one.
 */
export function tabDestination(tab: WorkspaceTab, me: MyAccess | null): string {
  const links = visibleLinks(tab, me);
  if (tab.pending) {
    const real = links.find((l) => l.page !== tab.page);
    if (real) return real.to;
  }
  // The section's own address is followed only when its own view is open too (Market's opens with its competitors).
  return workspacePageGrant(me, tab.page) && pathAllowed(me, tab.to) ? tab.to : links[0]?.to ?? tab.to;
}

/**
 * Where /m sends someone who cannot open the home: the first section they can open that holds something today, so no
 * role lands on an empty section while another one has content; an empty section only when it is all they hold.
 */
export function landingTab(me: MyAccess | null): WorkspaceTab | undefined {
  const tabs = visibleTabs(me).filter((t) => t.key !== 'home');
  const reachable = (t: WorkspaceTab) => t.links.length === 0 || t.links.some((l) => pathAllowed(me, l.to));
  return tabs.find((t) => (!t.pending && reachable(t)) || t.links.some((l) => l.page !== t.page && pathAllowed(me, l.to))) ?? tabs[0];
}
