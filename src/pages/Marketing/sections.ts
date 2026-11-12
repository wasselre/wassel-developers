import type { LucideIcon } from 'lucide-react';
import { Megaphone, Share2, PenLine } from 'lucide-react';
import { workspacePageGrant } from '@/lib/access/pages';
import { scopeFor } from '@/lib/access/useAccess';
import type { MyAccess, WorkspaceKind } from '@/lib/access/types';

/**
 * Marketing is three sections and a settings gear. Each section is one page in
 * PAGE_GRANTS, so a role sees exactly the sections it holds, and the routes in
 * App.tsx ask for the same pages.
 */
export interface MarketingSection {
  key: 'ads' | 'social' | 'studio';
  to: string;
  ar: string;
  en: string;
  sub_ar: string;
  sub_en: string;
  Icon: LucideIcon;
  /** The PAGE_GRANTS page that opens the section. */
  page: string;
  /** The address prefixes that belong to it. */
  owns: string[];
}

export const MARKETING_SECTIONS: MarketingSection[] = [
  {
    key: 'ads', to: '/m/campaigns', ar: 'الإعلانات المدفوعة', en: 'Paid ads', sub_ar: 'الحملات والميزانيات والنتائج', sub_en: 'Campaigns, budgets and results',
    Icon: Megaphone, page: 'marketing_ads', owns: ['/m/campaigns', '/m/spend', '/m/ad-reviews', '/m/connections'],
  },
  {
    key: 'social', to: '/m/social', ar: 'السوشال', en: 'Social', sub_ar: 'الحسابات والتقويم والمنشورات', sub_en: 'Accounts, calendar and posts',
    Icon: Share2, page: 'marketing_social', owns: ['/m/social', '/m/content', '/m/my-work', '/m/publishing', '/m/calendar'],
  },
  {
    key: 'studio', to: '/m/studio', ar: 'الاستوديو', en: 'Studio', sub_ar: 'الكاتب والهوية', sub_en: 'The writer and the brand',
    Icon: PenLine, page: 'marketing_studio', owns: ['/m/studio'],
  },
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

export const sectionOfPath = (path: string) => MARKETING_SECTIONS.find((s) => s.owns.some((p) => under(path, p)));

/** The sections this person holds, in order. */
export function visibleSections(me: MyAccess | null): MarketingSection[] {
  return MARKETING_SECTIONS.filter((s) => workspacePageGrant(me, s.page));
}

/** The settings gear opens when the person holds one of its blocks. */
const SETTINGS: [WorkspaceKind, string][] = [
  ['marketing', 'campaigns.view'], ['marketing', 'workspace.settings.view'], ['marketing', 'studio.brand'],
  ['technical', 'connections.view'], ['technical', 'connections.manage'], ['technical', 'ai.manage'],
];
export const settingsVisible = (me: MyAccess | null) => SETTINGS.some(([kind, key]) => scopeFor(me, kind, key) !== 'none');
