import type { MyAccess, WorkspaceKind } from './types';
import { moduleClosed } from '@/lib/modules/state';
import { scopeFor } from './useAccess';

// The new workspaces' pages: each workspace session edits only its own file (docs/shared-groundwork.md).
import { PROCUREMENT_PAGE_GRANTS } from '@/lib/procurement/pageGrants';
import { FINANCE_PAGE_GRANTS } from '@/lib/finance/pageGrants';
import { WHATSAPP_PAGE_GRANTS } from '@/lib/whatsapp/pageGrants';
import { LEGAL_PAGE_GRANTS } from '@/lib/legal/pageGrants';
import { HR_PAGE_GRANTS } from '@/lib/hr/pageGrants';
import { SETUP_PAGE_GRANTS } from '@/lib/setup/pageGrants';

export interface PageGrant {
  kind: WorkspaceKind;
  /** No key: being a member of the workspace opens the page; its tabs carry their own keys. */
  key?: string;
  /** Other permissions that also open the page. */
  or?: ReadonlyArray<readonly [kind: WorkspaceKind, key: string]>;
  /** Also opens for anyone who may open a workspace's settings. */
  orConfigure?: boolean;
}

/**
 * Which workspace permission opens each app page and tab. Every route and tab
 * has an entry here or a reason on the short lists in
 * scripts/product/check-access.mjs, and that check fails the build otherwise.
 * The keys are rows of app_permission_catalog; the server checks the same ones.
 */
export const PAGE_GRANTS: Record<string, PageGrant> = {
  marketing_management: { kind: 'marketing' },
  // One page id per section of /m (src/pages/Marketing/sections.ts). A person's own
  // content and tasks stay open to every member: an assignee works from them.
  marketing_ads: { kind: 'marketing', key: 'campaigns.view' },
  marketing_spend: { kind: 'marketing', key: 'ads.spend_view' },
  marketing_connections: { kind: 'marketing', key: 'marketing.connections_manage', or: [['marketing', 'campaigns.view']] },
  // Someone working on a campaign's content opens that campaign; row security decides which.
  marketing_campaign: { kind: 'marketing', key: 'content.view', or: [['marketing', 'campaigns.view']] },
  // The seven-section frame (owner, 15 December 2026; docs/marketing-sections.md): every section and every view inside
  // one has its own key, seeded by 20261217600000_marketing_frame_sections.sql to the roles that opened it before.
  marketing_plans: { kind: 'marketing', key: 'plans.view' },
  marketing_engagement: { kind: 'marketing', key: 'engagement.view' },
  marketing_engagement_analysis: { kind: 'marketing', key: 'engagement.analysis' },
  marketing_market: { kind: 'marketing', key: 'market_watch.view' },
  // «السوق» (docs/marketing/market.md, 20261220300000_marketing_market.sql): each view has its own key.
  marketing_market_competitors: { kind: 'marketing', key: 'market_watch.competitors_view' },
  marketing_market_opportunities: { kind: 'marketing', key: 'market_watch.opportunities_view' },
  marketing_market_indicators: { kind: 'marketing', key: 'market_watch.indicators_view' },
  marketing_market_sources: { kind: 'marketing', key: 'market_watch.competitors_view' },
  marketing_calendar: { kind: 'marketing', key: 'content.calendar_view' },
  marketing_publishing: { kind: 'marketing', key: 'content.publishing_view' },
  marketing_accounts: { kind: 'marketing', key: 'content.accounts_view' },
  marketing_brand: { kind: 'marketing', key: 'studio.brand_view' },
  marketing_post_results: { kind: 'marketing', key: 'performance.posts_view' },
  marketing_studio: { kind: 'marketing', key: 'studio.view' },
  marketing_designer: { kind: 'marketing', key: 'designer.view' },
  // The brochure designer (AI-24): makers, and the people who release brochures to be sent.
  marketing_brochures: { kind: 'marketing', key: 'studio.brochure_make', or: [['marketing', 'studio.brochure_release']] },
  marketing_library: { kind: 'marketing', key: 'assets.library' },
  // Marketing «المحتوى» (docs/marketing/content.md): packages, outdated materials and client styles, each its own key.
  marketing_packages: { kind: 'marketing', key: 'content.packages_view' },
  marketing_outdated: { kind: 'marketing', key: 'content.outdated_view' },
  marketing_styles: { kind: 'marketing', key: 'content.styles_view' },
  // «النتائج» (docs/marketing/results.md): the results and return, sources, client journeys and reports, each its own key.
  marketing_results: { kind: 'marketing', key: 'performance.funnel_view' },
  marketing_results_sources: { kind: 'marketing', key: 'performance.sources_view' },
  marketing_results_journeys: { kind: 'marketing', key: 'performance.journey_view' },
  marketing_results_reports: { kind: 'marketing', key: 'performance.reports_view' },
  // The workspace around the developer's journey (src/pages/Marketing/workspace/nav.ts).
  marketing_home: { kind: 'marketing', key: 'overview.view' },
  marketing_readiness: { kind: 'marketing', key: 'overview.view' },
  marketing_projects: { kind: 'marketing', key: 'facts.view' },
  // The Content section's landing: the requests (content.view), the writer (studio.view) or the designer (designer.view).
  marketing_make: { kind: 'marketing', key: 'content.view', or: [['marketing', 'studio.view'], ['marketing', 'designer.view'], ['marketing', 'studio.brochure_make'], ['marketing', 'studio.brochure_release'], ['marketing', 'content.packages_view'], ['marketing', 'content.outdated_view'], ['marketing', 'content.styles_view']] },
  marketing_rules: { kind: 'marketing', key: 'rules.view' },
  marketing_clients: { kind: 'marketing', key: 'mkt_clients.view' },
  settings_marketing: { kind: 'marketing', key: 'workspace.settings.view' },
  // The Sales row opens with any key one of its sections opens with (src/pages/Sales/SalesWorkspace.tsx), never with
  // membership alone: a workspace's default role makes everyone a member (coordinator, 2026-12-08).
  sales_workspace: { kind: 'sales', key: 'followups.view', or: [['sales', 'clients.view'], ['sales', 'sales_kit.view'], ['sales', 'deals.view'], ['sales', 'collections.view'], ['sales', 'collections.settings'], ['sales', 'conversations.view'], ['sales', 'board.attention.view'], ['sales', 'board.performance.view'], ['sales', 'board.alarms.view'], ['sales', 'workspace.settings.view'], ['sales', 'assistant.view']] },
  sw_work_queue: { kind: 'sales', key: 'followups.view' },
  sw_clients: { kind: 'sales', key: 'clients.view' },
  sw_deals: { kind: 'sales', key: 'deals.view' },
  sw_collections: { kind: 'sales', key: 'collections.view' },
  sw_whatsapp: { kind: 'sales', key: 'conversations.view' },
  // The Brokers workspace (owner, 2026-11-17; docs/sales/brokers-and-collections.md): one row in the menu, each
  // section opened by its own Brokers key. It moved out of Sales; the old Sales section links redirect here.
  brokers_workspace: { kind: 'brokers', key: 'brokerage.directory.view', or: [['brokers', 'brokerage.registrations.view'], ['brokers', 'brokerage.registrations.review'], ['brokers', 'brokerage.portal.view'], ['brokers', 'brokerage.commissions.view'], ['brokers', 'brokerage.settings']] },
  brokers_directory: { kind: 'brokers', key: 'brokerage.directory.view' },
  brokers_registrations: { kind: 'brokers', key: 'brokerage.registrations.view' },
  brokers_requests: { kind: 'brokers', key: 'brokerage.registrations.review' },
  brokers_portal: { kind: 'brokers', key: 'brokerage.portal.view' },
  brokers_commissions: { kind: 'brokers', key: 'brokerage.commissions.view' },
  brokers_rules: { kind: 'brokers', key: 'brokerage.settings' },
  sw_assistant: { kind: 'sales', key: 'assistant.view' },
  sw_unanswered: { kind: 'sales', key: 'conversations.view' },
  sw_dashboard: { kind: 'sales', key: 'workspace.reports.view' },
  sw_overview: { kind: 'sales', key: 'workspace.reports.view' },
  sw_settings: { kind: 'sales', key: 'workspace.settings.view' },
  // The manager board: each zone has its own key (the Deals zone is sw_deals).
  sw_board_attention: { kind: 'sales', key: 'board.attention.view' },
  sw_board_performance: { kind: 'sales', key: 'board.performance.view' },
  sw_board_alarms: { kind: 'sales', key: 'board.alarms.view' },
  my_clients: { kind: 'sales', key: 'clients.view' },
  my_tasks: { kind: 'sales', key: 'followups.view' },
  sales_manager: { kind: 'sales', key: 'workspace.reports.view' },
  projects_inventory: { kind: 'inventory', key: 'projects.view' },
  pi_portfolio: { kind: 'inventory', key: 'projects.view' },
  pi_command_center: { kind: 'inventory', key: 'projects.view' },
  pi_market_registry: { kind: 'inventory', key: 'market.view' },
  pi_customer_demand: { kind: 'inventory', key: 'market.view' },
  pi_update_operations: { kind: 'inventory', key: 'inventory.import' },
  pi_raw_admin: { kind: 'inventory', key: 'inventory.raw_data' },
  sw_portals: { kind: 'sales', key: 'clients.view' },
  financing_calculator: { kind: 'sales', key: 'clients.view' },
  project_finder: { kind: 'inventory', key: 'projects.view' },
  market_intelligence: { kind: 'inventory', key: 'market.view' },
  marketing_intelligence: { kind: 'marketing', key: 'performance.view' },
  competitor_watch: { kind: 'marketing', key: 'performance.view' },
  market_automation: { kind: 'marketing', key: 'campaigns.manage' },
  company_profile: { kind: 'technical', key: 'company.profile.manage' },
  // What used to open for system owners alone. Owners still pass every check.
  builder: { kind: 'technical', key: 'models.manage' },
  workflows: { kind: 'technical', key: 'workflows.manage' },
  workflow_runs: { kind: 'technical', key: 'workflows.view', or: [['technical', 'workflows.manage']] },
  logs: { kind: 'technical', key: 'logs.view' },
  files_ai_review: { kind: 'technical', key: 'files.ai_review' },
  // The library around workspaces (docs/library.md): all files for the people who look after
  // material, then one shelf per workspace. Row security still decides every file each one shows.
  // files.ai_review opens it too, so a reviewer reaches the AI review tab (AI-21 r1, BW-8).
  files_library: { kind: 'technical', key: 'files.search', or: [['technical', 'files.manage'], ['technical', 'files.ai_review']] },
  project_material: { kind: 'inventory', key: 'project_files.view' },
  sales_kit: { kind: 'sales', key: 'sales_kit.view' },
  company_files: { kind: 'technical', key: 'company_files.view' },
  geo_review: { kind: 'inventory', key: 'geo.review' },
  geo_labeling: { kind: 'inventory', key: 'geo.review' },
  geo_grade: { kind: 'inventory', key: 'geo.review' },
  settings_menu: { kind: 'technical', key: 'models.manage' },
  settings_team: { kind: 'technical', key: 'users.manage', or: [['technical', 'users.invite']], orConfigure: true },
  settings_translations: { kind: 'technical', key: 'translations.manage' },
  settings_audit_log: { kind: 'technical', key: 'audit.view' },
  settings_ai_usage: { kind: 'technical', key: 'ai.usage_view', or: [['technical', 'ai.usage_manage']] },
  settings_ai_invoice: { kind: 'technical', key: 'ai.usage_view', or: [['technical', 'ai.usage_manage']] },
  settings_plan: { kind: 'technical', key: 'billing.view', or: [['technical', 'storage.usage_view'], ['technical', 'billing.statements_view'], ['technical', 'billing.manage']] },
  settings_plan_subscriptions: { kind: 'technical', key: 'billing.view' },
  settings_plan_usage: { kind: 'technical', key: 'billing.view' },
  settings_plan_storage: { kind: 'technical', key: 'storage.usage_view' },
  settings_plan_statements: { kind: 'technical', key: 'billing.statements_view' },
  settings_plan_contents: { kind: 'technical', key: 'billing.view' },
  settings_plan_settings: { kind: 'technical', key: 'billing.manage' },
  settings_health: { kind: 'technical', key: 'health.view' },
  settings_backups: { kind: 'technical', key: 'backups.manage' },
  settings_geo_elements: { kind: 'inventory', key: 'geo.manage' },
  settings_geo_zones: { kind: 'inventory', key: 'geo.manage' },
  settings_marketing_ops: { kind: 'marketing', key: 'operations.view' },
  settings_content_intelligence: { kind: 'marketing', key: 'content_intelligence.view' },
  settings_calling: { kind: 'technical', key: 'calls.connection_manage', or: [['technical', 'calls.agents_map']] },
  settings_document_templates: { kind: 'technical', key: 'document_templates.manage' },
  // The Website workspace (docs/website.md); each tab and action checks its own key.
  settings_website: { kind: 'website', key: 'website.view' },
  // Property management (docs/property-management.md): the workspace opens for whoever holds
  // one of its sections' keys (its default role holds none, so a portal account never sees it).
  // Ejar follows the leasing key; the portal any portal key.
  property_management: { kind: 'property', key: 'pm.today.view', or: [['property', 'pm.dashboard.view'], ['property', 'pm.properties.view'], ['property', 'pm.parties.view'], ['property', 'pm.agreements.view'], ['property', 'pm.leasing.view'], ['property', 'pm.rent.view'], ['property', 'pm.finance.view'], ['property', 'pm.maintenance.view'], ['property', 'pm.import'], ['property', 'pm.settings'], ['property', 'pm.papers.view']] },
  pm_dashboard: { kind: 'property', key: 'pm.dashboard.view' },
  pm_today: { kind: 'property', key: 'pm.today.view' },
  pm_properties: { kind: 'property', key: 'pm.properties.view' },
  // «الأملاك» buildings first: the buildings view and a building's page (?building=<id>) inside the same section.
  pm_building: { kind: 'property', key: 'pm.properties.buildings_view' },
  pm_people: { kind: 'property', key: 'pm.parties.view' },
  pm_agreements: { kind: 'property', key: 'pm.agreements.view' },
  pm_leasing: { kind: 'property', key: 'pm.leasing.view' },
  pm_rent: { kind: 'property', key: 'pm.rent.view' },
  pm_finance: { kind: 'property', key: 'pm.finance.view' },
  pm_maintenance: { kind: 'property', key: 'pm.maintenance.view' },
  pm_ejar: { kind: 'property', key: 'pm.leasing.view' },
  pm_imports: { kind: 'property', key: 'pm.import' },
  // The rent rule's own key opens Settings for its card alone (migration 20261208620000, RV-RC-1, BW-RC-5).
  pm_settings: { kind: 'property', key: 'pm.settings', or: [['property', 'pm.settings.rent_ceiling']] },
  pm_papers: { kind: 'property', key: 'pm.papers.view' },
  // A person's tenant and owner pages (tabs of the person record) and the lease-from-a-vacant-unit form (docs/property-management.md).
  pm_tenant_page: { kind: 'property', key: 'pm.parties.tenant_page' },
  pm_owner_page: { kind: 'property', key: 'pm.parties.owner_page' },
  pm_lease_from_unit: { kind: 'property', key: 'pm.leasing.request_from_unit' },
  property_portal: { kind: 'property', key: 'pm.portal.owner', or: [['property', 'pm.portal.tenant'], ['property', 'pm.portal.contractor']] },
  // Procurement, Finance, Legal and HR (docs/shared-groundwork.md): one file per workspace.
  ...PROCUREMENT_PAGE_GRANTS,
  ...FINANCE_PAGE_GRANTS,
  ...LEGAL_PAGE_GRANTS,
  ...HR_PAGE_GRANTS,
  // The WhatsApp workspace (owner, 2026-12-15; docs/whatsapp/workspace.md).
  ...WHATSAPP_PAGE_GRANTS,
  ...SETUP_PAGE_GRANTS,
  // Settings → File AI (Sales V1 S5): its own keys, seeded to the roles that review file AI (migration 20261116500000).
  settings_file_ai: { kind: 'technical', key: 'files.ai_settings_view', or: [['technical', 'files.ai_settings_manage']] },
  // Settings → Online payments → Payment account documents: its own keys, seeded only to the Technical roles that pay
  // Wassel by card (migration 20261228600000); editing needs payments.documents.edit (checked by the page and the server).
  settings_payment_documents: { kind: 'technical', key: 'payments.documents.view', or: [['technical', 'payments.documents.edit']] },
  // Settings → Online payments → Card payments: the dispute evidence kept with every card payment (migration
  // 20261228700000); adding proof and the dispute pack need payments.disputes.edit (checked by the page and the server).
  settings_payment_disputes: { kind: 'technical', key: 'payments.disputes.view', or: [['technical', 'payments.disputes.edit']] },
};

/** Every app page decided by workspace permissions. */
export const PAGE_IDS = Object.keys(PAGE_GRANTS);

/** Pages owned by a workspace: once workspace access is loaded, it alone decides. */
export function isWorkspacePage(pageId: string): boolean {
  return pageId in PAGE_GRANTS;
}

export function workspacePageGrant(me: MyAccess | null, pageId: string): boolean {
  if (moduleClosed(pageId)) return false;
  const grant = PAGE_GRANTS[pageId];
  if (!me || !grant) return false;
  if (me.is_owner) return true;
  if (grant.or?.some(([kind, key]) => scopeFor(me, kind, key) !== 'none')) return true;
  if (grant.orConfigure && me.workspaces.some((w) => w.can_configure)) return true;
  if (grant.key) return scopeFor(me, grant.kind, grant.key) !== 'none';
  return Boolean(me.workspaces.find((w) => w.kind === grant.kind)?.member);
}
