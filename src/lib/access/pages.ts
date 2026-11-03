import type { MyAccess, WorkspaceKind } from './types';
import { scopeFor } from './useAccess';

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
  // Someone working on a campaign's content opens that campaign; row security decides which.
  marketing_campaign: { kind: 'marketing', key: 'content.view', or: [['marketing', 'campaigns.view']] },
  marketing_social: { kind: 'marketing', key: 'content.view', or: [['marketing', 'publishing.schedule']] },
  marketing_studio: { kind: 'marketing', key: 'studio.view' },
  marketing_library: { kind: 'marketing', key: 'assets.library' },
  marketing_results: { kind: 'marketing', key: 'performance.view' },
  settings_marketing: { kind: 'marketing', key: 'workspace.settings.view' },
  sales_workspace: { kind: 'sales' },
  sw_work_queue: { kind: 'sales', key: 'followups.view' },
  sw_clients: { kind: 'sales', key: 'clients.view' },
  sw_deals: { kind: 'sales', key: 'deals.view' },
  sw_brokers: { kind: 'sales', key: 'brokers.view' },
  sw_broker_registrations: { kind: 'sales', key: 'brokers.registrations.view' },
  sw_commissions: { kind: 'sales', key: 'commissions.view' },
  sw_collections: { kind: 'sales', key: 'collections.view' },
  sw_whatsapp: { kind: 'sales', key: 'conversations.view' },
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
  files_ai_review: { kind: 'technical', key: 'files.manage' },
  geo_review: { kind: 'inventory', key: 'geo.review' },
  geo_labeling: { kind: 'inventory', key: 'geo.review' },
  geo_grade: { kind: 'inventory', key: 'geo.review' },
  settings_menu: { kind: 'technical', key: 'models.manage' },
  settings_team: { kind: 'technical', key: 'users.manage', or: [['technical', 'users.invite']], orConfigure: true },
  settings_translations: { kind: 'technical', key: 'translations.manage' },
  settings_audit_log: { kind: 'technical', key: 'audit.view' },
  settings_ai_usage: { kind: 'technical', key: 'ai.usage_view', or: [['technical', 'ai.usage_manage']] },
  settings_health: { kind: 'technical', key: 'health.view' },
  settings_geo_elements: { kind: 'inventory', key: 'geo.manage' },
  settings_geo_zones: { kind: 'inventory', key: 'geo.manage' },
  settings_marketing_ops: { kind: 'marketing', key: 'operations.view' },
  settings_content_intelligence: { kind: 'marketing', key: 'content_intelligence.view' },
  settings_whatsapp: { kind: 'technical', key: 'connections.manage', or: [['technical', 'connections.alerts.manage'], ['sales', 'lines.assign'], ['sales', 'assistant.view']] },
  settings_document_templates: { kind: 'technical', key: 'document_templates.manage' },
  // The Website workspace (docs/website.md); each tab and action checks its own key.
  settings_website: { kind: 'website', key: 'website.view' },
};

/** Every app page decided by workspace permissions. */
export const PAGE_IDS = Object.keys(PAGE_GRANTS);

/** Pages owned by a workspace: once workspace access is loaded, it alone decides. */
export function isWorkspacePage(pageId: string): boolean {
  return pageId in PAGE_GRANTS;
}

export function workspacePageGrant(me: MyAccess | null, pageId: string): boolean {
  const grant = PAGE_GRANTS[pageId];
  if (!me || !grant) return false;
  if (me.is_owner) return true;
  if (grant.or?.some(([kind, key]) => scopeFor(me, kind, key) !== 'none')) return true;
  if (grant.orConfigure && me.workspaces.some((w) => w.can_configure)) return true;
  if (grant.key) return scopeFor(me, grant.kind, grant.key) !== 'none';
  return Boolean(me.workspaces.find((w) => w.kind === grant.kind)?.member);
}
