import type { MyAccess, WorkspaceKind } from './types';
import { scopeFor } from './useAccess';

/**
 * Which workspace permission opens each app page. During the move to
 * workspaces this only ADDS access on top of profile page access; it never
 * removes it (phase 5 retires profile page access for these areas).
 */
const PAGE_GRANTS: Record<string, { kind: WorkspaceKind; key?: string }> = {
  marketing_management: { kind: 'marketing' },
  sales_workspace: { kind: 'sales' },
  sw_work_queue: { kind: 'sales', key: 'followups.view' },
  sw_clients: { kind: 'sales', key: 'clients.view' },
  sw_deals: { kind: 'sales', key: 'clients.view' },
  sw_brokers: { kind: 'sales', key: 'brokers.view' },
  sw_broker_registrations: { kind: 'sales', key: 'brokers.registrations.view' },
  sw_commissions: { kind: 'sales', key: 'commissions.view' },
  sw_collections: { kind: 'sales', key: 'collections.view' },
  sw_whatsapp: { kind: 'sales', key: 'conversations.view' },
  sw_unanswered: { kind: 'sales', key: 'conversations.view' },
  sw_dashboard: { kind: 'sales', key: 'workspace.reports.view' },
  sw_overview: { kind: 'sales', key: 'workspace.reports.view' },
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
  if (grant.key) return scopeFor(me, grant.kind, grant.key) !== 'none';
  return Boolean(me.workspaces.find((w) => w.kind === grant.kind)?.member);
}
