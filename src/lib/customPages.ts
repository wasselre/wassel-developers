import type { ComponentType } from 'react';
import type { LucideProps } from 'lucide-react';
import { BarChart3, LineChart, UserCheck, ListChecks, Compass, Radar, Calculator, DatabaseZap, ClipboardList as ClipboardListIcon, MessageSquareText, Boxes, LayoutDashboard, Star, Building2, Users, RefreshCw, Wrench, Briefcase, Megaphone, Globe, Handshake, KeyRound, DoorOpen } from 'lucide-react';
import { MARKET_LISTINGS_ARCHIVED } from '@/lib/featureFlags';
// The new workspaces' rows: each workspace session edits only its own file (docs/shared-groundwork.md).
import { PROCUREMENT_CUSTOM_PAGES, type ProcurementPageId } from '@/lib/procurement/navigation';
import { FINANCE_CUSTOM_PAGES, type FinancePageId } from '@/lib/finance/navigation';
import { LEGAL_CUSTOM_PAGES, type LegalPageId } from '@/lib/legal/navigation';
import { HR_CUSTOM_PAGES, type HrPageId } from '@/lib/hr/navigation';

/**
 * Registry of custom (non-model) app pages whose sidebar visibility + route
 * access is controlled per-profile.
 *
 * These are the Sales Operations surfaces — real React pages, not models —
 * so they can't ride the per-model `model_permissions` matrix the way
 * Clients / Projects / etc. do. Instead a profile carries a `page_access`
 * map of explicit per-page on/off overrides; when a page id is ABSENT from
 * that map, the page's `default_access` applies.
 *
 * `default_access`:
 *   - 'all'   → visible to every non-admin profile unless explicitly revoked.
 *   - 'admin' → hidden from non-admin profiles unless explicitly granted.
 *
 * Admin profiles always see every page regardless of `page_access`, mirroring
 * the `is_admin` bypass in `hasPermission`.
 *
 * The defaults below preserve the pre-2026-06-18 behavior EXACTLY: Sales
 * Tasks was open to everyone; Sales Process + Sales Manager were admin-only.
 * Adding a page here is the only place that needs to change to make a new
 * custom surface per-profile gateable (Sidebar + PermissionMatrix + the
 * route guard all read this list).
 */
export type CustomPageId =
  | 'project_finder'
  // Sales Workspace (one visible sidebar row) + its access-only section ids.
  // Same pattern as projects_inventory below — the sw_* ids gate the section
  // TABS inside the workspace and appear in Settings → Profiles.
  | 'sales_workspace'
  | 'sw_dashboard'
  | 'sw_overview'
  | 'sw_clients'
  | 'sw_deals'
  | 'sw_brokers'
  | 'sw_broker_registrations'
  | 'sw_commissions'
  | 'sw_collections'
  | 'sw_work_queue'
  | 'sw_whatsapp'
  | 'sw_unanswered'
  | 'sw_portals'
  | 'my_clients'
  | 'my_tasks'
  | 'sales_manager'
  | 'market_intelligence'
  | 'marketing_intelligence'
  | 'marketing_management'
  | 'financing_calculator'
  | 'market_automation'
  | 'competitor_watch'
  | 'follow_up_queue'
  // Projects & Inventory workspace (one visible sidebar row) + its sections.
  // The section ids are access-only (hidden_from_sidebar) — they gate the
  // section TABS inside the workspace and appear in Settings → Profiles so
  // access is managed by the existing per-profile system, not hardcoded by
  // role. Underlying model RLS + field permissions still apply beneath them.
  | 'projects_inventory'
  | 'pi_command_center'
  | 'pi_portfolio'
  | 'pi_market_registry'
  | 'pi_customer_demand'
  | 'pi_update_operations'
  | 'pi_raw_admin'
  // Property management workspace (one visible sidebar row) + its sections, and the
  // portal for owners, tenants and contractors (docs/property-management.md).
  | 'property_management'
  | 'pm_today'
  | 'pm_properties'
  | 'pm_people'
  | 'pm_agreements'
  | 'pm_leasing'
  | 'pm_rent'
  | 'pm_finance'
  | 'pm_maintenance'
  | 'pm_ejar'
  | 'pm_imports'
  | 'pm_settings'
  | 'pm_papers'
  | 'property_portal'
  | ProcurementPageId
  | FinancePageId
  | LegalPageId
  | HrPageId;

export interface CustomPageDef {
  id: CustomPageId;
  /** Router path the sidebar link points at and the route guard protects. */
  route: string;
  label_ar: string;
  label_en: string;
  icon: ComponentType<LucideProps>;
  default_access: 'all' | 'admin';
  /**
   * Hide the sidebar entry while keeping the page alive (2026-07-27, user
   * request: "for now just hide these from the side bar"). NON-DESTRUCTIVE —
   * the route, its guard, and the Settings → Profiles access toggle all stay
   * exactly as they were, so a direct URL still works for anyone who has
   * access. Restore = delete the flag from the entry.
   */
  hidden_from_sidebar?: boolean;
  /**
   * The page belongs to an ARCHIVED module (2026-09-14, market listings).
   * Stronger than `hidden_from_sidebar`: the nav row goes, the Settings →
   * Profiles access toggle goes, and the route renders the archived-module
   * notice instead of the page. Data + code stay; restore by clearing the
   * flag (driven by `MARKET_LISTINGS_ARCHIVED` in featureFlags.ts).
   */
  archived?: boolean;
}

export const CUSTOM_PAGES: CustomPageDef[] = [
  {
    id: 'project_finder',
    route: '/project-finder',
    label_ar: 'الباحث عن المشاريع',
    label_en: 'Project Finder',
    icon: Compass,
    // A standalone discovery tool — useful for the whole sales team. Visible to
    // every non-admin profile unless explicitly revoked in Settings → Profiles.
    default_access: 'all',
    // Opened from the Sales Workspace «أدوات / Tools» menu since 2026-09-27, so
    // its own sidebar row is hidden. Route + per-profile access are unchanged.
    hidden_from_sidebar: true,
  },
  // ── Sales Workspace (D13) — one visible sidebar row + section access ids ──
  {
    id: 'sales_workspace',
    route: '/sales-workspace',
    label_ar: 'المبيعات',
    label_en: 'Sales',
    icon: Briefcase,
    // The sales team's home. Visible to every non-admin profile unless revoked;
    // per-section access is layered on top via the sw_* ids below.
    default_access: 'all',
  },
  {
    id: 'sw_dashboard',
    // The dashboards live on the home page since 2026-10-20; this access still decides who sees them.
    route: '/',
    label_ar: 'لوحات المؤشرات (الصفحة الرئيسية)',
    label_en: 'Dashboards (home page)',
    icon: LayoutDashboard,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_overview',
    route: '/sales-workspace/overview',
    label_ar: 'نظرة عامة — المبيعات',
    label_en: 'Overview (Sales)',
    icon: BarChart3,
    // Manager health view — admin-gated (grant to leads that need it).
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_clients',
    route: '/sales-workspace/clients',
    label_ar: 'العملاء — المبيعات',
    label_en: 'Clients (Sales)',
    icon: UserCheck,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_deals',
    route: '/sales-workspace/deals',
    label_ar: 'الصفقات — المبيعات',
    label_en: 'Deals (Sales)',
    icon: Handshake,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_brokers',
    route: '/sales-workspace/brokers',
    label_ar: 'الوسطاء — المبيعات',
    label_en: 'Brokers (Sales)',
    icon: Handshake,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_broker_registrations',
    route: '/sales-workspace/brokers',
    label_ar: 'تسجيلات الوسطاء — المبيعات',
    label_en: 'Broker registrations (Sales)',
    icon: Handshake,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_commissions',
    route: '/sales-workspace/commissions',
    label_ar: 'العمولات — المبيعات',
    label_en: 'Commissions (Sales)',
    icon: Handshake,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_collections',
    route: '/sales-workspace/collections',
    label_ar: 'التحصيل — المبيعات',
    label_en: 'Collections (Sales)',
    icon: Handshake,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_work_queue',
    route: '/sales-workspace/work-queue',
    label_ar: 'قائمة العمل — المبيعات',
    label_en: 'Work Queue (Sales)',
    icon: ListChecks,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  {
    id: 'sw_whatsapp',
    route: '/sales-workspace/whatsapp',
    label_ar: 'واتساب — المبيعات',
    label_en: 'WhatsApp (Sales)',
    icon: MessageSquareText,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  {
    // D38/D46 — unanswered requests: unmet demand, sending a request to the
    // offices of the requested districts, and saving what they offer.
    id: 'sw_unanswered',
    route: '/sales-workspace/requests',
    label_ar: 'الطلبات غير المجابة',
    label_en: 'Unanswered Requests',
    icon: ClipboardListIcon,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  {
    // Developer / marketer broker portals: every client × portal, live and
    // failed registration runs. Rows are scoped by the viewer's client RLS.
    id: 'sw_portals',
    route: '/sales-workspace/portals',
    label_ar: 'البوابات — المبيعات',
    label_en: 'Portals (Sales)',
    icon: Globe,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  // The three surfaces below now live INSIDE the Sales Workspace (Clients tab,
  // Work Queue tab, and the queue folded into Work Queue). Their sidebar rows
  // are hidden; the routes stay live so bookmarks/deep links still work and the
  // separate delete pass (D15/D16) can retire them cleanly.
  {
    id: 'my_clients',
    route: '/sales/my-clients',
    label_ar: 'عملائي',
    label_en: 'My Clients',
    icon: UserCheck,
    // Opt-in: hidden until an admin assigns it to a sales profile.
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'my_tasks',
    route: '/sales/my-tasks',
    label_ar: 'مهامي',
    label_en: 'My Tasks',
    icon: ListChecks,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'sales_manager',
    route: '/sales/manager',
    label_ar: 'مدير المبيعات',
    label_en: 'Sales Manager',
    icon: BarChart3,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'market_intelligence',
    route: '/market-intelligence',
    label_ar: 'ذكاء السوق',
    label_en: 'Market Intelligence',
    icon: LineChart,
    default_access: 'admin',
    // Archived with the market-listings module (2026-09-14): every tab of this
    // page uses the scraped listings as its denominator, so it has nothing to
    // show without them.
    archived: MARKET_LISTINGS_ARCHIVED,
  },
  {
    // Competitor MARKETING intelligence — distinct from 'market_intelligence'
    // (listing/price data). This one only OBSERVES competitors, hence Radar.
    // Arabic keeps the pair apart: ذكاء التسويق here vs ذكاء السوق there.
    id: 'marketing_management',
    // The Marketing WORKSPACE (2026-10-04): a sidebar row like «المبيعات»,
    // a tabbed workspace inside the main layout. It used to live outside the
    // app shell behind a Sales/Marketing switcher.
    route: '/m',
    // إدارة التسويق = OUR execution pipeline. Distinct from ذكاء التسويق below,
    // which watches competitors. Different verb, different data, different job.
    label_ar: 'التسويق',
    label_en: 'Marketing',
    icon: Megaphone,
    default_access: 'admin',
  },
  {
    id: 'marketing_intelligence',
    route: '/marketing-intelligence',
    label_ar: 'ذكاء التسويق',
    label_en: 'Marketing Intelligence',
    icon: Radar,
    default_access: 'admin',
    // Hidden 2026-10-04, to be retired (operator). Competitor Watch replaced it;
    // the route still works for anyone holding the link.
    hidden_from_sidebar: true,
  },
  {
    // Competitor Watch — a NEW, from-scratch workspace (deliberately not built on
    // the old 'marketing_intelligence' page). v1 ships the Content Library; the
    // monitoring surfaces follow. Admin-only, same posture as the page it succeeds.
    id: 'competitor_watch',
    route: '/competitor-watch',
    label_ar: 'مرصد المنافسين',
    label_en: 'Competitor Watch',
    icon: Radar,
    default_access: 'admin',
    // Now the «المنافسون» tab of the Marketing workspace (/m/competitors);
    // this id still gates that tab.
    hidden_from_sidebar: true,
  },
  {
    // Bayut-style flat-rate calculator (2026-08-20 rebuild) — holds no customer
    // data, just published bank rates. Kept opt-in per profile so enabling it
    // for a rep remains a deliberate decision.
    id: 'financing_calculator',
    route: '/financing',
    label_ar: 'حاسبة التمويل',
    label_en: 'Financing Calculator',
    icon: Calculator,
    default_access: 'admin',
    // Architecture cleanup Phase 1 (D22): hidden from the main nav — the
    // calculator is a contextual tool deep-linked from a client, not a
    // standalone destination. Route + per-profile access unchanged, so a
    // direct URL still works. Restore = delete this flag.
    hidden_from_sidebar: true,
  },
  {
    // The market-ingest cockpit: raw evidence, field decisions, data health, and the
    // publish gate for market_listings. An operational governance tool — visible to
    // authenticated users by default (the owner + operators aren't is_admin, so an
    // 'admin' default would hide it from them). Revoke per-profile in Settings →
    // Profiles for reps who shouldn't see it.
    id: 'market_automation',
    route: '/market-automation',
    label_ar: 'أتمتة إعلانات السوق',
    label_en: 'Market Automation',
    icon: DatabaseZap,
    default_access: 'all',
    // Archived with the market-listings module (2026-09-14) — the cockpit
    // governs an ingest pipeline that no longer runs.
    archived: MARKET_LISTINGS_ARCHIVED,
  },
  // ── Projects & Inventory workspace ───────────────────────────────────────
  // ONE visible sidebar row. Opens a workspace whose sections (Command Center,
  // Portfolio, Market Registry, Update Operations) are gated by the access-only
  // page ids below. All manageable per-profile in Settings → Profiles.
  {
    id: 'projects_inventory',
    route: '/projects-inventory',
    label_ar: 'المشاريع والمخزون',
    label_en: 'Projects & Inventory',
    icon: Boxes,
    // Broadly useful sales/ops workspace; revoke per profile if needed.
    default_access: 'all',
  },
  // Section access ids — access-only, no sidebar row. Each gates a workspace
  // section tab (RequirePageAccess also protects the section sub-route).
  {
    id: 'pi_command_center',
    route: '/projects-inventory/command-center',
    label_ar: 'مركز القيادة — المشاريع والمخزون',
    label_en: 'Command Center (Projects & Inventory)',
    icon: LayoutDashboard,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  {
    id: 'pi_portfolio',
    route: '/projects-inventory/portfolio',
    label_ar: 'المحفظة — المشاريع والمخزون',
    label_en: 'Portfolio (Projects & Inventory)',
    icon: Star,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  {
    id: 'pi_market_registry',
    route: '/projects-inventory/registry',
    label_ar: 'سجل السوق — المشاريع والمخزون',
    label_en: 'Market Registry (Projects & Inventory)',
    icon: Building2,
    default_access: 'all',
    hidden_from_sidebar: true,
  },
  {
    id: 'pi_customer_demand',
    route: '/projects-inventory/demand',
    label_ar: 'طلب العملاء — المشاريع والمخزون',
    label_en: 'Customer Demand (Projects & Inventory)',
    icon: Users,
    // Demand analytics land in a later phase; admin-gated until then.
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pi_update_operations',
    route: '/projects-inventory/updates',
    label_ar: 'عمليات التحديث — المشاريع والمخزون',
    label_en: 'Update Operations (Projects & Inventory)',
    icon: RefreshCw,
    // Provisional read-only shell; admin-gated.
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pi_raw_admin',
    route: '/projects-inventory/admin',
    label_ar: 'الإدارة المتقدمة — المشاريع والمخزون',
    label_en: 'Raw Administration (Projects & Inventory)',
    icon: Wrench,
    // Reach to the raw supporting model tables (developers/marketers/units…).
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  // ── Property management — access comes from the workspace (PAGE_GRANTS pm_*) ──
  {
    id: 'property_management',
    route: '/property-management',
    label_ar: 'إدارة الأملاك',
    label_en: 'Property management',
    icon: KeyRound,
    default_access: 'admin',
  },
  {
    id: 'pm_today',
    route: '/property-management/today',
    label_ar: 'اليوم — إدارة الأملاك',
    label_en: 'Today (Property management)',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_properties',
    route: '/property-management/properties',
    label_ar: 'الأملاك',
    label_en: 'Properties',
    icon: Building2,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_people',
    route: '/property-management/people',
    label_ar: 'الأشخاص — إدارة الأملاك',
    label_en: 'People (Property management)',
    icon: Users,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_agreements',
    route: '/property-management/agreements',
    label_ar: 'اتفاقيات الإدارة',
    label_en: 'Management agreements',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_leasing',
    route: '/property-management/leasing',
    label_ar: 'التأجير والعقود',
    label_en: 'Leasing and leases',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_rent',
    route: '/property-management/rent',
    label_ar: 'التحصيل — إدارة الأملاك',
    label_en: 'Rent (Property management)',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_finance',
    route: '/property-management/finance',
    label_ar: 'المالية — إدارة الأملاك',
    label_en: 'Finance (Property management)',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_maintenance',
    route: '/property-management/maintenance',
    label_ar: 'الصيانة — إدارة الأملاك',
    label_en: 'Maintenance (Property management)',
    icon: Wrench,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_ejar',
    route: '/property-management/ejar',
    label_ar: 'إيجار',
    label_en: 'Ejar',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_imports',
    route: '/property-management/imports',
    label_ar: 'استيراد محفظة',
    label_en: 'Import a portfolio',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_settings',
    route: '/property-management/settings',
    label_ar: 'إعدادات إدارة الأملاك',
    label_en: 'Property management settings',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'pm_papers',
    route: '/property-management/papers',
    label_ar: 'أوراق الأملاك',
    label_en: 'Property papers',
    icon: KeyRound,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'property_portal',
    route: '/property-portal',
    label_ar: 'بوابتي',
    label_en: 'My portal',
    icon: DoorOpen,
    default_access: 'admin',
  },
  // Procurement, Finance, Legal and HR (docs/shared-groundwork.md): one file per workspace.
  ...PROCUREMENT_CUSTOM_PAGES,
  ...FINANCE_CUSTOM_PAGES,
  ...LEGAL_CUSTOM_PAGES,
  ...HR_CUSTOM_PAGES,
];

export function getCustomPage(pageId: string): CustomPageDef | undefined {
  return CUSTOM_PAGES.find((p) => p.id === pageId);
}
